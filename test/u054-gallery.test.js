import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  DEFAULT_LIMIT, MAX_LIMIT, galleryHeader, galleryString, matchRegions, parseGalleryFilter, parseGalleryMacro, refTitlesIn,
} from "../src/model/region-gallery.js";
import { createGalleryData } from "../src/host/region-gallery-data.js";
import { createRegionGalleryRenderer } from "../src/view/region-gallery.js";
import { createRegionRefRenderer } from "../src/view/regionref.js";
import { classifyGalleryButtons, createDiscovery } from "../src/view/discover.js";
import { serializeRegion } from "../src/model/region.js";

const D1 = "drawing01";
const D2 = "drawing02";
const region = (uid, drawingUid, caption = "") => ({ uid, string: `{{[[plexus-region]]: k=box d=${drawingUid} b=0,0,40,40}}${caption ? ` ${caption}` : ""}` });

// ---- parseGalleryMacro / galleryString ----

test("parseGalleryMacro: the filter text of a gallery macro, null for anything else", () => {
  assert.equal(parseGalleryMacro("{{[[plexus-gallery]]: #finding limit=5}}"), "#finding limit=5");
  assert.equal(parseGalleryMacro("{{[[plexus-gallery]]}}"), "");
  assert.equal(parseGalleryMacro("{{[[plexus-gallery]]: Status:: open}}"), "Status:: open");
  assert.equal(parseGalleryMacro("{{[[plexus-region]]: k=box d=drawing01 b=0,0,9,9}}"), null);
  assert.equal(parseGalleryMacro("hello"), null);
  assert.equal(galleryString(" #finding "), "{{[[plexus-gallery]]: #finding}}");
  assert.equal(galleryString(""), "{{[[plexus-gallery]]}}");
});

// ---- parseGalleryFilter ----

