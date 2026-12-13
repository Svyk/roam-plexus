import assert from "node:assert/strict";
import test from "node:test";

import { SETTING_IDS, createSettingsPanel, readSettings } from "../src/settings.js";
import { urlCardElements } from "../src/model/paste-tools.js";
import { urlCard } from "../src/model/url-card.js";
import { layoutAnchorLabel } from "../src/model/embeds.js";
import { createAgentTools } from "../src/agent-tools.js";
import { openInsertPicker } from "../src/view/insert-picker.js";
import { namedFrames } from "../src/model/browser-frame-fit.js";
import { addThumbnailCrops } from "../src/view/drawing-gallery.js";
import { createRenderRef } from "../src/render-ref.js";
import { renderSceneSvg } from "../src/model/scene-svg.js";
import { createPDF } from "../src/model/pdf-writer.js";
import { BINDING_ENABLED_KEY } from "../src/model/midpoint-snap.js";
import * as canvasprefsPack from "../src/packs/canvasprefs.js";

test("u059 settings: defaults, clamping, and Depot panel entries", () => {
  const empty = readSettings({ settings: { get: () => null } });
  assert.equal(empty.midpointSnap, false);
  assert.equal(empty.penStabilizerPreview, true);
  assert.equal(empty.fitOnResizeMode, "");
  assert.equal(empty.inputDevice, "trackpad");
  assert.equal(empty.middleDragZoom, false);
  assert.equal(empty.rememberedChoices, "{}");
  assert.equal(empty.figureWidth, 0);
  assert.equal(empty.cacheRetentionDays, 0);
  assert.equal(empty.pasteCanvasAs, "text");
  assert.equal(empty.mindMapFoldKeepsNested, false);
  assert.equal(empty.outlineHeadings, "off");
  assert.equal(empty.outlineHeadingDepth, 2);
  assert.equal(empty.outlineTemplate, "{{text}}");
  assert.equal(empty.outlineEdgeLabels, "off");
  assert.equal(empty.outlineForkOrder, "reading");
  assert.equal(empty.outlineEmbeds, false);
  assert.equal(empty.outlineAskOptions, true);
  assert.equal(empty.presentEditZoom, "keep");
  assert.equal(empty.presentFade, 0);
  assert.equal(empty.printIncludeFrames, undefined);
  assert.equal(empty.occlusionCardTemplate, "{{question}} {{tag}}");

  const custom = readSettings({
    settings: {
      get: (id) => ({
        [SETTING_IDS.midpointSnap]: true,
        [SETTING_IDS.penStabilizerPreview]: false,
        [SETTING_IDS.fitOnResizeMode]: "always",
        [SETTING_IDS.inputDevice]: "mouse",
        [SETTING_IDS.middleDragZoom]: true,
        [SETTING_IDS.figureWidth]: "30",
        [SETTING_IDS.cacheRetentionDays]: "90",
        [SETTING_IDS.pasteCanvasAs]: "link",
        [SETTING_IDS.printIncludeFrames]: false,
        [SETTING_IDS.presentEditZoom]: "125",
        [SETTING_IDS.presentFade]: "45",
      }[id] ?? null),
    },
  });
  assert.equal(custom.midpointSnap, true);
  assert.equal(custom.penStabilizerPreview, false);
  assert.equal(custom.fitOnResizeMode, "always");
  assert.equal(custom.inputDevice, "mouse");
  assert.equal(custom.middleDragZoom, true);
  assert.equal(custom.figureWidth, 80); // clamped up from 30
  assert.equal(custom.cacheRetentionDays, 90);
  assert.equal(custom.pasteCanvasAs, "link");
  assert.equal(custom.printIncludeFrames, false);
  assert.equal(custom.presentEditZoom, "125");
  assert.equal(custom.presentFade, 45);

  const panelIds = new Set(createSettingsPanel().settings.map((s) => s.id));
  for (const id of [SETTING_IDS.figureWidth, SETTING_IDS.cacheRetentionDays, SETTING_IDS.midpointSnap, SETTING_IDS.penStabilizerPreview, SETTING_IDS.inputDevice, SETTING_IDS.middleDragZoom, SETTING_IDS.pasteCanvasAs, SETTING_IDS.mindMapFoldKeepsNested, SETTING_IDS.occlusionCardTemplate]) {
    assert.ok(panelIds.has(id), `missing Depot panel setting ${id}`);
  }
});

