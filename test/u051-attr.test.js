import assert from "node:assert/strict";
import test from "node:test";

import {
  attrMatches, attrPlain, backEntity, chipText, createAttrReader, filterByAttr, harcAttrs, headerRows, loneRef, outlineAttrs, parseAttr,
} from "../src/model/back-attrs.js";
import { backLines, backText, exportBacks } from "../src/model/back-text.js";
import { badgeCandidates } from "../src/model/flip-card.js";
import { outlineChunks } from "../src/model/flip-study.js";
import { SETTING_IDS, readSettings } from "../src/settings.js";
import { createFlipLayer } from "../src/view/flip-layer.js";
import * as flipstudy from "../src/packs/flipstudy.js";

const U1 = "abcdefghi";
const U2 = "bcdefghij";
const U3 = "cdefghijk";
const DRAW = "drawing01";

// ---- a tiny outline ----

const n = (string, children = [], uid = null) => ({ uid, string, children: children.map((c, order) => ({ ...c, order })) });

// ---- backEntity ----

test("backEntity: a string that is exactly one ref stands for that node", () => {
  assert.deepEqual(backEntity({ uid: U1, string: "[[Idea]]" }), { kind: "page", title: "Idea" });
  assert.deepEqual(backEntity({ uid: U1, string: "#Idea" }), { kind: "page", title: "Idea" });
  assert.deepEqual(backEntity({ uid: U1, string: "#[[Big idea]]" }), { kind: "page", title: "Big idea" });
  assert.deepEqual(backEntity({ uid: U1, string: `((${U2}))` }), { kind: "block", uid: U2 });
  assert.deepEqual(backEntity({ uid: U1, string: "  [[Idea]]  " }), { kind: "page", title: "Idea" });
});

test("backEntity: prose, two refs, class tags and empty text stay the back block itself", () => {
  for (const string of ["see [[Idea]]", "[[A]] [[B]]", "#.hidden", "", "Idea", "[[Idea]] more"]) {
    assert.equal(backEntity({ uid: U1, string }).kind, "self", string);
  }
  assert.equal(backEntity({ uid: U1, string: "x" }).uid, U1);
  assert.equal(loneRef("#.foo"), null);
});

// ---- outlineAttrs ----

test("an inline tail is one text value and its children are not values", () => {
  const attrs = outlineAttrs(n("back", [n("Status:: Active", [n("Since:: May"), n("a note")])]));
  assert.deepEqual(attrs, [{ name: "Status", values: [{ text: "Active" }] }]);
});

test("a refs-only tail gives the refs, several refs give several values", () => {
  const attrs = outlineAttrs(n("back", [n("Owner:: [[Jane Doe]]"), n("Tags:: [[urgent]] #backend")]));
  assert.deepEqual(attrs, [
    { name: "Owner", values: [{ text: "Jane Doe", title: "Jane Doe" }] },
    { name: "Tags", values: [{ text: "urgent", title: "urgent" }, { text: "backend", title: "backend" }] },
  ]);
});

test("a bare Name:: takes its child blocks as values: refs-only child gives the refs, else the block text", () => {
  const attrs = outlineAttrs(n("back", [n("Source::", [n("[[Atomic Habits]]", [], U1), n("chapter two", [], U2)])]));
  assert.deepEqual(attrs, [{ name: "Source", values: [{ text: "Atomic Habits", title: "Atomic Habits" }, { text: "chapter two", uid: U2 }] }]);
});

test("children that are attributes are about the relationship and are skipped as values and as entity attributes", () => {
  const attrs = outlineAttrs(n("back", [n("Owner::", [n("Role:: Lead"), n("[[Jane]]")]), n("Plain text")]));
  assert.deepEqual(attrs, [{ name: "Owner", values: [{ text: "Jane", title: "Jane" }] }]);
});

test("roam/meta is a pass-through: its nested attributes belong to the entity, its own tail is inert", () => {
  const attrs = outlineAttrs(n("back", [n("Status:: Open"), n("roam/meta:: ignore me", [n("Source:: Book"), n("Owner:: [[Jane]]")])]));
  assert.deepEqual(attrs.map((a) => a.name), ["Status", "Source", "Owner"]);
  assert.deepEqual(attrs[1].values, [{ text: "Book" }]);
});

