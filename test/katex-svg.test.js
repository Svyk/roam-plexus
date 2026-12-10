import assert from "node:assert/strict";
import test from "node:test";

import { buildKatexSvg, cleanSvgBody, cssColor, escapeXml, faceKey, facesOf, katexFontFile, parseColor } from "../src/model/katex-svg.js";
import { svgSize } from "../src/model/extras-tex.js";
import { budget } from "./helpers-bench.js";

const text = (extra = {}) => ({ kind: "text", text: "x", x: 10, y: 30, family: "KaTeX_Math", style: "italic", weight: "400", size: 24, fill: "#1e1e1e", extent: { x0: 10, y0: 12, x1: 22, y1: 36 }, ...extra });
const FONT = "data:font/woff2;base64,AAAA";

test("katexFontFile and faceKey name KaTeX's faces", () => {
  assert.equal(katexFontFile("KaTeX_Main", "400", "normal"), "KaTeX_Main-Regular.woff2");
  assert.equal(katexFontFile("KaTeX_Main", "700", "normal"), "KaTeX_Main-Bold.woff2");
  assert.equal(katexFontFile("KaTeX_Math", 400, "italic"), "KaTeX_Math-Italic.woff2");
  assert.equal(katexFontFile("KaTeX_Math", "bold", "italic"), "KaTeX_Math-BoldItalic.woff2");
  assert.equal(katexFontFile("../evil", 400, "normal"), null);
  assert.equal(faceKey("KaTeX_Main", "500", "oblique"), "KaTeX_Main|400|italic");
});

test("facesOf lists each face once and skips odd families", () => {
  const faces = facesOf([text(), text({ text: "y" }), text({ family: "KaTeX_Main", style: "normal" }), text({ family: "Times New Roman" }), { kind: "rect" }]);
  assert.deepEqual(faces.map((f) => f.key), ["KaTeX_Math|400|italic", "KaTeX_Main|400|normal"]);
});

test("buildKatexSvg: text at its baseline, shifted to 1 px padding, pixel size on the root", () => {
  const out = buildKatexSvg({ items: [text()], fonts: [{ family: "KaTeX_Math", weight: 400, style: "italic", url: FONT }] });
  assert.deepEqual([out.width, out.height], [14, 26]);
  assert.deepEqual(svgSize(out.svg), { width: 14, height: 26 });
  assert.match(out.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="14" height="26" viewBox="0 0 14 26">/);
  assert.match(out.svg, /<text x="1" y="19" font-family="KaTeX_Math" font-size="24" font-style="italic" fill="#1e1e1e" xml:space="preserve">x<\/text>/);
  assert.match(out.svg, /@font-face\{font-family:"KaTeX_Math";src:url\(data:font\/woff2;base64,AAAA\) format\("woff2"\);font-weight:400;font-style:italic\}/);
  assert.doesNotMatch(out.svg, /foreignObject/);
});

test("buildKatexSvg: the KaTeX box sets the bounds when larger (struts), rules become rects, colours stay per item", () => {
  const out = buildKatexSvg({
    items: [text({ fill: "#ff0000" }), { kind: "rect", x: 10, y: 40, width: 20, height: 0.96, fill: "rgba(0, 0, 0, 0.5)" }],
    box: { x: 5, y: 5, width: 30, height: 40 },
  });
  assert.deepEqual([out.width, out.height], [32, 42]);
  assert.match(out.svg, /<text x="6" y="26"[^>]*fill="#ff0000"/);
  assert.match(out.svg, /<rect x="6" y="36" width="20" height="0.96" fill="rgba\(0, 0, 0, 0.5\)"\/>/);
});

