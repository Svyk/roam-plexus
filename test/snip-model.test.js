import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { MIN_BOX, geometryKey, normalizeBox, parseRegion, serializeRegion } from "../src/model/region.js";
import { cropSvgToFraction, regionSceneBBox } from "../src/model/scene.js";
import {
  boxExportFraction, boxFromCorners, boxMemberIds, boxSceneBBox, cutCaption, dragRect, isSnipPicture, moveRect, nearest,
  nextSnipNumber, pastedSnipUid, pictureMapper, pictureSceneRect, pictureSize, plainWords, refreshedPicture, regionBBox,
  snapMove, snapRect, snapTargets, snipCaption, snipHtml, snipMeta, snipPicture, snipString, stalePictures, wholeBBox,
} from "../src/model/snip.js";
import { budget } from "./helpers-bench.js";

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const text = (id, x, y, words, extra = {}) => ({ ...baseElement(id, "text", x, y, words.length * 8, 20), text: words, originalText: words, ...extra });

test("a box region parses, serializes and round-trips with its caption and unknown tokens", () => {
  const s = "{{[[plexus-region]]: k=box d=drw000001 b=-10,20,300,40 z=100 foo=bar}} Branch A";
  const r = parseRegion(s);
  assert.equal(r.supported, true);
  assert.equal(r.kind, "box");
  assert.deepEqual(r.b, [-10, 20, 300, 40]);
  assert.equal(r.zoom, 100);
  assert.equal(r.caption, "Branch A");
  assert.equal(serializeRegion(r), s);
  assert.equal(parseRegion(serializeRegion(r)).b.join(), "-10,20,300,40");
});

test("tokens other kinds use are kept on a box, not dropped", () => {
  const r = parseRegion("{{[[plexus-region]]: k=box d=drw000001 pad=12 b=0,0,10,10}}");
  assert.equal(r.supported, true);
  assert.deepEqual(r.extra, [["pad", "12"]]);
  assert.equal(serializeRegion(r), "{{[[plexus-region]]: k=box d=drw000001 b=0,0,10,10 pad=12}}");
});

test("a box needs four whole numbers and at least 8 by 8", () => {
  assert.equal(parseRegion("{{[[plexus-region]]: k=box d=drw000001}}").error, "missing b");
  for (const b of ["0,0,7,20", "0,0,20,7", "0,0,1.5,20", "0,0,20", "a,0,20,20", "0,,20,20"]) {
    assert.equal(parseRegion(`{{[[plexus-region]]: k=box d=drw000001 b=${b}}}`).error, "bad b", b);
  }
  assert.equal(MIN_BOX, 8);
  assert.deepEqual(normalizeBox([1.4, 2.6, 8.2, 9.7]), [1, 3, 8, 10]);
  assert.deepEqual(normalizeBox({ x: 0, y: 0, w: 8, h: 8 }), [0, 0, 8, 8]);
  assert.equal(normalizeBox([0, 0, 7, 100]), null);
  assert.equal(normalizeBox([0, 0, Infinity, 100]), null);
  assert.throws(() => serializeRegion({ kind: "box", drawingUid: "drw000001", b: [0, 0, 4, 4] }), /bad b/);
});

test("geometryKey of a box is its numbers; boxSceneBBox and regionBBox give its rectangle whatever the scene holds", () => {
  const r = parseRegion("{{[[plexus-region]]: k=box d=drw000001 b=5,6,100,50}} x");
  assert.equal(geometryKey(r), "box|drw000001|5,6,100,50");
  assert.deepEqual(boxSceneBBox(r), { bbox: [5, 6, 105, 56], missing: [] });
  assert.deepEqual(regionBBox(r, [], {}), { bbox: [5, 6, 105, 56], missing: [] });
  assert.equal(boxSceneBBox({ kind: "box", b: [0, 0, 2, 2] }).error, "bad-box");
  const area = parseRegion("{{[[plexus-region]]: k=area d=drw000001 ids=a pad=0}}");
  const els = [rect("a", 0, 0, 10, 10)];
  assert.deepEqual(regionBBox(area, els, {}), regionSceneBBox(area, els, {}));
});

