import assert from "node:assert/strict";
import test from "node:test";

import { listMethods, methodNames, validateCall } from "../src/model/api-docs.js";
import {
  checkAt, checkIconSize, checkImageBytes, checkRect, checkWatchOptions, createSceneWatch, groupPlan, growBounds, imageBox, imageDataInfo,
  isImageMime, newImageElement, selectedElements, svgNaturalLongSide, ungroupPlan, viewRect,
} from "../src/model/api-tools.js";

const el = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, angle: 0, isDeleted: false, groupIds: [], frameId: null, version: 1, ...extra });
const frozen = (list) => JSON.stringify(list);

test("groupPlan adds one outer group and leaves the input alone", () => {
  const input = [el("a", { groupIds: ["x"] }), el("b"), el("t", { type: "text", containerId: "a" }), el("c")];
  const before = frozen(input);
  const plan = groupPlan(input, ["a", "b"], "G");
  assert.equal(plan.units, 2);
  assert.deepEqual([...plan.next.keys()], ["a", "b", "t"]);
  assert.deepEqual(plan.next.get("a").groupIds, ["x", "G"]);
  assert.deepEqual(plan.next.get("t").groupIds, ["G"]);
  assert.equal(plan.next.get("a").version, 2);
  assert.equal(frozen(input), before);
});

test("groupPlan refuses fewer than two units, deleted, locked and frame elements, and accepts a single id string", () => {
  const input = [el("a"), el("b", { isDeleted: true }), el("c", { locked: true }), el("f", { type: "frame" }), el("d")];
  assert.ok(groupPlan(input, ["a"], "G").error);
  assert.ok(groupPlan(input, ["a", "b", "c", "f"], "G").error);
  assert.ok(groupPlan([], [], "G").error);
  assert.ok(groupPlan(input, "a", "G").error);
  assert.equal(groupPlan(input, ["a", "d"], "G").units, 2);
});

test("ungroupPlan removes only the outermost group of the listed elements", () => {
  const input = [el("a", { groupIds: ["in", "out"] }), el("b", { groupIds: ["out"] }), el("c", { groupIds: ["in"] }), el("d")];
  const before = frozen(input);
  const plan = ungroupPlan(input, ["a"]);
  assert.equal(plan.removed, 1);
  assert.deepEqual(plan.next.get("a").groupIds, ["in"]);
  assert.deepEqual(plan.next.get("b").groupIds, []);
  assert.equal(plan.next.has("c"), false);
  assert.equal(frozen(input), before);
  assert.equal(ungroupPlan(input, ["d"]).removed, 0);
  assert.equal(ungroupPlan(input, []).removed, 0);
  assert.equal(ungroupPlan(input, "a").removed, 1);
});

test("selectedElements follows scene order, skips deleted, and expands frames on request", () => {
  const input = [el("f", { type: "frame" }), el("a", { frameId: "f" }), el("b"), el("c", { frameId: "f", isDeleted: true })];
  assert.deepEqual(selectedElements(input, { b: true, f: true }).map((e) => e.id), ["f", "a", "b"]);
  assert.deepEqual(selectedElements(input, { b: true, f: true }, { frameChildren: false }).map((e) => e.id), ["f", "b"]);
  assert.deepEqual(selectedElements(input, { c: true }), []);
  assert.deepEqual(selectedElements(input, null), []);
  assert.deepEqual(selectedElements(null, { a: true }), []);
});

test("viewRect gives the visible scene rectangle and null for an unknown size", () => {
  assert.deepEqual(viewRect({ width: 800, height: 600, scrollX: 0, scrollY: 0, zoom: { value: 1 } }), { x: 0, y: 0, width: 800, height: 600 });
  assert.deepEqual(viewRect({ width: 800, height: 600, scrollX: -100, scrollY: -50, zoom: { value: 2 } }), { x: 100, y: 50, width: 400, height: 300 });
  assert.equal(viewRect({ width: 0, height: 600 }), null);
  assert.equal(viewRect({}), null);
  assert.equal(viewRect(null), null);
  assert.equal(viewRect({ width: NaN, height: 5 }), null);
});

