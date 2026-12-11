import { createWriteGuard } from "../src/host/guard.js";
import test from "node:test";
import assert from "node:assert/strict";
import { createMindMap, mindMapDoor } from "../src/view/mindmap.js";
import { applyOps, makeSizer, nodeId, reconcile, mmOf } from "../src/model/mmsync.js";
import { treeFromPull } from "../src/model/mindmap.js";

const measure = (s, fs) => s.length * fs * 0.5;
const sizes = makeSizer(measure);
const blk = (uid, string, children = [], extra = {}) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": children.map((c, i) => ({ ...c, ":block/order": i })), ...extra });

function rawTree() {
  return blk("R", "Root", [blk("a", "Alpha", [blk("a1", "Alpha one")]), blk("b", "Beta")]);
}

function setup({ raw = rawTree(), state = {}, mmOpts = {}, mountOpts = {}, pull = () => ({}) } = {}) {
  const rafQ = [];
  const raf = (fn) => { rafQ.push(fn); return rafQ.length; };
  const caf = (id) => { rafQ[id - 1] = null; };
  const flush = () => { for (let n = 0; n < 5; n++) { const q = rafQ.splice(0); for (const fn of q) fn?.(); } };
  const toasts = [];
  const toaster = { show: (m, o) => toasts.push(m) };
  const tree0 = treeFromPull(raw, {});
  let elements = applyOps([], reconcile({ elements: [], tree: tree0, sizes, textOf: (u, n) => n.string, layout: "right" }));
  const listeners = { change: new Set(), up: new Set(), scroll: new Set() };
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
    onPointerUpEmitter: { on: (cb) => { listeners.up.add(cb); return () => listeners.up.delete(cb); } },
    updates: 0,
  };
  const containerListeners = [];
  const containerEl = {
    children: [],
    append(node) { this.children.push(node); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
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
        children: [],
        append(c) { this.children.push(c); },
        querySelectorAll() { return this.children; },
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
    discardPlaceholder: async (...a) => { calls.push(["discardPlaceholder", ...a]); return { ok: true }; },
  };
  const api = {
    util: { generateUID: (() => { let n = 0; return () => `gen${++n}xxxx`; })() },
    data: { pull },
  };
  const native = {
    activeEditor: () => ({ app }),
    selectedElementIds: (a) => Object.keys(a.state.selectedElementIds).filter((k) => a.state.selectedElementIds[k]),
    viewportRectOf: () => ({ left: 10, top: 20, width: 100, height: 40 }),
    zoomTo() {},
  };
  const measurer = { measure, ensureFonts: async () => false, clear() {} };
  const { writer: writerPatch, ...mmRest } = mmOpts;
  if (writerPatch) Object.assign(writer, writerPatch);
  const mm = createMindMap({ doc, api, writer, measurer, native, toaster, raf, caf, now: () => Date.now(), ...mmRest });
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
  return { docListeners, viewListeners, mm, app, key, select, flush, toasts, calls, watches, listeners, containerListeners, containerEl, doc, unmount, el, live, elements: () => elements, setElements: (e) => { elements = e; app.scene.nonce += 1; }, fireChange: () => { for (const cb of [...listeners.change]) cb(); }, writer };
}


