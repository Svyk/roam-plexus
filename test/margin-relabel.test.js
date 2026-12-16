import assert from "node:assert/strict";
import test from "node:test";

import { marginOf } from "../src/model/margin.js";
import * as pack from "../src/packs/margin.js";
import { anchorsIn, arrowsOf, clip, fakeEnv, fakeRoam, linksOf, noteText } from "./helpers-margin.js";

// One linked note: `supports:: ((hltea0001))` in the graph and its arrow on the drawing.
async function linked({ blocks, answers = [], label = "supports" } = {}) {
  const r = fakeRoam({ blocks: { note00001: { string: "Steeping time matters", children: [] }, ...blocks } });
  const t = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: label }, ...answers] });
  await pack.linkNote(t.env, { roam: r.roam, locks: null });
  const arrow = arrowsOf(t.state.scene)[0];
  r.log.ops.length = 0;
  t.state.applies.length = 0;
  t.state.toasts.length = 0;
  return { r, ...t, arrow, select: (ids) => { t.env.selected = () => t.state.scene.filter((el) => ids.includes(el.id)); } };
}

test("Relabel moves the value in the graph with planRelabel and changes the arrow's record and label text", async () => {
  const s = await linked({ answers: [{ label: "contradicts" }] });
  s.select([s.arrow.id]);
  const out = await pack.relabelLink(s.env, { roam: s.r.roam, locks: null });
  assert.equal(out.writes, 2);
  assert.deepEqual(s.r.log.ops.map((o) => [o.op, o.string ?? ""]), [["delete", ""], ["create", "contradicts:: ((hltea0001))"]], "the core's plan, run as given");
  assert.deepEqual(linksOf(s.r, "note00001").map((l) => [l.label, l.target]), [["contradicts", "hltea0001"]]);
  assert.equal(s.state.forms.at(-1).fields[0].value, "supports", "the form starts from the current label");
  assert.equal(s.state.applies.length, 1);
  const arrow = s.state.scene.find((el) => el.id === s.arrow.id);
  assert.equal(marginOf(arrow).label, "contradicts");
  assert.equal(s.state.scene.find((el) => el.containerId === arrow.id).text, "contradicts");
  assert.equal(arrow.endBinding.elementId, s.arrow.endBinding.elementId, "still bound to the same anchor");
});

test("Relabel works from the selected label text too, and refuses a bad label without writing", async () => {
  const s = await linked({ answers: [{ label: "quote" }] });
  const label = s.state.scene.find((el) => el.containerId === s.arrow.id);
  s.select([label.id]);
  assert.equal(await pack.relabelLink(s.env, { roam: s.r.roam, locks: null }), null);
  assert.match(s.state.toasts.join("|"), /reserved name/);
  assert.equal(s.r.log.ops.length, 0);
  assert.equal(s.state.applies.length, 0);
});

test("Unlink removes the reference with planUnlink and the arrow with its label; the note and the anchor stay", async () => {
  const s = await linked();
  s.select([s.arrow.id]);
  const out = await pack.unlinkLink(s.env, { roam: s.r.roam, locks: null });
  assert.equal(out.writes, 1);
  assert.deepEqual(s.r.log.ops.map((o) => o.op), ["delete"]);
  assert.deepEqual(linksOf(s.r, "note00001"), []);
  assert.ok(s.r.tree.has("note00001"), "the note block is never deleted");
  assert.equal(arrowsOf(s.state.scene).length, 0);
  assert.equal(s.state.scene.filter((el) => !el.isDeleted && el.containerId === s.arrow.id).length, 0);
  const anchor = anchorsIn(s.state.scene)[0];
  assert.equal((anchor.boundElements ?? []).some((b) => b.id === s.arrow.id), false);
  assert.deepEqual(s.state.toasts, ["Unlinked"]);
});

test("Unlink refuses an attribute with other content and says to edit it in the outline", async () => {
  // The link block has a child that is not quote:: — removing the last reference would turn it into a value.
  const s = await linked();
  const attr = s.r.tree.get("note00001").children[0];
  s.r.tree.set("kid000001", { uid: "kid000001", string: "((hlwater01))", children: [] });
  s.r.tree.get(attr).children.push("kid000001");
  s.select([s.arrow.id]);
  assert.equal(await pack.unlinkLink(s.env, { roam: s.r.roam, locks: null }), null);
  assert.deepEqual(s.state.toasts, ["This attribute has other content; edit it in the outline"]);
  assert.equal(s.r.log.ops.length, 0);
  assert.equal(arrowsOf(s.state.scene).length, 1, "the arrow stays");
});

test("Deleting a margin arrow on the canvas alone leaves the graph untouched", async () => {
  const s = await linked();
  s.state.scene = s.state.scene.map((el) => (el.id === s.arrow.id ? { ...el, isDeleted: true } : el));
  assert.deepEqual(linksOf(s.r, "note00001").map((l) => l.target), ["hltea0001"]);
  assert.equal(s.r.log.ops.length, 0);
});

test("Unlink of a link already gone from the graph removes the arrow and says so; Relabel refuses it", async () => {
  const s = await linked({ answers: [{ label: "other" }] });
  const attr = s.r.tree.get("note00001").children[0];
  s.r.tree.get("note00001").children = [];
  s.r.tree.delete(attr);
  s.select([s.arrow.id]);
  assert.equal(await pack.relabelLink(s.env, { roam: s.r.roam, locks: null }), null);
  assert.match(s.state.toasts.at(-1), /no longer in the graph/);
  await pack.unlinkLink(s.env, { roam: s.r.roam, locks: null });
  assert.equal(s.r.log.ops.length, 0);
  assert.equal(arrowsOf(s.state.scene).length, 0);
  assert.match(s.state.toasts.at(-1), /not in the graph any more/);
});

test("refusals: no margin arrow selected, drawing busy", async () => {
  const s = await linked({ answers: [{ label: "x" }] });
  s.select(["noteEl"]);
  assert.equal(await pack.relabelLink(s.env, { roam: s.r.roam, locks: null }), null);
  assert.equal(await pack.unlinkLink(s.env, { roam: s.r.roam, locks: null }), null);
  assert.deepEqual(s.state.toasts, ["Select one margin arrow first", "Select one margin arrow first"]);
  const busy = { request: async (_n, _o, cb) => cb(null) };
  s.select([s.arrow.id]);
  assert.equal(await pack.unlinkLink(s.env, { roam: s.r.roam, locks: busy }), null);
  assert.match(s.state.toasts.at(-1), /busy in another window/);
  assert.equal(s.r.log.ops.length, 0);
  assert.equal(arrowsOf(s.state.scene).length, 1);
});
