import assert from "node:assert/strict";
import test from "node:test";

import { rerouteElbow } from "../src/model/arrow-follow.js";
import { baseElement } from "../src/model/embeds.js";
import { absPoints } from "../src/model/elements.js";
import {
  BINDING_ENABLED_KEY, MIDPOINTS, approachSide, bindingEnabled, setupMidpointSnap, snapArrowMidpoints, snapBindingToMidpoint, snapScene, toggleBinding,
} from "../src/model/midpoint-snap.js";

const rect = (id, x, y, w = 100, h = 100) => baseElement(id, "rectangle", x, y, w, h);
const arrow = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, 0, 0), points, elbowed: false,
  startBinding: { elementId: "a", focus: 0.3, gap: 4 }, endBinding: { elementId: "b", focus: -0.2, gap: 4 }, ...extra,
});
const byIdOf = (els) => new Map(els.map((el) => [el.id, el]));

test("approachSide picks the face by normalised offset", () => {
  const box = { x: 0, y: 0, width: 200, height: 100 };
  assert.equal(approachSide(box, [400, 50]), "right");
  assert.equal(approachSide(box, [-50, 60]), "left");
  assert.equal(approachSide(box, [100, -80]), "top");
  assert.equal(approachSide(box, [100, 300]), "bottom");
  assert.equal(approachSide(box, [150, 130]), "bottom");
});

test("snapBindingToMidpoint sets focus 0 and the face midpoint", () => {
  const t = rect("a", 0, 0);
  for (const [side, pt] of [["top", [50, -90]], ["bottom", [50, 190]], ["left", [-90, 50]], ["right", [190, 50]]]) {
    const b = snapBindingToMidpoint({ elementId: "a", focus: 0.4, gap: 6 }, t, pt);
    assert.deepEqual(b.fixedPoint, MIDPOINTS[side]);
    assert.equal(b.focus, 0);
    assert.equal(b.gap, 6);
    assert.equal(b.elementId, "a");
  }
  assert.equal(snapBindingToMidpoint({ elementId: "a" }, t, [190, 50]).gap, 4);
});

test("a straight arrow's bound ends move onto face midpoints", () => {
  const els = [rect("a", 0, 0), rect("b", 300, 40), arrow("ar", 104, 70, [[0, 0], [190, 10]])];
  const patch = snapArrowMidpoints(els[2], byIdOf(els));
  const pts = absPoints({ ...els[2], ...patch });
  assert.deepEqual(pts[0], [104, 50]);
  assert.deepEqual(pts[1], [296, 90]);
  assert.deepEqual(patch.startBinding.fixedPoint, [1, 0.5]);
  assert.deepEqual(patch.endBinding.fixedPoint, [0, 0.5]);
  assert.equal(patch.startBinding.focus, 0);
  assert.equal(patch.endBinding.focus, 0);
});

test("an elbowed arrow is re-routed between the new ports", () => {
  const ar = arrow("ar", 104, 70, [[0, 0], [96, 0], [96, 20], [192, 20]], { elbowed: true });
  const els = [rect("a", 0, 0), rect("b", 300, 40), ar];
  const patch = snapArrowMidpoints(ar, byIdOf(els));
  const pts = absPoints({ ...ar, ...patch });
  assert.deepEqual(pts[0], [104, 50]);
  assert.deepEqual(pts[pts.length - 1], [296, 90]);
  assert.deepEqual(patch.endBinding.fixedPoint, [0, 0.5]);
  assert.equal(patch.fixedSegments, null);
});

test("an already snapped arrow gives null", () => {
  const els = [rect("a", 0, 0), rect("b", 300, 40), arrow("ar", 104, 70, [[0, 0], [190, 10]])];
  const first = { ...els[2], ...snapArrowMidpoints(els[2], byIdOf(els)) };
  assert.equal(snapArrowMidpoints(first, byIdOf([els[0], els[1], first])), null);
  const elbowEl = arrow("e", 104, 70, [[0, 0], [96, 0], [96, 20], [192, 20]], { elbowed: true });
  const sc = [els[0], els[1], elbowEl];
  const snapped = { ...elbowEl, ...snapArrowMidpoints(elbowEl, byIdOf(sc)) };
  assert.equal(snapArrowMidpoints(snapped, byIdOf([els[0], els[1], snapped])), null);
  assert.ok(rerouteElbow);
});

test("an unbound arrow gives null", () => {
  const free = arrow("f", 0, 0, [[0, 0], [10, 10]], { startBinding: null, endBinding: null });
  assert.equal(snapArrowMidpoints(free, byIdOf([free])), null);
});

test("snapScene bumps patched arrows and keeps identity when nothing changes", () => {
  const els = [rect("a", 0, 0), rect("b", 300, 40), arrow("ar", 104, 70, [[0, 0], [190, 10]])];
  const out = snapScene(els);
  assert.notEqual(out, els);
  assert.ok(out[2].version > els[2].version);
  assert.equal(out[0], els[0]);
  assert.equal(snapScene(out), out);
});

