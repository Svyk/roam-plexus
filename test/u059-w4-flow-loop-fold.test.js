import test from "node:test";
import assert from "node:assert/strict";
import { createMindMap } from "../src/view/mindmap.js";
import { applyOps, makeSizer, nodeId, patchMarker, reconcile, mmOf } from "../src/model/mmsync.js";
import { treeFromPull } from "../src/model/mindmap.js";
import { flowStructure } from "../src/model/flow.js";

const measure = (s, fs) => s.length * fs * 0.5;
const sizes = makeSizer(measure);
const blk = (uid, string, children = [], extra = {}) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": children.map((c, i) => ({ ...c, ":block/order": i })), ...extra });

function rawTree() {
  return blk("R", "Root", [blk("a", "Alpha"), blk("d", "Ok?", [blk("y", "Yes: fill #CCP1"), blk("n", "No: hold")]), blk("c", "Ship")]);
}

function setup({ raw = rawTree(), state = {}, mmOpts = {}, mountOpts = {}, layout = "flow" } = {}) {
  const rafQ = [];
  const raf = (fn) => { rafQ.push(fn); return rafQ.length; };
  const caf = (id) => { rafQ[id - 1] = null; };
  const flush = () => { for (let n = 0; n < 5; n++) { const q = rafQ.splice(0); for (const fn of q) fn?.(); } };
  const toasts = [];
  const toaster = { show: (m, o) => toasts.push(m) };
  const tree0 = treeFromPull(raw, {});
  let elements = applyOps([], reconcile({ elements: [], tree: tree0, sizes, textOf: (u, n) => n.string, layout }));
  const listeners = { change: new Set(), up: new Set(), down: new Set(), scroll: new Set() };
  const app = {
    state: { cursorButton: "up", selectedElementIds: {}, isLoading: false, zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, ...state },
    scene: { nonce: 1, getSceneNonce() { return this.nonce; } },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene(u) {
      if (u.elements) { elements = u.elements; app.scene.nonce += 1; }
      if (u.appState) app.state = { ...app.state, ...u.appState };
      app.updates = (app.updates || 0) + 1;
    },
    onChangeEmitter: { on: (cb) => { listeners.change.add(cb); return () => listeners.change.delete(cb); } },
    onScrollChangeEmitter: { on: (cb) => { listeners.scroll.add(cb); return () => listeners.scroll.delete(cb); } },
    onPointerDownEmitter: { on: (cb) => { listeners.down.add(cb); return () => listeners.down.delete(cb); } },
    onPointerUpEmitter: { on: (cb) => { listeners.up.add(cb); return () => listeners.up.delete(cb); } },
    updates: 0,
  };
  const containerListeners = [];
  const containerEl = {
    addEventListener: (t, fn, o) => containerListeners.push([t, fn, o]),
    removeEventListener: (t, fn) => { const i = containerListeners.findIndex(([tt, f]) => tt === t && f === fn); if (i >= 0) containerListeners.splice(i, 1); },
    focus() { containerEl.focused = true; },
  };
  const body = { children: [], append(el) { this.children.push(el); } };
  const docListeners = [];
  const viewListeners = [];
  const reg = (list) => (t, fn) => list.push([t, fn]);
  const unreg = (list) => (t, fn) => { const i = list.findIndex(([tt, f]) => tt === t && f === fn); if (i >= 0) list.splice(i, 1); };
  const doc = {
    body,
    visibilityState: "visible",
    addEventListener: reg(docListeners),
    removeEventListener: unreg(docListeners),
    defaultView: { addEventListener: reg(viewListeners), removeEventListener: unreg(viewListeners) },
    createElement: () => {
      const l = [];
      const el = {
        style: {}, value: "", className: "",
        addEventListener: (t, fn) => l.push([t, fn]),
        removeEventListener: (t, fn) => { const i = l.findIndex(([tt, f]) => tt === t && f === fn); if (i >= 0) l.splice(i, 1); },
        remove() { const i = body.children.indexOf(el); if (i >= 0) body.children.splice(i, 1); },
        focus() {}, select() {}, listeners: l,
        fire(t, ev = {}) { const e = { stopPropagation() { e.stopped = true; }, preventDefault() {}, ...ev }; for (const [tt, f] of [...l]) if (tt === t) f(e); return e; },
      };
      return el;
    },
  };
  const watches = new Map();
  const calls = [];
  const writer = {
    pullTree: (uid) => { const st = [raw]; while (st.length) { const n = st.pop(); if (n[":block/uid"] === uid) return n; st.push(...(n[":block/children"] || [])); } return null; },
    watchTree: (uid, cb) => { const rec = { uid, cb, live: true }; watches.set(uid, rec); return () => { rec.live = false; }; },
    createChild: async (...a) => { calls.push(["createChild", ...a]); return { ok: true }; },
    createSiblingAfter: async (...a) => { calls.push(["createSiblingAfter", ...a]); return { ok: true }; },
    updateString: async (...a) => { calls.push(["updateString", ...a]); return { ok: true, written: true }; },
    setOpen: async (...a) => { calls.push(["setOpen", ...a]); return { ok: true }; },
    moveBranch: async (...a) => { calls.push(["moveBranch", ...a]); return { ok: true }; },
    copyBranch: async (...a) => { calls.push(["copyBranch", ...a]); return { ok: true }; },
    deleteBranch: async (...a) => { calls.push(["deleteBranch", ...a]); return { ok: true, count: 2 }; },
    moveTo: async (...a) => { calls.push(["moveTo", ...a]); return { ok: true }; },
    discardPlaceholder: async (...a) => { calls.push(["discardPlaceholder", ...a]); return { ok: true }; },
  };
  const api = {
    util: { generateUID: (() => { let n = 0; return () => `gen${++n}xxxx`; })() },
    data: { pull: () => ({}) },
  };
  const native = {
    activeEditor: () => ({ app }),
    selectedElementIds: (a) => Object.keys(a.state.selectedElementIds).filter((k) => a.state.selectedElementIds[k]),
    viewportRectOf: () => ({ left: 10, top: 20, width: 100, height: 40 }),
    zoomTo() {},
  };
  const measurer = { measure, ensureFonts: async () => false, clear() {} };
  const mm = createMindMap({ doc, api, writer, measurer, native, toaster, raf, caf, now: () => Date.now(), ...mmOpts });
  const unmount = mm.mount({ app, containerEl, outerEl: null, zIndex: 100, ...mountOpts });
  flush();
  const key = (init) => {
    const e = { code: "", key: "", altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, repeat: false, isComposing: false, keyCode: 0, target: containerEl, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopImmediatePropagation() {}, ...init };
    for (const [t, fn] of [...containerListeners]) if (t === "keydown") fn(e);
    return e;
  };
  const select = (uid) => { app.state.selectedElementIds = { [nodeId("R", uid)]: true }; };
  const live = () => elements.filter((e) => !e.isDeleted);
  const el = (uid) => elements.find((e) => e.id === nodeId("R", uid));
  const fireDoc = (type, ev = {}) => { for (const [t, fn] of [...docListeners]) if (t === type) fn(ev); };
  return { native, fireDoc, docListeners, viewListeners, mm, app, key, select, flush, toasts, calls, watches, listeners, containerListeners, doc, unmount, el, live, elements: () => elements, setElements: (e) => { elements = e; app.scene.nonce += 1; }, fireChange: () => { for (const cb of [...listeners.change]) cb(); }, writer };
}


