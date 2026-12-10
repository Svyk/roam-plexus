import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  RAW_KEY, bracketPatches, hideLinks, hideText, isHidden, rawLines, rawText, toHidden, toShown, wrappedToRaw,
} from "../src/model/raw-text.js";
import { displayText, linkRef, markedElements } from "../src/model/link-marks.js";
import { elementTokens, hitToken } from "../src/view/text-links.js";
import { shownSvg } from "../src/model/svg-brackets.js";
import { fullText, linksOfShape } from "../src/model/link-copy.js";
import { summarizeElement } from "../src/model/agent-ops.js";
import { budget } from "./helpers-bench.js";

const measure = (s, f) => String(s).length * f * 0.5;
const text = (id, body, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 100, 25), text: body, originalText: body, fontSize: 20, lineHeight: 1.25, ...extra });
const hidden = (el) => ({ ...el, ...toHidden(el, { measure }) });

test("hideLinks drops the brackets of page references and maps every index back", () => {
  const { text: t, toRaw } = hideLinks("see [[A]] and #[[Two words]]");
  assert.equal(t, "see A and #Two words");
  assert.equal(toRaw.length, t.length + 1);
  assert.equal(toRaw[4], 4, "the first letter of A maps to the opening brackets");
  assert.equal(toRaw[5], 9, "the letter after A maps after the closing brackets");
  assert.equal(toRaw[10], 14, "# maps to the start of the tag");
  assert.equal(toRaw[11], 17);
  assert.equal(toRaw[t.length], "see [[A]] and #[[Two words]]".length);
  assert.equal(hideText(""), "");
  assert.equal(hideText(null), "");
  assert.equal(hideText("plain words"), "plain words");
  assert.equal(displayText("see [[A]]", { brackets: "hide" }), "see A", "displayText goes through the same rule");
});

const ROUND = [
  ["[[A]]", "A"],
  ["#[[Two words]]", "#Two words"],
  ["[[A]] and [[B]]", "A and B"],
  ["[[a [[b]]]]", "a [[b]]"],
];

test("hide and show round trip the words as written", () => {
  for (const [raw, shown] of ROUND) {
    const el = text("t", raw);
    const h = hidden(el);
    assert.equal(h.text, shown, raw);
    assert.equal(h.originalText, shown, raw);
    assert.equal(h.customData[RAW_KEY], raw, raw);
    assert.equal(rawText(h), raw, raw);
    assert.equal(isHidden(h), true, raw);
    assert.equal(toHidden(h, { measure }), null, `${raw} is already hidden`);
    const back = { ...h, ...toShown(h, { measure }) };
    assert.equal(back.text, raw, raw);
    assert.equal(back.originalText, raw, raw);
    assert.equal(Object.hasOwn(back.customData ?? {}, RAW_KEY), false, raw);
    assert.equal(el.text, raw, "the input is not mutated");
  }
});

test("aliased links, block references, web addresses and plain text get no patch", () => {
  for (const raw of ["[x]([[A]])", "see ((abcdefghi))", "https://example.com/[[a]]", "no links", "#tag only", ""]) {
    const el = text("t", raw);
    assert.equal(toHidden(el, { measure }), null, raw);
    assert.equal(toShown(el, { measure }), null, raw);
    assert.equal(rawText(el), raw, raw);
  }
  assert.equal(toHidden(null, { measure }), null);
  assert.equal(toHidden({ type: "rectangle" }, { measure }), null);
});

test("hidden free text keeps the edge its alignment points at and all numbers stay finite", () => {
  const left = hidden(text("l", "see [[Plan]]", { x: 10, y: 5, width: 120 }));
  assert.equal(left.x, 10);
  assert.equal(left.y, 5);
  assert.equal(left.width, Math.ceil(measure("see Plan", 20)));
  const centre = hidden(text("c", "see [[Plan]]", { x: 0, width: 120, textAlign: "center" }));
  assert.equal(centre.x + centre.width / 2, 60);
  const right = hidden(text("r", "see [[Plan]]", { x: 0, width: 120, textAlign: "right" }));
  assert.equal(right.x + right.width, 120);
  for (const el of [left, centre, right]) for (const k of ["x", "y", "width", "height"]) assert.ok(Number.isFinite(el[k]), k);
});

test("a stale raw text counts for nothing: a rewrite of the shown text wins", () => {
  const h = hidden(text("t", "see [[A]]"));
  const rewritten = { ...h, text: "something else", originalText: "something else" };
  assert.equal(rawText(rewritten), "something else");
  assert.equal(isHidden(rewritten), false);
  const patch = toHidden(rewritten, { measure });
  assert.deepEqual(Object.keys(patch), ["customData"], "only the stale field goes");
  assert.equal(Object.hasOwn(patch.customData ?? {}, RAW_KEY), false);
  const typed = { ...h, text: "see [[A]] and [[B]]", originalText: "see [[A]] and [[B]]" };
  const again = { ...typed, ...toHidden(typed, { measure }) };
  assert.equal(again.text, "see A and B");
  assert.equal(again.customData[RAW_KEY], "see [[A]] and [[B]]");
  assert.deepEqual(toShown(rewritten, { measure }), { customData: undefined });
});

test("other customData survives hide and show", () => {
  const el = text("t", "[[A]]", { customData: { plexus: { embed: "x" } } });
  const h = hidden(el);
  assert.deepEqual(h.customData.plexus, { embed: "x" });
  const back = { ...h, ...toShown(h, { measure }) };
  assert.deepEqual(back.customData, { plexus: { embed: "x" } });
});

