import assert from "node:assert/strict";
import test from "node:test";

import {
  CAPTURE_GAP, FRAME_H, FRAME_W, RELATION_CAP, blockState, captureFrame, capturePlan, captureSlot, captureTitle, cleanLine,
  cleanRelation, clockText, frameName, frameSig, frameState, isCaptureFrame, isLoneRef, leftMessage, newPageRow, onlyFrame,
  pushRelation, targetRows, withoutFrame,
} from "../src/model/capture-tools.js";
import { baseElement } from "../src/model/embeds.js";
import { pageItem } from "../src/model/page-search.js";
import { budget } from "./helpers-bench.js";

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
let n = 0;
const newId = () => `id${++n}`;

test("clockText is 24-hour HH:MM and empty for a bad date", () => {
  assert.equal(clockText(new Date(2026, 11, 10, 7, 5)), "07:05");
  assert.equal(clockText(new Date(2026, 11, 10, 18, 40)), "18:40");
  assert.equal(clockText(new Date("nope")), "");
  assert.equal(clockText(null), "");
});

test("cleanLine and cleanRelation make one plain line", () => {
  assert.equal(cleanLine("  a\n b\t c  "), "a b c");
  assert.equal(cleanLine("x".repeat(300)).length, 200);
  assert.equal(cleanLine(null), "");
  assert.equal(cleanRelation("Type:: meeting"), "Type meeting");
  assert.equal(cleanRelation(" idea "), "idea");
});

test("isLoneRef spots a block that is one ref and captureTitle keeps titles prose", () => {
  for (const t of ["[[Bob]]", "#idea", "#[[Big idea]]", "((abcdefghi))"]) assert.equal(isLoneRef(t), true, t);
  for (const t of ["Met [[Bob]]", "idea", "[[a]] [[b]]", ""]) assert.equal(isLoneRef(t), false, t);
  assert.equal(captureTitle("", "09:00"), "Note");
  assert.equal(captureTitle("  Plan  "), "Plan");
  assert.equal(captureTitle("[[Bob]]", "09:00"), "[[Bob]] 09:00");
  assert.equal(captureTitle("[[Bob]]"), "[[Bob]] note");
  assert.equal(frameName("Call", "14:02"), "Call 14:02");
  assert.equal(frameName("", "14:02"), "Note 14:02");
});

test("pushRelation puts the newest first, drops repeats and keeps at most eight", () => {
  assert.deepEqual(pushRelation(["idea", "meeting"], "Meeting"), ["Meeting", "idea"]);
  assert.deepEqual(pushRelation([], ""), []);
  const many = Array.from({ length: 12 }, (_, i) => `r${i}`);
  const out = pushRelation(many, "new");
  assert.equal(out.length, RELATION_CAP);
  assert.equal(out[0], "new");
  const input = ["a", "b"];
  pushRelation(input, "c");
  assert.deepEqual(input, ["a", "b"]);
});

test("newPageRow makes a create row and refuses roam/ pages and blanks", () => {
  const row = newPageRow(" Project X ");
  assert.equal(row.title, "Project X");
  assert.equal(row.create, true);
  assert.equal(row.name, 'New page "Project X"');
  assert.equal(newPageRow(""), null);
  assert.equal(newPageRow("roam/js"), null);
});

test("targetRows: empty query offers the last target, today, then recent pages, without repeats", () => {
  const last = pageItem({ uid: "pbob00001", title: "Bob" });
  const recent = [pageItem({ uid: "pbob00001", title: "Bob" }), pageItem({ uid: "palpha001", title: "Alpha" })];
  const rows = targetRows({ last, today: { title: "December 10th, 2026", uid: "12-10-2026" }, recent });
  assert.deepEqual(rows.map((r) => r.title), ["Bob", "December 10th, 2026", "Alpha"]);
  assert.equal(rows[1].daily, true);
  assert.deepEqual(targetRows({}), []);
});

test("targetRows: a date word gives the daily page row first and no new-page row", () => {
  const rows = targetRows({ query: "tomorrow", date: { title: "December 11th, 2026", uid: "12-11-2026" }, found: [pageItem({ uid: "ptom00001", title: "Tomorrow plan" })] });
  assert.deepEqual(rows.map((r) => r.title), ["December 11th, 2026", "Tomorrow plan"]);
  assert.ok(rows.every((r) => !r.create));
});

