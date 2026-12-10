import assert from "node:assert/strict";
import test from "node:test";

import { createRegionRefRenderer } from "../src/view/regionref.js";
import { parseRegion, serializeRegion } from "../src/model/region.js";
import { baseElement } from "../src/model/embeds.js";
import { VIEW_EXPORT_PADDING, exportBounds } from "../src/model/scene.js";
import { makeDom } from "./viewer-dom.js";

const regionUid = "reg000001";
const otherUid = "reg000002";
const elements = [
  { ...baseElement("rect-a", "rectangle", 100, 100, 220, 140), link: "[[Page A]]" },
  baseElement("rect-b", "rectangle", 420, 120, 160, 100),
  { ...baseElement("fr1", "frame", 0, 0, 700, 400), name: "One" },
];
const regionString = serializeRegion({ kind: "area", drawingUid: "drw000001", ids: ["rect-a"], pad: 10, caption: "Cap" });
const otherString = serializeRegion({ kind: "area", drawingUid: "drw000001", ids: ["rect-b"], pad: 10, caption: "Legend" });
const cb = exportBounds(elements, {});
const EW = Math.round(cb[2] - cb[0] + 2 * VIEW_EXPORT_PADDING);
const EH = Math.round(cb[3] - cb[1] + 2 * VIEW_EXPORT_PADDING);
const wait = (ms = 8) => new Promise((resolve) => setTimeout(resolve, ms));

function setup({ extraBlocks = 0, overrides = {} } = {}) {
  const dom = makeDom();
  const { doc, makeEl } = dom;
  const writes = [];
  const peeks = [];
  const pages = [];
  const side = [];
  const creates = [];
  const updates = [];
  const deletes = [];
  const toasts = [];
  let made = 0;
  let renders = 0;
  let hash = "abcd1234";
  const store = new Map();
  const cache = {
    peek: (key) => { peeks.push(key); return store.get(key) ?? (key.includes("|svg") ? { url: "blob:x", w: 400, h: 300 } : null); },
    get: async (key) => store.get(key) ?? null,
    put: async (key, _blob, { w, h }) => { store.set(key, { url: `blob:${store.size}`, w, h }); },
    delete: async (key) => { store.delete(key); },
  };
  const cold = { renderDrawing: async () => { renders += 1; return { canvas: {}, naturalWidth: EW, naturalHeight: EH, settled: true }; } };
  const blocks = [];
  const nodes = new Map();
  const strings = new Map([[regionUid, regionString], [otherUid, otherString]]);
  for (let i = 0; i <= extraBlocks; i += 1) {
    const blockUid = `blk00000${i + 1}`;
    strings.set(blockUid, `see ((${regionUid}))`);
    const parent = makeEl("p");
    const btn = makeEl("button");
    parent.append(btn);
    doc.body.append(parent);
    const refEl = makeEl("span");
    refEl.parentElement = { id: blockUid };
    refEl.closest = () => ({ id: `block-input-x-outer000${i + 1}` });
    btn.closest = (sel) => (sel === ".rm-block-ref[data-uid]" ? refEl : null);
    nodes.set(btn, regionUid);
    nodes.set(refEl.parentElement, blockUid);
    blocks.push({ blockUid, btn, parent });
  }
  let stored = { ...overrides };
  const kids = [regionUid, otherUid];
  const host = {
    blockUidFromNode: (n) => nodes.get(n) ?? null,
    pullBlock: (uid) => ({ uid, string: uid === "cont00001" ? "{{[[plexus-regions]]}}" : strings.get(uid) ?? "", children: uid === "cont00001" ? kids.map((k) => ({ uid: k, string: strings.get(k) })) : [] }),
    drawing: () => ({ uid: "drw000001", elements, hash, appState: {} }),
    labelSource: () => ({ string: "", pageTitle: "Page" }),
    regionsOf: () => [regionUid, otherUid].map((uid) => ({ uid, string: strings.get(uid), region: { ...(uid === regionUid ? { kind: "area" } : { kind: "area" }), supported: true, drawingUid: "drw000001", caption: uid === otherUid ? "Legend" : "Cap", ids: ["rect-a"], pad: 10 } })),
  };
  const api = {
    graph: { name: "g" },
    util: { generateUID: () => `new00000${++made}` },
    data: {
      pull: (pattern, eid) => {
        if (eid[0] === ":node/title") return { ":block/uid": "pg0000001" };
        if (pattern.includes(":block/_children") && kids.includes(eid[1])) return { ":block/uid": eid[1], ":block/_children": [{ ":block/uid": "cont00001", ":block/string": "{{[[plexus-regions]]}}" }] };
        return null;
      },
      q: (_query, uid) => [...strings].filter(([, text]) => text.includes(`((${uid}))`)).map(([u]) => [u]),
      block: {
        create: async ({ location, block }) => {
          creates.push({ location, block });
          strings.set(block.uid, block.string);
          const at = Number.isInteger(location.order) ? location.order : kids.length;
          kids.splice(at, 0, block.uid);
        },
        update: async ({ block }) => { updates.push(block); strings.set(block.uid, block.string); },
        delete: async ({ block }) => {
          deletes.push(block.uid);
          strings.delete(block.uid);
          const at = kids.indexOf(block.uid);
          if (at >= 0) kids.splice(at, 1);
        },
      },
    },
    ui: { mainWindow: { openPage: (x) => pages.push(x), openBlock: (x) => pages.push(x) }, rightSidebar: { addWindow: (x) => side.push(x) } },
  };
  const setRefOverride = async (b, r, patch) => {
    writes.push([b, r, patch]);
    const next = { ...(stored[`${b}|${r}`] ?? {}) };
    for (const [k, v] of Object.entries(patch)) { if (v == null) delete next[k]; else next[k] = v; }
    const { [`${b}|${r}`]: _gone, ...rest } = stored;
    stored = Object.keys(next).length ? { ...rest, [`${b}|${r}`]: next } : rest;
  };
  const r = createRegionRefRenderer({
    host, cache, cold, doc, api,
    getSettings: () => ({ figureHeight: 360, openInSidebar: false, refOverrides: stored }),
    onOpen: () => {}, setRefOverride, hoverDelayMs: 0,
    canvasToBlob: async () => ({ size: 1 }),
    toaster: { show: (message, opts) => toasts.push([message, opts]) },
  });
  return {
    dom, r, blocks, writes, peeks, pages, side, creates, updates, deletes, toasts, strings, kids,
    stored: () => stored,
    renders: () => renders,
    setHash: (h) => { hash = h; },
    rootOf: (i = 0) => blocks[i].parent.children[1],
  };
}

