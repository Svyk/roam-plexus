import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { buildChute } from "../src/model/chute.js";
import * as pack from "../src/packs/chute.js";
import { chuteHarness, frame as box, rect } from "./helpers-chute.js";

const frame = (id, x, y, extra = {}) => ({ ...baseElement(id, "frame", x, y, 400, 300), name: null, ...extra });
const measure = (s, f) => s.length * f * 0.5;

function makeEnv({ elements = [], selection = [], editor = true, pointer = null } = {}) {
  const toasts = [];
  const inserts = [];
  let n = 0;
  const app = { state: { width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, scrollX: 0, scrollY: 0, zoom: { value: 1 } }, lastViewportPosition: pointer };
  const ed = { app, drawingUid: "uid000001" };
  const env = {
    need: () => (editor ? ed : null),
    live: () => elements.filter((e) => !e.isDeleted),
    selectedIds: () => selection,
    toast: (m) => toasts.push(m),
    insert: (_ed, label, add) => { inserts.push({ label, add }); return true; },
    measure,
    newId: () => `n${++n}`,
  };
  return { env, ed, toasts, inserts };
}

const make = (env) => pack.commands(env).find((r) => r.id === "make");

test("the command sits in Frames and asks for exactly one frame", () => {
  const { env } = makeEnv();
  assert.equal(pack.id, "chute");
  assert.equal(pack.group, "Frames");
  assert.deepEqual(make(env).when, { min: 1, max: 1, types: ["frame"] });
});

test("make adds one chute for the selected frame at the pointer", () => {
  const t = makeEnv({ elements: [frame("a", 0, 0, { name: "Keepers" })], selection: ["a"], pointer: { x: 700, y: 500 } });
  make(t.env).run();
  assert.equal(t.inserts.length, 1);
  const [pill, label] = t.inserts[0].add;
  assert.equal(label.text, "→ Keepers");
  assert.equal(pill.x + pill.width / 2, 700);
  assert.equal(pill.customData.plexus.chute.frame, "a");
});

test("make adds nothing without an editor or a selected frame", () => {
  const closed = makeEnv({ editor: false });
  make(closed.env).run();
  assert.equal(closed.inserts.length + closed.toasts.length, 0);
  const none = makeEnv({ elements: [frame("a", 0, 0)] });
  make(none.env).run();
  assert.equal(none.inserts.length, 0);
  assert.deepEqual(none.toasts, ["Select one frame first"]);
});

// Target frame "f" far to the right, its chute centred on (500, 500), two shapes on the left.
function scene({ name = "Keepers", extra = [] } = {}) {
  const target = box("f", 3000, 0, 600, 400, { name });
  let i = 0;
  const [pill, label] = buildChute({ elements: [target], frame: target, pointer: { x: 500, y: 500 }, measure, newId: () => `ch${++i}` });
  return { pill, label, elements: [target, rect("a", 0, 0), rect("b", 130, 0), pill, label, ...extra] };
}
function open(elements, opts) {
  const t = chuteHarness(elements, opts);
  t.dispose = pack.setup(t.env);
  return t;
}
const where = (t, ...ids) => ids.map((id) => { const e = t.excali.byId(id); return [e.x, e.y, e.frameId]; });

test("dropping on a chute sends the drag into the frame, and one undo brings all of it back", () => {
  const s = scene();
  const t = open(s.elements);
  const before = where(t, "a", "b");
  const capture = t.excali.app.store.shouldCaptureIncrement;
  t.dragTo(["a", "b"], { x: 50, y: 40 }, { x: 500, y: 500 });
  for (const id of ["a", "b"]) assert.equal(t.excali.byId(id).frameId, "f", id);
  assert.equal(t.excali.byId("b").x - t.excali.byId("a").x, 130);
  assert.ok(t.excali.byId("a").x >= 3000);
  assert.deepEqual(t.messages(), ["Sent 2 to Keepers"]);
  assert.deepEqual(t.excali.app.state.selectedElementIds, {});
  assert.equal(t.excali.app.store.shouldCaptureIncrement, capture);
  assert.equal(t.excali.undoDepth(), 1);
  t.excali.undo();
  assert.deepEqual(where(t, "a", "b"), before);
});

test("without a store to hold, the send is a second undo step and still works", () => {
  const s = scene();
  const t = open(s.elements);
  const record = t.excali.app.store.shouldCaptureIncrement;
  t.excali.app.store = undefined;
  t.excali.app.updateScene({ appState: {} });
  t.excali.nativeUp = () => { record(); t.excali.app.updateScene({ appState: { selectedElementsAreBeingDragged: false } }); };
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 500, y: 500 });
  assert.equal(t.excali.byId("a").frameId, "f");
  assert.equal(t.excali.undoDepth(), 2);
});

