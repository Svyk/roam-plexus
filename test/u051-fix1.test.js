import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { exportBacks } from "../src/model/back-text.js";
import { notesPanel } from "../src/model/back-export.js";
import { cardOrder } from "../src/model/card-order.js";
import { backsInScene, createEmbedIndex } from "../src/model/embed-index.js";
import { backBox, backOf, badgeCandidates, flipUnits, zoomBackView } from "../src/model/flip-card.js";
import { outlineChunks, outlineEntries, studyBarBottom, studyDeck } from "../src/model/flip-study.js";
import { createFlipCardActions } from "../src/actions-flip.js";
import { createActions } from "../src/actions.js";
import { focusCanvas } from "../src/host/native.js";
import * as flipstudy from "../src/packs/flipstudy.js";
import { installOutlineMarks } from "../src/view/outline-marks.js";
import { createFlipLayer } from "../src/view/flip-layer.js";
import { createFlipStudy } from "../src/view/flip-study.js";

const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");

const rect = (id, extra = {}) => ({ id, type: "rectangle", x: 100, y: 100, width: 200, height: 100, angle: 0, isDeleted: false, locked: false, groupIds: [], ...extra });
const text = (id, containerId, t, extra = {}) => ({ id, type: "text", containerId, text: t, x: 0, y: 0, width: 10, height: 10, isDeleted: false, groupIds: [], ...extra });
const REGION = "regionUid1";
const NOTE1 = "noteUid001";
const REGION_STRING = "{{[[plexus-region]]: k=box d=drawuid01 b=0,0,10,10}} Go to A";
const pullOf = (blocks) => (uid) => blocks[uid] ?? null;