test("targetRows: a typed title adds New page unless a row has exactly that title; cap holds", () => {
  const found = [pageItem({ uid: "pgard0001", title: "Garden plan" })];
  const rows = targetRows({ query: "Garden", found });
  assert.deepEqual(rows.map((r) => r.title), ["Garden plan", "Garden"]);
  assert.equal(rows[1].create, true);
  const exact = targetRows({ query: "garden plan", found });
  assert.equal(exact.length, 1);
  const lots = Array.from({ length: 20 }, (_, i) => pageItem({ uid: `p${String(i).padStart(8, "0")}`, title: `P${i}` }));
  const capped = targetRows({ query: "zzz", found: lots, cap: 8 });
  assert.equal(capped.length, 8);
  assert.equal(capped[7].create, true);
  const last = pageItem({ uid: "pbob00001", title: "Bob Smith" });
  assert.equal(targetRows({ query: "bob", last })[0].title, "Bob Smith");
});

test("captureSlot: empty canvas at the origin, else right of everything, top aligned", () => {
  assert.deepEqual(captureSlot([]), { x: 0, y: 0 });
  assert.deepEqual(captureSlot(null), { x: 0, y: 0 });
  const els = [rect("a", 0, 50, 100, 100), rect("b", 300, -20, 50, 50), rect("gone", 5000, 0, 10, 10, { isDeleted: true })];
  assert.deepEqual(captureSlot(els), { x: 350 + CAPTURE_GAP, y: -20 });
});

test("captureSlot: below the lowest earlier capture frame when free, else to the right", () => {
  const cap = { ...captureFrame({ title: "A", time: "09:00", at: { x: 1000, y: 0 }, newId }) };
  const els = [rect("a", 0, 0, 100, 100), cap];
  assert.deepEqual(captureSlot(els), { x: 1000, y: FRAME_H + CAPTURE_GAP });
  const blocker = rect("blk", 1000, FRAME_H + CAPTURE_GAP + 10, 50, 50);
  assert.deepEqual(captureSlot([...els, blocker]), { x: 1000 + FRAME_W + CAPTURE_GAP, y: 0 });
});

test("captureSlot handles a rotated element and stays finite with bad numbers", () => {
  const rot = rect("r", 0, 0, 100, 10, { angle: Math.PI / 2 });
  const slot = captureSlot([rot]);
  assert.ok(Number.isFinite(slot.x) && Number.isFinite(slot.y));
  assert.equal(slot.x, 55 + CAPTURE_GAP);
  const bad = captureSlot([rect("n", NaN, NaN, NaN, NaN)]);
  assert.ok(Number.isFinite(bad.x) && Number.isFinite(bad.y));
});

test("captureSlot runs on 5,000 elements in well under 50 ms", () => {
  const els = Array.from({ length: 5000 }, (_, i) => rect(`e${i}`, (i % 100) * 20, Math.floor(i / 100) * 20, 10, 10));
  els.push(captureFrame({ title: "c", time: "1", at: { x: 2100, y: 0 }, newId }));
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    captureSlot(els);
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});

test("captureFrame builds a named frame with capture data and finite numbers", () => {
  const f = captureFrame({ title: "Call with Bob", time: "14:02", at: { x: 10, y: 20 }, relation: "meeting", newId });
  assert.equal(f.type, "frame");
  assert.equal(f.name, "Call with Bob 14:02");
  assert.deepEqual([f.x, f.y, f.width, f.height], [10, 20, FRAME_W, FRAME_H]);
  assert.deepEqual(f.customData.plexus.capture, { time: "14:02", relation: "meeting" });
  assert.equal(isCaptureFrame(f), true);
  assert.equal(isCaptureFrame({ ...f, isDeleted: true }), false);
  const odd = captureFrame({ title: "x", time: "1", at: { x: NaN }, newId });
  assert.deepEqual([odd.x, odd.y], [0, 0]);
  assert.equal(captureFrame({ title: "x" }), null);
});

