import assert from "node:assert/strict";
import test from "node:test";

import { placeToolbar } from "../src/model/toolbar-place.js";
import { createEditorToolbar } from "../src/view/toolbar.js";

const rect = { left: 0, top: 0, width: 1000, bottom: 700 };
const zoom = { left: 14, right: 129, top: 656, bottom: 687 };
const undo = { left: 135, right: 205, top: 656, bottom: 687 };
const help = { left: 955, right: 986, top: 656, bottom: 687 };

test("no corner controls: centred, 24px margin, 16px above the bottom", () => {
  assert.deepEqual(placeToolbar({ rect, barHeight: 36 }), { left: 500, top: 648, maxWidth: 976 });
});

test("both corners on a wide canvas keep the bar between them, centred in the free span when the corners differ", () => {
  const p = placeToolbar({ rect, leftBoxes: [zoom, undo], rightBoxes: [help], barHeight: 36 });
  assert.equal(p.maxWidth, (1000 - 45 - 12) - (205 + 12));
  assert.equal(p.left, (217 + 943) / 2);
  assert.equal(p.top, 648);
});

test("narrow canvas: the bar stays low in the free span while that is wide enough, else full width and raised", () => {
  const narrow = { left: 0, top: 0, width: 600, bottom: 700 };
  const p = placeToolbar({ rect: narrow, leftBoxes: [zoom, undo], rightBoxes: [{ ...help, left: 555, right: 586 }], barHeight: 36 });
  assert.equal(p.maxWidth, (600 - 45 - 12) - 217);
  assert.equal(p.top, 648);
  const tight = { left: 0, top: 0, width: 480, bottom: 700 };
  const q = placeToolbar({ rect: tight, leftBoxes: [zoom, undo], rightBoxes: [{ ...help, left: 435, right: 466 }], barHeight: 36 });
  assert.equal(q.maxWidth, 456);
  assert.equal(q.top, 656 - 8 - 36);
});

test("raised bar never rises above the canvas top plus 8", () => {
  const p = placeToolbar({ rect: { left: 0, top: 0, width: 300, bottom: 100 }, leftBoxes: [{ left: 0, right: 200, top: 20, bottom: 50 }], barHeight: 60 });
  assert.equal(p.top, 8);
});

test("inset shrinks the visible canvas and moves the centre", () => {
  const p = placeToolbar({ rect, inset: 320, leftBoxes: [zoom], barHeight: 36 });
  assert.equal(p.left, (141 + 668) / 2);
  assert.equal(p.maxWidth, 668 - 141);
});

test("zero-size corner boxes are ignored", () => {
  const zero = { left: 500, right: 500, top: 656, bottom: 656 };
  assert.deepEqual(placeToolbar({ rect, leftBoxes: [zero], rightBoxes: [zero], barHeight: 36 }), placeToolbar({ rect, barHeight: 36 }));
});

test("a ResizeObserver on the outer box re-places the bar and dispose disconnects it", () => {
  const bar = { style: {}, className: "", append() {}, remove() {}, getBoundingClientRect: () => ({ height: 36 }) };
  let cb = null;
  let disconnected = 0;
  let observed = null;
  class FakeRO {
    constructor(f) { cb = f; }
    observe(el) { observed = el; }
    disconnect() { disconnected++; }
  }
  const doc = {
    defaultView: { ResizeObserver: FakeRO, getComputedStyle: () => ({ zIndex: "auto" }), addEventListener() {}, removeEventListener() {} },
    body: { append() {} },
    createElement: (tag) => (tag === "div" ? bar : { addEventListener() {}, style: {} }),
  };
  let width = 1000;
  const outer = {
    parentElement: null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height: 700, right: width, bottom: 700 }),
  };
  const tb = createEditorToolbar({ doc, onAreaRegion() {}, onImageRegion() {} });
  tb.show(outer);
  assert.equal(observed, outer);
  assert.equal(bar.style.left, "500px");
  width = 600;
  cb();
  assert.equal(bar.style.left, "300px");
  assert.equal(bar.style.maxWidth, "576px");
  tb.dispose();
  assert.equal(disconnected, 1);
});

test("place() sets width max-content and maxWidth follows the corner boxes", () => {
  const bar = { style: {}, className: "", append() {}, remove() {}, getBoundingClientRect: () => ({ height: 36 }) };
  const doc = {
    defaultView: { getComputedStyle: () => ({ zIndex: "auto" }), addEventListener() {}, removeEventListener() {} },
    body: { append() {} },
    createElement: (tag) => (tag === "div" ? bar : { addEventListener() {}, style: {} }),
  };
  const node = (b) => ({ getBoundingClientRect: () => ({ ...b, width: b.right - b.left, height: b.bottom - b.top }) });
  const outer = {
    parentElement: null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 700, right: 1000, bottom: 700 }),
    querySelectorAll: (sel) => (sel === ".zoom-actions" ? [node(zoom)] : sel === ".help-icon" ? [node(help)] : []),
  };
  createEditorToolbar({ doc, onAreaRegion() {}, onImageRegion() {} }).show(outer);
  assert.equal(bar.style.width, "max-content");
  assert.equal(bar.style.maxWidth, `${(1000 - 45 - 12) - (129 + 12)}px`);
});
