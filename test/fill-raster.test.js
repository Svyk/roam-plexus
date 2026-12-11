import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  MAX_POINTS, boundaryItems, floodRegion, growIntoWalls, insertAt, openSeed, planFillClick, prepareRaster, previewRing,
  rasterWalls, regionAt, sampleHex, sceneSignature, simplifyRing, traceOuter, viewGrid,
} from "../src/model/fill-raster.js";
import { budget } from "./helpers-bench.js";

const view = { zoom: { value: 1 }, width: 600, height: 400, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 };
let counter = 0;
const newId = () => `n${(counter += 1)}`;
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), strokeWidth: 2, ...extra });
const line = (id, abs, extra = {}) => {
  const [x, y] = abs[0];
  const points = abs.map(([a, b]) => [a - x, b - y]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(id, "line", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points, strokeWidth: 2, startBinding: null, endBinding: null, ...extra };
};
const circle = (cx, cy, r, n = 160) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);

test("viewGrid: one cell per screen pixel, capped, and null for an empty view", () => {
  assert.deepEqual(viewGrid(view), { x0: 0, y0: 0, cell: 1, w: 600, h: 400 });
  const zoomed = viewGrid({ ...view, zoom: { value: 2 }, scrollX: -100, scrollY: -50 });
  assert.equal(zoomed.cell, 0.5);
  assert.equal(zoomed.x0, 100);
  assert.equal(zoomed.y0, 50);
  const big = viewGrid({ ...view, width: 5000, height: 3000 });
  assert.ok(big.w <= 1400 && big.h <= 1400 && big.cell > 1);
  assert.equal(viewGrid({ ...view, width: 0 }), null);
  assert.equal(viewGrid(null), null);
});

test("floodRegion fills a closed ring and reports an open one", () => {
  const w = 20;
  const h = 20;
  const walls = new Uint8Array(w * h);
  for (let i = 5; i <= 14; i += 1) { walls[5 * w + i] = 1; walls[14 * w + i] = 1; walls[i * w + 5] = 1; walls[i * w + 14] = 1; }
  const closed = floodRegion(walls, w, h, 10, 10);
  assert.equal(closed.count, 8 * 8);
  assert.equal(floodRegion(walls, w, h, 2, 2).open, true);
  walls[10 * w + 14] = 0;
  assert.equal(floodRegion(walls, w, h, 10, 10).open, true);
});

test("openSeed steps off a stroke to the nearest open cell", () => {
  const w = 10;
  const h = 10;
  const walls = new Uint8Array(w * h).fill(0);
  walls[5 * w + 5] = 1;
  assert.deepEqual(openSeed(walls, w, h, 4, 4), [4, 4]);
  const near = openSeed(walls, w, h, 5, 5);
  assert.ok(Math.abs(near[0] - 5) + Math.abs(near[1] - 5) <= 2);
  assert.equal(openSeed(walls, w, h, -1, 3), null);
});

test("traceOuter returns the outer boundary clockwise; growIntoWalls grows only into walls", () => {
  const w = 8;
  const h = 8;
  const mask = new Uint8Array(w * h);
  for (let y = 2; y < 5; y += 1) for (let x = 2; x < 6; x += 1) mask[y * w + x] = 1;
  const ring = traceOuter(mask, w, h);
  assert.equal(ring.length, 14, "one corner per unit of boundary");
  assert.ok(ring.every(([x, y]) => x === 2 || x === 6 || y === 2 || y === 5));
  const walls = new Uint8Array(w * h);
  walls[2 * w + 1] = 1;
  walls[2 * w + 0] = 1;
  const grown = growIntoWalls(mask, walls, w, h, 1);
  assert.equal(grown[2 * w + 1], 1);
  assert.equal(grown[2 * w + 0], 0);
  assert.equal(grown[3 * w + 1], 0);
  assert.equal(mask[2 * w + 1], 0);
});

