import assert from "node:assert/strict";
import test from "node:test";

import { BIND_KEY } from "../src/model/bind-tools.js";
import { backUses, openOnDrawing, setBackOpener, setBackUses } from "../src/model/back-uses.js";
import { backsInScene, byDrawing, createEmbedIndex, notesUidsOf } from "../src/model/embed-index.js";
import { createActions } from "../src/actions.js";
import * as flipPack from "../src/packs/flip.js";
import { installOutlineMarks, startOutlineMarks } from "../src/view/outline-marks.js";
import { createDrawingFlip } from "../src/view/flip-draw.js";
import { FakeDoc, FakeNode, fire } from "./helpers-fake-dom.js";

// --- fake DOM: classes, tags, attributes, children, simple selectors (.a, tag, [attr]) ---
class El {
  constructor(tag = "div", cls = "") {
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.children = [];
    this.parent = null;
    this.attrs = {};
    this.classes = new Set(cls.split(/\s+/).filter(Boolean));
    this.style = {};
    this.listeners = {};
    this.textContent = "";
    this.removed = false;
  }
  get className() { return [...this.classes].join(" "); }
  set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get classList() { return { contains: (c) => this.classes.has(c) }; }
  get isConnected() { let n = this; while (n.parent) n = n.parent; return n.root === true && !this.removed; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  append(...nodes) { for (const n of nodes) { n.parent = this; n.removed = false; this.children.push(n); } }
  remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn); }
  fire(type, extra = {}) { const e = { type, target: this, preventDefault() {}, stopPropagation() {}, ...extra }; for (const fn of this.listeners[type] ?? []) fn(e); }
  matches(sel) {
    if (sel.startsWith(".")) return this.classes.has(sel.slice(1));
    if (sel.startsWith("[")) return sel.slice(1, -1) in this.attrs;
    return this.tagName === sel.toUpperCase();
  }
  closest(sel) { for (let n = this; n; n = n.parent) if (n.matches?.(sel)) return n; return null; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter((n) => n.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

function world({ settings = {} } = {}) {
  const body = new El("body");
  body.root = true;
  const main = new El("div", "roam-body-main");
  const side = new El("div");
  side.attrs.id = "right-sidebar";
  side.matches = (sel) => (sel === "#right-sidebar" ? true : El.prototype.matches.call(side, sel));
  body.append(main, side);
  const observers = [];
  class Obs {
    constructor(cb) { this.cb = cb; this.roots = []; observers.push(this); }
    observe(root) { this.roots.push(root); }
    disconnect() { this.roots = []; this.off = true; }
  }
  const doc = {
    body, activeElement: null, hidden: false,
    createElement: (tag) => new El(tag),
    querySelector: (sel) => (sel === "#right-sidebar" ? side : body.querySelector(sel)),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener: (t, fn) => body.addEventListener(t, fn),
    removeEventListener: (t, fn) => body.removeEventListener(t, fn),
    defaultView: null,
  };
  const idles = [];
  const idle = (fn) => { idles.push(fn); return () => { const i = idles.indexOf(fn); if (i >= 0) idles.splice(i, 1); }; };
  const flush = () => { const list = idles.splice(0); for (const fn of list) fn(); };
  const block = (uid, parent = main) => {
    const container = new El("div", "roam-block-container");
    const bm = new El("div", "rm-block-main");
    const input = new El("div", "rm-block__input roam-block");
    input.attrs.id = `block-input-graph-body-outline-page00001-${uid}`;
    bm.append(input);
    container.append(bm);
    parent.append(container);
    return { container, main: bm, input };
  };
  const host = {
    blockUidFromNode: (n) => (n?.getAttribute?.("id") ?? "").slice(-9) || null,
    pageUidByTitle: (t) => (t === "Alpha" ? "pageAlpha1" : null),
    pullBlock: () => ({ children: [] }),
  };
  return { body, main, side, doc, idle, flush, idles, block, host, observers, settings };
}


FakeNode.prototype.querySelectorAll = function querySelectorAll(sel) {
  const classes = sel.split(",").map((s) => s.trim().replace(/^\./, ""));
  const out = [];
  this.walk((n) => { if (n !== this && classes.some((c) => n.className.split(/\s+/).includes(c))) out.push(n); });
  return out;
};

const rect = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 100, height: 50, isDeleted: false, ...extra });
const text = (id, containerId, t, extra = {}) => ({ id, type: "text", containerId, text: t, x: 0, y: 0, width: 10, height: 10, isDeleted: false, ...extra });
const SCENE = [
  rect("linked", { link: "((noteLnk01))" }),
  text("linkedText", "linked", "Ask"),
  rect("bound", { customData: { [BIND_KEY]: { uid: "boundUid1", label: "text", colour: null } } }),
  rect("viaText"),
  text("innerLink", "viaText", "Via", { link: "((viaTxt001))" }),
  rect("plain"),
  rect("gone", { link: "((goneUid01))", isDeleted: true }),
  rect("page", { link: "[[Some page]]" }),
];

