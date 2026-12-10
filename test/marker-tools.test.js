import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { linkRef } from "../src/model/link-marks.js";
import {
  anyShown, asFrameLike, fitPatchesToRatio, fitToRatio, framesToMarkers, isMarker, isMarkerTitle, markerMembers, markerPrintItems,
  markersToFrames, orderedMarkers, tagMarker, titleOf, titleText, visibilityPatches, withoutMarkerIds,
} from "../src/model/marker-tools.js";
import { markerFrame } from "../src/model/style-tools.js";
import { budget } from "./helpers-bench.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const ctx = () => { let n = 0; return { newId: () => `n${++n}`, measure: (t, s) => t.length * s * 0.5, center: { x: 0, y: 0 } }; };
const finite = (v) => !JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? "BAD" : x)).includes("BAD");

// A tagged marker at (0,0) 200x100 with its title, plus contents.
function scene() {
  const [rect, text] = tagMarker(markerFrame([el("a", "rectangle", 40, 40, 50, 30)], ctx()));
  return { rect, text, all: [rect, text, el("a", "rectangle", 40, 40, 50, 30), el("out", "rectangle", 900, 900, 20, 20)] };
}

test("tagMarker writes the 0.39 tags and keeps the 0.37 one", () => {
  const { rect, text } = scene();
  assert.equal(rect.customData.plexus.marker, true);
  assert.equal(rect.customData.plexusMarker, true);
  assert.equal(text.customData.plexus.markerTitle, rect.id);
  assert.equal(isMarker(rect), true);
  assert.equal(isMarkerTitle(text), true);
});

test("isMarker reads old markers, ignores deleted ones, frames and plain rectangles", () => {
  assert.equal(isMarker(el("m", "rectangle", 0, 0, 1, 1, { customData: { plexusMarker: true } })), true);
  assert.equal(isMarker(el("m", "rectangle", 0, 0, 1, 1, { customData: { plexus: { marker: true } }, isDeleted: true })), false);
  assert.equal(isMarker(el("m", "frame", 0, 0, 1, 1, { customData: { plexus: { marker: true } } })), false);
  assert.equal(isMarker(el("m", "rectangle", 0, 0, 1, 1)), false);
  assert.equal(isMarker(null), false);
});

test("a marker is a rectangle, so it never owns elements: no frameId, no frame type", () => {
  const { rect } = scene();
  assert.equal(rect.type, "rectangle");
  assert.equal(rect.frameId ?? null, null);
  assert.equal(rect.strokeStyle, "dashed");
  assert.equal(rect.roundness, null);
});

test("an old marker's grouped title is found, and so is a tagged one", () => {
  const [rect, text] = markerFrame([], ctx());
  assert.equal(titleOf([rect, text], rect).id, text.id);
  const t = scene();
  assert.equal(titleOf(t.all, t.rect).id, t.text.id);
  assert.equal(titleOf([], null), null);
});

test("withoutMarkerIds drops markers and titles, keeps contents, does not change its input", () => {
  const { all, rect, text } = scene();
  const ids = all.map((e) => e.id);
  const before = JSON.stringify(ids);
  assert.deepEqual(withoutMarkerIds(all, ids), ["a", "out"]);
  assert.equal(JSON.stringify(ids), before);
  assert.deepEqual(withoutMarkerIds(all, [rect.id, text.id]), []);
  assert.deepEqual(withoutMarkerIds([el("a", "rectangle", 0, 0, 1, 1)], ["a"]), ["a"]);
  assert.deepEqual(withoutMarkerIds(all, undefined), []);
  const old = markerFrame([], ctx());
  assert.deepEqual(withoutMarkerIds(old, old.map((e) => e.id)), []);
});

test("markerMembers: contents inside, not outside, not titles, bound text goes along, no frameId needed", () => {
  const { all, rect } = scene();
  const bound = el("bt", "text", 45, 45, 10, 10, { containerId: "a" });
  const members = markerMembers([...all, bound], rect);
  assert.deepEqual(members.map((e) => e.id).sort(), ["a", "bt"]);
  assert.deepEqual(markerMembers(all, null), []);
  assert.deepEqual(markerMembers(all, { ...rect, width: NaN }), []);
  assert.deepEqual(markerMembers(all.map((e) => (e.id === "a" ? { ...e, isDeleted: true } : e)), rect), []);
});

