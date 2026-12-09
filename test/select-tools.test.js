import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  clampZoom, connectedIds, fitView, frameChildIds, gridPatch, idsOfType, invertIds, similarIds, stylePatch, textIds,
  typeCounts, zoomAboutCenter, boundsOf,
} from "../src/model/select-tools.js";

const el = (id, type = "rectangle", extra = {}) => ({ ...baseElement(id, type, 0, 0, 10, 10), ...extra });
const arrow = (id, from, to, extra = {}) => el(id, "arrow", { points: [[0, 0], [10, 0]], startBinding: from ? { elementId: from } : null, endBinding: to ? { elementId: to } : null, ...extra });
const label = (id, containerId) => el(id, "text", { containerId, text: id });
const freeze = (v) => JSON.parse(JSON.stringify(v));

test("typeCounts counts pickable elements, leaves out locked, deleted and bound text, and sorts by count", () => {
  const els = [el("a"), el("b"), el("c", "ellipse"), el("d", "ellipse", { locked: true }), el("e", "ellipse", { isDeleted: true }), label("t", "a"), el("f", "text")];
  const before = freeze(els);
  const counts = typeCounts(els);
  assert.deepEqual(counts.map((c) => c.label), ["Rectangles (2)", "Ellipses (1)", "Text (1)"]);
  assert.deepEqual(typeCounts(els, new Set(["a", "c"])).map((c) => c.label), ["Ellipses (1)", "Rectangles (1)"]);
  assert.deepEqual(typeCounts([]), []);
  assert.deepEqual(els, before);
});

test("idsOfType honours the scope", () => {
  const els = [el("a"), el("b"), el("c", "ellipse")];
  assert.deepEqual(idsOfType(els, "rectangle"), ["a", "b"]);
  assert.deepEqual(idsOfType(els, "rectangle", new Set(["b"])), ["b"]);
  assert.deepEqual(idsOfType(els, "arrow"), []);
});

test("similarIds matches the chosen properties, colours without case, and skips locked elements", () => {
  const ref = el("r", "rectangle", { strokeColor: "#AA0000", backgroundColor: "transparent", strokeWidth: 2, fontSize: 20 });
  const els = [ref, el("a", "rectangle", { strokeColor: "#aa0000", backgroundColor: "transparent", strokeWidth: 4 }),
    el("b", "ellipse", { strokeColor: "#aa0000", backgroundColor: "transparent" }), el("c", "rectangle", { strokeColor: "#aa0000", locked: true }),
    el("d", "rectangle", { strokeColor: "#000000" })];
  assert.deepEqual(similarIds(els, ref), ["r", "a"]);
  assert.deepEqual(similarIds(els, ref, ["stroke"]), ["r", "a", "b"]);
  assert.deepEqual(similarIds(els, ref, ["type", "stroke", "strokeWidth"]), ["r"]);
  assert.deepEqual(similarIds(els, ref, ["stroke"], new Set(["b"])), ["b"]);
  assert.deepEqual(similarIds(els, null), []);
});

test("similarIds in the same frame", () => {
  const ref = el("r", "rectangle", { frameId: "f" });
  const els = [ref, el("a", "ellipse", { frameId: "f" }), el("b", "ellipse"), el("c", "ellipse", { frameId: "g" })];
  assert.deepEqual(similarIds(els, ref, ["frame"]), ["r", "a"]);
});

test("invertIds picks the unlocked rest and lets bound text follow its container", () => {
  const els = [el("a"), el("b"), el("c", "rectangle", { locked: true }), el("d", "rectangle", { isDeleted: true }), label("t", "a"), label("u", "b")];
  assert.deepEqual(invertIds(els, ["a"]), ["b"]);
  assert.deepEqual(invertIds(els, new Set(["t"])), ["b"]);
  assert.deepEqual(invertIds(els, []), ["a", "b"]);
  assert.deepEqual(invertIds([], ["a"]), []);
});

test("connectedIds follows bindings both ways and stops at loops", () => {
  const els = [el("a"), el("b"), el("c"), el("x"), arrow("ab", "a", "b"), arrow("cb", "c", "b"), arrow("loop", "a", "a"), arrow("free", null, null), label("t", "a")];
  assert.deepEqual(new Set(connectedIds(els, ["a"])), new Set(["a", "b", "c", "ab", "cb", "loop"]));
  assert.deepEqual(new Set(connectedIds(els, ["cb"])), new Set(["a", "b", "c", "ab", "cb", "loop"]));
  assert.deepEqual(new Set(connectedIds(els, ["t"])), new Set(["a", "b", "c", "ab", "cb", "loop"]));
  assert.deepEqual(connectedIds(els, ["x"]), ["x"]);
  assert.deepEqual(connectedIds(els, ["free"]), ["free"]);
  assert.deepEqual(connectedIds(els, []), []);
  assert.deepEqual(connectedIds(els, ["nope"]), []);
});

test("connectedIds leaves locked elements out", () => {
  const els = [el("a"), el("b", "rectangle", { locked: true }), arrow("ab", "a", "b")];
  assert.deepEqual(new Set(connectedIds(els, ["a"])), new Set(["a", "ab"]));
});

test("frameChildIds and textIds", () => {
  const els = [el("f", "frame"), el("a", "rectangle", { frameId: "f" }), el("b", "rectangle", { frameId: "f", locked: true }), el("c"), label("t", "a"), el("g", "frame")];
  assert.deepEqual(frameChildIds(els, ["f"]), ["a"]);
  assert.deepEqual(frameChildIds(els, ["g"]), []);
  assert.deepEqual(frameChildIds(els, []), []);
  const more = [...els, el("free", "text"), el("lockedText", "text", { locked: true })];
  assert.deepEqual(new Set(textIds(more)), new Set(["a", "free"]));
  assert.deepEqual(textIds([]), []);
});

