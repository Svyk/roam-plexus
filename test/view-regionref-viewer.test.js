import assert from "node:assert/strict";
import test from "node:test";

import { createRegionRefRenderer } from "../src/view/regionref.js";
import { serializeRegion } from "../src/model/region.js";
import { baseElement } from "../src/model/embeds.js";
import { makeDom } from "./viewer-dom.js";
import { uiIconSvg } from "../src/model/ui-icons.js";

const regionUid = "reg000001";
const elements = [
  baseElement("rect-a", "rectangle", 100, 100, 220, 140),
  baseElement("rect-b", "rectangle", 420, 120, 160, 100),
  { ...baseElement("fr1", "frame", 0, 0, 700, 400), name: "One" },
];
const regionString = serializeRegion({ kind: "area", drawingUid: "drw000001", ids: ["rect-a"], pad: 10, caption: "Cap" });
const wait = (ms = 8) => new Promise((resolve) => setTimeout(resolve, ms));

// blocks: [{ blockUid, btn }] for each claimed reference; every one shows the same region.
function setup({ overrides = {}, withSetter = true, openForm, extraBlocks = 0, settings = {} } = {}) {
  const dom = makeDom();
  const { doc, makeEl } = dom;
  const writes = [];
  const peeks = [];
  const opened = [];
  const cache = {
    peek: (key) => { peeks.push(key); return key.includes("|svg") ? { url: "blob:x", w: 400, h: 300 } : null; },
    get: async () => null, put: async () => {}, delete: async () => {},
  };
  const blocks = [];
  const nodes = new Map();
  for (let i = 0; i <= extraBlocks; i += 1) {
    const blockUid = `blk00000${i + 1}`;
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
  const host = {
    blockUidFromNode: (n) => nodes.get(n) ?? null,
    pullBlock: (uid) => ({ uid, string: uid === regionUid ? regionString : `see ((${regionUid}))`, children: [] }),
    drawing: () => ({ uid: "drw000001", elements, hash: "abcd1234", appState: {} }),
    labelSource: () => ({ string: "", pageTitle: "Page" }),
  };
  const setRefOverride = withSetter ? async (b, r, patch) => {
    writes.push([b, r, patch]);
    const next = { ...(stored[`${b}|${r}`] ?? {}) };
    for (const [k, v] of Object.entries(patch)) { if (v == null) delete next[k]; else next[k] = v; }
    stored = { ...stored, [`${b}|${r}`]: next };
  } : null;
  const r = createRegionRefRenderer({
    host, cache, cold: { renderDrawing: async () => null },
    getSettings: () => ({ figureHeight: 360, openInSidebar: false, refOverrides: stored, ...settings }),
    onOpen: (uid, o) => opened.push([uid, o]), doc, setRefOverride, openForm, hoverDelayMs: 0,
  });
  return { dom, r, blocks, writes, peeks, opened, rootOf: (i = 0) => blocks[i].parent.children[1] };
}

const imgOf = (root) => root.children.find((c) => c.tag === "img");
const toolsOf = (root) => root.children.find((c) => c.classes.has("plexus-embedbar"));
const barButton = (root, id) => toolsOf(root)?.children.find((c) => c.classes.has(`plexus-embedbar-btn--${id}`));
const handleOf = (root) => root.children.find((c) => c.classes.has("plexus-resize"));
const lightboxes = (dom) => dom.doc.body.children.filter((c) => c.classes.has("plexus-lightbox"));

// The hover tools are built on the first pointer move, key press or press on the embed, not at paint.
const engage = (dom, root) => dom.fire(root, "pointermove", { target: root, clientX: 1, clientY: 1 });
const toolNodes = (root) => {
  const found = [];
  const walk = (n) => { for (const c of n.children ?? []) { if (c.classes.has("plexus-embedbar") || c.classes.has("plexus-resize")) found.push(c); walk(c); } };
  walk(root);
  return found;
};

test("a painted embed gets the shared hover bar after the hover delay and a resize handle; a link-mode embed never does", async () => {
  const { dom, r, blocks, rootOf } = setup();
  r.claim(blocks[0].btn);
  const root = rootOf();
  assert.equal(toolNodes(root).length, 0);
  engage(dom, root);
  assert.ok(handleOf(root));
  assert.equal(toolsOf(root), undefined);
  await wait();
  const ids = toolsOf(root).children.map((c) => [...c.classes].find((k) => k.startsWith("plexus-embedbar-btn--")).slice(21));
  assert.deepEqual(ids, ["view", "lens", "snip", "look", "sidebar", "open", "copy", "options"]);
  assert.equal(barButton(root, "lens").innerHTML, uiIconSvg("zoom-out", { size: 16 }));
  engage(dom, root);
  assert.equal(toolNodes(root).length, 2);
  const linked = setup({ overrides: { "blk000001|reg000001": { mode: "link" } } });
  linked.r.claim(linked.blocks[0].btn);
  engage(linked.dom, linked.rootOf());
  await wait();
  assert.equal(toolsOf(linked.rootOf()), undefined);
});

test("embedHoverBar off: hovering or focusing a painted embed shows no bar; the resize handle stays", async () => {
  const { dom, r, blocks, rootOf } = setup({ settings: { embedHoverBar: false } });
  r.claim(blocks[0].btn);
  const root = rootOf();
  engage(dom, root);
  dom.fire(root, "focusin", { target: root });
  await wait();
  assert.equal(toolsOf(root), undefined);
  assert.ok(handleOf(root));
  const on = setup({ settings: { embedHoverBar: true } });
  on.r.claim(on.blocks[0].btn);
  engage(on.dom, on.rootOf());
  await wait();
  assert.ok(toolsOf(on.rootOf()));
});

test("rendering 200 refs builds no hover-tool nodes until one is hovered; the bar is one element moved between embeds", async () => {
  const { dom, r, blocks, rootOf } = setup({ extraBlocks: 199 });
  assert.equal(blocks.length, 200);
  for (const b of blocks) r.claim(b.btn);
  let nodes = 0;
  for (let i = 0; i < blocks.length; i += 1) nodes += toolNodes(rootOf(i)).length;
  assert.equal(nodes, 0);
  engage(dom, rootOf(7));
  await wait();
  assert.equal(toolNodes(rootOf(7)).length, 2);
  assert.equal(toolNodes(rootOf(8)).length, 0);
  const first = toolsOf(rootOf(7));
  dom.fire(rootOf(7), "pointerleave", { target: rootOf(7) });
  engage(dom, rootOf(8));
  await wait();
  assert.equal(toolsOf(rootOf(7)), undefined);
  assert.equal(toolsOf(rootOf(8)), first);
});

test("a stored width sets the picture width; a stored Show choice gets its own cache key", () => {
  const w = setup({ overrides: { "blk000001|reg000001": { w: 300 } } });
  w.r.claim(w.blocks[0].btn);
  assert.equal(imgOf(w.rootOf()).style.width, "300px");
  assert.equal(imgOf(w.rootOf()).style.height, "auto");
  const whole = setup({ overrides: { "blk000001|reg000001": { show: "whole", vpad: 20 } } });
  whole.r.claim(whole.blocks[0].btn);
  assert.ok(whole.peeks.some((k) => k.includes("|view:whole::20")));
  const plain = setup();
  plain.r.claim(plain.blocks[0].btn);
  assert.ok(!plain.peeks.some((k) => k.includes("|view:")));
});

test("a frame choice that no longer exists falls back to the saved region", () => {
  const { r, blocks, peeks } = setup({ overrides: { "blk000001|reg000001": { show: "frame", frame: "gone-frame" } } });
  r.claim(blocks[0].btn);
  assert.ok(!peeks.some((k) => k.includes("|view:")));
});

test("the expand button opens the viewer; the click does not open the editor", async () => {
  const { dom, r, blocks, rootOf, opened } = setup();
  r.claim(blocks[0].btn);
  const root = rootOf();
  engage(dom, root);
  await wait();
  const look = barButton(root, "look");
  dom.fire(root, "mousedown", { target: look });
  const click = dom.fire(root, "click", { target: look });
  assert.equal(click.defaultPrevented, false);
  dom.fire(look, "click");
  await wait();
  assert.equal(lightboxes(dom).length, 1);
  assert.deepEqual(opened, []);
});

test("Space opens quick look, Shift+Space and Enter open the editor, Escape in the viewer returns focus to the embed", async () => {
  const { dom, r, blocks, rootOf, opened } = setup();
  r.claim(blocks[0].btn);
  const root = rootOf();
  const space = dom.fire(root, "keydown", { key: " ", target: root });
  assert.equal(space.defaultPrevented, true);
  await wait();
  assert.equal(lightboxes(dom).length, 1);
  assert.deepEqual(opened, []);
  dom.fire(lightboxes(dom)[0], "keydown", { key: "Escape" });
  assert.equal(lightboxes(dom).length, 0);
  assert.equal(dom.doc.activeElement, root);
  dom.fire(root, "keydown", { key: " ", shiftKey: true, target: root });
  dom.fire(root, "keydown", { key: "Enter", target: root });
  assert.equal(opened.length, 2);
});

test("a plexus:quicklook event with whole shows the whole drawing under its own cache key", async () => {
  const { dom, r, blocks, rootOf, peeks } = setup();
  r.claim(blocks[0].btn);
  dom.fire(rootOf(), "plexus:quicklook", { detail: { whole: true } });
  await wait();
  assert.equal(lightboxes(dom).length, 1);
  assert.ok(peeks.some((k) => k.includes("|view:whole::")));
});

test("the viewer's Open drawing button opens the region in the editor", async () => {
  const { dom, r, blocks, rootOf, opened } = setup();
  r.claim(blocks[0].btn);
  dom.fire(rootOf(), "plexus:quicklook", { detail: {} });
  await wait();
  const bar = lightboxes(dom)[0].children[1];
  dom.fire(bar.children.find((b) => b.textContent === "Open drawing"), "click");
  assert.deepEqual(opened, [[regionUid, { sidebar: false }]]);
});

test("a long press with a finger opens the viewer and the click after it is swallowed; moving cancels", async () => {
  const { dom, r, blocks, rootOf, opened } = setup();
  r.claim(blocks[0].btn);
  const root = rootOf();
  dom.fire(root, "pointerdown", { pointerType: "touch", clientX: 10, clientY: 10, target: root });
  dom.fire(root, "pointermove", { clientX: 40, clientY: 10 });
  await wait(560);
  assert.equal(lightboxes(dom).length, 0);
  dom.fire(root, "pointerdown", { pointerType: "pen", clientX: 10, clientY: 10, target: root });
  await wait(560);
  assert.equal(lightboxes(dom).length, 1);
  const click = dom.fire(root, "click", { target: root });
  assert.equal(click.defaultPrevented, true);
  assert.deepEqual(opened, []);
  const mouse = setup();
  mouse.r.claim(mouse.blocks[0].btn);
  mouse.dom.fire(mouse.rootOf(), "pointerdown", { pointerType: "mouse", clientX: 1, clientY: 1, target: mouse.rootOf() });
  await wait(560);
  assert.equal(lightboxes(mouse.dom).length, 0);
});

test("dragging the handle writes the width once, when the drag ends", async () => {
  const { dom, r, blocks, rootOf, writes } = setup();
  r.claim(blocks[0].btn);
  const root = rootOf();
  const img = imgOf(root);
  img.rect = { left: 0, top: 0, right: 200, bottom: 150, width: 200, height: 150 };
  engage(dom, root);
  const handle = handleOf(root);
  dom.fire(handle, "pointerdown", { pointerId: 1, clientX: 100, button: 0 });
  dom.fire(handle, "pointermove", { pointerId: 1, clientX: 130 });
  dom.fire(handle, "pointermove", { pointerId: 1, clientX: 160 });
  assert.equal(img.style.width, "260px");
  assert.equal(writes.length, 0);
  dom.fire(handle, "pointerup", { pointerId: 1 });
  await wait();
  assert.deepEqual(writes, [["blk000001", regionUid, { w: 260 }]]);
});

test("double-clicking the handle clears the width", async () => {
  const { dom, r, blocks, rootOf, writes } = setup({ overrides: { "blk000001|reg000001": { w: 300 } } });
  r.claim(blocks[0].btn);
  engage(dom, rootOf());
  dom.fire(handleOf(rootOf()), "dblclick", {});
  await wait();
  assert.deepEqual(writes, [["blk000001", regionUid, { w: null }]]);
});

test("Alt+Arrow resizes live and writes once after the last press", async () => {
  const { dom, r, blocks, rootOf, writes } = setup();
  r.claim(blocks[0].btn);
  const root = rootOf();
  const img = imgOf(root);
  img.rect = { left: 0, top: 0, right: 200, bottom: 150, width: 200, height: 150 };
  const press = (key, extra = {}) => dom.fire(root, "keydown", { key, altKey: true, target: root, ...extra });
  const first = press("ArrowRight");
  assert.equal(first.defaultPrevented, true);
  assert.equal(img.style.width, "210px");
  img.rect = { ...img.rect, width: 210 };
  press("ArrowRight", { shiftKey: true });
  assert.equal(img.style.width, "260px");
  assert.equal(writes.length, 0);
  await wait(450);
  assert.deepEqual(writes, [["blk000001", regionUid, { w: 260 }]]);
  const other = dom.fire(root, "keydown", { key: "Enter", altKey: true, target: root });
  assert.equal(other.defaultPrevented, false);
});

test("the options form lists frames, and Apply to all writes every copy on the page", async () => {
  const specs = [];
  const { dom, r, blocks, rootOf, writes } = setup({ extraBlocks: 1, openForm: (spec) => { specs.push(spec); return {}; } });
  r.claim(blocks[0].btn);
  r.claim(blocks[1].btn);
  dom.fire(rootOf(0), "plexus:embedoptions", {});
  const spec = specs[0];
  const show = spec.fields.find((f) => f.key === "show");
  assert.ok(show.options.some((o) => o.label === "Frame: One" && o.value === "frame:fr1"));
  assert.ok(show.options.some((o) => o.value === "whole"));
  const scope = spec.fields.find((f) => f.key === "scope");
  assert.match(scope.options[1].label, /All 2 copies/);
  await spec.onSubmit({ show: "frame:fr1", vpad: 30, scope: "all" });
  assert.deepEqual(writes.map((w) => w[0]).sort(), ["blk000001", "blk000002"]);
  assert.deepEqual(writes[0][2], { vpad: 30, show: "frame", frame: "fr1" });
  spec.onClose();
});

test("padding left at the region's own value is not stored, and one copy gives no scope question", async () => {
  const specs = [];
  const { dom, r, blocks, rootOf, writes } = setup({ openForm: (spec) => { specs.push(spec); return {}; } });
  r.claim(blocks[0].btn);
  dom.fire(rootOf(), "plexus:embedoptions", {});
  assert.equal(specs[0].fields.some((f) => f.key === "scope"), false);
  await specs[0].onSubmit({ show: "whole", vpad: 10, scope: "this" });
  assert.deepEqual(writes, [["blk000001", regionUid, { vpad: null, show: "whole", frame: null }]]);
});

test("the options form previews padding live after 120 ms, and Cancel puts the stored view back", async () => {
  const controls = [new EventTarget(), new EventTarget()];
  controls[0].value = "region";
  controls[1].value = "10";
  const specs = [];
  const { dom, r, blocks, rootOf, writes, peeks } = setup({ openForm: (spec) => { specs.push(spec); return { el: { querySelectorAll: () => controls } }; } });
  r.claim(blocks[0].btn);
  dom.fire(rootOf(), "plexus:embedoptions", {});
  assert.equal(specs.length, 1);
  peeks.length = 0;
  controls[0].value = "whole";
  controls[1].value = "20";
  controls[1].dispatchEvent(new Event("input"));
  controls[1].dispatchEvent(new Event("input"));
  await wait(40);
  assert.ok(!peeks.some((k) => k.includes("|view:")), "nothing redraws before the 120 ms are up");
  await wait(140);
  assert.ok(peeks.some((k) => k.includes("|view:whole::20")), "the page shows the padding being typed");
  assert.equal(writes.length, 0, "a preview never writes");
  peeks.length = 0;
  specs[0].onClose();
  assert.ok(peeks.length > 0 && !peeks.some((k) => k.includes("|view:")), "Cancel redraws the stored view");
});

test("without a persistent writer a Show choice still applies for the session", async () => {
  const specs = [];
  const { dom, r, blocks, rootOf, peeks } = setup({ withSetter: false, openForm: (spec) => { specs.push(spec); return {}; } });
  r.claim(blocks[0].btn);
  dom.fire(rootOf(), "plexus:embedoptions", {});
  await specs[0].onSubmit({ show: "whole", vpad: 10, scope: "this" });
  assert.ok(peeks.some((k) => k.includes("|view:whole::")));
});

test("releaseAll closes the viewer and removes every node it added", async () => {
  const { dom, r, blocks, rootOf } = setup();
  r.claim(blocks[0].btn);
  dom.fire(rootOf(), "plexus:quicklook", { detail: {} });
  await wait();
  assert.equal(lightboxes(dom).length, 1);
  r.releaseAll();
  assert.equal(lightboxes(dom).length, 0);
  assert.equal(dom.doc.listeners.keydown?.length ?? 0, 0);
});
