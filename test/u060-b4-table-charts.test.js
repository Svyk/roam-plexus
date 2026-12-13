import assert from "node:assert/strict";
import test from "node:test";

import {
  CHART_TYPES, PALETTE, THEMES, chartElements, estimateCount, isTabularText, parseTable, tableTextFromBlock, tableTextFromSelection,
} from "../src/model/chart-tools.js";
import { GenError, MAX_ELEMENTS, boundsOf } from "../src/model/generate-tools.js";
import { tableElements } from "../src/model/paste-tools.js";
import { baseElement } from "../src/model/embeds.js";
import * as generate from "../src/packs/generate.js";

const measure = (t, s) => t.length * s * 0.6;
const ids = () => { let n = 0; return () => `c${n++}`; };
const finite = (els) => els.every((el) => [el.x, el.y, el.width, el.height, ...(el.points ?? []).flat()].every(Number.isFinite));
const build = (text, type, extra = {}) => chartElements({ text, type, newId: ids(), measure, ...extra });
const texts = (els) => els.filter((e) => e.type === "text").map((e) => e.text);
const DATA = "Item,Q1,Q2\nAlpha,10,4\nBeta,30,6\nGamma,20,8";

// ---------- parsing ----------

test("markdown pipe table: header from separator row, alignment colons, outer pipes optional, escaped pipes", () => {
  const t = parseTable("| Item | Q1 | Q2 |\n| --- | ---: | :---: |\n| A\\|B | 1 | 2 |\n| C | 3 | 4 |");
  assert.equal(t.delimiter, "|");
  assert.equal(t.header, true);
  assert.deepEqual(t.labels, ["A|B", "C"]);
  assert.deepEqual(t.series.map((s) => s.name), ["Q1", "Q2"]);
  assert.deepEqual(t.series[1].values, [2, 4]);
  const bare = parseTable("Item | Q1\n--- | ---\nx | 5\ny | 6");
  assert.equal(bare.header, true);
  assert.deepEqual(bare.series[0].values, [5, 6]);
  const noSep = parseTable("| p | 1 |\n| q | 2 |");
  assert.equal(noSep.header, false);
  assert.deepEqual(noSep.labels, ["p", "q"]);
  const forcedNo = parseTable("| a | 1 |\n|---|---|\n| b | 2 |", { header: "no" });
  assert.equal(forcedNo.header, false);
  assert.deepEqual(forcedNo.labels, ["a", "b"]);
});

test("isTabularText: tables pass, prose and single rows do not", () => {
  assert.equal(isTabularText("a\t1\nb\t2"), true);
  assert.equal(isTabularText(DATA), true);
  assert.equal(isTabularText("x;1,5\ny;2,5\nz;3"), true);
  assert.equal(isTabularText("| a | b |\n|---|---|\n| x | 1 |\n| y | 2 |"), true);
  assert.equal(isTabularText("Hello, world. I went there, and back.\nThen, we left, happily."), false);
  assert.equal(isTabularText("In 2020, sales rose 5%"), false);
  assert.equal(isTabularText("Month,A\nJan,1"), false);
  assert.equal(isTabularText(""), false);
  assert.equal(isTabularText(null), false);
  assert.equal(isTabularText("1\n2\n3"), false);
  assert.equal(isTabularText("a,b\nc,d\ne,f"), false);
});

test("tableTextFromBlock: Roam nested table convention, order, markers, nested search", () => {
  const cell = (string, next, order = 0) => ({ string, order, children: next ? [next] : [] });
  const table = {
    string: "{{[[table]]}}",
    children: [
      cell("Beta", cell("30", cell("6")), 1),
      cell("Item", cell("Q1", cell("Q2")), 0),
      cell("Gam\tma", cell("20", cell("8")), 2),
    ],
  };
  assert.equal(tableTextFromBlock(table), "Item\tQ1\tQ2\nBeta\t30\t6\nGam ma\t20\t8");
  const page = { string: "Data", children: [{ string: "intro" }, { string: "{{table}}", children: [cell("a", cell("1")), cell("b", cell("2"))] }] };
  assert.equal(tableTextFromBlock(page), "a\t1\nb\t2");
  const pulled = { ":block/string": "{{[[table]]}}", ":block/children": [{ ":block/string": "x", ":block/children": [{ ":block/string": "9" }] }] };
  assert.equal(tableTextFromBlock(pulled), "x\t9");
  assert.equal(tableTextFromBlock(null), null);
  assert.equal(tableTextFromBlock({ string: "{{[[table]]}}", children: [] }), null);
  const parsed = parseTable(tableTextFromBlock(table));
  assert.equal(parsed.header, true);
  assert.deepEqual(parsed.series[0].values, [30, 20]);
});

