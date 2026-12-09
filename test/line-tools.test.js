import assert from "node:assert/strict";
import test from "node:test";

import { absPoints } from "../src/model/elements.js";
import { baseElement } from "../src/model/embeds.js";
import {
  closeLinePatch, cutAngles, detachFrom, evenWidthPatch, expandInPlace, freehandToLine, highlighterPatch, joinLines, lineToFreehand,
  openLinePatch, pieWedge, pressureAt, pressuresFor, resample, rotatedAbsPoints, shadowFor, shapeOutline, shapeToLine, simplify,
  splineSample, splitEllipse, taperStroke,
} from "../src/model/line-tools.js";

let n = 0;
const newId = () => `t${++n}`;
const shape = (type, x, y, w, h, extra = {}) => ({ ...baseElement(`s${++n}`, type, x, y, w, h), ...extra });
const linear = (type, x, y, points, extra = {}) => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(`l${++n}`, type, x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: type === "arrow" ? "arrow" : null, ...extra };
};
const freedraw = (x, y, points, extra = {}) => ({ ...linear("freedraw", x, y, points, extra), pressures: points.map(() => 0.3), simulatePressure: true });
const allFinite = (pts) => pts.every((p) => p.every(Number.isFinite));
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test("a plain rectangle becomes a closed four-corner line with the same style", () => {
  const r = shape("rectangle", 10, 20, 100, 50, { strokeColor: "#f00", backgroundColor: "#0f0", strokeWidth: 3, opacity: 70, groupIds: ["g"], frameId: "f" });
  const copy = JSON.stringify(r);
  const line = shapeToLine(r, { newId });
  assert.equal(JSON.stringify(r), copy);
  assert.equal(line.type, "line");
  assert.deepEqual(absPoints(line), [[10, 20], [110, 20], [110, 70], [10, 70], [10, 20]]);
  assert.deepEqual(line.points[0], [0, 0]);
  assert.equal(line.strokeColor, "#f00");
  assert.equal(line.backgroundColor, "#0f0");
  assert.equal(line.strokeWidth, 3);
  assert.equal(line.opacity, 70);
  assert.deepEqual(line.groupIds, ["g"]);
  assert.equal(line.frameId, "f");
  assert.equal(line.angle, 0);
  assert.equal(line.width, 100);
});

test("a rounded rectangle gets arc points inside its box and stays closed", () => {
  const r = shape("rectangle", 0, 0, 200, 100, { roundness: { type: 3 } });
  const pts = shapeOutline(r);
  assert.ok(pts.length > 60);
  assert.ok(allFinite(pts));
  for (const [x, y] of pts) assert.ok(x >= -1e-9 && x <= 200 + 1e-9 && y >= -1e-9 && y <= 100 + 1e-9);
  assert.deepEqual(pts[0], pts[pts.length - 1]);
  assert.ok(!pts.some(([x, y]) => x < 1e-9 && y < 1e-9), "the sharp corner is cut");
});

test("a diamond has four vertices, a rounded one more; an ellipse has 48 segments", () => {
  assert.equal(shapeOutline(shape("diamond", 0, 0, 40, 20)).length, 5);
  assert.ok(shapeOutline(shape("diamond", 0, 0, 40, 20, { roundness: { type: 2 } })).length > 20);
  const e = shapeOutline(shape("ellipse", 0, 0, 40, 20));
  assert.equal(e.length, 49);
  assert.deepEqual(e[0], e[48]);
});

test("rotation is baked into the points and the angle is zero", () => {
  const r = shape("rectangle", 0, 0, 100, 20, { angle: Math.PI / 2 });
  const line = shapeToLine(r, { newId });
  assert.equal(line.angle, 0);
  near(line.width, 20);
  near(line.height, 100);
  const pts = absPoints(line);
  near(Math.min(...pts.map((p) => p[0])), 40);
  near(Math.min(...pts.map((p) => p[1])), -40);
});

test("shapeToLine rejects zero size, text and bad numbers", () => {
  assert.equal(shapeToLine(shape("rectangle", 0, 0, 0, 10), { newId }), null);
  assert.equal(shapeToLine(shape("text", 0, 0, 10, 10), { newId }), null);
  assert.equal(shapeToLine(shape("ellipse", NaN, 0, 10, 10), { newId }), null);
  assert.equal(shapeToLine(null, { newId }), null);
});

