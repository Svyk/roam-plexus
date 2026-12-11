import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { expandSelection } from "../src/model/elements.js";
import * as tools from "../src/packs/colourtools.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), strokeWidth: 2, ...extra });
const view = { zoom: { value: 1 }, width: 600, height: 400, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, viewBackgroundColor: "#ffffff" };

function fakeEnv({ scene = [], selected = [], editor = true, scripted = false, pixel = [30, 144, 255, 255], state = {} } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  doc.body.append(outer);
  const canvas = {
    matches: (sel) => sel === CANVAS, style: { cursor: "" }, width: 600, height: 400,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 400 }),
    getContext: () => ({ getImageData: () => ({ data: pixel }) }),
  };
  doc.querySelector = (sel) => (sel === CANVAS || sel === "canvas.excalidraw__canvas.static" ? canvas : null);
  const s = { elements: scene, selected: new Set(selected), toasts: [], applies: [], views: [], files: [], subs: new Set(), timers: [] };
  const app = { state: { ...view, ...state }, files: {}, onChangeEmitter: { on: (cb) => { s.subs.add(cb); return () => s.subs.delete(cb); } } };
  outer.contains = (node) => node === canvas;
  const ed = { app, el: doc.createElement("div"), outer, drawingUid: "uid000001" };
  const open = new Set();
  const close = new Set();
  let n = 0;
  const live = () => s.elements.filter((e) => !e.isDeleted);
  const env = {
    doc, win: { setTimeout: (fn, ms) => { s.timers.push({ fn, ms }); return s.timers.length; }, clearTimeout: () => {} },
    settings: () => ({}),
    editor: () => (editor ? ed : null),
    need: () => (editor ? ed : (s.toasts.push("need"), null)),
    all: () => s.elements, live,
    selectedIds: () => [...s.selected],
    selected: () => { const ids = expandSelection(s.elements, [...s.selected]); return live().filter((e) => ids.has(e.id)); },
    scripted: () => scripted,
    toast: (m) => s.toasts.push(m),
    newId: () => `id${(n += 1)}`,
    apply: (_ed, label, next, opts) => { s.applies.push({ label, opts }); s.elements = next(s.elements); return true; },
    setAppState: (_ed, patch) => { s.views.push(patch); return true; },
    addFiles: (_ed, files) => { s.files.push(...files); return true; },
    listen: (target, type, handler, options) => { target.addEventListener(type, handler, options); return () => target.removeEventListener(type, handler, options); },
    onEditorOpen: (fn) => { open.add(fn); return () => open.delete(fn); },
    onEditorClose: (fn) => { close.add(fn); return () => close.delete(fn); },
    select: () => true,
  };
  return { env, doc, canvas, s, ed, close };
}

const handlersOf = (doc, type) => doc.listeners.filter((l) => l.type === type);
const send = (doc, type, e) => { for (const l of [...handlersOf(doc, type)]) l.fn(e); };
const mouse = (canvas, x, y, extra = {}) => ({ target: canvas, button: 0, clientX: x, clientY: y, preventDefault() { this.stopped = true; }, stopPropagation() {}, stopImmediatePropagation() {}, ...extra });
const key = (doc, target, props) => { const e = { target, preventDefault() { this.stopped = true; }, stopPropagation() {}, stopImmediatePropagation() {}, ...props }; send(doc, "keydown", e); return e; };
const byId = (rows, id) => rows.find((r) => r.id === id);
const total = (doc) => doc.listeners.length;

test("pack: id, group and three commands with when, hint and keywords", () => {
  assert.equal(tools.id, "colourtools");
  assert.equal(tools.group, "Style");
  const { env } = fakeEnv();
  const rows = tools.commands(env);
  assert.deepEqual(rows.map((r) => r.id), ["fill-tool", "pick-colour", "remap-colours"]);
  assert.deepEqual(rows.map((r) => r.label), ["Fill tool", "Pick colour", "Remap colours"]);
  for (const r of rows) {
    assert.equal(r.when, "any");
    assert.equal(r.interactive, true);
    assert.ok(r.hint.length > 0 && r.hint.length <= 60);
    assert.ok(r.keywords.length);
  }
});

