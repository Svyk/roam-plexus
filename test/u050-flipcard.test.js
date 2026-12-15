import assert from "node:assert/strict";
import test from "node:test";

import { TODAY_REF } from "../src/model/embeds.js";
import { BACK_SCREEN_CAP, backBox, backOf, badgeCandidates, flipUnits, hasBackContent } from "../src/model/flip-card.js";
import { createFlipLayer } from "../src/view/flip-layer.js";
import { createFlipCardActions } from "../src/actions-flip.js";
import { createActions } from "../src/actions.js";

// ---- a tiny DOM ----

class El {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.attrs = {};
    this.className = "";
    this.textContent = "";
    this.listeners = {};
  }
  append(...nodes) { for (const n of nodes) { n.remove(); n.parentNode = this; this.children.push(n); } }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn); }
  fire(type, event = {}) { const e = { type, target: this, stopPropagation() { this.stopped = true; }, preventDefault() {}, ...event }; for (const fn of this.listeners[type] ?? []) fn(e); return e; }
  closest() { return null; }
}

const el = (id, extra = {}) => ({ id, type: "rectangle", x: 100, y: 100, width: 200, height: 100, angle: 0, isDeleted: false, locked: false, groupIds: [], ...extra });
const withNote = (id, uid, extra = {}) => el(id, { link: `((${uid}))`, ...extra });
const U1 = "abcdefghi";
const U2 = "bcdefghij";
const U3 = "cdefghijk";

function setup({ elements, blocks = {}, selected = [], nonce = undefined } = {}) {
  const body = new El("body");
  const winListeners = {};
  const docListeners = {};
  const frames = [];
  const timers = [];
  const doc = {
    body,
    activeElement: null,
    defaultView: {
      requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; },
      cancelAnimationFrame() {},
      addEventListener: (t, fn) => { (winListeners[t] ??= []).push(fn); },
      removeEventListener: (t, fn) => { winListeners[t] = (winListeners[t] ?? []).filter((f) => f !== fn); },
      matchMedia: () => ({ matches: false }),
    },
    createElement: (tag) => new El(tag),
    addEventListener: (t, fn) => { (docListeners[t] ??= []).push(fn); },
    removeEventListener: (t, fn) => { docListeners[t] = (docListeners[t] ?? []).filter((f) => f !== fn); },
    querySelector: () => null,
    dispatchEvent() {},
  };
  const rendered = [];
  const unmounted = [];
  const strings = [];
  const api = {
    ui: { components: {
      renderBlock: ({ uid, el: node }) => { rendered.push(uid); node.rendered = uid; },
      renderString: ({ string }) => strings.push(string),
      unmountNode: ({ el: node }) => unmounted.push(node),
    } },
    data: { pull: () => ({ ":block/_refs": [{ ":block/uid": U3 }] }) },
  };
  const pulls = [];
  const created = [];
  const host = {
    pullBlock: (uid) => { pulls.push(uid); return blocks[uid] ?? null; },
    createBlock: async (args) => { created.push(args); return "newblock01"; },
    pageUidByTitle: () => "pageuid01",
    graphName: () => "g",
  };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, selectedElementIds: Object.fromEntries(selected.map((id) => [id, true])), selectedGroupIds: {}, theme: "light" },
    elements: elements ?? [withNote("a", U1)],
    sceneReads: 0,
    scene: nonce === undefined ? {} : { getSceneNonce: () => nonce.value },
    getSceneElementsIncludingDeleted() { this.sceneReads += 1; return this.elements; },
    updateScene() { app.updates = (app.updates ?? 0) + 1; },
  };
  const containerEl = Object.assign(new El(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }), focus() {} });
  let viewport = null;
  const toasts = [];
  const layer = createFlipLayer({
    doc, api, host, app, containerEl, subscribe: (_a, fn) => { viewport = fn; return () => {}; },
    sleep: async () => {}, setTimer: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; }, clearTimer: (t) => { t.cleared = true; },
    toast: (m) => toasts.push(m), reduceMotion: () => true,
  });
  const runFrame = () => { while (frames.length) frames.shift()(); };
  const runTimers = () => { while (timers.length) { const t = timers.shift(); if (!t.cleared) t.fn(); } };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  return { layer, doc, body, app, host, api, containerEl, rendered, unmounted, strings, pulls, created, toasts, winListeners, docListeners, runFrame, runTimers, tick, viewport: () => viewport };
}

