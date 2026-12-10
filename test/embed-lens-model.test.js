import assert from "node:assert/strict";
import test from "node:test";

import {
  LENS_STEP, clampT, keepPadding, lensBox, lensGeometry, lensPlacement, lensView, linkMarks, mapLayout, mapPointToCenter,
  marksInView, rovingIndex, viewChoices,
} from "../src/model/embed-lens.js";
import { baseElement } from "../src/model/embeds.js";
import { budget } from "./helpers-bench.js";

const finiteBox = (b) => [b.x, b.y, b.w, b.h].every(Number.isFinite);
const els = [baseElement("a", "rectangle", 100, 100, 200, 100), baseElement("b", "rectangle", 500, 400, 100, 100)];
// Export bounds are [100, 100, 600, 500]; with the export padding of 10 the render is 520 x 420.
const geo = () => lensGeometry({ elements: els, appState: {}, bbox: [90, 90, 310, 210], naturalWidth: 520, naturalHeight: 420 });

test("lensGeometry maps the region into render pixels and rejects empty drawings and bad sizes", () => {
  const g = geo();
  assert.deepEqual(g.origin, [90, 90]);
  assert.deepEqual(g.region, { x: 0, y: 0, w: 220, h: 120 });
  assert.deepEqual(g.whole, { x: 0, y: 0, w: 520, h: 420 });
  assert.equal(lensGeometry({ elements: [], appState: {}, bbox: [0, 0, 1, 1], naturalWidth: 10, naturalHeight: 10 }), null);
  assert.equal(lensGeometry({ elements: els, appState: {}, bbox: [0, 0, 1, 1], naturalWidth: 0, naturalHeight: 10 }), null);
  assert.equal(lensGeometry({ elements: els, appState: {}, bbox: [2000, 2000, 2100, 2100], naturalWidth: 520, naturalHeight: 420 }), null);
  const deleted = lensGeometry({ elements: [{ ...els[0], isDeleted: true }], appState: {}, bbox: [0, 0, 1, 1], naturalWidth: 10, naturalHeight: 10 });
  assert.equal(deleted, null);
});

test("lensBox runs from the region at 0 to the whole drawing at 1 and clamps t", () => {
  const { region, whole } = geo();
  assert.deepEqual(lensBox(region, whole, 0), region);
  assert.deepEqual(lensBox(region, whole, 1), whole);
  assert.deepEqual(lensBox(region, whole, 7), whole);
  assert.deepEqual(lensBox(region, whole, Number.NaN), region);
  const half = lensBox(region, whole, 0.5);
  assert.deepEqual(half, { x: 0, y: 0, w: 370, h: 270 });
  assert.equal(clampT(-1), 0);
  assert.equal(clampT("0.25"), 0.25);
});

test("lensView keeps the embed's shape, starts exactly on the region and keeps a map jump over the drawing", () => {
  const { region, whole } = geo();
  const start = lensView({ region, whole, t: 0, boxW: 220, boxH: 120 });
  assert.deepEqual(start, { x: 0, y: 0, w: 220, h: 120 });
  const out = lensView({ region, whole, t: 1, boxW: 220, boxH: 120 });
  assert.ok(Math.abs(out.w / out.h - 220 / 120) < 1e-9);
  assert.ok(out.w >= whole.w && out.h >= whole.h);
  const jumped = lensView({ region, whole, t: 0, boxW: 220, boxH: 120, center: [5000, 5000] });
  assert.equal(jumped.x + jumped.w, whole.w);
  assert.equal(jumped.y + jumped.h, whole.h);
  const zero = lensView({ region: { x: 0, y: 0, w: 1, h: 1 }, whole, t: 0, boxW: 0, boxH: 0 });
  assert.ok(finiteBox(zero));
  assert.equal(lensView({}), null);
});

test("lensPlacement puts the view's corner at the box corner and scales it to the box width", () => {
  const p = lensPlacement({ view: { x: 100, y: 50, w: 200, h: 100 }, boxW: 400, boxH: 200 });
  assert.deepEqual(p, { left: -200, top: -100, scale: 2 });
  assert.deepEqual(lensPlacement({ view: null, boxW: 400, boxH: 200 }), { left: 0, top: 0, scale: 1 });
  assert.deepEqual(lensPlacement({ view: { x: 0, y: 0, w: 0, h: 0 }, boxW: 1, boxH: 1 }), { left: 0, top: 0, scale: 1 });
});

test("the inset map fits the drawing and turns a click back into a centre", () => {
  const whole = { x: 0, y: 0, w: 520, h: 420 };
  const m = mapLayout({ whole, view: { x: 52, y: 42, w: 104, h: 84 }, maxW: 104, maxH: 84 });
  assert.equal(m.w, 104);
  assert.equal(m.h, 84);
  assert.deepEqual(m.box, { x: 10.4, y: 8.4, w: 20.8, h: 16.8 });
  assert.deepEqual(mapPointToCenter({ whole, k: m.k, mx: 52, my: 42 }), [260, 210]);
  assert.equal(mapLayout({ whole: { x: 0, y: 0, w: 0, h: 5 } }), null);
  assert.equal(mapPointToCenter({ whole, k: 0, mx: 1, my: 1 }), null);
});

