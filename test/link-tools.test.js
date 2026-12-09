import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  canCarry, carriersByLink, classifyLink, firstReference, linkPatches, listRows, normaliseBlock, normalisePage, normaliseUrl,
  readableTargets, referenceLines, referenceOf, revealPatch, targetsOf, textOfShape,
} from "../src/model/link-tools.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 40, 20), text: t, originalText: t, ...extra });
const arrow = (id) => ({ ...baseElement(id, "arrow", 0, 0, 10, 10) });

test("canCarry accepts shapes and free text, not arrows, bound text or deleted shapes", () => {
  assert.equal(canCarry(rect("a")), true);
  assert.equal(canCarry(text("t", "hi")), true);
  assert.equal(canCarry(text("t", "hi", { containerId: "a" })), false);
  assert.equal(canCarry(arrow("x")), false);
  assert.equal(canCarry(rect("d", 0, 0, { isDeleted: true })), false);
  assert.equal(canCarry(baseElement("f", "frame", 0, 0, 10, 10)), true);
  assert.equal(canCarry(null), false);
});

test("targetsOf maps bound text to its container, skips arrows and counts locked shapes", () => {
  const els = [rect("a"), text("ta", "x", { containerId: "a" }), rect("b", 0, 0, { locked: true }), arrow("r"), text("free", "y")];
  const before = JSON.stringify(els);
  const { targets, locked } = targetsOf(els, els);
  assert.deepEqual(targets.map((e) => e.id), ["a", "free"]);
  assert.equal(locked, 1);
  assert.equal(JSON.stringify(els), before);
  assert.deepEqual(targetsOf(els, []), { targets: [], locked: 0 });
  assert.deepEqual(readableTargets(els, els).map((e) => e.id), ["a", "b", "free"]);
});

test("normalisePage handles brackets, blanks and spaces", () => {
  assert.deepEqual(normalisePage("[[ My  page ]]"), { title: "My page", link: "[[My page]]" });
  assert.deepEqual(normalisePage("Plain"), { title: "Plain", link: "[[Plain]]" });
  assert.equal(normalisePage("   "), null);
  assert.equal(normalisePage("a [b] c"), null);
  assert.equal(normalisePage(null), null);
});

test("normaliseBlock takes ((uid)) or a bare uid of 9 to 10 characters", () => {
  assert.deepEqual(normaliseBlock("((abcDEF123))"), { uid: "abcDEF123", link: "((abcDEF123))" });
  assert.deepEqual(normaliseBlock(" abc-DEF_12 "), { uid: "abc-DEF_12", link: "((abc-DEF_12))" });
  assert.equal(normaliseBlock("short"), null);
  assert.equal(normaliseBlock("((abc))"), null);
  assert.equal(normaliseBlock("abc def 123"), null);
  assert.equal(normaliseBlock(""), null);
});

test("normaliseUrl keeps http and https only", () => {
  assert.equal(normaliseUrl("https://example.com/a?b=1").link, "https://example.com/a?b=1");
  assert.equal(normaliseUrl("http://example.com").url, "http://example.com/");
  assert.equal(normaliseUrl("javascript:alert(1)"), null);
  assert.equal(normaliseUrl("ftp://example.com"), null);
  assert.equal(normaliseUrl("example.com"), null);
  assert.equal(normaliseUrl("https://a b.com"), null);
  assert.equal(normaliseUrl(""), null);
});

test("classifyLink reads pages, blocks, urls and other text", () => {
  assert.deepEqual(classifyLink("[[Page]]"), { kind: "page", title: "Page", ref: "[[Page]]" });
  assert.deepEqual(classifyLink("((abcDEF123))"), { kind: "block", uid: "abcDEF123", ref: "((abcDEF123))" });
  assert.equal(classifyLink("https://x.org").kind, "url");
  assert.equal(classifyLink("mailto:a@b.c").kind, "other");
  assert.equal(classifyLink(""), null);
  assert.equal(classifyLink(undefined), null);
});

