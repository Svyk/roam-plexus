import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  SKETCH_LOG_BUTTON_CLASS,
  SKETCH_LOG_QUERY,
  SKETCH_LOG_STRING,
  buildSketchLogQuery,
  dayWindow,
  formatChangeSummary,
  formatDailyTitle,
  isSketchLogMacro,
  mapSketchLogRows,
  parseDailyTitle,
  resolveSketchDate,
  sketchLogHeader,
} from "../src/model/sketch-log.js";
import { createSketchLogData } from "../src/host/sketch-log-data.js";
import { createSketchLogRenderer } from "../src/view/sketch-log.js";
import { createRegionDeck, deckCounter, deckFitSize, deckKeyAction, prefillPageFilter } from "../src/view/region-deck.js";
import { createRegionGalleryRenderer } from "../src/view/region-gallery.js";
import { matchRegions, parseGalleryFilter } from "../src/model/region-gallery.js";
import { classifySketchLogButtons, createDiscovery } from "../src/view/discover.js";
import { COMMAND_ICONS } from "../src/model/command-icons.js";

// Minimal DOM double matching test/u054-gallery.test.js.
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.classes = new Set();
    this._text = "";
    this.style = {};
    this.parentNode = null;
    this.removed = false;
    this.open = false;
    this.hidden = false;
    this.focused = false;
    this.rect = { left: 0, width: 1000 };
    this.classList = {
      add: (...c) => c.forEach((x) => this.classes.add(x)),
      remove: (...c) => c.forEach((x) => this.classes.delete(x)),
      contains: (c) => this.classes.has(c),
    };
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
  removeEventListener(t, fn) { if (this.listeners[t]) this.listeners[t] = this.listeners[t].filter((f) => f !== fn); }
  dispatch(t, e = {}) { for (const fn of [...(this.listeners[t] ?? [])]) fn(e); }
  append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
  insertBefore(n, ref) { n.parentNode = this; const i = ref ? this.children.indexOf(ref) : -1; this.children.splice(i < 0 ? this.children.length : i, 0, n); }
  get nextSibling() { const i = this.parentNode.children.indexOf(this); return this.parentNode.children[i + 1] ?? null; }
  remove() { this.removed = true; if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); }
  closest() { return null; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() { this.focused = true; }
  getBoundingClientRect() { return this.rect; }
  find(cls) { const out = []; const walk = (n) => { if (n.classes.has(cls)) out.push(n); n.children.forEach(walk); }; walk(this); return out; }
}

const makeDoc = () => {
  const body = new El("body");
  body.top = true;
  return { hidden: false, body, defaultView: { innerWidth: 1000 }, createElement: (tag) => new El(tag) };
};
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

// ---- B6: macro, date parsing, day window, query building ----

test("isSketchLogMacro: recognizes {{[[plexus-sketch-log]]}} and rejects other blocks", () => {
  assert.equal(SKETCH_LOG_STRING, "{{[[plexus-sketch-log]]}}");
  assert.equal(isSketchLogMacro("{{[[plexus-sketch-log]]}}"), true);
  assert.equal(isSketchLogMacro("  {{ [[plexus-sketch-log]] }}  "), true);
  assert.equal(isSketchLogMacro("{{[[plexus-gallery]]: #finding}}"), false);
  assert.equal(isSketchLogMacro("plain text"), false);
  assert.equal(isSketchLogMacro(null), false);
});

test("parseDailyTitle & formatDailyTitle: handles Roam ordinal daily titles and rejects invalid dates", () => {
  const d1 = parseDailyTitle("April 21st, 2026");
  assert.ok(d1 instanceof Date);
  assert.equal(d1.getFullYear(), 2026);
  assert.equal(d1.getMonth(), 3);
  assert.equal(d1.getDate(), 21);
  assert.equal(formatDailyTitle(d1), "April 21st, 2026");
  assert.equal(formatDailyTitle(new Date(2026, 0, 1)), "January 1st, 2026");
  assert.equal(formatDailyTitle(new Date(2026, 4, 2)), "May 2nd, 2026");
  assert.equal(formatDailyTitle(new Date(2026, 5, 3)), "June 3rd, 2026");
  assert.equal(formatDailyTitle(new Date(2026, 10, 11)), "November 11th, 2026");
  assert.equal(parseDailyTitle("Plant 4"), null);
  assert.equal(parseDailyTitle("February 31st, 2026"), null);
});

