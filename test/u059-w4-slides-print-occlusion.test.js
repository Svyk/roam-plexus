import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  CARD_TEMPLATE, cardText, fillCardTemplate, readCardTemplate, readOptions, templateHasAnswer,
} from "../src/model/occlusion-tools.js";
import * as occlusion from "../src/packs/occlusion.js";
import * as print from "../src/packs/print.js";
import * as slides from "../src/packs/slides.js";
import {
  createLiveShow, editViewFor, normaliseEditZoom, normaliseFade, screenRect, setLiveOptions,
} from "../src/view/live-present.js";
import { fadedExit } from "../src/view/present.js";
import { makeDom } from "./viewer-dom.js";

// ---- SCR-55: edit zoom and fade level ----

test("edit zoom: keep, fit and 50 to 200 percent; anything else keeps", () => {
  assert.equal(normaliseEditZoom("fit"), "fit");
  assert.equal(normaliseEditZoom("keep"), "keep");
  assert.equal(normaliseEditZoom("150%"), "150");
  assert.equal(normaliseEditZoom(20), "50");
  assert.equal(normaliseEditZoom(900), "200");
  assert.equal(normaliseEditZoom(""), "keep");
  assert.equal(normaliseEditZoom("nope"), "keep");
});

test("fade level: 0 to 100, blank or bad is 0", () => {
  assert.equal(normaliseFade(40), 40);
  assert.equal(normaliseFade("-5"), 0);
  assert.equal(normaliseFade(140), 100);
  assert.equal(normaliseFade(""), 0);
  assert.equal(normaliseFade(undefined), 0);
});

test("editViewFor: keep gives no view, a percentage centres the slide at that zoom, fit fits it", () => {
  const bbox = [100, 100, 300, 200];
  const vp = { width: 800, height: 600 };
  assert.equal(editViewFor(bbox, vp, "keep"), null);
  const half = editViewFor(bbox, vp, "50");
  assert.equal(half.zoom, 0.5);
  const r = screenRect(bbox, half);
  assert.equal(r.left + r.width / 2, 400);
  assert.equal(r.top + r.height / 2, 300);
  const fit = editViewFor(bbox, vp, "fit");
  assert.ok(fit.zoom > 1, "a small slide is zoomed in to fit");
});

test("fadedExit: level 0 leaves the transition alone; a level ends the leaving slide at 1 - level", () => {
  const exit = [{ opacity: 1, transform: "a" }, { opacity: 0.5, transform: "b" }];
  assert.equal(fadedExit(exit, 0), exit);
  assert.deepEqual(fadedExit(exit, 60).at(-1), { opacity: 0.4, transform: "b" });
  assert.deepEqual(fadedExit(null, 100), [{ opacity: 1 }, { opacity: 0 }]);
});

test("live show: a fade level dims round the slide while it shows and clears on exit; none paints nothing", () => {
  const frame = { ...baseElement("f1", "frame", 0, 0, 200, 100), customData: { plexus: { order: 1 } } };
  const dims = [];
  const writes = [];
  const show = createLiveShow({
    frames: [frame], elements: [frame], viewport: { width: 800, height: 600 },
    readView: () => ({ scrollX: 0, scrollY: 0, zoom: 1 }), writeView: (v) => writes.push(v), fade: 50, onDim: (d) => dims.push(d),
  });
  show.start(0);
  assert.equal(dims.length, 1);
  assert.equal(dims[0].alpha, 0.5);
  assert.deepEqual(dims[0].bbox, [0, 0, 200, 100]);
  show.exit();
  assert.equal(dims.at(-1), null);
  const quiet = [];
  const plain = createLiveShow({ frames: [frame], elements: [frame], viewport: { width: 800, height: 600 }, writeView: () => {}, onDim: (d) => quiet.push(d) });
  plain.start(0);
  plain.exit();
  assert.deepEqual(quiet, []);
});

test("live show: the pack's default fade and painter apply when the caller passes none, and restore", () => {
  const frame = { ...baseElement("f1", "frame", 0, 0, 200, 100), customData: { plexus: { order: 1 } } };
  const dims = [];
  const restore = setLiveOptions({ fade: () => 30, onDim: (d) => dims.push(d) });
  try {
    const show = createLiveShow({ frames: [frame], elements: [frame], viewport: { width: 800, height: 600 }, writeView: () => {} });
    show.start(0);
    assert.equal(dims[0].alpha, 0.3);
    show.exit();
  } finally { restore(); }
  const after = [];
  const show = createLiveShow({ frames: [frame], elements: [frame], viewport: { width: 800, height: 600 }, writeView: () => {}, onDim: (d) => after.push(d) });
  show.start(0);
  assert.deepEqual(after, [], "back to no fade");
});

