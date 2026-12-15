import assert from "node:assert/strict";
import test from "node:test";

import {
  FROM_DIAGRAM, FROM_OTHER, NO_RECORD, dropChoice, dropCandidate, lookupSheet, parseSheetRows, pickList, planOriginal, probeSize, sheetSizes, textInBox,
} from "../src/model/lift-lookup.js";

const props = (sheet) => ({ plexus: { sheet } });
const mine = { id: 100, kind: "excalidraw", drawingUid: "draw00001", sceneRect: { x: 0, y: 0, w: 400, h: 600 }, paper: "a4", w: 210, h: 297, made: 5 };
const rows = [
  ["rec000001", "{{[[plexus-sheet]]}} [[December 14th, 2026]] A4", props(mine)],
  ["rec000002", "{{[[plexus-sheet]]}} x", { ":plexus": { ":sheet": { ":id": 200, ":kind": "board", ":drawingUid": "b0000001" } } }],
  ["rec000003", "{{[[plexus-sheet]]}} x", props({ ...mine, id: 300, drawingUid: "other0001", made: 9 })],
  ["rec000004", "not a record", props(mine)],
  ["rec000005", "{{[[plexus-sheet]]}} bad", { plexus: {} }],
];
const records = parseSheetRows(rows);

test("sheet rows parse from this plugin and from Plexus Diagram, junk is dropped", () => {
  assert.deepEqual(records.map((r) => [r.id, r.kind, r.usable]), [[100, "excalidraw", true], [200, "board", false], [300, "excalidraw", true]]);
  assert.deepEqual(pickList(records, "draw00001").map((r) => r.id), [100]);
});

test("lookup: our record is ok; no record, a Diagram sheet, another drawing and no code are told apart", () => {
  const ask = (info, picked = "") => lookupSheet({ info, records, drawingUid: "draw00001", picked });
  assert.equal(ask({ marked: true, codeOk: true, sheetId: 100 }).record.uid, "rec000001");
  const unknown = ask({ marked: true, codeOk: true, sheetId: 999 });
  assert.deepEqual([unknown.status, unknown.reason, unknown.message], ["pick", "unknown-id", NO_RECORD], "an id with no record is never trusted");
  assert.deepEqual(ask({ marked: true, codeOk: true, sheetId: 200 }), { status: "stop", message: FROM_DIAGRAM });
  assert.deepEqual(ask({ marked: true, codeOk: true, sheetId: 300 }), { status: "stop", message: FROM_OTHER, open: "other0001" });
  assert.equal(ask({ marked: true, codeOk: false, sheetId: null }).reason, "no-code");
  assert.equal(ask({ marked: true, codeOk: false, codeGuess: true, sheetId: 100 }).record.uid, "rec000001", "a guessed id that matches a record is accepted");
  assert.equal(ask({ marked: true, codeOk: false, codeGuess: true, sheetId: 999 }).reason, "unknown-id");
  assert.equal(ask({ marked: true, codeOk: false, codeGuess: false, sheetId: 100 }).reason, "no-code");
  assert.equal(ask({ marked: false, codeOk: false, sheetId: null }).reason, "no-marks");
  assert.equal(ask({ marked: false }, "rec000001").status, "ok", "a picked sheet wins");
  assert.equal(ask({ marked: false }, "rec000003").status, "pick", "a sheet of another drawing cannot be picked");
});

test("code sizes: the graph's own sheets first, then the core's papers both ways, no repeats", () => {
  const sizes = sheetSizes(records, { a4: { w: 210, h: 297 }, letter: { w: 215.9, h: 279.4 } });
  assert.deepEqual(sizes[0], { w: 210, h: 297 });
  assert.equal(sizes.length, 4);
});

