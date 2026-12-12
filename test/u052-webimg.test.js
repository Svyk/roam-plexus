import assert from "node:assert/strict";
import test from "node:test";

import { createWebImages, webImageUrl } from "../src/host/web-images.js";
import { createColdRenderer } from "../src/host/cold-render.js";
import { frameBandCovers } from "../src/model/frame-clip.js";
import { baseElement } from "../src/model/embeds.js";
import { exportBounds, VIEW_EXPORT_PADDING } from "../src/model/scene.js";
import { renderRegionCrop } from "../src/view/regionref.js";

const WEB = "https://upload.wikimedia.org/a/b/240px-x.png";
const img = (id, extra = {}) => ({ ...baseElement(id, "image", 100, 100, 240, 180), fileId: `f-${id}`, customData: { firebaseUrl: WEB }, ...extra });
const okFetch = (log = []) => async (url, opts) => {
  log.push([url, opts?.mode]);
  return { ok: true, blob: async () => ({ type: "image/png", size: 10 }) };
};
const reader = async () => "data:image/png;base64,AAAA";

test("webImageUrl: only http(s) addresses that Roam does not host", () => {
  assert.equal(webImageUrl(img("a")), WEB);
  assert.equal(webImageUrl(img("a", { customData: { firebaseUrl: "https://firebasestorage.googleapis.com/v0/b/x" } })), null);
  assert.equal(webImageUrl(img("a", { customData: {} })), null);
  assert.equal(webImageUrl(img("a", { isDeleted: true })), null);
});

test("resolveFiles fills a missing file from the url (cors), caches, and leaves present files alone", async () => {
  const log = [];
  const w = createWebImages({ fetchFn: okFetch(log), readDataURL: reader });
  const out = await w.resolveFiles([img("a"), img("b", { customData: { firebaseUrl: WEB } })], { "f-b": { id: "f-b", dataURL: "data:keep" } });
  assert.equal(out.files["f-a"].dataURL, "data:image/png;base64,AAAA");
  assert.equal(out.files["f-b"].dataURL, "data:keep");
  assert.deepEqual(log, [[WEB, "cors"]]);
  await w.resolveFiles([img("a")], {});
  assert.equal(log.length, 1, "second look is a cache hit");
});

test("a failed fetch gives a failed entry with the host, warns once, and never throws", async () => {
  const warns = [];
  const w = createWebImages({ fetchFn: async () => { throw new Error("cors"); }, readDataURL: reader, warn: (...a) => warns.push(a) });
  const out = await w.resolveFiles([img("a")], {});
  assert.deepEqual(out.failed, [{ id: "a", host: "upload.wikimedia.org" }]);
  assert.equal(out.files["f-a"], undefined);
  await w.resolveFiles([img("a")], {});
  assert.equal(warns.length, 1);
});

test("cache is capped", async () => {
  const w = createWebImages({ fetchFn: okFetch(), readDataURL: reader, cap: 2 });
  for (const n of [1, 2, 3]) await w.resolveFiles([img("a", { customData: { firebaseUrl: `https://e.com/${n}.png` } })], {});
  assert.equal(w.size(), 2);
});

function fakeCanvas(w, h, ops) {
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (...a) => { ops.push([k, ...a]); }), set: (t, k, v) => { t[k] = v; return true; } });
  return { width: w, height: h, getContext: () => ctx, toBlob: (cb) => cb({ size: 1 }) };
}

