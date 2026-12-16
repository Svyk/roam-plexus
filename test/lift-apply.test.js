import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  BAND_OPACITY, FINGERPRINT_CAP, applyBoundUpdates, boxIou, clipFor, otherStrokes, overlayShapes, pageBox, planLiftApply, separateOptionsFor, sheetLabel, sheetToScene, snapPenColour, toggleInkPlan,
} from "../src/model/lift-apply.js";
import { compactElement, restoreElement } from "../src/model/shape-payload.js";

// A4 sheet printed at 1 mm = 2 scene px, whole paper at (100, 200).
const sheet = { id: 0x3a1f2, w: 210, h: 297, paper: "a4", made: new Date(2026, 11, 14).getTime(), sceneRect: { x: 100, y: 200, w: 420, h: 594 } };
const ids = () => { let n = 0; return () => `n${++n}`; };
const line = (x0, y0, x1, y1, color = "#202020", width = 0.8) => ({ points: [{ x: x0, y: y0, p: 0.5 }, { x: x1, y: y1, p: 0.5 }], width, color });
const clipEl = { id: "clip1", x: 100, y: 200, width: 400, height: 200, angle: 0, clip: { pin: "pin000001", pdf: "pdfblock1", pg: 3, f: [0.1, 0.2, 0.5, 0.25] } };
const plan = (over = {}) => planLiftApply({ sheet, result: { strokes: [], highlights: [] }, clips: [], existing: [], now: 1000, newId: ids(), random: () => 0.5, ...over });

test("lifted ink is drawn at the written width: strokeWidth is the width in scene units over 4.25, fractional values survive compact and restore", () => {
  const letter = { ...sheet, w: 279.4, h: 215.9, paper: "letter", sceneRect: { x: 0, y: 0, w: 515.67, h: 398.5 } };
  const pen = plan({ sheet: letter, result: { strokes: [line(10, 20, 30, 20, "#202020", 0.5), { points: [{ x: 10, y: 40, p: 0.5 }, { x: 30, y: 40, p: 0.5 }], color: "#202020" }, line(10, 60, 30, 60, "#202020", 0.001), line(10, 80, 30, 80, "#202020", 50)], highlights: [] } });
  assert.deepEqual(pen.elements.map((e) => e.strokeWidth), [0.22, 0.22, 0.05, 4], "0.5 mm is 0.22; none is 0.5 mm; clamped to 0.05..4");
  const band = plan({ sheet: letter, result: { strokes: [], highlights: [{ color: "yellow", x: 0.1, y: 0.2, w: 0.3, h: 3.45 / 215.9 }] } }).elements[0];
  assert.ok(Math.abs(band.strokeWidth - 1.5) < 0.01, `band 3.45 mm tall is about 1.5, got ${band.strokeWidth}`);
  assert.equal(restoreElement(compactElement(pen.elements[0])).strokeWidth, 0.22);
});

test("the sheet maps to the scene by the record's whole-paper rectangle", () => {
  assert.deepEqual(sheetToScene(sheet.sceneRect, sheet, 0, 0), [100, 200]);
  assert.deepEqual(sheetToScene(sheet.sceneRect, sheet, 210, 297), [520, 794]);
  assert.deepEqual(sheetToScene(sheet.sceneRect, sheet, 105, 148.5), [310, 497]);
});

test("pen strokes become freedraw elements in scene coordinates, in one group, tagged as lifted ink", () => {
  const p = plan({ result: { strokes: [line(10, 20, 30, 20), line(10, 40, 30, 40, "#2040c0")], highlights: [] } });
  assert.equal(p.elements.length, 2);
  assert.ok(p.groupId);
  for (const el of p.elements) {
    assert.equal(el.type, "freedraw");
    assert.deepEqual(el.groupIds, [p.groupId]);
    const { fp, ...rest } = el.customData.plexus.lift;
    assert.deepEqual(rest, { sheet: sheet.id, layer: "ink", at: 1000, op: 100 });
    assert.equal(fp.k, "p");
  }
  const [a, b] = p.elements;
  assert.equal(a.x, 120);
  assert.equal(a.y, 240);
  assert.deepEqual(a.points[1], [40, 0], "20 mm is 40 px");
  assert.equal(a.strokeColor, "#1e1e1e");
  assert.equal(b.strokeColor, "#2563eb", "blue ink snaps to the Excalidraw blue");
  assert.equal(a.strokeWidth, 0.38, "0.8 mm at 2 px a mm is 1.6 scene units; an outline is strokeWidth x 4.25 wide");
});

