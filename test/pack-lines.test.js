import assert from "node:assert/strict";
import test from "node:test";

import { absPoints } from "../src/model/elements.js";
import { baseElement } from "../src/model/embeds.js";
import * as lines from "../src/packs/lines.js";
import { packCommands } from "../src/packs/registry.js";

let n = 0;
const shape = (type, x, y, w, h, extra = {}) => ({ ...baseElement(`s${++n}`, type, x, y, w, h), ...extra });
const linear = (type, x, y, points, extra = {}) => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(`l${++n}`, type, x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: type === "arrow" ? "arrow" : null, ...extra };
};
const freedraw = (x, y, points, extra = {}) => ({ ...linear("freedraw", x, y, points, extra), pressures: points.map(() => 0.3), simulatePressure: true });

function setup({ scene = [], selection = scene, form, editor = true } = {}) {
  const toasts = [];
  const writes = [];
  const inserts = [];
  const forms = [];
  let counter = 0;
  const env = {
    need: () => (editor ? { app: {}, drawingUid: "uid000001" } : null),
    selected: () => selection,
    live: () => scene.filter((el) => !el.isDeleted),
    toast: (m) => toasts.push(m),
    apply: (ed, label, next, opts) => { writes.push({ label, next: next(scene), opts }); return true; },
    insert: (ed, label, els) => { inserts.push({ label, els }); return true; },
    form: async (spec) => { forms.push(spec); return typeof form === "function" ? form(spec) : form ?? null; },
    center: () => ({ x: 500, y: 300 }),
    newId: () => `n${++counter}`,
  };
  const row = (id) => lines.commands(env).find((r) => r.id === id);
  return { env, toasts, writes, inserts, forms, row };
}

const run = async (ctx, id) => { await ctx.row(id).run({}); };

test("the pack registers every command with a unique label", () => {
  const { env } = setup();
  const rows = lines.commands(env);
  assert.equal(lines.id, "lines");
  assert.equal(lines.group, "Lines");
  assert.equal(rows.length, 12);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, 12);
  const warns = [];
  const flat = packCommands(env, { warn: (...a) => warns.push(a), packs: [lines] });
  assert.equal(flat.length, 12);
  assert.deepEqual(warns, []);
});

test("without an editor no command writes or opens a form", async () => {
  const ctx = setup({ editor: false, form: { tolerance: 2 } });
  for (const r of lines.commands(ctx.env)) await r.run({});
  assert.equal(ctx.writes.length + ctx.inserts.length + ctx.forms.length, 0);
});

test("nothing suitable selected: a hint toast and no write, form never opens", async () => {
  const ctx = setup({ scene: [], selection: [] });
  for (const r of lines.commands(ctx.env)) { if (r.id !== "pie-wedge") await r.run({}); }
  assert.equal(ctx.writes.length, 0);
  assert.equal(ctx.inserts.length, 0);
  assert.equal(ctx.forms.length, 0);
  assert.equal(ctx.toasts.length, 11);
  for (const t of ctx.toasts) assert.ok(t.length < 60);
});

test("shape to line replaces shapes in place, frees bound text and unbinds arrows, in one write", async () => {
  const box = shape("rectangle", 10, 10, 100, 50, { strokeColor: "#f00" });
  const text = { ...baseElement("tx", "text", 20, 20, 30, 10), containerId: box.id };
  const arrow = linear("arrow", 0, 0, [[0, 0], [5, 5]], { endBinding: { elementId: box.id, focus: 0, gap: 1 } });
  const other = shape("ellipse", 300, 0, 40, 40);
  const ctx = setup({ scene: [box, text, arrow, other], selection: [box, text, other] });
  await run(ctx, "shape-to-line");
  assert.equal(ctx.writes.length, 1);
  const { next, opts } = ctx.writes[0];
  assert.equal(next[0].id, box.id);
  assert.equal(next[0].isDeleted, true);
  assert.equal(next[1].type, "line");
  assert.equal(next[1].strokeColor, "#f00");
  assert.equal(next.find((e) => e.id === "tx").containerId, null);
  assert.equal(next.find((e) => e.id === arrow.id).endBinding, null);
  assert.equal(next.filter((e) => e.type === "line").length, 2);
  assert.equal(opts.select.length, 2);
  assert.equal(box.isDeleted, false);
  assert.equal(text.containerId, box.id);
});