// ---- 1. outline marks: one mark per kind, topmost Notes block only, none in Plexus panels ----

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
  get parentElement() { return this.parent; }
  get isConnected() { let n = this; while (n.parent) n = n.parent; return n.root === true && !this.removed; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  append(...nodes) { for (const n of nodes) { n.parent = this; n.removed = false; this.children.push(n); } }
  remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener() {}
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

function marksWorld() {
  const body = new El("body");
  body.root = true;
  const main = new El("div", "roam-body-main");
  const side = new El("div");
  side.attrs.id = "right-sidebar";
  body.append(main, side);
  const observers = [];
  class Obs {
    constructor(cb) { this.cb = cb; observers.push(this); }
    observe() {}
    disconnect() {}
  }
  const doc = {
    body, activeElement: null, hidden: false,
    createElement: (tag) => new El(tag),
    querySelector: (sel) => (sel === "#right-sidebar" ? side : body.querySelector(sel)),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener() {}, removeEventListener() {}, defaultView: null,
  };
  const idles = [];
  const idle = (fn) => { idles.push(fn); return () => {}; };
  const flush = () => { for (const fn of idles.splice(0)) fn(); };
  const block = (uid, parent = main) => {
    const container = new El("div", "roam-block-container");
    const bm = new El("div", "rm-block-main");
    const input = new El("div", "rm-block__input roam-block");
    input.attrs.id = `block-input-graph-body-outline-page00001-${uid}`;
    bm.append(input);
    container.append(bm);
    parent.append(container);
    return { container, main: bm };
  };
  const host = { blockUidFromNode: (n) => (n?.getAttribute?.("id") ?? "").slice(-9) || null, pageUidByTitle: () => null, pullBlock: () => ({ children: [] }) };
  return { main, doc, idle, flush, block, host, observers, Obs };
}

const tree = {
  d1: { uid: "d1", string: "{{[[excalidraw]]}}", children: [{ uid: "notes0001", string: "Notes" }] },
  notes0001: { uid: "notes0001", string: "Notes", children: [{ uid: "noteA0001", string: "a" }, { uid: "noteB0001", string: "b" }] },
  noteA0001: { uid: "noteA0001", string: "a", children: [{ uid: "deep00001", string: "c" }] },
  noteB0001: { uid: "noteB0001", string: "b", children: [] },
  deep00001: { uid: "deep00001", string: "c", children: [] },
};
const SCENE = [rect("ask", { link: "((noteA0001))" }), text("askText", "ask", "Ask")];

async function marksWith() {
  const w = marksWorld();
  const host = { drawing: () => ({ hash: 1, elements: SCENE }), pullBlock: (u) => tree[u] ?? { children: [] }, pageUidByTitle: () => null };
  const index = createEmbedIndex({ host, listDrawings: () => [{ uid: "d1", pageTitle: "Probe board" }] });
  await index.refresh();
  installOutlineMarks({ doc: w.doc, host: w.host, index, enabled: () => true, idle: w.idle, MutationObserverImpl: w.Obs, onOpen() {}, onOpenBack() {}, onOpenNotes() {} });
  w.flush();
  const pass = (...nodes) => { w.observers.at(-1).cb([{ addedNodes: nodes }]); w.flush(); };
  return { ...w, pass };
}

test("1a: a block that is a shape's back gets the back mark only, not Notes of as well", async () => {
  const w = await marksWith();
  const back = w.block("noteA0001");
  w.pass(back.container);
  assert.equal(back.main.querySelectorAll(".px-omark-back").length, 1);
  assert.equal(back.main.querySelectorAll(".px-omark-notes").length, 0);
  assert.equal(back.main.querySelectorAll(".px-omark").length, 1);
});

test("1b: only the topmost rendered block of a Notes tree gets Notes of; a zoomed-in child still does", async () => {
  const w = await marksWith();
  const top = w.block("notes0001");
  const child = w.block("noteB0001", top.container);
  const deep = w.block("deep00001", child.container);
  w.pass(top.container);
  assert.equal(top.main.querySelectorAll(".px-omark-notes").length, 1);
  assert.equal(child.main.querySelectorAll(".px-omark").length, 0);
  assert.equal(deep.main.querySelectorAll(".px-omark").length, 0);
  const zoomed = w.block("deep00001");
  w.pass(zoomed.container);
  assert.equal(zoomed.main.querySelectorAll(".px-omark-notes").length, 1);
});

test("1c: no marks inside Plexus's own panels", async () => {
  const w = await marksWith();
  const panel = new El("div", "plexus-portal plexus-flip");
  w.main.append(panel);
  const inside = w.block("notes0001", panel);
  const outside = w.block("deep00001");
  w.pass(inside.container, outside.container);
  assert.equal(inside.main.querySelectorAll(".px-omark").length, 0);
  assert.equal(outside.main.querySelectorAll(".px-omark-notes").length, 1);
});

// ---- 2. focus ----

test("2: focusCanvas blurs a focused element outside the drawing and focuses the container; inside it does nothing", () => {
  const log = [];
  const container = { contains: (n) => n === inner, focus: (o) => log.push(["focus", o]) };
  const inner = {};
  const mark = { blur: () => log.push(["blur"]) };
  const doc = { activeElement: mark, body: {} };
  assert.equal(focusCanvas(doc, container), true);
  assert.deepEqual(log, [["blur"], ["focus", { preventScroll: true }]]);
  log.length = 0;
  doc.activeElement = inner;
  assert.equal(focusCanvas(doc, container), false);
  assert.deepEqual(log, []);
  assert.equal(focusCanvas(doc, null), false);
});

test("2: openElement hands the drawing's container to the focus helper", async () => {
  const calls = [];
  const el = { name: "container" };
  const app = { updateScene() {}, getSceneElementsIncludingDeleted: () => [rect("target")], state: {} };
  const actions = createActions({
    host: { openBlock: async () => {}, pullBlock: () => ({ string: "{{[[excalidraw]]}}", children: [] }), parentOf: () => null },
    cache: {}, cold: {}, spotlight() {}, getSettings: () => ({ zoomCap: 1 }), toaster: { show() {} }, api: {},
    doc: { querySelectorAll: () => [], defaultView: null },
    native: { activeEditor: () => ({ app, el, drawingUid: "d1" }), selectedElementIds: () => [], waitNotLoading: async () => {}, focusCanvas: (_doc, node) => calls.push(node) },
  });
  await actions.openElement("d1", "target");
  assert.deepEqual(calls, [el]);
});

// ---- 3 / 4 / 5. the back header, the back size, the chip ----

class LEl {
  constructor(tag = "div") { this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.style = {}; this.attrs = {}; this.className = ""; this.textContent = ""; this.listeners = {}; }
  get offsetHeight() { return { "plexus-flip-head": 30, "plexus-flip-attrs": 60 }[this.className] ?? 0; }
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

const keyedKid = (c) => ({ ":block/uid": c.uid ?? null, ":block/string": c.string ?? "", ":block/children": (c.children ?? []).map((k, i) => ({ ...keyedKid(k), ":block/order": i })) });
const keyed = (node) => ({ ":block/uid": node.uid ?? null, ":block/string": node.string ?? "", ":block/children": (node.children ?? []).map((c, i) => ({ ...keyedKid(c), ":block/order": i })) });

function layerWorld({ nodes, elements, attrName = "", refs = [] }) {
  const body = new LEl("body");
  const frames = [];
  const timers = [];
  const doc = {
    body, activeElement: null,
    defaultView: { requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) },
    createElement: (tag) => new LEl(tag), addEventListener() {}, removeEventListener() {}, querySelector: () => null, dispatchEvent() {},
  };
  const api = {
    ui: { components: { renderBlock: () => {}, renderString: () => {}, unmountNode: () => {} } },
    data: {
      pull: (pattern, lookup) => {
        if (pattern.startsWith("[{:block/_refs")) return { ":block/_refs": refs.map((uid) => ({ ":block/uid": uid })) };
        const node = nodes.find((x) => x.uid === lookup[1]);
        if (!node) return null;
        return pattern.includes(":block/children") ? keyed(node) : { ":block/string": node.string };
      },
      q: () => [],
    },
  };
  const host = { pullBlock: (uid) => { const node = nodes.find((x) => x.uid === uid); return node ? { uid, string: node.string, children: (node.children ?? []).map((c) => ({ uid: c.uid ?? "kid000000", string: c.string })) } : null; }, createBlock: async () => "newblock01", pageUidByTitle: () => null };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, width: 1000, height: 800, selectedElementIds: {}, selectedGroupIds: {}, theme: "light" },
    elements, scene: {}, scenes: [], updateScene(o) { this.scenes.push(o); }, getSceneElementsIncludingDeleted() { return this.elements; },
  };
  const containerEl = Object.assign(new LEl(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }), focus() {} });
  const state = { attr: attrName };
  const layer = createFlipLayer({
    doc, api, host, app, containerEl, subscribe: () => () => {}, sleep: async () => {},
    setTimer: (fn) => { const t = { fn, unref() {} }; timers.push(t); return t; }, clearTimer: (t) => { t.cleared = true; },
    reduceMotion: () => true, drawingUid: "drawuid01", getAttrName: () => state.attr,
  });
  const settle = () => { for (let i = 0; i < 4; i += 1) { while (frames.length) frames.shift()(); for (const t of [...timers]) { timers.splice(timers.indexOf(t), 1); if (!t.cleared) t.fn(); } } while (frames.length) frames.shift()(); };
  const badges = () => body.children.find((c) => c.className.includes("plexus-flip-badges"));
  return { layer, app, body, settle, chipsOf: () => badges().all().filter((x) => x.className === "plexus-flip-chip"), root: () => body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges")) };
}

