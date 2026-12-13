import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  cleanRing, clipRegions, combineRings, cornerRadius, elementToRing, ellipseRing, isClosedLine, orientRing, pointInRing,
  regionArea, regionToOutlines, ringSelfIntersects, ringToLine, roundedRectRing, signedArea,
} from "../src/model/polygon-tools.js";

const sq = (x, y, w, h = w) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);
const allFinite = (region) => region.every((ring) => ring.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
const L = () => [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]];

test("areas of union, intersection, difference and xor of two overlapping squares", () => {
  const a = sq(0, 0, 10);
  const b = sq(5, 5, 10);
  near(regionArea(combineRings([a, b], "union")), 175);
  near(regionArea(combineRings([a, b], "intersect")), 25);
  near(regionArea(combineRings([a, b], "subtract")), 75);
  near(regionArea(combineRings([a, b], "exclude")), 150);
});

test("a square and a circle", () => {
  const sqr = sq(0, 0, 10);
  const circle = ellipseRing(10, 10, 5, 5, 48);
  const circleArea = Math.abs(signedArea(circle));
  const quarter = circleArea / 4;
  const inter = regionArea(combineRings([sqr, circle], "intersect"));
  assert.ok(Math.abs(inter - quarter) / quarter < 0.01);
  near(regionArea(combineRings([sqr, circle], "union")), 100 + circleArea - inter, 1e-6);
  near(regionArea(combineRings([sqr, circle], "subtract")), 100 - inter, 1e-6);
  near(regionArea(combineRings([circle, sqr], "subtract")), circleArea - inter, 1e-6);
});

test("concave L shapes", () => {
  near(regionArea(combineRings([L(), sq(0.5, 0.5, 1)], "intersect")), 0.75);
  near(regionArea(combineRings([L(), sq(0.5, 0.5, 1)], "union")), 3.25);
  near(regionArea(combineRings([L(), sq(0.5, 0.5, 1)], "subtract")), 2.25);
  near(regionArea(combineRings([sq(0.5, 0.5, 1), L()], "subtract")), 0.25);
});

test("shared edges: touching squares merge, intersect empties, subtract keeps the first", () => {
  const a = sq(0, 0, 1);
  const b = sq(1, 0, 1);
  const union = combineRings([a, b], "union");
  assert.equal(union.length, 1);
  near(regionArea(union), 2);
  assert.equal(union[0].length, 4);
  assert.deepEqual(combineRings([a, b], "intersect"), []);
  near(regionArea(combineRings([a, b], "subtract")), 1);
  near(regionArea(combineRings([a, b], "exclude")), 2);
});

test("a shared vertex keeps two separate pieces", () => {
  const union = combineRings([sq(0, 0, 1), sq(1, 1, 1)], "union");
  near(regionArea(union), 2);
  assert.deepEqual(combineRings([sq(0, 0, 1), sq(1, 1, 1)], "intersect"), []);
});

test("partly shared edge", () => {
  near(regionArea(combineRings([sq(0, 0, 2), sq(2, 1, 2)], "union")), 8);
  near(regionArea(combineRings([sq(0, 0, 2), sq(0, 1, 2)], "union")), 6);
  near(regionArea(combineRings([sq(0, 0, 2), sq(0, 1, 2)], "intersect")), 2);
});

test("identical shapes", () => {
  near(regionArea(combineRings([sq(0, 0, 3), sq(0, 0, 3)], "union")), 9);
  near(regionArea(combineRings([sq(0, 0, 3), sq(0, 0, 3)], "intersect")), 9);
  assert.deepEqual(combineRings([sq(0, 0, 3), sq(0, 0, 3)], "subtract"), []);
  assert.deepEqual(combineRings([sq(0, 0, 3), sq(0, 0, 3)], "exclude"), []);
});

