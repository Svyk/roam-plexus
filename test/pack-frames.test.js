import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as frames from "../src/packs/frames.js";
import * as modes from "../src/packs/modes.js";

const frame = (id, x, y, extra = {}) => ({ ...baseElement(id, "frame", x, y, 100, 100), name: null, ...extra });
const rect = (id, x, y, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 10, 10), ...extra });

function setup({ elements = [], selection = [], editor = true, answers = [], state = { width: 1000, height: 800, scrollX: 0, scrollY: 0, zoom: { value: 1 } } } = {}) {
  const toasts = [];
  const writes = [];
  const states = [];
  const selects = [];
  const queue = [...answers];
  const ed = { app: { state }, drawingUid: "uid000001" };
  const env = {
    need: () => (editor ? ed : null),
    all: () => elements,
    live: () => elements.filter((e) => !e.isDeleted),
    selectedIds: () => selection,
    toast: (m) => toasts.push(m),
    form: async ({ fields = [] } = {}) => { const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(fields.map((f) => [f.key, f.value])), ...a }; },
    pick: async ({ items }) => { const a = queue.shift(); return typeof a === "number" ? items[a] ?? null : items.find((i) => i.id === a) ?? null; },
    apply: (_ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
    setAppState: (_ed, patch) => { states.push(patch); return true; },
    select: (_ed, ids) => selects.push(ids),
  };
  const cmd = (pack, id) => pack.commands(env).find((r) => r.id === id);
  return { env, toasts, writes, states, selects, cmd };
}

const four = () => [frame("a", 0, 0), frame("b", 300, 0), frame("c", 600, 0), frame("d", 900, 0)];

test("labels are unique and every row has an id, label and run", () => {
  const { env } = setup();
  const rows = [...frames.commands(env), ...modes.commands(env)];
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  assert.equal(frames.commands(env).length, 8);
  assert.equal(modes.commands(env).length, 7);
  for (const r of rows) assert.ok(r.id && r.label && typeof r.run === "function");
});

test("every frame command stops quietly with no editor", async () => {
  for (const id of ["go", "next", "prev", "rename", "number", "fit", "tidy", "select-empty"]) {
    const t = setup({ editor: false });
    await t.cmd(frames, id).run({});
    assert.deepEqual(t.toasts, []);
    assert.equal(t.writes.length + t.states.length + t.selects.length, 0);
  }
});

test("with no frames the navigation and layout commands toast and write nothing", async () => {
  for (const id of ["go", "next", "prev", "number", "tidy", "select-empty"]) {
    const t = setup({ elements: [rect("r", 0, 0)], answers: [{}, {}] });
    await t.cmd(frames, id).run({});
    assert.deepEqual(t.toasts, ["No frames in this drawing"], id);
    assert.equal(t.writes.length + t.states.length + t.selects.length, 0, id);
  }
});

test("go zooms to the picked frame and selects it; a cancelled pick does nothing", async () => {
  const t = setup({ elements: four(), answers: ["c"] });
  await t.cmd(frames, "go").run({});
  assert.deepEqual(t.selects, [["c"]]);
  assert.ok(Number.isFinite(t.states[0].zoom.value));
  const n = setup({ elements: four(), answers: [null] });
  await n.cmd(frames, "go").run({});
  assert.equal(n.states.length + n.selects.length, 0);
});

test("next and previous step from the selection and wrap", async () => {
  const n = setup({ elements: four(), selection: ["d"] });
  await n.cmd(frames, "next").run({});
  assert.deepEqual(n.selects, [["a"]]);
  const p = setup({ elements: four(), selection: ["a"] });
  await p.cmd(frames, "prev").run({});
  assert.deepEqual(p.selects, [["d"]]);
  const near = setup({ elements: four(), state: { width: 100, height: 100, scrollX: -640, scrollY: 0, zoom: { value: 1 } } });
  await near.cmd(frames, "next").run({});
  assert.deepEqual(near.selects, [["d"]]);
});