test("detachFrom frees bound text and unbinds arrows, skipping deleted ones", () => {
  const box = shape("rectangle", 0, 0, 10, 10);
  const text = { ...baseElement("tx", "text", 1, 1, 5, 5), containerId: box.id };
  const arrow = linear("arrow", 0, 0, [[0, 0], [5, 5]], { startBinding: { elementId: box.id, focus: 0, gap: 1 }, endBinding: { elementId: "other", focus: 0, gap: 1 } });
  const dead = { ...linear("arrow", 0, 0, [[0, 0], [5, 5]], { endBinding: { elementId: box.id, focus: 0, gap: 1 } }), isDeleted: true };
  const out = detachFrom([box, text, arrow, dead], new Set([box.id]));
  assert.equal(out.get("tx").containerId, null);
  assert.equal(out.get(arrow.id).startBinding, null);
  assert.equal(out.get(arrow.id).endBinding.elementId, "other");
  assert.ok(!out.has(dead.id));
  assert.equal(text.containerId, box.id);
});

test("expandInPlace keeps order and splices lists", () => {
  assert.deepEqual(expandInPlace([{ id: "a" }, { id: "b" }, { id: "c" }], new Map([["b", [{ id: "x" }, { id: "y" }]]])).map((e) => e.id), ["a", "x", "y", "c"]);
});

test("joinLines joins the nearest ends and takes the style of the higher line", () => {
  const a = linear("line", 0, 0, [[0, 0], [10, 0]], { strokeColor: "#aaa" });
  const b = linear("line", 30, 0, [[0, 0], [-15, 0]], { strokeColor: "#bbb" });
  const line = joinLines(a, b, { newId });
  assert.equal(line.type, "line");
  assert.equal(line.strokeColor, "#bbb");
  assert.deepEqual(absPoints(line), [[0, 0], [10, 0], [15, 0], [30, 0]]);
  assert.equal(a.points.length, 2);
});

test("joinLines reverses as needed and drops a shared point", () => {
  const a = linear("line", 0, 0, [[0, 0], [10, 0]]);
  const b = linear("line", 0, 0, [[0, 0], [-20, 5]]);
  const line = joinLines(a, b, { newId });
  assert.deepEqual(absPoints(line), [[10, 0], [0, 0], [-20, 5]]);
});

test("joinLines keeps arrowheads on the outer ends and returns an arrow when one input is an arrow", () => {
  const a = linear("line", 0, 0, [[0, 0], [10, 0]]);
  const b = linear("arrow", 12, 0, [[0, 0], [20, 0]], { endArrowhead: "triangle" });
  const j = joinLines(a, b, { newId });
  assert.equal(j.type, "arrow");
  assert.equal(j.startArrowhead, null);
  assert.equal(j.endArrowhead, "triangle");
  const c = linear("arrow", 0, 0, [[0, 0], [10, 0]], { startArrowhead: "dot", endArrowhead: "arrow" });
  const d = linear("arrow", 40, 0, [[0, 0], [-25, 0]], { startArrowhead: "bar", endArrowhead: "triangle" });
  const k = joinLines(c, d, { newId });
  assert.equal(k.startArrowhead, "dot");
  assert.equal(k.endArrowhead, "bar");
  assert.deepEqual(absPoints(k)[0], [0, 0]);
});

test("joinLines bakes rotation and refuses locked, elbowed and one-point input", () => {
  const a = linear("line", 0, 0, [[0, 0], [10, 0]], { angle: Math.PI });
  const b = linear("line", 100, 100, [[0, 0], [10, 0]]);
  const j = joinLines(a, b, { newId });
  assert.equal(j.angle, 0);
  assert.ok(allFinite(absPoints(j)));
  assert.equal(joinLines({ ...a, locked: true }, b, { newId }), null);
  assert.equal(joinLines(a, { ...b, elbowed: true }, { newId }), null);
  assert.equal(joinLines(a, { ...b, points: [[0, 0]] }, { newId }), null);
});

