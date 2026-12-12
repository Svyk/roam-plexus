import assert from "node:assert/strict";
import test from "node:test";

import { holeClip, inHole, uiHoles } from "../src/view/ui-holes.js";
import { createGlyphLayer } from "../src/view/link-glyphs.js";
import { createFlipLayer } from "../src/view/flip-layer.js";
import { createEmbedOverlay } from "../src/view/embeds.js";
import { createFlipStudy } from "../src/view/flip-study.js";
import { MINIMAP_MOVE_EVENT } from "../src/view/minimap.js";
import { FakeEl } from "./sbar-world.js";

const hole = (left, top, right, bottom) => ({ left, top, right, bottom });
const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const rectEl = (r) => ({ getBoundingClientRect: () => r });

test("inHole: overlap, touching edges, no holes", () => {
  assert.equal(inHole(box(10, 10, 20, 20), []), false);
  assert.equal(inHole(box(10, 10, 20, 20), null), false);
  assert.equal(inHole(box(10, 10, 20, 20), [hole(15, 15, 40, 40)]), true);
  assert.equal(inHole(box(10, 10, 20, 20), [hole(20, 10, 40, 40)]), false);
  assert.equal(inHole(box(10, 10, 20, 20), [hole(0, 0, 100, 100)]), true);
  assert.equal(inHole(box(10, 10, 20, 20), [hole(100, 100, 200, 200), hole(5, 5, 11, 11)]), true);
});

// ---- link marks ----

test("a link mark under a hole is hidden, shown again when the hole goes, and holes are read once per pass", () => {
  const body = new FakeEl("body");
  const doc = { body, createElement: (tag) => new FakeEl(tag) };
  const layer = createGlyphLayer({ doc });
  const area = { left: 40, top: 30, width: 1000, height: 800 };
  const spots = [{ id: "a", kind: "page", left: 100, top: 100 }, { id: "b", kind: "page", left: 400, top: 400 }];
  let holes = [hole(130, 120, 300, 300)];
  let reads = 0;
  const read = () => { reads += 1; return holes; };
  layer.update(area, spots, read);
  const [a, b] = layer.root.children;
  assert.equal(a.style.visibility, "hidden");
  assert.equal(b.style.visibility || "", "");
  assert.equal(reads, 1);
  holes = [];
  layer.update(area, spots, read);
  assert.equal(a.style.visibility, "");
  assert.equal(reads, 2);
  layer.update(area, [], read);
  assert.equal(reads, 2, "no mark, no read");
});

// ---- flip badge ----

class El {
  constructor(tag = "div") { this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.style = {}; this.attrs = {}; this.className = ""; this.textContent = ""; this.listeners = {}; }
  append(...nodes) { for (const x of nodes) { x.remove(); x.parentNode = this; this.children.push(x); } }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  contains(node) { for (let x = node; x; x = x.parentNode) if (x === this) return true; return false; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener() {}
  closest() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: parseFloat(this.style.width) || 0, height: 0 }; }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
}

