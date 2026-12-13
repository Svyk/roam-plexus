import assert from "node:assert/strict";
import test from "node:test";

import { createRenderRef } from "../src/render-ref.js";
import { createAgentTools } from "../src/agent-tools.js";
import { createWebImages, localImageLink } from "../src/host/web-images.js";
import { markedElements, placeMarks } from "../src/model/link-marks.js";
import { createGlyphLayer } from "../src/view/link-glyphs.js";
import { baseElement } from "../src/model/embeds.js";
import { exportBounds, VIEW_EXPORT_PADDING } from "../src/model/scene.js";
import * as pack from "../src/packs/linkmarks.js";
import { FakeEl, click } from "./sbar-world.js";

const DRAW = "drawing01";
const REG = "region001";
const PNG = new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], { type: "image/png" });
const ELEMENTS = [{ id: "a", type: "rectangle", x: 0, y: 0, width: 40, height: 40, isDeleted: false }];

function closedSetup() {
  const calls = { cold: 0, crop: 0 };
  const strings = { [DRAW]: "{{[[excalidraw]]}}", [REG]: `{{[[plexus-region]]: k=area d=${DRAW} ids=a pad=7}}` };
  const host = { pullBlock: (uid) => (uid in strings ? { uid, string: strings[uid], children: [] } : null), drawing: (uid) => (uid === DRAW ? { elements: ELEMENTS, appState: {} } : null) };
  const renderRef = createRenderRef({
    host, scenes: { sceneOf: () => null },
    cold: { renderDrawing: async () => { calls.cold += 1; return { canvas: {}, naturalWidth: 640, naturalHeight: 480, settled: true }; } },
    doc: {}, api: {},
    cropRegion: async () => { calls.crop += 1; return { blob: PNG, w: 80, h: 60, settled: true }; },
    resolveTarget: () => ({ drawing: {}, sceneBox: { bbox: [0, 0, 1, 1] }, hash: "h" }),
    canvasToBlob: async () => PNG,
    measureBlob: async () => ({ width: 200, height: 100 }),
  });
  return { renderRef, calls };
}

test("closed drawing: svg is drawn from the saved elements as vector", async () => {
  const { renderRef, calls } = closedSetup();
  const out = await renderRef(DRAW, { format: "svg" });
  assert.equal(out.ok, true);
  assert.deepEqual([out.format, out.mime, out.width, out.height, out.vector, out.raster, out.open], ["svg", "image/svg+xml", 60, 60, true, false, false]);
  assert.match(out.svg, /^<svg [^>]*width="60" height="60"/);
  assert.match(out.svg, /<rect /);
  assert.doesNotMatch(out.svg, /<image /);
  assert.equal(calls.cold, 0);
});

test("closed drawing: raster true still wraps the cold picture", async () => {
  const { renderRef, calls } = closedSetup();
  const out = await renderRef(DRAW, { format: "svg", raster: true });
  assert.equal(out.ok, true);
  assert.deepEqual([out.format, out.mime, out.width, out.height, out.raster, out.open], ["svg", "image/svg+xml", 640, 480, true, false]);
  assert.match(out.svg, /^<svg [^>]*width="640" height="480"/);
  assert.match(out.svg, /<image [^>]*href="data:image\/png;base64,iVBORwECAw=="/);
  assert.equal(calls.cold, 1);
});

test("closed region: svg is vector at the region's padded size; raster true wraps the crop; image regions still have no svg", async () => {
  const { renderRef, calls } = closedSetup();
  const out = await renderRef(REG, { format: "svg" });
  assert.deepEqual([out.ok, out.width, out.height, out.vector, out.raster, out.kind], [true, 54, 54, true, false, "area"]);
  assert.match(out.svg, /viewBox="-7 -7 54 54"/);
  assert.equal(calls.crop, 0);
  const wrapped = await renderRef(REG, { format: "svg", raster: true });
  assert.deepEqual([wrapped.ok, wrapped.width, wrapped.height, wrapped.raster], [true, 80, 60, true]);
  assert.match(wrapped.svg, /viewBox="0 0 80 60"/);
  assert.equal(calls.crop, 1);
  assert.equal((await renderRef("gonereg01", { format: "svg" })).code, "NOT_FOUND");
});

test("px_render_ref hands a closed svg back as vector (no raster flag)", async () => {
  const { renderRef } = closedSetup();
  const tool = createAgentTools({ host: { pullBlock: () => null }, publicApi: { renderRef }, api: {}, scenes: {}, guard: {}, native: {} }).find((t) => t.name === "px_render_ref");
  const out = await tool.execute({ ref: DRAW, format: "svg" });
  assert.equal(out.ok, true);
  assert.equal(out.raster, undefined);
  assert.equal(out.open, false);
  assert.match(out.svg, /^<svg/);
});

const FTP = "ftp://files.example.org/pub/a%20b.png";
const FILE = "file:///Users/me/Pictures/my%20photo.png";
const img = (id, url, extra = {}) => ({ ...baseElement(id, "image", 100, 100, 240, 180), fileId: `f-${id}`, customData: { firebaseUrl: url }, ...extra });