test("fillColour: the background colour in use, else the picked colour, else light blue", () => {
  assert.equal(tools.fillColour({ currentItemBackgroundColor: "#ff0000" }, "#00ff00"), "#ff0000");
  assert.equal(tools.fillColour({ currentItemBackgroundColor: "transparent" }, "#00ff00"), "#00ff00");
  assert.equal(tools.fillColour({ currentItemBackgroundColor: "transparent" }, null), "#a5d8ff");
  assert.equal(tools.fillColour(null, "junk"), "#a5d8ff");
});

test("setup costs one keydown listener; cleanup removes it", () => {
  const f = fakeEnv();
  const base = total(f.doc);
  const cleanup = tools.setup(f.env);
  assert.equal(total(f.doc), base + 1);
  cleanup();
  assert.equal(total(f.doc), base);
  closeSidePanel();
});

test("G starts the Fill tool, a click fills the area in one undo step, Escape ends it and removes everything", () => {
  const f = fakeEnv({ scene: [rect("r", 100, 100, 200, 150)], state: { currentItemBackgroundColor: "#ff0000" } });
  const cleanup = tools.setup(f.env);
  const idle = total(f.doc);
  key(f.doc, f.canvas, { key: "g" });
  assert.ok(total(f.doc) > idle);
  assert.equal(f.canvas.style.cursor, "crosshair");
  assert.ok(f.doc.body.children.some((c) => c.className === "plexus-fill-overlay"));
  const down = mouse(f.canvas, 200, 175);
  send(f.doc, "pointerdown", down);
  assert.equal(down.stopped, true);
  assert.equal(f.s.applies.length, 1);
  assert.equal(f.s.applies[0].label, "Fill");
  const fill = f.s.elements.find((e) => e.customData?.plexus?.fill);
  assert.equal(fill.backgroundColor, "#ff0000");
  assert.deepEqual(f.s.elements.map((e) => e.id), [fill.id, "r"]);
  send(f.doc, "pointerdown", mouse(f.canvas, 200, 175, { }));
  send(f.doc, "pointerup", mouse(f.canvas, 200, 175));
  key(f.doc, f.canvas, { key: "Escape" });
  assert.equal(total(f.doc), idle);
  assert.equal(f.canvas.style.cursor, "");
  assert.ok(!f.doc.body.children.some((c) => c.className === "plexus-fill-overlay"));
  cleanup();
  closeSidePanel();
});

test("a click on an existing fill recolours it; an open area toasts and writes nothing", () => {
  const f = fakeEnv({ scene: [rect("r", 100, 100, 200, 150)], state: { currentItemBackgroundColor: "#ff0000" } });
  const cleanup = tools.setup(f.env);
  key(f.doc, f.canvas, { key: "g" });
  send(f.doc, "pointerdown", mouse(f.canvas, 200, 175));
  f.ed.app.state.currentItemBackgroundColor = "#00aa00";
  send(f.doc, "pointerdown", mouse(f.canvas, 200, 175));
  assert.equal(f.s.applies.length, 2);
  assert.equal(f.s.elements.filter((e) => e.customData?.plexus?.fill).length, 1);
  assert.equal(f.s.elements.find((e) => e.customData?.plexus?.fill).backgroundColor, "#00aa00");
  f.s.toasts.length = 0;
  send(f.doc, "pointerdown", mouse(f.canvas, 20, 20));
  assert.equal(f.s.applies.length, 2);
  assert.ok(f.s.toasts.includes("That area is not closed"));
  cleanup();
  closeSidePanel();
});

