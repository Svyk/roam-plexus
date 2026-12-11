import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { stepOf } from "../src/model/slides.js";
import * as slides from "../src/packs/slides.js";
import { createPresenter } from "../src/view/present.js";

function node(tag, log) {
  const n = {
    tag, style: { setProperty(k, v) { this[k] = v; } }, children: [], listeners: {}, attrs: {}, hidden: false, open: false, className: "", parentNode: null, _text: "",
    classList: { add() {}, remove() {}, contains: () => false },
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    append(...c) { for (const x of c) { x.parentNode = this; this.children.push(x); } },
    replaceChildren(...c) { this.children = []; this.append(...c); },
    remove() {},
    addEventListener(t, f) { (this.listeners[t] ??= []).push(f); },
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 450 }),
    showModal() {}, close() {}, focus() {}, select() {}, scrollIntoView() {},
  };
  if (tag === "img") n.animate = (frames, opts) => { log.push({ frames, opts }); return { cancel() {} }; };
  if (tag === "canvas") n.getContext = () => null;
  return n;
}

const frame = (id, x, order, extra = {}) => ({ ...baseElement(id, "frame", x, 0, 100, 100), name: id, customData: { plexus: { order, ...extra } }, });
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const deck = () => [
  frame("a", 0, 1),
  rect("a1", 10, 10, 20, 20, { frameId: "a", link: "[[P]]", customData: { plexus: { step: 1, stepFx: "slide-left", stepMs: 120 } } }),
  frame("b", 200, 2, { seconds: 9 }),
  frame("c", 400, 3),
];

function setup({ elements = deck(), answers = [], settings = {}, drawings = {}, editorUid = "drw000001" } = {}) {
  const state = { elements: [...elements], toasts: [], ran: [], writes: [], forms: [], log: [], fullscreen: 0, hooks: [] };
  const win = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) };
  const nodes = [];
  const doc = {
    body: node("body", state.log), defaultView: win, fullscreenElement: null,
    createElement: (t) => {
      const n = node(t, state.log);
      if (t === "dialog") n.requestFullscreen = async () => { state.fullscreen += 1; };
      nodes.push(n);
      return n;
    },
  };
  const ed = editorUid ? { app: {}, drawingUid: editorUid } : null;
  const env = {
    doc, win, host: { drawing: (uid) => drawings[uid] ?? null }, api: {},
    editor: () => ed,
    need: () => ed ?? (state.toasts.push("Open a drawing full-screen first"), null),
    all: () => state.elements,
    live: () => state.elements.filter((e) => !e.isDeleted),
    selectedIds: () => [],
    toast: (m) => state.toasts.push(m),
    apply: () => true,
    form: async (spec) => { state.forms.push(spec); return answers.length ? answers.shift() : null; },
    scripted: () => false,
    select() {},
    newId: () => "n1",
    settings: () => settings,
    onEditorClose: () => () => {},
    plexus: () => ({ run: async (id) => { state.ran.push(id); state.open?.(); return { ok: true }; } }),
  };
  const presenter = createPresenter({ doc, raf: () => 1, caf() {}, now: () => 0, dpr: () => 1, setTimer: () => 1, clearTimer() {} });
  const dialog = () => [...nodes].reverse().find((n) => n.tag === "dialog");
  const by = (cls) => [...nodes].reverse().find((n) => n.className.split(" ").includes(cls));
  const press = (k) => dialog().listeners.keydown.forEach((f) => f({ key: k, preventDefault() {}, stopPropagation() {} }));
  return { env, state, presenter, dialog, by, press, rows: () => slides.commands(env), cmd: (id) => slides.commands(env).find((r) => r.id === id) };
}
const deckSlides = (uid = "drw000001") => [
  { name: "a 1/2", url: "u1", frameId: "a", build: 0, drawingUid: uid },
  { name: "a 2/2", url: "u2", frameId: "a", build: 1, drawingUid: uid },
  { name: "b", url: "u3", frameId: "b", build: 0, drawingUid: uid },
  { name: "c", url: "u4", frameId: "c", build: 0, drawingUid: uid },
];