test("rename needs exactly one frame, then writes one step and keeps it selected", async () => {
  const none = setup({ elements: four(), selection: [] });
  await none.cmd(frames, "rename").run({});
  assert.deepEqual(none.toasts, ["Select one frame first"]);
  const ok = setup({ elements: four(), selection: ["b"], answers: [{ name: "  Intro " }] });
  await ok.cmd(frames, "rename").run({});
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out.find((e) => e.id === "b").name, "Intro");
  assert.deepEqual(ok.writes[0].opts, { select: ["b"] });
  const cancel = setup({ elements: four(), selection: ["b"], answers: [null] });
  await cancel.cmd(frames, "rename").run({});
  assert.equal(cancel.writes.length, 0);
  const locked = setup({ elements: [frame("a", 0, 0, { locked: true })], selection: ["a"] });
  await locked.cmd(frames, "rename").run({});
  assert.deepEqual(locked.toasts, ["That frame is locked"]);
});

test("number renames all frames in reading order, or only the selected ones when two or more", async () => {
  const all = setup({ elements: four(), answers: [{}] });
  await all.cmd(frames, "number").run({});
  assert.equal(all.writes.length, 1);
  assert.deepEqual(["a", "b", "c", "d"].map((id) => all.writes[0].out.find((e) => e.id === id).name), ["1", "2", "3", "4"]);
  const some = setup({ elements: four(), selection: ["d", "b"], answers: [{ prefix: "Step", start: 5 }] });
  await some.cmd(frames, "number").run({});
  const out = some.writes[0].out;
  assert.equal(out.find((e) => e.id === "b").name, "Step 5");
  assert.equal(out.find((e) => e.id === "d").name, "Step 6");
  assert.equal(out.find((e) => e.id === "a").name, null);
  const bad = setup({ elements: four(), answers: [{ start: "x" }] });
  await bad.cmd(frames, "number").run({});
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
  const cancel = setup({ elements: four(), answers: [null] });
  await cancel.cmd(frames, "number").run({});
  assert.equal(cancel.writes.length, 0);
});

test("fit resizes frames with contents and counts the empty ones", async () => {
  const els = [frame("a", 0, 0), frame("b", 300, 0), rect("r", 20, 30, { frameId: "a" })];
  const t = setup({ elements: els, selection: ["a", "b"], answers: [{}] });
  await t.cmd(frames, "fit").run({});
  assert.equal(t.writes.length, 1);
  const a = t.writes[0].out.find((e) => e.id === "a");
  assert.deepEqual([a.x, a.y, a.width, a.height], [-4, 6, 58, 58]);
  assert.deepEqual(t.toasts, ["1 empty frame skipped"]);
  const empty = setup({ elements: [frame("b", 0, 0)], selection: ["b"], answers: [{}] });
  await empty.cmd(frames, "fit").run({});
  assert.equal(empty.writes.length, 0);
  assert.deepEqual(empty.toasts, ["Those frames have no contents"]);
  const nosel = setup({ elements: four() });
  await nosel.cmd(frames, "fit").run({});
  assert.deepEqual(nosel.toasts, ["Select a frame first"]);
  const cancel = setup({ elements: four(), selection: ["a"], answers: [null] });
  await cancel.cmd(frames, "fit").run({});
  assert.equal(cancel.writes.length, 0);
  const bad = setup({ elements: four(), selection: ["a"], answers: [{ padding: -3 }] });
  await bad.cmd(frames, "fit").run({});
  assert.equal(bad.writes.length, 0);
});

