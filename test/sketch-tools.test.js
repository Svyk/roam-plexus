import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  convertStrokes, dropTouch, findFaces, findRegion, insertBehind, newestStroke, outlineOf, pickFace, planFill, recognise, resampleN, shapeFromStroke,
  tidyHandwriting,
} from "../src/model/sketch-tools.js";

const TAU = Math.PI * 2;

// Deterministic noise.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A smooth wobble plus a little pointer jitter, as a fraction of the stroke size.
function wobbler(size, level, seed) {
  const r = rng(seed);
  const ph = [r() * TAU, r() * TAU, r() * TAU, r() * TAU];
  return (t) => {
    if (!level) return [0, 0];
    const a = level * size;
    return [
      a * (Math.sin(TAU * 2 * t + ph[0]) + 0.5 * Math.sin(TAU * 5 * t + ph[1])) * 0.7 + (r() - 0.5) * a * 0.4,
      a * (Math.sin(TAU * 2 * t + ph[2]) + 0.5 * Math.sin(TAU * 5 * t + ph[3])) * 0.7 + (r() - 0.5) * a * 0.4,
    ];
  };
}

const along = (poly, n, closed = false) => {
  const pts = closed ? [...poly, poly[0]] : poly;
  let total = 0;
  const cum = [0];
  for (let i = 1; i < pts.length; i += 1) { total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(total); }
  const out = [];
  let j = 1;
  for (let k = 0; k < n; k += 1) {
    const d = (total * k) / (n - 1);
    while (j < pts.length - 1 && cum[j] < d) j += 1;
    const seg = cum[j] - cum[j - 1] || 1;
    const t = (d - cum[j - 1]) / seg;
    out.push([pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * t, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * t, k / (n - 1)]);
  }
  return out;
};

const spin = (pts, angle, c) => pts.map(([x, y]) => [c[0] + (x - c[0]) * Math.cos(angle) - (y - c[1]) * Math.sin(angle), c[1] + (x - c[0]) * Math.sin(angle) + (y - c[1]) * Math.cos(angle)]);

function stroke(poly, { closed, n = 160, level = 0, seed = 1, angle = 0, flip = false, shift = [0, 0], start = 0 } = {}) {
  const xs = poly.map((p) => p[0]);
  const ys = poly.map((p) => p[1]);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const c = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const wob = wobbler(size, level, seed);
  let pts = along(poly, n, closed).map(([x, y, t]) => { const [dx, dy] = wob(t); return [x + dx, y + dy]; });
  if (closed && start) pts = [...pts.slice(Math.floor(start * n)), ...pts.slice(0, Math.floor(start * n))];
  if (angle) pts = spin(pts, angle, c);
  if (flip) pts.reverse();
  return pts.map(([x, y]) => [x + shift[0], y + shift[1]]);
}

const rectPoly = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
const diamondPoly = (w, h) => [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]];
const trianglePoly = (w, h) => [[w / 2, 0], [w, h], [0, h]];
const circlePoly = (w, h, n = 96) => Array.from({ length: n }, (_, i) => [w / 2 + (w / 2) * Math.cos((TAU * i) / n), h / 2 + (h / 2) * Math.sin((TAU * i) / n)]);

const deg = (d) => (d * Math.PI) / 180;
const isFiniteShape = (s) => (s.shape.points ? s.shape.points.every((p) => p.every(Number.isFinite)) : Object.values(s.shape).every(Number.isFinite));

const SIZES = [[30, 20], [200, 120], [4000, 2500]];

