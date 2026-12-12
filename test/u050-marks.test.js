import assert from "node:assert/strict";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import { byDrawing, createEmbedIndex, embedsInScene } from "../src/model/embed-index.js";
import { installOutlineMarks, startOutlineMarks } from "../src/view/outline-marks.js";
import { SETTING_IDS, readSettings } from "../src/settings.js";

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

const card = (id, ref) => {
  const [rect] = makeEmbedAnchor({ ref, label: "x", x: 0, y: 0, width: 100, height: 50 });
  return { ...rect, id };
};

// --- index ---
function indexWorld(drawings) {
  const parsed = [];
  const host = {
    drawing: (uid) => drawings[uid] ?? null,
    pullBlock: () => ({ children: [] }),
    pageUidByTitle: (t) => (t === "Alpha" ? "pageAlpha1" : null),
  };
  const idx = createEmbedIndex({
    host, listDrawings: () => Object.keys(drawings).map((uid) => ({ uid, pageTitle: `Page ${uid}` })),
    parseScene: (els) => { parsed.push(els); return embedsInScene(els); },
  });
  return { idx, parsed };
}

test("scene scan finds block, page and bare-uid embeds and skips deleted cards", () => {
  const els = [card("a", "((abcdefghi))"), card("b", "[[Alpha]]"), card("c", "pageuid01"), { ...card("d", "((zzzzzzzzz))"), isDeleted: true }, baseElement("e", "rectangle", 0, 0, 1, 1)];
  assert.deepEqual(embedsInScene(els), [
    { elementId: "a", uid: "abcdefghi" },
    { elementId: "b", title: "Alpha" },
    { elementId: "c", uid: "pageuid01" },
  ]);
});

test("index maps uids, resolves a title to its page uid, and keeps two drawings for one uid", async () => {
  const { idx } = indexWorld({
    d1: { hash: 1, elements: [card("a", "((abcdefghi))"), card("t", "[[Alpha]]")] },
    d2: { hash: 2, elements: [card("b", "((abcdefghi))")] },
  });
  await idx.refresh();
  const rows = idx.lookup("abcdefghi");
  assert.deepEqual(rows.map((r) => [r.drawingUid, r.elementId, r.drawingName]).sort(), [["d1", "a", "Page d1"], ["d2", "b", "Page d2"]]);
  assert.deepEqual(idx.lookup("pageAlpha1").map((r) => r.elementId), ["t"]);
  assert.deepEqual(idx.lookupTitle("alpha").map((r) => r.drawingUid), ["d1"]);
  assert.deepEqual(idx.lookup("nope"), []);
  assert.equal(byDrawing(rows).length, 2);
});

test("a drawing whose hash did not change is not parsed again; a changed one is", async () => {
  const drawings = { d1: { hash: 7, elements: [card("a", "((abcdefghi))")] }, d2: { hash: 8, elements: [] } };
  const { idx, parsed } = indexWorld(drawings);
  await idx.refresh();
  assert.equal(parsed.length, 2);
  await idx.refresh();
  assert.equal(parsed.length, 2);
  drawings.d1 = { hash: 9, elements: [] };
  await idx.refresh();
  assert.equal(parsed.length, 3);
  assert.deepEqual(idx.lookup("abcdefghi"), []);
});

test("invalidate forces one drawing to be read again, and stale() follows the one-minute limit", async () => {
  let t = 0;
  const drawings = { d1: { hash: 1, elements: [] } };
  const parsed = [];
  const idx = createEmbedIndex({
    host: { drawing: (u) => drawings[u], pullBlock: () => ({ children: [] }) },
    listDrawings: () => [{ uid: "d1" }], parseScene: (e) => { parsed.push(1); return embedsInScene(e); }, now: () => t,
  });
  assert.equal(idx.stale(), true);
  await idx.refresh();
  assert.equal(idx.stale(), false);
  t = 59999;
  assert.equal(idx.stale(), false);
  t = 60000;
  assert.equal(idx.stale(), true);
  idx.invalidate("d1");
  await idx.refresh();
  assert.equal(parsed.length, 2);
});

test("a refresh asked during a refresh runs once more afterwards", async () => {
  const drawings = { d1: { hash: 1, elements: [] } };
  let lists = 0;
  const idx = createEmbedIndex({ host: { drawing: (u) => drawings[u], pullBlock: () => ({ children: [] }) }, listDrawings: () => { lists += 1; return [{ uid: "d1" }]; } });
  const a = idx.refresh();
  idx.refresh();
  await a;
  assert.equal(lists, 2);
});

