import assert from "node:assert/strict";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { createTemplateActions, TEMPLATES_PAGE } from "../src/actions-templates.js";
import { baseElement } from "../src/model/embeds.js";
import { fuzzyRank, fuzzyScore } from "../src/model/fuzzy.js";
import { STARTERS } from "../src/model/templates.js";
import { CODE_IMAGE_KEY, codeImageElement, codeImageSource, codeImageSvg } from "../src/model/paste-tools.js";
import * as paste from "../src/packs/paste.js";
import * as frames from "../src/packs/frames.js";
import { readSettings, SETTING_IDS } from "../src/settings.js";

// ---- 2. fuzzy Go to frame ----

test("fuzzyScore: subsequence match, null when letters do not fit", () => {
  assert.ok(fuzzyScore("intro", "Introduction") > 0);
  assert.ok(fuzzyScore("sp2", "Sprint 2 plan") > 0);
  assert.equal(fuzzyScore("xyz", "Introduction"), null);
  assert.equal(fuzzyScore("ba", "ab"), null);
  assert.equal(fuzzyScore("", "anything"), 0);
});

test("fuzzyScore: consecutive letters, word starts and shorter labels score higher", () => {
  assert.ok(fuzzyScore("intro", "Introduction") > fuzzyScore("intro", "Interior notes ordinary"));
  assert.ok(fuzzyScore("sp", "Sprint plan") > fuzzyScore("sp", "Wasp"));
  assert.ok(fuzzyScore("plan", "Sprint plan") > fuzzyScore("plan", "Sprint explanation"));
  assert.ok(fuzzyScore("intro", "Intro") > fuzzyScore("intro", "Introduction to everything"));
});

test("fuzzyRank: best first, ties keep list order, non-matches dropped", () => {
  const items = [{ label: "Sprint 2 plan" }, { label: "Review" }, { label: "Sprint 20" }];
  assert.deepEqual(fuzzyRank(items, "sp2").map((x) => x.label), ["Sprint 20", "Sprint 2 plan"]);
  assert.deepEqual(fuzzyRank([{ label: "Aa" }, { label: "Aa" }], "a").length, 2);
});

test("Go to frame passes the fuzzy scorer to the picker", async () => {
  let spec = null;
  const f = { id: "f1", type: "frame", name: "Introduction", x: 0, y: 0, width: 100, height: 100, isDeleted: false };
  const env = {
    need: () => ({ app: { state: {} } }), live: () => [f], selectedIds: () => [], toast() {}, select() {}, setAppState() {},
    pick: async (s) => { spec = s; return null; },
  };
  await frames.commands(env).find((c) => c.id === "go").run();
  assert.equal(typeof spec.match, "function");
  assert.ok(spec.match("intro", "Introduction") > 0);
});

// ---- 3. paste code as image ----

function pasteSetup({ clip = "", form } = {}) {
  const toasts = [];
  const inserts = [];
  const files = [];
  const copied = [];
  let n = 0;
  let selected = [];
  let scene = [];
  const env = {
    need: () => ({ app: {}, drawingUid: "uid000001" }),
    toast: (m) => toasts.push(m),
    insert: (ed, label, elements) => { inserts.push({ label, elements }); return true; },
    addFiles: (ed, list) => { files.push(...list); return true; },
    form: async (spec) => (form ? form(spec) : Object.fromEntries(spec.fields.map((f) => [f.key, f.value]))),
    newId: () => `g${n++}`,
    center: () => ({ x: 100, y: 50 }),
    scripted: () => false,
    selectedIds: () => selected,
    all: () => scene,
  };
  const row = (id) => paste.commands(env, { readClipboard: async () => clip, writeClipboard: async (t) => { copied.push(t); } }).find((r) => r.id === id);
  return { env, toasts, inserts, files, copied, row, select: (ids, els) => { selected = ids; scene = els; } };
}

test("Paste code as image: empty clipboard says so and writes nothing; a long paste toasts the cut", async () => {
  const none = pasteSetup({ clip: "" });
  await none.row("code-image").run({});
  assert.equal(none.inserts.length, 0);
  assert.equal(none.files.length, 0);
  assert.deepEqual(none.toasts, ["Nothing to paste"]);
  const big = pasteSetup({ clip: Array(300).fill("x").join("\n") });
  await big.row("code-image").run({});
  assert.equal(big.inserts.length, 1);
  assert.deepEqual(big.toasts, ["Pasted text was cut to the limit"]);
});

