import assert from "node:assert/strict";
import test from "node:test";

import { budget } from "./helpers-bench.js";
import { createLinkSuggest, installSuggestAutoAttach } from "../src/view/link-suggest.js";
import { createDrillData, createDrillSession } from "../src/view/suggest-drill.js";
import { DRAWING_ROWS_QUERY, USES_OF_Q } from "../src/model/suggest-drill.js";
import { parseRegion } from "../src/model/region.js";

class Target {
  constructor() { this.listeners = []; }
  addEventListener(type, fn, opts) { this.listeners.push({ type, fn, capture: opts === true || !!opts?.capture }); }
  removeEventListener(type, fn, opts) {
    const capture = opts === true || !!opts?.capture;
    this.listeners = this.listeners.filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
  }
  fire(type, init = {}) {
    const e = { type, target: this, defaultPrevented: false, stopped: false, ...init };
    e.preventDefault = () => { e.defaultPrevented = true; };
    e.stopImmediatePropagation = () => { e.stopped = true; };
    e.stopPropagation = () => {};
    for (const l of [...this.listeners]) {
      if (l.type !== type) continue;
      l.fn(e);
      if (e.stopped) break;
    }
    return e;
  }
}

class Node extends Target {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.style = {};
    this.className = "";
    this.attrs = {};
    this.textContent = "";
    this.parent = null;
  }
  get parentElement() { return this.parent; }
  append(...c) { this.children.push(...c); c.forEach((x) => { x.parent = this; }); }
  replaceChildren() { this.children = []; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  contains(n) { for (let x = n; x; x = x.parent) if (x === this) return true; return false; }
  getBoundingClientRect() { return { left: 100, top: 100, width: 200, height: 30, right: 300, bottom: 130 }; }
  get offsetWidth() { return 200; }
  get offsetHeight() { return 30; }
  querySelector(sel) { return [...this.querySelectorAll(sel)][0] ?? null; }
  querySelectorAll(sel) {
    const want = sel.replace(/^\./, "");
    return [...walk(this)].filter((n) => n !== this && String(n.className).split(/\s+/).includes(want));
  }
}

function* walk(n) { yield n; for (const c of n.children) yield* walk(c); }

class Field extends Node {
  set value(v) { this._v = v; }
  get value() { return this._v; }
}

function makeInput(value = "", caret = value.length, extra = {}) {
  const el = new Field("textarea");
  el._v = value;
  el.selectionStart = caret;
  el.selectionEnd = caret;
  el.isConnected = true;
  el.scrollLeft = 0;
  el.scrollTop = 0;
  el.setSelectionRange = (a, b = a) => { el.selectionStart = a; el.selectionEnd = b; };
  el.dispatchEvent = () => { el.fire("input", { isComposing: false }); return true; };
  Object.assign(el, extra);
  return el;
}

const REG_FRAME = "{{[[plexus-region]]: k=frame d=ddddddddd fr=f1 pad=10}} Intro slice";
const REG_AREA = "{{[[plexus-region]]: k=area d=ddddddddd ids=r1 pad=10}}";
const frame = (id, name, x) => ({ id, type: "frame", name, x, y: 0, width: 100, height: 80, version: 1, isDeleted: false });