const bySel = (root, cls) => {
  const walk = (n) => {
    for (const c of n.children ?? []) {
      if (c.classes?.has(cls)) return c;
      const hit = walk(c);
      if (hit) return hit;
    }
    return null;
  };
  return walk(root);
};
const barBtn = (root, id) => bySel(root, `plexus-embedbar-btn--${id}`);
const hoverBar = async (dom, root) => {
  dom.fire(root, "pointermove", { target: root, clientX: 1, clientY: 1 });
  await wait();
};
const openLens = async (dom, root) => {
  await hoverBar(dom, root);
  dom.fire(barBtn(root, "lens"), "click");
  await wait();
};
const wheel = (dom, root, extra) => dom.fire(root, "wheel", { target: root, deltaY: 100, altKey: true, ...extra });

test("the Lens button renders the whole drawing once; slider steps and a second embed reuse it; a new edit renders again", async () => {
  const t = setup({ extraBlocks: 1 });
  t.r.claim(t.blocks[0].btn);
  t.r.claim(t.blocks[1].btn);
  const root = t.rootOf(0);
  await openLens(t.dom, root);
  assert.ok(root.classes.has("plexus-lens-on"));
  assert.equal(t.renders(), 1);
  const img = bySel(root, "plexus-lens-img");
  const before = img.style.transform;
  for (let i = 0; i < 5; i += 1) wheel(t.dom, root);
  assert.notEqual(img.style.transform, before);
  assert.equal(bySel(root, "plexus-lens-img"), img);
  await openLens(t.dom, t.rootOf(1));
  assert.ok(t.rootOf(1).classes.has("plexus-lens-on"));
  assert.equal(t.renders(), 1);
  t.setHash("ffff0000");
  t.r.refreshAll();
  await wait();
  assert.equal(t.renders(), 2);
});