test("Presenting options: edit zoom and fade rows start from the settings and are remembered for the session", async () => {
  const forms = [];
  const answers = [{ editZoom: "125", fade: "35" }, null];
  const env = {
    settings: () => ({ [slides.PRESENT_EDIT_ZOOM_KEY]: "fit", [slides.PRESENT_FADE_KEY]: 20 }),
    form: async (spec) => { forms.push(spec); const a = answers.shift(); return a ? { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a } : null; },
    toast: () => {},
  };
  const row = slides.commands(env).find((r) => r.id === "present-options");
  await row.run({});
  const first = Object.fromEntries(forms[0].fields.map((f) => [f.key, f.value]));
  assert.equal(first.editZoom, "fit");
  assert.equal(first.fade, 20);
  assert.ok(forms[0].fields.find((f) => f.key === "editZoom").options.some((o) => o.value === "50"));
  await row.run({});
  const second = Object.fromEntries(forms[1].fields.map((f) => [f.key, f.value]));
  assert.equal(second.editZoom, "125");
  assert.equal(second.fade, 35);
});

// ---- NEW-41: frame outlines and names in print ----

test("frameRenderingFor: null when the drawing already shows frames as wanted; off hides outline and name, keeps clipping", () => {
  assert.equal(print.frameRenderingFor(undefined, true), null);
  assert.equal(print.frameRenderingFor({ enabled: true, name: true, outline: true, clip: true }, undefined), null);
  assert.deepEqual(print.frameRenderingFor({ enabled: true, name: true, outline: true, clip: true }, false), { enabled: true, name: false, outline: false, clip: true });
  assert.deepEqual(print.frameRenderingFor({ enabled: false, name: true, outline: true, clip: false }, true), { enabled: true, name: true, outline: true, clip: false });
  assert.equal(print.frameRenderingFor({ enabled: false }, false), null);
  assert.equal(print.framesShownIn({ enabled: true, name: false }), false);
});

const frameEl = (id, x) => ({ ...baseElement(id, "frame", x, 0, 160, 90), name: id });

function printEnv({ settings = {}, frameRendering, answers = [], scripted = true, setAppState = true } = {}) {
  print.forgetAnswers();
  const { doc, win } = makeDom();
  const iframe = doc.createElement("iframe");
  const state = { forms: [], toasts: [], png: [], appStates: [], printed: 0, scripted };
  iframe.contentWindow = { focus() {}, print() { state.printed += 1; }, addEventListener() {}, removeEventListener() {} };
  iframe.contentDocument = { open() {}, write() {}, close() {}, images: [] };
  const realCreate = doc.createElement;
  doc.createElement = (tag) => (tag === "iframe" ? iframe : realCreate(tag));
  win.Blob = class { constructor(parts, opts) { this.parts = parts; this.opts = opts; } };
  win.URL = { createObjectURL: () => "blob:x", revokeObjectURL: () => {} };
  const elements = [frameEl("a", 0), frameEl("b", 300), { ...baseElement("r1", "rectangle", 10, 10, 40, 30), frameId: "a" }];
  const ed = { app: { state: { theme: "light", ...(frameRendering ? { frameRendering } : {}) } }, drawingUid: "uid000001" };
  const queue = [...answers];
  const env = {
    doc, win, settings: () => settings,
    need: () => ed, editor: () => ed,
    all: () => elements, live: () => elements,
    selectedIds: () => [], selected: () => [],
    toast: (m) => state.toasts.push(m),
    form: async (spec) => { state.forms.push(spec); const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a }; },
    scripted: () => state.scripted,
    plexus: () => ({ scene: () => ({
      exportPng: async (ids, opts) => { state.png.push({ ids, opts, frameRendering: ed.app.state.frameRendering }); return new win.Blob(["png"]); },
      exportSvg: async () => "<svg/>",
    }) }),
    ...(setAppState ? { setAppState: (_ed, patch) => { state.appStates.push(patch); Object.assign(ed.app.state, patch); return true; } } : {}),
  };
  return { env, state, ed, cmd: (id) => print.commands(env).find((r) => r.id === id) };
}

test("print and handouts both offer 'Include frame outlines & names', checked as the drawing shows frames", async () => {
  for (const id of ["print", "handouts"]) {
    const t = printEnv({ answers: [{}] });
    const out = await t.cmd(id).run({});
    const field = t.state.forms[0].fields.find((f) => f.key === "includeFrames");
    assert.ok(field, id);
    assert.equal(field.type, "checkbox");
    assert.equal(field.label, "Include frame outlines & names");
    assert.equal(field.value, true);
    assert.equal(out.includeFrames, true);
  }
  const hidden = printEnv({ frameRendering: { enabled: true, name: false, outline: false, clip: true }, answers: [{}] });
  await hidden.cmd("print").run({});
  assert.equal(hidden.state.forms[0].fields.find((f) => f.key === "includeFrames").value, false);
});