const tree = {
  d1: { uid: "d1", string: "{{[[excalidraw]]}}", children: [{ uid: "notes0001", string: "Notes" }] },
  notes0001: { uid: "notes0001", string: "Notes", children: [{ uid: "noteA0001", string: "a" }, { uid: "noteB0001", string: "b" }] },
  noteA0001: { uid: "noteA0001", string: "a", children: [{ uid: "deep00001", string: "c" }] },
  noteB0001: { uid: "noteB0001", string: "b", children: [] },
  deep00001: { uid: "deep00001", string: "c", children: [] },
};
const treeHost = (extra = {}) => ({
  drawing: (uid) => (uid === "d1" ? { hash: 1, elements: SCENE } : null),
  pullBlock: (uid) => tree[uid] ?? { children: [] },
  pageUidByTitle: () => null,
  ...extra,
});

async function builtIndex(host = treeHost()) {
  const idx = createEmbedIndex({ host, listDrawings: () => [{ uid: "d1", pageTitle: "Probe board" }] });
  await idx.refresh();
  return idx;
}

// --- 1. the index ---
test("backs: a note-linked shape, a bound shape and bound text with a link are role back, with the front label", async () => {
  assert.deepEqual(backsInScene(SCENE).map((b) => [b.elementId, b.uid, b.label]), [
    ["linked", "noteLnk01", "Ask"],
    ["bound", "boundUid1", "Shape"],
    ["viaText", "viaTxt001", "Via"],
  ]);
  const idx = await builtIndex();
  assert.deepEqual(idx.lookupBack("noteLnk01"), [{ drawingUid: "d1", elementId: "linked", drawingName: "Probe board", role: "back", label: "Ask" }]);
  assert.equal(idx.lookupBack("boundUid1")[0].role, "back");
  assert.equal(idx.lookupBack("viaTxt001")[0].elementId, "viaText");
  assert.deepEqual(idx.lookupBack("goneUid01"), []);
  assert.deepEqual(idx.lookupBack("nothere01"), []);
});

test("notes: the Notes block and every descendant are role notes with no element, capped", async () => {
  const idx = await builtIndex();
  for (const uid of ["notes0001", "noteA0001", "noteB0001", "deep00001"]) {
    assert.deepEqual(idx.lookupNotes(uid), [{ drawingUid: "d1", elementId: null, drawingName: "Probe board", role: "notes", label: "" }], uid);
  }
  assert.deepEqual(idx.lookupNotes("plain0001"), []);
  const wide = { d1: { uid: "d1", children: [{ uid: "notes0001", string: "Notes" }] }, notes0001: { children: Array.from({ length: 800 }, (_, i) => ({ uid: `k${String(i).padStart(8, "0")}`, string: "x" })) } };
  assert.equal(notesUidsOf({ pullBlock: (u) => wide[u] ?? { children: [] } }, "d1", 500).length, 500);
  assert.deepEqual(notesUidsOf({ pullBlock: () => ({ children: [] }) }, "d1"), []);
});

test("cards keep working: lookup still returns only card rows, now with a role", async () => {
  const [anchor] = [{ id: "card1", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false, customData: { plexus: { embed: "((cardUid01))" } } }];
  const idx = await builtIndex(treeHost({ drawing: () => ({ hash: 1, elements: [...SCENE, anchor] }) }));
  const rows = idx.lookup("cardUid01");
  assert.deepEqual(rows.map((r) => [r.elementId, r.role]), [["card1", "card"]]);
  assert.deepEqual(idx.lookup("noteLnk01"), []);
  assert.deepEqual(idx.lookupAll("noteLnk01").map((r) => r.role), ["back"]);
  assert.deepEqual(idx.lookupAll("noteA0001").map((r) => r.role), ["notes"]);
});

