import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as style from "../src/packs/style.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 60), ...extra });

// Fake env: `scene` is the whole drawing, `selection` the selected elements (the pack asks for those through selected()).
function setup({ scene = [], selection = scene, editor = true, form = null, pick = null } = {}) {
  const toasts = [];
  const writes = [];
  const forms = [];
  const picks = [];
  let n = 0;
  const env = {
    need: () => (editor ? { app: { id: "app" }, drawingUid: "uid000001" } : null),
    selected: () => selection,
    live: () => scene.filter((e) => !e.isDeleted),
    toast: (m) => toasts.push(m),
    apply: (ed, label, next, opts) => { writes.push({ label, out: next(scene), opts }); return true; },
    form: async (spec) => { forms.push(spec); return typeof form === "function" ? form(spec) : form; },
    pick: async (spec) => { picks.push(spec); return typeof pick === "function" ? pick(spec) : pick; },
    newId: () => `id${++n}`,
    measure: (t, s) => t.length * s * 0.5,
    center: () => ({ x: 100, y: 50 }),
  };
  const rows = Object.fromEntries(style.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, writes, forms, picks };
}

const byId = (out, id) => out.find((e) => e.id === id);

test("the pack exposes its id, group and unique plain labels", () => {
  assert.equal(style.id, "style");
  assert.equal(style.group, "Style");
  const { rows } = setup();
  const labels = Object.values(rows).map((r) => r.label);
  assert.equal(new Set(labels.map((l) => l.toLowerCase())).size, labels.length);
  assert.deepEqual(labels, [
    "Adjust colours…", "Darken fill", "Lighten fill", "Darken stroke", "Lighten stroke", "Fill opacity…", "Invert colours",
    "Stroke width…", "Hairline stroke", "Heavy stroke", "Change shape…", "Fill pattern…", "Sketchiness…", "Colour scheme…", "Next accent", "Save colours as scheme…", "Remove colour scheme…", "Marker frame",
  ]);
  for (const l of labels) assert.ok(l.length <= 30);
});

test("every command stops quietly when there is no editor", async () => {
  const { rows, toasts, writes } = setup({ editor: false });
  for (const row of Object.values(rows)) await row.run({});
  assert.deepEqual(toasts, []);
  assert.deepEqual(writes, []);
});

test("commands that need a selection toast and write nothing when nothing is selected", async () => {
  const { rows, toasts, writes } = setup({ scene: [el("a", "rectangle")], selection: [] });
  for (const k of ["darken-fill", "lighten-fill", "darken-stroke", "lighten-stroke", "fill-opacity", "stroke-width", "hairline", "heavy", "change-shape", "fill-pattern", "sketchiness"]) {
    await rows[k].run({});
  }
  assert.equal(toasts.length, 11);
  assert.deepEqual(writes, []);
});

test("darken and lighten fill step the background lightness once and skip transparent fills", async () => {
  const a = el("a", "rectangle", { backgroundColor: "#808080" });
  const none = el("b", "rectangle");
  const { rows, writes, toasts } = setup({ scene: [a, none] });
  await rows["darken-fill"].run({});
  assert.equal(writes.length, 1);
  assert.equal(writes[0].label, "Darken fill");
  assert.equal(writes[0].opts, undefined);
  assert.equal(byId(writes[0].out, "a").backgroundColor, "#676767");
  assert.ok(byId(writes[0].out, "a").version > a.version);
  assert.equal(byId(writes[0].out, "b"), none);
  assert.equal(a.backgroundColor, "#808080");
  await rows["lighten-fill"].run({});
  assert.equal(byId(writes[1].out, "a").backgroundColor, "#9a9a9a");
  assert.deepEqual(toasts, []);
  const flat = setup({ scene: [none] });
  await flat.rows["darken-fill"].run({});
  assert.deepEqual(flat.toasts, ["No fill to darken"]);
  assert.deepEqual(flat.writes, []);
});

test("darken and lighten stroke change the stroke colour and leave locked elements alone", async () => {
  const a = el("a", "rectangle", { strokeColor: "#808080" });
  const l = el("l", "rectangle", { strokeColor: "#808080", locked: true });
  const { rows, writes } = setup({ scene: [a, l] });
  await rows["darken-stroke"].run({});
  assert.equal(byId(writes[0].out, "a").strokeColor, "#676767");
  assert.equal(byId(writes[0].out, "l"), l);
  await rows["lighten-stroke"].run({});
  assert.equal(byId(writes[1].out, "a").strokeColor, "#9a9a9a");
});