test("localImageLink: ftp and file links get a label and a title with the full link", () => {
  const ftp = localImageLink(img("a", FTP));
  assert.deepEqual([ftp.scheme, ftp.label, ftp.url], ["ftp", "FTP link: files.example.org", FTP]);
  assert.equal(ftp.title, `FTP link: files.example.org\n${FTP}`);
  const file = localImageLink(img("b", FILE));
  assert.deepEqual([file.scheme, file.label], ["file", "Local file: my photo.png"]);
  assert.match(file.title, new RegExp(FILE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(localImageLink(img("c", "https://e.com/a.png")), null);
  assert.equal(localImageLink(img("d", FTP, { isDeleted: true })), null);
  assert.equal(localImageLink({ ...img("e", FTP), type: "rectangle" }), null);
});

test("cold pictures: an ftp or file image paints the placeholder with its label and is never fetched", async () => {
  const fetched = [];
  const w = createWebImages({ fetchFn: async (u) => { fetched.push(u); throw new Error("no"); }, warn: () => {} });
  const texts = [];
  const ctx = { fillRect() {}, strokeRect() {}, fillText: (t) => texts.push(t), save() {}, restore() {}, getImageData: () => ({ data: [255, 255, 255, 255] }), translate() {}, rotate() {} };
  const elements = [img("a", FTP), img("b", FILE)];
  const b = exportBounds(elements, {});
  const canvas = { width: Math.round(b[2] - b[0] + 2 * VIEW_EXPORT_PADDING), height: Math.round(b[3] - b[1] + 2 * VIEW_EXPORT_PADDING), getContext: () => ctx };
  const drawing = { elements, appState: {}, files: {} };
  await w.paint(canvas, drawing, { doc: {} });
  assert.deepEqual(fetched, []);
  assert.deepEqual(texts.sort(), ["FTP link: files.example.org", "Local file: my photo.png"]);
});

test("link marks: a local image gets a copy mark, other images do not", () => {
  const marks = markedElements([img("a", FTP), img("b", "https://e.com/x.png"), img("c", FILE, { link: "https://e.com" })]);
  assert.deepEqual(marks.map((m) => [m.id, m.kind]), [["a", "local"], ["c", "url"]]);
  const spots = placeMarks(marks, { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800 });
  assert.equal(spots.find((s) => s.id === "a").title, `FTP link: files.example.org\n${FTP}`);
});

test("glyph layer: a local mark carries the full link in its title", () => {
  const body = new FakeEl("body");
  const layer = createGlyphLayer({ doc: { body, createElement: (t) => new FakeEl(t) } });
  layer.update({ left: 0, top: 0, width: 500, height: 500 }, [{ id: "a", kind: "local", left: 5, top: 5, title: "Local file: x.png\nfile:///x.png" }]);
  const node = layer.root.children[0];
  assert.match(node.className, /plexus-linkmark--local/);
  assert.match(node.title, /file:\/\/\/x\.png/);
});

test("clicking a local mark copies the link and says so", async () => {
  const written = [];
  const toasts = [];
  const env = { win: { navigator: { clipboard: { writeText: async (t) => { written.push(t); } } } }, toast: (m) => toasts.push(m), scripted: () => false };
  assert.equal(pack.openMark(env, { kind: "local", url: FILE }), true);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(written, [FILE]);
  assert.deepEqual(toasts, ["Link copied"]);
  const blocked = { ...env, win: { navigator: { clipboard: { writeText: async () => { throw new Error("blocked"); } } } }, toast: (m) => toasts.push(m) };
  pack.openMark(blocked, { kind: "local", url: FILE });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(toasts.at(-1), "Could not copy the link");
});

test("pack end to end: a mark for the ftp image appears and a click copies", async () => {
  const body = new FakeEl("body");
  const doc = { body, createElement: (t) => new FakeEl(t) };
  const frames = [];
  const written = [];
  const toasts = [];
  const win = { requestAnimationFrame: (f) => { frames.push(f); return frames.length; }, cancelAnimationFrame() {}, navigator: { clipboard: { writeText: async (t) => { written.push(t); } } } };
  const open = [];
  const app = { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0 }, scene: { getSceneNonce: () => 1 }, onChangeEmitter: { on: () => () => {} }, onScrollChangeEmitter: { on: () => () => {} } };
  const env = { doc, win, onEditorOpen: (fn) => { open.push(fn); return () => {}; }, onEditorClose: () => () => {}, onSettingChange: () => () => {}, settings: () => ({}), all: () => [img("a", FTP)], scripted: () => false, toast: (m) => toasts.push(m), editor: () => null };
  const off = pack.setup(env);
  for (const fn of open) fn({ app, drawingUid: "u1", el: new FakeEl("div") });
  for (const f of frames.splice(0)) f?.();
  const node = body.children.find((c) => c.classes.has("plexus-linkmarks")).children[0];
  assert.match(node.title, /FTP link: files\.example\.org/);
  click(node);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(written, [FTP]);
  assert.deepEqual(toasts, ["Link copied"]);
  off();
});
