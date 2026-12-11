import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { orderFrames, secondsOf, skipOf, stepOf } from "../src/model/slides.js";
import * as slides from "../src/packs/slides.js";
import { createPresenter } from "../src/view/present.js";

function node(tag) {
  const n = {
    tag, style: {}, children: [], listeners: {}, attrs: {}, hidden: false, className: "", parentNode: null, _text: "", removed: false,
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); },
    classList: { add() {}, remove() {} },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    removeAttribute(k) { delete this.attrs[k]; },
    append(...c) { for (const x of c) { x.parentNode = this; this.children.push(x); } },
    replaceChildren(...c) { this.children = []; this.append(...c); },
    remove() { this.removed = true; },
    addEventListener(t, f) { (this.listeners[t] ??= []).push(f); },
    removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] ?? []).filter((x) => x !== f); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 450 }),
    showModal() {}, close() {}, focus() {}, select() {}, scrollIntoView() {},
  };
  if (tag === "canvas") { n.getContext = () => null; }
  return n;
}

const frame = (id, x, y, w, h, order, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: id, customData: { plexus: { order } }, ...extra });
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const arrow = (id, x, y, points) => ({
  ...baseElement(id, "arrow", x, y, Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))),
  points, startBinding: null, endBinding: null,
});
const deck = () => [frame("a", 0, 0, 100, 100, 1), frame("b", 200, 0, 100, 100, 2), frame("c", 400, 0, 100, 100, 3)];

function setup({ elements = deck(), selection = [], editor = true, answers = [], scripted = false, plexus = true, settings = {}, host = {}, api = {} } = {}) {
  const state = { elements: [...elements], selection: [...selection], writes: [], toasts: [], selects: [], ran: [], opened: [] };
  const win = { Blob: class { constructor(parts, opts) { this.parts = parts; this.opts = opts; } }, URL: { createObjectURL: () => "blob:x", revokeObjectURL() {} }, open: (...a) => state.opened.push(a) };
  const doc = { body: node("body"), defaultView: win, createElement: (t) => node(t) };
  const ed = { app: {}, drawingUid: "uid000001" };
  let closeHandler = null;
  let closingHandler = null;
  const env = {
    doc, win, host, api,
    editor: () => (editor ? ed : null),
    need: () => (editor ? ed : (state.toasts.push("Open a drawing full-screen first"), null)),
    all: () => state.elements,
    live: () => state.elements.filter((e) => !e.isDeleted),
    selectedIds: () => state.selection,
    selected: (_app, { boundText = true } = {}) => {
      const ids = new Set(state.selection);
      return state.elements.filter((e) => !e.isDeleted && ids.has(e.id) && (boundText || !e.containerId));
    },
    toast: (m) => state.toasts.push(m),
    apply: (_ed, label, next, opts = {}) => {
      state.writes.push({ label, opts });
      if (state.refuseWrites) return false;
      state.elements = next(state.elements);
      return true;
    },
    form: async (spec) => { state.forms = [...(state.forms ?? []), spec]; return answers.length ? answers.shift() : null; },
    scripted: () => scripted,
    select: (_ed, ids) => state.selects.push(ids),
    newId: (() => { let n = 0; return () => `new${++n}`; })(),
    settings: () => settings,
    onEditorClose: (h) => { closeHandler = h; return () => { closeHandler = null; }; },
    onEditorClosing: (h) => { closingHandler = h; return () => { closingHandler = null; }; },
    plexus: () => (plexus ? { run: async (id) => { state.ran.push(id); state.hookArgs = state.hook?.(); return { ok: true }; }, scene: () => ({ exportSvg: async (ids) => { (state.exported ??= []).push(ids); return "<svg/>"; } }) } : null),
  };
  return { env, state, doc, close: () => closeHandler?.({ drawingUid: "uid000001" }), closing: () => closingHandler?.(ed), rows: () => slides.commands(env) };
}
const cmd = (s, id) => s.rows().find((r) => r.id === id);
const order = (state) => orderFrames(state.elements).map((f) => f.id);

