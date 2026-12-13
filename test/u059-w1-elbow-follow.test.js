import assert from "node:assert/strict";
import test from "node:test";

import { followBound, rerouteElbow } from "../src/model/arrow-follow.js";
import { baseElement } from "../src/model/embeds.js";
import { absPoints, bump, translate } from "../src/model/elements.js";

const rect = (id, x, y, w = 100, h = 100) => baseElement(id, "rectangle", x, y, w, h);
const elbow = (id, points = [[0, 0], [1, 0]], extra = {}) => ({
  ...baseElement(id, "arrow", 0, 0, 0, 0), points, elbowed: true, fixedSegments: [{ index: 1 }], startIsSpecial: true, endIsSpecial: true,
  startBinding: { elementId: "a", focus: 0, gap: 4 }, endBinding: { elementId: "b", focus: 0, gap: 4 }, ...extra,
});
const label = (id, containerId, x, y) => ({ ...baseElement(id, "text", x, y, 40, 20), containerId, text: "t" });
const by = (els, id) => els.find((el) => el.id === id);
const route = (shapes, arrow) => {
  const byId = new Map([...shapes, arrow].map((el) => [el.id, el]));
  return rerouteElbow(arrow, byId);
};
const orthogonal = (pts) => pts.every((p, i) => i === 0 || Math.abs(p[0] - pts[i - 1][0]) < 1e-6 || Math.abs(p[1] - pts[i - 1][1]) < 1e-6);
const noCross = (pts, ...boxes) => {
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    for (const b of boxes) {
      const x0 = Math.min(p[0], q[0]);
      const x1 = Math.max(p[0], q[0]);
      const y0 = Math.min(p[1], q[1]);
      const y1 = Math.max(p[1], q[1]);
      const hit = x1 > b.x + 0.6 && x0 < b.x + b.width - 0.6 && y1 > b.y + 0.6 && y0 < b.y + b.height - 0.6;
      assert.ok(!hit, `segment ${i} crosses ${b.id}`);
    }
  }
};
const apply = (shapes, arrow) => { const p = route(shapes, arrow); return { ...arrow, ...p }; };

test("facing horizontal boxes route in three segments with a mid-x jog", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 300, 80);
  const p = route([a, b], elbow("ar"));
  const pts = absPoints({ ...elbow("ar"), ...p });
  assert.equal(pts.length, 4);
  assert.deepEqual(pts[0], [104, 50]);
  assert.deepEqual(pts[3], [296, 130]);
  assert.equal(pts[1][1], 50);
  assert.equal(pts[2][1], 130);
  assert.equal(pts[1][0], pts[2][0]);
  assert.ok(orthogonal(pts));
  noCross(pts, a, b);
  assert.deepEqual(p.points[0], [0, 0]);
  assert.equal(p.x, 104);
  assert.equal(p.y, 50);
  assert.equal(p.width, 192);
  assert.equal(p.height, 80);
});

test("aligned facing boxes collapse to one segment", () => {
  const p = route([rect("a", 0, 0), rect("b", 300, 0)], elbow("ar"));
  assert.equal(p.points.length, 2);
  assert.equal(p.height, 0);
});

test("vertical stacking exits bottom and enters top", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 60, 300);
  const p = route([a, b], elbow("ar"));
  const pts = absPoints({ ...elbow("ar"), ...p });
  assert.deepEqual(pts[0], [50, 104]);
  assert.deepEqual(pts[pts.length - 1], [110, 296]);
  assert.equal(pts.length, 4);
  assert.ok(orthogonal(pts));
  noCross(pts, a, b);
});

test("perpendicular faces make an L", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 300, 300);
  const ar = elbow("ar", undefined, { endBinding: { elementId: "b", focus: 0, gap: 4, fixedPoint: [0.5, 0] } });
  const p = route([a, b], ar);
  const pts = absPoints({ ...ar, ...p });
  assert.equal(pts.length, 3);
  assert.deepEqual(pts[2], [350, 296]);
  assert.deepEqual(pts[1], [350, 50]);
  noCross(pts, a, b);
});

test("a target behind the source detours around both boxes with clearance", () => {
  const a = rect("a", 300, 0);
  const b = rect("b", 0, 20);
  const ar = elbow("ar", undefined, {
    startBinding: { elementId: "a", focus: 0, gap: 4, fixedPoint: [1, 0.5] },
    endBinding: { elementId: "b", focus: 0, gap: 4, fixedPoint: [0, 0.5] },
  });
  const p = route([a, b], ar);
  const pts = absPoints({ ...ar, ...p });
  assert.ok(pts.length >= 5, `got ${pts.length} points`);
  assert.ok(orthogonal(pts));
  noCross(pts, a, b);
  assert.deepEqual(pts[0], [404, 50]);
  assert.deepEqual(pts[pts.length - 1], [-4, 70]);
  assert.ok(Math.min(...pts.map((q) => q[0])) <= -20);
});

