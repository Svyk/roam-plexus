import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { blobPoints, bounds, commonGroup, inArea, inFrame, intersectLine, largest, maxGroups, sameGroup } from "../src/model/geometry-api.js";

const el = (id, x, y, w, h, extra = {}) => ({ id, type: "rectangle", x, y, width: w, height: h, angle: 0, isDeleted: false, groupIds: [], ...extra });
const finite = (list) => list.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

test("bounds covers live elements only and handles empty input", () => {
  assert.deepEqual(bounds([el("a", 0, 0, 10, 10), el("b", 20, 5, 10, 10), el("gone", 500, 500, 5, 5, { isDeleted: true })]), { x: 0, y: 0, width: 30, height: 15 });
  assert.equal(bounds([]), null);
  assert.equal(bounds(null), null);
  assert.equal(bounds([el("x", 0, 0, 0, 0)]).width, 0);
});

test("bounds counts rotation", () => {
  const b = bounds([el("r", 0, 0, 100, 10, { angle: Math.PI / 2 })]);
  assert.ok(Math.abs(b.width - 10) < 1e-6 && Math.abs(b.height - 100) < 1e-6);
});

test("largest picks the biggest box, first on a tie, and skips deleted", () => {
  const list = [el("a", 0, 0, 10, 10), el("b", 0, 0, 20, 20), el("c", 0, 0, 20, 20), el("d", 0, 0, 99, 99, { isDeleted: true })];
  assert.equal(largest(list).id, "b");
  assert.equal(largest([]), null);
});

test("maxGroups uses the outermost group; loose elements stand alone", () => {
  const list = [el("a", 0, 0, 1, 1, { groupIds: ["in", "out"] }), el("b", 0, 0, 1, 1), el("c", 0, 0, 1, 1, { groupIds: ["out"] }), el("d", 0, 0, 1, 1, { groupIds: ["other"] })];
  assert.deepEqual(maxGroups(list).map((g) => g.map((e) => e.id)), [["a", "c"], ["b"], ["d"]]);
  assert.deepEqual(maxGroups([]), []);
});

test("commonGroup is the innermost group everyone shares", () => {
  const list = [el("a", 0, 0, 1, 1, { groupIds: ["in", "out"] }), el("b", 0, 0, 1, 1, { groupIds: ["out"] })];
  assert.equal(commonGroup(list), "out");
  assert.equal(commonGroup([list[0]]), "in");
  assert.equal(commonGroup([list[0], el("c", 0, 0, 1, 1)]), null);
  assert.equal(commonGroup([]), null);
});

test("sameGroup and inFrame", () => {
  const frame = { ...el("f", 0, 0, 100, 100), type: "frame" };
  const list = [frame, el("a", 0, 0, 1, 1, { groupIds: ["g"], frameId: "f" }), el("b", 0, 0, 1, 1, { groupIds: ["g"] }), el("c", 0, 0, 1, 1, { frameId: "f" }), el("d", 0, 0, 1, 1)];
  assert.deepEqual(sameGroup(list[1], list).map((e) => e.id), ["a", "b"]);
  assert.deepEqual(sameGroup(list[4], list).map((e) => e.id), ["d"]);
  assert.deepEqual(sameGroup(frame, list, { includeFrame: true }).map((e) => e.id), ["f", "a", "c"]);
  assert.deepEqual(sameGroup(null, list), []);
  assert.deepEqual(inFrame(frame, list).map((e) => e.id), ["a", "c"]);
  assert.deepEqual(inFrame(frame, list, { includeFrame: true }).map((e) => e.id), ["f", "a", "c"]);
  assert.deepEqual(inFrame(null, list), []);
});

test("inArea intersect, inside, margin, frames and bound elements", () => {
  const box = el("box", 0, 0, 100, 50);
  const label = { ...el("label", 10, 10, 40, 20), type: "text", containerId: "box" };
  const far = el("far", 300, 300, 10, 10);
  const target = el("target", 500, 0, 20, 20);
  const arrow = { ...el("arrow", 120, 10, 400, 0), type: "arrow", startBinding: { elementId: "box" }, endBinding: { elementId: "target" } };
  const frame = { ...el("frame", -10, -10, 1000, 1000), type: "frame" };
  const list = [frame, box, label, far, target, arrow];
  const ids = (opts, rect = { x: 90, y: 10, width: 60, height: 20 }) => inArea(list, rect, opts).map((e) => e.id);
  assert.deepEqual(ids({}), ["box", "label", "arrow"]);
  assert.deepEqual(ids({ includeFrames: true }), ["frame", "box", "label", "arrow"]);
  assert.deepEqual(ids({ intersect: false }), []);
  assert.deepEqual(ids({ intersect: false }, { x: -5, y: -5, width: 120, height: 70 }), ["box", "label"]);
  assert.deepEqual(ids({ withBound: true }), ["box", "label", "target", "arrow"]);
  assert.deepEqual(ids({}, { x: 200, y: 200, width: 5, height: 5 }), []);
  assert.deepEqual(ids({ margin: 100 }, { x: 200, y: 200, width: 5, height: 5 }), ["far"]);
  assert.deepEqual(inArea(list, { x: NaN, y: 0, width: 1, height: 1 }), []);
  assert.deepEqual(inArea(list, null), []);
});