test("highlighter over a clipping becomes a PDF highlight plan through the clip's page fraction; the clippings of that page refresh", () => {
  const other = { ...clipEl, id: "clip2", x: 100, y: 500, clip: { ...clipEl.clip } };
  // sheet fraction box: x 20..50 mm, y 30..36 mm -> scene x 140..200, y 260..272, inside clip1 (100..500 x 200..400)
  const p = plan({ clips: [clipEl, other], result: { strokes: [], highlights: [{ color: "yellow", x: 20 / 210, y: 30 / 297, w: 30 / 210, h: 6 / 297 }] } });
  assert.equal(p.elements.length, 0);
  assert.equal(p.pdfHighlights.length, 1);
  const h = p.pdfHighlights[0];
  assert.equal(h.pdfUid, "pdfblock1");
  assert.equal(h.page, 3);
  assert.equal(h.clipId, "clip1");
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  near(h.box.x1, 0.1 + ((140 - 100) / 400) * 0.5);
  near(h.box.x2, 0.1 + ((200 - 100) / 400) * 0.5);
  near(h.box.y1, 0.2 + ((260 - 200) / 200) * 0.25);
  near(h.box.y2, 0.2 + ((272 - 200) / 200) * 0.25);
  assert.deepEqual(p.refreshClips.sort(), ["clip1", "clip2"], "both clippings show that page");
});

test("one highlighter band the core split at table rules is one band; other lines, colours and wide gaps stay apart", () => {
  const rect = (x, y, w, h, color = "yellow") => ({ color, x, y, w, h });
  const live = [rect(0.099, 0.467, 0.257, 0.016), rect(0.373, 0.467, 0.041, 0.016), rect(0.432, 0.467, 0.041, 0.016), rect(0.492, 0.467, 0.016, 0.016)];
  const one = plan({ result: { strokes: [], highlights: live } });
  assert.equal(one.elements.length, 1);
  const apart = plan({ result: { strokes: [], highlights: [rect(0.1, 0.4, 0.1, 0.016), rect(0.25, 0.5, 0.1, 0.016), rect(0.4, 0.4, 0.1, 0.016, "green"), rect(0.5, 0.4, 0.1, 0.016), rect(0.8, 0.4, 0.1, 0.016)] } });
  assert.equal(apart.elements.length, 5);
  const wide = plan({ result: { strokes: [], highlights: [rect(0.1, 0.4, 0.1, 0.016), rect(0.4, 0.4, 0.1, 0.016)] } });
  assert.equal(wide.elements.length, 2);
  const over = plan({ clips: [clipEl], result: { strokes: [], highlights: [rect(0.1, 0.2, 0.1, 0.02), rect(0.21, 0.2, 0.1, 0.02)] } });
  assert.equal(over.pdfHighlights.length, 1, "the merged band is one PDF highlight over a clip");
});

test("a thin sliver touching a band's top or bottom joins it; a full second line or a sliver off to the side stays apart", () => {
  const H = 215.9;
  const rect = (x, y, w, h, color = "yellow") => ({ color, x, y: y / H, w, h: h / H });
  const above = plan({ result: { strokes: [], highlights: [rect(0.1, 98.8, 0.4, 5.7), rect(0.12, 97.4, 0.35, 1.2)] } });
  assert.equal(above.elements.length, 1, "sliver right above the band is the same band");
  const below = plan({ result: { strokes: [], highlights: [rect(0.1, 98.8, 0.4, 5.7), rect(0.1, 104.8, 0.4, 1.5)] } });
  assert.equal(below.elements.length, 1, "sliver 0.3 mm under the band is the same band");
  const lines = plan({ result: { strokes: [], highlights: [rect(0.1, 98.8, 0.4, 4), rect(0.1, 103.3, 0.4, 4)] } });
  assert.equal(lines.elements.length, 2, "two full lines stay two highlights");
  const side = plan({ result: { strokes: [], highlights: [rect(0.1, 98.8, 0.2, 5.7), rect(0.45, 97.4, 0.2, 1.2)] } });
  assert.equal(side.elements.length, 2, "a sliver beside, not over, the band stays apart");
  const colour = plan({ result: { strokes: [], highlights: [rect(0.1, 98.8, 0.4, 5.7), rect(0.12, 97.4, 0.35, 1.2, "blue")] } });
  assert.equal(colour.elements.length, 2, "another colour stays apart");
});

test("highlighter away from any clipping is a translucent band of the rectangle's height in the ink group", () => {
  const p = plan({ clips: [clipEl], result: { strokes: [], highlights: [{ color: "green", x: 20 / 210, y: 200 / 297, w: 30 / 210, h: 6 / 297 }] } });
  assert.equal(p.pdfHighlights.length, 0);
  assert.equal(p.elements.length, 1);
  const band = p.elements[0];
  assert.equal(band.opacity, BAND_OPACITY);
  assert.equal(band.strokeWidth, 2.82, "6 mm tall is 12 scene units, strokeWidth x 4.25");
  assert.equal(band.strokeColor, "#4cd964");
  assert.deepEqual(band.groupIds, [p.groupId]);
  assert.equal(band.customData.plexus.lift.op, BAND_OPACITY);
  assert.equal(band.customData.plexus.lift.layer, "ink");
});