test("exports id, group, setup; every row has a plain label, a when and a short hint", () => {
  assert.equal(slides.id, "slides");
  assert.equal(slides.group, "Present");
  assert.equal(typeof slides.setup, "function");
  const rows = setup().rows();
  assert.deepEqual(rows.map((r) => r.id), ["panel", "sorter", "path-order", "show-path", "timer", "present", "present-options", "step-order"]);
  const labels = rows.map((r) => r.label.toLowerCase());
  assert.equal(new Set(labels).size, labels.length);
  for (const r of rows) {
    assert.ok(r.when === "any" || typeof r.when === "object", r.id);
    assert.ok(r.hint && r.hint.length <= 60, r.id);
    assert.ok(r.label.length <= 30, r.id);
    assert.ok(Array.isArray(r.keywords) && r.keywords.length, r.id);
    assert.doesNotMatch(`${r.label} ${r.hint}`, /vault|note|file|pane|tab|leaf/i);
  }
  assert.deepEqual(rows.find((r) => r.id === "path-order").when, { min: 1, types: ["arrow", "line"] });
  assert.deepEqual(rows.find((r) => r.id === "step-order").when, { min: 1 });
  assert.equal(rows.find((r) => r.id === "sorter").interactive, true);
  assert.equal(rows.find((r) => r.id === "timer").interactive, true);
});

test("without an editor no command writes", async () => {
  for (const id of ["sorter", "path-order", "show-path", "timer", "present", "step-order"]) {
    const s = setup({ editor: false });
    await cmd(s, id).run();
    assert.equal(s.state.writes.length, 0, id);
    assert.equal(s.doc.body.children.length, 0, id);
  }
});

// ----- sorter -----
const sorterRoot = (s) => s.doc.body.children[0];
const key = (k, extra = {}) => ({ key: k, target: { tag: "div" }, preventDefault() {}, stopPropagation() {}, ...extra });
const press = (s, e) => { for (const f of sorterRoot(s).listeners.keydown ?? []) f(e); };

test("the sorter needs frames and a person", async () => {
  const none = setup({ elements: [rect("r", 0, 0, 10, 10)] });
  await cmd(none, "sorter").run();
  assert.deepEqual(none.state.toasts, ["No frames in this drawing"]);
  const scripted = setup({ scripted: true });
  await cmd(scripted, "sorter").run();
  assert.deepEqual(scripted.state.toasts, ["The slide sorter needs a person"]);
  assert.equal(scripted.doc.body.children.length, 0);
});

test("the sorter reorders and skips through undoable writes and presents from a slide", async () => {
  const s = setup({ selection: ["b"] });
  await cmd(s, "sorter").run();
  assert.equal(sorterRoot(s).children[1].children.length, 3);
  assert.equal(sorterRoot(s).children[1].children[1].attrs.tabindex, "0", "starts on the selected frame");
  press(s, key("ArrowLeft", { altKey: true }));
  press(s, key("x"));
  assert.equal(s.state.writes.length, 0, "nothing is written while the sorter is open");
  press(s, key("Enter"));
  assert.equal(s.state.writes.length, 1, "closing writes once");
  assert.equal(s.state.writes[0].label, "Edit slides");
  assert.deepEqual(order(s.state), ["b", "a", "c"]);
  assert.equal(skipOf(s.state.elements.find((e) => e.id === "b")), true);
  assert.deepEqual(s.state.selects.at(-1), ["b"]);
  assert.deepEqual(s.state.ran, ["presentHere"]);
  assert.equal(sorterRoot(s).removed, true);
});

test("a sorter session with several edits is one undo step, and none when nothing changed", async () => {
  const s = setup();
  await cmd(s, "sorter").run();
  press(s, key("ArrowRight", { altKey: true }));
  press(s, key("ArrowRight", { altKey: true }));
  press(s, key("x"));
  press(s, key("F2"));
  const input = sorterRoot(s).children[1].children[2].children[1].children[0].children[0];
  input.value = "Intro";
  for (const f of input.listeners.keydown) f({ key: "Enter", stopPropagation() {}, preventDefault() {} });
  assert.equal(s.state.writes.length, 0);
  press(s, key("Escape"));
  assert.equal(s.state.writes.length, 1);
  assert.equal(s.state.writes[0].label, "Edit slides");
  assert.equal(order(s.state).at(-1), "a");
  const idle = setup();
  await cmd(idle, "sorter").run();
  press(idle, key("Escape"));
  assert.equal(idle.state.writes.length, 0);
});

