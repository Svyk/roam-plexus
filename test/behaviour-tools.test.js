import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import {
  blobElement, blobPoints, cardinalityMarkers, cleanPasteText, endFrame, hasRefs, idsByAge, isExcalidrawPayload, isMultiline, linkedTextElement,
  markerOwner, multilineText, newestIds, nextShapeInDirection, planRelationEnds, readableText, scrollToReveal, toggleReadable, unlockedUnderPoint,
  urlFromTransfer,
} from "../src/model/behaviour-tools.js";
import { absPoints } from "../src/model/elements.js";
import { baseElement } from "../src/model/embeds.js";

let n = 0;
const newId = () => `n${++n}`;
const measure = (s, f) => s.length * f * 0.5;
const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), backgroundColor: "#ffffff", ...extra });
const arrow = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))),
  points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", ...extra,
});
const finite = (el) => ["x", "y", "width", "height"].every((k) => Number.isFinite(el[k])) && (el.points ?? []).every((p) => p.every(Number.isFinite));

test("unlocked wins: a locked shape on top of an unlocked one hands the click to the unlocked one", () => {
  const under = rect("under", 0, 0);
  const over = rect("over", 0, 0, 100, 60, { locked: true });
  const hit = unlockedUnderPoint([under, over], [50, 30]);
  assert.equal(hit.id, "under");
});

test("unlocked wins: nothing to do when the unlocked one is on top, when none is locked, or when only a locked one is hit", () => {
  const under = rect("under", 0, 0, 100, 60, { locked: true });
  const over = rect("over", 0, 0);
  assert.equal(unlockedUnderPoint([under, over], [50, 30]), null);
  assert.equal(unlockedUnderPoint([rect("a", 0, 0), rect("b", 0, 0)], [50, 30]), null);
  assert.equal(unlockedUnderPoint([rect("l", 0, 0, 100, 60, { locked: true })], [50, 30]), null);
  assert.equal(unlockedUnderPoint([], [1, 1]), null);
  assert.equal(unlockedUnderPoint([rect("l", 0, 0, 100, 60, { locked: true }), rect("u", 500, 500)], [50, 30]), null);
});

test("unlocked wins does not mutate its input", () => {
  const els = [rect("u", 0, 0), rect("l", 0, 0, 100, 60, { locked: true })];
  const copy = JSON.parse(JSON.stringify(els));
  unlockedUnderPoint(els, [50, 30]);
  assert.deepEqual(els, copy);
});

test("multiline paste: detection and one centred text", () => {
  assert.equal(isMultiline("one"), false);
  assert.equal(isMultiline("one\n"), false);
  assert.equal(isMultiline("one\n\n"), false);
  assert.equal(isMultiline("one\r\ntwo"), true);
  assert.equal(isExcalidrawPayload('{"type":"excalidraw/clipboard"}'), true);
  assert.equal(isExcalidrawPayload("plain"), false);
  assert.equal(cleanPasteText("\n\na\r\nb  \n\n"), "a\nb");
  const el = multilineText({ text: "alpha\nbe", center: { x: 100, y: 50 }, measure, newId });
  assert.equal(el.type, "text");
  assert.equal(el.text, "alpha\nbe");
  assert.equal(el.width, 50);
  assert.equal(el.height, 50);
  assert.equal(el.x, 75);
  assert.equal(el.y, 25);
  assert.equal(multilineText({ text: "\n\n", measure, newId }), null);
  assert.ok(finite(multilineText({ text: "a\nb", center: { x: NaN, y: Infinity }, measure, newId })));
});

test("newest and by age", () => {
  const a = rect("a", 0, 0, 10, 10, { updated: 1000 });
  const b = rect("b", 0, 0, 10, 10, { updated: 5000 });
  const c = rect("c", 0, 0, 10, 10, { updated: 5600 });
  const lock = rect("l", 0, 0, 10, 10, { updated: 9000, locked: true });
  const gone = rect("g", 0, 0, 10, 10, { updated: 9500, isDeleted: true });
  assert.deepEqual(newestIds([a, b, c, lock, gone]).sort(), ["b", "c"]);
  assert.deepEqual(newestIds([]), []);
  assert.deepEqual(newestIds([lock]), []);
  assert.deepEqual(idsByAge([a, b, c, lock, gone], 65000, 1).sort(), ["b", "c"]);
  assert.deepEqual(idsByAge([a, b, c], 6000, 10).sort(), ["a", "b", "c"]);
  assert.deepEqual(idsByAge([a, b, c], 1e9, 10), []);
  assert.deepEqual(idsByAge([a], 1000, 0), []);
  assert.deepEqual(idsByAge([a], 1000, NaN), []);
});