test("shape to line skips locked shapes", async () => {
  const ctx = setup({ scene: [shape("rectangle", 0, 0, 10, 10, { locked: true })] });
  await run(ctx, "shape-to-line");
  assert.equal(ctx.writes.length, 0);
  assert.equal(ctx.toasts.length, 1);
});

test("join lines needs exactly two and writes one replacement after the higher line", async () => {
  const a = linear("line", 0, 0, [[0, 0], [10, 0]]);
  const b = linear("line", 12, 0, [[0, 0], [10, 0]]);
  const c = linear("line", 50, 0, [[0, 0], [10, 0]]);
  const three = setup({ scene: [a, b, c] });
  await run(three, "join-lines");
  assert.equal(three.writes.length, 0);
  assert.equal(three.toasts[0], "Select exactly two lines or arrows");
  const ctx = setup({ scene: [a, b, c], selection: [a, b] });
  await run(ctx, "join-lines");
  assert.equal(ctx.writes.length, 1);
  const out = ctx.writes[0].next;
  assert.equal(out.length, 4);
  assert.equal(out[0].isDeleted, true);
  assert.equal(out[1].isDeleted, true);
  assert.equal(out[2].type, "line");
  assert.deepEqual(absPoints(out[2]), [[0, 0], [10, 0], [12, 0], [22, 0]]);
  assert.equal(out[3], c);
  assert.deepEqual(ctx.writes[0].opts.select, [out[2].id]);
});

test("close and open line change the points and keep the ids", async () => {
  const open = linear("line", 0, 0, [[0, 0], [10, 0], [10, 10]]);
  const closed = linear("line", 0, 0, [[0, 0], [10, 0], [10, 10], [0, 0]]);
  const ctx = setup({ scene: [open, closed], selection: [open] });
  await run(ctx, "close-line");
  assert.equal(ctx.writes[0].next[0].id, open.id);
  assert.equal(ctx.writes[0].next[0].points.length, 4);
  assert.ok(ctx.writes[0].next[0].version > open.version);
  assert.equal(ctx.writes[0].next[1], closed);
  await run(ctx, "open-line");
  assert.equal(ctx.writes.length, 1);
  assert.equal(ctx.toasts[0], "Select a closed line first");
  const c2 = setup({ scene: [closed], selection: [closed] });
  await run(c2, "open-line");
  assert.equal(c2.writes[0].next[0].points.length, 3);
  const c3 = setup({ scene: [closed], selection: [closed] });
  await run(c3, "close-line");
  assert.equal(c3.writes.length, 0);
});

test("freehand to line asks for the tolerance, remembers it, and cancel writes nothing", async () => {
  const f = freedraw(0, 0, Array.from({ length: 30 }, (_, i) => [i, (i % 2) * 0.2]));
  const cancel = setup({ scene: [f], form: null });
  await run(cancel, "freehand-to-line");
  assert.equal(cancel.writes.length, 0);
  assert.equal(cancel.toasts.length, 0);
  assert.equal(cancel.forms[0].fields[0].value, 2);
  const ctx = setup({ scene: [f], form: { tolerance: 5 } });
  await run(ctx, "freehand-to-line");
  assert.equal(ctx.writes.length, 1);
  assert.equal(ctx.writes[0].next[0].isDeleted, true);
  assert.equal(ctx.writes[0].next[1].type, "line");
  assert.equal(ctx.writes[0].next[1].points.length, 2);
  await run(ctx, "freehand-to-line");
  assert.equal(ctx.forms[1].fields[0].value, 5);
  const bad = setup({ scene: [f], form: { tolerance: NaN } });
  await run(bad, "freehand-to-line");
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
});