const fakeApi = (elements, state = {}) => {
  const api = {
    elements, state: { isBindingEnabled: true, ...state }, changeCbs: new Set(), upCbs: new Set(), updates: [],
    getAppState() { return this.state; },
    getSceneElementsIncludingDeleted() { return this.elements; },
    onChange(cb) { this.changeCbs.add(cb); return () => this.changeCbs.delete(cb); },
    onPointerUp(cb) { this.upCbs.add(cb); return () => this.upCbs.delete(cb); },
    updateScene(u) {
      this.updates.push(u);
      if (u.appState) this.state = { ...this.state, ...u.appState };
      if (u.elements) { this.elements = u.elements; for (const cb of this.changeCbs) cb(this.elements, this.state); }
    },
    emitChange() { for (const cb of this.changeCbs) cb(this.elements, this.state); },
    pointerUp() { for (const cb of this.upCbs) cb(); },
  };
  return api;
};
const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
};
const bound = () => {
  const loose = arrow("ar", 104, 70, [[0, 0], [190, 10]], { startBinding: null, endBinding: null });
  return { loose, withBindings: { ...loose, startBinding: { elementId: "a", focus: 0.3, gap: 4 }, endBinding: { elementId: "b", focus: -0.2, gap: 4 }, version: 2 } };
};

test("setupMidpointSnap restores a persisted isBindingEnabled and the disposer puts it back", () => {
  const api = fakeApi([], { isBindingEnabled: true });
  const store = memory({ [BINDING_ENABLED_KEY]: "0" });
  const off = setupMidpointSnap({}, { getApi: () => api, enabled: () => false, storage: store });
  assert.equal(bindingEnabled(api), false);
  off();
  assert.equal(bindingEnabled(api), true);
});

test("snaps once after pointer-up when enabled, only for arrows whose binding changed", () => {
  const { loose, withBindings } = bound();
  const base = [rect("a", 0, 0), rect("b", 300, 40), loose];
  const api = fakeApi(base);
  setupMidpointSnap({}, { getApi: () => api, enabled: () => true, storage: memory() });
  api.elements = [base[0], base[1], withBindings];
  api.emitChange();
  assert.equal(api.updates.length, 0);
  api.pointerUp();
  assert.equal(api.updates.length, 1);
  assert.equal(api.updates[0].captureUpdate, "IMMEDIATELY");
  const ar = api.elements[2];
  assert.deepEqual(ar.startBinding.fixedPoint, [1, 0.5]);
  assert.deepEqual(absPoints(ar)[0], [104, 50]);
  api.pointerUp();
  api.emitChange();
  assert.equal(api.updates.length, 1);
});

test("does nothing when snapping is disabled", () => {
  const { loose, withBindings } = bound();
  const base = [rect("a", 0, 0), rect("b", 300, 40), loose];
  const api = fakeApi(base);
  setupMidpointSnap({}, { getApi: () => api, enabled: () => false, storage: memory() });
  api.elements = [base[0], base[1], withBindings];
  api.emitChange();
  api.pointerUp();
  assert.equal(api.updates.length, 0);
});

test("the disposer unsubscribes", () => {
  const { loose, withBindings } = bound();
  const base = [rect("a", 0, 0), rect("b", 300, 40), loose];
  const api = fakeApi(base);
  const off = setupMidpointSnap({}, { getApi: () => api, enabled: () => true, storage: memory() });
  assert.equal(api.changeCbs.size, 1);
  assert.equal(api.upCbs.size, 1);
  off();
  assert.equal(api.changeCbs.size, 0);
  assert.equal(api.upCbs.size, 0);
  api.elements = [base[0], base[1], withBindings];
  api.emitChange();
  api.pointerUp();
  assert.equal(api.updates.length, 0);
});

test("falls back to onChange when the api has no onPointerUp", () => {
  const { loose, withBindings } = bound();
  const base = [rect("a", 0, 0), rect("b", 300, 40), loose];
  const api = fakeApi(base);
  api.onPointerUp = undefined;
  setupMidpointSnap({}, { getApi: () => api, enabled: () => true, storage: memory() });
  api.state = { ...api.state, cursorButton: "down" };
  api.elements = [base[0], base[1], withBindings];
  api.emitChange();
  assert.equal(api.updates.length, 0);
  api.state = { ...api.state, cursorButton: "up" };
  api.emitChange();
  assert.equal(api.updates.length, 1);
  api.emitChange();
  assert.equal(api.updates.length, 1);
});

test("toggleBinding flips and persists", () => {
  const api = fakeApi([]);
  const store = memory();
  assert.equal(toggleBinding(api, store), false);
  assert.equal(bindingEnabled(api), false);
  assert.equal(store.m.get(BINDING_ENABLED_KEY), "0");
  assert.equal(toggleBinding(api, store), true);
  assert.equal(store.m.get(BINDING_ENABLED_KEY), "1");
});
