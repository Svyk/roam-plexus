import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { budget } from "./helpers-bench.js";
import {
  GLYPH_CAP, GLYPH_ICONS, areaOf, displayElements, displayText, linkKind, linkRef, markedElements, placeMarks, textRef,
} from "../src/model/link-marks.js";
import { uiIcon } from "../src/model/ui-icons.js";

const shape = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const text = (id, x, y, body, extra = {}) => ({ ...baseElement(id, "text", x, y, 100, 20), text: body, originalText: body, ...extra });

test("icons for the three kinds exist in the icon set", () => {
  for (const name of Object.values(GLYPH_ICONS)) assert.ok(uiIcon(name), name);
  assert.deepEqual(Object.keys(GLYPH_ICONS).sort(), ["block", "page", "url"]);
});

test("linkKind reads the element link", () => {
  assert.equal(linkKind(shape("a", 0, 0, 5, 5, { link: "[[Plan]]" })), "page");
  assert.equal(linkKind(shape("a", 0, 0, 5, 5, { link: "((abcdefghi))" })), "block");
  assert.equal(linkKind(shape("a", 0, 0, 5, 5, { link: "https://example.com/a" })), "url");
  assert.equal(linkKind(shape("a", 0, 0, 5, 5, { link: "mailto:x@y.z" })), null);
  assert.equal(linkKind(shape("a", 0, 0, 5, 5, { link: "   " })), null);
  assert.equal(linkKind(shape("a", 0, 0, 5, 5)), null);
  assert.equal(linkKind(null), null);
  assert.equal(linkKind(shape("a", 0, 0, 5, 5, { link: "[[Plan]]", isDeleted: true })), null);
});

test("linkKind reads the first link of a text element", () => {
  assert.equal(linkKind(text("t", 0, 0, "see [[Plan]] later")), "page");
  assert.equal(linkKind(text("t", 0, 0, "tagged #todo")), "page");
  assert.equal(linkKind(text("t", 0, 0, "tagged #[[two words]]")), "page");
  assert.equal(linkKind(text("t", 0, 0, "see ((abcdefghi))")), "block");
  assert.equal(linkKind(text("t", 0, 0, "go to https://example.com/x.")), "url");
  assert.equal(linkKind(text("t", 0, 0, "plain words")), null);
  assert.equal(linkKind(text("t", 0, 0, "")), null);
  assert.equal(linkKind(shape("r", 0, 0, 5, 5, { text: "[[Plan]]" })), null);
});

test("the link that starts first wins, and a # inside a web address is not a tag", () => {
  assert.deepEqual(textRef("a https://x.com/p#frag then [[Plan]]"), { kind: "url", url: "https://x.com/p#frag" });
  assert.deepEqual(textRef("[[Plan]] then https://x.com"), { kind: "page", title: "Plan" });
  assert.deepEqual(textRef("((abcdefghi)) first"), { kind: "block", uid: "abcdefghi" });
  assert.equal(textRef("https://"), null);
});

test("an element's own link beats its text", () => {
  const el = text("t", 0, 0, "[[Other]]", { link: "https://example.com" });
  assert.equal(linkKind(el), "url");
  assert.deepEqual(linkRef(el), { kind: "url", url: "https://example.com/" });
});

test("linkRef follows a change to the text", () => {
  const el = text("t", 0, 0, "[[One]]");
  assert.equal(linkRef(el).title, "One");
  el.originalText = "[[Two]]";
  assert.equal(linkRef(el).title, "Two");
  el.originalText = "none";
  assert.equal(linkRef(el), null);
});

test("markedElements: one mark per linked shape at its top-left, none for others", () => {
  const els = [
    shape("a", 10, 20, 50, 40, { link: "[[Plan]]" }),
    shape("b", 100, 100, 5, 5),
    text("t", 300, 400, "see ((abcdefghi))"),
    shape("d", 0, 0, 5, 5, { link: "[[Gone]]", isDeleted: true }),
    shape("e", 0, 0, 5, 5, { link: "[[Hidden]]", opacity: 0 }),
  ];
  const marks = markedElements(els);
  assert.deepEqual(marks.map((m) => [m.id, m.kind, m.x, m.y]), [["a", "page", 10, 20], ["t", "block", 300, 400]]);
  assert.deepEqual(markedElements([]), []);
  assert.deepEqual(markedElements(null), []);
  assert.deepEqual(markedElements([shape("b", 0, 0, 5, 5)]), []);
});

test("markedElements: text in a container marks the container, unless the container links itself", () => {
  const box = shape("c", 50, 60, 200, 100);
  const inner = text("i", 60, 70, "[[Plan]]", { containerId: "c" });
  assert.deepEqual(markedElements([box, inner]).map((m) => [m.id, m.kind, m.x, m.y]), [["c", "page", 50, 60]]);
  const linked = { ...box, link: "https://example.com" };
  assert.deepEqual(markedElements([linked, inner]).map((m) => [m.id, m.kind]), [["c", "url"]]);
  assert.deepEqual(markedElements([inner]), []);
});

test("markedElements uses the rotated bounds of a turned shape and does not change its input", () => {
  const el = shape("r", 0, 0, 100, 20, { link: "[[Plan]]", angle: Math.PI / 2 });
  const before = JSON.stringify(el);
  const [mark] = markedElements([el]);
  assert.ok(Math.abs(mark.x - 40) < 1e-6 && Math.abs(mark.y + 40) < 1e-6, `${mark.x}, ${mark.y}`);
  assert.equal(JSON.stringify(el), before);
});