test("urlCardElements stores href + urlTitle separately, handles ] and ) safely, and sizes for the rich card", () => {
  let n = 0;
  const measure = (s) => s.length * 8;
  const newId = () => `id${++n}`;
  const titled = urlCardElements({ url: "https://en.wikipedia.org/wiki/Foo_(bar)", title: "Spec [v2]", measure, newId }).elements;
  assert.equal(titled[0].customData.plexus.embed, "https://en.wikipedia.org/wiki/Foo_(bar)");
  assert.equal(titled[0].customData.plexus.urlTitle, "Spec [v2]");
  assert.ok(titled[0].width >= 240, "width fits monogram + rows");
  assert.ok(titled[0].height >= 96, "height fits rich card");
  const parsed = urlCard(titled[0].customData.plexus.embed, { title: titled[0].customData.plexus.urlTitle });
  assert.equal(parsed.title, "Spec [v2]");
  assert.equal(parsed.url, "https://en.wikipedia.org/wiki/Foo_(bar)");
  const fromMd = urlCard("[Spec [v2]](https://en.wikipedia.org/wiki/Foo_(bar))");
  assert.equal(fromMd.title, "Spec [v2]");
  assert.equal(fromMd.url, "https://en.wikipedia.org/wiki/Foo_(bar)");

  const bare = urlCardElements({ url: "https://example.com/docs/guide", measure, newId }).elements;
  assert.equal(bare[0].customData.plexus.embed, "https://example.com/docs/guide");
  assert.equal(urlCard(bare[0].customData.plexus.embed).domain, "example.com");
});

test("layoutAnchorLabel wraps without splitting [[page]] or ((uid)) tokens", () => {
  const laid = layoutAnchorLabel({
    label: "See ((abcdefghi)) and [[Some Page]] now",
    width: 300,
    height: 200,
    wrapAt: 18,
  });
  for (const line of laid.text.split("\n")) {
    assert.equal((line.match(/\(\(/g) || []).length, (line.match(/\)\)/g) || []).length, `unbalanced (( )) in "${line}"`);
  }
});

test("px_export_image renders vector SVG for a closed drawing and px_render_ref passes raster flag", async () => {
  const closedElements = [
    { id: "r1", type: "rectangle", x: 10, y: 20, width: 100, height: 60, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff", fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", opacity: 100, angle: 0, isDeleted: false },
  ];
  const calls = [];
  const tools = Object.fromEntries(createAgentTools({
    host: {
      pullBlock: () => null,
      drawing: (uid) => (uid === "closed123" ? { uid, elements: closedElements, appState: { viewBackgroundColor: "#ffffff" }, files: {} } : null),
    },
    publicApi: {
      apiVersion: 11,
      renderRef: async (ref, opts) => {
        calls.push({ ref, opts });
        return { ok: true, format: "svg", mime: "image/svg+xml", width: 120, height: 80, svg: "<svg></svg>", vector: !opts?.raster, raster: !!opts?.raster, uid: "closed123", kind: "drawing", open: false };
      },
    },
    api: {},
    scenes: { activeApp: () => null, activeUid: () => null },
    guard: {},
    native: { activeEditor: () => null },
  }).map((t) => [t.name, t]));

  const closedSvg = await tools.px_export_image.execute({ uid: "closed123", format: "svg", padding: 10 });
  assert.equal(closedSvg.ok, true);
  assert.equal(closedSvg.source, "saved");
  assert.equal(closedSvg.vector, true);
  assert.match(closedSvg.svg, /^<svg\b/);
  assert.match(closedSvg.svg, /<rect\b/);

  const refVec = await tools.px_render_ref.execute({ ref: "closed123", format: "svg" });
  assert.equal(refVec.ok, true);
  assert.equal(refVec.vector, true);
  assert.equal(refVec.raster, undefined);

  const refRaster = await tools.px_render_ref.execute({ ref: "closed123", format: "svg", raster: true });
  assert.equal(refRaster.ok, true);
  assert.equal(refRaster.raster, true);
  assert.equal(calls[1].opts.raster, true);
});