test("a page marked as pass-through (attr/proxy) behaves like roam/meta", () => {
  const tree = n("back", [n("Details::", [n("Source:: Book")])]);
  assert.deepEqual(outlineAttrs(tree).map((a) => a.name), ["Details"]);
  assert.deepEqual(outlineAttrs(tree, { proxies: new Set(["details"]) }).map((a) => a.name), ["Source"]);
});

test("class tags are ignored and a tail with only class tags counts as blank", () => {
  const attrs = outlineAttrs(n("back", [n("Status:: Active #.hide"), n("Tags:: #.hidden", [n("[[red]]")])]));
  assert.deepEqual(attrs, [
    { name: "Status", values: [{ text: "Active" }] },
    { name: "Tags", values: [{ text: "red", title: "red" }] },
  ]);
});

test("the attribute name resolves a ref one level: [[Status]]:: is Status", () => {
  assert.equal(parseAttr("[[Status]]:: Open").name, "Status");
  assert.equal(parseAttr("[[hello [[world]]]]:: x").name, "hello");
  assert.equal(parseAttr("std::vector"), null);
  assert.equal(outlineAttrs(n("b", [n("[[Status]]:: Open")]))[0].name, "Status");
});

test("outline order is kept and a bare attribute with nothing under it keeps an empty value list", () => {
  const attrs = outlineAttrs({ children: [{ string: "B:: 2", order: 1 }, { string: "A:: 1", order: 0 }, { string: "C::", order: 2 }] });
  assert.deepEqual(attrs.map((a) => a.name), ["A", "B", "C"]);
  assert.deepEqual(attrs[2].values, []);
});

// ---- the reader: harcs when the graph has them, else the outline ----

const keyed = (node) => ({
  ":block/uid": node.uid ?? null,
  ":block/string": node.string ?? "",
  ...(node.title ? { ":node/title": node.title } : {}),
  ":block/children": (node.children ?? []).map((c, i) => ({ ...keyedKid(c), ":block/order": c.order ?? i })),
  ...(node.harcs ? { ":harc/_e": node.harcs } : {}),
});
const keyedKid = (c) => ({ ":block/uid": c.uid ?? null, ":block/string": c.string ?? "", ":block/children": (c.children ?? []).map((k, i) => ({ ...keyedKid(k), ":block/order": i })) });

function graph(nodes) {
  const calls = [];
  const pull = (pattern, lookup) => {
    calls.push([pattern, lookup]);
    const node = lookup[0] === ":node/title" ? nodes.find((x) => x.title === lookup[1]) : nodes.find((x) => x.uid === lookup[1]);
    if (!node) return null;
    return pattern.includes(":block/children") ? keyed(node) : { ":block/string": node.string };
  };
  return { pull, calls };
}

test("the reader reads the outline when the graph has no harcs", () => {
  const g = graph([{ uid: U1, string: "note", children: [{ string: "Status:: Active" }] }]);
  const attrs = createAttrReader({ pull: g.pull }).read({ uid: U1 });
  assert.deepEqual(attrs, [{ name: "Status", values: [{ text: "Active" }] }]);
});

test("the reader uses harcs when the pull returns any, and the outline is not consulted", () => {
  const harcs = [
    { ":harc/a": [{ ":node/title": "Status" }], ":harc/v": [{ ":block/uid": "v-harc1", ":harc/v-string": "Done" }] },
    { ":harc/a": [{ ":node/title": "Owner" }], ":harc/v": [{ ":block/uid": "pg", ":node/title": "Jane Doe" }] },
    { ":harc/a": [{ ":node/title": "Notes" }], ":harc/v": [{ ":block/uid": U3, ":block/string": "a block" }] },
  ];
  const g = graph([{ uid: U1, string: "note", children: [{ string: "Status:: From outline" }], harcs }]);
  const attrs = createAttrReader({ pull: g.pull }).read({ uid: U1 });
  assert.deepEqual(attrs, [
    { name: "Status", values: [{ text: "Done" }] },
    { name: "Owner", values: [{ text: "Jane Doe", title: "Jane Doe" }] },
    { name: "Notes", values: [{ text: "a block", uid: U3 }] },
  ]);
  assert.deepEqual(harcAttrs([]), []);
});