test("a drag that ends beside the chute stays a plain drag with its own undo step", () => {
  const s = scene();
  const t = open(s.elements);
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 800, y: 700 });
  assert.equal(t.excali.byId("a").frameId, null);
  assert.equal(t.excali.byId("a").x, 750);
  assert.equal(t.excali.undoDepth(), 1);
  assert.equal(t.toasts.length, 0);
});

test("a drop that nothing can take says why and keeps the native drag", () => {
  const broken = scene();
  broken.elements[0].isDeleted = true;
  const t = open(broken.elements);
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 500, y: 500 });
  assert.equal(t.excali.byId("a").frameId, null);
  assert.deepEqual(t.messages(), ["That chute's frame was deleted"]);
  assert.equal(t.excali.undoDepth(), 1);

  const inside = scene({ extra: [rect("in", 3010, 10, { frameId: "f" })] });
  const u = open(inside.elements);
  u.dragTo(["in"], { x: 3050, y: 40 }, { x: 500, y: 500 });
  assert.deepEqual(u.messages(), ["Already in Keepers"]);
  assert.equal(u.excali.undoDepth(), 1);
});

test("moving a chute, a duplicate, a resize or a box selection over a chute sends nothing", () => {
  const s = scene();
  const t = open(s.elements);
  t.dragTo([s.pill.id, s.label.id], { x: 500, y: 500 }, { x: 560, y: 540 });
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 560, y: 540 }, { altKey: true });
  assert.equal(t.excali.byId("a").frameId, null);

  const r = open(scene().elements);
  r.fire("pointerdown", r.pointer(50, 40));
  r.excali.drag(["a"], 450, 460);
  r.excali.app.state.isResizing = true;
  r.fire("pointerup", r.pointer(500, 500));
  assert.equal(r.timers.size, 0);

  const m = open(scene().elements, { selection: ["a"] });
  m.fire("pointerdown", m.pointer(50, 40));
  m.excali.app.state.selectionElement = { id: "sel" };
  m.fire("pointerup", m.pointer(500, 500));
  m.tick();
  assert.equal(m.excali.byId("a").x, 0);
  assert.equal(m.timers.size + m.toasts.length, 0);
});

test("a gesture that moved nothing releases the hold and records nothing twice", () => {
  const s = scene();
  const t = open(s.elements, { selection: ["a"] });
  const capture = t.excali.app.store.shouldCaptureIncrement;
  t.fire("pointerdown", t.pointer(50, 40));
  t.fire("pointerup", t.pointer(500, 500));
  t.tick();
  assert.equal(t.excali.byId("a").frameId, null);
  assert.equal(t.excali.app.store.shouldCaptureIncrement, capture);
});

test("unloading with a send pending finishes it and restores the store", () => {
  const s = scene();
  const t = open(s.elements);
  const capture = t.excali.app.store.shouldCaptureIncrement;
  t.fire("pointerdown", t.pointer(50, 40));
  t.excali.drag(["a"], 450, 460);
  t.fire("pointerup", t.pointer(500, 500));
  t.excali.nativeUp();
  t.dispose();
  assert.equal(t.excali.byId("a").frameId, "f");
  assert.equal(t.excali.app.store.shouldCaptureIncrement, capture);
  assert.equal(t.timers.size, 0);
  assert.equal([...t.handlers.values()].reduce((n, set) => n + set.size, 0), 0);
});

test("nothing happens in a drawing without chutes or with no drawing open", () => {
  const t = open([rect("a", 0, 0)]);
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 500, y: 500 });
  assert.equal(t.excali.undoDepth(), 1);
  const closed = open(scene().elements, { editor: false });
  closed.fire("pointerdown", closed.pointer(50, 40));
  closed.fire("pointerup", closed.pointer(500, 500));
  assert.equal(closed.timers.size + closed.toasts.length, 0);
});

const counts = (t) => t.el.children.filter((n) => n.className.startsWith("plexus-chute-count")).map((n) => n.textContent);

test("the pill shows how many it took, follows undo, and starts again when the drawing is reopened", () => {
  const s = scene();
  const t = open(s.elements);
  t.events.fireOpen();
  assert.deepEqual(counts(t), []);
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 500, y: 500 });
  assert.deepEqual(counts(t), ["1"]);
  t.dragTo(["b"], { x: 180, y: 40 }, { x: 500, y: 500 });
  assert.deepEqual(counts(t), ["2"]);
  assert.ok(!t.excali.scene.some((e) => e.text === "2"));
  t.excali.undo();
  assert.deepEqual(counts(t), ["1"]);
  t.events.fireClose({ drawingUid: "uid000001" });
  assert.deepEqual(counts(t), []);
  assert.equal(t.excali.changeListeners(), 0);
  t.events.fireOpen();
  assert.deepEqual(counts(t), []);
});

