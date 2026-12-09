import assert from "node:assert/strict";
import test from "node:test";

import {
  absPoints, boundTextOf, bump, centerOf, containerOf, expandSelection, isContainer, isFrameLike, isFreedraw, isImage,
  isLinear, isTextEl, moveUnit, newElement, nonce, removeElement, repositionBoundText, replaceById, rotatePoint,
  selectionUnits, translate, withAbsPoints,
} from "../src/model/elements.js";
import { baseElement } from "../src/model/embeds.js";

const box = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, containerId, extra = {}) => ({ ...baseElement(id, "text", 10, 10, 40, 20), text: "t", containerId, textAlign: "center", verticalAlign: "middle", ...extra });

test("nonce is an integer and varies", () => {
  assert.ok(Number.isInteger(nonce()));
  assert.notEqual(new Set(Array.from({ length: 20 }, nonce)).size, 1);
});

test("bump returns a new object with a larger version, a new nonce and the patch", () => {
  const el = box("a");
  const next = bump(el, { x: 5 }, 123);
  assert.notEqual(next, el);
  assert.equal(next.x, 5);
  assert.equal(next.version, el.version + 1);
  assert.equal(next.updated, 123);
  assert.equal(el.x, 0);
  assert.equal(bump({ id: "z" }).version, 1);
});

test("removeElement marks deleted on a new object", () => {
  const el = box("a");
  const gone = removeElement(el);
  assert.equal(gone.isDeleted, true);
  assert.equal(el.isDeleted, false);
  assert.ok(gone.version > el.version);
});

test("type predicates", () => {
  assert.ok(isLinear({ type: "arrow" }) && isLinear({ type: "line" }) && !isLinear({ type: "freedraw" }));
  assert.ok(isFreedraw({ type: "freedraw" }));
  assert.ok(isTextEl({ type: "text" }));
  assert.ok(["rectangle", "ellipse", "diamond"].every((type) => isContainer({ type })) && !isContainer({ type: "text" }));
  assert.ok(isFrameLike({ type: "frame" }) && isFrameLike({ type: "magicframe" }) && !isFrameLike({ type: "rectangle" }));
  assert.ok(isImage({ type: "image" }));
  assert.equal(isLinear(null), false);
});

test("boundTextOf and containerOf find live partners only", () => {
  const c = box("c");
  const t = text("t", "c");
  const dead = text("d", "c", { isDeleted: true });
  const els = [c, dead, t];
  assert.equal(boundTextOf(els, c), t);
  assert.equal(containerOf(els, t), c);
  assert.equal(boundTextOf([c, dead], c), null);
  assert.equal(containerOf(els, c), null);
  assert.equal(boundTextOf(els, null), null);
});

test("expandSelection grows to the outermost group and to bound text, never to deleted elements", () => {
  const a = box("a", 0, 0, { groupIds: ["inner", "outer"] });
  const b = box("b", 0, 0, { groupIds: ["outer"] });
  const c = box("c", 0, 0, { groupIds: ["inner"] });
  const t = text("t", "a");
  const gone = box("gone", 0, 0, { groupIds: ["outer"], isDeleted: true });
  const alone = box("alone");
  const els = [a, b, c, t, gone, alone];
  assert.deepEqual([...expandSelection(els, ["a"])].sort(), ["a", "b", "t"]);
  assert.deepEqual([...expandSelection(els, ["a"], { groups: false })].sort(), ["a", "t"]);
  assert.deepEqual([...expandSelection(els, ["a"], { boundText: false })].sort(), ["a", "b"]);
  assert.deepEqual([...expandSelection(els, ["c"])].sort(), ["a", "c", "t"]);
  assert.deepEqual([...expandSelection(els, ["gone", "alone"])], ["alone"]);
  const arrow = { ...baseElement("ar", "arrow", 0, 0, 10, 10), points: [[0, 0], [10, 10]] };
  assert.deepEqual([...expandSelection([arrow, text("l", "ar")], ["ar"])].sort(), ["ar", "l"]);
});

test("selectionUnits makes a group one unit and a container with its text one unit", () => {
  const a = box("a", 0, 0, { groupIds: ["g"] });
  const b = box("b", 200, 0, { groupIds: ["g"] });
  const c = box("c", 400, 0);
  const t = text("t", "c");
  const lone = box("lone", 600, 100);
  const units = selectionUnits([a, b, c, t, lone], ["a", "c", "lone"]);
  assert.equal(units.length, 3);
  assert.deepEqual(units[0].ids, ["a", "b"]);
  assert.deepEqual(units[1].ids, ["c", "t"]);
  assert.deepEqual(units[2].ids, ["lone"]);
  assert.deepEqual(units[0].elements.map((e) => e.id), ["a", "b"]);
  const u = units[0].bounds;
  assert.equal(u.minX, 0);
  assert.equal(u.maxX, 300);
  assert.equal(u.width, 300);
  assert.equal(u.height, 50);
  assert.equal(u.cx, 150);
  assert.equal(u.cy, 25);
  assert.deepEqual(selectionUnits([a], []), []);
});

test("absPoints and withAbsPoints round-trip and normalise the first point", () => {
  const line = { ...baseElement("l", "line", 10, 20, 30, 40), points: [[0, 0], [30, 5], [10, 40]] };
  const abs = absPoints(line);
  assert.deepEqual(abs, [[10, 20], [40, 25], [20, 60]]);
  const patch = withAbsPoints(line, abs.slice().reverse());
  assert.equal(patch.x, 20);
  assert.equal(patch.y, 60);
  assert.deepEqual(patch.points[0], [0, 0]);
  assert.deepEqual(patch.points, [[0, 0], [20, -35], [-10, -40]]);
  assert.equal(patch.width, 30);
  assert.equal(patch.height, 40);
  assert.deepEqual(absPoints({ ...line, ...patch }), abs.slice().reverse());
  assert.deepEqual(absPoints({ x: 1, y: 2 }), []);
});