test("line to freehand replaces lines with freedraw strokes", async () => {
  const l = linear("line", 0, 0, [[0, 0], [40, 0]]);
  const ctx = setup({ scene: [l] });
  await run(ctx, "line-to-freehand");
  const out = ctx.writes[0].next;
  assert.equal(out[1].type, "freedraw");
  assert.equal(out[1].simulatePressure, false);
  assert.deepEqual(ctx.writes[0].opts.select, [out[1].id]);
});

test("taper stroke: profile form, freedraw patched, line replaced, bad profile rejected", async () => {
  const f = freedraw(0, 0, [[0, 0], [5, 0], [10, 0]]);
  const l = linear("arrow", 0, 20, [[0, 0], [30, 0]]);
  const ctx = setup({ scene: [f, l], form: { profile: "thick-thin" } });
  await run(ctx, "taper-stroke");
  assert.equal(ctx.writes.length, 1);
  const out = ctx.writes[0].next;
  assert.equal(out[0].id, f.id);
  assert.equal(out[0].simulatePressure, false);
  assert.ok(out[0].pressures[0] > out[0].pressures[2]);
  assert.equal(out[1].isDeleted, true);
  assert.equal(out[2].type, "freedraw");
  assert.equal(ctx.forms[0].fields[0].type, "select");
  const bad = setup({ scene: [f], form: { profile: "wavy" } });
  await run(bad, "taper-stroke");
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
  const cancel = setup({ scene: [f], form: null });
  await run(cancel, "taper-stroke");
  assert.equal(cancel.writes.length, 0);
});

test("even-width stroke and highlighter stroke change freedraw only", async () => {
  const f = freedraw(0, 0, [[0, 0], [5, 0], [10, 3]], { strokeWidth: 2 });
  const r = shape("rectangle", 0, 0, 5, 5);
  const even = setup({ scene: [r, f], selection: [r, f] });
  await run(even, "even-stroke");
  assert.deepEqual(even.writes[0].next[1].pressures, [0.5, 0.5, 0.5]);
  assert.equal(even.writes[0].next[0], r);
  const hl = setup({ scene: [r, f], selection: [f] });
  await run(hl, "highlighter");
  const out = hl.writes[0].next;
  assert.equal(out[0].id, f.id);
  assert.equal(out[0].opacity, 40);
  assert.equal(out[0].strokeWidth, 6);
  assert.equal(out[1], r);
  assert.equal(hl.toasts.length, 1);
  const none = setup({ scene: [r] });
  await run(none, "highlighter");
  assert.equal(none.writes.length, 0);
});

test("split ellipse replaces the ellipse with pieces and keeps the cutter", async () => {
  const e = shape("ellipse", 0, 0, 100, 100);
  const cut = linear("line", -10, 50, [[0, 0], [120, 0]]);
  const ctx = setup({ scene: [e, cut], selection: [e, cut], form: { close: true } });
  await run(ctx, "split-ellipse");
  const out = ctx.writes[0].next;
  assert.equal(out[0].isDeleted, true);
  assert.equal(out.filter((x) => x.type === "line" && x.id !== cut.id).length, 2);
  assert.equal(out[out.length - 1], cut);
  assert.equal(ctx.writes[0].opts.select.length, 2);
  assert.equal(ctx.toasts.length, 0);
});

test("split ellipse without selected cutters uses every crossing line; no crossing converts with a hint", async () => {
  const e = shape("ellipse", 0, 0, 100, 100);
  const cut = linear("line", -10, 50, [[0, 0], [120, 0]]);
  const ctx = setup({ scene: [e, cut], selection: [e], form: { close: false } });
  await run(ctx, "split-ellipse");
  assert.equal(ctx.writes[0].next.filter((x) => x.type === "line" && x.id !== cut.id).length, 2);
  const none = setup({ scene: [e], form: { close: true } });
  await run(none, "split-ellipse");
  assert.equal(none.writes[0].next.filter((x) => x.type === "line").length, 1);
  assert.equal(none.toasts.length, 1);
  const two = setup({ scene: [e, shape("ellipse", 0, 0, 5, 5)] });
  await run(two, "split-ellipse");
  assert.equal(two.writes.length, 0);
  assert.equal(two.forms.length, 0);
});

