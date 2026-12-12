import assert from "node:assert/strict";
import test from "node:test";

import { createRenderRef, parseRenderRef } from "../src/render-ref.js";
import { createAgentTools } from "../src/agent-tools.js";
import { METHODS } from "../src/model/api-docs.js";

const DRAW = "drawing01";
const REG = "region001";
const FRAMEREG = "region002";
const IMGBLK = "imgblock1";
const PNG = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

const el = (id, x, y, w, h, extra = {}) => ({ id, type: "rectangle", x, y, width: w, height: h, isDeleted: false, ...extra });
const ELEMENTS = [
  el("a", 0, 0, 40, 40),
  el("b", 100, 0, 40, 40),
  el("fr1", -10, -10, 300, 200, { type: "frame" }),
  el("mk1", 0, 0, 10, 10, { customData: { plexus: { marker: true } } }),
  el("gone", 5, 5, 5, 5, { isDeleted: true }),
];

function setup({ open = true, blocks = {}, drawings = { [DRAW]: { elements: ELEMENTS, appState: {}, hash: "h1" } }, cropResult } = {}) {
  const calls = { svg: [], png: [], crop: [], cold: [], canvas: [] };
  const scene = {
    elements: () => structuredClone(ELEMENTS),
    exportSvg: async (ids, opts) => { calls.svg.push({ ids, opts }); return '<svg xmlns="http://www.w3.org/2000/svg" width="123" height="45"></svg>'; },
    exportPng: async (ids, opts) => { calls.png.push({ ids, opts }); return PNG; },
  };
  const strings = {
    [DRAW]: "{{[[excalidraw]]}}",
    [REG]: `{{[[plexus-region]]: k=area d=${DRAW} ids=a,b pad=7}} cap`,
    [FRAMEREG]: `{{[[plexus-region]]: k=frame d=${DRAW} fr=fr1}}`,
    [IMGBLK]: "![x](https://example.com/a.png)",
    gonereg01: "{{[[plexus-region]]: k=area d=nothere01 ids=a pad=5}}",
    plain0001: "just text",
    ...blocks,
  };
  const host = { pullBlock: (uid) => (uid in strings ? { uid, string: strings[uid], children: [] } : null), drawing: (uid) => drawings[uid] ?? null };
  const scenes = { sceneOf: (uid) => (open && uid === DRAW ? scene : null) };
  const cold = { renderDrawing: async (uid, o) => { calls.cold.push({ uid, o }); return { canvas: { tag: "canvas" }, naturalWidth: 640, naturalHeight: 480, settled: true }; } };
  const renderRef = createRenderRef({
    host, scenes, cold, doc: { tag: "doc" }, api: {},
    cropRegion: async (args) => { calls.crop.push(args); return cropResult ?? { blob: PNG, w: 80, h: 60, settled: true }; },
    resolveTarget: (h, region) => (h.drawing(region.drawingUid) ? { drawing: h.drawing(region.drawingUid), sceneBox: { bbox: [0, 0, 1, 1] }, hash: "h1" } : { error: "Drawing not found" }),
    canvasToBlob: async (canvas, rect) => { calls.canvas.push({ canvas, rect }); return PNG; },
    measureBlob: async () => ({ width: 200, height: 100 }),
  });
  return { renderRef, calls };
}

test("parseRenderRef: block, wrapped, object forms and everything else", () => {
  assert.deepEqual(parseRenderRef(`((${REG}))`), { block: REG });
  assert.deepEqual(parseRenderRef(REG), { block: REG });
  assert.deepEqual(parseRenderRef({ drawing: DRAW, frame: "fr1" }), { drawing: DRAW, frame: "fr1" });
  assert.deepEqual(parseRenderRef({ drawing: DRAW, ids: ["a", "b"] }), { drawing: DRAW, ids: ["a", "b"] });
  for (const bad of [null, undefined, 5, "", "short", "((", "[[page]]", {}, { drawing: DRAW }, { drawing: DRAW, ids: [] }, { drawing: DRAW, frame: "a", ids: ["b"] }, { drawing: "bad uid", frame: "x" }, { drawing: DRAW, ids: ["a b"] }, []]) {
    assert.equal(parseRenderRef(bad), null, JSON.stringify(bad));
  }
});