test("a back that is exactly [[Idea]] reads the page Idea; a page card reads its page by title", () => {
  const g = graph([
    { uid: U1, string: "[[Idea]]", children: [{ string: "Status:: Wrong" }] },
    { uid: "idea00001", title: "Idea", string: "", children: [{ string: "Status:: Right" }] },
    { uid: "page00001", title: "Plain", string: "", children: [{ string: "Source:: Book" }] },
  ]);
  const reader = createAttrReader({ pull: g.pull });
  assert.deepEqual(reader.read({ uid: U1 }), [{ name: "Status", values: [{ text: "Right" }] }]);
  assert.deepEqual(reader.read({ title: "Plain" }), [{ name: "Source", values: [{ text: "Book" }] }]);
  assert.deepEqual(reader.read({ uid: "missing000" }), []);
});

test("the reader asks which pages are pass-through once and survives a failing query", () => {
  const g = graph([{ uid: U1, string: "x", children: [{ string: "Details::", children: [{ string: "Source:: Book" }] }] }]);
  let asked = 0;
  const reader = createAttrReader({ pull: g.pull, q: () => { asked += 1; return [["Details"]]; } });
  assert.deepEqual(reader.read({ uid: U1 }).map((a) => a.name), ["Source"]);
  reader.read({ uid: U1 });
  assert.equal(asked, 1);
  const broken = createAttrReader({ pull: g.pull, q: () => { throw new Error("no"); } });
  assert.deepEqual(broken.read({ uid: U1 }).map((a) => a.name), ["Details"]);
});

test("the reader never writes: it only pulls", () => {
  const g = graph([{ uid: U1, string: "x", children: [{ string: "A:: 1" }] }]);
  createAttrReader({ pull: g.pull }).read({ uid: U1 });
  assert.ok(g.calls.every(([pattern]) => typeof pattern === "string"));
});

// ---- chip, filter, header rows ----

const attrs = [{ name: "Status", values: [{ text: "Active and then some long text" }] }, { name: "Owner", values: [{ text: "Jane", title: "Jane" }] }];

test("chipText: first value, cut at 18 characters, case-insensitive name, empty when absent", () => {
  assert.equal(chipText(attrs, "status"), "Active and then s…");
  assert.equal(chipText(attrs, "Owner"), "Jane");
  assert.equal(chipText(attrs, "Missing"), "");
  assert.equal(chipText(attrs, ""), "");
});

test("attrMatches and filterByAttr match value text or page title, case-insensitively", () => {
  assert.equal(attrMatches(attrs, "owner", "JANE"), true);
  assert.equal(attrMatches(attrs, "owner", "Bob"), false);
  assert.equal(attrMatches(attrs, "Owner", ""), true);
  assert.equal(attrMatches(attrs, "Nope", ""), false);
  const cards = [{ id: "a" }, { id: "b" }];
  const read = (c) => (c.id === "a" ? attrs : []);
  assert.deepEqual(filterByAttr(cards, { name: "owner", value: "jane" }, read).map((c) => c.id), ["a"]);
  assert.deepEqual(filterByAttr(cards, { name: "", value: "x" }, read).length, 2);
});

test("headerRows caps the list and the values", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ name: `A${i}`, values: Array.from({ length: 6 }, (_, j) => ({ text: `v${j}` })) }));
  const rows = headerRows(many);
  assert.equal(rows.length, 6);
  assert.equal(rows[0].values.length, 4);
  assert.equal(rows[0].more, 2);
});

// ---- the flip layer: header and chip ----

class El {
  constructor(tag = "div") { this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.style = {}; this.attrs = {}; this.className = ""; this.textContent = ""; this.listeners = {}; }
  append(...nodes) { for (const x of nodes) { x.remove(); x.parentNode = this; this.children.push(x); } }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  contains(node) { for (let x = node; x; x = x.parentNode) if (x === this) return true; return false; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener() {}
  fire(type, event = {}) { const e = { type, target: this, stopPropagation() {}, preventDefault() {}, ...event }; for (const fn of this.listeners[type] ?? []) fn(e); return e; }
  closest() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: parseFloat(this.style.width) || 0, height: 0 }; }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
}

