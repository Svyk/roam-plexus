import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { centerOf, newElement } from "../src/model/elements.js";
import { pageLinkText } from "../src/model/link-tools.js";
import { swapCardForElement, urlCardElements, urlPasteMode } from "../src/model/paste-tools.js";
import { FONT_STEPS, fontSizeSet, sizeForZoom, stepFontLadder } from "../src/model/text-tools.js";

let n = 0;
const newId = () => `c8${n++}`;
const measure = (t, s) => String(t).length * s * 0.6;
const finite = (el) => [el.x, el.y, el.width, el.height].every(Number.isFinite);
const text = (id, str, extra = {}) => ({ ...newElement("text", { text: str, originalText: str, x: 100, y: 100, width: str.length * 12, height: 25, fontSize: 20, ...extra }, { newId }), id });

// ---- VIEW-17 ----

test("urlPasteMode accepts card, text and ask and falls back to ask", () => {
  assert.equal(urlPasteMode("card"), "card");
  assert.equal(urlPasteMode("text"), "text");
  assert.equal(urlPasteMode("ask"), "ask");
  for (const v of [undefined, null, "", "Card", 3, {}]) assert.equal(urlPasteMode(v), "ask");
});

test("swapCardForElement removes the card, adds the element at its centre and does not mutate", () => {
  const card = urlCardElements({ url: "https://a.org/x", center: { x: 300, y: 200 }, measure, newId }).elements;
  const scene = [baseElement("other", "rectangle", 0, 0, 10, 10), ...card];
  const frozen = JSON.stringify(scene);
  const out = swapCardForElement(scene, card.map((e) => e.id), (c) => newElement("text", { x: c.x, y: c.y, width: 10, height: 10, text: "t", originalText: "t" }, { newId }));
  assert.equal(JSON.stringify(scene), frozen);
  assert.equal(out.next.length, 4);
  assert.deepEqual(out.next.filter((e) => e.isDeleted).map((e) => e.id).sort(), card.map((e) => e.id).sort());
  const added = out.next[out.next.length - 1];
  assert.equal(added.x, card[0].x + card[0].width / 2);
  assert.equal(added.y, card[0].y + card[0].height / 2);
  assert.deepEqual(out.select, [added.id]);
  assert.equal(out.next[0], scene[0]);
});

test("swapCardForElement returns null for a missing, deleted or locked card and a failed build", () => {
  const card = urlCardElements({ url: "https://a.org/x", measure, newId }).elements;
  const ids = card.map((e) => e.id);
  const build = () => newElement("text", { text: "t", originalText: "t" }, { newId });
  assert.equal(swapCardForElement([], ids, build), null);
  assert.equal(swapCardForElement([card[0]], ids, build), null);
  assert.equal(swapCardForElement(card.map((e) => ({ ...e, isDeleted: true })), ids, build), null);
  assert.equal(swapCardForElement([{ ...card[0], locked: true }, card[1]], ids, build), null);
  assert.equal(swapCardForElement(card, ids, () => null), null);
  assert.equal(swapCardForElement(undefined, undefined, build), null);
});

// ---- CMD-061 ----

test("pageLinkText builds a centred [[Page]] text", () => {
  const el = pageLinkText({ title: "My Page", center: { x: 100, y: 50 }, measure, newId });
  assert.equal(el.type, "text");
  assert.equal(el.text, "[[My Page]]");
  assert.equal(el.originalText, "[[My Page]]");
  assert.ok(finite(el));
  assert.equal(el.x + el.width / 2, 100);
  assert.equal(el.y + el.height / 2, 50);
});

test("pageLinkText accepts a bracketed title, rejects empty, bracketed-inside and multi-line titles, survives a bad measure", () => {
  assert.equal(pageLinkText({ title: "[[A]]", newId }).text, "[[A]]");
  for (const t of ["", "   ", "a]b", undefined, null]) assert.equal(pageLinkText({ title: t, newId }), null);
  const bad = pageLinkText({ title: "A", measure: () => { throw new Error("x"); }, newId });
  assert.ok(finite(bad));
  const nan = pageLinkText({ title: "A", measure: () => NaN, center: { x: NaN, y: Infinity }, newId });
  assert.ok(finite(nan));
});

// ---- FORK-28 ----

