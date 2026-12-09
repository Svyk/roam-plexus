import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  duplicateImage, fitIntoFramePatch, imageMimeOf, invertPixels, liveTargets, naturalSizeOf, originalSizePatch,
  replacePatch, restoreRatioPatch, svgDataURLFromText, svgTextFromDataURL, toggleSvgInvert,
} from "../src/model/image-tools.js";

const image = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "image", x, y, w, h), fileId: `f-${id}`, status: "saved", scale: [1, 1], crop: null, ...extra });
const finite = (patch) => Object.values(patch).every((v) => typeof v !== "number" || Number.isFinite(v));

test("original size keeps the centre and takes the loaded size", () => {
  const el = image("a", 100, 100, 200, 100);
  const patch = originalSizePatch(el, { width: 400, height: 300 });
  assert.deepEqual(patch, { x: 0, y: 0, width: 400, height: 300 });
  assert.ok(finite(patch));
});

test("a crop sets the natural size and wins over the loaded size", () => {
  const el = image("a", 0, 0, 50, 50, { crop: { x: 10, y: 10, width: 120, height: 80, naturalWidth: 500, naturalHeight: 400 } });
  assert.deepEqual(naturalSizeOf(el, { width: 500, height: 400 }), { width: 120, height: 80 });
  assert.deepEqual(originalSizePatch(el), { x: -35, y: -15, width: 120, height: 80 });
});

test("original size without any size gives nothing, and a zero loaded size is refused", () => {
  assert.equal(originalSizePatch(image("a", 0, 0, 10, 10)), null);
  assert.equal(originalSizePatch(image("a", 0, 0, 10, 10), { width: 0, height: 5 }), null);
  assert.equal(originalSizePatch(null), null);
});

test("restore ratio keeps the width and the centre", () => {
  const el = image("a", 0, 0, 200, 200);
  const patch = restoreRatioPatch(el, { width: 400, height: 100 });
  assert.deepEqual(patch, { x: 0, y: 75, width: 200, height: 50 });
});

test("restore ratio ignores zero width and leaves the angle out of the patch", () => {
  assert.equal(restoreRatioPatch(image("a", 0, 0, 0, 10), { width: 4, height: 4 }), null);
  assert.ok(!("angle" in restoreRatioPatch(image("a", 0, 0, 10, 10, { angle: 1 }), { width: 4, height: 2 })));
});

test("duplicate gets a new id, file and offset, drops bound elements, keeps crop, group and frame", () => {
  const crop = { x: 1, y: 2, width: 3, height: 4, naturalWidth: 10, naturalHeight: 10 };
  const el = image("a", 10, 20, 30, 40, { crop, groupIds: ["g"], frameId: "fr", angle: 0.5, opacity: 40, link: "http://x", boundElements: [{ id: "t", type: "arrow" }], version: 7 });
  const copy = duplicateImage(el, { id: "b", fileId: "f2" });
  assert.equal(copy.id, "b");
  assert.equal(copy.fileId, "f2");
  assert.equal(copy.x, 34);
  assert.equal(copy.y, 44);
  assert.equal(copy.boundElements, null);
  assert.deepEqual(copy.crop, crop);
  assert.deepEqual(copy.groupIds, ["g"]);
  assert.equal(copy.frameId, "fr");
  assert.equal(copy.angle, 0.5);
  assert.equal(copy.opacity, 40);
  assert.equal(copy.link, "http://x");
  assert.equal(copy.version, 1);
  assert.equal(el.id, "a");
  assert.equal(el.x, 10);
  assert.equal(el.boundElements.length, 1);
});

test("fit into frame scales with padding and centres", () => {
  const frame = { ...baseElement("fr", "frame", 100, 100, 400, 200) };
  const patch = fitIntoFramePatch(image("a", 0, 0, 100, 100), frame);
  assert.equal(patch.width, 168);
  assert.equal(patch.height, 168);
  assert.equal(patch.x, 300 - 84);
  assert.equal(patch.y, 200 - 84);
});

