import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as pens from "../src/packs/pens.js";

const stroke = (id, extra = {}) => ({ ...baseElement(id, "freedraw", 0, 0, 10, 10), points: [[0, 0], [10, 10]], ...extra });

function setup({ editor = true, selection = [], state = {}, answers = [], storage = memoryStorage() } = {}) {
  const log = { toasts: [], writes: [], states: [], tools: [], timers: [], scheduled: 0 };
  const app = { state: { ...state }, setActiveTool: (t) => log.tools.push(t) };
  const listeners = [];
  const queue = [...answers];
  const env = {
    win: { localStorage: null, setTimeout: (fn) => { log.scheduled += 1; log.timers.push(fn); return log.timers.length; }, clearTimeout: () => {} },
    doc: {},
    editor: () => (editor ? { app, drawingUid: "uid000001" } : null),
    listen: (_t, type, handler) => { listeners.push({ type, handler }); return () => { listeners.splice(listeners.findIndex((l) => l.handler === handler), 1); }; },
    need: () => (editor ? { app, drawingUid: "uid000001" } : null),
    selected: () => selection,
    toast: (m) => log.toasts.push(m),
    setAppState: (_ed, patch) => { log.states.push(patch); return true; },
    apply: (_ed, label, next, opts) => { log.writes.push({ label, next: next(selection), opts }); return true; },
    pick: async ({ items }) => { const a = queue.shift(); return items.find((i) => i.id === a) ?? null; },
    form: async () => { const a = queue.shift(); return a === undefined ? null : a; },
  };
  const rows = Object.fromEntries(pens.commands(env, { storage }).map((r) => [r.id, r]));
  const cleanup = pens.setup(env);
  const fire = (type) => { for (const l of listeners.filter((x) => x.type === type)) l.handler({}); const t = log.timers.splice(0); for (const fn of t) fn(); };
  return { rows, log, storage, app, fire, cleanup, listeners };
}

function memoryStorage(initial) {
  const data = new Map(initial ? [["plexus-pens", initial]] : []);
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), data };
}

test("rows, ids and labels", () => {
  const { rows } = setup();
  assert.deepEqual(Object.keys(rows), ["preset", "highlighter", "fine", "marker", "last", "pen-mode", "restyle", "save", "forget", "edit", "toolbar-add"]);
  assert.equal(pens.group, "Pens");
});

test("no editor: nothing happens", async () => {
  const { rows, log } = setup({ editor: false, answers: ["pen"] });
  for (const r of Object.values(rows)) await r.run({});
  assert.deepEqual(log.states, []);
  assert.deepEqual(log.writes, []);
});

test("preset picks, sets app state, switches tool and toasts", async () => {
  const { rows, log } = setup({ answers: ["highlighter"] });
  await rows.preset.run({});
  assert.equal(log.states.length, 1);
  assert.equal(log.states[0].currentItemOpacity, 40);
  assert.equal(log.states[0].currentItemStrokeColor, "#ffd43b");
  assert.ok(!("currentItemRoughness" in log.states[0]) && !("currentItemStrokeStyle" in log.states[0]));
  assert.deepEqual(log.tools, [{ type: "freedraw" }]);
  assert.deepEqual(log.toasts, ["Pen: Highlighter"]);
  assert.deepEqual(log.writes, []);
});

test("cancelled pick writes nothing", async () => {
  const { rows, log } = setup({ answers: [] });
  await rows.preset.run({});
  assert.deepEqual(log.states, []);
  assert.deepEqual(log.tools, []);
});

test("direct rows share the preset path", async () => {
  const { rows, log } = setup();
  rows.fine.run({});
  rows.marker.run({});
  rows.highlighter.run({});
  assert.deepEqual(log.states.map((s) => s.currentItemStrokeWidth), [1, 4, 8]);
  assert.equal(log.tools.length, 3);
});

