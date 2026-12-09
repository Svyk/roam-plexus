import test from "node:test";
import assert from "node:assert/strict";
import {
  BUILT_IN_LOOKS, SPACING_LIMITS, branchColours, curvePoints, lookFromMarker, markerPatchFromLook, paletteIdFor, parseLooks,
  resolveSpacing, sanitizeLook, sanitizeSpacing, serialiseLooks, shuffleColours, spacingDefaults, spacingToStore, tweenElements,
  withLook, withoutLook,
} from "../src/model/mm-look.js";
import { customColours, customKey, paletteFill, parseColours } from "../src/model/mmextra.js";
import { BRANCH_COLORS, LEVEL_GAP, ORG_SIBLING_GAP, SIBLING_GAP } from "../src/model/mindmap.js";

test("spacing: only valid fields survive and numbers are clamped", () => {
  assert.deepEqual(sanitizeSpacing(null), {});
  assert.deepEqual(sanitizeSpacing({ sib: "30", level: 9999, pad: -5, curve: "wavy" }), { sib: 30, level: SPACING_LIMITS.level[1], pad: 0 });
  assert.deepEqual(sanitizeSpacing({ sib: NaN, level: "x", curve: "elbow" }), { curve: "elbow" });
});

test("spacing defaults follow the layout and the form values are stored only where they differ", () => {
  assert.equal(spacingDefaults("right").sib, SIBLING_GAP);
  assert.equal(spacingDefaults("org").sib, ORG_SIBLING_GAP);
  assert.equal(spacingDefaults("right").level, LEVEL_GAP);
  assert.equal(spacingToStore({ sib: 18, level: 70, pad: 10, curve: "straight" }, "right"), undefined);
  assert.deepEqual(spacingToStore({ sib: 18, level: 90, pad: 10, curve: "curved" }, "right"), { level: 90, curve: "curved" });
  assert.equal(spacingToStore({ sib: 36 }, "org"), undefined);
  assert.deepEqual(resolveSpacing({ level: 90 }, "org"), { sib: 36, level: 90, pad: 10, curve: "straight" });
});

test("curve points: straight is two points, curved and elbow bend across the growth axis, aligned boxes stay straight", () => {
  assert.deepEqual(curvePoints(100, 40, "straight", "x"), [[0, 0], [100, 40]]);
  assert.deepEqual(curvePoints(100, 40, "elbow", "x"), [[0, 0], [50, 0], [50, 40], [100, 40]]);
  assert.deepEqual(curvePoints(-60, 80, "curved", "y"), [[0, 0], [0, 40], [-60, 40], [-60, 80]]);
  assert.deepEqual(curvePoints(100, 0.4, "elbow", "x"), [[0, 0], [100, 0.4]]);
  for (const kind of ["curved", "elbow"]) for (const p of curvePoints(33, -17, kind, "x")) assert.ok(p.every(Number.isFinite));
});

test("colours: free text becomes at most 12 lowercase hex values, short hex expands, repeats drop", () => {
  assert.deepEqual(parseColours("#A5D8FF, b2f2bb  #fc0 #a5d8ff nonsense"), ["#a5d8ff", "#b2f2bb", "#ffcc00"]);
  assert.equal(parseColours(Array.from({ length: 20 }, (_, i) => `#0000${(i + 16).toString(16)}`).join(" ")).length, 12);
  assert.deepEqual(parseColours(""), []);
  assert.deepEqual(parseColours(null), []);
});

test("custom palette ids round-trip and drive paletteFill", () => {
  const id = customKey(["#111111", "#222222", "#333333"]);
  assert.deepEqual(customColours(id), ["#111111", "#222222", "#333333"]);
  assert.equal(customColours("ink"), null);
  assert.equal(customColours("custom:"), null);
  assert.equal(paletteFill(id, 1, 4), "#222222");
  assert.equal(paletteFill(id, 1, -1), "#333333");
  assert.equal(paletteFill(id, 0, 0), "#ffec99");
  assert.equal(paletteIdFor([]), undefined);
  assert.equal(paletteIdFor(["#111111"]), "custom:#111111");
  assert.deepEqual(branchColours(id), ["#111111", "#222222", "#333333"]);
  assert.deepEqual(branchColours(undefined), BRANCH_COLORS);
  assert.equal(branchColours("leaf").length, 5);
});

test("shuffle keeps the colours, changes the order, never mutates, and is steady with a seeded source", () => {
  const list = ["#a", "#b", "#c", "#d"];
  const copy = [...list];
  const out = shuffleColours(list, () => 0.3);
  assert.deepEqual(list, copy);
  assert.deepEqual([...out].sort(), [...list].sort());
  assert.notDeepEqual(out, list);
  assert.deepEqual(shuffleColours(list, () => 0.3), out);
  assert.deepEqual(shuffleColours(["#a"], () => 0.9), ["#a"]);
  assert.notDeepEqual(shuffleColours(["#a", "#b"], () => 0.99999), ["#a", "#b"]);
});