test("parseGalleryFilter: page, tag, attribute, drawing and here forms", () => {
  assert.deepEqual(parseGalleryFilter("[[Line 2]]"), { kind: "page", title: "Line 2", limit: DEFAULT_LIMIT, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("#finding"), { kind: "page", title: "finding", limit: DEFAULT_LIMIT, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("#[[big finding]]"), { kind: "page", title: "big finding", limit: DEFAULT_LIMIT, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("Status:: open"), { kind: "attr", name: "Status", value: "open", limit: DEFAULT_LIMIT, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("Status::"), { kind: "attr", name: "Status", value: "", limit: DEFAULT_LIMIT, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("Owner:: [[Jane]]"), { kind: "attr", name: "Owner", value: "Jane", limit: DEFAULT_LIMIT, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("drawing ((abcdefghi))"), { kind: "drawing", uid: "abcdefghi", limit: DEFAULT_LIMIT, sort: "newest" });
  assert.deepEqual(parseGalleryFilter(""), { kind: "here", limit: DEFAULT_LIMIT, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("   "), { kind: "here", limit: DEFAULT_LIMIT, sort: "newest" });
});

test("parseGalleryFilter: limit and sort, in any order, capped at the maximum", () => {
  assert.deepEqual(parseGalleryFilter("#finding limit=12"), { kind: "page", title: "finding", limit: 12, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("#finding sort=drawing"), { kind: "page", title: "finding", limit: DEFAULT_LIMIT, sort: "drawing" });
  assert.deepEqual(parseGalleryFilter("[[A]] sort=drawing limit=3"), { kind: "page", title: "A", limit: 3, sort: "drawing" });
  assert.deepEqual(parseGalleryFilter("[[A]] limit=3 sort=newest"), { kind: "page", title: "A", limit: 3, sort: "newest" });
  assert.equal(parseGalleryFilter("#x limit=500").limit, MAX_LIMIT);
  assert.deepEqual(parseGalleryFilter("limit=7"), { kind: "here", limit: 7, sort: "newest" });
  assert.deepEqual(parseGalleryFilter("Status:: open limit=2"), { kind: "attr", name: "Status", value: "open", limit: 2, sort: "newest" });
});

test("parseGalleryFilter: errors are short and plain", () => {
  for (const bad of ["#x limit=0", "#x limit=abc", "#x limit=", "#x limit=2 limit=3"]) assert.ok(parseGalleryFilter(bad).error, bad);
  assert.match(parseGalleryFilter("#x sort=oldest").error, /newest or drawing/);
  assert.match(parseGalleryFilter("drawing").error, /drawing \(\(uid\)\)/);
  assert.match(parseGalleryFilter("drawing ((short))").error, /drawing \(\(uid\)\)/);
  assert.match(parseGalleryFilter("((abcdefghi))").error, /drawing \(\(uid\)\)/);
  assert.match(parseGalleryFilter("just words").error, /\[\[Page\]\]/);
  assert.match(parseGalleryFilter("[[A]] [[B]]").error, /\[\[Page\]\]/);
});

// ---- refTitlesIn ----

test("refTitlesIn: page refs, tags and bracket tags; class tags do not count", () => {
  assert.deepEqual([...refTitlesIn("see [[Line 2]] and #Finding and #[[Big One]] and #.hidden and (#paren)")].sort(), ["big one", "finding", "line 2", "paren"]);
  assert.equal(refTitlesIn("plain text").size, 0);
});

// ---- matchRegions ----

const rows = [
  region("regA00001", D1, "A weld [[Line 2]]"),
  region("regB00001", D1, "B plain"),
  region("regC00001", D2, "[[Pump]]"),
  region("regD00001", D2, "D tagged"),
  { uid: "notregion", string: "just a block" },
  { uid: "regBad001", string: "{{[[plexus-region]]: k=nope d=drawing01}}" },
];
const refs = {
  regA00001: ["Line 2"],
  regB00001: [],
  regC00001: ["Pump"],
  regD00001: ["finding"],
  regB00002: [],
};
const refsOf = (uid) => new Set((refs[uid] ?? []).map((t) => t.toLowerCase()));

test("matchRegions: page filter finds a ref in the caption and in a descendant, tag form too", () => {
  const f = parseGalleryFilter("[[Line 2]]");
  assert.deepEqual(matchRegions(rows, f, { refsOf }), { uids: ["regA00001"], total: 1 });
  const viaChild = { ...refs, regB00001: ["line 2"] };
  const r2 = matchRegions(rows, f, { refsOf: (uid) => new Set((viaChild[uid] ?? []).map((t) => t.toLowerCase())) });
  assert.equal(r2.total, 2);
  assert.deepEqual(matchRegions(rows, parseGalleryFilter("#finding"), { refsOf }), { uids: ["regD00001"], total: 1 });
  assert.deepEqual(matchRegions(rows, parseGalleryFilter("#FINDING"), { refsOf }).uids, ["regD00001"]);
  assert.deepEqual(matchRegions(rows, parseGalleryFilter("#nothing"), { refsOf }), { uids: [], total: 0 });
});

test("matchRegions: attribute filter reads the caption's lone ref as the entity, else the region block", () => {
  const seen = [];
  const attrsOf = (target) => {
    seen.push(target);
    if (target.kind === "page" && target.title === "Pump") return [{ name: "Status", values: [{ text: "Open" }] }];
    if (target.kind === "self" && target.uid === "regB00001") return [{ name: "Status", values: [{ text: "closed" }] }];
    if (target.kind === "self" && target.uid === "regD00001") return [{ name: "Owner", values: [{ text: "Jane" }] }];
    return [];
  };
  const open = matchRegions(rows, parseGalleryFilter("Status:: open"), { attrsOf });
  assert.deepEqual(open, { uids: ["regC00001"].sort(), total: 1 });
  assert.ok(seen.some((t) => t.kind === "page" && t.title === "Pump"));
  assert.ok(seen.some((t) => t.kind === "self" && t.uid === "regB00001"));
  const any = matchRegions(rows, parseGalleryFilter("Status::"), { attrsOf });
  assert.equal(any.total, 2);
  assert.deepEqual(matchRegions(rows, parseGalleryFilter("Status:: closed"), { attrsOf }).uids, ["regB00001"]);
  assert.deepEqual(matchRegions(rows, parseGalleryFilter("Owner:: jane"), { attrsOf }).uids, ["regD00001"]);
  assert.equal(matchRegions(rows, parseGalleryFilter("Status:: open"), { attrsOf: () => { throw new Error("x"); } }).total, 0);
});

test("matchRegions: drawing form and here form", () => {
  const d2 = matchRegions(rows, parseGalleryFilter(`drawing ((${D2}))`), {});
  assert.equal(d2.total, 2);
  assert.ok(d2.uids.every((u) => u === "regC00001" || u === "regD00001"));
  const pageOf = (d) => (d === D1 ? "pageONE00" : "pageTWO00");
  const here = matchRegions(rows, parseGalleryFilter(""), { pageOf, herePage: "pageONE00" });
  assert.equal(here.total, 2);
  assert.ok(here.uids.includes("regA00001") && here.uids.includes("regB00001"));
  assert.equal(matchRegions(rows, parseGalleryFilter(""), { pageOf, herePage: null }).total, 0);
});

test("matchRegions: cap and total, newest first, drawing order", () => {
  const all = (extra) => ({ refsOf: () => new Set(["x"]), ...extra });
  const f = parseGalleryFilter("#x limit=3");
  const times = { regA00001: 10, regB00001: 40, regC00001: 30, regD00001: 20 };
  const r = matchRegions(rows, f, all({ timeOf: (u) => times[u] }));
  assert.equal(r.total, 4);
  assert.deepEqual(r.uids, ["regB00001", "regC00001", "regD00001"]);
  const d = matchRegions(rows, parseGalleryFilter("#x sort=drawing"), all());
  assert.deepEqual(d.uids, ["regA00001", "regB00001", "regC00001", "regD00001"]);
  assert.equal(matchRegions(rows, { error: "x" }, all()).total, 0);
});

test("galleryHeader: count, singular, empty and capped", () => {
  assert.equal(galleryHeader(0, 0), "No regions");
  assert.equal(galleryHeader(1, 1), "1 region");
  assert.equal(galleryHeader(12, 12), "12 regions");
  assert.equal(galleryHeader(60, 40), "60 regions, showing first 40");
});

// ---- the data reader ----

test("createGalleryData: refs come from the caption and every descendant; attrs through the attribute reader", () => {
  const tree = { ":block/uid": "regA00001", ":block/string": "{{[[plexus-region]]: k=box d=drawing01 b=0,0,40,40}} weld", ":block/children": [
    { ":block/uid": "kid000001", ":block/string": "see [[Line 2]]", ":block/order": 0, ":block/children": [{ ":block/uid": "kid000002", ":block/string": "#deep", ":block/order": 0 }] },
  ] };
  const api = { data: { pull: (pattern, lookup) => (lookup[1] === "regA00001" ? tree : null), q: () => [] } };
  const host = { allRegionBlocks: () => rows, blockInfo: (u) => ({ pageUid: `page-${u}` }), openPageUid: async () => "pageONE00" };
  const scan = createGalleryData({ host, api }).scan();
  assert.deepEqual([...scan.refsOf("regA00001")].sort(), ["deep", "line 2"]);
  assert.equal(scan.refsOf("regZ00000").size, 0);
  assert.equal(scan.pageOf(D1), `page-${D1}`);
  assert.equal(scan.rows().length, rows.length);
  assert.deepEqual(scan.attrsOf({ kind: "self", uid: "regA00001" }), []);
});

// ---- the renderer, with a small fake DOM ----

class El {
  constructor(tag) {
    this.tag = tag;
    this.attrs = {};
    this.classes = new Set();
    this.children = [];
    this.listeners = {};
    this.parentNode = null;
    this._text = "";
    this.removed = false;
    this.classList = { add: (c) => this.classes.add(c), remove: (c) => this.classes.delete(c), contains: (c) => this.classes.has(c) };
  }
  set className(v) { this.classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(" "); }
  set textContent(v) { this._text = String(v); if (v === "") this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n.top === true && !this.removed; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
  insertBefore(n, ref) { n.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, n); }
  get nextSibling() { const i = this.parentNode.children.indexOf(this); return this.parentNode.children[i + 1] ?? null; }
  remove() { this.removed = true; }
  closest() { return null; }
  find(cls) { const out = []; const walk = (n) => { if (n.classes.has(cls)) out.push(n); n.children.forEach(walk); }; walk(this); return out; }
}
const doc = { hidden: false, createElement: (tag) => new El(tag) };
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

function setup({ macro = "{{[[plexus-gallery]]: #finding}}", rowSet = rows, IO = undefined, now = () => 0, refreshMs = 10000 } = {}) {
  const top = new El("div");
  top.top = true;
  const btn = new El("button");
  top.append(btn);
  const state = { macro, rows: rowSet, scans: 0, opened: [], timers: [], listeners: [], crops: [] };
  const host = {
    blockUidFromNode: () => "gal000001",
    pullBlock: (uid) => (uid === "gal000001" ? { uid, string: state.macro } : (state.rows.find((r) => r.uid === uid) ?? null)),
    blockInfo: () => ({ pageTitle: "Plant 4" }),
  };
  const data = {
    scan: () => {
      state.scans += 1;
      return { rows: () => state.rows, refsOf: () => new Set(["finding"]), attrsOf: () => [], pageOf: () => "pg", timeOf: () => 0, herePage: async () => "pg" };
    },
  };
  const renderer = createRegionGalleryRenderer({
    host, doc, data,
    cropOf: async (uid) => { state.crops.push(uid); return { label: `label ${uid}`, url: `blob:${uid}`, w: 10, h: 10 }; },
    onOpen: (uid, e) => state.opened.push([uid, !!e?.shiftKey]),
    subscribeChange: (fn) => { state.listeners.push(fn); return () => { state.listeners.length = 0; }; },
    refreshMs, now,
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; state.timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    IntersectionObserverImpl: IO,
  });
  return { renderer, btn, top, state };
}
const rootOf = (top) => top.children[1];

test("renderer: a tile per match, header count, lazy crop fills label and drawing title", async () => {
  const { renderer, btn, top } = setup();
  renderer.claim(btn);
  await flush();
  assert.ok(btn.classes.has("plexus-hidden"));
  const root = rootOf(top);
  assert.ok(root.classes.has("plexus-region-gallery"));
  assert.equal(root.find("plexus-gallery-header")[0].textContent, "4 regions");
  const tiles = root.find("plexus-gallery-tile");
  assert.equal(tiles.length, 4);
  const first = tiles[0];
  assert.match(first.find("plexus-gallery-label")[0].textContent, /^label reg/);
  assert.equal(first.find("plexus-gallery-page")[0].textContent, "Plant 4");
  assert.match(first.find("plexus-crop")[0].src, /^blob:reg/);
  renderer.dispose();
});

test("renderer: a capped gallery says how many it shows", async () => {
  const { renderer, btn, top } = setup({ macro: "{{[[plexus-gallery]]: #finding limit=2}}" });
  renderer.claim(btn);
  await flush();
  const root = rootOf(top);
  assert.equal(root.find("plexus-gallery-header")[0].textContent, "4 regions, showing first 2");
  assert.equal(root.find("plexus-gallery-tile").length, 2);
  renderer.dispose();
});

test("renderer: a filter error is one quiet line and reads nothing", async () => {
  const { renderer, btn, top, state } = setup({ macro: "{{[[plexus-gallery]]: #finding limit=0}}" });
  renderer.claim(btn);
  await flush();
  const root = rootOf(top);
  assert.match(root.find("plexus-gallery-quiet")[0].textContent, /Limit must be/);
  assert.equal(root.find("plexus-gallery-tile").length, 0);
  assert.equal(state.scans, 0);
  renderer.dispose();
});

test("renderer: clicking or pressing Enter on a tile opens that region, shift passes through", async () => {
  const { renderer, btn, top, state } = setup();
  renderer.claim(btn);
  await flush();
  const tile = rootOf(top).find("plexus-gallery-tile")[0];
  const uid = tile.getAttribute("data-uid");
  let stopped = 0;
  tile.listeners.click[0]({ stopPropagation: () => { stopped += 1; }, preventDefault() {} });
  tile.listeners.keydown[0]({ key: "Enter", shiftKey: true, stopPropagation() {}, preventDefault() {} });
  tile.listeners.keydown[0]({ key: "a", stopPropagation() {}, preventDefault() {} });
  assert.deepEqual(state.opened, [[uid, false], [uid, true]]);
  assert.equal(stopped, 1);
  renderer.dispose();
});

test("renderer: off screen it never queries; on screen it queries once and polls on a timer", async () => {
  let observer;
  class IO {
    constructor(cb) { this.cb = cb; this.targets = []; observer ||= this; }
    observe(t) { this.targets.push(t); }
    unobserve() {}
    disconnect() {}
  }
  const { renderer, btn, top, state } = setup({ IO });
  renderer.claim(btn);
  await flush();
  assert.equal(state.scans, 0);
  assert.equal(state.timers.length, 0);
  const root = rootOf(top);
  observer.cb([{ target: root, isIntersecting: true }]);
  await flush();
  assert.equal(state.scans, 1);
  assert.ok(state.timers.some((t) => t.ms === 10000));
  observer.cb([{ target: root, isIntersecting: false }]);
  assert.ok(state.timers.every((t) => t.cleared));
  state.listeners[0]({ kind: "region" });
  await flush();
  assert.equal(state.scans, 1);
  renderer.dispose();
});

test("renderer: a region change re-queries at most every refreshMs and repaints only when the set changed", async () => {
  let clock = 1000;
  const { renderer, btn, top, state } = setup({ now: () => clock });
  renderer.claim(btn);
  await flush();
  assert.equal(state.scans, 1);
  const before = rootOf(top).find("plexus-gallery-grid")[0];
  clock = 2000;
  state.listeners[0]({ kind: "region" });
  await flush();
  assert.equal(state.scans, 1);
  const waiting = state.timers.filter((t) => !t.cleared && t.ms === 9000);
  assert.equal(waiting.length, 1);
  state.listeners[0]({ kind: "region" });
  assert.equal(state.timers.filter((t) => t.ms === 9000).length, 1);
  state.listeners[0]({ kind: "other" });
  clock = 11000;
  waiting[0].fn();
  await flush();
  assert.equal(state.scans, 2);
  assert.equal(rootOf(top).find("plexus-gallery-grid")[0], before);
  state.rows = rows.slice(0, 1);
  clock = 22000;
  state.listeners[0]({ kind: "region" });
  await flush();
  assert.equal(state.scans, 3);
  assert.equal(rootOf(top).find("plexus-gallery-header")[0].textContent, "1 region");
  renderer.dispose();
});

test("renderer: dispose restores the macro button and stops listening", async () => {
  const { renderer, btn, top, state } = setup();
  renderer.claim(btn);
  await flush();
  renderer.dispose();
  assert.ok(!btn.classes.has("plexus-hidden"));
  assert.equal(btn.getAttribute("data-plexus-gallery"), null);
  assert.equal(rootOf(top).isConnected, false);
  assert.equal(state.listeners.length, 0);
});

test("renderer: a block that is not a gallery macro is left alone", async () => {
  const { renderer, btn, state } = setup({ macro: "hello" });
  renderer.claim(btn);
  await flush();
  assert.equal(btn.getAttribute("data-plexus-gallery"), null);
  assert.equal(state.scans, 0);
  renderer.dispose();
});

// ---- discovery, crop, command ----

test("discovery: gallery macro buttons are found on added nodes and on scanExisting", () => {
  const cls = "rm-xparser-default-plexus-gallery";
  const node = (classes) => ({ nodeType: 1, classList: { contains: (c) => classes.includes(c) }, getElementsByClassName: () => [], closest: () => null });
  const btn = node([cls]);
  assert.deepEqual(classifyGalleryButtons(btn), [btn]);
  assert.deepEqual(classifyGalleryButtons(node([])), []);
  let callback;
  class FakeMO { constructor(cb) { callback = cb; } observe() {} disconnect() {} }
  const seen = [];
  const root = { querySelectorAll: (sel) => (sel === `.${cls}` ? [btn] : []) };
  const discovery = createDiscovery({ root, onGalleryButton: (b) => seen.push(b), MutationObserverImpl: FakeMO });
  callback([{ addedNodes: [btn], removedNodes: [] }]);
  discovery.scanExisting();
  assert.deepEqual(seen, [btn, btn]);
});

test("regionref.cropOf: the region ref's own cache path gives url, size and label; a missing region says so", async () => {
  const regionString = serializeRegion({ kind: "area", drawingUid: "drw000001", ids: ["rect-a"], pad: 10, caption: "Cap" });
  const els = [{ id: "rect-a", type: "rectangle", x: 100, y: 100, width: 220, height: 140, angle: 0, isDeleted: false }];
  const cache = { peek: (key) => (key.endsWith("|svg") ? { url: "blob:svg", w: 22, h: 14 } : null), get: async () => null, put: async () => {}, delete: async () => {} };
  const blocks = { reg000001: { uid: "reg000001", string: regionString } };
  const host = { blockUidFromNode: () => "reg000001", pullBlock: (u) => blocks[u] ?? null, drawing: () => ({ uid: "drw000001", elements: els, hash: "abcd1234" }) };
  const r = createRegionRefRenderer({ host, cache, cold: { renderDrawing: async () => null }, getSettings: () => ({ figureHeight: 360 }), onOpen() {}, doc: { createElement: (t) => new El(t) } });
  const got = await r.cropOf("reg000001");
  assert.equal(got.url, "blob:svg");
  assert.equal(got.w, 22);
  assert.equal(got.label, "Cap");
  const gone = await r.cropOf("missing001");
  assert.equal(gone.error, "Region not found");
});

test("the Insert region gallery command is in the core list, interactive, with a hint", () => {
  const source = readFileSync(new URL("../src/extension.js", import.meta.url), "utf8");
  const start = source.indexOf("const coreCommands = [");
  const block = source.slice(start, source.indexOf("const packEnv = createPackEnv(", start));
  const row = block.split("\n").find((line) => line.includes('id: "insertGallery"'));
  assert.ok(row, "row found");
  assert.match(row, /group: "Regions"/);
  assert.match(row, /interactive: true/);
  assert.match(row, /label: "Insert region gallery/);
  assert.match(row, /hint: "[^"]+"/);
  assert.match(source, /onGalleryButton: \(btn\) => regionGallery\.claim\(btn\)/);
});

test("region gallery tiles size to their content, not to the drawing finder's 160x90 tile", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../src/extension.css", import.meta.url), "utf8");
  const rule = /\.plexus-region-gallery \.plexus-gallery-tile \{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(rule, /height:\s*auto/);
  assert.match(rule, /width:\s*auto/);
  const label = /\.plexus-region-gallery \.plexus-gallery-label \{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(label, /flex:\s*0 0 auto/);
});
