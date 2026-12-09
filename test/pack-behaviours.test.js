import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as pack from "../src/packs/behaviours.js";

let n = 0;
const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), backgroundColor: "#ffffff", ...extra });
const arrow = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))),
  points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", ...extra,
});

function makeEnv({ elements = [], selection = [], answers = [], settings = {}, editor = true, state = {} } = {}) {
  const toasts = [];
  const writes = [];
  const selects = [];
  const states = [];
  const handlers = new Map();
  const timers = [];
  const queue = [...answers];
  const body = { tagName: "BODY" };
  const doc = { body, documentElement: { tagName: "HTML" }, activeElement: null };
  const canvas = { matches: () => true };
  const el = { contains: (t) => t === canvas || t === body, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const app = {
    state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, ...state },
    activeTool: "selection",
    getAppState() { return { activeTool: { type: this.activeTool } }; },
    lastViewportPosition: { x: 300, y: 200 },
  };
  let live = elements;
  const ed = editor ? { app, el, drawingUid: "uid000001" } : null;
  const env = {
    doc, win: { setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {} },
    host: { blockInfo: () => null },
    editor: () => ed, need: () => ed,
    all: () => live, live: () => live.filter((e) => !e.isDeleted),
    selectedIds: () => selection,
    selected: (_app, opts) => {
      const ids = new Set(selection);
      const out = live.filter((x) => !x.isDeleted && ids.has(x.id));
      if (opts?.boundText) for (const x of live) if (x.containerId && ids.has(x.containerId)) out.push(x);
      return out;
    },
    settings: () => settings,
    toast: (m, o) => toasts.push([m, o]),
    form: async () => queue.shift() ?? null,
    center: () => ({ x: 400, y: 300 }),
    measure: (s, f) => s.length * f * 0.5,
    newId: () => `id${++n}`,
    apply: (_e, label, next, opts) => { const out = next(live); writes.push({ label, out, opts }); live = out; return true; },
    insert: (_e, label, add) => { writes.push({ label, add, opts: { select: add.map((x) => x.id) } }); live = [...live, ...add]; return true; },
    select: (_e, ids) => { selects.push([...ids]); return true; },
    setAppState: (_e, patch) => { states.push(patch); return true; },
    listen: (target, type, handler) => { handlers.set(type, handler); return () => handlers.delete(type); },
  };
  return { env, toasts, writes, selects, states, handlers, timers, app, canvas, body, setLive: (v) => { live = v; } };
}

const row = (env, id) => pack.commands(env).find((r) => r.id === id);

test("pack shape: ids, group, labels and the when and hint fields", () => {
  const { env } = makeEnv();
  const rows = pack.commands(env);
  assert.equal(pack.id, "behaviours");
  assert.equal(pack.group, "Canvas");
  assert.deepEqual(rows.map((r) => r.id), ["relation-ends", "select-newest", "select-by-age", "toggle-link-text", "blob"]);
  for (const r of rows) {
    assert.ok(r.label && r.label.length <= 30, r.label);
    assert.ok(r.when === "any" || typeof r.when === "object");
    assert.ok(r.hint && r.hint.length <= 60, r.hint);
    assert.equal(typeof r.run, "function");
  }
  assert.deepEqual(rows[0].when, { min: 1, types: ["arrow", "line"] });
  assert.deepEqual(rows[3].when, { min: 1, types: ["text"] });
});

test("relation ends: no editor, nothing selected, cancelled form write nothing", async () => {
  const none = makeEnv({ editor: false });
  none.env.need = () => null;
  await row(none.env, "relation-ends").run();
  assert.equal(none.writes.length, 0);
  const empty = makeEnv({ elements: [rect("r", 0, 0)], selection: ["r"] });
  await row(empty.env, "relation-ends").run();
  assert.deepEqual(empty.toasts.map((t) => t[0]), ["Select an arrow first"]);
  const cancelled = makeEnv({ elements: [arrow("a", 0, 0, [[0, 0], [200, 0]])], selection: ["a"], answers: [null] });
  await row(cancelled.env, "relation-ends").run();
  assert.equal(cancelled.writes.length, 0);
});

