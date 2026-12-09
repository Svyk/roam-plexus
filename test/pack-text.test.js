import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { newElement } from "../src/model/elements.js";
import * as pack from "../src/packs/text.js";

let n = 0;
const newId = () => `p${++n}`;
const measure = (t, s) => String(t).length * s * 0.6;

const text = (id, str, x = 0, y = 0, extra = {}) => {
  const lines = str.split("\n");
  const w = Math.ceil(Math.max(...lines.map((l) => l.length)) * 12);
  return { ...newElement("text", { text: str, originalText: str, x, y, width: w, height: lines.length * 25, ...extra }, { newId }), id };
};
const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 0, 0, 100, 60), ...extra });

// scene: elements in the drawing; selection: what env.selected returns (defaults to the whole scene).
function setup({ scene = [], selection = scene, editor = true, form = null } = {}) {
  const toasts = [];
  const writes = [];
  const forms = [];
  const app = {};
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : null),
    selected: () => selection,
    live: () => scene,
    toast: (m) => toasts.push(m),
    apply: (ed, label, next, opts) => { writes.push({ label, out: next(scene), opts }); return true; },
    form: async (spec) => { forms.push(spec); return typeof form === "function" ? form(spec) : form; },
    newId,
    measure,
  };
  const rows = Object.fromEntries(pack.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, writes, forms };
}

const ALL = ["split-lines", "join-texts", "text-to-sticky", "lines-to-sticky-grid", "repeat-text", "text-outline", "font-up", "font-down", "font-step", "font-next-step", "font-prev-step", "font-match-zoom", "fit-width", "wrap-boxes", "unwrap-boxes", "link-alias", "text-on-arc", "text-along-line"];

test("pack identity and row shape", () => {
  assert.equal(pack.id, "text");
  assert.equal(pack.group, "Text");
  const { rows } = setup();
  assert.deepEqual(Object.keys(rows), ALL);
  const labels = Object.values(rows).map((r) => r.label);
  assert.equal(new Set(labels.map((l) => l.toLowerCase())).size, labels.length);
  for (const r of Object.values(rows)) {
    assert.ok(r.label.length <= 30, r.label);
    assert.equal(typeof r.run, "function");
    assert.ok(Array.isArray(r.keywords) && r.keywords.length);
  }
  for (const id of ["lines-to-sticky-grid", "repeat-text", "text-outline", "fit-width", "link-alias", "text-on-arc"]) assert.ok(rows[id].label.endsWith("…"), id);
});

test("with no editor nothing is written and nothing else is toasted", async () => {
  const { rows, toasts, writes, forms } = setup({ editor: false });
  for (const r of Object.values(rows)) await r.run({});
  assert.deepEqual(toasts, []);
  assert.equal(writes.length, 0);
  assert.equal(forms.length, 0);
});

test("with nothing selected every command toasts one hint and writes nothing", async () => {
  const { rows, toasts, writes, forms } = setup({ scene: [], selection: [] });
  for (const r of Object.values(rows)) await r.run({});
  assert.equal(toasts.length, ALL.length);
  assert.ok(toasts.every((m) => typeof m === "string" && m.length > 0 && m.length < 60));
  assert.equal(writes.length, 0);
  assert.equal(forms.length, 0);
});

test("split lines: one write, original removed, pieces selected", async () => {
  const t = text("t", "a\nb");
  const { rows, writes, toasts } = setup({ scene: [t] });
  await rows["split-lines"].run({});
  assert.equal(writes.length, 1);
  assert.equal(writes[0].out.length, 3);
  assert.equal(writes[0].out[0].isDeleted, true);
  assert.equal(writes[0].opts.select.length, 2);
  assert.deepEqual(toasts, []);
  const single = setup({ scene: [text("s", "one")] });
  await single.rows["split-lines"].run({});
  assert.equal(single.writes.length, 0);
  assert.equal(single.toasts.length, 1);
});

test("join texts needs two; with two it writes once", async () => {
  const a = text("a", "x", 0, 0);
  const b = text("b", "y", 0, 40);
  const ok = setup({ scene: [a, b] });
  await ok.rows["join-texts"].run({});
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out.at(-1).text, "x\ny");
  const one = setup({ scene: [a] });
  await one.rows["join-texts"].run({});
  assert.equal(one.writes.length, 0);
  assert.equal(one.toasts.length, 1);
});

