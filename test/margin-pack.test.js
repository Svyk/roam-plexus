import assert from "node:assert/strict";
import test from "node:test";

import { anchorOf, marginOf } from "../src/model/margin.js";
import { packCommands } from "../src/packs/registry.js";
import * as pack from "../src/packs/margin.js";
import { HIGHLIGHTS, anchorsIn, arrowsOf, byId, clip, fakeEnv, fakeRoam, linksOf, noteText, text } from "./helpers-margin.js";


test("pack metadata: the Margin notes group with its four rows", () => {
  const { env } = fakeEnv({ elements: [], selection: [] });
  const rows = pack.commands(env, {});
  assert.deepEqual(rows.map((r) => r.label), ["Link note to highlights", "Draw links from the graph", "Relabel margin link", "Unlink margin link"]);
  const flat = packCommands(env, { packs: [pack], warn: (...a) => assert.fail(a.join(" ")) });
  assert.deepEqual(flat.map((c) => c.id), ["pack.margin.link", "pack.margin.draw", "pack.margin.relabel", "pack.margin.unlink"]);
  assert.equal(rows[0].when.match(clip()), true);
  assert.equal(rows[0].when.match(noteText()), false);
});

test("The paper case: a note, two highlights in one clipping, two labelled links in the graph and two bound arrows in one step", async () => {
  pack.forgetRecentLabels();
  const r = fakeRoam();
  const { env, state } = fakeEnv({
    elements: [clip(), noteText()], selection: ["clipA", "noteEl"],
    answers: [{ pick_0: true, label_0: "contradicts", pick_1: true, label_1: "supports" }],
  });
  const out = await pack.linkNote(env, { roam: r.roam, locks: null });
  assert.equal(out.drawn, 2);
  assert.deepEqual(linksOf(r, "note00001").map((l) => [l.label, l.target]), [["contradicts", "hltea0001"], ["supports", "hlwater01"]]);
  assert.deepEqual(r.log.ops.map((o) => [o.op, o.parent, o.string]), [["create", "note00001", "contradicts:: ((hltea0001))"], ["create", "note00001", "supports:: ((hlwater01))"]]);
  assert.equal(state.applies.length, 1, "one history entry");
  assert.equal(state.applies[0].label, "Link note to highlights");
  const anchors = anchorsIn(state.scene);
  const clipNow = byId(state.scene, "clipA");
  assert.equal(anchors.length, 2);
  for (const a of anchors) {
    assert.equal(a.locked, false, "a locked anchor stays behind when its clipping is dragged");
    assert.deepEqual(a.groupIds, clipNow.groupIds);
  }
  assert.deepEqual(state.scene.slice(0, 3).map((el) => el.id), ["clipA", anchors[0].id, anchors[1].id], "anchors sit right after their clip");
  const arrows = arrowsOf(state.scene);
  assert.equal(arrows.length, 2);
  for (const a of arrows) {
    const m = marginOf(a);
    const anchor = anchors.find((x) => anchorOf(x).uid === m.target);
    assert.equal(a.startBinding.elementId, "noteEl");
    assert.equal(a.endBinding.elementId, anchor.id);
    assert.ok(anchor.boundElements.some((b) => b.id === a.id));
    assert.ok(byId(state.scene, "noteEl").boundElements.some((b) => b.id === a.id));
    const label = state.scene.find((el) => el.containerId === a.id);
    assert.equal(label.text, m.label);
    assert.deepEqual(a.boundElements, [{ id: label.id, type: "text" }]);
  }
  assert.deepEqual(state.applies[0].opts.select.sort(), arrows.map((a) => a.id).sort());
  assert.deepEqual(state.toasts, ["Linked the note to 2 highlights"]);
  assert.deepEqual(pack.recentLabels(), ["supports", "contradicts"]);
});

