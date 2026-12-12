import assert from "node:assert/strict";
import test from "node:test";

import { createWebImages } from "../src/host/web-images.js";
import { backgroundOf } from "../src/host/image-source.js";
import { frameBandCovers } from "../src/model/frame-clip.js";
import { baseElement } from "../src/model/embeds.js";
import { exportBounds, VIEW_EXPORT_PADDING } from "../src/model/scene.js";
import { renderRegionCrop } from "../src/view/regionref.js";

const WEB = "https://upload.wikimedia.org/a.png";
const fakeCanvas = (w, h, ops, pixel) => {
  const ctx = new Proxy({}, {
    get: (t, k) => (k in t ? t[k] : k === "getImageData" ? () => ({ data: pixel ?? [0, 0, 0, 0] }) : (...a) => { ops.push([k, ...a, t.fillStyle]); }),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  return { width: w, height: h, getContext: () => ctx, toBlob: (cb) => cb({ size: 1 }) };
};
const sized = (els) => {
  const b = exportBounds(els, {});
  return [Math.round(b[2] - b[0] + 2 * VIEW_EXPORT_PADDING), Math.round(b[3] - b[1] + 2 * VIEW_EXPORT_PADDING)];
};
const image = (extra = {}) => ({ ...baseElement("a", "image", 100, 100, 240, 180), fileId: "f", customData: { firebaseUrl: WEB }, ...extra });
const okFetch = async () => ({ ok: true, blob: async () => ({ type: "image/png", size: 5 }) });

test("backgroundOf: opaque corner pixel, else white", () => {
  assert.equal(backgroundOf(fakeCanvas(2, 2, [], [30, 31, 32, 255])), "rgb(30, 31, 32)");
  assert.equal(backgroundOf(fakeCanvas(2, 2, [], [0, 0, 0, 0])), "#ffffff");
});

test("web image: the element's box is cleared to the background before the picture is drawn", async () => {
  const els = [image()];
  const [W, H] = sized(els);
  const ops = [];
  const w = createWebImages({ fetchFn: okFetch, readDataURL: async () => "data:x", loadImage: async () => "IMG" });
  await w.paint(fakeCanvas(W, H, ops, [20, 20, 24, 255]), { elements: els, appState: {} });
  const clear = ops.findIndex((o) => o[0] === "fillRect");
  const draw = ops.findIndex((o) => o[0] === "drawImage");
  assert.ok(clear >= 0 && clear < draw);
  assert.deepEqual(ops[clear].slice(1, 6), [VIEW_EXPORT_PADDING, VIEW_EXPORT_PADDING, 240, 180, "rgb(20, 20, 24)"]);
});

test("web image: the placeholder clears first too, and a rotated image is not cleared", async () => {
  const els = [image()];
  const [W, H] = sized(els);
  const ops = [];
  const bad = createWebImages({ fetchFn: async () => { throw new Error("x"); }, readDataURL: async () => "", warn() {} });
  await bad.paint(fakeCanvas(W, H, ops), { elements: els, appState: {} });
  const fills = ops.filter((o) => o[0] === "fillRect");
  assert.equal(fills[0][5], "#ffffff");
  assert.equal(fills.length, 2);
  const rotated = [image({ angle: 0.3 })];
  const ops2 = [];
  const w = createWebImages({ fetchFn: okFetch, readDataURL: async () => "data:x", loadImage: async () => "IMG" });
  await w.paint(fakeCanvas(W + 200, H + 200, ops2), { elements: rotated, appState: {} });
  assert.ok(!ops2.some((o) => o[0] === "fillRect"));
});

// Live numbers: frame 478..692 x 413..700, neighbour 355..750 x 170..398, pad 10.
const frame = { ...baseElement("f", "frame", 478, 413, 214, 287), name: "Flowchart" };
const card = { ...baseElement("card", "rectangle", 355, 170, 395, 228), strokeWidth: 2 };
const bbox = [468, 413 - 10 - 20.5, 702, 710];

test("band cover spans the neighbour's part of the crop, reaches past its border, and stops short of the frame", () => {
  const { covers, label } = frameBandCovers([frame, card], "f", bbox);
  assert.equal(covers.length, 1);
  const c = covers[0];
  const bh = bbox[3] - bbox[1];
  assert.equal(c.x, 0);
  assert.ok(Math.abs(c.w - 1) < 1e-9);
  assert.equal(c.y, 0);
  assert.ok(c.y + c.h > (398 - bbox[1]) / bh, "covers the border's outer half");
  assert.ok(c.y + c.h <= (413 - bbox[1]) / bh + 1e-9, "never into the frame box");
  assert.deepEqual([label.dx, label.dy], [10, 30.5]);
});

{
  const k = 1;
  test(`frame crop at scale ${k}: one label, drawn on a cleared strip at the frame's left, bottom baseline`, async () => {
    const els = [frame, card];
    const [W, H] = sized(els);
    const ops = [];
    const doc = { createElement: () => fakeCanvas(0, 0, ops) };
    const nw = W * k;
    const nh = H * k;
    const out = await renderRegionCrop({
      region: { kind: "frame", drawingUid: "d", frameId: "f", pad: 10 },
      target: { drawing: { elements: els, appState: {} }, sceneBox: { bbox } },
      cold: { renderDrawing: async () => ({ canvas: fakeCanvas(nw, nh, [], [255, 255, 255, 255]), naturalWidth: nw, naturalHeight: nh, settled: true }) },
      doc,
    });
    assert.ok(!out.error, out.error);
    const texts = ops.filter((o) => o[0] === "fillText");
    assert.equal(texts.length, 1);
    assert.equal(texts[0][1], "Flowchart");
    assert.equal(texts[0][2], 10);
    assert.equal(texts[0][3], 30.5 - 3);
    const strip = ops.filter((o) => o[0] === "fillRect").pop();
    assert.ok(strip[2] < 27.5 && strip[2] + strip[4] >= 27.5, "the strip holds the label baseline");
  });
}