test("the printIncludeFrames setting is the default; the last answer wins over it this session", async () => {
  const t = printEnv({ settings: { [print.PRINT_FRAMES_KEY]: false }, answers: [{}, { includeFrames: true }, {}] });
  await t.cmd("print").run({});
  assert.equal(t.state.forms[0].fields.find((f) => f.key === "includeFrames").value, false);
  await t.cmd("print").run({});
  await t.cmd("print").run({});
  assert.equal(t.state.forms[2].fields.find((f) => f.key === "includeFrames").value, true);
});

test("no frames: the option is not offered", async () => {
  const t = printEnv({ answers: [{}] });
  t.env.all = () => [baseElement("r", "rectangle", 0, 0, 40, 30)];
  t.env.live = t.env.all;
  await t.cmd("print").run({});
  assert.equal(t.state.forms[0].fields.some((f) => f.key === "includeFrames"), false);
});

test("printing without frames hides their outline and name only while rendering, then puts the view back", async () => {
  const t = printEnv({ frameRendering: { enabled: true, name: true, outline: true, clip: true }, answers: [{ includeFrames: false }] });
  await t.cmd("print").run({});
  t.state.scripted = false;
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const dialog = t.env.doc.body.querySelector("div.plexus-print-dialog");
  const button = dialog.querySelector("button.plexus-toolbar-button");
  for (const fn of button.listeners.click) fn({ stopPropagation() {} });
  const out = await run;
  assert.equal(out.pages, 2);
  assert.ok(t.state.png.length >= 2);
  for (const p of t.state.png) assert.deepEqual(p.frameRendering, { enabled: true, name: false, outline: false, clip: true });
  assert.deepEqual(t.ed.app.state.frameRendering, { enabled: true, name: true, outline: true, clip: true });
  assert.equal(t.state.appStates.length, 2);
});

test("printing with frames as shown writes no view state", async () => {
  const t = printEnv({ scripted: false });
  const run = t.cmd("print").run({});
  await new Promise((r) => setTimeout(r, 0));
  const button = t.env.doc.body.querySelector("div.plexus-print-dialog").querySelector("button.plexus-toolbar-button");
  for (const fn of button.listeners.click) fn({ stopPropagation() {} });
  await run;
  assert.equal(t.state.appStates.length, 0);
});

// ---- SCR-59: card template ----

test("card template: the default reproduces the old card text; tokens fill; {{question}} is required", () => {
  assert.equal(fillCardTemplate(CARD_TEMPLATE, { question: "q.png", tag: "#card" }), cardText("q.png", "#card"));
  assert.equal(fillCardTemplate(CARD_TEMPLATE, { question: "q.png" }), cardText("q.png", ""));
  assert.equal(fillCardTemplate("{{label}}: {{question}} {{answer}} {{tag}}", { question: "q", answer: "a", label: " Left  atrium ", tag: "#memo" }), "Left atrium: ![](q) ![](a) #memo");
  assert.deepEqual(readCardTemplate(""), { template: CARD_TEMPLATE });
  assert.deepEqual(readCardTemplate("  {{question}}\n #x "), { template: "{{question}} #x" });
  assert.equal(readCardTemplate("{{answer}} only").error, "The card template needs {{question}}");
  assert.ok(readCardTemplate(`{{question}}${"x".repeat(500)}`).error);
  assert.equal(templateHasAnswer("{{question}} {{answer}}"), true);
  assert.equal(templateHasAnswer(CARD_TEMPLATE), false);
});

test("modes and target page stay in the form's options", () => {
  const has = { all: true };
  assert.equal(readOptions({ mode: "all" }, { has }).options.mode, "all");
  assert.equal(readOptions({ mode: "one" }, { has }).options.mode, "one");
  assert.equal(readOptions({ where: "page", page: "Anatomy cards" }, { has }).options.page, "Anatomy cards");
});

const D = "drw000001";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200"><rect width="5" height="5"/></svg>';
const mask = (id, x, y) => ({ ...baseElement(id, "rectangle", x, y, 40, 20), customData: { plexus: { mask: true } } });