// ---- the model ----

test("backOf: note link, bound block, block card, page card, other links", () => {
  assert.deepEqual(backOf([], withNote("a", U1)), { kind: "note", uid: U1 });
  assert.deepEqual(backOf([], el("b", { customData: { plexusBind: { uid: U2 } } })), { kind: "note", uid: U2 });
  assert.deepEqual(backOf([], el("c", { customData: { plexus: { embed: `((${U1}))` } } })), { kind: "children", uid: U1 });
  assert.deepEqual(backOf([], el("d", { customData: { plexus: { embed: "[[Some page]]" } } })), { kind: "refs", title: "Some page" });
  assert.deepEqual(backOf([], el("e", { customData: { plexus: { embed: TODAY_REF } } })), { kind: "none" });
  assert.deepEqual(backOf([], el("f", { link: "[[A page]]" })), { kind: "blocked" });
  assert.deepEqual(backOf([], el("g", { link: "https://example.com" })), { kind: "blocked" });
  assert.equal(backOf([], el("h")), null);
});

test("flipUnits: bound text counts as its container, a group counts once through its main shape", () => {
  const shapes = [
    el("a", { groupIds: ["g1"], width: 50, height: 50 }),
    withNote("b", U1, { groupIds: ["g1"], width: 20, height: 20 }),
    el("c", { groupIds: ["g2"], width: 10, height: 10 }),
    el("d", { groupIds: ["g2"], width: 300, height: 300 }),
    el("e"),
    { id: "t", type: "text", containerId: "e", x: 0, y: 0, width: 5, height: 5, isDeleted: false },
    { id: "arrow", type: "arrow", x: 0, y: 0, width: 5, height: 5, isDeleted: false },
  ];
  const units = flipUnits(shapes, ["a", "b", "c", "d", "t", "e", "arrow"]);
  assert.deepEqual(units.map((u) => u.id), ["b", "d", "e"]);
  assert.deepEqual(units[0].back, { kind: "note", uid: U1 });
  assert.equal(units[1].back, null);
  assert.equal(flipUnits(shapes, []).length, 0);
});

test("backBox grows to twice the shape or the screen cap, never below the shape", () => {
  const small = backBox({ width: 100, height: 50 }, 1, 1000);
  assert.equal(small.width, 220);
  assert.equal(small.minHeight, 50);
  assert.equal(small.maxHeight, 100);
  const tall = backBox({ width: 400, height: 400 }, 1, 1000);
  assert.equal(tall.maxHeight, BACK_SCREEN_CAP);
  assert.equal(tall.minHeight, 400);
  assert.equal(backBox({ width: 5000, height: 10 }, 1, 600).width, 600);
});

test("hasBackContent: a note counts by text or children, a card by children", () => {
  assert.equal(hasBackContent({ string: "", children: [] }, "note"), false);
  assert.equal(hasBackContent({ string: " hi ", children: [] }, "note"), true);
  assert.equal(hasBackContent({ string: "", children: [{ uid: U1 }] }, "note"), true);
  assert.equal(hasBackContent({ string: "text", children: [] }, "children"), false);
  assert.equal(hasBackContent({ string: "", children: [{ uid: U1 }] }, "children"), true);
  assert.equal(hasBackContent(null, "note"), false);
  assert.deepEqual(badgeCandidates([withNote("a", U1), el("b"), el("c", { customData: { plexus: { embed: "[[P]]" } } })]).map((c) => c.id), ["a"]);
});

// ---- the layer ----