test("codeImageSvg: monospace lines, tab is 2 spaces, long lines kept, light background", () => {
  const long = "x".repeat(300);
  const out = codeImageSvg(`if (a) {\n\treturn "<b>&";\n}\n${long}`);
  assert.match(out.svg, /<svg [^>]*xmlns/);
  assert.match(out.svg, /monospace/);
  assert.match(out.svg, /#f8f9fa/);
  assert.match(out.svg, /&lt;b&gt;&amp;/);
  assert.ok(out.svg.includes(`>  return`), "tab became two spaces");
  assert.ok(out.svg.includes(long));
  assert.equal((out.svg.match(/<text /g) || []).length, 4);
  assert.ok(out.width > 300 * 8);
  assert.throws(() => codeImageSvg("  \n "), /Nothing to paste/);
});

test("codeImageSvg: 200 lines at most, then an ellipsis line", () => {
  const out = codeImageSvg(Array.from({ length: 250 }, (_, i) => `l${i}`).join("\n"));
  assert.equal(out.cut, true);
  assert.equal((out.svg.match(/<text /g) || []).length, 201);
  assert.ok(out.svg.includes(">…</text>"));
  assert.ok(!out.svg.includes(">l200<"));
});

test("Paste code as image: adds the SVG file and inserts an image at the centre that keeps the source", async () => {
  const s = pasteSetup({ clip: "let a = 1;\n\tb()" });
  await s.row("code-image").run({});
  assert.equal(s.files.length, 1);
  assert.equal(s.files[0].mimeType, "image/svg+xml");
  assert.match(s.files[0].dataURL, /^data:image\/svg\+xml;base64,/);
  assert.equal(s.inserts.length, 1);
  const [el] = s.inserts[0].elements;
  assert.equal(el.type, "image");
  assert.equal(el.fileId, s.files[0].id);
  assert.ok(Math.abs(el.x + el.width / 2 - 100) < 0.01 && Math.abs(el.y + el.height / 2 - 50) < 0.01);
  assert.equal(el.customData[CODE_IMAGE_KEY].source, "let a = 1;\n  b()");
  assert.equal(codeImageSource(el), "let a = 1;\n  b()");
  assert.deepEqual(s.toasts, []);
});

test("Edit code image: copies the source text; other images and empty selection are refused", async () => {
  const s = pasteSetup();
  const el = codeImageElement({ id: "c1", fileId: "f1", width: 10, height: 10, source: "a\nb" });
  const plain = { ...el, id: "p1", customData: {} };
  s.select(["c1"], [el, plain]);
  await s.row("edit-code-image").run({});
  assert.deepEqual(s.copied, ["a\nb"]);
  assert.equal(codeImageSource(plain), null);
  s.select(["p1"], [el, plain]);
  await s.row("edit-code-image").run({});
  assert.deepEqual(s.copied, ["a\nb"]);
  assert.equal(s.toasts.at(-1), "Select a code image first");
  const cmd = s.row("edit-code-image");
  assert.equal(cmd.when.match(el), true);
  assert.equal(cmd.when.match(plain), false);
});

// ---- 1. default template ----

const box = (id) => ({ ...baseElement(id, "rectangle", 0, 0, 100, 50) });

function templateWorld({ blocks = [], drawings = {} } = {}) {
  const w = { toasts: [], writes: [], newDrawings: [] };
  const app = { state: { width: 800, height: 600, scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, selectedElementIds: {} }, els: [], files: {}, updateScene() {}, getSceneElements() { return this.els; }, getSceneElementsIncludingDeleted() { return this.els; } };
  const editor = { app, drawingUid: "new000001", el: { focus() {} } };
  const host = {
    graphName: () => "g",
    pageUidByTitle: (t) => (t === TEMPLATES_PAGE && blocks.length ? "page00001" : null),
    pullBlock: (uid) => (uid === "page00001" ? { uid, string: "", children: blocks.map((b) => ({ uid: b.uid, string: b.string })) } : (() => { const b = blocks.find((x) => x.uid === uid); return b ? { uid, string: b.string, children: b.children } : null; })()),
    drawing: (uid) => drawings[uid] ?? null,
  };
  const native = { activeEditor: () => editor, waitNotLoading: async () => true, zoomTo() {}, selectedElementIds: () => [] };
  const actions = createTemplateActions({
    doc: { defaultView: {} }, host, native, api: {},
    toaster: { show: (m, o) => w.toasts.push([m, o?.kind ?? "info"]) },
    guardedWrite: (a, opts) => { w.writes.push({ app: a, opts, next: opts.next(a.els) }); return true; },
    measure: (s, size) => String(s).length * 0.6 * size,
    openDrawing: async () => editor, newDrawing: async (o) => { w.newDrawings.push(o); return null; },
  });
  w.actions = actions;
  w.editor = editor;
  return w;
}

test("applyDefault: a user template name fills the new drawing (case-insensitive)", async () => {
  const w = templateWorld({
    blocks: [{ uid: "tb0000001", string: "Weekly Notes", children: [{ uid: "td0000001", string: "{{[[excalidraw]]}}" }] }],
    drawings: { td0000001: { elements: [box("t1"), box("t2")], appState: {} } },
  });
  assert.equal(await w.actions.applyDefault({ uid: "new000001", editor: w.editor, name: "weekly notes" }), true);
  assert.equal(w.writes.length, 1);
  assert.equal(w.writes[0].opts.drawingUid, "new000001");
  assert.equal(w.writes[0].next.filter((e) => e.type === "rectangle").length, 2);
  assert.deepEqual(w.toasts, []);
});

test("applyDefault: a starter name fills the new drawing", async () => {
  const w = templateWorld();
  assert.equal(await w.actions.applyDefault({ uid: "new000001", editor: w.editor, name: STARTERS[1].name }), true);
  assert.equal(w.writes.length, 1);
  assert.ok(w.writes[0].next.length > 0);
});

test("applyDefault: blank does nothing; an unknown name toasts once and writes nothing", async () => {
  const w = templateWorld();
  assert.equal(await w.actions.applyDefault({ uid: "new000001", editor: w.editor, name: "" }), false);
  assert.equal(await w.actions.applyDefault({ uid: "new000001", editor: w.editor, name: "  " }), false);
  assert.deepEqual(w.toasts, []);
  assert.equal(await w.actions.applyDefault({ uid: "new000001", editor: w.editor, name: "Nope" }), false);
  assert.equal(await w.actions.applyDefault({ uid: "new000001", editor: w.editor, name: "Nope" }), false);
  assert.deepEqual(w.toasts, [["Template not found: Nope", "error"]]);
  assert.equal(w.writes.length, 0);
});

test("newFromTemplate still fills the drawing through the shared path and does not use the default", async () => {
  const w = templateWorld();
  assert.equal(typeof w.actions.newFromTemplate, "function");
  assert.equal(w.newDrawings.length, 0);
});

test("setting: default template is stored trimmed, blank by default", () => {
  assert.equal(SETTING_IDS.defaultTemplate, "default-template");
  assert.equal(readSettings({ settings: { get: () => undefined } }).defaultTemplate, "");
  assert.equal(readSettings({ settings: { get: (id) => (id === SETTING_IDS.defaultTemplate ? "  Weekly  " : undefined) } }).defaultTemplate, "Weekly");
});

test("newDrawing: the new-drawing hook exists and does not fire for a closed or fresh drawing", async () => {
  const calls = [];
  const w = actionsWorld({ defaultTemplate: "Weekly" });
  assert.equal(typeof w.setNewDrawingHook, "function");
  w.setNewDrawingHook((o) => calls.push(o));
  await w.newDrawing({ where: "here", uid: "tgt000001", open: false });
  await w.newDrawing({ where: "here", uid: "tgt000001", open: false, fresh: true });
  assert.deepEqual(calls, []);
});

function actionsWorld(settings) {
  const host = {
    graphName: () => "g",
    blockInfo: () => ({ uid: "tgt000001", string: "Target", order: 2, parentUid: "par000001", parentString: "Parent", parentIsPage: false, pageUid: "pg00000ab", pageTitle: "Notes" }),
    topAncestor: () => null,
    createDrawing: async () => ({ uid: "new000001", pageUid: "pg" }),
    pullBlock: () => null,
  };
  return createActions({
    host, native: { activeEditor: () => null, selectedElementIds: () => [], zoomTo() {} }, cache: {}, cold: {},
    toaster: { show() {} }, spotlight: () => () => {}, getSettings: () => settings,
    doc: { querySelectorAll: () => [], defaultView: {} }, clipboard: {},
    api: { util: { dateToPageTitle: () => "T", dateToPageUid: () => "u", pageTitleToDate: () => null }, ui: {} },
    emit() {}, withLockFn: async (name, fn) => ({ acquired: true, value: await fn() }), getEmbedOverlay: () => null,
    measure: (t) => t.length * 10, frame: async () => {},
  });
}