function occlusionEnv({ answers = [], settings = {}, elements } = {}) {
  occlusion.forgetAnswers();
  let scene = elements ?? [baseElement("pic", "image", 0, 0, 300, 200), mask("m1", 10, 10), mask("m2", 100, 10)];
  const store = new Map([[D, { uid: D, string: "{{[[excalidraw]]}}", children: [], parent: null }]]);
  let counter = 0;
  const calls = { create: [], toasts: [], forms: [], pages: [] };
  const host = {
    pullBlock: (uid) => { const b = store.get(uid); return b ? { uid, string: b.string, children: b.children.map((c) => ({ uid: c, string: store.get(c).string })) } : null; },
    createBlock: async ({ parentUid, string }) => {
      const uid = `blk${String(++counter).padStart(6, "0")}`;
      calls.create.push({ parentUid, string, uid });
      store.set(uid, { uid, string, children: [], parent: parentUid });
      store.get(parentUid)?.children.push(uid);
      return uid;
    },
    deleteBlock: async () => true,
    ensurePage: async (title) => { calls.pages.push(title); const uid = `page-${title}`; store.set(uid, { uid, string: "", children: [], parent: null }); return uid; },
    blockInfo: () => ({ pageTitle: "Heart" }),
  };
  const api = { file: { upload: async ({ file }) => `![](https://files.example/${file.name})` } };
  const ed = { app: { state: { zoom: { value: 1 } } }, drawingUid: D };
  const queue = [...answers];
  const env = {
    doc: {}, win: { File: class extends Blob { constructor(parts, name, opts) { super(parts, opts); this.name = name; } } }, host, api,
    settings: () => settings,
    need: () => ed, editor: () => ed,
    all: () => scene, live: () => scene.filter((e) => !e.isDeleted),
    selectedIds: () => [], selected: () => [],
    toast: (m) => calls.toasts.push(m),
    scripted: () => false,
    form: async (spec) => { calls.forms.push(spec); const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a }; },
    apply: (_ed, _label, next) => { scene = next(scene); return true; },
    insert: () => true,
    newId: () => `id${++counter}`,
    plexus: () => ({ scene: () => ({ exportSvg: async () => SVG }) }),
  };
  const render = async (svg) => new Blob([svg], { type: "image/png" });
  const rows = occlusion.commands(env, { render });
  return { calls, store, row: (id) => rows.find((r) => r.id === id) };
}

test("make cards: the form has mode, place, page and template; the default writes question and answer blocks as before", async () => {
  const t = occlusionEnv({ answers: [{ tag: "#card" }] });
  await t.row("make-cards").run({});
  const keys = t.calls.forms[0].fields.map((f) => f.key);
  for (const k of ["mode", "where", "page", "template", "tag"]) assert.ok(keys.includes(k), k);
  assert.equal(keys.at(-1), "tag");
  const cards = t.calls.create.filter((c) => c.string !== "Flashcards");
  assert.equal(cards.length, 4, "two questions, two answers");
  assert.match(cards[0].string, /^!\[\]\(https:\/\/files\.example\/occlusion-.*-1-question\.png\) #card$/);
  assert.match(cards[1].string, /^!\[\]\(.*-1-answer\.png\)$/);
  assert.equal(cards[1].parentUid, cards[0].uid);
});

test("make cards: a template with {{answer}} and {{label}} writes one block per card, on the chosen page", async () => {
  const t = occlusionEnv({ answers: [{ template: "{{label}} {{question}} :: {{answer}} {{tag}}", tag: "#memo", where: "page", page: "Heart cards", mode: "all" }] });
  await t.row("make-cards").run({});
  assert.deepEqual(t.calls.pages, ["Heart cards"]);
  const cards = t.calls.create.filter((c) => c.string !== "Flashcards");
  assert.equal(cards.length, 2);
  for (const c of cards) assert.match(c.string, /^Heart !\[\]\(.*question\.png\) :: !\[\]\(.*answer\.png\) #memo$/);
});

test("make cards: a template without {{question}} toasts and writes nothing; the setting supplies the default", async () => {
  const bad = occlusionEnv({ answers: [{ template: "{{answer}}" }] });
  await bad.row("make-cards").run({});
  assert.deepEqual(bad.calls.create, []);
  assert.deepEqual(bad.calls.toasts, ["The card template needs {{question}}"]);
  const stored = occlusionEnv({ settings: { [occlusion.CARD_TEMPLATE_KEY]: "Q: {{question}}" }, answers: [null] });
  await stored.row("make-cards").run({});
  assert.equal(stored.calls.forms[0].fields.find((f) => f.key === "template").value, "Q: {{question}}");
  const broken = occlusionEnv({ settings: { [occlusion.CARD_TEMPLATE_KEY]: "no token" }, answers: [null] });
  await broken.row("make-cards").run({});
  assert.equal(broken.calls.forms[0].fields.find((f) => f.key === "template").value, "");
});
