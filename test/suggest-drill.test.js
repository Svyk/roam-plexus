import assert from "node:assert/strict";
import test from "node:test";

import { budget } from "./helpers-bench.js";
import { parseRegion } from "../src/model/region.js";
import { wrapSelection } from "../src/view/link-suggest.js";
import {
  DRAWING_ROWS_QUERY, USES_OF_Q, buildDrillRows, drawingIndex, drawingsOfRow, drillFilter, filterDrill, frameRegionText, isDrawingString,
  kindLabel, refOf, sourceLabel, usesUids,
} from "../src/model/suggest-drill.js";

const DRAWING = "{{[[excalidraw]]}}";
const frame = (id, name, extra = {}) => ({ id, type: "frame", name, x: id === "f1" ? 0 : 300, y: 0, width: 100, height: 80, version: 1, isDeleted: false, ...extra });
const rect = (id, frameId) => ({ id, type: "rectangle", x: 10, y: 10, width: 20, height: 20, frameId, version: 1, isDeleted: false });
const entry = (uid, string) => ({ uid, string, region: parseRegion(string) });

test("the queries ask for drawings by their macro and for one list of uids", () => {
  assert.match(DRAWING_ROWS_QUERY, /:node\/title "excalidraw"/);
  assert.match(USES_OF_Q, /\[\?u \.\.\.\]/);
});

test("isDrawingString and drawingIndex keep drawing blocks only, stable by uid", () => {
  assert.equal(isDrawingString(DRAWING), true);
  assert.equal(isDrawingString(`  ${DRAWING} x`), true);
  assert.equal(isDrawingString("see {{[[excalidraw]]}}"), false);
  assert.equal(isDrawingString(null), false);
  const index = drawingIndex([
    ["Map", "bbbbbbbbb", DRAWING],
    ["Map", "aaaaaaaaa", DRAWING],
    ["Map", "aaaaaaaaa", DRAWING],
    ["Notes", "ccccccccc", "text [[excalidraw]]"],
    ["Bad", "no", DRAWING],
    [null, "ddddddddd", DRAWING],
    "junk",
  ]);
  assert.deepEqual(index.byTitle.get("map").map((d) => d.uid), ["aaaaaaaaa", "bbbbbbbbb"]);
  assert.equal(index.byTitle.has("notes"), false);
  assert.equal(index.uids.size, 2);
  assert.deepEqual(drawingIndex(null).byTitle.size, 0);
});

test("drawingsOfRow: a drawing block, a page that holds drawings, and nothing else", () => {
  const index = drawingIndex([["Map", "aaaaaaaaa", DRAWING]]);
  assert.deepEqual(drawingsOfRow(index, { kind: "block", uid: "aaaaaaaaa", str: "x", pageTitle: "Map" }), [{ uid: "aaaaaaaaa", title: "Map" }]);
  assert.equal(drawingsOfRow(index, { kind: "block", uid: "zzzzzzzzz", str: "plain" }).length, 0);
  assert.equal(drawingsOfRow(index, { kind: "block", uid: "zzzzzzzzz", str: DRAWING }).length, 1);
  assert.equal(drawingsOfRow(index, { kind: "page", title: "MAP" }).length, 1);
  assert.equal(drawingsOfRow(index, { kind: "page", title: "Other" }).length, 0);
  assert.equal(drawingsOfRow(index, { kind: "create", title: "Map" }).length, 0);
  assert.equal(drawingsOfRow(null, { kind: "page", title: "Map" }).length, 0);
  const many = drawingIndex(Array.from({ length: 9 }, (_, i) => ["Big", `id000000${i}`, DRAWING]));
  assert.equal(drawingsOfRow(many, { kind: "page", title: "Big" }).length, 6);
});

test("buildDrillRows lists frames, then supported saved regions, with kind badges and usage", () => {
  const elements = [frame("f1", "Intro"), frame("f2", ""), rect("r1", "f1")];
  const regions = [
    entry("reg000001", "{{[[plexus-region]]: k=frame d=ddddddddd fr=f1 pad=10}} Intro slice"),
    entry("reg000002", "{{[[plexus-region]]: k=area d=ddddddddd ids=r1 pad=10}}"),
    entry("reg000003", "{{[[plexus-region]]: k=img}}"),
    entry("reg000004", "{{[[plexus-region]]: k=nope d=ddddddddd}}"),
    { uid: "reg000005", string: "junk", region: null },
  ];
  const uses = new Map([["reg000001", 3], ["reg000002", 1]]);
  const rows = buildDrillRows([{ uid: "ddddddddd", title: "Map", elements, regions, rev: "7" }], uses);
  assert.deepEqual(rows.map((r) => [r.kind, r.name, r.badge]), [
    ["dframe", "Frame 1", "Frame"], ["dframe", "Intro", "Frame"], ["region", "Intro slice", "Frame"], ["region", "Area 2", "Area"],
  ]);
  const intro = rows[1];
  assert.equal(intro.existingUid, "reg000001");
  assert.equal(intro.note, "Used in 3 blocks");
  assert.equal(rows[0].existingUid, null);
  assert.equal(rows[0].note, "");
  assert.equal(rows[3].note, "Used in 1 block");
  assert.match(rows[1].aria, /Intro, Frame, Used in 3 blocks/);
  assert.ok(rows.every((r) => r.search === r.search.toLowerCase()));
});

