import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { decodeEntities } from "../src/model/svg-parse.js";
import { flattenSubpath, svgFromDataURL, svgToDataURL, svgToElements, MAX_ELEMENTS } from "../src/model/svg-to-elements.js";

let n = 0;
const newId = () => `id${++n}`;
const abs = (el) => el.points.map(([x, y]) => [el.x + x, el.y + y]);
const svg = (body, attrs = "viewBox=\"0 0 100 100\"") => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
const finite = (els) => {
  for (const el of els) {
    for (const k of ["x", "y", "width", "height", "strokeWidth", "opacity", "angle"]) assert.ok(Number.isFinite(el[k]), `${k} of ${el.type}`);
    if (el.points) {
      assert.deepEqual(el.points[0], [0, 0]);
      for (const p of el.points) assert.ok(p.every(Number.isFinite));
      const xs = el.points.map((p) => p[0]), ys = el.points.map((p) => p[1]);
      assert.ok(Math.abs(el.width - (Math.max(...xs) - Math.min(...xs))) < 1e-6);
      assert.ok(Math.abs(el.height - (Math.max(...ys) - Math.min(...ys))) < 1e-6);
    }
  }
};

test("a circle made of arcs flattens within 0.3 px of the true circle", () => {
  // Unit viewBox, fitted to 400 px: the circle of radius 40 becomes radius 160.
  const r = svgToElements(svg(`<path d="M90 50A40 40 0 0 1 10 50A40 40 0 0 1 90 50Z" fill="none" stroke="black"/>`), { size: 400, center: [0, 0], newId });
  assert.equal(r.error, undefined);
  assert.equal(r.elements.length, 1);
  const el = r.elements[0];
  assert.equal(el.type, "line");
  finite(r.elements);
  const pts = abs(el);
  assert.ok(pts.length > 20 && pts.length <= 200, `${pts.length} points`);
  for (const [x, y] of pts) assert.ok(Math.abs(Math.hypot(x, y) - 160) <= 0.3, `point ${x},${y} off by ${Math.hypot(x, y) - 160}`);
  // Chord midpoints too: the polyline stays near the curve between vertices.
  for (let k = 1; k < pts.length; k++) {
    const mx = (pts[k][0] + pts[k - 1][0]) / 2, my = (pts[k][1] + pts[k - 1][1]) / 2;
    assert.ok(160 - Math.hypot(mx, my) <= 0.3);
  }
  assert.deepEqual(el.points[el.points.length - 1], [0, 0]);
});

test("a cubic flattens within tolerance of the true curve", () => {
  const P = [[0, 0], [0, 100], [100, 100], [100, 0]];
  const pts = flattenSubpath({ start: P[0], segs: [["C", ...P[1], ...P[2], ...P[3]]], closed: false }, 0.25);
  const bez = (t) => [0, 1].map((k) => (1 - t) ** 3 * P[0][k] + 3 * (1 - t) ** 2 * t * P[1][k] + 3 * (1 - t) * t * t * P[2][k] + t ** 3 * P[3][k]);
  // Every sample of the true curve is within 0.3 of the polyline.
  const segDist = ([px, py], [ax, ay], [bx, by]) => {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  };
  for (let i = 0; i <= 200; i++) {
    const p = bez(i / 200);
    let best = Infinity;
    for (let k = 1; k < pts.length; k++) best = Math.min(best, segDist(p, pts[k - 1], pts[k]));
    assert.ok(best <= 0.3, `t=${i / 200} off by ${best}`);
  }
  assert.deepEqual(pts[0], [0, 0]);
  assert.deepEqual(pts[pts.length - 1], [100, 0]);
});

test("a subpath never exceeds 200 points", () => {
  const segs = [];
  for (let k = 0; k < 400; k++) segs.push(["L", k, k % 2]);
  assert.ok(flattenSubpath({ start: [0, 0], segs, closed: false }).length <= 200);
});

test("axis-aligned rect, circle and ellipse stay native shapes; fitted to size around the centre", () => {
  const r = svgToElements(svg(`<rect x="0" y="0" width="50" height="20" rx="5" fill="#ff0000"/><circle cx="50" cy="50" r="10" stroke="blue" fill="none"/><ellipse cx="80" cy="80" rx="10" ry="5"/>`), { size: 200, center: [100, 100], newId });
  const [rect, circle, ellipse] = r.elements;
  assert.equal(rect.type, "rectangle");
  assert.deepEqual([rect.x, rect.y, rect.width, rect.height], [0, 0, 100, 40]);
  assert.deepEqual(rect.roundness, { type: 3, value: 10 });
  assert.equal(rect.backgroundColor, "#ff0000");
  assert.equal(rect.strokeColor, "transparent");
  assert.equal(circle.type, "ellipse");
  assert.deepEqual([circle.x, circle.y, circle.width, circle.height], [80, 80, 40, 40]);
  assert.equal(circle.strokeColor, "#0000ff");
  assert.equal(circle.backgroundColor, "transparent");
  assert.equal(circle.strokeWidth, 2);
  assert.equal(ellipse.type, "ellipse");
  assert.equal(ellipse.backgroundColor, "#000000");
  assert.equal(ellipse.width, 40);
  const g = rect.groupIds[0];
  assert.ok(r.elements.every((el) => el.groupIds.length === 1 && el.groupIds[0] === g && el.roughness === 0));
  finite(r.elements);
});

