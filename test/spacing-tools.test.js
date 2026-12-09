import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { commonBounds } from "../src/model/scene.js";
import {
  boxAround, boxEach, innerGap, sameSize, selectionBox, setBox, shapeTypes, spaceUnits, stretchUnits, withBoxes, wrapRect,
} from "../src/model/spacing-tools.js";

const shape = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const rect = (id, x, y, w, h, extra) => shape(id, "rectangle", x, y, w, h, extra);
const label = (id, container, w = 20, h = 10, extra = {}) => shape(id, "text", container.x + container.width / 2 - w / 2, container.y + container.height / 2 - h / 2, w, h, { text: "t", containerId: container.id, textAlign: "center", verticalAlign: "middle", ...extra });
const arrow = (id, x, y, points, extra = {}) => ({ ...baseElement(id, "arrow", x, y, Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))), points, ...extra });
const ids = (els) => els.map((e) => e.id);
const byId = (map, id) => map.get(id);
const finiteAll = (map) => {
  for (const el of map.values()) for (const k of ["x", "y", "width", "height"]) assert.ok(Number.isFinite(el[k]), `${el.id}.${k}`);
};
const frozen = (els) => JSON.stringify(els);
let n = 0;
const newId = () => `n${++n}`;

test("space evenly in a row: gap between edges, first stays, sorted by x", () => {
  const els = [rect("c", 300, 0, 50, 50), rect("a", 0, 0, 100, 50), rect("b", 130, 0, 20, 50)];
  const before = frozen(els);
  const out = spaceUnits(els, ids(els), { direction: "row", measure: "edges", value: 10 });
  assert.equal(frozen(els), before);
  assert.equal(out.has("a"), false);
  assert.equal(byId(out, "b").x, 110);
  assert.equal(byId(out, "c").x, 140);
  assert.equal(byId(out, "b").y, 0);
  finiteAll(out);
});

test("space evenly in a column by centres moves the bound text with its container", () => {
  const a = rect("a", 0, 0, 40, 40);
  const b = rect("b", 5, 200, 40, 20);
  const t = label("t", b);
  const els = [a, b, t];
  const out = spaceUnits(els, ids(els), { direction: "column", measure: "centres", value: 100 });
  assert.equal(byId(out, "b").y + 10, 120);
  assert.equal(byId(out, "t").y, t.y + (byId(out, "b").y - b.y));
  assert.equal(byId(out, "b").x, 5);
});

test("a group is one unit and lone arrows, locked units and single units give nothing", () => {
  const g1 = [rect("a", 0, 0, 10, 10, { groupIds: ["g"] }), rect("b", 20, 0, 10, 10, { groupIds: ["g"] })];
  const c = rect("c", 100, 0, 10, 10);
  const out = spaceUnits([...g1, c], ["a", "b", "c"], { value: 5 });
  assert.deepEqual([...out.keys()], ["c"]);
  assert.equal(byId(out, "c").x, 35);
  const ar = arrow("ar", 500, 0, [[0, 0], [50, 0]]);
  assert.equal(spaceUnits([rect("a", 0, 0, 10, 10), ar], ["a", "ar"], { value: 5 }), null);
  assert.equal(spaceUnits([rect("a", 0, 0, 10, 10), rect("l", 90, 0, 10, 10, { locked: true })], ["a", "l"], { value: 5 }), null);
  assert.equal(spaceUnits([rect("a", 0, 0, 10, 10)], ["a"], { value: 5 }), null);
  assert.equal(spaceUnits([], [], {}), null);
  assert.equal(spaceUnits([rect("a", 0, 0, 10, 10), rect("b", 50, 0, 10, 10)], ["a", "b"], { value: NaN }), null);
});

test("already spaced units are not touched and deleted elements are ignored", () => {
  const els = [rect("a", 0, 0, 10, 10), rect("b", 20, 0, 10, 10), rect("x", 500, 0, 10, 10, { isDeleted: true })];
  assert.equal(spaceUnits(els, ["a", "b", "x"], { value: 10 }), null);
});

test("inner gap cascades from the first unit's edge", () => {
  const els = [rect("a", 10, 10, 100, 20), rect("b", 300, 80, 50, 20), rect("c", 500, 200, 30, 20)];
  const left = innerGap(els, ids(els), { edge: "left", value: 15 });
  assert.equal(byId(left, "b").x, 25);
  assert.equal(byId(left, "c").x, 40);
  assert.equal(byId(left, "b").y, 80);
  const bottom = innerGap(els, ids(els), { edge: "bottom", value: 5 });
  assert.equal(byId(bottom, "b").y + 20, 30 + 5);
  const right = innerGap(els, ids(els), { edge: "right", value: 0 });
  assert.equal(byId(right, "b").x + 50, 110);
  assert.equal(innerGap([els[0]], ["a"], { edge: "left" }), null);
});

