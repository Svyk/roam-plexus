import test from "node:test";
import assert from "node:assert/strict";
import { fitZoom, fitZoomInsets, regionSceneBBox, exportBounds, viewPngCropRect, FRAME_LABEL_HEIGHT, VIEW_EXPORT_PADDING } from "../src/model/scene.js";
import { createSidebarRestore } from "../src/host/fs-corner.js";

// ---- 1. padded fit ----

test("fitZoomInsets leaves the insets clear above, below and at the sides", () => {
  const W = 1200, H = 800;
  const insets = { top: 64, bottom: 72, left: 24, right: 24 };
  const boxes = [[0, 0, 4000, 3000], [-500, -50, 3000, 2500], [10, 10, 900, 400]];
  for (const bbox of boxes) {
    const r = fitZoomInsets({ bbox, viewportWidth: W, viewportHeight: H, insets, maxZoom: 4 });
    const top = (bbox[1] + r.scrollY) * r.zoom;
    const bottom = (bbox[3] + r.scrollY) * r.zoom;
    const left = (bbox[0] + r.scrollX) * r.zoom;
    const right = (bbox[2] + r.scrollX) * r.zoom;
    const eps = 1e-6;
    assert.ok(top >= insets.top - eps, `top ${top}`);
    assert.ok(H - bottom >= insets.bottom - eps, `bottom ${H - bottom}`);
    assert.ok(left >= insets.left - eps, `left ${left}`);
    assert.ok(W - right >= insets.right - eps, `right ${W - right}`);
  }
});

test("fitZoomInsets caps at maxZoom and centres in the free area", () => {
  const r = fitZoomInsets({ bbox: [0, 0, 100, 100], viewportWidth: 1000, viewportHeight: 800, insets: { top: 80, bottom: 80, left: 24, right: 24 }, maxZoom: 1 });
  assert.equal(r.zoom, 1);
  assert.equal((50 + r.scrollY) * r.zoom, 400);
  assert.equal((50 + r.scrollX) * r.zoom, 500);
});

test("fitZoom (Shift+1 path) is unchanged: symmetric margin only", () => {
  const r = fitZoom({ bbox: [0, 0, 1000, 500], viewportWidth: 1000, viewportHeight: 1000 });
  assert.equal(r.zoom, 0.76);
  assert.equal(r.scrollY, 500 / 0.76 - 250);
});

test("fit with measured toolbar heights clears both bars by 16 px", () => {
  const top = 90, bottom = 60;
  const box = [0, 0, 3000, 2000];
  const r = fitZoomInsets({ bbox: box, viewportWidth: 1000, viewportHeight: 700, insets: { top: top + 16, bottom: bottom + 16, left: 24, right: 24 } });
  assert.ok((box[1] + r.scrollY) * r.zoom >= top + 16 - 1e-6);
  assert.ok(700 - (box[3] + r.scrollY) * r.zoom >= bottom + 16 - 1e-6);
});

// ---- 2. sidebar restore ----

function fakeSidebar({ open = false, windows = [{ "window-id": "w1", "block-uid": "aaaaaaaaa" }] } = {}) {
  const calls = [];
  const state = { open, windows: windows.slice() };
  const api = {
    getWindows: () => state.windows.slice(),
    open: () => { calls.push("open"); state.open = true; },
    close: () => { calls.push("close"); state.open = false; },
    addWindow: () => { calls.push("addWindow"); },
    removeWindow: () => { calls.push("removeWindow"); },
  };
  return { state, calls, api, restore: createSidebarRestore({ isOpen: () => state.open, open: api.open, close: api.close }) };
}

test("sidebar opened by the corner button is closed again on leaving full screen", () => {
  const s = fakeSidebar({ open: false });
  s.restore.open();
  assert.equal(s.state.open, true);
  assert.equal(s.restore.restore(), true);
  assert.equal(s.state.open, false);
});

test("sidebar that was open before is left open", () => {
  const s = fakeSidebar({ open: true });
  s.restore.open();
  assert.equal(s.restore.restore(), false);
  assert.equal(s.state.open, true);
});

