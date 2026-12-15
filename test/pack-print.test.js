import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as print from "../src/packs/print.js";
import { codeCells, decodeSheetCode } from "../src/vendor/lift/marks.js";
import { makeDom } from "./viewer-dom.js";

const frame = (id, x, y, w = 160, h = 90, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: id, ...extra });
const rect = (id, x, y, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 40, 30), ...extra });
const deck = () => [frame("a", 0, 0), frame("b", 300, 0), frame("c", 600, 0), rect("r1", 10, 10, { frameId: "a" }), rect("r2", 310, 10, { frameId: "b" })];

function setup({ elements = deck(), selection = [], editor = true, answers = [], scripted = false, host, exportFails = false, settings = {}, api, lift, now } = {}) {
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
    doc, win, host, settings: () => settings, api, lift, now,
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

test("exports id, group and setup; labels are plain, unique, with a when and a short hint", () => {
  assert.equal(print.id, "print");
  assert.equal(print.group, "Print");
  assert.equal(typeof print.setup, "function");
  const rows = setup().rows();
  assert.deepEqual(rows.map((r) => r.id), ["print", "handouts", "layout", "layout-grid"]);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  for (const r of rows) {
    assert.ok(r.label && typeof r.run === "function");
    assert.equal(r.when, "any");
    assert.ok(r.hint && r.hint.length <= 60, r.id);
    assert.doesNotMatch(r.label, /vault|note |file|pane|tab\b/i);
  }
});

test("no editor: nothing happens", async () => {
  for (const id of ["print", "handouts", "layout", "layout-grid"]) {
    const t = setup({ editor: false });
    await t.cmd(id).run({});
    assert.equal(t.state.png.length + t.state.inserts.length + t.state.printed.length, 0);
  }
});

test("an empty drawing toasts instead of opening a dialog", async () => {
  const t = setup({ elements: [], scripted: true });
  await t.env.runScripted?.(() => 0);
  await t.cmd("print").run({});
  assert.deepEqual(t.state.toasts, ["Nothing to print"]);
  assert.equal(t.state.forms.length, 0);
  const h = setup({ elements: [rect("r", 0, 0)], scripted: true, answers: [{}] });
  await h.cmd("handouts").run({});
  assert.deepEqual(h.state.toasts, ["No frames in this drawing"]);
});

test("scripted print returns the page plan and never prints or renders", async () => {
  const t = setup({ scripted: true, answers: [{ paper: "a4", range: "2-3" }] });
  const out = await t.cmd("print").run({});
  assert.equal(out.pages, 2);
  assert.equal(out.total, 3);
  assert.equal(out.summary, "2 of 3 pages");
  assert.equal(t.state.png.length, 0);
  assert.equal(t.state.printed.length, 0);
  assert.match(t.state.toasts.at(-1), /Would print 2 of 3 pages/);
  const spec = t.state.forms[0];
  assert.ok(spec.fields.some((f) => f.key === "range"));
  assert.equal(spec.fields.find((f) => f.key === "what").value, "frames");
});

test("scripted answers: defaults work with an empty answer; a bad number toasts and prints nothing", async () => {
  const ok = setup({ scripted: true, answers: [{}] });
  const out = await ok.cmd("print").run({});
  assert.equal(out.total, 3);
  const bad = setup({ scripted: true, answers: [{ margin: "x" }] });
  assert.equal(await bad.cmd("print").run({}), undefined);
  assert.deepEqual(bad.state.toasts, ["Margin must be a number from 0 to 50"]);
  const range = setup({ scripted: true, answers: [{ range: "nope" }] });
  await range.cmd("print").run({});
  assert.match(range.state.toasts[0], /not a page/);
});

test("scripted: the selection is offered when there is one and used when asked for", async () => {
  const t = setup({ scripted: true, selection: ["r1"], answers: [{}] });
  const out = await t.cmd("print").run({});
  assert.equal(t.state.forms[0].fields.find((f) => f.key === "what").value, "selection");
  assert.equal(out.items, 1);
  const none = setup({ scripted: true, answers: [{ what: "selection" }] });
  await none.cmd("print").run({});
  assert.deepEqual(none.state.toasts, ["Select something first"]);
});

test("scripted: the whole drawing as one item, tiled at actual size", async () => {
  const wide = [rect("a", 0, 0), rect("b", 4000, 2400)];
  const t = setup({ elements: wide, scripted: true, answers: [{ what: "drawing", fit: "actual", orientation: "landscape" }] });
  const out = await t.cmd("print").run({});
  assert.ok(out.grid.cols >= 3 && out.grid.rows >= 2);
  assert.match(out.summary, /×/);
});

test("scripted handouts: layout 4 is the default, 3 frames on one page", async () => {
  const t = setup({ scripted: true, answers: [{}] });
  const out = await t.cmd("handouts").run({});
  assert.equal(t.state.forms[0].fields.find((f) => f.key === "layout").value, "4");
  assert.equal(out.total, 1);
  const six = setup({ elements: Array.from({ length: 13 }, (_, i) => frame(`f${i}`, i * 200, 0)), scripted: true, answers: [{ layout: "6" }] });
  assert.equal((await six.cmd("handouts").run({})).total, 3);
});

test("settings supply the paper and the margin", async () => {
  const t = setup({ scripted: true, answers: [{}], settings: { printSize: "a4", printMargin: "15" } });
  await t.cmd("print").run({});
  const fields = t.state.forms[0].fields;
  assert.equal(fields.find((f) => f.key === "paper").value, "a4");
  assert.equal(fields.find((f) => f.key === "margin").value, 15);
  const slide = setup({ scripted: true, answers: [{}], settings: { printSize: "16:9" } });
  await slide.cmd("print").run({});
  assert.equal(slide.state.forms[0].fields.find((f) => f.key === "paper").value, "custom");
});

test("the last answers are offered next time, but not the page range", async () => {
  const t = setup({ scripted: true, answers: [{ paper: "a3", margin: 5, range: "1" }, {}] });
  await t.cmd("print").run({});
  await t.cmd("print").run({});
  const second = t.state.forms[1].fields;
  assert.equal(second.find((f) => f.key === "paper").value, "a3");
  assert.equal(second.find((f) => f.key === "margin").value, 5);
  assert.equal(second.find((f) => f.key === "range").value, "");
});

test("the print dialog opens, shows the count, and Print renders each frame once and prints", async () => {
  const t = setup();
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = t.env.doc.body.querySelector("div.plexus-print-dialog");
  assert.ok(dialogNode, "dialog is in the page");
  const count = dialogNode.querySelector("div.plexus-print-count");
  assert.equal(count.textContent, "3 pages");
  const button = dialogNode.querySelector("button.plexus-toolbar-button");
  for (const fn of button.listeners.click) fn({ stopPropagation() {} });
  const out = await run;
  assert.equal(out.pages, 3);
  assert.equal(t.state.png.length, 3);
  assert.deepEqual(t.state.png[0].ids.sort(), ["a", "r1"]);
  assert.equal(t.state.png[0].opts.theme, "light");
  assert.equal(t.state.png[0].opts.padding, 0);
  assert.ok(t.state.png[0].opts.scale >= 1 && t.state.png[0].opts.scale <= 4);
  assert.equal(t.state.printed.length, 1);
  assert.equal((t.written[0].match(/<img /g) || []).length, 3);
  assert.ok(t.state.urls.length >= 3);
  assert.deepEqual([...t.state.revoked].sort(), [...t.state.urls].sort());
  assert.equal(t.env.doc.body.querySelector("div.plexus-print-dialog"), null);
});

const imgBox = (html) => {
  const m = /<img [^>]*style="[^"]*width:([\d.]+)mm;height:([\d.]+)mm/.exec(html);
  return { w: Number(m[1]), h: Number(m[2]) };
};

