import assert from "node:assert/strict";
import test from "node:test";

import { createPackEnv, createEditorEvents } from "../src/packs/env.js";
import { baseElement } from "../src/model/embeds.js";

const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 0, 0, 10, 10), ...extra });

function setup({ elements = [], selection = [], editor = "ok", guardResult = true, guardThrows = false, extra = {} } = {}) {
  const toasts = [];
  const writes = [];
  const app = {
    getSceneElementsIncludingDeleted: () => elements,
    state: { scrollX: 10, scrollY: -20, zoom: { value: 2 }, width: 800, height: 600 },
  };
  const ed = editor === "ok" ? { app, drawingUid: "uid000001" } : editor === "nouid" ? { app, drawingUid: null } : editor === "throws" ? "throws" : null;
  const native = {
    activeEditor: () => { if (ed === "throws") throw new Error("dom"); return ed; },
    selectedElementIds: () => selection,
  };
  const guard = { guardedWrite: (a, opts) => { if (guardThrows) throw new Error("write"); writes.push({ a, opts }); return guardResult; } };
  const toaster = { show: (m, o) => toasts.push([m, o]) };
  const env = createPackEnv({ doc: {}, native, guard, toaster, measure: (t, s) => t.length * s, host: "H", api: "A", getSettings: () => ({ s: 1 }), ...extra });
  return { env, app, toasts, writes, ed };
}

test("env is frozen and exposes doc, host, api and settings", () => {
  const { env } = setup();
  assert.ok(Object.isFrozen(env));
  assert.equal(env.host, "H");
  assert.equal(env.api, "A");
  assert.deepEqual(env.settings(), { s: 1 });
});

test("editor never throws; need toasts for no editor and for no drawing uid", () => {
  const a = setup({ editor: "throws" });
  assert.equal(a.env.editor(), null);
  assert.equal(a.env.need(), null);
  assert.deepEqual(a.toasts, [["Open a drawing full-screen first", { kind: "error" }]]);
  const b = setup({ editor: "nouid" });
  assert.equal(b.env.need(), null);
  assert.deepEqual(b.toasts, [["Could not identify this drawing", { kind: "error" }]]);
  const c = setup();
  assert.equal(c.env.need(), c.ed);
  assert.deepEqual(c.toasts, []);
});

test("all, live, selectedIds and selected follow the scene order and expand groups", () => {
  const els = [rect("a", { groupIds: ["g"] }), rect("x", { isDeleted: true }), rect("b", { groupIds: ["g"] }), rect("c")];
  const { env, app } = setup({ elements: els, selection: ["b"] });
  assert.equal(env.all(app).length, 4);
  assert.deepEqual(env.live(app).map((e) => e.id), ["a", "b", "c"]);
  assert.deepEqual(env.selectedIds(app), ["b"]);
  assert.deepEqual(env.selected(app).map((e) => e.id), ["a", "b"]);
  assert.deepEqual(env.selected(app, { groups: false }).map((e) => e.id), ["b"]);
});

test("needSelection returns the selection or toasts when too few", () => {
  const els = [rect("a"), rect("b")];
  const one = setup({ elements: els, selection: ["a"] });
  assert.equal(one.env.needSelection(one.ed).length, 1);
  assert.equal(one.env.needSelection(one.ed, { min: 2, message: "Pick two" }), null);
  assert.deepEqual(one.toasts, [["Pick two", undefined]]);
  const none = setup({ elements: els });
  assert.equal(none.env.needSelection(none.ed), null);
  assert.equal(none.toasts[0][0], "Select something first");
});

test("apply passes the guarded write arguments and the selection", () => {
  const { env, ed, writes } = setup();
  assert.equal(env.apply(ed, "Do", [1]), true);
  assert.deepEqual(writes[0].opts, { drawingUid: "uid000001", label: "Do", captureUpdate: "IMMEDIATELY", next: [1] });
  env.apply(ed, "Sel", () => [], { select: ["a", "b"] });
  assert.deepEqual(writes[1].opts.appState, { selectedElementIds: { a: true, b: true }, selectedGroupIds: {} });
  env.apply(ed, "State", [], { appState: { x: 1 } });
  assert.deepEqual(writes[2].opts.appState, { x: 1 });
  env.apply(ed, "Quiet", [], { undo: false });
  assert.equal(writes[3].opts.captureUpdate, "NEVER");
});

