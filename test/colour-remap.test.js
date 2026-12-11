import assert from "node:assert/strict";
import test from "node:test";

import {
  canvasPalette, canvasSwapMapping, cleanMapping, colourInventory, decodeSvgUrl, encodeSvgUrl, isDarkCanvas, normHex,
  previewSvg, recolourSvg, remapPlan, svgColours,
} from "../src/model/colour-remap.js";
import { baseElement } from "../src/model/embeds.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect fill="#000" stroke="#FF0000" width="5" height="5"/><path style="fill:rgb(0, 0, 0);stroke:none" d="M0 0"/><circle fill="currentColor" r="2"/><g fill=\'#00ff00\'/></svg>';
const b64 = (text) => `data:image/svg+xml;base64,${Buffer.from(text, "utf8").toString("base64")}`;
const file = (id, text, dataURL = b64(text)) => ({ id, mimeType: "image/svg+xml", dataURL, created: 1 });

test("normHex reads hex, short hex, names and drops alpha; rejects the rest", () => {
  assert.equal(normHex("#F00"), "#ff0000");
  assert.equal(normHex("#11223344"), "#112233");
  assert.equal(normHex("red"), "#ff0000");
  assert.equal(normHex("transparent"), null);
  assert.equal(normHex("nope"), null);
  assert.equal(normHex(null), null);
});