test("a frame prints at the aspect of the picture the export makes: taller by the name label when names are on", async () => {
  const on = setup({ elements: [frame("a", 0, 0, 160, 90)] });
  await printWithDialog(on);
  const withName = imgBox(on.written[0]);
  assert.ok(Math.abs(withName.w / withName.h - 160 / (90 + 20.5)) < 0.01, `ratio ${withName.w / withName.h}`);
  const off = setup({ elements: [frame("a", 0, 0, 160, 90)] });
  off.ed.app.state.frameRendering = { enabled: true, name: false, outline: true, clip: true };
  await printWithDialog(off);
  const plain = imgBox(off.written[0]);
  assert.ok(Math.abs(plain.w / plain.h - 160 / 90) < 0.01, `ratio ${plain.w / plain.h}`);
});

test("Escape closes the dialog and nothing is rendered or printed", async () => {
  const t = setup();
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = t.env.doc.body.querySelector("div.plexus-print-dialog");
  for (const fn of dialogNode.listeners.keydown) fn({ key: "Escape", target: dialogNode, stopPropagation() {}, preventDefault() {} });
  assert.equal(await run, undefined);
  assert.equal(t.state.png.length, 0);
  assert.equal(t.state.printed.length, 0);
});

test("a render failure on every item prints nothing and says so", async () => {
  const t = setup({ exportFails: true });
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = t.env.doc.body.querySelector("div.plexus-print-dialog");
  for (const fn of dialogNode.querySelector("button.plexus-toolbar-button").listeners.click) fn({ stopPropagation() {} });
  assert.equal(await run, null);
  assert.ok(t.state.toasts.includes("Could not render the pages"));
  assert.equal(t.state.printed.length, 0);
  assert.deepEqual([...t.state.revoked].sort(), [...t.state.urls].sort());
});

