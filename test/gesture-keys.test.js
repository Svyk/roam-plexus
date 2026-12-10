import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { newElement } from "../src/model/elements.js";
import { applyPlan } from "../src/model/text-tools.js";
import { keyOn, parseGestureKeys, parseStep, planWrap, stepZoomPatch, toggleAutoResize } from "../src/model/gesture-keys.js";

const measure = (t, s) => String(t).length * s * 0.6;
let n = 0;
const newId = () => `id${++n}`;

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const text = (id, str, x = 0, y = 0, extra = {}) => {
  const lines = str.split("\n");
  const fs = extra.fontSize ?? 20;
  const w = Math.ceil(Math.max(...lines.map((l) => l.length)) * fs * 0.6);
  return { ...newElement("text", { text: str, originalText: str, x, y, width: w, height: lines.length * fs * 1.25, fontSize: fs, ...extra }, { newId }), id };
};
const label = (id, c, str) => text(id, str, c.x + 10, c.y + 10, { containerId: c.id, textAlign: "center", verticalAlign: "middle" });
const bound = (c, t) => ({ ...c, boundElements: [{ id: t.id, type: "text" }] });
const arrow = (id, a, b, extra = {}) => ({ ...baseElement(id, "arrow", 0, 0, 10, 10), points: [[0, 0], [10, 10]], startBinding: { elementId: a, focus: 0, gap: 1 }, endBinding: { elementId: b, focus: 0, gap: 1 }, ...extra });
const finiteDeep = (v) => {
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(finiteDeep);
  if (v && typeof v === "object") return Object.values(v).every(finiteDeep);
  return true;
};
const best = (fn) => { let m = Infinity; for (let i = 0; i < 3; i++) { const t = performance.now(); fn(); m = Math.min(m, performance.now() - t); } return m; };

test("parseStep: 5 to 50 percent, everything else null", () => {
  assert.equal(parseStep("10"), 10);
  assert.equal(parseStep(7.25), 7.3);
  assert.equal(parseStep("25%"), 25);
  for (const bad of [4, 51, "", null, undefined, "abc", NaN, Infinity]) assert.equal(parseStep(bad), null);
});

test("stepZoomPatch: the usual step matches the native 0.1 per notch and keeps the pointer point still", () => {
  const state = { zoom: { value: 1 }, scrollX: 10, scrollY: 20, offsetLeft: 5, offsetTop: 7 };
  const patch = stepZoomPatch(state, 205, 107, -100, 10);
  assert.ok(Math.abs(patch.zoom.value - 1.1) < 1e-9);
  assert.ok(Math.abs((200 / patch.zoom.value - patch.scrollX) - (200 - 10)) < 1e-9);
  assert.ok(Math.abs((100 / patch.zoom.value - patch.scrollY) - (100 - 20)) < 1e-9);
  assert.ok(finiteDeep(patch));
  const out = stepZoomPatch(state, 5, 7, 100, 50);
  assert.ok(Math.abs(out.zoom.value - 0.5) < 1e-9);
});

test("stepZoomPatch: small deltas move a part of the step, invert flips, limits hold", () => {
  const state = { zoom: { value: 1 } };
  assert.ok(Math.abs(stepZoomPatch(state, 0, 0, -5, 20).zoom.value - 1.1) < 1e-9);
  assert.ok(Math.abs(stepZoomPatch(state, 0, 0, -100, 20, { invert: true }).zoom.value - 0.8) < 1e-9);
  assert.equal(stepZoomPatch({ zoom: { value: 0.1 } }, 0, 0, 100, 20), null);
  assert.equal(stepZoomPatch({ zoom: { value: 30 } }, 0, 0, -100, 20), null);
  assert.equal(stepZoomPatch({ zoom: { value: 1.05 } }, 0, 0, -100, 20, { maxPct: 110 }).zoom.value, 1.1);
  assert.equal(stepZoomPatch({ zoom: { value: 0.55 } }, 0, 0, 100, 20, { minPct: 50 }).zoom.value, 0.5);
  assert.equal(stepZoomPatch(state, 0, 0, 0, 20), null);
  assert.equal(stepZoomPatch(state, NaN, 0, -10, 20), null);
  assert.equal(stepZoomPatch(state, 0, 0, -10, 3), null);
  assert.equal(stepZoomPatch({}, 0, 0, -10, 10).zoom.value, 1.1);
});

