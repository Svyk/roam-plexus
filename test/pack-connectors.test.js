import assert from "node:assert/strict";
import test from "node:test";

import { absPoints } from "../src/model/elements.js";
import { baseElement } from "../src/model/embeds.js";
import * as connectors from "../src/packs/connectors.js";

const box = (id, x, y, w = 100, h = 60, type = "rectangle", extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const arrow = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))),
  points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", elbowed: false, ...extra,
});

// A fake env: applies the writer to the scene so tests see the resulting array.
function setup({ elements = [], selection = [], editor = true, formResult = null } = {}) {
  const toasts = [];
  const writes = [];
  const forms = [];
  let counter = 0;
  const app = {};
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : (toasts.push("Open a drawing full-screen first"), null)),
    all: () => elements,
    live: () => elements.filter((e) => !e.isDeleted),
    selectedIds: () => selection,
    selected: (_a, opts = {}) => {
      const groups = opts.groups !== false;
      const picked = new Set(selection);
      if (groups) for (const el of elements) if (selection.some((id) => elements.find((e) => e.id === id)?.groupIds?.[0] && el.groupIds?.includes(elements.find((e) => e.id === id).groupIds[0]))) picked.add(el.id);
      return elements.filter((e) => !e.isDeleted && picked.has(e.id));
    },
    toast: (m) => toasts.push(m),
    apply: (ed, label, next, opts) => { writes.push({ label, next: next(elements), opts }); return true; },
    form: async (spec) => { forms.push(spec); return typeof formResult === "function" ? formResult(spec) : formResult; },
    measure: (t, s) => t.length * s * 0.5,
    newId: () => `new${++counter}`,
  };
  const rows = Object.fromEntries(connectors.commands(env).map((r) => [r.id, r]));
  return { env, rows, toasts, writes, forms };
}

const by = (arr, id) => arr.find((e) => e.id === id);

test("pack exports id, group and the expected unique labels", () => {
  const { rows } = setup();
  assert.equal(connectors.id, "connectors");
  assert.equal(connectors.group, "Arrows");
  const labels = Object.values(rows).map((r) => r.label);
  assert.equal(new Set(labels.map((l) => l.toLowerCase())).size, labels.length);
  assert.ok(!labels.includes("Reverse arrows"));
  assert.deepEqual(labels, [
    "Connect shapes", "Connect shapes…", "Add connection point", "Make arrows elbow", "Make arrows straight", "Make arrows curved",
    "Tidy arrow ends", "Add next step…", "Branch lines", "Cycle arrowheads", "Re-aim bound arrows",
  ]);
  assert.ok(Object.values(rows).every((r) => r.label.length <= 30 && Array.isArray(r.keywords)));
});

test("every command stops quietly when there is no editor", async () => {
  const { rows, writes } = setup({ editor: false });
  for (const row of Object.values(rows)) await row.run({});
  assert.equal(writes.length, 0);
});

test("every command toasts and writes nothing on an empty selection", async () => {
  const els = [box("a", 0, 0), box("b", 300, 0)];
  for (const key of ["connect", "connectOptions", "connectionPoint", "elbow", "straight", "curved", "tidy", "nextStep", "branch", "cycleHeads"]) {
    const { rows, toasts, writes } = setup({ elements: els, selection: [], formResult: { kind: "straight" } });
    await rows[key].run({});
    assert.equal(writes.length, 0, key);
    assert.equal(toasts.length, 1, key);
  }
  const { rows, toasts, writes } = setup({ elements: [box("a", 0, 0)] });
  await rows.reaim.run({});
  assert.equal(writes.length, 0);
  assert.deepEqual(toasts, ["No arrows in this drawing"]);
});

test("Connect shapes draws one bound arrow between two shapes and selects it", () => {
  const els = [box("a", 0, 0), box("b", 300, 0)];
  const { rows, writes, toasts } = setup({ elements: els, selection: ["a", "b"] });
  rows.connect.run({});
  assert.equal(writes.length, 1);
  assert.deepEqual(toasts, []);
  const out = writes[0].next;
  assert.equal(out.length, 3);
  const arr = out[2];
  assert.equal(arr.type, "arrow");
  assert.equal(arr.startBinding.elementId, "a");
  assert.equal(arr.endBinding.elementId, "b");
  assert.deepEqual(by(out, "a").boundElements, [{ id: arr.id, type: "arrow" }]);
  assert.deepEqual(by(out, "b").boundElements, [{ id: arr.id, type: "arrow" }]);
  assert.ok(by(out, "a").version > els[0].version);
  assert.equal(els[0].boundElements, null);
  assert.deepEqual(writes[0].opts.select, [arr.id]);
  assert.equal(arr.index, null);
});