test("the notes walk happens once per drawing hash, not on every refresh", async () => {
  let pulls = 0;
  const host = treeHost({ pullBlock: (u) => { pulls += 1; return tree[u] ?? { children: [] }; } });
  const idx = createEmbedIndex({ host, listDrawings: () => [{ uid: "d1" }] });
  await idx.refresh();
  const first = pulls;
  await idx.refresh();
  assert.equal(pulls - first, 1, "one pull for the drawing name, none for the notes tree");
});

test("setBackUses is registered by startOutlineMarks and removed on stop; backUses reads cards, backs and notes", async () => {
  const w = world();
  const host = { ...w.host, ...treeHost() };
  const drawingLister = { data: { q: () => [["d1", "Probe board"]] } };
  const stop = startOutlineMarks({ doc: w.doc, host, api: drawingLister, getSettings: () => ({}), idle: w.idle, MutationObserverImpl: Obs0(w) });
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(backUses("noteLnk01").map((r) => r.role), ["back"]);
  assert.deepEqual(backUses("deep00001").map((r) => r.role), ["notes"]);
  stop();
  assert.deepEqual(backUses("noteLnk01"), []);
  assert.equal(openOnDrawing("noteLnk01"), null);
});

// --- 2. marks ---
function Obs0(w) {
  return class {
    constructor(cb) { this.cb = cb; w.observers.push(this); }
    observe(root) { (this.roots ??= []).push(root); }
    disconnect() { this.roots = []; this.off = true; }
  };
}
const added = (w, nodes) => w.observers.at(-1).cb([{ addedNodes: nodes }]);

async function worldWithBacks(drawings = null) {
  const w = world();
  const idx = await builtIndex(drawings ?? treeHost());
  const calls = { back: [], notes: [], card: [] };
  const marks = installOutlineMarks({
    doc: w.doc, host: w.host, index: idx, enabled: () => true, idle: w.idle, MutationObserverImpl: Obs0(w),
    onOpen: (row) => calls.card.push(row), onOpenBack: (row) => calls.back.push(row), onOpenNotes: (row, uid) => calls.notes.push([row.drawingUid, uid]),
  });
  w.flush();
  return { ...w, idx, calls, marks };
}

test("a back block gets the back mark with its title; a Notes descendant gets the notes mark; a plain block none", async () => {
  const w = await worldWithBacks();
  const back = w.block("noteLnk01");
  const note = w.block("deep00001");
  const plain = w.block("plain0001");
  added(w, [back.container, note.container, plain.container]);
  w.flush();
  const b = back.main.querySelector(".px-omark-back");
  assert.ok(b);
  assert.equal(b.getAttribute("title"), 'Back of "Ask" in Probe board');
  assert.equal(b.getAttribute("data-px-okind"), "back");
  assert.equal(back.main.querySelectorAll(".px-omark").length, 1);
  const n = note.main.querySelector(".px-omark-notes");
  assert.equal(n.getAttribute("title"), "Notes of Probe board");
  assert.equal(plain.main.querySelectorAll(".px-omark").length, 0);
});

test("a back of several shapes says so and shows the count", async () => {
  const two = [rect("a", { link: "((sharedUid))" }), text("at", "a", "One"), rect("b", { link: "((sharedUid))" }), text("bt", "b", "Two")];
  const w = await worldWithBacks(treeHost({ drawing: () => ({ hash: 1, elements: two }) }));
  const blk = w.block("sharedUid");
  added(w, [blk.container]);
  w.flush();
  const mark = blk.main.querySelector(".px-omark-back");
  assert.equal(mark.getAttribute("title"), "Back of 2 shapes");
  assert.equal(mark.querySelector(".px-omark-count").textContent, "2");
});

