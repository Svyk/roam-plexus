import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as generate from "../src/packs/generate.js";

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });

function setup({ live = [], selection = null, editor = true, form = null } = {}) {
  const toasts = [];
  const inserts = [];
  const applies = [];
  const forms = [];
  let n = 0;
  const app = {};
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : null),
    selected: () => selection ?? live,
    toast: (m) => toasts.push(m),
    insert: (ed, label, elements, opts) => { inserts.push({ label, elements, opts }); return true; },
    apply: (ed, label, next, opts) => { applies.push({ label, out: next(live), opts }); return true; },
    form: async (spec) => { forms.push(spec); return typeof form === "function" ? form(spec) : form; },
    measure: (t, s) => t.length * s * 0.6,
    newId: () => `g${n++}`,
    center: () => ({ x: 100, y: 50 }),
  };
  const row = (id) => generate.commands(env).find((r) => r.id === id);
  return { env, toasts, inserts, applies, forms, row };
}

const defaults = (spec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.value]));
const finite = (els) => els.every((el) => [el.x, el.y, el.width, el.height, ...(el.points ?? []).flat()].every(Number.isFinite));

test("pack shape and unique labels", () => {
  assert.equal(generate.id, "generate");
  assert.equal(generate.group, "Generate");
  const { row, env } = setup();
  const rows = generate.commands(env);
  assert.deepEqual(rows.map((r) => r.id), ["year-calendar", "linear-calendar", "repeat", "golden", "voronoi", "plot", "chart", "chart-selection"]);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  assert.ok(rows.every((r) => r.label.length <= 30 && typeof r.run === "function"));
  void row;
});

test("no editor: every command stops after need() without toasting twice", async () => {
  const s = setup({ editor: false, form: () => assert.fail("no form without an editor") });
  for (const r of generate.commands(s.env)) await r.run({});
  assert.deepEqual(s.toasts, []);
  assert.equal(s.inserts.length + s.applies.length, 0);
});

for (const [rowId, label] of [["year-calendar", "Year calendar"], ["linear-calendar", "Linear calendar"]]) {
  test(`${rowId}: Enter alone inserts one grouped calendar centred on the view; cancel writes nothing; bad year toasts`, async () => {
    const ok = setup({ form: defaults });
    await ok.row(rowId).run({});
    assert.equal(ok.inserts.length, 1);
    assert.equal(ok.inserts[0].label, label);
    assert.ok(ok.inserts[0].elements.length > 365 && ok.inserts[0].elements.length < 2000);
    assert.ok(finite(ok.inserts[0].elements));
    assert.equal(ok.forms[0].fields[0].value, new Date().getFullYear());
    const cancelled = setup({ form: null });
    await cancelled.row(rowId).run({});
    assert.equal(cancelled.inserts.length, 0);
    assert.deepEqual(cancelled.toasts, []);
    const bad = setup({ form: (spec) => ({ ...defaults(spec), year: 0 }) });
    await bad.row(rowId).run({});
    assert.equal(bad.inserts.length, 0);
    assert.equal(bad.toasts.length, 1);
  });
}

test("calendar remembers the last submitted values for the next form", async () => {
  const first = setup({ form: (spec) => ({ ...defaults(spec), year: 2031, cell: 50, weekStart: "0" }) });
  await first.row("year-calendar").run({});
  const second = setup({ form: defaults });
  await second.row("year-calendar").run({});
  const d = defaults(second.forms[0]);
  assert.equal(d.year, 2031);
  assert.equal(d.cell, 50);
  assert.equal(d.weekStart, "0");
});

test("repeat: nothing selected toasts; normal run inserts copies in one write; cancel and bad numbers write nothing", async () => {
  const none = setup({ selection: [], form: () => assert.fail("no form") });
  await none.row("repeat").run({});
  assert.deepEqual(none.toasts, ["Select something to repeat"]);
  const a = rect("a", 0, 0, 100, 50);
  const ok = setup({ selection: [a], form: (spec) => ({ ...defaults(spec), copies: 4 }) });
  await ok.row("repeat").run({});
  assert.equal(ok.inserts.length, 1);
  assert.equal(ok.inserts[0].elements.length, 4);
  assert.equal(ok.forms[0].fields.find((f) => f.key === "dx").value, 120);
  assert.equal(ok.inserts[0].elements[0].x, 120);
  const cancel = setup({ selection: [a], form: null });
  await cancel.row("repeat").run({});
  assert.equal(cancel.inserts.length, 0);
  const bad = setup({ selection: [a], form: (spec) => ({ ...defaults(spec), scale: -100 }) });
  await bad.row("repeat").run({});
  assert.equal(bad.inserts.length, 0);
  assert.equal(bad.toasts.length, 1);
  const locked = setup({ selection: [rect("l", 0, 0, 5, 5, { locked: true })], form: () => assert.fail("no form") });
  await locked.row("repeat").run({});
  assert.equal(locked.toasts.length, 1);
});

test("golden: nothing selected draws a 400 px guide on the view centre", async () => {
  const s = setup({ selection: [], form: defaults });
  await s.row("golden").run({});
  assert.equal(s.inserts.length, 1);
  const els = s.inserts[0].elements;
  assert.equal(els[0].type, "rectangle");
  assert.equal(els[0].width, 400);
  assert.ok(Math.abs(els[0].x + 200 - 100) < 1e-9);
  assert.ok(finite(els));
  assert.equal(s.forms[0].fields.some((f) => f.key === "adjust"), false);
});