test("resolveSketchDate: uses daily page date on a daily note and today elsewhere", () => {
  const fakeToday = new Date(2026, 11, 12, 14, 30, 0);
  const daily = resolveSketchDate({ pageTitle: "April 21st, 2026", now: () => fakeToday });
  assert.equal(daily.isDailyPage, true);
  assert.equal(daily.label, "April 21st, 2026");
  assert.equal(daily.date.getFullYear(), 2026);
  assert.equal(daily.date.getMonth(), 3);
  assert.equal(daily.date.getDate(), 21);

  const regular = resolveSketchDate({ pageTitle: "Plant 4", now: () => fakeToday });
  assert.equal(regular.isDailyPage, false);
  assert.equal(regular.label, "December 12th, 2026");
  assert.equal(regular.date.getFullYear(), 2026);
  assert.equal(regular.date.getMonth(), 11);
  assert.equal(regular.date.getDate(), 12);
});

test("dayWindow & buildSketchLogQuery: builds one batched datalog query over [start, end)", () => {
  const date = new Date(2026, 3, 21, 15, 45, 12);
  const win = dayWindow(date);
  assert.equal(win.start, new Date(2026, 3, 21, 0, 0, 0, 0).getTime());
  assert.equal(win.end, new Date(2026, 3, 22, 0, 0, 0, 0).getTime());
  assert.ok(win.end > win.start);

  const built = buildSketchLogQuery(date);
  assert.equal(built.query, SKETCH_LOG_QUERY);
  assert.deepEqual(built.args, [win.start, win.end]);
  assert.match(built.query, /:in \$ \?start \?end/);
  assert.match(built.query, /\[\?x :edit\/time \?t\]/);
  assert.match(built.query, /\[\(>= \?t \?start\)\]/);
  assert.match(built.query, /\[\(< \?t \?end\)\]/);
  assert.match(built.query, /\{\{\[\[plexus-regions\]\]\}\}/);
  assert.match(built.query, /\{\{\[\[plexus-cards\]\]\}\}/);
  assert.match(built.query, /"Notes"/);
  assert.match(built.query, /\{\{\[\[excalidraw\]\]\}\}/);
  assert.equal(buildSketchLogQuery("not-a-date"), null);
});

// ---- B6: tile data mapping & host reader ----

test("formatChangeSummary & mapSketchLogRows: groups edits, dedupes child uids, sorts newest first", () => {
  assert.equal(formatChangeSummary({ regions: 3, backs: 2 }), "3 regions, 2 backs changed");
  assert.equal(formatChangeSummary({ regions: 1, backs: 0 }), "1 region changed");
  assert.equal(formatChangeSummary({ regions: 0, backs: 1 }), "1 back changed");
  assert.equal(formatChangeSummary({ regions: 0, backs: 0, notesChanged: true }), "notes changed");
  assert.equal(formatChangeSummary({ regions: 2, backs: 0, notesChanged: true }), "2 regions, notes changed");
  assert.equal(formatChangeSummary({ regions: 0, backs: 0, notesChanged: false }), "");

  const rows = [
    ["drw000001", "Plant 4", 1000, "drawing", "drw000001"],
    ["drw000001", "Plant 4", 1500, "region", "reg000001"],
    ["drw000001", "Plant 4", 1600, "region", "reg000001"], // duplicate edit to same region
    ["drw000001", "Plant 4", 1700, "region", "reg000002"],
    ["drw000001", "Plant 4", 1800, "region", "reg000003"],
    ["drw000001", "Plant 4", 1900, "back", "bak000001"],
    ["drw000001", "Plant 4", 2000, "back", "bak000002"],
    ["drw000002", "April 21st, 2026", 3000, "drawing", "drw000002"],
    ["drw000003", "Line 2", 2500, "notes", "not000001"],
  ];
  const names = { drw000001: "Pump layout" };
  const tiles = mapSketchLogRows(rows, { nameOf: (u) => names[u] ?? "" });
  assert.deepEqual(tiles.map((t) => t.uid), ["drw000002", "drw000003", "drw000001"]);

  assert.equal(tiles[0].title, "April 21st, 2026");
  assert.equal(tiles[0].page, "April 21st, 2026");
  assert.equal(tiles[0].summary, "");

  assert.equal(tiles[1].title, "Line 2");
  assert.equal(tiles[1].summary, "notes changed");

  assert.equal(tiles[2].title, "Pump layout");
  assert.equal(tiles[2].page, "Plant 4");
  assert.equal(tiles[2].regions, 3);
  assert.equal(tiles[2].backs, 2);
  assert.equal(tiles[2].summary, "3 regions, 2 backs changed");
  assert.equal(tiles[2].editTime, 2000);

  assert.equal(sketchLogHeader("April 21st, 2026", tiles.length), "Sketches on April 21st, 2026 (3)");
  assert.equal(sketchLogHeader("April 21st, 2026", 0), "Sketches on April 21st, 2026 (0)");
});