test("apply returns false without a toast when the guard refuses, and toasts when it throws", () => {
  const refused = setup({ guardResult: false });
  assert.equal(refused.env.apply(refused.ed, "x", []), false);
  assert.deepEqual(refused.toasts, []);
  const bad = setup({ guardThrows: true });
  const warn = console.warn;
  const warned = [];
  console.warn = (...a) => warned.push(a);
  try {
    assert.equal(bad.env.apply(bad.ed, "x", []), false);
  } finally { console.warn = warn; }
  assert.equal(warned[0][0], "[plexus] pack write failed");
  assert.deepEqual(bad.toasts, [["Could not change the drawing", { kind: "error" }]]);
});

test("insert appends the elements and selects the ones without a container", () => {
  const { env, ed, writes } = setup();
  const added = [rect("a"), rect("t", { containerId: "a" })];
  assert.equal(env.insert(ed, "Add", added), true);
  assert.deepEqual(writes[0].opts.next([rect("old")]).map((e) => e.id), ["old", "a", "t"]);
  assert.deepEqual(writes[0].opts.appState.selectedElementIds, { a: true });
  env.insert(ed, "Quiet", added, { select: false });
  assert.equal(writes[1].opts.appState, undefined);
});

test("form wraps openForm with doc and zIndex and resolves with the values or null", async () => {
  let spec;
  const submit = setup({ extra: { zIndex: () => 777, openForm: (s) => { spec = s; s.onSubmit({ n: 3 }); s.onClose(); return {}; } } });
  assert.deepEqual(await submit.env.form({ title: "T", fields: [] }), { n: 3 });
  assert.equal(spec.zIndex, 777);
  assert.equal(spec.title, "T");
  assert.ok(spec.doc);
  const cancel = setup({ extra: { openForm: (s) => { s.onClose(); return {}; } } });
  assert.equal(await cancel.env.form({}), null);
  const failed = setup({ extra: { openForm: () => null } });
  assert.equal(await failed.env.form({}), null);
});

test("pick resolves the chosen item, or null when the list closes unchosen", async () => {
  const items = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
  const chosen = setup({
    extra: { openList: ({ commands, onClose }) => { onClose(); commands[1].run(); return {}; } },
  });
  assert.equal(await chosen.env.pick({ title: "T", items }), items[1]);
  const closed = setup({ extra: { openList: ({ onClose }) => { onClose(); return {}; } } });
  assert.equal(await closed.env.pick({ items }), null);
  const failed = setup({ extra: { openList: () => { throw new Error("x"); } } });
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(await failed.env.pick({ items }), null); } finally { console.warn = warn; }
});

test("measure uses the injected measurer and falls back to an estimate", () => {
  assert.equal(setup().env.measure("abc", 10), 30);
  const noMeasure = createPackEnv({ doc: {}, native: {}, guard: {}, toaster: {} });
  assert.equal(noMeasure.measure("abcd", 10), 24);
  const bad = createPackEnv({ doc: {}, native: {}, guard: {}, toaster: {}, measure: () => NaN });
  assert.equal(bad.measure("ab", 10), 12);
});

