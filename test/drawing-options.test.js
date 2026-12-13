import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import {
  META_STRING, OPTION_KEYS, frameCrop, formatValue, isMetaString, parseValue, planMany, planOption, pullBlockFromApi,
  readDrawingOptions, readOptions, rememberThumbnail, renameAction, resolveThumbnail, safeText, thumbMemory, thumbnailValue,
} from "../src/model/drawing-options.js";
import { drawingName, namePlan } from "../src/model/drawing-name.js";

const c = (uid, string) => ({ uid, string });

test("parseValue accepts each option's values and refuses the rest", () => {
  assert.equal(parseValue("mode", " VIEW "), "view");
  assert.equal(parseValue("mode", "full"), undefined);
  assert.equal(parseValue("background", "Transparent"), "transparent");
  assert.equal(parseValue("theme", "follow"), "follow");
  assert.equal(parseValue("padding", "24"), 24);
  assert.equal(parseValue("padding", "24.5"), undefined);
  assert.equal(parseValue("padding", "501"), undefined);
  assert.equal(parseValue("padding", "-1"), undefined);
  assert.equal(parseValue("scale", "0.5"), 0.5);
  assert.equal(parseValue("scale", "5"), 5);
  assert.equal(parseValue("scale", "5.1"), undefined);
  assert.equal(parseValue("scale", "0.49"), undefined);
  assert.equal(parseValue("scale", "two"), undefined);
  assert.equal(parseValue("scene", "Yes"), true);
  assert.equal(parseValue("scene", "off"), false);
  assert.equal(parseValue("scene", "maybe"), undefined);
  assert.equal(parseValue("thumbnail", "Intro"), "Intro");
  assert.equal(parseValue("nope", "x"), undefined);
  assert.equal(parseValue("mode", ""), undefined);
});

test("text values never carry references, tags, attributes or backticks", () => {
  for (const bad of ["[[Page]]", "((abcdefghi))", "#tag", "a:: b", "a`b", "two\nlines", "", "   "]) assert.equal(safeText(bad), false, bad);
  assert.equal(safeText("x".repeat(201)), false);
  assert.equal(safeText("Intro slide"), true);
  assert.equal(parseValue("thumbnail", "see [[Page]]"), undefined);
});

test("formatValue writes yes/no and plain numbers", () => {
  assert.equal(formatValue("scene", true), "yes");
  assert.equal(formatValue("scene", false), "no");
  assert.equal(formatValue("padding", 24), "24");
});

test("readOptions reads direct children first, case-insensitively, and trims", () => {
  const direct = [c("a", "Name:: Plan"), c("b", "drawing MODE::   zen  "), c("x", "Export padding:: 99")];
  const meta = [c("m1", "Drawing mode:: view"), c("m2", "Export padding:: 12"), c("m3", "Export scale:: 2")];
  const got = readOptions(direct, meta);
  assert.equal(got.options.mode, "zen");
  assert.equal(got.uids.mode, "b");
  assert.equal(got.options.padding, 99);
  assert.equal(got.options.scale, 2);
  assert.equal(got.uids.scale, "m3");
  assert.deepEqual(got.found.mode.map((f) => f.uid), ["b", "m1"]);
});

test("readOptions ignores unknown names, bad values and blocks that are only references", () => {
  const got = readOptions([c("a", "Colour:: red"), c("b", "Export scale:: huge"), c("c", "[[Drawing mode]]:: view"), c("d", "Export theme:: dark")], null);
  assert.deepEqual(got.options, { theme: "dark" });
  assert.deepEqual(got.found.scale.map((f) => f.uid), ["b"]);
});

test("readOptions takes the first valid value when the first block is invalid", () => {
  const got = readOptions([c("a", "Drawing mode:: sideways")], [c("m", "Drawing mode:: zen")]);
  assert.equal(got.options.mode, "zen");
  assert.equal(got.uids.mode, "m");
});

test("readOptions tolerates empty and missing input", () => {
  assert.deepEqual(readOptions(undefined, undefined).options, {});
  assert.deepEqual(readOptions([], []).options, {});
  assert.deepEqual(readOptions(null, null).found, {});
});