test("adjust colours: one write from the form, remembered values, selection title", async () => {
  const a = el("a", "rectangle", { strokeColor: "#ff0000", backgroundColor: "#ff0000", opacity: 100 });
  const b = el("b", "rectangle", { strokeColor: "#ff0000", backgroundColor: "#ff0000" });
  const { rows, writes, forms } = setup({ scene: [a, b], selection: [a], form: { target: "stroke", hue: 120, saturation: 0, lightness: 0, opacity: -50 } });
  await rows.adjust.run({});
  assert.equal(forms[0].title, "Adjust colours");
  assert.equal(writes.length, 1);
  const out = writes[0].out;
  assert.equal(byId(out, "a").strokeColor, "#00ff00");
  assert.equal(byId(out, "a").backgroundColor, "#ff0000");
  assert.equal(byId(out, "a").opacity, 50);
  assert.equal(byId(out, "b"), b);
  await rows.adjust.run({});
  const fields = Object.fromEntries(forms[1].fields.map((f) => [f.key, f.value]));
  assert.deepEqual(fields, { target: "stroke", hue: 120, saturation: 0, lightness: 0, opacity: -50 });
});

test("adjust colours with nothing selected says so in the title and covers every unlocked element", async () => {
  const a = el("a", "rectangle", { strokeColor: "#ff0000" });
  const l = el("l", "rectangle", { strokeColor: "#ff0000", locked: true });
  const gone = el("g", "rectangle", { strokeColor: "#ff0000", isDeleted: true });
  const { rows, writes, forms } = setup({ scene: [a, l, gone], selection: [], form: { target: "both", hue: 120, saturation: 0, lightness: 0, opacity: 0 } });
  await rows.adjust.run({});
  assert.equal(forms[0].title, "Adjust colours: whole drawing");
  assert.equal(byId(writes[0].out, "a").strokeColor, "#00ff00");
  assert.equal(byId(writes[0].out, "l"), l);
  assert.equal(byId(writes[0].out, "g"), gone);
});

test("adjust colours: cancel writes nothing, bad numbers toast, all-zero says nothing to change, empty drawing toasts", async () => {
  const a = el("a", "rectangle", { strokeColor: "#ff0000" });
  const cancelled = setup({ scene: [a], form: null });
  await cancelled.rows.adjust.run({});
  assert.deepEqual(cancelled.writes, []);
  assert.deepEqual(cancelled.toasts, []);
  const bad = setup({ scene: [a], form: { target: "both", hue: "x", saturation: 0, lightness: 0, opacity: 0 } });
  await bad.rows.adjust.run({});
  assert.deepEqual(bad.writes, []);
  assert.equal(bad.toasts.length, 1);
  const zero = setup({ scene: [a], form: { target: "both", hue: 0, saturation: 0, lightness: 0, opacity: 0 } });
  await zero.rows.adjust.run({});
  assert.deepEqual(zero.toasts, ["Nothing to change"]);
  assert.deepEqual(zero.writes, []);
  const empty = setup({ scene: [], form: { target: "both", hue: 10 } });
  await empty.rows.adjust.run({});
  assert.deepEqual(empty.toasts, ["The drawing is empty"]);
  assert.deepEqual(empty.forms, []);
  const wild = setup({ scene: [a], form: { target: "stroke", hue: 5000, saturation: 0, lightness: 0, opacity: 0 } });
  await wild.rows.adjust.run({});
  assert.equal(wild.writes.length, 1);
});

test("fill opacity writes the alpha channel; 100 writes a plain colour; cancel and bad input write nothing", async () => {
  const a = el("a", "rectangle", { backgroundColor: "#ff0000" });
  const { rows, writes, forms } = setup({ scene: [a], form: { alpha: 50 } });
  await rows["fill-opacity"].run({});
  assert.equal(byId(writes[0].out, "a").backgroundColor, "#ff000080");
  await rows["fill-opacity"].run({});
  assert.equal(forms[1].fields[0].value, 50);
  const full = setup({ scene: [el("a", "rectangle", { backgroundColor: "#ff000080" })], form: { alpha: 100 } });
  await full.rows["fill-opacity"].run({});
  assert.equal(byId(full.writes[0].out, "a").backgroundColor, "#ff0000");
  const cancelled = setup({ scene: [a], form: null });
  await cancelled.rows["fill-opacity"].run({});
  assert.deepEqual(cancelled.writes, []);
  const bad = setup({ scene: [a], form: { alpha: "" } });
  await bad.rows["fill-opacity"].run({});
  assert.deepEqual(bad.writes, []);
  assert.equal(bad.toasts.length, 1);
  const clear = setup({ scene: [el("c", "rectangle")], form: { alpha: 50 } });
  await clear.rows["fill-opacity"].run({});
  assert.deepEqual(clear.toasts, ["No fill to change"]);
});