test("Connect shapes chains three shapes in selection order and ignores locked ones", () => {
  const els = [box("a", 0, 0), box("b", 300, 0), box("c", 600, 0), box("l", 900, 0, 100, 60, "rectangle", { locked: true })];
  const { rows, writes } = setup({ elements: els, selection: ["c", "a", "b", "l"] });
  rows.connect.run({});
  const arrows = writes[0].next.filter((e) => e.type === "arrow");
  assert.equal(arrows.length, 2);
  assert.deepEqual(arrows.map((a) => [a.startBinding.elementId, a.endBinding.elementId]), [["c", "a"], ["a", "b"]]);
});

test("Connect shapes with one shape or with overlapping shapes toasts", () => {
  const one = setup({ elements: [box("a", 0, 0)], selection: ["a"] });
  one.rows.connect.run({});
  assert.deepEqual(one.toasts, ["Select two or more shapes first"]);
  const overlap = setup({ elements: [box("a", 0, 0), box("b", 20, 0)], selection: ["a", "b"] });
  overlap.rows.connect.run({});
  assert.equal(overlap.writes.length, 0);
  assert.deepEqual(overlap.toasts, ["No room for an arrow between these shapes"]);
});

test("Connect shapes… uses the form: hub, elbow, both heads, left to right; remembers the last values", async () => {
  const els = [box("c", 600, 0), box("a", 0, 0), box("b", 300, 200)];
  const result = { kind: "elbow", heads: "both", layout: "hub", order: "x" };
  const first = setup({ elements: els, selection: ["c", "a", "b"], formResult: result });
  await first.rows.connectOptions.run({});
  const arrows = first.writes[0].next.filter((e) => e.type === "arrow");
  assert.deepEqual(arrows.map((a) => [a.startBinding.elementId, a.endBinding.elementId]), [["a", "b"], ["a", "c"]]);
  assert.ok(arrows.every((a) => a.elbowed && a.startArrowhead === "arrow" && a.endArrowhead === "arrow"));
  assert.equal(first.forms[0].fields.find((f) => f.key === "kind").value, "straight");
  const second = setup({ elements: els, selection: ["c", "a", "b"], formResult: null });
  await second.rows.connectOptions.run({});
  assert.equal(second.forms[0].fields.find((f) => f.key === "kind").value, "elbow");
  assert.equal(second.forms[0].fields.find((f) => f.key === "layout").value, "hub");
  assert.equal(second.writes.length, 0);
  assert.deepEqual(second.toasts, []);
});

test("Connect shapes… with unknown form values falls back to the defaults", async () => {
  const { rows, writes } = setup({ elements: [box("a", 0, 0), box("b", 300, 0)], selection: ["a", "b"], formResult: { kind: "zigzag", heads: "x", layout: "y", order: "z" } });
  await rows.connectOptions.run({});
  const arr = writes[0].next[2];
  assert.equal(arr.elbowed, false);
  assert.equal(arr.endArrowhead, "arrow");
});

test("Add connection point groups a bullet with each free text", () => {
  const t = { ...baseElement("t", "text", 100, 50, 80, 25), text: "hi", fontSize: 20, lineHeight: 1.25, containerId: null };
  const bound = { ...baseElement("bt", "text", 0, 0, 10, 10), text: "x", containerId: "r" };
  const { rows, writes } = setup({ elements: [t, bound, box("r", 0, 0)], selection: ["t", "bt"] });
  rows.connectionPoint.run({});
  assert.equal(writes.length, 1);
  const out = writes[0].next;
  const dot = out.find((e) => e.type === "ellipse");
  assert.ok(dot);
  assert.equal(by(out, "t").groupIds[0], dot.groupIds[0]);
  assert.ok(by(out, "t").version > t.version);
  assert.equal(by(out, "bt"), bound);
  assert.deepEqual(writes[0].opts.select, ["t", dot.id]);
});