test("flip a note shape: the back is the live block over the shape, nothing is written", async () => {
  const t = setup();
  assert.equal(t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } }), true);
  assert.deepEqual(t.rendered, [U1]);
  const root = t.body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges"));
  assert.equal(root.style.left, "100px");
  assert.equal(root.style.top, "100px");
  assert.equal(root.style.width, "220px");
  assert.equal(root.style.minHeight, "100px");
  assert.equal(root.style.maxHeight, "200px");
  assert.equal(t.layer.isFlipped("a"), true);
  assert.equal(t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } }), false);
  assert.equal(t.app.updates ?? 0, 0);
  assert.equal(t.created.length, 0);
});

test("flip state is memory only: a new layer for the same drawing shows every front", async () => {
  const t = setup();
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  t.layer.dispose();
  assert.equal(t.body.children.filter((c) => c.className.includes("plexus-flip")).length, 0);
  assert.equal(t.layer.flippedIds().length, 0);
  assert.equal(t.app.updates ?? 0, 0);
});

test("flip back unmounts the editor and removes the face", async () => {
  const t = setup();
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  await t.layer.flipBack("a");
  assert.equal(t.layer.isFlipped("a"), false);
  assert.equal(t.unmounted.length, 1);
  assert.equal(t.body.children.some((c) => c.className.includes("plexus-flip") && !c.className.includes("badges")), false);
});

test("Escape inside the back or on the canvas turns it back; the key does not reach the canvas", async () => {
  const t = setup();
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  const root = t.body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges"));
  const inner = new El();
  root.append(inner);
  const key = (target) => { const e = { key: "Escape", target, stopPropagation() { e.stopped = true; }, preventDefault() {} }; for (const fn of t.winListeners.keydown ?? []) fn(e); return e; };
  const e1 = key(inner);
  assert.equal(e1.stopped, true);
  await t.tick();
  assert.equal(t.layer.isFlipped("a"), false);
  assert.equal(t.winListeners.keydown?.length ?? 0, 0);
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  const e2 = key(t.containerEl);
  assert.equal(e2.stopped, true);
  await t.tick();
  assert.equal(t.layer.flippedIds().length, 0);
});

test("clicking the empty canvas turns every back; clicking inside a back does not", async () => {
  const t = setup({ elements: [withNote("a", U1), withNote("b", U2, { x: 500 })], selected: ["a", "b"] });
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  t.layer.flip({ id: "b", back: { kind: "note", uid: U2 } });
  const down = (target) => { for (const fn of t.docListeners.pointerdown ?? []) fn({ target }); };
  const root = t.body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges"));
  down(root);
  t.runTimers();
  assert.equal(t.layer.flippedIds().length, 2);
  down(t.containerEl);
  t.app.state.selectedElementIds = {};
  t.runTimers();
  await t.tick();
  assert.equal(t.layer.flippedIds().length, 0);
});

test("a click on the canvas that keeps a selection leaves the backs showing", async () => {
  const t = setup({ selected: ["a"] });
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  for (const fn of t.docListeners.pointerdown ?? []) fn({ target: t.containerEl });
  t.runTimers();
  await t.tick();
  assert.equal(t.layer.flippedIds().length, 1);
});

test("an embedded block card flips to its children, each an editable block", async () => {
  const t = setup({
    elements: [el("c", { customData: { plexus: { embed: `((${U1}))` } } })],
    blocks: { [U1]: { uid: U1, string: "parent", children: [{ uid: U2 }, { uid: U3 }] } },
  });
  assert.equal(t.layer.flip({ id: "c", back: { kind: "children", uid: U1 } }), true);
  assert.deepEqual(t.rendered, [U2, U3]);
});

test("a block card with no children shows a write row that creates the first child under the block", async () => {
  const t = setup({
    elements: [el("c", { customData: { plexus: { embed: `((${U1}))` } } })],
    blocks: { [U1]: { uid: U1, string: "parent", children: [] } },
  });
  t.layer.flip({ id: "c", back: { kind: "children", uid: U1 } });
  assert.equal(t.created.length, 0);
  const root = t.body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges"));
  const body = root.children[1];
  const row = body.children.find((c) => c.className === "plexus-flip-new");
  assert.ok(row);
  row.fire("click");
  await t.tick();
  assert.deepEqual(t.created, [{ parentUid: U1, order: "last", string: "" }]);
  assert.deepEqual(t.rendered, ["newblock01"]);
});