test("relation ends: one write that sets the ends and selects the arrow", async () => {
  const t = makeEnv({ elements: [arrow("a", 0, 0, [[0, 0], [200, 0]])], selection: ["a"], answers: [{ start: "one", end: "zero-or-many" }] });
  await row(t.env, "relation-ends").run();
  assert.equal(t.writes.length, 1);
  assert.deepEqual(t.writes[0].opts.select, ["a"]);
  const arrowOut = t.writes[0].out.find((e) => e.id === "a");
  assert.equal(arrowOut.startArrowhead, "bar");
  assert.equal(arrowOut.endArrowhead, null);
  assert.equal(t.writes[0].out.filter((e) => e.customData?.plexus?.cardinality).length, 3);
  const again = makeEnv({ elements: t.writes[0].out, selection: ["a"], answers: [{ start: "keep", end: "many" }] });
  await row(again.env, "relation-ends").run();
  assert.equal(again.writes[0].out.filter((e) => e.customData?.plexus?.cardinality && !e.isDeleted).length, 2);
  const keep = makeEnv({ elements: [arrow("a", 0, 0, [[0, 0], [200, 0]])], selection: ["a"], answers: [{ start: "keep", end: "keep" }] });
  await row(keep.env, "relation-ends").run();
  assert.equal(keep.writes.length, 0);
  assert.deepEqual(keep.toasts.map((x) => x[0]), ["Choose a start or an end"]);
});

test("select newest and select by age", async () => {
  const els = [rect("a", 0, 0, 10, 10, { updated: Date.now() - 3600000 }), rect("b", 0, 0, 10, 10, { updated: Date.now() - 1000 })];
  const t = makeEnv({ elements: els });
  row(t.env, "select-newest").run();
  assert.deepEqual(t.selects, [["b"]]);
  assert.equal(t.writes.length, 0);
  const e = makeEnv({ elements: [] });
  row(e.env, "select-newest").run();
  assert.deepEqual(e.toasts.map((x) => x[0]), ["Nothing to select"]);
  const age = makeEnv({ elements: els, answers: [{ minutes: 5 }] });
  await row(age.env, "select-by-age").run();
  assert.deepEqual(age.selects, [["b"]]);
  const bad = makeEnv({ elements: els, answers: [{ minutes: "x" }] });
  await row(bad.env, "select-by-age").run();
  assert.equal(bad.selects.length, 0);
  assert.equal(bad.toasts[0][0], "Enter a number of minutes");
  const cancelled = makeEnv({ elements: els, answers: [null] });
  await row(cancelled.env, "select-by-age").run();
  assert.equal(cancelled.selects.length + cancelled.toasts.length, 0);
  const none = makeEnv({ elements: els, answers: [{ minutes: 0.0001 }] });
  await row(none.env, "select-by-age").run();
  assert.equal(none.toasts[0][0], "Nothing changed in that time");
});

test("toggle link text: toasts without a text, flips and flips back in one write each", () => {
  const none = makeEnv({ elements: [rect("r", 0, 0)], selection: ["r"] });
  row(none.env, "toggle-link-text").run();
  assert.deepEqual(none.toasts.map((x) => x[0]), ["Select a text first"]);
  const txt = { ...baseElement("t", "text", 0, 0, 100, 25), text: "see [[Alpha]]", originalText: "see [[Alpha]]", fontSize: 20, lineHeight: 1.25, textAlign: "left", autoResize: true };
  const t = makeEnv({ elements: [txt], selection: ["t"] });
  row(t.env, "toggle-link-text").run();
  assert.equal(t.writes.length, 1);
  assert.equal(t.writes[0].out[0].text, "see Alpha");
  row(t.env, "toggle-link-text").run();
  assert.equal(t.writes[1].out[0].text, "see [[Alpha]]");
  const plain = makeEnv({ elements: [{ ...txt, text: "x", originalText: "x" }], selection: ["t"] });
  row(plain.env, "toggle-link-text").run();
  assert.equal(plain.writes.length, 0);
  assert.deepEqual(plain.toasts.map((x) => x[0]), ["No links in that text"]);
  const locked = makeEnv({ elements: [{ ...txt, locked: true }], selection: ["t"] });
  row(locked.env, "toggle-link-text").run();
  assert.equal(locked.writes.length, 0);
});

