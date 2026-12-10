import assert from "node:assert/strict";
import test from "node:test";

import { isTableBlock, mathAt, mathIn, nestFormula, parseInline, renderBlockSvg, tableCells, wrapRuns } from "../src/model/md-render.js";
import { budget } from "./helpers-bench.js";

const measure = (text) => Array.from(String(text)).length * 8;
const block = (string, children = [], heading = 0) => ({ string, heading, children });
const FORMULA = (w = 40, h = 30) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}px" height="${h}px" viewBox="0 0 4 3" style="vertical-align:0"><defs><path id="G1" d="M0 0"/></defs><use href="#G1"/><use xlink:href="#G1"/><rect fill="url(#G1)"/></svg>`, width: w, height: h });

test("mathAt: $$..$$ and $..$, prices and spaces stay text", () => {
  assert.deepEqual(mathAt("$$x^2$$ y", 0), { tex: "x^2", end: 7, double: true });
  assert.deepEqual(mathAt("a $x$ b", 2), { tex: "x", end: 5, double: false });
  assert.equal(mathAt("$5 and $6", 0), null);
  assert.equal(mathAt("$ x$", 0), null);
  assert.equal(mathAt("$x $", 0), null);
  assert.equal(mathAt("$$$$", 0), null);
  assert.equal(mathAt("$x\ny$", 0), null);
  assert.equal(mathAt("no", 0), null);
});

test("parseInline: formulas only with a math lookup; without one the $ text stays", () => {
  const plain = parseInline("a $$x$$ b");
  assert.equal(plain.map((r) => r.text).join(""), "a $$x$$ b");
  const calls = [];
  const runs = parseInline("a $$x$$ $y$ b", { math: (tex, o) => { calls.push([tex, o]); return tex === "x" ? FORMULA() : null; }, size: 16 });
  assert.deepEqual(calls, [["x", { display: false, size: 16 }], ["y", { display: false, size: 16 }]]);
  const m = runs.find((r) => r.math);
  assert.equal(m.text, "x");
  assert.equal(runs.map((r) => r.text).join(""), "a x $y$ b");
  const display = [];
  parseInline("  $$\\int f$$ ", { math: (tex, o) => { display.push(o.display); return null; } });
  assert.deepEqual(display, [true]);
  const thrower = parseInline("$$x$$", { math: () => { throw new Error("no"); } });
  assert.equal(thrower[0].text, "$$x$$");
});

test("mathIn lists every formula once, with heading sizes and through refs", () => {
  const tree = block("$$a$$", [block("$$a$$ and $$b$$", [], 1), block("((ref000001))")]);
  const got = mathIn(tree, { resolveRef: () => "$$c$$", size: 14 });
  assert.deepEqual(got.map((f) => [f.tex, f.size, f.display]), [["a", 14, true], ["a", 22, false], ["b", 22, false], ["c", 14, false]]);
  assert.deepEqual(mathIn(block("plain")), []);
});

test("wrapRuns keeps a formula whole and never merges it with text", () => {
  const runs = [{ text: "aa ", st: {} }, { text: "x", st: { math: true }, math: FORMULA(50, 10) }, { text: " bb", st: {} }];
  const lines = wrapRuns(runs, { width: 60, measure });
  const segs = lines.flatMap((l) => l.segs);
  const f = segs.find((s) => s.math);
  assert.equal(f.w, 50);
  assert.equal(segs.filter((s) => s.math).length, 1);
  assert.ok(lines.length >= 2);
});

test("renderBlockSvg nests formulas with their own ids and grows the line", () => {
  const math = (tex) => (tex === "x" ? FORMULA(40, 30) : null);
  const out = renderBlockSvg(block("a $$x$$ b $$x$$"), { measure, math });
  assert.equal(out.math, 2);
  assert.match(out.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" xmlns:xlink=/);
  assert.match(out.svg, /<svg x="[\d.]+" y="[\d.]+" width="40" height="30" xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 4 3">/);
  assert.match(out.svg, /id="f1-G1"/);
  assert.match(out.svg, /id="f2-G1"/);
  assert.match(out.svg, /href="#f1-G1"/);
  assert.match(out.svg, /url\(#f2-G1\)/);
  assert.doesNotMatch(out.svg, /vertical-align/);
  const plain = renderBlockSvg(block("a b"), { measure });
  assert.ok(out.height > plain.height);
  assert.doesNotMatch(plain.svg, /xmlns:xlink/);
  assert.equal(nestFormula("not svg", { x: 0, y: 0, w: 1, h: 1, prefix: "p" }), "");
  assert.doesNotMatch(nestFormula('<svg><script>x</script><foreignObject>y</foreignObject></svg>', { x: 0, y: 0, w: 1, h: 1, prefix: "p" }), /script|foreignObject/);
});

test("tables: a {{[[table]]}} block draws a grid of its rows and first-child chains", () => {
  const table = block("{{[[table]]}}", [
    block("Name", [block("Age", [block("City")])]),
    block("Ann", [block("31")]),
  ]);
  assert.equal(isTableBlock(table), true);
  assert.equal(isTableBlock(block("{{table}}")), false);
  assert.deepEqual(tableCells(table).map((r) => r.map((c) => c.string)), [["Name", "Age", "City"], ["Ann", "31"]]);
  const out = renderBlockSvg(block("Top", [table]), { measure, width: 500 });
  const cells = out.svg.match(/<rect [^>]*fill="none" stroke="#dee2e6"\/>/g) ?? [];
  assert.equal(cells.length, 6);
  assert.match(out.svg, /font-weight="bold">Name</);
  assert.match(out.svg, />Ann</);
  assert.doesNotMatch(out.svg, /table/);
  assert.doesNotMatch(out.svg, /NaN|undefined/);
});

test("look options: font, size, padding, thin border, card colour, corners", () => {
  const out = renderBlockSvg(block("x", [], 1), { measure, fontFamily: "Georgia, serif", size: 20, padding: 4, border: "thin", radius: 0, bg: "#abcdef" });
  assert.match(out.svg, /font-family="Georgia, serif" font-size="31"/);
  assert.match(out.svg, /<rect x="0.5" y="0.5" [^>]*rx="0" fill="#abcdef" stroke="#dee2e6"\/>/);
  assert.match(out.svg, /<tspan x="4"/);
  const card = renderBlockSvg(block("x"), { measure, border: "card", bg: "#123456", radius: 16 });
  assert.match(card.svg, /rx="16" fill="#123456"/);
  const none = renderBlockSvg(block("x"), { measure, border: "none", bg: "#123456", radius: 6 });
  assert.match(none.svg, /<rect x="0" y="0" [^>]*rx="6" fill="#123456"\/>/);
  const thinNoBg = renderBlockSvg(block("x"), { measure, border: "thin" });
  assert.match(thinNoBg.svg, /fill="none" stroke=/);
  const odd = renderBlockSvg(block("x"), { measure, size: "big", padding: -3, radius: NaN, fontFamily: "" });
  assert.doesNotMatch(odd.svg, /NaN|undefined/);
});

test("bench: a 30-line block with a table and formulas renders well under budget", () => {
  const kids = Array.from({ length: 28 }, (_, k) => block(`line ${k} $$x_${k}$$ with **bold** and [[link]]`));
  kids.push(block("{{[[table]]}}", [block("a", [block("b")]), block("c", [block("d")])]));
  const tree = block("Root", kids);
  const math = () => FORMULA(30, 18);
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    renderBlockSvg(tree, { measure, math });
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(20), `took ${best} ms`);
});
