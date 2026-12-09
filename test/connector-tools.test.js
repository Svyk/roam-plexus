import assert from "node:assert/strict";
import test from "node:test";

import {
  arrowLabelPosition, branchLines, buildConnection, buildConnections, chainPairs, connectionPoint, curvedPatch, cycleHeads,
  elbowPatch, fixedPointOf, headsFor, hubPairs, nextStep, orderedShapes, orthogonalRoute, outlinePoint, reaimArrow,
  representative, sidePoint, straightPatch,
} from "../src/model/connector-tools.js";
import { absPoints, selectionUnits } from "../src/model/elements.js";
import { baseElement } from "../src/model/embeds.js";

const box = (id, x, y, w = 100, h = 60, type = "rectangle", extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const arrow = (id, x, y, points, extra = {}) => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(id, "arrow", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", elbowed: false, ...extra };
};
const ids = () => { let n = 0; return () => `id${++n}`; };
const finite = (v) => !JSON.stringify(v, (k, x) => (typeof x === "number" && !Number.isFinite(x) ? "BAD" : x)).includes("BAD");
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

test("outlinePoint hits rectangle, ellipse and diamond outlines and adds the gap", () => {
  const r = box("r", 0, 0, 100, 60);
  const p = outlinePoint(r, [300, 30], 4);
  near(p[0], 104); near(p[1], 30);
  const e = box("e", 0, 0, 100, 60, "ellipse");
  const q = outlinePoint(e, [300, 30], 0);
  near(q[0], 100); near(q[1], 30);
  const d = box("d", 0, 0, 100, 60, "diamond");
  const s = outlinePoint(d, [50, 300], 0);
  near(s[0], 50); near(s[1], 60);
});

test("outlinePoint follows a rotated shape and survives zero size and a target on the centre", () => {
  const r = box("r", 0, 0, 100, 20, "rectangle", { angle: Math.PI / 2 });
  const p = outlinePoint(r, [50, 500], 0);
  near(p[0], 50); near(p[1], 60);
  assert.ok(finite(outlinePoint(box("z", 5, 5, 0, 0), [100, 100], 4)));
  assert.ok(finite(outlinePoint(box("c", 0, 0, 10, 10), [5, 5], 4)));
  assert.equal(outlinePoint(null, [0, 0]), null);
  assert.equal(outlinePoint(box("n", 0, 0, 1, 1), [NaN, 0]), null);
});

test("buildConnection draws a bound straight arrow between two boxes", () => {
  const a = box("a", 0, 0);
  const b = box("b", 300, 0);
  const arr = buildConnection(a, b, {}, ids());
  assert.equal(arr.type, "arrow");
  assert.deepEqual(arr.startBinding, { elementId: "a", focus: 0, gap: 4 });
  assert.deepEqual(arr.endBinding, { elementId: "b", focus: 0, gap: 4 });
  assert.equal(arr.endArrowhead, "arrow");
  assert.equal(arr.startArrowhead, null);
  assert.equal(arr.elbowed, false);
  const [p0, p1] = absPoints(arr);
  near(p0[0], 104); near(p1[0], 296);
  assert.deepEqual(arr.points[0], [0, 0]);
  assert.ok(finite(arr));
});

test("overlapping or identical shapes give no arrow", () => {
  assert.equal(buildConnection(box("a", 0, 0), box("b", 10, 0), {}, ids()), null);
  assert.equal(buildConnection(box("a", 0, 0), box("a", 300, 0), {}, ids()), null);
  assert.equal(buildConnection(box("a", 0, 0), null, {}, ids()), null);
  assert.equal(buildConnection(box("a", 0, 0), arrow("x", 0, 0, [[0, 0], [5, 5]]), {}, ids()), null);
});

test("heads modes", () => {
  assert.deepEqual(headsFor("both"), { startArrowhead: "arrow", endArrowhead: "arrow" });
  assert.deepEqual(headsFor("none"), { startArrowhead: null, endArrowhead: null });
  assert.deepEqual(headsFor("end"), { startArrowhead: null, endArrowhead: "arrow" });
  assert.equal(buildConnection(box("a", 0, 0), box("b", 300, 0), { heads: "none" }, ids()).endArrowhead, null);
});

test("curved connection has a bow point and round corners", () => {
  const arr = buildConnection(box("a", 0, 0), box("b", 300, 0), { kind: "curved" }, ids());
  assert.equal(arr.points.length, 3);
  assert.deepEqual(arr.roundness, { type: 2 });
  assert.notEqual(arr.points[1][1], 0);
});

test("elbow connection is orthogonal, bound with fixed points, and has no roundness", () => {
  const a = box("a", 0, 0);
  const arr = buildConnection(a, box("b", 300, 100), { kind: "elbow" }, ids());
  assert.equal(arr.elbowed, true);
  assert.equal(arr.roundness, null);
  assert.deepEqual(arr.startBinding.fixedPoint, [1, 0.5]);
  assert.deepEqual(arr.endBinding.fixedPoint, [0, 0.5]);
  const pts = absPoints(arr);
  for (let i = 1; i < pts.length; i += 1) assert.ok(Math.abs(pts[i][0] - pts[i - 1][0]) < 1e-9 || Math.abs(pts[i][1] - pts[i - 1][1]) < 1e-9);
  assert.equal(pts.length, 4);
  const down = buildConnection(a, box("c", 0, 300), { kind: "elbow" }, ids());
  assert.deepEqual(down.startBinding.fixedPoint, [0.5, 1]);
  assert.equal(down.points.length, 2);
});

test("buildConnections chains and fans, lists bound arrows on every shape, counts skipped pairs", () => {
  const s = [box("a", 0, 0), box("b", 300, 0), box("c", 600, 0), box("d", 650, 10)];
  const chain = buildConnections(s.slice(0, 3), chainPairs(3), {}, ids());
  assert.equal(chain.arrows.length, 2);
  assert.equal(chain.bound.get("b").length, 2);
  assert.equal(chain.bound.get("a").length, 1);
  assert.deepEqual(chain.bound.get("a")[0], { id: chain.arrows[0].id, type: "arrow" });
  const hub = buildConnections(s.slice(0, 3), hubPairs(3), {}, ids());
  assert.equal(hub.bound.get("a").length, 2);
  const skip = buildConnections([s[2], s[3]], chainPairs(2), {}, ids());
  assert.equal(skip.skipped, 1);
  assert.equal(skip.arrows.length, 0);
  assert.deepEqual(chainPairs(1), []);
  assert.deepEqual(hubPairs(0), []);
});

test("buildConnections does not mutate its inputs and keeps existing bound elements", () => {
  const a = box("a", 0, 0, 100, 60, "rectangle", { boundElements: [{ id: "t", type: "text" }] });
  const b = box("b", 300, 0);
  const copy = JSON.stringify([a, b]);
  const out = buildConnections([a, b], [[0, 1]], {}, ids());
  assert.equal(JSON.stringify([a, b]), copy);
  assert.deepEqual(out.bound.get("a")[0], { id: "t", type: "text" });
  assert.equal(out.bound.get("a").length, 2);
});

test("orderedShapes: selection order, left to right, top to bottom; text inside a box is not a shape", () => {
  const a = box("a", 300, 0);
  const b = box("b", 0, 200);
  const c = box("c", 100, 100);
  const t = { ...baseElement("t", "text", 0, 0, 10, 10), text: "x", containerId: "a" };
  const units = selectionUnits([a, b, c, t], ["a", "b", "c"]);
  assert.deepEqual(orderedShapes(units, { order: "selection", selectionIds: ["c", "a", "b"] }).map((e) => e.id), ["c", "a", "b"]);
  assert.deepEqual(orderedShapes(units, { order: "x" }).map((e) => e.id), ["b", "c", "a"]);
  assert.deepEqual(orderedShapes(units, { order: "y" }).map((e) => e.id), ["a", "c", "b"]);
  assert.deepEqual(orderedShapes(units, { order: "selection" }).map((e) => e.id), ["b", "c", "a"]);
  assert.deepEqual(orderedShapes([], {}), []);
});

test("representative picks the largest connectable element and skips locked ones", () => {
  const big = box("big", 0, 0, 200, 200);
  const small = box("small", 0, 0, 10, 10);
  assert.equal(representative({ elements: [small, big] }).id, "big");
  assert.equal(representative({ elements: [box("l", 0, 0, 500, 500, "rectangle", { locked: true }), small] }).id, "small");
  assert.equal(representative({ elements: [arrow("x", 0, 0, [[0, 0], [9, 9]])] }), null);
  assert.equal(representative(null), null);
});

test("connectionPoint adds a grouped bullet to the left of a text", () => {
  const t = { ...baseElement("t", "text", 100, 50, 80, 25), text: "hi", fontSize: 20, lineHeight: 1.25, strokeColor: "#ff0000", groupIds: ["outer"] };
  const out = connectionPoint(t, "g1", ids());
  assert.deepEqual(out.textPatch.groupIds, ["g1", "outer"]);
  assert.deepEqual(out.bullet.groupIds, ["g1", "outer"]);
  assert.equal(out.bullet.type, "ellipse");
  assert.equal(out.bullet.width, 10);
  assert.equal(out.bullet.strokeColor, "#ff0000");
  assert.equal(out.bullet.backgroundColor, "#ff0000");
  near(out.bullet.x + 5, 100 - 10 - 5);
  near(out.bullet.y + 5, 50 + 12.5);
  assert.deepEqual(t.groupIds, ["outer"]);
  assert.equal(connectionPoint({ ...t, containerId: "c" }, "g", ids()), null);
  assert.equal(connectionPoint({ ...t, locked: true }, "g", ids()), null);
  assert.equal(connectionPoint(t, "", ids()), null);
  const rot = connectionPoint({ ...t, angle: Math.PI }, "g", ids());
  assert.ok(finite(rot.bullet));
  assert.ok(rot.bullet.x > 100);
});

test("orthogonalRoute: Z, L, collinear, same point", () => {
  assert.deepEqual(orthogonalRoute([0, 0], "h", [100, 50], "h"), [[0, 0], [50, 0], [50, 50], [100, 50]]);
  assert.deepEqual(orthogonalRoute([0, 0], "h", [100, 50], "v"), [[0, 0], [100, 0], [100, 50]]);
  assert.deepEqual(orthogonalRoute([0, 0], "v", [100, 50], "h"), [[0, 0], [0, 50], [100, 50]]);
  assert.deepEqual(orthogonalRoute([0, 0], "h", [100, 0], "h"), [[0, 0], [100, 0]]);
  assert.deepEqual(orthogonalRoute([0, 0], "v", [0, 80], "v"), [[0, 0], [0, 80]]);
  const same = orthogonalRoute([5, 5], "h", [5, 5], "v");
  assert.ok(same.length >= 2);
  assert.ok(finite(same));
});

test("elbowPatch rewrites a bound arrow as an orthogonal elbow with fixed points", () => {
  const a = box("a", 0, 0);
  const b = box("b", 300, 100);
  const arr = arrow("ar", 104, 30, [[0, 0], [192, 100]], {
    startBinding: { elementId: "a", focus: 0, gap: 4 }, endBinding: { elementId: "b", focus: 0, gap: 4 },
  });
  const patch = elbowPatch(arr, new Map([["a", a], ["b", b]]));
  assert.equal(patch.elbowed, true);
  assert.equal(patch.roundness, null);
  assert.deepEqual(patch.startBinding.fixedPoint, [1, 0.5]);
  assert.deepEqual(patch.endBinding.fixedPoint, [0, 0.5]);
  const pts = absPoints({ ...arr, ...patch });
  assert.deepEqual(pts[0], [104, 30]);
  assert.deepEqual(pts[pts.length - 1], [296, 130]);
  for (let i = 1; i < pts.length; i += 1) assert.ok(pts[i][0] === pts[i - 1][0] || pts[i][1] === pts[i - 1][1]);
  assert.deepEqual(patch.points[0], [0, 0]);
  assert.ok(finite(patch));
  assert.equal(arr.elbowed, false);
});

test("elbowPatch on an unbound arrow, a line, an elbow and a degenerate arrow", () => {
  const free = elbowPatch(arrow("f", 0, 0, [[0, 0], [30, 80], [100, 90]]));
  assert.equal(free.elbowed, true);
  assert.equal(free.startBinding, null);
  const line = elbowPatch({ ...baseElement("l", "line", 0, 0, 50, 50), points: [[0, 0], [50, 50]] });
  assert.ok(!("elbowed" in line));
  assert.equal(line.roundness, null);
  assert.equal(elbowPatch(arrow("e", 0, 0, [[0, 0], [5, 5]], { elbowed: true })), null);
  assert.equal(elbowPatch(box("r", 0, 0, 1, 1)), null);
  assert.equal(elbowPatch(arrow("p", 0, 0, [[0, 0]])), null);
  assert.ok(finite(elbowPatch(arrow("z", 0, 0, [[0, 0], [0, 0]]))));
});

test("fixedPointOf is a clamped fraction of the unrotated box", () => {
  assert.deepEqual(fixedPointOf(box("a", 10, 20, 100, 50), [60, 45]), [0.5, 0.5]);
  assert.deepEqual(fixedPointOf(box("a", 0, 0, 100, 50), [500, -9]), [1, 0]);
  assert.ok(finite(fixedPointOf(box("a", 0, 0, 0, 0), [1, 1])));
});

test("straightPatch drops the middle, curvedPatch rounds, both clear elbow fixed points", () => {
  const a = arrow("a", 0, 0, [[0, 0], [20, 50], [100, 10]], { startBinding: { elementId: "s", focus: 0, gap: 4, fixedPoint: [1, 0.5] } });
  const s = straightPatch(a);
  assert.deepEqual(absPoints({ ...a, ...s }), [[0, 0], [100, 10]]);
  assert.equal(s.elbowed, false);
  assert.ok(!("fixedPoint" in s.startBinding));
  assert.equal(straightPatch(arrow("b", 0, 0, [[0, 0], [5, 5]])), null);
  assert.equal(straightPatch(arrow("e", 0, 0, [[0, 0], [5, 0], [5, 9]], { elbowed: true, roundness: null })).elbowed, false);
  const c = curvedPatch(arrow("c", 0, 0, [[0, 0], [100, 0]]));
  assert.deepEqual(c.roundness, { type: 2 });
  assert.equal(c.points.length, 3);
  assert.equal(curvedPatch(arrow("c", 0, 0, [[0, 0], [1, 1], [2, 0]], { roundness: { type: 2 } })), null);
  assert.equal(curvedPatch(arrow("c", 0, 0, [[0, 0], [10, 10], [20, 0]])).points.length, 3);
  assert.equal(curvedPatch(arrow("c", 0, 0, [[0, 0], [0, 0]])), null);
  assert.equal(curvedPatch(box("r", 0, 0, 1, 1)), null);
});

test("reaimArrow moves a stale straight arrow onto the centre line and keeps the gap", () => {
  const a = box("a", 0, 0);
  const b = box("b", 300, 200);
  const arr = arrow("ar", 104, 30, [[0, 0], [192, 0]], {
    startBinding: { elementId: "a", focus: 0.4, gap: 6 }, endBinding: { elementId: "b", focus: 0.2, gap: 6 },
  });
  const patch = reaimArrow(arr, new Map([["a", a], ["b", b]]));
  assert.equal(patch.startBinding.gap, 6);
  assert.equal(patch.startBinding.focus, 0);
  const [p0, p1] = absPoints({ ...arr, ...patch });
  const ca = [50, 30];
  const cb = [350, 230];
  const cross = (p) => (p[0] - ca[0]) * (cb[1] - ca[1]) - (p[1] - ca[1]) * (cb[0] - ca[0]);
  near(cross(p0), 0, 1e-6);
  near(cross(p1), 0, 1e-6);
  assert.ok(finite(patch));
});

test("reaimArrow with one bound end keeps the free end; skips elbow, multi-point and unbound arrows", () => {
  const a = box("a", 0, 0);
  const byId = new Map([["a", a]]);
  const gone = arrow("ar", 500, 30, [[0, 0], [-100, 0]], { startBinding: { elementId: "gone", focus: 0, gap: 4 }, endBinding: { elementId: "missing", focus: 0, gap: 4 } });
  assert.equal(reaimArrow(gone, byId), null);
  const stale = arrow("ar", 500, 130, [[0, 0], [-300, -80]], { endBinding: { elementId: "a", focus: 0, gap: 4 } });
  const abs = absPoints({ ...stale, ...reaimArrow(stale, byId) });
  assert.deepEqual(abs[0], [500, 130]);
  assert.ok(abs[1][0] > 100);
  assert.equal(reaimArrow({ ...stale, elbowed: true }, byId), null);
  assert.equal(reaimArrow(arrow("m", 0, 0, [[0, 0], [5, 5], [9, 0]], { endBinding: { elementId: "a", focus: 0, gap: 4 } }), byId), null);
  assert.equal(reaimArrow(arrow("n", 0, 0, [[0, 0], [5, 5]]), new Map()), null);
  assert.equal(reaimArrow(null, new Map()), null);
});

test("reaimArrow with multi aims end points at the neighbouring point and uses the tidy gap", () => {
  const a = box("a", 0, 0);
  const byId = new Map([["a", a]]);
  const arr = arrow("m", 300, 100, [[0, 0], [-100, -70], [-200, 0]], { endBinding: { elementId: "a", focus: 0.5, gap: 1 } });
  const p = reaimArrow(arr, byId, { gap: 8, multi: true });
  assert.equal(p.endBinding.gap, 8);
  assert.equal(p.endBinding.focus, 0);
  assert.deepEqual(absPoints({ ...arr, ...p })[1], [200, 30]);
  assert.ok(finite(p));
  const tidy = arrow("t", 108, 30, [[0, 0], [100, 0]], { startBinding: { elementId: "a", focus: 0, gap: 8 } });
  assert.equal(reaimArrow(tidy, byId, { gap: 8, multi: true }), null);
  assert.equal(reaimArrow({ ...tidy, angle: 1 }, byId, { gap: 8, multi: true }), null);
});

test("cycleHeads: end, both, start, none, end again; keeps the head shape", () => {
  const a = { type: "arrow", startArrowhead: null, endArrowhead: "triangle" };
  const b = cycleHeads(a);
  assert.deepEqual(b, { startArrowhead: "triangle", endArrowhead: "triangle" });
  const c = cycleHeads({ ...a, ...b });
  assert.deepEqual(c, { startArrowhead: "triangle", endArrowhead: null });
  const d = cycleHeads({ ...a, ...c });
  assert.deepEqual(d, { startArrowhead: null, endArrowhead: null });
  assert.deepEqual(cycleHeads({ ...a, ...d }), { startArrowhead: null, endArrowhead: "arrow" });
  assert.equal(cycleHeads(box("r", 0, 0, 1, 1)), null);
});

test("arrowLabelPosition centres on the middle of the path", () => {
  assert.deepEqual(arrowLabelPosition(arrow("a", 0, 0, [[0, 0], [100, 0]]), { width: 20, height: 10 }), { x: 40, y: -5 });
  assert.deepEqual(arrowLabelPosition(arrow("b", 0, 0, [[0, 0], [100, 0], [100, 100]]), { width: 0, height: 0 }), { x: 100, y: 0 });
  assert.equal(arrowLabelPosition(arrow("c", 0, 0, [[0, 0]]), { width: 1, height: 1 }), null);
});

const measure = (t, s) => t.length * s * 0.5;

test("nextStep puts a same-size box to the right with bound text and a bound arrow", () => {
  const src = box("a", 0, 0, 160, 60, "rectangle", { strokeColor: "#ff0000", backgroundColor: "#ffeeee", roundness: { type: 3 } });
  const step = nextStep(src, null, { text: "Next", direction: "right", gap: 80, measure }, ids());
  assert.equal(step.box.type, "rectangle");
  assert.equal(step.box.x, 240);
  assert.equal(step.box.y, 0);
  assert.equal(step.box.width, 160);
  assert.equal(step.box.strokeColor, "#ff0000");
  assert.equal(step.box.backgroundColor, "#ffeeee");
  assert.equal(step.textEl.containerId, step.box.id);
  assert.equal(step.textEl.text, "Next");
  assert.equal(step.textEl.width, 40);
  assert.equal(step.textEl.height, 25);
  near(step.textEl.x + 20, 320);
  assert.deepEqual(step.box.boundElements.map((b) => b.type), ["text", "arrow"]);
  assert.equal(step.arrow.endBinding.elementId, step.box.id);
  assert.equal(step.arrow.startBinding.elementId, "a");
  assert.deepEqual(step.srcBound, [{ id: step.arrow.id, type: "arrow" }]);
  assert.equal(src.boundElements, null);
});

test("nextStep goes down, left and up, wraps long text and grows the box when needed", () => {
  const src = box("a", 100, 100, 100, 50);
  const down = nextStep(src, null, { text: "", direction: "down", gap: 50, measure }, ids());
  assert.equal(down.box.y, 200);
  assert.equal(down.box.x, 100);
  assert.equal(down.textEl, null);
  assert.deepEqual(down.box.boundElements.map((b) => b.type), ["arrow"]);
  assert.equal(nextStep(src, null, { text: "", direction: "left", gap: 50, measure }, ids()).box.x, -50);
  assert.equal(nextStep(src, null, { text: "", direction: "up", gap: 50, measure }, ids()).box.y, 0);
  const wrapped = nextStep(src, null, { text: "one two three four five six", direction: "right", gap: 20, measure }, ids());
  assert.ok(wrapped.textEl.text.includes("\n"));
  assert.ok(wrapped.box.height >= wrapped.textEl.height + 10);
  const word = nextStep(src, null, { text: "Supercalifragilistic", direction: "right", gap: 20, measure }, ids());
  assert.ok(word.box.width > 100);
  assert.ok(finite(word));
});

test("nextStep from free text and from an ellipse, and refuses bad input", () => {
  const t = { ...baseElement("t", "text", 0, 0, 80, 25), text: "A", fontSize: 24, fontFamily: 1, lineHeight: 1.25, strokeColor: "#00aa00" };
  const s = nextStep(t, null, { text: "B", direction: "right", gap: 40, measure }, ids());
  assert.equal(s.box.type, "rectangle");
  assert.equal(s.textEl.fontSize, 24);
  assert.equal(s.textEl.strokeColor, "#00aa00");
  const el = nextStep(box("e", 0, 0, 100, 60, "ellipse"), null, { text: "B", direction: "right", gap: 40, measure }, ids());
  assert.equal(el.box.type, "ellipse");
  assert.equal(el.box.roundness, null);
  assert.equal(nextStep(t, null, { text: "x", direction: "sideways", gap: 1, measure }, ids()), null);
  assert.equal(nextStep(t, null, { text: "x", direction: "right", gap: NaN, measure }, ids()), null);
  assert.equal(nextStep(box("z", 0, 0, 0, 0), null, { text: "x", direction: "right", gap: 10, measure }, ids()), null);
  assert.equal(nextStep(box("a", 0, 0), null, { text: "x", direction: "right", gap: 10 }, ids()), null);
  assert.equal(nextStep(arrow("a", 0, 0, [[0, 0], [1, 1]]), null, { text: "x", direction: "right", gap: 10, measure }, ids()), null);
});

test("nextStep takes font settings from the source's bound text", () => {
  const bt = { ...baseElement("bt", "text", 0, 0, 40, 25), text: "x", fontSize: 28, fontFamily: 2, lineHeight: 1.25, strokeColor: "#112233", containerId: "a" };
  const s = nextStep(box("a", 0, 0, 160, 60), bt, { text: "Y", direction: "right", gap: 10, measure }, ids());
  assert.equal(s.textEl.fontSize, 28);
  assert.equal(s.textEl.fontFamily, 2);
  assert.equal(s.textEl.strokeColor, "#112233");
});

test("branchLines to the right: lead arrow with a dot, trunk line, one bound stub per child", () => {
  const out = branchLines(box("p", 0, 100, 100, 60), [box("k1", 300, 0), box("k2", 300, 100), box("k3", 300, 200)], ids());
  assert.equal(out.direction, "right");
  const lead = out.elements[0];
  assert.equal(lead.endArrowhead, "dot");
  assert.equal(lead.startBinding.elementId, "p");
  const stubs = out.elements.filter((e) => e.type === "arrow").slice(1);
  assert.deepEqual(stubs.map((s) => s.endBinding.elementId), ["k1", "k2", "k3"]);
  assert.ok(stubs.every((s) => s.endArrowhead === null));
  const trunk = out.elements.find((e) => e.type === "line");
  near(trunk.x, 200);
  near(trunk.height, 200);
  assert.equal(out.bound.get("p").length, 1);
  assert.equal(out.bound.get("k1").length, 1);
  assert.ok(finite(out.elements));
});

test("branchLines down uses a horizontal trunk; children on the wrong side or too close give an error", () => {
  const p = box("p", 100, 0, 100, 60);
  const down = branchLines(p, [box("a", 0, 200), box("b", 200, 200)], ids());
  assert.equal(down.direction, "down");
  const trunk = down.elements.find((e) => e.type === "line");
  assert.equal(trunk.height, 0);
  near(trunk.y, 130);
  assert.ok(trunk.width > 0);
  assert.ok(branchLines(p, [box("a", -400, 0)], ids()).error);
  assert.ok(branchLines(p, [box("a", 210, 0)], ids()).error);
  assert.ok(branchLines(p, [], ids()).error);
  assert.ok(branchLines(null, [box("a", 0, 0)], ids()).error);
});

test("branchLines with one child on the parent's centre line has no trunk", () => {
  const out = branchLines(box("p", 0, 0), [box("k", 300, 0)], ids());
  assert.equal(out.elements.filter((e) => e.type === "line").length, 0);
  assert.equal(out.elements.length, 2);
});

test("sidePoint picks the side facing the direction", () => {
  const r = box("r", 0, 0, 100, 60);
  assert.equal(sidePoint(r, [0, -1], 0).side, "top");
  assert.deepEqual(sidePoint(r, [-1, 0], 5).point, [-5, 30]);
  assert.equal(sidePoint(box("q", 0, 0, 100, 60, "rectangle", { angle: Math.PI / 2 }), [0, 1], 0).side, "right");
});