test("a rectangle only partly over a clipping goes by the 50 % rule", () => {
  // clip spans scene y 200..400; a 12 px tall box at y 394..406 has half inside (50 %), one at 397..409 has a quarter
  const mm = (y) => (y - 200) / 2 / 297;
  const half = plan({ clips: [clipEl], result: { highlights: [{ color: "yellow", x: 0.2, y: mm(394), w: 0.1, h: 12 / 2 / 297 }], strokes: [] } });
  assert.equal(half.pdfHighlights.length, 1);
  const less = plan({ clips: [clipEl], result: { highlights: [{ color: "yellow", x: 0.2, y: mm(397), w: 0.1, h: 12 / 2 / 297 }], strokes: [] } });
  assert.equal(less.pdfHighlights.length, 0);
  assert.equal(less.elements.length, 1);
  assert.equal(clipFor([{ ...clipEl, angle: 0.3 }], [140, 260, 200, 272]), null, "a turned clipping is not mapped");
  assert.equal(clipFor([{ ...clipEl, crop: { x: 0, y: 0, width: 10, height: 10, naturalWidth: 20, naturalHeight: 20 } }], [140, 260, 200, 272]), null, "a cropped one");
  assert.equal(clipFor([{ ...clipEl, scale: [-1, 1] }], [140, 260, 200, 272]), null, "a flipped one");
  assert.equal(clipFor([{ ...clipEl, scale: [1, -1] }], [140, 260, 200, 272]), null, "flipped the other way");
  assert.equal(clipFor([{ ...clipEl, crop: null, scale: [1, 1] }], [140, 260, 200, 272]).id, "clip1", "an ordinary one still maps");
  assert.equal(pageBox(clipEl, [100, 200, 500, 400]).x2 - 0.6 < 1e-9, true);
});

test("toggles leave a kind out", () => {
  const result = { strokes: [line(10, 20, 30, 20)], highlights: [{ color: "yellow", x: 0.1, y: 0.7, w: 0.1, h: 0.02 }] };
  assert.equal(plan({ result, toggles: { pen: false } }).elements.length, 1);
  assert.equal(plan({ result, toggles: { highlighter: false } }).elements.length, 1);
  assert.equal(plan({ result, toggles: { pen: false, highlighter: false } }).elements.length, 0);
  const other = plan({ result: { strokes: [], highlights: [], other: [line(10, 20, 30, 20)] }, toggles: { other: false } });
  assert.equal(other.elements.length, 0);
});

test("re-lift: a mark that overlaps a stored fingerprint of the same kind (IoU 0.6) is skipped, a different kind is not, and new fingerprints are added", () => {
  const result = { strokes: [line(10, 20, 30, 20), line(10, 80, 30, 80)], highlights: [] };
  const first = plan({ result });
  assert.equal(first.fingerprints.length, 2);
  assert.deepEqual(first.fingerprints[0], { k: "p", b: [10, 20, 20, 0] });
  const again = plan({ result, existing: first.fingerprints });
  assert.equal(again.elements.length, 0);
  assert.equal(again.skipped, 2);
  assert.equal(again.fingerprints.length, 2);
  const wrongKind = plan({ result, existing: first.fingerprints.map((f) => ({ ...f, k: "h" })) });
  assert.equal(wrongKind.elements.length, 2);
  assert.equal(wrongKind.fingerprints.length, 4);
  const partial = plan({ result: { strokes: [line(10, 20, 31, 20), line(60, 140, 90, 140)], highlights: [] }, existing: first.fingerprints });
  assert.equal(partial.skipped, 1, "the nearly identical stroke is skipped");
  assert.equal(partial.elements.length, 1);
  assert.ok(boxIou([0, 0, 10, 10], [0, 0, 10, 10]) === 1 && boxIou([0, 0, 1, 1], [5, 5, 1, 1]) === 0);
});

test("the fingerprint list is capped at 4000, keeping the newest", () => {
  const existing = Array.from({ length: FINGERPRINT_CAP }, (_, i) => ({ k: "p", b: [i * 3, 0, 1, 1] }));
  const p = plan({ result: { strokes: [line(150.25, 250, 150.25, 252)], highlights: [] }, existing });
  assert.equal(p.fingerprints.length, FINGERPRINT_CAP);
  assert.deepEqual(p.fingerprints[0].b, [3, 0, 1, 1], "the oldest went");
  assert.equal(p.fingerprints[FINGERPRINT_CAP - 1].k, "p");
});

test("overlay shapes map strokes and bands through H, and honour the toggles", () => {
  const H = [2, 0, 10, 0, 2, 20, 0, 0, 1];
  const result = { H, sheet: { w: 210, h: 297 }, strokes: [line(1, 1, 2, 1)], highlights: [{ color: "yellow", x: 0, y: 0, w: 0.5, h: 0.1 }] };
  const o = overlayShapes(result);
  assert.deepEqual(o.strokes[0].points, [[12, 22], [14, 22]]);
  assert.equal(o.bands[0].points.length, 4);
  assert.deepEqual(o.bands[0].points[2], [10 + 2 * 105, 20 + 2 * 29.7]);
  assert.equal(overlayShapes(result, { pen: false, highlighter: true }).strokes.length, 0);
  assert.equal(overlayShapes(result, { pen: true, highlighter: false }).bands.length, 0);
});

test("pen colour snap, the strength map and the sheet label", () => {
  assert.equal(snapPenColour("#c02020"), "red");
  assert.equal(snapPenColour("#10102a"), "");
  assert.deepEqual(separateOptionsFor(50), { margin: 45, strong: 90, hlChroma: 0.15 });
  assert.ok(separateOptionsFor(100).margin < 45 && separateOptionsFor(0).margin > 45);
  assert.equal(sheetLabel(sheet), "Sheet 0x3A1F2, A4, printed Dec 14");
});

