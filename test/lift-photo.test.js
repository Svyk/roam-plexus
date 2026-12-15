import assert from "node:assert/strict";
import test from "node:test";

import { SHEET_NOT_DRAWN, decodePhoto, renderPrintedSheet } from "../src/host/lift-photo.js";
import { EXPORT_MAX_SIDE, planOriginal } from "../src/model/lift-lookup.js";

const rec = (w, h) => ({ uid: "rec1", sceneRect: { x: 0, y: 0, w, h }, w: 210, h: 297, print: { theme: "light", background: "white", includeFrames: false } });
const box = (id, x, y, width, height) => ({ id, type: "rectangle", x, y, width, height, angle: 0, isDeleted: false });

test("a sheet wider than the work raster exports at scale 1, never below, and draws scaled down", () => {
  const p = planOriginal({ sheet: rec(3000, 4000), w: 1800, h: 2400, elements: [box("a", 100, 100, 2000, 3000)], appState: {} });
  assert.equal(p.scale, 1);
  assert.ok(p.draw.w < 2000 && p.draw.w > 0, "drawImage shrinks the export into the raster");
  const small = planOriginal({ sheet: rec(400, 600), w: 800, h: 1200, elements: [box("a", 50, 100, 100, 50)], appState: {} });
  assert.equal(small.scale, 2);
});

test("a poster-wide element on one tile keeps the export within 4096 a side by lowering the scale, with a floor of 1", () => {
  const els = [box("tile", 0, 0, 1000, 1400), box("poster", -1000, -100, 4000, 1800)];
  const p = planOriginal({ sheet: rec(1000, 1400), w: 2400, h: 3360, elements: els, appState: {} });
  const eb = p.bounds;
  assert.ok((eb[2] - eb[0]) * p.scale <= EXPORT_MAX_SIDE + 1e-6, "pixel width is capped");
  assert.ok(p.scale >= 1 && p.scale < 1.1, "lowered from 2.4");
  const huge = planOriginal({ sheet: rec(1000, 1400), w: 2400, h: 3360, elements: [box("p", 0, 0, 20000, 1400)], appState: {} });
  assert.equal(huge.scale, 1, "at scale 1 it may still be larger");
});

function renderEnv({ blob }) {
  const calls = { exports: [], draws: [] };
  const ctx = { fillStyle: "", fillRect() {}, drawImage: (...a) => calls.draws.push(a), getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
  const env = {
    doc: { createElement: () => ({ getContext: () => ctx }) },
    win: { createImageBitmap: async () => ({ close() {} }) },
    live: () => [box("a", 100, 100, 2000, 3000)],
    setAppState: () => false,
  };
  const ed = { app: { state: {} } };
  const scene = { exportPng: async (ids, opts) => { calls.exports.push(opts.scale); return blob; } };
  return { env, ed, scene, calls };
}

test("renderPrintedSheet exports at a scale Roam accepts (1 to 4) and draws it into the plan's rectangle", async () => {
  const t = renderEnv({ blob: {} });
  await renderPrintedSheet({ env: t.env, ed: t.ed, scene: t.scene, record: rec(3000, 4000), w: 1800, h: 2400 });
  assert.deepEqual(t.calls.exports, [1]);
  assert.equal(t.calls.draws.length, 1);
});

test("a null export is a failed lift, never a white original", async () => {
  const t = renderEnv({ blob: null });
  await assert.rejects(renderPrintedSheet({ env: t.env, ed: t.ed, scene: t.scene, record: rec(3000, 4000), w: 1800, h: 2400 }), { message: SHEET_NOT_DRAWN });
  assert.equal(t.calls.draws.length, 0);
});

test("the export bounds use the frame names as printed even while the app state still shows the old setting", async () => {
  const frame = { id: "f1", type: "frame", x: 100, y: 200, width: 300, height: 300, angle: 0, isDeleted: false };
  const t = renderEnv({ blob: {} });
  t.env.live = () => [frame];
  t.env.setAppState = () => true;
  t.ed.app.state = { frameRendering: { enabled: true, name: false, outline: true, clip: true } };
  const record = { ...rec(400, 600), print: { theme: "light", background: "white", includeFrames: true } };
  await renderPrintedSheet({ env: t.env, ed: t.ed, scene: t.scene, record, w: 400, h: 600 });
  const dy = t.calls.draws[0][2];
  assert.ok(dy < 200, `the frame label's height is in the bounds (drawn from y ${dy})`);
  const off = renderEnv({ blob: {} });
  off.env.live = () => [frame];
  off.env.setAppState = () => true;
  off.ed.app.state = { frameRendering: { enabled: true, name: true, outline: true, clip: true } };
  await renderPrintedSheet({ env: off.env, ed: off.ed, scene: off.scene, record: { ...record, print: { ...record.print, includeFrames: false } }, w: 400, h: 600 });
  assert.equal(off.calls.draws[0][2], 200, "names switched off: no label height");
});

test("decodePhoto for the quick look asks the decoder for a small copy (resizeWidth, low quality); a full decode asks for nothing", async () => {
  const seen = [];
  const win = { createImageBitmap: async (file, opts) => { seen.push(opts); return { width: 100, height: 50, close() {} }; } };
  const doc = { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }) }) };
  await decodePhoto(win, doc, {}, { maxSide: 1200 });
  await decodePhoto(win, doc, {});
  assert.deepEqual(seen[0], { resizeWidth: 1200, resizeQuality: "low" });
  assert.equal(seen[1], undefined);
});