test("moving or resizing a marker's box in data never changes what it holds: members come from geometry only", () => {
  const { all, rect } = scene();
  const moved = { ...rect, x: 500 };
  assert.deepEqual(markerMembers(all, moved), []);
  assert.equal(all.find((e) => e.id === "a").frameId ?? null, null);
});

test("asFrameLike gives a frame-shaped copy named after the title", () => {
  const { rect, text } = scene();
  const f = asFrameLike(rect, { ...text, text: "Part [[One]]", originalText: "Part [[One]]" });
  assert.equal(f.type, "frame");
  assert.equal(f.name, "Part [[One]]");
  assert.equal(f.id, rect.id);
  assert.equal(rect.type, "rectangle");
});

test("orderedMarkers sorts by plexus.order then reading order", () => {
  const m = (id, x, y, order) => el(id, "rectangle", x, y, 10, 10, { customData: { plexus: { marker: true, ...(order == null ? {} : { order }) } } });
  const out = orderedMarkers([m("c", 0, 100), m("b", 50, 0), m("a", 0, 0), m("z", 900, 900, 1)]);
  assert.deepEqual(out.map((e) => e.id), ["z", "a", "b", "c"]);
});

test("markerPrintItems: one page per marker that holds something, sized by its contents, markers and titles left out", () => {
  const { all, rect } = scene();
  const empty = el("m2", "rectangle", 2000, 0, 100, 100, { customData: { plexus: { marker: true } } });
  const items = markerPrintItems([...all, empty]);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].ids, ["a"]);
  assert.equal(items[0].key, rect.id);
  assert.equal(items[0].w, 50);
  assert.equal(items[0].h, 30);
  assert.equal(items[0].pad, 0);
  assert.ok(items[0].name);
  assert.deepEqual(markerPrintItems([]), []);
});

test("frameToMarker keeps the id (so a region block still resolves), box and order; clears frameId; leaves contents otherwise alone", () => {
  const frame = el("f", "frame", 10, 20, 300, 200, { name: "Intro", customData: { plexus: { order: 2 } } });
  const child = el("c", "rectangle", 30, 40, 20, 20, { frameId: "f" });
  const other = el("o", "rectangle", 900, 40, 20, 20);
  const input = [frame, child, other];
  const before = JSON.stringify(input);
  const made = framesToMarkers(input, [frame], ctx());
  assert.equal(JSON.stringify(input), before);
  const m = made.patches.get("f");
  assert.equal(m.type, "rectangle");
  assert.equal(isMarker(m), true);
  assert.equal(m.id, "f");
  assert.deepEqual([m.x, m.y, m.width, m.height], [10, 20, 300, 200]);
  assert.equal(m.customData.plexus.order, 2);
  assert.equal(m.strokeStyle, "dashed");
  assert.equal("name" in m, false);
  const c = made.patches.get("c");
  assert.equal(c.frameId, null);
  assert.equal(c.x, 30);
  assert.equal(made.patches.has("o"), false);
  assert.equal(made.added.length, 1);
  assert.equal(titleText(made.added[0]), "Intro");
  assert.equal(made.added[0].customData.plexus.markerTitle, "f");
  assert.ok(finite([...made.patches.values(), ...made.added]));
});

test("frameToMarker skips locked, deleted and non-frames, and an unnamed frame gets a placeholder title", () => {
  assert.equal(framesToMarkers([], [el("f", "frame", 0, 0, 10, 10, { locked: true })], ctx()), null);
  assert.equal(framesToMarkers([], [el("f", "frame", 0, 0, 10, 10, { isDeleted: true })], ctx()), null);
  assert.equal(framesToMarkers([], [el("r", "rectangle", 0, 0, 10, 10)], ctx()), null);
  assert.equal(framesToMarkers([], [], ctx()), null);
  assert.equal(framesToMarkers([], [el("f", "frame", 0, 0, 10, 10)], { ...ctx(), measure: () => NaN }), null);
  const made = framesToMarkers([], [el("f", "frame", 0, 0, 10, 10)], ctx());
  assert.equal(titleText(made.added[0]), "Marker");
});

