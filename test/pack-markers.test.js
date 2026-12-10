import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { isMarker, tagMarker, titleOf } from "../src/model/marker-tools.js";
import { markerFrame } from "../src/model/style-tools.js";
import * as markers from "../src/packs/markers.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });

function setup({ elements, selection = [], editor = true, form = null, width = 1600, height = 900 } = {}) {
  let n = 0;
  const [rect, text] = tagMarker(markerFrame([el("a", "rectangle", 40, 40, 50, 30)], { newId: () => `m${++n}`, measure: (t, s) => t.length * s * 0.5, center: { x: 0, y: 0 } }));
  const state = {
    elements: elements ?? [rect, text, el("a", "rectangle", 40, 40, 50, 30), el("f", "frame", 1000, 0, 400, 300, { name: "Slide" })],
    selection, toasts: [], writes: [], forms: [], settings: [],
  };
  const ed = { app: { state: { width, height } }, drawingUid: "uid000001" };
  const env = {
    need: () => (editor ? ed : null),
    all: () => state.elements,
    live: () => state.elements.filter((e) => !e.isDeleted),
    selected: () => { const s = new Set(state.selection); return state.elements.filter((e) => !e.isDeleted && s.has(e.id)); },
    toast: (m) => state.toasts.push(m),
    apply: (_ed, label, next, opts) => { state.writes.push({ label, opts }); state.elements = next(state.elements); return true; },
    form: async (spec) => { state.forms.push(spec); return typeof form === "function" ? form(spec) : form; },
    newId: () => `n${++n}`,
    measure: (t, s) => t.length * s * 0.5,
    setSetting: (k, v) => { state.settings.push([k, v]); return true; },
  };
  const rows = Object.fromEntries(markers.commands(env).map((r) => [r.id, r]));
  return { rows, state, rect, text };
}

test("the pack has plain unique labels, a when and a short hint on every row", () => {
  assert.equal(markers.id, "markers");
  const { rows } = setup();
  const list = Object.values(rows);
  assert.deepEqual(list.map((r) => r.label), ["Hide marker frames", "Hide marker titles", "Frame to marker", "Marker to frame", "Marker title…", "Fit frame to screen…"]);
  assert.equal(new Set(list.map((r) => r.label.toLowerCase())).size, list.length);
  for (const r of list) {
    assert.ok(r.when);
    assert.ok(r.hint && r.hint.length <= 60, r.id);
    assert.ok(r.label.length <= 30);
  }
});

test("no editor: every command stops quietly", async () => {
  const { rows, state } = setup({ editor: false });
  for (const row of Object.values(rows)) await row.run({});
  assert.deepEqual(state.toasts, []);
  assert.deepEqual(state.writes, []);
});

test("hide marker frames: one write, live, the setting follows, a second run shows them again", async () => {
  const t = setup();
  await t.rows["hide-markers"].run({});
  assert.equal(t.state.writes.length, 1);
  assert.equal(t.state.writes[0].label, "Hide marker frames");
  assert.equal(t.state.elements.find((e) => e.id === t.rect.id).opacity, 0);
  assert.equal(t.state.elements.find((e) => e.id === "a").opacity, 100);
  assert.deepEqual(t.state.settings, [["markerOnlyHidden", true]]);
  assert.deepEqual(t.state.toasts, ["Marker frames hidden"]);
  await t.rows["hide-markers"].run({});
  assert.equal(t.state.elements.find((e) => e.id === t.rect.id).opacity, 100);
  assert.deepEqual(t.state.settings.at(-1), ["markerOnlyHidden", false]);
  assert.equal(t.state.toasts.at(-1), "Marker frames shown");
});

test("hide marker titles leaves the boxes drawn; no markers means a toast and no write", async () => {
  const t = setup();
  await t.rows["hide-marker-titles"].run({});
  assert.equal(t.state.elements.find((e) => e.id === t.text.id).opacity, 0);
  assert.equal(t.state.elements.find((e) => e.id === t.rect.id).opacity, 100);
  assert.deepEqual(t.state.settings, [["markerTitlesHidden", true]]);
  const none = setup({ elements: [el("a", "rectangle", 0, 0, 5, 5)] });
  await none.rows["hide-markers"].run({});
  await none.rows["hide-marker-titles"].run({});
  assert.deepEqual(none.state.toasts, ["No marker frames in this drawing", "No marker titles in this drawing"]);
  assert.deepEqual(none.state.writes, []);
});

test("titles switch while the boxes are hidden says why nothing changed", async () => {
  const t = setup();
  await t.rows["hide-markers"].run({});
  await t.rows["hide-marker-titles"].run({});
  assert.equal(t.state.toasts.at(-1), "Marker frames are hidden");
  assert.equal(t.state.writes.length, 1);
});

test("frame to marker: one undo step, same id, selection is the new marker", async () => {
  const t = setup({ selection: ["f"] });
  await t.rows["frame-to-marker"].run({});
  assert.equal(t.state.writes.length, 1);
  assert.deepEqual(t.state.writes[0].opts.select, ["f"]);
  const m = t.state.elements.find((e) => e.id === "f");
  assert.equal(isMarker(m), true);
  assert.equal(titleOf(t.state.elements, m).text, "Slide");
  assert.equal(t.state.elements.find((e) => e.id === "a").x, 40);
});