// ---- P13 recorded miss: folding a loop target (or its ancestors) keeps the dashed loop arrow ----

const n = (uid, string, kids = [], open = true) => ({ uid, string, open, children: kids });
const loops = (st) => st.edges.filter((e) => e.kind === "loop").map((e) => `${e.from}>${e.to}:${e.via}`);
const dashes = (t) => t.live().filter((e) => e.type === "arrow" && mmOf(e)?.flow?.kind === "loop")
  .map((e) => `${e.startBinding?.elementId}>${e.endBinding?.elementId}|${e.strokeStyle}|${e.id}`);
const findRaw = (raw, uid) => { const st = [raw]; while (st.length) { const x = st.pop(); if (x[":block/uid"] === uid) return x; st.push(...(x[":block/children"] || [])); } return null; };
const N = (uid) => nodeId("R", uid);

// D1 holds the target X two levels down; D2's "No" branch loops back into it.
const twoBranches = () => blk("R", "Root", [
  blk("d1", "A?", [blk("yes", "Yes: x", [blk("x", "X", [blk("x1", "X1")])]), blk("no", "No: y")]),
  blk("d2", "B?", [blk("y2", "Yes: go"), blk("n2", "No: back", [blk("rf", "((x))")])]),
  blk("c", "Ship"),
]);