test("decodeSvgUrl and encodeSvgUrl round-trip base64 and percent-encoded SVG, and refuse other data", () => {
  assert.equal(decodeSvgUrl(b64(SVG)), SVG);
  const plain = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(SVG)}`;
  assert.equal(decodeSvgUrl(plain), SVG);
  assert.equal(decodeSvgUrl("data:image/png;base64,AAAA"), null);
  assert.equal(decodeSvgUrl("data:image/svg+xml;base64,@@@"), null);
  assert.equal(decodeSvgUrl("data:image/svg+xml,hello"), null);
  assert.equal(decodeSvgUrl(null), null);
  assert.equal(decodeSvgUrl(encodeSvgUrl("<svg>é</svg>", b64(SVG))), "<svg>é</svg>");
  assert.equal(decodeSvgUrl(encodeSvgUrl("<svg>é</svg>", plain)), "<svg>é</svg>");
});

test("svgColours counts attributes, style properties and rgb(); skips none, currentColor and gradients", () => {
  const found = svgColours(SVG);
  assert.equal(found.get("#000000"), 2);
  assert.equal(found.get("#ff0000"), 1);
  assert.equal(found.get("#00ff00"), 1);
  assert.equal(found.size, 3);
  assert.equal(svgColours(null).size, 0);
});

test("recolourSvg replaces only mapped colours, in every spelling", () => {
  const out = recolourSvg(SVG, new Map([["#000000", "#e9ecef"]]));
  assert.ok(out.includes('fill="#e9ecef"'));
  assert.ok(out.includes("fill:#e9ecef"));
  assert.ok(out.includes('stroke="#FF0000"'));
  assert.ok(out.includes('fill="currentColor"'));
  assert.ok(out.includes("stroke:none"));
  assert.equal(recolourSvg(SVG, new Map()), SVG);
});

test("colourInventory counts stroke, fill, text and picture colours, most used first", () => {
  const els = [
    el("a", "rectangle", { strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff" }),
    el("b", "ellipse", { strokeColor: "#1E1E1E", backgroundColor: "transparent" }),
    el("t", "text", { strokeColor: "#e03131" }),
    el("g", "rectangle", { isDeleted: true, strokeColor: "#123456" }),
    el("i", "image", { fileId: "f1" }),
  ];
  const rows = colourInventory(els, { f1: file("f1", SVG) });
  assert.equal(rows[0].color, "#1e1e1e");
  assert.equal(rows[0].count, 2);
  assert.equal(rows.find((r) => r.color === "#000000").uses.svg, 2);
  assert.equal(rows.find((r) => r.color === "#e03131").uses.text, 1);
  assert.equal(rows.find((r) => r.color === "#a5d8ff").uses.background, 1);
  assert.ok(!rows.some((r) => r.color === "#123456"));
  assert.deepEqual(colourInventory([], {}), []);
  assert.deepEqual(canvasPalette(els, { f1: file("f1", SVG) }, 2).length, 2);
});

test("remapPlan changes strokes, fills and texts everywhere, keeps alpha, skips locked and deleted, and does not mutate", () => {
  const els = [
    el("a", "rectangle", { strokeColor: "#1e1e1e", backgroundColor: "#1e1e1e80" }),
    el("t", "text", { strokeColor: "#1e1e1e" }),
    el("l", "rectangle", { strokeColor: "#1e1e1e", locked: true }),
    el("d", "rectangle", { strokeColor: "#1e1e1e", isDeleted: true }),
    el("o", "rectangle", { strokeColor: "#e03131" }),
  ];
  const before = JSON.stringify(els);
  const plan = remapPlan(els, {}, new Map([["#1e1e1e", "#e9ecef"]]));
  assert.equal(JSON.stringify(els), before);
  assert.deepEqual([...plan.patches.keys()].sort(), ["a", "t"]);
  assert.equal(plan.patches.get("a").strokeColor, "#e9ecef");
  assert.equal(plan.patches.get("a").backgroundColor, "#e9ecef80");
  assert.equal(plan.elements, 2);
  assert.deepEqual(plan.newFiles, []);
  assert.equal(remapPlan(els, {}, new Map([["#1e1e1e", "#1e1e1e"]])).patches.size, 0);
});

test("remapPlan rewrites SVG pictures with a new file id; pictures sharing a file share the new file", () => {
  const files = { f1: file("f1", SVG), f2: file("f2", "<svg><rect fill=\"#abcdef\"/></svg>") };
  const els = [el("i1", "image", { fileId: "f1" }), el("i2", "image", { fileId: "f1" }), el("i3", "image", { fileId: "f2" }), el("p", "image", { fileId: "missing" })];
  const plan = remapPlan(els, files, { "#000000": "#ffffff" }, { now: 5 });
  assert.equal(plan.pictures, 2);
  assert.equal(plan.newFiles.length, 1);
  const nf = plan.newFiles[0];
  assert.notEqual(nf.id, "f1");
  assert.equal(nf.mimeType, "image/svg+xml");
  assert.equal(nf.created, 5);
  assert.ok(decodeSvgUrl(nf.dataURL).includes('fill="#ffffff"'));
  assert.equal(plan.patches.get("i1").fileId, nf.id);
  assert.equal(plan.patches.get("i2").fileId, nf.id);
  assert.ok(!plan.patches.has("i3"));
  assert.ok(files.f1.dataURL === b64(SVG), "old file untouched");
});

test("cleanMapping drops identity, unreadable and transparent entries", () => {
  const m = cleanMapping({ "#FFF": "#000", "#111111": "#111111", nope: "#fff", "#222222": "transparent" });
  assert.deepEqual([...m], [["#ffffff", "#000000"]]);
});

test("canvasSwapMapping sends inks that do not read on the canvas to the canvas foreground", () => {
  const rows = [{ color: "#1e1e1e" }, { color: "#000000" }, { color: "#e03131" }, { color: "#f8f9fa" }];
  const dark = canvasSwapMapping(rows, "#121212");
  assert.equal(dark.get("#1e1e1e"), "#e9ecef");
  assert.equal(dark.get("#000000"), "#e9ecef");
  assert.ok(!dark.has("#f8f9fa") && !dark.has("#e03131"));
  const light = canvasSwapMapping(rows, "#ffffff");
  assert.equal(light.get("#f8f9fa"), "#1e1e1e");
  assert.equal(canvasSwapMapping(rows, "bad").size, 0);
  assert.equal(isDarkCanvas("#121212"), true);
  assert.equal(isDarkCanvas("#ffffff"), false);
});

test("previewSvg draws shapes with the mapped colours and only validated colours", () => {
  const els = [
    el("a", "rectangle", { strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff" }),
    el("l", "line", { points: [[0, 0], [50, 20]], strokeColor: "javascript:alert(1)" }),
    el("t", "text", { strokeColor: "#1e1e1e" }),
    el("i", "image", { fileId: "f" }),
  ];
  const plain = previewSvg(els, new Map(), { canvas: "#ffffff" });
  assert.ok(plain.startsWith("<svg") && plain.endsWith("</svg>"));
  assert.ok(plain.includes('stroke="#1e1e1e"'));
  assert.ok(!plain.includes("javascript"));
  const mapped = previewSvg(els, new Map([["#1e1e1e", "#ff00ff"]]));
  assert.ok(mapped.includes("#ff00ff") && !mapped.includes('stroke="#1e1e1e"'));
  assert.ok(previewSvg([], new Map()).includes("<rect"));
  assert.match(previewSvg(els, null), /^<svg/);
});
