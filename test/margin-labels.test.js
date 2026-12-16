import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  buildMarginArrow, marginLinksIn, marginOf, noteElements, noteOf, panelPlan, panelRows, removeArrowPatches, selectedMarginArrow,
} from "../src/model/margin.js";
import { clip, noteText, text } from "./helpers-margin.js";

const ROWS = [{ uid: "hltea0001", clipId: "clipA" }, { uid: "hlwater01", clipId: "clipA" }];
let n = 0;
const newId = () => `lb${++n}`;

test("panelPlan: an empty label is `about`, and each refused label refuses the whole answer with the reason", () => {
  assert.deepEqual(panelPlan(ROWS, { pick_0: true, label_0: "  ", pick_1: true, label_1: "supports" }), {
    ok: true, picks: [{ uid: "hltea0001", clipId: "clipA", label: "about" }, { uid: "hlwater01", clipId: "clipA", label: "supports" }],
  });
  const refused = (label, opts) => panelPlan(ROWS, { pick_0: true, label_0: "about", pick_1: true, label_1: label }, opts);
  assert.match(refused("quote").message, /reserved name/);
  assert.match(refused("BT_attrDue").message, /reserved name/);
  assert.match(refused("x".repeat(61)).message, /longer than 60/);
  assert.match(refused("a::b").message, /colon/);
  assert.match(refused("Steeping", { passThrough: ["Steeping"] }).message, /pass-through/);
  assert.equal(refused("x".repeat(60)).ok, true);
  assert.deepEqual(panelPlan(ROWS, { label_0: "about" }), { ok: false, message: "Tick a highlight first" });
});

test("panelRows lists painted highlights once, in order, and ticks a lone one", () => {
  const c = { el: { id: "clipA" }, highlights: [{ uid: "hltea0001", text: "Green tea is steeped" }, { uid: "hlgone001", text: "not painted" }], paint: [{ uid: "hltea0001", fill: "#ff0" }] };
  assert.deepEqual(panelRows([c, c]).map((r) => [r.uid, r.ticked]), [["hltea0001", true]]);
});

test("noteOf: one text or block-tied shape is the note; clips, arrows, bound and locked text are not", () => {
  const box = { ...baseElement("boxEl", "rectangle", 0, 0, 100, 60), link: "((note00002))" };
  const bound = text("boundEl", "label", { containerId: "boxEl" });
  const locked = text("lockedEl", "fixed", { locked: true });
  const arrow = baseElement("arrEl", "arrow", 0, 0, 10, 10);
  const all = [clip(), noteText(), box, bound, locked, arrow];
  assert.deepEqual(noteOf(all, [clip(), noteText(), bound, locked, arrow]).uid, "note00001");
  assert.deepEqual(noteOf(all, [box]).uid, "note00002");
  assert.equal(noteOf(all, [text("free", "a thought")]).uid, null);
  assert.deepEqual(noteOf(all, [clip(), locked, bound]), { error: "none" });
  assert.deepEqual(noteOf(all, [noteText(), box]), { error: "many" });
});

test("noteElements leaves out pen strokes, as noteOf does", () => {
  const pen = { ...baseElement("penEl", "freedraw", 0, 0, 40, 40), link: "((note00003))" };
  const found = noteElements([noteText(), pen]);
  assert.deepEqual([...found.keys()], ["note00001"]);
});

test("buildMarginArrow binds both ends, carries the record and a bound label; removeArrowPatches undoes the ends", () => {
  const note = noteText();
  const target = { ...baseElement("anc1", "rectangle", 100, 400, 80, 20), customData: { plexus: { hl: { uid: "hltea0001", clip: "clipA", r: [0, 0, 1, 1] } } } };
  const made = buildMarginArrow(note, target, { note: "note00001", target: "hltea0001", label: "supports", newId });
  assert.equal(made.arrow.startBinding.elementId, "noteEl");
  assert.equal(made.arrow.endBinding.elementId, "anc1");
  assert.deepEqual(marginOf(made.arrow), { note: "note00001", target: "hltea0001", label: "supports" });
  assert.equal(made.text.containerId, made.arrow.id);
  assert.equal(made.text.text, "supports");
  assert.deepEqual(made.arrow.boundElements, [{ id: made.text.id, type: "text" }]);
  assert.deepEqual(selectedMarginArrow([made.arrow, made.text], [made.text])?.arrow.id, made.arrow.id);

  const ends = [{ ...note, boundElements: [{ id: made.arrow.id, type: "arrow" }] }, { ...target, boundElements: [{ id: made.arrow.id, type: "arrow" }, { id: "other", type: "arrow" }] }];
  const patches = removeArrowPatches([...ends, made.arrow, made.text], made.arrow);
  assert.equal(patches.get(made.arrow.id).isDeleted, true);
  assert.equal(patches.get(made.text.id).isDeleted, true);
  assert.equal(patches.get("noteEl").boundElements, null);
  assert.deepEqual(patches.get("anc1").boundElements, [{ id: "other", type: "arrow" }]);
  assert.equal(marginOf({ ...made.arrow, isDeleted: true }), null);
  assert.equal(marginOf({ ...made.arrow, type: "line" }), null);
});

test("marginLinksIn reads with the user's pass-through names and compares labels as written", () => {
  const tree = { uid: "note00001", string: "Steeping", order: 0, children: [
    { uid: "a1", string: "supports:: ((hltea0001))", order: 0, children: [] },
    { uid: "a2", string: "Source:: ((hlwater01))", order: 1, children: [] },
  ] };
  const arrow = { ...baseElement("m1", "arrow", 0, 0, 10, 10), customData: { plexus: { margin: { note: "note00001", target: "hltea0001", label: "Supports" } } } };
  const trees = new Map([["note00001", tree]]);
  assert.deepEqual(marginLinksIn([arrow], trees).map((l) => [l.label, l.onCanvas]), [["supports", false], ["Source", false]]);
  assert.deepEqual(marginLinksIn([arrow], trees, { passThrough: ["Source"] }).map((l) => l.target), ["hltea0001"]);
});

test("noteOf: a text that links to a web address or a page is not a note", () => {
  const url = text("url", "Brewing guide", { link: "https://tea.example/brew" });
  const page = text("page", "Bridges", { link: "[[Bridges]]" });
  assert.deepEqual(noteOf([url], [url]), { error: "elsewhere" });
  assert.deepEqual(noteOf([page], [clip(), page]), { error: "elsewhere" });
  assert.equal(noteOf([url, noteText()], [url, noteText()]).uid, "note00001", "another note in the selection is still the note");
});