test("growBounds, checkRect, checkAt and checkIconSize", () => {
  assert.deepEqual(growBounds([0, 0, 10, 10], 5), [-5, -5, 15, 15]);
  assert.deepEqual(growBounds([0, 0, 10, 10], -5), [0, 0, 10, 10]);
  assert.deepEqual(growBounds([0, 0, 10, 10], NaN), [0, 0, 10, 10]);
  assert.equal(growBounds(null, 5), null);
  assert.deepEqual(checkRect({ x: 1, y: 2, width: 3, height: 4 }), { x: 1, y: 2, width: 3, height: 4 });
  for (const bad of [null, [], { x: 1 }, { x: 1, y: 1, width: 0, height: 1 }, { x: 1, y: 1, width: 1, height: -1 }, { x: NaN, y: 1, width: 1, height: 1 }]) assert.throws(() => checkRect(bad));
  assert.equal(checkAt(undefined), null);
  assert.deepEqual(checkAt({ x: 1, y: 2, extra: 3 }), { x: 1, y: 2 });
  assert.throws(() => checkAt({ x: 1 }), /at must be/);
  assert.throws(() => checkAt("x"), /at must be/);
  assert.equal(checkIconSize(undefined), 96);
  assert.equal(checkIconSize(48), 48);
  for (const bad of [1, 5000, NaN, "9", Infinity]) assert.throws(() => checkIconSize(bad), /size must be/);
});

test("checkWatchOptions validates keys and track", () => {
  assert.deepEqual(checkWatchOptions(undefined), { keys: null, track: null });
  assert.deepEqual(checkWatchOptions({ keys: ["a", "a", "b"], track: ["x"] }), { keys: ["a", "b"], track: ["x"] });
  assert.deepEqual(checkWatchOptions({}), { keys: null, track: null });
  for (const bad of ["x", [], 5, { keys: "a" }, { keys: [1] }, { track: [""] }, { track: {} }]) {
    if (Array.isArray(bad)) assert.throws(() => checkWatchOptions(bad), /options must be an object/);
    else if (bad && typeof bad === "object") assert.throws(() => checkWatchOptions(bad), /must be an array of strings/);
    else assert.throws(() => checkWatchOptions(bad), /options must be an object/);
  }
});

test("createSceneWatch reports changed keys and tracked ids only", () => {
  const els = [el("a"), el("b")];
  const watch = createSceneWatch({ keys: ["zoom"], track: ["a"] });
  watch.prime({ zoom: { value: 1 }, scrollX: 0 }, els);
  assert.equal(watch.check({ zoom: { value: 1 }, scrollX: 5 }, els), null);
  assert.equal(watch.check({ zoom: { value: 1 }, scrollX: 5 }, [...els]), null);
  assert.deepEqual(watch.check({ zoom: { value: 2 }, scrollX: 5 }, els), { keys: ["zoom"], ids: [] });
  assert.equal(watch.check({ zoom: { value: 2 } }, els), null);
  assert.deepEqual(watch.check({ zoom: { value: 2 } }, [{ ...els[0], version: 2 }, els[1]]), { keys: [], ids: ["a"] });
  assert.deepEqual(watch.check({ zoom: { value: 2 } }, [{ ...els[0], version: 2, isDeleted: true }, els[1]]), { keys: [], ids: ["a"] });
  assert.deepEqual(watch.check({ zoom: { value: 2 } }, [els[1]]), { keys: [], ids: ["a"] });
  const keysOnly = createSceneWatch({ keys: ["x"], track: null });
  keysOnly.prime({ x: 1 }, []);
  assert.equal(keysOnly.check({ x: 1 }, [el("z")]), null);
  assert.deepEqual(keysOnly.check({ x: 2 }, []), { keys: ["x"], ids: [] });
});

test("imageDataInfo reads the mime type and size from the text", () => {
  assert.deepEqual(imageDataInfo("data:image/png;base64,AAAAAAAA"), { mime: "image/png", bytes: 6 });
  assert.deepEqual(imageDataInfo("data:image/svg+xml;utf8,<svg/>"), { mime: "image/svg+xml", bytes: 6 });
  assert.match(imageDataInfo("hello").error, /data: URL/);
  assert.match(imageDataInfo("data:text/html;base64,AAAA").error, /hold an image/);
  assert.match(imageDataInfo(undefined).error, /data: URL/);
  assert.equal(isImageMime("image/webp"), true);
  assert.equal(isImageMime("image/tiff"), false);
  assert.equal(isImageMime(null), false);
});

test("checkImageBytes allows up to 10 MB", () => {
  checkImageBytes(1);
  checkImageBytes(10 * 1024 * 1024);
  assert.throws(() => checkImageBytes(10 * 1024 * 1024 + 1), /over 10 MB/);
  assert.throws(() => checkImageBytes(0), /empty/);
  assert.throws(() => checkImageBytes(NaN), /empty/);
});

