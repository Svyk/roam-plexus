import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { boundTextFor, cloneElements, makeId, reorderElements } from "../src/model/clone-tools.js";
import { measureTextBlock, refreshTextSize, wrapTextTo } from "../src/model/text-api.js";

const counter = () => { let n = 0; return () => `n${++n}`; };
const el = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, angle: 0, isDeleted: false, groupIds: [], frameId: null, boundElements: null, version: 5, seed: 1, ...extra });

test("cloneElements gives new ids and remaps every internal pointer", () => {
  const src = [
    el("frame", { type: "frame" }),
    el("box", { groupIds: ["g1"], frameId: "frame", boundElements: [{ id: "label", type: "text" }, { id: "arrow", type: "arrow" }, { id: "outside", type: "arrow" }] }),
    el("label", { type: "text", containerId: "box", groupIds: ["g1"], frameId: "frame" }),
    el("arrow", { type: "arrow", startBinding: { elementId: "box", focus: 0, gap: 4 }, endBinding: { elementId: "outside", focus: 0, gap: 4 }, points: [[0, 0], [5, 5]] }),
    el("dead", { isDeleted: true }),
  ];
  const before = JSON.stringify(src);
  const out = cloneElements(src, { newId: counter(), now: 7 });
  assert.equal(JSON.stringify(src), before);
  assert.deepEqual(out.map((e) => e.id), ["n1", "n2", "n3", "n4"]);
  const [frame, box, label, arrow] = out;
  assert.equal(box.frameId, frame.id);
  assert.deepEqual(box.boundElements, [{ id: label.id, type: "text" }, { id: arrow.id, type: "arrow" }]);
  assert.equal(label.containerId, box.id);
  assert.deepEqual(arrow.startBinding, { elementId: box.id, focus: 0, gap: 4 });
  assert.equal(arrow.endBinding, null);
  assert.deepEqual(arrow.points, [[0, 0], [5, 5]]);
  assert.notEqual(box.groupIds[0], "g1");
  assert.deepEqual(box.groupIds, label.groupIds);
  assert.equal(box.version, 1);
  assert.equal(box.updated, 7);
  assert.equal(box.index, null);
  assert.notEqual(box.seed, 1);
});

test("cloneElements: empty, clipboard JSON, offset, non-finite offset and a container left outside", () => {
  assert.deepEqual(cloneElements([]), []);
  assert.deepEqual(cloneElements(null), []);
  assert.deepEqual(cloneElements([null, 5, {}]), []);
  const clip = { type: "excalidraw/clipboard", elements: [el("a", { x: 3, y: 4 })] };
  const [moved] = cloneElements(clip, { offset: { x: 10, y: -4 } });
  assert.deepEqual([moved.x, moved.y], [13, 0]);
  const [still] = cloneElements(clip, { offset: { x: NaN, y: Infinity } });
  assert.deepEqual([still.x, still.y], [3, 4]);
  const [orphan] = cloneElements([el("t", { type: "text", containerId: "missing" })]);
  assert.equal(orphan.containerId, null);
  const copy = cloneElements([el("c", { customData: { a: { b: 1 } } })]);
  assert.deepEqual(copy[0].customData, { a: { b: 1 } });
});

test("cloneElements copies deeply", () => {
  const src = [el("c", { customData: { a: { b: 1 } }, points: [[0, 0], [1, 1]] })];
  const [out] = cloneElements(src);
  out.customData.a.b = 2;
  out.points[0][0] = 9;
  assert.equal(src[0].customData.a.b, 1);
  assert.equal(src[0].points[0][0], 0);
});

test("makeId is a fresh string each time", () => {
  assert.notEqual(makeId(), makeId());
  assert.equal(typeof makeId(), "string");
});

test("boundTextFor finds the label of a container or arrow", () => {
  const list = [el("box"), el("t", { type: "text", containerId: "box" }), el("old", { type: "text", containerId: "other", isDeleted: true })];
  assert.equal(boundTextFor(list, "box").id, "t");
  assert.equal(boundTextFor(list, list[0]).id, "t");
  assert.equal(boundTextFor(list, "other"), null);
  assert.equal(boundTextFor(list, null), null);
  assert.equal(boundTextFor(null, "box"), null);
});

const ids = (list) => list.map((e) => e.id);
const stack = () => [el("a"), el("b"), el("gone", { isDeleted: true }), el("c"), el("d")];

test("reorderElements front, back and index work on the live order and keep deleted slots", () => {
  const all = stack();
  const front = reorderElements(all, ["a"], "front");
  assert.deepEqual(ids(front.elements), ["b", "c", "gone", "d", "a"]);
  assert.equal(front.moved, 1);
  assert.deepEqual(ids(reorderElements(all, ["d"], "back").elements), ["d", "a", "gone", "b", "c"]);
  assert.deepEqual(ids(reorderElements(all, ["a"], 2).elements), ["b", "c", "gone", "a", "d"]);
  assert.deepEqual(ids(reorderElements(all, ["a"], 99).elements), ["b", "c", "gone", "d", "a"]);
  assert.deepEqual(ids(reorderElements(all, ["d"], -5).elements), ["d", "a", "gone", "b", "c"]);
  assert.deepEqual(ids(all), ["a", "b", "gone", "c", "d"]);
});