test("openInsertPicker shows a frame selector when frames are given and passes chosen frame to onChoose", () => {
  const makeNode = (tag) => {
    const n = {
      tag, children: [], listeners: {}, attrs: {}, style: {}, className: "", value: "", textContent: "",
      append(...cs) { this.children.push(...cs); },
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); },
      replaceChildren() { this.children = []; },
      remove() { this.removed = true; },
      focus() {},
    };
    return n;
  };
  const body = makeNode("body");
  const doc = { body, createElement: makeNode };
  let chosen = null;
  const frame = { id: "fr1", type: "frame", name: "Hero", x: 100, y: 100, width: 400, height: 300, isDeleted: false };
  openInsertPicker({
    doc,
    rows: [{ uid: "img000001", kind: "image", label: "Photo", url: "https://a/b.png" }],
    frames: namedFrames([frame]),
    onChoose: (c) => { chosen = c; },
  });
  const walk = (n) => [n, ...(n.children || []).flatMap(walk)];
  const select = walk(body).find((n) => n.tag === "select");
  assert.ok(select, "frame select should be rendered");
  select.value = "fr1";
  const input = walk(body).find((n) => n.tag === "input");
  input.listeners.keydown[0]({ key: "Enter", preventDefault() {}, stopPropagation() {} });
  assert.equal(chosen?.frame?.id, "fr1");
});

test("closed SVG falls back to raster when drawing images lack dataURL, and px_export_image warns + maps NOT_FOUND", async () => {
  const imgEl = { id: "im1", type: "image", fileId: "f1", x: 0, y: 0, width: 100, height: 80, isDeleted: false };
  const rectEl = { id: "r1", type: "rectangle", x: 0, y: 0, width: 50, height: 50, isDeleted: false };
  const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
  const renderRef = createRenderRef({
    host: {
      pullBlock: (uid) => (uid === "draw00001" ? { uid, string: "{{[[excalidraw]]}}" } : null),
      drawing: (uid) => (uid === "draw00001" ? { uid, elements: [imgEl], appState: {} } : null),
      isDrawingBlock: () => true,
    },
    scenes: { sceneOf: () => null },
    cold: {
      renderDrawing: async () => ({ canvas: {}, naturalWidth: 100, naturalHeight: 80, settled: true }),
    },
    canvasToBlob: async () => pngBlob,
    measureBlob: async () => ({ width: 100, height: 80 }),
  });
  const fallback = await renderRef("draw00001", { format: "svg" });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.raster, true);
  assert.notEqual(fallback.vector, true);

  const markerEl = { id: "mk1", type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false, customData: { plexus: { marker: true } } };
  const tools = Object.fromEntries(createAgentTools({
    host: {
      pullBlock: () => null,
      drawing: (uid) => (uid === "draw00001" ? { uid, elements: [imgEl, rectEl, markerEl], appState: {} } : null),
    },
    publicApi: { apiVersion: 11 },
    api: {},
    scenes: { activeApp: () => null, activeUid: () => null },
    guard: {},
    native: { activeEditor: () => null },
  }).map((t) => [t.name, t]));

  const withPlaceholder = await tools.px_export_image.execute({ uid: "draw00001", format: "svg" });
  assert.equal(withPlaceholder.ok, true);
  assert.equal(withPlaceholder.images?.placeholder, 1);
  assert.ok(withPlaceholder.warnings?.[0]?.includes("placeholder"));

  const markerOnly = await tools.px_export_image.execute({ uid: "draw00001", format: "svg", selection: ["mk1"] });
  assert.equal(markerOnly.ok, false);
  assert.equal(markerOnly.code, "NOT_FOUND");
});

