import assert from "node:assert/strict";
import test from "node:test";

import {
  applies, formatHotkey, hitRanges, noSelection, prepare, search, sections, selectionSummary, whyNot,
} from "../src/model/command-rank.js";

const el = (id, type, extra = {}) => ({ id, type, isDeleted: false, ...extra });
const SEL = (count, byType = {}) => ({ open: true, count, byType });
const C = (label, extra = {}) => ({ id: label, label, run() {}, ...extra });
const labels = (rows) => rows.map((r) => r.cmd.label);

test("selectionSummary counts selected live elements by type", () => {
  const elements = [el("a", "text"), el("b", "text"), el("c", "rectangle"), el("d", "text", { isDeleted: true }), el("e", "arrow")];
  const counts = ({ selected: _selected, ...rest }) => rest;
  assert.deepEqual(counts(selectionSummary(elements, ["a", "b", "c", "d"])), { open: true, count: 3, byType: { text: 2, rectangle: 1 } });
  assert.deepEqual(selectionSummary(elements, ["a", "b", "c", "d"]).selected.map((e) => e.id), ["a", "b", "c"]);
  assert.deepEqual(counts(selectionSummary(elements, new Set(["e"]))), { open: true, count: 1, byType: { arrow: 1 } });
  assert.deepEqual(counts(selectionSummary(elements, { a: true })), { open: true, count: 1, byType: { text: 1 } });
  assert.deepEqual(counts(selectionSummary([], [])), { open: true, count: 0, byType: {} });
  assert.deepEqual(counts(selectionSummary(undefined, undefined)), { open: true, count: 0, byType: {} });
  assert.deepEqual(noSelection(), { open: false, count: 0, byType: {} });
});

test("applies: unknown, any, and object conditions", () => {
  assert.equal(applies(undefined, SEL(1)), "unknown");
  assert.equal(applies("any", noSelection()), "any");
  assert.equal(applies({ min: 1 }, noSelection()), "no");
  assert.equal(applies({ min: 1 }, SEL(0)), "no");
  assert.equal(applies({ min: 1 }, SEL(1)), "yes");
  assert.equal(applies({}, SEL(3)), "yes");
  assert.equal(applies({ min: 2 }, SEL(1)), "no");
  assert.equal(applies({ min: 1, max: 1 }, SEL(2)), "no");
  assert.equal(applies({ min: 1, types: ["text"] }, SEL(3, { text: 1, rectangle: 2 })), "yes");
  assert.equal(applies({ min: 2, types: ["text"] }, SEL(3, { text: 1, rectangle: 2 })), "no");
  assert.equal(applies({ min: 1, types: ["arrow", "line"] }, SEL(2, { line: 1, text: 1 })), "yes");
  assert.equal(applies({ min: 1, max: 1, types: ["text"] }, SEL(2, { text: 1, rectangle: 1 })), "no");
});

test("whyNot gives short plain reasons", () => {
  assert.equal(whyNot({ min: 1 }, noSelection()), "open a drawing");
  assert.equal(whyNot({ min: 1, types: ["text"] }, SEL(1, { rectangle: 1 })), "select text");
  assert.equal(whyNot({ min: 1, types: ["image"] }, SEL(0)), "select an image");
  assert.equal(whyNot({ min: 1, types: ["frame"] }, SEL(0)), "select a frame");
  assert.equal(whyNot({ min: 1, types: ["arrow", "line"] }, SEL(0)), "select an arrow or line");
  assert.equal(whyNot({ min: 1, types: ["diamond"] }, SEL(0)), "select a shape");
  assert.equal(whyNot({ min: 1 }, SEL(0)), "select a shape");
  assert.equal(whyNot({ min: 2 }, SEL(1)), "select 2 or more");
  assert.equal(whyNot({ min: 1, max: 1 }, SEL(2)), "select fewer");
  assert.ok(whyNot({ min: 1, types: ["a-very-long-type-name-indeed-yes"] }, SEL(0)).length <= 28);
});

test("whyNot never cuts a reason mid-phrase", () => {
  assert.equal(whyNot({ min: 1, types: ["text", "rectangle", "diamond", "ellipse"] }, SEL(0)), "select text or a shape");
  assert.equal(whyNot({ min: 1, types: ["rectangle", "diamond", "ellipse"] }, SEL(0)), "select a shape");
  const long = whyNot({ min: 1, types: ["image", "frame", "arrow", "freedraw", "embeddable"] }, SEL(0));
  assert.ok(long.length <= 28, long);
  assert.ok(long.startsWith("select "), long);
  assert.ok(!long.endsWith(" ") && !long.endsWith("or"), long);
});

