import assert from "node:assert/strict";
import test from "node:test";

import { cycleTarget, distToSegment, elementsAtPoint, lassoPick, outlinePoints, pointInPolygon, segmentsIntersect, zoomAtPoint } from "../src/model/hit-tools.js";
import { baseElement } from "../src/model/embeds.js";

const box = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const line = (id, x, y, points, extra = {}) => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(id, "line", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points, ...extra };
};
const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("pointInPolygon: inside, outside, concave notch, degenerate polygon", () => {
  const poly = square(0, 0, 10, 10);
  assert.equal(pointInPolygon([5, 5], poly), true);
  assert.equal(pointInPolygon([11, 5], poly), false);
  const concave = [[0, 0], [10, 0], [10, 10], [5, 3], [0, 10]];
  assert.equal(pointInPolygon([5, 8], concave), false);
  assert.equal(pointInPolygon([5, 1], concave), true);
  assert.equal(pointInPolygon([1, 1], []), false);
  assert.equal(pointInPolygon([1, 1], [[0, 0], [1, 1]]), false);
});

test("distToSegment and segmentsIntersect", () => {
  near(distToSegment([5, 3], [0, 0], [10, 0]), 3);
  near(distToSegment([-4, 3], [0, 0], [10, 0]), 5);
  near(distToSegment([3, 4], [0, 0], [0, 0]), 5);
  assert.equal(segmentsIntersect([0, 0], [10, 10], [0, 10], [10, 0]), true);
  assert.equal(segmentsIntersect([0, 0], [1, 1], [5, 5], [6, 4]), false);
  assert.equal(segmentsIntersect([0, 0], [10, 0], [10, 0], [10, 5]), true);
});

test("outlinePoints: box 8 points, rotation applied, ellipse 16, line all points, finite for zero size", () => {
  const r = box("r", "rectangle", 0, 0, 20, 10);
  assert.equal(outlinePoints(r).length, 8);
  const rot = box("r", "rectangle", 0, 0, 20, 10, { angle: Math.PI / 2 });
  const [tl] = outlinePoints(rot);
  near(tl[0], 15);
  near(tl[1], -5);
  assert.equal(outlinePoints(box("e", "ellipse", 0, 0, 10, 10)).length, 16);
  assert.equal(outlinePoints(box("d", "diamond", 0, 0, 10, 10)).length, 8);
  assert.equal(outlinePoints(line("l", 5, 5, [[0, 0], [10, 0], [10, 10]])).length, 3);
  for (const el of [box("z", "rectangle", 3, 3, 0, 0), box("z", "ellipse", 3, 3, 0, 0), line("l", 1, 1, [[0, 0]])]) {
    for (const p of outlinePoints(el)) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]));
  }
  assert.deepEqual(outlinePoints(null), []);
});

test("lassoPick contain: only fully enclosed elements; overlap: also crossed ones", () => {
  const inside = box("in", "rectangle", 10, 10, 20, 20);
  const crossing = box("cross", "rectangle", 80, 10, 40, 20);
  const outside = box("out", "rectangle", 300, 300, 10, 10);
  const poly = square(0, 0, 100, 100);
  const els = [inside, crossing, outside];
  assert.deepEqual(lassoPick(els, poly, "contain"), ["in"]);
  assert.deepEqual(lassoPick(els, poly, "overlap").sort(), ["cross", "in"]);
});

test("lassoPick overlap: lasso crossing an element with every corner outside still picks it", () => {
  const wide = box("w", "rectangle", 0, 40, 200, 20);
  const thin = square(90, 0, 110, 100);
  assert.deepEqual(lassoPick([wide], thin, "overlap"), ["w"]);
  assert.deepEqual(lassoPick([wide], thin, "contain"), []);
});

