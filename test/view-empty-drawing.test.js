import assert from "node:assert/strict";
import test from "node:test";

import {
  buildEmptyDrawingCard, cardSize, CARD_CLASS, decorateEmptyDrawing, DEFAULT_W, EMPTY_HINT, EMPTY_TITLE, isEmptyDrawing, MIN_H, MIN_W, removeEmptyDrawingCards,
} from "../src/view/empty-drawing.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

test("isEmptyDrawing: only a known scene with no live element is empty", () => {
  assert.equal(isEmptyDrawing([]), true);
  assert.equal(isEmptyDrawing([{ id: "a", isDeleted: true }]), true);
  assert.equal(isEmptyDrawing([{ id: "a" }]), false);
  assert.equal(isEmptyDrawing(null), false);
  assert.equal(isEmptyDrawing(undefined), false);
});

test("cardSize follows the embed box, falls back to 16:9, and has a floor", () => {
  assert.deepEqual(cardSize({ width: 600, height: 200 }), { width: 600, height: 200 });
  assert.deepEqual(cardSize({ width: 640, height: 0 }), { width: 640, height: 360 });
  assert.deepEqual(cardSize(null), { width: DEFAULT_W, height: Math.round(DEFAULT_W * 9 / 16) });
  const tiny = cardSize({ width: 10, height: 10 });
  assert.equal(tiny.width, MIN_W);
  assert.ok(tiny.height >= MIN_H);
  assert.ok(cardSize({ width: 1000, height: 99999 }).height <= 640);
});

test("the card says what it is, has the size and opens on click", () => {
  const doc = new FakeDoc();
  let opened = 0;
  const card = buildEmptyDrawingCard({ doc, width: 300, height: 120, onOpen: () => { opened += 1; } });
  assert.equal(card.className, CARD_CLASS);
  assert.equal(card.style.width, "300px");
  assert.equal(card.style.height, "120px");
  assert.equal(card.findAll("plexus-empty-drawing-title")[0].textContent, EMPTY_TITLE);
  assert.equal(card.findAll("plexus-empty-drawing-hint")[0].textContent, EMPTY_HINT);
  assert.equal(card.getAttribute("aria-label"), "Empty drawing. Click to draw.");
  const e = fire(card, "click");
  assert.equal(opened, 1);
  assert.equal(e.defaultPrevented, true);
});

test("decorateEmptyDrawing adds one card to an empty drawing, removes it once content arrives", () => {
  const doc = new FakeDoc();
  const box = doc.createElement("div");
  box.getBoundingClientRect = () => ({ width: 500, height: 250 });
  doc.body.append(box);
  const opened = [];
  const deps = { doc, uid: "abcdefghi", elements: [], open: (uid) => opened.push(uid) };
  const card = decorateEmptyDrawing(box, deps);
  assert.ok(card);
  assert.equal(decorateEmptyDrawing(box, deps), card);
  assert.equal(box.findAll(CARD_CLASS).length, 1);
  fire(card, "click");
  assert.deepEqual(opened, ["abcdefghi"]);
  assert.equal(decorateEmptyDrawing(box, { ...deps, elements: [{ id: "a" }] }), null);
  assert.equal(box.findAll(CARD_CLASS).length, 0);
  assert.equal(decorateEmptyDrawing(box, { ...deps, elements: null }), null);
  assert.equal(box.findAll(CARD_CLASS).length, 0);
  assert.equal(decorateEmptyDrawing(null, deps), null);
});

test("removeEmptyDrawingCards clears every card", () => {
  const doc = new FakeDoc();
  doc.querySelectorAll = (sel) => { const out = []; doc.walk((n) => { if (n.className === sel.slice(1)) out.push(n); }); return out; };
  const a = doc.createElement("div");
  doc.body.append(a);
  decorateEmptyDrawing(a, { doc, uid: "u", elements: [], open() {} });
  assert.equal(removeEmptyDrawingCards(doc), 1);
  assert.equal(a.children.length, 0);
});

test("the card takes the text colour of the block around the embed, not the Excalidraw container's ink", () => {
  const doc = new FakeDoc();
  const around = { color: "rgb(220, 220, 220)" };
  const outer = { parentElement: around };
  const added = [];
  const box = {
    closest: (sel) => (sel === ".excalidraw-outer-container" ? outer : null),
    querySelector: () => null,
    getBoundingClientRect: () => ({ width: 400, height: 225 }),
    append: (n) => added.push(n),
  };
  const view = { getComputedStyle: (el) => ({ color: el === around ? around.color : "rgb(32, 43, 51)" }) };
  Object.defineProperty(doc, "defaultView", { value: view, configurable: true });
  const card = decorateEmptyDrawing(box, { doc, uid: "u", elements: [], open() {} });
  assert.equal(added[0], card);
  assert.equal(card.style.color, "rgb(220, 220, 220)");
});