test("Alt+scroll opens the lens and is kept from Roam; a plain scroll is left alone", async () => {
  const t = setup();
  t.r.claim(t.blocks[0].btn);
  const root = t.rootOf();
  const plain = wheel(t.dom, root, { altKey: false });
  assert.equal(plain.defaultPrevented, false);
  await wait();
  assert.equal(root.classes.has("plexus-lens-on"), false);
  const alt = wheel(t.dom, root);
  assert.equal(alt.defaultPrevented, true);
  assert.equal(alt.stopped, true);
  await wait();
  assert.ok(root.classes.has("plexus-lens-on"));
  const slider = bySel(root, "plexus-lens-slider");
  assert.equal(slider.value, "10");
  const press = t.dom.fire(root, "mousedown", { target: slider });
  assert.equal(press.defaultPrevented, false);
});

const keepIt = async (t, steps = 1) => {
  t.r.claim(t.blocks[0].btn);
  await openLens(t.dom, t.rootOf());
  for (let i = 0; i < steps; i += 1) wheel(t.dom, t.rootOf());
  t.dom.fire(bySel(t.rootOf(), "plexus-lens-keep"), "click");
  await wait();
};

test("Keep on the lens makes a region next to the shown one and points the embed block at it", async () => {
  const t = setup();
  await keepIt(t);
  assert.equal(t.creates.length, 1);
  const made = t.creates[0];
  assert.equal(made.location["parent-uid"], "cont00001");
  assert.equal(made.location.order, 1);
  assert.deepEqual(t.kids, [regionUid, made.block.uid, otherUid]);
  const kept = parseRegion(made.block.string);
  assert.equal(kept.kind, "area");
  assert.deepEqual(kept.ids, ["rect-a"]);
  assert.ok(kept.pad > 10);
  assert.equal(kept.caption, `Cap (padding ${kept.pad})`);
  assert.deepEqual(t.updates, [{ uid: "blk000001", string: `see ((${made.block.uid}))` }]);
  assert.equal(t.toasts.length, 1);
  assert.equal(t.toasts[0][0], `Kept as region Cap (padding ${kept.pad})`);
  assert.equal(t.toasts[0][1].action.label, "Undo");
  assert.equal(t.rootOf().classes.has("plexus-lens-on"), false);
});

test("Keep carries the embed's display choices to the new reference and drops show and vpad", async () => {
  const t = setup({ overrides: { [`blk000001|${regionUid}`]: { size: "l", align: "center", show: "whole", vpad: 30 } } });
  await keepIt(t);
  const uid = t.creates[0].block.uid;
  assert.deepEqual(t.stored()[`blk000001|${uid}`], { size: "l", align: "center" });
  assert.equal(t.stored()[`blk000001|${regionUid}`], undefined);
});

test("keeping the same padding twice reuses the region block", async () => {
  const t = setup({ extraBlocks: 1 });
  await keepIt(t);
  t.strings.set("blk000002", `see ((${regionUid}))`);
  t.r.claim(t.blocks[1].btn);
  await openLens(t.dom, t.rootOf(1));
  wheel(t.dom, t.rootOf(1));
  t.dom.fire(bySel(t.rootOf(1), "plexus-lens-keep"), "click");
  await wait();
  assert.equal(t.creates.length, 1);
  assert.deepEqual(t.updates.map((u) => u.string), [`see ((${t.creates[0].block.uid}))`, `see ((${t.creates[0].block.uid}))`]);
});

test("Keep when the block no longer holds the region ref changes nothing and says so", async () => {
  const t = setup();
  t.strings.set("blk000001", "something else");
  await keepIt(t);
  assert.equal(t.creates.length, 0);
  assert.equal(t.updates.length, 0);
  assert.equal(t.toasts[0][0], "This block no longer shows that region");
});