test("the printed original: the elements that overlap the paper, and where their picture lands on the canvas", () => {
  const els = [
    { id: "in", type: "rectangle", x: 50, y: 100, width: 100, height: 50, angle: 0, isDeleted: false },
    { id: "edge", type: "rectangle", x: 380, y: 580, width: 100, height: 100, angle: 0, isDeleted: false },
    { id: "out", type: "rectangle", x: 900, y: 900, width: 10, height: 10, angle: 0, isDeleted: false },
    { id: "gone", type: "rectangle", x: 50, y: 100, width: 10, height: 10, angle: 0, isDeleted: true },
  ];
  const p = planOriginal({ sheet: records[0], w: 800, h: 1200, elements: els, appState: { frameRendering: { name: false } } });
  assert.deepEqual(p.ids.sort(), ["edge", "in"]);
  assert.deepEqual(p.bounds, [50, 100, 480, 680]);
  assert.deepEqual(p.draw, { x: 100, y: 200, w: 860, h: 1160 });
  assert.equal(p.scale, 2);
  assert.deepEqual(planOriginal({ sheet: records[0], w: 800, h: 1200, elements: [els[2]], appState: {} }).ids, []);
  assert.equal(planOriginal({ sheet: { sceneRect: null }, w: 1, h: 1, elements: [] }), null);
});

test("the printed original leaves out every element a lift added", () => {
  const lifted = (id, layer) => ({ id, type: "rectangle", x: 60, y: 110, width: 20, height: 20, angle: 0, isDeleted: false, customData: { plexus: { lift: { sheet: 1, layer } } } });
  const own = { id: "own", type: "rectangle", x: 50, y: 100, width: 100, height: 50, angle: 0, isDeleted: false };
  const els = [own, lifted("ink1", "ink"), lifted("band1", "band"), lifted("note1", "note")];
  const p = planOriginal({ sheet: records[0], w: 800, h: 1200, elements: els, appState: {} });
  assert.deepEqual(p.ids, ["own"]);
  assert.deepEqual(planOriginal({ sheet: records[0], w: 800, h: 1200, elements: els.slice(1), appState: {} }).ids, []);
});

test("page text under a highlight: items whose centre is inside, in reading order", () => {
  const view = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
  const item = (str, x, y) => ({ str, width: 40, height: 10, transform: [10, 0, 0, 10, x, y] });
  // baseline y 600 in pdf space is 200 px from the top
  const items = [item("crosses", 120, 600), item("Water", 60, 600), item("below", 60, 400), item("next", 60, 585)];
  assert.equal(textInBox(items, view, { x1: 0.05, y1: 0.2, x2: 0.5, y2: 0.27 }), "Water crosses next");
  assert.equal(textInBox(items, view, { x1: 0.9, y1: 0, x2: 1, y2: 1 }), "");
  assert.equal(textInBox(items, {}, { x1: 0, y1: 0, x2: 1, y2: 1 }), "");
});

test("page text under a highlight: a long OCR row keeps only the words in the box; a box inside one word gives that word", () => {
  const view = { width: 1000, height: 1000, transform: [1, 0, 0, -1, 0, 1000] };
  const row = { str: "0.01 0.01 0.03 0.04", width: 600, height: 10, transform: [10, 0, 0, 10, 200, 500] };
  assert.equal(textInBox([row], view, { x1: 0.2, y1: 0.48, x2: 0.5, y2: 0.52 }), "0.01 0.01");
  assert.equal(textInBox([row], view, { x1: 0.57, y1: 0.48, x2: 0.6, y2: 0.52 }), "0.03");
  assert.equal(textInBox([row], view, { x1: 0.6, y1: 0.48, x2: 0.9, y2: 0.52 }), "0.04");
});

test("a dropped image is worth a look only when it is one photo-sized image file", () => {
  const f = (type, size) => ({ type, size });
  assert.ok(dropCandidate([f("image/jpeg", 2e6)]));
  assert.equal(dropCandidate([f("image/jpeg", 2e6), f("image/jpeg", 2e6)]), null);
  assert.equal(dropCandidate([f("image/jpeg", 1000)]), null, "an icon or a small screenshot");
  assert.equal(dropCandidate([f("image/svg+xml", 2e6)]), null);
  assert.equal(dropCandidate([f("application/pdf", 2e6)]), null);
  assert.deepEqual(probeSize(4000, 3000), { width: 1200, height: 900 });
  assert.deepEqual(probeSize(800, 600), { width: 800, height: 600 });
});

test("after the quick look: marks in time prompt, anything else is the ordinary insert", () => {
  assert.equal(dropChoice({ marked: true, timedOut: false }), "prompt");
  assert.equal(dropChoice({ marked: true, timedOut: true }), "insert");
  assert.equal(dropChoice({ marked: false, timedOut: false }), "insert");
  assert.equal(dropChoice({}), "insert");
});