function foldVia(t, raw, uid, open) {
  t.select(uid);
  t.key({ code: "KeyF", key: "f", altKey: true });
  t.flush();
  const block = findRaw(raw, uid);
  if (open) delete block[":block/open"]; else block[":block/open"] = false;
  for (const w of t.watches.values()) if (w.live) w.cb(t.writer.pullTree(w.uid));
  t.flush();
}

test("model: fold the target, an ancestor of the target, and both ends", () => {
  const tree = (foldX, foldD1, foldD2) => n("R", "Root", [
    n("d1", "A?", [n("yes", "Yes: x", [n("x", "X", [n("x1", "X1")], !foldX)]), n("no", "No: y")], !foldD1),
    n("d2", "B?", [n("y2", "Yes: go"), n("n2", "No: back", [n("rf", "((x))")])], !foldD2),
    n("c", "Ship"),
  ]);
  assert.deepEqual(loops(flowStructure(tree(false, false, false))), ["n2>x:rf"]);
  assert.deepEqual(loops(flowStructure(tree(true, false, false))), ["n2>x:rf"], "a folded target keeps its arrow");
  assert.deepEqual(loops(flowStructure(tree(false, true, false))), ["n2>d1:rf"], "an ancestor of the target takes the arrow");
  assert.deepEqual(loops(flowStructure(tree(false, false, true))), ["d2>x:rf"], "a hidden source leaves from its folded ancestor");
  assert.deepEqual(loops(flowStructure(tree(true, true, true))), ["d2>d1:rf"], "both ends fold: arrow joins the two folded steps");
});

test("model: ends that collapse onto one drawn step draw nothing; a step folded over its own ref hides it", () => {
  const nested = (fold) => n("R", "Root", [n("a", "Mix", [n("d", "Ok?", [n("y", "Yes: fill"), n("no", "No: redo", [n("rf", "((a))")])])], !fold), n("c", "Ship")]);
  assert.deepEqual(loops(flowStructure(nested(false))), ["no>a:rf"]);
  assert.deepEqual(loops(flowStructure(nested(true))), [], "source and target are both inside the folded target");
  const own = flowStructure(n("R", "Start", [n("a", "A"), n("b", "B", [n("rf", "((a))")], false)]));
  assert.deepEqual(loops(own), [], "the existing rule: a folded parent hides its ref");
});

test("model: two refs folded onto one pair draw one arrow; unfolded they draw two", () => {
  const tree = (fold) => n("R", "Root", [
    n("a", "A", [n("a1", "A1"), n("a2", "A2")], !fold),
    n("b", "B", [n("r1", "((a1))"), n("r2", "((a2))")]),
  ]);
  assert.deepEqual(loops(flowStructure(tree(false))), ["b>a1:r1", "b>a2:r2"]);
  assert.deepEqual(loops(flowStructure(tree(true))), ["b>a:r1"], "no duplicate arrow onto the folded step");
});

