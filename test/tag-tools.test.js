import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { setCustom } from "../src/model/layer-tools.js";
import {
  allTags, findMatches, formatTags, hasAnyTags, hasTagData, idsWithTag, isTagLinkString, noteOf, pageOfTag, parseTags, planClearTags,
  planTagging, sharedTagData, tagLinkString, tagPages, tagsOf, taggable,
} from "../src/model/tag-tools.js";
import { budget } from "./helpers-bench.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });
const tagged = (id, tags, note, type = "rectangle") => setCustom(el(id, type), { tags, note });

test("pageOfTag: page-style tags name pages, plain words do not", () => {
  assert.equal(pageOfTag("[[Project Apollo]]"), "Project Apollo");
  assert.equal(pageOfTag("#[[Project Apollo]]"), "Project Apollo");
  assert.equal(pageOfTag("#urgent"), "urgent");
  assert.equal(pageOfTag("urgent"), null);
  assert.equal(pageOfTag("#two words"), null);
  assert.equal(pageOfTag(""), null);
  assert.equal(pageOfTag(null), null);
});

test("parseTags: commas, brackets with spaces, duplicates and caps", () => {
  assert.deepEqual(parseTags("a, b; c\nd"), ["a", "b", "c", "d"]);
  assert.deepEqual(parseTags("[[Big Page]], #[[Other One]], plain"), ["[[Big Page]]", "#[[Other One]]", "plain"]);
  assert.deepEqual(parseTags("x, X, x"), ["x"]);
  assert.deepEqual(parseTags("  ,, "), []);
  assert.deepEqual(parseTags("before [[Mid Page]] after"), ["before", "[[Mid Page]]", "after"]);
  assert.equal(parseTags("y".repeat(200))[0].length, 80);
  assert.equal(parseTags(Array.from({ length: 100 }, (_, i) => `t${i}`).join(",")).length, 40);
  assert.equal(formatTags(["a", "b"]), "a, b");
});

test("tagsOf and noteOf read customData and survive junk", () => {
  assert.deepEqual(tagsOf(tagged("a", ["x", "y"])), ["x", "y"]);
  assert.deepEqual(tagsOf(el("a", "rectangle")), []);
  assert.deepEqual(tagsOf({ customData: { plexus: { tags: "nope" } } }), []);
  assert.equal(noteOf(tagged("a", [], "hi")), "hi");
  assert.equal(hasTagData(el("a", "rectangle")), false);
  assert.equal(hasTagData(tagged("a", [], "  ")), false);
  assert.equal(hasTagData(tagged("a", ["x"])), true);
});

test("planTagging adds new tags to every shape and keeps shape-specific ones", () => {
  const a = tagged("a", ["shared", "onlya"]);
  const b = tagged("b", ["shared"]);
  const shown = sharedTagData([a, b]);
  assert.deepEqual(shown.tags, ["shared"]);
  const changed = planTagging([a, b], ["shared", "new"], "", shown);
  assert.deepEqual(tagsOf(changed.get("a")), ["shared", "onlya", "new"]);
  assert.deepEqual(tagsOf(changed.get("b")), ["shared", "new"]);
  assert.ok(changed.get("a").version > a.version);
});

test("planTagging removes a shared tag that is no longer typed, and writes the note only when it changed", () => {
  const a = tagged("a", ["gone", "stay"], "old");
  const b = tagged("b", ["gone", "stay"], "old");
  const shown = sharedTagData([a, b]);
  const changed = planTagging([a, b], ["stay"], "old", shown);
  assert.deepEqual(tagsOf(changed.get("a")), ["stay"]);
  assert.equal(noteOf(changed.get("a")), "old");
  const noteOnly = planTagging([a, b], ["gone", "stay"], "fresh", shown);
  assert.equal(noteOf(noteOnly.get("a")), "fresh");
  assert.deepEqual(tagsOf(noteOnly.get("a")), ["gone", "stay"]);
  const cleared = planTagging([a, b], ["gone", "stay"], "", shown);
  assert.equal(noteOf(cleared.get("a")), "");
  assert.equal(planTagging([a, b], ["gone", "stay"], "old", shown).size, 0);
});

test("planTagging leaves no empty customData behind and does not mutate", () => {
  const a = Object.freeze(tagged("a", ["x"]));
  const changed = planTagging([a], [], "", { tags: ["x"], note: "" });
  assert.equal(changed.get("a").customData, undefined);
  assert.deepEqual(tagsOf(a), ["x"]);
});