test("stretch height: stacked rectangles share the slack and stay adjacent, text recentred", () => {
  const tall = rect("tall", 0, 0, 40, 300);
  const r1 = rect("r1", 100, 0, 40, 50, { groupIds: ["g"] });
  const r2 = rect("r2", 100, 50, 40, 50, { groupIds: ["g"] });
  const t1 = label("t1", r1);
  const els = [tall, r1, r2, t1];
  const before = frozen(els);
  const out = stretchUnits(els, ids(els), { dimension: "height", keepText: true });
  assert.equal(frozen(els), before);
  assert.equal(out.has("tall"), false);
  assert.equal(byId(out, "r1").height, 150);
  assert.equal(byId(out, "r2").height, 150);
  assert.equal(byId(out, "r2").y, 150);
  assert.equal(byId(out, "r1").y, 0);
  assert.equal(byId(out, "t1").y, 150 / 2 - 10 / 2);
  finiteAll(out);
});

test("stretch with text not centred moves the text only by the shift", () => {
  const tall = rect("tall", 0, 0, 40, 300);
  const r1 = rect("r1", 100, 0, 40, 50, { groupIds: ["g"] });
  const r2 = rect("r2", 100, 50, 40, 50, { groupIds: ["g"] });
  const t2 = { ...label("t2", r2), x: 105, y: 60 };
  const out = stretchUnits([tall, r1, r2, t2], ["tall", "r1", "r2", "t2"], { dimension: "height", keepText: false });
  assert.equal(byId(out, "t2").y, 60 + 100);
  assert.equal(byId(out, "t2").x, 105);
});

test("stretch width: adjacent rectangles share the slack, stacked ones grow together", () => {
  const wide = rect("wide", 0, 0, 300, 40);
  const a = rect("a", 0, 100, 50, 40, { groupIds: ["g"] });
  const b = rect("b", 50, 100, 50, 40, { groupIds: ["g"] });
  const out = stretchUnits([wide, a, b], ["wide", "a", "b"], { dimension: "width" });
  assert.equal(byId(out, "a").width, 150);
  assert.equal(byId(out, "b").width, 150);
  assert.equal(byId(out, "b").x, 150);
  const parallel = stretchUnits([wide, rect("p", 0, 100, 50, 40, { groupIds: ["g"] }), rect("q", 0, 150, 50, 40, { groupIds: ["g"] })], ["wide", "p", "q"], { dimension: "width" });
  assert.equal(byId(parallel, "p").width, 300);
  assert.equal(byId(parallel, "q").width, 300);
});

test("stretch skips turned shapes, units with no shape, locked units and equal sizes", () => {
  const big = rect("big", 0, 0, 40, 300);
  assert.equal(stretchUnits([big, rect("t", 100, 0, 40, 50, { angle: 0.5 })], ["big", "t"], {}), null);
  assert.equal(stretchUnits([big, shape("tx", "text", 100, 0, 40, 50)], ["big", "tx"], {}), null);
  assert.equal(stretchUnits([big, rect("l", 100, 0, 40, 50, { locked: true })], ["big", "l"], {}), null);
  assert.equal(stretchUnits([big, rect("same", 100, 0, 40, 300)], ["big", "same"], {}), null);
  assert.equal(stretchUnits([big], ["big"], {}), null);
  assert.equal(stretchUnits([], [], {}), null);
});

test("same size: one type gets the largest width and height, origin kept, bound text recentred", () => {
  const a = rect("a", 0, 0, 100, 40);
  const b = rect("b", 200, 50, 60, 80);
  const t = label("t", b);
  const e = shape("e", "ellipse", 400, 0, 500, 500);
  const els = [a, b, t, e];
  const before = frozen(els);
  assert.deepEqual(shapeTypes(els, ids(els)).map((x) => [x.type, x.count]), [["rectangle", 2], ["ellipse", 1]]);
  assert.equal(sameSize(els, ids(els), {}), null);
  const out = sameSize(els, ids(els), { type: "rectangle" });
  assert.equal(frozen(els), before);
  assert.equal(byId(out, "a").width, 100);
  assert.equal(byId(out, "a").height, 80);
  assert.equal(byId(out, "b").width, 100);
  assert.equal(byId(out, "b").x, 200);
  assert.equal(out.has("e"), false);
  assert.equal(byId(out, "t").x, 200 + 50 - 10);
  const centred = sameSize(els, ids(els), { type: "rectangle", anchor: "centre" });
  assert.equal(byId(centred, "b").x, 200 - 20);
  assert.equal(byId(centred, "a").y, -20);
  finiteAll(out);
});