test("renderRef: bad ref, bad format, missing and non-render blocks", async () => {
  const { renderRef } = setup();
  assert.equal((await renderRef("nope")).code, "BAD_REF");
  assert.equal((await renderRef({ drawing: DRAW })).code, "BAD_REF");
  assert.equal((await renderRef(REG, { format: "gif" })).code, "BAD_INPUT");
  assert.equal((await renderRef("plain0001")).code, "BAD_REF");
  assert.equal((await renderRef("missing01")).code, "NOT_FOUND");
});

test("open drawing: area region exports its ids with its pad as svg", async () => {
  const { renderRef, calls } = setup();
  const out = await renderRef(`((${REG}))`, { format: "svg" });
  assert.equal(out.ok, true);
  assert.deepEqual([out.format, out.mime, out.width, out.height, out.uid, out.kind, out.open], ["svg", "image/svg+xml", 123, 45, REG, "area", true]);
  assert.match(out.svg, /^<svg/);
  assert.deepEqual(calls.svg[0].ids, ["a", "b"]);
  assert.equal(calls.svg[0].opts.padding, 7);
});

test("open drawing: padding option overrides the region pad", async () => {
  const { renderRef, calls } = setup();
  await renderRef(REG, { format: "svg", padding: 20 });
  assert.equal(calls.svg[0].opts.padding, 20);
});

test("open drawing: frame region crops to the frame rect, like the export dialog", async () => {
  const { renderRef, calls } = setup();
  const out = await renderRef(FRAMEREG, { format: "svg" });
  assert.equal(out.ok, true);
  assert.equal(out.kind, "frame");
  assert.deepEqual(calls.svg[0].opts.rect, { x: -10, y: -10, width: 300, height: 200 });
  assert.equal(calls.svg[0].opts.margin, 10);
  assert.deepEqual(calls.svg[0].ids, ["a", "b", "fr1"]);
  const byRef = await renderRef({ drawing: DRAW, frame: "fr1" }, { format: "svg", padding: 0 });
  assert.equal(byRef.ok, true);
  assert.equal(calls.svg[1].opts.margin, 0);
  assert.equal((await renderRef({ drawing: DRAW, frame: "nope" }, { format: "svg" })).code, "NOT_FOUND");
});

test("open drawing: the whole drawing is every live element minus marker frames", async () => {
  const { renderRef, calls } = setup();
  const out = await renderRef(DRAW, { format: "svg" });
  assert.equal(out.ok, true);
  assert.equal(out.kind, "drawing");
  assert.deepEqual(calls.svg[0].ids, ["a", "b", "fr1"]);
  assert.equal(calls.svg[0].opts.rect, undefined);
});

test("open drawing: { drawing, ids } exports those elements; unknown ids are NOT_FOUND", async () => {
  const { renderRef, calls } = setup();
  const out = await renderRef({ drawing: DRAW, ids: ["b", "zzz"] }, { format: "svg" });
  assert.equal(out.ok, true);
  assert.deepEqual(calls.svg[0].ids, ["b"]);
  assert.equal((await renderRef({ drawing: DRAW, ids: ["zzz"] }, { format: "svg" })).code, "NOT_FOUND");
});

test("open drawing: png defaults to scale 2 and clamps to 1 to 4; size comes from the blob", async () => {
  const { renderRef, calls } = setup();
  const out = await renderRef(REG);
  assert.equal(out.ok, true);
  assert.deepEqual([out.format, out.mime, out.width, out.height, out.open], ["png", "image/png", 200, 100, true]);
  assert.ok(out.blob instanceof Blob);
  await renderRef(REG, { scale: 9, theme: "dark", background: "transparent" });
  await renderRef(REG, { scale: 0.2 });
  await renderRef(REG, { scale: 3 });
  assert.deepEqual(calls.png.map((c) => c.opts.scale), [2, 4, 1, 3]);
  assert.equal(calls.png[1].opts.theme, "dark");
  assert.equal(calls.png[1].opts.background, "transparent");
});

test("closed drawing: a region goes through renderRegionCrop and returns its blob and size", async () => {
  const { renderRef, calls } = setup({ open: false });
  const out = await renderRef(REG);
  assert.equal(out.ok, true);
  assert.deepEqual([out.format, out.width, out.height, out.open, out.uid, out.kind], ["png", 80, 60, false, REG, "area"]);
  assert.equal(out.blob, PNG);
  assert.equal(calls.crop.length, 1);
  assert.equal(calls.crop[0].region.drawingUid, DRAW);
  assert.equal(calls.svg.length, 0);
});