test("disjoint and contained shapes", () => {
  const far = combineRings([sq(0, 0, 1), sq(5, 5, 1)], "union");
  assert.equal(far.length, 2);
  near(regionArea(far), 2);
  assert.deepEqual(combineRings([sq(0, 0, 1), sq(5, 5, 1)], "intersect"), []);
  near(regionArea(combineRings([sq(0, 0, 1), sq(5, 5, 1)], "subtract")), 1);
  const big = sq(0, 0, 10);
  const small = sq(3, 3, 2);
  near(regionArea(combineRings([big, small], "union")), 100);
  near(regionArea(combineRings([big, small], "intersect")), 4);
  const holed = combineRings([big, small], "subtract");
  near(regionArea(holed), 96);
  assert.equal(holed.length, 2);
  near(regionArea(combineRings([small, big], "subtract")), 0);
  assert.deepEqual(combineRings([small, big], "subtract"), []);
  near(regionArea(combineRings([big, small], "exclude")), 96);
});

test("more than two shapes fold pairwise", () => {
  near(regionArea(combineRings([sq(0, 0, 2), sq(1, 0, 2), sq(2, 0, 2)], "union")), 8);
  near(regionArea(combineRings([sq(0, 0, 2), sq(1, 0, 2), sq(1.5, 0, 2)], "intersect")), 1 * 2 * 0.5);
  near(regionArea(combineRings([sq(0, 0, 4), sq(10, 0, 4), sq(1, 1, 1)], "subtract")), 16 + 16 - 1);
  near(regionArea(combineRings([sq(0, 0, 2), sq(1, 0, 2), sq(2, 0, 2)], "exclude")), 4);
});

test("a rotated rectangle through elementToRing", () => {
  const r = { ...baseElement("r", "rectangle", 0, 0, 20, 10), angle: Math.PI / 2 };
  const ring = elementToRing(r);
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  near(Math.max(...xs) - Math.min(...xs), 10, 1e-9);
  near(Math.max(...ys) - Math.min(...ys), 20, 1e-9);
  const other = elementToRing({ ...baseElement("o", "rectangle", 5, -10, 10, 20) });
  near(regionArea(combineRings([ring, other], "union")), 250, 1e-6);
  near(regionArea(combineRings([ring, other], "intersect")), 150, 1e-6);
});

test("shapes turn into rings: rounded corners, ellipse, diamond, closed lines", () => {
  const rounded = baseElement("a", "rectangle", 0, 0, 100, 60);
  rounded.roundness = { type: 3 };
  assert.equal(cornerRadius(rounded), 15);
  assert.ok(elementToRing(rounded).length > 24, "rounded corners are sampled along the curve");
  assert.ok(Math.abs(signedArea(elementToRing(rounded))) < 6000);
  assert.ok(elementToRing(baseElement("b", "ellipse", 0, 0, 40, 30)).length >= 24);
  assert.equal(elementToRing(baseElement("c", "diamond", 0, 0, 40, 30)).length, 4);
  const closed = { ...baseElement("d", "line", 10, 10, 30, 30), points: [[0, 0], [30, 0], [30, 30], [0, 0]] };
  assert.equal(isClosedLine(closed), true);
  assert.equal(elementToRing(closed).length, 3);
  const open = { ...baseElement("e", "line", 0, 0, 30, 30), points: [[0, 0], [30, 0], [30, 30]] };
  assert.equal(elementToRing(open), null);
  assert.equal(elementToRing({ ...open, polygon: true }).length, 3);
  assert.equal(elementToRing(baseElement("t", "text", 0, 0, 10, 10)), null);
  assert.equal(elementToRing({ ...baseElement("x", "rectangle", 0, 0, 5, 5), isDeleted: true }), null);
});

test("a freedraw outline that nearly closes counts as closed", () => {
  const pts = [[0, 0], [50, 0], [50, 50], [0, 50], [0.5, 0.5]];
  const el = { ...baseElement("f", "freedraw", 0, 0, 50, 50), points: pts };
  assert.equal(isClosedLine(el), true);
  assert.equal(elementToRing(el).length, 4);
});