const noteNodes = [{ uid: NOTE1, string: "note", children: [{ string: "Status:: Active" }, { string: "Owner:: [[Jane Doe]]" }] }];

test("3: the tabs stay on one line with a small count, and Zoom and Open are icon buttons with titles", () => {
  const w = layerWorld({ nodes: noteNodes, elements: [rect("a", { link: `((${NOTE1}))` })], refs: ["refuid001"] });
  w.layer.flip({ id: "a", back: { kind: "note", uid: NOTE1 } });
  const root = w.root();
  const tabs = root.all().filter((n) => n.className.includes("plexus-flip-tab") && n.tagName === "BUTTON");
  assert.equal(tabs[1].textContent, "References");
  assert.equal(tabs[1].children[0].className, "plexus-flip-tab-n");
  assert.equal(tabs[1].children[0].textContent, "1");
  assert.equal(tabs[1].attrs["aria-label"], "References 1");
  const zoom = root.all().find((n) => n.className === "plexus-flip-zoom");
  const open = root.all().find((n) => n.className === "plexus-flip-open");
  for (const [b, title] of [[zoom, "Zoom to back"], [open, "Open as full note"]]) {
    assert.equal(b.attrs.title, title);
    assert.equal(b.textContent, "");
    assert.match(b.innerHTML, /<svg/);
  }
  assert.match(css, /\.plexus-flip-tabs \{[^}]*white-space: nowrap;/);
  assert.match(css, /\.plexus-flip-tools \{[^}]*flex: none;/);
});