const boot = (o = {}) => { const t = setup(o); t.watches.get("R").cb(o.raw ?? rawTree()); t.flush(); return t; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const rootMM = (t) => mmOf(t.elements().find((e) => mmOf(e)?.root === true));
const linkRaw = () => blk("R", "Root", [blk("aaaaaaaa1", "Alpha", [blk("aaaaaaaa2", "Alpha one")]), blk("bbbbbbbb1", "Beta")]);
const taskRaw = () => blk("R", "Root", [blk("a", "{{[[TODO]]}} Do it", [blk("a1", "Alpha one")]), blk("b", "See ((abcdefghi))")]);

test("the door exposes the new commands", () => {
  const t = boot();
  const door = mindMapDoor(t.app);
  for (const k of ["selectedNodes", "linkNodes", "taskDialog", "setDecoration", "toggleEmbed", "setAutoLayout", "rearrange", "openDock", "closeDock", "copyBranch", "cutBranch", "pasteBranch"]) assert.equal(typeof door[k], "function", k);
});

test("link two selected nodes: stored on the root marker, drawn as a dashed arrow, note block written for the label", async () => {
  const t = boot({ raw: linkRaw() });
  const door = mindMapDoor(t.app);
  t.app.state.selectedElementIds = { [nodeId("R", "aaaaaaaa2")]: true, [nodeId("R", "bbbbbbbb1")]: true };
  const r = door.linkNodes({ label: "supports" });
  await tick(); t.flush();
  assert.ok(r);
  const links = rootMM(t).links;
  assert.equal(links.length, 1);
  assert.equal(links[0].label, "supports");
  const arrow = t.live().find((e) => mmOf(e)?.xlink === links[0].id);
  assert.ok(arrow);
  assert.equal(arrow.strokeStyle, "dashed");
  const note = t.calls.find(([k]) => k === "createChild");
  assert.ok(note, "a note block is written under the source node");
  assert.match(note[note.length - 1].string ?? "", /^Linked to \(\(\w+\)\): supports$/);
});

test("linking needs two nodes", () => {
  const t = boot({ raw: linkRaw() });
  const door = mindMapDoor(t.app);
  t.select("aaaaaaaa1");
  door.linkNodes({ label: "x" });
  assert.equal(rootMM(t).links, undefined);
  assert.ok(t.toasts.length > 0);
});

test("deleting a link arrow removes the link and the note; the nodes stay", async () => {
  const calls = [];
  const t = boot({ raw: linkRaw(), mmOpts: { writer: { removeNote: async (...a) => { calls.push(["removeNote", ...a]); return { ok: true }; } } } });
  const door = mindMapDoor(t.app);
  t.app.state.selectedElementIds = { [nodeId("R", "aaaaaaaa2")]: true, [nodeId("R", "bbbbbbbb1")]: true };
  door.linkNodes({ label: "x" });
  await tick(); t.flush();
  const id = rootMM(t).links[0].id;
  t.setElements(t.elements().map((e) => (mmOf(e)?.xlink === id ? { ...e, isDeleted: true, version: e.version + 1 } : e)));
  t.fireChange(); await tick(); t.flush();
  assert.equal(rootMM(t).links, undefined);
  assert.equal(calls.filter(([k]) => k === "removeNote").length, 1);
  assert.ok(t.el("aaaaaaaa2") && !t.el("aaaaaaaa2").isDeleted);
});

test("editing a link label in place changes the label and the note block", async () => {
  const t = boot({ raw: linkRaw() });
  const door = mindMapDoor(t.app);
  t.app.state.selectedElementIds = { [nodeId("R", "aaaaaaaa2")]: true, [nodeId("R", "bbbbbbbb1")]: true };
  door.linkNodes({ label: "old" });
  await tick(); t.flush();
  const link = rootMM(t).links[0];
  assert.ok(door.setLinkLabel("R", link.id, "new words"));
  await tick(); t.flush();
  assert.equal(rootMM(t).links[0].label, "new words");
  const upd = t.calls.find(([k, , , s]) => k === "updateString" && /new words/.test(String(s ?? "")));
  assert.ok(upd || t.calls.some(([k]) => k === "updateString"), "the note block was rewritten");
});

test("Alt+D asks for date and priority, shows the exact string, then writes it", async () => {
  const t = boot({ raw: taskRaw() });
  const door = mindMapDoor(t.app);
  t.select("a");
  const asked = [];
  const form = async (spec) => { asked.push(spec); return asked.length === 1 ? { date: "2026-12-12", priority: "high" } : { ok: true }; };
  const out = await door.taskDialog({ form });
  assert.equal(out, "{{[[TODO]]}} Do it [[December 12th, 2026]] #[[priority/high]]");
  assert.equal(asked.length, 2);
  assert.equal(asked[1].fields[0].hint, out);
  const w = t.calls.find(([k]) => k === "updateString");
  assert.ok(w);
  assert.ok(w.includes(out));
});

test("the task dialog writes nothing when cancelled, on a bad date, or on a node that is not a task", async () => {
  const t = boot({ raw: taskRaw() });
  const door = mindMapDoor(t.app);
  t.select("a");
  assert.equal(await door.taskDialog({ form: async () => null }), null);
  assert.equal(await door.taskDialog({ form: async () => ({ date: "whenever", priority: "none" }) }), null);
  let n = 0;
  assert.equal(await door.taskDialog({ form: async () => (++n === 1 ? { date: "", priority: "low" } : null) }), null);
  t.select("b");
  assert.equal(await door.taskDialog({ form: async () => { throw new Error("no"); } }), null);
  assert.equal(t.calls.filter(([k]) => k === "updateString").length, 0);
});

test("a decoration sits on the node marker and as an element; null removes it", () => {
  const t = boot();
  const door = mindMapDoor(t.app);
  t.select("a");
  assert.equal(door.setDecoration({ k: "emoji", v: "\u{1F600}" }), true);
  t.flush();
  assert.equal(mmOf(t.el("a")).deco.v, "\u{1F600}");
  assert.ok(t.live().some((e) => mmOf(e)?.decoOf === "a"));
  assert.equal(door.setDecoration({ k: "emoji", v: "<b>" }), false);
  door.setDecoration(null);
  t.flush();
  assert.equal(mmOf(t.el("a")).deco, undefined);
  assert.ok(!t.live().some((e) => mmOf(e)?.decoOf === "a"));
});

test("Alt+E flips a node with a block ref into an embed card and back, and refuses a plain node", () => {
  const t = boot({ raw: taskRaw() });
  const door = mindMapDoor(t.app);
  t.select("a");
  assert.equal(door.toggleEmbed(), null);
  assert.ok(t.toasts.some((m) => /page link or block ref/.test(m)));
  t.select("b");
  assert.equal(door.toggleEmbed(), "embed");
  t.flush();
  assert.equal(t.el("b").customData.plexus.embed, "((abcdefghi))");
  assert.equal(door.toggleEmbed(), "text");
  t.flush();
  assert.equal(t.el("b").customData?.plexus?.embed, undefined);
});

test("auto layout off is stored on the root marker; Alt+R clears pins and lays the map out once", () => {
  const t = boot();
  const door = mindMapDoor(t.app);
  t.select("b");
  assert.equal(door.setAutoLayout(false), true);
  t.flush();
  assert.equal(rootMM(t).auto, false);
  const home = { x: t.el("b").x, y: t.el("b").y };
  t.setElements(t.elements().map((e) => (e.id === nodeId("R", "b") ? { ...e, x: e.x + 90, y: e.y + 60 } : e)));
  t.fireChange(); t.flush();
  assert.equal(t.el("b").x, home.x + 90);
  t.select("b");
  assert.equal(door.rearrange(), true);
  t.flush();
  assert.equal(t.el("b").x, home.x);
  assert.equal(rootMM(t).auto, false);
  assert.equal(door.setAutoLayout(true), true);
  t.flush();
  assert.equal(rootMM(t).auto, undefined);
});

test("Alt+D, Alt+E and Alt+R need one selected node and ignore key repeat", () => {
  const t = boot({ raw: taskRaw() });
  const none = t.key({ code: "KeyE", key: "e", altKey: true });
  assert.equal(none.defaultPrevented, false);
  t.select("b");
  const first = t.key({ code: "KeyE", key: "e", altKey: true });
  assert.equal(first.defaultPrevented, true);
  t.flush();
  assert.equal(t.el("b").customData.plexus.embed, "((abcdefghi))");
  t.key({ code: "KeyE", key: "e", altKey: true, repeat: true });
  t.flush();
  assert.equal(t.el("b").customData.plexus.embed, "((abcdefghi))");
});

test("the input box opens from the door, adds a child on Enter and closes on Escape", async () => {
  const t = boot();
  const door = mindMapDoor(t.app);
  t.select("a");
  door.openDock({});
  t.flush();
  const box = t.doc.body.children.find((c) => /plexus-mm-dock/.test(c.className));
  assert.ok(box, "the box was added to the page");
  const input = box.children[0];
  input.value = "fresh idea";
  input.fire("keydown", { key: "Enter" });
  await tick(); t.flush();
  assert.ok(t.calls.some(([k, , , o]) => k === "createChild" && o?.string === "fresh idea"));
  input.fire("keydown", { key: "Escape" });
  assert.equal(t.doc.body.children.some((c) => /plexus-mm-dock/.test(c.className)), false);
});

test("unmount removes the input box and leaves no listeners", () => {
  const t = boot();
  const door = mindMapDoor(t.app);
  t.select("a");
  door.openDock({});
  t.unmount();
  assert.equal(t.doc.body.children.length, 0);
  assert.equal(t.containerListeners.length, 0);
});

test("Alt+C then Alt+V copies a branch and the copy keeps its decoration and colour", async () => {
  const raw = linkRaw();
  const copied = [];
  const t = boot({ raw, mmOpts: { writer: { copyBranch: async (...a) => { copied.push(a); return { ok: true, uid: "newnode01", map: { aaaaaaaa1: "newnode01", aaaaaaaa2: "newnode02" } }; } } } });
  t.select("aaaaaaaa1");
  mindMapDoor(t.app).setDecoration({ k: "emoji", v: "\u{1F600}" });
  t.flush();
  t.key({ code: "KeyC", key: "c", altKey: true });
  await tick();
  t.select("bbbbbbbb1");
  t.key({ code: "KeyV", key: "v", altKey: true });
  await tick(); await tick();
  assert.equal(copied.length, 1);
  assert.deepEqual(copied[0].slice(0, 3), ["R", "aaaaaaaa1", "bbbbbbbb1"]);
  const after = blk("R", "Root", [
    blk("aaaaaaaa1", "Alpha", [blk("aaaaaaaa2", "Alpha one")]),
    blk("bbbbbbbb1", "Beta", [blk("newnode01", "Alpha", [blk("newnode02", "Alpha one")])]),
  ]);
  t.watches.get("R").cb(after);
  t.flush();
  const copy = t.el("newnode01");
  assert.ok(copy);
  assert.equal(mmOf(copy).deco.v, "\u{1F600}");
});

test("a node's children never lose a decoration on the original when the copy is made", async () => {
  const t = boot({ raw: linkRaw() });
  t.select("aaaaaaaa1");
  mindMapDoor(t.app).setDecoration({ k: "emoji", v: "\u{1F600}" });
  t.flush();
  t.key({ code: "KeyC", key: "c", altKey: true });
  await tick();
  assert.equal(mmOf(t.el("aaaaaaaa1")).deco.v, "\u{1F600}");
});
