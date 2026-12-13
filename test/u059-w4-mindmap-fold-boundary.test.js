import test from "node:test";
import assert from "node:assert/strict";
import { createMindMap, mindMapDoor, FOLD_KEEPS_NESTED_KEY } from "../src/view/mindmap.js";
import { applyOps, boundaryId, hullId, makeSizer, nodeId, patchMarker, reconcile, mmOf } from "../src/model/mmsync.js";
import { treeFromPull, levelFoldChanges, countHidden, foldBadgeCount, sanitizeBoundaryStyle, boundaryStylePatch, boundaryLabelId, boundaryLabelPatches, boundaryLabelPlace } from "../src/model/mindmap.js";
import { foldChanges } from "../src/model/mm-edit.js";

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


// ---- SCR-34 fold levels and SCR-25 boundaries ----

const n = (uid, children = [], open) => ({ uid, string: uid, open, children });
const deep = () => n("r", [n("a", [n("a1", [n("a11", [n("a111")])], false), n("a2")]), n("b", [n("b1")]), n("c")]);
const sorted = (list) => list.map((c) => `${c.uid}:${c.open}`).sort();
const plainRaw = () => blk("R", "Root", [
  blk("a", "Alpha", [blk("a1", "Alpha one", [blk("a11", "Deep")], { ":block/open": false }), blk("a2", "Alpha two")]),
  blk("b", "Beta", [blk("b1", "Beta one")]),
]);
const setOpens = (t) => t.calls.filter((c) => c[0] === "setOpen").map((c) => `${c[2]}:${c[3]}`).sort();

test("levelFoldChanges: subtree mode is exactly the old foldChanges at every level", () => {
  for (const lvl of [0, 1, 2, 3, 9, -1, 1.5]) assert.deepEqual(sorted(levelFoldChanges(deep(), lvl)), sorted(foldChanges(deep(), lvl)), String(lvl));
  assert.deepEqual(levelFoldChanges(null, 1), []);
});

test("levelFoldChanges: keepNested closes only depth N, opens shallower, leaves deeper folds alone", () => {
  assert.deepEqual(sorted(levelFoldChanges(deep(), 1, { keepNested: true })), ["a:false", "b:false"]);
  assert.deepEqual(sorted(levelFoldChanges(deep(), 2, { keepNested: true })), [], "a1 is already closed, a11 below keeps its state");
  const opened = n("r", [n("a", [n("a1", [n("a11", [n("x")])])], false)], false);
  assert.deepEqual(sorted(levelFoldChanges(opened, 2, { keepNested: true })), ["a1:false", "a:true", "r:true"]);
  assert.deepEqual(sorted(levelFoldChanges(opened, 0, { keepNested: true })), ["a:true", "r:true"], "level 0 opens all either way");
});

test("fold badge counts every hidden descendant, nested folds included", () => {
  const t = deep();
  assert.equal(foldBadgeCount(t.children[0]), 4);
  assert.equal(foldBadgeCount(t.children[0]), countHidden(t.children[0]), "same number as the (+N) on the node");
  assert.equal(foldBadgeCount(t.children[2]), 0);
  assert.equal(foldBadgeCount(null), 0);
});

test("view: Alt+1 closes the subtree by default; the setting keeps the inner folds", () => {
  const a = setup({ raw: plainRaw(), layout: "right" });
  a.select("a");
  a.key({ code: "Digit1", key: "1", altKey: true });
  assert.deepEqual(setOpens(a), ["a:false", "b:false"], "a1 is already closed");
  const raw = blk("R", "Root", [blk("a", "Alpha", [blk("a1", "One", [blk("a11", "Deep")])]), blk("b", "Beta", [blk("b1", "B1")])]);
  const old = setup({ raw, layout: "right" });
  old.select("a");
  old.key({ code: "Digit1", key: "1", altKey: true });
  assert.deepEqual(setOpens(old), ["a1:false", "a:false", "b:false"], "default: the whole subtree");
  const keep = setup({ raw: blk("R", "Root", [blk("a", "Alpha", [blk("a1", "One", [blk("a11", "Deep")])]), blk("b", "Beta", [blk("b1", "B1")])]), layout: "right", mmOpts: { getSettings: () => ({ [FOLD_KEEPS_NESTED_KEY]: true }) } });
  keep.select("a");
  keep.key({ code: "Digit1", key: "1", altKey: true });
  assert.deepEqual(setOpens(keep), ["a:false", "b:false"], "a1 stays open inside the closed branch");
});

test("view: door foldLevel takes keepNested per call; a throwing settings reader falls back", () => {
  const raw = blk("R", "Root", [blk("a", "Alpha", [blk("a1", "One", [blk("a11", "Deep")])])]);
  const t = setup({ raw, layout: "right", mmOpts: { getSettings: () => { throw new Error("x"); } } });
  t.select("a");
  assert.equal(mindMapDoor(t.app).foldLevel(1, { keepNested: true }), true);
  assert.deepEqual(setOpens(t), ["a:false"]);
  t.calls.length = 0;
  t.select("a");
  assert.equal(mindMapDoor(t.app).foldLevel(0), true);
  assert.deepEqual(setOpens(t), ["a:true"]);
});

