import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  adjustPatch, cleanPatch, fillOpacityPatch, fillStylePatch, formatColor, hslToRgb, invertColor, invertPatch, labelPatch,
  mapColor, markerFrame, parseColor, rgbToHsl, roughnessPatch, scaleToward, shapeChoices, shapePatch, shiftColor,
  stepLightness, stepPatch, strokeWidthPatch, withAlpha,
} from "../src/model/style-tools.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 60), ...extra });
const finite = (v) => !JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? "BAD" : x)).includes("BAD");

test("parseColor reads 3, 4, 6 and 8 digit hex, names, and rejects the rest", () => {
  assert.deepEqual(parseColor("#fff"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor("#f008"), { r: 255, g: 0, b: 0, a: 0x88 / 255 });
  assert.deepEqual(parseColor("#1E1E1E"), { r: 30, g: 30, b: 30, a: 1 });
  assert.equal(parseColor("#11223380").a, 0x80 / 255);
  assert.deepEqual(parseColor("Navy"), { r: 0, g: 0, b: 128, a: 1 });
  for (const bad of ["transparent", "", "#12", "#12345", "rgb(1,2,3)", "notacolour", null, undefined, 5]) assert.equal(parseColor(bad), null);
});

test("formatColor writes #rrggbb, or #rrggbbaa below full alpha", () => {
  assert.equal(formatColor({ r: 255, g: 0, b: 16, a: 1 }), "#ff0010");
  assert.equal(formatColor({ r: 255, g: 0, b: 16, a: 0.5 }), "#ff001080");
  assert.equal(formatColor({ r: 300, g: -4, b: 0 }), "#ff0000");
});

test("hsl round trip stays within one step for a spread of colours", () => {
  for (const [r, g, b] of [[0, 0, 0], [255, 255, 255], [255, 0, 0], [30, 30, 30], [12, 200, 77], [200, 100, 50], [128, 128, 128]]) {
    const { h, s, l } = rgbToHsl(r, g, b);
    const back = hslToRgb(h, s, l);
    assert.ok(Math.abs(back.r - r) <= 1 && Math.abs(back.g - g) <= 1 && Math.abs(back.b - b) <= 1, `${r},${g},${b}`);
  }
  assert.deepEqual(rgbToHsl(255, 0, 0), { h: 0, s: 100, l: 50 });
});

test("mapColor leaves transparent and unknown colours alone and never throws", () => {
  const boom = () => { throw new Error("x"); };
  assert.equal(mapColor("transparent", boom), "transparent");
  assert.equal(mapColor("hotpink", boom), "hotpink");
  assert.equal(mapColor("#ff0000", boom), "#ff0000");
  assert.equal(mapColor("#ff0000", () => ({ h: NaN, s: 1, l: 1 })), "#ff0000");
});

test("scaleToward moves toward the end by a share of the remaining distance", () => {
  assert.equal(scaleToward(50, 100), 100);
  assert.equal(scaleToward(50, -100), 0);
  assert.equal(scaleToward(50, 50), 75);
  assert.equal(scaleToward(50, -50), 25);
  assert.equal(scaleToward(50, 0), 50);
  assert.equal(scaleToward(50, 999), 100);
  assert.equal(scaleToward(NaN, 10), 10);
});

test("shiftColor: hue wraps, lightness reaches white and black, alpha is kept", () => {
  assert.equal(shiftColor("#ff0000", { hue: 120 }), "#00ff00");
  assert.equal(shiftColor("#ff0000", { hue: -120 }), "#0000ff");
  assert.equal(shiftColor("#336699", { lightness: 100 }), "#ffffff");
  assert.equal(shiftColor("#336699", { lightness: -100 }), "#000000");
  const g = parseColor(shiftColor("#336699", { saturation: -100 }));
  assert.ok(Math.abs(g.r - g.g) <= 1 && Math.abs(g.g - g.b) <= 1);
  assert.equal(shiftColor("#ff000080", { hue: 120 }), "#00ff0080");
  assert.equal(shiftColor("transparent", { hue: 90 }), "transparent");
});

test("stepLightness clamps and invertColor mirrors lightness", () => {
  assert.equal(stepLightness("#ffffff", 10), "#ffffff");
  assert.equal(stepLightness("#000000", -10), "#000000");
  assert.equal(stepLightness("#808080", 10), "#9a9a9a");
  assert.equal(invertColor("#ffffff"), "#000000");
  assert.equal(invertColor("#000000"), "#ffffff");
  assert.equal(invertColor("#ff0000"), "#ff0000");
  assert.equal(invertColor("#ffcccc80"), "#33000080");
  assert.equal(invertColor("transparent"), "transparent");
});

test("withAlpha sets the alpha channel and 100 writes a plain colour", () => {
  assert.equal(withAlpha("#ff0000", 50), "#ff000080");
  assert.equal(withAlpha("#ff000080", 100), "#ff0000");
  assert.equal(withAlpha("#ff0000", 0), "#ff000000");
  assert.equal(withAlpha("#ff0000", 250), "#ff0000");
  assert.equal(withAlpha("transparent", 50), "transparent");
  assert.equal(withAlpha("#ff0000", NaN), "#ff0000");
});

test("cleanPatch drops unchanged keys and same-looking colours", () => {
  const a = el("a", "rectangle", { strokeColor: "#fff" });
  assert.equal(cleanPatch(a, { strokeColor: "#ffffff" }), null);
  assert.deepEqual(cleanPatch(a, { strokeColor: "#000000", opacity: 100 }), { strokeColor: "#000000" });
  assert.equal(cleanPatch(a, null), null);
});

test("adjustPatch applies to the chosen side, scales opacity and skips locked, images and no-ops", () => {
  const a = el("a", "rectangle", { strokeColor: "#ff0000", backgroundColor: "#ff0000", opacity: 50 });
  const both = adjustPatch(a, { target: "both", hue: 120, opacity: 50 });
  assert.deepEqual(both, { strokeColor: "#00ff00", backgroundColor: "#00ff00", opacity: 75 });
  assert.deepEqual(adjustPatch(a, { target: "stroke", hue: 120 }), { strokeColor: "#00ff00" });
  assert.deepEqual(adjustPatch(a, { target: "background", hue: 120 }), { backgroundColor: "#00ff00" });
  assert.equal(adjustPatch(a, {}), null);
  assert.equal(adjustPatch({ ...a, locked: true }, { hue: 10 }), null);
  assert.equal(adjustPatch(a, { opacity: -100 }).opacity, 0);
  const img = el("i", "image", { strokeColor: "#ff0000", opacity: 100 });
  assert.deepEqual(adjustPatch(img, { hue: 120, opacity: -50 }), { opacity: 50 });
  assert.equal(adjustPatch(el("t", "rectangle", { backgroundColor: "transparent", strokeColor: "transparent" }), { hue: 90 }), null);
  assert.ok(finite(both));
});

test("adjustPatch does not mutate its input", () => {
  const a = Object.freeze(el("a", "rectangle", { strokeColor: "#ff0000" }));
  assert.doesNotThrow(() => adjustPatch(a, { hue: 30 }));
});

test("stepPatch darkens and lightens one side, skips transparent fills", () => {
  const a = el("a", "rectangle", { strokeColor: "#808080", backgroundColor: "#808080" });
  assert.deepEqual(stepPatch(a, "background", -10), { backgroundColor: "#676767" });
  assert.deepEqual(stepPatch(a, "stroke", 10), { strokeColor: "#9a9a9a" });
  assert.equal(stepPatch(el("b", "rectangle"), "background", 10), null);
  assert.equal(stepPatch(el("c", "rectangle", { backgroundColor: "#ffffff" }), "background", 10), null);
  assert.equal(stepPatch({ ...a, locked: true }, "stroke", 10), null);
  assert.equal(stepPatch(null, "stroke", 10), null);
});

test("fillOpacityPatch writes the alpha channel and ignores transparent fills", () => {
  const a = el("a", "ellipse", { backgroundColor: "#ff0000" });
  assert.deepEqual(fillOpacityPatch(a, 50), { backgroundColor: "#ff000080" });
  assert.deepEqual(fillOpacityPatch({ ...a, backgroundColor: "#ff000080" }, 100), { backgroundColor: "#ff0000" });
  assert.equal(fillOpacityPatch(el("b", "ellipse"), 50), null);
  assert.equal(fillOpacityPatch({ ...a, locked: true }, 50), null);
});

test("invertPatch flips both colours and keeps transparent", () => {
  const a = el("a", "rectangle", { strokeColor: "#1e1e1e", backgroundColor: "transparent" });
  const p = invertPatch(a);
  assert.deepEqual(Object.keys(p), ["strokeColor"]);
  assert.equal(p.strokeColor, "#e1e1e1");
  assert.equal(invertPatch({ ...a, locked: true }), null);
});

test("strokeWidthPatch clamps, skips text, images, locked and non-finite", () => {
  const a = el("a", "rectangle", { strokeWidth: 2 });
  assert.deepEqual(strokeWidthPatch(a, 8), { strokeWidth: 8 });
  assert.deepEqual(strokeWidthPatch(a, 100), { strokeWidth: 40 });
  assert.deepEqual(strokeWidthPatch(a, 0), { strokeWidth: 0.25 });
  assert.equal(strokeWidthPatch(a, 2), null);
  assert.equal(strokeWidthPatch(a, NaN), null);
  assert.equal(strokeWidthPatch(el("t", "text"), 8), null);
  assert.equal(strokeWidthPatch(el("i", "image"), 8), null);
  assert.equal(strokeWidthPatch({ ...a, locked: true }, 8), null);
});

test("fillStylePatch and roughnessPatch validate their values", () => {
  const a = el("a", "rectangle", { fillStyle: "solid", roughness: 0 });
  assert.deepEqual(fillStylePatch(a, "zigzag-line"), { fillStyle: "zigzag-line" });
  assert.equal(fillStylePatch(a, "solid"), null);
  assert.equal(fillStylePatch(a, "bogus"), null);
  assert.equal(fillStylePatch(el("t", "text"), "dots"), null);
  assert.deepEqual(roughnessPatch(a, 3), { roughness: 3 });
  assert.equal(roughnessPatch(a, 0), null);
  assert.equal(roughnessPatch(a, NaN), null);
  assert.deepEqual(roughnessPatch(a, 9), { roughness: 3 });
});

test("shapeChoices lists only what applies", () => {
  const box = el("a", "rectangle");
  const line = el("l", "line", { points: [[0, 0], [10, 10]] });
  const elbow = el("e", "arrow", { elbowed: true, points: [[0, 0], [10, 10]] });
  assert.deepEqual(shapeChoices([box]).map((c) => c.id), ["rectangle", "diamond", "ellipse"]);
  assert.deepEqual(shapeChoices([line]).map((c) => c.id), ["line", "arrow", "sharp", "curved"]);
  assert.equal(shapeChoices([box, line]).length, 7);
  assert.deepEqual(shapeChoices([elbow, el("t", "text")]), []);
  assert.deepEqual(shapeChoices([{ ...box, locked: true }]), []);
  assert.deepEqual(shapeChoices([]), []);
});

test("shapePatch changes box types and resets roundness by the old shape", () => {
  const rounded = el("a", "rectangle", { roundness: { type: 3 } });
  const sharp = el("b", "rectangle", { roundness: null });
  assert.deepEqual(shapePatch(rounded, "diamond"), { type: "diamond", roundness: { type: 2 } });
  assert.deepEqual(shapePatch(sharp, "diamond"), { type: "diamond", roundness: null });
  assert.deepEqual(shapePatch(rounded, "ellipse"), { type: "ellipse", roundness: null });
  assert.deepEqual(shapePatch(el("d", "diamond", { roundness: { type: 2 } }), "rectangle"), { type: "rectangle", roundness: { type: 3 } });
  assert.deepEqual(shapePatch(el("e", "ellipse"), "rectangle"), { type: "rectangle", roundness: null });
  assert.equal(shapePatch(rounded, "rectangle"), null);
  assert.equal(shapePatch(el("t", "text"), "rectangle"), null);
  assert.equal(shapePatch({ ...rounded, locked: true }, "ellipse"), null);
  assert.equal(shapePatch(rounded, "line"), null);
});

test("shapePatch switches lines and arrows and sets sharp or curved", () => {
  const line = el("l", "line", { points: [[0, 0], [10, 10]], roundness: null });
  const arrow = el("a", "arrow", { points: [[0, 0], [10, 10]], roundness: { type: 2 }, endArrowhead: "triangle", startArrowhead: "dot" });
  assert.deepEqual(shapePatch(line, "arrow"), { type: "arrow", startArrowhead: null, endArrowhead: "arrow" });
  assert.deepEqual(shapePatch(arrow, "line"), { type: "line", startArrowhead: null, endArrowhead: null, startBinding: null, endBinding: null, boundElements: null });
  assert.equal(shapePatch(line, "line"), null);
  assert.equal(shapePatch(arrow, "arrow"), null);
  assert.deepEqual(shapePatch(arrow, "sharp"), { roundness: null });
  assert.equal(shapePatch(line, "sharp"), null);
  assert.deepEqual(shapePatch(line, "curved"), { roundness: { type: 2 } });
  assert.equal(shapePatch(arrow, "curved"), null);
  assert.equal(shapePatch({ ...arrow, elbowed: true }, "line"), null);
  assert.equal(shapePatch(el("r", "rectangle"), "curved"), null);
});

test("labelPatch keeps a label centred, also in a rotated container", () => {
  const box = el("a", "rectangle", { x: 0, y: 0, width: 100, height: 60 });
  const text = el("t", "text", { width: 40, height: 20, textAlign: "center", verticalAlign: "middle", containerId: "a" });
  const p = labelPatch(box, text);
  assert.ok(Math.abs(p.x + 20 - 50) < 1e-6 && Math.abs(p.y + 10 - 30) < 1e-6);
  const turned = labelPatch({ ...box, x: 10, y: 20, angle: Math.PI / 2 }, text);
  assert.ok(Math.abs(turned.x + 20 - 60) < 1e-6 && Math.abs(turned.y + 10 - 50) < 1e-6);
  assert.ok(finite(turned));
  assert.equal(labelPatch(null, text), null);
  assert.equal(labelPatch(box, null), null);
});

const ctx = () => { let n = 0; return { newId: () => `id${++n}`, measure: (t, s) => t.length * s * 0.5, center: { x: 100, y: 50 } }; };

test("markerFrame pads the selection bounds and puts the label above the top-left corner", () => {
  const sel = [el("a", "rectangle", { x: 100, y: 200, width: 50, height: 40 }), el("b", "rectangle", { x: 300, y: 260, width: 20, height: 20 })];
  const before = JSON.stringify(sel);
  const [rect, text] = markerFrame(sel, ctx());
  assert.equal(JSON.stringify(sel), before);
  assert.deepEqual([rect.x, rect.y, rect.width, rect.height], [70, 170, 280, 140]);
  assert.equal(rect.strokeColor, "#868e96");
  assert.equal(rect.strokeStyle, "dashed");
  assert.equal(rect.backgroundColor, "transparent");
  assert.equal(rect.roughness, 0);
  assert.equal(rect.locked, false);
  assert.deepEqual(rect.customData, { plexusMarker: true });
  assert.equal(text.type, "text");
  assert.equal(text.text, "Marker");
  assert.equal(text.x, 70);
  assert.ok(text.y + text.height <= rect.y);
  assert.deepEqual(rect.groupIds, text.groupIds);
  assert.equal(rect.groupIds.length, 1);
  assert.equal(text.width, 48);
  assert.ok(finite([rect, text]));
});

test("markerFrame without a selection is 400 by 300 around the centre; deleted-only counts as empty, locked counts as bounds", () => {
  const [rect] = markerFrame([], ctx());
  assert.deepEqual([rect.x, rect.y, rect.width, rect.height], [-100, -100, 400, 300]);
  const [r2] = markerFrame([el("d", "rectangle", { isDeleted: true })], ctx());
  assert.equal(r2.width, 400);
  const [r3] = markerFrame([el("l", "rectangle", { x: 0, y: 0, width: 10, height: 10, locked: true })], ctx());
  assert.equal(r3.width, 70);
});

test("markerFrame handles a zero-size element and refuses non-finite input", () => {
  const [rect] = markerFrame([el("z", "rectangle", { x: 5, y: 5, width: 0, height: 0 })], ctx());
  assert.deepEqual([rect.width, rect.height], [60, 60]);
  assert.equal(markerFrame([], { ...ctx(), measure: () => NaN }), null);
  assert.equal(markerFrame([], { ...ctx(), center: { x: NaN, y: 0 } }), null);
});
