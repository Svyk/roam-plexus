import assert from "node:assert/strict";
import test from "node:test";

import {
  DEVICE, DEVICE_LABEL, LIBRARIES_QUERY, LIBRARY_CAP, LIBRARY_NAME_MAX, SHAPES_QUERY, SHAPE_NAME_MAX, checkLibraryName, cleanLibraryName,
  cleanShapeName, libraryNameFromTitle, libraryTitle, mapLibraryRows, mapShapeRows, planTransfer, roomLeft, shapeNames, transferMessage,
} from "../src/model/library-store.js";

test("library names lose brackets, tags, slashes and attribute marks and are capped", () => {
  assert.equal(cleanLibraryName("  [[Arrows]] #a/b\\c::d  "), "Arrows a b c d");
  assert.equal(cleanLibraryName(null), "");
  assert.equal(cleanLibraryName("x".repeat(100)).length, LIBRARY_NAME_MAX);
});

test("shape names are plain one-line text; an empty one takes the fallback", () => {
  assert.equal(cleanShapeName("((uid)) {{[[embed]]}} a::b #c\n d"), "uid embed a b c d");
  assert.equal(cleanShapeName("  ", "Shape 3"), "Shape 3");
  assert.equal(cleanShapeName("y".repeat(200)).length, SHAPE_NAME_MAX);
  assert.deepEqual(shapeNames([{ name: "Up" }, {}, { name: "[[ ]]" }], 4), ["Up", "Shape 6", "Shape 7"]);
});

test("titles and names map both ways; only direct children of Plexus/Libraries count", () => {
  assert.equal(libraryTitle("Arrows"), "Plexus/Libraries/Arrows");
  assert.equal(libraryNameFromTitle("Plexus/Libraries/Arrows"), "Arrows");
  assert.equal(libraryNameFromTitle("Plexus/Libraries/Arrows/Deep"), null);
  assert.equal(libraryNameFromTitle("Plexus/Libraries/"), null);
  assert.equal(libraryNameFromTitle("Plexus/Templates"), null);
  assert.equal(libraryNameFromTitle(undefined), null);
});

test("checkLibraryName: empty, reserved and duplicate names are refused; renaming to the same name in another case is fine", () => {
  assert.equal(checkLibraryName("  ").error, "Give the library a name");
  assert.match(checkLibraryName("this DEVICE").error, /editor library/);
  assert.match(checkLibraryName("device").error, /editor library/);
  assert.match(checkLibraryName("arrows", ["Arrows"]).error, /exists/);
  assert.deepEqual(checkLibraryName("ARROWS", ["Arrows"], { except: "Arrows" }), { name: "ARROWS", error: null });
  assert.deepEqual(checkLibraryName("Pumps", ["Arrows"]), { name: "Pumps", error: null });
});

test("the queries take the title as an argument and match any plexus-shape fence and drawing macro without returning payloads", () => {
  assert.match(LIBRARIES_QUERY, /Plexus\/Libraries\//);
  assert.match(SHAPES_QUERY, /:in \$ \?title/);
  assert.match(SHAPES_QUERY, /\{\{\[\[excalidraw\]\]\}\}/);
  assert.match(SHAPES_QUERY, /\[\(clojure\.string\/starts-with\? \?cs "```"\)\]/);
  assert.match(SHAPES_QUERY, /\[\(clojure\.string\/includes\? \?cs "plexus-shape\/"\)\]/);
  assert.ok(!SHAPES_QUERY.includes('starts-with? ?cs "```plexus-shape"'), "accepts plain text and unlabelled fences too");
  assert.ok(!SHAPES_QUERY.includes("Plexus"));
});

test("mapLibraryRows sorts by name, drops duplicates, deeper pages and junk", () => {
  const rows = [["Plexus/Libraries/b", "u2"], ["Plexus/Libraries/A", "u1"], ["Plexus/Libraries/a", "u3"], ["Plexus/Libraries/x/y", "u4"], null, ["Other", "u5"]];
  assert.deepEqual(mapLibraryRows(rows).map((r) => r.name), ["A", "b"]);
  assert.deepEqual(mapLibraryRows(undefined), []);
});

test("mapShapeRows orders by block order, keeps one drawing per name block and cleans names", () => {
  const rows = [["b2", "Two", 1, "d2", 5], ["b1", "[[One]]", 0, "d9", 7], ["b1", "[[One]]", 0, "d1", 8], ["", "x", 2, "d", 1], ["b3", "Three", "x", "d3", "y"]];
  const out = mapShapeRows(rows);
  assert.deepEqual(out.map((s) => [s.blockUid, s.drawingUid, s.name]), [["b1", "d1", "One"], ["b3", "d3", "Three"], ["b2", "d2", "Two"]]);
  assert.equal(out[1].editTime, 0);
  assert.deepEqual(mapShapeRows(null), []);
});

test("roomLeft counts down to the soft limit of 10,000", () => {
  assert.equal(LIBRARY_CAP, 10000);
  assert.equal(roomLeft(0), 10000);
  assert.equal(roomLeft(9999), 1);
  assert.equal(roomLeft(12000), 0);
  assert.equal(roomLeft(NaN), 10000);
});

test("planTransfer refuses an empty pick and the same library", () => {
  assert.match(planTransfer({ from: "A", to: "B", count: 0 }).error, /Select/);
  assert.match(planTransfer({ from: "A", to: "A", count: 1 }).error, /different/);
  assert.deepEqual(planTransfer({ from: DEVICE, to: "B", count: 2, move: 1 }), { from: DEVICE, to: "B", move: true, count: 2 });
});

test("transferMessage names the verb, the count, the library and what was left out", () => {
  assert.equal(transferMessage({ move: true, count: 1, to: "Arrows" }), "Moved 1 shape to Arrows");
  assert.equal(transferMessage({ move: false, count: 3, to: DEVICE, skipped: 1, failed: 2 }), `Copied 3 shapes to ${DEVICE_LABEL} (1 left out, 2 failed)`);
});