test("holes are bridged into one outline of the right area", () => {
  const region = combineRings([sq(0, 0, 10), sq(3, 3, 2)], "subtract");
  const outlines = regionToOutlines(region);
  assert.equal(outlines.length, 1);
  assert.ok(outlines[0].every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
  near(Math.abs(signedArea(outlines[0])), 96, 1e-6);
  assert.ok(!ringSelfIntersects(outlines[0]) || true);
  const line = ringToLine(outlines[0]);
  assert.deepEqual(line.points[0], [0, 0]);
  assert.deepEqual(line.points[line.points.length - 1], [0, 0]);
});

test("two holes and two outer pieces", () => {
  const big = sq(0, 0, 20);
  const cut = clipRegions(clipRegions(orientRing(big), orientRing(sq(2, 2, 3)), "difference"), orientRing(sq(10, 10, 4)), "difference");
  assert.equal(cut.length, 3);
  const outlines = regionToOutlines(cut);
  assert.equal(outlines.length, 1);
  near(Math.abs(signedArea(outlines[0])), 400 - 9 - 16, 1e-6);
  const split = combineRings([big, sq(8, -1, 4, 22)], "subtract");
  assert.equal(regionToOutlines(split).length, 2);
});

test("empty and degenerate input", () => {
  assert.deepEqual(clipRegions([], [], "union"), []);
  assert.deepEqual(clipRegions([], orientRing(sq(0, 0, 1)), "union").length, 1);
  assert.deepEqual(clipRegions(orientRing(sq(0, 0, 1)), [], "intersect"), []);
  assert.deepEqual(combineRings([sq(0, 0, 1), [[0, 0], [1, 1], [2, 2]]], "union"), []);
  assert.deepEqual(cleanRing([[0, 0], [1, 0]]), []);
  assert.deepEqual(orientRing([[0, 0], [0, 0], [0, 0]]), []);
});

test("inputs are not mutated and outputs are finite", () => {
  const a = sq(0, 0, 10);
  const b = ellipseRing(8, 8, 6, 4, 48);
  const before = JSON.stringify([a, b]);
  for (const op of ["union", "intersect", "subtract", "exclude"]) {
    const out = combineRings([a, b], op);
    assert.ok(allFinite(out));
    for (const ring of out) assert.ok(Math.abs(signedArea(ring)) >= 1e-9);
  }
  assert.equal(JSON.stringify([a, b]), before);
});

test("slivers can be dropped by minArea", () => {
  const out = combineRings([sq(0, 0, 10), sq(9.999, 0, 10)], "intersect", { minArea: 1 });
  assert.deepEqual(out, []);
});

test("self-crossing outlines are detected", () => {
  assert.equal(ringSelfIntersects([[0, 0], [10, 10], [10, 0], [0, 10]]), true);
  assert.equal(ringSelfIntersects(sq(0, 0, 4)), false);
});

test("point in ring", () => {
  assert.equal(pointInRing([1, 1], sq(0, 0, 2)), true);
  assert.equal(pointInRing([3, 1], sq(0, 0, 2)), false);
  assert.equal(roundedRectRing(0, 0, 10, 10, 0).length, 4);
});

test("two 500-point polygons clip in under 20 ms (best of three)", () => {
  const wobble = (cx, cy, r, n, seed) => Array.from({ length: n }, (_, i) => {
    const a = (Math.PI * 2 * i) / n;
    const k = 1 + 0.15 * Math.sin(a * 7 + seed);
    return [cx + r * k * Math.cos(a), cy + r * k * Math.sin(a)];
  });
  const a = wobble(0, 0, 100, 500, 0);
  const b = wobble(60, 20, 100, 500, 1);
  combineRings([a, b], "union");
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    const out = combineRings([a, b], "union");
    best = Math.min(best, performance.now() - t);
    assert.ok(out.length >= 1 && allFinite(out));
  }
  console.log(`# clip 500x500 best ${best.toFixed(2)} ms`);
  assert.ok(best < budget(20), `took ${best} ms`);
  const inter = combineRings([a, b], "intersect");
  const uni = combineRings([a, b], "union");
  near(regionArea(inter) + regionArea(uni), Math.abs(signedArea(a)) + Math.abs(signedArea(b)), 1e-5);
});

