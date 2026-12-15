import assert from "node:assert/strict";
import test from "node:test";

import {
  CLIP_ALPHA, HIGHLIGHT_FILL, clipElementSpec, clipOf, clipScale, fracFromHighlight, fracFromSelection, highlightColorName, highlightsOnPage,
  isHighlightProps, paintList, paintOnto, pdfUrlOf, refreshPlan, refreshedElement, resolvePdfBlock, selectionLineFrac, settleEdges,
} from "../src/model/clip.js";

const page = { left: 100, top: 50, width: 600, height: 800 };

const rect = (top, left = 160, width = 300, height = 20) => ({ left, top, width, height });
const sel = (rects, lineRects = [], pad = 0) => fracFromSelection({ selRects: rects, lineRects, pageRect: page, pad });

test("fracFromSelection unions the selected rects, pads sideways, grows 0.35 lines where no line is near, clamps and normalises", () => {
  const rects = [rect(130), rect(150, 130, 240)];
  // union: x 130..460, y 130..170 on a 600 x 800 page at (100, 50); line height 20 px, 0.35 of it is 7 px
  assert.deepEqual(sel(rects), [0.05, 0.0913, 0.55, 0.0675]);
  assert.deepEqual(sel(rects, [], 0.01), [0.04, 0.0913, 0.57, 0.0675]);
  assert.deepEqual(sel([{ left: 90, top: 40, width: 700, height: 900 }]), [0, 0, 1, 1]);
  assert.deepEqual(sel([rect(52)]), [0.1, 0, 0.5, 0.0363]);
});

test("fracFromSelection snaps to the midpoints between the selected line and its neighbours", () => {
  // three stacked lines, pitch 24 px, span rects 20 px tall: tops 100, 124, 148; the middle one is selected
  const lines = [rect(100), rect(124), rect(148), rect(100, 470, 100), rect(148, 470, 100)];
  const f = sel([rect(124)], lines);
  // top: midpoint of 124 and the bottom of the line above (120) = 122; bottom: midpoint of 144 and the top below (148) = 146
  assert.deepEqual(f, [0.1, 0.09, 0.5, 0.03]);
  const topPx = 50 + f[1] * 800;
  const botPx = 50 + (f[1] + f[3]) * 800;
  assert.ok(topPx > 110 && botPx < 158, "stays between the neighbours' centres");
  assert.ok(topPx > 110 && botPx < 158 && topPx <= 124 && botPx >= 144);
  assert.equal(Math.round(topPx), 122);
  assert.equal(Math.round(botPx), 146);
});

test("fracFromSelection on the first line of a page only snaps below; a rect overlapping its neighbour never cuts the selection", () => {
  const lines = [rect(60), rect(84), rect(108)];
  const first = sel([rect(60)], lines);
  // nothing above: 7 px out
  assert.equal(first[1], 0.0038);
  assert.equal(Math.round(50 + (first[1] + first[3]) * 800), 82);
  // neighbour rects taller than the pitch: the bottom above reaches 126 > selection top 124, the crop top stays at 124
  const tall = sel([rect(124)], [rect(100, 160, 300, 26), rect(124), rect(148, 160, 300, 26)]);
  assert.equal(Math.round(50 + tall[1] * 800), 124);
  assert.ok(Math.round(50 + (tall[1] + tall[3]) * 800) >= 144);
});

test("fracFromSelection ignores rects off the page and empty ones, and gives null when none are left", () => {
  assert.equal(sel([rect(130, 900, 50)]), null);
  assert.equal(sel([rect(130, 160, 0)]), null);
  assert.equal(sel([]), null);
  assert.equal(fracFromSelection({ selRects: [rect(130, 160, 5, 5)], lineRects: [], pageRect: { left: 0, top: 0, width: 0, height: 0 } }), null);
  assert.deepEqual(sel([rect(130, 900, 50), rect(130, 160, 60)]), [0.1, 0.0913, 0.1, 0.0425]);
});

const props = (over = {}) => ({
  ":pdf-highlight": {
    ":type": "text",
    ":content": { ":text": "Water crosses the membrane." },
    ":position": {
      ":boundingRect": { ":x1": 60, ":y1": 80, ":x2": 360, ":y2": 120, ":width": 600, ":height": 800, ":pageNumber": 3 },
      ":rects": [
        { ":x1": 60, ":y1": 80, ":x2": 360, ":y2": 100, ":width": 600, ":height": 800, ":pageNumber": 3 },
        { ":x1": 60, ":y1": 100, ":x2": 240, ":y2": 120, ":width": 600, ":height": 800, ":pageNumber": 3 },
      ],
      ":pageNumber": 3,
    },
    ":id": "hl0000001",
  },
  ...over,
});