test("isMetaString matches only roam/meta::", () => {
  assert.equal(isMetaString("roam/meta::"), true);
  assert.equal(isMetaString("  Roam/Meta::  "), true);
  assert.equal(isMetaString("roam/meta:: x"), false);
  assert.equal(isMetaString("roam/js::"), false);
});

test("planOption creates the meta block with the option as its first child", () => {
  const plan = planOption({ children: [c("a", "Name:: X")], metaChildren: null, metaUid: null }, "mode", "view");
  assert.deepEqual(plan, { action: "create-meta", string: META_STRING, child: "Drawing mode:: view" });
});

test("planOption creates under an existing meta block and never makes a second one", () => {
  const plan = planOption({ children: [], metaChildren: [], metaUid: "meta00001" }, "scale", 3);
  assert.deepEqual(plan, { action: "create", parentUid: "meta00001", string: "Export scale:: 3" });
});

test("planOption updates in place, wherever the block sits, and skips an unchanged value", () => {
  const state = { children: [c("d", "Export padding:: 5")], metaChildren: [c("m", "Export scale:: 2")], metaUid: "meta00001" };
  assert.deepEqual(planOption(state, "padding", 8), { action: "update", uid: "d", string: "Export padding:: 8" });
  assert.deepEqual(planOption(state, "scale", "3"), { action: "update", uid: "m", string: "Export scale:: 3" });
  assert.deepEqual(planOption(state, "scale", 2), { action: "none" });
  assert.deepEqual(planOption(state, "scale", "2"), { action: "none" });
});

test("planOption clears by deleting every block of the name, and the meta block only when it empties", () => {
  const state = { children: [c("d", "Drawing mode:: view")], metaChildren: [c("m", "Drawing mode:: zen"), c("o", "Export scale:: 2")], metaUid: "meta00001" };
  assert.deepEqual(planOption(state, "mode", null), { action: "delete", uids: ["d", "m"] });
  const only = { children: [], metaChildren: [c("m", "Drawing mode:: zen")], metaUid: "meta00001" };
  assert.deepEqual(planOption(only, "mode", ""), { action: "delete", uids: ["m"], deleteMeta: "meta00001" });
  assert.deepEqual(planOption({ children: [], metaChildren: null, metaUid: null }, "mode", null), { action: "none" });
});

test("planOption refuses unknown options and bad values", () => {
  const empty = { children: [], metaChildren: null, metaUid: null };
  assert.equal(planOption(empty, "colour", "red").action, "refuse");
  assert.equal(planOption(empty, "padding", "abc").action, "refuse");
  assert.equal(planOption(empty, "padding", 9999).action, "refuse");
  assert.equal(planOption(empty, "mode", "sideways").action, "refuse");
  assert.equal(planOption(empty, "thumbnail", "[[Evil]]").action, "refuse");
  assert.equal(planOption(empty, "scene", "perhaps").action, "refuse");
  assert.equal(planOption(empty, "scene", true).action, "create-meta");
});

test("planOption never writes a reference, tag or nested attribute into a value", () => {
  const empty = { children: [], metaChildren: null, metaUid: null };
  for (const bad of ["[[A]]", "((abcdefghi))", "#x", "k:: v", "`c`"]) assert.equal(planOption(empty, "thumbnail", bad).action, "refuse", bad);
});

test("planMany makes one meta block and reuses it for the next creates", () => {
  const { steps, refused } = planMany({ children: [], metaChildren: null, metaUid: null }, { thumbnail: "Intro", mode: "zen", padding: 20 });
  assert.deepEqual(refused, []);
  assert.equal(steps.length, 3);
  assert.equal(steps[0].action, "create-meta");
  assert.equal(steps[0].child, "Drawing thumbnail:: Intro");
  assert.deepEqual(steps[1], { action: "create", parentUid: "$meta", string: "Drawing mode:: zen" });
  assert.deepEqual(steps[2], { action: "create", parentUid: "$meta", string: "Export padding:: 20" });
});

