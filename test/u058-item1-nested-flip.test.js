import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createFlipCardActions } from "../src/actions-flip.js";
import { setBackUses } from "../src/model/back-uses.js";
import { exportBacks } from "../src/model/back-text.js";
import { frontLabel } from "../src/model/card-order.js";
import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import { backLink, backOf, drawingBackContent, drawingFaceUids, hasBackContent, peekLines } from "../src/model/flip-card.js";
import { createFlipLayer } from "../src/view/flip-layer.js";
import { FakeDoc, FakeNode, fire } from "./helpers-fake-dom.js";

FakeNode.prototype.querySelectorAll ??= function querySelectorAll(sel) {
  const classes = sel.split(",").map((s) => s.trim().replace(/^\./, ""));
  const out = [];
  this.walk((n) => { if (n !== this && classes.some((c) => n.className.split(/\s+/).includes(c))) out.push(n); });
  return out;
};

const DRAW = "{{[[excalidraw]]}}";
const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 240, 160), ...extra });

// A Roam-like store: blocks by uid, children as uid lists. pullBlock is shallow (like src/host/roam.js); tree() is the
// keyword-keyed nested pull the attribute reader asks for.
function makeStore(initial = {}) {
  const map = new Map(Object.entries(initial).map(([uid, b]) => [uid, { uid, string: b.string ?? "", children: [...(b.children ?? [])] }]));
  let seq = 0;
  const pullBlock = (uid) => {
    const b = map.get(uid);
    if (!b) return null;
    return { uid, string: b.string, children: b.children.map((c, order) => (map.has(c) ? { uid: c, string: map.get(c).string, order } : null)).filter(Boolean) };
  };
  const tree = (uid) => {
    const b = map.get(uid);
    if (!b) return null;
    return { ":block/uid": uid, ":block/string": b.string, ":block/children": b.children.map((c, i) => ({ ...tree(c), ":block/order": i })) };
  };
  const createBlock = async ({ parentUid, order = "last", string = "" }) => {
    const uid = `nw${String(++seq).padStart(7, "0")}`;
    map.set(uid, { uid, string, children: [] });
    const parent = map.get(parentUid);
    if (parent) { if (order === 0) parent.children.unshift(uid); else parent.children.push(uid); }
    return uid;
  };
  const set = (uid, string) => { map.get(uid).string = string; };
  return { map, pullBlock, tree, createBlock, set };
}

function world({ store, scene, attr = "", mode = "notes", refs = {}, template = "", now = null }) {
  const doc = new FakeDoc();
  const frames = [];
  const timers = [];
  doc.defaultView.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  doc.defaultView.cancelAnimationFrame = () => {};
  const container = doc.createElement("div");
  container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1200, bottom: 900, width: 1200, height: 900 });
  doc.body.append(container);
  const rendered = [];
  const strings = [];
  const toasts = [];
  const opened = [];
  const api = {
    data: {
      pull: (pattern, [, key]) => {
        if (pattern.startsWith("[{:block/_refs")) return { ":block/_refs": (refs[key] ?? []).map((u) => ({ ":block/uid": u })) };
        if (pattern === "[:block/string]") return { ":block/string": store.map.get(key)?.string ?? "" };
        return store.tree(key);
      },
      q: () => [],
    },
    ui: { components: { renderBlock: ({ uid, el }) => { rendered.push(uid); el.append(doc.createElement("div")); }, renderString: ({ string }) => strings.push(string), unmountNode: () => {} } },
  };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, theme: "light", selectedElementIds: {} },
    scene: {},
    getSceneElementsIncludingDeleted: () => scene,
  };
  const state = { attr, mode, template };
  const layer = createFlipLayer({
    doc, api, app, containerEl: container, drawingUid: "parentDrw",
    host: { graphName: () => "g", pullBlock: store.pullBlock, createBlock: store.createBlock },
    subscribe: () => () => {},
    sleep: () => Promise.resolve(),
    reduceMotion: () => true,
    setTimer: (fn) => { const t = { fn, unref() {} }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.cleared = true; },
    ...(now ? { now } : {}),
    toast: (m) => toasts.push(m),
    onOpenDrawing: (uid) => opened.push(["drawing", uid]),
    onOpenFull: ({ uid }) => opened.push(["full", uid]),
    getAttrName: () => state.attr,
    getFlipMode: () => state.mode,
    getBackTemplate: () => state.template,
  });
  const runFrames = () => { while (frames.length) frames.shift()(); };
  const settle = () => {
    for (let i = 0; i < 6; i += 1) {
      runFrames();
      for (const t of timers.splice(0)) if (!t.cleared) t.fn();
    }
    runFrames();
  };
  const tick = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };
  const backs = () => doc.body.children.filter((n) => String(n.className).split(/\s+/).includes("plexus-flip"));
  return { doc, layer, state, rendered, strings, toasts, opened, settle, runFrames, tick, backs };
}