test("notes come from the frame's region block and print beside the slide", async () => {
  const region = { uid: "reg000001", region: { supported: true, kind: "cframe", frameId: "a" } };
  const host = {
    regionsOf: () => [region],
    pullBlock: () => ({ children: [{ uid: "n1" }] }),
    pullEmbedContent: (ref) => (ref === "((reg000001))" ? { children: [{ string: "Say **hello** to [[everyone]]", children: [] }] } : null),
  };
  const t = setup({ host });
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = t.env.doc.body.querySelector("div.plexus-print-dialog");
  const selects = dialogNode.children[1].children;
  const notesRow = selects.find((row) => row.children[0]?.textContent === "Slide notes");
  const select = notesRow.children[1];
  select.value = "beside";
  for (const fn of select.listeners.change ?? []) fn({ stopPropagation() {} });
  for (const fn of dialogNode.querySelector("button.plexus-toolbar-button").listeners.click) fn({ stopPropagation() {} });
  await run;
  assert.match(t.written[0], /Say hello to everyone/);
  assert.equal(t.state.printed.length, 1);
});

test("cover with pages: adds page-sized frames over the selection in one write and selects them", async () => {
  const content = [rect("a", 0, 0), rect("b", 3000, 500)];
  const t = setup({ elements: content, selection: ["a", "b"], answers: [{ paper: "a4", orientation: "landscape", overlap: 0 }] });
  await t.cmd("layout-grid").run({});
  assert.equal(t.state.inserts.length, 1);
  const { els, opts, label } = t.state.inserts[0];
  assert.equal(label, "Printable layout");
  assert.equal(opts.select, true);
  assert.ok(els.length >= 3);
  assert.ok(els.every((e) => e.type === "frame"));
  assert.deepEqual(els.slice(0, 3).map((e) => e.name), ["Page 1", "Page 2", "Page 3"]);
  assert.equal(new Set(els.map((e) => e.id)).size, els.length);
  assert.ok(els.every((e) => Object.values({ x: e.x, y: e.y, w: e.width, h: e.height }).every(Number.isFinite)));
  assert.match(t.state.toasts.at(-1), /Added \d+ × \d+ pages/);
  assert.equal(content[0].x, 0);
});

test("cover with pages continues the page numbers and leaves existing frames alone", async () => {
  const els = [frame("old", 0, 0, 100, 100, { name: "Page 4" }), rect("r", 0, 0)];
  const t = setup({ elements: els, answers: [{}] });
  await t.cmd("layout-grid").run({});
  assert.equal(t.state.inserts[0].els[0].name, "Page 5");
  assert.equal(t.state.elements.find((e) => e.id === "old").x, 0);
});

test("cover with pages: nothing to cover, cancelled form, bad overlap, too many pages", async () => {
  const empty = setup({ elements: [], answers: [{}] });
  await empty.cmd("layout-grid").run({});
  assert.deepEqual(empty.state.toasts, ["Nothing to cover"]);
  const cancel = setup({ elements: [rect("r", 0, 0)], answers: [] });
  await cancel.cmd("layout-grid").run({});
  assert.equal(cancel.state.inserts.length, 0);
  const bad = setup({ elements: [rect("r", 0, 0)], answers: [{ overlap: 999 }] });
  await bad.cmd("layout-grid").run({});
  assert.equal(bad.state.inserts.length, 0);
  assert.match(bad.state.toasts[0], /Overlap/);
  const huge = setup({ elements: [rect("r", 0, 0), rect("s", 1e7, 1e7)], answers: [{}] });
  await huge.cmd("layout-grid").run({});
  assert.equal(huge.state.inserts.length, 0);
  assert.match(huge.state.toasts[0], /pages/);
});