// --- marks ---
async function marksWorld(opts = {}) {
  const w = world();
  const { idx } = indexWorld({
    d1: { hash: 1, elements: [card("a", "((aaaaaaaaa))"), card("b", "((bbbbbbbbb))"), card("t", "[[Alpha]]")] },
    d2: { hash: 2, elements: [card("c", "((bbbbbbbbb))")] },
  });
  await idx.refresh();
  const opened = [];
  let on = opts.on ?? true;
  const marks = installOutlineMarks({
    doc: w.doc, host: w.host, index: idx, onOpen: (row) => opened.push(row), enabled: () => on, idle: w.idle, MutationObserverImpl: w.Obs ?? Obs0(w),
  });
  return { ...w, idx, opened, marks, setOn: (v) => { on = v; } };
}
function Obs0(w) {
  return class {
    constructor(cb) { this.cb = cb; w.observers.push(this); }
    observe(root) { (this.roots ??= []).push(root); }
    disconnect() { this.roots = []; this.off = true; }
  };
}
const added = (w, nodes) => w.observers.at(-1).cb([{ addedNodes: nodes }]);

test("blocks in the index get one mark each; a block in two drawings shows the count; others get none", async () => {
  const w = await marksWorld();
  w.flush();
  const a = w.block("aaaaaaaaa");
  const b = w.block("bbbbbbbbb");
  const z = w.block("zzzzzzzzz");
  added(w, [a.container, b.container, z.container]);
  w.flush();
  assert.equal(a.main.querySelectorAll(".px-omark").length, 1);
  assert.equal(a.main.querySelector(".px-omark-count"), null);
  assert.equal(b.main.querySelectorAll(".px-omark").length, 1);
  assert.equal(b.main.querySelector(".px-omark-count").textContent, "2");
  assert.equal(z.main.querySelectorAll(".px-omark").length, 0);
  assert.match(b.main.querySelector(".px-omark").getAttribute("title"), /Page d1, Page d2/);
  assert.equal(a.input.querySelectorAll(".px-omark").length, 0, "marks sit outside the text input");
});

test("N mutations make one batched pass", async () => {
  const w = await marksWorld();
  w.flush();
  const before = w.marks.stats().passes;
  const nodes = [];
  for (let i = 0; i < 25; i += 1) nodes.push(w.block(`x${String(i).padStart(8, "0")}`).container);
  for (const n of nodes) added(w, [n]);
  assert.equal(w.idles.length, 1);
  w.flush();
  assert.equal(w.marks.stats().passes, before + 1);
});

test("typing does not queue work: textarea and own-mark nodes are ignored", async () => {
  const w = await marksWorld();
  w.flush();
  const a = w.block("aaaaaaaaa");
  added(w, [a.container]);
  w.flush();
  const before = w.marks.stats().passes;
  const area = new El("textarea");
  added(w, [area, a.main.querySelector(".px-omark")]);
  assert.equal(w.idles.length, 0);
  w.flush();
  assert.equal(w.marks.stats().passes, before);
});

test("a block being edited gets no mark", async () => {
  const w = await marksWorld();
  w.flush();
  const a = w.block("aaaaaaaaa");
  const area = new El("textarea");
  a.input.append(area);
  w.doc.activeElement = area;
  added(w, [a.container]);
  w.flush();
  assert.equal(a.main.querySelectorAll(".px-omark").length, 0);
});

test("a page title that a drawing embeds gets the mark", async () => {
  const w = await marksWorld();
  w.flush();
  const box = new El("div", "rm-title-display-container");
  const h1 = new El("h1", "rm-title-display");
  h1.textContent = "Alpha";
  box.append(h1);
  w.main.append(box);
  added(w, [box]);
  w.flush();
  assert.equal(box.querySelectorAll(".px-omark").length, 1);
  assert.equal(h1.querySelectorAll(".px-omark").length, 0);
});

test("an empty index does no DOM work", async () => {
  const w = world();
  const idx = createEmbedIndex({ host: { drawing: () => null, pullBlock: () => ({}) }, listDrawings: () => [] });
  await idx.refresh();
  const reads = { n: 0 };
  const host = { blockUidFromNode: (n) => { reads.n += 1; return w.host.blockUidFromNode(n); } };
  installOutlineMarks({ doc: w.doc, host, index: idx, onOpen() {}, enabled: () => true, idle: w.idle, MutationObserverImpl: Obs0(w) });
  w.flush();
  const a = w.block("aaaaaaaaa");
  added(w, [a.container]);
  w.flush();
  assert.equal(reads.n, 0);
});