const nestedStore = () => makeStore({
  drw000001: { string: DRAW, children: ["nam000001", "met000001", "reg000001", "nts000001"] },
  nam000001: { string: "Name:: Card One" },
  met000001: { string: "roam/meta::", children: ["mkd000001", "mop000001"] },
  mkd000001: { string: "kind:: card" },
  mop000001: { string: "Export format:: svg" },
  reg000001: { string: "{{[[plexus-regions]]}}", children: ["rgd000001"] },
  rgd000001: { string: "region data" },
  nts000001: { string: "Notes", children: ["sts000001", "bod000001"] },
  sts000001: { string: "Status:: Draft" },
  bod000001: { string: "Body line" },
});

test("a nested drawing card's front chip reads its Notes attributes, and falls back to the drawing's own (Name::)", () => {
  const s = nestedStore();
  const [card] = makeEmbedAnchor({ ref: "((drw000001))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const w = world({ store: s, scene: [card], attr: "Status" });
  w.settle();
  assert.deepEqual(w.layer.chipTexts(), ["Draft"]);
  assert.equal(w.layer.badgeCount(), 1, "Notes with text gives a dog-ear");

  w.state.attr = "Name";
  w.layer.refresh();
  w.settle();
  assert.deepEqual(w.layer.chipTexts(), ["Card One"], "a chip naming Name:: reads the drawing's own attribute");

  // "all" mode: an attribute written straight under the drawing block also reaches the chip
  const a = makeStore({
    drw000002: { string: DRAW, children: ["nam000002", "sts000002"] },
    nam000002: { string: "Name:: Two" },
    sts000002: { string: "Status:: Review" },
  });
  const [card2] = makeEmbedAnchor({ ref: "((drw000002))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const w2 = world({ store: a, scene: [card2], attr: "status", mode: "all" });
  w2.settle();
  assert.deepEqual(w2.layer.chipTexts(), ["Review"]);
  assert.equal(w2.layer.badgeCount(), 1);

  // the header after flipping: Notes attributes first, then the drawing's own pass-through (roam/meta::) attributes;
  // Name:: (the card's title) and Plexus's per-drawing options (Export format::) are left out
  w.state.attr = "Status";
  assert.equal(w.layer.flip({ id: card.id, back: { kind: "drawing", uid: "drw000001" } }), true);
  const names = w.backs()[0].findAll("plexus-flip-attr-name").map((n) => n.textContent);
  assert.deepEqual(names, ["Status", "kind"]);
  w.layer.dispose();
  w2.layer.dispose();
});

test("flipping back after editing a nested drawing's Notes keeps the chip and dog-ear on screen, then shows the new value", async () => {
  const s = nestedStore();
  const [card] = makeEmbedAnchor({ ref: "((drw000001))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const w = world({ store: s, scene: [card], attr: "Status" });
  w.settle();
  assert.deepEqual(w.layer.chipTexts(), ["Draft"]);
  w.layer.flip({ id: card.id, back: { kind: "drawing", uid: "drw000001" } });
  w.settle();
  assert.equal(w.layer.chipCount(), 0, "no chip under an open back");
  s.set("sts000001", "Status:: Done");
  await w.layer.flipBack(card.id);
  w.runFrames();
  assert.deepEqual(w.layer.chipTexts(), ["Draft"], "last known chip shows at once (no flicker)");
  assert.equal(w.layer.badgeCount(), 1);
  w.settle();
  assert.deepEqual(w.layer.chipTexts(), ["Done"], "re-read after the back closed");

  // emptying the Notes takes the dog-ear away on the next read
  s.map.get("nts000001").children = [];
  w.layer.flip({ id: card.id, back: { kind: "drawing", uid: "drw000001" } });
  await w.layer.flipBack(card.id);
  w.settle();
  assert.equal(w.layer.badgeCount(), 0);
  w.layer.dispose();
});

test("References of a nested drawing list blocks citing the drawing and its Notes, each once; Also on lists the other canvases", () => {
  const s = nestedStore();
  const [card] = makeEmbedAnchor({ ref: "((drw000001))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const undo = setBackUses((uid) => (uid === "drw000001" ? [
    { drawingUid: "parentDrw", drawingName: "Here", elementId: card.id, role: "card" },
    { drawingUid: "otherDrw1", drawingName: "Board B", elementId: "e1", role: "card" },
    { drawingUid: "otherDrw1", drawingName: "Board B", elementId: "e2", role: "card" },
    { drawingUid: "otherDrw2", drawingName: "Board C", elementId: "e3", role: "back" },
    { drawingUid: "drw000001", drawingName: "Card One", elementId: null, role: "notes" },
  ] : []));
  try {
    const w = world({ store: s, scene: [card], refs: { drw000001: ["refA00001", "refB00001"], nts000001: ["refB00001", "refC00001", "drw000001"] } });
    w.layer.flip({ id: card.id, back: { kind: "drawing", uid: "drw000001" } });
    const back = w.backs()[0];
    const tabs = back.findAll("plexus-flip-tab");
    assert.deepEqual(tabs.map((t) => t.children[0]?.textContent ?? t.textContent), ["Notes", "3"]);
    assert.equal(back.findAll("plexus-flip-tab-n")[0].textContent, "3");
    const uses = back.findAll("plexus-flip-use").map((b) => b.textContent);
    assert.deepEqual(uses, ["Board B", "Board C"], "this canvas and the Notes row are left out, one row per drawing");
    fire(tabs[1], "click");
    return w.tick().then(() => {
      assert.deepEqual(w.strings, ["((refA00001))", "((refB00001))", "((refC00001))"]);
      assert.equal(w.rendered.includes("drw000001"), false, "the drawing block itself never renders");
      w.layer.dispose();
    });
  } finally {
    undo();
  }
});

test("Click to write on a nested drawing: 'all' mode with only internals creates Notes + template; an empty Notes is reused, never duplicated", async () => {
  // all mode, only Name:: / roam/meta:: / plexus container: the face offers Click to write, never renders the internals
  const a = makeStore({
    drw000003: { string: DRAW, children: ["nam000003", "met000003", "reg000003"] },
    nam000003: { string: "Name:: Three" },
    met000003: { string: "roam/meta::" },
    reg000003: { string: "{{[[plexus-cards]]}}" },
  });
  const [cardA] = makeEmbedAnchor({ ref: "((drw000003))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const wa = world({ store: a, scene: [cardA], mode: "all", template: "Summary::\\nSource::" });
  assert.equal(hasBackContent(a.pullBlock("drw000003"), "drawing", a.pullBlock, "all"), false);
  wa.layer.flip({ id: cardA.id, back: { kind: "drawing", uid: "drw000003" } });
  assert.deepEqual(wa.rendered, []);
  fire(wa.backs()[0].findAll("plexus-flip-new")[0], "click");
  await wa.tick();
  const notes = a.pullBlock("drw000003").children.filter((c) => c.string === "Notes");
  assert.equal(notes.length, 1);
  assert.deepEqual(a.pullBlock(notes[0].uid).children.map((c) => c.string), ["Summary::", "Source::"]);
  assert.deepEqual(wa.rendered, [notes[0].uid]);
  wa.layer.dispose();

  // notes mode, Notes exists with no children: reused, one first block written, Notes rendered
  const b = makeStore({
    drw000004: { string: DRAW, children: ["nts000004"] },
    nts000004: { string: "Notes", children: [] },
  });
  const [cardB] = makeEmbedAnchor({ ref: "((drw000004))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const wb = world({ store: b, scene: [cardB] });
  wb.layer.flip({ id: cardB.id, back: { kind: "drawing", uid: "drw000004" } });
  const row = wb.backs()[0].findAll("plexus-flip-new")[0];
  fire(row, "pointerdown");
  fire(row, "click");
  await wb.tick();
  assert.deepEqual(b.pullBlock("drw000004").children.map((c) => c.uid), ["nts000004"], "no second Notes block");
  assert.equal(b.pullBlock("nts000004").children.length, 1, "one first block, even with pointerdown + click");
  assert.deepEqual(wb.rendered, ["nts000004"]);
  wb.layer.dispose();

  // all mode, Notes exists with no children: the same Click to write, writing under that Notes
  const c = makeStore({
    drw000005: { string: DRAW, children: ["nam000005", "nts000005"] },
    nam000005: { string: "Name:: Five" },
    nts000005: { string: "Notes", children: [] },
  });
  const [cardC] = makeEmbedAnchor({ ref: "((drw000005))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const wc = world({ store: c, scene: [cardC], mode: "all" });
  wc.layer.flip({ id: cardC.id, back: { kind: "drawing", uid: "drw000005" } });
  assert.deepEqual(wc.rendered, [], "an empty Notes bullet is not shown as the back");
  fire(wc.backs()[0].findAll("plexus-flip-new")[0], "click");
  await wc.tick();
  assert.deepEqual(c.pullBlock("drw000005").children.map((k) => k.uid), ["nam000005", "nts000005"]);
  assert.deepEqual(wc.rendered, ["nts000005"]);
  wc.layer.dispose();
});

test("'all' mode renders the drawing's own blocks but never a drawing block or an empty Notes; turning faces mid-write does not leak", async () => {
  const s = makeStore({
    drw000006: { string: DRAW, children: ["nam000006", "ide000006", "nts000006", "sub000006"] },
    nam000006: { string: "Name:: Six" },
    ide000006: { string: "An idea" },
    nts000006: { string: "Notes", children: [] },
    sub000006: { string: DRAW, children: [] },
  });
  assert.deepEqual(drawingFaceUids(s.pullBlock("drw000006"), s.pullBlock, "all"), ["ide000006"]);
  assert.deepEqual(drawingFaceUids(s.pullBlock("drw000006"), s.pullBlock, "notes"), []);
  const [card] = makeEmbedAnchor({ ref: "((drw000006))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const w = world({ store: s, scene: [card], mode: "all" });
  w.layer.flip({ id: card.id, back: { kind: "drawing", uid: "drw000006" } });
  assert.deepEqual(w.rendered, ["ide000006"]);
  w.layer.dispose();

  // notes mode, no Notes: Click to write, then the person turns to References before the write lands
  const t = makeStore({ drw000007: { string: DRAW, children: [] } });
  const [card7] = makeEmbedAnchor({ ref: "((drw000007))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const w7 = world({ store: t, scene: [card7] });
  w7.layer.flip({ id: card7.id, back: { kind: "drawing", uid: "drw000007" } });
  const back = w7.backs()[0];
  fire(back.findAll("plexus-flip-new")[0], "click");
  fire(back.findAll("plexus-flip-tab")[1], "click");
  await w7.tick();
  assert.equal(w7.layer.faceOf(card7.id), "refs");
  assert.deepEqual(w7.rendered, [], "the Notes editor is not mounted into the References face");
  assert.ok(t.pullBlock("drw000007").children.some((c) => c.string === "Notes"), "the write itself still happened");
  w7.layer.dispose();
});

test("header buttons: Open drawing opens the nested drawing, Open opens its Notes, Flip back turns it over; a plain note has no Open drawing", async () => {
  const s = nestedStore();
  s.map.set("plain0001", { uid: "plain0001", string: "Plain note", children: [] });
  const [card] = makeEmbedAnchor({ ref: "((drw000001))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const shape = rect("shp", 400, 0, { link: "((plain0001))" });
  const w = world({ store: s, scene: [card, shape] });
  w.layer.flip({ id: card.id, back: { kind: "drawing", uid: "drw000001" } });
  const back = w.backs()[0];
  const order = back.findAll("plexus-flip-tools")[0].children.map((b) => b.className);
  assert.deepEqual(order, ["plexus-flip-zoom", "plexus-flip-open-drawing", "plexus-flip-open", "plexus-flip-close"]);
  for (const b of back.findAll("plexus-flip-tools")[0].children) {
    assert.equal(b.getAttribute("type"), "button", "real buttons: keyboard reachable");
    assert.ok(b.getAttribute("aria-label"), `${b.className} has an accessible name`);
  }
  fire(back.findAll("plexus-flip-open-drawing")[0], "click");
  fire(back.findAll("plexus-flip-open")[0], "click");
  assert.deepEqual(w.opened, [["drawing", "drw000001"], ["full", "nts000001"]]);
  fire(back.findAll("plexus-flip-close")[0], "click");
  await w.tick();
  assert.equal(w.layer.isFlipped(card.id), false);
  w.layer.flip({ id: "shp", back: { kind: "note", uid: "plain0001" } });
  const plain = w.backs().at(-1);
  assert.equal(plain.findAll("plexus-flip-open-drawing").length, 0);
  assert.equal(plain.findAll("plexus-flip-close").length, 1);
  w.layer.dispose();
});

test("alias links [label](((uid))) resolve like plain block links: to a nested drawing, a note, or a region", () => {
  const s = makeStore({
    drw000008: { string: DRAW, children: [] },
    note00008: { string: "A note" },
    regn00008: { string: "{{[[plexus-region]]}}" },
  });
  assert.deepEqual(backLink("[Card](((drw000008)))"), { kind: "block", uid: "drw000008", ref: "((drw000008))" });
  assert.equal(backLink("[x](https://example.com)").kind, "other");
  const toDrawing = rect("a", 0, 0, { link: "[My card](((drw000008)))" });
  const toNote = rect("b", 0, 0, { link: "[read](((note00008)))" });
  const toRegion = rect("c", 0, 0, { link: "[zone](((regn00008)))" });
  const toUrl = rect("d", 0, 0, { link: "[site](https://example.com)" });
  const holder = rect("e");
  const bound = { ...baseElement("bt", "text", 0, 0, 80, 20), text: "My card", containerId: "e", link: "[My card](((drw000008)))" };
  const all = [toDrawing, toNote, toRegion, toUrl, holder, bound];
  assert.deepEqual(backOf(all, toDrawing, { pull: s.pullBlock }), { kind: "drawing", uid: "drw000008" });
  assert.deepEqual(backOf(all, toNote, { pull: s.pullBlock }), { kind: "note", uid: "note00008" });
  assert.deepEqual(backOf(all, toRegion, { pull: s.pullBlock }), { kind: "region" });
  assert.deepEqual(backOf(all, toUrl, { pull: s.pullBlock }), { kind: "blocked" });
  assert.deepEqual(backOf(all, holder, { pull: s.pullBlock }), { kind: "drawing", uid: "drw000008" });
  assert.deepEqual(backOf(all, toDrawing), { kind: "note", uid: "drw000008" }, "without a reader every block link is a note");
});

test("a markdown image flips to its source block's live editor and shows a dog-ear when the source has content", async () => {
  const s = makeStore({ mdsrc0001: { string: "## Heading", children: ["mdkid0001"] }, mdkid0001: { string: "- point" } });
  const img = { ...baseElement("img", "image", 0, 0, 300, 200), link: "((mdsrc0001))", customData: { plexusMd: { uid: "mdsrc0001", hash: "h", width: 300, style: "plain" } } };
  assert.deepEqual(backOf([img], img, { pull: s.pullBlock }), { kind: "note", uid: "mdsrc0001" });
  const w = world({ store: s, scene: [img] });
  w.settle();
  assert.equal(w.layer.badgeCount(), 1);
  const acts = createFlipCardActions({
    doc: {},
    native: { activeEditor: () => ({ app: { getSceneElementsIncludingDeleted: () => [img], state: {} }, drawingUid: "parentDrw" }), selectedElementIds: () => ["img"] },
    host: { graphName: () => "g", pullBlock: s.pullBlock, createBlock: s.createBlock },
    api: { data: { pull: () => null } },
    toaster: { show: () => {} },
    guard: { guardedWrite: () => true },
    getLayer: () => w.layer,
  });
  assert.equal(acts.flipSelection(), true);
  assert.deepEqual(w.rendered, ["mdsrc0001"]);
  assert.equal(s.map.size, 2, "flipping wrote nothing");
  w.layer.dispose();
});

test("nested drawing cards flip through the actions, a drawing above this one is refused, and Flip all includes them", () => {
  const s = makeStore({
    anc000009: { string: DRAW, children: [] },
    drw000009: { string: DRAW, children: ["nts000009"] },
    nts000009: { string: "Notes", children: ["bod000009"] },
    bod000009: { string: "text" },
  });
  const [ok] = makeEmbedAnchor({ ref: "((drw000009))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const [up] = makeEmbedAnchor({ ref: "((anc000009))", label: "", x: 300, y: 0, width: 240, height: 160 });
  const flipped = [];
  const toasts = [];
  let sel = [ok.id];
  const layer = { isFlipped: () => false, flip: (u) => { flipped.push(u.back); return true; }, flipBack: () => {}, flippedIds: () => [], isVisible: () => true, viewCentre: () => ({ x: 0, y: 0 }) };
  const acts = createFlipCardActions({
    doc: {},
    native: { activeEditor: () => ({ app: { getSceneElementsIncludingDeleted: () => [ok, up], state: {} }, drawingUid: "parentDrw" }), selectedElementIds: () => sel },
    host: { graphName: () => "g", pullBlock: s.pullBlock, createBlock: s.createBlock },
    api: { data: { pull: (_p, [, uid]) => (uid === "parentDrw" ? { ":block/parents": [{ ":block/uid": "anc000009" }] } : null) } },
    toaster: { show: (m) => toasts.push(m) },
    guard: { guardedWrite: () => true },
    getLayer: () => layer,
  });
  acts.flipSelection();
  assert.deepEqual(flipped, [{ kind: "drawing", uid: "drw000009" }]);
  sel = [up.id];
  acts.flipSelection();
  assert.equal(flipped.length, 1);
  assert.equal(toasts.at(-1), "This block cannot flip here");
  flipped.length = 0;
  acts.flipAll();
  assert.deepEqual(flipped, [{ kind: "drawing", uid: "drw000009" }]);
});

test("peek and export of a nested drawing never show Name::, roam/meta::, Plexus containers, drawing blocks or the Notes title", () => {
  const s = makeStore({
    drw000010: { string: DRAW, children: ["nam000010", "met000010", "reg000010", "nts000010", "own000010", "sub000010"] },
    nam000010: { string: "Name:: Deep Card" },
    met000010: { string: "roam/meta::", children: ["mk0000010"] },
    mk0000010: { string: "secret:: meta" },
    reg000010: { string: "{{[[plexus-regions]]}}", children: ["rg0000010"] },
    rg0000010: { string: "region payload" },
    sub000010: { string: DRAW, children: ["sn0000010"] },
    sn0000010: { string: "Name:: Inner Drawing" },
    own000010: { string: "Own block" },
    nts000010: { string: "Notes", children: ["l1a000010", "mac000010", "ind000010"] },
    l1a000010: { string: "Level 1", children: ["l2a000010"] },
    l2a000010: { string: "Level 2", children: ["l3a000010"] },
    l3a000010: { string: "Level 3", children: ["l4a000010"] },
    l4a000010: { string: "Level 4" },
    mac000010: { string: "{{[[plexus-cards]]}}", children: ["mc0000010"] },
    mc0000010: { string: "card payload" },
    ind000010: { string: DRAW, children: ["in0000010"] },
    in0000010: { string: "Name:: Under Notes" },
  });
  const [card] = makeEmbedAnchor({ ref: "((drw000010))", label: "", x: 0, y: 0, width: 240, height: 160 });
  const leak = /Name|roam\/meta|secret|plexus|payload|Inner Drawing|Under Notes|^Notes$/;

  const notesMode = exportBacks({ elements: [card], pull: s.pullBlock, mode: "notes" }).cards[0];
  assert.equal(notesMode.label, "Deep Card");
  assert.deepEqual(notesMode.lines, ["Level 1", "  Level 2", "    Level 3", "      Level 4"]);
  const allMode = exportBacks({ elements: [card], pull: s.pullBlock, mode: "all" }).cards[0];
  assert.deepEqual(allMode.lines, ["Level 1", "  Level 2", "    Level 3", "      Level 4", "Own block"]);
  for (const line of [...notesMode.lines, ...allMode.lines]) assert.doesNotMatch(line.trim(), leak);

  const peekNotes = peekLines(s.pullBlock("drw000010"), "drawing", (u) => s.map.get(u)?.string ?? "", 8, { pull: s.pullBlock });
  const peekAll = peekLines(s.pullBlock("drw000010"), "drawing", (u) => s.map.get(u)?.string ?? "", 8, { pull: s.pullBlock, mode: "all" });
  assert.deepEqual(peekNotes, ["Level 1"]);
  assert.deepEqual(peekAll, ["Level 1", "Own block"]);
  const content = drawingBackContent(s.pullBlock("drw000010"), s.pullBlock, "all");
  assert.deepEqual(content.blocks.map((b) => b.uid), ["l1a000010", "own000010"]);
  assert.equal(content.notesUid, "nts000010");

  // a shape linked to the nested drawing with no words of its own is labelled with the drawing's name
  const linked = rect("lnk", 0, 0, { link: "((drw000010))" });
  assert.equal(frontLabel([linked], linked, 60, { pull: s.pullBlock }), "Deep Card");
  assert.equal(frontLabel([linked], linked, 60), "Shape");
});

test("flip header CSS: buttons wrap on narrow cards, show a focus ring in light and dark, and every rule stays scoped", () => {
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  const head = /\.plexus-portal\.plexus-flip \.plexus-flip-head \{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.match(head, /flex-wrap: wrap/);
  assert.match(css, /\.plexus-portal\.plexus-flip \.plexus-flip-tabs \{[^}]*overflow: hidden/);
  for (const cls of ["tab", "zoom", "open", "open-drawing", "close", "use", "new"]) {
    assert.ok(css.includes(`.plexus-portal.plexus-flip .plexus-flip-${cls}:focus-visible`), `light focus ring for ${cls}`);
    assert.ok(css.includes(`.plexus-portal.plexus-flip[data-theme="dark"] .plexus-flip-${cls}:focus-visible`), `dark focus ring for ${cls}`);
    assert.ok(css.includes(`body.bt-theme-dark .plexus-portal.plexus-flip:not([data-theme="light"]) .plexus-flip-${cls}:focus-visible`), `bt dark focus ring for ${cls}`);
  }
  // every selector that names a flip class is scoped under .plexus-portal (optionally behind body.bt-theme-dark)
  for (const rule of css.match(/[^{}]+\{/g) ?? []) {
    if (!/plexus-flip-(open-drawing|close|tab|head|tools)/.test(rule)) continue;
    for (const sel of rule.replace("{", "").split(",").map((x) => x.trim()).filter(Boolean)) {
      assert.match(sel, /^(body\.bt-theme-dark |:root\.bp3-dark )?\.plexus-portal/, `scoped: ${sel}`);
    }
  }
});
