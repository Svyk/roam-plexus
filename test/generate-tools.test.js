import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  MAX_ELEMENTS, PHI, GenError, boundsOf, daysInMonth, fitGolden, goldenElements, goldenGeometry, integerTicks, linearCalendar, parseExpression,
  plotFunction, repeatElements, voronoiCells, voronoiElements, weekdayOf, yearCalendar,
} from "../src/model/generate-tools.js";

const measure = (t, s) => t.length * s * 0.6;
const ids = () => { let n = 0; return () => `n${n++}`; };
const finite = (els) => els.every((el) => [el.x, el.y, el.width, el.height, ...(el.points ?? []).flat()].every(Number.isFinite));
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const dayNumbers = (els, year) => els.filter((e) => e.type === "text" && /^\d+$/.test(e.text) && e.text !== String(year));

test("weekday and month length", () => {
  assert.equal(weekdayOf(2026, 0, 1), 4);
  assert.equal(weekdayOf(2024, 1, 29), 4);
  assert.equal(daysInMonth(2024, 1), 29);
  assert.equal(daysInMonth(2100, 1), 28);
  assert.equal(daysInMonth(2000, 1), 29);
});

test("year calendar: 365 day numbers, one group, finite, centred, under the cap", () => {
  const els = yearCalendar({ year: 2026, center: [100, 200], newId: ids(), measure });
  assert.equal(dayNumbers(els, 2026).length, 365);
  assert.equal(new Set(els.map((e) => e.groupIds[0])).size, 1);
  assert.ok(finite(els));
  assert.ok(els.length < MAX_ELEMENTS);
  assert.ok(els.every((e) => e.roughness === 0));
  const b = boundsOf(els);
  assert.ok(Math.abs(b.cx - 100) < 1e-6 && Math.abs(b.cy - 200) < 1e-6);
  assert.equal(new Set(els.map((e) => e.id)).size, els.length);
});

test("year calendar: week start moves the first of the month; leap year has 366 numbers", () => {
  const mon = yearCalendar({ year: 2024, weekStart: 1, newId: ids(), measure });
  const sun = yearCalendar({ year: 2024, weekStart: 0, newId: ids(), measure });
  assert.equal(dayNumbers(mon, 2024).length, 366);
  const januaryOne = (els) => els.find((e) => e.text === "1");
  // 1 Jan 2024 is a Monday: first column with a Monday start, second with a Sunday start.
  assert.ok(januaryOne(sun).x > januaryOne(mon).x);
});

test("calendar rejects a bad year and clamps the cell size", () => {
  assert.throws(() => yearCalendar({ year: 0, newId: ids(), measure }), GenError);
  assert.throws(() => yearCalendar({ year: 12345, newId: ids(), measure }), GenError);
  const small = yearCalendar({ year: 2026, cell: 1, newId: ids(), measure });
  const min = yearCalendar({ year: 2026, cell: 16, newId: ids(), measure });
  assert.equal(boundsOf(small).width, boundsOf(min).width);
});

test("linear calendar: one row per month, month names on both sides", () => {
  const els = linearCalendar({ year: 2026, newId: ids(), measure });
  assert.equal(els.filter((e) => e.text === "March").length, 2);
  assert.equal(dayNumbers(els, 2026).length, 365);
  assert.ok(finite(els));
  assert.ok(els.length < MAX_ELEMENTS);
});