test("newest follows a group and a bound text", () => {
  const box = rect("box", 0, 0, 10, 10, { updated: 5000, boundElements: [{ id: "t", type: "text" }] });
  const txt = { ...baseElement("t", "text", 0, 0, 5, 5), containerId: "box", updated: 5000 };
  const old = rect("old", 0, 0, 10, 10, { updated: 1 });
  assert.deepEqual(newestIds([old, box, txt]).sort(), ["box", "t"]);
});

test("endFrame gives the tip and a unit direction; rotated and degenerate arrows stay sane", () => {
  const a = arrow("a", 10, 20, [[0, 0], [100, 0]]);
  const e = endFrame(a, "end");
  assert.deepEqual(e.tip, [110, 20]);
  assert.deepEqual(e.u, [1, 0]);
  const s = endFrame(a, "start");
  assert.deepEqual(s.tip, [10, 20]);
  assert.deepEqual(s.u, [-1, 0]);
  assert.equal(endFrame(arrow("z", 0, 0, [[0, 0], [0, 0]]), "end"), null);
  assert.equal(endFrame({ points: [] }, "end"), null);
  const r = endFrame({ ...a, angle: Math.PI / 2 }, "end");
  assert.ok(Math.abs(Math.hypot(...r.u) - 1) < 1e-9);
});

test("markers: every kind gives finite tagged pieces grouped together", () => {
  const a = arrow("a", 0, 0, [[0, 0], [200, 0]]);
  const counts = { many: 2, "one-or-many": 3, "exactly-one": 2, "zero-or-one": 2, "zero-or-many": 3 };
  for (const [kind, count] of Object.entries(counts)) {
    const els = cardinalityMarkers({ arrow: a, end: "end", kind, newId });
    assert.equal(els.length, count, kind);
    for (const el of els) {
      assert.ok(finite(el), kind);
      assert.deepEqual(markerOwner(el), { arrow: "a", end: "end", kind });
      assert.deepEqual(el.groupIds, ["card-a-end"]);
    }
  }
  assert.deepEqual(cardinalityMarkers({ arrow: a, end: "end", kind: "one", newId }), []);
  assert.deepEqual(cardinalityMarkers({ arrow: arrow("z", 0, 0, [[0, 0], [0, 0]]), end: "end", kind: "many", newId }), []);
});

test("crow's foot fans out at the tip along the arrow's last segment", () => {
  const a = arrow("a", 0, 0, [[0, 0], [200, 0]]);
  const [l1, l2] = cardinalityMarkers({ arrow: a, end: "end", kind: "many", newId });
  const p1 = absPoints(l1);
  const p2 = absPoints(l2);
  assert.ok(p1[0][0] < 200 && p1[1][0] === 200);
  assert.ok(Math.abs(p1[0][0] - p2[0][0]) < 1e-9 && Math.abs(p1[0][1]) < 1e-9);
  assert.ok(p1[1][1] > 0 && p2[1][1] < 0);
});

test("markers follow a moved arrow when built again, and shrink on a short segment", () => {
  const a = arrow("a", 0, 0, [[0, 0], [200, 0]]);
  const moved = { ...a, x: 50, y: 70 };
  const m1 = cardinalityMarkers({ arrow: a, end: "end", kind: "exactly-one", newId });
  const m2 = cardinalityMarkers({ arrow: moved, end: "end", kind: "exactly-one", newId });
  assert.equal(m2[0].x - m1[0].x, 50);
  assert.equal(m2[0].y - m1[0].y, 70);
  const tiny = cardinalityMarkers({ arrow: arrow("t", 0, 0, [[0, 0], [10, 0]]), end: "end", kind: "zero-or-many", newId });
  for (const el of tiny) assert.ok(finite(el));
  const xs = tiny.flatMap((el) => (el.type === "ellipse" ? [el.x, el.x + el.width] : absPoints(el).map((p) => p[0])));
  assert.ok(Math.min(...xs) >= -0.01);
});