test("Make arrows elbow rewrites bound arrows and skips locked and already-elbow ones", () => {
  const a = box("a", 0, 0);
  const b = box("b", 300, 100);
  const arr = arrow("ar", 104, 30, [[0, 0], [192, 100]], { startBinding: { elementId: "a", focus: 0, gap: 4 }, endBinding: { elementId: "b", focus: 0, gap: 4 } });
  const locked = arrow("lk", 0, 300, [[0, 0], [50, 50]], { locked: true });
  const done = arrow("dn", 0, 400, [[0, 0], [50, 50]], { elbowed: true });
  const { rows, writes, toasts } = setup({ elements: [a, b, arr, locked, done], selection: ["ar", "lk", "dn"] });
  rows.elbow.run({});
  assert.deepEqual(toasts, []);
  const out = writes[0].next;
  assert.equal(by(out, "ar").elbowed, true);
  assert.deepEqual(by(out, "ar").startBinding.fixedPoint, [1, 0.5]);
  assert.equal(by(out, "lk"), locked);
  assert.equal(by(out, "dn"), done);
  assert.deepEqual(writes[0].opts.select, ["ar"]);
});

test("Make arrows straight and curved, and a toast when nothing changes", () => {
  const bent = arrow("b", 0, 0, [[0, 0], [20, 50], [100, 10]]);
  const s = setup({ elements: [bent], selection: ["b"] });
  s.rows.straight.run({});
  assert.deepEqual(absPoints(by(s.writes[0].next, "b")), [[0, 0], [100, 10]]);
  const c = setup({ elements: [arrow("s", 0, 0, [[0, 0], [100, 0]])], selection: ["s"] });
  c.rows.curved.run({});
  assert.deepEqual(by(c.writes[0].next, "s").roundness, { type: 2 });
  const none = setup({ elements: [arrow("s", 0, 0, [[0, 0], [100, 0]])], selection: ["s"] });
  none.rows.straight.run({});
  assert.equal(none.writes.length, 0);
  assert.deepEqual(none.toasts, ["Nothing to change"]);
});

test("a changed arrow takes its bound label to the middle of the new path", () => {
  const label = { ...baseElement("lb", "text", 0, 0, 20, 10), text: "x", containerId: "b" };
  const bent = arrow("b", 0, 0, [[0, 0], [20, 90], [100, 0]], { boundElements: [{ id: "lb", type: "text" }] });
  const { rows, writes } = setup({ elements: [bent, label], selection: ["b"] });
  rows.straight.run({});
  const moved = by(writes[0].next, "lb");
  assert.equal(moved.x, 40);
  assert.equal(moved.y, -5);
});

test("Tidy arrow ends aims bound arrows at their shapes with a gap of 8", () => {
  const a = box("a", 0, 0);
  const b = box("b", 300, 200);
  const arr = arrow("ar", 104, 30, [[0, 0], [192, 0]], { startBinding: { elementId: "a", focus: 0.4, gap: 6 }, endBinding: { elementId: "b", focus: 0.2, gap: 6 } });
  const { rows, writes } = setup({ elements: [a, b, arr], selection: ["ar"] });
  rows.tidy.run({});
  const out = by(writes[0].next, "ar");
  assert.equal(out.startBinding.gap, 8);
  assert.equal(out.endBinding.focus, 0);
  assert.ok(Object.values(out.points).flat().every(Number.isFinite));
  const free = setup({ elements: [arrow("f", 0, 0, [[0, 0], [10, 10]])], selection: ["f"] });
  free.rows.tidy.run({});
  assert.deepEqual(free.toasts, ["Select an arrow that is bound to a shape first"]);
});

test("Add next step asks one form, adds a box with text and a bound arrow, and selects the box", async () => {
  const src = box("a", 0, 0, 160, 60);
  const { rows, writes, forms } = setup({ elements: [src], selection: ["a"], formResult: { text: "Ship it", direction: "down", gap: 40 } });
  await rows.nextStep.run({});
  assert.equal(forms.length, 1);
  assert.equal(forms[0].fields.find((f) => f.key === "gap").value, 80);
  assert.equal(writes.length, 1);
  const out = writes[0].next;
  assert.equal(out.length, 4);
  const newBox = out[1];
  assert.equal(newBox.y, 100);
  assert.deepEqual(writes[0].opts.select, [newBox.id]);
  assert.equal(out[2].containerId, newBox.id);
  assert.equal(by(out, "a").boundElements[0].type, "arrow");
  assert.equal(src.boundElements, null);
});