test("tableTextFromSelection: reads a pasted grid back, row by row and left to right", () => {
  const n = ids();
  const grid = tableElements({ text: "Item\tQ1\tQ2\nAlpha\t10\t4\nBeta\t30\t6", measure, newId: n });
  const shuffled = [...grid.elements].reverse();
  assert.equal(tableTextFromSelection(shuffled), "Item\tQ1\tQ2\nAlpha\t10\t4\nBeta\t30\t6");
});

test("tableTextFromSelection: loose text in rows, empty boxes, jitter, and refusals", () => {
  const t = (id, x, y, text, h = 20) => ({ ...baseElement(id, "text", x, y, 40, h), text, originalText: text });
  const loose = [t("a", 0, 0, "x"), t("b", 100, 3, "1"), t("c", 0, 40, "y"), t("d", 100, 38, "2")];
  assert.equal(tableTextFromSelection(loose), "x\t1\ny\t2");
  const box = { ...baseElement("r", "rectangle", 200, 0, 40, 20) };
  assert.equal(tableTextFromSelection([...loose, box]), "x\t1\t\ny\t2");
  assert.equal(tableTextFromSelection([t("a", 0, 0, "x"), t("b", 100, 0, "1")]), null);
  assert.equal(tableTextFromSelection([t("a", 0, 0, "x"), t("c", 0, 40, "y")]), null);
  assert.equal(tableTextFromSelection([t("a", 0, 0, "x")]), null);
  assert.equal(tableTextFromSelection([]), null);
  const line = { ...baseElement("l", "line", 0, 0, 10, 10), points: [[0, 0], [10, 10]] };
  assert.equal(tableTextFromSelection([line, t("a", 0, 0, "1")]), null);
  assert.equal(tableTextFromSelection([...loose, { ...t("z", 0, 80, "gone"), isDeleted: true }]), "x\t1\ny\t2");
});

// ---------- new chart types ----------

test("every type builds finite, grouped, roughness 0 elements from the same data", () => {
  assert.deepEqual(CHART_TYPES, ["bars", "stacked-bars", "hbar", "lines", "pie", "donut", "scatter", "radar"]);
  for (const type of CHART_TYPES) {
    const els = build(DATA, type, { title: "T" });
    assert.ok(els.length > 5, type);
    assert.ok(finite(els), type);
    assert.equal(new Set(els.map((e) => e.groupIds[0])).size, 1, type);
    assert.ok(els.every((e) => e.roughness === 0), type);
    assert.ok(texts(els).includes("T"), type);
  }
});

test("stacked-bars: one segment per value, stacks positives up and negatives down from zero", () => {
  const els = build("L,A,B\nx,3,2\ny,-1,4\nz,2,-3", "stacked-bars");
  const segs = els.filter((e) => e.type === "rectangle" && e.width > 14);
  assert.equal(segs.length, 6);
  const zero = els.find((e) => e.type === "line" && e.strokeColor === THEMES.light.ink && e.points[1][1] === 0 && e.points[1][0] > 0);
  assert.ok(zero);
  const col = (i) => segs.filter((s) => Math.abs(s.x - segs.sort((a, b) => a.x - b.x)[0].x - i * (segs[segs.length - 1].x - segs[0].x) / 2) < 1);
  const first = col(0).sort((a, b) => a.y - b.y);
  assert.equal(first.length, 2);
  assert.ok(Math.abs(first[1].y + first[1].height - zero.y) < 1e-6);
  assert.ok(Math.abs(first[0].y + first[0].height - first[1].y) < 1e-6);
  const third = col(2);
  assert.ok(third.some((s) => Math.abs(s.y - zero.y) < 1e-6));
  assert.equal(els.filter((e) => e.type === "text" && ["A", "B"].includes(e.text)).length, 2);
});