function setup({ drawingUid = "ddddddddd", withFrames = true, native = false, extra = {} } = {}) {
  const view = new Target();
  view.innerHeight = 800;
  view.innerWidth = 1200;
  view.getComputedStyle = () => ({ fontSize: "20px", lineHeight: "normal", whiteSpace: "pre" });
  view.Event = class { constructor(type, init) { this.type = type; Object.assign(this, init); } };
  view.InputEvent = class extends view.Event {};
  view.URL = { createObjectURL: () => "blob:thumb", revokeObjectURL() {} };
  const body = new Node("body");
  const doc = new Target();
  Object.assign(doc, { defaultView: view, body, createElement: (t) => new Node(t), activeElement: null, querySelector: (sel) => body.querySelector(sel.replace(/:not\(.*\)$/, "")) });
  // The native selector skips plexus popups; the fake finds the first Roam-made list by its own marker class.
  doc.querySelector = () => [...walk(body)].find((n) => /rm-autocomplete__results\b/.test(n.className) && !/plexus-portal/.test(n.className)) ?? null;
  const timers = new Map();
  let id = 0;
  const setT = (fn, ms) => { timers.set(++id, { fn, ms }); return id; };
  const clearT = (i) => timers.delete(i);
  const tick = () => { for (const [i, t] of [...timers.entries()]) { timers.delete(i); t.fn(); } };
  const qCalls = [];
  const writes = [];
  const focus = [];
  const created = [];
  const regions = [
    { uid: "reg000001", string: REG_FRAME, region: parseRegion(REG_FRAME) },
    { uid: "reg000002", string: REG_AREA, region: parseRegion(REG_AREA) },
  ];
  const elements = withFrames ? [frame("f1", "Intro", 0), frame("f2", "Zed", 300)] : [];
  const hostMock = {
    drawing: () => ({ elements }),
    regionsOf: () => regions,
    pullBlock: () => ({ editTime: 5 }),
    createRegion: async (uid, text) => { created.push([uid, text]); return "newreg001"; },
  };
  let clock = 1_700_000_000_000;
  const api = {
    data: {
      q: (query, ...args) => {
        qCalls.push([String(query), ...args]);
        if (query === DRAWING_ROWS_QUERY) return [["Map", drawingUid, "{{[[excalidraw]]}}"]];
        if (query === USES_OF_Q) return [["reg000001", 3], ["reg000002", 1]];
        return [];
      },
      async: {
        search: async (args) => {
          if (args["search-blocks"]) return [{ ":block/uid": drawingUid, ":block/string": "{{[[excalidraw]]}}" }, { ":block/uid": "plainblk1", ":block/string": "plain" }];
          return [{ ":block/uid": "pagepage1", ":node/title": "Map" }, { ":block/uid": "pagepage2", ":node/title": "Plain" }];
        },
      },
      pull: async () => ({ ":block/page": { ":node/title": "Map" } }),
      block: { update: async (arg) => { writes.push(arg); } },
    },
    ui: { setBlockFocusAndSelection: (arg) => { focus.push(arg); } },
  };
  const thumbs = [];
  const suggest = createLinkSuggest({
    doc, api, host: hostMock, setTimeout: setT, clearTimeout: clearT, now: () => new Date(clock),
    thumbnail: async (uid, opts) => { thumbs.push([uid, opts]); return uid === "reg000001" ? {} : null; },
    ...extra,
  });
  const roots = () => body.children.filter((c) => /plexus-suggest/.test(c.className) && !/plexus-drill\b/.test(c.className));
  const drills = () => body.children.filter((c) => /plexus-drill\b/.test(c.className));
  return { suggest, doc, view, body, timers, tick, roots, drills, qCalls, writes, focus, created, thumbs, api, advance: (ms) => { clock += ms; }, hostMock, setT, clearT };
}

const flush = () => new Promise((r) => setImmediate(r));
const typeText = (el, value, caret = value.length) => { el._v = value; el.selectionStart = caret; el.selectionEnd = caret; el.fire("input", { isComposing: false }); };
const key = (el, k, extra = {}) => el.fire("keydown", { key: k, ...extra });
const classes = (root, name) => [...walk(root)].filter((n) => String(n.className).split(/\s+/).includes(name));
const names = (root) => classes(root, "plexus-drill-name").map((n) => n.children.map((c) => c.textContent).join(""));
const open = async (s, el, text = "[[Map") => {
  typeText(el, text);
  s.tick();
  await flush();
};

test("a page that holds a drawing shows the hint, and Right arrow lists its frames and saved regions", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  const [root] = s.roots();
  const hints = classes(root, "plexus-drill-hint");
  assert.equal(hints.length, 1);
  const e = key(el, "ArrowRight");
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.roots().length, 0);
  const [drill] = s.drills();
  assert.ok(drill);
  assert.equal(drill.attrs.role, "listbox");
  assert.deepEqual(names(drill), ["Intro", "Zed", "Intro slice", "Area 2"]);
  assert.deepEqual(classes(drill, "plexus-drill-badge").map((n) => n.textContent), ["Frame", "Frame", "Frame", "Area"]);
  const rows = classes(drill, "plexus-drill-row");
  assert.equal(rows[0].attrs.role, "option");
  assert.equal(rows[0].attrs["aria-selected"], "true");
  assert.match(rows[0].attrs["aria-label"], /Intro, Frame, Used in 3 blocks/);
  assert.deepEqual(classes(drill, "plexus-drill-note").map((n) => n.textContent), ["Used in 3 blocks", "Used in 3 blocks", "Used in 1 block"]);
});

