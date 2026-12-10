import assert from "node:assert/strict";
import test from "node:test";

import { ROOT_H, ROOT_STEP, ROOT_W, elementBoxes, freeRootSpot } from "../src/model/mm-place.js";

const box = { x: 100, y: 100, width: ROOT_W, height: ROOT_H };
const rect = (x, y, width, height, extra = {}) => ({ x, y, width, height, isDeleted: false, ...extra });

test("an empty scene keeps the wanted spot", () => {
  assert.deepEqual(freeRootSpot(box, elementBoxes([])), { x: 100, y: 100 });
  assert.deepEqual(freeRootSpot(box, elementBoxes(null)), { x: 100, y: 100 });
});

test("a root already on the spot pushes the next one down by 72", () => {
  const boxes = elementBoxes([rect(100, 100, ROOT_W, ROOT_H)]);
  assert.deepEqual(freeRootSpot(box, boxes), { x: 100, y: 100 + ROOT_STEP });
});

test("several stacked roots step past all of them", () => {
  const boxes = elementBoxes([rect(100, 100, 140, 48), rect(100, 172, 140, 48), rect(100, 244, 140, 48)]);
  assert.deepEqual(freeRootSpot(box, boxes), { x: 100, y: 316 });
});

test("a box that only touches an edge is free", () => {
  const boxes = elementBoxes([rect(240, 100, 50, 48), rect(100, 148, 140, 20)]);
  assert.deepEqual(freeRootSpot(box, boxes), { x: 100, y: 100 });
});

test("deleted elements and elements without a finite size are ignored", () => {
  const boxes = elementBoxes([
    rect(100, 100, 140, 48, { isDeleted: true }),
    rect(100, 100, NaN, 48),
    { x: 100, y: 100 },
    null,
  ]);
  assert.equal(boxes.length, 0);
  assert.deepEqual(freeRootSpot(box, boxes), { x: 100, y: 100 });
});

test("a negative size still counts as the box it spans", () => {
  const boxes = elementBoxes([rect(240, 148, -140, -48)]);
  assert.deepEqual(freeRootSpot(box, boxes), { x: 100, y: 100 + ROOT_STEP });
});

test("with no free spot the last candidate is used", () => {
  const boxes = elementBoxes([rect(0, 0, 400, 5000)]);
  assert.deepEqual(freeRootSpot(box, boxes), { x: 100, y: 100 + 12 * ROOT_STEP });
  assert.deepEqual(freeRootSpot(box, boxes, { step: 10, tries: 3 }), { x: 100, y: 130 });
});

test("5,000 elements and a blocked column still give a spot", () => {
  const els = Array.from({ length: 5000 }, (_, i) => rect(100 + (i % 50), 100 + (i % 900), 20, 20));
  const spot = freeRootSpot(box, elementBoxes(els));
  assert.ok(Number.isFinite(spot.x) && Number.isFinite(spot.y));
  assert.ok(spot.y >= 100 && spot.y <= 100 + 12 * ROOT_STEP);
});