test("fit into frame handles a rotated image, tiny frames and zero sizes", () => {
  const frame = { ...baseElement("fr", "frame", 0, 0, 200, 200) };
  const turned = fitIntoFramePatch(image("a", 0, 0, 100, 50, { angle: Math.PI / 2 }), frame);
  assert.ok(finite(turned));
  assert.ok(Math.abs(turned.width - 168) < 1e-6);
  assert.ok(Math.abs(turned.height - 84) < 1e-6);
  assert.equal(fitIntoFramePatch(image("a", 0, 0, 100, 50), { ...frame, width: 30 }), null);
  assert.equal(fitIntoFramePatch(image("a", 0, 0, 0, 50), frame), null);
  assert.equal(fitIntoFramePatch(image("a", 0, 0, 10, 10), null), null);
});

test("replace keeps centre and width, follows the new ratio and clears the crop", () => {
  const el = image("a", 0, 0, 100, 100, { crop: { x: 0, y: 0, width: 5, height: 5, naturalWidth: 9, naturalHeight: 9 } });
  assert.deepEqual(replacePatch(el, { fileId: "n", width: 200, height: 50 }), { x: 0, y: 37.5, width: 100, height: 25, fileId: "n", crop: null });
  assert.equal(replacePatch(el, { fileId: "n", width: 0, height: 5 }), null);
});

test("invertPixels flips RGB, keeps alpha, copies and tolerates a ragged tail", () => {
  const src = Uint8ClampedArray.from([0, 10, 255, 77, 200, 100, 50, 0, 9]);
  const out = invertPixels(src);
  assert.deepEqual([...out.slice(0, 8)], [255, 245, 0, 77, 55, 155, 205, 0]);
  assert.equal(out[8], 9);
  assert.deepEqual([...src.slice(0, 4)], [0, 10, 255, 77]);
  assert.equal(invertPixels(null).length, 0);
});

test("svg invert adds the filter and a second run restores the exact text", () => {
  const text = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="5" height="5"/></svg>';
  const once = toggleSvgInvert(text);
  assert.match(once, /feColorMatrix/);
  assert.match(once, /<g id="plexus-invert-wrap" filter="url\(#plexus-invert\)"><rect/);
  assert.equal(toggleSvgInvert(once), text);
});

test("svg invert refuses text that is not a usable svg", () => {
  assert.equal(toggleSvgInvert("<p>x</p>"), null);
  assert.equal(toggleSvgInvert(null), null);
  assert.equal(toggleSvgInvert('<svg width="1"/>'), null);
});

test("svg data URLs round-trip in base64 and in percent encoding, with non-ASCII text", () => {
  const text = "<svg><text>héllo ✓</text></svg>";
  assert.equal(svgTextFromDataURL(svgDataURLFromText(text)), text);
  assert.equal(svgTextFromDataURL(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`), text);
  assert.equal(svgTextFromDataURL("data:image/png;base64,AAAA"), null);
  assert.equal(svgTextFromDataURL(undefined), null);
});

test("mime comes from the type or the extension and unknown files are refused", () => {
  assert.equal(imageMimeOf({ type: "image/webp", name: "a" }), "image/webp");
  assert.equal(imageMimeOf({ type: "", name: "A.JPG" }), "image/jpeg");
  assert.equal(imageMimeOf({ type: "application/pdf", name: "a.pdf" }), null);
});

test("liveTargets drops locked, deleted, missing and non-image elements", () => {
  const scene = [image("a", 0, 0, 1, 1), image("b", 0, 0, 1, 1, { locked: true }), image("c", 0, 0, 1, 1, { isDeleted: true }), baseElement("d", "rectangle", 0, 0, 1, 1)];
  assert.deepEqual(liveTargets(scene, ["a", "b", "c", "d", "zz"]).map((e) => e.id), ["a"]);
});