test("fitView centres the box with padding and clamps the zoom", () => {
  const v = fitView({ minX: 0, minY: 0, maxX: 400, maxY: 200 }, { width: 880, height: 600 }, 40);
  assert.equal(v.zoom, 2);
  assert.equal(v.scrollX, 880 / 2 / 2 - 200);
  assert.equal(v.scrollY, 600 / 2 / 2 - 100);
  const tiny = fitView({ minX: 5, minY: 5, maxX: 5, maxY: 5 }, { width: 800, height: 600 });
  assert.equal(tiny.zoom, 1);
  assert.equal(tiny.scrollX, 400 - 5);
  assert.equal(fitView({ minX: 0, minY: 0, maxX: 1, maxY: 1 }, { width: 800, height: 600 }).zoom, 30);
  assert.equal(fitView({ minX: 0, minY: 0, maxX: 1e6, maxY: 1e6 }, { width: 800, height: 600 }).zoom, 0.1);
  const thin = fitView({ minX: 0, minY: 0, maxX: 100, maxY: 0 }, { width: 840, height: 600 }, 40);
  assert.equal(thin.zoom, 7.6);
  for (const n of Object.values(v)) assert.ok(Number.isFinite(n));
});

test("fitView with no bounds, a zero canvas or a tiny canvas never yields NaN", () => {
  assert.equal(fitView(null, { width: 800, height: 600 }), null);
  assert.equal(fitView({ minX: 0, minY: 0, maxX: 1, maxY: 1 }, { width: 0, height: 600 }), null);
  assert.equal(fitView({ minX: NaN, minY: 0, maxX: 1, maxY: 1 }, { width: 10, height: 10 }), null);
  const small = fitView({ minX: 0, minY: 0, maxX: 100, maxY: 100 }, { width: 50, height: 50 }, 40);
  for (const n of Object.values(small)) assert.ok(Number.isFinite(n));
  assert.ok(small.zoom >= 0.1);
});

test("boundsOf wraps the live elements and is null when there are none", () => {
  assert.deepEqual(boundsOf([el("a"), el("b", "rectangle", { x: 20, y: 30 })]), { minX: 0, minY: 0, maxX: 30, maxY: 40 });
  assert.equal(boundsOf([]), null);
  assert.equal(boundsOf([el("a", "rectangle", { isDeleted: true })]), null);
});

test("zoomAboutCenter keeps the scene point at the canvas centre fixed", () => {
  const state = { zoom: { value: 1 }, scrollX: 100, scrollY: -50, width: 800, height: 600 };
  const out = zoomAboutCenter(state, 2);
  assert.equal(out.zoom.value, 2);
  const centre = (z, sx, sy) => [800 / 2 / z - sx, 600 / 2 / z - sy];
  assert.deepEqual(centre(2, out.scrollX, out.scrollY), centre(1, 100, -50));
  assert.equal(zoomAboutCenter(state, 100).zoom.value, 30);
  assert.equal(zoomAboutCenter(state, 0).zoom.value, 0.1);
  const empty = zoomAboutCenter({}, 2);
  for (const n of [empty.scrollX, empty.scrollY, empty.zoom.value]) assert.ok(Number.isFinite(n));
  assert.equal(clampZoom(NaN), 1);
});

test("gridPatch validates and rounds", () => {
  assert.deepEqual(gridPatch({ size: 24.4, step: 4, show: true }), { gridSize: 24, gridStep: 4, gridModeEnabled: true });
  assert.deepEqual(gridPatch({ size: 20, step: 5, show: false }), { gridSize: 20, gridStep: 5, gridModeEnabled: false });
  assert.equal(gridPatch({ size: 0, step: 5, show: true }), null);
  assert.equal(gridPatch({ size: 20, step: 99, show: true }), null);
  assert.equal(gridPatch({ size: 5000, step: 5, show: true }), null);
  assert.deepEqual(gridPatch({ show: true }), { gridSize: 20, gridStep: 5, gridModeEnabled: true });
});

test("stylePatch copies the style, with text, roundness and arrowhead extras", () => {
  const rect = el("r", "rectangle", { strokeColor: "#111111", backgroundColor: "#eeeeee", fillStyle: "hachure", strokeWidth: 4, strokeStyle: "dashed", roughness: 2, opacity: 60, roundness: { type: 3 } });
  const before = freeze(rect);
  const p = stylePatch(rect);
  assert.equal(p.currentItemStrokeColor, "#111111");
  assert.equal(p.currentItemBackgroundColor, "#eeeeee");
  assert.equal(p.currentItemFillStyle, "hachure");
  assert.equal(p.currentItemStrokeWidth, 4);
  assert.equal(p.currentItemStrokeStyle, "dashed");
  assert.equal(p.currentItemRoughness, 2);
  assert.equal(p.currentItemOpacity, 60);
  assert.equal(p.currentItemRoundness, "round");
  assert.ok(!("currentItemFontSize" in p));
  assert.deepEqual(rect, before);
  assert.equal(stylePatch(el("s", "rectangle", { roundness: null })).currentItemRoundness, "sharp");
  const t = stylePatch(el("t", "text", { fontSize: 28, fontFamily: 2, textAlign: "center" }));
  assert.deepEqual([t.currentItemFontSize, t.currentItemFontFamily, t.currentItemTextAlign], [28, 2, "center"]);
  assert.ok(!("currentItemRoundness" in t));
  const a = stylePatch(arrow("a", null, null, { startArrowhead: "dot", endArrowhead: "triangle" }));
  assert.deepEqual([a.currentItemStartArrowhead, a.currentItemEndArrowhead], ["dot", "triangle"]);
  assert.equal(stylePatch(null), null);
});