test("same size needs two shapes of the kind and ignores locked ones", () => {
  assert.equal(sameSize([rect("a", 0, 0, 10, 10)], ["a"], { type: "rectangle" }), null);
  assert.equal(sameSize([rect("a", 0, 0, 10, 10), rect("b", 0, 0, 20, 20, { locked: true })], ["a", "b"], {}), null);
  assert.equal(sameSize([rect("a", 0, 0, 10, 10), rect("b", 30, 0, 10, 10)], ["a", "b"], {}), null);
  assert.equal(sameSize([], [], { type: "rectangle" }), null);
});

test("selection box rounds and counts units", () => {
  const els = [rect("a", 0.123, 0, 10.004, 10), rect("b", 50, 20, 10, 10)];
  assert.deepEqual(selectionBox(els, ids(els)), { x: 0.12, y: 0, width: 59.88, height: 30, units: 2 });
  assert.equal(selectionBox([rect("l", 0, 0, 5, 5, { locked: true })], ["l"]), null);
  assert.equal(selectionBox([], []), null);
});

test("set box on one rectangle is exact and keeps the bound text centred", () => {
  const a = rect("a", 10, 20, 100, 50);
  const t = label("t", a);
  const out = setBox([a, t], ["a"], { x: 0, y: 5, width: 200, height: 80 });
  assert.deepEqual([byId(out, "a").x, byId(out, "a").y, byId(out, "a").width, byId(out, "a").height], [0, 5, 200, 80]);
  assert.equal(byId(out, "t").x, 0 + 100 - 10);
  assert.equal(byId(out, "t").y, 5 + 40 - 5);
  const moveOnly = setBox([a, t], ["a"], { x: 50 });
  assert.equal(byId(moveOnly, "a").x, 50);
  assert.equal(byId(moveOnly, "a").width, 100);
  assert.equal(byId(moveOnly, "a").y, 20);
});

test("set box scales a group and moves several units separately", () => {
  const g = [rect("a", 0, 0, 50, 50, { groupIds: ["g"] }), rect("b", 50, 0, 50, 50, { groupIds: ["g"] })];
  const out = setBox(g, ["a", "b"], { width: 200 });
  assert.equal(byId(out, "a").width, 100);
  assert.equal(byId(out, "b").x, 100);
  assert.equal(byId(out, "b").width, 100);
  const two = [rect("a", 0, 0, 10, 10), rect("b", 100, 100, 30, 10)];
  const moved = setBox(two, ["a", "b"], { y: 7 });
  assert.equal(byId(moved, "a").y, 7);
  assert.equal(byId(moved, "b").y, 7);
  finiteAll(out);
});

test("set box scales a line's points, keeps points[0] at zero and leaves text and turned shapes their size", () => {
  const l = arrow("l", 0, 0, [[0, 0], [100, 50]]);
  const out = setBox([l], ["l"], { width: 200, height: 100 });
  assert.deepEqual(byId(out, "l").points, [[0, 0], [200, 100]]);
  assert.equal(byId(out, "l").width, 200);
  const tx = shape("tx", "text", 0, 0, 40, 20);
  const text = setBox([tx], ["tx"], { x: 10, width: 400 });
  assert.equal(byId(text, "tx").width, 40);
  const r = rect("r", 0, 0, 40, 20, { angle: 0.4 });
  const turned = setBox([r], ["r"], { width: 400 });
  assert.equal(turned, null);
  const turnedMoved = setBox([r], ["r"], { x: 100 });
  assert.equal(byId(turnedMoved, "r").width, 40);
});

test("set box rejects bad input and locked or empty selections", () => {
  const a = rect("a", 0, 0, 10, 10);
  assert.equal(setBox([a], ["a"], {}), null);
  assert.equal(setBox([a], ["a"], { width: 0 }), null);
  assert.equal(setBox([a], ["a"], { x: Infinity }), null);
  assert.equal(setBox([rect("l", 0, 0, 10, 10, { locked: true })], ["l"], { x: 5 }), null);
  assert.equal(setBox([], [], { x: 5 }), null);
  assert.equal(setBox([rect("z", 0, 0, 0, 0)], ["z"], { width: 50, x: 3 }).get("z").width, 0);
});

test("a rectangle wraps the bounds with padding, an ellipse contains the whole bounding box", () => {
  assert.deepEqual(wrapRect([10, 10, 110, 60], { padding: 24 }), { x: -14, y: -14, width: 148, height: 98 });
  const e = wrapRect([0, 0, 100, 40], { shape: "ellipse", padding: 10 });
  const a = e.width / 2;
  const b = e.height / 2;
  const cx = e.x + a;
  const cy = e.y + b;
  for (const [px, py] of [[0, 0], [100, 0], [0, 40], [100, 40]]) assert.ok(((px - cx) / a) ** 2 + ((py - cy) / b) ** 2 < 1);
  assert.ok(Math.abs(a - (50 * Math.SQRT2 + 10)) < 1e-9);
  const dot = wrapRect([5, 5, 5, 5], { padding: 0 });
  assert.ok(dot.width > 0 && dot.height > 0);
});