test("the panel's plan: what a selection offers and what a given answer would write", async () => {
  const r = fakeRoam();
  const { env, state } = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_1: true, label_1: "" }] });
  await pack.linkNote(env, { roam: r.roam, locks: null });
  const fields = state.forms[0].fields;
  assert.deepEqual(fields.map((f) => f.key), ["pick_0", "label_0", "pick_1", "label_1"]);
  assert.deepEqual(fields.filter((f) => f.type === "checkbox").map((f) => [f.label, f.value]), [["Green tea is steeped for two minutes at…", false], ["Water just off the boil scalds the leaves", false]]);
  assert.equal(fields[1].value, "about");
  assert.deepEqual(r.log.ops.map((o) => o.string), ["about:: ((hlwater01))"], "an empty label is the default label");
  assert.equal(anchorsIn(state.scene).length, 1, "only the linked highlight gets an anchor");
});

test("interactive panel: a refused label keeps the panel open with the message, a good one links", async () => {
  const r = fakeRoam();
  const { env } = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], scripted: false });
  const seen = [];
  const openPanel = ({ rows, onSubmit, onClose }) => {
    seen.push(rows.length);
    assert.throws(() => onSubmit({ pick_0: true, label_0: "a::b" }), /has a colon/);
    onSubmit({ pick_0: true, label_0: "supports" });
    onClose();
    return { close() {} };
  };
  const out = await pack.linkNote(env, { roam: r.roam, locks: null, openPanel });
  assert.deepEqual(seen, [2]);
  assert.equal(out.drawn, 1);
  assert.deepEqual(r.log.ops.map((o) => o.string), ["supports:: ((hltea0001))"]);
});

test("a plain text note gets a block under the drawing's Notes first, and the text is tied to it", async () => {
  const r = fakeRoam();
  const plain = text("plain", "Boiling water ruins green tea");
  const { env, state } = fakeEnv({ elements: [clip(), plain], selection: ["clipA", "plain"], answers: [{ pick_0: true, label_0: "about" }] });
  const out = await pack.linkNote(env, { roam: r.roam, locks: null });
  assert.equal(out.made, true);
  assert.deepEqual(r.log.creates.map((c) => [c.parent, c.string]), [["drawing01", "Notes"], ["notes0001", "Boiling water ruins green tea"]]);
  const uid = out.noteUid;
  assert.equal(byId(state.scene, "plain").link, `((${uid}))`);
  assert.deepEqual(linksOf(r, uid).map((l) => [l.label, l.target]), [["about", "hltea0001"]]);
  assert.equal(marginOf(arrowsOf(state.scene)[0]).note, uid);
});

test("linking again adds no second reference and no second arrow", async () => {
  const r = fakeRoam();
  const { env, state } = fakeEnv({
    elements: [clip(), noteText()], selection: ["clipA", "noteEl"],
    answers: [{ pick_0: true, label_0: "supports" }, { pick_0: true, label_0: "supports" }],
  });
  await pack.linkNote(env, { roam: r.roam, locks: null });
  const opsAfterFirst = r.log.ops.length;
  await pack.linkNote(env, { roam: r.roam, locks: null });
  assert.equal(r.log.ops.length, opsAfterFirst, "the plan found the link present");
  assert.equal(arrowsOf(state.scene).length, 1);
  assert.equal(anchorsIn(state.scene).length, 1);
  assert.match(state.toasts.at(-1), /already in the graph/);
});

test("two clippings: one highlight in each", async () => {
  const r = fakeRoam();
  const second = clip("clipB", { x: 100, y: 400 });
  const { env, state } = fakeEnv({ elements: [clip(), second, noteText()], selection: ["clipA", "clipB", "noteEl"], answers: [{ pick_0: true, label_0: "about", pick_1: true, label_1: "about" }] });
  // Both clips show the same page; a highlight listed once is linked once, on the first clip.
  await pack.linkNote(env, { roam: r.roam, locks: null });
  assert.equal(anchorsIn(state.scene).length, 2);
  assert.deepEqual(new Set(anchorsIn(state.scene).map((a) => anchorOf(a).clip)), new Set(["clipA"]));
});

