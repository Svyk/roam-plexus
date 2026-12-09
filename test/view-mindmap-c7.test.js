import test from "node:test";
import assert from "node:assert/strict";
import { createMindMap, mindMapDoor } from "../src/view/mindmap.js";
import { applyOps, hullId, makeSizer, nodeId, reconcile, mmOf } from "../src/model/mmsync.js";
import { treeFromPull } from "../src/model/mindmap.js";

const measure = (s, fs) => s.length * fs * 0.5;
const sizes = makeSizer(measure);
const blk = (uid, string, children = [], extra = {}) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": children.map((c, i) => ({ ...c, ":block/order": i })), ...extra });

const rawTree = () => blk("R", "Root", [
  blk("a", "Alpha", [blk("a1", "Alpha one", [blk("a11", "Deep")]), blk("a2", "Alpha two")]),
  blk("b", "Beta"),
]);

function setup({ raw = rawTree(), state = {}, matchMedia, now: nowFn } = {}) {
  const rafQ = [];
  const raf = (fn) => { rafQ.push(fn); return rafQ.length; };
  const caf = (id) => { rafQ[id - 1] = null; };
  const flush = () => { for (let n = 0; n < 5; n++) { const q = rafQ.splice(0); for (const fn of q) fn?.(); } };
  const toasts = [];
  const toaster = { show: (m) => toasts.push(m) };
  const tree0 = treeFromPull(raw, {});
  let elements = applyOps([], reconcile({ elements: [], tree: tree0, sizes, textOf: (u, n) => n.string, layout: "right" }));
  const writes = [];
  const listeners = { change: new Set(), up: new Set() };
  const app = {
    state: { cursorButton: "up", selectedElementIds: {}, isLoading: false, zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, ...state },
    scene: { nonce: 1, getSceneNonce() { return this.nonce; } },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene(u) {
      if (u.elements) { elements = u.elements; app.scene.nonce += 1; writes.push(u); }
      if (u.appState) app.state = { ...app.state, ...u.appState };
    },
    onChangeEmitter: { on: (cb) => { listeners.change.add(cb); return () => listeners.change.delete(cb); } },
    onPointerUpEmitter: { on: (cb) => { listeners.up.add(cb); return () => listeners.up.delete(cb); } },
  };
  const containerListeners = [];
  const containerEl = {
    children: [],
    append(node) { this.children.push(node); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    addEventListener: (t, fn, o) => containerListeners.push([t, fn, o]),
    removeEventListener: (t, fn) => { const i = containerListeners.findIndex(([tt, f]) => tt === t && f === fn); if (i >= 0) containerListeners.splice(i, 1); },
    focus() {},
  };
  const body = { children: [], append(el) { this.children.push(el); } };
  const doc = {
    body,
    visibilityState: "visible",
    addEventListener() {},
    removeEventListener() {},
    defaultView: { addEventListener() {}, removeEventListener() {}, ...(matchMedia ? { matchMedia } : {}) },
    createElement: () => {
      const l = [];
      const el = {
        style: {}, value: "", className: "",
        addEventListener: (t, fn) => l.push([t, fn]),
        removeEventListener() {},
        children: [],
        append(c) { this.children.push(c); },
        querySelectorAll() { return this.children; },
        remove() { const i = body.children.indexOf(el); if (i >= 0) body.children.splice(i, 1); },
        focus() {}, select() {},
      };
      return el;
    },
  };
  const calls = [];
  const writer = {
    pullTree: (uid) => { const st = [raw]; while (st.length) { const n = st.pop(); if (n[":block/uid"] === uid) return n; st.push(...(n[":block/children"] || [])); } return null; },
    watchTree: () => () => {},
    createChild: async (...a) => { calls.push(["createChild", ...a]); return { ok: true }; },
    createSiblingAfter: async (...a) => { calls.push(["createSiblingAfter", ...a]); return { ok: true }; },
    updateString: async (...a) => { calls.push(["updateString", ...a]); return { ok: true, written: true }; },
    setOpen: async (...a) => { calls.push(["setOpen", ...a]); return { ok: true }; },
    moveTo: async (...a) => { calls.push(["moveTo", ...a]); return { ok: true }; },
    moveBranch: async () => ({ ok: true }),
    copyBranch: async () => ({ ok: true }),
    deleteBranch: async () => ({ ok: true }),
    discardPlaceholder: async () => ({ ok: true }),
  };
  const api = { util: { generateUID: (() => { let n = 0; return () => `gen${++n}xxxx`; })() }, data: { pull: () => ({}) } };
  const zooms = [];
  const native = {
    activeEditor: () => ({ app }),
    selectedElementIds: (a) => Object.keys(a.state.selectedElementIds).filter((k) => a.state.selectedElementIds[k]),
    viewportRectOf: () => ({ left: 10, top: 20, width: 100, height: 40 }),
    zoomTo: (a, box) => { zooms.push(box); a.updateScene({ appState: { zoom: { value: 0.5 }, scrollX: 7, scrollY: 9 } }); },
  };
  const measurer = { measure, ensureFonts: async () => false, clear() {} };
  const mm = createMindMap({ doc, api, writer, measurer, native, toaster, raf, caf, now: nowFn ?? (() => Date.now()) });
  const unmount = mm.mount({ app, containerEl, outerEl: null, zIndex: 100 });
  flush();
  const key = (init) => {
    const e = { code: "", key: "", altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, repeat: false, isComposing: false, keyCode: 0, target: containerEl, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopImmediatePropagation() {}, ...init };
    for (const [t, fn] of [...containerListeners]) if (t === "keydown") fn(e);
    return e;
  };
  const select = (uid) => { app.state.selectedElementIds = { [nodeId("R", uid)]: true }; };
  const el = (uid) => elements.find((e) => e.id === nodeId("R", uid));
  return { mm, app, key, select, flush, toasts, calls, writes, zooms, el, elements: () => elements, door: () => mindMapDoor(app), rafQ, unmount, body };
}

const altDigit = (n, extra = {}) => ({ code: `Digit${n}`, key: String(n), altKey: true, ...extra });

test("Alt+1 folds to level 1, Alt+2 to level 2, Alt+0 opens all; only changed blocks are written", () => {
  const t = setup();
  t.select("a");
  t.key(altDigit(1));
  const set = (list) => list.filter((c) => c[0] === "setOpen").map((c) => `${c[2]}:${c[3]}`).sort();
  assert.deepEqual(set(t.calls), ["a1:false", "a:false"], "the fold covers the subtree");
  assert.ok(!t.el("a1") || t.el("a1").isDeleted, "children of a are hidden");
  t.calls.length = 0;
  t.key(altDigit(1));
  assert.deepEqual(t.calls, []);
  assert.ok(t.toasts.includes("Already folded to level 1"));
  t.calls.length = 0;
  t.key(altDigit(2));
  assert.deepEqual(set(t.calls), ["a:true"]);
  t.calls.length = 0;
  t.key(altDigit(0));
  assert.deepEqual(set(t.calls), ["a1:true"]);
  assert.ok(!t.el("a11").isDeleted);
});

test("fold keys do nothing in view mode and never while typing", () => {
  const t = setup({ state: { viewModeEnabled: true } });
  t.select("a");
  t.key(altDigit(1));
  assert.equal(t.calls.length, 0);
  const u = setup();
  u.select("a");
  u.app.state.editingTextElement = { id: "x" };
  u.key(altDigit(1));
  assert.equal(u.calls.length, 0);
});

test("Alt+Z cycles fit all, 100% at the node, then back to the first view", () => {
  const t = setup({ state: { zoom: { value: 0.8 }, scrollX: 11, scrollY: 22 } });
  t.select("b");
  t.key({ code: "KeyZ", key: "z", altKey: true });
  assert.equal(t.zooms.length, 1);
  assert.equal(t.app.state.zoom.value, 0.5);
  t.key({ code: "KeyZ", key: "z", altKey: true });
  assert.equal(t.app.state.zoom.value, 1);
  const b = t.el("b");
  assert.equal(t.app.state.scrollX, 500 - (b.x + b.width / 2));
  assert.equal(t.app.state.scrollY, 400 - (b.y + b.height / 2));
  t.key({ code: "KeyZ", key: "z", altKey: true });
  assert.equal(t.app.state.zoom.value, 0.8);
  assert.equal(t.app.state.scrollX, 11);
  assert.equal(t.app.state.scrollY, 22);
});

test("Shift+Enter adds a sibling above; the first child goes through createSiblingAfter then moveTo", () => {
  const t = setup();
  t.select("b");
  t.key({ code: "Enter", key: "Enter", shiftKey: true });
  assert.deepEqual(t.calls[0].slice(0, 3), ["createSiblingAfter", "R", "a"]);
  assert.equal(t.calls.filter((c) => c[0] === "moveTo").length, 0);
  const u = setup();
  u.select("a");
  u.key({ code: "Enter", key: "Enter", shiftKey: true });
  assert.equal(u.calls[0][0], "createSiblingAfter");
  assert.equal(u.calls[0][2], "a");
});

test("Shift+Enter on the first child creates after it and moves the new block before it", async () => {
  const t = setup();
  t.select("a");
  t.key({ code: "Enter", key: "Enter", shiftKey: true });
  await new Promise((r) => setTimeout(r, 0));
  const move = t.calls.find((c) => c[0] === "moveTo");
  assert.ok(move);
  assert.equal(move[3].parentUid, "R");
  assert.equal(move[3].beforeUid, "a");
});

test("Mod+Enter adds a child and follows, Mod+Shift+Enter a sibling; the new node is selected", () => {
  const t = setup();
  t.select("b");
  t.key({ code: "Enter", key: "Enter", ctrlKey: true });
  assert.equal(t.calls[0][0], "createChild");
  assert.deepEqual(Object.keys(t.app.state.selectedElementIds), [nodeId("R", "gen1xxxx")]);
  const u = setup();
  u.select("b");
  u.key({ code: "Enter", key: "Enter", metaKey: true, shiftKey: true });
  assert.equal(u.calls[0][0], "createSiblingAfter");
  assert.equal(u.calls[0][2], "b");
});

test("Alt+Shift+B draws a subtree outline behind the map, again removes it", () => {
  const t = setup();
  t.select("a");
  t.key({ code: "KeyB", key: "B", altKey: true, shiftKey: true });
  const hull = t.elements().find((e) => e.id === hullId("R", "a"));
  assert.ok(hull && !hull.isDeleted);
  assert.equal(hull.type, "line");
  assert.deepEqual(mmOf(t.el("R")).hulls, ["a"]);
  assert.equal(t.elements().findIndex((e) => e.id.startsWith("pmm-R-")), t.elements().indexOf(hull), "first of the map");
  assert.ok(t.elements().indexOf(hull) < t.elements().indexOf(t.el("R")), "behind the root");
  t.select("a");
  t.key({ code: "KeyB", key: "B", altKey: true, shiftKey: true });
  assert.equal(t.elements().find((e) => e.id === hullId("R", "a")).isDeleted, true);
  assert.equal(mmOf(t.el("R")).hulls, undefined);
});

test("the door: patchOptions writes the root marker, readOptions reads it, nodeStyle and toggleBox change the node", () => {
  const t = setup();
  t.select("a");
  const door = t.door();
  assert.ok(door);
  const opts = door.readOptions();
  assert.equal(opts.root, "R");
  assert.equal(opts.uid, "a");
  assert.equal(door.patchOptions({ spacing: { sib: 50, level: 120 } }), true);
  assert.deepEqual(mmOf(t.el("R")).spacing, { sib: 50, level: 120 });
  assert.equal(door.nodeStyle({ textColor: "#ff0000", border: "thick", subtree: true }), true);
  assert.equal(mmOf(t.el("a1")).textColor, "#ff0000");
  assert.equal(t.el("a11").strokeWidth, 4);
  assert.equal(door.toggleBox(), "unboxed");
  assert.equal(t.el("a").backgroundColor, "transparent");
  t.select("a");
  assert.equal(door.toggleBox(), "boxed");
  assert.notEqual(t.el("a").backgroundColor, "transparent");
});

test("the door: group and ungroup a branch, then ungroup from the grouped selection", () => {
  const t = setup();
  t.select("a");
  const door = t.door();
  assert.equal(door.toggleGroup(), "grouped");
  const gid = "pmm-R-a-g";
  assert.ok(t.el("a").groupIds.includes(gid));
  assert.ok(t.el("a11").groupIds.includes(gid));
  assert.equal(t.el("b").groupIds.length, 0);
  assert.equal(Object.keys(t.app.state.selectedGroupIds)[0], gid);
  t.app.state.selectedElementIds = Object.fromEntries(t.elements().filter((e) => (e.groupIds || []).includes(gid)).map((e) => [e.id, true]));
  assert.equal(door.toggleGroup(), "ungrouped");
  assert.equal(t.el("a").groupIds.includes(gid), false);
});

test("a layout change tweens over about 110 ms when motion is allowed, and writes once at the end when it is not", () => {
  let clock = 0;
  const calm = setup({ matchMedia: () => ({ matches: false }), now: () => clock });
  calm.select("a");
  const before = calm.writes.length;
  assert.equal(calm.mm.setLayout(calm.app, "down"), true);
  assert.equal(calm.writes.length, before, "nothing written until the first frame");
  assert.equal(mmOf(calm.el("R")).layout, "right", "marker not changed yet");
  clock = 40;
  calm.flush();
  assert.ok(calm.writes.length > before, "an in-between frame");
  const mid = calm.writes.at(-1).elements.find((e) => e.id === nodeId("R", "b"));
  clock = 200;
  calm.flush();
  const done = calm.el("b");
  assert.equal(mmOf(calm.el("R")).layout, "down");
  assert.notEqual(mid.y, done.y);
  assert.ok(calm.writes.length - before <= 12);

  const still = setup({ matchMedia: () => ({ matches: true }), now: () => clock });
  still.select("a");
  const w0 = still.writes.length;
  still.mm.setLayout(still.app, "down");
  assert.equal(still.writes.length, w0 + 1);
  assert.equal(mmOf(still.el("R")).layout, "down");
  const none = setup();
  none.select("a");
  const n0 = none.writes.length;
  none.mm.setLayout(none.app, "down");
  assert.equal(none.writes.length, n0 + 1);
});

test("an edit during a tween cancels it and lands in one piece; unmount leaves no frame behind", () => {
  let clock = 0;
  const t = setup({ matchMedia: () => ({ matches: false }), now: () => clock });
  t.select("a");
  t.mm.setLayout(t.app, "up");
  clock = 30;
  t.flush();
  t.door().patchOptions({ spacing: { sib: 40 } });
  assert.equal(mmOf(t.el("R")).spacing.sib, 40);
  clock = 500;
  t.flush();
  assert.equal(mmOf(t.el("R")).spacing.sib, 40);
  t.select("a");
  t.mm.setLayout(t.app, "down");
  t.unmount();
  const count = t.writes.length;
  clock = 900;
  t.flush();
  assert.ok(t.writes.length <= count + 1);
});

test("the door goes away with the editor", () => {
  const t = setup();
  assert.ok(t.door());
  t.unmount();
  assert.equal(t.door(), null);
});
