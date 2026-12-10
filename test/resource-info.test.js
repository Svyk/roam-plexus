import assert from "node:assert/strict";
import test from "node:test";

import { elementsSize, formatEditTime, imageHeader, resourceInfo } from "../src/model/resource-info.js";

const box = (id, x, y, w, h, extra = {}) => ({ id, type: "rectangle", x, y, width: w, height: h, isDeleted: false, ...extra });
const row = (info, label) => info.rows.find((r) => r.label === label);

// 1x1 PNG, a 3x2 GIF and a tiny JPEG header with a 7x5 frame
const PNG_1X1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const GIF_3X2 = `data:image/gif;base64,${Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 3, 0, 2, 0, 0, 0, 0]).toString("base64")}`;
const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 5, 0, 7, 1, 1, 0x11, 0]).toString("base64")}`;

test("formatEditTime is 24-hour local time and empty for nothing", () => {
  const d = new Date(2026, 11, 10, 7, 5);
  assert.equal(formatEditTime(d.getTime()), "2026-12-10 07:05");
  assert.equal(formatEditTime(0), "");
  assert.equal(formatEditTime(NaN), "");
  assert.equal(formatEditTime(undefined), "");
});

test("elementsSize counts live elements and measures their box; nothing live gives no size", () => {
  assert.deepEqual(elementsSize([box("a", 0, 0, 100, 50), box("b", 200, 100, 50, 50), box("c", 9, 9, 9, 9, { isDeleted: true })]), { count: 2, width: 250, height: 150 });
  assert.deepEqual(elementsSize([]), { count: 0, width: null, height: null });
  assert.deepEqual(elementsSize(null), { count: 0, width: null, height: null });
});

test("imageHeader reads the pixel size and type of PNG, GIF and JPEG data URLs and survives junk", () => {
  assert.deepEqual(imageHeader(PNG_1X1), { type: "PNG", width: 1, height: 1 });
  assert.deepEqual(imageHeader(GIF_3X2), { type: "GIF", width: 3, height: 2 });
  assert.deepEqual(imageHeader(JPEG), { type: "JPEG", width: 7, height: 5 });
  assert.deepEqual(imageHeader("data:image/svg+xml;utf8,<svg/>"), { type: "SVG", width: null, height: null });
  assert.equal(imageHeader("nope"), null);
  assert.equal(imageHeader(undefined), null);
  assert.equal(imageHeader("data:image/png;base64,@@@@")?.width ?? null, null);
});

test("a drawing: page link, last edit, element count, size; Open and the block reference", () => {
  const when = new Date(2026, 11, 10, 14, 5).getTime();
  const info = resourceInfo(
    { kind: "drawing", id: "abc123xyz", name: "Plan", meta: "Garden", editTime: when },
    { elementsOf: () => [box("a", 0, 0, 100, 50), box("b", 100, 0, 100, 50)], pageOf: (it) => ({ title: it.meta, uid: "pg1" }) },
  );
  assert.equal(info.title, "Plan");
  assert.deepEqual(row(info, "Page"), { label: "Page", value: "Garden", link: { title: "Garden", uid: "pg1" } });
  assert.equal(row(info, "Last edit").value, "2026-12-10 14:05");
  assert.equal(row(info, "Elements").value, "2");
  assert.equal(row(info, "Size").value, "200 × 50 canvas units");
  assert.equal(info.open, true);
  assert.equal(info.reference, "((abc123xyz))");
});

test("a frame and an image of this drawing; an image shows its pixel size and type", () => {
  const frame = resourceInfo({ kind: "frame", id: "f1", name: "Slide", frame: { width: 640.4, height: 360 }, children: [box("a", 0, 0, 1, 1)] });
  assert.equal(row(frame, "Where").value, "This drawing");
  assert.equal(row(frame, "Size").value, "640 × 360 canvas units");
  assert.equal(row(frame, "Elements").value, "1");
  assert.equal(frame.open, true);
  assert.equal(frame.reference, null);
  const img = resourceInfo({ kind: "image", id: "i1", name: "Image 1", bbox: [10, 10, 110, 60], dataURL: PNG_1X1 });
  assert.equal(row(img, "Size").value, "100 × 50 canvas units");
  assert.equal(row(img, "Pixels").value, "1 × 1");
  assert.equal(row(img, "Type").value, "PNG");
  const unloaded = resourceInfo({ kind: "image", id: "i2", name: "Image 2", bbox: [0, 0, 5, 5], dataURL: null });
  assert.equal(row(unloaded, "Pixels").value, "Not loaded yet");
});

test("an icon names its set and shows the size and element count when placed; it has no Open and no reference", () => {
  const info = resourceInfo({ kind: "icon", id: "arrow-right", name: "arrow right" }, { elementsOf: () => [box("a", 0, 0, 96, 96), box("b", 10, 10, 20, 20)] });
  assert.match(row(info, "Where").value, /Lucide/);
  assert.equal(row(info, "Size").value, "96 × 96 canvas units");
  assert.equal(row(info, "Elements").value, "2");
  assert.equal(info.open, false);
  assert.equal(info.reference, null);
});

test("a library shape: the page library links to its page; a device shape names This device; a framework is built in", () => {
  const els = () => [box("a", 0, 0, 30, 40)];
  const page = resourceInfo({ kind: "library", source: "page", name: "Up", library: "Arrows", blockUid: "blk000001", editTime: new Date(2026, 0, 2, 3, 4).getTime() }, { elementsOf: els });
  assert.deepEqual(row(page, "Library"), { label: "Library", value: "Arrows", link: { title: "Plexus/Libraries/Arrows", uid: null } });
  assert.equal(row(page, "Last edit").value, "2026-01-02 03:04");
  assert.equal(page.reference, "((blk000001))");
  assert.equal(page.open, true);
  const device = resourceInfo({ kind: "library", source: "library", name: "Pump", library: "This device" }, { elementsOf: els });
  assert.equal(row(device, "Library").value, "This device");
  assert.equal(device.open, false);
  assert.equal(device.reference, null);
  assert.equal(row(device, "Size").value, "30 × 40 canvas units");
  const fw = resourceInfo({ kind: "library", source: "framework", name: "SWOT" }, { elementsOf: () => null });
  assert.equal(row(fw, "Kind").value, "Framework");
  assert.equal(row(fw, "Where").value, "Built-in frameworks");
  assert.equal(row(fw, "Size"), undefined);
});

test("a page item has a [[Title]] reference and a link; an unknown kind still shows its name; a failing read is survived", () => {
  const page = resourceInfo({ kind: "page", id: "pg9", name: "Garden", title: "Garden" });
  assert.equal(page.reference, "[[Garden]]");
  assert.equal(page.open, true);
  assert.equal(row(page, "Page").link.title, "Garden");
  assert.equal(row(page, "Kind").value, "Page");
  assert.equal(row(resourceInfo({ kind: "page", id: "d1", name: "December 10th, 2026", title: "December 10th, 2026", daily: true }), "Kind").value, "Daily page");
  const odd = resourceInfo({ kind: "mystery", name: "" });
  assert.equal(odd.title, "Untitled");
  assert.equal(row(odd, "Kind").value, "mystery");
  const broken = resourceInfo({ kind: "drawing", id: "d1", name: "X", meta: "P" }, { elementsOf: () => { throw new Error("boom"); } });
  assert.equal(row(broken, "Elements"), undefined);
  assert.equal(broken.reference, "((d1))");
});