test("the tint follows the pointer at most once per 120 ms", () => {
  const f = fakeEnv({ scene: [rect("r", 100, 100, 200, 150)] });
  const cleanup = tools.setup(f.env);
  key(f.doc, f.canvas, { key: "g" });
  send(f.doc, "pointermove", mouse(f.canvas, 200, 175));
  const overlay = f.doc.body.children.find((c) => c.className === "plexus-fill-overlay");
  assert.match(overlay.innerHTML, /plexus-fill-tint/);
  send(f.doc, "pointermove", mouse(f.canvas, 10, 10));
  send(f.doc, "pointermove", mouse(f.canvas, 12, 12));
  assert.equal(f.s.timers.length, 1, "one trailing repaint, not one per move");
  f.s.timers.shift().fn();
  assert.equal(overlay.innerHTML, "");
  cleanup();
  closeSidePanel();
});

test("any other tool key, a toolbar click or closing the drawing ends the tool", () => {
  const f = fakeEnv();
  const cleanup = tools.setup(f.env);
  const idle = total(f.doc);
  key(f.doc, f.canvas, { key: "g" });
  key(f.doc, f.canvas, { key: "v" });
  assert.equal(total(f.doc), idle);
  key(f.doc, f.canvas, { key: "g" });
  send(f.doc, "pointerdown", { target: { matches: () => false, closest: () => ({}) }, button: 0 });
  assert.equal(total(f.doc), idle);
  key(f.doc, f.canvas, { key: "g" });
  for (const fn of f.close) fn({ drawingUid: "uid000001" });
  assert.equal(total(f.doc), idle);
  key(f.doc, f.canvas, { key: "g" });
  key(f.doc, f.canvas, { key: "g" });
  assert.equal(total(f.doc), idle, "G again turns it off");
  cleanup();
  closeSidePanel();
});

test("G is ignored while typing, with a modifier, in a text edit or with no drawing open", () => {
  const f = fakeEnv();
  const cleanup = tools.setup(f.env);
  const idle = total(f.doc);
  key(f.doc, { tagName: "TEXTAREA" }, { key: "g" });
  key(f.doc, f.canvas, { key: "g", ctrlKey: true });
  key(f.doc, f.canvas, { key: "g", metaKey: true });
  key(f.doc, f.canvas, { key: "x" });
  assert.equal(total(f.doc), idle);
  f.ed.app.state.editingTextElement = {};
  key(f.doc, f.canvas, { key: "g" });
  assert.equal(total(f.doc), idle);
  cleanup();
  const none = fakeEnv({ editor: false });
  const c2 = tools.setup(none.env);
  key(none.doc, none.canvas, { key: "g" });
  assert.equal(total(none.doc), 1);
  c2();
  closeSidePanel();
});

test("Shift+Alt+D starts Pick colour; plain Alt+I does not; a click sets the stroke colour and the selection, Alt-click the fill colour", () => {
  const f = fakeEnv({ scene: [rect("a", 0, 0, 10, 10), rect("b", 50, 50, 10, 10)], selected: ["a"], pixel: [30, 144, 255, 255] });
  const cleanup = tools.setup(f.env);
  key(f.doc, f.canvas, { altKey: true, code: "KeyI", key: "ˆ" });
  assert.notEqual(f.canvas.style.cursor, "copy");
  key(f.doc, f.canvas, { altKey: true, shiftKey: true, code: "KeyD", key: "Î" });
  assert.equal(f.canvas.style.cursor, "copy");
  send(f.doc, "pointermove", mouse(f.canvas, 100, 100));
  const swatch = f.doc.body.children.find((c) => c.className === "plexus-pick-overlay");
  assert.equal(swatch.getAttribute("data-colour"), "#1e90ff");
  send(f.doc, "pointerdown", mouse(f.canvas, 100, 100));
  assert.deepEqual(f.s.views, [{ currentItemStrokeColor: "#1e90ff" }]);
  assert.equal(f.s.applies.length, 1);
  assert.equal(f.s.elements.find((e) => e.id === "a").strokeColor, "#1e90ff");
  assert.equal(f.s.elements.find((e) => e.id === "b").strokeColor, "#1e1e1e");
  assert.equal(f.canvas.style.cursor, "");
  assert.ok(!f.doc.body.children.some((c) => c.className === "plexus-pick-overlay"));
  key(f.doc, f.canvas, { altKey: true, shiftKey: true, code: "KeyD", key: "Î" });
  send(f.doc, "pointerdown", mouse(f.canvas, 100, 100, { altKey: true }));
  assert.deepEqual(f.s.views.at(-1), { currentItemBackgroundColor: "#1e90ff" });
  assert.equal(f.s.elements.find((e) => e.id === "a").backgroundColor, "#1e90ff");
  cleanup();
  closeSidePanel();
});

