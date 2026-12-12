import assert from "node:assert/strict";
import test from "node:test";

import { PAPERS, PAPER_LABELS, SLIDE_MM, paperDims, planPrint, printFields, readPrintChoice } from "../src/model/print-tools.js";
import { EXPORT_DEFAULTS, exportFields, fixedSizeSvg, fixedSizePlan, readChoice, svgSize } from "../src/model/export-tools.js";

const SIZES = ["a0", "a1", "a2", "a3", "a4", "a5", "a6", "letter", "legal", "tabloid", "hd"];
const RAW = { what: "drawing", margin: 10, scale: 100, overlap: 0, orientation: "auto", fit: "fit" };

test("the print dialog offers every paper size, plus frame and custom", () => {
  const field = printFields({}).find((f) => f.key === "paper");
  const offered = field.options.map((o) => o.value);
  for (const k of [...SIZES, "frame", "custom"]) assert.ok(offered.includes(k), k);
  assert.equal(PAPER_LABELS.tabloid, "Tabloid / Ledger");
  assert.equal(PAPER_LABELS.hd, "HD screen");
});

test("every paper size is accepted by the form and reaches paperDims and the page plan", () => {
  for (const k of SIZES) {
    const got = readPrintChoice({ ...RAW, paper: k });
    assert.equal(got.choice?.paper, k, k);
    const [short, long] = paperDims(k);
    assert.deepEqual([short, long], PAPERS[k]);
    assert.ok(short < long, k);
    const plan = planPrint([{ w: 400, h: 200 }], { ...got.choice, orientation: "portrait" });
    assert.deepEqual([plan.pages[0].w, plan.pages[0].h], [short, long], `${k} portrait`);
    const land = planPrint([{ w: 400, h: 200 }], { ...got.choice, orientation: "landscape" });
    assert.deepEqual([land.pages[0].w, land.pages[0].h], [long, short], `${k} landscape`);
  }
});

test("Ledger is Tabloid turned and HD screen is 1920 x 1080 px", () => {
  const land = planPrint([{ w: 400, h: 200 }], { paper: "tabloid", orientation: "landscape" });
  assert.deepEqual([land.pages[0].w, land.pages[0].h], [431.8, 279.4]);
  assert.deepEqual(paperDims("hd").map((n) => Math.round(n / 25.4 * 96)), [1080, 1920]);
});

test("fixedSizePlan: fit inside keeps the ratio, fill covers and crops centred", () => {
  const inside = fixedSizePlan({ w: 200, h: 100 }, { w: 400, h: 400, fit: "inside" });
  assert.deepEqual([inside.w, inside.h, inside.x, inside.y], [400, 200, 0, 100]);
  const fill = fixedSizePlan({ w: 200, h: 100 }, { w: 400, h: 400, fit: "fill" });
  assert.deepEqual([fill.w, fill.h, fill.x, fill.y], [800, 400, -200, 0]);
  assert.equal(fixedSizePlan({ w: 200, h: 100 }, null), null);
  assert.equal(fixedSizePlan({ w: 200, h: 100 }, { w: 0, h: 10 }), null);
});

const SVG = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100"/></svg>';

test("fixedSizeSvg sets the outer size, pads with the background and nests the drawing", () => {
  const out = fixedSizeSvg(SVG, { w: 400, h: 400, fit: "inside" }, "#ffffff");
  assert.deepEqual(svgSize(out), { w: 400, h: 400 });
  assert.match(out, /<rect width="400" height="400" fill="#ffffff"\/>/);
  assert.match(out, /<svg x="0" y="100" width="400" height="200"/);
  assert.ok(!out.includes("<?xml"));
  const fill = fixedSizeSvg(SVG, { w: 400, h: 400, fit: "fill" }, null);
  assert.ok(!fill.includes("fill=\"#"));
  assert.match(fill, /<svg x="-200" y="0" width="800" height="400"/);
});

test("fixedSizeSvg adds a viewBox when the drawing has none, and leaves it alone without a size", () => {
  const out = fixedSizeSvg('<svg width="50" height="20"><g/></svg>', { w: 100, h: 100, fit: "inside" });
  assert.match(out, /viewBox="0 0 50 20"/);
  assert.equal(fixedSizeSvg(SVG, null), SVG);
});

test("the export form has blank fixed size fields and readChoice keeps the old output when blank", () => {
  const fields = exportFields(EXPORT_DEFAULTS);
  assert.equal(fields.find((f) => f.key === "fixedW").value, "");
  assert.deepEqual(fields.find((f) => f.key === "fixedFit").options.map((o) => o.label), ["Fit inside", "Fill"]);
  const base = { padding: 10, scale: 2, format: "png", area: "all" };
  const blank = readChoice({ ...base, fixedW: "", fixedH: "" });
  assert.equal(blank.choice.fixed, undefined);
  const set = readChoice({ ...base, fixedW: "1200", fixedH: "630", fixedFit: "fill" });
  assert.deepEqual(set.choice.fixed, { w: 1200, h: 630, fit: "fill" });
  assert.equal(readChoice({ ...base, fixedW: "1200", fixedH: "" }).error, "Give both a width and a height, or neither");
  assert.match(readChoice({ ...base, fixedW: "99999", fixedH: "10" }).error, /Size must be/);
});

import { baseElement } from "../src/model/embeds.js";
import { runExport } from "../src/packs/options.js";

function exportEnv() {
  const out = { copied: null };
  const S = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="120" height="80"><rect width="100" height="50"/></svg>';
  const env = {
    win: { Blob, navigator: { clipboard: { writeText: async (t) => { out.copied = t; } } } },
    live: () => [baseElement("r1", "rectangle", 10, 10, 100, 50)],
    selectedIds: () => [],
    plexus: () => ({ scene: () => ({ exportSvg: async () => S }) }),
    setAppState() {}, toast() {}, scripted: () => false, settings: () => ({}), host: {},
  };
  return { env, ed: { app: { state: { theme: "light" } }, drawingUid: "drawuid01" }, out, S };
}
const pick = (over = {}) => ({ area: "all", scope: "all", format: "svg", output: "copy", background: "solid", theme: "light", padding: 10, scale: 2, scene: false, ...over });

test("runExport: no fixed size keeps the svg as it was; a fixed size sets W x H", async () => {
  const a = exportEnv();
  await runExport(a.env, a.ed, pick());
  assert.equal(a.out.copied, a.S);
  const b = exportEnv();
  await runExport(b.env, b.ed, pick({ fixed: { w: 300, h: 300, fit: "inside" } }));
  assert.deepEqual(svgSize(b.out.copied), { w: 300, h: 300 });
  assert.match(b.out.copied, /fill="#ffffff"/);
  const c = exportEnv();
  await runExport(c.env, c.ed, pick({ background: "transparent", fixed: { w: 300, h: 300, fit: "fill" } }));
  assert.ok(!/fill="#ffffff"/.test(c.out.copied));
});