test("one uses query per drill, and a second drill inside ten seconds reads the cache", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  key(el, "ArrowRight");
  const first = s.qCalls.filter((c) => c[0] === USES_OF_Q);
  assert.equal(first.length, 1);
  assert.deepEqual(first[0][1], ["reg000001", "reg000002"]);
  key(el, "Backspace");
  assert.equal(s.drills().length, 0);
  await flush();
  s.tick();
  await flush();
  key(el, "ArrowRight");
  assert.equal(s.qCalls.filter((c) => c[0] === USES_OF_Q).length, 1);
  assert.equal(s.qCalls.filter((c) => c[0] === DRAWING_ROWS_QUERY).length, 1);
  s.advance(11_000);
  key(el, "Backspace");
  await flush();
  s.tick();
  await flush();
  key(el, "ArrowRight");
  assert.equal(s.qCalls.filter((c) => c[0] === USES_OF_Q).length, 2);
});

test("typing filters, Backspace and Left on an empty filter go back, Escape closes everything", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  key(el, "ArrowRight");
  typeText(el, "[[Map zed");
  assert.deepEqual(names(s.drills()[0]), ["Zed"]);
  typeText(el, "[[Map nothing");
  assert.match(classes(s.drills()[0], "plexus-drill-empty")[0].textContent, /No frames or regions match/);
  typeText(el, "[[Map");
  assert.equal(names(s.drills()[0]).length, 4);
  const back = key(el, "Backspace");
  assert.equal(back.defaultPrevented, true);
  assert.equal(el.value, "[[Map");
  assert.equal(s.drills().length, 0);
  s.tick();
  await flush();
  assert.equal(s.roots().length, 1);
  key(el, "ArrowRight");
  assert.equal(key(el, "ArrowLeft").defaultPrevented, true);
  assert.equal(s.drills().length, 0);
  s.tick();
  await flush();
  key(el, "ArrowRight");
  const esc = key(el, "Escape");
  assert.equal(esc.defaultPrevented, true);
  assert.equal(s.drills().length, 0);
  assert.equal(s.roots().length, 0);
});

test("Backspace with text in the filter is left to the field", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  key(el, "ArrowRight");
  typeText(el, "[[Map z");
  assert.equal(key(el, "Backspace").defaultPrevented, false);
  assert.equal(s.drills().length, 1);
});

test("Enter on a saved region inserts its block reference in place of the trigger", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el, "see [[Map]] now");
  typeText(el, "see [[Map]] now", 9);
  s.tick();
  await flush();
  key(el, "ArrowRight");
  key(el, "ArrowDown");
  key(el, "ArrowDown");
  key(el, "ArrowDown");
  key(el, "Enter");
  await flush();
  assert.equal(el.value, "see ((reg000002)) now");
  assert.equal(s.drills().length, 0);
  assert.equal(s.roots().length, 0);
});

test("a frame with a region block uses it, and a bare frame gets a Frame region first", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  key(el, "ArrowRight");
  key(el, "Enter");
  await flush();
  assert.equal(el.value, "((reg000001))");
  assert.deepEqual(s.created, []);

  const el2 = makeInput("");
  s.suggest.attach(el2);
  await open(s, el2);
  key(el2, "ArrowRight");
  key(el2, "ArrowDown");
  key(el2, "Enter");
  await flush();
  assert.deepEqual(s.created, [["ddddddddd", "{{[[plexus-region]]: k=frame d=ddddddddd fr=f2 pad=10}} Zed"]]);
  assert.equal(el2.value, "((newreg001))");
});