test("simplifyRing keeps at most 200 points and a ring of at least three", () => {
  const ring = circle(0, 0, 300, 1200).slice(0, -1);
  const out = simplifyRing(ring, 1);
  assert.ok(out.length <= MAX_POINTS && out.length >= 3);
  assert.equal(simplifyRing([[0, 0], [1, 1]], 1), null);
});

test("regionAt: a rectangle's inside is a closed region that touches the rectangle; outside is open", () => {
  const els = [rect("r", 100, 100, 200, 150)];
  const raster = prepareRaster(els, view);
  const inside = regionAt(raster, { x: 200, y: 175 }, { touching: true });
  assert.ok(inside.points.length >= 4 && inside.points.length <= MAX_POINTS);
  assert.ok(inside.area > 0.9 * 200 * 150 && inside.area < 1.1 * 200 * 150);
  assert.deepEqual([...inside.touching], ["r"]);
  assert.equal(regionAt(raster, { x: 20, y: 20 }).open, true);
  assert.ok(regionAt(null, { x: 1, y: 1 }).error);
});

test("regionAt: areas formed by several crossing strokes", () => {
  const els = [line("h", [[50, 200], [350, 200]]), line("h2", [[50, 100], [350, 100]]), line("v", [[100, 50], [100, 250]]), line("v2", [[300, 50], [300, 250]])];
  const raster = prepareRaster(els, view);
  const mid = regionAt(raster, { x: 200, y: 150 }, { touching: true });
  assert.ok(mid.area > 0.8 * 200 * 100 && mid.area < 1.2 * 200 * 100, String(mid.area));
  assert.equal(mid.touching.size, 4);
  assert.equal(regionAt(raster, { x: 200, y: 20 }).open, true);
});

test("a gap of a few pixels does not leak; a big gap does", () => {
  const small = [line("a", [[100, 100], [300, 100], [300, 250], [100, 250], [100, 104]])];
  assert.ok(regionAt(prepareRaster(small, view), { x: 200, y: 175 }).points);
  const large = [line("a", [[100, 100], [300, 100], [300, 250], [100, 250], [100, 160]])];
  assert.equal(regionAt(prepareRaster(large, view), { x: 200, y: 175 }).open, true);
});

test("planFillClick adds a closed, filled, stroke-less line just below the lowest bounding stroke", () => {
  const filler = rect("bg", 10, 10, 40, 40, { backgroundColor: "transparent" });
  const els = [filler, rect("r", 100, 100, 200, 150), line("v", [[200, 80], [200, 280]])];
  const before = JSON.stringify(els);
  const plan = planFillClick({ elements: els, appState: view, point: { x: 150, y: 175 }, color: "#ff0000", newId });
  assert.equal(JSON.stringify(els), before);
  assert.equal(plan.at, 1);
  const el = plan.added;
  assert.equal(el.type, "line");
  assert.equal(el.strokeColor, "transparent");
  assert.equal(el.backgroundColor, "#ff0000");
  assert.equal(el.fillStyle, "solid");
  assert.equal(el.customData.plexus.fill, true);
  assert.deepEqual(el.points[0], [0, 0]);
  assert.deepEqual(el.points[0].map(Math.round), el.points.at(-1).map((v, i) => Math.round(v - el.points.at(-1)[i])));
  for (const [x, y] of el.points) assert.ok(Number.isFinite(x) && Number.isFinite(y));
  const next = insertAt(els, el, plan.at);
  assert.deepEqual(next.map((e) => e.id), ["bg", el.id, "r", "v"]);
});

test("planFillClick recolours an existing fill, and says when nothing changes", () => {
  const first = planFillClick({ elements: [rect("r", 100, 100, 200, 150)], appState: view, point: { x: 150, y: 175 }, color: "#ff0000", newId });
  const fill = first.added;
  const els = [fill, rect("r", 100, 100, 200, 150)];
  const plan = planFillClick({ elements: els, appState: view, point: { x: 150, y: 175 }, color: "#00ff00", newId });
  assert.equal(plan.recolour.id, fill.id);
  assert.deepEqual(plan.patch, { backgroundColor: "#00ff00" });
  assert.equal(planFillClick({ elements: els, appState: view, point: { x: 150, y: 175 }, color: "#ff0000", newId }).error, "Already that colour");
});