test("invert colours flips the selection, or the whole drawing with nothing selected", async () => {
  const a = el("a", "rectangle", { strokeColor: "#1e1e1e", backgroundColor: "#ffffff" });
  const b = el("b", "rectangle", { strokeColor: "#1e1e1e" });
  const one = setup({ scene: [a, b], selection: [a] });
  await one.rows.invert.run({});
  assert.equal(byId(one.writes[0].out, "a").strokeColor, "#e1e1e1");
  assert.equal(byId(one.writes[0].out, "a").backgroundColor, "#000000");
  assert.equal(byId(one.writes[0].out, "b"), b);
  const all = setup({ scene: [a, b], selection: [] });
  await all.rows.invert.run({});
  assert.equal(all.writes.length, 1);
  assert.equal(byId(all.writes[0].out, "b").strokeColor, "#e1e1e1");
  const none = setup({ scene: [], selection: [] });
  await none.rows.invert.run({});
  assert.deepEqual(none.toasts, ["The drawing is empty"]);
});

test("stroke width opens with the first element's width, clamps, and keeps the bound label centred", async () => {
  const box = el("a", "rectangle", { strokeWidth: 2, boundElements: [{ id: "t", type: "text" }] });
  const label = el("t", "text", { width: 40, height: 20, x: 999, y: 999, textAlign: "center", verticalAlign: "middle", containerId: "a" });
  const { rows, writes, forms } = setup({ scene: [box, label], selection: [box, label], form: { width: 500 } });
  await rows["stroke-width"].run({});
  assert.equal(forms[0].fields[0].value, 2);
  assert.equal(writes.length, 1);
  const out = writes[0].out;
  assert.equal(byId(out, "a").strokeWidth, 40);
  assert.equal(byId(out, "t").strokeWidth, label.strokeWidth);
  assert.equal(byId(out, "t").x, 30);
  assert.equal(byId(out, "t").y, 20);
  assert.ok(byId(out, "t").version > label.version);
  const bad = setup({ scene: [box], form: { width: NaN } });
  await bad.rows["stroke-width"].run({});
  assert.deepEqual(bad.writes, []);
  assert.equal(bad.toasts.length, 1);
  const cancelled = setup({ scene: [box], form: null });
  await cancelled.rows["stroke-width"].run({});
  assert.deepEqual(cancelled.writes, []);
  const onlyText = setup({ scene: [label], form: { width: 3 } });
  await onlyText.rows["stroke-width"].run({});
  assert.deepEqual(onlyText.forms, []);
  assert.equal(onlyText.toasts.length, 1);
});

test("hairline and heavy set 0.5 and 8 in one write", async () => {
  const a = el("a", "rectangle", { strokeWidth: 2 });
  const { rows, writes, toasts } = setup({ scene: [a] });
  await rows.hairline.run({});
  await rows.heavy.run({});
  assert.equal(byId(writes[0].out, "a").strokeWidth, 0.5);
  assert.equal(byId(writes[1].out, "a").strokeWidth, 8);
  const same = setup({ scene: [el("a", "rectangle", { strokeWidth: 8 })] });
  await same.rows.heavy.run({});
  assert.deepEqual(same.writes, []);
  assert.deepEqual(same.toasts, ["Already that width"]);
  assert.deepEqual(toasts, []);
});

test("change shape lists only what applies and converts containers in place with their label", async () => {
  const box = el("a", "rectangle", { roundness: { type: 3 }, boundElements: [{ id: "t", type: "text" }, { id: "ar", type: "arrow" }] });
  const label = el("t", "text", { width: 40, height: 20, textAlign: "center", verticalAlign: "middle", containerId: "a", x: 0, y: 0 });
  const { rows, writes, picks } = setup({ scene: [box, label], selection: [box, label], pick: { id: "ellipse" } });
  await rows["change-shape"].run({});
  assert.deepEqual(picks[0].items.map((i) => i.id), ["rectangle", "diamond", "ellipse"]);
  const out = writes[0].out;
  const turned = byId(out, "a");
  assert.equal(turned.type, "ellipse");
  assert.equal(turned.roundness, null);
  assert.deepEqual(turned.boundElements, box.boundElements);
  assert.equal(turned.id, "a");
  assert.equal(turned.width, 100);
  assert.ok(turned.version > box.version);
  assert.ok(byId(out, "t").version > label.version);
  assert.equal(box.type, "rectangle");
});