const refusals = [
  ["no note", { elements: [clip()], selection: ["clipA"] }, /Select a note too/],
  ["two notes", { elements: [clip(), noteText(), text("other", "Cups", { link: "((note00002))" })], selection: ["clipA", "noteEl", "other"] }, /only one note/],
  ["no clipping", { elements: [noteText()], selection: ["noteEl"] }, /Select a clipping/],
  ["no highlights", { elements: [clip(), noteText()], selection: ["clipA", "noteEl"], highlights: [] }, /No highlights/],
  ["nothing ticked", { elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: false }] }, /Tick a highlight/],
  ["label refused", { elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: "BT_attrDue" }] }, /reserved name/],
  ["pass-through label", { elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: "Hidden" }], passThrough: ["Hidden"] }, /pass-through/],
  ["note block gone", { elements: [clip(), noteText({ link: "((gone00001))" })], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: "about" }] }, /block is gone/],
];
for (const [name, spec, message] of refusals) {
  test(`refusal, nothing written: ${name}`, async () => {
    const r = fakeRoam({ highlights: spec.highlights ?? HIGHLIGHTS, passThrough: spec.passThrough ?? [] });
    const { env, state } = fakeEnv({ elements: spec.elements, selection: spec.selection, answers: spec.answers ?? [] });
    const out = await pack.linkNote(env, { roam: r.roam, locks: null });
    assert.equal(out, null);
    assert.match(state.toasts.join("|"), message);
    assert.equal(r.log.ops.length, 0);
    assert.equal(r.log.creates.length, 0);
    assert.equal(state.applies.length, 0);
  });
}

test("refusal: the drawing locked by another window writes nothing", async () => {
  const r = fakeRoam();
  const busy = { request: async (_name, opts, cb) => { assert.equal(opts.ifAvailable, true); return cb(null); } };
  const { env, state } = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: "about" }] });
  const out = await pack.linkNote(env, { roam: r.roam, locks: busy });
  assert.equal(out, null);
  assert.match(state.toasts.join("|"), /busy in another window/);
  assert.equal(r.log.ops.length, 0);
  assert.equal(state.applies.length, 0);
});

test("the lock is the drawing's own Web Lock", async () => {
  const r = fakeRoam();
  const names = [];
  const locks = { request: async (name, _opts, cb) => { names.push(name); return cb({ name }); } };
  const { env } = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: "about" }] });
  await pack.linkNote(env, { roam: r.roam, locks });
  assert.deepEqual(names, ["plexus:g:drawing01"]);
});

test("a write that fails is reported and leaves the drawing as it was", async () => {
  const r = fakeRoam();
  r.roam.run = async () => { throw new Error("offline"); };
  const { env, state } = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: "about" }] });
  const out = await pack.linkNote(env, { roam: r.roam, locks: null });
  assert.equal(out, null);
  assert.deepEqual(state.toasts, ["error: Could not write the link to the graph"]);
  assert.equal(state.applies.length, 0);
});

// RPF-1: a plain text note never leaves an orphan block. Notes already holds one block, so "as it was" is checkable.
const withNotes = () => fakeRoam({ blocks: { drawing01: { string: "{{[[excalidraw]]}}", children: ["notes0001"] }, notes0001: { string: "Notes", children: ["old000001"] }, old000001: { string: "Bridges sway in the wind", children: [] } } });
const notesNow = (r) => r.tree.get("notes0001").children.map((u) => r.tree.get(u).string);

test("a plain note whose link write fails leaves Notes as it was and says nothing was linked; a retry makes one note block", async () => {
  const r = withNotes();
  const realRun = r.roam.run;
  let fail = true;
  r.roam.run = async (ops) => { if (fail && ops.some((o) => o.op === "create")) throw new Error("offline"); return realRun(ops); };
  const plain = text("plain", "Tea cools faster in a wide cup");
  const { env, state } = fakeEnv({ elements: [clip(), plain], selection: ["clipA", "plain"], answers: [{ pick_0: true, label_0: "about" }, { pick_0: true, label_0: "about" }] });
  assert.equal(await pack.linkNote(env, { roam: r.roam, locks: null }), null);
  assert.deepEqual(notesNow(r), ["Bridges sway in the wind"]);
  assert.equal(byId(state.scene, "plain").link ?? null, null);
  assert.equal(state.applies.length, 0);
  assert.match(state.toasts.at(-1), /Nothing was linked/);
  fail = false;
  const out = await pack.linkNote(env, { roam: r.roam, locks: null });
  assert.deepEqual(notesNow(r), ["Bridges sway in the wind", "Tea cools faster in a wide cup"]);
  assert.equal(byId(state.scene, "plain").link, `((${out.noteUid}))`);
});