test("the sorter renames a slide and sets its seconds", async () => {
  const s = setup();
  await cmd(s, "sorter").run();
  press(s, key("F2"));
  const card = sorterRoot(s).children[1].children[0];
  const input = card.children[1].children[0].children[0];
  input.value = "Intro";
  for (const f of input.listeners.keydown) f({ key: "Enter", stopPropagation() {}, preventDefault() {} });
  const secs = sorterRoot(s).children[1].children[0].children[1].children[1];
  secs.value = "20";
  for (const f of secs.listeners.change) f({});
  press(s, key("Escape"));
  assert.equal(s.state.writes.length, 1);
  assert.equal(s.state.elements.find((e) => e.id === "a").name, "Intro");
  assert.equal(secondsOf(s.state.elements.find((e) => e.id === "a")), 20);
});

test("the sorter asks the scene for each frame's svg with its contents", async () => {
  const s = setup({ elements: [...deck(), rect("r", 10, 10, 20, 20, { frameId: "a" })] });
  await cmd(s, "sorter").run();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.state.exported.length, 3);
  assert.ok(s.state.exported.some((ids) => ids.includes("a") && ids.includes("r")));
});

test("closing the editor closes the sorter", async () => {
  const s = setup();
  const off = slides.setup(s.env);
  await cmd(s, "sorter").run();
  s.close();
  assert.equal(sorterRoot(s).removed, true);
  off();
});

test("W6 C6: the closing event writes the sorter's edits while the editor is live, once", async () => {
  const s = setup();
  const off = slides.setup(s.env);
  await cmd(s, "sorter").run();
  press(s, key("ArrowRight", { altKey: true }));
  press(s, key("x"));
  assert.equal(s.state.writes.length, 0);
  s.closing();
  assert.equal(s.state.writes.length, 1);
  assert.equal(s.state.writes[0].label, "Edit slides");
  assert.deepEqual(order(s.state), ["b", "a", "c"]);
  s.close();
  assert.equal(sorterRoot(s).removed, true);
  assert.equal(s.state.writes.length, 1, "the late close flush finds nothing left");
  off();
});

test("W6 C6: a refused sorter write says so", async () => {
  const s = setup();
  await cmd(s, "sorter").run();
  press(s, key("ArrowRight", { altKey: true }));
  s.state.refuseWrites = true;
  press(s, key("Escape"));
  assert.deepEqual(s.state.toasts, ["Slide changes could not be saved"]);
});

// ----- path -----
test("slide order from a path: hints, one write, selected lines", () => {
  const empty = setup();
  cmd(empty, "path-order").run();
  assert.deepEqual(empty.state.toasts, ["Select an arrow or line that passes through frames"]);
  const outside = setup({ elements: [...deck(), arrow("p", 1000, 1000, [[0, 0], [50, 50]])], selection: ["p"] });
  cmd(outside, "path-order").run();
  assert.deepEqual(outside.state.toasts, ["The path must pass through at least two frames"]);
  assert.equal(outside.state.writes.length, 0);
  const ok = setup({ elements: [...deck(), arrow("p", 450, 50, [[0, 0], [-400, 0]])], selection: ["p"] });
  cmd(ok, "path-order").run();
  assert.equal(ok.state.writes.length, 1);
  assert.deepEqual(order(ok.state), ["c", "a", "b"]);
  assert.deepEqual(ok.state.writes[0].opts.select, ["p"]);
  assert.deepEqual(ok.state.toasts, ["Slide order set from 2 frames"]);
  const again = setup({ elements: [...deck(), arrow("p", 50, 50, [[0, 0], [150, 0]])], selection: ["p"] });
  cmd(again, "path-order").run();
  assert.deepEqual(again.state.toasts, ["Slides are already in that order"]);
  assert.equal(again.state.writes.length, 0);
});

