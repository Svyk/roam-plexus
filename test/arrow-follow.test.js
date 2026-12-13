import assert from "node:assert/strict";
import test from "node:test";

import { followBound } from "../src/model/arrow-follow.js";
import { baseElement } from "../src/model/embeds.js";
import { absPoints, bump, translate } from "../src/model/elements.js";

const rect = (id, x, y, w = 100, h = 100) => baseElement(id, "rectangle", x, y, w, h);
const arrow = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, 0, 0), points, elbowed: false,
  startBinding: { elementId: "a", focus: 0, gap: 4 }, endBinding: { elementId: "b", focus: 0, gap: 4 }, ...extra,
});
const label = (id, containerId, x, y) => ({ ...baseElement(id, "text", x, y, 40, 20), containerId, text: "t" });
const by = (els, id) => els.find((el) => el.id === id);
// distance from a point to an axis-aligned rect (0 on the rect, gap outside it)
const gapTo = (el, [px, py]) => {
  const dx = Math.max(el.x - px, 0, px - (el.x + el.width));
  const dy = Math.max(el.y - py, 0, py - (el.y + el.height));
  return Math.hypot(dx, dy);
};
const scene = () => [rect("a", 0, 0), rect("b", 300, 0), arrow("ar", 104, 50, [[0, 0], [192, 0]])];

test("a moved target pulls the arrow end onto its new outline", () => {
  const before = [rect("a", -800, -220), rect("b", 300, 0), arrow("ar", -696, -170, [[0, 0], [992, 170]])];
  const after = before.map((el) => (el.id === "b" ? translate(el, -400, -220) : el));
  const out = followBound(before, after);
  const ar = by(out, "ar");
  const pts = absPoints(ar);
  const end = gapTo(by(out, "b"), pts[pts.length - 1]);
  assert.ok(end > 0 && end <= 4.5);
  const start = gapTo(by(out, "a"), pts[0]);
  assert.ok(start > 0 && start <= 4.5);
  assert.ok(pts[pts.length - 1][0] < -100 + 1 && pts[pts.length - 1][0] > -110);
  assert.deepEqual(ar.startBinding, before[2].startBinding);
  assert.deepEqual(ar.endBinding, before[2].endBinding);
  assert.ok(ar.version > before[2].version);
  assert.equal(by(out, "a"), by(after, "a"));
});

test("a resized target puts the end on the new outline", () => {
  const before = scene();
  const after = before.map((el) => (el.id === "b" ? bump(el, { width: 200, x: 300 }) : el));
  const pts = absPoints(by(followBound(before, after), "ar"));
  assert.ok(Math.abs(pts[pts.length - 1][0] - 296) < 0.5);
});

test("an arrow the command changed itself is left as returned", () => {
  const before = scene();
  const own = bump(before[2], { strokeColor: "#f00" });
  const after = [before[0], translate(before[1], 0, 300), own];
  assert.equal(by(followBound(before, after), "ar"), own);
});

test("nothing moved returns the same array", () => {
  const before = scene();
  const after = [...before];
  assert.equal(followBound(before, after), after);
  const copy = before.map((el) => bump(el, { strokeColor: "#0f0" }));
  assert.equal(followBound(before, copy), copy);
});

test("a three-point arrow keeps its middle point", () => {
  const mid = arrow("ar", 104, 50, [[0, 0], [90, -60], [192, 0]]);
  const before = [rect("a", 0, 0), rect("b", 300, 0), mid];
  const after = before.map((el) => (el.id === "b" ? translate(el, 0, 200) : el));
  const pts = absPoints(by(followBound(before, after), "ar"));
  assert.ok(Math.abs(pts[1][0] - 194) < 1e-9 && Math.abs(pts[1][1] + 10) < 1e-9);
  const end = gapTo(by(after, "b"), pts[2]);
  assert.ok(end > 0 && end <= 4.5);
  assert.ok(pts[2][1] > 100);
});