test("stacked-bars: the scale covers the stacked totals, not the largest single value", () => {
  const els = build("L,A,B\nx,60,60", "stacked-bars");
  const ticks = els.filter((e) => e.type === "text" && /^\d+$/.test(e.text)).map((e) => Number(e.text));
  assert.ok(Math.max(...ticks) >= 120);
});

test("hbar: categories down the left with long labels, bars grow right from zero, negatives left", () => {
  const els = build("CAPA,Count\nMissing signature on the sanitation record,12\nLabel,-4\nTemperature,7", "hbar", { showValues: true });
  const bars = els.filter((e) => e.type === "rectangle");
  assert.equal(bars.length, 3);
  const zero = els.find((e) => e.type === "line" && e.strokeColor === THEMES.light.ink && e.points[1][0] === 0 && e.points[1][1] > 0);
  assert.ok(zero);
  const [a, b] = bars.sort((p, q) => p.y - q.y);
  assert.ok(Math.abs(a.x - zero.x) < 1e-6 && a.width > 0);
  assert.ok(Math.abs(b.x + b.width - zero.x) < 1e-6);
  const label = els.find((e) => e.type === "text" && e.text.startsWith("Missing"));
  assert.ok(label.x + label.width <= zero.x);
  assert.ok(texts(els).includes("12") && texts(els).includes("-4"));
  const hbarTall = build(Array.from({ length: 30 }, (_, i) => `r${i},${i + 1}`).join("\n"), "hbar");
  assert.ok(boundsOf(hbarTall).height > boundsOf(hbarTall).width);
});

test("pie: closed smooth wedges, percent labels, legend with value and percent, ignores non-positive", () => {
  const els = build("L,V\nA,50\nB,30\nC,18\nD,2\nE,0\nF,-5\nG,", "pie");
  const wedges = els.filter((e) => e.type === "line" && e.backgroundColor !== "transparent" && PALETTE.includes(e.backgroundColor));
  assert.equal(wedges.length, 4);
  for (const w of wedges) {
    assert.equal(w.fillStyle, "solid");
    assert.deepEqual(w.points[0], [0, 0]);
    assert.ok(Math.hypot(...w.points.at(-1)) < 1e-9);
  }
  const big = wedges.find((w) => w.points.length > 30);
  assert.ok(big, "a half-circle wedge has at least 30 arc points (6° steps)");
  const t = texts(els);
  assert.ok(t.includes("50%") && t.includes("30%") && t.includes("18%") && t.includes("2%"));
  assert.ok(t.includes("A: 50 (50%)"));
  assert.ok(!t.some((s) => s.startsWith("E:") || s.startsWith("F:")));
  const small = els.find((e) => e.type === "text" && e.text === "2%");
  assert.equal(small.strokeColor, THEMES.light.muted);
  const inside = els.find((e) => e.type === "text" && e.text === "50%");
  assert.equal(inside.strokeColor, "#ffffff");
  assert.throws(() => build("L,V\nA,0\nB,-1", "pie"), (e) => e instanceof GenError && /positive/.test(e.message));
  const one = build("L,V\nA,5", "pie");
  assert.equal(one.filter((e) => e.type === "ellipse").length, 1);
  assert.ok(texts(one).includes("100%"));
});

test("pie: uses only the first series; showValues puts the value on the slice", () => {
  const els = build(DATA, "pie", { showValues: true });
  const t = texts(els);
  assert.ok(t.includes("30 (50%)"));
  assert.ok(!t.some((s) => s.includes("Q2")));
});

test("donut: wedges, a hole in the background colour, the total in the middle", () => {
  const els = build(DATA, "donut");
  const hole = els.find((e) => e.type === "ellipse");
  assert.equal(hole.backgroundColor, THEMES.light.bg);
  assert.ok(texts(els).includes("60") && texts(els).includes("Total"));
  const holeLast = els.indexOf(hole) > els.findIndex((e) => e.type === "line");
  assert.ok(holeLast);
  const dark = build(DATA, "donut", { theme: "dark" });
  assert.equal(dark.find((e) => e.type === "ellipse").backgroundColor, "#121212");
});