test("setup returns a cleanup that closes the dialog", async () => {
  const t = setup();
  const off = print.setup(t.env);
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(t.env.doc.body.querySelector("div.plexus-print-dialog"));
  off();
  assert.equal(await run, undefined);
  assert.equal(t.env.doc.body.querySelector("div.plexus-print-dialog"), null);
});

test("500 frames: the page count for the dialog is planned quickly", async () => {
  const many = Array.from({ length: 500 }, (_, i) => frame(`f${i}`, (i % 25) * 200, Math.floor(i / 25) * 120));
  const t = setup({ elements: many, scripted: true, answers: [{ layout: "6" }] });
  const start = performance.now();
  const out = await t.cmd("handouts").run({});
  assert.equal(out.total, 84);
  assert.ok(performance.now() - start < budget(500));
});

// ---- the page builder strip ----

import { isPageFrame, pageData } from "../src/model/print-pages.js";

const pageEl = (id, x, y, w = 100, h = 140, name = id) => ({ ...baseElement(id, "frame", x, y, w, h), name, customData: pageData(undefined) });
const click = (t, cls) => {
  const node = t.env.doc.body.querySelector(`button.${cls}`);
  for (const fn of node.listeners.click ?? []) fn({ stopPropagation() {} });
  return node;
};

async function openStrip(opts) {
  const t = setup(opts);
  await t.cmd("layout").run({});
  return t;
}

test("layout opens the strip and refuses a scripted run", async () => {
  const t = await openStrip({ elements: [rect("r", 0, 0)] });
  assert.ok(t.env.doc.body.querySelector("div.plexus-pstrip"));
  assert.equal(t.env.doc.body.querySelector("div.plexus-pstrip-count").textContent, "No pages yet");
  t.env.doc.body.querySelector("div.plexus-pstrip").remove();
  const s = setup({ scripted: true });
  await s.cmd("layout").run({});
  assert.match(s.state.toasts.at(-1), /command list/);
  assert.equal(s.env.doc.body.querySelector("div.plexus-pstrip"), null);
});

test("strip: add page right and below, each one insert, numbered on", async () => {
  const t = await openStrip({ elements: [rect("r", 20, 30)] });
  click(t, "plexus-pstrip-right");
  assert.equal(t.state.inserts.length, 1);
  const first = t.state.inserts[0];
  assert.equal(first.label, "Add page");
  assert.equal(first.els[0].name, "Page 1");
  assert.equal(isPageFrame(first.els[0]), true);
  assert.equal(first.els[0].x, 20);
  t.state.selection = [first.els[0].id];
  click(t, "plexus-pstrip-right");
  const second = t.state.inserts[1].els[0];
  assert.equal(second.name, "Page 2");
  assert.equal(second.x, first.els[0].x + first.els[0].width);
  assert.equal(second.y, first.els[0].y);
  t.state.selection = [second.id];
  click(t, "plexus-pstrip-below");
  const third = t.state.inserts[2].els[0];
  assert.equal(third.x, second.x);
  assert.equal(third.y, second.y + second.height);
});

test("strip: rotate and remove act on selected pages in one write each", async () => {
  const els = [pageEl("a", 0, 0), pageEl("b", 120, 0), rect("r", 10, 10, { frameId: "a" })];
  const t = await openStrip({ elements: els });
  click(t, "plexus-pstrip-rotate");
  assert.match(t.state.toasts.at(-1), /Select a page/);
  t.state.selection = ["a"];
  click(t, "plexus-pstrip-rotate");
  assert.deepEqual(t.state.writes, ["Rotate page"]);
  const a = t.state.elements.find((e) => e.id === "a");
  assert.deepEqual([a.width, a.height], [140, 100]);
  click(t, "plexus-pstrip-remove");
  assert.deepEqual(t.state.writes, ["Rotate page", "Remove page"]);
  assert.equal(t.state.elements.find((e) => e.id === "a").isDeleted, true);
  assert.equal(t.state.elements.find((e) => e.id === "r").frameId, null);
  assert.equal(t.state.elements.find((e) => e.id === "b").isDeleted, false);
});