test("show or hide lifted ink swaps opacity with the stored one in one update, and never deletes", () => {
  const p = plan({ result: { strokes: [line(10, 20, 30, 20)], highlights: [{ color: "green", x: 0.1, y: 0.8, w: 0.1, h: 0.02 }] } });
  const plain = { id: "keep", type: "rectangle", opacity: 100, isDeleted: false };
  const scene = [plain, ...p.elements];
  const hide = toggleInkPlan(scene);
  assert.equal(hide.hidden, true);
  assert.deepEqual(hide.next.map((e) => e.opacity), [100, 0, 0]);
  assert.equal(hide.next.length, 3);
  assert.ok(hide.next.every((e) => !e.isDeleted));
  assert.equal(hide.next[0], plain, "other elements are untouched");
  const show = toggleInkPlan(hide.next);
  assert.equal(show.hidden, false);
  assert.deepEqual(show.next.map((e) => e.opacity), [100, 100, BAND_OPACITY]);
  assert.equal(toggleInkPlan([plain]), null);
});

// ---- the P6 class branch, on a fixture result (the core at cf17ee58 gives no marks yet) ----

const marksResult = () => ({
  strokes: [line(10, 20, 30, 20), line(60, 100, 90, 100), line(100, 140, 120, 140), line(10, 200, 40, 200)],
  highlights: [{ color: "yellow", x: 20 / 210, y: 30 / 297, w: 30 / 210, h: 6 / 297 }],
  marks: [
    { id: "m1", kind: "highlight", color: "yellow", box: { x: 20 / 210, y: 30 / 297, w: 30 / 210, h: 6 / 297 }, strokes: [], highlights: [0], lines: [], tail: null, head: null, from: null, to: null, anchor: null, score: 0.9 },
    { id: "m2", kind: "note", color: "#202020", box: { x: 60 / 210, y: 100 / 297, w: 30 / 210, h: 8 / 297 }, strokes: [1], highlights: [], lines: [], tail: null, head: null, from: null, to: null, anchor: "m1", score: 0.8, text: "check this" },
    { id: "m3", kind: "arrow", color: "#202020", box: { x: 90 / 210, y: 100 / 297, w: 10 / 210, h: 40 / 297 }, strokes: [2], highlights: [], lines: [], tail: { x: 60 / 210, y: 104 / 297 }, head: { x: 30 / 210, y: 33 / 297 }, from: "m2", to: "m1", anchor: null, score: 0.7 },
    { id: "m4", kind: "drawing", color: "#202020", box: { x: 10 / 210, y: 200 / 297, w: 30 / 210, h: 1 / 297 }, strokes: [3], highlights: [], lines: [], tail: null, head: null, from: null, to: null, anchor: null, score: 0.5 },
  ],
});

test("marks: a note becomes a text element linked to its anchor's clipping, every pen stroke is also ink, a drawing is ink", () => {
  const p = plan({ clips: [clipEl], elements: [{ ...clipEl, type: "image" }], result: marksResult() });
  const text = p.elements.find((e) => e.type === "text");
  assert.equal(text.text, "check this");
  assert.equal(text.link, "((pin000001))");
  assert.equal(text.customData.plexus.lift.layer, "note");
  assert.equal(text.x, 100 + 120, "sheet 60 mm is 120 px from the paper's left edge");
  const ink = p.elements.filter((e) => e.type === "freedraw");
  assert.deepEqual(ink.map((e) => [e.x, e.y]).sort((a, b) => a[1] - b[1]), [[120, 240], [220, 400], [300, 480], [120, 600]], "all four pen strokes, claimed or not, are in the ink group");
  assert.equal(ink.every((e) => e.groupIds[0] === p.groupId), true);
  assert.equal(p.pdfHighlights.length, 1, "the highlight mark goes through the PDF highlight route once, not as a band");
  assert.equal(p.elements.some((e) => e.opacity === BAND_OPACITY), false);
});

test("marks: a blank note keeps its handwriting as ink and adds no text; a typed note adds both", () => {
  const mk = (text) => ({ strokes: [line(10, 20, 30, 20), line(10, 30, 30, 30)], highlights: [], marks: [{ id: "m1", kind: "note", color: "#202020", box: { x: 10 / 210, y: 20 / 297, w: 20 / 210, h: 10 / 297 }, strokes: [0, 1], highlights: [], lines: [], tail: null, head: null, from: null, to: null, anchor: null, score: 0.8, text }] });
  const blank = plan({ result: mk("") });
  assert.equal(blank.elements.filter((e) => e.type === "freedraw").length, 2);
  assert.equal(blank.elements.some((e) => e.type === "text"), false);
  assert.equal(blank.blankNotes, 1);
  const typed = plan({ result: mk("abc") });
  assert.equal(typed.elements.filter((e) => e.type === "freedraw").length, 2);
  assert.equal(typed.elements.filter((e) => e.type === "text").length, 1);
  assert.equal(typed.blankNotes, 0);
});