test("box around adds one transparent box behind the selection and groups it with the selection", () => {
  const under = rect("u", 0, 0, 5, 5);
  const a = rect("a", 100, 100, 50, 50);
  const b = rect("b", 200, 120, 50, 50);
  const top = rect("top", 300, 300, 5, 5);
  const els = [under, a, top, b];
  const before = frozen(els);
  const plan = boxAround(els, ["a", "b"], { shape: "rectangle", padding: 24, rounded: true, newId });
  assert.equal(frozen(els), before);
  const next = withBoxes(els, plan);
  assert.deepEqual(next.map((e) => e.id), ["u", plan.added[0].id, "a", "top", "b"]);
  const box = plan.added[0];
  assert.equal(box.type, "rectangle");
  assert.equal(box.backgroundColor, "transparent");
  assert.deepEqual([box.x, box.y, box.width, box.height], [76, 76, 198, 118]);
  assert.deepEqual(box.roundness, { type: 3 });
  assert.equal(box.groupIds.length, 1);
  assert.deepEqual(plan.changed.get("a").groupIds, box.groupIds);
  assert.ok(plan.changed.get("a").version > a.version);
  assert.deepEqual(boxAround(els, ["a"], { padding: 0, rounded: false, newId }).added[0].roundness, null);
});

test("box around keeps an existing group inside the new outer group and covers bound text", () => {
  const a = rect("a", 0, 0, 50, 50, { groupIds: ["old"] });
  const t = label("t", a);
  const plan = boxAround([a, t], ["a"], { shape: "ellipse", padding: 5, newId });
  assert.deepEqual(plan.changed.get("a").groupIds, ["old", plan.added[0].groupIds[0]]);
  assert.ok(plan.changed.has("t"));
  assert.equal(plan.added[0].type, "ellipse");
  assert.equal(plan.added[0].roundness, null);
  finiteAll(new Map(plan.added.map((e) => [e.id, e])));
});

test("box around refuses empty, locked, bad padding and a missing id source", () => {
  assert.equal(boxAround([], [], { newId }), null);
  assert.equal(boxAround([rect("l", 0, 0, 5, 5, { locked: true })], ["l"], { newId }), null);
  assert.equal(boxAround([rect("a", 0, 0, 5, 5)], ["a"], { padding: NaN, newId }), null);
  assert.equal(boxAround([rect("a", 0, 0, 5, 5)], ["a"], {}), null);
  const huge = boxAround([rect("a", 0, 0, 5, 5)], ["a"], { padding: 1e9, newId });
  assert.equal(huge.added[0].width, 2000 + 5);
});

test("box each draws one box per unit with its own group id and skips lone arrows and locked units", () => {
  const g = [rect("a", 0, 0, 40, 40, { groupIds: ["g"] }), rect("b", 50, 0, 40, 40, { groupIds: ["g"] })];
  const c = rect("c", 300, 0, 20, 20);
  const ar = arrow("ar", 0, 200, [[0, 0], [10, 0]]);
  const lk = rect("lk", 500, 0, 20, 20, { locked: true });
  const els = [...g, c, ar, lk];
  const plan = boxEach(els, ids(els), { padding: 10, rounded: false, newId });
  assert.equal(plan.added.length, 2);
  assert.deepEqual([plan.added[0].x, plan.added[0].width], [-10, 110]);
  assert.deepEqual([plan.added[1].x, plan.added[1].width], [290, 40]);
  assert.notEqual(plan.added[0].groupIds[0], plan.added[1].groupIds[0]);
  assert.deepEqual(plan.changed.get("a").groupIds, ["g", plan.added[0].groupIds[0]]);
  assert.deepEqual(plan.changed.get("c").groupIds, [plan.added[1].groupIds[0]]);
  assert.equal(plan.changed.has("ar"), false);
  assert.equal(plan.changed.has("lk"), false);
  const next = withBoxes(els, plan);
  assert.equal(next.length, els.length + 2);
  assert.deepEqual(next.slice(0, 2).map((e) => e.type), ["rectangle", "rectangle"]);
  assert.equal(boxEach([ar], ["ar"], { newId }), null);
  assert.equal(boxEach([], [], { newId }), null);
});

test("the common bounds of a box around include its padding on every side", () => {
  const els = [rect("a", 10, 10, 20, 20)];
  const plan = boxAround(els, ["a"], { padding: 4, newId });
  assert.deepEqual(commonBounds(plan.added), [6, 6, 34, 34]);
});
