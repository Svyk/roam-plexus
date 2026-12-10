import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as print from "../src/packs/print.js";
import { makeDom } from "./viewer-dom.js";

import { tagMarker } from "../src/model/marker-tools.js";
import { markerFrame } from "../src/model/style-tools.js";
import { printFields, readPrintChoice } from "../src/model/print-tools.js";

const frame = (id, x, y, w = 160, h = 90, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: id, ...extra });
const rect = (id, x, y, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 40, 30), ...extra });
const markerScene = () => {
  let n = 0;
  const [m, title] = tagMarker(markerFrame([rect("r1", 40, 40)], { newId: () => `mk${++n}`, measure: (t, s) => t.length * s * 0.5, center: { x: 0, y: 0 } }));
  return [m, title, rect("r1", 40, 40), rect("r2", 1000, 1000)];
};
const deck = () => [frame("a", 0, 0), frame("b", 300, 0), frame("c", 600, 0), rect("r1", 10, 10, { frameId: "a" }), rect("r2", 310, 10, { frameId: "b" })];

function setup({ elements = deck(), selection = [], editor = true, answers = [], scripted = false, host, exportFails = false, settings = {} } = {}) {
  print.forgetAnswers();
  const state = { elements: [...elements], selection: [...selection], toasts: [], writes: [], inserts: [], png: [], svg: [], printed: [], urls: [], revoked: [], forms: [] };
  const { doc, win } = makeDom();
  const iframe = doc.createElement("iframe");
  const written = [];
  iframe.contentWindow = { focus() {}, print() { state.printed.push(written.at(-1)); }, addEventListener() {}, removeEventListener() {} };
  iframe.contentDocument = { open() {}, write(h) { written.push(h); }, close() {}, images: [] };
  const realCreate = doc.createElement;
  doc.createElement = (tag) => (tag === "iframe" ? iframe : realCreate(tag));
  win.Blob = class { constructor(parts, opts) { this.parts = parts; this.opts = opts; } };
  let n = 0;
  win.URL = { createObjectURL: () => { const u = `blob:p${++n}`; state.urls.push(u); return u; }, revokeObjectURL: (u) => state.revoked.push(u) };
  const ed = { app: { state: { theme: "light" } }, drawingUid: "uid000001" };
  const queue = [...answers];
  let ids = 0;
  const env = {
    doc, win, host, settings: () => settings,
    editor: () => (editor ? ed : null),
    need: () => (editor ? ed : null),
    all: () => state.elements,
    live: () => state.elements.filter((e) => !e.isDeleted),
    selectedIds: () => state.selection,
    selected: (_app, { boundText = true } = {}) => {
      const set = new Set(state.selection);
      return state.elements.filter((e) => !e.isDeleted && set.has(e.id) && (boundText || !e.containerId));
    },
    toast: (m) => state.toasts.push(m),
    form: async (spec) => { state.forms.push(spec); const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a }; },
    insert: (_ed, label, els, opts) => { state.inserts.push({ label, els, opts }); state.elements = [...state.elements, ...els]; return true; },
    apply: (_ed, label, next) => { state.writes.push(label); state.elements = next(state.elements); return true; },
    scripted: () => scripted,
    newId: () => `new${++ids}`,
    onEditorClose: () => () => {},
    plexus: () => ({
      scene: () => ({
        exportPng: async (idsIn, opts) => { state.png.push({ ids: idsIn, opts }); if (exportFails) return null; return new win.Blob(["png"], { type: "image/png" }); },
        exportSvg: async (idsIn) => { state.svg.push(idsIn); return "<svg/>"; },
      }),
    }),
  };
  return { env, state, ed, rows: () => print.commands(env), cmd: (id) => print.commands(env).find((r) => r.id === id), written };
}


test("markers never print: a marker counts as a frame and prints what is inside it, without the marker or its title", async () => {
  const t = setup({ elements: markerScene() });
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = t.env.doc.body.querySelector("div.plexus-print-dialog");
  const button = dialogNode.querySelector("button.plexus-toolbar-button");
  for (const fn of button.listeners.click) fn({ stopPropagation() {} });
  await run;
  assert.equal(t.state.png.length, 1);
  assert.deepEqual(t.state.png[0].ids, ["r1"]);
});

test("markers never print: a selection that holds a marker renders without it and its title", async () => {
  const els = markerScene();
  const t = setup({ elements: els, selection: els.map((e) => e.id) });
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = t.env.doc.body.querySelector("div.plexus-print-dialog");
  const button = dialogNode.querySelector("button.plexus-toolbar-button");
  for (const fn of button.listeners.click) fn({ stopPropagation() {} });
  await run;
  assert.equal(t.state.png.length, 1);
  assert.deepEqual(t.state.png[0].ids.sort(), ["r1", "r2"]);
});

test("readPrintChoice takes markers: one page per marker, no handout layout, no notes, no skipping", () => {
  const read = readPrintChoice({ what: "markers", layout: "4", notes: "beside", skipped: true });
  assert.equal(read.choice.what, "markers");
  assert.equal(read.choice.layout, "1");
  assert.equal(read.choice.notes, "none");
  assert.equal(read.choice.skipped, false);
  const fields = printFields({}, { hasFrames: true, hasMarkers: true });
  assert.deepEqual(fields.find((f) => f.key === "what").options.map((o) => o.value), ["frames", "markers", "drawing"]);
  assert.deepEqual(printFields({}, { hasFrames: true }).find((f) => f.key === "what").options.map((o) => o.value), ["frames", "drawing"]);
});

test("a selected marker alone is not a print selection", async () => {
  const els = markerScene();
  const t = setup({ elements: els, selection: [els[0].id], scripted: true, answers: [{}] });
  await t.cmd("print").run({});
  const what = t.state.forms[0].fields.find((f) => f.key === "what");
  assert.equal(what.options.some((o) => o.value === "selection"), false);
});

test("Marker frames only is a page source next to Frames, one page per marker with contents", async () => {
  const els = [...deck(), ...markerScene().map((e) => (e.id === "r1" ? { ...e, id: "mr1" } : e.id === "r2" ? { ...e, id: "mr2" } : e))];
  const t = setup({ elements: els, scripted: true, answers: [{ what: "markers", layout: "4", notes: "beside" }] });
  const out = await t.cmd("print").run({});
  const what = t.state.forms[0].fields.find((f) => f.key === "what");
  assert.deepEqual(what.options.map((o) => o.value), ["frames", "markers", "drawing"]);
  assert.equal(out.items, 1);
  assert.equal(out.pages, 1);
  assert.match(t.state.toasts.at(-1), /Would print/);
});

test("Marker frames only is not offered when no marker holds anything", async () => {
  const t = setup({ scripted: true, answers: [{}] });
  await t.cmd("print").run({});
  const what = t.state.forms[0].fields.find((f) => f.key === "what");
  assert.equal(what.options.some((o) => o.value === "markers"), false);
  const empty = setup({ elements: [rect("zz", 5000, 5000), markerScene()[0]], scripted: true, answers: [{ what: "markers" }] });
  await empty.cmd("print").run({});
  assert.equal(empty.state.forms[0].fields.find((f) => f.key === "what").options.some((o) => o.value === "markers"), false);
});