test("a failed rewrite removes the region Keep just made", async () => {
  const t = setup();
  const original = t.strings.get("blk000001");
  t.r.claim(t.blocks[0].btn);
  await openLens(t.dom, t.rootOf());
  wheel(t.dom, t.rootOf());
  const calls = t.updates;
  t.updates.push = () => { throw new Error("offline"); };
  t.dom.fire(bySel(t.rootOf(), "plexus-lens-keep"), "click");
  await wait();
  assert.equal(calls.length, 0);
  assert.equal(t.deletes.length, 1);
  assert.equal(t.strings.get("blk000001"), original);
  assert.equal(t.toasts[0][1].kind, "error");
});

test("Undo puts the block string and display choices back and deletes the region it made", async () => {
  const t = setup({ overrides: { [`blk000001|${regionUid}`]: { size: "l", vpad: 30 } } });
  await keepIt(t);
  const uid = t.creates[0].block.uid;
  t.toasts[0][1].action.run();
  await wait();
  assert.equal(t.strings.get("blk000001"), `see ((${regionUid}))`);
  assert.deepEqual(t.deletes, [uid]);
  assert.deepEqual(t.stored()[`blk000001|${regionUid}`], { size: "l", vpad: 30 });
  assert.equal(t.stored()[`blk000001|${uid}`], undefined);
});

test("Undo keeps a region another block references", async () => {
  const t = setup();
  await keepIt(t);
  const uid = t.creates[0].block.uid;
  t.strings.set("other0001", `also ((${uid}))`);
  t.toasts[0][1].action.run();
  await wait();
  assert.equal(t.strings.get("blk000001"), `see ((${regionUid}))`);
  assert.deepEqual(t.deletes, []);
});

test("sliding the lens all the way out keeps the whole drawing as a display choice, not a region", async () => {
  const t = setup();
  t.r.claim(t.blocks[0].btn);
  await openLens(t.dom, t.rootOf());
  for (let i = 0; i < 12; i += 1) wheel(t.dom, t.rootOf());
  t.dom.fire(bySel(t.rootOf(), "plexus-lens-keep"), "click");
  await wait();
  assert.equal(t.creates.length, 0);
  assert.equal(t.updates.length, 0);
  assert.equal(t.writes.length, 1);
  assert.equal(t.writes[0][2].show, "whole");
});

test("the Show picker changes the view for the session, and Keep writes it the way the options form does", async () => {
  const t = setup();
  t.r.claim(t.blocks[0].btn);
  await hoverBar(t.dom, t.rootOf());
  t.dom.fire(barBtn(t.rootOf(), "view"), "click");
  const menu = bySel(t.rootOf(), "plexus-embedbar-menu");
  const labels = menu.children.map((c) => c.textContent);
  assert.deepEqual(labels, ["This region", "Whole drawing", "Frame: One", "Region: Legend"]);
  t.dom.fire(menu.children[1], "click");
  await wait();
  assert.equal(t.writes.length, 0);
  assert.ok(t.peeks.some((k) => k.includes("|view:whole:")));
  await hoverBar(t.dom, t.rootOf());
  t.dom.fire(barBtn(t.rootOf(), "keep"), "click");
  await wait();
  assert.deepEqual(t.writes, [["blk000001", regionUid, { vpad: null, show: "whole", frame: null }]]);
  await hoverBar(t.dom, t.rootOf());
  assert.equal(barBtn(t.rootOf(), "keep"), null);
});

test("choosing another saved region shows it for the session only and never rewrites the block", async () => {
  const t = setup();
  t.r.claim(t.blocks[0].btn);
  await hoverBar(t.dom, t.rootOf());
  t.dom.fire(barBtn(t.rootOf(), "view"), "click");
  t.dom.fire(bySel(t.rootOf(), "plexus-embedbar-menu").children[3], "click");
  await wait();
  assert.ok(t.peeks.some((k) => k.includes(`|view:ref:${otherUid}`)));
  await hoverBar(t.dom, t.rootOf());
  assert.equal(barBtn(t.rootOf(), "keep"), null);
  t.dom.fire(barBtn(t.rootOf(), "view"), "click");
  const menu = bySel(t.rootOf(), "plexus-embedbar-menu");
  assert.equal(menu.children[3].getAttribute("aria-checked"), "true");
  t.dom.fire(menu.children[0], "click");
  await wait();
  assert.ok(!t.rootOf().classes.has("plexus-lens-on"));
  assert.equal(t.writes.length, 0);
});