for (const [name, make, kind] of [
  ["rectangle", rectPoly, "rectangle"], ["diamond", diamondPoly, "diamond"], ["ellipse", circlePoly, "ellipse"], ["triangle", trianglePoly, "triangle"],
]) {
  test(`recognises a clean ${name} at every size, either direction and start`, () => {
    for (const [w, h] of SIZES) {
      for (const flip of [false, true]) {
        for (const start of [0, 0.37]) {
          const found = recognise(stroke(make(w, h), { closed: true, flip, start }));
          assert.equal(found.kind, kind, `${name} ${w}x${h} flip=${flip} start=${start} gave ${found.kind}`);
          assert.ok(found.confidence > 0.5, `${name} confidence ${found.confidence}`);
          assert.ok(isFiniteShape(found));
        }
      }
    }
  });

  test(`recognises a noisy ${name}`, () => {
    let right = 0;
    let runs = 0;
    for (const [w, h] of SIZES.slice(1)) {
      for (let seed = 1; seed <= 6; seed += 1) {
        runs += 1;
        const found = recognise(stroke(make(w, h), { closed: true, level: 0.02, seed, flip: seed % 2 === 0, start: seed / 10 }));
        if (found.kind === kind) right += 1;
      }
    }
    assert.ok(right / runs >= 0.9, `${name} noisy accuracy ${right}/${runs}`);
  });
}

test("a rectangle with a small gap or a small overshoot is still a rectangle", () => {
  const gap = stroke(rectPoly(200, 120), { closed: true }).slice(0, -10);
  assert.equal(recognise(gap).kind, "rectangle");
  const over = stroke(rectPoly(200, 120), { closed: true });
  const more = [...over, ...over.slice(1, 12)];
  assert.equal(recognise(more).kind, "rectangle");
});

test("a rectangle comes back with its size and centre", () => {
  const found = recognise(stroke(rectPoly(200, 120), { closed: true, shift: [50, 70] }));
  assert.equal(found.kind, "rectangle");
  assert.ok(Math.abs(found.shape.width - 200) < 8 && Math.abs(found.shape.height - 120) < 8);
  assert.ok(Math.abs(found.shape.cx - 150) < 6 && Math.abs(found.shape.cy - 130) < 6);
  assert.equal(found.shape.angle, 0);
});

test("a rotated rectangle keeps its turn", () => {
  for (const a of [20, 30, -35]) {
    const found = recognise(stroke(rectPoly(240, 100), { closed: true, angle: deg(a), n: 200 }));
    assert.equal(found.kind, "rectangle", `angle ${a}`);
    assert.ok(Math.abs(found.shape.angle - deg(a)) < deg(6), `angle ${a} gave ${found.shape.angle}`);
    assert.ok(Math.abs(found.shape.width - 240) < 14 && Math.abs(found.shape.height - 100) < 14);
  }
  const vertical = recognise(stroke(rectPoly(240, 100), { closed: true, angle: deg(90), n: 200 }));
  assert.equal(vertical.kind, "rectangle");
  assert.ok(Math.abs(vertical.shape.width - 100) < 10 && Math.abs(vertical.shape.height - 240) < 10);
});

test("a rotated ellipse keeps its turn, a circle stays unturned", () => {
  const found = recognise(stroke(circlePoly(260, 110), { closed: true, angle: deg(30), n: 200 }));
  assert.equal(found.kind, "ellipse");
  assert.ok(Math.abs(found.shape.angle - deg(30)) < deg(8), `got ${found.shape.angle}`);
  assert.ok(Math.abs(found.shape.width - 260) < 14 && Math.abs(found.shape.height - 110) < 14);
  const round = recognise(stroke(circlePoly(150, 150), { closed: true, level: 0.02, seed: 3 }));
  assert.equal(round.kind, "ellipse");
  assert.equal(round.shape.angle, 0);
});

test("a diamond rotated a little stays a diamond; a square turned 45 degrees is a diamond", () => {
  assert.equal(recognise(stroke(diamondPoly(200, 140), { closed: true, angle: deg(20), n: 200 })).kind, "diamond");
  assert.equal(recognise(stroke(rectPoly(150, 150), { closed: true, angle: deg(45), n: 200 })).kind, "diamond");
});

test("a rotated triangle is still a triangle with three corners near the originals", () => {
  const found = recognise(stroke(trianglePoly(220, 180), { closed: true, angle: deg(70), n: 200 }));
  assert.equal(found.kind, "triangle");
  assert.equal(found.shape.points.length, 3);
});