test("parseGestureKeys and keyOn: JSON or object, setting first, then session, then on", () => {
  assert.deepEqual(parseGestureKeys('{"wrap":false,"find":"true","other":false}'), { wrap: false, find: true });
  assert.deepEqual(parseGestureKeys({ autoresize: false }), { autoresize: false });
  for (const bad of ["", "nope", "[1]", null, undefined, 5, []]) assert.deepEqual(parseGestureKeys(bad), {});
  assert.equal(keyOn({}, {}, "wrap"), true);
  assert.equal(keyOn({ wrap: false }, { wrap: true }, "wrap"), false);
  assert.equal(keyOn({}, { wrap: false }, "wrap"), false);
});

test("planWrap: free texts get a box each; input is not mutated", () => {
  const a = text("a", "one", 0, 0);
  const b = text("b", "two", 100, 0);
  const copy = structuredClone([a, b]);
  const r = planWrap([a, b], [a, b], { newId });
  assert.equal(r.kind, "box");
  assert.deepEqual([a, b], copy);
  assert.equal(r.plan.select.length, 2);
  const next = applyPlan([a, b], r.plan);
  assert.equal(next.filter((e) => e.type === "rectangle").length, 2);
  assert.ok(next.filter((e) => e.type === "text").every((t) => t.containerId));
  assert.ok(finiteDeep(next));
});

test("planWrap: a labelled box releases its text", () => {
  const c0 = rect("c", 0, 0, 100, 50);
  const t = label("t", c0, "hi");
  const c = bound(c0, t);
  const r = planWrap([c, t], [c, t], { newId });
  assert.equal(r.kind, "unbox");
  const next = applyPlan([c, t], r.plan);
  assert.equal(next.find((e) => e.id === "c").isDeleted, true);
  assert.equal(next.find((e) => e.id === "t").containerId, null);
  assert.deepEqual(r.plan.select, ["t"]);
});

test("planWrap: two shapes get a frame that surrounds them and takes the arrow between them", () => {
  const a = rect("a", 0, 0, 100, 50);
  const b = rect("b", 300, 100, 100, 50);
  const arr = arrow("arr", "a", "b");
  const outside = rect("o", 1000, 1000, 10, 10);
  const scene = [a, b, arr, outside];
  const r = planWrap([a, b], scene, { newId });
  assert.equal(r.kind, "frame");
  const next = applyPlan(scene, r.plan);
  const frame = next.find((e) => e.type === "frame");
  assert.ok(frame.x < 0 && frame.y < 0 && frame.x + frame.width > 400 && frame.y + frame.height > 150);
  assert.deepEqual(next.filter((e) => e.frameId === frame.id).map((e) => e.id).sort(), ["a", "arr", "b"]);
  assert.equal(next.find((e) => e.id === "o").frameId, null);
  assert.equal(next.at(-1).id, frame.id);
  assert.deepEqual(r.plan.select, [frame.id]);
  assert.ok(finiteDeep(next));
});

test("planWrap: bound text goes into the frame with its box, rotated boxes widen the frame", () => {
  const c0 = rect("c", 0, 0, 100, 50, { angle: Math.PI / 2 });
  const t = label("t", c0, "hi");
  const c = bound(c0, t);
  const d = rect("d", 200, 0, 40, 40);
  const r = planWrap([c, t, d], [c, t, d], { newId });
  assert.equal(r.kind, "frame");
  const next = applyPlan([c, t, d], r.plan);
  const frame = next.find((e) => e.type === "frame");
  assert.equal(next.find((e) => e.id === "t").frameId, frame.id);
  assert.ok(finiteDeep(frame));
});

