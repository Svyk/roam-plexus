import assert from "node:assert/strict";
import test from "node:test";

import { cleanFingerprints, graphWords, liftedFingerprints, planLiftApply, planNoteWrites } from "../src/model/lift-apply.js";
import { readLinks } from "../src/vendor/margin/core/index.js";
import { applyOps } from "../src/vendor/margin/core/index.js";

// A made-up sheet: an essay on bridges printed on A4 (210 x 297 mm) from a drawing region 420 x 594 (2 scene px per mm).
// One clipping covers the top of the sheet (scene 0..400 x 0..200, so mm 0..200 x 0..100).
const sheet = { id: 7, w: 210, h: 297, sceneRect: { x: 0, y: 0, w: 420, h: 594 } };
const clip = { id: "clip1", x: 0, y: 0, width: 400, height: 200, angle: 0, crop: null, clip: { pin: "pin000001", pdf: "pdfblock1", pg: 2, f: [0, 0, 1, 0.5] } };
const fr = (x, y, w, h) => ({ x: x / 210, y: y / 297, w: w / 210, h: h / 297 });
const pt = (x, y) => ({ x: x / 210, y: y / 297 });
const line = (x0, y0, x1, y1) => ({ color: "#202020", width: 0.5, points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }] });

// Strokes: 0 the note's writing, 1 an arrow to the first highlight, 2 a line to the second, 3 an arrow to a highlight off the clipping.
const strokes = [line(150, 150, 190, 152), line(150, 148, 40, 36), line(160, 148, 90, 52), line(170, 158, 60, 200)];
// Highlights: 0 and 1 on the clipping, 2 below it (no clipping there).
const highlights = [{ color: "yellow", ...fr(20, 30, 30, 6) }, { color: "green", ...fr(70, 48, 40, 6) }, { color: "yellow", ...fr(40, 198, 40, 6) }];
const hlMark = (id, i) => ({ id, kind: "highlight", color: highlights[i].color, box: fr(highlights[i].x * 210, highlights[i].y * 297, highlights[i].w * 210, highlights[i].h * 297), strokes: [], highlights: [i], lines: [] });
const noteMark = (anchors) => ({ id: "n1", kind: "note", color: "#202020", box: fr(150, 145, 45, 12), strokes: [0], highlights: [], lines: [], text: "Arches carry load by compression", anchor: anchors[0]?.mark ?? null, anchors });
const arrowMark = (id, s, head, to, headless = false) => ({ id, kind: "arrow", color: "#202020", box: fr(40, 36, 130, 112), strokes: [s], highlights: [], lines: [], tail: pt(strokes[s].points[0].x, strokes[s].points[0].y), head, from: "n1", to, linksNote: "n1", headless });

function result(anchors, extra = []) {
  return {
    sheet: { w: 210, h: 297 }, strokes, highlights,
    marks: [hlMark("h1", 0), hlMark("h2", 1), hlMark("h3", 2), noteMark(anchors), ...extra],
  };
}
const A1 = arrowMark("a1", 1, pt(40, 36), "h1");
const L2 = arrowMark("l2", 2, pt(90, 52), "h2", true);
const A3 = arrowMark("a3", 3, pt(60, 200), "h3");
const ids = () => { let n = 0; return () => `el${++n}`; };
const uids = (pre = "blk") => { let n = 0; return () => `${pre}${String(++n).padStart(9 - pre.length, "0")}`; };
const plan = (res, over = {}) => planLiftApply({ sheet, result: res, clips: [clip], elements: [{ ...clip, type: "image" }], now: 1, newId: ids(), newUid: uids(), ...over });
const noteEl = (p) => p.elements.find((e) => e.customData?.plexus?.lift?.layer === "note");
const arrows = (p) => p.elements.filter((e) => e.type === "arrow");

test("a note with no anchor stays what it is today: no block, no links, linked to its clipping's pin", () => {
  const p = plan(result([]), { random: () => 0.5 });
  const old = plan(result([]), { newUid: null, random: () => 0.5 });
  assert.deepEqual(p.notes, []);
  const shape = (list) => list.map((e) => [e.id, e.type, e.link ?? null, e.groupIds, e.text ?? null, e.x, e.y]);
  assert.deepEqual(shape(p.elements), shape(old.elements));
  assert.equal(graphWords(p.notes), "");
});

