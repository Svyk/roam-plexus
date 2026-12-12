import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { regionContext, regionLabel } from "../src/model/label.js";
import { groupUses } from "../src/model/where-used.js";
import { openWhereUsed } from "../src/view/where-used.js";
import { schematicMarkup } from "../src/view/schematic-svg.js";

const css = readFileSync(new URL("../src/extension.css", import.meta.url), "utf8");
const rule = (sel) => { const at = css.indexOf(sel); return css.slice(at, css.indexOf("}", at)); };

// --- 1. region labels ---
const rect = (id, x, y, extra = {}) => ({ id, type: "rectangle", x, y, width: 50, height: 30, isDeleted: false, ...extra });
const text = (id, x, y, t, extra = {}) => ({ id, type: "text", x, y, width: 40, height: 20, text: t, isDeleted: false, ...extra });

test("a region with a caption keeps its caption", () => {
  assert.equal(regionLabel({ kind: "area", caption: "Pump room", drawingTitle: "Plant", memberText: ["x"] }), "Pump room");
});

test("a frame region reads as the frame's name", () => {
  const els = [{ id: "f1", type: "frame", name: "Intake", x: 0, y: 0, width: 200, height: 100 }, text("t1", 5, 5, "inside", { frameId: "f1" })];
  const region = { kind: "frame", frameId: "f1", caption: "" };
  assert.equal(regionLabel({ kind: "frame", caption: "", drawingTitle: "Plant", ...regionContext(els, region) }), "Intake");
});

test("an area reads as its bound text first, then free text in reading order, joined with a dot", () => {
  const els = [
    rect("a", 0, 0), rect("b", 100, 0), text("free2", 60, 80, "Second", {}), text("free1", 10, 80, "First"),
    text("tb", 0, 0, "Boiler", { containerId: "a" }),
  ];
  const region = { kind: "area", ids: ["a", "b", "free1", "free2"], caption: "" };
  const label = regionLabel({ kind: "area", caption: "", drawingTitle: "Plant", ...regionContext(els, region) });
  assert.equal(label, "Boiler · First · Second");
});

test("a group region reads its text; the label is cut to the maximum", () => {
  const els = [text("t1", 0, 0, "x".repeat(200), { groupIds: ["g1"] })];
  const label = regionLabel({ kind: "group", caption: "", drawingTitle: "Plant", ...regionContext(els, { kind: "group", groupId: "g1" }) });
  assert.ok(label.length <= 80 && label.startsWith("xxx"));
});

test("an image region falls back to its alt, a region with no text to the old label", () => {
  assert.equal(regionLabel({ kind: "imgrect", caption: "", drawingTitle: "Plant", imageAlt: "A valve" }), "A valve");
  assert.equal(regionLabel({ kind: "area", caption: "", drawingTitle: "Plant Probe", ...regionContext([rect("a", 0, 0)], { kind: "area", ids: ["a"] }) }), "Plant Probe · area");
});

test("deleted text is not used and regionContext survives bad input", () => {
  const els = [rect("a", 0, 0), text("t", 0, 0, "gone", { containerId: "a", isDeleted: true })];
  assert.deepEqual(regionContext(els, { kind: "area", ids: ["a"] }).memberText, []);
  assert.deepEqual(regionContext(null, null), { frameName: "", memberText: [] });
});

// --- 2. heat legend ---
test("the heat legend sits bottom right above the zoom controls, clear of the style panel and the minimap", () => {
  const r = rule(".plexus-portal.plexus-regions-layer .plexus-regions-legend {");
  assert.match(r, /bottom:\s*64px/);
  assert.match(r, /right:\s*16px/);
  assert.doesNotMatch(r, /left:/);
  assert.doesNotMatch(r, /bottom:\s*132px/);
});

// --- 3. where used ---
function fakeNode(tag = "div") {
  return {
    tag, children: [], listeners: {}, className: "", style: {}, textContent: "", attrs: {}, parentNode: null,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    append(...cs) { for (const c of cs) { c.parentNode = this; this.children.push(c); } },
    remove() { const p = this.parentNode; if (p) { p.children = p.children.filter((x) => x !== this); this.parentNode = null; } },
    addEventListener() {}, removeEventListener() {},
    contains(o) { return o === this || this.children.some((c) => c.contains?.(o)); },
  };
}
const walk = (n, acc = []) => { acc.push(n); for (const c of n.children) walk(c, acc); return acc; };
function panelTexts(rows, label = "Cell wall") {
  const doc = fakeNode("doc");
  doc.body = fakeNode("body");
  doc.createElement = (tag) => fakeNode(tag);
  const result = groupUses(rows, { targets: [{ kind: "region", uid: "t1", label }] });
  openWhereUsed({ doc, result, onOpen() {} });
  return walk(doc.body).filter((n) => n.className === "plexus-whereused-text").map((n) => n.textContent);
}