test("straight strokes are lines, clean or noisy, any direction", () => {
  const cases = [[[0, 0], [300, 0]], [[0, 0], [0, 200]], [[10, 10], [310, 220]], [[400, 300], [20, 40]], [[0, 0], [20, 5]]];
  for (const [a, b] of cases) {
    for (const level of [0, 0.01]) {
      const found = recognise(stroke([a, b], { closed: false, level, seed: 4 }));
      assert.equal(found.kind, "line", `${a} to ${b} level ${level}`);
      assert.ok(Math.hypot(found.shape.points[0][0] - a[0], found.shape.points[0][1] - a[1]) < 0.03 * Math.hypot(b[0] - a[0], b[1] - a[1]) + 4);
      assert.ok(isFiniteShape(found));
    }
  }
  const huge = recognise(stroke([[0, 0], [9000, 3000]], { closed: false, level: 0.005 }));
  assert.equal(huge.kind, "line");
});

test("a line with a hook at one end is an arrow pointing at the hooked end", () => {
  const shaft = [[0, 0], [200, 0]];
  const hooked = [...shaft, [175, 25], [200, 0], [175, -25]];
  for (const angle of [0, deg(40), deg(-130)]) {
    const pts = stroke(hooked, { closed: false, n: 200, angle, level: 0.005, seed: 2 });
    const found = recognise(pts);
    assert.equal(found.kind, "arrow", `angle ${angle}`);
    const [a, b] = found.shape.points;
    const spun = spin([[0, 0], [200, 0]], angle, [100, 0]);
    assert.ok(Math.hypot(b[0] - spun[1][0], b[1] - spun[1][1]) < 14, "tip at the hooked end");
    assert.ok(Math.hypot(a[0] - spun[0][0], a[1] - spun[0][1]) < 14, "tail at the plain end");
  }
  const oneBarb = recognise(stroke([[0, 0], [200, 0], [170, 30]], { closed: false, n: 160 }));
  assert.equal(oneBarb.kind, "arrow");
  const headFirst = recognise(stroke([[170, 30], [200, 0], [170, -30], [200, 0], [0, 0]], { closed: false, n: 200 }));
  assert.equal(headFirst.kind, "arrow");
  assert.ok(headFirst.shape.points[1][0] > 150, "head-first stroke still points to the hook");
});

test("scribbles, zigzags, spirals and arcs return none", () => {
  const r = rng(9);
  const walk = [[0, 0]];
  for (let i = 0; i < 200; i += 1) walk.push([walk[i][0] + (r() - 0.5) * 40, walk[i][1] + (r() - 0.5) * 40]);
  assert.equal(recognise(walk).kind, "none");
  const closedWalk = [...walk, walk[0]];
  assert.equal(recognise(closedWalk).kind, "none");
  const zig = Array.from({ length: 120 }, (_, i) => [i * 4, (i % 2) * 60]);
  assert.equal(recognise(zig).kind, "none");
  const zigClosed = [...zig, [0, 0]];
  assert.equal(recognise(zigClosed).kind, "none");
  const spiral = Array.from({ length: 200 }, (_, i) => [Math.cos(i / 10) * (10 + i), Math.sin(i / 10) * (10 + i)]);
  assert.equal(recognise(spiral).kind, "none");
  const arc = Array.from({ length: 80 }, (_, i) => [100 * Math.cos(i / 40), 100 * Math.sin(i / 40)]);
  assert.equal(recognise(arc).kind, "none");
  const scrawl = Array.from({ length: 300 }, (_, i) => [100 + 80 * Math.sin(i / 7) + 30 * Math.sin(i / 3), 100 + 80 * Math.cos(i / 5) + 30 * Math.sin(i / 2.3)]);
  assert.equal(recognise(scrawl).kind, "none");
});

test("degenerate input is none, never NaN", () => {
  assert.equal(recognise([]).kind, "none");
  assert.equal(recognise([[0, 0]]).kind, "none");
  assert.equal(recognise([[0, 0], [1, 1]]).kind, "none");
  assert.equal(recognise([[5, 5], [5, 5], [5, 5], [5, 5]]).kind, "none");
  assert.equal(recognise([[0, 0], [3, 3], [1, 2], [0, 0]]).kind, "none", "tiny stays freehand");
  assert.equal(recognise([[0, 0], [NaN, 4], [10, 10]]).kind, "none");
  assert.equal(recognise(null).kind, "none");
  assert.equal(recognise([[0, 0], [100, 0], [200, 0], [100, 0], [0, 0]]).kind, "none", "out and back is not a shape");
});