test("a page card flips to its linked references, read only", async () => {
  const t = setup({ elements: [el("p", { customData: { plexus: { embed: "[[Some page]]" } } })] });
  assert.equal(t.layer.flip({ id: "p", back: { kind: "refs", title: "Some page" } }), true);
  assert.deepEqual(t.strings, [`((${U3}))`]);
  assert.deepEqual(t.rendered, []);
});

test("a shape that vanished while flipped turns itself back", async () => {
  const t = setup();
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  t.app.elements = [];
  t.viewport()();
  t.runFrame();
  await t.tick();
  assert.equal(t.layer.flippedIds().length, 0);
});

test("the back follows pan and zoom", async () => {
  const t = setup();
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  t.app.state.scrollX = 50;
  t.app.state.zoom.value = 2;
  t.viewport()();
  t.runFrame();
  const root = t.body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges"));
  assert.equal(root.style.left, "300px");
  assert.equal(root.style.width, "400px");
  assert.equal(root.style.minHeight, "200px");
});

// ---- the dog-ear ----

test("the dog-ear shows only for a shape whose back has content, and only when visible", async () => {
  const t = setup({
    elements: [withNote("full", U1), withNote("empty", U2, { x: 400 }), withNote("far", U3, { x: 9000 })],
    blocks: { [U1]: { uid: U1, string: "text", children: [] }, [U2]: { uid: U2, string: "", children: [] }, [U3]: { uid: U3, string: "x", children: [] } },
  });
  t.runFrame();
  t.runTimers();
  t.runFrame();
  assert.equal(t.layer.badgeCount(), 1);
  assert.equal(t.pulls.includes(U3), false);
  assert.deepEqual([...new Set(t.pulls)].sort(), [U1, U2].sort());
});

test("a card's dog-ear needs children on the block; a page card gets none", async () => {
  const t = setup({
    elements: [
      el("c", { customData: { plexus: { embed: `((${U1}))` } } }),
      el("c2", { x: 400, customData: { plexus: { embed: `((${U2}))` } } }),
      el("p", { y: 400, customData: { plexus: { embed: "[[Page]]" } } }),
    ],
    blocks: { [U1]: { uid: U1, string: "has text only", children: [] }, [U2]: { uid: U2, string: "x", children: [{ uid: U3 }] } },
  });
  t.runFrame();
  t.runTimers();
  t.runFrame();
  assert.equal(t.layer.badgeCount(), 1);
});

test("panning and zooming does not scan the scene or pull blocks again", async () => {
  const nonce = { value: 1 };
  const t = setup({ nonce, elements: [withNote("a", U1)], blocks: { [U1]: { uid: U1, string: "text", children: [] } } });
  t.runFrame();
  t.runTimers();
  t.runFrame();
  const reads = t.app.sceneReads;
  const pulled = t.pulls.length;
  assert.equal(t.layer.badgeCount(), 1);
  for (let i = 0; i < 60; i += 1) {
    t.app.state.scrollX = i * 3;
    t.viewport()();
    t.runFrame();
  }
  assert.equal(t.app.sceneReads, reads);
  assert.equal(t.pulls.length, pulled);
  assert.equal(t.layer.badgeCount(), 1);
  nonce.value = 2;
  t.viewport()();
  t.runFrame();
  assert.equal(t.app.sceneReads, reads + 1);
  assert.equal(t.pulls.length, pulled);
});

test("after a flip back the dog-ear is read again", async () => {
  const blocks = { [U1]: { uid: U1, string: "", children: [] } };
  const t = setup({ blocks });
  t.runFrame();
  t.runTimers();
  t.runFrame();
  assert.equal(t.layer.badgeCount(), 0);
  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  blocks[U1] = { uid: U1, string: "now has text", children: [] };
  await t.layer.flipBack("a");
  t.runFrame();
  t.runTimers();
  t.runFrame();
  assert.equal(t.layer.badgeCount(), 1);
});