test("frame to marker with no frame selected, or a locked one, writes nothing", async () => {
  const t = setup({ selection: ["a"] });
  await t.rows["frame-to-marker"].run({});
  assert.deepEqual(t.state.toasts, ["Select a frame first"]);
  const locked = setup({ elements: [el("f", "frame", 0, 0, 10, 10, { locked: true })], selection: ["f"] });
  await locked.rows["frame-to-marker"].run({});
  assert.deepEqual(locked.state.toasts, ["Those frames are locked"]);
  assert.deepEqual([t.state.writes, locked.state.writes], [[], []]);
});

test("marker to frame: one undo step, same id, name from the title, the title goes", async () => {
  const t = setup();
  t.state.selection = [t.rect.id];
  await t.rows["marker-to-frame"].run({});
  assert.equal(t.state.writes.length, 1);
  const f = t.state.elements.find((e) => e.id === t.rect.id);
  assert.equal(f.type, "frame");
  assert.equal(f.name, "Marker");
  assert.equal(t.state.elements.find((e) => e.id === t.text.id).isDeleted, true);
  assert.equal(t.state.elements.find((e) => e.id === "a").frameId, t.rect.id);
  assert.deepEqual(t.state.writes[0].opts.select, [t.rect.id]);
});

test("marker to frame with a frame or nothing selected toasts and writes nothing", async () => {
  const t = setup({ selection: ["f"] });
  await t.rows["marker-to-frame"].run({});
  assert.deepEqual(t.state.toasts, ["Select a marker first"]);
  assert.deepEqual(t.state.writes, []);
});

test("marker title: sets the words, a page reference stays as written, cancel writes nothing", async () => {
  const t = setup({ form: { text: "[[Weekly plan]]" } });
  t.state.selection = [t.rect.id];
  await t.rows["marker-title"].run({});
  assert.equal(t.state.writes.length, 1);
  const title = t.state.elements.find((e) => e.id === t.text.id);
  assert.equal(title.text, "[[Weekly plan]]");
  assert.equal(title.originalText, "[[Weekly plan]]");
  assert.ok(Number.isFinite(title.width));
  const cancel = setup({ form: null });
  cancel.state.selection = [cancel.rect.id];
  await cancel.rows["marker-title"].run({});
  const empty = setup({ form: { text: "   " } });
  empty.state.selection = [empty.rect.id];
  await empty.rows["marker-title"].run({});
  assert.deepEqual([cancel.state.writes, empty.state.writes], [[], []]);
  assert.deepEqual(empty.state.toasts, ["Type a title"]);
  const none = setup();
  await none.rows["marker-title"].run({});
  assert.deepEqual(none.state.toasts, ["Select one marker first"]);
});

test("fit frame to screen: this screen's shape, centre kept, one undo step", async () => {
  const t = setup({ selection: ["f"], form: { shape: "screen", mode: "grow" }, width: 1000, height: 500 });
  await t.rows["fit-frame-screen"].run({});
  assert.equal(t.state.writes.length, 1);
  const f = t.state.elements.find((e) => e.id === "f");
  assert.equal(f.width / f.height, 2);
  assert.equal(f.x + f.width / 2, 1200);
  assert.equal(f.y + f.height / 2, 150);
  assert.deepEqual(t.state.writes[0].opts.select, ["f"]);
});

test("fit a marker to 4:3 shrinking: the title follows the corner", async () => {
  const t = setup({ form: { shape: "4:3", mode: "shrink" } });
  t.state.selection = [t.rect.id];
  await t.rows["fit-frame-screen"].run({});
  const r = t.state.elements.find((e) => e.id === t.rect.id);
  assert.ok(Math.abs(r.width / r.height - 4 / 3) < 1e-9);
  const title = t.state.elements.find((e) => e.id === t.text.id);
  assert.equal(title.x, r.x);
  assert.ok(title.y + title.height <= r.y);
});

test("fit frame to screen: nothing selected, cancelled form, a canvas with no size, already that shape", async () => {
  const none = setup({ selection: ["a"] });
  await none.rows["fit-frame-screen"].run({});
  assert.deepEqual(none.state.toasts, ["Select a frame or marker first"]);
  const cancel = setup({ selection: ["f"], form: null });
  await cancel.rows["fit-frame-screen"].run({});
  const blank = setup({ selection: ["f"], form: { shape: "screen" }, width: 0, height: 0 });
  await blank.rows["fit-frame-screen"].run({});
  assert.deepEqual(blank.state.toasts, ["The canvas has no size yet"]);
  const same = setup({ selection: ["f"], form: { shape: "4:3", mode: "grow" } });
  await same.rows["fit-frame-screen"].run({});
  assert.deepEqual(same.state.toasts, ["Already that shape"]);
  assert.deepEqual([none.state.writes, cancel.state.writes, blank.state.writes, same.state.writes], [[], [], [], []]);
});

test("the two marker settings have ids, default to off and read true only when true", async () => {
  const { SETTING_IDS, readSettings } = await import("../src/settings.js");
  assert.equal(SETTING_IDS.markerOnlyHidden, "marker-only-hidden");
  assert.equal(SETTING_IDS.markerTitlesHidden, "marker-titles-hidden");
  const api = (init = {}) => ({ settings: { get: (id) => init[id], set: async () => {} } });
  const d = readSettings(api());
  assert.deepEqual([d.markerOnlyHidden, d.markerTitlesHidden], [false, false]);
  const s = readSettings(api({ "marker-only-hidden": true, "marker-titles-hidden": "true" }));
  assert.deepEqual([s.markerOnlyHidden, s.markerTitlesHidden], [true, true]);
  const junk = readSettings(api({ "marker-only-hidden": "yes", "marker-titles-hidden": 1 }));
  assert.deepEqual([junk.markerOnlyHidden, junk.markerTitlesHidden], [false, false]);
});