test("blob: one insert, form cancel writes nothing, bad numbers toast", async () => {
  const t = makeEnv({ answers: [{ size: 200, wobble: 10, seed: 5 }] });
  await row(t.env, "blob").run();
  assert.equal(t.writes.length, 1);
  assert.equal(t.writes[0].add[0].type, "line");
  const c = makeEnv({ answers: [null] });
  await row(c.env, "blob").run();
  assert.equal(c.writes.length, 0);
  const bad = makeEnv({ answers: [{ size: "x", wobble: 10, seed: 5 }] });
  await row(bad.env, "blob").run();
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
  const d = makeEnv({ answers: [{}] });
  await row(d.env, "blob").run();
  assert.equal(d.writes.length, 1);
});

test("setup registers five listeners and cleanup removes every one", () => {
  const t = makeEnv();
  const off = pack.setup(t.env);
  assert.deepEqual([...t.handlers.keys()].sort(), ["drop", "keydown", "paste", "pointerdown", "pointerup"]);
  off();
  assert.equal(t.handlers.size, 0);
});

test("unlocked wins: click on a locked shape over an unlocked one selects the unlocked one", () => {
  const els = [rect("under", 0, 0), rect("over", 0, 0, 100, 60, { locked: true })];
  const t = makeEnv({ elements: els });
  pack.setup(t.env);
  const ev = (extra) => ({ button: 0, target: t.canvas, clientX: 50, clientY: 30, ...extra });
  t.handlers.get("pointerdown")(ev({}));
  t.handlers.get("pointerup")(ev({}));
  assert.equal(t.timers.length, 1);
  t.timers[0]();
  assert.deepEqual(t.selects, [["under"]]);
});

test("unlocked wins: does nothing with modifiers, after a drag, with another tool or without a locked shape", () => {
  const els = [rect("under", 0, 0), rect("over", 0, 0, 100, 60, { locked: true })];
  const t = makeEnv({ elements: els });
  pack.setup(t.env);
  const ev = (extra) => ({ button: 0, target: t.canvas, clientX: 50, clientY: 30, ...extra });
  t.handlers.get("pointerdown")(ev({ altKey: true }));
  t.handlers.get("pointerup")(ev({ altKey: true }));
  t.handlers.get("pointerdown")(ev({}));
  t.handlers.get("pointerup")(ev({ clientX: 90 }));
  t.app.activeTool = "rectangle";
  t.handlers.get("pointerdown")(ev({}));
  t.handlers.get("pointerup")(ev({}));
  assert.equal(t.timers.length, 0);
  t.app.activeTool = "selection";
  const plain = makeEnv({ elements: [rect("a", 0, 0), rect("b", 0, 0)] });
  pack.setup(plain.env);
  plain.handlers.get("pointerdown")({ button: 0, target: plain.canvas, clientX: 50, clientY: 30 });
  plain.handlers.get("pointerup")({ button: 0, target: plain.canvas, clientX: 50, clientY: 30 });
  plain.timers[0]?.();
  assert.equal(plain.selects.length, 0);
  const off = { button: 0, target: { matches: () => false }, clientX: 50, clientY: 30 };
  t.handlers.get("pointerdown")(off);
  t.handlers.get("pointerup")(off);
  assert.equal(t.timers.length, 0);
});

const key = (t, extra = {}) => {
  const e = { key: "ArrowRight", altKey: true, target: t.body, preventDefault() { this.stopped = true; }, stopImmediatePropagation() { this.halted = true; }, ...extra };
  t.handlers.get("keydown")(e);
  return e;
};

test("Alt+Arrow selects the next shape, scrolls it into view and claims the key", () => {
  const els = [rect("s", 0, 0), rect("far", 3000, 0)];
  const t = makeEnv({ elements: els, selection: ["s"] });
  pack.setup(t.env);
  const e = key(t);
  assert.deepEqual(t.selects, [["far"]]);
  assert.equal(e.stopped, true);
  assert.equal(e.halted, true);
  assert.equal(t.states.length, 1);
  assert.ok(Number.isFinite(t.states[0].scrollX));
});