test("a rotated rect becomes a closed line; a sheared circle too", () => {
  const r = svgToElements(svg(`<rect x="40" y="40" width="20" height="20" transform="rotate(45 50 50)" stroke="black" fill="none"/><circle cx="20" cy="20" r="5" transform="skewX(20)" stroke="black" fill="none"/>`), { newId });
  assert.deepEqual(r.elements.map((e) => e.type), ["line", "line"]);
  finite(r.elements);
  for (const el of r.elements) assert.deepEqual(el.points[el.points.length - 1], [0, 0]);
});

test("nested transforms compose down the tree", () => {
  const r = svgToElements(svg(`<g transform="translate(10 0)"><g transform="scale(2)"><line x1="0" y1="0" x2="10" y2="0" stroke="black"/></g></g>`, `width="100" height="100" viewBox="0 0 100 100"`), { size: 100, center: [50, 50], newId });
  const pts = abs(r.elements[0]);
  assert.deepEqual(pts, [[10, 0], [30, 0]]);
  assert.equal(r.elements[0].strokeWidth, 2);
});

test("style attribute beats presentation attributes; groups pass style down; opacity multiplies", () => {
  const r = svgToElements(svg(`<g stroke="red" fill="none" opacity="0.5"><path d="M0 0L10 10" stroke="green" style="stroke: #0000ff; stroke-width: 4"/><path d="M0 10L10 0" opacity="0.5"/></g>`), { size: 100, center: [0, 0], newId });
  const [a, b] = r.elements;
  assert.equal(a.strokeColor, "#0000ff");
  assert.equal(a.strokeWidth, 4);
  assert.equal(a.opacity, 50);
  assert.equal(b.strokeColor, "#ff0000");
  assert.equal(b.opacity, 25);
});

test("currentColor, dasharray and default black fill", () => {
  const r = svgToElements(svg(`<path d="M0 0L10 0" stroke="currentColor" stroke-dasharray="4 2"/><path d="M0 0L10 0L10 10Z"/>`), { size: 100, center: [0, 0], newId, currentColor: "#123456" });
  assert.equal(r.elements[0].strokeColor, "#123456");
  assert.equal(r.elements[0].strokeStyle, "dashed");
  assert.equal(r.elements[1].backgroundColor, "#000000");
  assert.equal(r.elements[1].fillStyle, "solid");
  const d = svgToElements(svg(`<path d="M0 0L10 0" stroke="currentColor"/>`), { newId });
  assert.equal(d.elements[0].strokeColor, "#1e1e1e");
});

test("use with href and xlink:href, symbols, cycle safe", () => {
  const src = svg(`<defs><path id="p" d="M0 0L10 0" stroke="black"/><symbol id="s" viewBox="0 0 10 10"><line x1="0" y1="0" x2="10" y2="10" stroke="red"/></symbol><g id="loop"><use href="#loop"/></g></defs>
    <use href="#p" x="5" y="5"/><use xlink:href="#p" y="20"/><use href="#s" x="50" y="50" width="20" height="20"/><use href="#loop"/><use href="#missing"/>`);
  const r = svgToElements(src, { size: 100, center: [50, 50], newId });
  assert.equal(r.elements.length, 3);
  assert.deepEqual(abs(r.elements[0]), [[5, 5], [15, 5]]);
  assert.deepEqual(abs(r.elements[1]), [[0, 20], [10, 20]]);
  assert.deepEqual(abs(r.elements[2]), [[50, 50], [70, 70]]);
  assert.equal(r.elements[2].strokeColor, "#ff0000");
  assert.ok(r.skipped >= 2);
});

test("unsupported parts are skipped and counted", () => {
  const r = svgToElements(svg(`<style>.a{}</style><text x="0" y="0">Hi</text><image href="x.png"/><path d="M0 0L5 5" stroke="black" clip-path="url(#c)"/><rect width="5" height="5" fill="url(#grad)"/><title>T</title>`), { newId });
  assert.equal(r.skipped, 5);
  assert.equal(r.title, "T");
  assert.equal(r.elements.length, 2);
});

test("compound filled paths emit each subpath and are counted", () => {
  const r = svgToElements(svg(`<path d="M0 0H100V100H0ZM25 25H75V75H25Z" fill="black"/>`), { newId });
  assert.equal(r.elements.length, 2);
  assert.equal(r.compoundFills, 1);
  assert.ok(r.elements.every((el) => el.backgroundColor === "#000000"));
});