test("repeat: fresh ids, remapped groups, bound text and bindings; outside bindings dropped", () => {
  const box = rect("a", 0, 0, 100, 50, { groupIds: ["g"], boundElements: [{ id: "t", type: "text" }, { id: "arr", type: "arrow" }, { id: "out", type: "arrow" }] });
  const text = { ...baseElement("t", "text", 10, 10, 80, 25), text: "hi", originalText: "hi", fontSize: 20, containerId: "a", groupIds: ["g"], lineHeight: 1.25 };
  const other = rect("b", 200, 0, 50, 50, { groupIds: ["g"] });
  const arrow = {
    ...baseElement("arr", "arrow", 100, 25, 100, 0), points: [[0, 0], [100, 0]], groupIds: ["g"],
    startBinding: { elementId: "a", focus: 0, gap: 1 }, endBinding: { elementId: "zzz", focus: 0, gap: 1 },
  };
  const input = [box, text, other, arrow];
  const snapshot = structuredClone(input);
  const { elements, selectIds } = repeatElements(input, { copies: 3, dx: 300, dy: 0, newId: ids() });
  assert.deepEqual(input, snapshot);
  assert.equal(elements.length, 12);
  assert.equal(new Set(elements.map((e) => e.id)).size, 12);
  assert.ok(elements.every((e) => !["a", "t", "b", "arr"].includes(e.id)));
  const copy1 = elements.slice(0, 4);
  const copy2 = elements.slice(4, 8);
  assert.notEqual(copy1[0].groupIds[0], "g");
  assert.notEqual(copy1[0].groupIds[0], copy2[0].groupIds[0]);
  assert.equal(copy1[0].groupIds[0], copy1[2].groupIds[0]);
  assert.equal(copy1[1].containerId, copy1[0].id);
  assert.deepEqual(copy1[0].boundElements.map((b) => b.id), [copy1[1].id, copy1[3].id]);
  assert.equal(copy1[3].startBinding.elementId, copy1[0].id);
  assert.equal(copy1[3].endBinding, null);
  assert.equal(copy1[0].x, 300);
  assert.equal(copy2[0].x, 600);
  assert.equal(selectIds.length, 9);
  assert.ok(elements.every((e) => e.version > 1 && e.index === null));
  assert.ok(finite(elements));
});

