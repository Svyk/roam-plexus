import assert from "node:assert/strict";
import test from "node:test";

import { SETTING_IDS, createSettingsPanel, readSettings } from "../src/settings.js";
import { urlCardElements } from "../src/model/paste-tools.js";
import { urlCard } from "../src/model/url-card.js";
import { layoutAnchorLabel } from "../src/model/embeds.js";
import { createAgentTools } from "../src/agent-tools.js";
import { openInsertPicker } from "../src/view/insert-picker.js";
import { addThumbnailCrops } from "../src/view/drawing-gallery.js";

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

test("urlCardElements stamps customData.plexus.embed recognized by urlCard", () => {
  let n = 0;
  const measure = (s) => s.length * 8;
  const newId = () => `id${++n}`;
  const titled = urlCardElements({ url: "https://example.com/docs/guide", title: "My Guide", measure, newId }).elements;
  assert.equal(titled[0].customData.plexus.embed, "[My Guide](https://example.com/docs/guide)");
  assert.equal(urlCard(titled[0].customData.plexus.embed).title, "My Guide");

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
  const frame = { id: "fr1", type: "frame", name: "Hero", x: 100, y: 100, width: 400, height: 300 };
  openInsertPicker({
    doc,
    rows: [{ uid: "img000001", kind: "image", label: "Photo", url: "https://a/b.png" }],
    frames: [{ id: "fr1", name: "Hero", frame }],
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