test("Present… offers start, window and notes, remembers the answers, and runs the matching command", async () => {
  const s = setup({ answers: [{ start: "here", window: "full", notes: "notes" }, { start: "first", window: "window", notes: "slides" }] });
  await s.cmd("present").run();
  assert.deepEqual(s.state.ran, ["presentHere"]);
  assert.deepEqual(s.state.forms[0].fields.map((f) => f.key), ["start", "window", "notes"]);
  assert.deepEqual(s.state.forms[0].fields[0].options.map((o) => o.value), ["first", "left", "here"]);
  await s.cmd("present").run();
  assert.deepEqual(s.state.ran, ["presentHere", "present"]);
  assert.equal(s.state.forms[1].fields[0].value, "here", "the form opens with the last answers");
  assert.equal(s.state.forms[1].fields[1].value, "full");
});

test("Present… with nothing to show, a cancelled form or a scripted run does nothing", async () => {
  const none = setup({ elements: [] });
  await none.cmd("present").run();
  assert.deepEqual(none.state.toasts, ["No frames in this drawing"]);
  const skipped = setup({ elements: [frame("a", 0, 1, { skip: true })] });
  await skipped.cmd("present").run();
  assert.deepEqual(skipped.state.toasts, ["Every slide is skipped"]);
  const cancelled = setup();
  await cancelled.cmd("present").run();
  assert.deepEqual(cancelled.state.ran, []);
  const noEditor = setup({ editorUid: null });
  await noEditor.cmd("present").run();
  assert.deepEqual(noEditor.state.ran, []);
});

test("launch choices reach the presenter once: full screen, notes, then a normal present gets none", async () => {
  const s = setup({ answers: [{ start: "first", window: "full", notes: "notes" }] });
  const off = slides.setup(s.env);
  s.state.open = () => { s.presenter.open({ slides: deckSlides() }); };
  await s.cmd("present").run();
  assert.equal(s.dialog().attrs["data-notes"], "1");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.state.fullscreen, 1);
  assert.match(s.by("plexus-present-hud").textContent, /^1 \/ 4/);
  s.presenter.close();
  s.presenter.open({ slides: deckSlides() });
  assert.equal(s.dialog().attrs["data-notes"], undefined);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.state.fullscreen, 1);
  s.presenter.close();
  off();
});

test("where I left off resumes on the last slide shown, matched by frame id", async () => {
  const answer = { start: "left", window: "window", notes: "slides" };
  const s = setup({ answers: [{ ...answer }, { ...answer }] });
  const off = slides.setup(s.env);
  s.state.open = () => { s.presenter.open({ slides: deckSlides() }); };
  await s.cmd("present").run();
  assert.match(s.by("plexus-present-hud").textContent, /^1 \/ 4/, "nothing remembered yet");
  s.press("ArrowRight");
  s.press("ArrowRight");
  s.press("ArrowRight");
  s.presenter.close();
  await s.cmd("present").run();
  assert.match(s.by("plexus-present-hud").textContent, /^4 \/ 4/);
  s.presenter.close();
  s.presenter.open({ slides: deckSlides() });
  assert.match(s.by("plexus-present-hud").textContent, /^1 \/ 4/, "a normal present starts at the first slide");
  s.presenter.close();
  off();
});

test("a drawing never resumes at a frame that is gone", async () => {
  const s = setup({ answers: [{ start: "left", window: "window", notes: "slides" }, { start: "left", window: "window", notes: "slides" }] });
  const off = slides.setup(s.env);
  s.state.open = () => { s.presenter.open({ slides: deckSlides() }); };
  await s.cmd("present").run();
  s.press("End");
  s.presenter.close();
  s.state.open = () => { s.presenter.open({ slides: deckSlides().slice(0, 2) }); };
  await s.cmd("present").run();
  assert.match(s.by("plexus-present-hud").textContent, /^1 \/ 2/);
  s.presenter.close();
  off();
});

