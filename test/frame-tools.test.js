import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  childrenOf, emptyFrames, fitPatches, frameChoices, gridSlots, numberedNames, readingOrder, renamePatches, stepFrame, stepStart,
  tidyPatches, unitIds, viewCentre, zoomPatch,
} from "../src/model/frame-tools.js";

const frame = (id, x, y, w = 100, h = 100, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: null, ...extra });
const rect = (id, x, y, w = 10, h = 10, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const finite = (el) => ["x", "y", "width", "height"].every((k) => Number.isFinite(el[k]));

test("reading order sorts named frames naturally", () => {
  const fs = [frame("a", 0, 0, 10, 10, { name: "Step 10" }), frame("b", 0, 0, 10, 10, { name: "step 2" }), frame("c", 0, 0, 10, 10, { name: "Step 1" })];
  assert.deepEqual(readingOrder(fs).map((f) => f.id), ["c", "b", "a"]);
});

test("without names frames read in rows, left to right", () => {
  const fs = [frame("d", 0, 220), frame("b", 200, 10), frame("a", 0, 0), frame("c", 400, 0), frame("e", 200, 230)];
  assert.deepEqual(readingOrder(fs).map((f) => f.id), ["a", "b", "c", "d", "e"]);
});

test("one unnamed frame makes the whole set read by position", () => {
  const fs = [frame("a", 300, 0, 10, 10, { name: "A" }), frame("b", 0, 0)];
  assert.deepEqual(readingOrder(fs).map((f) => f.id), ["b", "a"]);
});

test("reading order of nothing, one frame and zero-height frames", () => {
  assert.deepEqual(readingOrder([]), []);
  assert.deepEqual(readingOrder(null), []);
  assert.deepEqual(readingOrder([frame("a", 0, 0)]).map((f) => f.id), ["a"]);
  assert.equal(readingOrder([frame("a", 0, 0, 10, 0), frame("b", 50, 0, 10, 0)]).length, 2);
});

test("choices label unnamed frames by their place in the order", () => {
  const out = frameChoices([frame("b", 200, 0), frame("a", 0, 0, 100, 100, { name: "Intro" })]);
  assert.equal(out[0].id, "a");
  assert.equal(out[0].label, "Intro");
  assert.equal(out[1].label, "Frame 2");
});

test("children, unit ids and empty frames", () => {
  const f = frame("f", 0, 0);
  const g = frame("g", 500, 0);
  const box = rect("r", 5, 5, 10, 10, { frameId: "f" });
  const text = { ...baseElement("t", "text", 5, 5, 5, 5), containerId: "r" };
  const dead = rect("d", 0, 0, 1, 1, { frameId: "g", isDeleted: true });
  const els = [f, g, box, text, dead];
  assert.deepEqual(childrenOf(els, f).map((e) => e.id), ["r"]);
  assert.deepEqual([...unitIds(els, f)].sort(), ["r", "t"]);
  assert.deepEqual(emptyFrames(els).map((e) => e.id), ["g"]);
});

test("zoom patch fills the view and keeps the frame centred; no canvas gives null", () => {
  const f = frame("f", 100, 200, 400, 300);
  const state = { width: 1000, height: 800, scrollX: 0, scrollY: 0, zoom: { value: 1 } };
  const patch = zoomPatch(f, state, 50);
  assert.ok(patch.zoom.value > 1);
  const centreX = 1000 / 2 / patch.zoom.value - patch.scrollX;
  assert.ok(Math.abs(centreX - 300) < 1e-9);
  assert.equal(zoomPatch(f, { width: 0, height: 0 }), null);
  assert.equal(zoomPatch(frame("z", 0, 0, 0, 0), state).zoom.value > 0, true);
});

test("view centre follows scroll and zoom", () => {
  assert.deepEqual(viewCentre({ width: 200, height: 100, scrollX: -50, scrollY: 10, zoom: { value: 2 } }), { x: 100, y: 15 });
  assert.deepEqual(viewCentre({}), { x: 0, y: 0 });
});

test("stepping wraps both ways and starts from the selection or the nearest frame", () => {
  const a = frame("a", 0, 0), b = frame("b", 200, 0), c = frame("c", 400, 0);
  const ordered = [a, b, c];
  assert.equal(stepFrame(ordered, c, 1).id, "a");
  assert.equal(stepFrame(ordered, a, -1).id, "c");
  assert.equal(stepFrame(ordered, null, 1).id, "a");
  assert.equal(stepFrame(ordered, null, -1).id, "c");
  assert.equal(stepFrame([], null, 1), null);
  assert.equal(stepStart(ordered, new Set(["b"]), {}, 1).id, "b");
  assert.equal(stepStart(ordered, new Set(["a", "b"]), {}, -1).id, "a");
  const near = stepStart(ordered, new Set(), { width: 100, height: 100, scrollX: -420, scrollY: 0, zoom: { value: 1 } }, 1);
  assert.equal(near.id, "c");
});

test("numbering gives plain numbers or a prefix", () => {
  const ordered = [frame("a", 0, 0), frame("b", 200, 0)];
  assert.deepEqual([...numberedNames(ordered)], [["a", "1"], ["b", "2"]]);
  assert.deepEqual([...numberedNames(ordered, "Step", 5)], [["a", "Step 5"], ["b", "Step 6"]]);
  assert.deepEqual([...numberedNames(ordered, "", Number.NaN)], [["a", "1"], ["b", "2"]]);
});

test("rename patches bump frames, skip locked and unchanged ones, and never mutate", () => {
  const a = frame("a", 0, 0), b = frame("b", 0, 0, 10, 10, { locked: true }), c = frame("c", 0, 0, 10, 10, { name: "same" });
  const out = renamePatches([a, b, c], new Map([["a", "New"], ["b", "X"], ["c", "same"]]));
  assert.deepEqual([...out.keys()], ["a"]);
  assert.equal(out.get("a").name, "New");
  assert.ok(out.get("a").version > a.version);
  assert.equal(a.name, null);
});

test("fit wraps children with padding, counts empty frames and skips locked ones", () => {
  const f = frame("f", 0, 0, 500, 500), e = frame("e", 600, 0), l = frame("l", 0, 600, 100, 100, { locked: true });
  const kids = [rect("r1", 50, 60, 20, 20, { frameId: "f" }), rect("r2", 200, 100, 40, 30, { frameId: "f" }), rect("lk", 0, 0, 1, 1, { frameId: "l" })];
  const els = [f, e, l, ...kids];
  const { changed, skipped } = fitPatches(els, [f, e, l], 10);
  assert.equal(skipped, 1);
  assert.deepEqual([...changed.keys()], ["f"]);
  const out = changed.get("f");
  assert.deepEqual([out.x, out.y, out.width, out.height], [40, 50, 210, 90]);
  assert.equal(f.width, 500);
});

test("fit includes arrows and bound text and survives a rotated child", () => {
  const f = frame("f", 0, 0, 10, 10);
  const arrow = { ...baseElement("ar", "arrow", 10, 10, 100, 0), points: [[0, 0], [100, 0]], frameId: "f" };
  const box = rect("r", 0, 0, 20, 20, { frameId: "f", angle: Math.PI / 4 });
  const text = { ...baseElement("t", "text", 0, 0, 5, 5), containerId: "r", frameId: null };
  const { changed } = fitPatches([f, arrow, box, text], [f], 0);
  const out = changed.get("f");
  assert.ok(finite(out));
  assert.ok(out.x + out.width >= 110 - 1e-9);
});

test("fit with no frames or zero-size contents writes nothing", () => {
  assert.equal(fitPatches([], []).changed.size, 0);
  const f = frame("f", 0, 0);
  const dot = rect("r", 5, 5, 0, 0, { frameId: "f" });
  const r = fitPatches([f, dot], [f], 0);
  assert.equal(r.changed.size, 0);
  assert.equal(r.skipped, 1);
});

test("grid slots share column widths and row heights, anchored at the top-left", () => {
  const ordered = [frame("a", 100, 50, 100, 50), frame("b", 400, 50, 200, 80), frame("c", 0, 300, 50, 60)];
  const s = gridSlots(ordered, 2, 10);
  assert.deepEqual(s.get("a"), { x: 0, y: 50 });
  assert.deepEqual(s.get("b"), { x: 110, y: 50 });
  assert.deepEqual(s.get("c"), { x: 0, y: 140 });
  assert.equal(gridSlots([], 3, 10).size, 0);
  assert.equal(gridSlots([frame("a", 5, 5)], 9, -4).get("a").x, 5);
});

test("tidy moves frames with their children, bound text and own-frame arrows; locked things stay", () => {
  const a = frame("a", 0, 0, 100, 100), b = frame("b", 500, 0, 100, 100), c = frame("c", 0, 400, 100, 100, { locked: true });
  const r = rect("r", 520, 10, 20, 20, { frameId: "b" });
  const t = { ...baseElement("t", "text", 522, 12, 5, 5), containerId: "r" };
  const ar = { ...baseElement("ar", "arrow", 540, 40, 10, 0), points: [[0, 0], [10, 0]], frameId: "b" };
  const pinned = rect("p", 560, 60, 5, 5, { frameId: "b", locked: true });
  const outside = rect("o", 530, 20, 5, 5);
  const els = [a, b, c, r, t, ar, pinned, outside];
  const ordered = readingOrder([a, b, c]);
  const out = tidyPatches(els, ordered, 2, 50);
  assert.ok(!out.has("c"));
  assert.ok(!out.has("p"));
  assert.ok(!out.has("o"));
  assert.equal(out.get("b").x, 150);
  assert.equal(out.get("r").x, 170);
  assert.equal(out.get("t").x, 172);
  assert.equal(out.get("ar").x, 190);
  assert.equal(out.get("ar").y, 40);
  assert.equal(r.x, 520);
  for (const el of out.values()) assert.ok(finite(el));
});

test("tidy of nothing or of frames already in place returns an empty map", () => {
  assert.equal(tidyPatches([], [], 3, 80).size, 0);
  const a = frame("a", 0, 0, 100, 100), b = frame("b", 180, 0, 100, 100);
  assert.equal(tidyPatches([a, b], [a, b], 2, 80).size, 0);
});
