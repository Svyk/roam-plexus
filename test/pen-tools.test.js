import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  BUILTIN_PENS, MAX_CUSTOM, allPens, appStatePatch, clashesBuiltin, cleanPreset, findPen, mergeCustom, parseStored, presetFromState,
  removeCustom, serialize, slug, strokePatch, takeStash,
} from "../src/model/pen-tools.js";

const stroke = (extra = {}) => ({ ...baseElement("s", "freedraw", 0, 0, 10, 10), points: [[0, 0], [10, 10]], ...extra });

test("built-in table matches the order and values of the work order", () => {
  assert.deepEqual(BUILTIN_PENS.map((p) => p.id), ["fine", "pen", "marker", "brush", "pencil", "highlighter"]);
  assert.equal(findPen("highlighter").color, "#ffd43b");
  assert.equal(findPen("pencil").opacity, 60);
  assert.equal(findPen("dashed"), null);
  assert.equal(findPen("brush").strokeWidth, 8);
  assert.equal(findPen("highlighter").strokeWidth, 8);
  for (const p of BUILTIN_PENS) assert.deepEqual(Object.keys(p).sort(), ["color", "id", "label", "opacity", "strokeWidth"]);
  assert.equal(findPen("nope"), null);
});

test("app state patch keeps the colour unless the preset has one", () => {
  assert.deepEqual(appStatePatch(findPen("pen")), { currentItemStrokeWidth: 2, currentItemOpacity: 100 });
  assert.equal(appStatePatch(findPen("highlighter")).currentItemStrokeColor, "#ffd43b");
  assert.equal(appStatePatch(findPen("pen"), { currentItemStrokeColor: "#abcdef" }).currentItemStrokeColor, "#abcdef");
  assert.equal(appStatePatch(findPen("highlighter"), { currentItemStrokeColor: "#abcdef" }).currentItemStrokeColor, "#ffd43b");
  assert.equal(appStatePatch(null), null);
});

test("stroke patch only touches live freehand strokes and does not mutate", () => {
  const s = stroke();
  const copy = JSON.parse(JSON.stringify(s));
  assert.deepEqual(strokePatch(s, findPen("highlighter")), { strokeWidth: 8, opacity: 40, strokeColor: "#ffd43b" });
  assert.ok(!("strokeColor" in strokePatch(s, findPen("pen"))));
  assert.deepEqual(s, copy);
  assert.equal(strokePatch(stroke({ locked: true }), findPen("pen")), null);
  assert.equal(strokePatch(stroke({ isDeleted: true }), findPen("pen")), null);
  assert.equal(strokePatch({ ...s, type: "line" }, findPen("pen")), null);
  assert.equal(strokePatch(null, findPen("pen")), null);
  assert.equal(strokePatch(s, null), null);
});

test("a preset from state clamps numbers and falls back for junk", () => {
  const p = presetFromState({ currentItemStrokeWidth: 999, currentItemOpacity: -5, currentItemStrokeColor: "red" }, "  My pen ");
  assert.equal(p.id, "custom-my-pen");
  assert.equal(p.label, "My pen");
  assert.equal(p.strokeWidth, 40);
  assert.equal(p.opacity, 0);
  assert.ok(!("roughness" in p) && !("strokeStyle" in p));
  assert.equal(p.color, null);
  for (const v of [p.strokeWidth, p.opacity]) assert.ok(Number.isFinite(v));
  assert.equal(presetFromState({}, "   "), null);
  assert.equal(presetFromState({}, "!!!"), null);
  assert.equal(presetFromState(undefined, "a").strokeWidth, 2);
});

test("merge replaces by id, caps at the newest and does not mutate", () => {
  const list = [];
  const a = presetFromState({}, "a");
  const once = mergeCustom(list, a);
  assert.deepEqual(list, []);
  assert.equal(once.length, 1);
  const again = mergeCustom(once, { ...a, strokeWidth: 9 });
  assert.equal(again.length, 1);
  assert.equal(again[0].strokeWidth, 9);
  let many = [];
  for (let i = 0; i < MAX_CUSTOM + 3; i++) many = mergeCustom(many, presetFromState({}, `pen ${i}`));
  assert.equal(many.length, MAX_CUSTOM);
  assert.equal(many.at(-1).label, `pen ${MAX_CUSTOM + 2}`);
  assert.equal(many[0].label, "pen 3");
  assert.deepEqual(mergeCustom(once, { nonsense: 1 }), once);
  assert.deepEqual(mergeCustom(null, a), [a]);
});

test("remove and list helpers", () => {
  const a = presetFromState({}, "a");
  const b = presetFromState({}, "b");
  assert.deepEqual(removeCustom([a, b], a.id), [b]);
  assert.deepEqual(removeCustom(null, "x"), []);
  assert.equal(allPens([a]).length, BUILTIN_PENS.length + 1);
  assert.ok(clashesBuiltin(" fine LINER "));
  assert.ok(!clashesBuiltin("mine"));
  assert.equal(slug("Hello, World!"), "hello-world");
});

test("storage parse rejects bad JSON and bad shapes, drops bad entries and built-in ids", () => {
  assert.deepEqual(parseStored("not json"), []);
  assert.deepEqual(parseStored("{}"), []);
  assert.deepEqual(parseStored("null"), []);
  assert.deepEqual(parseStored(undefined), []);
  const good = presetFromState({}, "good");
  const parsed = parseStored(JSON.stringify([good, good, null, 5, { id: "x" }, { id: "pen", label: "Pen" }, { id: "w", label: "W", strokeWidth: "abc", opacity: 500, roughness: 2, strokeStyle: "dashed" }]));
  assert.deepEqual(parsed.map((p) => p.id), ["custom-good", "w"]);
  assert.equal(parsed[1].strokeWidth, 2);
  assert.equal(parsed[1].opacity, 100);
  assert.ok(!("roughness" in parsed[1]));
  assert.equal(parsed[1].strokeStyle, "dashed");
  const long = Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, label: `C${i}` }));
  assert.equal(parseStored(JSON.stringify(long)).length, MAX_CUSTOM);
  assert.deepEqual(parseStored(serialize([good])), [good]);
  assert.equal(cleanPreset({ id: "a", label: "A", color: "javascript:1" }).color, null);
});

test("take stash reads only the three ink values", () => {
  assert.deepEqual(takeStash({ currentItemStrokeWidth: 2, currentItemOpacity: 100, currentItemStrokeColor: "#000", other: 1 }), { currentItemStrokeWidth: 2, currentItemOpacity: 100, currentItemStrokeColor: "#000" });
  assert.deepEqual(takeStash({ currentItemOpacity: 5 }), { currentItemOpacity: 5 });
  assert.deepEqual(takeStash(undefined), {});
});