test("createSketchLogData: runs exactly one batched datalog query for the block's day window", () => {
  const queries = [];
  const api = {
    data: {
      q(query, ...args) {
        queries.push({ query, args });
        return [["drw000001", "April 21st, 2026", 12345, "region", "reg000001"]];
      },
    },
    util: {
      pageTitleToDate: (t) => parseDailyTitle(t),
      dateToPageTitle: (d) => formatDailyTitle(d),
    },
  };
  const host = {
    blockInfo: () => ({ pageTitle: "April 21st, 2026" }),
    pullBlock: (uid) => (uid === "drw000001" ? { uid, children: [{ uid: "nm1", string: "Name:: Flow sketch" }] } : null),
  };
  const reader = createSketchLogData({ host, api, now: () => new Date(2026, 11, 12) });
  const res = reader.read("log000001");
  assert.equal(queries.length, 1);
  assert.equal(queries[0].query, SKETCH_LOG_QUERY);
  const expectedWin = dayWindow(new Date(2026, 3, 21));
  assert.deepEqual(queries[0].args, [expectedWin.start, expectedWin.end]);
  assert.equal(res.dateLabel, "April 21st, 2026");
  assert.equal(res.isDailyPage, true);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].title, "Flow sketch");
  assert.equal(res.items[0].summary, "1 region changed");
});

// ---- B6: renderer & discovery ----