test("rotatePoint and centerOf", () => {
  const [x, y] = rotatePoint([2, 0], [1, 0], Math.PI / 2);
  assert.ok(Math.abs(x - 1) < 1e-9 && Math.abs(y - 1) < 1e-9);
  assert.deepEqual(rotatePoint([5, 5], [0, 0], 0), [5, 5]);
  assert.deepEqual(centerOf(box("a", 10, 20)), [60, 45]);
});

test("translate bumps and keeps points relative", () => {
  const arrow = { ...baseElement("a", "arrow", 0, 0, 10, 10), points: [[0, 0], [10, 10]] };
  const moved = translate(arrow, 5, -5);
  assert.equal(moved.x, 5);
  assert.equal(moved.y, -5);
  assert.deepEqual(moved.points, arrow.points);
  assert.ok(moved.version > arrow.version);
});

test("repositionBoundText returns the centred position for a container", () => {
  const c = box("c", 100, 100);
  const t = text("t", "c", { width: 40, height: 20 });
  const p = repositionBoundText(c, t);
  assert.equal(p.x, 100 + (100 - 40) / 2);
  assert.equal(p.y, 100 + (50 - 20) / 2);
});

test("moveUnit moves every element of the unit and its bound text", () => {
  const c = box("c", 0, 0);
  const t = text("t", "c");
  const other = box("o");
  const moved = moveUnit([c, t, other], { ids: ["c"] }, 10, 20);
  assert.deepEqual([...moved.keys()].sort(), ["c", "t"]);
  assert.equal(moved.get("c").x, 10);
  assert.equal(moved.get("t").y, 30);
  assert.ok(moved.get("c").version > c.version);
});

test("replaceById keeps order, swaps changed elements and appends added ones with index null", () => {
  const a = box("a");
  const b = box("b");
  const a2 = bump(a, { x: 9 });
  const added = { ...baseElement("n", "rectangle", 0, 0, 1, 1) };
  delete added.index;
  const kept = { ...baseElement("k", "rectangle", 0, 0, 1, 1), index: "a5" };
  const next = replaceById([a, b], new Map([["a", a2]]), [added, kept]);
  assert.deepEqual(next.map((e) => e.id), ["a", "b", "n", "k"]);
  assert.equal(next[0], a2);
  assert.equal(next[1], b);
  assert.equal(next[2].index, null);
  assert.equal(next[3].index, "a5");
  assert.deepEqual(replaceById([a], new Map()).length, 1);
});

const REQUIRED = ["id", "type", "x", "y", "width", "height", "angle", "strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity", "groupIds", "frameId", "roundness", "seed", "version", "versionNonce", "isDeleted", "boundElements", "updated", "link", "locked", "index"];

test("newElement builds complete shapes", () => {
  let n = 0;
  const newId = () => `id${++n}`;
  for (const type of ["rectangle", "ellipse", "diamond"]) {
    const el = newElement(type, { x: 1, y: 2, width: 30, height: 40, strokeColor: "#f00" }, { newId });
    for (const key of REQUIRED) assert.ok(key in el, `${type} lacks ${key}`);
    assert.equal(el.type, type);
    assert.equal(el.strokeColor, "#f00");
    assert.equal(el.width, 30);
  }
  assert.deepEqual(newElement("rectangle", {}, { newId }).roundness, { type: 3 });
  assert.deepEqual(newElement("diamond", {}, { newId }).roundness, { type: 2 });
  assert.equal(newElement("ellipse", {}, { newId }).roundness, null);
  assert.equal(newElement("rectangle", {}, { newId }).id, "id7");
});

test("newElement builds lines and arrows like createBuilder", () => {
  const newId = () => "x";
  const arrow = newElement("arrow", { x: 5, y: 5, points: [[0, 0], [40, 10]] }, { newId });
  assert.deepEqual(arrow.points, [[0, 0], [40, 10]]);
  assert.equal(arrow.width, 40);
  assert.equal(arrow.height, 10);
  assert.equal(arrow.endArrowhead, "arrow");
  assert.equal(arrow.startArrowhead, null);
  assert.equal(arrow.startBinding, null);
  assert.equal(arrow.endBinding, null);
  assert.equal(arrow.lastCommittedPoint, null);
  assert.equal(arrow.elbowed, false);
  const line = newElement("line", { points: [[0, 0], [3, 4]] }, { newId });
  assert.equal(line.endArrowhead, null);
  assert.equal(line.elbowed, false);
  const headless = newElement("arrow", { points: [[0, 0], [1, 1]], endArrowhead: null, startArrowhead: "dot" }, { newId });
  assert.equal(headless.endArrowhead, null);
  assert.equal(headless.startArrowhead, "dot");
});

test("newElement builds text and freedraw", () => {
  const newId = () => "t1";
  const t = newElement("text", { x: 0, y: 0, text: "hi", fontSize: 16, fontFamily: 5, width: 20, height: 20, textAlign: "center" }, { newId });
  assert.equal(t.text, "hi");
  assert.equal(t.originalText, "hi");
  assert.equal(t.lineHeight, 1.25);
  assert.equal(t.autoResize, true);
  assert.equal(t.containerId, null);
  assert.equal(t.verticalAlign, "top");
  assert.equal(t.textAlign, "center");
  const f = newElement("freedraw", { points: [[0, 0], [2, 3]] }, { newId });
  assert.deepEqual(f.points, [[0, 0], [2, 3]]);
  assert.equal(f.simulatePressure, true);
  assert.deepEqual(f.pressures, []);
  assert.throws(() => newElement("bogus", {}, { newId }), /Unsupported/);
});