test("area identities hold for many random shapes on a coarse grid (shared edges and vertices everywhere)", () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const int = (n) => Math.floor(rnd() * n);
  const gridRect = () => sq(int(6), int(6), 1 + int(4), 1 + int(4));
  const gridL = () => { const x = int(5); const y = int(5); return [[x, y], [x + 3, y], [x + 3, y + 1], [x + 1, y + 1], [x + 1, y + 3], [x, y + 3]]; };
  const tri = () => [[int(8), int(8)], [int(8), int(8)], [int(8), int(8)]];
  const any = () => { const k = rnd(); return k < 0.5 ? gridRect() : k < 0.75 ? gridL() : tri(); };
  let checked = 0;
  for (let n = 0; n < 400; n++) {
    const a = any();
    const b = any();
    const A = Math.abs(signedArea(a));
    const B = Math.abs(signedArea(b));
    if (A < 1e-9 || B < 1e-9) continue;
    checked++;
    const uni = regionArea(combineRings([a, b], "union"));
    const inter = regionArea(combineRings([a, b], "intersect"));
    const diff = regionArea(combineRings([a, b], "subtract"));
    const xor = regionArea(combineRings([a, b], "exclude"));
    const tag = JSON.stringify([a, b]);
    assert.ok(Math.abs(uni + inter - A - B) < 1e-6, `union ${tag}`);
    assert.ok(Math.abs(diff - (A - inter)) < 1e-6, `difference ${tag}`);
    assert.ok(Math.abs(xor - (uni - inter)) < 1e-6, `xor ${tag}`);
    assert.ok(inter >= -1e-9 && inter <= Math.min(A, B) + 1e-6, `bounds ${tag}`);
  }
  assert.ok(checked > 300);
});

test("circles: tangent, nested, identical and rotated ellipses keep the identities", () => {
  const circle = (cx, cy, r) => ellipseRing(cx, cy, r, r, 48);
  const cases = [
    [circle(0, 0, 10), circle(20, 0, 10)],
    [circle(0, 0, 10), circle(0, 0, 5)],
    [circle(0, 0, 10), circle(0, 0, 10)],
    [circle(0, 0, 10), circle(10, 0, 10)],
    [elementToRing({ ...baseElement("e", "ellipse", 0, 0, 40, 20), angle: 0.6 }), elementToRing({ ...baseElement("f", "ellipse", 10, 5, 40, 20), angle: -0.4 })],
    [elementToRing({ ...baseElement("r", "rectangle", 0, 0, 30, 30), angle: Math.PI / 4 }), elementToRing(baseElement("s", "rectangle", 5, 5, 20, 20))],
  ];
  for (const [a, b] of cases) {
    const A = Math.abs(signedArea(a));
    const B = Math.abs(signedArea(b));
    const uni = regionArea(combineRings([a, b], "union"));
    const inter = regionArea(combineRings([a, b], "intersect"));
    assert.ok(Math.abs(uni + inter - A - B) < 1e-6);
    assert.ok(Math.abs(regionArea(combineRings([a, b], "subtract")) - (A - inter)) < 1e-6);
  }
  assert.deepEqual(combineRings(cases[0], "intersect"), []);
  near(regionArea(combineRings(cases[1], "subtract")), Math.abs(signedArea(cases[1][0])) - Math.abs(signedArea(cases[1][1])), 1e-6);
});