test("closeLinePatch appends the first point, or snaps a near end onto it", () => {
  const open = linear("line", 5, 5, [[0, 0], [50, 0], [50, 50]]);
  const p = closeLinePatch(open);
  assert.deepEqual(p.points[p.points.length - 1], [0, 0]);
  assert.equal(p.points.length, 4);
  const near8 = linear("line", 0, 0, [[0, 0], [50, 0], [50, 50], [4, 3]]);
  const q = closeLinePatch(near8);
  assert.equal(q.points.length, 4);
  assert.deepEqual(q.points[3], [0, 0]);
  const far = linear("line", 0, 0, [[0, 0], [50, 0], [50, 50], [20, 20]]);
  assert.equal(closeLinePatch(far).points.length, 5);
});

test("closeLinePatch skips closed, short, locked and non-line input; rotation is baked", () => {
  assert.equal(closeLinePatch(linear("line", 0, 0, [[0, 0], [1, 0], [1, 1], [0, 0]])), null);
  assert.equal(closeLinePatch(linear("line", 0, 0, [[0, 0], [1, 0]])), null);
  assert.equal(closeLinePatch(linear("line", 0, 0, [[0, 0], [1, 0], [1, 1]], { locked: true })), null);
  assert.equal(closeLinePatch(linear("arrow", 0, 0, [[0, 0], [1, 0], [1, 1]])), null);
  const rot = closeLinePatch(linear("line", 0, 0, [[0, 0], [10, 0], [10, 10]], { angle: 1 }));
  assert.equal(rot.angle, 0);
  assert.ok(allFinite(rot.points));
});

test("openLinePatch drops the closing point", () => {
  const closed = linear("line", 0, 0, [[0, 0], [10, 0], [10, 10], [0, 0]]);
  const p = openLinePatch(closed);
  assert.equal(p.points.length, 3);
  assert.deepEqual(p.points[0], [0, 0]);
  assert.equal(openLinePatch(linear("line", 0, 0, [[0, 0], [10, 0], [10, 10]])), null);
  assert.equal(openLinePatch(linear("line", 0, 0, [[0, 0], [10, 0], [0, 0]])), null);
  assert.equal(openLinePatch({ ...closed, locked: true }), null);
});

test("simplify keeps the ends and drops points within tolerance", () => {
  const pts = [[0, 0], [5, 0.5], [10, -0.4], [15, 0.2], [20, 0]];
  assert.deepEqual(simplify(pts, 2), [[0, 0], [20, 0]]);
  assert.equal(simplify(pts, 0.1).length, 5);
  assert.deepEqual(simplify([[0, 0], [5, 5], [10, 0]], 1), [[0, 0], [5, 5], [10, 0]]);
  assert.equal(simplify([], 2).length, 0);
  assert.equal(simplify([[1, 1]], 2).length, 1);
  assert.equal(simplify([[0, 0], [0, 0], [0, 0]], 2).length, 2);
});

test("resample spaces points by arc length and keeps both ends", () => {
  const out = resample([[0, 0], [10, 0]], 4);
  assert.deepEqual(out[0], [0, 0]);
  assert.deepEqual(out[out.length - 1], [10, 0]);
  near(out[1][0], 4);
  near(out[2][0], 8);
  assert.deepEqual(resample([[3, 3], [3, 3]], 4), [[3, 3]]);
  assert.equal(resample([[0, 0], [1e6, 0]], 4).length <= 5002, true);
  assert.deepEqual(resample([[1, 2]], 4), [[1, 2]]);
});

test("splineSample passes through the points and handles closed shapes", () => {
  const pts = [[0, 0], [10, 10], [20, 0]];
  const s = splineSample(pts);
  assert.ok(s.length > 20);
  assert.deepEqual(s[0], [0, 0]);
  assert.deepEqual(s[s.length - 1], [20, 0]);
  assert.ok(s.some((p) => Math.abs(p[0] - 10) < 1e-9 && Math.abs(p[1] - 10) < 1e-9));
  const loop = splineSample([[0, 0], [10, 0], [10, 10], [0, 0]]);
  assert.deepEqual(loop[0], loop[loop.length - 1]);
  assert.ok(allFinite(loop));
  assert.equal(splineSample([[0, 0], [1, 1]]).length, 2);
});