test("sketch log renderer: lazy on IntersectionObserver, shows header/tiles/summary, click & Shift-click open drawing", async () => {
  const doc = makeDoc();
  const top = new El("div");
  top.top = true;
  const btn = new El("button");
  top.append(btn);
  let rootIO = null;
  class FakeIO {
    constructor(cb) { this.cb = cb; this.targets = []; if (!rootIO) rootIO = this; }
    observe(t) { this.targets.push(t); if (this !== rootIO) this.cb([{ target: t, isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  }
  let reads = 0;
  let revoked = 0;
  const opened = [];
  const timers = [];
  const host = {
    blockUidFromNode: () => "log000001",
    pullBlock: () => ({ uid: "log000001", string: "{{[[plexus-sketch-log]]}}" }),
  };
  const data = {
    read: () => {
      reads += 1;
      return {
        dateLabel: "April 21st, 2026",
        items: [
          { uid: "drw000002", title: "Pump layout", page: "Plant 4", editTime: 2000, summary: "3 regions, 2 backs changed" },
          { uid: "drw000001", title: "Daily sketch", page: "April 21st, 2026", editTime: 1000, summary: "" },
        ],
      };
    },
  };
  const renderer = createSketchLogRenderer({
    host, doc, data,
    thumbOf: async (uid) => ({ url: `blob:${uid}`, revoke: () => { revoked += 1; } }),
    onOpen: (uid, e) => opened.push([uid, !!e?.shiftKey]),
    setTimer: (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    IntersectionObserverImpl: FakeIO,
  });

  renderer.claim(btn);
  await flush();
  assert.equal(reads, 0, "off-screen macro does not query");
  const root = top.children[1];
  assert.ok(root.classes.has("plexus-sketch-log"));

  rootIO.cb([{ target: root, isIntersecting: true }]);
  await flush();
  assert.equal(reads, 1);
  assert.equal(root.find("plexus-gallery-header")[0].textContent, "Sketches on April 21st, 2026 (2)");
  const tiles = root.find("plexus-gallery-tile");
  assert.equal(tiles.length, 2);
  assert.equal(tiles[0].find("plexus-gallery-label")[0].textContent, "Pump layout");
  assert.equal(tiles[0].find("plexus-gallery-page")[0].textContent, "Plant 4");
  assert.equal(tiles[0].find("plexus-sketch-log-summary")[0].textContent, "3 regions, 2 backs changed");
  assert.equal(tiles[0].find("plexus-crop")[0].src, "blob:drw000002");
  assert.equal(tiles[1].find("plexus-sketch-log-summary").length, 0);

  tiles[0].dispatch("click", { stopPropagation() {}, preventDefault() {}, shiftKey: false });
  tiles[1].dispatch("click", { stopPropagation() {}, preventDefault() {}, shiftKey: true });
  assert.deepEqual(opened, [["drw000002", false], ["drw000001", true]]);

  renderer.dispose();
  assert.equal(revoked, 2, "object URLs revoked on dispose");
  assert.equal(btn.getAttribute("data-plexus-sketch-log"), null);
});

test("discovery: finds plexus-sketch-log macro buttons on added nodes and scanExisting", () => {
  const node = (classes) => ({ nodeType: 1, classList: { contains: (c) => classes.includes(c) }, getElementsByClassName: () => [], closest: () => null });
  const btn = node([SKETCH_LOG_BUTTON_CLASS]);
  assert.deepEqual(classifySketchLogButtons(btn), [btn]);
  assert.deepEqual(classifySketchLogButtons(node([])), []);
  let callback;
  class FakeMO { constructor(cb) { callback = cb; } observe() {} disconnect() {} }
  const seen = [];
  const root = { querySelectorAll: (sel) => (sel === `.${SKETCH_LOG_BUTTON_CLASS}` ? [btn] : []) };
  const discovery = createDiscovery({ root, onSketchLogButton: (b) => seen.push(b), MutationObserverImpl: FakeMO });
  callback([{ addedNodes: [btn], removedNodes: [] }]);
  discovery.scanExisting();
  assert.deepEqual(seen, [btn, btn]);
});

// ---- B11: deck counter, prefill, key stepping & overlay ----

test("deckCounter, prefillPageFilter & deckKeyAction: full keyboard controls and bounds", () => {
  assert.equal(deckCounter(0, 12), "1 / 12");
  assert.equal(deckCounter(2, 12), "3 / 12");
  assert.equal(deckCounter(99, 12), "12 / 12");
  assert.equal(deckCounter(0, 0), "0 / 0");

  assert.equal(prefillPageFilter("Plant 4"), "[[Plant 4]]");
  assert.equal(prefillPageFilter("  "), "");
  assert.equal(prefillPageFilter(null), "");

  const state = { index: 2, total: 5 };
  assert.deepEqual(deckKeyAction({ key: "ArrowRight" }, state), { action: "step", to: 3 });
  assert.deepEqual(deckKeyAction({ key: " " }, state), { action: "step", to: 3 });
  assert.deepEqual(deckKeyAction({ key: "PageDown" }, state), { action: "step", to: 3 });
  assert.deepEqual(deckKeyAction({ key: "ArrowLeft" }, state), { action: "step", to: 1 });
  assert.deepEqual(deckKeyAction({ key: "PageUp" }, state), { action: "step", to: 1 });
  assert.deepEqual(deckKeyAction({ key: "Home" }, state), { action: "step", to: 0 });
  assert.deepEqual(deckKeyAction({ key: "End" }, state), { action: "step", to: 4 });
  assert.deepEqual(deckKeyAction({ key: "Escape" }, state), { action: "close" });
  assert.deepEqual(deckKeyAction({ key: "o" }, state), { action: "open" });
  assert.deepEqual(deckKeyAction({ key: "O" }, state), { action: "open" });
  assert.equal(deckKeyAction({ key: "o", ctrlKey: true }, state), null);
  assert.equal(deckKeyAction({ key: " ", target: { tagName: "BUTTON" } }, state), null);
  assert.deepEqual(deckKeyAction({ key: "ArrowLeft" }, { index: 0, total: 5 }), { action: "step", to: 0 });
  assert.deepEqual(deckKeyAction({ key: "ArrowRight" }, { index: 4, total: 5 }), { action: "step", to: 4 });
});

test("createRegionDeck: renders crop, title, counter, steps via keys and click, O opens region, Esc exits", async () => {
  const doc = makeDoc();
  const loaded = [];
  const opened = [];
  const deck = createRegionDeck({
    doc,
    cropOf: async (uid) => {
      loaded.push(uid);
      return { label: `Region ${uid}`, url: `blob:${uid}`, w: 800, h: 600 };
    },
    onOpen: (uid) => opened.push(uid),
  });

  const handle = deck.open({ uids: ["reg000001", "reg000002", "reg000003"] });
  assert.ok(handle);
  assert.equal(deck.isOpen(), true);
  await flush();

  const dialog = handle.dialog;
  assert.equal(dialog.open, true);
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "1 / 3");
  assert.equal(dialog.find("plexus-deck-title")[0].textContent, "Region reg000001");
  assert.equal(dialog.find("plexus-deck-slide")[0].src, "blob:reg000001");
  // Lazy: loads current and prefetches next, not the whole deck.
  assert.deepEqual(loaded, ["reg000001", "reg000002"]);

  // Step via ArrowRight, Space, PageDown, PageUp, End, Home, and right/left clicks.
  dialog.dispatch("keydown", { key: "ArrowRight", preventDefault() {}, stopPropagation() {} });
  await flush();
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "2 / 3");
  assert.equal(dialog.find("plexus-deck-title")[0].textContent, "Region reg000002");

  dialog.dispatch("keydown", { key: " ", preventDefault() {}, stopPropagation() {} });
  await flush();
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "3 / 3");
  assert.equal(dialog.find("plexus-deck-slide")[0].src, "blob:reg000003");

  dialog.dispatch("keydown", { key: "PageUp", preventDefault() {}, stopPropagation() {} });
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "2 / 3");

  dialog.dispatch("keydown", { key: "PageDown", preventDefault() {}, stopPropagation() {} });
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "3 / 3");

  dialog.dispatch("keydown", { key: "Home", preventDefault() {}, stopPropagation() {} });
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "1 / 3");

  dialog.dispatch("keydown", { key: "End", preventDefault() {}, stopPropagation() {} });
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "3 / 3");

  dialog.dispatch("keydown", { key: "Home", preventDefault() {}, stopPropagation() {} });
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "1 / 3");

  // Click right half -> forward; click left half -> backward.
  dialog.dispatch("click", { target: dialog, clientX: 800, stopPropagation() {} });
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "2 / 3");
  dialog.dispatch("click", { target: dialog, clientX: 100, stopPropagation() {} });
  assert.equal(dialog.find("plexus-deck-counter")[0].textContent, "1 / 3");

  // Press O -> closes deck and opens current region.
  dialog.dispatch("keydown", { key: "ArrowRight", preventDefault() {}, stopPropagation() {} });
  dialog.dispatch("keydown", { key: "o", preventDefault() {}, stopPropagation() {} });
  assert.equal(deck.isOpen(), false);
  assert.deepEqual(opened, ["reg000002"]);

  // Reopen and press Esc -> exits cleanly without opening a region.
  const handle2 = deck.open({ uids: ["reg000001", "reg000002"] });
  assert.equal(deck.isOpen(), true);
  handle2.dialog.dispatch("keydown", { key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(deck.isOpen(), false);
  assert.equal(opened.length, 1);
});

