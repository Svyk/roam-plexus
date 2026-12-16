// RPF-2: one arrow per link, also for two span links (same note, target and label, different quote:: children).
import assert from "node:assert/strict";
import test from "node:test";

import { MARGIN_KEY, linkForArrow, marginLinksIn, marginOf } from "../src/model/margin.js";
import * as pack from "../src/packs/margin.js";
import { arrowsOf, clip, fakeEnv, fakeRoam, linksOf, noteText } from "./helpers-margin.js";

const TWO_QUOTES = {
  note00001: { string: "Steeping time matters more than heat", children: ["attr00001", "attr00002"] },
  attr00001: { string: "about:: ((hltea0001))", children: ["quote0001"] },
  quote0001: { string: "quote:: Green tea is steeped", children: [] },
  attr00002: { string: "about:: ((hltea0001))", children: ["quote0002"] },
  quote0002: { string: "quote:: two minutes at most", children: [] },
};
const linkRows = (r) => linksOf(r, "note00001").map((l) => [l.label, l.quote]);
const trees = (r) => new Map([["note00001", r.node("note00001")]]);
const onCanvas = (r, scene) => marginLinksIn(scene, trees(r)).map((l) => [l.label, l.quote, l.onCanvas]);
const arrowFor = (scene, quote) => arrowsOf(scene).find((a) => marginOf(a).quote === quote);
// An arrow as saved before this change: the margin record without the quote field.
const legacy = (el) => {
  const { note, target, label } = el.customData.plexus[MARGIN_KEY];
  return { ...el, customData: { ...el.customData, plexus: { ...el.customData.plexus, [MARGIN_KEY]: { note, target, label } } } };
};

async function drawn({ blocks = TWO_QUOTES, elements = [clip(), noteText()], selection = [] } = {}) {
  const r = fakeRoam({ blocks });
  const t = fakeEnv({ elements, selection });
  await pack.drawLinks(t.env, { roam: r.roam, locks: null });
  t.state.toasts.length = 0;
  t.state.applies.length = 0;
  return { r, ...t, select: (ids) => { t.env.selected = () => t.state.scene.filter((el) => !el.isDeleted && ids.includes(el.id)); } };
}

test("two quotes on one block with one label give two arrows, each carrying its quote; a second run draws nothing", async () => {
  const s = await drawn();
  const arrows = arrowsOf(s.state.scene);
  assert.equal(arrows.length, 2);
  assert.deepEqual(arrows.map((a) => marginOf(a).quote).sort(), ["Green tea is steeped", "two minutes at most"]);
  assert.deepEqual(onCanvas(s.r, s.state.scene), [["about", "Green tea is steeped", true], ["about", "two minutes at most", true]]);
  await pack.drawLinks(s.env, { roam: s.r.roam, locks: null });
  assert.equal(arrowsOf(s.state.scene).length, 2);
  assert.match(s.state.toasts.at(-1), /Drew 0 links, 2 already drawn/);
});

test("a whole-block link's arrow has no quote field", async () => {
  const s = await drawn({ blocks: { note00001: { string: "Steeping", children: ["attr00001"] }, attr00001: { string: "about:: ((hltea0001))", children: [] } } });
  const [arrow] = arrowsOf(s.state.scene);
  assert.equal("quote" in arrow.customData.plexus[MARGIN_KEY], false);
});

test("Unlink on one of the two arrows removes exactly its link and its arrow", async () => {
  const s = await drawn();
  const second = arrowFor(s.state.scene, "two minutes at most");
  s.select([second.id]);
  await pack.unlinkLink(s.env, { roam: s.r.roam, locks: null });
  assert.deepEqual(linkRows(s.r), [["about", "Green tea is steeped"]]);
  assert.deepEqual(arrowsOf(s.state.scene).map((a) => marginOf(a).quote), ["Green tea is steeped"]);
  assert.deepEqual(s.state.toasts, ["Unlinked"]);
});

test("Relabel on one changes exactly its link and every arrow of it", async () => {
  // Two elements tied to the same note, both selected: Draw links gives each link two arrows.
  const twin = noteText({ id: "noteEl2", y: 300 });
  const s = await drawn({ elements: [clip(), noteText(), twin], selection: ["noteEl", "noteEl2"] });
  assert.equal(arrowsOf(s.state.scene).length, 4);
  const pick = arrowsOf(s.state.scene).find((a) => marginOf(a).quote === "two minutes at most" && a.startBinding.elementId === "noteEl");
  s.select([pick.id]);
  s.env.form = async () => ({ label: "contradicts" });
  await pack.relabelLink(s.env, { roam: s.r.roam, locks: null });
  assert.deepEqual(linkRows(s.r), [["about", "Green tea is steeped"], ["contradicts", "two minutes at most"]]);
  const rows = arrowsOf(s.state.scene).map((a) => [a.startBinding.elementId, marginOf(a).label, marginOf(a).quote, s.state.scene.find((el) => el.containerId === a.id).text]);
  assert.deepEqual(rows.sort(), [
    ["noteEl", "about", "Green tea is steeped", "about"],
    ["noteEl", "contradicts", "two minutes at most", "contradicts"],
    ["noteEl2", "about", "Green tea is steeped", "about"],
    ["noteEl2", "contradicts", "two minutes at most", "contradicts"],
  ]);
  assert.equal(s.state.applies.length, 1, "one history entry");
  assert.deepEqual(onCanvas(s.r, s.state.scene).map((x) => x[2]), [true, true]);
});