// ---- the actions ----

function actionsSetup({ elements, selected, blocks = {}, drawingUid = "drawing01", notesChildren = [] } = {}) {
  const t = setup({ elements, selected, blocks });
  const toasts = [];
  const writes = [];
  const flips = [];
  const layer = {
    flip: (unit) => { flips.push(unit); return t.layer.flip(unit); },
    flipBack: (id) => t.layer.flipBack(id),
    flipAllBack: () => t.layer.flipAllBack(),
    isFlipped: (id) => t.layer.isFlipped(id),
    flippedIds: () => t.layer.flippedIds(),
  };
  const host = {
    ...t.host,
    pullBlock: (uid) => (uid === drawingUid ? { uid, string: "{{[[excalidraw]]}}", children: notesChildren } : t.host.pullBlock(uid)),
    createBlock: async (args) => { t.created.push(args); return args.string === "Notes" ? "notesuid01" : `note${t.created.length}xyz`; },
  };
  const editor = { app: t.app, drawingUid, el: t.containerEl };
  const native = { activeEditor: () => editor, selectedElementIds: (app) => Object.keys(app.state.selectedElementIds).filter((id) => app.state.selectedElementIds[id]) };
  const guard = { guardedWrite: (app, { next }) => { const out = next(app.elements); writes.push(out); app.elements = out; return true; } };
  const actions = createFlipCardActions({ doc: t.doc, native, host, api: t.api, toaster: { show: (m) => toasts.push(m) }, guard, getLayer: () => layer, withLockFn: async (_n, fn) => ({ acquired: true, value: await fn() }) });
  return { ...t, actions, toasts, writes, flips, host };
}

test("flipSelection with a note link flips to that block and creates nothing", async () => {
  const t = actionsSetup({ selected: ["a"] });
  assert.equal(t.actions.flipSelection(), true);
  assert.deepEqual(t.rendered, [U1]);
  assert.equal(t.created.length, 0);
  assert.equal(t.writes.length, 0);
});

test("flipSelection with no note creates one under Notes, links the shape and shows its empty back", async () => {
  const t = actionsSetup({ elements: [el("a")], selected: ["a"] });
  assert.equal(t.actions.flipSelection(), true);
  await t.tick();
  await t.tick();
  assert.deepEqual(t.created, [{ parentUid: "drawing01", order: "last", string: "Notes" }, { parentUid: "notesuid01", order: "last", string: "" }]);
  assert.equal(t.writes.length, 1);
  assert.equal(t.app.elements[0].link, "((note2xyz))");
  assert.deepEqual(t.rendered, ["note2xyz"]);
});

test("flipSelection reuses an existing Notes block", async () => {
  const t = actionsSetup({ elements: [el("a")], selected: ["a"], notesChildren: [{ uid: "notesold01", string: "Notes" }] });
  t.actions.flipSelection();
  await t.tick();
  await t.tick();
  assert.deepEqual(t.created, [{ parentUid: "notesold01", order: "last", string: "" }]);
});

test("a group flips once through its main shape, the one that has the note", async () => {
  const group = [el("a", { groupIds: ["g"], width: 400, height: 400 }), withNote("b", U2, { groupIds: ["g"], width: 20, height: 20 })];
  const t = actionsSetup({ elements: group, selected: ["a", "b"] });
  assert.equal(t.actions.flipSelection(), true);
  assert.deepEqual(t.flips.map((u) => u.id), ["b"]);
  assert.deepEqual(t.rendered, [U2]);
});

test("a group with no note links only its main (largest) shape", async () => {
  const group = [el("a", { groupIds: ["g"], width: 400, height: 400 }), el("b", { groupIds: ["g"], width: 20, height: 20 })];
  const t = actionsSetup({ elements: group, selected: ["a", "b"] });
  t.actions.flipSelection();
  await t.tick();
  await t.tick();
  const [a, b] = t.app.elements;
  assert.ok(a.link?.startsWith("(("));
  assert.equal(b.link ?? null, null);
});