test("capturePlan: visual writes attributes under the region block and a prose daily line", () => {
  const plan = capturePlan({ kind: "visual", title: "Call", relation: "meeting", targetTitle: "Bob", todayTitle: "December 10th, 2026", time: "14:02" });
  assert.equal(plan.title, "Call");
  assert.deepEqual(plan.capturedChildren, ["Relation:: meeting", "Captured:: [[December 10th, 2026]]"]);
  assert.deepEqual(plan.daily("regionuid"), { string: "Call ((regionuid))", children: ["Relation:: meeting", "Page:: [[Bob]]"] });
  const bare = capturePlan({ kind: "visual", title: "", relation: "", targetTitle: "Bob", todayTitle: "T", time: "1" });
  assert.deepEqual(bare.capturedChildren, ["Captured:: [[T]]"]);
  assert.equal(bare.daily("u").string, "Note ((u))");
});

test("capturePlan: outline is a titled block with Relation and Captured; the daily line is time plus ref and Page", () => {
  const plan = capturePlan({ kind: "outline", title: "#idea", relation: "idea", targetTitle: "Project X", todayTitle: "D", time: "09:30" });
  assert.equal(plan.title, "#idea 09:30");
  assert.deepEqual(plan.capturedChildren, ["Relation:: idea", "Captured:: [[D]]"]);
  assert.deepEqual(plan.daily("blockuid1"), { string: "09:30 ((blockuid1))", children: ["Page:: [[Project X]]"] });
  for (const line of [plan.title, plan.daily("blockuid1").string]) assert.equal(isLoneRef(line), false);
});

test("blockState compares the string and child strings", () => {
  const expect = { string: "A", children: ["x", "y"] };
  assert.equal(blockState(null, expect), "gone");
  assert.equal(blockState({ string: "A", children: [{ string: "x" }, { string: "y" }] }, expect), "same");
  assert.equal(blockState({ string: "A!", children: [{ string: "x" }, { string: "y" }] }, expect), "changed");
  assert.equal(blockState({ string: "A", children: [{ string: "x" }] }, expect), "changed");
  assert.equal(blockState({ string: "A", children: [{ string: "x" }, { string: "y" }, { string: "z" }] }, expect), "changed");
  assert.equal(blockState({ string: "A" }, { string: "A" }), "same");
});

test("frameState: gone, same, moved, renamed, or holding something", () => {
  const f = captureFrame({ title: "t", time: "1", newId });
  const sig = frameSig(f);
  assert.equal(frameState([], f.id, sig), "gone");
  assert.equal(frameState([{ ...f, isDeleted: true }], f.id, sig), "gone");
  assert.equal(frameState([f, { ...f, version: 9, id: "other" }], f.id, sig), "same");
  assert.equal(frameState([{ ...f, x: 5 }], f.id, sig), "changed");
  assert.equal(frameState([{ ...f, name: "renamed" }], f.id, sig), "changed");
  assert.equal(frameState([f, rect("in", 1, 1, 2, 2, { frameId: f.id })], f.id, sig), "changed");
  assert.equal(frameState([f, rect("in", 1, 1, 2, 2, { frameId: f.id, isDeleted: true })], f.id, sig), "same");
  assert.equal(frameState([{ ...f, x: 5 }], f.id), "same");
});

test("onlyFrame and withoutFrame", () => {
  const f = captureFrame({ title: "t", time: "1", newId });
  assert.equal(onlyFrame([f], f.id), true);
  assert.equal(onlyFrame([], f.id), true);
  assert.equal(onlyFrame([f, rect("gone", 0, 0, 1, 1, { isDeleted: true })], f.id), true);
  assert.equal(onlyFrame([f, rect("x", 0, 0, 1, 1)], f.id), false);
  const before = [f, rect("x", 0, 0, 1, 1)];
  const after = withoutFrame(before, f.id);
  assert.equal(after[0].isDeleted, true);
  assert.equal(after[0].version, f.version + 1);
  assert.equal(before[0].isDeleted, false);
  assert.equal(after[1], before[1]);
  assert.deepEqual(withoutFrame(null, "x"), []);
});

test("leftMessage lists what undo left", () => {
  assert.equal(leftMessage([]), "");
  assert.equal(leftMessage(["the frame"]), "Left the frame (edited since)");
  assert.equal(leftMessage(["the daily line", "the frame"]), "Left the daily line and the frame (edited since)");
  assert.equal(leftMessage(["a", "b", "c"]), "Left a, b and c (edited since)");
});