test("freehandToLine simplifies, widens the stroke and drops roughness", () => {
  const pts = Array.from({ length: 50 }, (_, i) => [i * 2, Math.sin(i) * 0.3]);
  const f = freedraw(10, 10, pts, { strokeWidth: 2, roughness: 1, strokeColor: "#123456" });
  const copy = JSON.stringify(f);
  const line = freehandToLine(f, 2, { newId });
  assert.equal(JSON.stringify(f), copy);
  assert.equal(line.type, "line");
  assert.equal(line.points.length, 2);
  assert.equal(line.strokeWidth, 6);
  assert.equal(line.roughness, 0);
  assert.equal(line.strokeColor, "#123456");
  assert.deepEqual(line.roundness, { type: 2 });
  assert.equal(freehandToLine(f, 0.001, { newId }).points.length > 10, true);
  assert.equal(freehandToLine(freedraw(0, 0, [[0, 0]]), 2, { newId }), null);
  assert.equal(freehandToLine(freedraw(0, 0, [[0, 0], [0, 0]]), 2, { newId }), null);
  assert.equal(freehandToLine({ ...f, locked: true }, 2, { newId }), null);
  assert.equal(freehandToLine(linear("line", 0, 0, [[0, 0], [1, 1]]), 2, { newId }), null);
});

test("lineToFreehand samples about every 4 px with constant pressure; curved lines follow a spline", () => {
  const l = linear("line", 0, 0, [[0, 0], [40, 0]]);
  const f = lineToFreehand(l, { newId });
  assert.equal(f.type, "freedraw");
  assert.equal(f.points.length, 11);
  assert.equal(f.pressures.length, f.points.length);
  assert.ok(f.pressures.every((p) => p === 0.5));
  assert.equal(f.simulatePressure, false);
  const curved = lineToFreehand(linear("line", 0, 0, [[0, 0], [20, 20], [40, 0]], { roundness: { type: 2 } }), { newId });
  const straight = lineToFreehand(linear("line", 0, 0, [[0, 0], [20, 20], [40, 0]]), { newId });
  assert.ok(curved.points.length > 10);
  assert.ok(straight.points.length > 10);
  assert.ok(allFinite(curved.points));
  assert.equal(lineToFreehand(linear("line", 0, 0, [[0, 0], [0, 0]]), { newId }), null);
  assert.equal(lineToFreehand(linear("arrow", 0, 0, [[0, 0], [9, 0]]), { newId }), null);
});

test("pressure profiles are finite, in range and shaped as named", () => {
  for (const id of ["thick-thin", "thin-thick", "thin-thick-thin", "even"]) {
    for (let t = 0; t <= 1; t += 0.1) { const p = pressureAt(id, t); assert.ok(p > 0 && p <= 1, `${id} ${t}`); }
  }
  assert.ok(pressureAt("thick-thin", 0) > pressureAt("thick-thin", 1));
  assert.ok(pressureAt("thin-thick", 0) < pressureAt("thin-thick", 1));
  assert.ok(pressureAt("thin-thick-thin", 0.5) > pressureAt("thin-thick-thin", 0));
  near(pressureAt("thin-thick-thin", 0), pressureAt("thin-thick-thin", 1));
  assert.equal(pressureAt("even", 0.3), 0.5);
  assert.equal(pressureAt("nope", 0), null);
  assert.equal(pressuresFor("nope", [[0, 0]]), null);
  assert.deepEqual(pressuresFor("even", [[0, 0], [0, 0]]), [0.5, 0.5]);
  const pr = pressuresFor("thick-thin", [[0, 0], [5, 0], [10, 0]]);
  assert.ok(pr[0] > pr[1] && pr[1] > pr[2]);
});