test("back mark click opens the element flipped; several shapes ask first; notes mark opens the notes at that block", async () => {
  const w = await worldWithBacks();
  const back = w.block("noteLnk01");
  const note = w.block("deep00001");
  added(w, [back.container, note.container]);
  w.flush();
  back.main.querySelector(".px-omark-back").fire("click");
  assert.deepEqual(w.calls.back.map((r) => [r.drawingUid, r.elementId]), [["d1", "linked"]]);
  note.main.querySelector(".px-omark-notes").fire("click");
  assert.deepEqual(w.calls.notes, [["d1", "deep00001"]]);
  assert.equal(w.calls.card.length, 0);

  const two = [rect("a", { link: "((sharedUid))" }), text("at", "a", "One"), rect("b", { link: "((sharedUid))" }), text("bt", "b", "Two")];
  const w2 = await worldWithBacks(treeHost({ drawing: () => ({ hash: 1, elements: two }) }));
  const blk = w2.block("sharedUid");
  added(w2, [blk.container]);
  w2.flush();
  blk.main.querySelector(".px-omark-back").fire("click");
  assert.equal(w2.calls.back.length, 0);
  const items = w2.body.querySelectorAll(".px-omark-item");
  assert.deepEqual(items.map((i) => i.textContent), ["One in Probe board", "Two in Probe board"]);
  items[1].fire("click");
  assert.deepEqual(w2.calls.back.map((r) => r.elementId), ["b"]);
});

test("the mark also shows on a zoomed-in root block, and an edited block shows none", async () => {
  const w = await worldWithBacks();
  const root = w.block("noteLnk01");
  added(w, [root.container]);
  w.flush();
  assert.equal(root.main.querySelectorAll(".px-omark-back").length, 1);
  const area = new El("textarea");
  root.input.append(area);
  w.doc.activeElement = area;
  added(w, [root.container]);
  w.flush();
  assert.equal(root.main.querySelectorAll(".px-omark").length, 0);
});

test("typing does not scan: the pass count does not grow with typing events", async () => {
  const w = await worldWithBacks();
  const back = w.block("noteLnk01");
  added(w, [back.container]);
  w.flush();
  const before = w.marks.stats().passes;
  for (let i = 0; i < 50; i += 1) {
    added(w, [new El("textarea")]);
    w.body.fire("keydown", { key: "a" });
    w.body.fire("input", {});
  }
  assert.equal(w.idles.length, 0);
  w.flush();
  assert.equal(w.marks.stats().passes, before);
});

// --- 3 and 4. actions ---
function actionsWorld({ flipResult = true } = {}) {
  const log = { toasts: [], flip: 0, flipBack: 0, scene: [] };
  const app = { updateScene: (o) => log.scene.push(o), getSceneElementsIncludingDeleted: () => [rect("target")], state: {} };
  const host = { openBlock: async () => {}, pullBlock: () => ({ string: "{{[[excalidraw]]}}", children: [] }), parentOf: () => null };
  const flipCard = {
    flipSelection: () => { log.flip += 1; return flipResult; },
    flipBackAll: async () => { log.flipBack += 1; },
    hasFlipped: () => !!log.has,
  };
  const actions = createActions({
    host, cache: {}, cold: {}, spotlight() {}, getSettings: () => ({ zoomCap: 1 }), toaster: { show: (m) => log.toasts.push(m) }, api: {},
    doc: { querySelectorAll: () => [], defaultView: null }, flipCard,
    native: { activeEditor: () => ({ app, drawingUid: "d1" }), selectedElementIds: () => [], waitNotLoading: async () => {} },
  });
  return { actions, log };
}

test("openElement with flip turns the element over after the move; without it nothing flips", async () => {
  const plain = actionsWorld();
  await plain.actions.openElement("d1", "target");
  assert.equal(plain.log.flip, 0);
  const w = actionsWorld();
  w.log.has = true;
  await w.actions.openElement("d1", "target", { flip: true });
  assert.equal(w.log.flipBack, 1, "a shape that was already turned over goes back first");
  assert.equal(w.log.flip, 1);
});

// --- Open on its drawing ---
function commandWorld(kinds) {
  const toasts = [];
  const opened = [];
  const off = setBackOpener((uid) => {
    const kind = kinds[uid] ?? null;
    if (kind) opened.push([uid, kind]);
    return kind;
  });
  const env = { toast: (m) => toasts.push(m), api: { ui: { getFocusedBlock: () => ({ "block-uid": "focusUid1" }) } } };
  const row = flipPack.commands(env).find((c) => c.id === "open-on-drawing");
  return { row, toasts, opened, off };
}