test("buildKatexSvg: an inner svg keeps its viewBox; a clipped one sits inside its clip viewport", () => {
  const body = '<path d="M0 0h10"/>';
  const out = buildKatexSvg({
    items: [
      { kind: "svg", x: 0, y: 0, width: 400, height: 10, viewBox: "0 0 400000 1080", preserveAspectRatio: "xMinYMin slice", body, color: "#2f9e44", clip: { x: 0, y: 0, width: 20, height: 10 } },
      { kind: "svg", x: 30, y: 0, width: 10, height: 10, viewBox: "0 0 10 10", preserveAspectRatio: "none", body: '<path fill="currentColor" d="M0 0"/>', color: "#123456" },
    ],
  });
  assert.equal(out.width, 42, "the clipped piece counts only its visible part");
  assert.match(out.svg, /<svg x="1" y="1" width="20" height="10" overflow="hidden"><svg x="0" y="0" width="400" height="10" viewBox="0 0 400000 1080" preserveAspectRatio="xMinYMin slice" fill="#2f9e44" stroke="#2f9e44" class="k"><path d="M0 0h10"\/><\/svg><\/svg>/);
  assert.match(out.svg, /<path fill="#123456" d="M0 0"\/>/, "currentColor resolved");
  assert.match(out.svg, /\.k path\{stroke:none\}/);
});

test("buildKatexSvg escapes text and drops unsafe pieces, odd fonts and odd attributes", () => {
  const out = buildKatexSvg({
    items: [
      text({ text: "<a&\"b'>", family: 'KaTeX_Main"><script>' }),
      { kind: "svg", x: 0, y: 0, width: 5, height: 5, body: "<script>alert(1)</script>", color: "#000" },
      { kind: "svg", x: 0, y: 0, width: 5, height: 5, body: '<path onload="x()"/>', color: "#000" },
      { kind: "svg", x: 0, y: 0, width: 5, height: 5, viewBox: '0 0 1 1" onload="x', preserveAspectRatio: "evil", body: "<path/>", color: "#000" },
    ],
    fonts: [{ family: "KaTeX_Main", weight: 400, style: "normal", url: "https://evil/f.woff2" }, { family: "x;}", url: FONT }],
  });
  assert.match(out.svg, />&lt;a&amp;&quot;b&apos;&gt;<\/text>/);
  assert.match(out.svg, /font-family="KaTeX_Main&quot;&gt;&lt;script&gt;"/);
  assert.doesNotMatch(out.svg, /<script|onload|@font-face|evil/);
  assert.match(out.svg, /<svg x="1" y="[\d.]+" width="5" height="5" fill="#000" stroke="#000" class="k"><path\/><\/svg>/);
});

test("buildKatexSvg: nothing drawable is null; bad numbers are skipped, outputs finite", () => {
  assert.equal(buildKatexSvg({ items: [] }), null);
  assert.equal(buildKatexSvg({ items: [text({ text: "" }), { kind: "rect", x: 0, y: 0, width: 0, height: 1 }, { kind: "svg", x: NaN, y: 0, width: 1, height: 1 }] }), null);
  const out = buildKatexSvg({ items: [text(), { kind: "rect", x: Infinity, y: 0, width: 1, height: 1 }] });
  assert.ok(Number.isFinite(out.width) && Number.isFinite(out.height));
  assert.doesNotMatch(out.svg, /NaN|Infinity/);
});

test("cleanSvgBody resolves currentColor and refuses script-like markup", () => {
  assert.equal(cleanSvgBody('<path stroke="currentColor"/>', "#fff"), '<path stroke="#fff"/>');
  assert.equal(cleanSvgBody('<use href="#x"/>', "#fff"), null);
  assert.equal(cleanSvgBody('<path style="fill:url(#g)"/>', "#fff"), null);
  assert.equal(escapeXml("a<b"), "a&lt;b");
});

test("buildKatexSvg: 2,000 runs build fast", () => {
  const items = Array.from({ length: 2000 }, (_, i) => text({ x: i * 10, text: `x${i}` }));
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    buildKatexSvg({ items });
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});

test("parseColor and cssColor: hex, rgb(a) and transparent; anything else passes through", () => {
  assert.deepEqual(parseColor("#fff"), { r: 1, g: 1, b: 1, a: 1 });
  assert.equal(parseColor("transparent").a, 0);
  assert.equal(parseColor("red"), null);
  assert.equal(cssColor("rgb(30, 30, 30)"), "#1e1e1e");
  assert.equal(cssColor("#ABC"), "#aabbcc");
  assert.equal(cssColor("rgba(0, 0, 0, 0.5)"), "rgba(0, 0, 0, 0.5)");
  assert.equal(cssColor("rgba(0, 0, 0, 0)"), "transparent");
  assert.equal(cssColor("currentcolor"), "currentcolor");
});