test("4: backBox keeps room for the outline: header plus 120 at least, header plus 200 at most", () => {
  const small = { width: 100, height: 45 };
  assert.deepEqual(backBox(small, 1, 1000, 90), { width: 220, minHeight: 210, maxHeight: 290 });
  assert.equal(backBox({ width: 400, height: 400 }, 1, 1000, 90).maxHeight, 480);
  assert.equal(backBox({ width: 400, height: 400 }, 1, 1000, 500).maxHeight, 620 > 480 ? 620 : 480);
  assert.equal(backBox(small, 1, 1000).maxHeight, 90, "without a measured header the old rule holds");
});

test("4: a back on a 45 px shape gets room for its outline under the measured header", () => {
  const w = layerWorld({ nodes: noteNodes, elements: [rect("a", { link: `((${NOTE1}))`, height: 45 })] });
  w.layer.flip({ id: "a", back: { kind: "note", uid: NOTE1 } });
  const style = w.root().style;
  assert.equal(style.minHeight, "210px");
  assert.equal(style.maxHeight, "290px");
  assert.match(css, /\.plexus-flip-body \{[^}]*min-height: 120px;/);
});

test("5: the attribute chip sits under the shape's bottom-left corner, never over the label", () => {
  const w = layerWorld({ nodes: noteNodes, elements: [rect("a", { link: `((${NOTE1}))` })], attrName: "status" });
  w.settle();
  const chip = w.chipsOf()[0];
  assert.equal(chip.style.top, "203px");
  assert.doesNotMatch(css, /\.plexus-flip-chip \{[^}]*translateY/);
});

// ---- 6. region links are not backs ----

const regionPull = pullOf({ [REGION]: { uid: REGION, string: REGION_STRING }, [NOTE1]: { uid: NOTE1, string: "a note" } });
const REGION_SCENE = [
  rect("go", { link: `((${REGION}))` }), text("goText", "go", "Go to A"),
  rect("viaText", { x: 500 }), text("viaT", "viaText", "Via", { link: `((${REGION}))` }),
  rect("ask", { x: 900, link: `((${NOTE1}))` }), text("askText", "ask", "Ask"),
];

test("6: backOf reads a region link as no back when it can pull the block", () => {
  assert.deepEqual(backOf(REGION_SCENE, REGION_SCENE[0], { pull: regionPull }), { kind: "region" });
  assert.deepEqual(backOf(REGION_SCENE, REGION_SCENE[2], { pull: regionPull }), { kind: "region" });
  assert.deepEqual(backOf(REGION_SCENE, REGION_SCENE[4], { pull: regionPull }), { kind: "note", uid: NOTE1 });
  assert.deepEqual(backOf(REGION_SCENE, REGION_SCENE[0]), { kind: "note", uid: REGION }, "pure without a resolver");
});

test("6: badges, card order, study, outline, export and the index leave region shapes out", () => {
  assert.deepEqual(badgeCandidates(REGION_SCENE, { pull: regionPull }).map((c) => c.id), ["ask"]);
  assert.deepEqual(cardOrder(REGION_SCENE, { pull: regionPull }).map((c) => c.id), ["ask"]);
  assert.deepEqual(studyDeck(REGION_SCENE, regionPull).map((c) => c.id), ["ask"]);
  assert.deepEqual(outlineEntries(REGION_SCENE, regionPull, { onlyText: false }).map((c) => c.id), ["ask"]);
  assert.deepEqual(exportBacks({ elements: REGION_SCENE, pull: regionPull }).cards.map((c) => c.id), ["ask"]);
  assert.deepEqual(backsInScene(REGION_SCENE, { pull: regionPull }).map((b) => b.elementId), ["ask"]);
  const units = flipUnits(REGION_SCENE, ["go"], { pull: regionPull });
  assert.equal(units[0].back.kind, "region");
});

test("6: Alt+Shift+F on a region shape toasts and flips nothing", () => {
  const toasts = [];
  const flipped = [];
  const app = { state: {}, getSceneElementsIncludingDeleted: () => REGION_SCENE };
  const layer = { isFlipped: () => false, flip: (u) => { flipped.push(u.id); return true; } };
  const actions = createFlipCardActions({
    doc: {}, host: { pullBlock: regionPull }, api: {}, toaster: { show: (m) => toasts.push(m) }, guard: {},
    native: { activeEditor: () => ({ app, drawingUid: "drawuid01" }), selectedElementIds: () => ["go"] },
    getLayer: () => layer,
  });
  assert.equal(actions.flipSelection(), true);
  assert.deepEqual(flipped, []);
  assert.deepEqual(toasts, ["This shape links to a region"]);
});