test("markerToFrame keeps the id and box, names the frame from the title, removes the title, adopts whole-inside elements only", () => {
  const { rect, text } = scene();
  const titled = { ...text, text: "Plan", originalText: "Plan" };
  const g1 = el("g1", "rectangle", 10, 10, 10, 10, { groupIds: ["grp"] });
  const g2 = el("g2", "rectangle", 950, 10, 10, 10, { groupIds: ["grp"] });
  const inside = el("a", "rectangle", 40, 40, 50, 30);
  const half = el("half", "rectangle", 190, 40, 50, 30);
  const owned = el("owned", "rectangle", 20, 20, 5, 5, { frameId: "other" });
  const input = [rect, titled, inside, half, g1, g2, owned];
  const before = JSON.stringify(input);
  const made = markersToFrames(input, [rect]);
  assert.equal(JSON.stringify(input), before);
  const f = made.patches.get(rect.id);
  assert.equal(f.type, "frame");
  assert.equal(f.id, rect.id);
  assert.equal(f.name, "Plan");
  assert.equal(f.strokeStyle, "solid");
  assert.equal(isMarker(f), false);
  assert.equal(f.customData?.plexus?.marker, undefined);
  assert.deepEqual([f.x, f.y, f.width, f.height], [rect.x, rect.y, rect.width, rect.height]);
  assert.equal(made.patches.get(titled.id).isDeleted, true);
  assert.equal(made.patches.get("a").frameId, rect.id);
  assert.equal(made.patches.has("half"), false);
  assert.equal(made.patches.has("g1"), false);
  assert.equal(made.patches.has("owned"), false);
  assert.equal(made.patches.get("a").x, 40);
});

test("markerToFrame skips locked and non-markers, and a hidden marker comes back visible", () => {
  assert.equal(markersToFrames([], []), null);
  assert.equal(markersToFrames([], [el("r", "rectangle", 0, 0, 5, 5)]), null);
  const { rect, all } = scene();
  assert.equal(markersToFrames(all, [{ ...rect, locked: true }]), null);
  const hidden = visibilityPatches(all, "markers", true).get(rect.id);
  const f = markersToFrames(all.map((e) => (e.id === rect.id ? hidden : e)), [hidden]).patches.get(rect.id);
  assert.equal(f.opacity, 100);
  assert.equal(f.customData.plexus?.hiddenFor, undefined);
});

test("frame to marker and back keeps the id", () => {
  const frame = el("f", "frame", 0, 0, 100, 80, { name: "A" });
  const there = framesToMarkers([frame], [frame], ctx());
  const mid = [there.patches.get("f"), ...there.added];
  const back = markersToFrames(mid, [mid[0]]);
  assert.equal(back.patches.get("f").type, "frame");
  assert.equal(back.patches.get("f").name, "A");
});

test("hiding markers writes opacity 0 for boxes and titles, remembers the old value, and showing restores it", () => {
  const { all, rect, text } = scene();
  const dim = all.map((e) => (e.id === rect.id ? { ...e, opacity: 60 } : e));
  assert.equal(anyShown(dim, "markers"), true);
  const hide = visibilityPatches(dim, "markers", true);
  assert.deepEqual([...hide.keys()].sort(), [rect.id, text.id].sort());
  assert.equal(hide.get(rect.id).opacity, 0);
  assert.equal(hide.get(rect.id).customData.plexus.shownOpacity, 60);
  assert.equal(dim.find((e) => e.id === rect.id).opacity, 60);
  const hidden = dim.map((e) => hide.get(e.id) ?? e);
  assert.equal(anyShown(hidden, "markers"), false);
  assert.equal(visibilityPatches(hidden, "markers", true).size, 0);
  const show = visibilityPatches(hidden, "markers", false);
  assert.equal(show.get(rect.id).opacity, 60);
  assert.equal(show.get(rect.id).customData.plexus.hiddenFor, undefined);
  assert.equal(show.get(rect.id).customData.plexus.marker, true);
  assert.equal(show.get(text.id).opacity, 100);
});

test("hiding only titles leaves boxes alone, and the two switches do not undo each other", () => {
  const { all, rect, text } = scene();
  const hideTitles = visibilityPatches(all, "titles", true);
  assert.deepEqual([...hideTitles.keys()], [text.id]);
  const a = all.map((e) => hideTitles.get(e.id) ?? e);
  const hideBoxes = visibilityPatches(a, "markers", true);
  assert.deepEqual([...hideBoxes.keys()], [rect.id]);
  const b = a.map((e) => hideBoxes.get(e.id) ?? e);
  const showBoxes = visibilityPatches(b, "markers", false);
  assert.deepEqual([...showBoxes.keys()], [rect.id]);
  const c = b.map((e) => showBoxes.get(e.id) ?? e);
  assert.equal(c.find((e) => e.id === text.id).opacity, 0);
  assert.equal(visibilityPatches(c, "titles", false).get(text.id).opacity, 100);
  assert.equal(visibilityPatches([], "markers", true).size, 0);
});