test("planRelationEnds: one is the native bar, a drawn kind clears the head, keep leaves it, rerun replaces markers", () => {
  const a = arrow("a", 0, 0, [[0, 0], [200, 0]]);
  const plan = planRelationEnds([a], [a], { start: "one", end: "many" }, { newId });
  assert.equal(plan.changed.get("a").startArrowhead, "bar");
  assert.equal(plan.changed.get("a").endArrowhead, null);
  assert.ok(plan.changed.get("a").version > a.version);
  assert.equal(plan.added.length, 2);
  assert.deepEqual(plan.select, ["a"]);
  const again = planRelationEnds([a, ...plan.added], [a], { start: "keep", end: "zero-or-one" }, { newId });
  assert.equal(again.changed.has("a"), true);
  const removed = [...again.changed.values()].filter((el) => el.isDeleted);
  assert.equal(removed.length, 2);
  assert.equal(again.changed.get("a").startArrowhead, a.startArrowhead);
  const none = planRelationEnds([a, ...plan.added], [a], { start: "none", end: "keep" }, { newId });
  assert.equal(none.added.length, 0);
  assert.equal(none.changed.get("a").startArrowhead, null);
  assert.equal(planRelationEnds([a], [a], { start: "keep", end: "keep" }, { newId }), null);
  assert.equal(planRelationEnds([], [], { start: "one" }, { newId }), null);
  assert.equal(planRelationEnds([a], [{ ...a, locked: true }], { start: "one" }, { newId }), null);
  assert.equal(a.endArrowhead, "arrow");
});

test("Alt+Arrow: nearest shape in the cone, joined shapes first, nothing behind", () => {
  const s = rect("s", 0, 0);
  const near = rect("near", 300, 0);
  const far = rect("far", 700, 0);
  const diag = rect("diag", 300, 500);
  const els = [s, near, far, diag];
  assert.equal(nextShapeInDirection(els, "s", "right").id, "near");
  assert.equal(nextShapeInDirection(els, "s", "down").id, "diag");
  assert.equal(nextShapeInDirection(els, "s", "left"), null);
  assert.equal(nextShapeInDirection(els, "s", "up"), null);
  const link = arrow("ar", 100, 30, [[0, 0], [600, 0]], { startBinding: { elementId: "s" }, endBinding: { elementId: "far" } });
  assert.equal(nextShapeInDirection([...els, link], "s", "right").id, "far");
  assert.equal(nextShapeInDirection(els, "nope", "right"), null);
  assert.equal(nextShapeInDirection(els, "s", "sideways"), null);
  assert.equal(nextShapeInDirection([link], "ar", "right"), null);
});

test("Alt+Arrow ignores locked shapes, bound text and group mates", () => {
  const s = rect("s", 0, 0, 100, 60, { groupIds: ["g"] });
  const mate = rect("m", 200, 0, 100, 60, { groupIds: ["g"] });
  const lock = rect("l", 300, 0, 100, 60, { locked: true });
  const txt = { ...baseElement("t", "text", 450, 0, 10, 10), containerId: "x" };
  const ok = rect("ok", 900, 0);
  assert.equal(nextShapeInDirection([s, mate, lock, txt, ok], "s", "right").id, "ok");
});

test("scrollToReveal returns null in view and a centring patch out of view", () => {
  const state = { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800 };
  assert.equal(scrollToReveal(state, [100, 100, 200, 200]), null);
  const patch = scrollToReveal(state, [2000, 100, 2100, 200]);
  assert.equal(patch.scrollX, -(2050 - 500));
  assert.equal(patch.scrollY, -(150 - 400));
  assert.equal(scrollToReveal({}, [0, 0, 1, 1]), null);
  assert.equal(scrollToReveal(state, [NaN, 0, 1, 1]), null);
});

test("URL drop: text/uri-list wins, comments skipped, other text refused", () => {
  const dt = (map) => ({ getData: (t) => map[t] ?? "" });
  assert.equal(urlFromTransfer(dt({ "text/uri-list": "# c\nhttps://example.com/a\n" })), "https://example.com/a");
  assert.equal(urlFromTransfer(dt({ "text/plain": " https://example.com/b " })), "https://example.com/b");
  assert.equal(urlFromTransfer(dt({ "text/plain": "hello world" })), null);
  assert.equal(urlFromTransfer(dt({ "text/plain": "javascript:alert(1)" })), null);
  assert.equal(urlFromTransfer(null), null);
  const el = linkedTextElement({ url: "https://example.com/x", center: { x: 10, y: 10 }, measure, newId });
  assert.equal(el.link, "https://example.com/x");
  assert.equal(linkedTextElement({ url: "nope", newId }), null);
  assert.ok(finite(el));
});