test("a failed region write leaves the list open and says so", async () => {
  const s = setup();
  s.hostMock.createRegion = async () => { throw new Error("locked"); };
  const warns = [];
  const keep = console.warn;
  console.warn = (...a) => warns.push(a.join(" "));
  try {
    const el = makeInput("");
    s.suggest.attach(el);
    await open(s, el);
    key(el, "ArrowRight");
    key(el, "ArrowDown");
    key(el, "Enter");
    await flush();
    assert.equal(el.value, "[[Map");
    assert.equal(s.drills().length, 1);
    assert.ok(warns.some((w) => /Could not make a region/.test(w)));
  } finally { console.warn = keep; }
});

test("slash drills only after an exact page name with no longer name below it", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el, "[[map");
  const slash = key(el, "/");
  assert.equal(slash.defaultPrevented, true);
  assert.equal(s.drills().length, 1);

  const part = setup();
  const el2 = makeInput("");
  part.suggest.attach(el2);
  await open(part, el2, "[[ma");
  assert.equal(key(el2, "/").defaultPrevented, false);
  assert.equal(part.drills().length, 0);

  const plain = setup();
  const el3 = makeInput("");
  plain.suggest.attach(el3);
  await open(plain, el3, "[[Plain");
  assert.equal(key(el3, "/").defaultPrevented, false);
  assert.equal(key(el3, "ArrowRight").defaultPrevented, false);
});

test("a block search lists a drawing block, and Right arrow drills into it", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el, "((dra");
  const [root] = s.roots();
  assert.equal(classes(root, "plexus-drill-hint").length, 1);
  assert.equal(key(el, "ArrowRight").defaultPrevented, true);
  assert.equal(s.drills().length, 1);
  key(el, "Enter");
  await flush();
  assert.equal(el.value, "((reg000001))");
});

test("rows ask for cached crops only, and a region crop shows as an image", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  key(el, "ArrowRight");
  await flush();
  const asked = s.thumbs.map(([uid]) => uid).sort();
  assert.deepEqual(asked, ["reg000001", "reg000002"]);
  assert.ok(s.thumbs.every(([, opts]) => opts.render === false));
  const boxes = classes(s.drills()[0], "plexus-drill-thumb");
  assert.equal(boxes[0].attrs["data-state"], "ready");
  assert.equal(boxes[0].children.length, 1);
  assert.equal(classes(boxes[2], "plexus-drill-img").length, 1);
  assert.equal(boxes[2].children[0].src, "blob:thumb");
  assert.equal(boxes[3].attrs["data-state"], "none");
});

test("a drawing without frames or regions says so and goes back on Backspace", async () => {
  const s = setup({ withFrames: false });
  s.hostMock.regionsOf = () => [];
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  key(el, "ArrowRight");
  assert.match(classes(s.drills()[0], "plexus-drill-empty")[0].textContent, /No frames or saved regions/);
  key(el, "Backspace");
  assert.equal(s.drills().length, 0);
});

test("blur closes the drill list and dispose removes it", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  key(el, "ArrowRight");
  el.fire("blur");
  assert.equal(s.drills().length, 0);
  await open(s, el);
  key(el, "ArrowRight");
  assert.equal(s.drills().length, 1);
  s.suggest.dispose();
  assert.equal(s.drills().length, 0);
});

test("a drill list of 80 frames and regions filters inside a frame", () => {
  const regions = Array.from({ length: 40 }, (_, i) => {
    const string = `{{[[plexus-region]]: k=area d=ddddddddd ids=r${i} pad=10}} Part ${i}`;
    return { uid: `reg${String(i).padStart(6, "0")}`, string, region: parseRegion(string) };
  });
  const elements = Array.from({ length: 40 }, (_, i) => frame(`f${i}`, `Frame number ${i}`, i * 200));
  const view = new Target();
  const body = new Node("body");
  const doc = Object.assign(new Target(), { defaultView: view, body, createElement: (t) => new Node(t) });
  const data = createDrillData({
    api: { data: { q: () => [] } },
    host: { drawing: () => ({ elements }), regionsOf: () => regions, pullBlock: () => ({ editTime: 1 }), createRegion: async () => "x" },
  });
  const session = createDrillSession({ doc, view, data, targets: [{ uid: "ddddddddd", title: "Map" }], base: "" });
  assert.equal(session.count(), 80);
  const words = ["f", "fra", "frame 1", "part 3", "number 15", "zz", ""];
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    for (const w of words) session.setQuery(w);
    best = Math.min(best, (performance.now() - t0) / words.length);
  }
  assert.ok(best < budget(16), `one filter and redraw took ${best.toFixed(2)} ms`);
  session.destroy();
  data.dispose();
});