test("lassoPick: rotated rectangle, ellipse, diamond and lines", () => {
  const rot = box("rot", "rectangle", 40, 40, 100, 10, { angle: Math.PI / 2 });
  // after rotation the element is a vertical bar centred at (90, 45): x 85..95, y -5..95
  const poly = square(0, 0, 100, 60);
  assert.deepEqual(lassoPick([rot], poly, "contain"), []);
  assert.deepEqual(lassoPick([rot], poly, "overlap"), ["rot"]);
  const ell = box("el", "ellipse", 10, 10, 30, 30);
  const dia = box("di", "diamond", 50, 10, 30, 30);
  assert.deepEqual(lassoPick([ell, dia], square(0, 0, 100, 60), "contain").sort(), ["di", "el"]);
  const ln = line("ln", 0, 0, [[0, 0], [50, 50], [200, 50]]);
  assert.deepEqual(lassoPick([ln], square(40, 40, 60, 60), "overlap"), ["ln"]);
  assert.deepEqual(lassoPick([ln], square(40, 40, 60, 60), "contain"), []);
});

test("lassoPick skips locked, deleted and bound text; groups and bound text come along", () => {
  const a = box("a", "rectangle", 10, 10, 10, 10, { groupIds: ["g"] });
  const b = box("b", "rectangle", 500, 500, 10, 10, { groupIds: ["g"] });
  const locked = box("lk", "rectangle", 20, 20, 10, 10, { locked: true });
  const gone = box("gone", "rectangle", 20, 20, 10, 10, { isDeleted: true });
  const label = box("t", "text", 12, 12, 5, 5, { containerId: "c" });
  const c = box("c", "rectangle", 40, 40, 20, 20, { boundElements: [{ type: "text", id: "t" }] });
  const poly = square(0, 0, 100, 100);
  const ids = lassoPick([a, b, locked, gone, label, c], poly, "contain");
  assert.deepEqual(ids.sort(), ["a", "b", "c", "t"]);
  assert.deepEqual(lassoPick([label], poly, "contain"), []);
});

test("lassoPick: empty input, tiny polygon, non-finite points, no mutation", () => {
  const el = box("a", "rectangle", 0, 0, 10, 10);
  const frozen = JSON.stringify(el);
  assert.deepEqual(lassoPick([], square(0, 0, 5, 5)), []);
  assert.deepEqual(lassoPick([el], [[0, 0], [5, 5]]), []);
  assert.deepEqual(lassoPick([el], [[0, 0], [NaN, 5], [5, 5]]), []);
  assert.deepEqual(lassoPick(null, null), []);
  lassoPick([el], square(-5, -5, 50, 50), "contain");
  assert.equal(JSON.stringify(el), frozen);
});

test("elementsAtPoint: filled rectangle hit inside, hollow one only near the outline", () => {
  const filled = box("f", "rectangle", 0, 0, 100, 100, { backgroundColor: "#ff0000" });
  const hollow = box("h", "rectangle", 200, 0, 100, 100, { backgroundColor: "transparent" });
  assert.deepEqual(elementsAtPoint([filled], [50, 50], 8).map((e) => e.id), ["f"]);
  assert.deepEqual(elementsAtPoint([hollow, filled], [250, 50], 8).map((e) => e.id), ["h"]);
  assert.deepEqual(elementsAtPoint([hollow], [203, 50], 8).map((e) => e.id), ["h"]);
});

test("elementsAtPoint: hollow shapes fall back to the bounding box only when nothing else is hit", () => {
  const hollow = box("h", "rectangle", 0, 0, 100, 100);
  const filled = box("f", "rectangle", 40, 40, 20, 20, { backgroundColor: "#00ff00" });
  assert.deepEqual(elementsAtPoint([hollow], [50, 50], 8).map((e) => e.id), ["h"]);
  assert.deepEqual(elementsAtPoint([hollow, filled], [50, 50], 8).map((e) => e.id), ["f"]);
  assert.deepEqual(elementsAtPoint([hollow], [150, 50], 8), []);
});