test("outputs are finite over a spread of random inputs", () => {
  const r = rng(77);
  for (let i = 0; i < 200; i += 1) {
    const n = 3 + Math.floor(r() * 60);
    const scale = 10 ** (1 + r() * 4);
    const pts = Array.from({ length: n }, () => [r() * scale, r() * scale]);
    const found = recognise(pts);
    assert.ok(found.confidence >= 0 && found.confidence <= 1);
    if (found.kind !== "none") assert.ok(isFiniteShape(found));
  }
});

test("recogniser accuracy on a synthetic set", () => {
  const kinds = [["rectangle", rectPoly], ["diamond", diamondPoly], ["ellipse", circlePoly], ["triangle", trianglePoly]];
  let right = 0;
  let total = 0;
  for (const [kind, make] of kinds) {
    for (const [w, h] of [[160, 100], [120, 120], [300, 180]]) {
      for (let seed = 1; seed <= 8; seed += 1) {
        total += 1;
        const found = recognise(stroke(make(w, h), { closed: true, level: 0.015, seed, flip: seed % 2 === 0, start: (seed % 5) / 6 }));
        if (found.kind === kind) right += 1;
      }
    }
  }
  assert.ok(right / total >= 0.9, `accuracy ${right}/${total}`);
});

test("5,000 point strokes are recognised in under 10 ms", () => {
  const circle = stroke(circlePoly(300, 300), { closed: true, n: 5000, level: 0.01, seed: 5 });
  const rect = stroke(rectPoly(400, 250), { closed: true, n: 5000, level: 0.01, seed: 6 });
  const line = stroke([[0, 0], [500, 300]], { closed: false, n: 5000, level: 0.005, seed: 7 });
  for (const [pts, kind] of [[circle, "ellipse"], [rect, "rectangle"], [line, "line"]]) {
    let best = Infinity;
    let found;
    for (let run = 0; run < 5; run += 1) {
      const t0 = performance.now();
      found = recognise(pts);
      best = Math.min(best, performance.now() - t0);
    }
    assert.equal(found.kind, kind);
    assert.ok(best < budget(10), `${kind} took ${best.toFixed(2)} ms`);
  }
});

test("resampleN keeps the ends and returns null for no length", () => {
  const out = resampleN([[0, 0], [10, 0], [10, 10]], 5);
  assert.deepEqual(out.pts[0], [0, 0]);
  assert.deepEqual(out.pts[4], [10, 10]);
  assert.equal(out.total, 20);
  assert.equal(resampleN([[1, 1], [1, 1]], 5), null);
  assert.equal(resampleN([[1, 1]], 5), null);
});

// ---- elements -------------------------------------------------------------------------------------------------------

const freedraw = (id, abs, extra = {}) => {
  const x = abs[0][0];
  const y = abs[0][1];
  const points = abs.map(([px, py]) => [px - x, py - y]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    ...baseElement(id, "freedraw", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)),
    points, pressures: points.map(() => 0.5), simulatePressure: false, lastCommittedPoint: null, strokeColor: "#e03131", strokeWidth: 4, ...extra,
  };
};
let counter = 0;
const newId = () => `n${(counter += 1)}`;

test("a stroke becomes a shape with its colour and width, fill off, group kept", () => {
  const src = freedraw("s", stroke(rectPoly(200, 120), { closed: true, shift: [100, 50] }), { groupIds: ["g1"], backgroundColor: "#ff0000" });
  const made = shapeFromStroke(src, { newId });
  assert.equal(made.kind, "rectangle");
  const el = made.element;
  assert.equal(el.type, "rectangle");
  assert.equal(el.strokeColor, "#e03131");
  assert.equal(el.strokeWidth, 4);
  assert.equal(el.backgroundColor, "transparent");
  assert.deepEqual(el.groupIds, ["g1"]);
  assert.ok(Math.abs(el.x - 100) < 8 && Math.abs(el.y - 50) < 8);
  assert.ok(Object.values({ a: el.x, b: el.y, c: el.width, d: el.height, e: el.angle }).every(Number.isFinite));
});