test("scatter: numeric first column is X, a dot per value, both axes gridded, legend for 2+ series", () => {
  const els = build("Temp,Count,Other\n10,1,5\n20,4,\n35,9,7", "scatter");
  const dots = els.filter((e) => e.type === "ellipse");
  assert.equal(dots.length, 5);
  assert.ok(texts(els).includes("Temp"));
  assert.equal(els.filter((e) => e.type === "text" && ["Count", "Other"].includes(e.text)).length, 2);
  const blue = dots.filter((d) => d.backgroundColor === PALETTE[0]).sort((a, b) => a.x - b.x);
  assert.equal(blue.length, 3);
  const gap1 = blue[1].x - blue[0].x;
  const gap2 = blue[2].x - blue[1].x;
  assert.ok(Math.abs(gap2 / gap1 - 1.5) < 1e-6, "x positions follow the numeric first column");
  const idx = build("L,V\na,3\nb,1\nc,2", "scatter");
  assert.ok(texts(idx).includes("Row"));
  const d = idx.filter((e) => e.type === "ellipse").sort((a, b) => a.x - b.x);
  assert.ok(Math.abs((d[1].x - d[0].x) - (d[2].x - d[1].x)) < 1e-6);
});

// ---------- options ----------

test("showValues: labels above bars and below negative bars, above line points", () => {
  const bars = build("L,A\nx,5\ny,-3", "bars", { showValues: true });
  const five = bars.find((e) => e.type === "text" && e.text === "5" && e.fontSize === 12);
  const neg = bars.find((e) => e.type === "text" && e.text === "-3" && e.fontSize === 12);
  const rects = bars.filter((e) => e.type === "rectangle").sort((a, b) => a.x - b.x);
  assert.ok(five.y + five.height <= rects[0].y);
  assert.ok(neg.y >= rects[1].y + rects[1].height);
  assert.equal(build("L,A\nx,5\ny,-3", "bars").filter((e) => e.type === "text" && e.fontSize === 12).length, 0);
  const lines = build("L,A\nx,1.23456\ny,2000.4", "lines", { showValues: true });
  assert.ok(texts(lines).includes("1.235") && texts(lines).includes("2000"));
  const stacked = build("L,A,B\nx,2,3", "stacked-bars", { showValues: true });
  assert.ok(texts(stacked).includes("5"));
});

test("sort: desc and asc by the first series, every series follows, nulls last; scatter ignores it", () => {
  const els = build("L,A,B\nx,2,20\ny,9,90\nz,,0\nw,5,50", "bars", { sort: "desc" });
  const cats = els.filter((e) => e.type === "text" && ["x", "y", "z", "w"].includes(e.text)).sort((a, b) => a.x - b.x).map((e) => e.text);
  assert.deepEqual(cats, ["y", "w", "x", "z"]);
  const blue = els.filter((e) => e.type === "rectangle" && e.backgroundColor === PALETTE[0] && e.width > 14).sort((a, b) => a.x - b.x);
  assert.ok(blue[0].height > blue[1].height && blue[1].height > blue[2].height);
  const orange = els.filter((e) => e.type === "rectangle" && e.backgroundColor === PALETTE[1] && e.width > 14).sort((a, b) => a.x - b.x);
  assert.ok(orange[0].height > orange[1].height);
  const asc = build("L,A\nx,2\ny,9\nw,5", "hbar", { sort: "asc" });
  const rows = asc.filter((e) => e.type === "text" && ["x", "y", "w"].includes(e.text)).sort((a, b) => a.y - b.y).map((e) => e.text);
  assert.deepEqual(rows, ["x", "w", "y"]);
  const none = build("L,A\nx,2\ny,9", "bars", { sort: "bogus" });
  assert.deepEqual(none.filter((e) => ["x", "y"].includes(e.text)).sort((a, b) => a.x - b.x).map((e) => e.text), ["x", "y"]);
  const sc = build("X,V\n3,1\n1,2\n2,3", "scatter", { sort: "desc" });
  assert.ok(finite(sc));
});

