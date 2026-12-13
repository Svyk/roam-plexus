import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as layout from "../src/packs/layout.js";

const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const arrow = (id, a, b) => ({
  ...baseElement(id, "arrow", 0, 0, 10, 0), points: [[0, 0], [10, 0]], elbowed: false,
  startBinding: { elementId: a, focus: 0, gap: 4 }, endBinding: { elementId: b, focus: 0, gap: 4 },
});

function setup({ elements = [], selection = [], editor = true, answer } = {}) {
  const toasts = [];
  const writes = [];
  const forms = [];
  const app = { id: "app" };
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : (toasts.push("Open a drawing full-screen first"), null)),
    all: () => elements,
    selectedIds: () => selection,
    toast: (m) => toasts.push(m),
    form: async (spec) => {
      forms.push(spec);
      if (answer === null) return null;
      const defaults = Object.fromEntries(spec.fields.map((f) => [f.key, f.value]));
      return typeof answer === "function" ? answer(spec) : { ...defaults, ...(answer ?? {}) };
    },
    apply: (ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
  };
  const rows = Object.fromEntries(layout.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, writes, forms };
}

const scene = () => [rect("a", 400, 300), rect("b", 0, 0), rect("c", 900, 50), arrow("ab", "a", "b"), arrow("bc", "b", "c")];
const sel = ["a", "b", "c"];
const ROW_IDS = ["auto", "layered-right", "layered-down", "tree", "radial"];

test("the pack exports its identity, five rows, distinct labels, and when and hint on each", () => {
  assert.equal(layout.id, "layout");
  assert.equal(layout.group, "Arrange");
  const { rows } = setup();
  assert.deepEqual(Object.keys(rows), ROW_IDS);
  const labels = Object.values(rows).map((r) => r.label);
  assert.equal(new Set(labels.map((l) => l.toLowerCase())).size, 5);
  for (const row of Object.values(rows)) {
    assert.ok(row.label.length <= 30);
    assert.deepEqual(row.when, { min: 2 });
    assert.ok(row.hint.length > 0 && row.hint.length <= 60);
    assert.ok(Array.isArray(row.keywords));
  }
  assert.ok(rows.auto.label.endsWith("…"));
});

test("with no editor no command asks or writes", async () => {
  const { rows, writes, forms } = setup({ editor: false, elements: scene(), selection: sel });
  for (const row of Object.values(rows)) await row.run({});
  assert.equal(writes.length, 0);
  assert.equal(forms.length, 0);
});

test("nothing or one shape selected: a toast and no form or write", async () => {
  const none = setup({ elements: scene(), selection: [] });
  for (const row of Object.values(none.rows)) await row.run({});
  assert.equal(none.writes.length, 0);
  assert.equal(none.forms.length, 0);
  assert.equal(none.toasts.length, 5);
  const one = setup({ elements: scene(), selection: ["a"] });
  for (const row of Object.values(one.rows)) await row.run({});
  assert.equal(one.writes.length, 0);
  assert.ok(one.toasts.every((t) => t.includes("two or more")));
});

test("auto layout with Enter alone writes one undo step and keeps the selection", async () => {
  const { rows, writes, forms, toasts } = setup({ elements: scene(), selection: sel });
  await rows.auto.run({});
  assert.equal(forms.length, 1);
  assert.deepEqual(forms[0].fields.map((f) => f.key), ["algorithm", "nodeGap", "layerGap", "routing", "align", "compact"]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].label, "Auto layout");
  assert.deepEqual(writes[0].opts.select, sel);
  const o = new Map(writes[0].out.map((e) => [e.id, e]));
  assert.ok(o.get("a").x < o.get("b").x || o.get("b").x < o.get("c").x);
  assert.equal(toasts.length, 0);
});

test("auto layout remembers the answers and the direct rows reuse the gaps", async () => {
  const first = setup({ elements: scene(), selection: sel, answer: { kind: "layered", direction: "down", layerGap: 150, nodeGap: 10, route: false } });
  await first.rows.auto.run({});
  const second = setup({ elements: scene(), selection: sel });
  await second.rows.auto.run({});
  const f = Object.fromEntries(second.forms[0].fields.map((x) => [x.key, x.value]));
  assert.deepEqual(f, { algorithm: "layered-down", nodeGap: 10, layerGap: 150, routing: "none", align: "center", compact: false });
  const third = setup({ elements: scene(), selection: sel });
  await third.rows["layered-right"].run({});
  const o = new Map(third.writes[0].out.map((e) => [e.id, e]));
  assert.equal(third.forms.length, 0);
  assert.equal(Math.abs(o.get("b").y - o.get("a").y) < 1e-6, true);
  assert.equal(Math.abs(o.get("b").x - o.get("a").x) >= 100 + 150, true);
  // reset the memory for later tests
  const reset = setup({ elements: scene(), selection: sel, answer: { kind: "layered", direction: "right", layerGap: 80, nodeGap: 40, route: true } });
  await reset.rows.auto.run({});
});

test("a cancelled form writes nothing and a bad number toasts and writes nothing", async () => {
  const cancel = setup({ elements: scene(), selection: sel, answer: null });
  await cancel.rows.auto.run({});
  assert.equal(cancel.writes.length, 0);
  assert.equal(cancel.toasts.length, 0);
  const bad = setup({ elements: scene(), selection: sel, answer: { layerGap: "abc" } });
  await bad.rows.auto.run({});
  assert.equal(bad.writes.length, 0);
  assert.deepEqual(bad.toasts, ["Gaps need a number"]);
});

test("layered down lays the chain out top to bottom", async () => {
  const { rows, writes } = setup({ elements: scene(), selection: sel });
  await rows["layered-down"].run({});
  assert.equal(writes[0].label, "Layout: layered down");
  const o = new Map(writes[0].out.map((e) => [e.id, e]));
  assert.ok(o.get("a").y < o.get("b").y && o.get("b").y < o.get("c").y);
});

test("tree and radial write once each", async () => {
  for (const key of ["tree", "radial"]) {
    const { rows, writes } = setup({ elements: scene(), selection: sel });
    await rows[key].run({});
    assert.equal(writes.length, 1, key);
    assert.ok(writes[0].out.every((e) => [e.x, e.y, e.width, e.height].every(Number.isFinite)));
  }
});

test("everything locked: a toast and no write", async () => {
  const els = [rect("a", 0, 0, 100, 60, { locked: true }), rect("b", 300, 0, 100, 60, { locked: true }), arrow("ab", "a", "b")];
  const { rows, writes, toasts } = setup({ elements: els, selection: ["a", "b"] });
  await rows.tree.run({});
  assert.equal(writes.length, 0);
  assert.deepEqual(toasts, ["Those shapes are locked"]);
});

test("already laid out: a toast and no write", async () => {
  const first = setup({ elements: scene(), selection: sel });
  await first.rows["layered-right"].run({});
  const settled = first.writes[0].out;
  const again = setup({ elements: settled, selection: sel });
  await again.rows["layered-right"].run({});
  assert.equal(again.writes.length, 0);
  assert.deepEqual(again.toasts, ["Already laid out"]);
});