test("a plain note whose scene change fails leaves Notes as it was and says nothing was linked; a retry makes one note block", async () => {
  const r = withNotes();
  const plain = text("plain", "Tea cools faster in a wide cup");
  const { env, state } = fakeEnv({ elements: [clip(), plain], selection: ["clipA", "plain"], answers: [{ pick_0: true, label_0: "about" }, { pick_0: true, label_0: "about" }] });
  const realApply = env.apply;
  env.apply = () => false;
  assert.equal(await pack.linkNote(env, { roam: r.roam, locks: null }), null);
  assert.deepEqual(notesNow(r), ["Bridges sway in the wind"]);
  assert.match(state.toasts.at(-1), /Nothing was linked/);
  env.apply = realApply;
  const out = await pack.linkNote(env, { roam: r.roam, locks: null });
  assert.deepEqual(notesNow(r), ["Bridges sway in the wind", "Tea cools faster in a wide cup"]);
  assert.deepEqual(linksOf(r, out.noteUid).map((l) => [l.label, l.target]), [["about", "hltea0001"]]);
});

test("the scene change runs under the drawing lock", async () => {
  const r = fakeRoam();
  let inside = false;
  const seen = [];
  const locks = { request: async (name, _opts, cb) => { inside = true; try { return await cb({ name }); } finally { inside = false; } } };
  const { env } = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: "about" }] });
  const apply = env.apply;
  env.apply = (...a) => { seen.push(inside); return apply(...a); };
  await pack.linkNote(env, { roam: r.roam, locks });
  assert.deepEqual(seen, [true]);
});

test("the take-back leaves a new note block that has a child this run did not write", async () => {
  const r = withNotes();
  const realRun = r.roam.run;
  const plain = text("plain", "Tea cools faster in a wide cup");
  const { env, state } = fakeEnv({ elements: [clip(), plain], selection: ["clipA", "plain"], answers: [{ pick_0: true, label_0: "about" }] });
  r.roam.run = async (ops) => {
    if (ops.some((o) => o.op === "create")) {
      const noteUid = r.tree.get("notes0001").children.at(-1);
      r.tree.set("other0001", { uid: "other0001", string: "Typed in another window", children: [] });
      r.tree.get(noteUid).children.push("other0001");
      throw new Error("offline");
    }
    return realRun(ops);
  };
  assert.equal(await pack.linkNote(env, { roam: r.roam, locks: null }), null);
  assert.deepEqual(notesNow(r), ["Bridges sway in the wind", "Tea cools faster in a wide cup"]);
  assert.equal(r.log.ops.filter((o) => o.op === "delete").length, 0);
  assert.match(state.toasts.at(-1), /error: /);
});

// RPF-4: a text that already links elsewhere is not a note.
for (const [name, link] of [["a web address", "https://tea.example/brew"], ["a page", "[[Bridges]]"]]) {
  test(`a text whose link is ${name} is refused, keeps its link, and nothing is written`, async () => {
    const r = fakeRoam();
    const linked = text("urlEl", "Brewing guide", { link });
    const { env, state } = fakeEnv({ elements: [clip(), linked], selection: ["clipA", "urlEl"], answers: [{ pick_0: true, label_0: "about" }] });
    assert.equal(await pack.linkNote(env, { roam: r.roam, locks: null }), null);
    assert.deepEqual(state.toasts, ["This text already links elsewhere"]);
    assert.equal(byId(state.scene, "urlEl").link, link);
    assert.equal(state.forms.length, 0);
    assert.equal(r.log.ops.length + r.log.creates.length + state.applies.length, 0);
  });
}