test("keyboard focus shows the bar at once; Copy ref copies the block ref; Open in sidebar opens the region there", () => {
  const copied = [];
  const opened = [];
  const dom = makeDom();
  const parent = dom.makeEl("p");
  const btn = dom.makeEl("button");
  parent.append(btn);
  dom.doc.body.append(parent);
  const refEl = dom.makeEl("span");
  refEl.parentElement = { id: "blk000001" };
  refEl.closest = () => null;
  btn.closest = (sel) => (sel === ".rm-block-ref[data-uid]" ? refEl : null);
  const nodes = new Map([[btn, regionUid], [refEl.parentElement, "blk000001"]]);
  const r = createRegionRefRenderer({
    host: {
      blockUidFromNode: (n) => nodes.get(n) ?? null,
      pullBlock: (uid) => ({ uid, string: uid === regionUid ? regionString : `see ((${regionUid}))`, children: [] }),
      drawing: () => ({ uid: "drw000001", elements, hash: "h1", appState: {} }),
      labelSource: () => ({ string: "", pageTitle: "Page" }),
    },
    cache: { peek: (k) => (k.includes("|svg") ? { url: "blob:x", w: 400, h: 300 } : null), get: async () => null, put: async () => {}, delete: async () => {} },
    cold: { renderDrawing: async () => null },
    doc: dom.doc, getSettings: () => ({ refOverrides: {} }), onOpen: (uid, o) => opened.push([uid, o]),
    hoverDelayMs: 250, copyText: (text) => { copied.push(text); },
  });
  r.claim(btn);
  const root = parent.children[1];
  dom.fire(root, "focusin", { target: root });
  assert.ok(bySel(root, "plexus-embedbar"));
  dom.fire(barBtn(root, "copy"), "click");
  dom.fire(barBtn(root, "sidebar"), "click");
  assert.deepEqual(copied, [`((${regionUid}))`]);
  assert.deepEqual(opened, [[regionUid, { sidebar: true }]]);
  dom.fire(root, "focusout", { target: root, relatedTarget: dom.doc.body });
  assert.equal(bySel(root, "plexus-embedbar"), null);
  r.releaseAll();
});

test("links in the lensed view open their page; Shift opens it in the sidebar", async () => {
  const t = setup();
  t.r.claim(t.blocks[0].btn);
  await openLens(t.dom, t.rootOf());
  const mark = bySel(t.rootOf(), "plexus-lens-mark");
  assert.equal(mark.getAttribute("aria-label"), "Page A");
  t.dom.fire(mark, "click", { shiftKey: false });
  t.dom.fire(mark, "click", { shiftKey: true });
  assert.deepEqual(t.pages, [{ page: { uid: "pg0000001" } }]);
  assert.deepEqual(t.side, [{ window: { type: "outline", "block-uid": "pg0000001" } }]);
});

test("a lens stays out for the session when the embed redraws; Escape closes it; releaseAll removes bar, lens and state", async () => {
  const t = setup();
  t.r.claim(t.blocks[0].btn);
  await openLens(t.dom, t.rootOf());
  wheel(t.dom, t.rootOf());
  t.r.refreshAll();
  await wait();
  const root = t.rootOf();
  assert.ok(root.classes.has("plexus-lens-on"));
  assert.equal(bySel(root, "plexus-lens-slider").value, "40");
  const esc = t.dom.fire(root, "keydown", { key: "Escape", target: root });
  assert.equal(esc.defaultPrevented, true);
  assert.equal(root.classes.has("plexus-lens-on"), false);
  t.r.refreshAll();
  await wait();
  assert.equal(t.rootOf().classes.has("plexus-lens-on"), false);
  await openLens(t.dom, t.rootOf());
  t.r.releaseAll();
  assert.equal(t.blocks[0].parent.children.length, 1);
  assert.equal(bySel(t.dom.doc.body, "plexus-embedbar"), null);
});
