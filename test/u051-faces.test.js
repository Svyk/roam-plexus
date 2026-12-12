import assert from "node:assert/strict";
import test from "node:test";

import { FLIP_ALL_CAP, PEEK_DELAY_MS, alsoOn, facesOf, faceLabel, nearestFirst, nextFace, peekLines, zoomBackBox } from "../src/model/flip-card.js";
import { setBackUses } from "../src/model/back-uses.js";
import { createFlipLayer } from "../src/view/flip-layer.js";
import { createFlipCardActions } from "../src/actions-flip.js";
import * as cards from "../src/packs/cards.js";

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
  getBoundingClientRect() {
    return { left: parseFloat(this.style.left) || 0, top: parseFloat(this.style.top) || 0, width: parseFloat(this.style.width) || 0, height: parseFloat(this.style.maxHeight) || 0 };
  }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
}

const el = (id, extra = {}) => ({ id, type: "rectangle", x: 100, y: 100, width: 200, height: 100, angle: 0, isDeleted: false, locked: false, groupIds: [], ...extra });
const withNote = (id, uid, extra = {}) => el(id, { link: `((${uid}))`, ...extra });
const U1 = "abcdefghi";
const U2 = "bcdefghij";
const U3 = "cdefghijk";
const U4 = "defghijkl";

function setup({ elements, blocks = {}, selected = [], motion = false, refs = [U3], extra = {} } = {}) {
  const body = new El("body");
  const winListeners = {};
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
    addEventListener() {},
    removeEventListener() {},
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
    data: { pull: () => ({ ":block/_refs": refs.map((u) => ({ ":block/uid": u })) }) },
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
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, width: 1000, height: 800, selectedElementIds: Object.fromEntries(selected.map((id) => [id, true])), selectedGroupIds: {}, theme: "light" },
    elements: elements ?? [withNote("a", U1)],
    scene: {},
    getSceneElementsIncludingDeleted() { return this.elements; },
    updateScene(arg) { (app.scenes ??= []).push(arg); },
  };
  const containerEl = Object.assign(new El(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }), focus() {} });
  let viewport = null;
  const toasts = [];
  const opened = [];
  const badgeFlips = [];
  const layer = createFlipLayer({
    doc, api, host, app, containerEl, subscribe: (_a, fn) => { viewport = fn; return () => {}; },
    sleep: async () => {}, setTimer: (fn, ms) => { const t = { fn, ms, unref() { t.unrefd = true; } }; timers.push(t); return t; }, clearTimer: (t) => { t.cleared = true; },
    toast: (m) => toasts.push(m), reduceMotion: () => !motion,
    drawingUid: "drawing01",
    onOpenElement: (d, e) => opened.push([d, e]),
    onFlipBadge: (id) => badgeFlips.push(id),
    ...extra,
  });
  const runFrame = () => { while (frames.length) frames.shift()(); };
  const runTimers = (filter = () => true) => { for (const t of [...timers]) if (!t.cleared && filter(t)) { timers.splice(timers.indexOf(t), 1); t.fn(); } };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const rootOf = () => body.children.find((c) => c.className.includes("plexus-flip") && !c.className.includes("badges"));
  const badgeLayer = () => body.children.find((c) => c.className.includes("plexus-flip-badges"));
  return { layer, doc, body, app, host, api, containerEl, rendered, unmounted, strings, pulls, created, toasts, opened, badgeFlips, timers, winListeners, runFrame, runTimers, tick, rootOf, badgeLayer, viewport: () => viewport };
}

// A tab's words: its own text, then the muted count in its span (u051-fix1).
const tabText = (b) => [b.textContent, ...b.children.map((c) => c.textContent)].filter(Boolean).join(" ");
const tabsOf = (root) => root.all().filter((n) => n.className.includes("plexus-flip-tab") && n.tagName === "BUTTON");
const NOTE = { kind: "note", uid: U1 };

// ---- faces ----

test("facesOf: a block back has two faces, a page card only references", () => {
  assert.deepEqual(facesOf({ kind: "note", uid: U1 }).map((f) => f.key), ["notes", "refs"]);
  assert.deepEqual(facesOf({ kind: "children", uid: U1 }).map((f) => f.label), ["Children", "References"]);
  assert.deepEqual(facesOf({ kind: "refs", title: "P" }).map((f) => f.key), ["refs"]);
  assert.deepEqual(facesOf({ kind: "none" }), []);
  assert.deepEqual(facesOf(null), []);
  const faces = facesOf({ kind: "note", uid: U1 });
  assert.equal(nextFace(faces, 0), 1);
  assert.equal(nextFace(faces, 1), -1);
  assert.equal(faceLabel(faces[1], 3), "References 3");
  assert.equal(faceLabel(faces[1], 0), "References");
  assert.equal(faceLabel(faces[0], 3), "Notes");
});