test("where used resolves block refs and strips markup", () => {
  const [t] = panelTexts([{ target: "t1", uid: "b1", string: "see ((refuid001)) in [[Page X]] **now**", pageTitle: "P", order: 0, refs: { refuid001: "the **bold** x" } }]);
  assert.equal(t, "see the bold x in Page X now");
});

test("where used shows the region's label for a ref to the region and drops refs it cannot read", () => {
  const rows = [
    { target: "t1", uid: "b1", string: "look ((t1)) now", pageTitle: "P", order: 0, refs: { t1: "{{[[plexus-region]]:abc}}" } },
    { target: "t1", uid: "b2", string: "gone ((unknown01)) ref", pageTitle: "P", order: 1, refs: {} },
  ];
  const texts = panelTexts(rows);
  assert.deepEqual(texts, ["look Cell wall now", "gone ref"]);
});

// --- 4. compare view arrow labels ---
test("a label bound to an arrow sits at the arrow's middle point on a background rect", () => {
  const arrow = { id: "ar", type: "arrow", x: 100, y: 50, width: 200, height: 80, points: [[0, 0], [100, 40], [200, 80]], isDeleted: false };
  const label = text("lb", 0, 0, "feeds", { containerId: "ar", fontSize: 20 });
  const svg = schematicMarkup([arrow, label]);
  const tspan = /<tspan x="([\d.]+)" y="([\d.]+)">feeds<\/tspan>/.exec(svg);
  assert.ok(tspan, svg);
  assert.equal(Number(tspan[1]), 200);
  const bg = /<rect class="plexus-vdiff-labelbg"[^>]* x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/.exec(svg);
  assert.ok(bg, svg);
  assert.equal(Number(bg[1]) + Number(bg[3]) / 2, 200);
  assert.equal(Number(bg[2]) + Number(bg[4]) / 2, 90);
  assert.ok(svg.indexOf("plexus-vdiff-labelbg") < svg.indexOf("<tspan"));
});

test("an even-point arrow uses the middle of its two centre points; shape labels stay centred", () => {
  const arrow = { id: "ar", type: "arrow", x: 0, y: 0, width: 100, height: 0, points: [[0, 0], [100, 0]], isDeleted: false };
  const svg = schematicMarkup([arrow, text("lb", 0, 0, "go", { containerId: "ar" })]);
  assert.match(svg, /<tspan x="50" y="/);
  const box = rect("bx", 10, 10, { width: 100, height: 40 });
  const boxSvg = schematicMarkup([box, text("bt", 0, 0, "hi", { containerId: "bx" })]);
  assert.match(boxSvg, /<tspan x="60"/);
  assert.doesNotMatch(boxSvg, /labelbg/);
});

test("the label background follows the dialog colours", () => {
  assert.match(css, /\.plexus-vdiff \.plexus-vdiff-labelbg \{ fill: #fff; \}/);
  assert.match(css, /\.bp3-dark \.plexus-vdiff \.plexus-vdiff-labelbg \{ fill: #30404d; \}/);
});

test("an area around a shape reads the words drawn inside it: shape labels before arrow labels", () => {
  const els = [
    { id: "big", type: "rectangle", x: 0, y: 0, width: 300, height: 300, isDeleted: false },
    rect("ask", 20, 20), text("tAsk", 20, 20, "Ask", { containerId: "ask" }),
    rect("ans", 20, 200), text("tAns", 20, 200, "Answer", { containerId: "ans" }),
    { id: "arr", type: "arrow", x: 40, y: 50, width: 10, height: 150, isDeleted: false },
    text("tSend", 40, 120, "send", { containerId: "arr" }),
    text("out", 500, 500, "Elsewhere"),
  ];
  const label = regionLabel({ kind: "area", caption: "", drawingTitle: "Probe", ...regionContext(els, { kind: "area", ids: ["big"] }) });
  assert.equal(label, "Ask · Answer · send");
});

test("a snip box reads the text inside its box", () => {
  const els = [text("a", 10, 10, "Inside"), text("b", 900, 900, "Outside")];
  assert.deepEqual(regionContext(els, { kind: "box", b: [0, 0, 100, 100] }).memberText, ["Inside"]);
});
