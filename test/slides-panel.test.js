import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { createSlidesTab, panelRows, rowsSignature } from "../src/view/slides-panel.js";
import { budget } from "./helpers-bench.js";
import { makeDom } from "./viewer-dom.js";

const frame = (id, x, order, extra = {}) => ({ ...baseElement(id, "frame", x, 0, 160, 90), name: id, customData: { plexus: { order } }, ...extra });
const rect = (id, frameId, extra = {}) => ({ ...baseElement(id, "rectangle", 10, 10, 20, 20), frameId, ...extra });

function setup({ elements, decks = [] } = {}) {
  const { doc, win, fire } = makeDom();
  const make = doc.createElement;
  doc.createElement = (tag) => {
    const el = make(tag);
    el.replaceChildren = (...nodes) => { el.children = []; for (const n of nodes) { el.children.push(n); n.parentNode = el; } };
    return el;
  };
  win.URL = { createObjectURL: () => "blob:thumb", revokeObjectURL() {} };
  const log = { moves: [], present: [], select: [], saves: [], fits: [], notes: [], thumbs: [] };
  const state = { elements: elements ?? [frame("a", 0, 1), frame("b", 200, 2), frame("c", 400, 3)], decks };
  const deps = {
    doc, editor: () => ({ app: {} }), elements: () => state.elements, onScene: () => () => {},
    decks: () => state.decks,
    saveDeck: async (deck, name) => { log.saves.push([deck, name]); return true; },
    move: (deck, id, to) => { log.moves.push([deck, id, to]); return true; },
    select: (ids) => log.select.push(ids), reveal() {},
    thumb: async (row) => { log.thumbs.push(row.id); return { size: 1 }; },
    notes: { read: () => ({ children: [{ uid: "n1", string: "say hi" }] }), write: async (id, text) => { log.notes.push([id, text]); return true; } },
    present: (arg) => log.present.push(arg),
    ask: async () => "Short", fit: (id, aspect) => { log.fits.push([id, aspect]); return true; }, focusCanvas() {},
    later: (fn) => { fn(); return () => {}; },
  };
  const tab = createSlidesTab(deps);
  const pane = doc.createElement("div");
  doc.body.append(pane);
  tab.render(pane, { isActive: () => true });
  const q = (sel) => pane.querySelector(sel);
  return { tab, pane, q, log, state, fire, doc };
}

test("panel rows: slide order, build counts, deck order", () => {
  const els = [frame("a", 0, 1), frame("b", 200, 2), rect("r", "b", { customData: { plexus: { step: 1, exitStep: 4 } } })];
  const all = panelRows(els, null);
  assert.deepEqual(all.map((r) => [r.id, r.steps]), [["a", 0], ["b", 4]]);
  const deck = panelRows(els, { ids: ["b", "gone", "a"] });
  assert.deepEqual(deck.map((r) => r.id), ["b", "a"]);
  assert.notEqual(rowsSignature(all), rowsSignature(deck));
});

test("the tab draws one card per slide with notes and a thumbnail", async () => {
  const t = setup();
  assert.equal(t.tab.state().cards, 3);
  assert.equal(t.q("div.plexus-slp-info").textContent, "3 slides");
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(t.log.thumbs.sort(), ["a", "b", "c"]);
  assert.equal(t.q("textarea.plexus-slp-notes").value, "say hi");
});

test("Alt+arrow moves the focused slide one place; plain arrows only move focus", () => {
  const t = setup();
  const root = t.pane;
  const key = (k, extra = {}) => t.fire(root, "keydown", { key: k, ...extra, target: root });
  key("ArrowRight");
  assert.equal(t.tab.state().focus, "b");
  assert.deepEqual(t.log.moves, []);
  key("ArrowDown", { altKey: true });
  assert.deepEqual(t.log.moves, [["", "b", 2]]);
  key("ArrowUp", { altKey: true });
  assert.equal(t.log.moves.at(-1)[2], 0);
});

test("present: the Present button starts from the top, Alt+click from the focused slide", () => {
  const t = setup();
  t.fire(t.q("button.plexus-slp-present"), "click", {});
  t.fire(t.q("button.plexus-slp-present"), "click", { altKey: true });
  assert.deepEqual(t.log.present, [{ deck: "", from: null }, { deck: "", from: "a" }]);
});

test("a deck shows only its slides, can drop one, and takes the next one from the list", async () => {
  const t = setup({ decks: [{ uid: "u", name: "Short", aspect: "4:3", ids: ["c", "a"] }] });
  const sel = t.q("select.plexus-slp-deck");
  sel.value = "Short";
  t.fire(sel, "change", {});
  assert.deepEqual(t.tab.state().ids, ["c", "a"]);
  assert.equal(t.q("select.plexus-slp-aspect").value, "4:3");
  t.fire(t.q("button.plexus-slp-remove"), "click", {});
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(t.log.saves[0][0].ids, ["a"]);
  const add = t.q("select.plexus-slp-add-select");
  add.value = "b";
  t.fire(t.q("button.plexus-slp-add-btn"), "click", {});
  assert.deepEqual(t.log.saves[1][0].ids, ["c", "a", "b"]);
});

test("deleting a deck needs a second click", async () => {
  const t = setup({ decks: [{ uid: "u", name: "Short", aspect: "16:9", ids: ["a"] }] });
  const sel = t.q("select.plexus-slp-deck");
  sel.value = "Short";
  t.fire(sel, "change", {});
  t.fire(t.q("button.plexus-slp-delete"), "click", {});
  assert.equal(t.log.saves.length, 0);
  t.fire(t.q("button.plexus-slp-delete"), "click", {});
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(t.log.saves, [[null, "Short"]]);
});

test("the slide on screen while presenting is marked", () => {
  const t = setup();
  t.tab.setPresenting("b");
  const card = t.pane.querySelector("div.plexus-slp-card");
  assert.ok(card);
  const marked = [];
  const walk = (n) => { for (const c of n.children ?? []) { if (c.attrs?.["data-presenting"]) marked.push(c.attrs["data-slide"]); walk(c); } };
  walk(t.pane);
  assert.deepEqual(marked, ["b"]);
});

test("the notes field writes on blur and only when changed", async () => {
  const t = setup();
  await new Promise((r) => setTimeout(r, 10));
  const field = t.q("textarea.plexus-slp-notes");
  t.fire(field, "blur", {});
  assert.equal(t.log.notes.length, 0);
  field.value = "new line";
  t.fire(field, "blur", {});
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(t.log.notes, [["a", "new line"]]);
});

test("5,000 elements over 100 slides: building the rows is quick", () => {
  const frames = Array.from({ length: 100 }, (_, i) => frame(`f${i}`, i * 200, i + 1));
  const kids = Array.from({ length: 5000 }, (_, i) => rect(`r${i}`, `f${i % 100}`, i % 7 === 0 ? { customData: { plexus: { step: 2 } } } : {}));
  const start = performance.now();
  const rows = panelRows([...frames, ...kids], null);
  assert.equal(rows.length, 100);
  assert.ok(performance.now() - start < budget(300));
});

test("dispose stops listening and a second dispose is harmless", () => {
  const t = setup();
  t.tab.dispose();
  t.tab.dispose();
  assert.equal(t.tab.state(), null);
});