test("marks: an arrow's own stroke is ink next to the bound arrow", () => {
  const r = marksResult();
  r.marks = r.marks.filter((m) => m.kind === "arrow" || m.kind === "note");
  const p = plan({ clips: [clipEl], elements: [{ ...clipEl, type: "image" }], result: r });
  assert.ok(p.elements.some((e) => e.type === "freedraw" && e.x === 100 + 200 && e.y === 200 + 280), "stroke 2 is drawn");
  assert.equal(p.elements.filter((e) => e.type === "arrow").length, 1);
});

test("marks: lifting the same photo again after applying finds nothing new, claimed strokes included", () => {
  const first = plan({ clips: [clipEl], elements: [{ ...clipEl, type: "image" }], result: marksResult() });
  const again = plan({ clips: [clipEl], elements: [{ ...clipEl, type: "image" }], result: marksResult(), existing: first.fingerprints.concat(first.fresh) });
  assert.equal(again.elements.length, 0);
  assert.equal(again.pdfHighlights.length, 0);
});

test("marks: an arrow binds its ends to the note it leaves and the clipping it points at, and those list it as bound", () => {
  const p = plan({ clips: [clipEl], elements: [{ ...clipEl, type: "image" }], result: marksResult() });
  const text = p.elements.find((e) => e.type === "text");
  const arrow = p.elements.find((e) => e.type === "arrow");
  assert.equal(arrow.startBinding.elementId, text.id);
  assert.equal(arrow.endBinding.elementId, "clip1");
  assert.equal(arrow.x, 100 + 120);
  assert.deepEqual(p.boundUpdates.map((u) => u.id), ["clip1"], "the clipping is on the drawing already; the new note lists the arrow itself");
  assert.deepEqual(text.boundElements, [{ id: arrow.id, type: "arrow" }], "both sides of the binding");
  const next = applyBoundUpdates([{ ...clipEl, type: "image", boundElements: null, version: 1 }], p.boundUpdates);
  assert.deepEqual(next[0].boundElements, [{ id: arrow.id, type: "arrow" }]);
});

test("marks: an arrow end does not bind to a shape's label, a locked shape or a deleted one; it binds to the label's shape", () => {
  const shape = (id, over) => ({ id, type: "rectangle", x: 100, y: 200, width: 40, height: 40, angle: 0, isDeleted: false, ...over });
  const r = marksResult();
  r.marks = r.marks.filter((m) => m.kind === "arrow");
  // The arrow head is at sheet (30, 33) mm: scene (160, 266); the tail at (60, 104) mm: scene (220, 408).
  r.marks[0].from = null;
  r.marks[0].to = null;
  const at = (els) => plan({ clips: [], elements: els, result: r }).elements.find((e) => e.type === "arrow");
  const box = shape("box", { x: 140, y: 250, width: 60, height: 40 });
  const label = { id: "lbl", type: "text", x: 150, y: 260, width: 30, height: 20, angle: 0, isDeleted: false, containerId: "box" };
  assert.equal(at([box, label]).endBinding.elementId, "box", "the label is skipped; its shape is the target");
  assert.equal(at([label]).endBinding, null, "a label alone is not a target");
  assert.equal(at([{ ...box, locked: true }]).endBinding, null, "locked");
  assert.equal(at([{ ...box, isDeleted: true }]).endBinding, null, "deleted");
  assert.equal(at([{ ...box, customData: { plexus: { hl: { uid: "hl1", clip: "clip1", r: [0, 0, 1, 1] } } } }]).endBinding, null, "a margin anchor");
  assert.equal(at([{ ...box, id: "free" }, label]).endBinding.elementId, "free");
});

test("marks: a note with no text is left out and counted, a mark off any clipping stays a band, underline and sidebar use their lines", () => {
  const r = marksResult();
  r.marks[1].text = "  ";
  const p = plan({ clips: [clipEl], result: r });
  assert.equal(p.blankNotes, 1);
  assert.equal(p.elements.some((e) => e.type === "text"), false);
  const u = plan({
    result: { strokes: [], highlights: [], marks: [{ id: "m1", kind: "underline", color: "#e0a800", box: { x: 0.1, y: 0.5, w: 0.2, h: 0.01 }, strokes: [], highlights: [], lines: [{ x: 0.1, y: 0.49, w: 0.2, h: 1 / 297 }], tail: null, head: null, from: null, to: null, anchor: null, score: 1 }] },
  });
  assert.equal(u.elements.length, 1);
  assert.equal(u.elements[0].strokeWidth, Math.round(((1 * 2) / 4.25) * 100) / 100);
  assert.equal(u.fingerprints[0].k, "u");
});

test("marks: with none (or an empty list) all pen is ink and every highlight rectangle a highlight", () => {
  const result = { strokes: [line(10, 20, 30, 20)], highlights: [{ color: "yellow", x: 0.1, y: 0.7, w: 0.1, h: 0.02 }], marks: [] };
  const a = plan({ result });
  const b = plan({ result: { strokes: result.strokes, highlights: result.highlights } });
  assert.equal(a.elements.length, 2);
  assert.deepEqual(a.fingerprints, b.fingerprints);
});