test("a flip badge under a hole is hidden, shown again when the hole goes, and holes are read once per pass", () => {
  const U = "abcdefghi";
  const V = "bcdefghij";
  const body = new El("body");
  const frames = [];
  const timers = [];
  const doc = {
    body, activeElement: null,
    defaultView: { requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) },
    createElement: (tag) => new El(tag), addEventListener() {}, removeEventListener() {}, querySelector: () => null, dispatchEvent() {},
  };
  const nodes = { [U]: { uid: U, string: "note", children: [{ uid: "kid000001", string: "x" }] }, [V]: { uid: V, string: "note", children: [{ uid: "kid000002", string: "y" }] } };
  const host = { pullBlock: (uid) => nodes[uid] ?? null, createBlock: async () => "newblock01", pageUidByTitle: () => "pageuid01" };
  const api = { ui: { components: { renderBlock() {}, renderString() {}, unmountNode() {} } }, data: { pull: () => null, q: () => [] } };
  const mk = (id, x, uid) => ({ id, type: "rectangle", x, y: 100, width: 200, height: 100, angle: 0, isDeleted: false, locked: false, groupIds: [], link: `((${uid}))` });
  // badge a sits at x = 300 - size .. 300, y = 100; badge b at x = 800 - size .. 800
  const app = { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, width: 1000, height: 800, selectedElementIds: {}, selectedGroupIds: {}, theme: "light" }, elements: [mk("a", 100, U), mk("b", 600, V)], scene: {}, getSceneElementsIncludingDeleted() { return this.elements; } };
  let queries = 0;
  const holes = { current: [rectEl({ left: 250, top: 90, right: 400, bottom: 300 })] };
  const containerEl = Object.assign(new El(), {
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }), focus() {},
    querySelectorAll: (sel) => { if (sel === ".App-toolbar") { queries += 1; return holes.current; } return []; },
  });
  const layer = createFlipLayer({
    doc, api, host, app, containerEl, subscribe: () => () => {}, sleep: async () => {},
    setTimer: (fn) => { const t = { fn, unref() {} }; timers.push(t); return t; }, clearTimer: (t) => { t.cleared = true; },
    reduceMotion: () => true, drawingUid: "drawing01", getAttrName: () => "", onOpenPage() {},
  });
  const settle = () => { for (let i = 0; i < 4; i += 1) { while (frames.length) frames.shift()(); for (const t of [...timers]) { timers.splice(timers.indexOf(t), 1); if (!t.cleared) t.fn(); } } while (frames.length) frames.shift()(); };
  settle();
  const layerEl = body.children.find((c) => c.className.includes("plexus-flip-badges"));
  const badges = () => layerEl.children.filter((c) => c.className === "plexus-flip-badge");
  assert.equal(badges().length, 2);
  const [a, b] = badges();
  assert.equal(a.style.visibility, "hidden");
  assert.equal(b.style.visibility || "", "");
  const before = queries;
  layer.refresh?.();
  settle();
  const perPass = queries - before;
  assert.ok(perPass >= 1);
  holes.current = [];
  layer.refresh?.();
  settle();
  assert.equal(a.style.visibility, "");
});

// ---- embed open button ----

function overlaySetup({ anchors, holesFor }) {
  const mk = () => ({
    style: {}, children: [], className: "", textContent: "", offsetHeight: 0,
    setAttribute() {}, removeAttribute() {}, removeEventListener() {}, addEventListener() {}, append() {}, remove() {}, dispatchEvent() {},
    querySelectorAll: () => [],
  });
  const frames = [];
  const made = [];
  let queries = 0;
  const doc = {
    body: mk(),
    defaultView: { requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {}, getComputedStyle: () => ({ display: "block", visibility: "visible" }) },
    createElement: () => { const e = mk(); made.push(e); return e; },
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null, querySelectorAll: () => [],
  };
  const outer = { querySelectorAll: (sel) => { if (sel === ".undo-redo-buttons") { queries += 1; return holesFor.current; } return []; } };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, selectedElementIds: {}, selectedGroupIds: {} },
    elements: anchors, getSceneElementsIncludingDeleted() { return this.elements; }, updateScene() {},
  };
  const containerEl = Object.assign(mk(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }), focus() {}, closest: () => outer });
  let cb = null;
  const host = { pullEmbedContent: async () => ({ kind: "block", uid: "abcdefghi", string: "x", pageTitle: "P", children: [] }), watchEmbed: () => () => {}, createBlock: async () => "n" };
  const api = { ui: { components: { renderString() {}, renderBlock() {}, unmountNode() {} } } };
  const overlay = createEmbedOverlay({
    doc, api, host, app, containerEl, subscribe: (_a, fn) => { cb = fn; return () => {}; }, sleep: async () => {}, waitQuiet: () => Promise.resolve(),
    setTimeout: () => ({}), clearTimeout() {},
  });
  const flush = async () => { while (frames.length) frames.shift()(); await new Promise((r) => setTimeout(r, 0)); };
  return { overlay, made, flush, poke: () => cb(), queries: () => queries };
}