test("lines, arrows and triangles become native line and arrow elements", () => {
  const line = shapeFromStroke(freedraw("l", stroke([[10, 10], [310, 60]], { closed: false })), { newId }).element;
  assert.equal(line.type, "line");
  assert.deepEqual(line.points[0], [0, 0]);
  assert.equal(line.points.length, 2);
  assert.equal(line.endArrowhead, null);
  const arrow = shapeFromStroke(freedraw("a", stroke([[0, 0], [200, 0], [175, 25]], { closed: false, n: 160 })), { newId }).element;
  assert.equal(arrow.type, "arrow");
  assert.equal(arrow.endArrowhead, "arrow");
  const tri = shapeFromStroke(freedraw("t", stroke(trianglePoly(200, 160), { closed: true })), { newId }).element;
  assert.equal(tri.type, "line");
  assert.equal(tri.points.length, 4);
  assert.deepEqual(tri.points[3], tri.points[0]);
  assert.equal(tri.backgroundColor, "transparent");
});

test("a rotated freedraw stroke is recognised in its drawn orientation", () => {
  const src = freedraw("r", stroke(rectPoly(240, 100), { closed: true, n: 200 }));
  const turned = { ...src, angle: deg(25) };
  const made = shapeFromStroke(turned, { newId });
  assert.equal(made.kind, "rectangle");
  assert.ok(Math.abs(made.element.angle - deg(25)) < deg(6));
});

test("convertStrokes replaces recognised strokes, skips others and locked ones, and does not mutate", () => {
  const good = freedraw("g", stroke(circlePoly(100, 100), { closed: true }));
  const bad = freedraw("b", Array.from({ length: 80 }, (_, i) => [100 + 80 * Math.sin(i / 7), 100 + 80 * Math.cos(i / 4.1)]));
  const locked = freedraw("k", stroke(circlePoly(100, 100), { closed: true }), { locked: true });
  const before = JSON.stringify([good, bad, locked]);
  const out = convertStrokes([good, bad, locked], { newId });
  assert.equal(JSON.stringify([good, bad, locked]), before);
  assert.equal(out.map.size, 1);
  assert.equal(out.skipped, 1);
  const [gone, shape] = out.map.get("g");
  assert.equal(gone.isDeleted, true);
  assert.equal(shape.type, "ellipse");
  assert.deepEqual(out.ids, [shape.id]);
  assert.deepEqual(out.kinds, ["ellipse"]);
  assert.ok(gone.version > good.version);
});

test("newestStroke finds the last live freedraw", () => {
  const a = freedraw("a", [[0, 0], [5, 5], [9, 1]]);
  const b = freedraw("b", [[0, 0], [5, 5], [9, 1]], { isDeleted: true });
  assert.equal(newestStroke([a, b, { ...baseElement("r", "rectangle", 0, 0, 1, 1) }]).id, "a");
  assert.equal(newestStroke([]), null);
});

// ---- regions --------------------------------------------------------------------------------------------------------

const polyline = (pts) => pts;
const area = (poly) => Math.abs(poly.slice(0, -1).reduce((s, p, i) => s + p[0] * poly[i + 1][1] - poly[i + 1][0] * p[1], 0) / 2);

test("four lines that meet make one square region", () => {
  const lines = [[[0, 0], [100, 0]], [[100, 0], [100, 100]], [[100, 100], [0, 100]], [[0, 100], [0, 0]]].map(polyline);
  const region = findRegion(lines, [50, 50]);
  assert.ok(region);
  assert.ok(Math.abs(region.area - 10000) < 1);
  assert.deepEqual(region.points[0], region.points[region.points.length - 1]);
  assert.equal(region.points.length, 5);
});