test("several selected shapes all flip; the hotkey again flips them back", async () => {
  const t = actionsSetup({ elements: [withNote("a", U1), withNote("b", U2, { x: 500 })], selected: ["a", "b"] });
  assert.equal(t.actions.flipSelection(), true);
  assert.deepEqual(t.layer.flippedIds().sort(), ["a", "b"]);
  assert.equal(t.actions.flipSelection(), true);
  await t.tick();
  assert.equal(t.layer.flippedIds().length, 0);
});

test("an embedded block card flips to its children through flipSelection", async () => {
  const t = actionsSetup({
    elements: [el("c", { customData: { plexus: { embed: `((${U1}))` } } })],
    selected: ["c"],
    blocks: { [U1]: { uid: U1, string: "parent", children: [{ uid: U2 }] } },
  });
  assert.equal(t.actions.flipSelection(), true);
  assert.deepEqual(t.rendered, [U2]);
  assert.equal(t.created.length, 0);
});

test("a block card of the drawing itself or of a drawing block does not flip", async () => {
  const self = actionsSetup({ elements: [el("c", { customData: { plexus: { embed: "((drawing01))" } } })], selected: ["c"] });
  assert.equal(self.actions.flipSelection(), true);
  assert.deepEqual(self.rendered, []);
  assert.deepEqual(self.toasts, ["This block cannot flip here"]);
  const nested = actionsSetup({
    elements: [el("c", { customData: { plexus: { embed: `((${U1}))` } } })],
    selected: ["c"],
    blocks: { [U1]: { uid: U1, string: "{{[[excalidraw]]}}", children: [] } },
  });
  nested.actions.flipSelection();
  assert.deepEqual(nested.rendered, []);
});

test("a shape that links to a page keeps its link: no note is made", async () => {
  const t = actionsSetup({ elements: [el("a", { link: "[[A page]]" })], selected: ["a"] });
  assert.equal(t.actions.flipSelection(), true);
  await t.tick();
  assert.deepEqual(t.toasts, ["This shape already links to a page"]);
  assert.equal(t.created.length, 0);
  assert.equal(t.app.elements[0].link, "[[A page]]");
});

test("a locked shape with no note is not given one", async () => {
  const t = actionsSetup({ elements: [el("a", { locked: true })], selected: ["a"] });
  t.actions.flipSelection();
  await t.tick();
  assert.deepEqual(t.toasts, ["Those shapes are locked"]);
  assert.equal(t.created.length, 0);
});

test("nothing selected, an arrow, or text being typed: flipSelection answers false", async () => {
  const none = actionsSetup({ selected: [] });
  assert.equal(none.actions.flipSelection(), false);
  const arrow = actionsSetup({ elements: [{ id: "x", type: "arrow", x: 0, y: 0, width: 1, height: 1, isDeleted: false }], selected: ["x"] });
  assert.equal(arrow.actions.flipSelection(), false);
  const typing = actionsSetup({ selected: ["a"] });
  typing.app.state.editingTextElement = { id: "a" };
  assert.equal(typing.actions.flipSelection(), false);
  assert.deepEqual(typing.rendered, []);
});

test("a second press while the note is still being made does not make a second note", async () => {
  const t = actionsSetup({ elements: [el("a")], selected: ["a"] });
  t.actions.flipSelection();
  t.actions.flipSelection();
  await t.tick();
  await t.tick();
  assert.equal(t.created.filter((c) => c.string === "").length, 1);
});

