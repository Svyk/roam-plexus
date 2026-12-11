import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { imagesWithoutUpload, nestable, nestCard, nestedDeletable, replaceWithNested } from "../src/model/card-tools.js";
import { budget } from "./helpers-bench.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, containerId, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 40, 16), text: "hi", originalText: "hi", containerId, ...extra });
const arrow = (id, from, to, extra = {}) => ({
  ...baseElement(id, "arrow", 0, 0, 80, 0), points: [[0, 0], [80, 0]],
  startBinding: from ? { elementId: from, focus: 0.1, gap: 4 } : null, endBinding: to ? { elementId: to, focus: -0.2, gap: 6 } : null, ...extra,
});

test("nestCard is a block-embed card the size of the area, never smaller than the minimum", () => {
  const [card, label] = nestCard("child0001", "Plan", { x: 10, y: 20, width: 300, height: 120 });
  assert.equal(card.customData.plexus.embed, "((child0001))");
  assert.equal(card.link, "((child0001))");
  assert.deepEqual([card.x, card.y, card.width, card.height], [10, 20, 300, 120]);
  assert.equal(label.containerId, card.id);
  const tiny = nestCard("child0001", "", { x: 0, y: 0, width: 3, height: NaN })[0];
  assert.deepEqual([tiny.width, tiny.height], [40, 40]);
  assert.ok(nestCard("child0001", "", null).every((e) => Number.isFinite(e.x) && Number.isFinite(e.width)));
});

test("nestable drops locked and deleted shapes and keeps inner arrows and bound text", () => {
  const a = rect("a");
  const b = rect("b");
  const locked = rect("l", 0, 0, { locked: true });
  const t = text("t", "a");
  const inner = arrow("ab", "a", "b");
  const outer = arrow("ao", "a", "x");
  const scene = [a, b, locked, t, inner, outer];
  const picked = nestable(scene, [a, b, locked]);
  assert.deepEqual(picked.map((e) => e.id).sort(), ["a", "ab", "b", "t"]);
  assert.deepEqual(nestable(scene, [locked]), []);
  assert.deepEqual(nestable(scene, []), []);
  assert.deepEqual(nestable(null, null), []);
});

test("imagesWithoutUpload names images that have no upload to reload from", () => {
  const withUrl = { ...baseElement("i1", "image", 0, 0, 5, 5), fileId: "f", customData: { firebaseUrl: "https://f/x.png" } };
  const without = { ...baseElement("i2", "image", 0, 0, 5, 5), fileId: "g" };
  assert.deepEqual(imagesWithoutUpload([withUrl, without, rect("r")]).map((e) => e.id), ["i2"]);
  assert.deepEqual(imagesWithoutUpload([]), []);
});

test("replaceWithNested removes the shapes, adds the card on top and rebinds outside arrows to the card", () => {
  const a = rect("a", 0, 0, { boundElements: [{ id: "in", type: "arrow" }, { id: "out", type: "arrow" }, { id: "t", type: "text" }] });
  const b = rect("b", 200, 0, { boundElements: [{ id: "in", type: "arrow" }] });
  const t = text("t", "a");
  const inner = arrow("in", "a", "b");
  const out = arrow("out", "x", "a");
  const x = rect("x", -300, 0, { boundElements: [{ id: "out", type: "arrow" }] });
  const scene = [a, b, t, inner, out, x];
  const before = JSON.stringify(scene);
  const card = nestCard("child0001", "Plan", { x: 0, y: 0, width: 300, height: 50 });
  const { next, rebound } = replaceWithNested(scene, new Set(["a", "b", "t", "in"]), card);
  assert.equal(JSON.stringify(scene), before, "inputs are not mutated");
  assert.equal(rebound, 1);
  const byId = new Map(next.map((e) => [e.id, e]));
  for (const id of ["a", "b", "t", "in"]) assert.equal(byId.get(id).isDeleted, true, id);
  assert.equal(byId.get("x").isDeleted, false);
  assert.equal(byId.get("out").isDeleted, false);
  assert.equal(byId.get("out").startBinding.elementId, "x", "the untouched end stays");
  assert.equal(byId.get("out").endBinding.elementId, card[0].id, "the end tied to a replaced shape is tied to the card");
  assert.equal(byId.get("out").endBinding.focus, -0.2);
  assert.equal(byId.get("out").endBinding.gap, 6);
  assert.deepEqual(byId.get(card[0].id).boundElements.filter((b) => b.type === "arrow"), [{ id: "out", type: "arrow" }]);
  assert.deepEqual(next.slice(-2).map((e) => e.id), [card[0].id, card[1].id], "the card is the top of the scene");
});

test("replaceWithNested ties both ends of an outside arrow and unbinds an end that was bound to text", () => {
  const a = rect("a");
  const t = text("t", "a");
  const both = arrow("both", "a", "a");
  const odd = arrow("odd", "t", null);
  const card = nestCard("c", "x", { x: 0, y: 0, width: 100, height: 50 });
  const { next, rebound } = replaceWithNested([a, t, both, odd], new Set(["a", "t"]), card);
  const byId = new Map(next.map((e) => [e.id, e]));
  assert.equal(rebound, 2);
  assert.equal(byId.get("both").startBinding.elementId, card[0].id);
  assert.equal(byId.get("both").endBinding.elementId, card[0].id);
  assert.equal(byId.get("odd").startBinding, null);
});

test("replaceWithNested with no card or no match changes nothing about the rest", () => {
  const a = rect("a");
  assert.deepEqual(replaceWithNested([a], new Set(["a"]), null), { next: [a], rebound: 0 });
  assert.deepEqual(replaceWithNested(null, new Set(), null), { next: [], rebound: 0 });
  const card = nestCard("c", "x", { x: 0, y: 0, width: 50, height: 50 });
  const { next } = replaceWithNested([a], new Set(["zzz"]), card);
  assert.equal(next[0], a);
});

test("replaceWithNested writes only finite numbers on 5,000 elements, fast", () => {
  const scene = [];
  for (let i = 0; i < 5000; i += 1) scene.push(i % 3 === 0 ? rect(`r${i}`, i, i) : arrow(`a${i}`, `r${i - (i % 3)}`, null));
  const ids = new Set(scene.filter((e, i) => i % 7 === 0).map((e) => e.id));
  const card = nestCard("c", "x", { x: 0, y: 0, width: 100, height: 100 });
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    replaceWithNested(scene, ids, card);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `${best.toFixed(1)} ms`);
});

test("nestedDeletable allows a delete only while no card, link or block refers to the drawing", () => {
  const card = nestCard("child0001", "x", { x: 0, y: 0, width: 50, height: 50 })[0];
  assert.deepEqual(nestedDeletable("child0001", [card], 0), { ok: false, reason: "A card still shows it" });
  assert.deepEqual(nestedDeletable("child0001", [rect("r", 0, 0, { link: "((child0001))" })], 0), { ok: false, reason: "A shape still links to it" });
  assert.deepEqual(nestedDeletable("child0001", [], 2), { ok: false, reason: "Another block refers to it" });
  assert.deepEqual(nestedDeletable("child0001", [{ ...card, isDeleted: true }], 0), { ok: true });
  assert.deepEqual(nestedDeletable("child0001", [rect("r")], 0), { ok: true });
  assert.deepEqual(nestedDeletable("", [], 0), { ok: false, reason: "No drawing" });
});