test("text to sticky notes and wrap/unwrap boxes", async () => {
  const t = text("t", "Idea");
  const s = setup({ scene: [t] });
  await s.rows["text-to-sticky"].run({});
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].out.filter((e) => e.type === "rectangle").length, 1);
  const w = setup({ scene: [t] });
  await w.rows["wrap-boxes"].run({});
  assert.equal(w.writes.length, 1);
  assert.equal(w.writes[0].out[0].type, "rectangle");
  const box = rect("c", { boundElements: [{ id: "l", type: "text" }] });
  const l = text("l", "Hi", 10, 10, { containerId: "c" });
  const u = setup({ scene: [box, l] });
  await u.rows["unwrap-boxes"].run({});
  assert.equal(u.writes.length, 1);
  assert.equal(u.writes[0].out[0].isDeleted, true);
  assert.equal(u.writes[0].out[1].containerId, null);
  const none = setup({ scene: [rect("e")] });
  await none.rows["unwrap-boxes"].run({});
  assert.equal(none.writes.length, 0);
  assert.equal(none.toasts.length, 1);
});

test("font size up and down write once and toast at the ends", async () => {
  const t = text("t", "Hi", 0, 0, { fontSize: 20 });
  const up = setup({ scene: [t] });
  await up.rows["font-up"].run({});
  assert.equal(up.writes[0].out[0].fontSize, 28);
  const down = setup({ scene: [t] });
  await down.rows["font-down"].run({});
  assert.equal(down.writes[0].out[0].fontSize, 16);
  const max = setup({ scene: [text("m", "Hi", 0, 0, { fontSize: 96 })] });
  await max.rows["font-up"].run({});
  assert.equal(max.writes.length, 0);
  assert.equal(max.toasts.length, 1);
});

test("lines to sticky grid: form, write, cancel and bad numbers", async () => {
  const t = text("t", "a\nb\nc");
  const ok = setup({ scene: [t], form: { columns: 2, gap: 10 } });
  await ok.rows["lines-to-sticky-grid"].run({});
  assert.equal(ok.forms.length, 1);
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out.filter((e) => e.type === "rectangle").length, 3);
  const again = setup({ scene: [t], form: { columns: 2, gap: 10 } });
  await again.rows["lines-to-sticky-grid"].run({});
  assert.equal(again.forms[0].fields[0].value, 2);
  const cancel = setup({ scene: [t], form: null });
  await cancel.rows["lines-to-sticky-grid"].run({});
  assert.equal(cancel.writes.length, 0);
  assert.deepEqual(cancel.toasts, []);
  const bad = setup({ scene: [t], form: { columns: "x", gap: 10 } });
  await bad.rows["lines-to-sticky-grid"].run({});
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
});

test("repeat text asks for the count and repeats the series", async () => {
  const a = text("a", "Step 1", 0, 0);
  const b = text("b", "Step 2", 0, 40);
  const ok = setup({ scene: [a, b], form: { count: 2 } });
  await ok.rows["repeat-text"].run({});
  assert.equal(ok.writes.length, 1);
  assert.deepEqual(ok.writes[0].out.slice(2).map((e) => e.text), ["Step 3", "Step 4"]);
  const cancel = setup({ scene: [a, b], form: null });
  await cancel.rows["repeat-text"].run({});
  assert.equal(cancel.writes.length, 0);
  const one = setup({ scene: [a] });
  await one.rows["repeat-text"].run({});
  assert.equal(one.forms.length, 0);
  assert.equal(one.toasts.length, 1);
});

test("text outline defaults to the contrast colour and writes copies under the text", async () => {
  const t = text("t", "Hi", 0, 0, { strokeColor: "#000000" });
  const ok = setup({ scene: [t], form: (spec) => ({ color: spec.fields[0].value, thickness: 2 }) });
  await ok.rows["text-outline"].run({});
  assert.equal(ok.forms[0].fields[0].value, "#ffffff");
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out.length, 9);
  assert.equal(ok.writes[0].out[8].id, "t");
  const bad = setup({ scene: [t], form: { color: "nope", thickness: 2 } });
  await bad.rows["text-outline"].run({});
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
  const cancel = setup({ scene: [t], form: null });
  await cancel.rows["text-outline"].run({});
  assert.equal(cancel.writes.length, 0);
});

