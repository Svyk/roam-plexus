import assert from "node:assert/strict";
import test from "node:test";

import { createMindMap } from "../src/view/mindmap.js";
import { mmOf, nodeId, patchMarker } from "../src/model/mmsync.js";
import { MAP_BUDGET } from "../src/model/mindmap.js";

const measure = (s, fs) => s.length * fs * 0.5;
const blk = (uid, kids = []) => ({ ":block/uid": uid, ":block/string": `Block ${uid}`, ":block/order": 0, ":block/children": kids.map((c, i) => ({ ...c, ":block/order": i })) });

function bigRaw() {
  let n = 0;
  const make = (d) => { n += 1; const uid = `b${String(n).padStart(5, "0")}`; return blk(uid, d >= 5 ? [] : [make(d + 1), make(d + 1)]); };
  const kids = Array.from({ length: 5 }, () => make(1));
  return { ...blk("R", kids), ":node/title": "Big page" };
}

// One editor session over `elements` (the drawing's scene data survives between sessions).
async function session(raw, elements, { fresh = false } = {}) {
  const rafQ = [];
  const raf = (fn) => { rafQ.push(fn); return rafQ.length; };
  const flush = () => { for (let n = 0; n < 6; n++) { const q = rafQ.splice(0); for (const fn of q) fn?.(); } };
  const listeners = { change: new Set(), up: new Set(), scroll: new Set() };
  const app = {
    state: { cursorButton: "up", selectedElementIds: {}, isLoading: false, zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0 },
    scene: { nonce: 1, getSceneNonce() { return this.nonce; } },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene(u) { if (u.elements) { elements = u.elements; app.scene.nonce += 1; } if (u.appState) app.state = { ...app.state, ...u.appState }; },
    onChangeEmitter: { on: (cb) => { listeners.change.add(cb); return () => listeners.change.delete(cb); } },
    onScrollChangeEmitter: { on: (cb) => { listeners.scroll.add(cb); return () => listeners.scroll.delete(cb); } },
    onPointerUpEmitter: { on: (cb) => { listeners.up.add(cb); return () => listeners.up.delete(cb); } },
  };
  const containerListeners = [];
  const containerEl = {
    children: [], append(node) { this.children.push(node); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    addEventListener: (t, fn, o) => containerListeners.push([t, fn, o]),
    removeEventListener() {}, focus() {},
  };
  const body = { children: [], append(el) { this.children.push(el); } };
  const doc = {
    body, visibilityState: "visible", addEventListener() {}, removeEventListener() {},
    defaultView: { addEventListener() {}, removeEventListener() {} },
    createElement: () => ({ style: {}, value: "", className: "", addEventListener() {}, removeEventListener() {}, children: [], append(c) { this.children.push(c); }, querySelectorAll() { return []; }, remove() {}, focus() {}, select() {} }),
  };
  const find = (uid) => { const st = [raw]; while (st.length) { const n = st.pop(); if (n[":block/uid"] === uid) return n; st.push(...(n[":block/children"] || [])); } return null; };
  const writer = {
    pullTree: find, watchTree: () => () => {},
    setOpen: async (r, uid, open) => { const n = find(uid); if (n) n[":block/open"] = open; return { ok: true }; },
  };
  const native = {
    activeEditor: () => ({ app }),
    selectedElementIds: (a) => Object.keys(a.state.selectedElementIds).filter((k) => a.state.selectedElementIds[k]),
    viewportRectOf: () => ({ left: 10, top: 20, width: 100, height: 40 }),
    zoomTo() {},
  };
  const mm = createMindMap({ doc, api: { util: { generateUID: () => "gen000001" }, data: { pull: () => ({}) } }, writer, measurer: { measure, ensureFonts: async () => false, clear() {} }, native, toaster: { show() {} }, raf, caf() {}, now: () => Date.now() });
  mm.mount({ app, containerEl, outerEl: null, zIndex: 100 });
  flush();
  if (fresh) { await mm.showOutline({ app, rootUid: "R" }); flush(); }
  const key = (init) => { const e = { code: "", key: "", altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, repeat: false, isComposing: false, keyCode: 0, target: containerEl, preventDefault() {}, stopImmediatePropagation() {}, ...init }; for (const [t, fn] of [...containerListeners]) if (t === "keydown") fn(e); return e; };
  const nodes = () => elements.filter((e) => !e.isDeleted && mmOf(e)?.uid && e.id === nodeId("R", mmOf(e).uid));
  return { mm, app, flush, key, nodes, elements: () => elements, rootMM: () => mmOf(elements.find((e) => !e.isDeleted && mmOf(e)?.root === true)) };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

test("a fresh map saves its budget folds on the root marker and opens within the budget", async () => {
  const s = await session(bigRaw(), [], { fresh: true });
  assert.ok(s.nodes().length <= MAP_BUDGET, `${s.nodes().length}`);
  assert.ok(s.nodes().length > 30);
  const saved = s.rootMM().budget;
  assert.ok(Array.isArray(saved) && saved.length > 0);
});

test("reopening the drawing shows the same budgeted map, and Roam holds no fold for it", async () => {
  const raw = bigRaw();
  const first = await session(raw, [], { fresh: true });
  const reopened = await session(raw, first.elements());
  assert.equal(reopened.nodes().length, first.nodes().length);
  assert.ok(reopened.nodes().length <= MAP_BUDGET);
  assert.equal(JSON.stringify(raw).includes(":block/open"), false);
});

test("a node the user unfolded stays unfolded after reopen", async () => {
  const raw = bigRaw();
  const first = await session(raw, [], { fresh: true });
  const folded = first.rootMM().budget[0];
  const count = first.nodes().length;
  first.app.state.selectedElementIds = { [nodeId("R", folded)]: true };
  first.key({ code: "KeyF", key: "f", altKey: true });
  await tick(); first.flush();
  assert.ok(first.nodes().length > count, "the node opened");
  assert.ok(!(first.rootMM().budget || []).includes(folded), "the unfold is saved");
  const reopened = await session(raw, first.elements());
  assert.equal(reopened.nodes().length, first.nodes().length, "still unfolded after reopen");
});

test("a map saved before the budget existed is left as it was", async () => {
  const raw = bigRaw();
  const first = await session(raw, [], { fresh: true });
  const old = first.elements().map((e) => (mmOf(e)?.root === true ? patchMarker(e, { budget: undefined }) : e));
  const reopened = await session(raw, old);
  assert.ok(reopened.nodes().length > MAP_BUDGET);
});