test("tidy lays frames out in a grid in one step", async () => {
  const els = [...four(), rect("r", 310, 10, { frameId: "b" })];
  const t = setup({ elements: els, answers: [{ columns: 2, gap: 20 }] });
  await t.cmd(frames, "tidy").run({});
  assert.equal(t.writes.length, 1);
  const out = t.writes[0].out;
  assert.deepEqual([out.find((e) => e.id === "b").x, out.find((e) => e.id === "c").x, out.find((e) => e.id === "c").y], [120, 0, 120]);
  assert.equal(out.find((e) => e.id === "r").x, 130);
  const done = setup({ elements: [frame("a", 0, 0)], answers: [{}] });
  await done.cmd(frames, "tidy").run({});
  assert.equal(done.writes.length, 0);
  const bad = setup({ elements: four(), answers: [{ columns: 0 }] });
  await bad.cmd(frames, "tidy").run({});
  assert.equal(bad.writes.length, 0);
  const cancel = setup({ elements: four(), answers: [null] });
  await cancel.cmd(frames, "tidy").run({});
  assert.equal(cancel.writes.length, 0);
});

test("select empty frames", async () => {
  const t = setup({ elements: [...four(), rect("r", 1, 1, { frameId: "a" })] });
  await t.cmd(frames, "select-empty").run({});
  assert.deepEqual(t.selects, [["b", "c", "d"]]);
  const full = setup({ elements: [frame("a", 0, 0), rect("r", 1, 1, { frameId: "a" })] });
  await full.cmd(frames, "select-empty").run({});
  assert.deepEqual(full.toasts, ["Every frame has contents"]);
});

test("mode toggles read the current value and toast the new one", () => {
  const t = setup({ state: { viewModeEnabled: false, zenModeEnabled: true, objectsSnapModeEnabled: undefined } });
  t.cmd(modes, "view-mode").run();
  t.cmd(modes, "zen-mode").run();
  t.cmd(modes, "grid-snap").run();
  assert.deepEqual(t.states, [{ viewModeEnabled: true }, { zenModeEnabled: false }, { objectsSnapModeEnabled: true }]);
  assert.deepEqual(t.toasts, ["View mode on", "Zen mode off", "Snap to objects on"]);
  const off = setup({ state: { viewModeEnabled: true } });
  off.cmd(modes, "view-mode").run();
  assert.deepEqual(off.toasts, ["View mode off"]);
  const none = setup({ editor: false });
  for (const id of ["view-mode", "zen-mode", "grid-snap", "stats"]) none.cmd(modes, id).run();
  assert.equal(none.states.length, 0);
});

test("canvas stats toggles stats.open, or says it is not available", () => {
  const t = setup({ state: { stats: { open: false, panels: 3 } } });
  t.cmd(modes, "stats").run();
  assert.deepEqual(t.states, [{ stats: { open: true, panels: 3 } }]);
  const n = setup({ state: {} });
  n.cmd(modes, "stats").run();
  assert.deepEqual(n.toasts, ["Not available here"]);
  assert.equal(n.states.length, 0);
});

test("frame display toggles flip one key and keep the others", () => {
  const fr = { enabled: true, clip: true, name: true, outline: false };
  const t = setup({ state: { frameRendering: fr } });
  t.cmd(modes, "frame-names").run();
  t.cmd(modes, "frame-outlines").run();
  t.cmd(modes, "frame-clip").run();
  assert.deepEqual(t.states, [
    { frameRendering: { enabled: true, clip: true, name: false, outline: false } },
    { frameRendering: { enabled: true, clip: true, name: true, outline: true } },
    { frameRendering: { enabled: true, clip: false, name: true, outline: false } },
  ]);
  assert.deepEqual(t.toasts, ["Frame names off", "Frame outlines on", "Clip frame contents off"]);
  const n = setup({ state: {} });
  for (const id of ["frame-names", "frame-outlines", "frame-clip"]) n.cmd(modes, id).run();
  assert.deepEqual(n.toasts, ["Not available here", "Not available here", "Not available here"]);
  assert.equal(n.states.length, 0);
  const none = setup({ editor: false, state: { frameRendering: fr } });
  for (const id of ["frame-names", "frame-outlines", "frame-clip"]) none.cmd(modes, id).run();
  assert.equal(none.states.length, 0);
});