test("pen width: the stroke's own mm, else its mark's width, else the result's width, else 0.5 mm", () => {
  const letter = { ...sheet, w: 279.4, h: 215.9, paper: "letter", sceneRect: { x: 0, y: 0, w: 515.67, h: 398.5 } };
  const bare = (y) => ({ points: [{ x: 10, y, p: 0.5 }, { x: 30, y, p: 0.5 }], color: "#202020" });
  const widths = (result) => plan({ sheet: letter, result: { highlights: [], ...result } }).elements.map((e) => e.strokeWidth);
  assert.deepEqual(widths({ strokes: [bare(20)] }), [0.22], "no width anywhere: 0.5 mm");
  assert.deepEqual(widths({ strokes: [bare(20)], width: 1 }), [0.43], "the result's width, 1 mm");
  assert.deepEqual(widths({ strokes: [line(10, 20, 30, 20, "#202020", 0.5)], width: 1 }), [0.22], "the stroke's own width wins");
  assert.deepEqual(widths({ strokes: [bare(20)], width: 1, marks: [{ id: "m1", kind: "drawing", color: "#202020", strokes: [0], highlights: [], width: 2 }] }), [0.87], "the mark's width over the result's");
});

test("result.other regions {box, color, area} become one thick stroke along the long side; legacy strokes pass through", () => {
  const result = { sheet: { w: 210, h: 297 }, strokes: [], highlights: [], other: [{ box: { x: 0.1, y: 0.2, w: 40 / 210, h: 10 / 297 }, color: "#101010", area: 400 }, { box: { x: 0.5, y: 0.5, w: 6 / 210, h: 30 / 297 }, color: "#101010", area: 180 }, line(10, 10, 20, 10)] };
  const strokes = otherStrokes(result);
  assert.equal(strokes.length, 3);
  assert.equal(strokes[0].width, 10);
  assert.deepEqual(strokes[0].points.map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]), [[26, 64.4], [56, 64.4]], "from the box's left end to its right, half the width in");
  assert.equal(strokes[1].width, 6);
  assert.equal(strokes[1].points[0].x, strokes[1].points[1].x, "a tall region runs top to bottom");
  assert.equal(strokes[2], result.other[2]);
  const p = plan({ result });
  assert.equal(p.elements.length, 3, "all three are lifted as ink");
  assert.equal(plan({ result, toggles: { other: false } }).elements.length, 0);
  assert.equal(overlayShapes({ ...result, H: [1, 0, 0, 0, 1, 0, 0, 0, 1] }).strokes.length, 3);
  assert.equal(overlayShapes({ ...result, H: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, { pen: true, highlighter: true, other: false }).strokes.length, 0);
});

test("mergeBands still joins the split rectangles of L3 highlight marks (one band per line)", () => {
  const r = (x, w) => ({ color: "yellow", x, y: 0.4, w, h: 0.016 });
  const highlights = [r(0.1, 0.25), r(0.37, 0.04), r(0.43, 0.04)];
  const marks = [{ id: "m1", kind: "highlight", color: "yellow", box: { x: 0.1, y: 0.4, w: 0.37, h: 0.016 }, strokes: [], highlights: [0, 1, 2], lines: [{ x: 0.1, y: 0.4, w: 0.37, h: 0.016 }], width: null }];
  assert.equal(plan({ result: { sheet: { w: 210, h: 297 }, strokes: [], highlights, marks } }).elements.length, 1);
});

// ---- RP-E4c: the L4 core's real result for the live test sheet ----

const l4 = JSON.parse(readFileSync(new URL("./fixtures/lift-l4-result.json", import.meta.url), "utf8"));
const l4Sheet = l4.record;
const l4Clip = { id: "pg", x: l4Sheet.sceneRect.x, y: l4Sheet.sceneRect.y, width: l4Sheet.sceneRect.w, height: l4Sheet.sceneRect.h, angle: 0, clip: { pin: "pin000002", pdf: "pdfblock1", pg: 1, f: [0, 0, 1, 1] } };
const l4Plan = (over = {}) => planLiftApply({ sheet: l4Sheet, clips: [l4Clip], elements: [{ ...l4Clip, type: "image" }], existing: [], now: 1000, newId: ids(), random: () => 0.5, ...over });
const l4Typed = (r) => ({ ...r, marks: r.marks.map((m) => (m.kind === "note" ? { ...m, text: "a note" } : m)) });

// The same photo seen again: every stroke cut in two at its middle point (the pen comes back in different pieces) and moved 0.4 mm.
function resegmented(r, dx, dy) {
  const strokes = [];
  const map = r.strokes.map((s) => {
    const pts = s.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
    if (pts.length < 3) { strokes.push({ ...s, points: pts }); return [strokes.length - 1]; }
    const mid = Math.floor(pts.length / 2);
    strokes.push({ ...s, points: pts.slice(0, mid + 1) }, { ...s, points: pts.slice(mid) });
    return [strokes.length - 2, strokes.length - 1];
  });
  const move = (b) => (b ? { ...b, x: b.x + dx / l4Sheet.w, y: b.y + dy / l4Sheet.h } : b);
  return {
    ...r,
    strokes,
    highlights: r.highlights.map(move),
    marks: r.marks.map((m) => ({ ...m, box: move(m.box), lines: m.lines.map(move), tail: move(m.tail), head: move(m.head), strokes: m.strokes.flatMap((i) => map[i]) })),
  };
}