test("looks: sanitised, flow refused, replaced by name in any case, stored and parsed back", () => {
  const raw = { layout: "flow", spacing: { sib: 12, curve: "elbow", extra: 1 }, nodeShape: "ellipse", connector: "arrow", palette: "custom:#aaaaaa", contrast: true, junk: 1 };
  assert.deepEqual(sanitizeLook(raw), { spacing: { sib: 12, curve: "elbow" }, nodeShape: "ellipse", connector: "arrow", palette: "custom:#aaaaaa", contrast: true });
  assert.deepEqual(sanitizeLook({ layout: "radial", palette: "bogus" }), { layout: "radial" });
  let list = withLook([], "Mine", { layout: "down" });
  list = withLook(list, "mine", { layout: "up" });
  list = withLook(list, "Other", { spacing: { pad: 20 } });
  assert.deepEqual(list.map((r) => r.name), ["mine", "Other"]);
  assert.equal(withLook(list, "  ", { layout: "up" }), list);
  const back = parseLooks(serialiseLooks(list));
  assert.deepEqual(back, list);
  assert.deepEqual(withoutLook(back, "Other").map((r) => r.name), ["mine"]);
  assert.deepEqual(parseLooks("not json"), []);
  assert.deepEqual(parseLooks(JSON.stringify([{ name: "", look: { layout: "up" } }, { name: "x", look: {} }, { name: "ok", look: { layout: "up" } }, { name: "OK", look: { layout: "down" } }])).map((r) => r.name), ["ok"]);
  assert.deepEqual(parseLooks(null), []);
});

test("a look read from a root marker applies back as a patch that replaces the old look", () => {
  const mm = { layout: "radial", spacing: { sib: 40 }, palette: "leaf", contrast: true, uid: "R", bounds: [] };
  const look = lookFromMarker(mm);
  assert.deepEqual(look, { layout: "radial", spacing: { sib: 40 }, palette: "leaf", contrast: true });
  const patch = markerPatchFromLook(look, "right");
  assert.equal(patch.layout, "radial");
  assert.deepEqual(patch.spacing, { sib: 40 });
  assert.ok("nodeShape" in patch && patch.nodeShape === undefined);
  const compact = BUILT_IN_LOOKS.find((b) => b.id === "compact");
  const p2 = markerPatchFromLook(compact.look, "down");
  assert.equal("layout" in p2, false, "a look without a layout keeps the map's");
  assert.deepEqual(p2.spacing, { sib: 8, level: 40, pad: 6 });
  const org = markerPatchFromLook(BUILT_IN_LOOKS.find((b) => b.id === "org").look, "right");
  assert.equal(org.layout, "org");
  assert.deepEqual(org.spacing, { level: 60, curve: "elbow" });
  assert.deepEqual(BUILT_IN_LOOKS.map((b) => b.name), ["Compact", "Airy", "Org chart"]);
});

test("tween: x, y, size and points move part of the way; other elements, deleted ones and new ones are as they are; inputs stay", () => {
  const edge = (x2) => ({ id: "pmm-R-e", type: "arrow", x: 0, y: 0, width: x2, height: 0, points: [[0, 0], [x2, 0]], version: 1 });
  const before = [{ id: "pmm-R-a", x: 0, y: 0, width: 100, height: 40, version: 1 }, edge(50), { id: "other", x: 5, y: 5, width: 1, height: 1, version: 1 }, { id: "pmm-R-gone", x: 0, y: 0, width: 1, height: 1, version: 1, isDeleted: true }];
  const after = [{ id: "pmm-R-a", x: 200, y: 100, width: 120, height: 40, version: 2 }, edge(250), { id: "other", x: 99, y: 99, width: 1, height: 1, version: 1 }, { id: "pmm-R-new", x: 7, y: 7, width: 1, height: 1, version: 1 }, { id: "pmm-R-gone", x: 9, y: 9, width: 1, height: 1, version: 3, isDeleted: false }];
  const snap = JSON.stringify([before, after]);
  const mid = tweenElements(before, after, 0.5, "pmm-R-");
  assert.equal(JSON.stringify([before, after]), snap);
  assert.deepEqual([mid[0].x, mid[0].y, mid[0].width], [100, 50, 110]);
  assert.deepEqual(mid[1].points, [[0, 0], [150, 0]]);
  assert.equal(mid[2], after[2]);
  assert.equal(mid[3], after[3]);
  assert.equal(mid[4].x, 9, "was deleted before: not tweened");
  assert.equal(mid[0].version, 3);
  const end = tweenElements(before, after, 1, "pmm-R-");
  assert.deepEqual([end[0].x, end[0].y], [200, 100]);
});