test("dark theme: light ink, muted labels and dark grid; light keeps the old colours", () => {
  const dark = build(DATA, "bars", { theme: "dark", title: "D" });
  const title = dark.find((e) => e.text === "D");
  assert.equal(title.strokeColor, "#e9ecef");
  assert.ok(dark.some((e) => e.type === "line" && e.strokeColor === "#343a40"));
  assert.ok(dark.some((e) => e.type === "text" && e.strokeColor === "#adb5bd"));
  assert.ok(!dark.some((e) => e.strokeColor === "#1e1e1e"));
  const light = build(DATA, "bars", { title: "L" });
  assert.equal(light.find((e) => e.text === "L").strokeColor, "#1e1e1e");
  assert.ok(light.some((e) => e.type === "line" && e.strokeColor === "#e9ecef"));
  for (const type of CHART_TYPES) assert.ok(!build(DATA, type, { theme: "dark" }).some((e) => e.strokeColor === "#1e1e1e"), type);
});

test("element budget: the estimate bounds the real count and huge tables fail with GenError", () => {
  for (const type of CHART_TYPES) {
    for (const sv of [false, true]) {
      const els = build(DATA, type, { showValues: sv });
      assert.ok(els.length <= estimateCount(type, 3, 2, sv), `${type} ${sv}`);
    }
  }
  const rows = Array.from({ length: 399 }, (_, i) => `r${i},${i + 1},${i},${i},${i},${i},${i}`).join("\n");
  for (const type of ["bars", "stacked-bars", "hbar", "lines", "scatter"]) {
    assert.throws(() => build(`L,a,b,c,d,e,f\n${rows}`, type, { showValues: true }), (e) => e instanceof GenError && /limit/.test(e.message), type);
  }
  const big = Array.from({ length: 300 }, (_, i) => `r${i},${i + 1}`).join("\n");
  const pie = build(big, "pie");
  assert.ok(pie.length <= MAX_ELEMENTS);
});

test("edge cases: zeros, single series, single row, empty input, unknown type", () => {
  assert.ok(finite(build("L,A\nx,0\ny,0", "bars")));
  assert.ok(finite(build("L,A\nx,0\ny,0", "hbar")));
  assert.ok(finite(build("L,A\nx,0\ny,0", "stacked-bars")));
  assert.ok(finite(build("L,A\nx,4", "scatter")));
  assert.ok(finite(build("5\n5\n5", "scatter")));
  assert.throws(() => build("", "pie"), GenError);
  assert.throws(() => build("a,b\nc,d", "donut"), /No numbers/);
  assert.throws(() => build(DATA, "area"), GenError);
});

// ---------- commands ----------

function setup({ selection = [], form = null, clip = "", scripted = false, theme } = {}) {
  const toasts = [];
  const inserts = [];
  const forms = [];
  let n = 0;
  const app = theme ? { state: { theme } } : {};
  const env = {
    need: () => ({ app, drawingUid: "uid000001" }),
    selected: () => selection,
    toast: (m) => toasts.push(m),
    insert: (ed, label, elements, opts) => { inserts.push({ label, elements, opts }); return true; },
    form: async (spec) => { forms.push(spec); return typeof form === "function" ? form(spec) : form; },
    measure,
    newId: () => `g${n++}`,
    center: () => ({ x: 100, y: 50 }),
    scripted: () => scripted,
  };
  const rows = generate.commands(env, { readClipboard: async () => clip });
  return { env, toasts, inserts, forms, row: (id) => rows.find((r) => r.id === id) };
}
const defaults = (spec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.value]));

