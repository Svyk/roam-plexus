import assert from "node:assert/strict";
import test from "node:test";

import { createPackEnv } from "../src/packs/env.js";
import { baseElement } from "../src/model/embeds.js";

const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 0, 0, 10, 10), ...extra });

function setup() {
  const writes = [];
  const app = { getSceneElementsIncludingDeleted: () => [], state: {} };
  const ed = { app, drawingUid: "uid000001" };
  const guard = { guardedWrite: (a, opts) => { writes.push(opts); return true; } };
  const env = createPackEnv({ doc: {}, native: { activeEditor: () => ed, selectedElementIds: () => [] }, guard, toaster: { show() {} }, measure: (t, s) => t.length * s });
  return { env, ed, writes };
}

test("apply heals an array next, a function next, and insert", () => {
  const broken = rect("r", { boundElements: [{ id: "gone", type: "arrow" }] });
  const { env, ed, writes } = setup();
  env.apply(ed, "Arr", [broken]);
  assert.equal(writes[0].next[0].boundElements, null);
  env.apply(ed, "Fn", (cur) => [...cur, broken]);
  assert.equal(writes[1].next([])[0].boundElements, null);
  env.insert(ed, "Ins", [broken]);
  assert.equal(writes[2].next([])[0].boundElements, null);
});

test("apply passes a clean array through unchanged", () => {
  const clean = [rect("c")];
  const { env, ed, writes } = setup();
  env.apply(ed, "Clean", clean);
  assert.equal(writes[0].next, clean);
  env.apply(ed, "CleanFn", () => clean);
  assert.equal(writes[1].next([]), clean);
});
