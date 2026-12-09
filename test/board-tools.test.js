import assert from "node:assert/strict";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import {
  boardElements, boardLabel, cardLabel, chunk, collectRefs, edgesForCards, layoutBoard, missingNote, refOfElement, roamRefOf,
  wrapMeasured,
} from "../src/model/board-tools.js";

const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 0, 0, 40, 20), ...extra });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 40, 20), text: t, originalText: t, ...extra });
const measure = (s, size) => s.length * size * 0.5;

test("roamRefOf accepts one page or block ref and nothing else", () => {
  assert.equal(roamRefOf("((abcdefghi))"), "((abcdefghi))");
  assert.equal(roamRefOf("  [[My Page]] "), "[[My Page]]");
  assert.equal(roamRefOf("[[A]] and [[B]]"), null);
  assert.equal(roamRefOf("text [[A]]"), null);
  assert.equal(roamRefOf("((short))"), null);
  assert.equal(roamRefOf("[[ ]]"), null);
  assert.equal(roamRefOf(null), null);
});

test("refOfElement: embed anchor, then link, then whole-text ref", () => {
  const [anchor] = makeEmbedAnchor({ ref: "((abcdefghi))", label: "x" });
  assert.equal(refOfElement(anchor), "((abcdefghi))");
  assert.equal(refOfElement(rect("a", { link: "[[Page]]" })), "[[Page]]");
  assert.equal(refOfElement(rect("b", { link: "https://example.com" })), null);
  assert.equal(refOfElement(text("t", "[[Page]]")), "[[Page]]");
  assert.equal(refOfElement(text("u", "see [[Page]]")), null);
  assert.equal(refOfElement(rect("c", { customData: { plexus: { embed: "plexus:today" } } })), null);
  assert.equal(refOfElement(rect("d", { link: "[[P]]", isDeleted: true })), null);
  assert.equal(refOfElement(null), null);
});

test("embed ref wins over link", () => {
  const el = rect("a", { link: "[[Other]]", customData: { plexus: { embed: "[[Page]]" } } });
  assert.equal(refOfElement(el), "[[Page]]");
});

test("collectRefs dedups in selection order and counts shapes without a ref", () => {
  const a = rect("a", { link: "[[One]]" });
  const b = rect("b", { link: "[[Two]]" });
  const dup = rect("c", { link: "[[One]]" });
  const plain = rect("d");
  const arrow = { ...baseElement("e", "arrow", 0, 0, 10, 10), points: [[0, 0], [10, 10]] };
  const out = collectRefs([a, b, dup, plain, arrow], [b, a, dup, plain, arrow]);
  assert.deepEqual(out.refs.map((r) => r.ref), ["[[Two]]", "[[One]]"]);
  assert.deepEqual(out.refs[1].elementIds, ["a", "c"]);
  assert.equal(out.missing, 1);
});

test("a container takes the ref of its bound text", () => {
  const box = rect("box", { boundElements: [{ id: "t", type: "text" }] });
  const t = text("t", "((abcdefghi))", { containerId: "box" });
  const out = collectRefs([box, t], [box, t]);
  assert.deepEqual(out.refs, [{ ref: "((abcdefghi))", elementIds: ["box", "t"] }]);
  assert.equal(out.missing, 0);
});

test("collectRefs handles empty input and deleted elements", () => {
  assert.deepEqual(collectRefs([], []), { refs: [], missing: 0 });
  assert.deepEqual(collectRefs(undefined, undefined), { refs: [], missing: 0 });
  const gone = rect("g", { link: "[[X]]", isDeleted: true });
  assert.deepEqual(collectRefs([gone], [gone]), { refs: [], missing: 0 });
});

test("collectRefs does not mutate its input", () => {
  const els = [rect("a", { link: "[[One]]" })];
  const before = JSON.stringify(els);
  collectRefs(els, els);
  assert.equal(JSON.stringify(els), before);
});

test("missingNote, chunk, labels", () => {
  assert.equal(missingNote(0), "");
  assert.equal(missingNote(1), "1 shape has no Roam link");
  assert.equal(missingNote(3), "3 shapes have no Roam link");
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 2), []);
  assert.equal(boardLabel({ title: "Plan", pageTitle: "Work" }), "Plan · Work");
  assert.equal(boardLabel({ title: "Plan" }), "Plan");
  assert.equal(boardLabel({}), "Untitled board");
  assert.equal(cardLabel({ title: " A  b ", uid: "u" }), "A b");
  assert.equal(cardLabel({ title: "", kind: "image", uid: "u" }), "image");
  assert.equal(cardLabel({ uid: "u" }), "u");
});