test("fracFromHighlight reads Roam's colon-keyed props and pads 0.6 heights sideways and 0.3 up and down", () => {
  const got = fracFromHighlight(props(), 0);
  assert.equal(got.page, 3);
  assert.deepEqual(got.frac, [0.1, 0.1, 0.5, 0.05]);
  assert.equal(got.text, "Water crosses the membrane.");
  // rect height 40 px: 24 px sideways of 600, 12 px up and down of 800
  const padded = fracFromHighlight(props());
  assert.deepEqual(padded.frac, [0.06, 0.085, 0.58, 0.08]);
  assert.deepEqual(fracFromHighlight(props(), 0.5).frac, [0.08, 0.0925, 0.54, 0.065]);
  // clamped to the page
  const edge = fracFromHighlight({ "pdf-highlight": { position: { boundingRect: { x1: 0, y1: 0, x2: 600, y2: 40, width: 600, height: 800, pageNumber: 1 } } } });
  assert.deepEqual(edge.frac, [0, 0, 1, 0.065]);
  assert.equal(fracFromHighlight({ ":other": 1 }), null);
  assert.equal(fracFromHighlight(null), null);
  assert.equal(fracFromHighlight({ ":pdf-highlight": { ":position": { ":boundingRect": { ":x1": 1 } } } }), null);
});

test("isHighlightProps is true only for a block that carries a pdf-highlight record", () => {
  assert.equal(isHighlightProps(props()), true);
  assert.equal(isHighlightProps(JSON.stringify({ "pdf-highlight": { type: "text" } })), true);
  assert.equal(isHighlightProps({ ":image-size": {} }), false);
  assert.equal(isHighlightProps(null), false);
});

test("highlightColorName reads #h/colour and falls back to gray", () => {
  assert.equal(highlightColorName("text #h/Pink"), "pink");
  assert.equal(highlightColorName("text #h/teal"), "gray");
  assert.equal(highlightColorName("plain"), "gray");
});

test("highlightsOnPage keeps only the highlights on that page, with each rect as page fractions and the tag colour", () => {
  const blocks = [
    { uid: "hl0000001", string: "Water crosses the membrane. #h/green", props: props() },
    { uid: "hl0000002", string: "Other page #h/blue", props: props({ ":pdf-highlight": { ":position": { ":boundingRect": { ":x1": 0, ":y1": 0, ":x2": 60, ":y2": 80, ":width": 600, ":height": 800, ":pageNumber": 4 }, ":pageNumber": 4 } } }) },
    { uid: "note00001", string: "not a highlight", props: { ":image-size": {} } },
  ];
  const got = highlightsOnPage(blocks, 3);
  assert.equal(got.length, 1);
  assert.equal(got[0].uid, "hl0000001");
  assert.equal(got[0].color, "green");
  assert.deepEqual(got[0].rects, [{ x: 0.1, y: 0.1, w: 0.5, h: 0.025 }, { x: 0.1, y: 0.125, w: 0.3, h: 0.025 }]);
  assert.equal(highlightsOnPage(blocks, 4).length, 1);
  assert.deepEqual(highlightsOnPage(blocks, 9), []);
  assert.deepEqual(highlightsOnPage(blocks, 0), []);
});

test("paintList keeps the rects that overlap the clip and maps each into clip-local fractions", () => {
  const hl = [
    { uid: "a", color: "yellow", rects: [{ x: 0.1, y: 0.1, w: 0.5, h: 0.025 }, { x: 0.1, y: 0.5, w: 0.2, h: 0.02 }] },
    { uid: "b", color: "teal", rects: [{ x: 0.3, y: 0.12, w: 0.5, h: 0.03 }] },
  ];
  const list = paintList(hl, [0.2, 0.1, 0.4, 0.1]);
  assert.equal(list.length, 2);
  assert.equal(list[0].uid, "a");
  // rect a0 cut to x 0.2..0.6, y 0.1..0.125 -> local x 0, w 1, y 0, h 0.25
  assert.deepEqual([list[0].x, list[0].y, list[0].w, list[0].h], [0, 0, 1, 0.25]);
  assert.equal(list[0].fill, HIGHLIGHT_FILL.yellow);
  // b is cut to x 0.3..0.6 -> local x 0.25, w 0.75; unknown colour paints gray
  assert.equal(list[1].color, "gray");
  assert.equal(list[1].x, 0.25);
  assert.equal(list[1].w, 0.75);
  // a rect that only touches the clip's edge does not paint
  assert.deepEqual(paintList([{ uid: "c", color: "red", rects: [{ x: 0.6, y: 0.1, w: 0.1, h: 0.05 }] }], [0.2, 0.1, 0.4, 0.1]), []);
  assert.deepEqual(paintList(hl, [0, 0, 0, 0]), []);
});