test("box placement maps the viewport onto the box, with rotation about its centre", () => {
  const src = svg(`<rect x="0" y="0" width="100" height="100" fill="red"/>`);
  const r = svgToElements(src, { box: { x: 10, y: 20, width: 200, height: 100, angle: 0 }, newId, groupIds: ["outer"], frameId: "f1" });
  const el = r.elements[0];
  assert.deepEqual([el.x, el.y, el.width, el.height], [10, 20, 200, 100]);
  assert.equal(el.groupIds.length, 2);
  assert.equal(el.groupIds[1], "outer");
  assert.equal(el.frameId, "f1");
  const rot = svgToElements(svg(`<rect x="0" y="0" width="50" height="100" fill="red"/>`), { box: { x: 0, y: 0, width: 100, height: 100, angle: Math.PI / 2 }, newId });
  const e = rot.elements[0];
  assert.equal(e.angle, Math.PI / 2);
  // Left half of the box turned a quarter about (50, 50) lands as the top half; the rectangle keeps its own frame.
  assert.ok(Math.abs(e.x + e.width / 2 - 50) < 1e-6);
  assert.ok(Math.abs(e.y + e.height / 2 - 25) < 1e-6);
});

test("no viewBox and no size: the drawn content is fitted", () => {
  const r = svgToElements(`<svg><path d="M10 10L30 20" stroke="black"/></svg>`, { size: 100, center: [0, 0], newId });
  assert.deepEqual(abs(r.elements[0]), [[-50, -25], [50, 25]]);
});

test("errors: empty, unreadable, nothing drawable, too big", () => {
  assert.ok(svgToElements("", { newId }).error);
  assert.ok(svgToElements("<svg", { newId }).error);
  assert.ok(svgToElements(svg(`<text>hi</text>`), { newId }).error);
  assert.ok(svgToElements(svg(`<path d="M0 0L1 1" fill="none"/>`), { newId }).error);
  const many = Array.from({ length: MAX_ELEMENTS + 1 }, (_, k) => `M${k} 0L${k} 1`).join("");
  const big = svgToElements(svg(`<path d="${many}" stroke="black"/>`), { newId });
  assert.match(big.error, /too detailed/);
});

test("input string is not mutated and every number is finite on odd input", () => {
  const src = svg(`<path d="M0 0A0 5 0 0 1 10 0a5 5 0 0 1 0 0" stroke="black"/><circle r="0"/><rect width="0" height="5"/><line x1="1" y1="1" x2="1" y2="1" stroke="black"/>`);
  const copy = String(src);
  const r = svgToElements(src, { newId });
  assert.equal(src, copy);
  assert.equal(r.elements.length, 1);
  finite(r.elements);
});

test("data URLs: base64 and percent-encoded, round trip", () => {
  const text = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L1 1"/><title>é</title></svg>`;
  const url = svgToDataURL(text);
  assert.match(url, /^data:image\/svg\+xml;base64,/);
  assert.equal(svgFromDataURL(url), text);
  assert.equal(svgFromDataURL(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`), text);
  assert.equal(svgFromDataURL("data:image/png;base64,AAAA"), null);
  assert.equal(svgFromDataURL("nonsense"), null);
  assert.equal(svgFromDataURL("data:image/svg+xml,%E0%A4%A"), null);
});

test("nested <use> expansion is capped and reports an error quickly", () => {
  let defs = `<g id="g0"><rect width="1" height="1"/><rect width="1" height="1"/><rect width="1" height="1"/><rect width="1" height="1"/></g>`;
  for (let k = 1; k <= 7; k++) defs += `<g id="g${k}">${`<use href="#g${k - 1}"/>`.repeat(10)}</g>`;
  const t0 = Date.now();
  const r = svgToElements(svg(`<defs>${defs}</defs><use href="#g7"/>`), { newId });
  assert.ok(r.error && /too detailed/.test(r.error), JSON.stringify(r.error));
  assert.ok(Date.now() - t0 < budget(1000));
});

test("named colours and entities ignore prototype names", () => {
  for (const name of ["constructor", "__proto__", "toString"]) {
    const r = svgToElements(svg(`<rect width="10" height="10" fill="${name}" stroke="${name}"/>`), { newId });
    for (const el of r.elements ?? []) {
      assert.equal(typeof el.backgroundColor, "string");
      assert.equal(typeof el.strokeColor, "string");
    }
  }
  const r = svgToElements(svg(`<rect width="10" height="10" fill="constructor"/>`), { newId });
  assert.doesNotThrow(() => structuredClone(r.elements));
  assert.equal(decodeEntities("&constructor; &toString; &amp;"), "&constructor; &toString; &");
});

test("shapes with non-finite geometry are dropped", () => {
  const cases = [
    `<line x1="0" y1="0" x2="1e308" y2="0" stroke="black"/><rect width="10" height="10"/>`,
    `<path d="M0 0 C 0 1e308 1e308 0 10 0" stroke="black"/><rect width="10" height="10"/>`,
  ];
  for (const body of cases) {
    const t0 = Date.now();
    const r = svgToElements(svg(body), { newId });
    assert.ok(Date.now() - t0 < budget(1000));
    if (r.error) continue;
    finite(r.elements);
  }
});