test("inArea keeps scene order, drops deleted, and a reversed rect works", () => {
  const list = [el("a", 0, 0, 10, 10), el("b", 5, 5, 10, 10, { isDeleted: true }), el("c", 8, 8, 10, 10)];
  assert.deepEqual(inArea(list, { x: 20, y: 20, width: -20, height: -20 }).map((e) => e.id), ["a", "c"]);
  const before = JSON.stringify(list);
  inArea(list, { x: 0, y: 0, width: 50, height: 50 });
  assert.equal(JSON.stringify(list), before);
});

test("inArea on 5,000 elements stays fast", () => {
  const list = Array.from({ length: 5000 }, (_, i) => el(`e${i}`, (i % 100) * 20, Math.floor(i / 100) * 20, 15, 15));
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    inArea(list, { x: 100, y: 100, width: 400, height: 400 });
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});

test("intersectLine crosses a rectangle twice, nearest first", () => {
  const pts = intersectLine(el("r", 0, 0, 100, 50), { x: -50, y: 25 }, { x: 150, y: 25 });
  assert.deepEqual(pts.map((p) => [p.x, p.y]), [[0, 25], [100, 25]]);
  assert.ok(finite(pts));
});

test("intersectLine: a segment that stops inside gives one point, one that misses gives none", () => {
  const r = el("r", 0, 0, 100, 50);
  assert.equal(intersectLine(r, { x: -50, y: 25 }, { x: 50, y: 25 }).length, 1);
  assert.equal(intersectLine(r, { x: -50, y: 200 }, { x: 150, y: 200 }).length, 0);
  assert.equal(intersectLine(r, { x: 10, y: 10 }, { x: 20, y: 20 }).length, 0);
});

test("intersectLine honours gap and rotation", () => {
  const r = el("r", 0, 0, 100, 50);
  const pts = intersectLine(r, { x: -50, y: 25 }, { x: 150, y: 25 }, { gap: 10 });
  assert.deepEqual(pts.map((p) => p.x), [-10, 110]);
  const turned = el("t", 0, 0, 100, 10, { angle: Math.PI / 2 });
  const hit = intersectLine(turned, { x: 50, y: -100 }, { x: 50, y: 100 });
  assert.equal(hit.length, 2);
  assert.ok(Math.abs(hit[0].y + 45) < 1e-6 && Math.abs(hit[1].y - 55) < 1e-6);
});

test("intersectLine on an ellipse and a diamond", () => {
  const ellipse = { ...el("e", 0, 0, 100, 60), type: "ellipse" };
  const e = intersectLine(ellipse, { x: -10, y: 30 }, { x: 110, y: 30 });
  assert.deepEqual(e.map((p) => Math.round(p.x)), [0, 100]);
  const diamond = { ...el("d", 0, 0, 100, 100), type: "diamond" };
  const d = intersectLine(diamond, { x: -10, y: 50 }, { x: 110, y: 50 });
  assert.deepEqual(d.map((p) => Math.round(p.x)), [0, 100]);
  const tangent = intersectLine(ellipse, { x: -10, y: 0 }, { x: 110, y: 0 });
  assert.ok(tangent.length <= 1 && finite(tangent));
});

test("intersectLine on a line element follows its points", () => {
  const line = { ...el("l", 0, 0, 100, 100), type: "line", points: [[0, 0], [100, 0], [100, 100]] };
  const pts = intersectLine(line, { x: 50, y: -10 }, { x: 50, y: 10 });
  assert.deepEqual(pts.map((p) => [p.x, p.y]), [[50, 0]]);
});

test("intersectLine rejects non-finite input and zero-size elements", () => {
  const r = el("r", 0, 0, 100, 50);
  assert.deepEqual(intersectLine(r, { x: NaN, y: 0 }, { x: 1, y: 1 }), []);
  assert.deepEqual(intersectLine(null, { x: 0, y: 0 }, { x: 1, y: 1 }), []);
  assert.deepEqual(intersectLine(r, { x: 0, y: 0 }, { x: 1, y: 1 }, { gap: NaN }).every((p) => Number.isFinite(p.x)), true);
  assert.deepEqual(intersectLine({ ...el("z", 5, 5, 0, 0), type: "ellipse" }, { x: 0, y: 5 }, { x: 10, y: 5 }), []);
});

test("blobPoints is closed, seeded, inside the box and finite", () => {
  const a = blobPoints({ x: 10, y: 20, width: 200, height: 100, seed: 7 });
  const b = blobPoints({ x: 10, y: 20, width: 200, height: 100, seed: 7 });
  const c = blobPoints({ x: 10, y: 20, width: 200, height: 100, seed: 8 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.deepEqual(a[0], a[a.length - 1]);
  assert.equal(a.length, 13);
  for (const [x, y] of a) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    assert.ok(x >= 10 - 1e-9 && x <= 210 + 1e-9 && y >= 20 - 1e-9 && y <= 120 + 1e-9);
  }
  assert.deepEqual(blobPoints({ x: 0, y: 0, width: 0, height: 10 }), []);
  assert.deepEqual(blobPoints({ x: NaN, y: 0, width: 10, height: 10 }), []);
  assert.equal(blobPoints({ x: 0, y: 0, width: 10, height: 10, count: 1000 }).length, 49);
  assert.ok(blobPoints({ x: 0, y: 0, width: 10, height: 10, seed: NaN }).length > 0);
});