test("strip: print uses each page's own size, skips empty pages, numbers them", async () => {
  const els = [
    pageEl("a", 0, 0, 100, 140), pageEl("b", 120, 0, 200, 100), pageEl("c", 340, 0, 100, 140),
    rect("r1", 10, 10, { frameId: "a" }), rect("r2", 130, 10, { frameId: "b" }),
  ];
  const t = await openStrip({ elements: els });
  const sel = t.env.doc.body.querySelector("select.plexus-pstrip-numbering");
  sel.value = "number";
  for (const fn of sel.listeners.change ?? []) fn({});
  assert.equal(t.env.doc.body.querySelector("div.plexus-pstrip-count").textContent, "2 of 3 pages");
  click(t, "plexus-pstrip-print");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(t.state.png.length, 2);
  assert.deepEqual(t.state.png.map((p) => p.ids[0]).sort(), ["a", "b"]);
  const html = t.written[0];
  assert.match(html, /@page/);
  assert.match(html, /class="pn">1</);
  assert.match(html, /class="pn">2</);
  assert.equal(t.state.printed.length, 1);
});

test("strip: print empty pages switch includes blank pages in the count and the print", async () => {
  const els = [pageEl("a", 0, 0), pageEl("b", 120, 0), rect("r1", 10, 10, { frameId: "a" })];
  const t = await openStrip({ elements: els });
  const box = t.env.doc.body.querySelector("input.plexus-pstrip-empty-box");
  box.checked = true;
  for (const fn of box.listeners.change ?? []) fn({});
  assert.equal(t.env.doc.body.querySelector("div.plexus-pstrip-count").textContent, "2 pages");
  click(t, "plexus-pstrip-print");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(t.state.png.length, 2);
});

test("strip: nothing to print says so; Done and setup cleanup remove the strip", async () => {
  const t = await openStrip({ elements: [rect("r", 0, 0)] });
  const printBtn = t.env.doc.body.querySelector("button.plexus-pstrip-print");
  assert.equal(printBtn.disabled, true);
  click(t, "plexus-pstrip-done");
  assert.equal(t.env.doc.body.querySelector("div.plexus-pstrip"), null);
  const u = setup({ elements: [rect("r", 0, 0)] });
  const off = print.setup(u.env);
  await u.cmd("layout").run({});
  assert.ok(u.env.doc.body.querySelector("div.plexus-pstrip"));
  off();
  assert.equal(u.env.doc.body.querySelector("div.plexus-pstrip"), null);
});

test("strip: Cover content opens the old grid form, and its pages join the builder", async () => {
  const t = await openStrip({ elements: [rect("r", 0, 0)], answers: [{}] });
  click(t, "plexus-pstrip-cover");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(t.state.forms.length, 1);
  assert.ok(t.state.inserts[0].els.every(isPageFrame));
});

// ---- lift marks ----

function liftSetup(over = {}) {
  const writes = [];
  let n = 0;
  const api = {
    util: { generateUID: () => `gen00000${++n}` },
    data: { q: () => over.rows ?? [], block: { create: async (a) => { writes.push(a); if (over.createFails) throw new Error("no"); } } },
  };
  const lift = { available: () => true, renderMarks: (sheet) => `<g data-sheet="${sheet.id}"/>`, layout: { insetMm: 8, finderMm: 7, codeHeightMm: 4 } };
  const t = setup({
    api, lift: over.lift === undefined ? lift : over.lift === null ? undefined : over.lift, scripted: true, now: () => new Date(2026, 11, 14, 9, 30).getTime(),
    host: { pullBlock: () => ({ children: over.children ?? [] }) }, ...over.setup,
  });
  t.env.random = (() => { const seq = [0.1, 0.2, 0.3, 0.4]; let i = 0; return () => seq[i++ % seq.length]; })();
  t.ed.app.state.frameRendering = { enabled: true, name: false, outline: true, clip: true };
  return { t, writes };
}

async function printWithDialog(t) {
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = t.env.doc.body.querySelector("div.plexus-print-dialog");
  for (const fn of dialogNode.querySelector("button.plexus-toolbar-button").listeners.click) fn({ stopPropagation() {} });
  return run;
}

