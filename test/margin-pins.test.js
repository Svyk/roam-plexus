// RPF-5: a clipping's pin block is never the note. A lifted note with no kept anchors links to its clipping's pin; for Link
// note to highlights it is a plain text, and Draw links and marginLinksOf do not read a pin block as a note.
import assert from "node:assert/strict";
import test from "node:test";

import { marginLinksIn, marginOf } from "../src/model/margin.js";
import * as pack from "../src/packs/margin.js";
import { arrowsOf, byId, clip, fakeEnv, fakeRoam, linksOf, text } from "./helpers-margin.js";

const PIN = { string: "{{[[plexus-pin]]: d=pdfblock1 pg=2 f=0.1,0.2,0.5,0.25}} An essay on tea", children: [] };
const pinned = (id, t, y) => text(id, t, { link: "((pin000001))", y });

test("two pinned texts of one clipping, each linked to a different highlight, end as two note blocks with one link each", async () => {
  const r = fakeRoam({ blocks: { pin000001: PIN } });
  const a = pinned("tA", "Steep it briefly", 100);
  const b = pinned("tB", "Cool the water first", 300);
  const one = fakeEnv({ elements: [clip(), a, b], selection: ["clipA", "tA"], answers: [{ pick_0: true, label_0: "about" }] });
  const first = await pack.linkNote(one.env, { roam: r.roam, locks: null });
  assert.equal(first.made, true);
  const two = fakeEnv({ elements: one.state.scene, selection: ["clipA", "tB"], answers: [{ pick_1: true, label_1: "about" }] });
  const second = await pack.linkNote(two.env, { roam: r.roam, locks: null });
  assert.equal(second.made, true);
  assert.notEqual(first.noteUid, second.noteUid);
  assert.deepEqual(r.tree.get("notes0001").children.map((u) => r.tree.get(u).string), ["Steep it briefly", "Cool the water first"]);
  assert.deepEqual(linksOf(r, first.noteUid).map((l) => [l.label, l.target]), [["about", "hltea0001"]]);
  assert.deepEqual(linksOf(r, second.noteUid).map((l) => [l.label, l.target]), [["about", "hlwater01"]]);
  assert.deepEqual(r.tree.get("pin000001").children, [], "nothing is written under the pin block");
  assert.equal(r.log.ops.some((o) => o.parent === "pin000001"), false);
  assert.equal(byId(two.state.scene, "tA").link, `((${first.noteUid}))`);
  assert.equal(byId(two.state.scene, "tB").link, `((${second.noteUid}))`);
  assert.deepEqual(arrowsOf(two.state.scene).map((el) => marginOf(el).note).sort(), [first.noteUid, second.noteUid].sort());
});

test("a pinned text whose clipping is not on the drawing is still a plain text (the pin is known from its block)", async () => {
  const r = fakeRoam({ blocks: { pin000002: { ...PIN }, pin000001: PIN } });
  const away = text("tC", "Use a lid", { link: "((pin000002))" });
  const { env, state } = fakeEnv({ elements: [clip(), away], selection: ["clipA", "tC"], answers: [{ pick_0: true, label_0: "about" }] });
  const out = await pack.linkNote(env, { roam: r.roam, locks: null });
  assert.equal(out.made, true);
  assert.deepEqual(r.tree.get("pin000002").children, []);
  assert.equal(byId(state.scene, "tC").link, `((${out.noteUid}))`);
});

test("Draw links and marginLinksIn do not treat a pin block as a note", async () => {
  // A pin block that an earlier version wrote a link under, and pinned texts on the drawing.
  const r = fakeRoam({ blocks: { pin000001: { ...PIN, children: ["attrpin01"] }, attrpin01: { string: "about:: ((hltea0001))", children: [] } } });
  const { env, state } = fakeEnv({ elements: [clip(), pinned("tA", "Steep it briefly", 100), pinned("tB", "Cool the water first", 300)], selection: [] });
  await pack.drawLinks(env, { roam: r.roam, locks: null });
  assert.equal(arrowsOf(state.scene).length, 0);
  assert.deepEqual(state.toasts, ["No notes tied to blocks on this drawing"]);
  assert.deepEqual(marginLinksIn(state.scene, new Map([["pin000001", r.node("pin000001")]])), []);
});