test("previous pen: toast when none, then switches back", () => {
  const { rows, log } = setup();
  rows.last.run({});
  assert.deepEqual(log.toasts, ["No earlier pen yet"]);
  rows.fine.run({});
  rows.last.run({});
  assert.equal(log.toasts.at(-1), "No earlier pen yet");
  rows.marker.run({});
  rows.last.run({});
  assert.equal(log.states.at(-1).currentItemStrokeWidth, 1);
  rows.last.run({});
  assert.equal(log.states.at(-1).currentItemStrokeWidth, 4);
});

test("pen mode toggles from the editor state", () => {
  const on = setup({ state: { penMode: false } });
  on.rows["pen-mode"].run({});
  assert.deepEqual(on.log.states, [{ penMode: true }]);
  assert.deepEqual(on.log.toasts, ["Pen mode on"]);
  const off = setup({ state: { penMode: true } });
  off.rows["pen-mode"].run({});
  assert.deepEqual(off.log.states, [{ penMode: false }]);
  assert.deepEqual(off.log.toasts, ["Pen mode off"]);
});

test("restyle: nothing or no strokes toasts, strokes get one write, locked are skipped", async () => {
  const none = setup({ selection: [], answers: ["pen"] });
  await none.rows.restyle.run({});
  assert.deepEqual(none.log.toasts, ["Select a freehand stroke first"]);
  assert.deepEqual(none.log.writes, []);

  const wrong = setup({ selection: [baseElement("r", "rectangle", 0, 0, 5, 5)], answers: ["pen"] });
  await wrong.rows.restyle.run({});
  assert.deepEqual(wrong.log.writes, []);

  const locked = setup({ selection: [stroke("l", { locked: true })], answers: ["pen"] });
  await locked.rows.restyle.run({});
  assert.deepEqual(locked.log.writes, []);

  const sel = [stroke("a"), stroke("b", { locked: true }), baseElement("r", "rectangle", 0, 0, 5, 5)];
  const ok = setup({ selection: sel, answers: ["highlighter"] });
  await ok.rows.restyle.run({});
  assert.equal(ok.log.writes.length, 1);
  const [w] = ok.log.writes;
  assert.deepEqual(w.opts, { select: ["a"] });
  assert.equal(w.next[0].opacity, 40);
  assert.equal(w.next[0].strokeWidth, 8);
  assert.equal(w.next[0].strokeColor, "#ffd43b");
  assert.deepEqual(ok.log.toasts, ["Restyled 1 stroke"]);
  assert.equal(w.next[0].version, 2);
  assert.equal(w.next[1].opacity, 100);
  assert.equal(sel[0].opacity, 100);

  const cancelled = setup({ selection: [stroke("a")], answers: [] });
  await cancelled.rows.restyle.run({});
  assert.deepEqual(cancelled.log.writes, []);
});

test("save stores in memory and storage, lists after built-ins, and forget removes", async () => {
  const storage = memoryStorage();
  const { rows, log } = setup({ state: { currentItemStrokeWidth: 3, currentItemOpacity: 80, currentItemStrokeColor: "#112233" }, answers: [{ name: "Mine" }, "custom-mine", "custom-mine"], storage });
  await rows.save.run({});
  assert.deepEqual(log.toasts, ["Saved pen Mine"]);
  const saved = JSON.parse(storage.data.get("plexus-pens"));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].strokeWidth, 3);
  assert.equal(saved[0].color, "#112233");

  await rows.preset.run({});
  assert.equal(log.states.at(-1).currentItemOpacity, 80);

  await rows.forget.run({});
  assert.deepEqual(JSON.parse(storage.data.get("plexus-pens")), []);
  assert.equal(log.toasts.at(-1), "Removed pen Mine");
  await rows.forget.run({});
  assert.equal(log.toasts.at(-1), "No custom pens saved");
});

test("save: cancel, blank and built-in names write nothing", async () => {
  const storage = memoryStorage();
  const cancel = setup({ answers: [], storage });
  await cancel.rows.save.run({});
  const blank = setup({ answers: [{ name: "  " }], storage });
  await blank.rows.save.run({});
  assert.deepEqual(blank.log.toasts, ["Give the pen a name"]);
  const clash = setup({ answers: [{ name: "Marker" }], storage });
  await clash.rows.save.run({});
  assert.deepEqual(clash.log.toasts, ["That name belongs to a built-in pen"]);
  assert.equal(storage.data.has("plexus-pens"), false);
});