test("wrapped container text re-wraps through the text pack helper and maps back to the raw words", () => {
  const box = { ...baseElement("box", "rectangle", 0, 0, 130, 120), boundElements: [{ id: "t", type: "text" }] };
  const raw = "see [[Two words]] here now";
  const el = text("t", "see [[Two\nwords]] here\nnow", { originalText: raw, containerId: "box" });
  const patches = bracketPatches([box, el], "hide", { measure });
  const h = patches.get("t");
  assert.ok(h);
  assert.equal(h.originalText, "see Two words here now");
  assert.ok(h.text.includes("\n"), "the display text is wrapped to the box");
  for (const line of h.text.split("\n")) assert.ok(measure(line, 20) <= 120, line);
  assert.equal(h.customData[RAW_KEY], raw);
  assert.ok(h.version > el.version);
  assert.ok(Number.isFinite(h.x) && Number.isFinite(h.y));
  const lines = rawLines(h);
  assert.equal(lines.length, h.text.split("\n").length);
  assert.equal(lines.map((l) => l.raw).join(" "), raw);
  const map = wrappedToRaw(h);
  assert.equal(map.raw, raw);
  assert.equal(map.map.length, h.text.length + 1);
  const shown = bracketPatches([box, h], "show", { measure }).get("t");
  assert.equal(shown.originalText, raw);
  assert.equal(Object.hasOwn(shown.customData ?? {}, RAW_KEY), false);
  assert.equal(bracketPatches([box, h], "hide", { measure }).size, 0);
});

test("bracketPatches skips deleted, orphaned bound and edited text, and returns nothing for a plain scene", () => {
  const els = [
    text("a", "[[A]]"),
    text("d", "[[D]]", { isDeleted: true }),
    text("o", "[[O]]", { containerId: "missing" }),
    text("e", "[[E]]"),
    { ...baseElement("r", "rectangle", 0, 0, 10, 10) },
  ];
  const out = bracketPatches(els, "hide", { measure, skip: "e" });
  assert.deepEqual([...out.keys()], ["a"]);
  assert.equal(bracketPatches([text("p", "plain")], "hide", { measure }).size, 0);
  assert.equal(bracketPatches(els, "show", { measure }).size, 0);
  assert.equal(bracketPatches(null, "hide", { measure }).size, 0);
  assert.equal(bracketPatches(els, "hide", {}).size, 0, "no measure: nothing");
});

test("readers find links in hidden text: link marks, a link click, copy and the agent summary", () => {
  const h = hidden(text("t", "see [[Plan]] now", { x: 0, y: 0 }));
  assert.equal(h.text, "see Plan now");
  assert.deepEqual(linkRef(h), { kind: "page", title: "Plan" });
  assert.deepEqual(markedElements([h]).map((m) => [m.id, m.kind]), [["t", "page"]]);
  const font = (s) => String(s).length * 10;
  const hit = hitToken({ element: h, point: { x: 45, y: 10 }, measure: font });
  assert.equal(hit?.title, "Plan");
  assert.equal(hitToken({ element: h, point: { x: 15, y: 10 }, measure: font }), null, "the word before is not the link");
  assert.deepEqual(elementTokens({ element: h, measure: font }).map((t) => t.title), ["Plan"]);
  assert.equal(fullText(h), "see [[Plan]] now");
  assert.deepEqual(linksOfShape([h], h).map((l) => l.ref), ["[[Plan]]"]);
  assert.equal(summarizeElement(h).text, "see [[Plan]] now");
});

test("a click on a wrapped hidden tag lands on the right page", () => {
  const box = { ...baseElement("box", "rectangle", 0, 0, 130, 200), boundElements: [{ id: "t", type: "text" }] };
  const el = text("t", "see #[[Two words]] here", { containerId: "box" });
  const h = bracketPatches([box, el], "hide", { measure }).get("t");
  const toks = elementTokens({ element: h, measure: (s) => String(s).length * 10 });
  assert.deepEqual(toks.map((t) => [t.kind, t.title]), [["tag", "Two words"]]);
});

test("shownSvg puts the brackets back on the lines of hidden text only", () => {
  const h = hidden(text("t", "see [[A & B]] now"));
  const other = text("o", "see A & B now");
  const svg = "<svg><text x=\"1\">see A &amp; B now</text><text><tspan>see A &amp; B now</tspan></text><text>plain</text></svg>";
  const out = shownSvg(svg, [h]);
  assert.equal(out, "<svg><text x=\"1\">see [[A &amp; B]] now</text><text><tspan>see [[A &amp; B]] now</tspan></text><text>plain</text></svg>");
  assert.equal(shownSvg(svg, [other]), svg, "nothing hidden: same markup");
  assert.equal(shownSvg(null, [h]), null);
});

test("5,000 elements: one hide pass and one idle pass stay fast", () => {
  const els = [];
  for (let i = 0; i < 5000; i++) {
    if (i % 10 === 0) els.push(text(`t${i}`, `note ${i} about [[Page ${i}]]`, { x: i, y: i }));
    else if (i % 10 === 1) els.push(text(`p${i}`, `plain ${i}`));
    else els.push({ ...baseElement(`r${i}`, "rectangle", i, i, 10, 10) });
  }
  let best = Infinity;
  let out = null;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    out = bracketPatches(els, "hide", { measure });
    best = Math.min(best, performance.now() - t0);
  }
  assert.equal(out.size, 500);
  assert.ok(best < budget(30), `hide pass took ${best.toFixed(1)} ms`);
  const after = els.map((el) => out.get(el.id) ?? el);
  let idle = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    assert.equal(bracketPatches(after, "hide", { measure }).size, 0);
    idle = Math.min(idle, performance.now() - t0);
  }
  assert.ok(idle < budget(30), `idle pass took ${idle.toFixed(1)} ms`);
});