test("Alt+Arrow stays out of the way: no neighbour, two selected, text editing, other modifiers, cards", () => {
  const els = [rect("s", 0, 0), rect("n", 300, 0)];
  const lone = makeEnv({ elements: [rect("s", 0, 0)], selection: ["s"] });
  pack.setup(lone.env);
  assert.equal(key(lone).stopped, undefined);
  const two = makeEnv({ elements: els, selection: ["s", "n"] });
  pack.setup(two.env);
  assert.equal(key(two).stopped, undefined);
  const editing = makeEnv({ elements: els, selection: ["s"], state: { editingTextElement: {} } });
  pack.setup(editing.env);
  assert.equal(key(editing).stopped, undefined);
  const mods = makeEnv({ elements: els, selection: ["s"] });
  pack.setup(mods.env);
  assert.equal(key(mods, { shiftKey: true }).stopped, undefined);
  assert.equal(key(mods, { altKey: false }).stopped, undefined);
  assert.equal(key(mods, { key: "a" }).stopped, undefined);
  assert.equal(key(mods, { defaultPrevented: true }).stopped, undefined);
  assert.equal(key(mods, { target: { tagName: "INPUT" } }).stopped, undefined);
  assert.equal(mods.selects.length, 0);
  const card = rect("c", 0, 0, 100, 60, { customData: { plexus: { embed: "((abcdefghi))" } } });
  const cards = makeEnv({ elements: [card, rect("n", 300, 0)], selection: ["c"] });
  pack.setup(cards.env);
  assert.equal(key(cards).stopped, undefined);
  const cardsOff = makeEnv({ elements: [card, rect("n", 300, 0)], selection: ["c"], settings: { cardAltArrows: false } });
  pack.setup(cardsOff.env);
  assert.equal(key(cardsOff).stopped, true);
});

const pasteEvent = (t, text, extra = {}) => {
  const e = {
    target: t.body, clipboardData: { types: ["text/plain"], getData: () => text },
    preventDefault() { this.stopped = true; }, stopImmediatePropagation() {}, ...extra,
  };
  t.handlers.get("paste")(e);
  return e;
};

test("multi-line paste makes one text and offers Split into lines; the split is one write", () => {
  const t = makeEnv();
  pack.setup(t.env);
  const e = pasteEvent(t, "first\nsecond\nthird");
  assert.equal(e.stopped, true);
  assert.equal(t.writes.length, 1);
  assert.equal(t.writes[0].add.length, 1);
  assert.equal(t.writes[0].add[0].text, "first\nsecond\nthird");
  const [message, opts] = t.toasts[0];
  assert.equal(message, "Pasted as one text");
  assert.equal(opts.action.label, "Split into lines");
  opts.action.run();
  assert.equal(t.writes.length, 2);
  assert.equal(t.writes[1].out.filter((x) => !x.isDeleted && x.type === "text").length, 3);
  assert.equal(t.writes[1].opts.select.length, 3);
  t.toasts.length = 0;
  pasteEvent(t, "x\ny");
  t.toasts[0][1].action.run();
});

test("after a split the next multi-line paste goes in as lines with a way back", () => {
  const t = makeEnv();
  pack.setup(t.env);
  pasteEvent(t, "a\nb");
  t.toasts[0][1].action.run();
  t.toasts.length = 0;
  pasteEvent(t, "c\nd");
  const live = t.writes[t.writes.length - 1].out.filter((x) => !x.isDeleted && x.type === "text");
  assert.ok(live.length >= 4);
  const [message, opts] = t.toasts[0];
  assert.equal(message, "Pasted as separate lines");
  assert.equal(opts.action.label, "Paste as one");
  opts.action.run();
  const after = t.writes[t.writes.length - 1].out.filter((x) => !x.isDeleted && x.type === "text");
  assert.equal(after.length, live.length - 2 + 1);
  t.toasts.length = 0;
  pasteEvent(t, "e\nf");
  assert.equal(t.toasts[0][0], "Pasted as one text");
});

