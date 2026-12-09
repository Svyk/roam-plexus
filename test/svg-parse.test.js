import assert from "node:assert/strict";
import test from "node:test";

import {
  applyMatrix, decodeEntities, multiply, parseColor, parseLength, parseNumberList, parsePathData, parsePoints, parseStyle,
  parseTransform, parseXml,
} from "../src/model/svg-parse.js";

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const closeAll = (a, b, eps = 1e-9) => { assert.equal(a.length, b.length); a.forEach((v, i) => close(v, b[i], eps)); };

test("reader skips declaration, doctype, comments and CDATA; keeps title text", () => {
  const src = `<?xml version="1.0"?>
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd" [ <!ENTITY a "b"> ]>
<!-- top -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox='0 0 10 10'>
  <title>A &amp; B</title>
  <style><![CDATA[ .a > b { fill: red } ]]></style>
  <g id="g1"><rect x="1" y="2" width="3" height="4"/><!-- <circle/> --></g>
</svg>`;
  const { root, error } = parseXml(src);
  assert.equal(error, undefined);
  assert.equal(root.name, "svg");
  assert.equal(root.attrs.viewBox, "0 0 10 10");
  assert.equal(root.children[0].text, "A & B");
  assert.equal(root.children[1].name, "style");
  assert.equal(root.children[2].children.length, 1);
  assert.deepEqual(root.children[2].children[0].attrs, { x: "1", y: "2", width: "3", height: "4" });
});

test("entities decode in attribute values", () => {
  assert.equal(decodeEntities("&lt;a&gt; &quot;q&quot; &apos;s&apos; &#65;&#x42; &amp;amp; &unknown;"), "<a> \"q\" 's' AB &amp; &unknown;");
  const { root } = parseXml(`<svg><g id="a&amp;b" data-x='&#x263A;'/></svg>`);
  assert.equal(root.children[0].attrs.id, "a&b");
  assert.equal(root.children[0].attrs["data-x"], "☺");
});

test("namespaced svg root is found", () => {
  const { root } = parseXml(`<svg:svg xmlns:svg="http://www.w3.org/2000/svg"><svg:path d="M0 0"/></svg:svg>`);
  assert.equal(root.name, "svg:svg");
});

test("malformed input returns an error and never throws", () => {
  for (const bad of ["", "hello", "<svg>", "<svg><g></svg>", "<svg a=b/>", "<svg a=\"1\"b=\"2\"/>", "<svg><!-- x", "<html/>", "<svg></g>", "<svg a/>", null, undefined, 42]) {
    const r = parseXml(bad);
    assert.ok(r.error, `expected error for ${bad}`);
    assert.equal(r.root, undefined);
  }
});

test("number lists read compact numbers", () => {
  assert.deepEqual(parseNumberList("1.5.5-.5 1e-3,2E2 -3"), [1.5, 0.5, -0.5, 0.001, 200, -3]);
  assert.deepEqual(parsePoints("0,0 10,0 10 10 5"), [[0, 0], [10, 0], [10, 10]]);
  assert.equal(parseLength("12px"), 12);
  assert.equal(parseLength("1in"), 96);
  assert.equal(parseLength("50%", 7), 7);
  assert.equal(parseLength(undefined, 3), 3);
});

test("path: implicit repeats after M are lines, relative chains accumulate", () => {
  const { subpaths, error } = parsePathData("m10 10 5 0 0 5 l-5 0 0-5z");
  assert.equal(error, undefined);
  assert.equal(subpaths.length, 1);
  assert.deepEqual(subpaths[0].start, [10, 10]);
  assert.deepEqual(subpaths[0].segs, [["L", 15, 10], ["L", 15, 15], ["L", 10, 15], ["L", 10, 10]]);
  assert.equal(subpaths[0].closed, true);
});

test("path: H, V, relative after Z starts at the subpath start", () => {
  const { subpaths } = parsePathData("M1 1H5V5h-2v-1Zm2 2l1 1");
  assert.deepEqual(subpaths[0].segs, [["L", 5, 1], ["L", 5, 5], ["L", 3, 5], ["L", 3, 4]]);
  assert.deepEqual(subpaths[1].start, [3, 3]);
  assert.deepEqual(subpaths[1].segs, [["L", 4, 4]]);
});

test("path: compact numbers like 1.5.5 and -.5", () => {
  const { subpaths } = parsePathData("M1.5.5L-.5-.5l1e1 0");
  assert.deepEqual(subpaths[0].start, [1.5, 0.5]);
  assert.deepEqual(subpaths[0].segs, [["L", -0.5, -0.5], ["L", 9.5, -0.5]]);
});