test("model: a hidden loop source does not change merges of the folded step", () => {
  const tree = (fold) => n("R", "Root", [
    n("d", "Ok?", [n("y", "Yes: on", [n("rf", "((R))")]), n("no", "No: wait")], !fold),
    n("z", "Z"),
  ]);
  const edges = (st) => st.edges.filter((e) => e.kind !== "loop").map((e) => `${e.from}>${e.to}:${e.kind}`);
  assert.deepEqual(edges(flowStructure(tree(true))), ["R>d:seq", "d>z:seq"], "the folded decision still continues to Z");
  assert.deepEqual(loops(flowStructure(tree(true))), ["d>R:rf"]);
});

test("view: fold the target, unfold, the dashed arrow returns to the target with one element", () => {
  const raw = twoBranches();
  const t = setup({ raw });
  assert.deepEqual(dashes(t), [`${N("n2")}>${N("x")}|dashed|pmm-R-rf-l`]);
  foldVia(t, raw, "x", false);
  assert.deepEqual(dashes(t), [`${N("n2")}>${N("x")}|dashed|pmm-R-rf-l`]);
  foldVia(t, raw, "x", true);
  assert.deepEqual(dashes(t), [`${N("n2")}>${N("x")}|dashed|pmm-R-rf-l`]);
});

test("view: fold an ancestor of the target, the arrow moves to it and back", () => {
  for (const anc of ["yes", "d1"]) {
    const raw = twoBranches();
    const t = setup({ raw });
    foldVia(t, raw, anc, false);
    assert.deepEqual(dashes(t), [`${N("n2")}>${N(anc)}|dashed|pmm-R-rf-l`], anc);
    foldVia(t, raw, anc, true);
    assert.deepEqual(dashes(t), [`${N("n2")}>${N("x")}|dashed|pmm-R-rf-l`], `${anc} unfolded`);
    assert.equal(t.live().filter((e) => e.type === "arrow" && mmOf(e)?.flow?.kind === "loop").length, 1, "no stale copy");
  }
});

test("view: fold both ends, then unfold both, in either order", () => {
  for (const order of [["d1", "d2"], ["d2", "d1"]]) {
    const raw = twoBranches();
    const t = setup({ raw });
    foldVia(t, raw, order[0], false);
    foldVia(t, raw, order[1], false);
    assert.deepEqual(dashes(t), [`${N("d2")}>${N("d1")}|dashed|pmm-R-rf-l`], order.join());
    foldVia(t, raw, order[0], true);
    foldVia(t, raw, order[1], true);
    assert.deepEqual(dashes(t), [`${N("n2")}>${N("x")}|dashed|pmm-R-rf-l`], `${order.join()} unfolded`);
  }
});

test("view: a fold that swallows both ends removes the arrow, and unfold restores exactly one", () => {
  const raw = blk("R", "Root", [blk("a", "Mix", [blk("d", "Ok?", [blk("y", "Yes: fill"), blk("no", "No: redo", [blk("rf", "((a))")])])]), blk("c", "Ship")]);
  const t = setup({ raw });
  assert.equal(dashes(t).length, 1);
  foldVia(t, raw, "a", false);
  assert.deepEqual(dashes(t), []);
  foldVia(t, raw, "a", true);
  assert.deepEqual(dashes(t), [`${N("no")}>${N("a")}|dashed|pmm-R-rf-l`]);
});

test("reconcile: fold and unfold round trips reach zero ops", () => {
  const raw = twoBranches();
  const textOf = (u, x) => x.string;
  const run = (els) => applyOps(els, reconcile({ elements: els, tree: treeFromPull(raw, {}), sizes, textOf, layout: "flow" }));
  let els = run([]);
  for (const step of [["d1", false], ["d2", false], ["d1", true], ["d2", true]]) {
    const b = findRaw(raw, step[0]);
    if (step[1]) delete b[":block/open"]; else b[":block/open"] = false;
    els = run(els);
    const again = reconcile({ elements: els, tree: treeFromPull(raw, {}), sizes, textOf, layout: "flow" });
    assert.equal(again.add.length + again.update.length + again.remove.length, 0, step.join());
  }
});