test("paint draws the fetched picture where the web image sits, a host placeholder on failure, and nothing without web images", async () => {
  const els = [img("a")];
  const b = exportBounds(els, {});
  const W = Math.round(b[2] - b[0] + 2 * VIEW_EXPORT_PADDING);
  const H = Math.round(b[3] - b[1] + 2 * VIEW_EXPORT_PADDING);
  const ops = [];
  const w = createWebImages({ fetchFn: okFetch(), readDataURL: reader, loadImage: async () => "IMG" });
  assert.equal(await w.paint(fakeCanvas(W, H, ops), { elements: els, appState: {} }), 1);
  const draw = ops.find((o) => o[0] === "drawImage");
  assert.deepEqual(draw.slice(1), ["IMG", VIEW_EXPORT_PADDING, VIEW_EXPORT_PADDING, 240, 180]);

  const ops2 = [];
  const bad = createWebImages({ fetchFn: async () => { throw new Error("x"); }, readDataURL: reader, warn() {} });
  assert.equal(await bad.paint(fakeCanvas(W, H, ops2), { elements: els, appState: {} }), 0);
  assert.ok(ops2.some((o) => o[0] === "fillText" && o[1] === "upload.wikimedia.org"));

  let called = 0;
  const none = createWebImages({ fetchFn: async () => { called++; }, readDataURL: reader });
  await none.paint(fakeCanvas(10, 10, []), { elements: [baseElement("r", "rectangle", 0, 0, 5, 5)], appState: {} });
  assert.equal(called, 0, "no network without a web image");
});

test("the cold renderer paints web images onto the view picture before it resolves", async () => {
  const painted = [];
  const doc = {
    body: { appendChild() {} },
    createElement: (tag) => (tag === "canvas" ? { width: 0, height: 0, getContext: () => ({ drawImage() {} }) } : { className: "", setAttribute() {}, style: {}, querySelector() { return this.img; }, remove() {} }),
    defaultView: null,
  };
  const api = { ui: { components: { renderBlock: ({ el }) => { el.img = { complete: true, naturalWidth: 50, naturalHeight: 20 }; }, unmountNode() {} } } };
  const r = createColdRenderer({ api, doc, timeoutMs: 100, getDrawing: (uid) => ({ uid }), webImages: { paint: async (c, d) => { painted.push([c.width, d.uid]); } } });
  const out = await r.renderDrawing("d1", { settleMs: 0 });
  assert.ok(out);
  assert.deepEqual(painted, [[50, "d1"]]);
});

// ---- frame regions: only what overlaps the frame ----

const frame = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), ...extra });
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });

test("frameBandCovers hides elements wholly outside the frame box, keeps members and overlappers", () => {
  const els = [
    frame("f", 100, 100, 300, 200, { name: "Flowchart" }),
    rect("in", 120, 120, 50, 50, { frameId: "f" }),
    rect("over", 380, 150, 100, 20),
    rect("card", 100, 60, 300, 38),
    rect("far", 900, 900, 10, 10),
  ];
  const bbox = [90, 100 - 10 - 20.5, 410, 310];
  const { covers, label } = frameBandCovers(els, "f", bbox);
  assert.equal(covers.length, 1);
  assert.ok(covers[0].y < 0.1 && covers[0].h > 0);
  assert.equal(label.text, "Flowchart");
  assert.deepEqual([label.dx, label.dy], [10, 30.5]);
});

test("frame kind: the crop covers the card in the label band and draws the name again; cframe is unchanged", async () => {
  const els = [frame("f", 100, 100, 300, 200, { name: "Flowchart" }), rect("card", 100, 60, 300, 38)];
  const b = exportBounds(els, {});
  const W = Math.round(b[2] - b[0] + 2 * VIEW_EXPORT_PADDING);
  const H = Math.round(b[3] - b[1] + 2 * VIEW_EXPORT_PADDING);
  const ops = [];
  const doc = { createElement: () => fakeCanvas(0, 0, ops) };
  const mk = (kind, pad) => ({
    region: { kind, drawingUid: "d", frameId: "f", pad },
    target: { drawing: { elements: els, appState: {} }, sceneBox: { bbox: kind === "frame" ? [90, 69.5, 410, 310] : [100, 100, 400, 300] } },
    cold: { renderDrawing: async () => ({ canvas: { width: W, height: H }, naturalWidth: W, naturalHeight: H, settled: true }) },
    doc,
  });
  const out = await renderRegionCrop(mk("frame", 10));
  assert.ok(!out.error, out.error);
  assert.ok(ops.some((o) => o[0] === "fillRect"), "card covered");
  assert.ok(ops.some((o) => o[0] === "fillText" && o[1] === "Flowchart"), "label drawn again");
  ops.length = 0;
  await renderRegionCrop(mk("cframe", 0));
  assert.ok(!ops.some((o) => o[0] === "fillText"));
});