test("search ranks prefix, word starts, label contains, then group, keyword or synonym only", () => {
  const prepared = prepare([
    C("Zeta", { group: "draw" }),
    C("Redraw all"),
    C("Quick draw map"),
    C("Draw region"),
    C("Alpha", { keywords: ["draw"] }),
  ]);
  const out = search(prepared, "draw");
  assert.deepEqual(labels(out.rows), ["Draw region", "Quick draw map", "Redraw all", "Zeta", "Alpha"]);
  assert.equal(out.fallback, false);
});

test("search: rows that apply come first inside a rank, then recent rows, then original order; no rows sort last", () => {
  const prepared = prepare([
    C("Tool a", { id: "a", when: { min: 3 } }),
    C("Tool b", { id: "b" }),
    C("Tool c", { id: "c", when: { min: 1 } }),
    C("Tool d", { id: "d", when: "any" }),
    C("Tool e", { id: "e" }),
  ]);
  const out = search(prepared, "tool", { sel: SEL(1, {}), recentIds: ["e"] });
  assert.deepEqual(labels(out.rows), ["Tool c", "Tool e", "Tool b", "Tool d", "Tool a"]);
  const plain = search(prepare([C("B tool"), C("A tool"), C("C tool")]), "tool");
  assert.deepEqual(labels(plain.rows), ["B tool", "A tool", "C tool"]);
});

test("search: a worse rank still beats a better apply state", () => {
  const prepared = prepare([C("Xtool", { when: { min: 1 } }), C("Tool", { when: { min: 5 } })]);
  assert.deepEqual(labels(search(prepared, "tool", { sel: SEL(1) }).rows), ["Tool", "Xtool"]);
});

test("search: every token must be in the haystack, order free", () => {
  const prepared = prepare([C("Reverse arrows", { group: "Arrows", keywords: ["flip", "swap"] }), C("Clear crop cache")]);
  assert.deepEqual(labels(search(prepared, "flip arrows").rows), ["Reverse arrows"]);
  assert.deepEqual(labels(search(prepared, "flip crop").rows), []);
  assert.equal(search(prepared, "").rows.length, 2);
});

test("synonyms widen the haystack, both directions", () => {
  const prepared = prepare([C("Change colours"), C("Resize to fit"), C("Duplicate"), C("Delete forever")]);
  assert.deepEqual(labels(search(prepared, "color").rows), ["Change colours"]);
  assert.deepEqual(labels(search(prepared, "colour").rows), ["Change colours"]);
  assert.deepEqual(labels(search(prepared, "scale").rows), ["Resize to fit"]);
  assert.deepEqual(labels(search(prepared, "clone").rows), ["Duplicate"]);
  assert.deepEqual(labels(search(prepared, "remove").rows), ["Delete forever"]);
  assert.deepEqual(labels(search(prepare([C("Create picture")]), "image").rows), ["Create picture"]);
});

test("fallback: letters in order, best 12, flagged", () => {
  const prepared = prepare(Array.from({ length: 30 }, (_, i) => C(`New drawing ${i}`)));
  const out = search(prepared, "nwdrg");
  assert.equal(out.fallback, true);
  assert.equal(out.rows.length, 12);
  assert.deepEqual(search(prepared, "zzzq"), { rows: [], fallback: false });
  const closest = search(prepare([C("alpha x x x omega"), C("alpha omega")]), "alomg");
  assert.deepEqual(labels(closest.rows), ["alpha omega", "alpha x x x omega"]);
  assert.equal(closest.fallback, true);
});

test("sections: selection, pinned, recent, then groups in order, each row once", () => {
  const cmds = [
    C("A1", { id: "a1", group: "Alpha" }),
    C("B1", { id: "b1", group: "Beta", when: { min: 1 } }),
    C("B2", { id: "b2", group: "Beta", when: { min: 3 } }),
    C("G1", { id: "g1", group: "Gamma" }),
    C("N1", { id: "n1" }),
    C("A2", { id: "a2", group: "Alpha", when: { min: 1 } }),
  ];
  const prepared = prepare(cmds);
  const out = sections(prepared, { sel: SEL(1, {}), pinnedIds: ["n1", "ghost", "a2"], recentIds: ["a2", "g1", "a1"], groupOrder: ["Gamma", "Alpha"] });
  assert.deepEqual(out.map((s) => s.title), ["For this selection", "Pinned", "Recent", "Beta"]);
  assert.deepEqual(out.map((s) => labels(s.rows)), [["A2", "B1"], ["N1"], ["G1", "A1"], ["B2"]]);
  const seen = out.flatMap((s) => labels(s.rows));
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(seen.length, 6);
});

