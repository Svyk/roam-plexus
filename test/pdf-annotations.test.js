import assert from "node:assert/strict";
import test from "node:test";

import { ANNOT_HEX, INK_SPACE, pdfAnnotationsOnPage, rectFractions, safeInkPath } from "../src/model/pdf-annotations.js";

const rect = (page, x1 = 60, y1 = 80, x2 = 360, y2 = 120) => ({ ":x1": x1, ":y1": y1, ":x2": x2, ":y2": y2, ":width": 600, ":height": 800, ":pageNumber": page });
const hlProps = (page) => ({ ":pdf-highlight": { ":position": { ":boundingRect": rect(page), ":rects": [rect(page)], ":pageNumber": page } } });

const tree = [
  {
    uid: "pen000001", string: "Pen note #h/blue", props: hlProps(3),
    children: [{ uid: "ink000001", string: "ink", props: { ":plexus-ink": { ":v": 1, ":color": "blue", ":page": 3, ":paths": ["M100 200L300 400", "javascript:alert(1)"] } } }],
  },
  {
    uid: "note00001", string: "Note #h/green", props: hlProps(3),
    children: [{ uid: "txt000001", string: "Check the membrane rate", props: { ":plexus-note": { ":v": 1, ":color": "green", ":page": 3, ":x": 0.25, ":y": 0.5 } } }],
  },
  { uid: "other0001", string: "Pen #h/red", props: hlProps(5), children: [{ uid: "ink000002", string: "ink", props: { "plexus-ink": { paths: ["M1 1L2 2"] } } }] },
  { uid: "plain0001", string: "plain highlight", props: hlProps(3), children: [{ uid: "c1", string: "just a comment", props: null }] },
];

test("pdfAnnotationsOnPage returns the pen and typed notes of one page, with colour from the highlight's tag", () => {
  const items = pdfAnnotationsOnPage(tree, 3);
  assert.deepEqual(items.map((i) => [i.kind, i.uid, i.color]), [["ink", "pen000001", "blue"], ["note", "note00001", "green"]]);
  assert.deepEqual(items[0].paths, ["M100 200L300 400"], "a path that is not plain M/L numbers is dropped");
  assert.equal(items[1].text, "Check the membrane rate");
  assert.deepEqual([items[1].x, items[1].y], [0.25, 0.5]);
  assert.deepEqual(items[0].box, { x1: 0.1, y1: 0.1, x2: 0.6, y2: 0.15 });
  assert.equal(pdfAnnotationsOnPage(tree, 5).length, 1);
  assert.deepEqual(pdfAnnotationsOnPage(tree, 4), []);
  assert.deepEqual(pdfAnnotationsOnPage(tree, 0), []);
  assert.deepEqual(pdfAnnotationsOnPage(null, 3), []);
});

test("a note without x and y sits at the middle of its highlight; props may be a JSON string", () => {
  const t = [{ uid: "n", string: "x", props: JSON.stringify(hlProps(2)), children: [{ uid: "c", string: "hi", props: JSON.stringify({ "plexus-note": { v: 1 } }) }] }];
  const [item] = pdfAnnotationsOnPage(t, 2);
  assert.deepEqual([item.x, item.y], [0.35, 0.125]);
});

test("safeInkPath, rectFractions and the shared constants", () => {
  assert.equal(safeInkPath("M1.5 2L3 4 5 6"), "M1.5 2L3 4 5 6");
  assert.equal(safeInkPath("M1 1Z"), "");
  assert.equal(safeInkPath(7), "");
  assert.deepEqual(rectFractions({ x1: 0, y1: 0, x2: 300, y2: 400, width: 600, height: 800 }), { x1: 0, y1: 0, x2: 0.5, y2: 0.5 });
  assert.equal(rectFractions({ x1: 0 }), null);
  assert.equal(INK_SPACE, 1000);
  assert.equal(ANNOT_HEX.blue, "#2f6fde");
});