test("an arrow saved without the quote field matches the whole-block link when there is one", async () => {
  const blocks = {
    note00001: { string: "Steeping", children: ["attr00001", "attr00002"] },
    attr00001: { string: "about:: ((hltea0001))", children: ["quote0001"] },
    quote0001: { string: "quote:: Green tea is steeped", children: [] },
    attr00002: { string: "about:: ((hltea0001))", children: [] },
  };
  const s = await drawn({ blocks: { note00001: { string: "Steeping", children: ["attr00002"] }, attr00002: blocks.attr00002 } });
  // The old drawing: one arrow for the whole-block link, saved without the field. Then the span link is added in the outline.
  s.state.scene = s.state.scene.map((el) => (marginOf(el) ? legacy(el) : el));
  for (const [uid, b] of Object.entries(blocks)) s.r.tree.set(uid, { uid, string: b.string, children: [...b.children] });
  const old = arrowsOf(s.state.scene)[0];
  assert.deepEqual(onCanvas(s.r, s.state.scene), [["about", "Green tea is steeped", false], ["about", null, true]]);
  await pack.drawLinks(s.env, { roam: s.r.roam, locks: null });
  assert.strictEqual(s.state.scene.find((el) => el.id === old.id), old, "the old arrow is left exactly as it was");
  assert.equal(arrowsOf(s.state.scene).length, 2);
  s.select([old.id]);
  await pack.unlinkLink(s.env, { roam: s.r.roam, locks: null });
  assert.deepEqual(linkRows(s.r), [["about", "Green tea is steeped"]]);
});

const ONE_SPAN = {
  note00001: { string: "Steeping", children: ["attr00001"] },
  attr00001: { string: "about:: ((hltea0001))", children: ["quote0001"] },
  quote0001: { string: "quote:: Green tea is steeped", children: [] },
};

test("an arrow saved without the quote field never matches a span link, and the drawing still opens and saves unchanged", async () => {
  const s = await drawn({ blocks: ONE_SPAN });
  const first = arrowFor(s.state.scene, "Green tea is steeped");
  s.state.scene = s.state.scene.map((el) => (el.id === first.id ? legacy(el) : el));
  const old = s.state.scene.find((el) => el.id === first.id);
  const links = linksOf(s.r, "note00001");
  assert.equal(links.length, 1);
  assert.equal(linkForArrow(marginOf(old), links), null);
  assert.deepEqual(onCanvas(s.r, s.state.scene), [["about", "Green tea is steeped", false]]);
  await pack.drawLinks(s.env, { roam: s.r.roam, locks: null });
  assert.strictEqual(s.state.scene.find((el) => el.id === first.id), old, "the old arrow is left exactly as it was");
});

// The whole-block link leaves the graph; its arrow stays on the drawing, the span link of the same target and label stays too.
async function leftover() {
  const s = await drawn({ blocks: { note00001: { string: "Steeping", children: ["attr00001", "attr00002"] }, attr00001: TWO_QUOTES.attr00001, quote0001: TWO_QUOTES.quote0001, attr00002: { string: "about:: ((hltea0001))", children: [] } } });
  const whole = arrowsOf(s.state.scene).find((a) => marginOf(a).quote == null);
  const span = arrowFor(s.state.scene, "Green tea is steeped");
  assert.ok(whole && span);
  s.r.tree.set("note00001", { uid: "note00001", string: "Steeping", children: ["attr00001"] });
  s.r.tree.delete("attr00002");
  return { s, whole, span };
}

test("Unlink on a leftover whole-block arrow leaves the span link, its quote and its arrow alone", async () => {
  const { s, whole, span } = await leftover();
  s.select([whole.id]);
  await pack.unlinkLink(s.env, { roam: s.r.roam, locks: null });
  assert.deepEqual(linkRows(s.r), [["about", "Green tea is steeped"]]);
  assert.equal(s.r.node("quote0001").string, "quote:: Green tea is steeped");
  assert.ok(s.state.scene.find((el) => el.id === span.id && !el.isDeleted), "the span link's arrow is still on the drawing");
  assert.ok(!s.state.scene.find((el) => el.id === whole.id && !el.isDeleted), "the leftover arrow is removed");
  assert.deepEqual(s.state.toasts, ["The link was not in the graph any more; removed the arrow"]);
});

test("Relabel on a leftover whole-block arrow changes nothing in the graph", async () => {
  const { s, whole } = await leftover();
  s.select([whole.id]);
  s.env.form = async () => ({ label: "contradicts" });
  await pack.relabelLink(s.env, { roam: s.r.roam, locks: null });
  assert.deepEqual(linkRows(s.r), [["about", "Green tea is steeped"]]);
  assert.deepEqual(s.state.toasts, ["This link is no longer in the graph. Run Draw links from the graph"]);
});