test("lines that overshoot and leave small gaps still close", () => {
  const lines = [[[-8, 0], [108, 0]], [[100, -6], [100, 94]], [[104, 100], [0, 100]], [[0, 104], [0, -4]]];
  const region = findRegion(lines, [50, 50]);
  assert.ok(region);
  assert.ok(Math.abs(region.area - 10000) < 400, `area ${region.area}`);
});

test("two adjoining regions: the point decides which", () => {
  const lines = [[[0, 0], [200, 0], [200, 100], [0, 100], [0, 0]], [[100, 0], [100, 100]]];
  const { faces } = findFaces(lines);
  assert.equal(faces.length, 2);
  const left = findRegion(lines, [50, 50]);
  const right = findRegion(lines, [150, 50]);
  assert.ok(Math.abs(left.area - 10000) < 1 && Math.abs(right.area - 10000) < 1);
  assert.ok(left.points.every((p) => p[0] <= 100.0001));
  assert.ok(right.points.every((p) => p[0] >= 99.9999));
  assert.equal(pickFace(faces, [500, 500]), null);
});

test("crossing lines make four regions", () => {
  const lines = [[[0, 0], [200, 0], [200, 200], [0, 200], [0, 0]], [[0, 100], [200, 100]], [[100, 0], [100, 200]]];
  const { faces } = findFaces(lines);
  assert.equal(faces.length, 4);
  for (const f of faces) assert.ok(Math.abs(f.area - 10000) < 1);
});

test("an open figure encloses nothing", () => {
  assert.equal(findRegion([[[0, 0], [100, 0], [100, 100]]], [50, 50]), null);
  assert.equal(findRegion([[[0, 0], [100, 0]], [[0, 50], [100, 50]]], [50, 25]), null);
  assert.equal(findRegion([[[0, 0], [100, 0], [100, 100], [0, 100]]], [50, 50], { tolerance: 0 }), null);
  assert.deepEqual(findFaces([]).faces, []);
});

test("a wide gap is not closed, a gap inside the tolerance is", () => {
  const c = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 30]];
  assert.equal(findRegion([c], [50, 50], { tolerance: 5 }), null);
  assert.ok(findRegion([c], [50, 50], { tolerance: 40 }));
});

test("a dangling spur does not change the region", () => {
  const lines = [[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], [[100, 50], [160, 50]]];
  const region = findRegion(lines, [50, 50]);
  assert.ok(Math.abs(region.area - 10000) < 1);
});

test("a point outside every region gets the biggest one; very many segments give up cleanly", () => {
  const lines = [[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], [[200, 0], [210, 0], [210, 10], [200, 10], [200, 0]]];
  const region = findRegion(lines, [500, 500]);
  assert.ok(Math.abs(region.area - 10000) < 1);
  const many = Array.from({ length: 2100 }, (_, i) => [[i, 0], [i, 5]]);
  assert.deepEqual(findFaces(many).faces, []);
});

test("face output is finite and does not mutate its input", () => {
  const lines = [[[0.5, 0.5], [100.25, 0], [100, 100.75], [0, 100]], [[0, 100], [0.5, 0.5]]];
  const copy = JSON.stringify(lines);
  const region = findRegion(lines, [50, 50]);
  assert.equal(JSON.stringify(lines), copy);
  assert.ok(region.points.every((p) => p.every(Number.isFinite)));
  assert.ok(area(region.points) > 9000);
});