const rect = (id, extra = {}) => ({ id, type: "rectangle", x: 100, y: 100, width: 200, height: 100, angle: 0, isDeleted: false, locked: false, groupIds: [], ...extra });

function layerWorld({ nodes, elements, attrName = "" }) {
  const g = graph(nodes);
  const body = new El("body");
  const frames = [];
  const timers = [];
  const doc = {
    body, activeElement: null,
    defaultView: { requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) },
    createElement: (tag) => new El(tag), addEventListener() {}, removeEventListener() {}, querySelector: () => null, dispatchEvent() {},
  };
  const api = {
    ui: { components: { renderBlock: () => {}, renderString: () => {}, unmountNode: () => {} } },
    data: { pull: (pattern, lookup) => (pattern.startsWith("[{:block/_refs") ? { ":block/_refs": [] } : g.pull(pattern, lookup)), q: () => [] },
  };
  const host = { pullBlock: (uid) => { const node = nodes.find((x) => x.uid === uid); return node ? { uid, string: node.string, children: (node.children ?? []).map((c) => ({ uid: c.uid ?? "kid000000", string: c.string })) } : null; }, createBlock: async () => "newblock01", pageUidByTitle: () => "pageuid01" };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, width: 1000, height: 800, selectedElementIds: {}, selectedGroupIds: {}, theme: "light" },
    elements, scene: {}, getSceneElementsIncludingDeleted() { return this.elements; },
  };
  const containerEl = Object.assign(new El(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }), focus() {} });
  const pages = [];
  const state = { attr: attrName };
  const layer = createFlipLayer({
    doc, api, host, app, containerEl, subscribe: () => () => {}, sleep: async () => {},
    setTimer: (fn) => { const t = { fn, unref() {} }; timers.push(t); return t; }, clearTimer: (t) => { t.cleared = true; },
    reduceMotion: () => true, drawingUid: DRAW, getAttrName: () => state.attr, onOpenPage: (title, opts) => pages.push([title, opts.sidebar]),
  });
  const settle = () => { for (let i = 0; i < 4; i += 1) { while (frames.length) frames.shift()(); for (const t of [...timers]) { timers.splice(timers.indexOf(t), 1); if (!t.cleared) t.fn(); } } while (frames.length) frames.shift()(); };
  const badges = () => body.children.find((c) => c.className.includes("plexus-flip-badges"));
  const chipsOf = () => badges().all().filter((x) => x.className === "plexus-flip-chip");
  return { layer, body, settle, pages, state, chipsOf, g, root: () => body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges")) };
}

const noteNodes = [
  { uid: U1, string: "note", children: [{ string: "Status:: Active" }, { string: "Owner:: [[Jane Doe]]" }, { string: "free text" }] },
  { uid: U2, string: "other", children: [{ string: "free text" }] },
];
const twoNotes = [rect("a", { link: `((${U1}))` }), rect("b", { link: `((${U2}))`, x: 400 })];

test("the back header lists the entity's attributes and a page value opens the page (Shift: sidebar)", () => {
  const w = layerWorld({ nodes: noteNodes, elements: twoNotes });
  w.layer.flip({ id: "a", back: { kind: "note", uid: U1 } });
  const lines = w.root().all().filter((x) => x.className === "plexus-flip-attr");
  assert.equal(lines.length, 2);
  assert.equal(lines[0].all().find((x) => x.className === "plexus-flip-attr-name").textContent, "Status");
  assert.equal(lines[0].all().find((x) => x.className === "plexus-flip-attr-text").textContent, "Active");
  const link = lines[1].all().find((x) => x.className === "plexus-flip-attr-page");
  assert.equal(link.textContent, "Jane Doe");
  link.fire("click");
  link.fire("click", { shiftKey: true });
  assert.deepEqual(w.pages, [["Jane Doe", false], ["Jane Doe", true]]);
});

test("a back with no attributes has no header list", () => {
  const w = layerWorld({ nodes: noteNodes, elements: twoNotes });
  w.layer.flip({ id: "b", back: { kind: "note", uid: U2 } });
  assert.equal(w.root().all().filter((x) => x.className === "plexus-flip-attr").length, 0);
});