test("Add next step: cancel writes nothing, a bad gap toasts, the form remembers the last values", async () => {
  const els = [box("a", 0, 0, 160, 60)];
  const cancel = setup({ elements: els, selection: ["a"], formResult: null });
  await cancel.rows.nextStep.run({});
  assert.equal(cancel.writes.length, 0);
  assert.deepEqual(cancel.toasts, []);
  const bad = setup({ elements: els, selection: ["a"], formResult: { text: "x", direction: "right", gap: "abc" } });
  await bad.rows.nextStep.run({});
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
  const good = setup({ elements: els, selection: ["a"], formResult: { text: "again", direction: "left", gap: 30 } });
  await good.rows.nextStep.run({});
  const again = setup({ elements: els, selection: ["a"], formResult: null });
  await again.rows.nextStep.run({});
  assert.equal(again.forms[0].fields.find((f) => f.key === "text").value, "again");
  assert.equal(again.forms[0].fields.find((f) => f.key === "direction").value, "left");
  assert.equal(again.forms[0].fields.find((f) => f.key === "gap").value, 30);
});

test("Branch lines builds the lead, stubs and trunk in one write", () => {
  const els = [box("p", 0, 100, 100, 60), box("k1", 300, 0), box("k2", 300, 200)];
  const { rows, writes } = setup({ elements: els, selection: ["p", "k1", "k2"] });
  rows.branch.run({});
  assert.equal(writes.length, 1);
  const added = writes[0].next.slice(3);
  assert.equal(added.length, 4);
  assert.equal(added.filter((e) => e.type === "line").length, 1);
  assert.equal(by(writes[0].next, "k1").boundElements.length, 1);
  const bad = setup({ elements: [box("p", 300, 0), box("k", 0, 0)], selection: ["p", "k"] });
  bad.rows.branch.run({});
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
  const lone = setup({ elements: [box("p", 0, 0)], selection: ["p"] });
  lone.rows.branch.run({});
  assert.equal(lone.toasts.length, 1);
});

test("Cycle arrowheads steps every selected arrow on its own and skips locked arrows", () => {
  const a = arrow("a", 0, 0, [[0, 0], [10, 0]]);
  const b = arrow("b", 0, 20, [[0, 0], [10, 0]], { startArrowhead: "arrow" });
  const l = arrow("l", 0, 40, [[0, 0], [10, 0]], { locked: true });
  const { rows, writes } = setup({ elements: [a, b, l], selection: ["a", "b", "l"] });
  rows.cycleHeads.run({});
  assert.equal(writes.length, 1);
  const out = writes[0].next;
  assert.deepEqual([by(out, "a").startArrowhead, by(out, "a").endArrowhead], ["arrow", "arrow"]);
  assert.deepEqual([by(out, "b").startArrowhead, by(out, "b").endArrowhead], ["arrow", null]);
  assert.equal(by(out, "l"), l);
});

test("Re-aim bound arrows: selected shape limits it, nothing selected means all, others are left alone", () => {
  const a = box("a", 0, 0);
  const b = box("b", 300, 200);
  const c = box("c", 0, 600);
  const d = box("d", 300, 600);
  const stale = (id, s, e, x, y) => arrow(id, x, y, [[0, 0], [192, 0]], { startBinding: { elementId: s, focus: 0.3, gap: 4 }, endBinding: { elementId: e, focus: 0.3, gap: 4 } });
  const els = [a, b, c, d, stale("ab", "a", "b", 104, 30), stale("cd", "c", "d", 104, 630)];
  const part = setup({ elements: els, selection: ["a"] });
  part.rows.reaim.run({});
  assert.equal(part.writes.length, 1);
  assert.notEqual(by(part.writes[0].next, "ab"), by(els, "ab"));
  assert.equal(by(part.writes[0].next, "cd"), by(els, "cd"));
  assert.equal(part.writes[0].opts.select, undefined);
  const all = setup({ elements: els, selection: [] });
  all.rows.reaim.run({});
  assert.notEqual(by(all.writes[0].next, "cd"), by(els, "cd"));
  const tidy = setup({ elements: [a, b, arrow("ok", 0, 0, [[0, 0], [10, 10]])], selection: ["a"] });
  tidy.rows.reaim.run({});
  assert.deepEqual(tidy.toasts, ["No bound arrows touch the selection"]);
});