test("overlapping boxes still route without cutting through either", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 60, 40);
  const ar = elbow("ar", undefined, {
    startBinding: { elementId: "a", focus: 0, gap: 4, fixedPoint: [0.5, 0] },
    endBinding: { elementId: "b", focus: 0, gap: 4, fixedPoint: [0.5, 1] },
  });
  const pts = absPoints({ ...ar, ...route([a, b], ar) });
  assert.ok(orthogonal(pts));
  noCross(pts, a, b);
});

test("a fixedPoint decides the port and the exit face", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 300, 0);
  const ar = elbow("ar", undefined, { startBinding: { elementId: "a", focus: 0, gap: 4, fixedPoint: [0.5, 1] } });
  const pts = absPoints({ ...ar, ...route([a, b], ar) });
  assert.deepEqual(pts[0], [50, 104]);
  assert.equal(pts[1][0], 50);
  assert.ok(pts[1][1] > 104);
  assert.ok(orthogonal(pts));
  noCross(pts, a, b);
});

test("an unbound end keeps its point", () => {
  const a = rect("a", 0, 0);
  const ar = elbow("ar", [[0, 0], [100, 40]], { x: 104, y: 50, endBinding: null });
  const p = route([a], ar);
  const pts = absPoints({ ...ar, ...p });
  assert.deepEqual(pts[pts.length - 1], [204, 90]);
  assert.deepEqual(pts[0], [104, 50]);
  assert.ok(orthogonal(pts));
});

test("followBound re-routes an elbow when a bound shape is resized", () => {
  const before = [rect("a", 0, 0), rect("b", 300, 0), elbow("ar", [[0, 0], [192, 0]], { x: 104, y: 50, fixedSegments: null })];
  const after = before.map((el) => (el.id === "b" ? bump(el, { width: 200, height: 200 }) : el));
  const out = followBound(before, after);
  const ar = by(out, "ar");
  const pts = absPoints(ar);
  assert.deepEqual(pts[pts.length - 1], [296, 100]);
  assert.ok(orthogonal(pts));
  assert.ok(ar.version > before[2].version);
  assert.equal(ar.startBinding, before[2].startBinding);
});

test("followBound re-routes when one end moves and clears fixedSegments and special flags", () => {
  const before = [rect("a", 0, 0), rect("b", 300, 0), elbow("ar", [[0, 0], [192, 0]], { x: 104, y: 50 })];
  const after = before.map((el) => (el.id === "b" ? translate(el, 0, 250) : el));
  const ar = by(followBound(before, after), "ar");
  assert.equal(ar.fixedSegments, null);
  assert.equal(ar.startIsSpecial, null);
  assert.equal(ar.endIsSpecial, null);
  const pts = absPoints(ar);
  assert.deepEqual(pts[pts.length - 1], [296, 300]);
  assert.ok(orthogonal(pts));
  noCross(pts, by(after, "a"), by(after, "b"));
});

test("a bound label is repositioned to the new route", () => {
  const before = [rect("a", 0, 0), rect("b", 300, 0), elbow("ar", [[0, 0], [192, 0]], { x: 104, y: 50 }), label("t", "ar", 180, 40)];
  const after = before.map((el) => (el.id === "b" ? translate(el, 0, 250) : el));
  const out = followBound(before, after);
  const pts = absPoints(by(out, "ar"));
  const t = by(out, "t");
  assert.ok(Math.abs(t.x + 20 - (pts[0][0] + pts[pts.length - 1][0]) / 2) < 0.01);
  assert.ok(Math.abs(t.y + 10 - (pts[0][1] + pts[pts.length - 1][1]) / 2) < 0.01);
  assert.ok(t.version > before[3].version);
});

test("an unchanged scene returns after itself", () => {
  const before = [rect("a", 0, 0), rect("b", 300, 0), elbow("ar")];
  const after = [...before];
  assert.equal(followBound(before, after), after);
});

test("both ends moved identically still translate the elbow", () => {
  const e = elbow("ar", [[0, 0], [96, 0], [96, 40], [192, 40]], { x: 104, y: 50 });
  const before = [rect("a", 0, 0), rect("b", 300, 0), e];
  const after = before.map((el) => (el.id === "a" || el.id === "b" ? translate(el, 10, 20) : el));
  const moved = by(followBound(before, after), "ar");
  assert.equal(moved.x, 114);
  assert.equal(moved.y, 70);
  assert.deepEqual(moved.points, e.points);
});

test("a rotated bound shape does not throw", () => {
  const before = [rect("a", 0, 0), bump(rect("b", 300, 0), { angle: 0.6 }), elbow("ar")];
  const after = before.map((el) => (el.id === "b" ? translate(el, 20, 90) : el));
  const out = followBound(before, after);
  assert.ok(orthogonal(absPoints(by(out, "ar"))));
  assert.ok(apply([rect("a", 0, 0), bump(rect("b", 300, 0), { angle: 1 })], elbow("ar")).points.length >= 2);
});
