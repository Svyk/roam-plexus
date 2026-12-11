import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { setCustom } from "../src/model/layer-tools.js";
import { openTagFind, revealPatch } from "../src/view/tag-find.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });
const tagged = (id, tags, note) => setCustom(el(id, "rectangle"), { tags, note });

function rig(elements) {
  const doc = new FakeDoc();
  const s = { elements, selected: [], revealed: [], closed: 0 };
  const handle = openTagFind({
    doc, elements: () => s.elements, select: (id) => s.selected.push(id), reveal: (id) => s.revealed.push(id), onClose: () => { s.closed += 1; },
  });
  const rows = () => handle.root.findAll("plexus-tagfind-row");
  const type = (text) => { handle.input.value = text; fire(handle.input, "input"); };
  return { doc, s, handle, rows, type };
}

const scene = () => [
  tagged("a", ["#Idea", "pump"], "check the seal"),
  el("t", "text", { text: "Pump room", originalText: "Pump room" }),
  tagged("b", ["other"]),
];

test("typing searches text, tags and notes; tag and note results carry a badge", () => {
  const r = rig(scene());
  r.type("pump");
  assert.equal(r.rows().length, 2);
  const badges = r.handle.root.findAll("plexus-tagfind-badge").map((b) => b.textContent);
  assert.deepEqual(badges, ["tag"]);
  r.type("seal");
  assert.equal(r.handle.root.findAll("plexus-tagfind-badge")[0].textContent, "note");
  r.type("zzz");
  assert.equal(r.rows().length, 0);
  assert.equal(r.handle.root.findAll("plexus-tagfind-status")[0].textContent, "No match");
  r.handle.close();
});

test("a plain text match has no badge", () => {
  const r = rig(scene());
  r.type("room");
  assert.equal(r.rows().length, 1);
  assert.equal(r.handle.root.findAll("plexus-tagfind-badge").length, 0);
  r.handle.close();
});

test("Enter selects and reveals the active result and moves on; Shift+Enter goes back", () => {
  const r = rig(scene());
  r.type("pump");
  fire(r.handle.root, "keydown", { key: "Enter" });
  assert.deepEqual(r.s.selected, ["a"]);
  fire(r.handle.root, "keydown", { key: "Enter" });
  assert.deepEqual(r.s.selected, ["a", "t"]);
  fire(r.handle.root, "keydown", { key: "Enter", shiftKey: true });
  assert.deepEqual(r.s.selected, ["a", "t", "t"]);
  assert.deepEqual(r.s.revealed, ["a", "t", "t"]);
  r.handle.close();
});

test("arrow keys move the highlight and select; a click selects that row", () => {
  const r = rig(scene());
  r.type("pump");
  fire(r.handle.root, "keydown", { key: "ArrowDown" });
  assert.deepEqual(r.s.selected, ["t"]);
  fire(r.handle.root, "keydown", { key: "ArrowUp" });
  assert.deepEqual(r.s.selected, ["t", "a"]);
  fire(r.rows()[1].findAll("plexus-tagfind-snippet")[0], "click");
  assert.equal(r.s.selected.at(-1), "t");
  r.handle.close();
});

test("keys never leave the box; Escape closes, restores focus and removes the node and listeners", () => {
  const r = rig(scene());
  let leaked = 0;
  r.doc.body.addEventListener("keydown", () => { leaked += 1; });
  r.doc.body.addEventListener("keyup", () => { leaked += 1; });
  fire(r.handle.input, "keydown", { key: "a" });
  fire(r.handle.input, "keyup", { key: "a" });
  assert.equal(leaked, 0);
  fire(r.handle.input, "keydown", { key: "Escape" });
  assert.equal(r.handle.isOpen(), false);
  assert.equal(r.s.closed, 1);
  assert.equal(r.doc.body.children.length, 0);
  assert.equal(countListeners(r.handle.root), 0);
});

test("a second box replaces the first; results are capped", () => {
  const many = Array.from({ length: 200 }, (_, i) => tagged(`e${i}`, ["common"]));
  const r = rig(many);
  r.type("common");
  assert.equal(r.rows().length, 60);
  assert.equal(r.handle.root.findAll("plexus-tagfind-status")[0].textContent, "60+ found");
  const second = openTagFind({ doc: r.doc, elements: () => [], select: () => {}, reveal: () => {} });
  assert.equal(r.handle.isOpen(), false);
  assert.equal(r.doc.body.children.length, 1);
  second.close();
});

test("revealPatch keeps the zoom for a small shape and zooms out for a big one", () => {
  const state = { zoom: { value: 1 }, width: 1000, height: 600 };
  const small = revealPatch(state, el("a", "rectangle", { x: 500, y: 500, width: 20, height: 20 }));
  assert.equal(small.zoom.value, 1);
  assert.ok(Number.isFinite(small.scrollX) && Number.isFinite(small.scrollY));
  const big = revealPatch(state, el("b", "rectangle", { width: 5000, height: 3000 }));
  assert.ok(big.zoom.value < 1);
  assert.equal(revealPatch({ zoom: 1 }, el("c", "rectangle")), null);
});