test("sections: no selection section without a selection; caps; groupOrder then first seen; More last", () => {
  const cmds = [
    C("L1", { id: "l1" }),
    ...Array.from({ length: 15 }, (_, i) => C(`P${i}`, { id: `p${i}`, group: "Zed" })),
    ...Array.from({ length: 10 }, (_, i) => C(`S${i}`, { id: `s${i}`, group: "Sel", when: { min: 1 } })),
    C("O1", { id: "o1", group: "Other" }),
  ];
  const prepared = prepare(cmds);
  const none = sections(prepared, { sel: SEL(0), groupOrder: ["Sel"] });
  assert.deepEqual(none.map((s) => s.title), ["Sel", "Zed", "Other", "More"]);
  const withSel = sections(prepared, { sel: SEL(2), pinnedIds: cmds.slice(1, 16).map((c) => c.id), recentIds: cmds.slice(16, 25).map((c) => c.id) });
  assert.equal(withSel[0].title, "For this selection");
  assert.equal(withSel[0].rows.length, 8);
  const pinned = withSel.find((s) => s.title === "Pinned");
  assert.equal(pinned.rows.length, 12);
  const recent = withSel.find((s) => s.title === "Recent");
  assert.ok(recent.rows.length <= 6);
  assert.equal(withSel.flatMap((s) => s.rows).length, cmds.length);
});

test("sections: recent rows that apply lead the selection section", () => {
  const cmds = [C("X1", { id: "x1", when: { min: 1 } }), C("X2", { id: "x2", when: { min: 1 } }), C("X3", { id: "x3", when: { min: 1 } })];
  const out = sections(prepare(cmds), { sel: SEL(1), recentIds: ["x3", "x2"] });
  assert.deepEqual(labels(out[0].rows), ["X3", "X2", "X1"]);
  assert.equal(out.length, 1);
});

test("formatHotkey uses Mac symbols in the order control, option, shift, command", () => {
  assert.equal(formatHotkey("Shift+Option+R", true), "⌥⇧R");
  assert.equal(formatHotkey("Cmd+Shift+k", true), "⇧⌘K");
  assert.equal(formatHotkey("Ctrl+Alt+Shift+Cmd+Enter", true), "⌃⌥⇧⌘Enter");
  assert.equal(formatHotkey("Shift+Option+R", false), "Shift+Option+R");
  assert.equal(formatHotkey("", true), "");
  assert.equal(formatHotkey(undefined, true), "");
});

test("hitRanges merges token matches and prefers word starts", () => {
  assert.deepEqual(hitRanges("Clear crop cache", ["cl", "ca"]), [[0, 2], [11, 13]]);
  assert.deepEqual(hitRanges("Redraw draw", ["draw"]), [[7, 11]]);
  assert.deepEqual(hitRanges("Open map", ["op", "pen"]), [[0, 4]]);
  assert.deepEqual(hitRanges("Open map", ["zz"]), []);
  assert.deepEqual(hitRanges("Open map", []), []);
});

test("when.requires: every entry needs its own count, and whyNot names the missing kind", async () => {
  const { applies, whyNot, selectionSummary, publicWhen } = await import("../src/model/command-rank.js");
  const when = {
    min: 1, types: ["image"],
    requires: [{ types: ["image"], min: 1, max: 1 }, { types: ["rectangle", "ellipse"], min: 1, match: (el) => el.width > 0 }],
  };
  const el = (id, type, width = 10) => ({ id, type, width, isDeleted: false });
  const sel = (...list) => selectionSummary(list, list.map((e) => e.id));
  assert.equal(applies(when, sel(el("i", "image"), el("r", "rectangle"))), "yes");
  assert.equal(applies(when, sel(el("i", "image"), el("r", "ellipse"), el("t", "text"))), "yes");
  assert.equal(applies(when, sel(el("i", "image"))), "no");
  assert.equal(applies(when, sel(el("i", "image"), el("j", "image"), el("r", "rectangle"))), "no");
  assert.equal(applies(when, sel(el("i", "image"), el("r", "rectangle", 0))), "no");
  assert.equal(applies(when, sel(el("r", "rectangle"))), "no");
  assert.equal(applies(when, { open: false, count: 0, byType: {} }), "no");
  assert.equal(whyNot(when, sel(el("i", "image"))), "select a shape");
  assert.equal(applies({ min: 1, requires: [] }, sel(el("i", "image"))), "yes");
  assert.equal(applies({ min: 1, requires: [null, 3] }, sel(el("i", "image"))), "yes");
  assert.equal(publicWhen(when).requires.length, 2);
});