test("linkMarks lists linked live elements in render pixels; rotated ones stay finite; marksInView clips to the view", () => {
  const input = [
    { ...baseElement("l1", "rectangle", 100, 100, 50, 20), link: "[[Page A]]" },
    { ...baseElement("l2", "rectangle", 400, 300, 40, 40), link: "  ", angle: 0.3 },
    { ...baseElement("l3", "rectangle", 400, 300, 40, 40), link: "((abcdefghi))", angle: 0.7 },
    { ...baseElement("l4", "rectangle", 0, 0, 10, 10), link: "[[Gone]]", isDeleted: true },
    baseElement("plain", "rectangle", 0, 0, 10, 10),
  ];
  const before = JSON.stringify(input);
  const marks = linkMarks(input, [90, 90]);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(marks.map((m) => m.id), ["l1", "l3"]);
  assert.deepEqual([marks[0].x, marks[0].y, marks[0].w, marks[0].h], [10, 10, 50, 20]);
  assert.ok(marks.every(finiteBox));
  assert.deepEqual(linkMarks(null, [0, 0]), []);
  assert.equal(linkMarks(Array.from({ length: 300 }, (_, i) => ({ ...baseElement(`x${i}`, "rectangle", i, 0, 1, 1), link: "[[P]]" })), [0, 0]).length, 200);
  const shown = marksInView(marks, { x: 0, y: 0, w: 100, h: 100 }, 2);
  assert.deepEqual(shown.map((m) => [m.id, m.left, m.top, m.width, m.height]), [["l1", 20, 20, 100, 40]]);
  assert.deepEqual(marksInView(marks, null, 1), []);
});

test("keepPadding adds the lens growth to the region's padding, caps it, and says whole at the end of the slide", () => {
  const { region, whole } = geo();
  assert.deepEqual(keepPadding({ region, whole, t: 1, kind: "rect" }), { whole: true });
  assert.equal(keepPadding({ region, whole, t: 0.5, kind: "poly" }), null);
  assert.deepEqual(keepPadding({ region, whole, t: 0, kind: "area", basePad: 10 }), { vpad: 10 });
  assert.deepEqual(keepPadding({ region, whole, t: 0.2, kind: "frame", basePad: 10 }), { vpad: 70 });
  assert.deepEqual(keepPadding({ region, whole, t: 0.9, kind: "group", basePad: 10 }), { vpad: 200 });
});

test("viewChoices lists whole drawing, frames and other regions, marks the current one and caps the list", () => {
  const rows = viewChoices({ frames: [{ id: "f1", name: "One" }], regions: [{ uid: "r2", label: "Legend" }], current: "frame:f1" });
  assert.deepEqual(rows.map((r) => r.value), ["region", "whole", "frame:f1", "ref:r2"]);
  assert.deepEqual(rows.filter((r) => r.current).map((r) => r.label), ["Frame: One"]);
  const many = viewChoices({ frames: Array.from({ length: 300 }, (_, i) => ({ id: `f${i}`, name: `F${i}` })) });
  assert.equal(many.length, 200);
});

test("rovingIndex wraps arrows and handles Home and End", () => {
  assert.equal(rovingIndex(0, 3, "ArrowRight"), 1);
  assert.equal(rovingIndex(2, 3, "ArrowRight"), 0);
  assert.equal(rovingIndex(0, 3, "ArrowLeft"), 2);
  assert.equal(rovingIndex(1, 3, "Home"), 0);
  assert.equal(rovingIndex(1, 3, "End"), 2);
  assert.equal(rovingIndex(1, 3, "a"), null);
  assert.equal(rovingIndex(0, 0, "ArrowRight"), null);
  assert.equal(LENS_STEP, 0.1);
});

test("link marks and the lens geometry for a 5,000 element drawing take well under 50 ms", () => {
  const big = Array.from({ length: 5000 }, (_, i) => ({ ...baseElement(`e${i}`, "rectangle", (i % 100) * 30, Math.floor(i / 100) * 30, 20, 20), link: i % 3 ? undefined : "[[P]]", angle: i % 7 ? 0 : 0.4 }));
  const times = [];
  for (let k = 0; k < 3; k += 1) {
    const t = performance.now();
    const g = lensGeometry({ elements: big, appState: {}, bbox: [0, 0, 100, 100], naturalWidth: 3010, naturalHeight: 1510 });
    const marks = linkMarks(big, g.origin);
    marksInView(marks, lensView({ region: g.region, whole: g.whole, t: 0.5, boxW: 400, boxH: 300 }), 1);
    times.push(performance.now() - t);
  }
  assert.ok(Math.min(...times) < budget(50), `best ${Math.min(...times).toFixed(1)} ms`);
});