test("renaming the frame renames the pill without an undo step", () => {
  const s = scene();
  const t = open(s.elements);
  t.events.fireOpen();
  const renamed = t.excali.scene.map((e) => (e.id === "f" ? { ...e, name: "Tea essay", version: e.version + 1, versionNonce: 1 } : e));
  t.excali.app.updateScene({ elements: renamed, captureUpdate: "IMMEDIATELY" });
  assert.equal(t.excali.byId(s.label.id).text, "→ Tea essay");
  assert.equal(t.excali.undoDepth(), 1);
});

test("unloading removes the counts and the scene subscription", () => {
  const t = open(scene().elements);
  t.events.fireOpen();
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 500, y: 500 });
  t.dispose();
  assert.deepEqual(counts(t), []);
  assert.equal(t.excali.changeListeners(), 0);
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("clicking a chute jumps to its frame, flashes it and offers one step back", async () => {
  const s = scene();
  const t = open(s.elements);
  const view = () => [t.excali.app.state.scrollX, t.excali.app.state.scrollY, t.excali.app.state.zoom.value];
  const before = view();
  t.click(500, 500);
  await settle();
  const after = view();
  assert.notDeepEqual(after, before);
  const [sx, sy, z] = after;
  assert.ok((3000 + sx) * z >= 0 && (3600 + sx) * z <= 1600 && (0 + sy) * z >= 0 && (400 + sy) * z <= 900, "the frame is in view");
  assert.ok(t.doc.body.children.some((n) => n.className.includes("plexus-pg-pulse")));
  assert.deepEqual(t.messages(), ["Jumped to Keepers"]);
  assert.equal(t.excali.undoDepth(), 0);
  assert.equal(t.excali.byId("f").x, 3000);
  await t.toasts[0].opts.action.run();
  await settle();
  assert.deepEqual(view(), before);
  t.dispose();
  assert.ok(!t.doc.body.children.some((n) => n.className.includes("plexus-pg-pulse")));
});

test("a drag, a modified click or a click on something above the chute does not jump", async () => {
  const s = scene();
  const t = open([...s.elements, rect("cover", 450, 460)]);
  t.click(500, 500);
  const u = open(scene().elements);
  u.click(500, 500, { shiftKey: true });
  u.click(900, 700);
  u.dragTo([s.pill.id], { x: 500, y: 500 }, { x: 700, y: 600 });
  await settle();
  for (const h of [t, u]) {
    assert.equal(h.excali.app.state.scrollX, 0);
    assert.equal(h.toasts.length, 0);
  }
});

test("deleting the frame marks its chute broken without deleting it; it takes no drops and jumps nowhere", async () => {
  const s = scene();
  const t = open(s.elements);
  t.events.fireOpen();
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 500, y: 500 });
  const gone = t.excali.scene.map((e) => (e.id === "f" ? { ...e, isDeleted: true, version: e.version + 1, versionNonce: 2 } : e));
  t.excali.app.updateScene({ elements: gone, captureUpdate: "IMMEDIATELY" });
  assert.equal(t.excali.byId(s.pill.id).strokeStyle, "dashed");
  assert.equal(t.excali.byId(s.label.id).text, "→ Keepers (deleted)");
  assert.ok(!t.excali.byId(s.pill.id).isDeleted);
  assert.deepEqual(counts(t), []);
  t.toasts.length = 0;
  t.dragTo(["b"], { x: 180, y: 40 }, { x: 500, y: 500 });
  assert.equal(t.excali.byId("b").frameId, null);
  assert.deepEqual(t.messages(), ["That chute's frame was deleted"]);
  t.toasts.length = 0;
  const view = t.excali.app.state.scrollX;
  t.click(500, 500);
  await settle();
  assert.equal(t.excali.app.state.scrollX, view);
  assert.deepEqual(t.messages(), ["That chute's frame was deleted"]);
});