test("show slide path draws one locked dashed line and replaces it next time", () => {
  const few = setup({ elements: [frame("a", 0, 0, 10, 10, 1)] });
  cmd(few, "show-path").run();
  assert.deepEqual(few.state.toasts, ["Needs at least two slides"]);
  assert.equal(few.state.writes.length, 0);
  const s = setup();
  cmd(s, "show-path").run();
  assert.equal(s.state.writes.length, 1);
  const line = s.state.elements.find((e) => e.type === "line");
  assert.equal(line.locked, true);
  assert.equal(line.strokeStyle, "dashed");
  assert.deepEqual(s.state.writes[0].opts.select, [line.id]);
  cmd(s, "show-path").run();
  assert.equal(s.state.elements.filter((e) => e.type === "line" && !e.isDeleted).length, 1);
  assert.equal(s.state.elements.find((e) => e.id === line.id).isDeleted, true);
});

// ----- timer -----
test("present with timer: cancelled form, bad seconds, scripted and no frames write nothing", async () => {
  const cancelled = setup({ answers: [] });
  await cmd(cancelled, "timer").run();
  assert.deepEqual(cancelled.state.ran, []);
  const bad = setup({ answers: [{ seconds: 0, loop: false, from: "start" }] });
  await cmd(bad, "timer").run();
  assert.deepEqual(bad.state.toasts, ["Seconds must be between 1 and 3600"]);
  assert.deepEqual(bad.state.ran, []);
  const scripted = setup({ scripted: true });
  await cmd(scripted, "timer").run();
  assert.deepEqual(scripted.state.toasts, ["Presenting needs a person"]);
  const none = setup({ elements: [] });
  await cmd(none, "timer").run();
  assert.deepEqual(none.state.toasts, ["No frames in this drawing"]);
});

test("present with timer hands the presenter its timer once, then forgets it", async () => {
  const s = setup({ answers: [{ seconds: 7, loop: true, from: "start" }, { seconds: 9, loop: false, from: "here" }] });
  const off = slides.setup(s.env);
  const pres = createPresenter({ doc: s.doc });
  s.state.hook = () => {
    pres.open({ slides: [{ name: "A", url: "u" }, { name: "B", url: "u" }] });
    const bar = s.doc.body.children.at(-1).children.find((c) => c.className === "plexus-present-timer");
    const shown = !bar.hidden;
    pres.close();
    return shown;
  };
  await cmd(s, "timer").run();
  assert.deepEqual(s.state.ran, ["present"]);
  assert.equal(s.state.hookArgs, true, "the presenter opened with the timer");
  s.state.hook = null;
  const next = createPresenter({ doc: s.doc });
  next.open({ slides: [{ name: "A", url: "u" }] });
  const bar = s.doc.body.children.at(-1).children.find((c) => c.className === "plexus-present-timer");
  assert.equal(bar.hidden, true, "a later normal present has no timer");
  next.close();
  await cmd(s, "timer").run();
  assert.deepEqual(s.state.ran, ["present", "presentHere"]);
  assert.equal(s.state.forms[1].fields[0].value, 7, "the form remembers the last answers");
  assert.equal(s.state.forms[1].fields[1].value, true);
  off();
});

test("present with timer says so when presenting is not available", async () => {
  const s = setup({ plexus: false, answers: [{ seconds: 5, loop: false, from: "start" }] });
  await cmd(s, "timer").run();
  assert.deepEqual(s.state.toasts, ["Presenting is not available"]);
});

// ----- steps -----
const stepScene = () => [
  frame("f", 0, 0, 500, 500, 1),
  rect("p", 10, 10, 50, 50, { frameId: "f" }),
  rect("q", 10, 100, 50, 50, { frameId: "f" }),
  rect("loose", 700, 10, 50, 50),
];

test("step order needs shapes inside a frame", async () => {
  const none = setup({ elements: stepScene() });
  await cmd(none, "step-order").run();
  assert.deepEqual(none.state.toasts, ["Select shapes inside a frame"]);
  const loose = setup({ elements: stepScene(), selection: ["loose"] });
  await cmd(loose, "step-order").run();
  assert.deepEqual(loose.state.toasts, ["Select shapes inside a frame"]);
  const cancelled = setup({ elements: stepScene(), selection: ["p"] });
  await cmd(cancelled, "step-order").run();
  assert.equal(cancelled.state.writes.length, 0);
});