test("re-lift of the L4 result: the pen cut into other pieces and moved 0.4 mm finds no new pen, highlight, arrow or note", () => {
  const first = l4Plan({ result: l4Typed(l4) });
  const count = (p, f) => p.elements.filter(f).length;
  assert.ok(count(first, (e) => e.type === "freedraw") >= 21 && count(first, (e) => e.type === "arrow") === 1 && count(first, (e) => e.type === "text") === 1 && first.pdfHighlights.length === 1);
  const again = l4Plan({ result: resegmented(l4Typed(l4), 0.4, 0.4), elements: [{ ...l4Clip, type: "image" }, ...first.elements], existing: first.fingerprints });
  assert.equal(count(again, (e) => e.type === "freedraw"), 0, "no pen");
  assert.equal(count(again, (e) => e.type === "arrow"), 0, "no arrow");
  assert.equal(count(again, (e) => e.type === "text"), 0, "no note");
  assert.equal(again.pdfHighlights.length, 0, "no highlight");
  assert.equal(again.elements.length, 0);
});

test("re-lift: a stroke far from every lifted one is still new, and a lifted element of another sheet covers nothing", () => {
  const first = l4Plan({ result: l4Typed(l4) });
  const far = { strokes: [line(5, 5, 20, 5)], highlights: [], marks: [] };
  assert.equal(l4Plan({ result: far, elements: first.elements, existing: [] }).elements.length, 1);
  const other = first.elements.map((e) => ({ ...e, customData: { plexus: { lift: { ...e.customData.plexus.lift, sheet: 1 } } } }));
  assert.equal(l4Plan({ result: l4Typed(l4), elements: other, existing: [] }).elements.filter((e) => e.type === "freedraw").length >= 21, true);
});

test("the L4 pen circle (an underline mark whose line is 15 mm tall) is ink only: no PDF highlight and no band", () => {
  const p = l4Plan({ result: l4Typed(l4) });
  assert.equal(p.pdfHighlights.filter((h) => h.kind === "u").length, 0);
  assert.equal(p.pdfHighlights.length, 1, "only the real highlighter rectangle");
  const off = l4Plan({ result: l4Typed(l4), clips: [] });
  assert.equal(off.elements.filter((e) => e.customData.plexus.lift.op === BAND_OPACITY).length, 1, "off any clipping the same single highlight is one band, the circle none");
});

test("a flat underline line (1 mm tall, 30 mm long) gives exactly one PDF highlight; an upright sidebar line is kept, a fat one is not", () => {
  const mark = (kind, line) => ({ id: "m1", kind, color: "#e0a800", box: line, strokes: [], highlights: [], lines: [line], tail: null, head: null, from: null, to: null, anchor: null, score: 1 });
  const run = (m) => plan({ clips: [clipEl], result: { strokes: [], highlights: [], marks: [m] } });
  assert.equal(run(mark("underline", { x: 0.3, y: 0.2, w: 30 / 210, h: 1 / 297 })).pdfHighlights.length, 1);
  assert.equal(run(mark("underline", { x: 0.3, y: 0.2, w: 30 / 210, h: 10 / 297 })).pdfHighlights.length, 0, "tall");
  assert.equal(run(mark("underline", { x: 0.3, y: 0.2, w: 2 / 210, h: 1 / 297 })).pdfHighlights.length, 0, "short: not three times as long as thick");
  assert.equal(run(mark("sidebar", { x: 0.3, y: 0.2, w: 1 / 210, h: 30 / 297 })).pdfHighlights.length, 1);
});

test("one underline mark with one line gives at most one highlight entry, and not a second on a highlight already written at the same place", () => {
  const line1 = { x: 0.3, y: 0.2, w: 30 / 210, h: 1 / 297 };
  const u = { id: "m1", kind: "underline", color: "#e0a800", box: line1, strokes: [], highlights: [], lines: [line1], tail: null, head: null, from: null, to: null, anchor: null, score: 1 };
  assert.equal(plan({ clips: [clipEl], result: { strokes: [], highlights: [], marks: [u] } }).pdfHighlights.length, 1);
  const hl = { color: "yellow", ...line1 };
  const h = { ...u, id: "m2", kind: "highlight", highlights: [0], lines: [] };
  const both = plan({ clips: [clipEl], result: { strokes: [], highlights: [hl], marks: [h, u] } });
  assert.equal(both.pdfHighlights.length, 1, "the underline on the same rectangle is not written twice");
});

// ---- RP-E5 ----