test("clipScale aims at twice the element width and caps the long side", () => {
  const s = clipScale({ frac: [0, 0, 0.5, 0.1], pageWidth: 600, pageHeight: 800, targetWidth: 420 });
  assert.equal(s.width, 840);
  assert.equal(Math.round(s.scale * 1000), 2800);
  assert.equal(s.height, 224);
  const tall = clipScale({ frac: [0, 0, 0.1, 1], pageWidth: 600, pageHeight: 800, targetWidth: 420 });
  assert.equal(tall.height, 2400);
  assert.ok(tall.width < 840);
  assert.equal(clipScale({ frac: [0, 0, 0, 0], pageWidth: 600, pageHeight: 800 }), null);
  assert.equal(clipScale({ frac: [0, 0, 1, 1], pageWidth: 0, pageHeight: 800 }), null);
});

test("paintOnto draws each rect with multiply at 0.35 alpha and restores the context", () => {
  const log = [];
  const ctx = {
    save: () => log.push("save"), restore: () => log.push(`restore ${ctx.globalCompositeOperation}`),
    fillRect: (...a) => log.push(["rect", ctx.fillStyle, ctx.globalCompositeOperation, ctx.globalAlpha, ...a]),
  };
  const n = paintOnto(ctx, [{ fill: "#ffd400", x: 0, y: 0.25, w: 0.5, h: 0.5 }], 200, 100);
  assert.equal(n, 1);
  assert.deepEqual(log[1], ["rect", "#ffd400", "multiply", CLIP_ALPHA, 0, 25, 100, 50]);
  assert.equal(paintOnto(ctx, [], 200, 100), 0);
});

test("clipElementSpec is an image sized from the render, linked to its pin, with the clip record", () => {
  const el = clipElementSpec({
    elementId: "el1", fileId: "f1", url: "https://x/y.png", center: { x: 1000, y: 500 }, size: { width: 840, height: 224 },
    pin: "pin000001", pdf: "pdfblock1", page: 6, frac: [0.12, 0.41, 0.76, 0.09], hl: "hl0000001", made: 123,
  });
  assert.equal(el.type, "image");
  assert.equal(el.width, 420);
  assert.equal(el.height, 112);
  assert.equal(el.x, 790);
  assert.equal(el.y, 444);
  assert.equal(el.link, "((pin000001))");
  assert.equal(el.fileId, "f1");
  assert.equal(el.customData.firebaseUrl, "https://x/y.png");
  assert.deepEqual(el.customData.plexus.clip, { pin: "pin000001", pdf: "pdfblock1", pg: 6, f: [0.12, 0.41, 0.76, 0.09], hl: "hl0000001", made: 123 });
  const bare = clipElementSpec({ elementId: "el2", fileId: "f2", size: { width: 100, height: 100 }, pin: "p", pdf: "d", page: 1, frac: [0, 0, 1, 1], made: 1 });
  assert.equal("hl" in bare.customData.plexus.clip, false);
  assert.equal(clipElementSpec({ elementId: "el3", fileId: "f3", pin: "p", pdf: "d", page: 1, frac: [0, 0, 0, 0] }), null);
  assert.equal(clipElementSpec({ elementId: "el3", fileId: "f3", pin: "", pdf: "d", page: 1, frac: [0, 0, 1, 1] }), null);
});

test("refreshPlan finds clippings among elements or a selection, and refreshedElement swaps the file but keeps place and size", () => {
  const clip = (id, over = {}) => clipElementSpec({ elementId: id, fileId: `f${id}`, size: { width: 800, height: 400 }, pin: "pin000001", pdf: "pdfblock1", page: 2, frac: [0.1, 0.1, 0.5, 0.2], made: 1, ...over });
  const a = clip("a");
  const b = clip("b");
  const plain = { id: "p", type: "image", customData: { firebaseUrl: "x" } };
  const gone = { ...clip("g"), isDeleted: true };
  const rect = { id: "r", type: "rectangle", customData: { plexus: { clip: { pin: "p", pdf: "d", pg: 1, f: [0, 0, 1, 1] } } } };
  assert.deepEqual(refreshPlan([a, b, plain, gone, rect]).map((r) => r.id), ["a", "b"]);
  assert.deepEqual(refreshPlan([a, b, plain], ["b", "p"]).map((r) => r.id), ["b"]);
  const next = refreshedElement(a, { fileId: "fresh", url: "https://x/new.png", made: 9 });
  assert.equal(next.fileId, "fresh");
  assert.equal(next.x, a.x);
  assert.equal(next.width, a.width);
  assert.equal(next.height, a.height);
  assert.equal(next.link, a.link);
  assert.equal(next.customData.plexus.clip.made, 9);
  assert.equal(next.customData.plexus.clip.pin, "pin000001");
  assert.equal(next.customData.firebaseUrl, "https://x/new.png");
  assert.equal(next.version, a.version + 1);
  assert.equal(refreshedElement(plain, { fileId: "z" }), null);
  assert.equal(clipOf(a).pg, 2);
});