test("reorderElements forward and backward step over one unselected element", () => {
  const all = stack();
  assert.deepEqual(ids(reorderElements(all, ["a"], "forward").elements), ["b", "a", "gone", "c", "d"]);
  assert.deepEqual(ids(reorderElements(all, ["a", "b"], "forward").elements), ["c", "a", "gone", "b", "d"]);
  assert.deepEqual(ids(reorderElements(all, ["d"], "backward").elements), ["a", "b", "gone", "d", "c"]);
  assert.deepEqual(ids(reorderElements(all, ["b", "c"], "backward").elements), ["b", "c", "gone", "a", "d"]);
});

test("reorderElements does nothing when already there, for unknown ids, and keeps bound text with its container", () => {
  const all = stack();
  assert.equal(reorderElements(all, ["d"], "front").moved, 0);
  assert.equal(reorderElements(all, ["d"], "front").elements, all);
  assert.equal(reorderElements(all, ["a"], "back").moved, 0);
  assert.equal(reorderElements(all, ["nope"], "front").moved, 0);
  assert.equal(reorderElements(all, [], "front").moved, 0);
  assert.equal(reorderElements([], ["a"], "front").moved, 0);
  const withText = [el("box"), el("t", { type: "text", containerId: "box" }), el("x")];
  const moved = reorderElements(withText, ["box"], "front");
  assert.deepEqual(ids(moved.elements), ["x", "box", "t"]);
  assert.equal(moved.moved, 2);
  assert.throws(() => reorderElements(stack(), ["a"], "sideways"), /Unknown z-order/);
});

test("reorderElements never writes index and does not mutate", () => {
  const all = stack().map((e) => ({ ...e, index: `a${e.id}` }));
  const frozen = all.map((e) => Object.freeze({ ...e }));
  const { elements } = reorderElements(frozen, ["a"], "front");
  for (const e of elements) assert.equal(e.index, `a${e.id}`);
});

test("reorderElements bumps exactly the elements that moved, and a no-op bumps none", () => {
  const all = stack();
  const out = reorderElements(all, ["a"], "front").elements;
  const a = out.find((e) => e.id === "a");
  assert.equal(a.version, 6);
  assert.notEqual(a.versionNonce, undefined);
  assert.ok(Number.isFinite(a.updated));
  for (const id of ["b", "c", "d", "gone"]) assert.equal(out.find((e) => e.id === id).version, 5);
  const fwd = reorderElements(all, ["a", "b"], "forward").elements;
  assert.deepEqual(["a", "b", "c", "d"].map((id) => fwd.find((e) => e.id === id).version), [6, 6, 5, 5]);
  const same = reorderElements(all, ["d"], "front");
  assert.equal(same.elements, all);
  assert.deepEqual(all.map((e) => e.version), [5, 5, 5, 5, 5]);
});

test("reorderElements on 5,000 elements stays fast", () => {
  const all = Array.from({ length: 5000 }, (_, i) => el(`e${i}`));
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    reorderElements(all, ["e10", "e2000", "e4000"], "forward");
    reorderElements(all, ["e10", "e2000", "e4000"], "front");
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});

const measure = (s, fs) => s.length * fs * 0.5;

test("measureTextBlock uses the widest line and lines times size times line height", () => {
  assert.deepEqual(measureTextBlock("ab\nabcd", { fontSize: 20 }, measure), { width: 40, height: 50, lines: ["ab", "abcd"] });
  assert.equal(measureTextBlock("abcd", { fontSize: 10, fontFamily: 2 }, measure).width, 24);
  assert.equal(measureTextBlock("", {}, measure).height, 25);
  assert.deepEqual(measureTextBlock(null, { fontSize: -3, lineHeight: NaN }, measure).lines, [""]);
  assert.equal(Number.isFinite(measureTextBlock("x", { fontSize: NaN }, null).width), true);
});

test("wrapTextTo breaks at the pixel width and leaves the text alone for a bad width", () => {
  assert.equal(wrapTextTo("aaa bbb ccc", 30, { fontSize: 10 }, measure), "aaa\nbbb\nccc");
  assert.equal(wrapTextTo("aaa bbb", 1000, { fontSize: 10 }, measure), "aaa bbb");
  assert.equal(wrapTextTo("aaa bbb", NaN, { fontSize: 10 }, measure), "aaa bbb");
  assert.equal(wrapTextTo("aaa bbb", 0, { fontSize: 10 }, measure), "aaa bbb");
  assert.equal(wrapTextTo(undefined, 10, {}, measure), "");
});

test("refreshTextSize returns a bumped copy with the new size", () => {
  const text = { id: "t", type: "text", text: "old", originalText: "aaa bbb", fontSize: 10, fontFamily: 5, lineHeight: 1.25, width: 1, height: 1, x: 0, y: 0, version: 2, textAlign: "center", verticalAlign: "middle" };
  const before = JSON.stringify(text);
  const out = refreshTextSize(text, { measure });
  assert.equal(JSON.stringify(text), before);
  assert.deepEqual([out.width, out.height, out.text, out.version], [35, 12.5, "aaa bbb", 3]);
  const wrapped = refreshTextSize(text, { measure, maxWidth: 20 });
  assert.equal(wrapped.text, "aaa\nbbb");
  assert.equal(wrapped.originalText, "aaa bbb");
  assert.equal(wrapped.height, 25);
  const box = { id: "c", type: "rectangle", x: 100, y: 100, width: 200, height: 100, angle: 0 };
  const placed = refreshTextSize(text, { measure, container: box });
  assert.ok(Number.isFinite(placed.x) && Number.isFinite(placed.y));
  assert.ok(placed.x > 100 && placed.y > 100);
  assert.equal(refreshTextSize({ type: "rectangle" }), null);
  assert.equal(refreshTextSize(null), null);
});