test("taperStroke patches a freedraw and replaces a line or arrow with a freedraw", () => {
  const f = freedraw(0, 0, [[0, 0], [5, 0], [10, 0]]);
  const patched = taperStroke(f, "thick-thin", { newId });
  assert.equal(patched.patch.simulatePressure, false);
  assert.equal(patched.patch.pressures.length, 3);
  const l = linear("arrow", 0, 0, [[0, 0], [20, 0]], { strokeColor: "#abc" });
  const res = taperStroke(l, "thin-thick-thin", { newId });
  assert.equal(res.replacement.type, "freedraw");
  assert.equal(res.replacement.strokeColor, "#abc");
  assert.equal(res.replacement.pressures.length, res.replacement.points.length);
  assert.equal(res.replacement.simulatePressure, false);
  assert.equal(taperStroke(l, "bogus", { newId }), null);
  assert.equal(taperStroke({ ...l, locked: true }, "even", { newId }), null);
  assert.equal(taperStroke({ ...l, elbowed: true }, "even", { newId }), null);
  assert.equal(taperStroke(shape("rectangle", 0, 0, 5, 5), "even", { newId }), null);
});

test("evenWidthPatch and highlighterPatch only accept freedraw", () => {
  const f = freedraw(0, 0, [[0, 0], [1, 1], [2, 0]], { strokeWidth: 2 });
  assert.deepEqual(evenWidthPatch(f), { pressures: [0.5, 0.5, 0.5], simulatePressure: false });
  assert.equal(evenWidthPatch(linear("line", 0, 0, [[0, 0], [1, 1]])), null);
  assert.equal(evenWidthPatch({ ...f, locked: true }), null);
  assert.equal(evenWidthPatch({ ...f, points: [] }), null);
  const h = highlighterPatch(f);
  assert.equal(h.opacity, 40);
  assert.equal(h.strokeWidth, 6);
  assert.equal(highlighterPatch({ ...f, strokeWidth: 10 }).strokeWidth, 16);
  assert.equal(highlighterPatch(linear("line", 0, 0, [[0, 0], [1, 1]])), null);
});

test("cutAngles finds where lines cross an ellipse, also when it is rotated", () => {
  const e = shape("ellipse", 0, 0, 100, 100);
  const a = cutAngles(e, [linear("line", -10, 50, [[0, 0], [120, 0]])]);
  assert.equal(a.length, 2);
  near(a[0], 0);
  near(a[1], Math.PI);
  assert.deepEqual(cutAngles(e, [linear("line", 200, 0, [[0, 0], [10, 10]])]), []);
  assert.equal(cutAngles(e, [linear("line", 0, 0, [[0, 0], [10, 10]])]).length, 0);
  assert.equal(cutAngles(e, [linear("line", -10, 50, [[0, 0], [60, 0]])]).length, 1);
  const wide = shape("ellipse", 0, 0, 200, 100, { angle: Math.PI / 2 });
  const b = cutAngles(wide, [linear("line", 100, -200, [[0, 0], [0, 400]])]);
  assert.equal(b.length, 2);
  assert.deepEqual(cutAngles(shape("ellipse", 0, 0, 0, 10), [linear("line", 0, 0, [[0, 0], [5, 5]])]), []);
});

test("splitEllipse cuts into closed pieces, or open arcs, or converts when nothing crosses", () => {
  const e = shape("ellipse", 0, 0, 100, 100, { strokeColor: "#f00", backgroundColor: "#ff0", groupIds: ["g"] });
  const cut = linear("line", -10, 50, [[0, 0], [120, 0]]);
  const closed = splitEllipse(e, [cut], { closeAlong: true, newId });
  assert.equal(closed.cut, true);
  assert.equal(closed.pieces.length, 2);
  for (const piece of closed.pieces) {
    const pts = absPoints(piece);
    assert.deepEqual(pts[0], pts[pts.length - 1]);
    assert.equal(piece.strokeColor, "#f00");
    assert.deepEqual(piece.groupIds, ["g"]);
    assert.ok(allFinite(pts));
    assert.ok(pts.length >= 33);
  }
  const open = splitEllipse(e, [cut], { closeAlong: false, newId });
  assert.equal(open.pieces.length, 2);
  const p = absPoints(open.pieces[0]);
  assert.notDeepEqual(p[0], p[p.length - 1]);
  const none = splitEllipse(e, [linear("line", 300, 0, [[0, 0], [5, 5]])], { newId });
  assert.equal(none.cut, false);
  assert.equal(none.pieces.length, 1);
  assert.equal(none.pieces[0].type, "line");
  assert.deepEqual(splitEllipse(shape("ellipse", 0, 0, 0, 0), [cut], { newId }), { pieces: [], cut: false });
  const four = splitEllipse(e, [cut, linear("line", 50, -10, [[0, 0], [0, 120]])], { newId });
  assert.equal(four.pieces.length, 4);
});

