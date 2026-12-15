import assert from "node:assert/strict";
import test from "node:test";

import {
  CLIP_ALPHA, HIGHLIGHT_FILL, clipElementSpec, clipOf, clipScale, fracFromClientRects, fracFromHighlight, highlightColorName, highlightsOnPage,
  isHighlightProps, paintList, paintOnto, pdfUrlOf, refreshPlan, refreshedElement, resolvePdfBlock,
} from "../src/model/clip.js";

const page = { left: 100, top: 50, width: 600, height: 800 };

test("fracFromClientRects unions the selected line rects, pads, clamps and normalises", () => {
  const rects = [{ left: 160, top: 130, width: 300, height: 20 }, { left: 130, top: 150, width: 240, height: 20 }];
  // union: x 130..460, y 130..170 on a 600 x 800 page at (100, 50)
  const f = fracFromClientRects(rects, page, 0);
  // up and down it grows by half a line (10 px of 800), the pad only sideways
  assert.deepEqual(f, [0.05, 0.0875, 0.55, 0.075]);
  const padded = fracFromClientRects(rects, page, 0.01);
  assert.deepEqual(padded, [0.04, 0.0875, 0.57, 0.075]);
  // a rect spilling off the page is clamped to it
  assert.deepEqual(fracFromClientRects([{ left: 90, top: 40, width: 700, height: 900 }], page, 0), [0, 0, 1, 1]);
});

test("fracFromClientRects grows half a median line up and down, clamped to the page", () => {
  const rects = [{ left: 160, top: 130, width: 300, height: 20 }, { left: 130, top: 150, width: 240, height: 20 }, { left: 130, top: 170, width: 100, height: 60 }];
  // median height 20: half a line is 10 px of 800, whatever the tallest rect is
  assert.deepEqual(fracFromClientRects(rects, page, 0), [0.05, 0.0875, 0.55, 0.15]);
  // at the page edge the growth stops at 0
  assert.deepEqual(fracFromClientRects([{ left: 160, top: 52, width: 300, height: 20 }], page, 0), [0.1, 0, 0.5, 0.04]);
});

test("fracFromClientRects ignores rects off the page and empty ones, and gives null when none are left", () => {
  assert.equal(fracFromClientRects([{ left: 900, top: 130, width: 50, height: 20 }], page), null);
  assert.equal(fracFromClientRects([{ left: 160, top: 130, width: 0, height: 20 }], page), null);
  assert.equal(fracFromClientRects([], page), null);
  assert.equal(fracFromClientRects([{ left: 160, top: 130, width: 5, height: 5 }], { left: 0, top: 0, width: 0, height: 0 }), null);
  const mixed = fracFromClientRects([{ left: 900, top: 130, width: 50, height: 20 }, { left: 160, top: 130, width: 60, height: 20 }], page, 0);
  assert.deepEqual(mixed, [0.1, 0.0875, 0.1, 0.05]);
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

test("fracFromHighlight reads Roam's colon-keyed props and pads the bounding rect a little", () => {
  const got = fracFromHighlight(props(), 0);
  assert.equal(got.page, 3);
  assert.deepEqual(got.frac, [0.1, 0.1, 0.5, 0.05]);
  assert.equal(got.text, "Water crosses the membrane.");
  const padded = fracFromHighlight(props());
  assert.deepEqual(padded.frac, [0.096, 0.096, 0.508, 0.058]);
  assert.equal(fracFromHighlight({ "pdf-highlight": { position: { boundingRect: { x1: 0, y1: 0, x2: 300, y2: 400, width: 600, height: 800, pageNumber: 1 } } } }, 0).page, 1);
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
