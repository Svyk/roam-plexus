import assert from "node:assert/strict";
import test from "node:test";

import { PALETTE, chartElements, detectDelimiter, niceScale, parseTable, toNumber } from "../src/model/chart-tools.js";
import { GenError, boundsOf } from "../src/model/generate-tools.js";

const measure = (t, s) => t.length * s * 0.6;
const ids = () => { let n = 0; return () => `c${n++}`; };
const finite = (els) => els.every((el) => [el.x, el.y, el.width, el.height, ...(el.points ?? []).flat()].every(Number.isFinite));
const build = (text, type, extra = {}) => chartElements({ text, type, newId: ids(), measure, ...extra });

test("numbers: plain, thousands, decimal comma, percent, currency, junk", () => {
  assert.equal(toNumber("12"), 12);
  assert.equal(toNumber(" -3.5 "), -3.5);
  assert.equal(toNumber("1,234"), 1234);
  assert.equal(toNumber("1,5"), 1.5);
  assert.equal(toNumber("12%"), 12);
  assert.equal(toNumber("$7"), 7);
  assert.equal(toNumber("1e3"), 1000);
  assert.equal(toNumber(""), null);
  assert.equal(toNumber("n/a"), null);
  assert.equal(toNumber("0x10"), null);
  assert.equal(toNumber("Infinity"), null);
});

test("delimiter: tab, comma and semicolon; ties prefer tab then comma; none for one column", () => {
  assert.equal(detectDelimiter(["a\t1\t2", "b\t3\t4"]), "\t");
  assert.equal(detectDelimiter(["a,1,2", "b,3,4"]), ",");
  assert.equal(detectDelimiter(["a;1,5;2,5", "b;3,5;4"]), ";");
  assert.equal(detectDelimiter(["a\t1,5", "b\t2,5"]), "\t");
  assert.equal(detectDelimiter(["a,1;2", "b,3;4"]), ",");
  assert.equal(detectDelimiter(["1", "2", "3"]), null);
});

test("table: header detected, first column labels, each numeric column a series, missing cells null", () => {
  const t = parseTable("Month,A,B,Note\nJan,1,2,x\nFeb,,4,y\nMar,5,n/a,z");
  assert.equal(t.header, true);
  assert.deepEqual(t.labels, ["Jan", "Feb", "Mar"]);
  assert.deepEqual(t.series.map((s) => s.name), ["A", "B"]);
  assert.deepEqual(t.series[0].values, [1, null, 5]);
  assert.deepEqual(t.series[1].values, [2, 4, null]);
});

test("table: no header, tab separated, quoted decimals, one column, blank lines", () => {
  const a = parseTable("p\t1\nq\t2\n\n");
  assert.equal(a.header, false);
  assert.deepEqual(a.labels, ["p", "q"]);
  assert.equal(a.series[0].name, "Series 1");
  const b = parseTable('Name,Value\nA,"1,5"\nB,"2,5"');
  assert.deepEqual(b.series[0].values, [1.5, 2.5]);
  const c = parseTable("3\n4\n5");
  assert.deepEqual(c.labels, ["1", "2", "3"]);
  assert.deepEqual(c.series[0].values, [3, 4, 5]);
  const d = parseTable("Value\n3\n4");
  assert.equal(d.header, true);
  assert.equal(d.series[0].name, "Value");
});

test("table errors", () => {
  assert.throws(() => parseTable(""), GenError);
  assert.throws(() => parseTable("  \n \n"), GenError);
  assert.throws(() => parseTable("a,b\nc,d"), /No numbers/);
  assert.throws(() => parseTable("a,1\n".repeat(401)), /rows/);
});

test("niceScale: round steps, includes the range, handles equal and negative values", () => {
  const s = niceScale(0, 97);
  assert.equal(s.min, 0);
  assert.equal(s.max, 100);
  assert.ok(s.ticks.length >= 4 && s.ticks.length <= 8);
  const n = niceScale(-3, 8);
  assert.ok(n.min <= -3 && n.max >= 8);
  assert.ok(n.ticks.includes(0));
  const same = niceScale(5, 5);
  assert.ok(same.max > same.min);
  const frac = niceScale(0, 0.3);
  assert.deepEqual(frac.ticks.map((v) => String(v)).filter((v) => v.length > 6), []);
});