test("golden: one selected rectangle fits inside it or is adjusted in the same write; other selections toast", async () => {
  const r = rect("r", 0, 0, 500, 100, { angle: 0.3 });
  const fit = setup({ live: [r], selection: [r], form: defaults });
  await fit.row("golden").run({});
  assert.equal(fit.inserts.length, 1);
  assert.equal(fit.inserts[0].elements.every((e) => e.type !== "rectangle"), true);
  const adj = setup({ live: [r], selection: [r], form: (spec) => ({ ...defaults(spec), adjust: "height" }) });
  await adj.row("golden").run({});
  assert.equal(adj.inserts.length, 0);
  assert.equal(adj.applies.length, 1);
  const out = adj.applies[0].out;
  assert.equal(out[0].id, "r");
  assert.ok(out[0].version > r.version);
  assert.ok(Math.abs(out[0].width / out[0].height - (1 + Math.sqrt(5)) / 2) < 1e-9);
  assert.ok(out.length > 2);
  assert.ok(adj.applies[0].opts.select.includes("r"));
  const two = setup({ selection: [r, rect("q", 0, 0, 1, 1)], form: () => assert.fail("no form") });
  await two.row("golden").run({});
  assert.equal(two.toasts.length, 1);
  const cancel = setup({ selection: [], form: null });
  await cancel.row("golden").run({});
  assert.equal(cancel.inserts.length, 0);
});

test("voronoi: needs two shapes; uses centres; one line gives its points", () => {
  const none = setup({ selection: [] });
  none.row("voronoi").run({});
  assert.equal(none.toasts.length, 1);
  const one = setup({ selection: [rect("a", 0, 0, 10, 10)] });
  one.row("voronoi").run({});
  assert.equal(one.inserts.length, 0);
  const many = setup({ selection: [rect("a", 0, 0, 10, 10), rect("b", 100, 0, 10, 10), rect("c", 50, 90, 10, 10)] });
  many.row("voronoi").run({});
  assert.equal(many.inserts.length, 1);
  assert.equal(many.inserts[0].elements.length, 3);
  assert.equal(many.toasts.length, 0);
  const line = { ...baseElement("l", "line", 0, 0, 100, 80), points: [[0, 0], [100, 0], [50, 80]] };
  const fromLine = setup({ selection: [line] });
  fromLine.row("voronoi").run({});
  assert.equal(fromLine.inserts[0].elements.length, 3);
  const text = { ...baseElement("t", "text", 0, 0, 10, 10), containerId: "a" };
  const skip = setup({ selection: [rect("a", 0, 0, 10, 10), text] });
  skip.row("voronoi").run({});
  assert.equal(skip.toasts.length, 1);
  const crowd = setup({ selection: Array.from({ length: 201 }, (_, i) => rect(`r${i}`, i * 13, (i * 7) % 90, 5, 5)) });
  crowd.row("voronoi").run({});
  assert.equal(crowd.inserts.length, 0);
  assert.match(crowd.toasts[0], /limit/);
});

test("plot: default sin(x) inserts one write; a parse error toasts with the position; cancel writes nothing", async () => {
  const ok = setup({ form: defaults });
  await ok.row("plot").run({});
  assert.equal(ok.inserts.length, 1);
  assert.ok(finite(ok.inserts[0].elements));
  const bad = setup({ form: (spec) => ({ ...defaults(spec), expression: "2+*3" }) });
  await bad.row("plot").run({});
  assert.equal(bad.inserts.length, 0);
  assert.equal(bad.toasts[0], 'Unexpected "*" at position 3');
  const evil = setup({ form: (spec) => ({ ...defaults(spec), expression: "constructor('return 1')()" }) });
  await evil.row("plot").run({});
  assert.equal(evil.inserts.length, 0);
  const cancel = setup({ form: null });
  await cancel.row("plot").run({});
  assert.equal(cancel.inserts.length, 0);
  assert.deepEqual(cancel.toasts, []);
});

test("chart: default data inserts one write for each type; bad data toasts; cancel writes nothing", async () => {
  for (const type of ["bars", "lines", "radar"]) {
    const s = setup({ form: (spec) => ({ ...defaults(spec), type, title: "T" }) });
    await s.row("chart").run({});
    assert.equal(s.inserts.length, 1, type);
    assert.ok(finite(s.inserts[0].elements));
    assert.equal(s.toasts.length, 0);
  }
  const bad = setup({ form: (spec) => ({ ...defaults(spec), data: "no numbers here" }) });
  await bad.row("chart").run({});
  assert.equal(bad.inserts.length, 0);
  assert.equal(bad.toasts.length, 1);
  const cancel = setup({ form: null });
  await cancel.row("chart").run({});
  assert.equal(cancel.inserts.length, 0);
});

test("registry accepts the pack rows", async () => {
  const { packCommands } = await import("../src/packs/registry.js");
  const { env } = setup();
  const rows = packCommands(env, { packs: [generate], warn: (...a) => assert.fail(a.join(" ")) });
  assert.equal(rows.length, 8);
  assert.ok(rows.every((r) => r.group === "Generate"));
});