test("6: the flip layer draws no dog-ear and no chip on a region shape", () => {
  const nodes = [{ uid: REGION, string: REGION_STRING, children: [{ string: "Status:: Active" }] }, ...noteNodes];
  const w = layerWorld({ nodes, elements: [rect("go", { link: `((${REGION}))` }), rect("a", { x: 500, link: `((${NOTE1}))` })], attrName: "status" });
  w.settle();
  assert.equal(w.layer.badgeCount(), 1);
  assert.deepEqual(w.layer.chipTexts(), ["Active"]);
});

// ---- 7. labels ----

const EMBED_UID = "T5m8_n6Jp";
const embedScene = [rect("card", { customData: { plexus: { embed: `((${EMBED_UID}))` } } })];
const embedPull = pullOf({ [EMBED_UID]: { uid: EMBED_UID, string: "Water activity **limits** for [[powder]]", children: [{ uid: "kid000001", string: "child line" }] } });

test("7: an embedded block card is labelled with its block text, not the ref", () => {
  assert.equal(cardOrder(embedScene)[0].label, `((${EMBED_UID}))`);
  assert.equal(cardOrder(embedScene, { pull: embedPull })[0].label, "Water activity limits for powder");
  assert.equal(exportBacks({ elements: embedScene, pull: embedPull }).cards[0].label, "Water activity limits for powder");
});

test("7: Backs to outline writes a block card as one embed with no label above it", () => {
  const entries = [{ label: "Water", back: { kind: "children", uid: EMBED_UID } }, { label: "Ask", back: { kind: "note", uid: NOTE1 } }];
  const md = outlineChunks({ entries })[0].markdown;
  assert.equal(md, `- {{[[embed]]: ((${EMBED_UID}))}}\n- **Ask**\n  - {{[[embed]]: ((${NOTE1}))}}`);
});

// ---- 8. no duplicates between the drawing's Notes and the cards ----

const NOTES = "notesuid01";
const KID_A = "kidAuid001";
const KID_B = "kidBuid001";
const BLOCKS = {
  drawuid01: { uid: "drawuid01", string: "{{[[excalidraw]]}}", children: [{ uid: NOTES, string: "Notes" }] },
  [NOTES]: { uid: NOTES, string: "Notes", children: [{ uid: KID_A, string: "back of ask" }, { uid: KID_B, string: "plain note" }] },
  [KID_A]: { uid: KID_A, string: "back of ask", children: [] },
  [KID_B]: { uid: KID_B, string: "plain note", children: [] },
};
const dupScene = [rect("ask", { link: `((${KID_A}))` }), text("askText", "ask", "Ask")];

test("8: the export's Notes back leaves out blocks that are a card's back", () => {
  const out = exportBacks({ elements: dupScene, drawingUid: "drawuid01", pull: pullOf(BLOCKS) });
  assert.deepEqual(out.notes, ["plain note"]);
  assert.deepEqual(out.cards.map((c) => c.lines), [["back of ask"]]);
});

test("8: Backs to outline embeds the remaining Notes children one by one, or the whole Notes block when none are card backs", async () => {
  const run = async (elements) => {
    const md = [];
    const env = {
      doc: {}, api: { data: { block: { fromMarkdown: async (a) => { md.push(a["markdown-string"]); } } }, ui: {} },
      host: { pullBlock: pullOf(BLOCKS), ensurePage: async () => "pageuid01" },
      need: () => ({ app: {}, drawingUid: "drawuid01" }), all: () => elements,
      form: async () => ({ page: "Draft", onlyText: true }), toast() {},
      editor: () => null, flip: () => ({}), settings: () => ({}), onEditorClose: () => () => {}, listen: () => () => {}, select: () => {},
    };
    await flipstudy.commands(env).find((c) => c.id === "backs-to-outline").run();
    return md.join("\n");
  };
  const split = await run(dupScene);
  assert.ok(split.includes(`- {{[[embed]]: ((${KID_B}))}}`));
  assert.ok(!split.includes(`((${NOTES}))`));
  assert.equal(split.split(`((${KID_A}))`).length - 1, 1, "the card's back appears once, under its card");
  const none = await run([rect("other", { link: `((${NOTE1}))` })]);
  assert.ok(none.includes(`- {{[[embed]]: ((${NOTES}))}}`));
});

// ---- 9. the notes panel scales with the picture ----