test("sanitizeBoundaryStyle and boundaryStylePatch", () => {
  assert.equal(sanitizeBoundaryStyle(null), null);
  assert.equal(sanitizeBoundaryStyle({ kind: "blob" }), null);
  assert.deepEqual(sanitizeBoundaryStyle({ kind: "boundary", strokeColor: " #1971C2 ", strokeStyle: "dotted", backgroundColor: "none", opacity: "250", label: "  Hot   zone " }),
    { kind: "boundary", strokeColor: "#1971c2", strokeStyle: "dotted", backgroundColor: "transparent", opacity: 100, label: "Hot zone" });
  assert.deepEqual(sanitizeBoundaryStyle({ kind: "outline", strokeColor: "red", strokeStyle: "wavy", backgroundColor: "", opacity: "" }), { kind: "outline" });
  assert.deepEqual(boundaryStylePatch({ kind: "boundary", backgroundColor: "#ffec99", strokeStyle: "solid" }), { strokeStyle: "solid", backgroundColor: "#ffec99", fillStyle: "solid" });
  assert.deepEqual(boundaryStylePatch({ kind: "outline", opacity: 40 }), { opacity: 40 });
});

test("boundary labels follow their owner and go when it goes", () => {
  const ids = { boundary: boundaryId, hull: hullId };
  const owner = { id: boundaryId("R", "a"), type: "rectangle", x: 100, y: 50, width: 10, height: 10, isDeleted: false };
  const label = { id: boundaryLabelId("R", "a", "boundary"), type: "text", x: 0, y: 0, isDeleted: false, customData: { plexus: { mmLabel: { map: "R", uid: "a", kind: "b" } } } };
  assert.deepEqual(boundaryLabelPatches([owner, label], "R", ids), [{ id: label.id, patch: boundaryLabelPlace(owner) }]);
  assert.deepEqual(boundaryLabelPatches([owner, { ...label, ...boundaryLabelPlace(owner) }], "R", ids), []);
  assert.deepEqual(boundaryLabelPatches([{ ...owner, isDeleted: true }, label], "R", ids), [{ id: label.id, patch: { isDeleted: true } }]);
  assert.deepEqual(boundaryLabelPatches([owner, label], "OTHER", ids), []);
  assert.ok(!label.id.startsWith("pmm-R-"), "labels live outside the map's own ids");
});

test("view: Alt+B then style: colour, dotted line and a label above the box; relayout moves the label; Alt+B removes both", () => {
  const t = setup({ raw: plainRaw(), layout: "right" });
  const door = mindMapDoor(t.app);
  t.select("a");
  assert.equal(door.styleBoundary({ kind: "boundary", strokeColor: "#e03131", strokeStyle: "dotted", label: "Mixing" }), "styled");
  const box = t.live().find((e) => e.id === boundaryId("R", "a"));
  assert.ok(box, "the boundary was turned on");
  assert.equal(box.strokeColor, "#e03131");
  assert.equal(box.strokeStyle, "dotted");
  const lbl = () => t.elements().find((e) => e.id === boundaryLabelId("R", "a", "boundary"));
  assert.equal(lbl().text, "Mixing");
  assert.deepEqual({ x: lbl().x, y: lbl().y }, boundaryLabelPlace(box));
  assert.deepEqual(door.boundaryState(), { boundary: true, outline: false, labels: { boundary: "Mixing", outline: "" }, flow: false });
  // a reconcile that keeps the box keeps the user's style
  t.select("b");
  t.key({ code: "KeyF", key: "f", altKey: true });
  t.flush();
  const box2 = t.live().find((e) => e.id === boundaryId("R", "a"));
  assert.equal(box2.strokeStyle, "dotted");
  assert.deepEqual({ x: lbl().x, y: lbl().y }, boundaryLabelPlace(box2));
  // relabel, then clear
  t.select("a");
  door.styleBoundary({ kind: "boundary", label: "Blend" });
  assert.equal(lbl().text, "Blend");
  assert.equal(t.elements().filter((e) => e.id === lbl().id).length, 1);
  door.styleBoundary({ kind: "boundary", label: "" });
  assert.equal(lbl().isDeleted, true);
  door.styleBoundary({ kind: "boundary", label: "Again" });
  assert.equal(lbl().isDeleted, false);
  t.select("a");
  t.key({ code: "KeyB", key: "b", altKey: true });
  t.flush();
  assert.ok(!t.live().some((e) => e.id === boundaryId("R", "a")));
  assert.equal(lbl().isDeleted, true, "the label goes with its boundary");
});