test("font steps are XS 12, S 16, M 20, L 28, XL 36 and the tail", () => {
  assert.deepEqual(FONT_STEPS.map((s) => s.size), [12, 16, 20, 28, 36, 44, 56, 72, 92, 116, 148]);
  assert.deepEqual(FONT_STEPS.slice(0, 5).map((s) => s.label), ["XS", "S", "M", "L", "XL"]);
  assert.equal(new Set(FONT_STEPS.map((s) => s.id)).size, FONT_STEPS.length);
});

test("stepFontLadder goes to the next or previous step, from between steps too, and stays at the ends", () => {
  assert.equal(stepFontLadder(20, 1), 28);
  assert.equal(stepFontLadder(20, -1), 16);
  assert.equal(stepFontLadder(18, 1), 20);
  assert.equal(stepFontLadder(18, -1), 16);
  assert.equal(stepFontLadder(148, 1), 148);
  assert.equal(stepFontLadder(300, 1), 148);
  assert.equal(stepFontLadder(12, -1), 12);
  assert.equal(stepFontLadder(5, -1), 12);
  assert.equal(stepFontLadder(NaN, 1), 28);
  assert.equal(stepFontLadder(undefined, -1), 16);
  assert.equal(stepFontLadder(92, 1), 116);
});

test("sizeForZoom makes M read as 20 on screen, clamps and survives a bad zoom", () => {
  assert.equal(sizeForZoom(1), 20);
  assert.equal(sizeForZoom(0.5), 40);
  assert.equal(sizeForZoom(2), 10);
  assert.equal(sizeForZoom(0.01), 400);
  assert.equal(sizeForZoom(100), 6);
  for (const z of [0, -1, NaN, undefined, null, Infinity]) assert.ok(Number.isFinite(sizeForZoom(z)), String(z));
  assert.equal(sizeForZoom(NaN), 20);
  assert.equal(sizeForZoom(0.7), 28.6);
});

test("fontSizeSet sets one size on free texts, keeps their centre and re-measures", () => {
  const t = text("t", "Hello");
  const [cx, cy] = centerOf(t);
  const plan = fontSizeSet([t], [t], () => 44, { measure });
  const out = plan.changed.get("t");
  assert.equal(out.fontSize, 44);
  assert.equal(out.width, Math.ceil(5 * 44 * 0.6));
  assert.equal(out.height, 44 * 1.25);
  assert.ok(Math.abs(centerOf(out)[0] - cx) < 1e-9 && Math.abs(centerOf(out)[1] - cy) < 1e-9);
  assert.equal(t.fontSize, 20);
  assert.ok(finite(out));
});

test("fontSizeSet skips locked, deleted, same-size and non-positive sizes", () => {
  assert.equal(fontSizeSet([text("a", "x", { locked: true })], [], () => 44, { measure }), null);
  assert.equal(fontSizeSet([text("a", "x", { isDeleted: true })], [], () => 44, { measure }), null);
  assert.equal(fontSizeSet([text("a", "x")], [], () => 20, { measure }), null);
  assert.equal(fontSizeSet([text("a", "x")], [], () => 0, { measure }), null);
  assert.equal(fontSizeSet([text("a", "x")], [], () => NaN, { measure }), null);
  assert.equal(fontSizeSet([], [], () => 44, { measure }), null);
  const rect = baseElement("r", "rectangle", 0, 0, 10, 10);
  assert.equal(fontSizeSet([rect], [rect], () => 44, { measure }), null);
});

test("fontSizeSet: bound text re-wraps and its container grows when the larger text needs it", () => {
  const box = { ...baseElement("box", "rectangle", 0, 0, 80, 40), boundElements: [{ type: "text", id: "bt" }] };
  const bt = text("bt", "Hello world", { containerId: "box", x: 5, y: 5, width: 70, height: 25, fontSize: 12 });
  const plan = fontSizeSet([bt], [box, bt], () => 36, { measure });
  const grown = plan.changed.get("box");
  assert.ok(grown && grown.width >= 80 && grown.height > 40, "container grew");
  const inner = plan.changed.get("bt");
  assert.equal(inner.fontSize, 36);
  assert.ok(finite(inner) && finite(grown));
  assert.equal(box.height, 40, "input not mutated");
});

test("sizing 5,000 texts finishes in well under 50 ms", () => {
  const texts = Array.from({ length: 5000 }, (_, i) => text(`t${i}`, "Some words", { x: i, y: i }));
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const t0 = performance.now();
    fontSizeSet(texts, texts, (el) => stepFontLadder(el.fontSize, 1), { measure });
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});
