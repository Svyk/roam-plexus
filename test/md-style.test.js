import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_LOOK, MD_CSS_MAX, MD_FONTS, embedRefOf, fontCss, hexOrBlank, lookOf, readDefaults, readLook, renderOpts, sameLook,
  sanitizeCss, styleOfLook, swapMemo, writeDefaults,
} from "../src/model/md-style.js";
import { MD_FONT, renderBlockSvg } from "../src/model/md-render.js";

test("readLook fills defaults, clamps numbers, keeps only hex colours and known keys", () => {
  assert.deepEqual(readLook(null), { ...DEFAULT_LOOK });
  assert.deepEqual(readLook(undefined), { ...DEFAULT_LOOK });
  const got = readLook({ font: "hand", size: 200, color: "#ABC", background: "red", border: "thin", padding: -5, radius: 99.6, css: "text{}", extra: 1 });
  assert.deepEqual(got, { font: "hand", size: 48, color: "#abc", background: "", border: "thin", padding: 0, radius: 32, css: "text{}" });
  assert.deepEqual(readLook({ font: "comic", size: "x", border: "dotted", padding: "", radius: null }), { ...DEFAULT_LOOK });
  const input = { size: 3, color: " #112233 " };
  const copy = JSON.stringify(input);
  assert.equal(readLook(input).color, "#112233");
  assert.equal(JSON.stringify(input), copy);
  for (const v of Object.values(readLook({ size: Infinity, padding: NaN, radius: "12" }))) if (typeof v === "number") assert.ok(Number.isFinite(v));
});

test("lookOf reads 0.37/0.38 style words and new looks; styleOfLook goes back", () => {
  assert.equal(lookOf({ style: "card" }).border, "card");
  assert.equal(lookOf({ style: "plain" }).border, "none");
  assert.equal(lookOf({}).border, "none");
  assert.equal(lookOf({ style: "card", look: { border: "thin", font: "serif" } }).border, "thin");
  assert.equal(styleOfLook({ border: "card" }), "card");
  assert.equal(styleOfLook({ border: "thin" }), "plain");
  assert.equal(sameLook({ size: 14 }, {}), true);
  assert.equal(sameLook({ size: 15 }, {}), false);
});

test("sanitizeCss removes url(, @import, expression and tricks around them", () => {
  assert.equal(sanitizeCss("text { fill: red }"), "text { fill: red }");
  for (const bad of [
    "rect { fill: url(#x) }", "@import 'a.css';", "x { width: expression(alert(1)) }", "a{b:u/**/rl(x)}", "a{b:u\\72l(x)}",
    "a{b:uurl(rl(x)}", "a{b: image-set('x' 1x)}", "a{-moz-binding: x}", "a{b: javascript:x}", "@IMPORT 'x'", "a{b:URL (x)}",
  ]) {
    const out = sanitizeCss(bad);
    assert.doesNotMatch(out, /url\s*\(|@import|expression\s*\(|image-set|-moz-binding|javascript:/i, `${bad} -> ${out}`);
  }
  assert.equal(sanitizeCss(null), "");
  assert.equal(sanitizeCss("a".repeat(MD_CSS_MAX * 3)).length, MD_CSS_MAX);
  assert.doesNotMatch(sanitizeCss("a\u0001b"), /\u0001/);
});

test("the CSS box lands escaped inside the picture only", () => {
  const out = renderBlockSvg({ string: "x", children: [] }, { css: "text { fill: red } a > b {} rect{fill:url(#k)}" });
  assert.match(out.svg, /<style>text \{ fill: red \} a &gt; b \{\} rect\{fill:#k\)\}<\/style>/);
  assert.doesNotMatch(out.svg, /url\(/);
  assert.doesNotMatch(renderBlockSvg({ string: "x" }, { css: "  " }).svg, /<style>/);
});

test("renderOpts maps a look to renderer options; the default look draws exactly what 0.38 drew", () => {
  const o = renderOpts({ font: "code", size: 16, color: "#ff0000", background: "#00ff00", border: "thin", padding: 8, radius: 4, css: "x{}" });
  assert.equal(o.fontFamily, fontCss("code"));
  assert.deepEqual([o.size, o.text, o.bg, o.border, o.padding, o.radius, o.css, o.style], [16, "#ff0000", "#00ff00", "thin", 8, 4, "x{}", "plain"]);
  assert.equal(renderOpts({}).text, undefined);
  assert.equal(fontCss("nope"), MD_FONT);
  const measure = (t) => String(t).length * 8;
  const tree = { string: "**Head** text", heading: 1, children: [{ string: "kid `c` [[P]]", children: [] }] };
  assert.equal(renderBlockSvg(tree, { measure, ...renderOpts(DEFAULT_LOOK) }).svg, renderBlockSvg(tree, { measure }).svg);
  assert.equal(renderBlockSvg(tree, { measure, ...renderOpts({ border: "card" }) }).svg, renderBlockSvg(tree, { measure, style: "card" }).svg);
  for (const f of MD_FONTS) assert.doesNotMatch(f.css, /Excalifont|Virgil|Nunito|Lilita/);
});

test("readDefaults and writeDefaults round-trip; bad input gives null", () => {
  const stored = writeDefaults({ width: 5000, look: { border: "card", size: 18, css: "@import x; t{}" } });
  const back = readDefaults(stored);
  assert.equal(back.width, 1200);
  assert.equal(back.look.border, "card");
  assert.equal(back.look.size, 18);
  assert.doesNotMatch(back.look.css, /@import/);
  for (const bad of ["", "{}", "{bad", "[]", "null", null, 5]) assert.equal(readDefaults(bad), null);
  assert.equal(readDefaults({ width: 300 }).width, 300);
});

test("embedRefOf, swapMemo and hexOrBlank", () => {
  assert.equal(embedRefOf({ uid: "abc", page: false }), "((abc))");
  assert.equal(embedRefOf({ uid: "abc", page: true, string: "My page" }), "[[My page]]");
  assert.equal(swapMemo({}), null);
  assert.deepEqual(swapMemo({ customData: { plexusMdSwap: { width: 640, look: { border: "card" } } } }), { width: 640, look: { ...DEFAULT_LOOK, border: "card" } });
  assert.equal(swapMemo({ customData: { plexusMdSwap: { width: "x" } } }).width, null);
  assert.equal(hexOrBlank("#GGG"), "");
  assert.equal(hexOrBlank("#a1b2c3"), "#a1b2c3");
});
