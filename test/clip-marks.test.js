import assert from "node:assert/strict";
import test from "node:test";

import { createClipRoam, createPdfSource } from "../src/host/pdf-source.js";
import { INK_WIDTH_FRAC, inkPoints, paintList, paintMarks, paintOnto } from "../src/model/clip.js";
import { pdfAnnotationsOnPage } from "../src/model/pdf-annotations.js";

const FRAC = [0.1, 0.2, 0.4, 0.2];
const ink = (paths, extra = {}) => ({ kind: "ink", uid: "pen000001", childUid: "c", color: "blue", paths, box: { x1: 0, y1: 0, x2: 1, y2: 1 }, ...extra });
const note = (x, y, text = "Check the membrane rate and then some more words after it") => ({ kind: "note", uid: "note00001", color: "green", text, x, y, box: { x1: 0, y1: 0, x2: 1, y2: 1 } });

test("inkPoints maps page space (0..1000) into clip-local fractions: a known point lands where the maths says", () => {
  // page point (300, 300) is page fraction (0.3, 0.3); clip is x 0.1..0.5, y 0.2..0.4 -> local (0.5, 0.5)
  assert.deepEqual(inkPoints("M300 300L500 400", FRAC), [[0.5, 0.5], [1, 1]]);
  assert.deepEqual(inkPoints("M100 200", FRAC), [[0, 0]]);
  assert.deepEqual(inkPoints("M100 200L700 600", FRAC), [[0, 0], [1.5, 2]]);
  assert.deepEqual(inkPoints("M1 1Z", FRAC), []);
  assert.deepEqual(inkPoints("M1 1", [0, 0, 0, 0]), []);
});

test("paintList adds ink in clip-local space after the highlights and drops strokes that miss the clip", () => {
  const hl = [{ uid: "a", color: "yellow", rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.05 }] }];
  const list = paintList(hl, FRAC, [ink(["M300 300L500 400", "M900 900L950 950", "M0 0L50 50"])]);
  assert.deepEqual(list.map((i) => i.kind), [undefined, "ink"], "highlights first, then the ink item");
  assert.equal(list[1].hex, "#2f6fde");
  assert.deepEqual(list[1].strokes, [[[0.5, 0.5], [1, 1]]], "strokes wholly off the clip are dropped");
  assert.deepEqual(paintList(hl, FRAC).map((i) => i.kind), [undefined]);
});

test("ink-only pages work: no highlights, ink still comes back; an item with no stroke on the clip is dropped", () => {
  assert.equal(paintList([], FRAC, [ink(["M300 300L500 400"])]).length, 1);
  assert.deepEqual(paintList([], FRAC, [ink(["M900 900L950 950"])]), []);
  assert.deepEqual(paintList([], [0, 0, 0, 0], [ink(["M300 300L500 400"])]), []);
});

test("a note marker is kept only when its point is inside the clip, with a label cut to 40 characters", () => {
  const inside = paintList([], FRAC, [note(0.3, 0.3)]);
  assert.equal(inside.length, 1);
  assert.equal(inside[0].kind, "note");
  assert.deepEqual([inside[0].x, inside[0].y], [0.5, 0.5]);
  assert.equal(inside[0].label.length, 40);
  assert.equal(inside[0].label, "Check the membrane rate and then some mo");
  assert.deepEqual(paintList([], FRAC, [note(0.05, 0.3)]), []);
  assert.deepEqual(paintList([], FRAC, [note(0.3, 0.9)]), []);
});

test("paintOnto fills only highlight rects: mark items in the list are skipped", () => {
  const log = [];
  const ctx = { save() {}, restore() {}, fillRect: (...a) => log.push(a) };
  const list = paintList([{ uid: "a", color: "yellow", rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.05 }] }], FRAC, [ink(["M300 300L500 400"]), note(0.3, 0.3)]);
  assert.equal(paintOnto(ctx, list, 400, 200), 1);
  assert.equal(log.length, 1);
});

function recordingCtx() {
  const log = [];
  const ctx = {
    save: () => log.push(["save"]), restore: () => log.push(["restore"]),
    beginPath: () => log.push(["beginPath"]), arc: (...a) => log.push(["arc", ...a]), fill: () => log.push(["fill", ctx.fillStyle]),
    fillText: (...a) => log.push(["fillText", ...a]),
    stroke: (p) => log.push(["stroke", ctx.strokeStyle, ctx.lineWidth, p?.cmds ?? null]),
  };
  return { ctx, log };
}
class FakePath { constructor() { this.cmds = []; } moveTo(x, y) { this.cmds.push(["M", x, y]); } lineTo(x, y) { this.cmds.push(["L", x, y]); } }