test("multi-line paste leaves everything else alone", () => {
  const cases = [
    ["one line", {}, {}],
    ["a\nb", { settings: { pasteMultiline: "lines" } }, {}],
    ["a\nb", {}, { target: { tagName: "TEXTAREA" } }],
    ["a\nb", {}, { clipboardData: { types: ["text/plain", "Files"], getData: () => "a\nb" } }],
    ["a\nb", {}, { clipboardData: { types: ["text/plain", "application/vnd.excalidraw+json"], getData: () => "a\nb" } }],
    ['{"type":"excalidraw/clipboard",\n"elements":[]}', {}, {}],
    ["a\nb", { state: { editingTextElement: {} } }, {}],
    ["a\nb", { editor: false }, {}],
  ];
  for (const [text, opts, extra] of cases) {
    const t = makeEnv(opts);
    pack.setup(t.env);
    const e = pasteEvent(t, text, extra);
    assert.equal(e.stopped, undefined, JSON.stringify([text, extra]));
    assert.equal(t.writes.length, 0);
  }
  const t = makeEnv();
  pack.setup(t.env);
  t.handlers.get("paste")({ target: t.body });
  assert.equal(t.writes.length, 0);
});

test("pasteMultiline one: one text and no toast", () => {
  const t = makeEnv({ settings: { pasteMultiline: "one" } });
  pack.setup(t.env);
  pasteEvent(t, "a\nb");
  assert.equal(t.writes.length, 1);
  assert.equal(t.toasts.length, 0);
});

const dropEvent = (t, map, extra = {}) => {
  const e = {
    target: t.canvas, clientX: 200, clientY: 100, dataTransfer: { types: Object.keys(map), getData: (k) => map[k] ?? "" },
    preventDefault() { this.stopped = true; }, stopImmediatePropagation() {}, ...extra,
  };
  t.handlers.get("drop")(e);
  return e;
};

test("URL drop adds a link card at the drop point; Shift adds linked text", () => {
  const t = makeEnv();
  pack.setup(t.env);
  const e = dropEvent(t, { "text/uri-list": "https://example.com/page", "text/plain": "https://example.com/page" });
  assert.equal(e.stopped, true);
  assert.equal(t.writes.length, 1);
  const rectEl = t.writes[0].add.find((x) => x.type === "rectangle");
  assert.equal(rectEl.link, "https://example.com/page");
  assert.ok(Math.abs(rectEl.x + rectEl.width / 2 - 200) < 1);
  dropEvent(t, { "text/plain": "https://example.com/two" }, { shiftKey: true });
  assert.equal(t.writes[1].add.length, 1);
  assert.equal(t.writes[1].add[0].type, "text");
  assert.equal(t.writes[1].add[0].link, "https://example.com/two");
});

test("URL drop ignores files, Roam drags, plain words, other targets and a closed drawing", () => {
  const cases = [
    [{ Files: "", "text/plain": "https://example.com" }, {}, {}],
    [{ "roam/block-uid-list": "abcdefghi", "text/plain": "https://example.com" }, {}, {}],
    [{ "application/x-plexus-ref": "x", "text/plain": "https://example.com" }, {}, {}],
    [{ "text/plain": "just words" }, {}, {}],
    [{ "text/plain": "https://example.com" }, {}, { target: { tagName: "DIV" } }],
    [{ "text/plain": "https://example.com" }, { editor: false }, {}],
    [{ "text/html": "<b>x</b>" }, {}, {}],
  ];
  for (const [map, opts, extra] of cases) {
    const t = makeEnv(opts);
    pack.setup(t.env);
    const e = dropEvent(t, map, extra);
    assert.equal(e.stopped, undefined, JSON.stringify(map));
    assert.equal(t.writes.length, 0);
  }
  const t = makeEnv();
  pack.setup(t.env);
  t.handlers.get("drop")({ target: t.canvas });
  assert.equal(t.writes.length, 0);
});