const anchor = (id, x, y) => ({ id, type: "rectangle", x, y, width: 100, height: 50, angle: 0, isDeleted: false, customData: { plexus: { embed: "((abcdefghi))" } } });

test("the embed open button is hidden under a hole that misses the rest of the card, and shown when the hole goes", async () => {
  // card at 900,100 (100x50): the button spans x 974..994, y 104..124. The hole covers only that corner.
  const holes = { current: [rectEl({ left: 970, top: 100, right: 1000, bottom: 130 })] };
  const t = overlaySetup({ anchors: [anchor("a", 900, 100), anchor("c", 10, 10)], holesFor: holes });
  await t.flush();
  const opens = t.made.filter((e) => e.className === "plexus-embed-open");
  assert.equal(opens.length, 2);
  const [a, c] = opens;
  assert.equal(a.style.visibility, "hidden");
  assert.equal(c.style.visibility || "", "");
  const before = t.queries();
  t.poke();
  await t.flush();
  assert.equal(t.queries() - before, 1, "one read per pass");
  holes.current = [];
  t.poke();
  await t.flush();
  assert.equal(a.style.visibility, "");
});

// ---- A. holeClip: the card minus the union of holes ----

const rectsOf = (path) => [...path.matchAll(/M(-?[\d.]+) (-?[\d.]+)H(-?[\d.]+)V(-?[\d.]+)H/g)].map((m) => ({ l: +m[1], t: +m[2], r: +m[3], b: +m[4] }));
const area = (r) => (r.r - r.l) * (r.b - r.t);
const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
const CARD = { left: 100, top: 100, width: 200, height: 100 };

function checkClip(holes, freeArea) {
  const clip = holeClip(CARD, holes);
  assert.ok(!clip.includes("evenodd"), clip);
  const rs = rectsOf(clip);
  for (let i = 0; i < rs.length; i += 1) for (let j = i + 1; j < rs.length; j += 1) assert.equal(overlap(rs[i], rs[j]), 0, `rects ${i} and ${j} overlap in ${clip}`);
  assert.equal(rs.reduce((n, r) => n + area(r), 0), freeArea, clip);
  return rs;
}

test("holeClip with overlapping holes leaves no area filled twice and never covers a hole", () => {
  // holes (card-local): 20..100 x 0..20 and 60..150 x 0..20 overlap; union 20..150 x 0..20
  const rs = checkClip([hole(120, 100, 200, 120), hole(160, 100, 250, 120)], 200 * 100 - 130 * 20);
  for (const r of rs) assert.equal(overlap(r, { l: 20, t: 0, r: 150, b: 20 }), 0);
});

test("holeClip with a nested hole and an identical pair", () => {
  checkClip([hole(110, 110, 290, 190), hole(150, 130, 200, 160)], 200 * 100 - 180 * 80);
  checkClip([hole(150, 100, 300, 140), hole(150, 100, 300, 140)], 200 * 100 - 150 * 40);
});

test("holeClip covering the whole card clips everything", () => {
  assert.equal(holeClip(CARD, [hole(0, 0, 999, 999), hole(50, 50, 400, 400)]), 'path("M0 0H0V0Z")');
});

// ---- B. uiHoles lists controls, not layout wrappers ----

test("uiHoles never asks for a wrapper that spans empty space", () => {
  const asked = [];
  const wide = rectEl({ left: 14, top: 14, right: 1038, bottom: 66 });
  const outer = { querySelectorAll: (sel) => { asked.push(sel); return sel === ".App-menu_top > *" || sel === ".App-menu_top" || sel === ".layer-ui__wrapper__footer-left" || sel === ".layer-ui__wrapper__footer-right" ? [wide] : []; } };
  const holes = uiHoles({ defaultView: null, querySelectorAll: () => [] }, outer);
  assert.deepEqual(holes, []);
  for (const bad of [".App-menu_top", ".App-menu_top > *", ".layer-ui__wrapper__footer-left", ".layer-ui__wrapper__footer-right"]) assert.ok(!asked.includes(bad), bad);
  for (const good of [".App-toolbar", ".App-menu_top__left", ".layer-ui__wrapper__top-right", ".zoom-actions", ".undo-redo-buttons", ".help-icon"]) assert.ok(asked.includes(good), good);
});