test("repeat: rotate and scale steps act around the selection centre", () => {
  const r = rect("a", 0, 0, 100, 100);
  const { elements } = repeatElements([r], { copies: 2, rotateDeg: 90, scalePct: 100, newId: ids() });
  assert.equal(elements[0].width, 200);
  assert.equal(elements[1].width, 400);
  assert.ok(Math.abs(elements[0].angle - Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(elements[1].x + elements[1].width / 2 - 50) < 1e-9);
  const t = { ...baseElement("t", "text", 0, 0, 40, 25), text: "x", fontSize: 20 };
  assert.equal(repeatElements([t], { copies: 1, scalePct: 50, newId: ids() }).elements[0].fontSize, 30);
});

test("repeat: linear points scale and stay anchored at [0, 0]", () => {
  const line = { ...baseElement("l", "line", 10, 10, 50, 20), points: [[0, 0], [50, 20]] };
  const { elements } = repeatElements([line], { copies: 1, dx: 5, scalePct: 100, newId: ids() });
  assert.deepEqual(elements[0].points[0], [0, 0]);
  assert.equal(elements[0].width, 100);
  assert.equal(elements[0].height, 40);
  assert.ok(Math.abs(boundsOf(elements).cx - 40) < 1e-9);
});

test("repeat: empty, locked, one zero-size element, bad numbers and the element cap", () => {
  assert.deepEqual(repeatElements([], { copies: 3, newId: ids() }).elements, []);
  assert.deepEqual(repeatElements([rect("a", 0, 0, 5, 5, { locked: true })], { copies: 3, newId: ids() }).elements, []);
  assert.equal(repeatElements([rect("a", 0, 0, 0, 0)], { copies: 2, newId: ids() }).elements.length, 2);
  assert.throws(() => repeatElements([rect("a", 0, 0, 5, 5)], { copies: 0, newId: ids() }), GenError);
  assert.throws(() => repeatElements([rect("a", 0, 0, 5, 5)], { copies: 201, newId: ids() }), GenError);
  assert.throws(() => repeatElements([rect("a", 0, 0, 5, 5)], { copies: 2, scalePct: -100, newId: ids() }), GenError);
  assert.throws(() => repeatElements([rect("a", 0, 0, 5, 5)], { copies: 2, dx: NaN, newId: ids() }), GenError);
  const many = Array.from({ length: 20 }, (_, i) => rect(`r${i}`, i, 0, 1, 1));
  assert.throws(() => repeatElements(many, { copies: 150, newId: ids() }), /limit/);
});

test("golden: geometry is continuous, squares shrink by phi, every orientation puts the centre in its corner", () => {
  for (const [w, h] of [[400, 400 / PHI], [300, 300 * PHI]]) {
    for (const o of ["tl", "tr", "br", "bl"]) {
      const g = goldenGeometry({ width: w, height: h, steps: 8, orientation: o });
      assert.equal(g.squares.length, 8);
      assert.ok(Math.abs(g.squares[0].s / g.squares[1].s - PHI) < 1e-9);
      for (let i = 1; i < g.spiral.length; i++) assert.ok(Math.hypot(g.spiral[i][0] - g.spiral[i - 1][0], g.spiral[i][1] - g.spiral[i - 1][1]) < Math.max(w, h) / 10);
      const end = g.spiral.at(-1);
      assert.equal(Math.sign(end[0]), { tl: -1, tr: 1, br: 1, bl: -1 }[o]);
      assert.equal(Math.sign(end[1]), { tl: -1, tr: -1, br: 1, bl: 1 }[o]);
    }
  }
});

test("golden: elements respect rotation and output type; fitGolden keeps the centre", () => {
  const all = goldenElements({ cx: 10, cy: 20, width: 400, height: 400 / PHI, angle: 0.5, newId: ids(), measure });
  assert.equal(all[0].type, "rectangle");
  assert.equal(all[0].angle, 0.5);
  assert.ok(finite(all));
  assert.equal(new Set(all.map((e) => e.groupIds[0])).size, 1);
  const spiralOnly = goldenElements({ cx: 0, cy: 0, width: 400, height: 247, output: "spiral", outline: false, newId: ids(), measure });
  assert.equal(spiralOnly.length, 1);
  const grid = goldenElements({ cx: 0, cy: 0, width: 400, height: 247, output: "squares", outline: false, steps: 5, newId: ids(), measure });
  assert.equal(grid.length, 5);
  assert.throws(() => goldenElements({ cx: 0, cy: 0, width: 0, height: 0, newId: ids() }), GenError);
  const f = fitGolden({ x: 0, y: 0, width: 500, height: 100 });
  assert.ok(Math.abs(f.width / f.height - PHI) < 1e-9);
  assert.equal(f.x + f.width / 2, 250);
  assert.equal(f.y + f.height / 2, 50);
  const p = fitGolden({ x: 0, y: 0, width: 100, height: 100 }, "width");
  assert.ok(Math.abs(p.width / p.height - PHI) < 1e-9);
  assert.ok(Object.values(fitGolden({ x: 0, y: 0, width: 0, height: 0 })).every(Number.isFinite));
});

const area = (poly) => Math.abs(poly.reduce((a, p, i) => a + p[0] * poly[(i + 1) % poly.length][1] - poly[(i + 1) % poly.length][0] * p[1], 0) / 2);

test("voronoi: two sites split at the bisector; cells tile the padded frame and each point is closest to its site", () => {
  const two = voronoiCells([[0, 0], [100, 0]], { pad: 50 });
  const xs0 = two[0].map((p) => p[0]);
  assert.ok(Math.abs(Math.max(...xs0) - 50) < 1e-9);
  assert.ok(Math.abs(Math.min(...xs0) + 50) < 1e-9);
  const sites = [[0, 0], [100, 10], [40, 90], [-30, 60], [70, -50]];
  const cs = voronoiCells(sites, { pad: 60 });
  const total = cs.reduce((a, c) => a + area(c), 0);
  const xs = sites.map((s) => s[0]);
  const ys = sites.map((s) => s[1]);
  assert.ok(Math.abs(total - (Math.max(...xs) - Math.min(...xs) + 120) * (Math.max(...ys) - Math.min(...ys) + 120)) < 1e-6);
  cs.forEach((c, i) => assert.ok(c.every(([x, y]) => sites.every((s) => Math.hypot(x - sites[i][0], y - sites[i][1]) <= Math.hypot(x - s[0], y - s[1]) + 1e-6))));
});

test("voronoi: elements are closed lines in one group; duplicates, one site and too many are handled", () => {
  const els = voronoiElements([[0, 0], [100, 0], [50, 80]], { newId: ids() });
  assert.equal(els.length, 3);
  assert.ok(els.every((e) => e.type === "line" && e.points.length >= 4 && e.points[0][0] === 0 && e.points[0][1] === 0));
  assert.ok(els.every((e) => Math.hypot(e.points.at(-1)[0], e.points.at(-1)[1]) < 1e-9));
  assert.equal(new Set(els.map((e) => e.groupIds[0])).size, 1);
  assert.ok(finite(els));
  assert.equal(voronoiElements([[0, 0], [0, 0], [10, 10]], { newId: ids() }).length, 2);
  assert.throws(() => voronoiElements([[0, 0]], { newId: ids() }), GenError);
  assert.throws(() => voronoiElements([[0, 0], [0, 0]], { newId: ids() }), GenError);
  assert.throws(() => voronoiCells(Array.from({ length: 201 }, (_, i) => [i, (i * 3) % 17]), {}), /limit/);
});

test("expression parser: precedence, unary minus, power, functions, constants", () => {
  const ev = (s, x = 0) => parseExpression(s).evaluate(x);
  assert.equal(ev("1+2*3"), 7);
  assert.equal(ev("(1+2)*3"), 9);
  assert.equal(ev("-x^2", 3), -9);
  assert.equal(ev("2^3^2"), 512);
  assert.equal(ev("2^-1"), 0.5);
  assert.equal(ev("2x+1", 4), 9);
  assert.equal(ev("2(3+1)"), 8);
  assert.ok(Math.abs(ev("sin(pi/2)") - 1) < 1e-12);
  assert.equal(ev("max(1, x, 3)", 5), 5);
  assert.equal(ev("min(4,2)"), 2);
  assert.ok(Math.abs(ev("ln(e)") - 1) < 1e-12);
  assert.equal(ev("log(1000)"), 3);
  assert.equal(ev("abs(-4)+floor(1.9)+ceil(1.1)+round(2.5)"), 4 + 1 + 2 + 3);
  assert.equal(ev("sqrt(x)", 16), 4);
  assert.equal(ev("1.5e1"), 15);
  assert.ok(Number.isNaN(ev("sqrt(-1)")));
  assert.equal(ev("1/0"), Infinity);
});

test("expression parser: errors carry a position and nothing is evaluated as code", () => {
  const pos = (s) => { try { parseExpression(s); } catch (e) { assert.equal(e.name, "ExprError"); return e.position; } return null; };
  assert.equal(pos("2+*3"), 3);
  assert.equal(pos("(1+2"), 5);
  assert.equal(pos("1+2)"), 4);
  assert.equal(pos("foo(1)"), 1);
  assert.equal(pos("sin 1"), 5);
  assert.equal(pos("sin(1,2)"), 1);
  assert.equal(pos("1 $ 2"), 3);
  assert.equal(pos(""), 1);
  assert.equal(pos("constructor"), 1);
  assert.ok(pos("process.exit()") > 0);
  assert.ok(pos("(".repeat(150)) > 0);
  assert.throws(() => parseExpression("x".repeat(600)), /too long/);
});

test("integer ticks are thinned to the limit and skip zero", () => {
  assert.deepEqual(integerTicks(-3, 3), [-3, -2, -1, 1, 2, 3]);
  assert.ok(integerTicks(-1000, 1000).length <= 12);
  assert.deepEqual(integerTicks(0.2, 0.8), []);
});

test("plot: axes, ticks and one curve for sin; tan breaks at the poles; bad input throws", () => {
  const sin = plotFunction({ expression: "sin(x)", newId: ids(), measure });
  assert.ok(finite(sin));
  assert.equal(sin.filter((e) => e.type === "line" && e.strokeColor === "#1971c2").length, 1);
  assert.equal(sin.filter((e) => e.type === "arrow").length, 2);
  assert.ok(sin.filter((e) => e.type === "text").length <= 24);
  assert.ok(sin.every((e) => e.roughness === 0));
  assert.equal(new Set(sin.map((e) => e.groupIds[0])).size, 1);
  const tan = plotFunction({ expression: "tan(x)", newId: ids(), measure });
  const pieces = tan.filter((e) => e.type === "line" && e.strokeColor === "#1971c2");
  assert.ok(pieces.length >= 3);
  for (const p of pieces) {
    const ys = p.points.map((q) => q[1]);
    for (let i = 1; i < ys.length; i++) assert.ok(Math.abs(ys[i] - ys[i - 1]) < 400);
  }
  assert.throws(() => plotFunction({ expression: "1/0", newId: ids() }), /Nothing to plot/);
  assert.throws(() => plotFunction({ expression: "x", xFrom: 3, xTo: 1, newId: ids() }), GenError);
  assert.throws(() => plotFunction({ expression: "x+", newId: ids() }), /position/);
  assert.throws(() => plotFunction({ expression: "x", xFrom: NaN, newId: ids() }), GenError);
  const c = plotFunction({ expression: "x^2", xFrom: 0, xTo: 3, center: [500, 500], newId: ids(), measure });
  assert.ok(Math.abs(boundsOf(c).cx - 500) < 1e-6);
});
