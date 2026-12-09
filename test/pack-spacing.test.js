import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as spacing from "../src/packs/spacing.js";

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const ARROW = (id, x, y) => ({ ...baseElement(id, "arrow", x, y, 50, 0), points: [[0, 0], [50, 0]] });

// A fake env with a scene, a selection and canned form answers (a function or a value; null cancels).
function setup({ elements = [], selection = [], editor = true, answers = {} } = {}) {
  const toasts = [];
  const writes = [];
  const forms = [];
  const app = { id: "app" };
  let count = 0;
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : (toasts.push("Open a drawing full-screen first"), null)),
    all: () => elements,
    selectedIds: () => selection,
    toast: (m) => toasts.push(m),
    newId: () => `id${++count}`,
    form: async (spec) => {
      forms.push(spec);
      const a = answers[spec.title];
      return typeof a === "function" ? a(spec) : a === undefined ? Object.fromEntries(spec.fields.map((f) => [f.key, f.value])) : a;
    },
    apply: (ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
  };
  const rows = Object.fromEntries(spacing.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, writes, forms, elements };
}

const three = () => [rect("a", 0, 0, 100, 50), rect("b", 300, 0, 100, 80), rect("c", 600, 0, 100, 20)];
const all3 = ["a", "b", "c"];

test("the pack exports its identity and eight rows with distinct labels", () => {
  assert.equal(spacing.id, "spacing");
  assert.equal(spacing.group, "Arrange");
  const { rows } = setup();
  assert.deepEqual(Object.keys(rows), ["space-evenly", "inner-gap", "stretch", "same-size", "position-size", "box-padding", "ellipse-around", "box-each"]);
  const labels = Object.values(rows).map((r) => r.label);
  assert.equal(new Set(labels.map((l) => l.toLowerCase())).size, 8);
  for (const l of labels) assert.ok(l.length <= 30);
  assert.ok(!labels.some((l) => ["Equal size", "Box around"].includes(l)));
});

test("with no editor no command asks or writes", async () => {
  const { rows, writes, forms } = setup({ editor: false, elements: three(), selection: all3 });
  for (const row of Object.values(rows)) await row.run({});
  assert.equal(writes.length, 0);
  assert.equal(forms.length, 0);
});

test("with nothing selected every command toasts and writes nothing", async () => {
  const { rows, writes, toasts, forms } = setup({ elements: three(), selection: [] });
  for (const row of Object.values(rows)) await row.run({});
  assert.equal(writes.length, 0);
  assert.equal(forms.length, 0);
  assert.equal(toasts.length, 8);
});

test("space evenly: one write, units moved, selection kept", async () => {
  const { rows, writes } = setup({ elements: three(), selection: all3 });
  await rows["space-evenly"].run({});
  assert.equal(writes.length, 1);
  assert.equal(writes[0].label, "Space evenly");
  const out = writes[0].out;
  assert.equal(out[1].x, 140);
  assert.equal(out[2].x, 280);
  assert.deepEqual(writes[0].opts.select, all3);
  assert.ok(out[1].version > 1);
});

test("space evenly remembers the last values for the next run and survives a bad number", async () => {
  const { rows, forms, writes, toasts } = setup({
    elements: three(), selection: all3,
    answers: { "Space evenly": { direction: "column", measure: "centres", value: 15 } },
  });
  await rows["space-evenly"].run({});
  assert.equal(writes.length, 1);
  assert.equal(writes[0].out[1].y, 0);
  assert.equal(writes[0].out[2].y, 45);
  await rows["space-evenly"].run({});
  const values = Object.fromEntries(forms[1].fields.map((f) => [f.key, f.value]));
  assert.deepEqual(values, { direction: "column", measure: "centres", value: 15 });
  const bad = setup({ elements: three(), selection: all3, answers: { "Space evenly": { direction: "row", measure: "edges", value: Number.NaN } } });
  await bad.rows["space-evenly"].run({});
  assert.equal(bad.writes.length, 0);
  assert.deepEqual(bad.toasts, ["Value needs a number"]);
});

test("a cancelled form writes nothing in any command", async () => {
  const titles = ["Space evenly", "Set inner gap", "Stretch to match", "Same size", "Position and size", "Box with padding", "Ellipse around", "Box each group"];
  const answers = Object.fromEntries(titles.map((t) => [t, null]));
  const { rows, writes, toasts, forms } = setup({ elements: three(), selection: all3, answers });
  for (const row of Object.values(rows)) await row.run({});
  assert.equal(forms.length, 8);
  assert.equal(writes.length, 0);
  assert.deepEqual(toasts, []);
});

test("set inner gap writes once", async () => {
  const { rows, writes } = setup({ elements: three(), selection: all3, answers: { "Set inner gap": { edge: "left", value: 20 } } });
  await rows["inner-gap"].run({});
  assert.equal(writes.length, 1);
  assert.equal(writes[0].out[1].x, 20);
  assert.equal(writes[0].out[2].x, 40);
});

test("stretch to match grows the smaller shapes to the largest height", async () => {
  const { rows, writes } = setup({ elements: three(), selection: all3, answers: { "Stretch to match": { dimension: "height", keepText: true } } });
  await rows.stretch.run({});
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].out.map((e) => e.height), [80, 80, 80]);
  const same = setup({ elements: [rect("a", 0, 0, 10, 10), rect("b", 50, 0, 10, 10)], selection: ["a", "b"] });
  await same.rows.stretch.run({});
  assert.equal(same.writes.length, 0);
  assert.deepEqual(same.toasts, ["Nothing to stretch"]);
});

