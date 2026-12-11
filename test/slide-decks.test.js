import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  addToList, cleanName, deckFrames, formatDeck, frameChoices, moveInList, parseDeck, planDeck, readDecks, readDrawingDecks, removeFromList,
  stepCounts, stepsOf,
} from "../src/model/slide-decks.js";
import { notesText, planNotes } from "../src/model/slide-notes.js";
import { clearStepPatches, exitFrames, exitPatches, slideExtras, stepPatches } from "../src/model/slide-steps.js";
import { EXIT_EFFECTS, exitFxOf, exitStepOf, hiddenIds, idsForBuild, maxBuild, nextStep, visibleAt } from "../src/model/slides.js";
import { budget } from "./helpers-bench.js";

const frame = (id, x, order, extra = {}) => ({ ...baseElement(id, "frame", x, 0, 100, 60), name: id, customData: { plexus: { order } }, ...extra });
const rect = (id, frameId, extra = {}) => ({ ...baseElement(id, "rectangle", 10, 10, 20, 20), frameId, ...extra });
const apply = (els, result) => els.map((e) => (result.patches ?? result).get(e.id) ?? e);

test("deck names are cleaned for an attribute tail", () => {
  assert.equal(cleanName("  Team   talk \n"), "Team talk");
  assert.equal(cleanName("a|b::[[c]]"), "abc");
  assert.equal(cleanName("|||"), "");
  assert.equal(cleanName("x".repeat(200)).length, 60);
});

test("a deck is one flat attribute line and reads back the same", () => {
  const text = formatDeck({ name: "Short", aspect: "4:3", ids: ["a", "b", "a", "bad id"] });
  assert.equal(text, "Slide deck:: Short | 4:3 | a b");
  assert.deepEqual(parseDeck(text), { name: "Short", aspect: "4:3", ids: ["a", "b"] });
  assert.equal(formatDeck({ name: "!!!", ids: [] }), null);
  assert.equal(parseDeck("Something:: else"), null);
  assert.equal(parseDeck("Slide deck:: OnlyName"), null);
  assert.deepEqual(parseDeck("Slide deck:: Old | a b"), { name: "Old", aspect: "16:9", ids: ["a", "b"] });
  assert.equal(formatDeck({ name: "N", aspect: "bogus", ids: [] }), "Slide deck:: N | 16:9 |".trimEnd());
});

test("decks read from direct children first and then the roam/meta child; the first of a name wins", () => {
  const direct = [{ uid: "u1", string: "Slide deck:: One | 16:9 | a" }, { uid: "x", string: "plain" }];
  const meta = [{ uid: "u2", string: "Slide deck:: one | 16:9 | b" }, { uid: "u3", string: "Slide deck:: Two | 1:1 | c d" }];
  const decks = readDecks(direct, meta);
  assert.deepEqual(decks.map((d) => [d.uid, d.name, d.where]), [["u1", "One", "direct"], ["u3", "Two", "meta"]]);
  const pull = (uid) => ({ d0: { children: [{ uid: "m", string: "roam/meta::" }, ...direct] }, m: { children: meta } })[uid];
  const read = readDrawingDecks(pull, "d0");
  assert.equal(read.metaUid, "m");
  assert.equal(read.decks.length, 2);
});

test("planning a deck write: create inside roam/meta, create the container, update, refuse, delete", () => {
  const empty = { children: [], metaChildren: null, metaUid: null };
  const made = planDeck(empty, { name: "A", aspect: "16:9", ids: ["x"] });
  assert.equal(made.action, "create-meta");
  assert.equal(made.child, "Slide deck:: A | 16:9 | x");
  const withMeta = { children: [{ uid: "m", string: "roam/meta::" }], metaChildren: [{ uid: "u1", string: "Slide deck:: A | 16:9 | x" }], metaUid: "m" };
  assert.equal(planDeck(withMeta, { name: "B", ids: [] }).action, "create");
  assert.equal(planDeck(withMeta, { name: "A", aspect: "16:9", ids: ["x"] }).action, "none");
  const upd = planDeck(withMeta, { name: "A", aspect: "16:9", ids: ["x", "y"] });
  assert.deepEqual([upd.action, upd.uid], ["update", "u1"]);
  assert.equal(planDeck(withMeta, { name: "!!", ids: [] }).action, "refuse");
  const del = planDeck(withMeta, null, "A");
  assert.deepEqual(del, { action: "delete", uids: ["u1"], deleteMeta: "m" });
  assert.deepEqual(stepsOf(del), [{ action: "delete", uids: ["u1"] }, { action: "delete-meta", uid: "m" }]);
  assert.deepEqual(stepsOf({ action: "none" }), []);
  const two = { ...withMeta, metaChildren: [...withMeta.metaChildren, { uid: "u9", string: "other" }] };
  assert.equal(planDeck(two, null, "A").deleteMeta, undefined);
  const rename = planDeck({ ...withMeta, metaChildren: [{ uid: "u1", string: "Slide deck:: A | 16:9 | x" }, { uid: "u2", string: "Slide deck:: B | 16:9 | y" }] }, { name: "B", ids: [] }, "A");
  assert.equal(rename.action, "refuse");
});

test("a deck holds frames in its own order; missing ids are counted", () => {
  const els = [frame("a", 0, 1), frame("b", 200, 2), frame("c", 400, 3)];
  const { frames, missing } = deckFrames(els, { ids: ["c", "gone", "a"] });
  assert.deepEqual(frames.map((f) => f.id), ["c", "a"]);
  assert.equal(missing, 1);
  assert.deepEqual(deckFrames(els, null).frames.map((f) => f.id), ["a", "b", "c"]);
  assert.deepEqual(frameChoices(els, { ids: ["b"] }).map((f) => f.id), ["a", "c"]);
});