test("edgesForCards maps bound arrows and picks direction from the arrowheads", () => {
  const arrow = (id, s, e, sh, eh) => ({ ...baseElement(id, "arrow", 0, 0, 10, 10), points: [[0, 0], [10, 10]], startBinding: s && { elementId: s }, endBinding: e && { elementId: e }, startArrowhead: sh, endArrowhead: eh });
  const map = new Map([["a", "CA"], ["b", "CB"], ["a2", "CA"]]);
  const edges = edgesForCards([
    arrow("1", "a", "b", null, "arrow"),
    arrow("2", "b", "a", "arrow", null),
    arrow("3", "a", "b", "arrow", "arrow"),
    arrow("4", "a", "b", null, null),
    arrow("5", "a", "zzz", null, "arrow"),
    arrow("6", "a", "a2", null, "arrow"),
    arrow("7", null, "b", null, "arrow"),
    arrow("8", "a", "b", null, "arrow"),
  ], map);
  assert.deepEqual(edges, [
    { from: "CA", to: "CB", direction: "one" },
    { from: "CA", to: "CB", direction: "two" },
    { from: "CA", to: "CB", direction: "none" },
  ]);
});

test("layoutBoard keeps relative positions, shrinks to the width and never enlarges", () => {
  const cards = [
    { uid: "a", title: "A", rect: { x: 1000, y: 500, w: 400, h: 200 } },
    { uid: "b", title: "B", rect: { x: 4200, y: 900, w: 400, h: 200 } },
  ];
  const out = layoutBoard(cards, { width: 1600 });
  assert.equal(out.scale, 1600 / 3600);
  assert.equal(out.items[0].x, 0);
  assert.equal(out.items[0].y, 0);
  assert.ok(Math.abs(out.items[1].x - 3200 * out.scale) < 1e-9);
  assert.ok(Math.abs(out.width - 1600) < 1e-9);
  const small = layoutBoard([{ uid: "a", rect: { x: 10, y: 10, w: 100, h: 50 } }], { width: 1600 });
  assert.equal(small.scale, 1);
  assert.equal(small.items[0].w, 100);
});

test("layoutBoard caps cards, skips bad rects and handles empty input", () => {
  const many = Array.from({ length: 160 }, (_, i) => ({ uid: `u${i}`, rect: { x: i * 10, y: 0, w: 8, h: 8 } }));
  const out = layoutBoard(many);
  assert.equal(out.shown, 150);
  assert.equal(out.total, 160);
  const bad = layoutBoard([{ uid: "a", rect: { x: NaN, y: 0, w: 1, h: 1 } }, { uid: "b" }, null]);
  assert.deepEqual(bad.items, []);
  assert.equal(bad.total, 0);
  assert.deepEqual(layoutBoard(undefined).items, []);
  const one = layoutBoard([{ uid: "a", rect: { x: 5, y: 5, w: 0, h: 0 } }]);
  assert.ok(Number.isFinite(one.width) && one.items[0].w >= 60);
});

test("wrapMeasured wraps, cuts long words and ends with an ellipsis when too long", () => {
  assert.deepEqual(wrapMeasured("aa bb cc", 30, 10, measure), ["aa bb", "cc"]);
  const cut = wrapMeasured("abcdefghijklmnop", 30, 10, measure);
  assert.ok(cut.every((l) => measure(l, 10) <= 30));
  const limited = wrapMeasured("one two three four five six", 20, 10, measure, 2);
  assert.equal(limited.length, 2);
  assert.ok(limited[1].endsWith("…"));
  assert.deepEqual(wrapMeasured("", 30, 10, measure), []);
});

test("boardElements builds a linked rectangle with bound text per card, all finite", () => {
  let n = 0;
  const items = [{ uid: "abcdefghi", title: "Hello world", kind: "block", x: 10, y: 20, w: 200, h: 80 }, { uid: "zzzzzzzzz", title: "", kind: "", x: 0, y: 0, w: 60, h: 32 }];
  const els = boardElements(items, { origin: { x: 100, y: 100 }, newId: () => `id${++n}`, measure });
  const rects = els.filter((e) => e.type === "rectangle");
  assert.equal(rects.length, 2);
  assert.equal(rects[0].link, "((abcdefghi))");
  assert.equal(rects[0].x, 110);
  assert.equal(rects[0].y, 120);
  const t = els.find((e) => e.containerId === rects[0].id);
  assert.deepEqual(rects[0].boundElements, [{ id: t.id, type: "text" }]);
  assert.equal(t.text, "Hello world");
  for (const e of els) for (const k of ["x", "y", "width", "height"]) assert.ok(Number.isFinite(e[k]), `${e.id}.${k}`);
  assert.equal(new Set(els.map((e) => e.id)).size, els.length);
  assert.deepEqual(boardElements([], { newId: () => "x", measure }), []);
});