test("the base text being edited away ends the session through onGone", () => {
  const view = new Target();
  const body = new Node("body");
  const doc = Object.assign(new Target(), { defaultView: view, body, createElement: (t) => new Node(t) });
  const data = createDrillData({ api: { data: { q: () => [] } }, host: { drawing: () => ({ elements: [frame("f1", "A", 0)] }), regionsOf: () => [], pullBlock: () => ({}), createRegion: async () => "x" } });
  let gone = 0;
  const session = createDrillSession({ doc, view, data, targets: [{ uid: "ddddddddd", title: "T" }], base: "arch", onGone: () => { gone++; } });
  assert.equal(session.setQuery("arch a"), true);
  assert.equal(session.setQuery("arc"), false);
  assert.equal(gone, 1);
  session.destroy();
});

test("installSuggestAutoAttach hands Roam block inputs to attachNative and keeps canvas fields on attach", () => {
  const calls = [];
  const doc = new Target();
  const suggest = { attach: (el) => { calls.push(["attach", el.id]); return () => calls.push(["detach", el.id]); }, attachNative: (el) => { calls.push(["native", el.id]); return () => calls.push(["off", el.id]); } };
  const off = installSuggestAutoAttach({ doc, suggest, setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {} });
  const block = Object.assign(new Node("textarea"), { id: "block-input-w-abcdefghi", matches: (s) => s === "textarea.rm-block-input", closest: () => null, classList: { contains: () => false } });
  doc.fire("focusin", { target: block });
  const canvas = Object.assign(new Node("textarea"), { id: "c", matches: (s) => /excalidraw-wysiwyg/.test(s), closest: () => ({}), classList: { contains: () => false } });
  doc.fire("focusin", { target: canvas });
  const other = Object.assign(new Node("input"), { id: "o", matches: () => false, closest: () => null, classList: { contains: () => false } });
  doc.fire("focusin", { target: other });
  assert.deepEqual(calls, [["native", "block-input-w-abcdefghi"], ["off", "block-input-w-abcdefghi"], ["attach", "c"]]);
  off();
});

// ---- Roam's own (( list

function nativeSetup() {
  const s = setup();
  const popup = new Node("div");
  popup.className = "rm-autocomplete__results bp3-elevation-3";
  const scroll = new Node("div");
  scroll.className = "rm-autocomplete__results-scroll";
  const row = new Node("div");
  row.style.backgroundColor = "rgb(213, 218, 223)";
  row.textContent = "{{[[excalidraw]]}}";
  const inner = new Node("div");
  inner.className = "rm-autocomplete-result";
  inner.textContent = "{{[[excalidraw]]}}";
  row.append(inner);
  scroll.append(row);
  popup.append(scroll);
  s.body.append(popup);
  const el = makeInput("", 0, { id: "block-input-main-window-blk000001" });
  const detach = s.suggest.attachNative(el);
  return { ...s, popup, scroll, el, detach };
}

const keyOnView = (n, k, extra = {}) => n.view.fire("keydown", { key: k, target: n.el, ...extra });

test("Roam's (( list gets a Frames and regions row when a drawing is among the results", async () => {
  const n = nativeSetup();
  typeText(n.el, "((dra");
  n.tick();
  await flush();
  await flush();
  const rows = classes(n.popup, "plexus-drill-hintrow");
  assert.equal(rows.length, 1);
  assert.match(rows[0].attrs["aria-label"], /Frames and regions/);
  typeText(n.el, "((dr");
  assert.equal(classes(n.popup, "plexus-drill-hintrow").length, 0);
  n.detach();
});