test("change shape on lines and arrows keeps points and bindings; mixed selections get all choices", async () => {
  const bind = { elementId: "z", focus: 0, gap: 4 };
  const line = el("l", "line", { points: [[0, 0], [50, 20]], startBinding: bind, endBinding: null, roundness: null });
  const { rows, writes, picks } = setup({ scene: [line], pick: { id: "arrow" } });
  await rows["change-shape"].run({});
  assert.deepEqual(picks[0].items.map((i) => i.id), ["line", "arrow", "sharp", "curved"]);
  const arrow = byId(writes[0].out, "l");
  assert.equal(arrow.type, "arrow");
  assert.equal(arrow.endArrowhead, "arrow");
  assert.deepEqual(arrow.points, line.points);
  assert.deepEqual(arrow.startBinding, bind);
  const curved = setup({ scene: [line], pick: { id: "curved" } });
  await curved.rows["change-shape"].run({});
  assert.deepEqual(byId(curved.writes[0].out, "l").roundness, { type: 2 });
  const mixed = setup({ scene: [line, el("a", "diamond")], pick: null });
  await mixed.rows["change-shape"].run({});
  assert.equal(mixed.picks[0].items.length, 7);
  assert.deepEqual(mixed.writes, []);
});

test("change shape: nothing suitable, same shape, and cancelled pick", async () => {
  const none = setup({ scene: [el("t", "text")] });
  await none.rows["change-shape"].run({});
  assert.equal(none.toasts.length, 1);
  assert.deepEqual(none.picks, []);
  const same = setup({ scene: [el("a", "rectangle")], pick: { id: "rectangle" } });
  await same.rows["change-shape"].run({});
  assert.deepEqual(same.toasts, ["Already that shape"]);
  assert.deepEqual(same.writes, []);
});

test("fill pattern and sketchiness write their values; cancel writes nothing", async () => {
  const a = el("a", "rectangle", { fillStyle: "solid", roughness: 0 });
  const pat = setup({ scene: [a], pick: { id: "zigzag-line" } });
  await pat.rows["fill-pattern"].run({});
  assert.deepEqual(pat.picks[0].items.map((i) => i.id), ["hachure", "cross-hatch", "solid", "zigzag", "dots", "dashed", "zigzag-line"]);
  assert.equal(byId(pat.writes[0].out, "a").fillStyle, "zigzag-line");
  const rough = setup({ scene: [a], pick: { id: "3" } });
  await rough.rows.sketchiness.run({});
  assert.deepEqual(rough.picks[0].items.map((i) => i.label), ["Architect", "Artist", "Cartoonist", "Extra wobbly"]);
  assert.equal(byId(rough.writes[0].out, "a").roughness, 3);
  const cancelled = setup({ scene: [a], pick: null });
  await cancelled.rows["fill-pattern"].run({});
  await cancelled.rows.sketchiness.run({});
  assert.deepEqual(cancelled.writes, []);
  const same = setup({ scene: [a], pick: { id: "solid" } });
  await same.rows["fill-pattern"].run({});
  assert.deepEqual(same.toasts, ["Nothing to change"]);
});

test("marker frame goes to the back, grouped, and selects the new pair", async () => {
  const a = el("a", "rectangle", { x: 100, y: 100, width: 50, height: 50 });
  const { rows, writes } = setup({ scene: [a], selection: [a] });
  await rows["marker-frame"].run({});
  assert.equal(writes.length, 1);
  const { out, opts } = writes[0];
  assert.equal(out.length, 3);
  assert.equal(out[2], a);
  assert.equal(out[0].type, "rectangle");
  assert.equal(out[1].type, "text");
  assert.deepEqual(out[0].customData, { plexusMarker: true, plexus: { marker: true } });
  assert.deepEqual(out[1].customData, { plexus: { markerTitle: out[0].id } });
  assert.deepEqual([out[0].x, out[0].y, out[0].width, out[0].height], [70, 70, 110, 110]);
  assert.deepEqual(opts.select, [out[0].id, out[1].id]);
});

test("marker frame with nothing selected uses the view centre", async () => {
  const { rows, writes } = setup({ scene: [], selection: [] });
  await rows["marker-frame"].run({});
  const [rect] = writes[0].out;
  assert.deepEqual([rect.x, rect.y, rect.width, rect.height], [-100, -100, 400, 300]);
});
