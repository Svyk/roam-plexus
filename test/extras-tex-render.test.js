import assert from "node:assert/strict";
import test from "node:test";

import { TEX_PACKAGES, createTexRenderer, finishSvg, makeInert } from "../extras/src/tex-render.js";

const r = createTexRenderer();
const ok = (tex, o) => { const svg = r.render(tex, o); assert.match(svg, /^<svg[^>]*width="[\d.]+" height="[\d.]+"/); return svg; };

const SAMPLES = {
  action: "\\toggle{a}{b}\\endtoggle",
  bbox: "\\bbox[red]{x}",
  bussproofs: "\\begin{prooftree}\\AxiomC{$A$}\\AxiomC{$B$}\\BinaryInfC{$C$}\\end{prooftree}",
  cases: "\\begin{numcases}{f(x)=}1 & x>0\\\\ 0 & otherwise\\end{numcases}",
  colortbl: "\\begin{array}{c}\\cellcolor{red}x\\end{array}",
  configmacros: "x^2",
  empheq: "\\begin{empheq}[left=\\empheqlbrace]{align}a&=b\\\\c&=d\\end{empheq}",
  html: "\\cssId{one}{x}\\class{two}{y}",
  noerrors: "x",
  noundefined: "\\undefinedmacro",
  setoptions: "x",
  tagformat: "\\sqrt{x}",
  textcomp: "\\textcopyright",
  unicode: "\\unicode{x41}",
  verb: "\\verb|a_b|",
  color: "\\color{red}x",
  mhchem: "\\ce{H2O}",
  physics: "\\dv{f}{x}",
};

test("every package in the list renders a sample", () => {
  for (const name of ["action", "bbox", "bussproofs", "cases", "colortbl", "configmacros", "empheq", "html", "noerrors", "noundefined", "setoptions", "tagformat", "textcomp", "unicode", "verb"]) {
    assert.ok(TEX_PACKAGES.includes(name), `${name} is in the package list`);
  }
  for (const bad of ["colorv2", "autoload", "require"]) assert.ok(!TEX_PACKAGES.includes(bad), `${bad} loads code at run time`);
  for (const name of TEX_PACKAGES) {
    const sample = SAMPLES[name];
    if (!sample) continue;
    assert.doesNotThrow(() => ok(sample), name);
  }
});

test("a bussproofs proof draws a rule", () => {
  const svg = ok(SAMPLES.bussproofs);
  assert.ok(svg.length > 2000);
});

test("setoptions can set a package option inside a formula", () => {
  assert.doesNotThrow(() => ok("\\setOptions[noundefined]{color=blue} \\undefinedmacro"));
});

test("a preamble defines macros for the formula", () => {
  const pre = "\\newcommand{\\R}{\\mathbb{R}}\n\\DeclareMathOperator{\\tr}{tr} % trace\n\\def\\half{\\frac12}";
  const plain = ok("x \\in \\mathbb{R}");
  const withPre = ok("x \\in \\R", { preamble: pre });
  assert.equal(withPre, plain, "\\R draws the same as \\mathbb{R}");
  ok("\\tr A + \\half", { preamble: pre });
  ok("x \\in \\R", { preamble: pre });
});

test("macros of one preamble do not leak into a render without it", () => {
  const withPre = ok("\\Rr", { preamble: "\\newcommand{\\Rr}{\\mathbb{R}}" });
  const without = ok("\\Rr");
  assert.notEqual(without, withPre, "the macro is gone");
  assert.match(without, /#?ff0000|red/i, "an undefined macro shows as red text (noundefined)");
});

test("a formula error stays a formula error, with or without a good preamble", () => {
  assert.throws(() => r.render("\\frac{a"), (e) => e.code === "TEX_ERROR" && /brace/i.test(e.message));
  assert.throws(() => r.render("\\frac{a", { preamble: "\\newcommand{\\R}{\\mathbb{R}}" }), (e) => e.code === "TEX_ERROR" && !/preamble/i.test(e.message));
  assert.throws(() => r.render("  "), (e) => e.code === "TEX_ERROR" && /Type a formula/.test(e.message));
});

test("a broken preamble is reported as the preamble, not as the formula", () => {
  assert.throws(() => r.render("x", { preamble: "\\newcommand{\\R}{\\mathbb{R}" }), (e) => e.code === "PREAMBLE_ERROR" && /^The LaTeX preamble has an error: /.test(e.message));
  assert.throws(() => r.render("\\frac{a", { preamble: "\\newcommand{\\R}{\\mathbb{R}" }), (e) => e.code === "PREAMBLE_ERROR");
  assert.throws(() => r.render("x", { preamble: "x".repeat(20001) }), (e) => e.code === "PREAMBLE_ERROR" && /too long/.test(e.message));
  assert.doesNotThrow(() => ok("x"), "the renderer still works after");
});

test("a tagged equation says it cannot be drawn instead of failing on a size", () => {
  assert.throws(() => r.render("x \\tag{1}"), (e) => e.code === "TEX_ERROR" && /tag/i.test(e.message));
});

test("an empty or whitespace preamble is no preamble", () => {
  assert.equal(ok("x^2", { preamble: "  \n " }), ok("x^2"));
  assert.equal(ok("x^2", { preamble: false }), ok("x^2"));
});

test("html: \\href, \\style, \\class and \\cssId come out as inert SVG", () => {
  const svg = ok("\\href{javascript:alert(1)}{x}\\style{color:red;background:url(http://evil.example/x);position:fixed}{y}\\class{a}{b}\\cssId{i}{c}");
  assert.doesNotMatch(svg, /<a[\s>]/i);
  assert.doesNotMatch(svg, /href/i);
  assert.doesNotMatch(svg, /javascript:/i);
  assert.doesNotMatch(svg, /url\(/i);
  assert.doesNotMatch(svg, /position/i);
  assert.doesNotMatch(svg, /<script|<style|foreignObject|\son[a-z]+=/i);
  assert.match(svg, /style="color: red"/, "plain paint survives");
});

test("makeInert drops scripts, links, handlers, external loads and unsafe style", () => {
  const dirty = '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>alert(1)</script><style>*{}</style><foreignObject><div/></foreignObject><a xlink:href="javascript:1" href=\'https://e/\'><g onclick="y()" style="fill: #fff; background-image: url(//e/x); color: expression(1)"><use href="#a"/><image href="https://e/i.png"/></g></a></svg>';
  const out = makeInert(dirty);
  assert.doesNotMatch(out, /script|style>|foreignObject|<a[\s>]|href|onload|onclick|url\(|expression|<use|<image/i);
  assert.match(out, /style="fill: #fff"/);
  assert.equal(makeInert('<svg><g style="color: red;"></g></svg>'), '<svg><g style="color: red"></g></svg>');
});

test("finishSvg still produces a sized, coloured, inert svg", () => {
  const out = finishSvg('<svg width="4ex" height="2ex"><a href="javascript:1"><g fill="currentColor"/></a></svg>', { color: "#e03131", fontSize: 20 });
  assert.match(out, /width="40" height="20"/);
  assert.doesNotMatch(out, /href|<a/);
  assert.match(out, /fill="#e03131"/);
});
