import test from "node:test";
import assert from "node:assert/strict";
import { backUses, setBackUses } from "../src/model/back-uses.js";

test("backUses reads the registered lookup and is empty without one", () => {
  assert.deepEqual(backUses("a"), []);
  const off = setBackUses((uid) => (uid === "a" ? [{ drawingUid: "d", elementId: "e" }] : []));
  assert.deepEqual(backUses("a"), [{ drawingUid: "d", elementId: "e" }]);
  assert.deepEqual(backUses(""), []);
  off();
  assert.deepEqual(backUses("a"), []);
  setBackUses(() => { throw new Error("x"); });
  assert.deepEqual(backUses("a"), []);
  setBackUses(null);
});