test("a note back shows Notes and References tabs; the count is the blocks that reference it", () => {
  const t = setup({ refs: [U3, U4] });
  t.layer.flip({ id: "a", back: NOTE });
  const tabs = tabsOf(t.rootOf());
  assert.deepEqual(tabs.map(tabText), ["Notes", "References 2"]);
  assert.equal(tabs[0].attrs["aria-selected"], "true");
  assert.equal(tabs[1].attrs["aria-selected"], "false");
  assert.equal(t.layer.faceOf("a"), "notes");
});

test("a block card shows Children and References tabs; a page card has no tabs", () => {
  const card = setup({ elements: [el("c", { customData: { plexus: { embed: `((${U1}))` } } })], blocks: { [U1]: { uid: U1, string: "p", children: [{ uid: U2 }] } } });
  card.layer.flip({ id: "c", back: { kind: "children", uid: U1 } });
  assert.deepEqual(tabsOf(card.rootOf()).map(tabText), ["Children", "References 1"]);
  const page = setup({ elements: [el("p", { customData: { plexus: { embed: "[[Some page]]" } } })] });
  page.layer.flip({ id: "p", back: { kind: "refs", title: "Some page" } });
  assert.equal(tabsOf(page.rootOf()).length, 0);
  assert.equal(page.layer.faceOf("p"), "refs");
});

test("clicking the References tab shows the referencing blocks read only and unmounts the note", async () => {
  const t = setup();
  t.layer.flip({ id: "a", back: NOTE });
  assert.deepEqual(t.rendered, [U1]);
  tabsOf(t.rootOf())[1].fire("click");
  await t.tick();
  assert.equal(t.layer.faceOf("a"), "refs");
  assert.deepEqual(t.strings, [`((${U3}))`]);
  assert.equal(t.unmounted.length, 1);
  assert.equal(tabsOf(t.rootOf())[1].attrs["aria-selected"], "true");
  tabsOf(t.rootOf())[0].fire("click");
  await t.tick();
  assert.equal(t.layer.faceOf("a"), "notes");
  assert.deepEqual(t.rendered, [U1, U1]);
});

test("the hotkey path moves to the next face; after the last face it turns back to the front", async () => {
  const t = setup({ selected: ["a"] });
  const native = { activeEditor: () => ({ app: t.app, drawingUid: "drawing01" }), selectedElementIds: () => ["a"] };
  const actions = createFlipCardActions({ doc: t.doc, native, host: t.host, api: t.api, toaster: { show: (m) => t.toasts.push(m) }, guard: {}, getLayer: () => t.layer });
  assert.equal(actions.flipSelection(), true);
  assert.equal(t.layer.faceOf("a"), "notes");
  assert.equal(actions.flipSelection(), true);
  await t.tick();
  assert.equal(t.layer.faceOf("a"), "refs");
  assert.equal(t.layer.isFlipped("a"), true);
  assert.equal(actions.flipSelection(), true);
  await t.tick();
  assert.equal(t.layer.isFlipped("a"), false);
});

test("Escape returns to the front from the References face", async () => {
  const t = setup();
  t.layer.flip({ id: "a", back: NOTE });
  await t.layer.advance("a");
  assert.equal(t.layer.faceOf("a"), "refs");
  const inner = new El();
  t.rootOf().append(inner);
  const e = { key: "Escape", target: inner, stopPropagation() {}, preventDefault() {} };
  for (const fn of t.winListeners.keydown ?? []) fn(e);
  await t.tick();
  assert.equal(t.layer.isFlipped("a"), false);
});

// ---- zoom to back ----

test("zoomBackBox holds the shape and the back box in scene units", () => {
  const toScene = ({ x, y }) => ({ x: x / 2 - 10, y: y / 2 - 20 });
  const box = zoomBackBox({ x: 100, y: 100, width: 200, height: 100 }, { left: 300, top: 300, width: 440, height: 400 }, toScene);
  assert.deepEqual(box, { minX: 100, minY: 100, maxX: 360, maxY: 330 });
  assert.equal(zoomBackBox(null, { left: 0, top: 0, width: 1, height: 1 }, toScene), null);
});

