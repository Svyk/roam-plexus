import assert from "node:assert/strict";
import test from "node:test";

import { createPublicApi, createSceneNotifier, createSceneRegistry } from "../src/api.js";
import { createWriteGuard } from "../src/host/guard.js";
import { createBuilder } from "../src/model/build.js";
import { planOps } from "../src/model/agent-ops.js";
import { groupPlan } from "../src/model/api-tools.js";
import { finishAnnotatePlan } from "../src/model/file-tools.js";

const measure = (s, fs) => s.length * fs * 0.5;
const el = (id, x, y, w, h, extra = {}) => ({ id, type: "rectangle", x, y, width: w, height: h, angle: 0, isDeleted: false, groupIds: [], frameId: null, boundElements: null, version: 1, ...extra });
const arrow = (id, a, b, extra = {}) => el(id, 0, 0, 50, 0, {
  type: "arrow", points: [[0, 0], [50, 0]], startBinding: { elementId: a, focus: 0, gap: 1 }, endBinding: { elementId: b, focus: 0, gap: 1 }, ...extra,
});
const live = (app) => app.els.filter((e) => !e.isDeleted);
const get = (app, id) => app.els.find((e) => e.id === id);

function fixture(elements) {
  const app = {
    state: { selectedElementIds: {}, selectedGroupIds: {}, scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 800, height: 600, offsetLeft: 0, offsetTop: 0, viewModeEnabled: false, viewBackgroundColor: "#ffffff" },
    els: elements,
    files: {},
    updates: [],
    onChangeEmitter: { on: () => () => {} },
    getSceneElementsIncludingDeleted() { return this.els; },
    updateScene(u) { this.updates.push(u); if (u.elements) this.els = u.elements; if (u.appState) Object.assign(this.state, u.appState); },
  };
  const ctx = { drawingUid: "d1", app };
  const native = { activeEditor: () => ctx, waitNotLoading: async () => true };
  const guard = createWriteGuard({ toaster: { show() {} } });
  const reg = createSceneRegistry({ native, doc: {}, raf: (fn) => fn(), guard, measure });
  const emitter = { on() {}, off() {}, emit() {} };
  createPublicApi({ host: { graphName: () => "g", pullBlock: () => ({ string: "{{[[excalidraw]]}}" }) }, actions: {}, emitter, version: "0.36.0", scenes: reg, measure });
  return { app, scene: reg.sceneFor(app, "d1") };
}

// ---- A1 ----

test("A1: removing a shape drops the bindings and bound entries that point at it", () => {
  const { app, scene } = fixture([
    el("a", 0, 0, 10, 10, { boundElements: [{ id: "ar", type: "arrow" }] }),
    el("b", 100, 0, 10, 10, { boundElements: [{ id: "ar", type: "arrow" }] }),
    arrow("ar", "a", "b"),
  ]);
  scene.remove(["a"]);
  assert.equal(get(app, "a").isDeleted, true);
  const ar = get(app, "ar");
  assert.equal(ar.isDeleted, false);
  assert.equal(ar.startBinding, null);
  assert.equal(ar.endBinding.elementId, "b");
  assert.ok(ar.version > 1);
});

test("A1: removing a bound arrow clears it from the shapes' boundElements", () => {
  const { app, scene } = fixture([
    el("a", 0, 0, 10, 10, { boundElements: [{ id: "ar", type: "arrow" }, { id: "t", type: "text" }] }),
    el("t", 0, 0, 5, 5, { type: "text", containerId: "a" }),
    el("b", 100, 0, 10, 10, { boundElements: [{ id: "ar", type: "arrow" }] }),
    arrow("ar", "a", "b"),
  ]);
  scene.remove(["ar"]);
  assert.deepEqual(get(app, "a").boundElements, [{ id: "t", type: "text" }]);
  assert.equal(get(app, "b").boundElements, null);
  assert.ok(get(app, "b").version > 1);
});

test("A1: removing a frame frees its children", () => {
  const { app, scene } = fixture([el("f", 0, 0, 200, 200, { type: "frame" }), el("c", 10, 10, 10, 10, { frameId: "f" }), el("d", 400, 0, 10, 10)]);
  scene.remove(["f"]);
  assert.equal(get(app, "c").frameId, null);
  assert.equal(get(app, "c").isDeleted, false);
  assert.ok(get(app, "c").version > 1);
  assert.equal(get(app, "d").version, 1);
});

// ---- A2 ----

test("A2: groupPlan refuses a frame in the list", () => {
  const input = [el("a", 0, 0, 10, 10), el("f", 0, 0, 10, 10, { type: "frame" }), el("b", 0, 0, 10, 10)];
  assert.ok(groupPlan(input, ["a", "f", "b"], "G").error);
});