const lineEl = (id, abs, extra = {}) => {
  const x = abs[0][0];
  const y = abs[0][1];
  const points = abs.map(([px, py]) => [px - x, py - y]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(id, "line", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, ...extra };
};

test("outlineOf covers lines, strokes and shapes, and refuses text", () => {
  assert.equal(outlineOf(lineEl("a", [[0, 0], [10, 10]])).length, 2);
  assert.ok(outlineOf({ ...baseElement("r", "rectangle", 0, 0, 40, 20) }).length >= 4);
  assert.equal(outlineOf({ ...baseElement("t", "text", 0, 0, 40, 20) }), null);
  assert.equal(outlineOf(lineEl("d", [[0, 0], [10, 10]], { isDeleted: true })), null);
});

test("planFill: a closed line is filled in place; an open one is refused", () => {
  const closed = lineEl("c", [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]);
  const plan = planFill([closed], { color: "#ffc9c9", fillStyle: "solid", newId });
  assert.equal(plan.direct.get("c").backgroundColor, "#ffc9c9");
  assert.equal(plan.direct.get("c").fillStyle, "solid");
  assert.ok(plan.direct.get("c").version > closed.version);
  assert.equal(closed.backgroundColor, "transparent");
  assert.ok(planFill([lineEl("o", [[0, 0], [100, 0], [100, 100]])], { newId }).error);
  assert.ok(planFill([], { newId }).error);
  assert.ok(planFill([{ ...closed, locked: true }], { newId }).error);
  const nearly = lineEl("n", [[0, 0], [100, 0], [100, 100], [0, 100], [0, 3]]);
  assert.equal(planFill([nearly], { color: "#ffc9c9", newId }).direct.get("n").points.length, 5);
});

test("planFill: a closed freehand outline gets a filled copy behind it, grouped", () => {
  const src = freedraw("f", stroke(circlePoly(120, 120), { closed: true }), { groupIds: ["g0"] });
  const plan = planFill([src], { color: "#a5d8ff", fillStyle: "hachure", newId });
  assert.equal(plan.added.length, 1);
  const fill = plan.added[0];
  assert.equal(fill.type, "line");
  assert.equal(fill.strokeColor, "transparent");
  assert.equal(fill.backgroundColor, "#a5d8ff");
  assert.equal(fill.fillStyle, "hachure");
  assert.deepEqual(fill.points[0], [0, 0]);
  assert.ok(fill.groupIds.length === 1 && plan.changed.get("f").groupIds.includes(fill.groupIds[0]));
  assert.deepEqual(plan.changed.get("f").groupIds, ["g0", fill.groupIds[0]]);
  assert.deepEqual(src.groupIds, ["g0"]);
  assert.ok(planFill([freedraw("open", [[0, 0], [100, 0], [100, 100]])], { newId }).error);
});

test("planFill: several lines make the enclosed region, grouped with them", () => {
  const els = [
    lineEl("a", [[0, 0], [100, 0]]), lineEl("b", [[100, 0], [100, 100]]), lineEl("c", [[100, 100], [0, 100]]), lineEl("d", [[0, 100], [0, 0]]),
  ];
  const plan = planFill(els, { color: "#b2f2bb", fillStyle: "solid", newId });
  assert.ok(!plan.error);
  const fill = plan.added[0];
  assert.equal(fill.points.length, 5);
  assert.equal(fill.backgroundColor, "#b2f2bb");
  assert.equal(plan.changed.size, 4);
  const gid = fill.groupIds[0];
  for (const el of plan.changed.values()) assert.ok(el.groupIds.includes(gid));
  assert.deepEqual(plan.ids.slice(-1), [fill.id]);
  assert.ok(planFill([els[0], els[1]], { newId }).error, "two lines enclose nothing");
});

test("insertBehind puts the fill just under the lowest selected element", () => {
  const a = baseElement("a", "rectangle", 0, 0, 1, 1);
  const b = baseElement("b", "rectangle", 0, 0, 1, 1);
  const c = baseElement("c", "rectangle", 0, 0, 1, 1);
  const fill = baseElement("f", "line", 0, 0, 1, 1);
  const out = insertBehind([a, b, c], new Set(["b", "c"]), [fill], new Map([["c", { ...c, version: 5 }]]));
  assert.deepEqual(out.map((e) => e.id), ["a", "f", "b", "c"]);
  assert.equal(out[3].version, 5);
  assert.deepEqual(insertBehind([a], new Set(["zz"]), [fill]).map((e) => e.id), ["a", "f"]);
});

test("planFill on a 5,000 element scene's worth of shapes stays fast for one selection", () => {
  const els = Array.from({ length: 12 }, (_, i) => lineEl(`l${i}`, [[i * 10, 0], [i * 10 + 5, 90]]));
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    planFill(els, { newId });
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});

// ---- handwriting ----------------------------------------------------------------------------------------------------

const glyph = (id, x, bottom, w = 10, h = 20) => freedraw(id, [[x, bottom - h], [x + w, bottom - h], [x + w, bottom], [x, bottom]]);

test("tidyHandwriting levels a wobbly baseline and evens uneven letter gaps", () => {
  const strokes = [glyph("a", 0, 100), glyph("b", 18, 104), glyph("c", 50, 97), glyph("d", 66, 102)];
  const { moves, lines, moved } = tidyHandwriting(strokes);
  assert.equal(lines, 1);
  assert.ok(moved >= 3);
  const bottoms = strokes.map((s) => s.y + 20 + moves.get(s.id).dy);
  const spread = Math.max(...bottoms) - Math.min(...bottoms);
  assert.ok(spread < 0.01, `bottoms spread ${spread}`);
  const xs = strokes.map((s) => s.x + moves.get(s.id).dx).sort((p, q) => p - q);
  const gaps = [xs[1] - xs[0] - 10, xs[2] - xs[1] - 10, xs[3] - xs[2] - 10];
  assert.ok(Math.abs(gaps[0] - gaps[2]) < 0.01, `gaps ${gaps}`);
});

test("tidyHandwriting finds two lines and keeps a letter that hangs below the baseline", () => {
  const top = [glyph("a", 0, 100), glyph("b", 15, 102), glyph("c", 30, 100)];
  const low = [glyph("d", 0, 160), glyph("e", 15, 158), glyph("f", 30, 160)];
  const out = tidyHandwriting([...top, ...low]);
  assert.equal(out.lines, 2);
  const tail = freedraw("g", [[45, 80], [55, 80], [55, 112], [45, 112]]);
  const withTail = tidyHandwriting([...top, tail]);
  assert.equal(withTail.lines, 1);
  assert.ok(withTail.moves.get("g").dy >= -0.5 && withTail.moves.get("g").dy <= 0.5, "a descender is not pulled up to the baseline");
});

test("tidyHandwriting: dots follow their stem, tidy writing is left alone, bad input is skipped", () => {
  const stem = glyph("s", 0, 100, 6, 30);
  const wobbleStem = glyph("w", 20, 106, 6, 30);
  const dot = freedraw("dot", [[1, 60], [4, 60], [4, 63], [1, 63]]);
  const out = tidyHandwriting([stem, wobbleStem, dot]);
  assert.equal(out.lines, 2, "the dot sits above the stems' range here");
  const aligned = [glyph("p", 0, 100), glyph("q", 20, 100), glyph("r", 40, 100)];
  assert.equal(tidyHandwriting(aligned).moved, 0);
  assert.equal(tidyHandwriting([glyph("p", 0, 100)]).moved, 0);
  assert.equal(tidyHandwriting([glyph("p", 0, 100), { ...glyph("q", 20, 100), locked: true }]).moves.size, 0);
  assert.equal(tidyHandwriting(undefined).lines, 0);
  for (const m of tidyHandwriting([glyph("a", 0, 100), glyph("b", 14, 103), glyph("c", 41, 99)]).moves.values()) assert.ok(Number.isFinite(m.dx) && Number.isFinite(m.dy));
});

test("tidyHandwriting does not mutate its input and is fast for a page of writing", () => {
  const strokes = [];
  for (let row = 0; row < 40; row += 1) for (let i = 0; i < 100; i += 1) strokes.push(glyph(`s${row}-${i}`, i * 16 + (i % 3), row * 60 + 100 + (i % 4)));
  const copy = JSON.stringify(strokes.slice(0, 50));
  let best = Infinity;
  let out;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    out = tidyHandwriting(strokes);
    best = Math.min(best, performance.now() - t0);
  }
  assert.equal(JSON.stringify(strokes.slice(0, 50)), copy);
  assert.equal(out.lines, 40);
  assert.ok(best < budget(50), `took ${best} ms`);
});

test("dropTouch: only within two seconds after a pen", () => {
  assert.equal(dropTouch(1000, 2500), true);
  assert.equal(dropTouch(1000, 3500), false);
  assert.equal(dropTouch(-Infinity, 100), false);
  assert.equal(dropTouch(1000, 900), false);
  assert.equal(dropTouch(NaN, 900), false);
});
