import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import {
  blockPlan, boundsOf, cardToPage, cleanTitle, cloneSelection, drawingCard, filesFor, firstNote, freeTexts, isBlockCard,
  noteLabel, noteRows, noteUidOf, notesBlockOf, removeSelection, safeBlockString, textsToCards, withInnerArrows,
} from "../src/model/card-tools.js";
import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 80, 20), text: t, originalText: t, fontSize: 16, containerId: null, ...extra });
const arrow = (id, a, b, extra = {}) => ({ ...baseElement(id, "arrow", 0, 0, 10, 10), points: [[0, 0], [10, 10]], startBinding: a ? { elementId: a, focus: 0, gap: 1 } : null, endBinding: b ? { elementId: b, focus: 0, gap: 1 } : null, ...extra });
const frozen = (x) => JSON.stringify(x);

test("noteUidOf reads a block link and ignores page and url links", () => {
  assert.equal(noteUidOf([], rect("a", 0, 0, { link: "((abcdefghi))" })), "abcdefghi");
  assert.equal(noteUidOf([], rect("a", 0, 0, { link: "[[Page]]" })), null);
  assert.equal(noteUidOf([], rect("a", 0, 0, { link: "https://x.test" })), null);
  assert.equal(noteUidOf([], rect("a")), null);
  assert.equal(noteUidOf([], null), null);
});

test("firstNote picks the first shape that points at a block", () => {
  const shapes = [rect("a"), rect("b", 0, 0, { link: "((bbbbbbbbb))" }), rect("c", 0, 0, { link: "((ccccccccc))" })];
  assert.deepEqual({ id: firstNote([], shapes).el.id, uid: firstNote([], shapes).uid }, { id: "b", uid: "bbbbbbbbb" });
  assert.equal(firstNote([], [rect("a")]), null);
  assert.equal(firstNote([], []), null);
});

test("isBlockCard only accepts the block anchor rectangle", () => {
  const [card] = makeEmbedAnchor({ ref: "((abcdefghi))", label: "x" });
  const [page] = makeEmbedAnchor({ ref: "[[Page]]", label: "x" });
  assert.equal(isBlockCard(card), true);
  assert.equal(isBlockCard(page), false);
  assert.equal(isBlockCard(rect("r")), false);
  assert.equal(isBlockCard({ ...card, isDeleted: true }), false);
});

test("notesBlockOf and noteRows", () => {
  const kids = [{ uid: "r1", string: "{{[[plexus-regions]]}}" }, { uid: "n1", string: " Notes " }];
  assert.equal(notesBlockOf(kids).uid, "n1");
  assert.equal(notesBlockOf([]), null);
  assert.equal(notesBlockOf(null), null);
  const rows = noteRows([{ uid: "a", string: "First line\nsecond" }, { uid: "b", string: "" }, { string: "no uid" }]);
  assert.deepEqual(rows, [{ id: "a", label: "First line" }, { id: "b", label: "(empty note)" }]);
  assert.equal(noteRows(Array.from({ length: 500 }, (_, i) => ({ uid: `u${i}`, string: "n" }))).length, 200);
  assert.equal(noteLabel("a".repeat(200)).length, 60);
});

test("cleanTitle keeps one plain line", () => {
  assert.equal(cleanTitle("  [[Hello]] {world}\nsecond line "), "Hello world");
  assert.equal(cleanTitle("#tag `x`"), "tag x");
  assert.equal(cleanTitle("[[]]"), "");
  assert.equal(cleanTitle(null), "");
  assert.equal(cleanTitle("a".repeat(500)).length, 200);
});

test("safeBlockString cannot open a macro", () => {
  assert.equal(safeBlockString("{{[[excalidraw]]}}"), "{ {[[excalidraw]]}}");
  assert.equal(safeBlockString("  a\r\nb "), "a\nb");
});

test("blockPlan: one block, or the first line with child lines", () => {
  assert.deepEqual(blockPlan("one\ntwo\n\nthree", false), { string: "one\ntwo\n\nthree", children: [] });
  assert.deepEqual(blockPlan("one\ntwo\n\nthree", true), { string: "one", children: ["two", "three"] });
  assert.deepEqual(blockPlan("single", true), { string: "single", children: [] });
  assert.deepEqual(blockPlan("", true), { string: "", children: [] });
});

test("freeTexts drops bound, locked and deleted text", () => {
  const out = freeTexts([text("a", "x"), text("b", "y", { containerId: "r" }), text("c", "z", { locked: true }), text("d", "w", { isDeleted: true }), rect("e")]);
  assert.deepEqual(out.map((e) => e.id), ["a"]);
  assert.deepEqual(freeTexts(null), []);
});

test("textsToCards swaps each text for a block card and does not mutate", () => {
  const scene = [text("t1", "Hello"), text("t2", "World"), rect("r")];
  const before = frozen(scene);
  const out = textsToCards(scene, [{ id: "t1", ref: "((aaaaaaaaa))", label: "Hello" }, { id: "t2", ref: "((bbbbbbbbb))", label: "World" }, { id: "nope", ref: "((ccccccccc))", label: "x" }]);
  assert.equal(frozen(scene), before);
  assert.equal(out.cards.length, 2);
  const cards = out.next.filter((el) => out.cards.includes(el.id));
  assert.deepEqual(cards.map((c) => c.link), ["((aaaaaaaaa))", "((bbbbbbbbb))"]);
  assert.equal(out.next.filter((el) => !el.isDeleted && el.type === "text" && !el.containerId).length, 0);
  assert.ok(cards.every((c) => Number.isFinite(c.x) && Number.isFinite(c.width) && c.width >= 160));
  assert.deepEqual(textsToCards([], []).cards, []);
});