test("a page card's header shows the page's attributes", () => {
  const nodes = [{ uid: "page00001", title: "Plain", string: "", children: [{ string: "Source:: [[Atomic Habits]]" }] }];
  const w = layerWorld({ nodes, elements: [rect("p", { customData: { plexus: { embed: "[[Plain]]" } } })] });
  w.layer.flip({ id: "p", back: { kind: "refs", title: "Plain" } });
  const link = w.root().all().find((x) => x.className === "plexus-flip-attr-page");
  assert.equal(link.textContent, "Atomic Habits");
});

test("the card attribute chip shows the first value on fronts that have it, and nothing when the setting is empty", () => {
  const w = layerWorld({ nodes: noteNodes, elements: twoNotes, attrName: "status" });
  w.settle();
  assert.deepEqual(w.layer.chipTexts(), ["Active"]);
  assert.equal(w.chipsOf()[0].style.left, "104px");
  w.state.attr = "";
  w.layer.refresh();
  w.settle();
  assert.equal(w.layer.chipCount(), 0);
  const off = layerWorld({ nodes: noteNodes, elements: twoNotes });
  off.settle();
  assert.equal(off.layer.chipCount(), 0);
});

test("changing the setting re-reads the cards, and a page card gets a chip too", () => {
  const nodes = [...noteNodes, { uid: "page00001", title: "Plain", string: "", children: [{ string: "Source:: Book" }] }];
  const w = layerWorld({ nodes, elements: [...twoNotes, rect("p", { x: 700, customData: { plexus: { embed: "[[Plain]]" } } })], attrName: "Status" });
  w.settle();
  assert.deepEqual(w.layer.chipTexts(), ["Active"]);
  w.state.attr = "Source";
  w.layer.refresh();
  w.settle();
  assert.deepEqual(w.layer.chipTexts(), ["Book"]);
  assert.deepEqual(badgeCandidates(twoNotes).map((c) => c.kind), ["note", "note"]);
  assert.equal(badgeCandidates([rect("p", { customData: { plexus: { embed: "[[Plain]]" } } })], { pages: true })[0].title, "Plain");
});

test("the chip pass does the dog-ear's pull too: one tree pull per card, no separate block pull", () => {
  const w = layerWorld({ nodes: noteNodes, elements: [twoNotes[0]], attrName: "Status" });
  w.settle();
  const trees = w.g.calls.filter(([pattern, lookup]) => pattern.includes(":block/children") && lookup[1] === U1);
  assert.equal(trees.length, 1);
  assert.equal(w.layer.badgeCount(), 1);
});

test("the setting reads as text, trimmed, empty by default", () => {
  const api = (v) => ({ settings: { get: (id) => v[id] } });
  assert.equal(SETTING_IDS.cardAttribute, "card-attribute");
  assert.equal(readSettings(api({})).cardAttribute, "");
  assert.equal(readSettings(api({ "card-attribute": "  Status " })).cardAttribute, "Status");
});

// ---- study and outline filters ----

const SCENE = [
  rect("a", { link: `((${U1}))` }),
  rect("b", { link: `((${U2}))`, x: 400 }),
  rect("c", { link: `((${U3}))`, x: 700 }),
];
const BLOCKS = {
  [U1]: { uid: U1, string: "alpha", children: [{ uid: "k1xxxxxxx", string: "Status:: Active" }] },
  [U2]: { uid: U2, string: "beta", children: [{ uid: "k2xxxxxxx", string: "Status:: Done" }] },
  [U3]: { uid: U3, string: "gamma", children: [{ uid: "k3xxxxxxx", string: "Owner:: [[Jane]]" }] },
  [DRAW]: { uid: DRAW, string: "drawing", children: [] },
};
const graphNodes = Object.values(BLOCKS);

function packWorld({ answers }) {
  const calls = { forms: [], toasts: [], md: [], started: [] };
  const g = graph(graphNodes);
  const env = {
    doc: {}, api: { data: { pull: g.pull, q: () => [], block: { fromMarkdown: async (a) => { calls.md.push(a); } } }, ui: { mainWindow: { openPage: async () => {} } } },
    host: { pullBlock: (uid) => BLOCKS[uid] ?? null, ensurePage: async () => "pageuid01" },
    need: () => ({ app: {}, drawingUid: DRAW }),
    all: () => SCENE,
    form: async (spec) => { calls.forms.push(spec); return typeof answers === "function" ? answers(spec) : answers; },
    toast: (m) => calls.toasts.push(m),
    editor: () => null, flip: () => ({}), settings: () => ({}), onEditorClose: () => () => {}, listen: () => () => {}, select: () => {},
  };
  const rows = flipstudy.commands(env);
  return { calls, rows, run: (id) => rows.find((r) => r.id === id).run() };
}