test("a query with no drawing among the results adds no row, and text outside (( adds none", async () => {
  const n = nativeSetup();
  n.api.data.async.search = async () => [{ ":block/uid": "plainblk1", ":block/string": "plain" }];
  typeText(n.el, "((pla");
  n.tick();
  await flush();
  await flush();
  assert.equal(classes(n.popup, "plexus-drill-hintrow").length, 0);
  typeText(n.el, "plain text");
  assert.equal(n.timers.size, 0);
  n.detach();
});

test("Alt+Right opens the list, Roam's own list hides, Enter writes the reference into the block", async () => {
  const n = nativeSetup();
  typeText(n.el, "see ((dra");
  n.tick();
  await flush();
  await flush();
  const e = keyOnView(n, "ArrowRight", { altKey: true });
  assert.equal(e.defaultPrevented, true);
  assert.equal(n.drills().length, 1);
  assert.equal(n.popup.style.display, "none");
  assert.equal(classes(n.popup, "plexus-drill-hintrow").length, 0);
  assert.deepEqual(names(n.drills()[0]), ["Intro", "Zed", "Intro slice", "Area 2"]);
  const down = keyOnView(n, "ArrowDown");
  assert.equal(down.defaultPrevented, true);
  assert.equal(down.stopped, true);
  keyOnView(n, "ArrowUp");
  keyOnView(n, "Enter");
  await flush();
  assert.equal(n.writes.length, 1);
  assert.deepEqual(n.writes[0], { block: { uid: "blk000001", string: "see ((reg000001))" } });
  assert.deepEqual(n.focus[0].location, { "block-uid": "blk000001", "window-id": "main-window" });
  assert.equal(n.focus[0].selection.start, "see ((reg000001))".length);
  assert.equal(n.drills().length, 0);
  n.detach();
});

test("plain Right opens it only when the highlighted Roam result is a drawing; Escape and Backspace hand the list back", async () => {
  const n = nativeSetup();
  typeText(n.el, "((dra");
  n.tick();
  await flush();
  await flush();
  assert.equal(keyOnView(n, "ArrowRight").defaultPrevented, true);
  assert.equal(n.drills().length, 1);
  const esc = keyOnView(n, "Escape");
  assert.equal(esc.defaultPrevented, true);
  assert.equal(n.drills().length, 0);
  assert.equal(n.popup.style.display, "");
  typeText(n.el, "((dra");
  n.tick();
  await flush();
  await flush();
  n.popup.children[0].children[0].style.backgroundColor = "";
  assert.equal(keyOnView(n, "ArrowRight").defaultPrevented, false);
  assert.equal(n.drills().length, 0);
  assert.equal(keyOnView(n, "ArrowRight", { altKey: true }).defaultPrevented, true);
  assert.equal(keyOnView(n, "Backspace").defaultPrevented, true);
  assert.equal(n.drills().length, 0);
  assert.equal(n.popup.style.display, "");
  n.detach();
});

test("keys on other fields and with a selection are left alone", async () => {
  const n = nativeSetup();
  typeText(n.el, "((dra");
  n.tick();
  await flush();
  await flush();
  assert.equal(n.view.fire("keydown", { key: "ArrowRight", altKey: true, target: new Node("textarea") }).defaultPrevented, false);
  n.el.selectionStart = 0;
  assert.equal(keyOnView(n, "ArrowRight", { altKey: true }).defaultPrevented, false);
  n.detach();
  assert.equal(n.view.listeners.filter((l) => l.type === "keydown").length, 0);
});

test("a click on a row and Tab both accept, and the list keeps the typed alias out of a block reference", async () => {
  const s = setup();
  const el = makeInput("");
  s.suggest.attach(el);
  await open(s, el);
  key(el, "ArrowRight");
  const rows = classes(s.drills()[0], "plexus-drill-row");
  rows[3].fire("mousemove", { clientX: 1, clientY: 2 });
  assert.equal(rows[3].attrs["aria-selected"], "true");
  rows[3].fire("click");
  await flush();
  assert.equal(el.value, "((reg000002))");

  const tab = makeInput("");
  s.suggest.attach(tab);
  await open(s, tab);
  key(tab, "ArrowRight");
  key(tab, "ArrowDown");
  key(tab, "ArrowDown");
  key(tab, "Tab");
  await flush();
  assert.equal(tab.value, "((reg000001))");
});