test("build effects and links match by frame id, so another drawing with the same slide count gets none", () => {
  const s = setup({ editorUid: "drw000001" });
  const off = slides.setup(s.env);
  s.presenter.open({ slides: deckSlides("drw000001") });
  s.press("ArrowRight");
  assert.equal(s.state.log.length, 1);
  assert.equal(s.state.log[0].opts.duration, 120);
  assert.match(s.state.log[0].frames[0].transform, /translateX\(-/);
  s.presenter.close();
  s.state.log.length = 0;
  // A different drawing, four slides, same frame ids but another uid and no saved scene: nothing is applied.
  s.presenter.open({ slides: deckSlides("drw000002") });
  s.press("ArrowRight");
  assert.equal(s.state.log.length, 0);
  s.presenter.close();
  // The same four slides, unrelated frame ids, in the open drawing: still nothing.
  s.presenter.open({ slides: deckSlides("drw000001").map((sl, i) => ({ ...sl, frameId: `x${i}` })) });
  s.press("ArrowRight");
  assert.equal(s.state.log.length, 0);
  s.presenter.close();
  off();
});

test("the caller's close hook still runs and learns the slide the presenter stopped on", () => {
  const s = setup();
  const off = slides.setup(s.env);
  const closed = [];
  s.presenter.open({ slides: deckSlides(), onClose: (info) => closed.push(info) });
  s.press("End");
  s.presenter.close();
  assert.equal(closed.length, 1);
  assert.deepEqual([closed[0].frameId, closed[0].build, closed[0].index], ["c", 0, 3]);
  off();
});

test("a drawing that is not open is decorated from its saved scene", () => {
  const saved = deck();
  const s = setup({ editorUid: "drw000009", drawings: { drw000001: { elements: saved } } });
  const off = slides.setup(s.env);
  s.presenter.open({ slides: deckSlides("drw000001") });
  s.press("ArrowRight");
  assert.equal(s.state.log.length, 1);
  s.presenter.close();
  off();
});

test("Presenting options… saves for the session and the presenter uses them", async () => {
  const s = setup({ answers: [{ transition: "slide", transitionMs: 100, dim: 50, maxZoom: 200 }], settings: { presentDim: "80" } });
  const off = slides.setup(s.env);
  await s.cmd("present-options").run();
  assert.deepEqual(s.state.toasts, ["Presenting options saved for this session"]);
  assert.equal(s.state.forms[0].fields.find((f) => f.key === "dim").value, 80, "the form starts from the settings");
  s.presenter.open({ slides: [{ name: "a", url: "u1", group: "a" }, { name: "b", url: "u2", group: "b" }] });
  s.press("ArrowRight");
  assert.equal(s.state.log.length, 2, "slide transition, both images move");
  assert.equal(s.state.log[0].opts.duration, 100);
  assert.notEqual(s.dialog().style.background, undefined);
  s.presenter.close();
  off();
});

test("Presenting options… reads the settings keys, and a cancelled form keeps what was there", async () => {
  const s = setup({ settings: { presentTransition: "fade", presentDim: "100", presentMaxZoom: "300" } });
  const off = slides.setup(s.env);
  s.presenter.open({ slides: [{ name: "a", url: "u1", group: "a" }, { name: "b", url: "u2", group: "b" }] });
  s.press("ArrowRight");
  assert.equal(s.state.log.length, 1, "fade from the settings");
  s.presenter.close();
  await s.cmd("present-options").run();
  assert.deepEqual(s.state.toasts, []);
  off();
});

test("Step order… gets an effect and a speed, remembers them, and stores them beside the step", async () => {
  const els = [frame("f", 0, 1), rect("p", 10, 10, 20, 20, { frameId: "f" }), rect("q", 10, 60, 20, 20, { frameId: "f" })];
  const s = setup({ elements: els, answers: [{ mode: "sequence", start: "", effect: "zoom", duration: "slow" }, { mode: "sequence", start: "", effect: "bogus", duration: "bogus" }] });
  let current = s.state.elements;
  s.env.apply = (_ed, _label, next) => { current = next(current); return true; };
  s.env.selected = () => current.filter((e) => e.id === "p" || e.id === "q");
  await s.cmd("step-order").run();
  const p = current.find((e) => e.id === "p");
  assert.equal(stepOf(p), 1);
  assert.deepEqual([p.customData.plexus.stepFx, p.customData.plexus.stepMs], ["zoom", 480]);
  assert.deepEqual(s.state.forms[0].fields.map((f) => f.key), ["type", "mode", "start", "effect", "exitEffect", "duration", "trigger", "delay", "hidePath", "slideSeconds"]);
  assert.equal(s.state.forms[0].fields[3].value, "fade", "fade is the default effect");
  assert.equal(s.state.forms[0].fields[5].value, "normal");
  await s.cmd("step-order").run();
  assert.equal(s.state.forms[1].fields[3].value, "zoom", "the last answers come back");
  const again = current.find((e) => e.id === "p");
  assert.deepEqual([again.customData.plexus.stepFx, again.customData.plexus.stepMs], ["fade", 240], "an unknown effect falls back to fade");
});

test("Step order auto-advance writes its own field and leaves the sorter seconds alone", async () => {
  const els = [frame("f", 0, 1, { seconds: 30 }), rect("p", 10, 10, 20, 20, { frameId: "f" })];
  const s = setup({ elements: els, answers: [{ mode: "sequence", start: "", effect: "fade", duration: "normal", slideSeconds: "7" }] });
  let current = s.state.elements;
  s.env.apply = (_ed, _label, next) => { current = next(current); return true; };
  s.env.selected = () => current.filter((e) => e.id === "p");
  await s.cmd("step-order").run();
  assert.equal(s.state.forms[0].fields.find((f) => f.key === "slideSeconds").value, "", "timer seconds are not shown as auto-advance");
  const f = current.find((e) => e.id === "f");
  assert.equal(f.customData.plexus.advance, 7);
  assert.equal(f.customData.plexus.seconds, 30);
});

test("the new rows are plain, short and carry a when and a hint", () => {
  const s = setup();
  for (const id of ["present", "present-options"]) {
    const r = s.cmd(id);
    assert.equal(r.when, "any");
    assert.ok(r.hint.length <= 60);
    assert.ok(r.label.length <= 30);
    assert.doesNotMatch(`${r.label} ${r.hint}`, /vault|note|file|pane|tab|leaf/i);
  }
  assert.equal(s.cmd("present").interactive, true);
});

test("with markers, Slides from picks marker or frame slides; with none, the field is not offered", async () => {
  const marker = rect("m", 600, 0, 100, 100, { strokeStyle: "dashed", customData: { plexus: { marker: true } } });
  const elements = [...deck(), marker];
  const withMarker = [...deckSlides(), { name: "m", url: "u5", frameId: "m", build: 0, drawingUid: "drw000001" }];
  const s = setup({ elements, answers: [
    { start: "first", window: "window", notes: "slides", source: "markers" },
    { start: "first", window: "window", notes: "slides", source: "frames" },
  ] });
  const off = slides.setup(s.env);
  s.state.open = () => { s.presenter.open({ slides: withMarker }); };
  await s.cmd("present").run();
  assert.deepEqual(s.state.forms[0].fields.map((f) => f.key), ["start", "window", "notes", "source"]);
  assert.deepEqual(s.state.forms[0].fields[3].options.map((o) => o.value), ["all", "frames", "markers"]);
  assert.match(s.by("plexus-present-hud").textContent, /^1 \/ 1/, "markers only");
  s.presenter.close();
  await s.cmd("present").run();
  assert.equal(s.state.forms[1].fields[3].value, "markers", "the form remembers the source");
  assert.match(s.by("plexus-present-hud").textContent, /^1 \/ 4/, "frames only");
  s.presenter.close();
  off();
});

test("Markers only on a drawing whose slides have no marker keeps every slide and says so", async () => {
  const marker = rect("m", 600, 0, 100, 100, { customData: { plexus: { marker: true } } });
  const s = setup({ elements: [...deck(), marker], answers: [{ start: "first", window: "window", notes: "slides", source: "markers" }] });
  const off = slides.setup(s.env);
  s.state.open = () => { s.presenter.open({ slides: deckSlides() }); };
  await s.cmd("present").run();
  assert.match(s.by("plexus-present-hud").textContent, /^1 \/ 4/);
  assert.deepEqual(s.state.toasts, ["No marker slides; showing every slide"]);
  s.presenter.close();
  off();
});

test("the caller's slide hook still runs and hears which slide is on screen", () => {
  const s = setup();
  const off = slides.setup(s.env);
  const heard = [];
  s.presenter.open({ slides: deckSlides(), onSlide: (info) => heard.push(info.frameId) });
  s.press("ArrowRight");
  s.press("End");
  assert.ok(heard.length >= 2);
  assert.equal(heard.at(-1), "c");
  s.presenter.close();
  off();
});

test("the Slides panel command is interactive and refuses a scripted run", async () => {
  const s = setup();
  const row = s.cmd("panel");
  assert.equal(row.interactive, true);
  assert.equal(row.when, "any");
  s.env.scripted = () => true;
  await row.run();
  assert.match(s.state.toasts.at(-1), /command list/);
});