test("a chute parked inside its own frame still takes a drop that Excalidraw has already put in that frame", () => {
  const s = scene();
  const inside = s.elements.map((e) => (e.id === s.pill.id || e.id === s.label.id ? { ...e, x: e.x + 2600, y: e.y - 300, frameId: "f" } : e));
  const t = open(inside);
  const pill = t.excali.byId(s.pill.id);
  const to = { x: pill.x + 10, y: pill.y + 10 };
  t.fire("pointerdown", t.pointer(50, 40));
  t.excali.drag(["a"], to.x - 50, to.y - 40);
  t.fire("pointerup", t.pointer(to.x, to.y));
  t.excali.app.updateScene({ elements: t.excali.scene.map((e) => (e.id === "a" ? { ...e, frameId: "f", version: e.version + 1, versionNonce: 7 } : e)) });
  t.excali.nativeUp();
  t.tick();
  assert.deepEqual(t.messages(), ["Sent 1 to Keepers"]);
  assert.equal(t.excali.byId("a").frameId, "f");
  assert.notDeepEqual([t.excali.byId("a").x, t.excali.byId("a").y], [to.x - 50, to.y - 40]);
  assert.equal(t.excali.undoDepth(), 1);
});

test("no part of the pack reads or writes the graph", async () => {
  const touched = [];
  const trap = new Proxy({}, { get: (_t, key) => { touched.push(key); throw new Error(`graph access: ${String(key)}`); } });
  const had = { window: globalThis.window, api: globalThis.roamAlphaAPI };
  globalThis.roamAlphaAPI = trap;
  globalThis.window = { roamAlphaAPI: trap };
  try {
    const s = scene();
    const t = open(s.elements);
    t.events.fireOpen();
    t.dragTo(["a"], { x: 50, y: 40 }, { x: 500, y: 500 });
    t.click(500, 500);
    await settle();
    t.excali.app.updateScene({ elements: t.excali.scene.map((e) => (e.id === "f" ? { ...e, isDeleted: true, version: e.version + 1, versionNonce: 9 } : e)), captureUpdate: "IMMEDIATELY" });
    t.events.fireClose({ drawingUid: "uid000001" });
    t.dispose();
    assert.deepEqual(touched, []);
  } finally {
    globalThis.window = had.window;
    globalThis.roamAlphaAPI = had.api;
    if (had.window === undefined) delete globalThis.window;
    if (had.api === undefined) delete globalThis.roamAlphaAPI;
  }
});

// RPF-7: a drawing with no chute pays nothing per change. Passes over the scene array and layout reads are counted.
function countedHarness(elements) {
  const t = open(elements);
  const tally = { passes: 0, layout: 0 };
  const methods = ["filter", "some", "find", "findIndex", "map", "forEach", "every", "reduce", "flatMap"];
  const counted = (arr) => {
    if (arr.counted) return arr;
    for (const m of methods) Object.defineProperty(arr, m, { configurable: true, value(...a) { tally.passes += 1; return Array.prototype[m].apply(this, a); } });
    Object.defineProperty(arr, Symbol.iterator, { configurable: true, value() { tally.passes += 1; return Array.prototype.values.call(this); } });
    Object.defineProperty(arr, "counted", { value: true });
    return arr;
  };
  const read = t.excali.app.getSceneElementsIncludingDeleted;
  t.excali.app.getSceneElementsIncludingDeleted = () => counted(read());
  const rect0 = t.el.getBoundingClientRect;
  t.el.getBoundingClientRect = () => { tally.layout += 1; return rect0(); };
  return { t, tally };
}

test("200 change notices on a drawing without a chute make no pass over the scene and no layout read", () => {
  const { t, tally } = countedHarness([rect("a", 0, 0), rect("b", 130, 0)]);
  t.events.fireOpen();
  tally.passes = 0;
  tally.layout = 0;
  for (let i = 0; i < 200; i += 1) t.excali.app.updateScene({ appState: { scrollX: i } });
  assert.deepEqual(tally, { passes: 0, layout: 0 });
});

test("the first chute added is picked up on the next change, and removing the last one clears its count", () => {
  const s = scene();
  const without = s.elements.filter((e) => e.id !== s.pill.id && e.id !== s.label.id);
  const { t, tally } = countedHarness(without);
  t.events.fireOpen();
  t.excali.app.updateScene({ elements: [...t.excali.scene, s.pill, s.label] });
  // The new name is synced on the change that added the pill: the label reads the frame's name.
  assert.equal(t.excali.byId(s.label.id).text, "→ Keepers");
  t.dragTo(["a"], { x: 50, y: 40 }, { x: 500, y: 500 });
  assert.deepEqual(counts(t), ["1"]);
  assert.ok(tally.passes > 0);
  t.excali.app.updateScene({ elements: t.excali.scene.map((e) => (e.id === s.pill.id || e.id === s.label.id ? { ...e, isDeleted: true, version: e.version + 1 } : e)) });
  assert.deepEqual(counts(t), []);
  tally.passes = 0;
  tally.layout = 0;
  for (let i = 0; i < 50; i += 1) t.excali.app.updateScene({ appState: { scrollX: i } });
  assert.deepEqual(tally, { passes: 0, layout: 0 });
});
