import assert from "node:assert/strict";
import test from "node:test";

import { clipCovers, frameMemberIds } from "../src/model/frame-clip.js";
import { baseElement, embedCardLabel, makeEmbedAnchor } from "../src/model/embeds.js";
import { optionsPatch } from "../src/model/refdisplay.js";
import { geometryKey, parseRegion, serializeRegion } from "../src/model/region.js";
import { regionSceneBBox } from "../src/model/scene.js";
import { pngSize } from "../src/model/viewer-tools.js";

const frame = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), ...extra });
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });

test("a clipped frame crop is exactly the frame box, whatever sticks out of it", () => {
  const els = [frame("f1", 100, 100, 300, 200), rect("in", 120, 120, 50, 50, { frameId: "f1" }), rect("wide", 90, 90, 500, 500, { frameId: "f1" })];
  const box = regionSceneBBox({ kind: "cframe", drawingUid: "d", frameId: "f1" }, els, {});
  assert.deepEqual(box.bbox, [100, 100, 400, 300]);
});

test("a clipped frame shows only the frame's children; outsiders over the box are covered", () => {
  const els = [
    frame("f1", 100, 100, 300, 200),
    rect("in", 120, 120, 50, 50, { frameId: "f1" }),
    rect("out", 380, 100, 100, 100),
    rect("far", 900, 900, 10, 10),
  ];
  const bbox = [100, 100, 400, 300];
  assert.deepEqual([...frameMemberIds(els, "f1")].sort(), ["f1", "in"]);
  const covers = clipCovers(els, "f1", bbox);
  assert.equal(covers.length, 1);
  assert.ok(Math.abs(covers[0].x - 280 / 300) < 1e-9);
  assert.ok(Math.abs(covers[0].w - 20 / 300) < 1e-9);
});

test("nested frames and their contents belong to the outer frame", () => {
  const els = [
    frame("outer", 0, 0, 600, 400),
    frame("inner", 50, 50, 200, 200, { frameId: "outer" }),
    rect("deep", 60, 60, 20, 20, { frameId: "inner" }),
    { ...baseElement("label", "text", 60, 60, 10, 10), containerId: "deep" },
    rect("outside", 700, 0, 10, 10),
  ];
  assert.deepEqual([...frameMemberIds(els, "outer")].sort(), ["deep", "inner", "label", "outer"]);
  assert.deepEqual([...frameMemberIds(els, "inner")].sort(), ["deep", "inner", "label"]);
  assert.deepEqual(clipCovers(els, "outer", [0, 0, 600, 400]), []);
});

test("a rotated child that reaches out of the frame stays a member; a rotated outsider is covered by its turned box", () => {
  const els = [
    frame("f1", 0, 0, 200, 200),
    rect("turned", 20, 20, 160, 20, { frameId: "f1", angle: Math.PI / 4 }),
    rect("spin", 120, 90, 100, 20, { angle: Math.PI / 2 }),
  ];
  assert.ok(frameMemberIds(els, "f1").has("turned"));
  assert.ok(!frameMemberIds(els, "f1").has("spin"));
  const covers = clipCovers(els, "f1", [0, 0, 200, 200]);
  assert.equal(covers.length, 1);
  assert.ok(covers[0].w > 0 && covers[0].h > 0.4);
});

test("a deleted or missing frame has no members and no covers", () => {
  const els = [frame("f1", 0, 0, 200, 200, { isDeleted: true }), rect("a", 10, 10, 20, 20, { frameId: "f1" }), rect("b", 0, 0, 500, 500)];
  assert.equal(frameMemberIds(els, "f1").size, 0);
  assert.equal(frameMemberIds(els, "nope").size, 0);
  assert.equal(frameMemberIds(els, "b").size, 0);
  assert.deepEqual(clipCovers(els, "f1", [0, 0, 200, 200]), []);
  assert.deepEqual(clipCovers(els, "f1", null), []);
});

test("the clipped frame cache key differs from the old unclipped one", () => {
  assert.equal(geometryKey(parseRegion("{{[[plexus-region]]: k=cframe d=u1 fr=frameA}}")), "cframe|u1|frameA|clip");
});

test("z=100 opens a region at 100% zoom and survives a round trip; other z values are ignored", () => {
  const at = parseRegion("{{[[plexus-region]]: k=area d=u1 ids=a pad=10 z=100}}");
  assert.equal(at.supported, true);
  assert.equal(at.zoom, 100);
  assert.match(serializeRegion(at), /z=100/);
  assert.equal(serializeRegion(at).match(/z=/g).length, 1);
  const other = parseRegion("{{[[plexus-region]]: k=area d=u1 ids=a pad=10 z=250}}");
  assert.equal(other.supported, true);
  assert.equal(other.zoom, undefined);
  assert.equal(parseRegion("{{[[plexus-region]]: k=area d=u1 ids=a pad=10}}").zoom, undefined);
  assert.equal(serializeRegion({ ...parseRegion("{{[[plexus-region]]: k=area d=u1 ids=a pad=10}}"), zoom: 100 }).includes("z=100"), true);
});

test("embed text settings: wrap and strip quote apply to labels, a page label may run to the page length", () => {
  const wrapped = embedCardLabel("> one two three", { embedWrap: 20, embedStripQuote: true });
  assert.equal(wrapped.label, "one two three");
  assert.equal(wrapped.wrapAt, 20);
  const longText = "word ".repeat(120).trim();
  assert.ok(embedCardLabel(longText, { embedLimit: 400 }, { isPage: true }).label.length > 80);
  assert.ok(embedCardLabel(longText, { embedLimit: 100 }, { isPage: true }).label.length <= 101);
  assert.equal(embedCardLabel(longText, { embedLimit: 400 }).maxChars, 80);
  const anchor = makeEmbedAnchor({ ref: "((abcdefghi))", label: "alpha beta gamma delta epsilon zeta", width: 400, height: 200, wrapAt: 12 });
  const text = anchor.find((el) => el.type === "text");
  assert.ok(text.text.split("\n").every((line) => line.length <= 12));
});

test("optionsPatch turns the form values into the stored override and drops a padding equal to the saved one", () => {
  assert.deepEqual(optionsPatch({ show: "whole", vpad: 10 }, 10), { vpad: null, show: "whole", frame: null });
  assert.equal(optionsPatch({ show: "frame:fr1", vpad: 25 }, 10).frame, "fr1");
  assert.equal(optionsPatch({ show: "frame:fr1", vpad: 25 }, 10).vpad, 25);
  assert.equal(optionsPatch({ show: "region", vpad: "x" }, 10).vpad, null);
});

test("pngSize reads the IHDR and divides by scale; anything else is null", () => {
  const png = new Uint8Array(32);
  png.set([0x89, 0x50, 0x4e, 0x47], 0);
  new DataView(png.buffer).setUint32(16, 800);
  new DataView(png.buffer).setUint32(20, 600);
  assert.deepEqual(pngSize(png), { w: 800, h: 600 });
  assert.deepEqual(pngSize(png, 2), { w: 400, h: 300 });
  assert.equal(pngSize(new Uint8Array(10)), null);
  assert.equal(pngSize(new Uint8Array(32)), null);
  assert.equal(pngSize(null), null);
});