test("elementsAtPoint: stacked order is top to bottom, locked and deleted are skipped", () => {
  const bottom = box("b", "rectangle", 0, 0, 100, 100, { backgroundColor: "#111" });
  const mid = box("m", "rectangle", 0, 0, 100, 100, { backgroundColor: "#222", locked: true });
  const top = box("t", "rectangle", 0, 0, 100, 100, { backgroundColor: "#333" });
  const dead = box("d", "rectangle", 0, 0, 100, 100, { backgroundColor: "#444", isDeleted: true });
  assert.deepEqual(elementsAtPoint([bottom, mid, top, dead], [50, 50]).map((e) => e.id), ["t", "b"]);
});

test("elementsAtPoint: rotated ellipse and diamond", () => {
  const ell = box("e", "ellipse", 0, 0, 100, 20, { angle: Math.PI / 2, backgroundColor: "#f00" });
  // rotated: tall ellipse centred at (50, 10), 20 wide and 100 tall
  assert.deepEqual(elementsAtPoint([ell], [50, 50]).map((e) => e.id), ["e"]);
  assert.deepEqual(elementsAtPoint([ell], [90, 10]).map((e) => e.id), []);
  const dia = box("d", "diamond", 0, 0, 100, 100, { backgroundColor: "#f00" });
  assert.deepEqual(elementsAtPoint([dia], [50, 50]).map((e) => e.id), ["d"]);
  assert.deepEqual(elementsAtPoint([dia], [5, 5], 2).map((e) => e.id), ["d"]);
  assert.deepEqual(elementsAtPoint([dia], [-5, -5], 2), []);
});

test("elementsAtPoint: lines use distance to the segment; rotation applies", () => {
  const ln = line("l", 0, 0, [[0, 0], [100, 0]]);
  assert.deepEqual(elementsAtPoint([ln], [50, 5], 8).map((e) => e.id), ["l"]);
  assert.deepEqual(elementsAtPoint([ln], [50, 30], 8), []);
  const turned = { ...ln, angle: Math.PI / 2 };
  // centre (50, 0): the line is now vertical at x = 50
  assert.deepEqual(elementsAtPoint([turned], [50, 30], 4).map((e) => e.id), ["l"]);
  assert.deepEqual(elementsAtPoint([turned], [10, 0], 4), []);
});

test("elementsAtPoint: text, image and frame use their bounds; bound label counts as its container", () => {
  const text = box("tx", "text", 0, 0, 50, 20);
  const img = box("im", "image", 100, 0, 50, 50);
  const frame = box("fr", "frame", 200, 0, 50, 50);
  assert.deepEqual(elementsAtPoint([text, img, frame], [10, 10]).map((e) => e.id), ["tx"]);
  assert.deepEqual(elementsAtPoint([text, img, frame], [120, 10]).map((e) => e.id), ["im"]);
  assert.deepEqual(elementsAtPoint([text, img, frame], [220, 10]).map((e) => e.id), ["fr"]);
  const container = box("c", "rectangle", 0, 0, 100, 100);
  const label = box("lb", "text", 40, 40, 20, 20, { containerId: "c" });
  assert.deepEqual(elementsAtPoint([container, label], [50, 50]).map((e) => e.id), ["c"]);
});

test("elementsAtPoint: bad tolerance and empty input stay safe", () => {
  assert.deepEqual(elementsAtPoint([], [0, 0]), []);
  assert.deepEqual(elementsAtPoint(null, [0, 0]), []);
  const r = box("r", "rectangle", 0, 0, 10, 10);
  assert.deepEqual(elementsAtPoint([r], [0, 0], NaN).map((e) => e.id), ["r"]);
  assert.deepEqual(elementsAtPoint([box("z", "rectangle", 5, 5, 0, 0)], [5, 5], 2).map((e) => e.id), ["z"]);
});

test("cycleTarget selects the element below the selected one and wraps to the top", () => {
  const els = [0, 1, 2].map((i) => box(`e${i}`, "rectangle", 0, 0, 100, 100, { backgroundColor: "#fff" }));
  const hits = elementsAtPoint(els, [50, 50]);
  assert.deepEqual(hits.map((e) => e.id), ["e2", "e1", "e0"]);
  assert.deepEqual(cycleTarget(els, hits, ["e2"]), ["e1"]);
  assert.deepEqual(cycleTarget(els, hits, ["e1"]), ["e0"]);
  assert.deepEqual(cycleTarget(els, hits, ["e0"]), ["e2"]);
  assert.deepEqual(cycleTarget(els, hits, []), ["e2"]);
});