test("imageBox keeps the ratio, uses both sides, or fits inside 480 by 360", () => {
  assert.deepEqual(imageBox({ width: 1000, height: 500 }, {}), { width: 480, height: 240 });
  assert.deepEqual(imageBox({ width: 100, height: 50 }, {}), { width: 100, height: 50 });
  assert.deepEqual(imageBox({ width: 1000, height: 500 }, { width: 200 }), { width: 200, height: 100 });
  assert.deepEqual(imageBox({ width: 1000, height: 500 }, { height: 100 }), { width: 200, height: 100 });
  assert.deepEqual(imageBox({ width: 1000, height: 500 }, { width: 30, height: 40 }), { width: 30, height: 40 });
  assert.deepEqual(imageBox(null, {}), { width: 480, height: 360 });
  assert.deepEqual(imageBox(null, { width: 400 }), { width: 400, height: 300 });
  assert.deepEqual(imageBox({ width: 0, height: 0 }, { width: -5 }), { width: 480, height: 360 });
});

test("newImageElement centres the box and only carries a firebase url when it has one", () => {
  const withUrl = newImageElement({ id: "i", fileId: "f", url: "https://x.example/a.png", center: { x: 100, y: 100 }, box: { width: 40, height: 20 } });
  assert.deepEqual([withUrl.x, withUrl.y, withUrl.width, withUrl.height], [80, 90, 40, 20]);
  assert.equal(withUrl.customData.firebaseUrl, "https://x.example/a.png");
  assert.equal(withUrl.type, "image");
  const none = newImageElement({ id: "i", fileId: "f", center: { x: 0, y: 0 }, box: { width: 10, height: 10 } });
  assert.equal(none.customData, undefined);
  assert.equal(none.fileId, "f");
});

test("svgNaturalLongSide reads the viewBox first, then width and height", () => {
  assert.equal(svgNaturalLongSide('<svg viewBox="0 0 100 50"></svg>'), 100);
  assert.equal(svgNaturalLongSide("<svg viewBox='0,0,20,60'></svg>"), 60);
  assert.equal(svgNaturalLongSide('<svg width="30px" height="12"></svg>'), 30);
  assert.equal(svgNaturalLongSide('<svg width="100%"></svg>'), null);
  assert.equal(svgNaturalLongSide('<svg viewBox="0 0 0 0"></svg>'), null);
  assert.equal(svgNaturalLongSide("not svg"), null);
  assert.equal(svgNaturalLongSide(undefined), null);
});

// ---- the method table ----

test("every method has a description of one line and an argument list that parses", () => {
  const listed = listMethods();
  let count = 0;
  for (const rows of Object.values(listed)) {
    for (const row of rows) {
      count += 1;
      assert.ok(row.description.length >= 8 && row.description.length <= 140 && !row.description.includes("\n"), row.name);
    }
  }
  assert.equal(count, methodNames().length);
  assert.equal(new Set(methodNames()).size, methodNames().length);
});

test("validateCall checks counts and types, treats null as missing, and copies the arguments", () => {
  assert.equal(validateCall({ method: "scene.zoomTo", args: [] }).ok, true);
  assert.equal(validateCall({ method: "scene.zoomTo", args: [null, null] }).ok, true);
  assert.match(validateCall({ method: "scene.update", args: ["a"] }).error, /patch is required/);
  assert.match(validateCall({ method: "scene.update", args: ["a", []] }).error, /patch must be a object/);
  assert.match(validateCall({ method: "builder.rect", args: ["x", 0, 1, 1] }).error, /x must be a number/);
  assert.equal(validateCall({ method: "scene.remove", args: ["a"] }).ok, true);
  assert.equal(validateCall({ method: "scene.remove", args: [["a", "b"]] }).ok, true);
  assert.match(validateCall({ method: "scene.remove", args: [[1]] }).error, /id or an array of ids/);
  assert.match(validateCall({ method: "scene.onChange", args: [5] }).error, /callback must be a function/);
  assert.equal(validateCall({ method: "scene.onChange", args: [() => {}] }).ok, true);
  assert.equal(validateCall({ method: "color.mix", args: ["#fff", "#000"] }).ok, true);
  assert.equal(validateCall({ method: "color.mix", args: ["#fff", "#000", 0.5] }).ok, true);
  assert.equal(validateCall({ method: "geometry.bounds", args: [[]] }).ok, true);
  assert.equal(validateCall({ method: "scene.add", args: [[]], extra: 1 }).ok, true);
  assert.equal(validateCall(null).ok, false);
  assert.equal(validateCall(undefined).ok, false);
  assert.equal(validateCall({ method: 5 }).ok, false);
  assert.equal(validateCall({ method: "toString", args: [] }).ok, false);
});