test("Backs to outline asks for an attribute and a value, and writes only the matching cards", async () => {
  const w = packWorld({ answers: { page: "Draft", onlyText: false, attr: "status", attrValue: "ACTIVE" } });
  await w.run("backs-to-outline");
  const keys = w.calls.forms[0].fields.map((f) => f.key);
  assert.ok(keys.includes("attr") && keys.includes("attrValue"));
  const md = w.calls.md[0]["markdown-string"];
  assert.ok(md.includes(`((${U1}))`));
  assert.ok(!md.includes(`((${U2}))`) && !md.includes(`((${U3}))`));
  assert.equal(w.calls.toasts.at(-1), "Wrote 1 card to Draft");
});

test("Backs to outline with no attribute writes every card, as before", async () => {
  const w = packWorld({ answers: { page: "Draft", onlyText: false, attr: "", attrValue: "" } });
  await w.run("backs-to-outline");
  assert.equal(w.calls.md[0]["markdown-string"].split("\n").filter((l) => l.startsWith("- **")).length, 3);
});

test("Backs to outline says so when no card matches", async () => {
  const w = packWorld({ answers: { page: "Draft", onlyText: false, attr: "Status", attrValue: "Nope" } });
  await w.run("backs-to-outline");
  assert.equal(w.calls.md.length, 0);
  assert.equal(w.calls.toasts.at(-1), "No cards match");
});

test("Study cards where… filters the deck by the attribute; plain Study cards asks nothing", async () => {
  const w = packWorld({ answers: { attr: "Status", attrValue: "done" } });
  assert.deepEqual(w.rows.map((r) => r.id), ["study-cards", "study-cards-where", "backs-to-outline"]);
  assert.equal(w.rows[1].label, "Study cards where…");
  await w.run("study-cards-where");
  assert.deepEqual(w.calls.forms[0].fields.map((f) => f.key), ["attr", "attrValue"]);
  const none = packWorld({ answers: { attr: "Status", attrValue: "zzz" } });
  await none.run("study-cards-where");
  assert.equal(none.calls.toasts.at(-1), "No cards match");
});

// ---- exports ----

test("back text prints attribute blocks as Name: value", () => {
  const pull = (uid) => ({ uid, string: "", children: [] });
  const root = { uid: U1, string: "note", children: [{ uid: "k1xxxxxxx", string: "Status:: Active" }, { uid: "k2xxxxxxx", string: "[[Owner]]:: [[Jane Doe]]" }, { uid: "k3xxxxxxx", string: "Source::", children: [] }] };
  assert.deepEqual(backLines(root, pull), ["note", "  Status: Active", "  Owner: Jane Doe", "  Source:"]);
  assert.equal(attrPlain("Status:: Active"), "Status: Active");
  assert.equal(attrPlain("ratio 3::4"), "ratio 3::4");
  assert.ok(!backText(root, pull).includes("::"));
  const out = exportBacks({ elements: [SCENE[0]], pull: (uid) => BLOCKS[uid] ?? null });
  assert.deepEqual(out.cards[0].lines, ["alpha", "  Status: Active"]);
});

// ---- Plexus's own writes stay model-safe ----

test("the blocks Plexus makes are empty or prose, never a lone ref", () => {
  assert.equal(backEntity({ uid: U1, string: "" }).kind, "self");
  const [chunk] = outlineChunks({ notesUid: U1, entries: [{ label: "[[Page]]", back: { kind: "note", uid: U2 } }, { label: "Idea", back: { kind: "refs", title: "Idea" } }] });
  const lines = chunk.markdown.split("\n").map((l) => l.replace(/^\s*- /, ""));
  assert.equal(lines.filter((l) => l.startsWith("**")).every((l) => loneRef(l) === null), true);
  assert.equal(loneRef("{{[[embed]]: ((abcdefghi))}}"), null);
});