test("referenceOf prefers the link, then the embed card or a text that is one ref", () => {
  const embed = rect("e", 0, 0, { customData: { plexus: { embed: "[[Card page]]" } } });
  assert.equal(referenceOf([embed], embed).ref, "[[Card page]]");
  const linked = rect("a", 0, 0, { link: "[[L]]" });
  assert.equal(referenceOf([linked], linked).ref, "[[L]]");
  const box = rect("b");
  const label = text("tb", "((abcDEF123))", { containerId: "b" });
  assert.equal(referenceOf([box, label], box).ref, "((abcDEF123))");
  assert.equal(referenceOf([rect("n")], rect("n")), null);
  assert.equal(firstReference([embed], [rect("n"), embed]).el.id, "e");
  assert.equal(firstReference([], []), null);
  assert.deepEqual(referenceLines([], [rect("a", 0, 0, { link: "[[L]]" }), rect("b", 0, 0, { link: "[[L]]" }), rect("c", 0, 0, { link: "https://x.org" })]), ["[[L]]", "https://x.org"]);
});

test("linkPatches sets and clears links, skips locked and unchanged, never mutates", () => {
  const els = [rect("a"), rect("b", 0, 0, { locked: true }), rect("c", 0, 0, { link: "[[Old]]" }), arrow("r")];
  const before = JSON.stringify(els);
  const set = linkPatches(els, ["a", "b", "c", "r"], "[[New]]");
  assert.deepEqual([...set.keys()], ["a", "c"]);
  assert.equal(set.get("a").link, "[[New]]");
  assert.equal(set.get("a").version, els[0].version + 1);
  const cleared = linkPatches(els, ["a", "c"], null);
  assert.deepEqual([...cleared.keys()], ["c"]);
  assert.equal(cleared.get("c").link, null);
  assert.equal(linkPatches(els, ["c"], "[[Old]]").size, 0);
  assert.equal(JSON.stringify(els), before);
  assert.equal(linkPatches(null, ["a"], "x").size, 0);
});

test("carriersByLink splits linked and unlinked, frames never unlinked, locked and bound text left out", () => {
  const els = [
    rect("a", 0, 0, { link: "[[P]]" }), rect("b"), baseElement("f", "frame", 0, 0, 10, 10), rect("l", 0, 0, { locked: true }),
    text("t", "x", { containerId: "b" }), arrow("r"), { ...baseElement("g", "frame", 0, 0, 10, 10), link: "https://x.org" },
  ];
  assert.deepEqual(carriersByLink(els, true).map((e) => e.id), ["a", "g"]);
  assert.deepEqual(carriersByLink(els, false).map((e) => e.id), ["b"]);
  assert.deepEqual(carriersByLink([], true), []);
});

test("listRows lists linked shapes top to bottom with their text", () => {
  const els = [
    rect("low", 0, 300, { link: "https://x.org" }), rect("top", 50, 0, { link: "[[Page]]" }), text("tt", "Hello there", { containerId: "top" }),
    rect("plain", 0, 0), rect("lock", 0, 0, { link: "[[Z]]", locked: true }),
  ];
  const rows = listRows(els);
  assert.deepEqual(rows.map((r) => r.id), ["top", "low"]);
  assert.equal(rows[0].label, "[[Page]] · Hello there");
  assert.equal(rows[1].label, "https://x.org");
  assert.deepEqual(listRows(null), []);
  assert.equal(textOfShape(els, rect("none")), "");
});

test("revealPatch frames a shape, never zooms in past the current zoom, and is finite", () => {
  const state = { width: 1000, height: 800, scrollX: 0, scrollY: 0, zoom: { value: 1 } };
  const small = rect("s", 5000, 5000);
  const p = revealPatch(small, state);
  assert.equal(p.zoom.value, 1);
  assert.equal(p.scrollX, 1000 / 2 - (5000 + 50));
  assert.equal(p.scrollY, 800 / 2 - (5000 + 25));
  const huge = { ...rect("h"), width: 100000, height: 100000 };
  const q = revealPatch(huge, state);
  assert.ok(q.zoom.value < 1);
  for (const v of [q.zoom.value, q.scrollX, q.scrollY]) assert.ok(Number.isFinite(v));
  assert.equal(revealPatch(small, { width: 0, height: 0 }), null);
  const zero = { ...rect("z"), width: 0, height: 0 };
  assert.ok(revealPatch(zero, state));
});