test("paintMarks strokes ink as a Path2D in the annotation colour at Diagram's width, and draws note dots with a label", () => {
  const { ctx, log } = recordingCtx();
  const list = paintList([], FRAC, [ink(["M300 300L500 400"]), note(0.3, 0.3, "Hello")]);
  const n = paintMarks(ctx, list, 400, 200, 1000, { Path2DCtor: FakePath });
  assert.equal(n, 2);
  const stroke = log.find((c) => c[0] === "stroke");
  assert.equal(stroke[1], "#2f6fde");
  assert.equal(stroke[2], INK_WIDTH_FRAC * 1000);
  assert.deepEqual(stroke[3], [["M", 200, 100], ["L", 400, 200]]);
  assert.deepEqual(log.find((c) => c[0] === "arc").slice(1, 3), [200, 100]);
  assert.equal(log.find((c) => c[0] === "fill")[1], "#29a35a");
  assert.equal(log.find((c) => c[0] === "fillText")[1], "Hello");
  assert.equal(paintMarks(ctx, [], 400, 200, 1000), 0);
  assert.equal(paintMarks(ctx, paintList([{ uid: "a", color: "yellow", rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.05 }] }], FRAC), 400, 200, 1000), 0);
});

test("paintMarks without Path2D strokes straight on the context, and a one-point stroke is a dot-length line", () => {
  const { ctx, log } = recordingCtx();
  ctx.moveTo = (...a) => log.push(["moveTo", ...a]);
  ctx.lineTo = (...a) => log.push(["lineTo", ...a]);
  paintMarks(ctx, paintList([], FRAC, [ink(["M300 300"])]), 400, 200, 1000, { Path2DCtor: null });
  assert.deepEqual(log.filter((c) => c[0] === "moveTo" || c[0] === "lineTo"), [["moveTo", 200, 100], ["lineTo", 200, 100]]);
});

function fakeCanvasDoc() {
  const made = [];
  return {
    made,
    createElement: () => {
      const log = [];
      const c = {
        width: 0, height: 0, log,
        getContext: () => {
          const ctx = {
            fillStyle: "", strokeStyle: "", lineWidth: 0, globalAlpha: 1, globalCompositeOperation: "source-over",
            save() {}, restore() {}, fillRect() {}, beginPath() {}, arc: () => log.push("arc"), fill() {}, fillText: () => log.push("text"),
            moveTo() {}, lineTo() {}, stroke() { log.push(["stroke", this.strokeStyle]); },
          };
          return ctx;
        },
        toDataURL: () => "data:image/png;base64,QUJD",
      };
      made.push(c);
      return c;
    },
  };
}

test("renderClip paints the page's ink and notes over the clip, for a new clip and for a refresh alike", async () => {
  const pdf = {
    getPage: async () => ({ getViewport: (o) => ({ width: 600, height: 800, ...o }), render: () => ({ promise: Promise.resolve() }) }),
    destroy: async () => {},
  };
  const reader = { "__reactFiber$x": { memoizedProps: {}, return: { memoizedProps: { pdfDocument: pdf }, return: null } } };
  const holder = { id: "block-input-win-pdfblock1", querySelector: (sel) => (sel.includes("PdfHighlighter") ? reader : null) };
  const doc = { ...fakeCanvasDoc(), querySelectorAll: () => [holder] };
  const src = createPdfSource({ api: {}, win: {}, doc });
  const out = await src.renderClip({ pdfUid: "pdfblock1", page: 4, frac: FRAC, annotations: [ink(["M300 300L500 400"]), note(0.3, 0.3)] });
  assert.equal(out.via, "reader");
  assert.deepEqual(doc.made[0].log, [["stroke", "#2f6fde"], "arc", "text"]);
  const bare = await src.renderClip({ pdfUid: "pdfblock1", page: 4, frac: FRAC });
  assert.equal(bare.via, "reader");
  assert.deepEqual(doc.made[1].log, [], "no annotations, nothing extra drawn");
});

test("createClipRoam.annotationsFor reads the page's highlight blocks with their children and returns only pen and typed notes", () => {
  const pr = (page) => ({ ":pdf-highlight": { ":position": { ":boundingRect": { ":x1": 0, ":y1": 0, ":x2": 60, ":y2": 80, ":width": 600, ":height": 800, ":pageNumber": page }, ":pageNumber": page } } });
  const api = {
    data: {
      pull: (pattern, [, uid]) => {
        if (pattern.includes("{:block/page")) return { ":block/page": { ":block/uid": "page00001" } };
        if (uid === "pen000001") {
          return { ":block/uid": uid, ":block/string": "Pen #h/red", ":block/props": pr(3), ":block/children": [{ ":block/uid": "ink000001", ":block/string": "ink", ":block/props": { ":plexus-ink": { ":paths": ["M10 10L20 20"] } } }] };
        }
        return { ":block/uid": uid, ":block/string": "plain", ":block/props": pr(3), ":block/children": [] };
      },
      q: () => [["pen000001", "Pen #h/red", pr(3)], ["plain0001", "plain", pr(3)], ["x", "not a highlight", { ":other": 1 }]],
    },
  };
  const items = createClipRoam(api).annotationsFor("pdfblock1", 3);
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].kind, items[0].color, items[0].paths], ["ink", "red", ["M10 10L20 20"]]);
  assert.deepEqual(createClipRoam(api).annotationsFor("pdfblock1", 4), []);
  assert.deepEqual(pdfAnnotationsOnPage([], 3), []);
});