test("planWrap: a single frame releases its children and goes", () => {
  const a = rect("a", 10, 10, 20, 20, { frameId: "f" });
  const b = rect("b", 40, 10, 20, 20, { frameId: "f" });
  const l = rect("l", 50, 10, 20, 20, { frameId: "f", locked: true });
  const f = { ...baseElement("f", "frame", 0, 0, 100, 100), name: null };
  const scene = [a, b, l, f];
  const r = planWrap([f], scene, { newId });
  assert.equal(r.kind, "unframe");
  const next = applyPlan(scene, r.plan);
  assert.equal(next.find((e) => e.id === "f").isDeleted, true);
  assert.equal(next.find((e) => e.id === "a").frameId, null);
  assert.equal(next.find((e) => e.id === "b").frameId, null);
  assert.equal(next.find((e) => e.id === "l").frameId, null);
  assert.ok(next.find((e) => e.id === "l").version > l.version);
  assert.deepEqual(r.plan.select.sort(), ["a", "b"]);
});

test("planWrap: nothing suitable gives a short reason and no plan", () => {
  const a = rect("a", 0, 0, 10, 10);
  const lockedText = text("lt", "x", 0, 0, { locked: true });
  const framed = rect("fr", 0, 0, 10, 10, { frameId: "q" });
  const frame = { ...baseElement("q", "frame", 0, 0, 5, 5) };
  const other = rect("b", 50, 0, 10, 10);
  const cases = [
    [[], [a]],
    [[lockedText], [lockedText]],
    [[a], [a]],
    [[a, frame], [a, frame]],
    [[framed, other], [framed, other, frame]],
  ];
  for (const [sel, scene] of cases) {
    const r = planWrap(sel, scene, { newId });
    assert.equal(typeof r.error, "string");
    assert.equal(r.plan, undefined);
  }
});

test("planWrap: a shape with a free text beside it is framed together", () => {
  const a = rect("a", 0, 0, 10, 10);
  const t = text("t2", "free", 40, 0);
  assert.equal(planWrap([a, t], [a, t], { newId }).kind, "frame");
});

test("planWrap: a 5,000 element scene plans well under 50 ms", () => {
  const scene = Array.from({ length: 5000 }, (_, i) => rect(`r${i}`, (i % 100) * 30, Math.floor(i / 100) * 30, 20, 20));
  const sel = scene.slice(0, 50);
  const ms = best(() => planWrap(sel, scene, { newId }));
  assert.ok(ms < budget(50), `took ${ms} ms`);
});

test("toggleAutoResize: auto texts become fixed at their width, fixed texts go back to auto", () => {
  const a = text("a", "hello world", 0, 0);
  const b = text("b", "x", 0, 50);
  const copy = structuredClone([a, b]);
  const r = toggleAutoResize([a, b], { measure });
  assert.deepEqual([a, b], copy);
  assert.equal(r.mode, "wrap");
  const fa = r.plan.changed.get("a");
  assert.equal(fa.autoResize, false);
  assert.equal(fa.width, a.width);
  assert.equal(r.plan.changed.get("b").autoResize, false);
  assert.ok(finiteDeep([...r.plan.changed.values()]));
  const back = toggleAutoResize([fa, r.plan.changed.get("b")], { measure });
  assert.equal(back.mode, "auto");
  assert.equal(back.plan.changed.get("a").autoResize, true);
});

test("toggleAutoResize: mixed selection wraps all; bound, locked and empty input do nothing", () => {
  const fixed = text("f", "one two three", 0, 0, { autoResize: false });
  const auto = text("g", "a", 0, 40);
  assert.equal(toggleAutoResize([fixed, auto], { measure }).mode, "wrap");
  const c = rect("c", 0, 0, 100, 50);
  assert.equal(toggleAutoResize([label("t", c, "hi")], { measure }), null);
  assert.equal(toggleAutoResize([text("l", "x", 0, 0, { locked: true })], { measure }), null);
  assert.equal(toggleAutoResize([], { measure }), null);
  assert.equal(toggleAutoResize(null, { measure }), null);
});

test("toggleAutoResize: zero width text still gives finite output", () => {
  const z = text("z", "", 0, 0, { width: 0, height: 0 });
  const r = toggleAutoResize([z], { measure });
  assert.ok(r === null || finiteDeep([...r.plan.changed.values()]));
});