test("fitToRatio keeps the centre and either grows or shrinks", () => {
  const box = { x: 0, y: 0, width: 400, height: 400 };
  const grow = fitToRatio(box, 16 / 9, "grow");
  assert.ok(Math.abs(grow.width / grow.height - 16 / 9) < 1e-9);
  assert.equal(grow.width, 400 * 16 / 9);
  assert.equal(grow.height, 400);
  assert.ok(Math.abs(grow.x + grow.width / 2 - 200) < 1e-9);
  const shrink = fitToRatio(box, 16 / 9, "shrink");
  assert.equal(shrink.width, 400);
  assert.ok(Math.abs(shrink.height - 225) < 1e-9);
  assert.ok(Math.abs(shrink.y + shrink.height / 2 - 200) < 1e-9);
  const wide = fitToRatio({ x: 0, y: 0, width: 800, height: 100 }, 1, "grow");
  assert.deepEqual([wide.width, wide.height], [800, 800]);
  const wideShrink = fitToRatio({ x: 0, y: 0, width: 800, height: 100 }, 1, "shrink");
  assert.deepEqual([wideShrink.width, wideShrink.height], [100, 100]);
  assert.ok(finite([grow, shrink, wide]));
});

test("fitToRatio refuses unusable input", () => {
  for (const bad of [null, { x: 0, y: 0, width: 0, height: 10 }, { x: 0, y: 0, width: 10, height: NaN }]) assert.equal(fitToRatio(bad, 1), null);
  for (const r of [0, -1, NaN, Infinity]) assert.equal(fitToRatio({ x: 0, y: 0, width: 10, height: 10 }, r), null);
});

test("fitPatchesToRatio resizes frames and markers, moves a marker's title with it, skips locked and unchanged", () => {
  const { all, rect, text } = scene();
  const frame = el("f", "frame", 1000, 0, 160, 90);
  const locked = el("l", "frame", 2000, 0, 100, 100, { locked: true });
  const input = [...all, frame, locked];
  const before = JSON.stringify(input);
  const p = fitPatchesToRatio(input, [rect, frame, locked], 1, "grow");
  assert.equal(JSON.stringify(input), before);
  assert.equal(p.has("l"), false);
  assert.equal(p.has("f"), true);
  assert.equal(frame.width, 160);
  const r = p.get(rect.id);
  assert.equal(r.width / r.height, 1);
  const t = p.get(text.id);
  assert.equal(t.x - r.x, text.x - rect.x);
  assert.equal(t.y - r.y, text.y - rect.y);
  assert.equal(fitPatchesToRatio(input, [{ ...frame, width: 100, height: 100 }], 1, "grow").size, 0);
  assert.equal(fitPatchesToRatio(input, [], 1).size, 0);
  assert.equal(fitPatchesToRatio(input, [rect], NaN).size, 0);
  assert.ok(finite([...p.values()]));
});

test("a marker title can be a page or block reference and reads as a link", () => {
  const { text } = scene();
  assert.deepEqual(linkRef({ ...text, text: "[[Weekly plan]]", originalText: "[[Weekly plan]]" }), { kind: "page", title: "Weekly plan" });
  assert.deepEqual(linkRef({ ...text, text: "((abc123XYZ))", originalText: "((abc123XYZ))" }), { kind: "block", uid: "abc123XYZ" });
});

test("5,000 elements: members, export ids and visibility scans stay fast", () => {
  const { rect, text } = scene();
  const many = [rect, text];
  for (let i = 0; i < 5000; i += 1) many.push(el(`e${i}`, "rectangle", (i % 100) * 20, Math.floor(i / 100) * 20, 10, 10));
  const ids = many.map((e) => e.id);
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    markerMembers(many, rect);
    withoutMarkerIds(many, ids);
    visibilityPatches(many, "markers", true);
    markerPrintItems(many);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(150), `took ${best}ms`);
});