test("planMany collects refusals and still plans the valid rest", () => {
  const { steps, refused } = planMany({ children: [], metaChildren: [], metaUid: "meta00001" }, { padding: "x", mode: "view" });
  assert.equal(refused.length, 1);
  assert.equal(refused[0].key, "padding");
  assert.equal(steps.length, 1);
});

test("planMany deletes the meta block once clearing empties it", () => {
  const state = { children: [], metaChildren: [c("a", "Drawing mode:: zen"), c("b", "Export scale:: 2")], metaUid: "meta00001" };
  const both = planMany(state, { mode: null, scale: null });
  assert.deepEqual(both.steps.at(-1), { action: "delete-meta", uid: "meta00001" });
  const one = planMany(state, { mode: null });
  assert.equal(one.steps.some((s) => s.action === "delete-meta"), false);
});

test("planMany keeps a meta block that other attributes still use", () => {
  const state = { children: [], metaChildren: [c("a", "Drawing mode:: zen"), c("z", "Status:: draft")], metaUid: "meta00001" };
  const { steps } = planMany(state, { mode: null });
  assert.deepEqual(steps, [{ action: "delete", uids: ["a"] }]);
});

test("planMany does not mutate its input", () => {
  const state = { children: [c("d", "Export padding:: 5")], metaChildren: [c("m", "Export scale:: 2")], metaUid: "meta00001" };
  const before = JSON.stringify(state);
  planMany(state, { padding: null, scale: 4, mode: "view" });
  assert.equal(JSON.stringify(state), before);
});

test("readDrawingOptions walks the outline: drawing children, then the first roam/meta:: child's children", () => {
  const blocks = {
    drw000001: { children: [c("n1", "Name:: Plan"), c("meta00001", "roam/meta::"), c("meta00002", "roam/meta::")] },
    meta00001: { children: [c("o1", "Drawing mode:: view")] },
    meta00002: { children: [c("o2", "Drawing mode:: zen")] },
  };
  const got = readDrawingOptions((uid) => blocks[uid] ?? null, "drw000001");
  assert.equal(got.options.mode, "view");
  assert.equal(got.metaUid, "meta00001");
  assert.equal(got.children.length, 3);
  assert.equal(readDrawingOptions(() => null, "none").metaUid, null);
});

test("pullBlockFromApi sorts children and returns null for a missing block", () => {
  const api = { data: { pull: (_p, [, uid]) => (uid === "ok0000001" ? { ":block/uid": uid, ":block/string": "x", ":block/children": [{ ":block/uid": "b", ":block/string": "B", ":block/order": 1 }, { ":block/uid": "a", ":block/string": "A", ":block/order": 0 }] } : null) } };
  const pull = pullBlockFromApi(api);
  assert.deepEqual(pull("ok0000001").children.map((x) => x.uid), ["a", "b"]);
  assert.equal(pull("nothere"), null);
  assert.equal(pull(""), null);
});

const frames = [
  { id: "f1", type: "frame", name: "Intro" },
  { id: "f2", type: "frame", name: "Plan" },
  { id: "f3", type: "frame", name: "Plan" },
  { id: "f4", type: "frame", name: "" },
  { id: "f5", type: "frame", name: "Odd [[name]]" },
];

test("thumbnailValue uses the name only when it is safe and unique", () => {
  assert.equal(thumbnailValue(frames[0], frames), "Intro");
  assert.equal(thumbnailValue(frames[1], frames), "f2");
  assert.equal(thumbnailValue(frames[3], frames), "f4");
  assert.equal(thumbnailValue(frames[4], frames), "f5");
});

test("resolveThumbnail tries id, exact name, then name ignoring case", () => {
  assert.equal(resolveThumbnail("f1", frames).frame.id, "f1");
  assert.equal(resolveThumbnail("f1", frames).by, "id");
  assert.equal(resolveThumbnail("Intro", frames).by, "name");
  assert.equal(resolveThumbnail(" intro ", frames).frame.id, "f1");
  assert.equal(resolveThumbnail("Missing", frames), null);
  assert.equal(resolveThumbnail("", frames), null);
  assert.equal(resolveThumbnail("Intro", []), null);
  assert.equal(resolveThumbnail("Intro", null), null);
});