test("planClearTags removes tags and notes and nothing else of customData.plexus", () => {
  const a = setCustom(tagged("a", ["x"], "n"), { name: "Named" });
  const changed = planClearTags([a, el("b", "rectangle")]);
  assert.equal(changed.size, 1);
  assert.equal(changed.get("a").customData.plexus.name, "Named");
  assert.equal(hasTagData(changed.get("a")), false);
});

test("taggable skips locked, deleted and bound labels", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle", { locked: true }), el("c", "rectangle", { isDeleted: true }), el("t", "text", { containerId: "a" })];
  assert.deepEqual(taggable(els, ["a", "b", "c", "t"]).map((e) => e.id), ["a"]);
});

test("allTags counts case-insensitively, idsWithTag selects", () => {
  const els = [tagged("a", ["Idea", "x"]), tagged("b", ["idea"]), tagged("c", [], "note only"), el("d", "rectangle")];
  const tags = allTags(els);
  assert.deepEqual(tags.map((t) => [t.tag.toLowerCase(), t.count]), [["idea", 2], ["x", 1]]);
  assert.deepEqual(idsWithTag(els, "IDEA"), ["a", "b"]);
  assert.deepEqual(idsWithTag(els), ["a", "b"]);
  assert.deepEqual(idsWithTag(els, "none"), []);
  assert.equal(hasAnyTags(els), true);
  assert.equal(hasAnyTags([el("d", "rectangle")]), false);
});

test("tagPages lists page names once, sorted, from page-style tags only", () => {
  const els = [tagged("a", ["#beta", "[[Alpha Page]]", "plain"]), tagged("b", ["#[[alpha page]]", "#Gamma"])];
  assert.deepEqual(tagPages(els), ["Alpha Page", "beta", "Gamma"]);
  assert.deepEqual(tagPages([el("a", "rectangle")]), []);
});

test("findMatches: text, tags and notes with kinds, one row per shape", () => {
  const box = tagged("c", ["#Idea"], "remember the pump", "rectangle");
  const text = el("t", "text", { containerId: "c", text: "Pump room", originalText: "Pump room" });
  const free = el("f", "text", { text: "an idea for later", originalText: "an idea for later" });
  const other = tagged("o", ["unrelated"]);
  const els = [box, text, free, other];
  const pump = findMatches(els, "pump");
  assert.equal(pump.length, 1);
  assert.equal(pump[0].id, "c");
  assert.deepEqual(pump[0].kinds.sort(), ["note", "text"]);
  const idea = findMatches(els, "idea");
  assert.deepEqual(idea.map((r) => r.id).sort(), ["c", "f"]);
  const tagRow = idea.find((r) => r.id === "c");
  assert.ok(tagRow.kinds.includes("tag"));
  assert.equal(tagRow.tag, "#Idea");
  assert.deepEqual(findMatches(els, "   "), []);
  assert.deepEqual(findMatches(els, "zzz"), []);
  assert.equal(findMatches(els, "a", { limit: 1 }).length, 1);
});

test("findMatches matches the page of a bracket tag without the brackets", () => {
  const a = tagged("a", ["[[Pump Station]]"]);
  assert.equal(findMatches([a], "pump st").length, 1);
  assert.equal(findMatches([a], "[[pump").length, 1);
});

test("findMatches skips deleted shapes and is fast on 5,000 shapes", () => {
  const els = Array.from({ length: 5000 }, (_, i) => (i % 50 === 0 ? tagged(`e${i}`, [`tag${i}`], `note ${i}`) : el(`e${i}`, "text", { text: `word ${i}`, originalText: `word ${i}` })));
  els.push(tagged("dead", ["tag0"], "", "rectangle"));
  els[els.length - 1] = { ...els[els.length - 1], isDeleted: true };
  assert.equal(findMatches(els, "tag0").every((r) => r.id !== "dead"), true);
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) { const t = performance.now(); findMatches(els, "word 49"); best = Math.min(best, performance.now() - t); }
  assert.ok(best < budget(50), `best of 3 was ${best.toFixed(1)} ms`);
});

test("tagLinkString writes an attribute block with one ref per page", () => {
  assert.equal(tagLinkString([]), null);
  assert.equal(tagLinkString(["A", "B C"]), "Plexus tags:: [[A]] [[B C]]");
  assert.equal(isTagLinkString("Plexus tags:: [[A]]"), true);
  assert.equal(isTagLinkString("Something else"), false);
});