test("Open on its drawing: back, notes and card blocks open; a plain block toasts; it uses the focused block", () => {
  const w = commandWorld({ backUid01: "back", notesUid01: "notes", cardUid01: "card" });
  assert.equal(w.row.label, "Open on its drawing");
  assert.equal(w.row.when, "any");
  for (const k of ["back", "front", "card", "drawing"]) assert.ok(w.row.keywords.includes(k), k);
  assert.ok(w.row.hint.length <= 60);
  for (const uid of ["backUid01", "notesUid01", "cardUid01"]) assert.equal(w.row.run({ focusedUid: uid }), true);
  assert.deepEqual(w.opened.map((o) => o[1]), ["back", "notes", "card"]);
  w.row.run({ focusedUid: "plain0001" });
  assert.deepEqual(w.toasts, ["This block is not on a drawing"]);
  w.row.run({});
  assert.equal(w.toasts.length, 2, "the focused block of the outline is read when no uid is passed");
  w.off();
  w.row.run({ focusedUid: "backUid01" });
  assert.equal(w.toasts.length, 3);
});

test("startOutlineMarks opener picks back over notes over card and calls the matching open", async () => {
  const w = world();
  const host = { ...w.host, ...treeHost() };
  const calls = [];
  const stop = startOutlineMarks({
    doc: w.doc, host, api: { data: { q: () => [["d1", "Probe board"]] } }, getSettings: () => ({}), idle: w.idle, MutationObserverImpl: Obs0(w),
    openAt: (row) => calls.push(["card", row.elementId]), openBack: (row) => calls.push(["back", row.elementId]), openNotes: (row, uid) => calls.push(["notes", uid]),
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(openOnDrawing("noteLnk01"), "back");
  assert.equal(openOnDrawing("deep00001"), "notes");
  assert.equal(openOnDrawing("plain0001"), null);
  assert.deepEqual(calls, [["back", "linked"], ["notes", "deep00001"]]);
  stop();
});

// --- 5 and 6. the panel ---
const DRAW = "drawUid01";
const noPause = () => Promise.resolve();

function panelWorld({ mode = "all", children = [], thumbnail = null } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  doc.body.append(outer);
  const store = { [DRAW]: { uid: DRAW, string: "{{[[excalidraw]]}}", children: [...children] } };
  const rows = [];
  const watches = { added: [], removed: 0 };
  const host = { graphName: () => "g", pullBlock: (u) => store[u] ?? { children: [] }, createBlock: async () => "new000001" };
  const components = {
    renderBlock: ({ uid, el }) => {
      rows.push(uid);
      const input = doc.createElement("div");
      input.className = "rm-block__input";
      input.id = `block-input-w-${uid}`;
      input.scrollIntoView = () => {};
      el.append(input);
    },
    unmountNode: () => {},
  };
  const flip = createDrawingFlip({
    doc, host, components, editor: () => ({ outer, drawingUid: DRAW }), mode: () => mode, motion: () => false, pause: noPause, turnMs: 0,
    thumbnail,
    watchChildren: (uid, pattern, cb) => { const w = { uid, pattern, cb }; watches.added.push(w); return () => { watches.removed += 1; }; },
  });
  return { doc, store, rows, watches, flip };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("FLIP-07: the all-children back watches the drawing block while open, redraws on a new child, and unwatches on flip back", async () => {
  const w = panelWorld({ children: [{ uid: "child0001", string: "one" }] });
  assert.equal(w.watches.added.length, 0);
  await w.flip.open();
  assert.equal(w.watches.added.length, 1);
  assert.equal(w.watches.added[0].uid, DRAW);
  assert.deepEqual(w.rows, ["child0001"]);
  w.store[DRAW].children.push({ uid: "child0002", string: "two" });
  w.watches.added[0].cb();
  w.watches.added[0].cb();
  await wait(320);
  assert.deepEqual(w.rows, ["child0001", "child0001", "child0002"], "one redraw for two quick changes");
  w.watches.added[0].cb();
  await wait(320);
  assert.equal(w.rows.length, 3, "an edit that adds or removes no child does not redraw");
  w.store[DRAW].children = w.store[DRAW].children.filter((c) => c.uid !== "child0001");
  w.watches.added[0].cb();
  await wait(320);
  assert.equal(w.rows.at(-1), "child0002");
  assert.equal(w.rows.length, 4);
  await w.flip.close();
  assert.equal(w.watches.removed, 1);
  w.flip.dispose();
});

test("FLIP-07: no watch for the Notes back, and dispose while open removes the watch", async () => {
  const notes = panelWorld({ mode: "notes", children: [{ uid: "notes0001", string: "Notes" }] });
  notes.store.notes0001 = { uid: "notes0001", string: "Notes", children: [{ uid: "kid000001", string: "x" }] };
  await notes.flip.open();
  assert.equal(notes.watches.added.length, 0);
  notes.flip.dispose();
  const w = panelWorld({ children: [{ uid: "child0001", string: "one" }] });
  await w.flip.open();
  w.flip.dispose();
  assert.equal(w.watches.removed, 1);
});

test("the pack gives the panel a pull watch on the drawing block and unwatches", () => {
  const log = { add: [], remove: [] };
  const api = { data: { addPullWatch: (p, i, h) => log.add.push([p, i, h]), removePullWatch: (p, i, h) => log.remove.push([p, i, h]) } };
  const off = flipPack.pullWatcher(api)("abc123xyz", "[:block/uid]", () => {});
  assert.equal(log.add[0][1], '[:block/uid "abc123xyz"]');
  off();
  assert.equal(log.remove.length, 1);
  assert.equal(log.remove[0][2], log.add[0][2]);
});

test("front picture: shown at the top of the notes once, max 140 px by class, a click flips back; none when rendering fails", async () => {
  let calls = 0;
  const w = panelWorld({ mode: "notes", children: [{ uid: "notes0001", string: "Notes" }], thumbnail: async (uid) => { calls += 1; assert.equal(uid, DRAW); return new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }); } });
  w.store.notes0001 = { uid: "notes0001", string: "Notes", children: [{ uid: "kid000001", string: "x" }] };
  await w.flip.open();
  await wait(20);
  assert.equal(calls, 1);
  const head = w.flip.panel().children[0];
  assert.equal(head.className, "plexus-flip-front");
  assert.equal(w.flip.panel().children[1].className, "plexus-flip-body");
  const img = head.children[0];
  assert.equal(img.className, "plexus-flip-front-img");
  assert.match(img.getAttribute("src"), /^blob:/);
  assert.equal(head.hidden, false);
  fire(img, "click");
  await wait(10);
  assert.equal(w.flip.isFlipped(), false);
  w.flip.dispose();

  const bad = panelWorld({ mode: "notes", children: [{ uid: "notes0001", string: "Notes" }], thumbnail: async () => { throw new Error("no render"); } });
  bad.store.notes0001 = { uid: "notes0001", string: "Notes", children: [{ uid: "kid000001", string: "x" }] };
  await bad.flip.open();
  await wait(20);
  assert.equal(bad.flip.panel().children[0].children.length, 0);
  assert.equal(bad.flip.isFlipped(), true);
  const none = panelWorld({ mode: "notes", children: [{ uid: "notes0001", string: "Notes" }], thumbnail: async () => null });
  none.store.notes0001 = { uid: "notes0001", string: "Notes", children: [{ uid: "kid000001", string: "x" }] };
  await none.flip.open();
  await wait(20);
  assert.equal(none.flip.panel().children[0].children.length, 0);
  bad.flip.dispose();
  none.flip.dispose();
});

test("scrollTo highlights the block briefly and then clears it", async () => {
  const w = panelWorld({ mode: "notes", children: [{ uid: "notes0001", string: "Notes" }] });
  w.store.notes0001 = { uid: "notes0001", string: "Notes", children: [{ uid: "kid000001", string: "x" }] };
  const { mock } = await import("node:test");
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await w.flip.open({ scrollTo: "notes0001" });
    for (let i = 0; i < 4; i += 1) await Promise.resolve();
    const hit = w.flip.panel().querySelectorAll(".rm-block__input")[0];
    assert.ok(hit.className.includes("plexus-flip-found"));
    mock.timers.tick(2300);
    assert.ok(!hit.className.includes("plexus-flip-found"));
  } finally { mock.timers.reset(); }
  w.flip.dispose();
});
