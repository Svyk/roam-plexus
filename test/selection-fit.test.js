import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { applies, prepare, publicWhen, sections, selectionSummary, whyNot } from "../src/model/command-rank.js";
import { DEFAULT_ACTIONS, kindOf } from "../src/model/selection-bar-tools.js";
import { PACKS } from "../src/packs/index.js";
import { packCommands } from "../src/packs/registry.js";

// Row construction only reads settings; every other env member is looked up when a row runs.
const env = new Proxy(function fake() {}, {
  get: (_t, key) => (key === "settings" ? () => ({}) : env),
  apply: () => env,
});

const rows = packCommands(env, { warn: () => {}, packs: PACKS });
const prepared = prepare(rows);

const el = (id, type, extra = {}) => ({ id, type, x: 0, y: 0, width: 100, height: 60, isDeleted: false, ...extra });
const top = (elements, opts = {}) => {
  const ids = new Set(elements.map((e) => e.id));
  const sel = selectionSummary(elements, ids);
  const list = sections(prepared, { sel, leadIds: DEFAULT_ACTIONS[kindOf(sel)] ?? [], ...opts });
  const section = list.find((s) => s.title === "For this selection");
  return section ? section.rows.map((r) => r.cmd) : [];
};
const labels = (cmds) => cmds.map((c) => c.label);

test("three plain shapes list align, spacing and connect rows first and no embed row", () => {
  const cmds = top([el("a", "rectangle"), el("b", "ellipse"), el("c", "diamond")]);
  assert.deepEqual(labels(cmds).slice(0, 2), ["Align left", "Align top"]);
  assert.equal(cmds[2].id, "pack.spacing.space-evenly");
  assert.equal(cmds[3].id, "pack.connectors.connect");
  assert.equal(cmds[4].id, "pack.layout.auto");
  assert.ok(!cmds.some((c) => c.pack === "embedtools"));
});

test("one plain rectangle gets no embed row", () => {
  const cmds = top([el("a", "rectangle")]);
  assert.ok(cmds.length > 0);
  assert.ok(!cmds.some((c) => c.pack === "embedtools"));
});

test("one card embed gets the embed rows", () => {
  const card = el("a", "rectangle", { customData: { plexus: { embed: "((abcdefghi))" } } });
  const cmds = top([card]);
  assert.ok(cmds.some((c) => c.id === "pack.embedtools.details"));
  const listed = rows.filter((r) => r.pack === "embedtools" && r.when.match);
  assert.ok(listed.length >= 6);
  for (const r of listed) assert.equal(applies(r.when, selectionSummary([card], new Set(["a"]))), "yes", r.id);
});

test("two texts and two lines list their join rows in the first five", () => {
  const texts = top([el("a", "text"), el("b", "text")]).slice(0, 5);
  assert.ok(labels(texts).includes("Join texts"), labels(texts).join(", "));
  const lines = top([el("a", "line", { points: [[0, 0], [50, 0]] }), el("b", "line", { points: [[0, 0], [50, 0]] })]).slice(0, 5);
  assert.ok(labels(lines).includes("Join lines"), labels(lines).join(", "));
});

test("recent rows lead, at most three, then the lead ids", () => {
  const elements = [el("a", "rectangle"), el("b", "ellipse"), el("c", "diamond")];
  const recent = ["pack.layout.auto", "pack.spacing.space-evenly", "pack.align.left", "pack.align.top"];
  const cmds = top(elements, { recentIds: recent });
  assert.deepEqual(cmds.slice(0, 3).map((c) => c.id), recent.slice(0, 3));
  assert.equal(cmds[3].id, "pack.align.top");
  assert.equal(new Set(cmds).size, cmds.length);
  assert.ok(cmds.length <= 8);
});

test("match narrows which selected elements count", () => {
  const when = { min: 1, types: ["rectangle"], match: (e) => e.customData?.mark === true };
  const plain = selectionSummary([el("a", "rectangle")], new Set(["a"]));
  const marked = selectionSummary([el("a", "rectangle", { customData: { mark: true } })], new Set(["a"]));
  const mixed = selectionSummary([el("a", "rectangle"), el("b", "rectangle", { customData: { mark: true } })], new Set(["a", "b"]));
  assert.equal(applies(when, plain), "no");
  assert.equal(applies(when, marked), "yes");
  assert.equal(applies(when, mixed), "yes");
  assert.equal(applies({ ...when, min: 2 }, mixed), "no");
  assert.equal(whyNot(when, plain), "select a shape");
});

test("a throwing match counts as false and a row without selected elements keeps the type count", () => {
  const boom = { min: 1, match: () => { throw new Error("no"); } };
  assert.equal(applies(boom, selectionSummary([el("a", "rectangle")], new Set(["a"]))), "no");
  const typeOnly = { open: true, count: 1, byType: { rectangle: 1 } };
  assert.equal(applies({ min: 1, types: ["rectangle"], match: () => false }, typeOnly), "yes");
});

test("selectionSummary lists the live selected elements in scene order", () => {
  const sel = selectionSummary([el("a", "rectangle"), el("b", "text", { isDeleted: true }), el("c", "ellipse")], new Set(["c", "a", "b"]));
  assert.deepEqual(sel.selected.map((e) => e.id), ["a", "c"]);
  assert.equal(sel.count, 2);
  assert.deepEqual(sel.byType, { rectangle: 1, ellipse: 1 });
});

test("publicWhen drops the function so a result can be cloned", () => {
  const when = publicWhen({ min: 1, types: ["text"], match: () => true });
  assert.deepEqual(when, { min: 1, types: ["text"] });
  assert.doesNotThrow(() => structuredClone(when));
  assert.equal(publicWhen("any"), "any");
  const embedRows = rows.filter((r) => r.pack === "embedtools");
  for (const r of embedRows) assert.doesNotThrow(() => structuredClone(publicWhen(r.when)));
});

test("sections with 400 rows, 25 of them with match, and 200 selected elements runs under 5 ms", () => {
  const many = [];
  for (let i = 0; i < 400; i++) {
    const when = i % 16 === 0 ? { min: 1, types: ["rectangle"], match: (e) => e.width > 10 } : i % 3 === 0 ? { min: 2 } : { min: 1, types: ["rectangle", "text"] };
    many.push({ id: `r${i}`, label: `Row ${i}`, group: `G${i % 9}`, when, run: () => {} });
  }
  const prep = prepare(many);
  const elements = Array.from({ length: 200 }, (_, i) => el(`e${i}`, i % 2 ? "rectangle" : "text"));
  const sel = selectionSummary(elements, new Set(elements.map((e) => e.id)));
  sections(prep, { sel });
  let best = Infinity;
  for (let k = 0; k < 5; k++) {
    const t = performance.now();
    sections(prep, { sel });
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(5), `best of 5 was ${best.toFixed(2)} ms`);
});