test("the lift checkbox is offered with the bundled core, hidden when a host turns it off, and a stored lift answer is ignored then", async () => {
  const bundled = setup({ scripted: true, answers: [{ lift: true, paper: "a4" }] });
  await bundled.cmd("print").run({});
  assert.equal(bundled.state.forms[0].fields.some((f) => f.key === "lift"), true);
  const w = liftSetup({ lift: { available: () => false, renderMarks: () => "<g/>" } });
  w.t.state.forms.length = 0;
  await w.t.cmd("print").run({});
  assert.equal(w.t.state.forms[0].fields.some((f) => f.key === "lift"), false);
  const on = liftSetup();
  await on.t.cmd("print").run({});
  assert.equal(on.t.state.forms[0].fields.some((f) => f.key === "lift"), true);
});

test("the bundled core: the page's marks decode back to the recorded id, the margin is the real 20.5 mm, the record keeps how it was printed", async () => {
  const w = liftSetup({ lift: null, setup: { answers: [{ lift: true, paper: "a4", margin: 5, orientation: "portrait", background: "white", theme: "dark" }] } });
  await w.t.cmd("print").run({});
  w.t.env.scripted = () => false;
  const out = await printWithDialog(w.t);
  assert.equal(out.sheets, 3);
  const html = w.t.written[0];
  assert.match(html, /left:20\.5mm/, "the margin was raised from 5 to 20.5");
  const sheets = w.writes.slice(1).map((c) => c.block.props.plexus.sheet);
  const svgs = [...html.matchAll(/<svg class="lm"[\s\S]*?<\/svg>/g)].map((m) => m[0]);
  assert.equal(svgs.length, 3);
  for (const [i, sheet] of sheets.entries()) {
    const cells = codeCells({ w: sheet.w, h: sheet.h });
    const rects = [...svgs[i].matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }));
    const bits = cells.map((c) => (rects.some((r) => Math.abs(r.x - c.x) < 0.001 && Math.abs(r.y - c.y) < 0.001) ? 1 : 0));
    assert.deepEqual(decodeSheetCode(bits), { id: sheet.id, ok: true });
    assert.deepEqual(sheet.print, { theme: "dark", background: "white", includeFrames: sheet.print.includeFrames });
    assert.equal(typeof sheet.print.includeFrames, "boolean");
  }
});

test("a scripted print with lift marks writes nothing and renders nothing", async () => {
  const w = liftSetup({ setup: { answers: [{ lift: true, paper: "a4" }] } });
  const out = await w.t.cmd("print").run({});
  assert.equal(out.pages, 3);
  assert.equal(w.t.state.png.length, 0);
  assert.equal(w.t.state.printed.length, 0);
  assert.equal(w.writes.length, 0);
});

test("a cancelled dialog writes nothing", async () => {
  const w = liftSetup({ setup: { answers: [{ lift: true, paper: "a4" }] } });
  await w.t.cmd("print").run({});
  w.t.env.scripted = () => false;
  const run = w.t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialogNode = w.t.env.doc.body.querySelector("div.plexus-print-dialog");
  for (const fn of dialogNode.listeners.keydown) fn({ key: "Escape", target: dialogNode, stopPropagation() {}, preventDefault() {} });
  assert.equal(await run, undefined);
  assert.equal(w.t.state.printed.length, 0);
  assert.equal(w.writes.length, 0);
});

test("with lift off nothing about the print changes: no overlay, no record, no read of the sheet codes", async () => {
  let reads = 0;
  const w = liftSetup({ setup: { answers: [{ paper: "a4" }] } });
  w.t.env.api.data.q = () => { reads += 1; return []; };
  await w.t.cmd("print").run({});
  w.t.env.scripted = () => false;
  await printWithDialog(w.t);
  assert.equal(w.t.state.printed.length, 1);
  assert.equal(w.t.written[0].includes('class="lm"'), false);
  assert.equal(w.writes.length, 0);
  assert.equal(reads, 0);
});