test("list helpers move, add and remove without changing their input", () => {
  const ids = ["a", "b", "c"];
  assert.deepEqual(moveInList(ids, "c", 0), ["c", "a", "b"]);
  assert.deepEqual(moveInList(ids, "a", 99), ["b", "c", "a"]);
  assert.equal(moveInList(ids, "a", 0), ids);
  assert.equal(moveInList(ids, "zz", 1), ids);
  assert.deepEqual(addToList(ids, "d"), ["a", "b", "c", "d"]);
  assert.deepEqual(addToList(ids, "d", 1), ["a", "d", "b", "c"]);
  assert.equal(addToList(ids, "a"), ids);
  assert.deepEqual(removeFromList(ids, "b"), ["a", "c"]);
  assert.equal(removeFromList(ids, "q"), ids);
  assert.deepEqual(ids, ["a", "b", "c"]);
});

test("speaker notes: lines in, steps out", () => {
  assert.deepEqual(notesText([{ uid: "1", string: "one" }, { uid: "2", string: "two" }]), { text: "one\ntwo", flat: true, count: 2 });
  assert.equal(notesText([{ uid: "1", string: "x", children: [{ uid: "9" }] }]).flat, false);
  const kids = [{ uid: "1", string: "one" }, { uid: "2", string: "two" }, { uid: "3", string: "three" }];
  assert.deepEqual(planNotes(kids, "one\nTWO\n\n  ").steps, [{ action: "update", uid: "2", string: "TWO" }, { action: "delete", uid: "3" }]);
  assert.deepEqual(planNotes([], "a\nb").steps, [{ action: "create", string: "a" }, { action: "create", string: "b" }]);
  assert.deepEqual(planNotes(kids, "one\ntwo\nthree").steps, []);
  assert.match(planNotes([{ uid: "1", string: "x", children: [{ uid: "9" }] }], "y").refused, /edited in the block/);
});

test("exit steps: a shape shows from its entrance until its exit step", () => {
  const els = [frame("f", 0, 1), rect("r", "f"), rect("s", "f")];
  const entered = apply(els, stepPatches(els, ["r"], { start: 1 }));
  const left = apply(entered, exitPatches(entered, ["r"], { start: 3, effect: "fade-out", duration: "slow" }));
  const r = left.find((e) => e.id === "r");
  assert.equal(exitStepOf(r), 3);
  assert.deepEqual(exitFxOf(r), { effect: "fade-out", ms: 480 });
  const byId = new Map(left.map((e) => [e.id, e]));
  assert.equal(visibleAt(r, byId, 0), false);
  assert.equal(visibleAt(r, byId, 2), true);
  assert.equal(visibleAt(r, byId, 3), false);
  assert.equal(maxBuild(left, left[0]), 3);
  assert.equal(nextStep(left, "f"), 4);
});

test("an exit never comes before the entrance plus one", () => {
  const els = [frame("f", 0, 1), rect("r", "f")];
  const entered = apply(els, stepPatches(els, ["r"], { start: 4 }));
  const left = apply(entered, exitPatches(entered, ["r"], { start: 2 }));
  assert.equal(exitStepOf(left.find((e) => e.id === "r")), 5);
  assert.equal(exitFxOf(left.find((e) => e.id === "r")), null);
  assert.ok(EXIT_EFFECTS.includes("disappear"));
});

test("clearing steps clears the exit too, and the slide list notes what leaves", () => {
  const els = [frame("f", 0, 1), rect("r", "f")];
  const entered = apply(els, stepPatches(els, ["r"], { start: 1 }));
  const left = apply(entered, exitPatches(entered, ["r"], { start: 2, effect: "slide-out-left" }));
  const slides = [{ frameId: "f", build: 2 }];
  const extras = slideExtras(left, slides);
  assert.equal(extras[0].exit?.effect, "slide-out-left");
  assert.ok(extras[0].exit.ms > 0);
  const none = slideExtras(entered, [{ frameId: "f", build: 1 }]);
  assert.equal(none[0].exit, undefined);
  const cleared = apply(left, clearStepPatches(left, ["r"]));
  const c = cleared.find((e) => e.id === "r");
  assert.equal(exitStepOf(c), null);
  assert.equal(idsForBuild(cleared, cleared[0], 0).includes("r"), true);
  assert.deepEqual([...hiddenIds(cleared, cleared[0], 0)], []);
});

test("exit frames: reduced motion has no tween", () => {
  assert.ok(Array.isArray(exitFrames("fade-out", false)) || typeof exitFrames("fade-out", false) === "object");
  const reduced = exitFrames("slide-out-left", true);
  assert.notDeepEqual(reduced, exitFrames("slide-out-left", false));
});

test("steps counts include exit steps and run quickly on 5,000 elements", () => {
  const frames = Array.from({ length: 50 }, (_, i) => frame(`f${i}`, i * 150, i + 1));
  const members = Array.from({ length: 5000 }, (_, i) => rect(`r${i}`, `f${i % 50}`, i % 10 === 0 ? { customData: { plexus: { step: 1, exitStep: 3 } } } : {}));
  const start = performance.now();
  const counts = stepCounts([...frames, ...members]);
  assert.equal(counts.get("f0"), 3);
  assert.equal(counts.get("f1"), undefined);
  assert.ok(performance.now() - start < budget(300));
});