test("setting off: no observer and no marks; turning it back on marks again; dispose removes everything", async () => {
  const w = await marksWorld({ on: false });
  assert.equal(w.observers.length, 0);
  const a = w.block("aaaaaaaaa");
  w.flush();
  assert.equal(a.main.querySelectorAll(".px-omark").length, 0);
  w.setOn(true);
  w.marks.sync();
  assert.equal(w.observers.length, 1);
  w.flush();
  assert.equal(a.main.querySelectorAll(".px-omark").length, 1);
  w.setOn(false);
  w.marks.sync();
  assert.equal(a.main.querySelectorAll(".px-omark").length, 0);
  assert.equal(w.observers.at(-1).off, true);
  w.setOn(true);
  w.marks.sync();
  w.flush();
  assert.equal(a.main.querySelectorAll(".px-omark").length, 1);
  w.marks.dispose();
  assert.equal(a.main.querySelectorAll(".px-omark").length, 0);
  assert.equal(w.observers.at(-1).off, true);
});

// --- click ---
test("one drawing: a click opens it at the card", async () => {
  const w = await marksWorld();
  w.flush();
  const a = w.block("aaaaaaaaa");
  added(w, [a.container]);
  w.flush();
  a.main.querySelector(".px-omark").fire("click");
  assert.deepEqual(w.opened.map((r) => [r.drawingUid, r.elementId]), [["d1", "a"]]);
});

test("two drawings: a click shows one row per drawing, and a row opens that drawing", async () => {
  const w = await marksWorld();
  w.flush();
  const b = w.block("bbbbbbbbb");
  added(w, [b.container]);
  w.flush();
  b.main.querySelector(".px-omark").fire("click");
  assert.equal(w.opened.length, 0);
  const rows = w.body.querySelectorAll(".px-omark-item");
  assert.deepEqual(rows.map((r) => r.textContent), ["Page d1", "Page d2"]);
  rows[1].fire("click");
  assert.deepEqual(w.opened.map((r) => [r.drawingUid, r.elementId]), [["d2", "c"]]);
  assert.equal(w.body.querySelectorAll(".px-omark-menu").length, 0);
});

// --- wiring ---
test("startOutlineMarks refreshes on a drawing closing and follows the setting", async () => {
  const w = world();
  const calls = { refresh: 0, invalid: [] };
  const fakeIndex = {
    refresh: () => { calls.refresh += 1; return Promise.resolve(); }, invalidate: (u) => calls.invalid.push(u), stale: () => false,
    lookup: () => [], lookupTitle: () => [], size: () => 0, onChange: () => () => {}, dispose() { calls.disposed = true; },
  };
  const timers = [];
  w.doc.defaultView = {
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {}, setInterval: () => 1, clearInterval() {},
    requestIdleCallback: (fn) => fn(),
  };
  let setting = true;
  let closeCb = null;
  let settingCb = null;
  const off = startOutlineMarks({
    doc: w.doc, host: w.host, api: {}, getSettings: () => ({ outlineMarks: setting }), openAt() {}, idle: w.idle,
    onEditorClose: (cb) => { closeCb = cb; return () => { closeCb = null; }; },
    onSettingChange: (cb) => { settingCb = cb; return () => { settingCb = null; }; },
    makeIndex: () => fakeIndex, MutationObserverImpl: Obs0(w),
  });
  assert.equal(calls.refresh, 1);
  closeCb({ drawingUid: "d1" });
  assert.deepEqual(calls.invalid, ["d1"]);
  timers.at(-1).fn();
  assert.equal(calls.refresh, 2);
  setting = false;
  settingCb("outlineMarks");
  assert.equal(w.observers.at(-1).off, true);
  off();
  assert.equal(calls.disposed, true);
  assert.equal(closeCb, null);
  assert.equal(settingCb, null);
});

test("the setting defaults on", () => {
  assert.equal(SETTING_IDS.outlineMarks, "outline-marks");
  const api = { settings: { get: () => undefined, getAll: () => ({}) } };
  assert.equal(readSettings(api).outlineMarks, true);
  assert.equal(readSettings({ settings: { get: (id) => (id === "outline-marks" ? false : undefined), getAll: () => ({}) } }).outlineMarks, false);
});