test("one anchor: the note gets a planned block, its text is tied to it and grouped with its own ink; the arrow becomes a link", () => {
  const p = plan(result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]));
  assert.equal(p.notes.length, 1);
  const n = p.notes[0];
  assert.equal(n.uid, "blk000001");
  assert.equal(n.string, "Arches carry load by compression");
  const text = noteEl(p);
  assert.equal(text.id, n.elId);
  assert.equal(text.link, "((blk000001))");
  const ink = p.elements.filter((e) => e.type === "freedraw");
  const own = ink.filter((e) => e.groupIds[0] === text.groupIds[0]);
  assert.equal(own.length, 1, "the note's own stroke is grouped with its text");
  assert.ok(ink.filter((e) => e !== own[0]).every((e) => e.groupIds[0] === p.groupId), "other ink stays in the lift's ink group");
  assert.deepEqual(n.links.map((l) => [l.mark, l.kind, l.label, l.hl, l.clipId]), [["h1", "highlight", "about", 0, "clip1"]]);
  assert.equal(n.links[0].fp.k, "a", "the arrow's fingerprint goes on the margin arrow");
  assert.equal(arrows(p).length, 0, "no plain arrow for a link to a highlight: Apply draws the margin arrow");
  assert.deepEqual(p.pdfHighlights[0].marks, ["h1"]);
  const w = planNoteWrites(p.notes, { uidOf: (i) => ["hlbridge1", "hlbridge2"][i], newUid: uids("att") });
  assert.equal(w.ok, true);
  assert.deepEqual(w.notes[0].ops, [{ op: "create", uid: "att000001", parent: "blk000001", order: "last", string: "about:: ((hlbridge1))" }]);
  assert.equal(graphWords(p.notes), "1 note, 1 link");
});

test("three anchors: two labels, one attribute per label, and an anchor that is not a highlight is an arrow only", () => {
  const anchors = [{ mark: "h1", via: "arrow", by: "a1" }, { mark: "h2", via: "line", by: "l2" }, { mark: "h3", via: "arrow", by: "a3" }];
  const links = { n1: [{ mark: "h1", label: "supports" }, { mark: "h2", label: "supports" }, { mark: "h3", label: "contradicts" }] };
  const p = plan(result(anchors, [A1, L2, A3]), { links });
  const n = p.notes[0];
  assert.deepEqual(n.links.map((l) => [l.mark, l.kind, l.label]), [["h1", "highlight", "supports"], ["h2", "highlight", "supports"], ["h3", "plain", "contradicts"]]);
  // h3 lies under no clipping: a band, and the arrow to it stays a plain arrow bound to the note.
  const plain = arrows(p);
  assert.equal(plain.length, 1);
  assert.equal(plain[0].startBinding.elementId, n.elId);
  assert.ok(noteEl(p).boundElements.some((b) => b.id === plain[0].id));
  const w = planNoteWrites(p.notes, { uidOf: (i) => ["hlbridge1", "hlbridge2"][i], newUid: uids("att") });
  const tree = applyOps({ uid: n.uid, string: n.string, children: [] }, w.notes[0].ops);
  assert.equal(tree.children.length, 1, "one attribute block for the one label that has highlights");
  assert.equal(tree.children[0].string, "supports:: ((hlbridge1)) ((hlbridge2))");
  assert.deepEqual(readLinks(tree).map((l) => [l.label, l.target]), [["supports", "hlbridge1"], ["supports", "hlbridge2"]]);
  assert.equal(graphWords(p.notes), "1 note, 2 links");
});

test("a highlight whose clipping is gone is not a graph link: arrow only, and the note still gets its block", () => {
  const p = planLiftApply({ sheet, result: result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]), clips: [], elements: [], now: 1, newId: ids(), newUid: uids() });
  assert.equal(p.pdfHighlights.length, 0);
  assert.deepEqual(p.notes[0].links.map((l) => l.kind), ["plain"]);
  assert.equal(arrows(p).length, 1);
  assert.equal(planNoteWrites(p.notes, { newUid: uids() }).notes[0].ops.length, 0);
  assert.equal(graphWords(p.notes), "1 note, 0 links");
});

test("a near anchor (no line on paper) that is not a highlight gets an arrow from the note to it", () => {
  const p = planLiftApply({ sheet, result: result([{ mark: "h3", via: "near", by: null }]), clips: [clip], elements: [], now: 1, newId: ids(), newUid: uids() });
  assert.deepEqual(p.notes[0].links.map((l) => [l.kind, l.via]), [["plain", "near"]]);
  const a = arrows(p);
  assert.equal(a.length, 1);
  assert.equal(a[0].startBinding.elementId, p.notes[0].elId);
});

test("an unticked anchor is dropped; with none left the note stays as today", () => {
  const p = plan(result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]), { links: { n1: [{ mark: "h1", on: false }] } });
  assert.deepEqual(p.notes, []);
  assert.equal(noteEl(p).link, "((pin000001))");
  assert.equal(arrows(p).length, 1, "the arrow is lifted as before");
});

test("without a uid maker the plan links nothing (the old behaviour)", () => {
  const p = plan(result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]), { newUid: null });
  assert.deepEqual(p.notes, []);
});