test("an elbowed arrow translates only when both targets share a delta", () => {
  const elbow = arrow("ar", 104, 50, [[0, 0], [96, 0], [96, 40], [192, 40]], { elbowed: true });
  const before = [rect("a", 0, 0), rect("b", 300, 0), elbow];
  const same = before.map((el) => (el.id === "a" || el.id === "b" ? translate(el, 10, 20) : el));
  const moved = by(followBound(before, same), "ar");
  assert.equal(moved.x, 114);
  assert.equal(moved.y, 70);
  assert.deepEqual(moved.points, elbow.points);
  const differ = before.map((el) => (el.id === "b" ? translate(el, 0, 50) : el));
  const rerouted = by(followBound(before, differ), "ar");
  assert.notEqual(rerouted, by(differ, "ar"));
  assert.equal(rerouted.fixedSegments, null);
  const resized = before.map((el) => (el.id === "b" ? bump(el, { width: 150 }) : el));
  assert.notEqual(by(followBound(before, resized), "ar"), by(resized, "ar"));
});

test("an arrow label follows a re-routed arrow", () => {
  const before = [...scene(), label("t", "ar", 180, 40)];
  const after = before.map((el) => (el.id === "b" ? translate(el, 0, 200) : el));
  const out = followBound(before, after);
  const pts = absPoints(by(out, "ar"));
  const t = by(out, "t");
  assert.ok(Math.abs(t.x + 20 - (pts[0][0] + pts[1][0]) / 2) < 0.01);
  assert.ok(Math.abs(t.y + 10 - (pts[0][1] + pts[1][1]) / 2) < 0.01);
});

test("a deleted target or deleted arrow is untouched", () => {
  const before = scene();
  const goneTarget = before.map((el) => (el.id === "b" ? bump(translate(el, 0, 100), { isDeleted: true }) : el));
  assert.doesNotThrow(() => followBound(before, goneTarget));
  assert.equal(by(followBound(before, goneTarget), "ar"), by(goneTarget, "ar"));
  const goneArrow = before.map((el) => (el.id === "ar" ? bump(el, { isDeleted: true }) : el.id === "b" ? translate(el, 0, 100) : el));
  assert.equal(by(followBound(before, goneArrow), "ar"), by(goneArrow, "ar"));
});

test("new elements missing from before are not treated as moved", () => {
  const before = scene();
  const after = [...before, rect("n", 5, 5)];
  assert.equal(followBound(before, after), after);
});

const near = (el, pt, tol) => gapTo(el, pt) <= tol;

test("the live exhibit: a child moved past its start shape keeps the arrow on both outlines", () => {
  const a1 = rect("a", 40, 40, 100, 60);
  const c1 = rect("b", 450, 560, 120, 80);
  const ar = arrow("ar", 140, 100, [[0, 0], [310, 460]]);
  const before = [a1, c1, ar];
  const after = before.map((el) => (el.id === "b" ? translate(el, -400, -220) : el));
  const out = followBound(before, after);
  const pts = absPoints(by(out, "ar"));
  assert.notEqual(by(out, "ar"), ar);
  assert.ok(near(by(out, "b"), pts[1], 5));
  assert.ok(near(by(out, "a"), pts[0], 5));
  assert.equal(by(out, "ar").endBinding.elementId, "b");
});

test("a reversed direction with one bound end moves only that end by the target delta", () => {
  const one = arrow("ar", 104, 50, [[0, 0], [192, 0]], { startBinding: null });
  const before = [rect("a", 0, 0), rect("b", 300, 0), one];
  const after = before.map((el) => (el.id === "b" ? translate(el, -500, 40) : el));
  const pts = absPoints(by(followBound(before, after), "ar"));
  assert.deepEqual(pts[0], [104, 50]);
  assert.ok(Math.abs(pts[1][0] - (296 - 500)) < 1e-9 && Math.abs(pts[1][1] - 90) < 1e-9);
});

test("a rotated arrow shifts its bound ends without throwing", () => {
  const rot = arrow("ar", 104, 50, [[0, 0], [60, 10], [192, 0]], { angle: 0.3 });
  const before = [rect("a", 0, 0), rect("b", 300, 0), rot];
  const after = before.map((el) => (el.id === "a" ? translate(el, 0, -30) : el.id === "b" ? translate(el, 20, 70) : el));
  let out;
  assert.doesNotThrow(() => { out = followBound(before, after); });
  const pts = absPoints(by(out, "ar"));
  assert.deepEqual(pts[0], [104, 20]);
  assert.deepEqual(pts[1], [164, 60]);
  assert.deepEqual(pts[2], [316, 120]);
});