test("Pick colour reads the canvas colour when the pixel is blank", () => {
  const f = fakeEnv({ pixel: [0, 0, 0, 0], state: { viewBackgroundColor: "#121212" } });
  const cleanup = tools.setup(f.env);
  key(f.doc, f.canvas, { altKey: true, shiftKey: true, code: "KeyD", key: "Î" });
  send(f.doc, "pointerdown", mouse(f.canvas, 5, 5));
  assert.deepEqual(f.s.views, [{ currentItemStrokeColor: "#121212" }]);
  cleanup();
  closeSidePanel();
});

test("commands: the tools toggle, say so in a scripted run, and stop quietly without a drawing", () => {
  const f = fakeEnv();
  const rows = tools.commands(f.env);
  const idle = total(f.doc);
  byId(rows, "fill-tool").run();
  assert.ok(total(f.doc) > idle);
  byId(rows, "fill-tool").run();
  assert.equal(total(f.doc), idle);
  byId(rows, "pick-colour").run();
  byId(rows, "fill-tool").run();
  assert.ok(f.doc.body.children.some((c) => c.className === "plexus-fill-overlay"));
  assert.ok(!f.doc.body.children.some((c) => c.className === "plexus-pick-overlay"));
  const cleanup = tools.setup(f.env);
  cleanup();
  const scripted = fakeEnv({ scripted: true });
  byId(tools.commands(scripted.env), "fill-tool").run();
  assert.equal(total(scripted.doc), 0);
  assert.equal(scripted.s.toasts.length, 1);
  const none = fakeEnv({ editor: false });
  byId(tools.commands(none.env), "pick-colour").run();
  assert.equal(total(none.doc), 0);
  closeSidePanel();
});

test("Remap colours opens the Colours tab; changing a colour is one undo step; cleanup removes the tab", async () => {
  const f = fakeEnv({ scene: [rect("a", 0, 0, 10, 10, { strokeColor: "#1e1e1e" }), rect("b", 50, 50, 10, 10, { strokeColor: "#1e1e1e" }), rect("c", 80, 50, 10, 10, { strokeColor: "#e03131" })] });
  const cleanup = tools.setup(f.env);
  await byId(tools.commands(f.env), "remap-colours").run();
  const handle = sidePanelHandle();
  assert.ok(handle?.isOpen());
  assert.equal(handle.activeTab(), "colours");
  const rows = handle.el.findAll("plexus-cp-row");
  assert.equal(rows.length, 2);
  const picker = handle.el.findAll("plexus-cp-picker")[0];
  picker.value = "#00ff00";
  fire(picker, "change");
  assert.equal(f.s.applies.length, 1);
  assert.equal(f.s.applies[0].label, "Remap colours");
  assert.deepEqual(f.s.elements.map((e) => e.strokeColor), ["#00ff00", "#00ff00", "#e03131"]);
  cleanup();
  assert.ok(!handle.tabIds().includes("colours"));
  closeSidePanel();
});

test("Remap colours in a scripted run opens nothing", async () => {
  const f = fakeEnv({ scripted: true });
  await byId(tools.commands(f.env), "remap-colours").run();
  assert.equal(sidePanelHandle(), null);
  assert.equal(f.s.toasts.length, 1);
});