test("cardToPage re-points the card and leaves other customData alone", () => {
  const [card] = makeEmbedAnchor({ ref: "((abcdefghi))", label: "x" });
  const withData = { ...card, customData: { ...card.customData, keep: 1 } };
  const out = cardToPage(withData, "My page");
  assert.equal(out.link, "[[My page]]");
  assert.equal(out.customData.plexus.embed, "[[My page]]");
  assert.equal(out.customData.keep, 1);
  assert.ok(out.version > withData.version);
  assert.equal(withData.link, "((abcdefghi))");
  assert.equal(cardToPage(rect("r"), "P"), null);
  assert.equal(cardToPage(card, ""), null);
});

test("boundsOf handles empty, one element and zero size", () => {
  assert.equal(boundsOf([]), null);
  assert.equal(boundsOf(null), null);
  const b = boundsOf([rect("a", 10, 20)]);
  assert.deepEqual([b.x, b.y, b.width, b.height, b.cx, b.cy], [10, 20, 100, 50, 60, 45]);
  const z = boundsOf([{ x: 5, y: 6, width: 0, height: 0 }]);
  assert.deepEqual([z.width, z.height], [0, 0]);
});

test("withInnerArrows adds bound text and arrows between two selected shapes only", () => {
  const scene = [rect("a"), rect("b"), rect("c"), text("ta", "A", { containerId: "a" }), arrow("ab", "a", "b"), arrow("ac", "a", "c"), arrow("free", null, null)];
  const out = withInnerArrows(scene, [scene[0], scene[1]]);
  assert.deepEqual(out.map((e) => e.id).sort(), ["a", "ab", "b", "ta"]);
});

test("cloneSelection gives fresh ids, keeps inner links and cuts outer ones", () => {
  const a = rect("a", 10, 10, { groupIds: ["g1"], boundElements: [{ id: "ta", type: "text" }, { id: "ab", type: "arrow" }, { id: "out", type: "arrow" }] });
  const b = rect("b", 200, 10, { groupIds: ["g1"], frameId: "frameX" });
  const ta = text("ta", "A", { containerId: "a" });
  const ab = arrow("ab", "a", "b");
  const half = arrow("half", "a", "outside");
  const picked = [a, b, ta, ab, half];
  const before = frozen(picked);
  let n = 0;
  const { elements, idMap } = cloneSelection(picked, { newId: () => `n${++n}`, dx: -10, dy: 5 });
  assert.equal(frozen(picked), before);
  assert.equal(elements.length, 5);
  assert.equal(new Set(elements.map((e) => e.id)).size, 5);
  assert.ok(elements.every((e) => !picked.some((p) => p.id === e.id)));
  const [ca, cb, cta, cab, chalf] = elements;
  assert.equal(ca.x, 0);
  assert.equal(ca.y, 15);
  assert.equal(cta.containerId, ca.id);
  assert.deepEqual(ca.boundElements.map((x) => x.id).sort(), [idMap.get("ab"), idMap.get("ta")].sort());
  assert.equal(cab.startBinding.elementId, ca.id);
  assert.equal(cab.endBinding.elementId, cb.id);
  assert.equal(chalf.endBinding, null);
  assert.equal(chalf.startBinding.elementId, ca.id);
  assert.equal(ca.groupIds[0], cb.groupIds[0]);
  assert.notEqual(ca.groupIds[0], "g1");
  assert.equal(cb.frameId, null);
  assert.ok(elements.every((e) => e.version === 1 && Number.isFinite(e.x) && Number.isFinite(e.y)));
  assert.deepEqual(cloneSelection([], {}).elements, []);
});

test("filesFor lists only the image files in use, once", () => {
  const img = (id, fileId) => ({ ...baseElement(id, "image", 0, 0, 10, 10), fileId });
  const files = { f1: { mimeType: "image/png", dataURL: "data:x", created: 1 }, f2: { mimeType: "image/png", dataURL: "data:y", created: 2 } };
  const out = filesFor([img("a", "f1"), img("b", "f1"), img("c", "gone"), rect("r")], files);
  assert.deepEqual(out, [{ mimeType: "image/png", dataURL: "data:x", created: 1, id: "f1" }]);
  assert.deepEqual(filesFor([img("a", "f1")], null), []);
});

test("removeSelection deletes the picked shapes and unbinds outside arrows", () => {
  const a = rect("a", 0, 0, { boundElements: [{ id: "out", type: "arrow" }] });
  const out = arrow("out", "a", null);
  const keep = rect("k");
  const scene = [a, out, keep];
  const before = frozen(scene);
  const next = removeSelection(scene, [a]);
  assert.equal(frozen(scene), before);
  assert.equal(next.find((e) => e.id === "a").isDeleted, true);
  assert.equal(next.find((e) => e.id === "out").startBinding, null);
  assert.equal(next.find((e) => e.id === "k").isDeleted, false);
  assert.equal(removeSelection(scene, []).length, 3);
});

test("drawingCard is a block card sized and placed at the area", () => {
  const [card, label] = drawingCard("abcdefghi", "Plan", { x: 30, y: 40 });
  assert.equal(card.link, "((abcdefghi))");
  assert.equal(card.x, 30);
  assert.equal(label.containerId, card.id);
  assert.ok(Number.isFinite(label.x) && label.width > 0);
  assert.equal(drawingCard("abcdefghi", "", null)[0].x, 0);
});

test("cloneSelection of 5,000 elements stays fast", () => {
  const big = Array.from({ length: 5000 }, (_, i) => rect(`e${i}`, i, i, { groupIds: [`g${i % 50}`] }));
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t = performance.now();
    cloneSelection(withInnerArrows(big, big), {});
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `took ${best}ms`);
});