test("newId gives long unique ids even with a constant random source", () => {
  const { env } = setup({ extra: { rnd: () => 0.5 } });
  const ids = new Set(Array.from({ length: 50 }, () => env.newId()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.match(id, /^plx[0-9a-z]{16,}$/);
});

test("center is the scene point under the viewport centre", () => {
  const { env, app } = setup();
  assert.deepEqual(env.center(app), { x: 800 / 2 / 2 - 10, y: 600 / 2 / 2 + 20 });
});

test("toast falls back to console.warn without a toaster", () => {
  const env = createPackEnv({ doc: {}, native: { activeEditor: () => null }, guard: null, toaster: null });
  const warn = console.warn;
  const warned = [];
  console.warn = (...a) => warned.push(a);
  try {
    assert.equal(env.need(), null);
    assert.equal(env.apply({ app: {}, drawingUid: "u" }, "x", []), false);
  } finally { console.warn = warn; }
  assert.equal(warned[0][1], "Open a drawing full-screen first");
});

test("plexus() prefers the getter, falls back to the window, else null, and never throws", () => {
  const api = { dropSubgraph() {} };
  const win = { RoamPlexus: { w: 1 } };
  assert.equal(setup({ extra: { getPublicApi: () => api, doc: { defaultView: win } } }).env.plexus(), api);
  assert.deepEqual(setup({ extra: { doc: { defaultView: win } } }).env.plexus(), { w: 1 });
  assert.deepEqual(setup({ extra: { getPublicApi: () => null, doc: { defaultView: win } } }).env.plexus(), { w: 1 });
  assert.equal(setup().env.plexus(), null);
  assert.equal(setup({ extra: { getPublicApi: () => { throw new Error("x"); } } }).env.plexus(), null);
});

const tick = () => new Promise((r) => setTimeout(r, 5));
const quiet = (fn) => {
  const orig = console.warn;
  console.warn = () => {};
  try { return fn(); } finally { console.warn = orig; }
};

test("onEditorOpen fires with the editor, unsubscribes, and a throwing handler does not stop the next", () => {
  const editorEvents = createEditorEvents();
  const { env, ed } = setup({ extra: { editorEvents } });
  const seen = [];
  quiet(() => {
    env.onEditorOpen(() => { throw new Error("boom"); });
    const off = env.onEditorOpen((e) => seen.push(e));
    editorEvents.fireOpen({ drawingUid: "uid000001" });
    assert.deepEqual(seen, [ed]);
    off();
    editorEvents.fireOpen({});
    assert.equal(seen.length, 1);
  });
});

test("onEditorOpen with an editor already open fires once next tick, unless unsubscribed first", async () => {
  const editorEvents = createEditorEvents();
  const { env, ed } = setup({ extra: { editorEvents } });
  const seen = [];
  env.onEditorOpen((e) => seen.push(e));
  assert.equal(seen.length, 0);
  await tick();
  assert.deepEqual(seen, [ed]);
  const off = env.onEditorOpen((e) => seen.push(e));
  off();
  await tick();
  assert.equal(seen.length, 1);
  const none = setup({ editor: "none", extra: { editorEvents } });
  const got = [];
  none.env.onEditorOpen((e) => got.push(e));
  await tick();
  assert.equal(got.length, 0);
});

test("onEditorClose passes the drawing uid, unsubscribes, and survives a throwing handler", () => {
  const editorEvents = createEditorEvents();
  const { env } = setup({ extra: { editorEvents } });
  const seen = [];
  quiet(() => {
    env.onEditorClose(() => { throw new Error("boom"); });
    const off = env.onEditorClose((d) => seen.push(d));
    editorEvents.fireClose({ drawingUid: "abc" });
    editorEvents.fireClose({});
    assert.deepEqual(seen, [{ drawingUid: "abc" }, { drawingUid: null }]);
    off();
    editorEvents.fireClose({ drawingUid: "z" });
    assert.equal(seen.length, 2);
  });
});

test("W6 C0: onEditorClosing hands the live editor to each handler, unsubscribes, survives a throw, and clear drops it", () => {
  const editorEvents = createEditorEvents();
  const { env, ed } = setup({ extra: { editorEvents } });
  const seen = [];
  quiet(() => {
    env.onEditorClosing(() => { throw new Error("boom"); });
    const off = env.onEditorClosing((e) => seen.push(e));
    editorEvents.fireClosing({ drawingUid: "uid000001" });
    assert.deepEqual(seen, [ed]);
    off();
    editorEvents.fireClosing({ drawingUid: "uid000001" });
    assert.equal(seen.length, 1);
    env.onEditorClosing((e) => seen.push(e));
    editorEvents.clear();
    editorEvents.fireClosing({});
    assert.equal(seen.length, 1);
  });
  assert.equal(typeof setup().env.onEditorClosing(() => {}), "function");
});

test("without an event source both subscriptions are no-ops that return a function", async () => {
  const { env } = setup();
  let called = 0;
  const a = env.onEditorOpen(() => { called++; });
  const b = env.onEditorClose(() => { called++; });
  assert.equal(typeof a, "function");
  assert.equal(typeof b, "function");
  a(); b();
  await tick();
  assert.equal(called, 0);
});

test("editorEvents.clear drops every subscriber", () => {
  const editorEvents = createEditorEvents();
  const { env } = setup({ extra: { editorEvents } });
  const seen = [];
  env.onEditorClose((d) => seen.push(d));
  editorEvents.clear();
  editorEvents.fireClose({ drawingUid: "a" });
  assert.equal(seen.length, 0);
});