test("pdfUrlOf and resolvePdfBlock pick the PDF block on the highlight's page", () => {
  assert.equal(pdfUrlOf("{{[[pdf]]: https://x/y.pdf}}"), "https://x/y.pdf");
  assert.equal(pdfUrlOf("{{pdf: https://x/z.pdf}}"), "https://x/z.pdf");
  assert.equal(pdfUrlOf("text"), "");
  const blocks = [
    { uid: "n1", string: "notes", props: null },
    { uid: "pdfA00001", string: "{{[[pdf]]: https://x/a.pdf}}", props: { ":pdf-content-hash": "AAA" } },
    { uid: "pdfB00001", string: "{{pdf: https://x/b.pdf}}", props: { ":pdf-content-hash": "BBB" } },
  ];
  assert.equal(resolvePdfBlock(blocks, { props: { ":pdf-content-hash": "BBB" } }).uid, "pdfB00001");
  // the highlight's page is the PDF's home page: its `:pdf/url` picks the block first, then the hash logic runs on those
  assert.equal(resolvePdfBlock(blocks, { props: {} }, "https://x/b.pdf").uid, "pdfB00001");
  assert.equal(resolvePdfBlock(blocks, { props: { ":pdf-content-hash": "AAA" } }, "https://x/b.pdf").uid, "pdfB00001");
  assert.equal(resolvePdfBlock(blocks, { props: {} }, "https://x/none.pdf").uid, "pdfA00001");
  assert.equal(resolvePdfBlock(blocks, { props: { "pdf-fingerprints": ["x"] } }).uid, "pdfA00001");
  assert.equal(resolvePdfBlock(blocks, { props: {} }).uid, "pdfA00001");
  assert.equal(resolvePdfBlock(blocks.slice(0, 2), { props: { ":pdf-content-hash": "ZZZ" } }).uid, "pdfA00001");
  assert.equal(resolvePdfBlock([blocks[0]], { props: {} }), null);
  assert.equal(resolvePdfBlock([], null), null);
});

// A w x h white image with black bars over the given row ranges [from, to].
const barImage = (w, h, bars) => {
  const gray = new Uint8Array(w * h).fill(255);
  for (const [from, to] of bars) for (let y = from; y <= to; y += 1) gray.fill(0, y * w, (y + 1) * w);
  return gray;
};

test("settleEdges moves each edge to the nearest white row of its band", () => {
  // band 20: the clip's edges start at rows 20 and 80; a bar crosses each one
  const gray = barImage(50, 100, [[10, 22], [36, 60], [70, 84], [93, 99]]);
  assert.deepEqual(settleEdges(gray, 50, 100, { band: 20 }), { top: 23, bottom: 85 });
});

test("settleEdges leaves an edge alone when its band has no white row, and keeps one already in white space", () => {
  const busy = barImage(50, 100, [[0, 99]]);
  assert.deepEqual(settleEdges(busy, 50, 100, { band: 20 }), { top: 20, bottom: 80 });
  const quiet = barImage(50, 100, [[45, 55]]);
  assert.deepEqual(settleEdges(quiet, 50, 100, { band: 20 }), { top: 20, bottom: 80 });
  // only the top edge has a gap in reach
  const mixed = barImage(50, 100, [[5, 22], [30, 99]]);
  assert.deepEqual(settleEdges(mixed, 50, 100, { band: 20 }), { top: 23, bottom: 80 });
});

test("settleEdges takes explicit edge rows (a clip cut short by the page edge) and ignores specks", () => {
  const gray = barImage(50, 100, [[0, 12]]);
  gray[14 * 50 + 3] = 0;
  assert.deepEqual(settleEdges(gray, 50, 100, { band: 10, top: 5, bottom: 90 }), { top: 13, bottom: 90 });
  assert.deepEqual(settleEdges(gray, 50, 100, { band: 0 }), { top: 0, bottom: 100 });
});

test("settleEdges ignores table rules that run through every row", () => {
  const gray = barImage(200, 100, [[10, 22], [36, 60], [70, 84], [93, 99]]);
  for (let y = 0; y < 100; y += 1) for (const x of [0, 1, 60, 120, 121, 199]) gray[y * 200 + x] = 0;
  assert.deepEqual(settleEdges(gray, 200, 100, { band: 20 }), { top: 23, bottom: 85 });
});

test("selectionLineFrac is the median selected line height as a page fraction", () => {
  assert.ok(Math.abs(selectionLineFrac({ selRects: [rect(130), rect(150), rect(170, 160, 300, 40)], pageRect: page }) - 0.025) < 1e-9);
  assert.equal(selectionLineFrac({ selRects: [], pageRect: page }), 0);
});