test("boxFromCorners rounds, orders and refuses a box under 8", () => {
  assert.deepEqual(boxFromCorners({ x: 50.4, y: 80.6 }, { x: 10.2, y: 20 }), [10, 20, 40, 61]);
  assert.equal(boxFromCorners({ x: 0, y: 0 }, { x: 7, y: 100 }), null);
  assert.equal(boxFromCorners({ x: 0, y: 0 }, { x: NaN, y: 100 }), null);
  assert.equal(boxFromCorners(null, { x: 1, y: 1 }), null);
});

test("dragRect follows the pointer in any direction; square keeps the longer side on both axes", () => {
  assert.deepEqual(dragRect({ x: 10, y: 10 }, { x: 0, y: 40 }), { x1: 0, y1: 10, x2: 10, y2: 40 });
  assert.deepEqual(dragRect({ x: 10, y: 10 }, { x: 40, y: 20 }, { square: true }), { x1: 10, y1: 10, x2: 40, y2: 40 });
  assert.deepEqual(dragRect({ x: 10, y: 10 }, { x: 0, y: -20 }, { square: true }), { x1: -20, y1: -20, x2: 10, y2: 10 });
  assert.deepEqual(moveRect({ x1: 0, y1: 0, x2: 10, y2: 10 }, 5, -5), { x1: 5, y1: -5, x2: 15, y2: 5 });
});

test("snapping pulls edges to just outside nearby element bounds, within the tolerance only", () => {
  const els = [rect("a", 100, 100, 50, 50), rect("gone", 0, 0, 10, 10, { isDeleted: true })];
  const t = snapTargets(els, { margin: 4 });
  assert.deepEqual(t.xs, [96, 154]);
  assert.deepEqual(t.ys, [96, 154]);
  assert.equal(nearest(t.xs, 98, 6), 96);
  assert.equal(nearest(t.xs, 120, 6), null);
  assert.equal(nearest([], 1, 6), null);
  const snapped = snapRect({ x1: 93, y1: 99, x2: 158, y2: 140 }, t, 6);
  assert.deepEqual(snapped, { x1: 96, y1: 96, x2: 154, y2: 140 });
  const only = snapRect({ x1: 93, y1: 99, x2: 158, y2: 140 }, t, 6, { x2: true });
  assert.deepEqual(only, { x1: 93, y1: 99, x2: 154, y2: 140 });
  assert.deepEqual(snapRect({ x1: 1, y1: 1, x2: 2, y2: 2 }, null, 6), { x1: 1, y1: 1, x2: 2, y2: 2 });
  const moved = snapMove({ x1: 98, y1: 50, x2: 158, y2: 60 }, t, 6);
  assert.deepEqual(moved, { x1: 96, y1: 50, x2: 156, y2: 60 });
});

test("snipCaption reads the words inside the box top to bottom, plain, at most 60 characters", () => {
  const els = [
    text("t2", 10, 60, "second [[Page]] line"),
    text("t1", 10, 10, "First ((abcdefghi)) words"),
    text("out", 500, 500, "outside"),
    text("del", 10, 30, "deleted", { isDeleted: true }),
    rect("r", 0, 0, 10, 10),
  ];
  assert.equal(snipCaption(els, [0, 0, 300, 100], 1), "First words second Page line");
  const long = [text("l", 0, 0, "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron")];
  const cut = snipCaption(long, [-1000, -1000, 2000, 2000]);
  assert.ok(cut.length <= 60, cut);
  assert.ok(cut.endsWith("…"));
  assert.equal(snipCaption(els, [1000, 1000, 1100, 1100], 3), "Snip 3");
  assert.equal(snipCaption([], null), "Snip 1");
  assert.equal(plainWords("#[[Tag]] {{embed: x}} a   b"), "Tag a b");
  assert.equal(cutCaption("short"), "short");
});

test("nextSnipNumber counts snips and respects a larger Snip N", () => {
  const box = (caption) => ({ region: { kind: "box", caption } });
  assert.equal(nextSnipNumber([]), 1);
  assert.equal(nextSnipNumber([box("A"), box("B"), { region: { kind: "area", caption: "Snip 9" } }]), 3);
  assert.equal(nextSnipNumber([box("Snip 7")]), 8);
});