test("resolveThumbnail skips deleted frames", () => {
  assert.equal(resolveThumbnail("Intro", [{ id: "f1", name: "Intro", isDeleted: true }]), null);
});

test("a renamed frame is found again through the remembered id", () => {
  const now = [{ id: "f1", type: "frame", name: "Opening" }];
  const found = resolveThumbnail("Intro", now, { value: "Intro", id: "f1" });
  assert.equal(found.frame.id, "f1");
  assert.equal(found.renamed, true);
  assert.equal(found.by, "memory");
  assert.equal(resolveThumbnail("Intro", now, { value: "Other", id: "f1" }), null);
  assert.equal(resolveThumbnail("Intro", now, { value: "Intro", id: "gone" }), null);
});

test("renameAction follows the policy and reports nothing when nothing was renamed", () => {
  const now = [{ id: "f1", type: "frame", name: "Opening" }];
  const found = resolveThumbnail("Intro", now, { value: "Intro", id: "f1" });
  assert.deepEqual(renameAction(found, now, "always"), { policy: "always", value: "Opening", frame: now[0] });
  assert.equal(renameAction(found, now, "never").policy, "never");
  assert.equal(renameAction(found, now, "ask").policy, "ask");
  assert.equal(renameAction(found, now, "weird").policy, "always");
  assert.equal(renameAction(resolveThumbnail("Opening", now), now, "always"), null);
  assert.equal(renameAction(null, now, "always"), null);
});

test("rememberThumbnail stores only complete entries", () => {
  thumbMemory.clear();
  rememberThumbnail("u1", "Intro", "f1");
  rememberThumbnail("u2", "", "f1");
  rememberThumbnail("", "x", "f1");
  assert.deepEqual([...thumbMemory.keys()], ["u1"]);
  thumbMemory.clear();
});

test("frameCrop maps a frame to image percentages", () => {
  const crop = frameCrop({ bounds: [0, 0, 100, 100], frame: { x: 0, y: 0, width: 50, height: 50 }, pad: 0 });
  assert.deepEqual(crop, { aspect: 1, width: 200, left: 0, top: 0 });
  const mid = frameCrop({ bounds: [0, 0, 100, 100], frame: { x: 50, y: 50, width: 50, height: 50 }, pad: 0 });
  assert.equal(mid.left, -100);
  assert.equal(mid.top, -100);
  const padded = frameCrop({ bounds: [0, 0, 100, 100], frame: { x: 0, y: 0, width: 100, height: 100 }, pad: 10 });
  assert.ok(padded.width < 121 && padded.width > 119);
  assert.ok(padded.left < 0);
});

test("frameCrop returns null for bad input and never produces NaN", () => {
  assert.equal(frameCrop({}), null);
  assert.equal(frameCrop({ bounds: [0, 0, 10, 10], frame: { x: 0, y: 0, width: 0, height: 5 } }), null);
  assert.equal(frameCrop({ bounds: [0, 0, 10, 10], frame: { x: NaN, y: 0, width: 5, height: 5 } }), null);
  assert.equal(frameCrop({ bounds: [0, 0], frame: { x: 0, y: 0, width: 5, height: 5 } }), null);
  assert.equal(frameCrop({ bounds: [0, 0, 0, 0], frame: { x: 0, y: 0, width: 5, height: 5 }, pad: 0 }), null);
});

test("option keys cover the nine options", () => {
  assert.deepEqual(OPTION_KEYS, ["thumbnail", "mode", "format", "area", "background", "theme", "padding", "scale", "scene", "anchor"]);
});

test("drawingName still reads direct children and now reads meta children too", () => {
  assert.equal(drawingName([c("a", "Name:: Plan")]).value, "Plan");
  assert.equal(drawingName([c("a", "Other:: x")], [c("m", "Name:: Under meta")]).uid, "m");
  assert.equal(drawingName([c("a", "Name:: Direct")], [c("m", "Name:: Meta")]).value, "Direct");
  assert.equal(drawingName(null, null), null);
});