// ---- B11: filter reuse & gallery header Present button ----

test("B11 filter reuse & gallery header Present button: gallery filter syntax feeds deck with same order and limit", async () => {
  const rows = [
    { uid: "regA00001", string: "{{[[plexus-region]]: k=box d=drawing02 b=0,0,40,40}} A" },
    { uid: "regB00001", string: "{{[[plexus-region]]: k=box d=drawing01 b=0,0,40,40}} B" },
    { uid: "regC00001", string: "{{[[plexus-region]]: k=box d=drawing01 b=0,0,40,40}} C" },
  ];
  const filterText = "#finding sort=drawing limit=2";
  const parsed = parseGalleryFilter(filterText);
  assert.deepEqual(parsed, { kind: "page", title: "finding", limit: 2, sort: "drawing" });
  const matched = matchRegions(rows, parsed, { refsOf: () => new Set(["finding"]) });
  assert.deepEqual(matched, { uids: ["regB00001", "regC00001"], total: 3 });

  const doc = makeDoc();
  const top = new El("div");
  top.top = true;
  const btn = new El("button");
  top.append(btn);
  const presented = [];
  const host = {
    blockUidFromNode: () => "gal000001",
    pullBlock: (uid) => (uid === "gal000001" ? { uid, string: `{{[[plexus-gallery]]: ${filterText}}}` } : (rows.find((r) => r.uid === uid) ?? null)),
    blockInfo: () => ({ pageTitle: "Plant 4" }),
  };
  const data = {
    scan: () => ({ rows: () => rows, refsOf: () => new Set(["finding"]), attrsOf: () => [], pageOf: () => "pg", timeOf: () => 0, herePage: async () => "pg" }),
  };
  const renderer = createRegionGalleryRenderer({
    host, doc, data,
    cropOf: async (uid) => ({ label: uid, url: `blob:${uid}`, w: 10, h: 10 }),
    onOpen() {},
    onPresent: (uids, meta) => presented.push({ uids, meta }),
    IntersectionObserverImpl: undefined,
  });
  renderer.claim(btn);
  await flush();

  const root = top.children[1];
  const presentBtn = root.find("plexus-gallery-present")[0];
  assert.ok(presentBtn, "Present button rendered in gallery header");
  assert.equal(presentBtn.textContent, "Present");
  presentBtn.dispatch("click", { stopPropagation() {}, preventDefault() {} });
  assert.deepEqual(presented, [{ uids: ["regB00001", "regC00001"], meta: { filterText } }]);
  renderer.dispose();
});