test("snipString writes a box region block or nothing", () => {
  assert.equal(snipString({ drawingUid: "drw000001", box: [1, 2, 30, 40], caption: "Hi  there" }), "{{[[plexus-region]]: k=box d=drw000001 b=1,2,30,40}} Hi there");
  assert.equal(snipString({ drawingUid: "drw000001", box: [1, 2, 3, 4], caption: "x" }), null);
  assert.equal(snipString({ drawingUid: "bad uid", box: [1, 2, 30, 40], caption: "x" }), null);
});

test("pictureSceneRect: the whole view picture is the export bounds plus padding; a region is cut to it", () => {
  const els = [rect("a", 0, 0, 100, 50), rect("b", 200, 100, 50, 50)];
  assert.deepEqual(pictureSceneRect({ elements: els, appState: {} }), [-10, -10, 260, 160]);
  assert.deepEqual(pictureSceneRect({ elements: els, appState: {}, bbox: [-5, -5, 60, 40] }), [-5, -5, 60, 40]);
  assert.deepEqual(pictureSceneRect({ elements: els, appState: {}, bbox: [-500, 20, 60, 999] }), [-10, 20, 60, 160]);
  assert.equal(pictureSceneRect({ elements: [], appState: {} }), null);
});

test("pictureMapper maps a picked pixel box back to scene units: padded region and an image crop region", () => {
  const els = [rect("a", 0, 0, 100, 50), rect("b", 200, 100, 50, 50)];
  // An area region with pad 10 around a: scene [-10, -10, 110, 60], shown 240 x 140 px on screen at (100, 200).
  const area = parseRegion("{{[[plexus-region]]: k=area d=drw000001 ids=a pad=10}}");
  const shows = pictureSceneRect({ elements: els, appState: {}, bbox: regionSceneBBox(area, els, {}).bbox });
  assert.deepEqual(shows, [-10, -10, 110, 60]);
  const map = pictureMapper({ left: 100, top: 200, width: 240, height: 140 }, shows);
  assert.deepEqual(map.toScene(100, 200), { x: -10, y: -10 });
  assert.deepEqual(map.toScene(340, 340), { x: 110, y: 60 });
  assert.deepEqual(map.toScene(120, 220), { x: 0, y: 0 });
  assert.deepEqual(map.toScreen(0, 0), { x: 120, y: 220 });
  assert.equal(map.unitsPerPx, 0.5);
  // An image crop region (k=rect on an image element): its box inside the image, then mapped the same way.
  const img = { ...baseElement("img", "image", 300, 0, 200, 100), fileId: "f" };
  const crop = parseRegion("{{[[plexus-region]]: k=rect d=drw000001 el=img f=0.5,0,0.5,1}}");
  const all = [...els, img];
  const bbox = regionSceneBBox(crop, all, {}).bbox;
  assert.deepEqual(bbox, [400, 0, 500, 100]);
  const cropShows = pictureSceneRect({ elements: all, appState: {}, bbox });
  const m2 = pictureMapper({ left: 0, top: 0, width: 50, height: 50 }, cropShows);
  assert.deepEqual(m2.toScene(25, 25), { x: 450, y: 50 });
  assert.equal(pictureMapper({ left: 0, top: 0, width: 0, height: 10 }, cropShows), null);
  assert.equal(pictureMapper({ left: 0, top: 0, width: 10, height: 10 }, [0, 0, 0, 10]), null);
});

test("boxMemberIds lists live elements meeting the box; boxExportFraction crops a hot export to it", () => {
  const els = [rect("a", 0, 0, 100, 100), rect("b", 300, 0, 100, 100), rect("d", 10, 10, 10, 10, { isDeleted: true })];
  const r = { kind: "box", drawingUid: "drw000001", b: [50, 50, 100, 100] };
  assert.deepEqual(boxMemberIds(r, els), ["a"]);
  assert.deepEqual(boxExportFraction(r, [els[0]], {}), [0.5, 0.5, 0.5, 0.5]);
  assert.equal(boxExportFraction(r, [els[1]], {}), null);
  const svg = '<svg viewBox="0 0 120 120" width="120" height="120"><rect/></svg>';
  assert.match(cropSvgToFraction(svg, boxExportFraction(r, [els[0]], {})), /viewBox="60 60 50 50"/);
});