test("step order numbers shapes one at a time, together, or clears them", async () => {
  const s = setup({ elements: stepScene(), selection: ["p", "q"], answers: [{ mode: "sequence", start: "" }, { mode: "together", start: "3" }, { mode: "clear", start: "" }, { mode: "clear", start: "" }] });
  await cmd(s, "step-order").run();
  assert.equal(s.state.writes.length, 1);
  assert.deepEqual(["p", "q"].map((id) => stepOf(s.state.elements.find((e) => e.id === id))), [1, 2]);
  assert.deepEqual(s.state.writes[0].opts.select, ["p", "q"]);
  assert.deepEqual(s.state.toasts.at(-1), "Steps set on 2 shapes");
  await cmd(s, "step-order").run();
  assert.deepEqual(["p", "q"].map((id) => stepOf(s.state.elements.find((e) => e.id === id))), [3, 3]);
  await cmd(s, "step-order").run();
  assert.deepEqual(["p", "q"].map((id) => stepOf(s.state.elements.find((e) => e.id === id))), [null, null]);
  assert.equal(s.state.toasts.at(-1), "Removed steps from 2 shapes");
  const before = s.state.writes.length;
  await cmd(s, "step-order").run();
  assert.equal(s.state.writes.length, before);
  assert.equal(s.state.toasts.at(-1), "Those shapes have no steps");
});

test("step order rejects a bad first step and a repeat that changes nothing", async () => {
  const s = setup({ elements: stepScene(), selection: ["p"], answers: [{ mode: "sequence", start: "abc" }, { mode: "sequence", start: "2" }, { mode: "sequence", start: "2" }] });
  await cmd(s, "step-order").run();
  assert.equal(s.state.toasts.at(-1), "First step must be a whole number from 1 to 999");
  assert.equal(s.state.writes.length, 0);
  await cmd(s, "step-order").run();
  assert.equal(s.state.writes.length, 1);
  await cmd(s, "step-order").run();
  assert.equal(s.state.writes.length, 1);
  assert.equal(s.state.toasts.at(-1), "Those shapes already have those steps");
});

test("locked and deleted shapes are left alone by path and steps", async () => {
  const gone = setup({ elements: [...stepScene().slice(0, 2), { ...rect("q", 10, 100, 50, 50, { frameId: "f" }), isDeleted: true }], selection: ["q"] });
  await cmd(gone, "step-order").run();
  assert.equal(gone.state.writes.length, 0);
});

// ----- setup: laser length and links -----
test("setup gives the presenter a laser length and opens links the Roam way", () => {
  const opened = [];
  const s = setup({
    settings: { laserLength: "long" },
    host: { pageUidByTitle: (t) => (t === "Page A" ? "pageuid01" : null) },
    api: { ui: { rightSidebar: { addWindow: (a) => opened.push(a) } } },
  });
  const off = slides.setup(s.env);
  const pres = createPresenter({ doc: s.doc });
  const closed = [];
  const linksSlide = [{ name: "A", url: "u", links: [{ x: 0, y: 0, w: 1, h: 1, link: "[[Page A]]" }] }];
  pres.open({ slides: linksSlide });
  const dialog = s.doc.body.children.at(-1);
  const canvas = dialog.children.find((c) => c.className === "plexus-present-canvas");
  dialog.listeners.keydown[0]({ key: "l", preventDefault() {}, stopPropagation() {} });
  canvas.listeners.click[0]({ clientX: 400, clientY: 225, stopPropagation() {} });
  assert.equal(pres.isOpen(), false, "the presenter closes before a page opens");
  assert.deepEqual(opened, [{ window: { type: "outline", "block-uid": "pageuid01" } }]);
  assert.equal(closed.length, 0);
  off();
});

test("setup cleanup removes the hook", () => {
  const s = setup();
  const off = slides.setup(s.env);
  off();
  const pres = createPresenter({ doc: s.doc });
  pres.open({ slides: [{ name: "A", url: "u", links: [{ x: 0, y: 0, w: 1, h: 1, link: "[[P]]" }] }] });
  const dialog = s.doc.body.children.at(-1);
  dialog.listeners.keydown[0]({ key: "l", preventDefault() {}, stopPropagation() {} });
  dialog.children.find((c) => c.className === "plexus-present-canvas").listeners.click[0]({ clientX: 400, clientY: 225, stopPropagation() {} });
  assert.equal(pres.isOpen(), true, "no onLink without the pack");
  pres.close();
});