test("pieWedge builds a closed line from the centre with the ellipse style", () => {
  const e = shape("ellipse", 0, 0, 200, 100, { strokeColor: "#00f", backgroundColor: "#eee", groupIds: ["g"] });
  const w = pieWedge(e, 0, 90, { newId });
  const pts = absPoints(w);
  assert.deepEqual(pts[0], [100, 50]);
  assert.deepEqual(pts[pts.length - 1], [100, 50]);
  near(pts[1][0], 200);
  near(pts[1][1], 50);
  near(pts[pts.length - 2][0], 100);
  near(pts[pts.length - 2][1], 100);
  assert.equal(pts.length, 1 + 19 + 1);
  assert.equal(w.strokeColor, "#00f");
  assert.equal(w.backgroundColor, "#eee");
  assert.deepEqual(w.groupIds, ["g"]);
  assert.equal(w.customData.plexus.pie.sweep, 90);
  assert.ok(allFinite(pts));
});

test("pieWedge clamps the sweep, normalises the start, and refuses bad input", () => {
  const e = shape("ellipse", 0, 0, 100, 100);
  assert.equal(pieWedge(e, -90, 500, { newId }).customData.plexus.pie.sweep, 359);
  assert.equal(pieWedge(e, -90, 0, { newId }).customData.plexus.pie.sweep, 1);
  assert.equal(pieWedge(e, -90, 10, { newId }).customData.plexus.pie.start, 270);
  assert.equal(pieWedge(e, NaN, 10, { newId }), null);
  assert.equal(pieWedge(shape("ellipse", 0, 0, 0, 5), 0, 10, { newId }), null);
  const r = pieWedge(shape("ellipse", 0, 0, 100, 100, { angle: Math.PI }), 0, 90, { newId });
  near(absPoints(r)[1][0], 0);
});

test("shadowFor closes an open line into a transparent-stroke fill clone", () => {
  const l = linear("arrow", 0, 0, [[0, 0], [20, 20], [40, 0]], { strokeWidth: 4, groupIds: ["a"], opacity: 80 });
  const copy = JSON.stringify(l);
  const s = shadowFor(l, { color: "#123456", fillStyle: "cross-hatch", groupId: "grp", newId });
  assert.equal(JSON.stringify(l), copy);
  assert.equal(s.type, "line");
  assert.equal(s.strokeColor, "transparent");
  assert.equal(s.backgroundColor, "#123456");
  assert.equal(s.fillStyle, "cross-hatch");
  assert.equal(s.strokeWidth, 4);
  assert.equal(s.opacity, 80);
  assert.deepEqual(s.groupIds, ["a", "grp"]);
  assert.equal(s.endArrowhead, null);
  assert.deepEqual(absPoints(s)[3], [0, 0]);
  assert.equal(shadowFor(l, { inheritWidth: false, newId }).strokeWidth, 2);
  assert.equal(shadowFor(l, { newId }).groupIds.length, 1);
  assert.equal(shadowFor(linear("line", 0, 0, [[0, 0], [1, 0], [1, 1], [0, 0]]), { newId }), null);
  assert.equal(shadowFor(linear("line", 0, 0, [[0, 0], [1, 0]]), { newId }), null);
  assert.equal(shadowFor({ ...l, locked: true }, { newId }), null);
  assert.equal(shadowFor(shape("rectangle", 0, 0, 3, 3), { newId }), null);
  const f = shadowFor(freedraw(0, 0, [[0, 0], [10, 5], [20, 0]]), { newId });
  assert.equal(f.type, "line");
});

test("rotatedAbsPoints rotates about the points' box centre", () => {
  const l = linear("line", 0, 0, [[0, 0], [10, 0]], { angle: Math.PI / 2 });
  const pts = rotatedAbsPoints(l);
  near(pts[0][0], 5);
  near(pts[0][1], -5);
  near(pts[1][1], 5);
});