test("cycleTarget treats a group as one unit and returns the whole group", () => {
  const a = box("a", "rectangle", 0, 0, 100, 100, { backgroundColor: "#fff", groupIds: ["g"] });
  const b = box("b", "rectangle", 0, 0, 100, 100, { backgroundColor: "#fff", groupIds: ["g"] });
  const c = box("c", "rectangle", 0, 0, 100, 100, { backgroundColor: "#fff" });
  const els = [c, a, b];
  const hits = elementsAtPoint(els, [50, 50]);
  assert.deepEqual(cycleTarget(els, hits, ["b", "a"]).sort(), ["c"]);
  assert.deepEqual(cycleTarget(els, hits, ["c"]).sort(), ["a", "b"]);
});

test("cycleTarget has nothing to cycle for one hit or none", () => {
  const r = box("r", "rectangle", 0, 0, 10, 10, { backgroundColor: "#fff" });
  assert.equal(cycleTarget([r], [r], ["r"]), null);
  assert.equal(cycleTarget([], [], []), null);
  assert.equal(cycleTarget(null, null, null), null);
});

test("zoomAtPoint keeps the scene point under the pointer fixed", () => {
  const state = { zoom: { value: 2 }, scrollX: 30, scrollY: -10, offsetLeft: 20, offsetTop: 40 };
  const cx = 300;
  const cy = 200;
  const before = { x: (cx - 20) / 2 - 30, y: (cy - 40) / 2 + 10 };
  const next = zoomAtPoint(state, cx, cy, -100);
  near(next.zoom, 2 * 1.15);
  near((cx - 20) / next.zoom - next.scrollX, before.x);
  near((cy - 40) / next.zoom - next.scrollY, before.y);
});

test("zoomAtPoint clamps to 0.1..30, accepts a plain number zoom and survives bad input", () => {
  assert.equal(zoomAtPoint({ zoom: 29, scrollX: 0, scrollY: 0 }, 0, 0, -5000).zoom, 30);
  assert.equal(zoomAtPoint({ zoom: { value: 0.11 } }, 0, 0, 5000).zoom, 0.1);
  near(zoomAtPoint({ zoom: 2 }, 0, 0, 100).zoom, 2 * 0.85);
  const same = zoomAtPoint({ zoom: 2, scrollX: 5, scrollY: 6 }, NaN, 0, 100);
  assert.deepEqual(same, { zoom: 2, scrollX: 5, scrollY: 6 });
  const empty = zoomAtPoint(undefined, 10, 10, 0);
  assert.equal(empty.zoom, 1);
  for (const v of Object.values(zoomAtPoint({}, 10, 10, NaN))) assert.ok(Number.isFinite(v));
});

test("right-to-left arrow: lasso, outline and bounding-box hit use the points' bbox centre as the pivot", () => {
  const a = { ...box("a", "arrow", 300, 300, 200, 200), points: [[0, 0], [-200, -200]], angle: Math.PI / 2 };
  // rotated about (200, 200): (300,300) -> (100,300), (100,100) -> (300,100)
  const pts = outlinePoints(a);
  near(pts[0][0], 100); near(pts[0][1], 300);
  near(pts[1][0], 300); near(pts[1][1], 100);
  assert.deepEqual(lassoPick([a], square(50, 50, 350, 350), "contain"), ["a"]);
  assert.deepEqual(lassoPick([a], square(190, 190, 210, 210), "overlap"), ["a"]);
  assert.deepEqual(lassoPick([a], square(390, 390, 410, 410), "overlap"), []);
  const flat = { ...a, angle: 0 };
  assert.equal(elementsAtPoint([flat], [200, 200], 0).length, 1);
  assert.equal(elementsAtPoint([flat], [400, 400], 0).length, 0);
});