test("Zoom to back fits a view that holds both the shape and its back, with padding", () => {
  const t = setup();
  t.layer.flip({ id: "a", back: NOTE });
  const zoom = tabsOf(t.rootOf()).length ? t.rootOf().all().find((n) => n.className === "plexus-flip-zoom") : null;
  assert.equal(zoom.attrs.title, "Zoom to back");
  zoom.fire("click");
  const view = t.app.scenes[0].appState;
  const w = 1000 / view.zoom.value;
  const h = 800 / view.zoom.value;
  const x0 = -view.scrollX;
  const y0 = -view.scrollY;
  const back = { x0: 100, y0: 100, x1: 100 + 220, y1: 100 + 200 };
  assert.ok(x0 < back.x0 && y0 < back.y0 && x0 + w > back.x1 && y0 + h > back.y1);
  assert.ok(x0 + w > 300 && y0 + h > 200);
  const z = view.zoom.value;
  assert.ok((x0 + w - back.x1) * z >= 48 - 1e-6 && (y0 + h - back.y1) * z >= 48 - 1e-6);
});

test("Zoom to back honours the animation setting: animated through scrollToContent, immediate when motion is off", () => {
  const moving = setup({ motion: true });
  const calls = [];
  moving.app.scrollToContent = (target, opts) => calls.push({ target, opts });
  moving.layer.flip({ id: "a", back: NOTE });
  assert.equal(moving.layer.zoomToBack("a"), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.animate, true);
  assert.equal(calls[0].target[0].id, "a");
  assert.ok(calls[0].target[1].width >= 220);
  assert.equal(moving.app.scenes, undefined);
  const still = setup({ motion: false });
  still.app.scrollToContent = () => assert.fail("no animation expected");
  still.layer.flip({ id: "a", back: NOTE });
  assert.equal(still.layer.zoomToBack("a"), true);
  assert.equal(still.app.scenes.length, 1);
});

// ---- also on ----

test("alsoOn lists other drawings and shapes, skips this element and Notes rows, one name per drawing", () => {
  const rows = [
    { drawingUid: "d1", drawingName: "Probe board", elementId: "x", role: "front" },
    { drawingUid: "drawing01", drawingName: "Here", elementId: "a", role: "front" },
    { drawingUid: "d2", drawingName: "Plan", elementId: "y", role: "front" },
    { drawingUid: "d2", drawingName: "Plan", elementId: "z", role: "front" },
    { drawingUid: "d3", drawingName: "Hidden", elementId: "n", role: "notes" },
    { drawingUid: "d4", drawingName: "Third", elementId: "q", role: "front" },
    { drawingUid: "d5", drawingName: "Fourth", elementId: "r", role: "front" },
  ];
  const out = alsoOn(rows, { drawingUid: "drawing01", elementId: "a" });
  assert.deepEqual(out.rows.map((r) => r.drawingName), ["Probe board", "Plan"]);
  assert.equal(out.more, 2);
  assert.deepEqual(alsoOn([], {}), { rows: [], more: 0 });
  assert.equal(alsoOn([{ drawingUid: "drawing01", drawingName: "Here", elementId: "b" }], { drawingUid: "drawing01", elementId: "a" }).rows.length, 1);
});

test("the back shows Also on names, and a name opens that drawing at that element", () => {
  const off = setBackUses((uid) => (uid === U1 ? [
    { drawingUid: "d1", drawingName: "Probe board", elementId: "x", role: "front" },
    { drawingUid: "drawing01", drawingName: "Here", elementId: "a", role: "front" },
    { drawingUid: "d2", drawingName: "Plan", elementId: "y", role: "front" },
    { drawingUid: "d3", drawingName: "Notes only", elementId: "n", role: "notes" },
    { drawingUid: "d4", drawingName: "Third", elementId: "q", role: "front" },
    { drawingUid: "d5", drawingName: "Fourth", elementId: "r", role: "front" },
  ] : []));
  try {
    const t = setup();
    t.layer.flip({ id: "a", back: NOTE });
    const line = t.rootOf().all().find((n) => n.className === "plexus-flip-uses");
    assert.ok(line);
    const names = line.all().filter((n) => n.className === "plexus-flip-use").map((n) => n.textContent);
    assert.deepEqual(names, ["Probe board", "Plan"]);
    assert.ok(line.all().some((n) => n.textContent === " +2"));
    line.all().find((n) => n.className === "plexus-flip-use").fire("click");
    assert.deepEqual(t.opened, [["d1", "x"]]);
    const other = setup({ elements: [withNote("a", U2)] });
    other.layer.flip({ id: "a", back: { kind: "note", uid: U2 } });
    assert.equal(other.rootOf().all().some((n) => n.className === "plexus-flip-uses"), false);
  } finally { off(); }
});