test("fit text width wraps, accepts auto, rejects junk and honours cancel", async () => {
  const t = text("t", "one two three four five six seven", 0, 0);
  const ok = setup({ scene: [t], form: { width: "60" } });
  await ok.rows["fit-width"].run({});
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out[0].autoResize, false);
  const auto = setup({ scene: [t], form: { width: "auto" } });
  await auto.rows["fit-width"].run({});
  assert.equal(auto.writes[0].out[0].autoResize, true);
  const bad = setup({ scene: [t], form: { width: "wide" } });
  await bad.rows["fit-width"].run({});
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
  const cancel = setup({ scene: [t], form: null });
  await cancel.rows["fit-width"].run({});
  assert.equal(cancel.writes.length, 0);
  assert.deepEqual(cancel.toasts, []);
});

test("link alias: one field per link, blank leaves it, none found toasts", async () => {
  const t = text("t", "see [[Page A]] and [[Page B]]", 0, 0);
  const ok = setup({ scene: [t], form: { a0: "A", a1: "" } });
  await ok.rows["link-alias"].run({});
  assert.equal(ok.forms[0].fields.length, 2);
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out[0].text, "see [A]([[Page A]]) and [[Page B]]");
  const blank = setup({ scene: [t], form: { a0: "", a1: "" } });
  await blank.rows["link-alias"].run({});
  assert.equal(blank.writes.length, 0);
  assert.equal(blank.toasts.length, 1);
  const none = setup({ scene: [text("p", "plain")] });
  await none.rows["link-alias"].run({});
  assert.equal(none.forms.length, 0);
  assert.equal(none.toasts.length, 1);
  const cancel = setup({ scene: [t], form: null });
  await cancel.rows["link-alias"].run({});
  assert.equal(cancel.writes.length, 0);
  assert.deepEqual(cancel.toasts, []);
});

test("text on arc: form, one write of letters, cancel and invalid input", async () => {
  const t = text("t", "Hello");
  const ok = setup({ scene: [t], form: { radius: 150, start: -90, direction: "cw", spacing: 1 } });
  await ok.rows["text-on-arc"].run({});
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out.length, 6);
  assert.equal(ok.writes[0].opts.select.length, 5);
  const ccw = setup({ scene: [t], form: { radius: 150, start: 90, direction: "ccw", spacing: 1.5 } });
  await ccw.rows["text-on-arc"].run({});
  assert.equal(ccw.writes.length, 1);
  const cancel = setup({ scene: [t], form: null });
  await cancel.rows["text-on-arc"].run({});
  assert.equal(cancel.writes.length, 0);
  const bad = setup({ scene: [t], form: { radius: "x", start: 0, direction: "cw", spacing: 1 } });
  await bad.rows["text-on-arc"].run({});
  assert.equal(bad.writes.length, 0);
  assert.equal(bad.toasts.length, 1);
  const multi = setup({ scene: [text("m", "a\nb")] });
  await multi.rows["text-on-arc"].run({});
  assert.equal(multi.forms.length, 0);
  assert.equal(multi.toasts.length, 1);
});

test("text along line needs one text and one line", async () => {
  const line = { ...baseElement("ln", "line", 0, 100, 100, 0), points: [[0, 0], [100, 0]] };
  const t = text("t", "path");
  const ok = setup({ scene: [t, line] });
  await ok.rows["text-along-line"].run({});
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.writes[0].out.length, 6);
  assert.equal(ok.writes[0].out[1], line);
  const noLine = setup({ scene: [t] });
  await noLine.rows["text-along-line"].run({});
  assert.equal(noLine.writes.length, 0);
  assert.equal(noLine.toasts.length, 1);
});

test("locked texts are never changed", async () => {
  const t = text("t", "a\nb", 0, 0, { locked: true });
  const { rows, writes, toasts } = setup({ scene: [t] });
  for (const id of ["split-lines", "text-to-sticky", "wrap-boxes", "font-up"]) await rows[id].run({});
  assert.equal(writes.length, 0);
  assert.equal(toasts.length, 4);
});