test("path: packed arc flags", () => {
  const { subpaths, error } = parsePathData("M0 0a1 1 0 011 1a2 3 45 1 0 4 4A5 5 0 10 10 10");
  assert.equal(error, undefined);
  assert.deepEqual(subpaths[0].segs, [
    ["A", 1, 1, 0, 0, 1, 1, 1],
    ["A", 2, 3, 45, 1, 0, 5, 5],
    ["A", 5, 5, 0, 1, 0, 10, 10],
  ]);
});

test("path: S and T reflect the previous control point, implicit repeats", () => {
  const { subpaths } = parsePathData("M0 0C0 10 10 10 10 0S20-10 20 0 30 10 30 0");
  assert.deepEqual(subpaths[0].segs[1], ["C", 10, -10, 20, -10, 20, 0]);
  assert.deepEqual(subpaths[0].segs[2], ["C", 20, 10, 30, 10, 30, 0]);
  const q = parsePathData("M0 0Q5 10 10 0T20 0t10 0").subpaths[0].segs;
  assert.deepEqual(q[1], ["Q", 15, -10, 20, 0]);
  assert.deepEqual(q[2], ["Q", 25, 10, 30, 0]);
  const s = parsePathData("M0 0L5 5S10 10 10 0").subpaths[0].segs;
  assert.deepEqual(s[1], ["C", 5, 5, 10, 10, 10, 0]);
});

test("path: errors keep what came before", () => {
  const r = parsePathData("M0 0L10 10L5 x");
  assert.ok(r.error);
  assert.deepEqual(r.subpaths[0].segs, [["L", 10, 10]]);
  assert.ok(parsePathData("L1 1").error);
  assert.ok(parsePathData("M0 0 a1 1 0 2 1 1 1").error);
  assert.ok(parsePathData("M0 0 B1").error);
  assert.deepEqual(parsePathData("").subpaths, []);
  assert.deepEqual(parsePathData(undefined).subpaths, []);
});

test("transforms compose left to right like SVG", () => {
  const { matrix } = parseTransform("translate(10,20) scale(2)");
  assert.deepEqual(applyMatrix(matrix, [1, 1]), [12, 22]);
  const r = parseTransform("rotate(90 5 5)").matrix;
  closeAll(applyMatrix(r, [10, 5]), [5, 10]);
  closeAll(parseTransform("matrix(1 2 3 4 5 6)").matrix, [1, 2, 3, 4, 5, 6]);
  closeAll(applyMatrix(parseTransform("skewX(45)").matrix, [0, 10]), [10, 10]);
  closeAll(applyMatrix(parseTransform("skewY(45)").matrix, [10, 0]), [10, 10]);
  assert.deepEqual(parseTransform("translate(5)").matrix, [1, 0, 0, 1, 5, 0]);
  assert.ok(parseTransform("wobble(3)").error);
  assert.ok(parseTransform("translate(1").error);
  assert.deepEqual(parseTransform("").matrix, [1, 0, 0, 1, 0, 0]);
});

test("multiply applies the right matrix first", () => {
  const t = [1, 0, 0, 1, 10, 0];
  const s = [2, 0, 0, 2, 0, 0];
  assert.deepEqual(applyMatrix(multiply(t, s), [1, 1]), [12, 2]);
  assert.deepEqual(applyMatrix(multiply(s, t), [1, 1]), [22, 2]);
});

test("colours: hex, rgb, rgba, named, none, currentColor, url", () => {
  assert.deepEqual(parseColor("#ABC"), { color: "#aabbcc", alpha: 1 });
  assert.deepEqual(parseColor("#11223380"), { color: "#112233", alpha: 128 / 255 });
  assert.deepEqual(parseColor("rgb(255, 0, 10)"), { color: "#ff000a", alpha: 1 });
  assert.deepEqual(parseColor("rgba(0,0,0,0.5)"), { color: "#000000", alpha: 0.5 });
  assert.deepEqual(parseColor("rgb(100%, 0%, 0%)"), { color: "#ff0000", alpha: 1 });
  assert.deepEqual(parseColor("Red"), { color: "#ff0000", alpha: 1 });
  assert.deepEqual(parseColor("none"), { none: true });
  assert.deepEqual(parseColor("currentColor"), { current: true });
  assert.deepEqual(parseColor("url(#g) blue"), { url: true, fallback: { color: "#0000ff", alpha: 1 } });
  assert.equal(parseColor("chartreusey"), null);
  assert.equal(parseColor(""), null);
  assert.equal(parseColor("#12"), null);
});

test("style attribute parses into properties", () => {
  assert.deepEqual(parseStyle("fill: red; Stroke:#000 !important;;bad"), { fill: "red", stroke: "#000" });
  assert.deepEqual(parseStyle(undefined), {});
});
