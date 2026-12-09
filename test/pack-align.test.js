import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { prepare, search } from "../src/model/command-rank.js";
import * as align from "../src/packs/align.js";

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });

function setup({ elements = [], selection = [], editor = true } = {}) {
  const toasts = [];
  const writes = [];
  const app = { id: "app" };
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : (toasts.push("Open a drawing full-screen first"), null)),
    all: () => elements,
    selectedIds: () => selection,
    toast: (m) => toasts.push(m),
    apply: (ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
  };
  const list = align.commands(env);
  const rows = Object.fromEntries(list.map((r) => [r.id, r]));
  return { list, rows, toasts, writes };
}

const trio = () => [rect("a", 0, 0, 100, 50), rect("b", 300, 40, 60, 80), rect("c", 150, 200, 20, 20)];
const ids = ["a", "b", "c"];

test("the pack exports its identity and nine rows with when, hint and keywords", () => {
  assert.equal(align.id, "align");
  assert.equal(align.group, "Arrange");
  const { list } = setup();
  assert.deepEqual(list.map((r) => r.id), ["left", "centre", "right", "top", "middle", "bottom", "distribute-h", "distribute-v", "to-frame"]);
  assert.deepEqual(list.map((r) => r.label), [
    "Align left", "Align centre", "Align right", "Align top", "Align middle", "Align bottom",
    "Distribute horizontally", "Distribute vertically", "Centre in frame",
  ]);
  for (const r of list) {
    assert.ok(r.when && typeof r.when === "object");
    assert.ok(r.hint && r.hint.length <= 60);
    assert.ok(r.keywords.length > 0);
  }
  assert.deepEqual(list.map((r) => r.when.min), [2, 2, 2, 2, 2, 2, 3, 3, 1]);
  const labels = list.map((r) => r.label.toLowerCase());
  assert.equal(new Set(labels).size, labels.length);
});

test("with no editor no command writes", () => {
  const { list, writes } = setup({ editor: false, elements: trio(), selection: ids });
  for (const row of list) assert.equal(row.run(), undefined);
  assert.equal(writes.length, 0);
});

test("with nothing selected each command toasts and writes nothing", () => {
  const { list, writes, toasts } = setup({ elements: trio(), selection: [] });
  for (const row of list) row.run();
  assert.equal(writes.length, 0);
  assert.equal(toasts.length, 9);
});

test("one selected shape: align asks for two, distribute asks for three", () => {
  const { rows, writes, toasts } = setup({ elements: trio(), selection: ["a"] });
  rows.left.run();
  rows["distribute-h"].run();
  assert.equal(writes.length, 0);
  assert.equal(toasts[0], "Select two or more shapes or groups first");
  assert.equal(toasts[1], "Select three or more to distribute");
});

test("align left: one write, one undo label, selection kept, count returned", () => {
  const { rows, writes } = setup({ elements: trio(), selection: ids });
  const result = rows.left.run();
  assert.deepEqual(result, { moved: 2 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].label, "Align left");
  assert.equal(writes[0].out[1].x, 0);
  assert.equal(writes[0].out[2].x, 0);
  assert.deepEqual(writes[0].opts.select, ids);
});

test("every align row writes its own edge", () => {
  const want = { left: ["x", 0], right: ["x", 340], top: ["y", 0], bottom: ["y", 200 + 20 - 20] };
  for (const [key, [axis, value]] of Object.entries(want)) {
    const { rows, writes } = setup({ elements: trio(), selection: ids });
    rows[key].run();
    assert.equal(writes.length, 1);
    const moved = writes[0].out.filter((el) => el.version > 1);
    assert.ok(moved.length > 0);
    assert.ok(writes[0].out.some((el) => el[axis] === value), key);
  }
});

test("already aligned: a toast, no write", () => {
  const els = [rect("a", 10, 0, 50, 50), rect("b", 10, 100, 80, 20)];
  const { rows, writes, toasts } = setup({ elements: els, selection: ["a", "b"] });
  assert.deepEqual(rows.left.run(), { moved: 0 });
  assert.equal(writes.length, 0);
  assert.deepEqual(toasts, ["Already aligned"]);
});

test("distribute horizontally gives equal gaps in one write", () => {
  const els = [rect("a", 0, 0, 10, 10), rect("b", 20, 0, 10, 10), rect("c", 400, 0, 10, 10)];
  const { rows, writes } = setup({ elements: els, selection: ["a", "b", "c"] });
  assert.deepEqual(rows["distribute-h"].run(), { moved: 1 });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].out[1].x, 200);
});

test("centre in frame: frame members move, others are skipped, nothing in a frame toasts", () => {
  const els = [baseElement("F", "frame", 0, 0, 400, 200), rect("a", 10, 10, 100, 40, { frameId: "F" }), rect("b", 900, 900, 10, 10)];
  const ok = setup({ elements: els, selection: ["a", "b"] });
  assert.deepEqual(ok.rows["to-frame"].run(), { moved: 1 });
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out[1].x, 150);
  assert.equal(ok.writes[0].out[2].x, 900);
  const none = setup({ elements: els, selection: ["b"] });
  none.rows["to-frame"].run();
  assert.equal(none.writes.length, 0);
  assert.deepEqual(none.toasts, ["Nothing selected is inside a frame"]);
});

test("typing 'align' with two shapes selected puts Align left above rows that match only by keyword", () => {
  const { list } = setup();
  const others = [
    { id: "space", label: "Space evenly…", keywords: ["gap", "distribute"], when: { min: 2 }, run() {} },
    { id: "snap", label: "Snap to objects", keywords: ["align", "magnet"], run() {} },
  ];
  const prepared = prepare([...others, ...list]);
  const sel = { open: true, count: 2, byType: { rectangle: 2 } };
  const { rows } = search(prepared, "align", { sel });
  const labels = rows.map((r) => r.cmd.label);
  assert.equal(labels[0], "Align left");
  assert.ok(labels.indexOf("Align left") < labels.indexOf("Snap to objects"));
  assert.ok(labels.indexOf("Align left") < labels.indexOf("Space evenly…"));
});

test("'line up', 'center' and 'spread' find the right rows", () => {
  const { list } = setup();
  const prepared = prepare(list);
  const lab = (q) => search(prepared, q, {}).rows.map((r) => r.cmd.label);
  assert.ok(lab("line up").includes("Align left"));
  assert.ok(lab("center").includes("Align centre"));
  assert.ok(lab("spread").includes("Distribute horizontally"));
  assert.ok(lab("spread").includes("Distribute vertically"));
});
