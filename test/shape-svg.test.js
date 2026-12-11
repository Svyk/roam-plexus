import assert from "node:assert/strict";
import test from "node:test";

import { newElement } from "../src/model/elements.js";
import { renderShapeSvg, shapeSvg } from "../src/model/shape-svg.js";

test("shape-svg renders rectangle and rounded rectangle with fill and stroke colours", () => {
  const sharp = newElement("rectangle", {
    x: 10, y: 20, width: 100, height: 50, roundness: null,
    strokeColor: "#1971c2", backgroundColor: "#a5d8ff", strokeWidth: 3,
  }, { newId: () => "r1" });
  const rounded = newElement("rectangle", {
    x: 120, y: 20, width: 80, height: 40, roundness: { type: 3 },
    strokeColor: "#099268", backgroundColor: "#b2f2bb",
  }, { newId: () => "r2" });
  const out = shapeSvg([sharp, rounded]);
  assert.equal(out.empty, false);
  assert.match(out.svg, /<rect[^>]*fill="#a5d8ff"[^>]*stroke="#1971c2"[^>]*stroke-width="3"/);
  assert.match(out.svg, /<rect[^>]*rx="10"[^>]*ry="10"[^>]*fill="#b2f2bb"[^>]*stroke="#099268"/);
});

test("shape-svg renders ellipse with cx, cy, rx, ry", () => {
  const el = newElement("ellipse", {
    x: 0, y: 0, width: 120, height: 60, strokeColor: "#e03131", backgroundColor: "#ffc9c9",
  }, { newId: () => "e1" });
  const svg = renderShapeSvg([el]);
  assert.match(svg, /<ellipse[^>]*cx="60"[^>]*cy="30"[^>]*rx="60"[^>]*ry="30"[^>]*fill="#ffc9c9"[^>]*stroke="#e03131"/);
});

test("shape-svg renders diamond as a 4-point polygon", () => {
  const el = newElement("diamond", {
    x: 0, y: 0, width: 80, height: 80, backgroundColor: "#ffec99", strokeColor: "#1e1e1e",
  }, { newId: () => "d1" });
  const svg = renderShapeSvg([el]);
  assert.match(svg, /<polygon[^>]*points="40,0 80,40 40,80 0,40"[^>]*fill="#ffec99"/);
});

test("shape-svg renders line and curved arrow with arrowheads", () => {
  const line = newElement("line", {
    x: 0, y: 0, points: [[0, 0], [50, 20], [100, 0]], roundness: null, strokeColor: "#343a40",
  }, { newId: () => "l1" });
  const lineSvg = renderShapeSvg([line]);
  assert.match(lineSvg, /<path[^>]*d="M0 0 L50 20 L100 0"[^>]*stroke="#343a40"/);

  const arrow = newElement("arrow", {
    x: 0, y: 0, points: [[0, 0], [50, -30], [100, 0]], roundness: { type: 2 },
    startArrowhead: "dot", endArrowhead: "triangle", strokeColor: "#1971c2",
  }, { newId: () => "a1" });
  const arrowSvg = renderShapeSvg([arrow]);
  assert.match(arrowSvg, /<path[^>]*d="M0 0 Q50 -30 100 0"/, "curved 3-point arrow uses quadratic Bezier");
  assert.match(arrowSvg, /<circle /, "dot start arrowhead rendered");
  assert.match(arrowSvg, /<polygon /, "triangle end arrowhead rendered");
});

test("shape-svg renders freedraw from points", () => {
  const fd = newElement("freedraw", {
    x: 10, y: 10, points: [[0, 0], [15, 5], [30, 0], [45, 10]], strokeColor: "#f08c00", strokeWidth: 2,
  }, { newId: () => "f1" });
  const svg = renderShapeSvg([fd]);
  assert.match(svg, /<path[^>]*d="M10 10 L25 15 L40 10 L55 20"[^>]*stroke="#f08c00"/);
});

test("shape-svg renders text with fontSize, alignment, escaping, and multiline tspans", () => {
  const single = newElement("text", {
    x: 0, y: 0, width: 120, height: 24, text: "A & B", fontSize: 16, textAlign: "center", strokeColor: "#1e1e1e",
  }, { newId: () => "t1" });
  const singleSvg = renderShapeSvg([single]);
  assert.match(singleSvg, /<text[^>]*x="60"[^>]*font-size="16"[^>]*text-anchor="middle"[^>]*>A &amp; B<\/text>/);

  const multi = newElement("text", {
    x: 0, y: 0, width: 100, height: 50, text: "Line 1\nLine 2", fontSize: 14, textAlign: "right",
  }, { newId: () => "t2" });
  const multiSvg = renderShapeSvg([multi]);
  assert.match(multiSvg, /<text[^>]*x="100"[^>]*text-anchor="end"/);
  assert.match(multiSvg, /<tspan[^>]*>Line 1<\/tspan><tspan[^>]*>Line 2<\/tspan>/);
});

test("shape-svg fits viewBox around drawing bounds with padding and handles empty input", () => {
  assert.equal(shapeSvg([]).empty, true);
  assert.equal(renderShapeSvg(null), null);

  const el = newElement("rectangle", { x: 500, y: -200, width: 100, height: 50 }, { newId: () => "v1" });
  const out = shapeSvg([el], { width: 96, height: 64, pad: 6 });
  const [vx, vy, vw, vh] = out.viewBox.split(" ").map(Number);
  assert.ok(vx < 500, `viewBox minX (${vx}) includes left padding`);
  assert.ok(vy < -200, `viewBox minY (${vy}) includes top padding`);
  assert.ok(vx + vw > 600, `viewBox maxX (${vx + vw}) includes right padding`);
  assert.ok(vy + vh > -150, `viewBox maxY (${vy + vh}) includes bottom padding`);
});