test("view: Alt+Shift+B outline takes a style and label; flow maps refuse the outline", () => {
  const t = setup({ raw: plainRaw(), layout: "right" });
  const door = mindMapDoor(t.app);
  t.select("b");
  assert.equal(door.styleBoundary({ kind: "outline", strokeColor: "#2f9e44", opacity: 60, label: "Beta zone" }), "styled");
  const hull = t.live().find((e) => e.id === hullId("R", "b"));
  assert.equal(hull.strokeColor, "#2f9e44");
  assert.equal(hull.opacity, 60);
  assert.equal(t.elements().find((e) => e.id === boundaryLabelId("R", "b", "outline")).text, "Beta zone");
  t.select("b");
  t.key({ code: "KeyB", key: "B", altKey: true, shiftKey: true });
  t.flush();
  assert.ok(!t.live().some((e) => e.id === hullId("R", "b")), "Alt+Shift+B toggles the outline off");
  assert.equal(t.elements().find((e) => e.id === boundaryLabelId("R", "b", "outline")).isDeleted, true);
  const f = setup();
  f.select("a");
  assert.equal(mindMapDoor(f.app).styleBoundary({ kind: "outline", label: "x" }), null);
  assert.ok(f.toasts.includes("Flow steps follow the outline"));
  assert.equal(mindMapDoor(f.app).styleBoundary({ kind: "boundary", strokeColor: "#000000" }), "styled", "flow maps keep Alt+B boxes");
});

import * as mmPack from "../src/packs/mindmap.js";
import { registerMindMapDoor } from "../src/view/mindmap.js";

function packSetup({ flow = false, forms = [], settings = {} } = {}) {
  const calls = [];
  const toasts = [];
  const app = {};
  registerMindMapDoor(app, {
    readOptions: () => ({ mm: { layout: flow ? "flow" : "right" }, flow, isRoot: false, el: {} }),
    foldLevel: (lvl, o) => calls.push(["foldLevel", lvl, o]),
    boundaryState: () => ({ boundary: false, outline: true, labels: { boundary: "", outline: "Old" } }),
    styleBoundary: (s) => { calls.push(["style", s]); return "styled"; },
  });
  const queue = [...forms];
  const seen = [];
  const env = {
    need: () => ({ app }), all: () => [], selectedIds: () => [], toast: (m) => toasts.push(m),
    form: async (spec) => { seen.push(spec); return queue.shift() ?? null; }, pick: async () => null,
    settings: () => settings, setSetting: async (k, v) => { calls.push(["setSetting", k, v]); return true; },
  };
  const rows = Object.fromEntries(mmPack.commands(env).map((r) => [r.id, r]));
  return { rows, calls, toasts, seen };
}

test("pack: fold to a level… passes the level and keepNested, and can remember it", async () => {
  const a = packSetup({ forms: [{ level: "2", keepNested: true, remember: true }], settings: { [FOLD_KEEPS_NESTED_KEY]: true } });
  await a.rows["fold-level-choose"].run();
  assert.equal(a.seen[0].fields.find((f) => f.key === "keepNested").value, true, "defaults from the setting");
  assert.deepEqual(a.calls, [["setSetting", FOLD_KEEPS_NESTED_KEY, true], ["foldLevel", 2, { keepNested: true }]]);
  const b = packSetup({ forms: [{ level: "0", keepNested: false }] });
  await b.rows["fold-level-choose"].run();
  assert.deepEqual(b.calls, [["foldLevel", 0, { keepNested: false }]]);
  const f = packSetup({ flow: true });
  await f.rows["fold-level-choose"].run();
  assert.deepEqual(f.calls, []);
  assert.ok(f.toasts.includes("Not used by flow maps"));
});

test("pack: boundary style… validates colours and sends a clean style", async () => {
  const a = packSetup({ forms: [{ kind: "outline", strokeColor: "#AABBCC", strokeStyle: "keep", backgroundColor: "none", opacity: " 40 ", label: "Zone" }] });
  await a.rows["boundary-style"].run();
  assert.equal(a.seen[0].fields.find((x) => x.key === "kind").value, "outline");
  assert.equal(a.seen[0].fields.find((x) => x.key === "label").value, "Old");
  assert.deepEqual(a.calls, [["style", { kind: "outline", strokeColor: "#AABBCC", strokeStyle: undefined, backgroundColor: "none", opacity: " 40 ", label: "Zone" }]]);
  const bad = packSetup({ forms: [{ kind: "boundary", strokeColor: "blue" }] });
  await bad.rows["boundary-style"].run();
  assert.deepEqual(bad.calls, []);
  assert.ok(bad.toasts.includes("Write colours as #rrggbb"));
  const flow = packSetup({ flow: true, forms: [{ kind: "boundary", strokeColor: "", strokeStyle: "dashed", label: "" }] });
  await flow.rows["boundary-style"].run();
  assert.deepEqual(flow.seen[0].fields.find((x) => x.key === "kind").options.map((o) => o.value), ["boundary"]);
  assert.equal(flow.calls[0][1].strokeStyle, "dashed");
});