test("9: the notes panel's text size follows the picture width, 12 to 28 px", () => {
  const backs = { notes: ["a line"], cards: [], more: 0 };
  const sized = (width) => notesPanel(backs, { width }).svg;
  assert.match(sized(1939), /font-size="21\.54"[^>]*>a line</);
  assert.match(sized(1939), /font-size="24\.78" fill="#1e1e1e" font-weight="bold">Notes</);
  assert.match(sized(600), /font-size="12"[^>]*>a line</);
  assert.match(sized(4000), /font-size="28"[^>]*>a line</);
});

// ---- 10. the study bar stands above the bottom controls ----

test("10: studyBarBottom stands 12 px above the highest top edge it would overlap", () => {
  const canvas = { left: 0, top: 0, right: 1000, bottom: 800 };
  const toolbar = { left: 400, right: 600, top: 740, bottom: 790 };
  const minimap = { left: 800, right: 990, top: 650, bottom: 790 };
  assert.equal(studyBarBottom(canvas, 400, []), 16);
  assert.equal(studyBarBottom(canvas, 400, [toolbar, minimap]), 72);
  assert.equal(studyBarBottom(canvas, 700, [toolbar, minimap]), 162, "a wide bar also clears the minimap");
  assert.equal(studyBarBottom(canvas, 400, [{ left: 0, right: 50, top: 100, bottom: 700 }]), 16, "a side panel high up is not in the way");
});

test("10: the study bar is placed above the toolbar on start", async () => {
  class S {
    constructor(tag = "div") { this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.style = {}; this.className = ""; this.textContent = ""; this.parentNode = null; }
    append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
    remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    addEventListener() {}
    contains() { return false; }
    getBoundingClientRect() { return { left: 300, top: 760, right: 700, bottom: 790, width: 400 }; }
  }
  const canvas = new S();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 });
  const toolbar = new S();
  toolbar.getBoundingClientRect = () => ({ left: 400, top: 740, right: 600, bottom: 790, width: 200 });
  const doc = { activeElement: null, createElement: (t) => new S(t), addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [toolbar] };
  const app = { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, selectedElementIds: {} }, getSceneElementsIncludingDeleted: () => [rect("a")], updateScene() {} };
  const study = createFlipStudy({ doc, editor: () => ({ app, el: canvas }), flip: () => null, motion: () => false, listen: () => () => {}, select() {} });
  assert.equal(await study.start([{ id: "a" }]), true);
  assert.equal(canvas.children[0].style.bottom, "72px");
  study.stop();
});

// ---- 11. Zoom to back ----

test("11: zoomBackView fits shape and back with a 24 px margin, caps the zoom at 2 and only centres a box that fits", () => {
  const state = (zoom, width = 1000, height = 800) => ({ zoom: { value: zoom }, width, height });
  const fits = zoomBackView({ minX: 0, minY: 0, maxX: 220, maxY: 300 }, state(1));
  assert.equal(fits.zoom, 1);
  assert.equal(fits.centreOnly, true);
  assert.equal(fits.scrollX, 500 - 110);
  const big = zoomBackView({ minX: 0, minY: 0, maxX: 2000, maxY: 300 }, state(1));
  assert.ok(Math.abs(big.zoom - 952 / 2000) < 1e-9);
  const capped = zoomBackView({ minX: 0, minY: 0, maxX: 300, maxY: 100 }, state(5));
  assert.equal(capped.zoom, 2);
  assert.equal(zoomBackView(null, state(1)), null);
});

test("11: Zoom to back on a back that is already in view only centres it, and never zooms in", () => {
  const w = layerWorld({ nodes: noteNodes, elements: [rect("a", { link: `((${NOTE1}))` })] });
  w.layer.flip({ id: "a", back: { kind: "note", uid: NOTE1 } });
  assert.equal(w.layer.zoomToBack("a"), true);
  assert.equal(w.app.scenes.at(-1).appState.zoom.value, 1);
});

test("11: Zoom to back zooms out until a wide back and its shape fit with 24 px to spare", () => {
  const w = layerWorld({ nodes: noteNodes, elements: [rect("a", { link: `((${NOTE1}))`, width: 600 })] });
  w.app.state.width = 500;
  w.layer.flip({ id: "a", back: { kind: "note", uid: NOTE1 } });
  w.layer.zoomToBack("a");
  const view = w.app.scenes.at(-1).appState;
  assert.ok(Math.abs(view.zoom.value - 452 / 700) < 1e-6, "the fake back sits at the origin, so the box is 700 wide: " + String(view.zoom.value));
});