// ---- pick any block ----

test("Pick any block links the selected shapes to the chosen block, not only blocks under Notes", async () => {
  const writes = [];
  const toasts = [];
  const elements = [el("a"), el("b", { x: 400 })];
  const env = {
    host: { graphName: () => "g", pullBlock: () => null, createBlock: async () => "x" },
    api: {}, doc: {},
    need: () => ({ app: {}, drawingUid: "drawing01", el: null }),
    all: () => elements,
    selected: () => elements,
    scripted: () => false,
    toast: (m) => toasts.push(m),
    apply: (_ed, label, next) => { writes.push({ label, out: next(elements) }); return true; },
    pickBlock: (opts) => { opts.onPick({ kind: "block", uid: U4, title: "A block elsewhere" }); return { close() {} }; },
  };
  const row = cards.commands(env).find((r) => r.id === "pickAnyBlock");
  assert.ok(row);
  assert.ok(row.label.length <= 30 && row.hint.length <= 60);
  await row.run({});
  assert.equal(writes.length, 1);
  assert.equal(writes[0].label, "Link block to shape");
  assert.deepEqual(writes[0].out.map((e) => e.link), [`((${U4}))`, `((${U4}))`]);
  assert.deepEqual(toasts, ["Linked to “A block elsewhere”"]);
  const cancelled = { ...env, pickBlock: (opts) => { opts.onClose({ picked: false }); return {}; } };
  writes.length = 0;
  await cards.commands(cancelled).find((r) => r.id === "pickAnyBlock").run({});
  assert.equal(writes.length, 0);
});

// ---- peek ----

test("peekLines resolves refs and page links, skips empty lines and caps at 8", () => {
  const block = { string: "Top [[Page X]] see ((aaaaaaaaa))", children: [{ string: "" }, ...Array.from({ length: 12 }, (_, i) => ({ string: `child ${i}` }))] };
  const lines = peekLines(block, "note", (uid) => (uid === "aaaaaaaaa" ? "the [[target]] text ((bbbbbbbbb))" : ""));
  assert.equal(lines.length, 8);
  assert.equal(lines[0], "Top Page X see the target text");
  assert.equal(lines[1], "child 0");
  assert.deepEqual(peekLines(block, "children", () => "").slice(0, 1), ["child 0"]);
  assert.deepEqual(peekLines(null, "note", () => ""), []);
});

const withBadge = (extra = {}) => {
  const t = setup({ blocks: { [U1]: { uid: U1, string: "Back [[Page]] ((bbbbbbbbb))", children: [{ uid: U2, string: "kid one" }] }, bbbbbbbbb: { uid: "bbbbbbbbb", string: "target" } }, ...extra });
  t.runFrame();
  t.runTimers();
  t.runFrame();
  return t;
};

test("hovering the dog-ear waits 350 ms before any peek work, then shows a read-only preview; leaving hides it", () => {
  const t = withBadge();
  const badge = t.badgeLayer().children[0];
  assert.ok(badge);
  const before = t.pulls.length;
  badge.fire("pointerenter");
  assert.equal(t.pulls.length, before);
  const timer = t.timers.find((x) => x.ms === PEEK_DELAY_MS);
  assert.ok(timer);
  assert.equal(timer.unrefd, true);
  assert.equal(PEEK_DELAY_MS, 350);
  t.runTimers((x) => x.ms === PEEK_DELAY_MS);
  const peek = t.badgeLayer().children.find((c) => c.className === "plexus-flip-peek");
  assert.ok(peek);
  assert.deepEqual(peek.children.map((c) => c.textContent), ["Back Page target", "kid one"]);
  badge.fire("pointerleave");
  assert.equal(t.badgeLayer().children.some((c) => c.className === "plexus-flip-peek"), false);
});

test("leaving before the delay cancels the peek and nothing is pulled", () => {
  const t = withBadge();
  const badge = t.badgeLayer().children[0];
  const before = t.pulls.length;
  badge.fire("pointerenter");
  const timer = t.timers.find((x) => x.ms === PEEK_DELAY_MS);
  badge.fire("pointerleave");
  assert.equal(timer.cleared, true);
  t.runTimers((x) => x.ms === PEEK_DELAY_MS);
  assert.equal(t.pulls.length, before);
  assert.equal(t.badgeLayer().children.some((c) => c.className === "plexus-flip-peek"), false);
});