test("closed drawing: { drawing, frame } builds a frame region; padding overrides its pad", async () => {
  const { renderRef, calls } = setup({ open: false });
  const out = await renderRef({ drawing: DRAW, frame: "fr1" }, { padding: 4 });
  assert.equal(out.ok, true);
  assert.deepEqual([calls.crop[0].region.kind, calls.crop[0].region.frameId, calls.crop[0].region.pad], ["frame", "fr1", 4]);
});

test("closed drawing: the whole drawing is the cold render as a PNG", async () => {
  const { renderRef, calls } = setup({ open: false });
  const out = await renderRef(`((${DRAW}))`);
  assert.equal(out.ok, true);
  assert.deepEqual([out.width, out.height, out.open, out.kind], [640, 480, false, "drawing"]);
  assert.equal(calls.cold[0].uid, DRAW);
  assert.deepEqual(calls.canvas[0].rect, { sx: 0, sy: 0, sw: 640, sh: 480 });
  assert.equal(calls.crop.length, 0);
});

test("closed drawing: svg is NEEDS_OPEN, a gone drawing is NOT_FOUND, a failed crop is EXPORT_FAILED", async () => {
  const closed = setup({ open: false });
  const needs = await closed.renderRef(REG, { format: "svg" });
  assert.equal(needs.code, "NEEDS_OPEN");
  assert.match(needs.error, /whenOpen/);
  assert.equal((await closed.renderRef("gonereg01")).code, "NOT_FOUND");
  assert.equal((await closed.renderRef({ drawing: "nothere01", frame: "f" })).code, "NOT_FOUND");
  const bad = setup({ open: false, cropResult: { error: "no-render" } });
  assert.equal((await bad.renderRef(REG)).code, "EXPORT_FAILED");
});

test("image regions render as PNG through the crop and have no SVG", async () => {
  const blocks = { imgreg001: `{{[[plexus-region]]: k=imgrect d=${IMGBLK} i=0 f=0.1,0.1,0.5,0.5}}` };
  const { renderRef, calls } = setup({ blocks, drawings: { [DRAW]: { elements: ELEMENTS, appState: {}, hash: "h1" } } });
  const svg = await renderRef("imgreg001", { format: "svg" });
  assert.equal(svg.code, "UNSUPPORTED");
  assert.equal(calls.svg.length, 0);
});

test("RoamPlexus.renderRef is in the method table", () => {
  assert.ok(METHODS.renderRef);
  assert.ok(METHODS.renderRef.description.length <= 140);
});

test("px_render_ref: a PNG round trip on a mocked scene, a coded failure, and bad input", async () => {
  const { renderRef } = setup();
  const publicApi = { renderRef };
  const tool = createAgentTools({ host: { pullBlock: () => null }, publicApi, api: {}, scenes: {}, guard: {}, native: {} }).find((t) => t.name === "px_render_ref");
  assert.equal(tool.readOnly, true);
  const png = await tool.execute({ ref: REG });
  assert.equal(png.ok, true);
  assert.equal(png.format, "png");
  assert.match(png.dataUrl, /^data:image\/png;base64,/);
  assert.deepEqual(png.size, { width: 200, height: 100 });
  const svg = await tool.execute({ ref: FRAMEREG, format: "svg" });
  assert.equal(svg.ok, true);
  assert.match(svg.svg, /^<svg/);
  assert.equal(svg.mimeType, "image/svg+xml");
  const bad = await tool.execute({ ref: "no" });
  assert.equal(bad.ok, false);
  assert.equal(bad.errorDetail.code, "BAD_INPUT");
  assert.equal((await tool.execute({ ref: REG, scale: 9 })).errorDetail.code, "BAD_INPUT");
  const closed = setup({ open: false });
  const t2 = createAgentTools({ host: { pullBlock: () => null }, publicApi: { renderRef: closed.renderRef }, api: {}, scenes: {}, guard: {}, native: {} }).find((t) => t.name === "px_render_ref");
  assert.equal((await t2.execute({ ref: REG, format: "svg" })).errorDetail.code, "NOT_OPEN");
});
