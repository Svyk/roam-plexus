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

test("apply re-aims a bound arrow after a command moves its shape", () => {
  const a = rect("a", { x: 0, y: 0, width: 100, height: 100 });
  const b = rect("b", { x: 300, y: 0, width: 100, height: 100 });
  const ar = {
    ...baseElement("ar", "arrow", 104, 50, 192, 0), points: [[0, 0], [192, 0]], elbowed: false,
    startBinding: { elementId: "a", focus: 0, gap: 4 }, endBinding: { elementId: "b", focus: 0, gap: 4 },
  };
  const scene = [a, b, ar];
  const writes = [];
  const app = { getSceneElementsIncludingDeleted: () => scene, state: {} };
  const ed = { app, drawingUid: "uid000001" };
  const guard = { guardedWrite: (_a, opts) => { writes.push(opts); return true; } };
  const env = createPackEnv({ doc: {}, native: { activeEditor: () => ed, selectedElementIds: () => [] }, guard, toaster: { show() {} }, measure: (t, s) => t.length * s });
  const move = (el) => (el.id === "b" ? { ...el, x: 300, y: 200, version: el.version + 1 } : el);
  env.apply(ed, "Fn", (cur) => cur.map(move));
  const fromFn = writes[0].next(scene).find((el) => el.id === "ar");
  assert.ok(fromFn.version > ar.version);
  assert.ok(fromFn.y + fromFn.points[1][1] > 100);
  env.apply(ed, "Arr", scene.map(move));
  const fromArr = writes[1].next.find((el) => el.id === "ar");
  assert.ok(fromArr.version > ar.version);
  assert.deepEqual(fromArr.points, fromFn.points);
});