test("a bad label is refused by the core's checkLabel: a colon, quote, BT_attr, too long", () => {
  for (const label of ["see: also", "quote", "BT_attrDue", "x".repeat(61), "roam/meta"]) {
    const p = plan(result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]), { links: { n1: [{ mark: "h1", label }] } });
    assert.equal(p.refused.length, 1, label);
    assert.equal(p.notes[0].links.length, 0);
  }
  const ok = plan(result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]), { links: { n1: [{ mark: "h1", label: "  " }] } });
  assert.equal(ok.notes[0].links[0].label, "about", "a blank label is the default");
});

test("the same photo twice: the second plan adds nothing, no note and no link", () => {
  const res = result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]);
  const first = plan(res);
  // Apply draws the margin arrow with the lifted arrow's fingerprint on it.
  const margin = { id: "m1", type: "arrow", x: 300, y: 290, points: [[0, 0], [-220, -220]], customData: { plexus: { lift: { sheet: 7, layer: "arrow", fp: first.notes[0].links[0].fp } } } };
  const live = [{ ...clip, type: "image" }, ...first.elements, margin];
  const lifted = first.pdfHighlights.map((h, i) => ({ ...h.fp, uid: `hlbridge${i + 1}` }));
  const again = planLiftApply({ sheet, result: res, clips: [clip], elements: live, existing: [...liftedFingerprints(live), ...cleanFingerprints(lifted)], now: 2, newId: ids(), newUid: uids() });
  assert.equal(again.elements.length, 0);
  assert.equal(again.pdfHighlights.length, 0);
  assert.deepEqual(again.notes, []);
});

test("a new note to a highlight lifted before links to that highlight's block", () => {
  const first = plan(result([]));
  const lifted = [{ ...first.pdfHighlights[0].fp, uid: "hlbridge1" }];
  const res = result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]);
  res.marks[3] = { ...res.marks[3], box: fr(150, 230, 45, 12), text: "Suspension decks sway" };
  const p = planLiftApply({ sheet, result: res, clips: [clip], elements: [], existing: lifted, now: 2, newId: ids(), newUid: uids() });
  assert.equal(p.pdfHighlights.filter((h) => h.marks.includes("h1")).length, 0, "the highlight is not written again");
  assert.deepEqual(p.notes[0].links.map((l) => [l.kind, l.uid, l.hl]), [["highlight", "hlbridge1", null]]);
  const w = planNoteWrites(p.notes, { newUid: uids("att") });
  assert.equal(w.notes[0].ops[0].string, "about:: ((hlbridge1))");
});

test("a highlight the write left out drops its link and counts it", () => {
  const p = plan(result([{ mark: "h1", via: "arrow", by: "a1" }], [A1]));
  const w = planNoteWrites(p.notes, { uidOf: () => null, newUid: uids() });
  assert.equal(w.notes[0].dropped, 1);
  assert.equal(w.notes[0].ops.length, 0);
});

// RPF-8: two anchors of one note that collapse into one highlight (overlapping marks merged) are one link and one arrow.
test("two anchors merged into one highlight count as one link and one margin arrow, as written", async () => {
  const { planCounts } = await import("../src/packs/lift.js");
  const over = [{ color: "yellow", ...fr(20, 30, 30, 6) }, { color: "yellow", ...fr(22, 31, 30, 5) }];
  const mark = (id, i) => ({ id, kind: "highlight", color: "yellow", box: fr(20, 30, 30, 6), strokes: [], highlights: [i], lines: [] });
  const anchors = [{ mark: "h1", via: "near" }, { mark: "h2", via: "near" }];
  const res = { sheet: { w: 210, h: 297 }, strokes: [strokes[0]], highlights: over, marks: [mark("h1", 0), mark("h2", 1), noteMark(anchors)] };
  const p = plan(res);
  assert.equal(p.pdfHighlights.length, 1, "the two marks are one highlight");
  assert.deepEqual(p.notes[0].links.map((l) => l.hl), [0, 0]);
  assert.equal(graphWords(p.notes), "1 note, 1 link");
  assert.equal(planCounts(p).arrows, 1);
  const w = planNoteWrites(p.notes, { uidOf: () => "hlbridge1", newUid: uids("att") });
  assert.equal(w.notes[0].ops.length, 1, "one link is written");
  assert.equal(graphWords(w.notes), "1 note, 1 link");
  // Two labels on the one highlight are two links.
  const two = plan(res, { links: { n1: [{ mark: "h1", label: "supports" }, { mark: "h2", label: "contradicts" }] } });
  assert.equal(graphWords(two.notes), "1 note, 2 links");
  assert.equal(planCounts(two).arrows, 2);
});