test("A2: groupPlan brings the whole outermost group of a member", () => {
  const input = [el("a", 0, 0, 10, 10, { groupIds: ["G1"] }), el("b", 0, 0, 10, 10, { groupIds: ["G1"] }), el("c", 0, 0, 10, 10)];
  const plan = groupPlan(input, ["a", "c"], "G2");
  assert.equal(plan.units, 3);
  for (const id of ["a", "b", "c"]) assert.equal(plan.next.get(id).groupIds.at(-1), "G2");
  assert.deepEqual(plan.next.get("a").groupIds, ["G1", "G2"]);
});

test("A2: groupPlan refuses members from different frames", () => {
  const input = [el("a", 0, 0, 10, 10, { frameId: "f" }), el("b", 0, 0, 10, 10, { frameId: null })];
  assert.ok(groupPlan(input, ["a", "b"], "G").error);
});

test("A2: groupPlan makes the members contiguous at the topmost member and bumps what moved", () => {
  const input = [el("a", 0, 0, 10, 10), el("x", 0, 0, 10, 10), el("b", 0, 0, 10, 10), el("y", 0, 0, 10, 10)];
  const plan = groupPlan(input, ["a", "b"], "G");
  assert.deepEqual(plan.elements.map((e) => e.id), ["x", "a", "b", "y"]);
  assert.equal(plan.elements[0].version, 2);
  assert.equal(plan.elements[3].version, 1);
});

test("A2: scene.group writes the gathered order and the whole outer group", () => {
  const { app, scene } = fixture([
    el("a", 0, 0, 10, 10, { groupIds: ["G1"] }), el("x", 0, 0, 10, 10), el("b", 0, 0, 10, 10, { groupIds: ["G1"] }), el("c", 0, 0, 10, 10),
  ]);
  const gid = scene.group(["a", "c"]);
  assert.deepEqual(app.els.map((e) => e.id), ["x", "a", "b", "c"]);
  for (const id of ["a", "b", "c"]) assert.equal(get(app, id).groupIds.at(-1), gid);
  assert.throws(() => scene.group(["x", "x"]));
});

test("A2: px_apply group refuses a frame and members in different frames", () => {
  const els = [el("f", 0, 0, 100, 100, { type: "frame" }), el("a", 0, 0, 10, 10, { frameId: "f" }), el("b", 0, 0, 10, 10)];
  assert.ok(planOps(els, [{ op: "group", ids: ["f", "b"] }]).errors.length);
  assert.ok(planOps(els, [{ op: "group", ids: ["a", "b"] }]).errors.length);
});

test("A2: px_apply group expands to the outer group and gathers the members", () => {
  const els = [
    el("a", 0, 0, 10, 10, { groupIds: ["G1"] }), el("x", 0, 0, 10, 10), el("b", 0, 0, 10, 10, { groupIds: ["G1"] }), el("c", 0, 0, 10, 10),
  ];
  const plan = planOps(els, [{ op: "group", ids: ["a", "c"] }], { newId: () => "NEW" });
  assert.deepEqual(plan.errors, []);
  const gid = plan.groups[0].groupId;
  assert.deepEqual(plan.next.map((e) => e.id), ["x", "a", "b", "c"]);
  for (const id of ["a", "b", "c"]) assert.equal(plan.next.find((e) => e.id === id).groupIds.at(-1), gid);
  assert.equal(plan.next.find((e) => e.id === "x").version, 2);
});

test("A2: px_apply add and update refuse groupIds on a frame", () => {
  assert.ok(planOps([], [{ op: "add", element: { type: "frame", x: 0, y: 0, groupIds: ["g"] } }]).errors.length);
  const els = [el("f", 0, 0, 100, 100, { type: "frame" })];
  assert.ok(planOps(els, [{ op: "update", id: "f", set: { groupIds: ["g"] } }]).errors.length);
});

test("A2: finishAnnotatePlan does not group when the image left its frame", () => {
  const frame = el("f", 0, 0, 100, 100, { type: "frame", customData: { plexus: { annotate: { imageId: "img" } } } });
  const stroke = el("s", 5, 5, 10, 10, { type: "line", frameId: "f" });
  const moved = el("img", 300, 0, 100, 100, { type: "image", frameId: null, locked: true });
  assert.equal(finishAnnotatePlan([frame, stroke, moved], { newId: () => "G" }).groups, 0);
  const home = { ...moved, frameId: "f" };
  assert.equal(finishAnnotatePlan([frame, stroke, home], { newId: () => "G" }).groups, 1);
});

// ---- A3 ----