test("canvasprefs wires midpoint snap on editor open and restores binding on close", () => {
  let openCb = null;
  let closeCb = null;
  const store = new Map([[BINDING_ENABLED_KEY, "0"]]);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const doc = { addEventListener() {}, removeEventListener() {}, documentElement: { className: "" }, body: { className: "" }, defaultView: { localStorage: storage } };
  const env = {
    doc,
    settings: () => ({ midpointSnap: true }),
    listen: () => () => {},
    onEditorOpen: (fn) => { openCb = fn; return () => {}; },
    onEditorClose: (fn) => { closeCb = fn; return () => {}; },
    live: () => [],
    editor: () => null,
  };
  const stop = canvasprefsPack.setup(env);
  const state = { isBindingEnabled: true };
  let unsubscribed = 0;
  const app = {
    state,
    getAppState: () => state,
    getSceneElementsIncludingDeleted: () => [],
    updateScene: ({ appState }) => { if (appState && "isBindingEnabled" in appState) state.isBindingEnabled = appState.isBindingEnabled; },
    onChangeEmitter: { on: () => () => { unsubscribed += 1; } },
  };
  openCb({ app, el: null });
  assert.equal(state.isBindingEnabled, false, "saved binding choice applied when editor opens");
  closeCb();
  assert.equal(unsubscribed, 1, "midpoint listener cleaned up on editor close");
  assert.equal(state.isBindingEnabled, true, "disposer restores prior binding state");
  stop();
});

test("scene-svg strips XML control chars, handles long strokes and malformed frames; pdf-writer guards <use> cycles", async () => {
  const longPts = Array.from({ length: 150000 }, (_, i) => [i * 0.01, Math.sin(i * 0.01) * 10]);
  const svgOut = renderSceneSvg([
    { id: "t1", type: "text", x: 0, y: 0, width: 100, height: 24, text: "Hi\u0000\u000b\u001fthere", fontSize: 16, fontFamily: 1, strokeColor: "#000", isDeleted: false },
    { id: "fd1", type: "freedraw", x: 0, y: 30, width: 1500, height: 20, points: longPts, strokeColor: "#000", strokeWidth: 2, isDeleted: false },
    { id: "frBad", type: "frame", x: Number.NaN, y: 0, width: 100, height: 100, name: "Bad", isDeleted: false },
  ], {}, {});
  assert.equal(svgOut.ok, true);
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(svgOut.svg));
  assert.ok(svgOut.svg.includes("Hithere"));

  const cyclicSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><defs><g id="a"><use href="#b"/><use href="#b"/></g><g id="b"><use href="#a"/><use href="#a"/></g></defs><use href="#a"/></svg>`;
  const pdf = await createPDF([cyclicSvg]);
  assert.ok(pdf instanceof Uint8Array && pdf.length > 50);
});

test("addThumbnailCrops preserves Drawing thumbnail anchor option on rows", () => {
  const blocks = {
    draw00001: {
      ":block/uid": "draw00001",
      ":block/string": "{{[[excalidraw]]}}",
      ":block/children": [{ ":block/uid": "meta00001", ":block/string": "roam/meta::", ":block/order": 0 }],
    },
    meta00001: {
      ":block/uid": "meta00001",
      ":block/string": "roam/meta::",
      ":block/children": [{ ":block/uid": "anc000001", ":block/string": "Drawing thumbnail anchor:: top-left", ":block/order": 0 }],
    },
  };
  const rawApi = { data: { pull: (_, [, uid]) => blocks[uid] ?? null } };
  const out = addThumbnailCrops([{ uid: "draw00001", label: "D", thumb: "blob:x" }], rawApi);
  assert.equal(out[0].anchor, "top-left");
});