test("a lift print overlays the marks on each page, raises the margin, then writes the container and one record per page", async () => {
  const w = liftSetup({ setup: { answers: [{ lift: true, paper: "a4", margin: 5, orientation: "portrait" }] } });
  await w.t.cmd("print").run({});
  w.t.env.scripted = () => false;
  const out = await printWithDialog(w.t);
  assert.equal(out.pages, 3);
  assert.equal(out.sheets, 3);
  const html = w.t.written[0];
  assert.equal((html.match(/<svg class="lm"/g) || []).length, 3);
  assert.match(html, /<g data-sheet="\d+"\/>/);
  assert.match(html, /left:17mm/, "the margin was raised from 5 to 17");
  assert.equal(w.writes.length, 4);
  assert.deepEqual(w.writes[0], { location: { "parent-uid": "uid000001", order: "last" }, block: { uid: "gen000001", string: "Print sheets", open: false } });
  const sheets = w.writes.slice(1);
  assert.ok(sheets.every((c) => c.location["parent-uid"] === "gen000001"));
  assert.deepEqual(sheets[0].block.string, "{{[[plexus-sheet]]}} [[December 14th, 2026]] A4");
  const ids = sheets.map((c) => c.block.props.plexus.sheet.id);
  assert.equal(new Set(ids).size, 3);
  assert.ok(ids.every((id) => id >= 1 && id <= 0xFFFFE));
  for (const id of ids) assert.ok(html.includes(`data-sheet="${id}"`), "the id on the page is the id in the record");
  const first = sheets[0].block.props.plexus.sheet;
  assert.equal(first.kind, "excalidraw");
  assert.equal(first.drawingUid, "uid000001");
  assert.equal(first.paper, "a4");
  assert.deepEqual([first.w, first.h], [210, 297]);
  // frame "a" is 160 x 90 at (0, 0), shown 176 mm wide on a 17 mm margin; 1 mm = 160/176 px
  const s = 160 / 176;
  assert.ok(Math.abs(first.sceneRect.x - (0 - 17 * s)) < 0.01);
  assert.ok(Math.abs(first.sceneRect.w - 210 * s) < 0.01);
  assert.ok(Math.abs(first.sceneRect.h - 297 * s) < 0.01);
  const second = sheets[1].block.props.plexus.sheet;
  assert.ok(Math.abs(second.sceneRect.x - (300 - 17 * s)) < 0.01, "frame b starts at x = 300");
});

test("an existing Print sheets block is reused, and ids already in use are not handed out again", async () => {
  const taken = { plexus: { sheet: { id: 104857, sceneRect: { x: 0, y: 0, w: 1, h: 1 } } } };
  const w = liftSetup({ children: [{ uid: "box000001", string: "Print sheets" }], rows: [["old000001", "{{[[plexus-sheet]]}} [[May 1st, 2026]] A4", taken]], setup: { answers: [{ lift: true, paper: "a4" }] } });
  await w.t.cmd("print").run({});
  w.t.env.scripted = () => false;
  await printWithDialog(w.t);
  assert.equal(w.writes.length, 3, "no container create");
  assert.ok(w.writes.every((c) => c.location["parent-uid"] === "box000001"));
  assert.ok(w.writes.every((c) => c.block.props.plexus.sheet.id !== 104857));
});

test("a failed record write says so and does not undo the print", async () => {
  const w = liftSetup({ createFails: true, setup: { answers: [{ lift: true, paper: "a4" }] } });
  await w.t.cmd("print").run({});
  w.t.env.scripted = () => false;
  const out = await printWithDialog(w.t);
  assert.equal(out.pages, 3);
  assert.equal(w.t.state.printed.length, 1);
  assert.ok(w.t.state.toasts.includes("Printed, but the sheet records could not be saved"));
});

test("more than 60 lift pages is refused before anything is rendered", async () => {
  const frames = Array.from({ length: 61 }, (_, i) => frame(`f${i}`, i * 200, 0));
  const w = liftSetup({ setup: { elements: frames, answers: [{ lift: true, paper: "a4" }] } });
  await w.t.cmd("print").run({});
  w.t.env.scripted = () => false;
  assert.equal(await printWithDialog(w.t), null);
  assert.ok(w.t.state.toasts.includes("Lift marks are for up to 60 pages at a time"));
  assert.equal(w.t.state.png.length, 0);
  assert.equal(w.writes.length, 0);
});

test("a renderer that draws nothing leaves the page unmarked and unrecorded", async () => {
  const w = liftSetup({ lift: { available: () => true, renderMarks: () => "", layout: { insetMm: 8, finderMm: 7, codeHeightMm: 4 } }, setup: { answers: [{ lift: true, paper: "a4" }] } });
  await w.t.cmd("print").run({});
  w.t.env.scripted = () => false;
  const out = await printWithDialog(w.t);
  assert.equal(out.sheets, 0);
  assert.equal(w.writes.length, 0);
  assert.equal(w.t.written[0].includes('class="lm"'), false);
});