// ---- C. the study bar follows the minimap and the properties panel ----

class S {
  constructor(tag = "div") { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.style = {}; this.className = ""; this.textContent = ""; this.parentNode = null; this.listeners = {}; }
  append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn); }
  fire(type) { for (const fn of this.listeners[type] ?? []) fn({ type }); }
  contains() { return false; }
  getBoundingClientRect() { return { left: 300, top: 760, right: 700, bottom: 790, width: 400 }; }
}

test("the study bar is placed again when the minimap moves or after a click or key in the editor, and stops listening on stop", async () => {
  const canvas = new S();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 });
  const obstacles = [];
  const doc = new S();
  doc.createElement = (t) => new S(t);
  doc.querySelectorAll = () => obstacles;
  doc.activeElement = null;
  const app = { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, selectedElementIds: {} }, getSceneElementsIncludingDeleted: () => [{ id: "a", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false, groupIds: [] }], updateScene() {} };
  const study = createFlipStudy({ doc, editor: () => ({ app, el: canvas }), flip: () => null, motion: () => false, listen: () => () => {}, select() {} });
  assert.equal(await study.start([{ id: "a" }]), true);
  const bar = canvas.children[0];
  const first = bar.style.bottom;
  const minimap = new S();
  minimap.getBoundingClientRect = () => ({ left: 197, top: 756, right: 357, bottom: 866, width: 160 });
  obstacles.push(minimap);
  doc.fire(MINIMAP_MOVE_EVENT);
  const second = bar.style.bottom;
  assert.notEqual(second, first, "the minimap move re-placed the bar");
  const toolbar = new S();
  toolbar.getBoundingClientRect = () => ({ left: 400, top: 700, right: 600, bottom: 790, width: 200 });
  obstacles.push(toolbar);
  canvas.fire("pointerup");
  assert.notEqual(bar.style.bottom, second, "a click in the editor re-placed the bar");
  study.stop();
  assert.equal((doc.listeners[MINIMAP_MOVE_EVENT] ?? []).length, 0);
  assert.equal((canvas.listeners.pointerup ?? []).length, 0);
});

test("the study bar is measured after its text is in, so a minimap under the full bar lifts it", async () => {
  const canvas = new S();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 });
  const minimap = new S();
  minimap.getBoundingClientRect = () => ({ left: 197, top: 756, right: 357, bottom: 866, width: 160 });
  const doc = new S();
  const textOf = (n) => (n.textContent || "") + n.children.map(textOf).join("");
  doc.createElement = (t) => {
    const el = new S(t);
    el.getBoundingClientRect = () => {
      const w = /plexus-study-bar/.test(el.className) ? Math.min(411, textOf(el).length * 7) : 0;
      return { left: 500 - w / 2, top: 760, right: 500 + w / 2, bottom: 790, width: w };
    };
    return el;
  };
  doc.querySelectorAll = () => [minimap];
  doc.activeElement = null;
  const app = { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, selectedElementIds: {} }, getSceneElementsIncludingDeleted: () => [{ id: "a", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false, groupIds: [] }], updateScene() {} };
  const study = createFlipStudy({ doc, editor: () => ({ app, el: canvas }), flip: () => null, motion: () => false, listen: () => () => {}, select() {} });
  assert.equal(await study.start([{ id: "a" }]), true);
  const bar = canvas.children[0];
  assert.ok(parseFloat(bar.style.bottom) >= 800 - 756, `bar bottom ${bar.style.bottom} clears the minimap`);
  study.stop();
});

test("uiHoles treats the study bar as a hole", () => {
  const bar = rectEl({ left: 320, top: 769, right: 731, bottom: 805, width: 411, height: 36 });
  const doc = { defaultView: null, querySelectorAll: (sel) => (sel === ".plexus-study-bar" ? [bar] : []) };
  const holes = uiHoles(doc, { querySelectorAll: () => [] });
  assert.ok(holes.some((h) => h.left === 320 && h.top === 769), JSON.stringify(holes));
});