test("chart form: eight types, order, value labels, defaults", async () => {
  const s = setup({ form: null });
  await s.row("chart").run({});
  const f = Object.fromEntries(s.forms[0].fields.map((x) => [x.key, x]));
  assert.deepEqual(f.type.options.map((o) => o.value), CHART_TYPES);
  assert.deepEqual(f.type.options.map((o) => o.label), ["Bars", "Stacked bars", "Horizontal bars", "Lines", "Pie", "Donut", "Scatter", "Radar"]);
  assert.deepEqual(f.sort.options.map((o) => [o.value, o.label]), [["none", "As pasted"], ["desc", "High to low"], ["asc", "Low to high"]]);
  assert.equal(f.showValues.type, "checkbox");
  assert.equal(f.showValues.value, false);
  assert.equal(f.showValues.label, "Show value labels");
  assert.equal(f.sort.label, "Order");
});

test("chart: a table on the clipboard prefills the data; prose keeps the default; scripted runs skip the clipboard", async () => {
  const tab = setup({ clip: "| a | b |\n|---|---|\n| x | 1 |\n| y | 2 |\n", form: defaults });
  await tab.row("chart").run({});
  assert.equal(defaults(tab.forms[0]).data, "| a | b |\n|---|---|\n| x | 1 |\n| y | 2 |");
  assert.equal(tab.inserts.length, 1);
  const prose = setup({ clip: "Remember to buy milk, eggs, and bread.\nAlso call Sam.", form: null });
  await prose.row("chart").run({});
  assert.match(defaults(prose.forms[0]).data, /Month,North,South|\| a \| b \|/);
  assert.doesNotMatch(defaults(prose.forms[0]).data, /milk/);
  const scripted = setup({ clip: "p\t1\nq\t2", scripted: true, form: null });
  await scripted.row("chart").run({});
  assert.notEqual(defaults(scripted.forms[0]).data, "p\t1\nq\t2");
});

test("chart: every type inserts once; dark canvas gives the dark palette; options pass through", async () => {
  for (const type of CHART_TYPES) {
    const s = setup({ form: (spec) => ({ ...defaults(spec), data: DATA, type, showValues: true, sort: "desc" }) });
    await s.row("chart").run({});
    assert.equal(s.inserts.length, 1, type);
    assert.equal(s.toasts.length, 0, type);
    assert.ok(finite(s.inserts[0].elements));
  }
  const dark = setup({ theme: "dark", form: (spec) => ({ ...defaults(spec), data: DATA, title: "Night" }) });
  await dark.row("chart").run({});
  assert.equal(dark.inserts[0].elements.find((e) => e.text === "Night").strokeColor, "#e9ecef");
  const bad = setup({ form: (spec) => ({ ...defaults(spec), data: "L,V\nA,-1", type: "pie" }) });
  await bad.row("chart").run({});
  assert.equal(bad.inserts.length, 0);
  assert.match(bad.toasts[0], /positive/);
});

test("chart-selection: row shape, refusal toast, prefilled form, one insert beside the grid", async () => {
  const row = setup().row("chart-selection");
  assert.equal(row.label, "Chart from selection…");
  assert.deepEqual(row.when, { min: 2 });
  assert.equal(row.hint, "Turns a selected grid of boxes or text into a native chart");
  const none = setup({ selection: [{ ...baseElement("a", "rectangle", 0, 0, 10, 10) }, { ...baseElement("b", "rectangle", 20, 0, 10, 10) }], form: () => assert.fail("no form") });
  await none.row("chart-selection").run({});
  assert.deepEqual(none.toasts, ["Select a table grid with numbers first"]);
  const grid = tableElements({ text: "Item\tQ1\nAlpha\t10\nBeta\t30", measure, newId: ids() });
  const s = setup({ selection: grid.elements, form: (spec) => ({ ...defaults(spec), type: "hbar" }) });
  await s.row("chart-selection").run({});
  assert.equal(defaults(s.forms[0]).data, "Item\tQ1\nAlpha\t10\nBeta\t30");
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Chart from selection");
  const g = boundsOf(grid.elements);
  const c = boundsOf(s.inserts[0].elements);
  assert.ok(Math.abs(c.minX - (g.maxX + 80)) < 1e-6);
  assert.ok(Math.abs(c.cy - g.cy) < 1e-6);
  const cancel = setup({ selection: grid.elements, form: null });
  await cancel.row("chart-selection").run({});
  assert.equal(cancel.inserts.length, 0);
});