test("snipHtml is the picture with the ref as alt, escaped; pastedSnipUid only accepts our own pair", () => {
  const html = snipHtml("abcdefghi", "data:image/png;base64,AAAA", { caption: 'a "b" <c>' });
  assert.match(html, /^<img data-plexus-snip="abcdefghi" src="data:image\/png;base64,AAAA" alt="\(\(abcdefghi\)\)" title="a &quot;b&quot; &lt;c&gt;">$/);
  assert.match(snipHtml("abcdefghi", "javascript:alert(1)"), /^<span/);
  assert.equal(pastedSnipUid("((abcdefghi))", html), "abcdefghi");
  assert.equal(pastedSnipUid("((abcdefghi))", "<img src=x>"), null);
  assert.equal(pastedSnipUid("see ((abcdefghi))", html), null);
  assert.equal(pastedSnipUid("((zzzzzzzzz))", html), null);
});

test("region pictures: size, element, refresh patch and staleness", () => {
  assert.deepEqual(pictureSize(1600, 400), { width: 800, height: 200 });
  assert.deepEqual(pictureSize(100, 50), { width: 100, height: 50 });
  assert.equal(pictureSize(0, 50), null);
  const el = snipPicture(baseElement("p1", "image", 0, 0, 0, 0), { fileId: "f1", uid: "reg000001", hash: "h1", at: { x: 100, y: 100 }, size: { width: 40, height: 20 } });
  assert.equal(el.x, 80);
  assert.equal(el.y, 90);
  assert.equal(el.link, "((reg000001))");
  assert.equal(isSnipPicture(el), true);
  assert.equal(snipMeta(el).hash, "h1");
  assert.equal(isSnipPicture({ ...el, isDeleted: true }), false);
  const before = structuredClone(el);
  const patch = refreshedPicture({ ...el, customData: { ...el.customData, firebaseUrl: "u" } }, { fileId: "f2", hash: "h2", w: 200, h: 50 });
  assert.deepEqual(patch, { fileId: "f2", width: 40, height: 10, scale: [1, 1], customData: { plexusSnip: { uid: "reg000001", hash: "h2" } } });
  assert.deepEqual(el, before);
  const stale = stalePictures([el, { ...el, id: "p2", locked: true }, { ...el, id: "p3", customData: { plexusSnip: { uid: "reg000002", hash: "x" } } }], (uid) => (uid === "reg000001" ? "h9" : null));
  assert.deepEqual(stale.map((e) => e.id), ["p1"]);
});

test("wholeBBox is the live elements' bounds", () => {
  assert.deepEqual(wholeBBox([rect("a", 0, 0, 10, 10), rect("b", 20, 20, 10, 10), rect("c", 900, 0, 1, 1, { isDeleted: true })]), [0, 0, 30, 30]);
  assert.equal(wholeBBox([]), null);
});

test("5,000 elements: snap targets, caption and members stay fast", () => {
  const els = [];
  for (let i = 0; i < 5000; i++) els.push(i % 5 ? rect(`r${i}`, (i % 100) * 30, Math.floor(i / 100) * 30, 20, 20) : text(`t${i}`, (i % 100) * 30, Math.floor(i / 100) * 30, `w${i}`));
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    const t = snapTargets(els);
    for (let j = 0; j < 200; j++) snapRect({ x1: j, y1: j, x2: j + 300, y2: j + 300 }, t, 6);
    snipCaption(els, [0, 0, 1500, 750]);
    boxMemberIds({ kind: "box", b: [0, 0, 1500, 750] }, els);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `${best} ms`);
});

test("snipCaption reads a numbered heading in order even when the number sits a little lower than the title", () => {
  const els = [
    { id: "t", type: "text", x: 60, y: 10, width: 200, height: 40, text: "The body loop", originalText: "The body loop" },
    { id: "n", type: "text", x: 20, y: 18, width: 20, height: 28, text: "6", originalText: "6" },
    { id: "s", type: "text", x: 20, y: 70, width: 260, height: 20, text: "WHOOP and the log", originalText: "WHOOP and the log" },
  ];
  assert.equal(snipCaption(els, [0, 0, 400, 200]), "6 The body loop WHOOP and the log");
});