test("a drill over several drawings tells the rows apart by their page", () => {
  const rows = buildDrillRows([
    { uid: "aaaaaaaaa", title: "One", elements: [frame("f1", "A")], regions: [] },
    { uid: "bbbbbbbbb", title: "", elements: [frame("f1", "B")], regions: [] },
  ]);
  assert.deepEqual(rows.map((r) => r.where), ["One", "Drawing 2"]);
  assert.notEqual(rows[0].key, rows[1].key);
  assert.equal(sourceLabel([{ title: "One" }, { title: "Two" }]), "One · 2 drawings");
  assert.equal(sourceLabel([{ title: "One" }]), "One");
  assert.equal(sourceLabel([]), "Frames and regions");
  assert.deepEqual(buildDrillRows(null), []);
  assert.deepEqual(buildDrillRows([{ uid: "bad", elements: [frame("f1", "A")] }]), []);
});

test("usesUids collects region block uids once", () => {
  const regions = [{ uid: "aaaaaaaaa" }, { uid: "aaaaaaaaa" }, { uid: "bad uid" }, null];
  assert.deepEqual(usesUids([{ regions }, { regions: [{ uid: "bbbbbbbbb" }] }, null]), ["aaaaaaaaa", "bbbbbbbbb"]);
});

test("refOf and frameRegionText: a region is a ref, a bare frame needs a region block first", () => {
  const rows = buildDrillRows([{ uid: "ddddddddd", title: "Map", elements: [frame("f1", "Intro"), frame("f2", "Bare")], regions: [entry("reg000001", "{{[[plexus-region]]: k=frame d=ddddddddd fr=f1 pad=10}}")] }]);
  const [bare, intro, saved] = rows;
  assert.equal(refOf(intro), "((reg000001))");
  assert.equal(refOf(saved), "((reg000001))");
  assert.equal(refOf(bare), null);
  assert.equal(frameRegionText(bare), "{{[[plexus-region]]: k=frame d=ddddddddd fr=f2 pad=10}} Bare");
  assert.equal(frameRegionText(saved), null);
  assert.equal(refOf(null), null);
});

test("kindLabel names every kind and any new one", () => {
  assert.equal(kindLabel("cframe"), "Frame");
  assert.equal(kindLabel("imgrect"), "Image crop");
  assert.equal(kindLabel("box"), "Snip");
  assert.equal(kindLabel("lasso"), "Lasso");
  assert.equal(kindLabel(""), "Region");
});

test("filterDrill matches every word, ranks prefixes first, and does not mutate", () => {
  const rows = ["Intro slide", "The intro", "Outro", "Slide intro"].map((name, i) => ({ id: String(i), search: `${name} frame`.toLowerCase() }));
  const before = JSON.stringify(rows);
  assert.deepEqual(filterDrill(rows, "intro").map((r) => r.id), ["0", "1", "3"]);
  assert.deepEqual(filterDrill(rows, "intro slide").map((r) => r.id), ["0", "3"]);
  assert.deepEqual(filterDrill(rows, "  ").map((r) => r.id), ["0", "1", "2", "3"]);
  assert.deepEqual(filterDrill(rows, "zzz"), []);
  assert.deepEqual(filterDrill(null, "a"), []);
  assert.equal(JSON.stringify(rows), before);
});

test("drillFilter is the text typed after the base; editing the base away ends the drill", () => {
  assert.equal(drillFilter("arch", "arch"), "");
  assert.equal(drillFilter("arch", "arch  fra "), "fra");
  assert.equal(drillFilter("", "x"), "x");
  assert.equal(drillFilter("arch", "arc"), null);
  assert.equal(drillFilter("arch", "other"), null);
});

test("wrapSelection: [ then [ wraps a selection, with the caret after it", () => {
  const first = wrapSelection("see words now", 4, 9, "[");
  assert.deepEqual(first, { text: "see [words] now", start: 5, end: 10, selection: "words", pair: false });
  const second = wrapSelection(first.text, first.start, first.end, "[");
  assert.deepEqual(second, { text: "see [[words]] now", start: 11, end: 11, selection: "words", pair: true });
  const block = wrapSelection(wrapSelection("pick me", 0, 4, "(").text, 1, 5, "(");
  assert.equal(block.text, "((pick)) me");
  assert.equal(block.start, 6);
  assert.equal(wrapSelection("[[words]]", 2, 7, "["), null);
  assert.equal(wrapSelection("a\nb", 0, 3, "["), null);
  assert.equal(wrapSelection("a [b] c", 2, 5, "["), null);
  assert.equal(wrapSelection("abc", 1, 1, "["), null);
  assert.equal(wrapSelection("abc", 0, 3, "{"), null);
  assert.equal(wrapSelection("x".repeat(300), 0, 300, "["), null);
});

test("filtering a drill list of 200 rows stays well under a frame", () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: String(i), search: `frame number ${i} section ${i % 7} frame` }));
  const words = ["f", "fra", "frame 1", "number 15 sec", "zz"];
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) for (const w of words) filterDrill(rows, w);
    best = Math.min(best, (performance.now() - t0) / (50 * words.length));
  }
  assert.ok(best < budget(16), `one filter took ${best.toFixed(3)} ms`);
});