test("re-lift: a box mostly inside one already lifted is that box again (slivers around a lifted highlight), whatever highlight-like kind", () => {
  const hlAt = (x, y, w, h) => ({ color: "yellow", x: x / 210, y: y / 297, w: w / 210, h: h / 297 });
  const lifted = { k: "h", b: [20, 30, 30, 6] };
  const run = (b, existing = [lifted]) => plan({ clips: [], result: { sheet: { w: 210, h: 297 }, strokes: [], highlights: [hlAt(...b)] }, existing });
  assert.equal(run([20, 30, 6, 6]).elements.length, 0, "an edge sliver inside the lifted one");
  assert.equal(run([21, 31, 10, 4]).elements.length, 0, "a smaller box well inside");
  assert.equal(run([20, 30, 6, 6], [{ k: "u", b: [20, 30, 30, 6] }]).elements.length, 0, "a highlight inside an underline already lifted");
  assert.equal(run([20, 30, 6, 6], [{ k: "s", b: [20, 30, 30, 6] }]).elements.length, 0, "or a sidebar");
  assert.equal(run([46, 30, 20, 6]).elements.length, 1, "mostly outside it: new");
  assert.equal(run([20, 80, 6, 6]).elements.length, 1, "far away: new");
  const u = (b, existing) => plan({ clips: [], existing, result: { strokes: [], highlights: [], marks: [{ id: "m1", kind: "underline", color: "#e0a800", box: b, strokes: [], highlights: [], lines: [b], tail: null, head: null, from: null, to: null, anchor: null, score: 1 }] } });
  const line1 = { x: 0.1, y: 0.5, w: 20 / 210, h: 1 / 297 };
  assert.equal(u({ ...line1, w: 8 / 210 }, [{ k: "u", b: [21, 148.5, 20, 1] }]).elements.length, 0, "an underline inside a lifted underline");
  assert.equal(u({ ...line1, w: 8 / 210 }, [{ k: "h", b: [21, 148.5, 20, 1] }]).elements.length, 1, "an underline is not covered by a highlight (only the other way)");
});

test("an arrow leaving a note that was left blank is drawn once, unbound at that end; the re-lift finds it lifted", () => {
  const r = marksResult();
  r.marks = r.marks.filter((m) => m.kind !== "drawing");
  r.marks[1].text = "";
  r.marks[2].from = "m2";
  const page = { ...clipEl, id: "page", x: 100, y: 200, width: 420, height: 594, type: "image", clip: { ...clipEl.clip, pin: "pin000009" } };
  const els = [{ ...clipEl, type: "image" }, page];
  const first = plan({ clips: [clipEl], elements: els, result: r });
  const arrows = first.elements.filter((e) => e.type === "arrow");
  assert.equal(arrows.length, 1);
  assert.equal(arrows[0].startBinding ?? null, null, "no note was made, so nothing to bind and no fallback onto the picture under it");
  assert.equal(arrows[0].endBinding.elementId, "clip1");
  const again = plan({ clips: [clipEl], elements: [...els, ...first.elements], result: r });
  assert.equal(again.elements.filter((e) => e.type === "arrow").length, 0, "found by its ends");
  const nudged = { ...r, marks: r.marks.map((m) => (m.kind === "arrow" ? { ...m, tail: { x: m.tail.x + 2 / 210, y: m.tail.y }, head: { x: m.head.x, y: m.head.y + 2 / 297 } } : m)) };
  assert.equal(plan({ clips: [clipEl], elements: [...els, ...first.elements], existing: [], result: nudged }).elements.filter((e) => e.type === "arrow").length, 0, "2 mm off is still the same arrow");
});

test("an arrow with both ends on one element is not bound to it at either end", () => {
  const r = marksResult();
  r.marks = r.marks.filter((m) => m.kind === "arrow");
  r.marks[0].from = null;
  r.marks[0].to = null;
  const page = { ...clipEl, id: "page", x: 100, y: 200, width: 420, height: 594, type: "image" };
  const a = plan({ clips: [], elements: [page], result: r }).elements.find((e) => e.type === "arrow");
  assert.equal(a.startBinding ?? null, null);
  assert.equal(a.endBinding ?? null, null);
});

test("marks that are closed (a circle, an ellipse, a loop) never become PDF highlights or bands, whatever their kind; their ink stays", () => {
  const line1 = { x: 0.3, y: 0.2, w: 30 / 210, h: 1 / 297 };
  const mk = (kind, closed) => ({ id: "m1", kind, color: "#e0a800", box: line1, strokes: [0], highlights: kind === "highlight" ? [0] : [], lines: kind === "highlight" ? [] : [line1], tail: null, head: null, from: null, to: null, anchor: null, score: 1, ...(closed ? { closed: true } : {}) });
  const run = (m, clips) => plan({ clips, result: { strokes: [line(60, 59, 120, 59)], highlights: [{ color: "yellow", ...line1 }], marks: [m] } });
  for (const kind of ["highlight", "underline", "sidebar"]) {
    for (const clips of [[clipEl], []]) {
      const closed = run(mk(kind, true), clips);
      assert.equal(closed.pdfHighlights.length, 0, `${kind} closed: no PDF highlight`);
      assert.equal(closed.elements.filter((e) => e.customData.plexus.lift.op === BAND_OPACITY).length, 0, `${kind} closed: no band`);
      assert.equal(closed.elements.filter((e) => e.type === "freedraw").length, 1, `${kind} closed: the ink stays`);
    }
  }
  assert.equal(run(mk("underline", false), [clipEl]).pdfHighlights.length, 1, "open: a highlight as before");
});