test("same size offers only the kinds present and resizes the chosen one", async () => {
  const els = [rect("a", 0, 0, 10, 10), rect("b", 50, 0, 40, 30), rect("c", 0, 100, 5, 5), { ...baseElement("e1", "ellipse", 0, 0, 9, 9) }, { ...baseElement("e2", "ellipse", 20, 0, 20, 20) }];
  const { rows, writes, forms } = setup({ elements: els, selection: ["a", "b", "c", "e1", "e2"], answers: { "Same size": { type: "ellipse", anchor: "topleft" } } });
  await rows["same-size"].run({});
  const typeField = forms[0].fields.find((f) => f.key === "type");
  assert.deepEqual(typeField.options.map((o) => o.value), ["rectangle", "ellipse"]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].out[3].width, 20);
  assert.equal(writes[0].out[0].width, 10);
  const one = setup({ elements: [rect("a", 0, 0, 10, 10), rect("b", 50, 0, 40, 30)], selection: ["a", "b"] });
  await one.rows["same-size"].run({});
  assert.equal(one.forms[0].fields.some((f) => f.key === "type"), false);
  assert.equal(one.writes.length, 1);
  assert.equal(one.writes[0].out[0].height, 30);
  const few = setup({ elements: [rect("a", 0, 0, 10, 10)], selection: ["a"] });
  await few.rows["same-size"].run({});
  assert.equal(few.writes.length, 0);
});

test("position and size prefills from the selection and applies only the changed fields", async () => {
  const els = [rect("a", 10, 20, 100, 50)];
  const { rows, writes, forms } = setup({
    elements: els, selection: ["a"],
    answers: { "Position and size": (spec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.key === "width" ? 300 : f.value])) },
  });
  await rows["position-size"].run({});
  assert.deepEqual(forms[0].fields.map((f) => [f.key, f.value]), [["x", 10], ["y", 20], ["width", 100], ["height", 50]]);
  assert.equal(writes.length, 1);
  assert.deepEqual([writes[0].out[0].x, writes[0].out[0].y, writes[0].out[0].width, writes[0].out[0].height], [10, 20, 300, 50]);
  const unchanged = setup({ elements: els, selection: ["a"] });
  await unchanged.rows["position-size"].run({});
  assert.equal(unchanged.writes.length, 0);
  assert.deepEqual(unchanged.toasts, ["Nothing changed"]);
  const zero = setup({ elements: els, selection: ["a"], answers: { "Position and size": { x: 10, y: 20, width: 0, height: 50 } } });
  await zero.rows["position-size"].run({});
  assert.equal(zero.writes.length, 0);
  assert.deepEqual(zero.toasts, ["Width and height must be above 0"]);
});

test("box with padding inserts one box behind the selection and selects it", async () => {
  const els = [rect("under", 0, 0, 5, 5), rect("a", 100, 100, 50, 50), rect("b", 200, 100, 50, 50)];
  const { rows, writes, forms } = setup({ elements: els, selection: ["a", "b"], answers: { "Box with padding": { padding: 10, rounded: false } } });
  await rows["box-padding"].run({});
  assert.deepEqual(forms[0].fields.map((f) => f.key), ["padding", "rounded"]);
  assert.equal(writes.length, 1);
  const out = writes[0].out;
  assert.equal(out.length, 4);
  assert.deepEqual(out.map((e) => e.id).filter((id) => ["under", "a", "b"].includes(id)), ["under", "a", "b"]);
  const box = out[1];
  assert.equal(box.type, "rectangle");
  assert.deepEqual([box.x, box.y, box.width, box.height], [90, 90, 170, 70]);
  assert.equal(box.roundness, null);
  assert.deepEqual(writes[0].opts.select, [box.id]);
  assert.deepEqual(out[2].groupIds, box.groupIds);
});

test("ellipse around has no corner option and contains the selection", async () => {
  const els = [rect("a", 0, 0, 100, 40)];
  const { rows, writes, forms } = setup({ elements: els, selection: ["a"], answers: { "Ellipse around": { padding: 0 } } });
  await rows["ellipse-around"].run({});
  assert.deepEqual(forms[0].fields.map((f) => f.key), ["padding"]);
  const ell = writes[0].out[0];
  assert.equal(ell.type, "ellipse");
  assert.ok(Math.abs(ell.width - 100 * Math.SQRT2) < 1e-9);
  assert.ok(Math.abs(ell.height - 40 * Math.SQRT2) < 1e-9);
  const locked = setup({ elements: [rect("l", 0, 0, 5, 5, { locked: true })], selection: ["l"] });
  await locked.rows["ellipse-around"].run({});
  assert.equal(locked.writes.length, 0);
  assert.equal(locked.forms.length, 0);
});

test("box each group draws one box per unit and skips a lone arrow", async () => {
  const els = [rect("a", 0, 0, 40, 40), rect("b", 100, 0, 40, 40), ARROW("ar", 0, 200)];
  const { rows, writes } = setup({ elements: els, selection: ["a", "b", "ar"], answers: { "Box each group": { padding: 5, rounded: true } } });
  await rows["box-each"].run({});
  assert.equal(writes.length, 1);
  const out = writes[0].out;
  assert.equal(out.length, 5);
  const boxes = out.filter((e) => e.id.startsWith("id"));
  assert.equal(boxes.length, 2);
  assert.deepEqual(writes[0].opts.select, boxes.map((e) => e.id));
  assert.equal(out.find((e) => e.id === "ar").version, 1);
  const onlyArrow = setup({ elements: [ARROW("ar", 0, 0)], selection: ["ar"] });
  await onlyArrow.rows["box-each"].run({});
  assert.equal(onlyArrow.writes.length, 0);
  assert.equal(onlyArrow.forms.length, 0);
});