test("sidebar closed by the user in between is not touched again", () => {
  const s = fakeSidebar({ open: false });
  s.restore.open();
  s.restore.close();
  s.calls.length = 0;
  assert.equal(s.restore.restore(), false);
  assert.deepEqual(s.calls, []);
});

test("sidebar restore never adds or removes windows", () => {
  const s = fakeSidebar({ open: false });
  const before = JSON.stringify(s.api.getWindows());
  s.restore.open();
  s.restore.restore();
  assert.equal(JSON.stringify(s.api.getWindows()), before);
  assert.ok(!s.calls.includes("addWindow") && !s.calls.includes("removeWindow"));
});

// ---- 3. frame label offset ----

const frameEls = (extra = {}) => [
  { id: "fr", type: "frame", x: 700, y: 300, width: 300, height: 220, angle: 0, name: "Frame A", ...extra },
];

test("frame label: cold bbox and hot export bounds use the same 20.5 offset", () => {
  assert.equal(FRAME_LABEL_HEIGHT, 20.5);
  const els = frameEls();
  const box = regionSceneBBox({ kind: "frame", frameId: "fr", pad: 0 }, els, {});
  const eb = exportBounds(els, {});
  assert.equal(box.bbox[1], 300 - 20.5);
  assert.equal(eb[1], 300 - 20.5);
  assert.equal(box.bbox[1], eb[1]);
});

test("frame label: frameRendering name false hides it in both paths", () => {
  const els = frameEls();
  const appState = { frameRendering: { name: false, outline: false } };
  const box = regionSceneBBox({ kind: "frame", frameId: "fr", pad: 0 }, els, appState);
  const eb = exportBounds(els, appState);
  assert.equal(box.bbox[1], 300);
  assert.equal(eb[1], 300);
});

test("frame label: the crop rect of a frame region starts at the PNG's label row, and shrinks by 20.5 when names are off", () => {
  const els = frameEls();
  const pad = VIEW_EXPORT_PADDING;
  for (const name of [true, false]) {
    const appState = name ? {} : { frameRendering: { name: false } };
    const eb = exportBounds(els, appState);
    const nw = Math.round(eb[2] - eb[0] + 2 * pad), nh = Math.round(eb[3] - eb[1] + 2 * pad);
    const box = regionSceneBBox({ kind: "frame", frameId: "fr", pad: 0 }, els, appState);
    const crop = viewPngCropRect({ elements: els, appState, bbox: box.bbox, naturalWidth: nw, naturalHeight: nh });
    assert.ok(!crop.error, JSON.stringify(crop));
    assert.equal(crop.sy, pad);
    assert.equal(crop.sh, Math.round(220 + (name ? 20.5 : 0)));
  }
});

test("frame label: a cframe crop never includes the label", () => {
  const box = regionSceneBBox({ kind: "cframe", frameId: "fr" }, frameEls(), {});
  assert.equal(box.bbox[1], 300);
});

test("toolbar: bottom controls are sorted by where they sit, so the zoom group on the right reserves the right side", async () => {
  const { splitSides } = await import("../src/model/toolbar-place.js");
  const rect = { left: 0, width: 1000, top: 0, bottom: 880 };
  const zoomRight = { left: 820, right: 990, top: 834, bottom: 866 };
  const help = { left: 960, right: 990, top: 834, bottom: 866 };
  const map = { left: 12, right: 172, top: 756, bottom: 866 };
  const { leftBoxes, rightBoxes } = splitSides([zoomRight, help, map, { left: 5, right: 5, top: 1, bottom: 1 }], rect);
  assert.deepEqual(leftBoxes, [map]);
  assert.deepEqual(rightBoxes, [zoomRight, help]);
});

test("full screen: the zoom and undo group moves to the bottom right next to help", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
  assert.match(css, /\.excalidraw-outer-container\.full-screen \.layer-ui__wrapper__footer-left \{\s*order: 2;\s*margin-left: auto;/);
});