test("pie wedge replaces a selected ellipse, or inserts a 200x200 circle wedge at the view centre", async () => {
  const e = shape("ellipse", 0, 0, 100, 100, { strokeColor: "#0a0" });
  const ctx = setup({ scene: [e], form: { start: 0, sweep: 90 } });
  await run(ctx, "pie-wedge");
  assert.equal(ctx.inserts.length, 0);
  assert.equal(ctx.writes[0].next[0].isDeleted, true);
  assert.equal(ctx.writes[0].next[1].strokeColor, "#0a0");
  assert.equal(ctx.writes[0].next[1].customData.plexus.pie.sweep, 90);
  const empty = setup({ scene: [], selection: [], form: { start: 45, sweep: 120 } });
  await run(empty, "pie-wedge");
  assert.equal(empty.writes.length, 0);
  const wedge = empty.inserts[0].els[0];
  assert.equal(wedge.type, "line");
  assert.deepEqual(absPoints(wedge)[0], [500, 300]);
  assert.equal(wedge.width > 0 && wedge.height > 0, true);
  assert.ok(wedge.width <= 100 + 1e-9 + 100);
  const wrong = setup({ scene: [shape("rectangle", 0, 0, 5, 5)] });
  await run(wrong, "pie-wedge");
  assert.equal(wrong.forms.length, 0);
  assert.equal(wrong.toasts.length, 1);
  const cancel = setup({ scene: [], selection: [], form: null });
  await run(cancel, "pie-wedge");
  assert.equal(cancel.inserts.length + cancel.writes.length, 0);
  const bad = setup({ scene: [], selection: [], form: { start: 0, sweep: 400 } });
  await run(bad, "pie-wedge");
  assert.equal(bad.inserts.length, 0);
  assert.equal(bad.toasts.length, 1);
});

test("fill open line puts a grouped shadow just below the line", async () => {
  const under = shape("rectangle", 0, 0, 5, 5);
  const l = linear("arrow", 0, 0, [[0, 0], [20, 20], [40, 0]], { groupIds: ["a"] });
  const ctx = setup({ scene: [under, l], selection: [l], form: { color: "#336699", fillStyle: "solid", inherit: true, group: true } });
  await run(ctx, "fill-open-line");
  assert.equal(ctx.writes.length, 1);
  const out = ctx.writes[0].next;
  assert.equal(out.length, 3);
  assert.equal(out[0], under);
  assert.equal(out[1].strokeColor, "transparent");
  assert.equal(out[1].backgroundColor, "#336699");
  assert.equal(out[2].id, l.id);
  assert.equal(out[2].groupIds.length, 2);
  assert.deepEqual(out[1].groupIds, out[2].groupIds);
  assert.equal(l.groupIds.length, 1);
  const ungrouped = setup({ scene: [l], form: { color: "#336699", fillStyle: "hachure", inherit: false, group: false } });
  await run(ungrouped, "fill-open-line");
  assert.equal(ungrouped.writes[0].next[1], l);
  assert.equal(ungrouped.writes[0].next[0].strokeWidth, 2);
  const closed = setup({ scene: [linear("line", 0, 0, [[0, 0], [5, 0], [5, 5], [0, 0]])] });
  await run(closed, "fill-open-line");
  assert.equal(closed.forms.length, 0);
  assert.equal(closed.toasts.length, 1);
  const cancel = setup({ scene: [l], form: null });
  await run(cancel, "fill-open-line");
  assert.equal(cancel.writes.length, 0);
  const badStyle = setup({ scene: [l], form: { color: "#336699", fillStyle: "zigzag" } });
  await run(badStyle, "fill-open-line");
  assert.equal(badStyle.writes.length, 0);
});