// ---- wiring & commands ----

test("core commands & icons: Insert sketch log and Present regions… are registered and wired", () => {
  const source = readFileSync(new URL("../src/extension.js", import.meta.url), "utf8");
  const start = source.indexOf("const coreCommands = [");
  const block = source.slice(start, source.indexOf("const packEnv = createPackEnv(", start));

  const logRow = block.split("\n").find((line) => line.includes('id: "insertSketchLog"'));
  assert.ok(logRow, "insertSketchLog command present");
  assert.match(logRow, /group: "Drawing"/);
  assert.match(logRow, /label: "Insert sketch log"/);
  assert.match(logRow, /hint: "[^"]+"/);

  const deckRow = block.split("\n").find((line) => line.includes('id: "presentRegions"'));
  assert.ok(deckRow, "presentRegions command present");
  assert.match(deckRow, /group: "Present"/);
  assert.match(deckRow, /interactive: true/);
  assert.match(deckRow, /label: "Present regions/);
  assert.match(deckRow, /hint: "[^"]+"/);

  assert.match(source, /onSketchLogButton: \(btn\) => sketchLog\.claim\(btn\)/);
  assert.ok(COMMAND_ICONS.insertSketchLog);
  assert.ok(COMMAND_ICONS.presentRegions);
});

// ---- deck scale cap ----

test("deckFitSize: tiny crops cap at 3x natural, large crops fit the stage", () => {
  assert.deepEqual(deckFitSize(84, 65, 1095, 701), { width: 252, height: 195, capped: true });
  assert.deepEqual(deckFitSize(2000, 1000, 1095, 701), { width: 1095, height: 547.5, capped: false });
  assert.equal(deckFitSize(0, 10, 100, 100), null);
});

test("createRegionDeck: small crop is sized at 3x, large one left to CSS fit, resize re-applies and closes cleanly", async () => {
  const doc = makeDoc();
  const listeners = {};
  doc.defaultView = {
    innerWidth: 1095,
    innerHeight: 701,
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    removeEventListener: (t, fn) => { listeners[t] = (listeners[t] ?? []).filter((f) => f !== fn); },
  };
  const sizes = { small: [84, 65], big: [2000, 1000] };
  const deck = createRegionDeck({
    doc,
    cropOf: async (uid) => ({ label: uid, url: `blob:${uid}`, w: sizes[uid][0], h: sizes[uid][1] }),
  });
  const handle = deck.open({ uids: ["small", "big"] });
  await flush();
  const img = handle.dialog.find("plexus-deck-slide")[0];
  assert.equal(img.style.width, "252px");
  assert.equal(img.style.height, "195px");
  assert.equal(img.style.margin, "auto");

  doc.defaultView.innerWidth = 600;
  doc.defaultView.innerHeight = 300;
  listeners.resize.forEach((fn) => fn());
  assert.equal(img.style.width, "252px");
  doc.defaultView.innerWidth = 200;
  doc.defaultView.innerHeight = 100;
  listeners.resize.forEach((fn) => fn());
  assert.equal(img.style.width, "", "fits the stage again, no inline size");

  doc.defaultView.innerWidth = 1095;
  doc.defaultView.innerHeight = 701;
  handle.go(1);
  await flush();
  assert.equal(img.style.width, "");
  assert.equal(listeners.resize.length, 1);
  handle.close();
  assert.equal(listeners.resize.length, 0);
});