const STATE = { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 40, offsetTop: 30 };

test("placeMarks puts the mark outside the top-left corner, relative to the drawing area", () => {
  const marks = [{ id: "a", kind: "page", x: 100, y: 200 }];
  assert.deepEqual(placeMarks(marks, STATE), [{ id: "a", kind: "page", left: 84, top: 184 }]);
});

test("placeMarks follows scroll and zoom", () => {
  const marks = [{ id: "a", kind: "url", x: 100, y: 200 }];
  const [spot] = placeMarks(marks, { ...STATE, zoom: { value: 2 }, scrollX: -50, scrollY: 10 });
  assert.deepEqual([spot.left, spot.top], [(100 - 50) * 2 - 16, (200 + 10) * 2 - 16]);
  const [plain] = placeMarks(marks, { ...STATE, zoom: 0.5 });
  assert.deepEqual([plain.left, plain.top], [50 - 16, 100 - 16]);
});

test("placeMarks leaves out marks outside the view and caps the count", () => {
  const marks = [
    { id: "in", kind: "page", x: 10, y: 10 },
    { id: "right", kind: "page", x: 5000, y: 10 },
    { id: "below", kind: "page", x: 10, y: 5000 },
    { id: "left", kind: "page", x: -500, y: 10 },
    { id: "bad", kind: "page", x: NaN, y: 10 },
  ];
  assert.deepEqual(placeMarks(marks, STATE).map((s) => s.id), ["in"]);
  assert.deepEqual(placeMarks([], STATE), []);
  assert.deepEqual(placeMarks(null, STATE), []);
  const many = Array.from({ length: 1000 }, (_, i) => ({ id: `m${i}`, kind: "page", x: 20, y: 20 }));
  assert.equal(placeMarks(many, STATE).length, GLYPH_CAP);
});

test("areaOf reads the drawing area from the state", () => {
  assert.deepEqual(areaOf(STATE), { left: 40, top: 30, width: 1000, height: 800 });
  assert.deepEqual(areaOf(null), { left: 0, top: 0, width: 0, height: 0 });
});

test("displayText drops the brackets of page references only", () => {
  assert.equal(displayText("see [[Plan]] and [[Other page]]", { brackets: "hide" }), "see Plan and Other page");
  assert.equal(displayText("tag #[[two words]] here", { brackets: "hide" }), "tag #two words here");
  assert.equal(displayText("[alias]([[Plan]]) stays", { brackets: "hide" }), "[alias]([[Plan]]) stays");
  assert.equal(displayText("block ((abcdefghi)) and #tag", { brackets: "hide" }), "block ((abcdefghi)) and #tag");
  assert.equal(displayText("no links", { brackets: "hide" }), "no links");
  assert.equal(displayText("", { brackets: "hide" }), "");
  assert.equal(displayText(null, { brackets: "hide" }), "");
  assert.equal(displayText("[[Plan]]"), "[[Plan]]");
  assert.equal(displayText("[[Plan]]", { brackets: "show" }), "[[Plan]]");
  assert.equal(displayText("`[[code]]` and [[Plan]]", { brackets: "hide" }), "`[[code]]` and Plan");
});

test("displayElements shows text without brackets in new objects and keeps the saved text", () => {
  const a = text("a", 0, 0, "see [[Plan]]");
  const b = text("b", 0, 0, "plain");
  const c = shape("c", 0, 0, 5, 5, { link: "[[Plan]]" });
  const input = [a, b, c];
  const before = JSON.stringify(input);
  const out = displayElements(input, { brackets: "hide" });
  assert.notEqual(out, input);
  assert.equal(out[0].text, "see Plan");
  assert.equal(out[0].originalText, "see Plan");
  assert.equal(out[1], b);
  assert.equal(out[2], c);
  assert.equal(a.text, "see [[Plan]]");
  assert.equal(a.originalText, "see [[Plan]]");
  assert.equal(JSON.stringify(input), before);
  assert.equal(displayElements(input, { brackets: "show" }), input);
  assert.equal(displayElements(input), input);
  const plain = [b, c];
  assert.equal(displayElements(plain, { brackets: "hide" }), plain);
  assert.equal(displayElements(null, { brackets: "hide" }), null);
});

test("bench: finding and placing marks over 5,000 elements stays fast", () => {
  const els = [];
  for (let i = 0; i < 5000; i++) {
    const x = (i % 100) * 60;
    const y = Math.floor(i / 100) * 60;
    if (i % 5 === 0) els.push(text(`t${i}`, x, y, `note ${i} with [[Page ${i % 40}]]`));
    else if (i % 7 === 0) els.push(shape(`s${i}`, x, y, 50, 50, { link: `https://example.com/${i}` }));
    else els.push(shape(`s${i}`, x, y, 50, 50));
  }
  let best = Infinity;
  let marks = [];
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    marks = markedElements(els);
    placeMarks(marks, { ...STATE, width: 6000, height: 6000 });
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(marks.length > 1000);
  assert.ok(best < budget(60), `took ${best.toFixed(1)} ms`);
  let again = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    placeMarks(marks, STATE);
    again = Math.min(again, performance.now() - t0);
  }
  assert.ok(again < budget(10), `view pass took ${again.toFixed(2)} ms`);
});