test("planFillClick recolours a filled shape that nothing crosses, but fills a part of one that is crossed", () => {
  const filled = rect("r", 100, 100, 200, 150, { backgroundColor: "#ffc9c9" });
  const plain = planFillClick({ elements: [filled], appState: view, point: { x: 150, y: 175 }, color: "#228be6", newId });
  assert.equal(plain.recolour.id, "r");
  const crossed = planFillClick({ elements: [filled, line("v", [[200, 80], [200, 280]])], appState: view, point: { x: 150, y: 175 }, color: "#228be6", newId });
  assert.ok(crossed.added);
  assert.equal(crossed.at, 1, "above the filled shape so it stays visible");
});

test("planFillClick: an open area writes nothing and says so", () => {
  const plan = planFillClick({ elements: [line("o", [[10, 10], [300, 10]])], appState: view, point: { x: 50, y: 50 }, color: "#ff0000", newId });
  assert.deepEqual(plan, { error: "That area is not closed" });
  assert.ok(planFillClick({ elements: [], appState: view, point: { x: 1, y: 1 }, color: "nope", newId }).error);
  assert.ok(planFillClick({ elements: [], appState: view, point: null, color: "#ff0000", newId }).error);
});

test("boundaryItems skips transparent strokes, deleted and locked-agnostic elements, and our own fills", () => {
  const ours = { ...line("f", [[0, 0], [10, 10], [0, 10]]), customData: { plexus: { fill: true } } };
  const els = [rect("a", 0, 0, 10, 10), rect("b", 0, 0, 10, 10, { strokeColor: "transparent" }), rect("c", 0, 0, 10, 10, { isDeleted: true }), rect("d", 0, 0, 10, 10, { locked: true }), ours];
  assert.deepEqual(boundaryItems(els).map((i) => i.el.id), ["a", "d"]);
});

test("a circle drawn as a 160-point line fills with at most 200 points", () => {
  const els = [line("c", circle(300, 200, 120))];
  const plan = planFillClick({ elements: els, appState: view, point: { x: 300, y: 200 }, color: "#ff0000", newId });
  assert.ok(plan.added.points.length <= MAX_POINTS + 1);
});

test("previewRing matches what a click would paint", () => {
  const els = [rect("r", 100, 100, 200, 150)];
  const raster = prepareRaster(els, view);
  const ring = previewRing({ elements: els, raster, point: { x: 200, y: 175 } });
  assert.ok(ring.length >= 4);
  assert.equal(previewRing({ elements: els, raster, point: { x: 10, y: 10 } }), null);
  assert.equal(previewRing({ elements: els, raster, point: null }), null);
});

test("sceneSignature changes when an element changes; sampleHex reads a pixel", () => {
  const a = [rect("a", 0, 0, 10, 10)];
  assert.notEqual(sceneSignature(a), sceneSignature([{ ...a[0], version: 5 }]));
  const ctx = { getImageData: () => ({ data: [255, 0, 16, 255] }) };
  assert.equal(sampleHex(ctx, 3.7, 4.2), "#ff0010");
  assert.equal(sampleHex({ getImageData: () => ({ data: [1, 2, 3, 0] }) }, 0, 0), null);
  assert.equal(sampleHex({ getImageData: () => { throw new Error("tainted"); } }, 0, 0), null);
});

test("rasterWalls of 5,000 strokes is fast", () => {
  const els = Array.from({ length: 5000 }, (_, i) => line(`e${i}`, [[(i * 37) % 500, (i * 17) % 350], [((i * 37) % 500) + 40, ((i * 17) % 350) + 25]]));
  const grid = viewGrid(view);
  const items = boundaryItems(els);
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    rasterWalls(items, grid);
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(400), `raster took ${best} ms`);
  const t = performance.now();
  regionAt(prepareRaster(els.slice(0, 50), view), { x: 250, y: 200 });
  assert.ok(performance.now() - t < budget(400));
});