test("createActions exposes flipSelection and flipBackAll, and answers false without a layer", async () => {
  const toaster = { show() {} };
  const flipCard = { flipSelection: () => true, flipBackAll: () => Promise.resolve("back") };
  const withCard = createActions({ host: {}, native: {}, cache: {}, cold: {}, toaster, spotlight() {}, getSettings: () => ({}), doc: {}, flipCard });
  assert.equal(withCard.flipSelection(), true);
  assert.equal(await withCard.flipBackAll(), "back");
  const without = createActions({ host: {}, native: {}, cache: {}, cold: {}, toaster, spotlight() {}, getSettings: () => ({}), doc: {} });
  assert.equal(without.flipSelection(), false);
});

test("back face: the header keeps its height in a short back, so Open as full note never overlaps the first line", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const rule = css.match(/\.plexus-portal\.plexus-flip \.plexus-flip-head \{[^}]*\}/)?.[0] ?? "";
  assert.match(rule, /flex: none;/);
});

test("flip-layer: clicking empty space clears .block-highlight-blue even when an ancestor .rm-block wraps the flipped root", async () => {
  const t = setup();
  const bodyEvents = [];
  t.doc.defaultView.MouseEvent = class FakeMouseEvent {
    constructor(type, init = {}) { this.type = type; this.bubbles = !!init.bubbles; this.cancelable = !!init.cancelable; }
  };
  t.body.dispatchEvent = (ev) => { bodyEvents.push(ev.type); return true; };

  t.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  const root = t.body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges"));
  assert.ok(root);

  // Wrap root inside an ancestor .rm-block/.roam-block-container and implement real closest() walking up parentNode.
  const ancestorBlock = new El("div");
  ancestorBlock.className = "roam-block-container rm-block";
  t.body.append(ancestorBlock);
  ancestorBlock.append(root);

  const hl = new El("div");
  hl.className = "rm-block block-highlight-blue";
  root.append(hl);

  const matchSel = (node, sel) => {
    const classes = String(node.className ?? "").split(/\s+/).filter(Boolean);
    const tag = String(node.tagName ?? "").toLowerCase();
    return sel.split(",").map((s) => s.trim()).filter(Boolean).some((p) => (p.startsWith(".") ? classes.includes(p.slice(1)) : tag === p.toLowerCase()));
  };
  const installDom = (node) => {
    node.closest = (sel) => { for (let n = node; n; n = n.parentNode) if (matchSel(n, sel)) return n; return null; };
    node.querySelector = (sel) => {
      const cls = sel.replace(/^\./, "");
      const walk = (n) => {
        for (const c of n.children) {
          if (String(c.className ?? "").split(/\s+/).includes(cls)) return c;
          const found = walk(c);
          if (found) return found;
        }
        return null;
      };
      return walk(node);
    };
    for (const c of node.children) installDom(c);
  };
  installDom(t.body);

  // Sanity check: root.closest(".rm-block") climbs to ancestorBlock outside root.
  assert.equal(root.closest(".rm-block, .roam-block-container"), ancestorBlock);

  // Clicking empty space on root clears highlight despite ancestor .rm-block.
  root.fire("mousedown", { target: root });
  assert.deepEqual(bodyEvents, ["mousedown", "mouseup"]);

  // Clicking a block INSIDE root does NOT clear highlight.
  bodyEvents.length = 0;
  root.fire("mousedown", { target: hl });
  assert.deepEqual(bodyEvents, []);

  // Escape while highlighted clears highlight without flipping back; once cleared, Escape flips back.
  bodyEvents.length = 0;
  const esc1 = { key: "Escape", target: root, stopPropagation() { this.stopped = true; }, preventDefault() { this.defaultPrevented = true; } };
  for (const fn of t.winListeners.keydown ?? []) fn(esc1);
  assert.equal(esc1.stopped, true);
  assert.deepEqual(bodyEvents, ["mousedown", "mouseup"]);
  assert.equal(t.layer.isFlipped("a"), true);

  hl.className = "rm-block";
  const esc2 = { key: "Escape", target: root, stopPropagation() { this.stopped = true; }, preventDefault() { this.defaultPrevented = true; } };
  for (const fn of t.winListeners.keydown ?? []) fn(esc2);
  await t.tick();
  assert.equal(t.layer.isFlipped("a"), false);
});
