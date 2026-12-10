import assert from "node:assert/strict";
import test from "node:test";

import {
  DEVICE, DEVICE_NOTE, SYNCED_NOTE, deviceChoices, moveActionLabel, newItemIds, pickedChoices, resolveLibraryTarget, transferMessage,
} from "../src/model/library-store.js";
import { resourceInfo } from "../src/model/resource-info.js";
import { libraryTargetOf } from "../src/settings.js";

test("resolveLibraryTarget: auto takes the only library, asks with none or several", () => {
  assert.deepEqual(resolveLibraryTarget("auto", ["Arrows"]), { target: "Arrows" });
  assert.deepEqual(resolveLibraryTarget("", ["Arrows"]), { target: "Arrows" });
  assert.deepEqual(resolveLibraryTarget(undefined, []), { ask: true });
  assert.deepEqual(resolveLibraryTarget("auto", ["A", "B"]), { ask: true });
});

test("resolveLibraryTarget: ask, This device and a library name; a gone library asks", () => {
  assert.deepEqual(resolveLibraryTarget("Ask", ["A"]), { ask: true });
  assert.deepEqual(resolveLibraryTarget("This device", ["A"]), { target: DEVICE });
  assert.deepEqual(resolveLibraryTarget("device", []), { target: DEVICE });
  assert.deepEqual(resolveLibraryTarget("pumps", ["Arrows", "Pumps"]), { target: "Pumps" });
  assert.deepEqual(resolveLibraryTarget("Gone", ["Arrows"]), { ask: true });
  assert.deepEqual(resolveLibraryTarget("auto", null), { ask: true });
});

test("libraryTargetOf trims, collapses spaces, caps the length and falls back to auto", () => {
  assert.equal(libraryTargetOf(undefined), "auto");
  assert.equal(libraryTargetOf("   "), "auto");
  assert.equal(libraryTargetOf("  My   shapes "), "My shapes");
  assert.equal(libraryTargetOf("x".repeat(100)).length, 60);
  assert.equal(libraryTargetOf(5), "5");
});

test("moveActionLabel names the one library, else a chooser", () => {
  assert.equal(moveActionLabel(["Arrows"]), "Move to Arrows");
  assert.equal(moveActionLabel([]), "Move to a library…");
  assert.equal(moveActionLabel(["A", "B"]), "Move to a library…");
  assert.equal(moveActionLabel(null), "Move to a library…");
});

test("newItemIds lists the ids that are new, once, in order", () => {
  assert.deepEqual(newItemIds([{ id: "a" }], [{ id: "b" }, { id: "a" }, { id: "c" }, { id: "b" }]), ["b", "c"]);
  assert.deepEqual(newItemIds(null, [{ id: "a" }, {}, null]), ["a"]);
  assert.deepEqual(newItemIds([{ id: "a" }], [{ id: "a" }]), []);
  assert.deepEqual(newItemIds([{ id: "a" }], undefined), []);
});

test("deviceChoices and pickedChoices follow the ticked boxes", () => {
  const rows = [{ name: "One", meta: "2 elements" }, { name: "Two", meta: "" }, { name: "Three", meta: "1 element" }];
  const choices = deviceChoices(rows);
  assert.deepEqual(choices.map((c) => c.key), ["i0", "i1", "i2"]);
  assert.equal(choices[0].label, "One (2 elements)");
  assert.equal(choices[1].label, "Two (shape)");
  assert.deepEqual(pickedChoices(choices, { i0: true, i1: false, i2: true }).map((r) => r.name), ["One", "Three"]);
  assert.deepEqual(pickedChoices(choices, null), []);
  assert.deepEqual(deviceChoices(null), []);
});

test("transferMessage names the shapes that stayed behind, three at most", () => {
  assert.equal(transferMessage({ move: true, count: 8, to: "Arrows", failed: 2, kept: ["A", "B"] }), "Moved 8 shapes to Arrows (2 failed: A, B)");
  assert.equal(transferMessage({ move: true, count: 1, to: "Arrows", failed: 5, kept: ["A", "B", "C", "D", "E"] }), "Moved 1 shape to Arrows (5 failed: A, B, C and 2 more)");
  assert.equal(transferMessage({ move: false, count: 2, to: DEVICE, failed: 1 }), "Copied 2 shapes to This device (1 failed)");
  assert.equal(transferMessage({ move: true, count: 2, to: "X" }), "Moved 2 shapes to X");
});

test("Resource information says where a shape lives", () => {
  const stored = (item) => resourceInfo(item).rows.find((r) => r.label === "Stored")?.value;
  assert.equal(stored({ kind: "library", source: "page", library: "Arrows", name: "Up", blockUid: "b1" }), SYNCED_NOTE);
  assert.equal(stored({ kind: "library", source: "library", name: "Pump" }), DEVICE_NOTE);
  assert.equal(stored({ kind: "library", source: "framework", name: "Kanban" }), undefined);
  assert.equal(SYNCED_NOTE, "Synced with the graph");
  assert.equal(DEVICE_NOTE, "Only on this computer");
});
