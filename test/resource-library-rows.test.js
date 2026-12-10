import assert from "node:assert/strict";
import test from "node:test";

import { elementsSize, resourceInfo } from "../src/model/resource-info.js";
import { mapShapeRows } from "../src/model/library-store.js";
import { filterItems, libraryRows, mergeResults, pageShapeRows, withLibraryLabel } from "../src/model/resource-tools.js";
import { budget } from "./helpers-bench.js";

const shapes = [
  { blockUid: "b1", drawingUid: "d1", name: "Up arrow", editTime: 10 },
  { blockUid: "b2", drawingUid: "d2", name: "", editTime: 20 },
];

test("pageShapeRows: one library tile per shape, keyed by the name block, searchable by library name", () => {
  const rows = pageShapeRows("Arrows", shapes);
  assert.deepEqual(rows.map((r) => r.key), ["library:pg-b1", "library:pg-b2"]);
  assert.deepEqual(rows.map((r) => r.name), ["Up arrow", "Shape 2"]);
  assert.deepEqual(rows.map((r) => r.source), ["page", "page"]);
  assert.equal(rows[0].library, "Arrows");
  assert.equal(rows[0].blockUid, "b1");
  assert.equal(rows[0].drawingUid, "d1");
  assert.equal(rows[0].rev, "10|Up arrow");
  assert.equal(rows[0].search, "up arrow arrows");
  assert.deepEqual(filterItems(rows, { query: "arrows" }).length, 2);
  assert.deepEqual(pageShapeRows("A", null), []);
});

test("a changed name or edit time changes the tile's revision so its preview reloads", () => {
  const a = pageShapeRows("A", [{ blockUid: "b", drawingUid: "d", name: "x", editTime: 1 }])[0];
  const b = pageShapeRows("A", [{ blockUid: "b", drawingUid: "d", name: "x", editTime: 2 }])[0];
  assert.notEqual(a.rev, b.rev);
});

test("withLibraryLabel puts the library name on the tile and in the search text; frameworks stay as they are", () => {
  const [row] = pageShapeRows("Arrows", shapes);
  const labelled = withLibraryLabel(row);
  assert.equal(labelled.meta, "Arrows");
  assert.match(labelled.search, /arrows/);
  const device = withLibraryLabel({ ...libraryRows([{ id: "x", name: "Pump", elements: [{ id: "e" }, { id: "f" }] }])[0], library: "This device" });
  assert.equal(device.meta, "This device · 2 elements");
  const fw = { kind: "library", name: "SWOT", meta: "Framework", search: "swot" };
  assert.equal(withLibraryLabel(fw), fw);
  assert.equal(row.meta, "");
});

test("the All tab's Shapes part keeps shapes of every library together under one cap", () => {
  const rows = pageShapeRows("A", Array.from({ length: 80 }, (_, i) => ({ blockUid: `b${i}`, drawingUid: `d${i}`, name: `s${i}` }))).map(withLibraryLabel);
  const merged = mergeResults({ library: rows }, { cap: 60 });
  assert.equal(merged.items.length, 61);
  assert.equal(merged.more[0].tab, "library");
});

test("mapping 500 shape rows and measuring 5,000 elements stay fast", () => {
  const rows = Array.from({ length: 500 }, (_, i) => [`b${i}`, `name ${i}`, i, `d${i}`, i]);
  const els = Array.from({ length: 5000 }, (_, i) => ({ id: `e${i}`, type: "rectangle", x: i, y: i % 50, width: 10, height: 10, isDeleted: false }));
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    assert.equal(mapShapeRows(rows).length, 500);
    assert.equal(pageShapeRows("L", mapShapeRows(rows)).length, 500);
    assert.equal(elementsSize(els).count, 5000);
    assert.equal(resourceInfo({ kind: "drawing", id: "d", name: "n", meta: "p" }, { elementsOf: () => els }).rows.length > 3, true);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});