test("the dog-ear has a 16 px hit target and a click flips that shape", () => {
  const t = withBadge();
  const badge = t.badgeLayer().children[0];
  assert.ok(parseFloat(badge.style.width) >= 16 && parseFloat(badge.style.height) >= 16);
  const e = badge.fire("click");
  assert.equal(e.stopped, true);
  assert.deepEqual(t.badgeFlips, ["a"]);
  const down = badge.fire("pointerdown");
  assert.equal(down.stopped, true);
});

test("flipElement flips the shape the dog-ear sits on, whatever is selected", () => {
  const t = setup({ elements: [withNote("a", U1), withNote("b", U2, { x: 500 })], selected: ["b"] });
  const native = { activeEditor: () => ({ app: t.app, drawingUid: "drawing01" }), selectedElementIds: () => ["b"] };
  const actions = createFlipCardActions({ doc: t.doc, native, host: t.host, api: t.api, toaster: { show() {} }, guard: {}, getLayer: () => t.layer });
  assert.equal(actions.flipElement("a"), true);
  assert.deepEqual(t.layer.flippedIds(), ["a"]);
});

// ---- flip all ----

test("nearestFirst orders by distance to the centre and caps at 12", () => {
  const units = Array.from({ length: 30 }, (_, i) => ({ id: `u${i}`, el: el(`u${i}`, { x: i * 100, y: 0, width: 10, height: 10 }) }));
  const out = nearestFirst(units, { x: 1500, y: 5 });
  assert.equal(FLIP_ALL_CAP, 12);
  assert.equal(out.total, 30);
  assert.equal(out.picked.length, 12);
  assert.equal(out.picked[0].id, "u15");
  assert.deepEqual(out.picked.slice(0, 3).map((u) => u.id).sort(), ["u14", "u15", "u16"]);
});

test("Flip all flips at most 12 block backs in view, nearest the centre first, and says how many", () => {
  const els = [];
  const blocks = {};
  for (let i = 0; i < 30; i += 1) {
    const uid = `blk${String(i).padStart(6, "0")}`;
    els.push(withNote(`s${i}`, uid, { x: (i % 6) * 150, y: Math.floor(i / 6) * 100, width: 100, height: 60 }));
    blocks[uid] = { uid, string: "t", children: [] };
  }
  els.push(withNote("far", "farblock01", { x: 9000, y: 9000 }));
  els.push(el("plain", { x: 10, y: 10 }));
  const t = setup({ elements: els, blocks });
  const native = { activeEditor: () => ({ app: t.app, drawingUid: "drawing01" }), selectedElementIds: () => [] };
  const actions = createFlipCardActions({ doc: t.doc, native, host: t.host, api: t.api, toaster: { show: (m) => t.toasts.push(m) }, guard: {}, getLayer: () => t.layer });
  assert.equal(actions.flipAll(), true);
  const flipped = t.layer.flippedIds();
  assert.equal(flipped.length, 12);
  assert.equal(flipped.includes("far"), false);
  assert.deepEqual(t.toasts, ["Flipped 12 of 30"]);
  const centre = t.layer.viewCentre();
  const dist = (e) => Math.hypot(e.x + e.width / 2 - centre.x, e.y + e.height / 2 - centre.y);
  const expected = els.filter((e) => e.id.startsWith("s")).sort((a, b) => dist(a) - dist(b)).slice(0, 12).map((e) => e.id).sort();
  assert.deepEqual([...flipped].sort(), expected);
});

test("Flip all with few fronts flips them all and stays quiet; nothing to flip says so", () => {
  const t = setup({ elements: [withNote("a", U1), withNote("b", U2, { x: 500 })] });
  const native = { activeEditor: () => ({ app: t.app, drawingUid: "drawing01" }), selectedElementIds: () => [] };
  const actions = createFlipCardActions({ doc: t.doc, native, host: t.host, api: t.api, toaster: { show: (m) => t.toasts.push(m) }, guard: {}, getLayer: () => t.layer });
  actions.flipAll();
  assert.equal(t.layer.flippedIds().length, 2);
  assert.deepEqual(t.toasts, []);
  actions.flipAll();
  assert.deepEqual(t.toasts, ["Nothing here has a back"]);
});
