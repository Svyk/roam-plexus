import assert from "node:assert/strict";
import test from "node:test";

import {
  hashProps, highlightProps, highlightString, notesAnchorPlan, planHighlightWrites, roamColour, scaledRect, validHighlightProps,
} from "../src/model/pdf-highlight-write.js";

const page = { pageNumber: 3, width: 600, height: 800 };
const box = { x1: 0.1, y1: 0.2, x2: 0.5, y2: 0.25 };
let n = 0;
const gen = () => `u${++n}`.padEnd(9, "0");

test("a rect is Roam's scaled rect: page pixels at scale 1 over the page size", () => {
  assert.deepEqual(scaledRect(box, page), { x1: 60, y1: 160, x2: 300, y2: 200, width: 600, height: 800, pageNumber: 3 });
  assert.equal(scaledRect({ x1: 0.5, y1: 0.2, x2: 0.5, y2: 0.3 }, page), null);
  assert.equal(scaledRect(box, { pageNumber: 0, width: 1, height: 1 }), null);
});

test("highlight props carry exactly Roam's keys and pass the guard; a missing text or a stray key fails it", () => {
  const position = { boundingRect: scaledRect(box, page), rects: [scaledRect(box, page)], pageNumber: 3 };
  const props = highlightProps({ uid: "hl0000001", text: "Water crosses", position, hash: { "pdf-content-hash": "abc", "pdf-fingerprints": ["f1"] } });
  assert.equal(validHighlightProps(props, "hl0000001"), true);
  assert.equal(validHighlightProps({ ...props, extra: 1 }, "hl0000001"), false);
  assert.equal(validHighlightProps(highlightProps({ uid: "hl0000001", text: "", position }), "hl0000001"), false);
  assert.equal(validHighlightProps(props, "other0001"), false);
  assert.equal(highlightString("Water  crosses #h/red", "blue"), "Water crosses #h/blue");
  assert.equal(roamColour("pink"), "red");
  assert.equal(roamColour("orange"), "yellow");
});

test("the hash keys come from the page's other highlights, else the page's own attributes, never invented", () => {
  const tree = [{ string: "Notes by [[Svy]]", children: [{ string: "[[December 1st, 2026]]", children: [{
    string: "x #h/yellow", props: { ":pdf-highlight": { ":type": "text" }, ":pdf-content-hash": "H1", ":pdf-fingerprints": ["a", "b"] },
  }] }] }];
  assert.deepEqual(hashProps(tree), { "pdf-content-hash": "H1", "pdf-fingerprints": ["a", "b"] });
  assert.deepEqual(hashProps([], { contentHash: "H2" }), { "pdf-content-hash": "H2" });
  assert.deepEqual(hashProps([]), {});
});

test("the anchor: Notes by [[user]] then [[date]] on the home page, creating only what is missing", () => {
  const none = notesAnchorPlan([], { pageUid: "home00001", authorTitle: "Svy", dateTitle: "December 14th, 2026", generateUid: gen });
  assert.deepEqual(none.ops.map((o) => [o.parentUid, o.string]), [["home00001", "Notes by [[Svy]]"], [none.notesUid, "[[December 14th, 2026]]"]]);
  const tree = [{ uid: "notes0001", string: "Notes by [[Svy]]", children: [{ uid: "day000001", string: "[[December 14th, 2026]]", children: [] }] }];
  const have = notesAnchorPlan(tree, { pageUid: "home00001", authorTitle: "Svy", dateTitle: "December 14th, 2026", generateUid: gen });
  assert.deepEqual(have.ops, []);
  assert.equal(have.dateUid, "day000001");
  const day = notesAnchorPlan(tree, { pageUid: "home00001", authorTitle: "Svy", dateTitle: "December 15th, 2026", generateUid: gen });
  assert.equal(day.ops.length, 1);
  assert.equal(day.ops[0].parentUid, "notes0001");
  assert.equal(notesAnchorPlan([], { pageUid: "home00001", dateTitle: "x", generateUid: gen }).error, "no-author");
});

test("planHighlightWrites: one highlight block per rect under the date block, string `<text> #h/<colour>`, valid props, bad rects skipped", () => {
  const tree = [{ uid: "notes0001", string: "Notes by [[Svy]]", children: [{ uid: "day000001", string: "[[December 14th, 2026]]", children: [] }] }];
  const w = planHighlightWrites({
    tree, pageUid: "home00001", authorTitle: "Svy", dateTitle: "December 14th, 2026", pageAttrs: { contentHash: "H" }, generateUid: gen,
    highlights: [
      { page, box, text: "Water crosses the membrane", colour: "yellow" },
      { page, box: { x1: 0.3, y1: 0.3, x2: 0.3, y2: 0.4 }, text: "flat", colour: "red" },
      { page, box, text: "", colour: "pink" },
    ],
  });
  assert.equal(w.ok, true);
  assert.equal(w.skipped, 1);
  assert.equal(w.ops.length, 2);
  assert.ok(w.ops.every((o) => o.parentUid === "day000001"));
  assert.equal(w.ops[0].string, "Water crosses the membrane #h/yellow");
  assert.equal(w.ops[1].string, "Highlight #h/red", "an empty text falls back to a label; pink is Roam's red");
  for (const op of w.ops) assert.equal(validHighlightProps(op.props, op.uid), true);
  assert.equal(w.ops[0].props["pdf-content-hash"], "H");
  assert.equal(planHighlightWrites({ tree: [], pageUid: "h", dateTitle: "d", generateUid: gen, highlights: [] }).ok, false);
});