test("readable text: pages, aliases, blocks with and without a known string", () => {
  assert.equal(hasRefs("plain"), false);
  assert.equal(hasRefs("see [[Page]]"), true);
  assert.equal(readableText("see [[Page One]] and [[B]]"), "see Page One and B");
  assert.equal(readableText("a ((abcdefghi)) b", () => "First line\nsecond"), "a First line b");
  assert.equal(readableText("a ((abcdefghi)) b", () => null), "a ((abcdefghi)) b");
  assert.equal(readableText("`[[code]]` [[Real]]"), "`[[code]]` Real");
  assert.equal(readableText(""), "");
});

test("toggle readable keeps the raw text and restores it exactly", () => {
  const t = { ...baseElement("t", "text", 5, 6, 120, 25), text: "go to [[Alpha]]", originalText: "go to [[Alpha]]", fontSize: 20, lineHeight: 1.25, textAlign: "left", autoResize: true };
  const one = toggleReadable(t, null, { measure });
  const view = one.get("t");
  assert.equal(view.text, "go to Alpha");
  assert.equal(view.customData.plexus.raw, "go to [[Alpha]]");
  assert.ok(view.version > t.version);
  assert.ok(view.width < t.width + 1000 && finite(view));
  const back = toggleReadable(view, null, { measure }).get("t");
  assert.equal(back.text, "go to [[Alpha]]");
  assert.equal(back.originalText, "go to [[Alpha]]");
  assert.deepEqual(back.customData, {});
  assert.equal(t.customData, undefined);
  assert.equal(toggleReadable({ ...t, text: "plain", originalText: "plain" }, null, { measure }), null);
});

test("toggle readable relays out bound text and may grow the container", () => {
  const box = rect("box", 0, 0, 60, 40, { boundElements: [{ id: "t", type: "text" }] });
  const t = { ...baseElement("t", "text", 5, 10, 40, 25), text: "x", originalText: "[[A very long page title here]]", containerId: "box", fontSize: 20, lineHeight: 1.25, textAlign: "center", verticalAlign: "middle" };
  const out = toggleReadable(t, box, { measure });
  assert.ok(out.has("t"));
  assert.ok(finite(out.get("t")));
  if (out.has("box")) assert.ok(out.get("box").width >= box.width);
});

test("blob: closed, seeded, finite, bounded by size and wobble", () => {
  const a = blobPoints(100, 100, 50, { seed: 7 });
  const b = blobPoints(100, 100, 50, { seed: 7 });
  const c = blobPoints(100, 100, 50, { seed: 8 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.deepEqual(a[0], a[a.length - 1]);
  assert.equal(a.length, 13);
  for (const [x, y] of a) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
    const d = Math.hypot(x - 100, y - 100);
    assert.ok(d <= 50 * 1.15 + 1e-6 && d >= 50 * 0.85 - 1e-6);
  }
  const flat = blobPoints(0, 0, 10, { wobble: 0, seed: 1 });
  for (const [x, y] of flat) assert.ok(Math.abs(Math.hypot(x, y) - 10) < 1e-9);
  for (const p of blobPoints(NaN, Infinity, -5, { points: NaN, wobble: NaN, seed: NaN })) assert.ok(p.every(Number.isFinite));
  assert.equal(blobPoints(0, 0, 5, { points: 3 }).length, 6);
  assert.equal(blobPoints(0, 0, 5, { points: 500 }).length, 65);
});

test("blob element is a closed line with its first point at [0, 0]", () => {
  const el = blobElement({ center: { x: 400, y: 300 }, size: 200, wobble: 0.2, seed: 3, newId });
  assert.equal(el.type, "line");
  assert.deepEqual(el.points[0], [0, 0]);
  assert.deepEqual(el.points[el.points.length - 1], [0, 0]);
  assert.ok(finite(el));
  assert.ok(el.width > 100 && el.width < 260);
  assert.ok(finite(blobElement({ size: NaN, wobble: NaN, seed: NaN, newId })));
});

test("a 5,000 element scene stays fast for the per-event helpers", () => {
  const els = [];
  for (let i = 0; i < 5000; i++) els.push(rect(`e${i}`, (i % 100) * 120, Math.floor(i / 100) * 80, 100, 60, { locked: i % 50 === 0, updated: i }));
  const best = (fn) => {
    let t = Infinity;
    for (let k = 0; k < 3; k++) { const s = performance.now(); fn(); t = Math.min(t, performance.now() - s); }
    return t;
  };
  assert.ok(best(() => unlockedUnderPoint(els, [50, 30])) < budget(50));
  assert.ok(best(() => nextShapeInDirection(els, "e2550", "right")) < budget(50));
  assert.ok(best(() => newestIds(els)) < budget(50));
});