test("bars: grouped bars per label and series, colours from the palette, legend only for 2+ series", () => {
  const two = build("L,A,B\nx,1,2\ny,3,4\nz,5,6", "bars");
  const bars = two.filter((e) => e.type === "rectangle" && e.width > 14 && e.strokeColor !== "#1e1e1e");
  assert.ok(finite(two));
  assert.equal(two.filter((e) => e.type === "rectangle").length, 6 + 2);
  assert.ok(bars.length >= 6);
  assert.equal(two.filter((e) => e.type === "text" && ["A", "B"].includes(e.text)).length, 2);
  assert.equal(new Set(two.map((e) => e.groupIds[0])).size, 1);
  assert.ok(two.every((e) => e.roughness === 0));
  const colours = new Set(two.filter((e) => e.type === "rectangle").map((e) => e.backgroundColor));
  assert.deepEqual([...colours].sort(), [PALETTE[0], PALETTE[1]].sort());
  const one = build("p,1\nq,2", "bars");
  assert.equal(one.filter((e) => e.type === "rectangle").length, 2);
});

test("bars: negative values hang below the zero line; missing cells make no bar", () => {
  const els = build("L,A\nx,5\ny,-5\nz,", "bars");
  const rects = els.filter((e) => e.type === "rectangle");
  assert.equal(rects.length, 2);
  const zero = els.find((e) => e.type === "line" && e.strokeColor === "#1e1e1e" && e.points.length === 2 && e.points[1][1] === 0 && e.points[1][0] > 0);
  assert.ok(zero);
  const [up, down] = rects.sort((a, b) => a.x - b.x);
  assert.ok(Math.abs(up.y + up.height - zero.y) < 1e-6);
  assert.ok(Math.abs(down.y - zero.y) < 1e-6);
});

test("lines: one polyline per series, a dot per value, broken at missing values", () => {
  const els = build("L,A,B\n1,1,5\n2,2,\n3,3,7\n4,2,8", "lines");
  const colour = (c) => els.filter((e) => e.type === "line" && e.strokeColor === c && e.strokeWidth === 2);
  assert.equal(colour(PALETTE[0]).length, 1);
  assert.equal(colour(PALETTE[1]).length, 1);
  assert.equal(els.filter((e) => e.type === "ellipse").length, 7);
  assert.ok(finite(els));
});

test("radar: rings, spokes, closed polygon per series, needs three rows", () => {
  const els = build("L,A,B\np,1,2\nq,2,3\nr,3,1\ns,4,4", "radar", { title: "Skills" });
  const polys = els.filter((e) => e.type === "line" && (e.strokeColor === PALETTE[0] || e.strokeColor === PALETTE[1]));
  assert.equal(polys.length, 2);
  assert.ok(polys.every((p) => p.points.length === 5 && Math.hypot(...p.points.at(-1)) < 1e-9));
  assert.ok(els.some((e) => e.type === "text" && e.text === "Skills"));
  assert.ok(finite(els));
  assert.throws(() => build("L,A\np,1\nq,2", "radar"), /three/);
  const neg = build("L,A\np,-3\nq,2\nr,3", "radar");
  assert.ok(finite(neg));
});

test("title, centring, unknown type and element cap", () => {
  const els = build("L,A\nx,1\ny,2", "bars", { title: "Sales", center: [300, -40] });
  assert.ok(els.some((e) => e.text === "Sales"));
  const b = boundsOf(els);
  assert.ok(Math.abs(b.cx - 300) < 1e-6 && Math.abs(b.cy + 40) < 1e-6);
  assert.throws(() => build("L,A\nx,1", "bubble"), GenError);
  const rows = Array.from({ length: 399 }, (_, i) => `r${i},${i},${i},${i},${i},${i},${i}`).join("\n");
  assert.throws(() => build(`L,a,b,c,d,e,f\n${rows}`, "bars"), /limit/);
});