test("A3: scene.update refuses an unsafe link and a non-finite number, and writes nothing", () => {
  const { app, scene } = fixture([el("a", 0, 0, 10, 10)]);
  assert.throws(() => scene.update("a", { link: "javascript:alert(1)" }), /link/);
  assert.throws(() => scene.update("a", { x: NaN }), /x/);
  assert.throws(() => scene.update("a", { points: [[0, 0], [Infinity, 1]] }), /points/);
  assert.equal(app.updates.length, 0);
  scene.update("a", { link: "https://example.com", x: 5 });
  assert.equal(get(app, "a").x, 5);
});

test("A3: scene.add refuses an unsafe link and a non-finite size, and writes nothing", () => {
  const { app, scene } = fixture([]);
  assert.throws(() => scene.add([el("n", 0, 0, 10, 10, { link: "javascript:alert(1)" })]), /link/);
  assert.throws(() => scene.add([el("n", 0, 0, Infinity, 10)]), /width/);
  assert.equal(app.updates.length, 0);
});

test("A3: the builder refuses an unsafe link and a non-finite size", () => {
  const b = createBuilder({ measure, newId: (() => { let n = 0; return () => `id${++n}`; })() });
  assert.throws(() => b.rect(0, 0, 10, 10, { link: "javascript:alert(1)" }), /link/);
  assert.throws(() => b.rect(0, 0, Infinity, 10), /width/);
  assert.equal(b.elements().length, 0);
  b.rect(0, 0, 10, 10, { link: "[[Page]]" });
  assert.equal(b.elements()[0].link, "[[Page]]");
});

// ---- A4 ----

test("A4: px_apply update of x and y on a frame moves its children and their bound text", () => {
  const els = [
    el("f", 100, 100, 300, 300, { type: "frame" }),
    el("c", 120, 130, 50, 50, { frameId: "f", boundElements: [{ id: "t", type: "text" }] }),
    el("t", 125, 135, 20, 10, { type: "text", containerId: "c", frameId: "f" }),
    el("o", 0, 0, 10, 10),
  ];
  const plan = planOps(els, [{ op: "update", id: "f", set: { x: 800, y: 600 } }]);
  assert.deepEqual(plan.errors, []);
  const at = (id) => plan.next.find((e) => e.id === id);
  assert.deepEqual([at("f").x, at("f").y], [800, 600]);
  assert.deepEqual([at("c").x, at("c").y], [820, 630]);
  assert.deepEqual([at("t").x, at("t").y], [825, 635]);
  assert.deepEqual([at("o").x, at("o").y], [0, 0]);
});

// ---- A5 ----

function sceneDouble({ nonce = 1, withNonce = true, listening = true } = {}) {
  const state = { nonce, elements: [{ id: "a", version: 1 }], reads: 0, events: [] };
  const app = {
    getSceneElementsIncludingDeleted() { state.reads += 1; return state.elements; },
    scene: withNonce ? { getSceneNonce: () => state.nonce } : undefined,
  };
  const emitter = { has: () => state.listening ?? listening, emit: (type, detail) => state.events.push([type, detail]) };
  state.listening = listening;
  return { state, app, emitter };
}

test("A5: with nothing subscribed to scene the handler does no walk", () => {
  const { state, app, emitter } = sceneDouble({ listening: false });
  const onScene = createSceneNotifier({ app, uid: "d1", emitter });
  const base = state.reads;
  state.nonce = 2;
  state.elements[0].version = 2;
  onScene();
  assert.equal(state.reads, base);
  assert.equal(state.events.length, 0);
});

test("A5: an unchanged scene nonce skips the walk", () => {
  const { state, app, emitter } = sceneDouble();
  const onScene = createSceneNotifier({ app, uid: "d1", emitter });
  const base = state.reads;
  onScene();
  onScene();
  assert.equal(state.reads, base);
});

test("A5: a new nonce with a changed signature fires scene, including an in-place element change", () => {
  const { state, app, emitter } = sceneDouble();
  const onScene = createSceneNotifier({ app, uid: "d1", emitter });
  state.nonce = 2;
  state.elements[0].version = 2;
  onScene();
  assert.deepEqual(state.events, [["scene", { uid: "d1", count: 1 }]]);
  state.nonce = 3;
  onScene();
  assert.equal(state.events.length, 1);
});

test("A5: without getSceneNonce the handler behaves as before", () => {
  const { state, app, emitter } = sceneDouble({ withNonce: false });
  const onScene = createSceneNotifier({ app, uid: "d1", emitter });
  const base = state.reads;
  onScene();
  assert.equal(state.reads, base + 1);
  state.elements[0].version = 2;
  onScene();
  assert.equal(state.events.length, 1);
});