test("namePlan updates or deletes a Name block under roam/meta:: where it is, and creates direct", () => {
  const meta = [c("m", "Name:: Old")];
  assert.deepEqual(namePlan([], "New", meta), { action: "update", uid: "m", string: "Name:: New" });
  assert.deepEqual(namePlan([], "", meta), { action: "delete", uid: "m" });
  assert.deepEqual(namePlan([], "Old", meta), { action: "none" });
  assert.deepEqual(namePlan([], "Fresh"), { action: "create", string: "Name:: Fresh" });
});

test("W6 C4: readDrawingOptions with nested flags option blocks that have children", () => {
  const blocks = {
    drw000001: { children: [c("o1", "Drawing mode:: view"), c("meta00001", "roam/meta::")] },
    o1: { children: [c("note", "my note")] },
    meta00001: { children: [c("o2", "Export scale:: 2")] },
    o2: { children: [] },
  };
  const got = readDrawingOptions((uid) => blocks[uid] ?? null, "drw000001", { nested: true });
  assert.equal(got.found.mode[0].hasChildren, true);
  assert.equal(got.found.scale[0].hasChildren, false);
  assert.equal(readDrawingOptions((uid) => blocks[uid] ?? null, "drw000001").found.mode[0].hasChildren, false);
});

test("W6 C4: clearing an option that has nested blocks refuses and deletes nothing", () => {
  const state = { children: [{ ...c("d", "Drawing mode:: view"), hasChildren: true }], metaChildren: null, metaUid: null };
  const plan = planOption(state, "mode", null);
  assert.equal(plan.action, "refuse");
  assert.equal(plan.reason, "Drawing mode has blocks nested under it. Move them out first.");
  const many = planMany(state, { mode: null });
  assert.deepEqual(many.steps, []);
  assert.deepEqual(many.refused, [{ key: "mode", reason: plan.reason, nested: true }]);
});

test("W6 C4: clearing a childless block still deletes it and the emptied meta block; setting keeps the children", () => {
  const only = { children: [], metaChildren: [{ ...c("m", "Drawing mode:: zen"), hasChildren: false }], metaUid: "meta00001" };
  assert.deepEqual(planOption(only, "mode", null), { action: "delete", uids: ["m"], deleteMeta: "meta00001" });
  const nested = { children: [{ ...c("d", "Drawing mode:: view"), hasChildren: true }], metaChildren: null, metaUid: null };
  assert.deepEqual(planOption(nested, "mode", "zen"), { action: "update", uid: "d", string: "Drawing mode:: zen" });
});

test("W6 C7: namePlan clears every Name block without children and the emptied meta block", () => {
  assert.deepEqual(namePlan([], "", [c("m", "Name:: Draft")], "meta00001"), { action: "delete", uid: "m", deleteMeta: "meta00001" });
  assert.deepEqual(namePlan([c("a", "Name:: A")], "", [c("m", "Name:: B")], "meta00001"), { action: "delete", uid: "a", uids: ["a", "m"], deleteMeta: "meta00001" });
  assert.deepEqual(namePlan([c("a", "Name:: A")], "", [c("m", "Name:: B"), c("x", "Other:: 1")], "meta00001"), { action: "delete", uid: "a", uids: ["a", "m"] });
  assert.equal(namePlan([{ ...c("a", "Name:: A"), hasChildren: true }], "", null).action, "refuse");
});

test("reading and planning over 5,000 sibling blocks stays fast", () => {
  const kids = Array.from({ length: 5000 }, (_, i) => c(`k${i}`, i % 7 === 0 ? `Export padding:: ${i % 500}` : `note ${i}`));
  const best = Math.min(...[0, 1, 2].map(() => {
    const start = performance.now();
    readOptions(kids, kids);
    planMany({ children: kids, metaChildren: kids, metaUid: "m" }, { padding: 12, mode: "view", scale: null });
    return performance.now() - start;
  }));
  assert.ok(best < budget(50), `took ${best}ms`);
});