test("stored presets load at start and bad storage is ignored", async () => {
  const stored = JSON.stringify([{ id: "custom-x", label: "X", strokeWidth: 7 }]);
  const a = setup({ storage: memoryStorage(stored), answers: ["custom-x"] });
  await a.rows.preset.run({});
  assert.equal(a.log.states[0].currentItemStrokeWidth, 7);
  const b = setup({ storage: memoryStorage("{{{"), answers: ["custom-x"] });
  await b.rows.preset.run({});
  assert.deepEqual(b.log.states, []);
  const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  const c = setup({ storage: throwing, answers: [{ name: "Z" }, "custom-z"] });
  await c.rows.save.run({});
  assert.deepEqual(c.log.toasts, ["Saved pen Z"]);
  await c.rows.preset.run({});
  assert.equal(c.log.states.length, 1);
});

const ink = { currentItemStrokeWidth: 3, currentItemOpacity: 90, currentItemStrokeColor: "#112233" };

test("the stash is taken once, and a colourless pen after a coloured one restores the stashed ink", () => {
  const t = setup({ state: ink });
  t.rows.highlighter.run({});
  assert.equal(t.log.states[0].currentItemStrokeColor, "#ffd43b");
  t.app.state = { ...t.app.state, currentItemStrokeWidth: 8, currentItemOpacity: 40, currentItemStrokeColor: "#ffd43b" };
  t.rows.fine.run({});
  assert.equal(t.log.states[1].currentItemStrokeColor, "#112233");
  t.app.state = { ...t.app.state, ...t.log.states[1] };
  t.rows.marker.run({});
  assert.equal(t.log.states[2].currentItemStrokeColor, "#112233");
  t.app.state = { ...t.app.state, activeTool: { type: "rectangle" } };
  t.fire("pointerup");
  assert.deepEqual(t.log.states.at(-1), ink);
});

test("leaving the freehand tool restores the three values once and clears state; previous pen survives", () => {
  const t = setup({ state: { ...ink, activeTool: { type: "freedraw" } } });
  t.rows.fine.run({});
  t.rows.marker.run({});
  const before = t.log.states.length;
  t.fire("keyup");
  assert.equal(t.log.states.length, before);
  t.app.state = { ...t.app.state, activeTool: { type: "selection" } };
  t.fire("keyup");
  assert.deepEqual(t.log.states.at(-1), ink);
  assert.equal(t.log.states.length, before + 1);
  t.fire("pointerup");
  assert.equal(t.log.states.length, before + 1);
  t.app.state = { ...t.app.state, ...ink };
  t.rows.last.run({});
  assert.equal(t.log.states.at(-1).currentItemStrokeWidth, 1);
  t.app.state = { ...t.app.state, activeTool: { type: "selection" } };
  t.fire("pointerup");
  assert.deepEqual(t.log.states.at(-1), ink);
});

test("no editor or no stash: listeners do nothing and do not throw; cleanup removes them", () => {
  const t = setup({ editor: false });
  assert.doesNotThrow(() => { t.fire("pointerup"); t.fire("keyup"); });
  assert.deepEqual(t.log.states, []);
  assert.equal(t.listeners.length, 2);
  t.cleanup();
  assert.equal(t.listeners.length, 0);
});

test("a pen run with no stash support in state still works", () => {
  const t = setup({ state: {} });
  t.rows.fine.run({});
  assert.equal(t.log.states.length, 1);
  t.app.state = { activeTool: { type: "selection" } };
  t.fire("pointerup");
  assert.deepEqual(t.log.states.at(-1), {});
});

test("with no stash, keyup and pointerup schedule no timer", () => {
  const t = setup({ state: ink });
  t.fire("keyup");
  t.fire("pointerup");
  assert.equal(t.log.scheduled, 0);
  assert.deepEqual(t.log.states, []);
  t.rows.fine.run({});
  t.fire("keyup");
  assert.equal(t.log.scheduled, 1);
});
