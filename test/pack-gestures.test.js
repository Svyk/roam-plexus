import assert from "node:assert/strict";
import test from "node:test";

import { createPackEnv } from "../src/packs/env.js";
import { baseElement } from "../src/model/embeds.js";
import * as gestures from "../src/packs/gestures.js";

class El extends EventTarget {
  constructor(tag) {
    super();
    this.tag = tag;
    this.children = [];
    this.style = {};
    this.className = "";
    this.attrs = {};
  }
  append(...n) { this.children.push(...n); }
  remove() { this.removed = true; }
  setAttribute(k, v) { this.attrs[k] = v; }
  setPointerCapture() {}
}

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), backgroundColor: "#fff", ...extra });
const canvas = { matches: (sel) => sel.includes("canvas"), tagName: "CANVAS" };
const other = { matches: () => false, tagName: "DIV" };

function setup({ elements = [], selection = [], tool = "selection", editor = true, state = {}, settings = {}, formAnswer } = {}) {
  const listeners = [];
  const timers = [];
  const win = new EventTarget();
  win.setTimeout = (fn) => { timers.push(fn); return timers.length; };
  win.clearTimeout = (id) => { if (timers[id - 1]) timers[id - 1] = null; };
  const doc = new EventTarget();
  const add = doc.addEventListener.bind(doc);
  const rem = doc.removeEventListener.bind(doc);
  doc.addEventListener = (type, fn, opts) => { listeners.push({ type, fn, opts }); add(type, fn, opts); };
  doc.removeEventListener = (type, fn, opts) => { const i = listeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) listeners.splice(i, 1); rem(type, fn, opts); };
  doc.body = new El("body");
  doc.defaultView = win;
  doc.activeElement = null;
  doc.createElement = (t) => new El(t);
  doc.createElementNS = (_n, t) => new El(t);
  const updates = [];
  const tools = [];
  const app = {
    state: { activeTool: { type: tool }, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, selectedElementIds: Object.fromEntries(selection.map((i) => [i, true])), ...state },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene: (u) => updates.push(u),
    setActiveTool: (t) => { tools.push(t); app.state.activeTool = { type: t.type }; },
  };
  app.getAppState = () => app.state;
  const ed = { app, el: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) }, drawingUid: "uid000001" };
  let editorOpen = editor;
  const native = { activeEditor: () => (editorOpen ? ed : null), selectedElementIds: (a) => Object.keys(a.state.selectedElementIds).filter((k) => a.state.selectedElementIds[k]) };
  const toasts = [];
  const writes = [];
  const forms = [];
  const openForm = (spec) => { forms.push(spec); spec.onSubmit?.(typeof formAnswer === "function" ? formAnswer(spec) : formAnswer ?? null); spec.onClose?.(); return {}; };
  const live = { settings };
  const env = createPackEnv({
    doc, native, guard: { guardedWrite: (a, o) => { writes.push(o); return true; } }, toaster: { show: (m) => toasts.push(m) },
    measure: (t, s) => t.length * s, openList: () => null, getSettings: () => live.settings, openForm,
  });
  return { env, doc, win, app, listeners, timers, updates, tools, toasts, writes, forms, live, ed, setEditor: (v) => { editorOpen = v; } };
}

const ev = (type, target, extra = {}) => ({
  type, target, button: 0, clientX: 50, clientY: 50, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
  defaultPrevented: false, stopped: false,
  preventDefault() { this.defaultPrevented = true; },
  stopPropagation() { this.stopped = true; },
  ...extra,
});
const fire = (s, type, e) => { for (const l of [...s.listeners]) if (l.type === type) l.fn(e); return e; };
const selectedOf = (updates) => Object.keys(updates.at(-1).appState.selectedElementIds).sort();

test("pack exports id, group, commands and setup; labels are unique and plain", () => {
  assert.equal(gestures.id, "gestures");
  assert.equal(gestures.group, "Select and view");
  const s = setup();
  const rows = gestures.commands(s.env);
  assert.deepEqual(rows.map((r) => r.id), ["lasso", "lasso-repeat", "lasso-mode", "wheel-zoom", "find", "wrap-selection", "toggle-wrapping", "wheel-step", "gesture-keys"]);
  assert.deepEqual(rows.map((r) => r.label), [
    "Lasso select", "Lasso select (repeat)", "Lasso mode…", "Wheel zooms", "Find on canvas",
    "Wrap or unwrap selection", "Toggle text wrapping", "Wheel zoom step…", "Gesture keys…",
  ]);
  for (const id of ["find", "wrap-selection", "toggle-wrapping", "wheel-step", "gesture-keys"]) {
    const r = rows.find((x) => x.id === id);
    assert.ok(r.when !== undefined, id);
    assert.ok(r.hint && r.hint.length <= 60, id);
  }
  assert.deepEqual(rows.filter((r) => r.hotkey).map((r) => [r.id, r.hotkey]), [["find", "Cmd/Ctrl+F"], ["wrap-selection", "W"], ["toggle-wrapping", "Alt+W"]]);
});

test("setup installs four capture listeners and cleanup removes every one", () => {
  const s = setup();
  const cleanup = gestures.setup(s.env);
  assert.deepEqual(s.listeners.map((l) => l.type).sort(), ["keydown", "pointerdown", "pointerup", "wheel"]);
  assert.ok(s.listeners.every((l) => l.opts.capture === true));
  cleanup();
  assert.equal(s.listeners.length, 0);
});

test("with no editor open every handler does nothing and consumes nothing", () => {
  const s = setup({ editor: false, tool: "freedraw" });
  gestures.setup(s.env);
  const down = fire(s, "pointerdown", ev("pointerdown", canvas, { altKey: true }));
  const up = fire(s, "pointerup", ev("pointerup", canvas, { altKey: true }));
  const k = fire(s, "keydown", ev("keydown", other, { key: "p" }));
  for (const e of [down, up, k]) assert.equal(e.defaultPrevented || e.stopped, false);
  assert.equal(s.timers.length, 0);
  assert.deepEqual(s.tools, []);
});

test("Alt-click selects the element below the selected one and wraps", () => {
  const els = [rect("a", 0, 0, 100, 100), rect("b", 0, 0, 100, 100), rect("c", 0, 0, 100, 100)];
  const s = setup({ elements: els, selection: ["c"] });
  gestures.setup(s.env);
  const click = () => {
    fire(s, "pointerdown", ev("pointerdown", canvas, { altKey: true }));
    fire(s, "pointerup", ev("pointerup", canvas, { altKey: true, clientX: 52 }));
    assert.equal(s.timers.length >= 1, true);
    s.timers.splice(0).forEach((fn) => fn?.());
  };
  click();
  assert.deepEqual(selectedOf(s.updates), ["b"]);
  s.app.state.selectedElementIds = { b: true };
  click();
  assert.deepEqual(selectedOf(s.updates), ["a"]);
  s.app.state.selectedElementIds = { a: true };
  click();
  assert.deepEqual(selectedOf(s.updates), ["c"]);
  assert.equal(s.writes.length, 0);
});

test("Alt-click: scene coordinates follow scroll and zoom", () => {
  const els = [rect("far", 400, 400, 50, 50), rect("near", 400, 400, 50, 50)];
  const s = setup({ elements: els, selection: ["near"], state: { zoom: { value: 2 }, scrollX: -100, scrollY: -100 } });
  gestures.setup(s.env);
  fire(s, "pointerdown", ev("pointerdown", canvas, { altKey: true, clientX: 650, clientY: 650 }));
  fire(s, "pointerup", ev("pointerup", canvas, { altKey: true, clientX: 650, clientY: 650 }));
  s.timers.splice(0).forEach((fn) => fn?.());
  assert.deepEqual(selectedOf(s.updates), ["far"]);
});

test("Alt-click ignored: no Alt, moved 4 px or more, right button, other tool, off the canvas, nothing to cycle", () => {
  const els = [rect("a", 0, 0, 100, 100), rect("b", 0, 0, 100, 100)];
  const run = (down, up, tool = "selection", elements = els) => {
    const s = setup({ elements, selection: ["b"], tool });
    gestures.setup(s.env);
    fire(s, "pointerdown", down);
    fire(s, "pointerup", up);
    s.timers.splice(0).forEach((fn) => fn?.());
    return s.updates.length;
  };
  assert.equal(run(ev("pointerdown", canvas), ev("pointerup", canvas)), 0);
  assert.equal(run(ev("pointerdown", canvas, { altKey: true }), ev("pointerup", canvas, { altKey: true, clientX: 60 })), 0);
  assert.equal(run(ev("pointerdown", canvas, { altKey: true }), ev("pointerup", canvas, { altKey: true, button: 2 })), 0);
  assert.equal(run(ev("pointerdown", canvas, { altKey: true }), ev("pointerup", canvas, { altKey: true }), "rectangle"), 0);
  assert.equal(run(ev("pointerdown", other, { altKey: true }), ev("pointerup", other, { altKey: true })), 0);
  assert.equal(run(ev("pointerdown", canvas, { altKey: true }), ev("pointerup", canvas, { altKey: true }), "selection", [rect("a", 0, 0, 100, 100)]), 0);
  assert.equal(run(ev("pointerdown", canvas, { altKey: true }), ev("pointerup", canvas, { altKey: true }), "selection", [rect("a", 500, 500, 10, 10), rect("b", 600, 600, 10, 10)]), 0);
});

test("cleanup cancels a pending Alt-click timer", () => {
  const els = [rect("a", 0, 0, 100, 100), rect("b", 0, 0, 100, 100)];
  const s = setup({ elements: els, selection: ["b"] });
  const cleanup = gestures.setup(s.env);
  fire(s, "pointerdown", ev("pointerdown", canvas, { altKey: true }));
  fire(s, "pointerup", ev("pointerup", canvas, { altKey: true }));
  cleanup();
  s.timers.splice(0).forEach((fn) => fn?.());
  assert.equal(s.updates.length, 0);
});

test("P switches freedraw to selection and consumes the event; held repeats are swallowed", () => {
  const s = setup({ tool: "freedraw" });
  gestures.setup(s.env);
  const first = fire(s, "keydown", ev("keydown", other, { key: "p" }));
  assert.deepEqual(s.tools, [{ type: "selection" }]);
  assert.equal(first.defaultPrevented, true);
  assert.equal(first.stopped, true);
  const held = fire(s, "keydown", ev("keydown", other, { key: "p", repeat: true }));
  assert.equal(held.defaultPrevented, true);
  assert.equal(s.tools.length, 1);
  const fresh = fire(s, "keydown", ev("keydown", other, { key: "p" }));
  assert.equal(fresh.defaultPrevented, false);
});

test("P does nothing in other tools, with modifiers, for other keys, or with a text field focused", () => {
  const rectTool = setup({ tool: "rectangle" });
  gestures.setup(rectTool.env);
  const e1 = fire(rectTool, "keydown", ev("keydown", other, { key: "p" }));
  assert.equal(e1.defaultPrevented, false);
  assert.deepEqual(rectTool.tools, []);

  const s = setup({ tool: "freedraw" });
  gestures.setup(s.env);
  for (const extra of [{ key: "p", metaKey: true }, { key: "p", ctrlKey: true }, { key: "p", altKey: true }, { key: "p", shiftKey: true }, { key: "P" }, { key: "o" }]) {
    assert.equal(fire(s, "keydown", ev("keydown", other, extra)).defaultPrevented, false);
  }
  assert.equal(fire(s, "keydown", ev("keydown", { tagName: "TEXTAREA" }, { key: "p" })).defaultPrevented, false);
  assert.equal(fire(s, "keydown", ev("keydown", { tagName: "DIV", isContentEditable: true }, { key: "p" })).defaultPrevented, false);
  s.doc.activeElement = { tagName: "INPUT" };
  assert.equal(fire(s, "keydown", ev("keydown", other, { key: "p" })).defaultPrevented, false);
  assert.deepEqual(s.tools, []);
});

test("Wheel zooms toggles a wheel listener that exists only while on; cleanup removes it", () => {
  const s = setup();
  const cleanup = gestures.setup(s.env);
  const row = gestures.commands(s.env).find((r) => r.id === "wheel-zoom");
  row.run();
  assert.deepEqual(s.toasts.at(-1), "Wheel zooms: on");
  const wheel = s.listeners.filter((l) => l.type === "wheel");
  assert.equal(wheel.length, 2);
  assert.ok(wheel.every((l) => l.opts.passive === false));
  cleanup();
  assert.equal(s.listeners.length, 0);
  row.run();
  row.run();
  assert.equal(s.toasts.at(-1), "Wheel zooms: off");
  assert.equal(s.listeners.length, 0);
});

test("wheel zooms about the pointer and consumes the event; ctrl, shift, off-canvas and no editor are left alone", () => {
  const s = setup({ state: { zoom: { value: 1 }, scrollX: 10, scrollY: 20, offsetLeft: 0, offsetTop: 0 } });
  const cleanup = gestures.setup(s.env);
  gestures.commands(s.env).find((r) => r.id === "wheel-zoom").run();
  const e = fire(s, "wheel", ev("wheel", canvas, { deltaY: -100, clientX: 200, clientY: 100 }));
  assert.equal(e.defaultPrevented, true);
  assert.equal(e.stopped, true);
  const st = s.updates.at(-1);
  assert.equal(st.captureUpdate, "NEVER");
  const next = st.appState;
  assert.ok(Math.abs(next.zoom.value - 1.15) < 1e-9);
  assert.ok(Math.abs((200 / next.zoom.value - next.scrollX) - (200 - 10)) < 1e-9);
  assert.ok(Math.abs((100 / next.zoom.value - next.scrollY) - (100 - 20)) < 1e-9);
  const n = s.updates.length;
  for (const extra of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { deltaY: 0 }]) {
    const x = fire(s, "wheel", ev("wheel", canvas, { deltaY: -100, ...extra }));
    assert.equal(x.defaultPrevented, false);
  }
  assert.equal(fire(s, "wheel", ev("wheel", other, { deltaY: -100 })).defaultPrevented, false);
  assert.equal(s.updates.length, n);
  cleanup();
});

test("wheel does nothing when no drawing is open", () => {
  const s = setup({ editor: false });
  const cleanup = gestures.setup(s.env);
  gestures.commands(s.env).find((r) => r.id === "wheel-zoom").run();
  const e = fire(s, "wheel", ev("wheel", canvas, { deltaY: -100 }));
  assert.equal(e.defaultPrevented, false);
  assert.equal(s.updates.length, 0);
  cleanup();
});

const p = (type, x, y, extra = {}) => Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, button: 0, pointerId: 1, ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const drawAround = (overlay, x0, y0, x1, y1, extra = {}) => {
  overlay.dispatchEvent(p("pointerdown", x0, y0));
  for (const [x, y] of [[x1, y0], [x1, y1], [x0, y1]]) overlay.dispatchEvent(p("pointermove", x, y));
  overlay.dispatchEvent(p("pointerup", x0, y1 - 5, extra));
};
const lassoEls = () => [rect("in", 20, 20, 30, 30), rect("cross", 90, 20, 40, 30), rect("out", 400, 400, 10, 10)];
const row = (s, id) => gestures.commands(s.env).find((r) => r.id === id);

test("Lasso select without an editor toasts and opens nothing", async () => {
  const s = setup({ editor: false });
  await row(s, "lasso").run();
  assert.equal(s.doc.body.children.length, 0);
  assert.deepEqual(s.toasts, ["Open a drawing full-screen first"]);
});

test("Lasso select (touching): picks what the path touches, one write-free selection, overlay removed", async () => {
  const s = setup({ elements: lassoEls() });
  const done = row(s, "lasso").run();
  const overlay = s.doc.body.children[0];
  drawAround(overlay, 0, 0, 100, 100);
  await done;
  assert.deepEqual(selectedOf(s.updates), ["cross", "in"]);
  assert.equal(s.updates.at(-1).captureUpdate, "NEVER");
  assert.equal(overlay.removed, true);
  assert.equal(s.writes.length, 0);
});

test("Lasso mode picks Fully inside; scripted pick stores the choice", async () => {
  const s = setup({ elements: lassoEls() });
  await s.env.runScripted(() => row(s, "lasso-mode").run(), ["contain"]);
  assert.equal(s.toasts.at(-1), "Lasso picks what is fully inside");
  const done = row(s, "lasso").run();
  drawAround(s.doc.body.children[0], 0, 0, 100, 100);
  await done;
  assert.deepEqual(selectedOf(s.updates), ["in"]);
  await s.env.runScripted(() => row(s, "lasso-mode").run(), ["overlap"]);
  assert.equal(s.toasts.at(-1), "Lasso picks what it touches");
});

test("Lasso mode cancelled leaves the mode and says nothing", async () => {
  const s = setup();
  await s.env.runScripted(() => row(s, "lasso-mode").run(), [null]);
  assert.deepEqual(s.toasts, []);
});

test("Shift at release adds to the current selection", async () => {
  const s = setup({ elements: lassoEls(), selection: ["out"] });
  const done = row(s, "lasso").run();
  drawAround(s.doc.body.children[0], 0, 0, 100, 100, { shiftKey: true });
  await done;
  assert.deepEqual(selectedOf(s.updates), ["cross", "in", "out"]);
});

test("a lasso that catches nothing toasts and keeps the selection; Escape cancels with no change", async () => {
  const s = setup({ elements: lassoEls() });
  let done = row(s, "lasso").run();
  drawAround(s.doc.body.children[0], 600, 0, 700, 100);
  await done;
  assert.equal(s.toasts.at(-1), "Nothing in the lasso");
  assert.equal(s.updates.length, 0);
  done = row(s, "lasso").run();
  s.doc.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }));
  await done;
  assert.equal(s.updates.length, 0);
  assert.ok(s.doc.body.children.every((c) => c.removed));
});

test("Lasso select (repeat) keeps going until Escape", async () => {
  const s = setup({ elements: lassoEls() });
  const done = row(s, "lasso-repeat").run();
  drawAround(s.doc.body.children[0], 0, 0, 100, 100);
  await tick();
  assert.equal(s.doc.body.children.length, 2);
  assert.deepEqual(selectedOf(s.updates), ["cross", "in"]);
  drawAround(s.doc.body.children[1], 380, 380, 430, 430);
  await tick();
  assert.deepEqual(selectedOf(s.updates), ["out"]);
  assert.equal(s.doc.body.children.length, 3);
  s.doc.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape" }));
  await done;
  assert.ok(s.doc.body.children.every((c) => c.removed));
});

test("starting a second lasso cancels the first; cleanup cancels an active one", async () => {
  const s = setup({ elements: lassoEls() });
  const cleanup = gestures.setup(s.env);
  const first = row(s, "lasso").run();
  const second = row(s, "lasso").run();
  await first;
  assert.equal(s.doc.body.children[0].removed, true);
  assert.equal(s.doc.body.children[1].removed, undefined);
  cleanup();
  await second;
  assert.equal(s.doc.body.children[1].removed, true);
});

test("a click with no drag selects nothing", async () => {
  const s = setup({ elements: lassoEls() });
  const done = row(s, "lasso").run();
  const overlay = s.doc.body.children[0];
  overlay.dispatchEvent(p("pointerdown", 30, 30));
  overlay.dispatchEvent(p("pointerup", 30, 30));
  await done;
  assert.equal(s.updates.length, 0);
});

test("Alt-click walks down from what was selected before the click, even when the editor reselects the top", () => {
  const els = [rect("a", 0, 0, 100, 100), rect("b", 0, 0, 100, 100), rect("c", 0, 0, 100, 100)];
  const s = setup({ elements: els, selection: ["b"] });
  gestures.setup(s.env);
  fire(s, "pointerdown", ev("pointerdown", canvas, { altKey: true }));
  s.app.state.selectedElementIds = { c: true }; // the editor's own click handling picks the top element
  fire(s, "pointerup", ev("pointerup", canvas, { altKey: true }));
  s.timers.splice(0).forEach((fn) => fn?.());
  assert.deepEqual(selectedOf(s.updates), ["a"]);
});

const line = (id, extra = {}) => ({ ...baseElement(id, "line", 0, 0, 50, 50), points: [[0, 0], [50, 50]], ...extra });
function keys({ elements = [], selection = [], state = {}, ...rest } = {}) {
  const s = setup({ elements, selection, state, ...rest });
  const calls = [];
  s.app.actionManager = { actions: { toggleLinearEditor: { name: "toggleLinearEditor" }, searchMenu: { name: "searchMenu" } }, executeAction: (a, src) => calls.push([a.name, src]) };
  s.ed.el.contains = (t) => t === inside;
  s.calls = calls;
  gestures.setup(s.env);
  return s;
}
const inside = { tagName: "DIV", matches: () => false };

test("Escape clears the selection and consumes nothing", () => {
  const s = keys({ elements: [rect("a", 0, 0, 10, 10)], selection: ["a"] });
  const e = fire(s, "keydown", ev("keydown", inside, { key: "Escape" }));
  assert.deepEqual(s.updates.at(-1).appState, { selectedElementIds: {}, selectedGroupIds: {} });
  assert.equal(e.defaultPrevented || e.stopped, false);
  const b = keys({ elements: [rect("a", 0, 0, 10, 10)], selection: ["a"] });
  fire(b, "keydown", ev("keydown", b.doc.body, { key: "Escape" }));
  assert.equal(b.updates.length, 1);
});

test("Escape is ignored when a guard applies", () => {
  const cases = [
    ["text editing", { state: { editingTextElement: { id: "t" } } }, inside],
    ["point editing", { state: { editingLinearElement: {} } }, inside],
    ["other tool", { tool: "rectangle" }, inside],
    ["empty selection", { selection: [] }, inside],
    ["dialog open", { state: { openDialog: { name: "x" } } }, inside],
    ["menu open", { state: { openMenu: "canvas" } }, inside],
    ["popup open", { state: { openPopup: "x" } }, inside],
    ["context menu", { state: { contextMenu: {} } }, inside],
    ["target outside", {}, { tagName: "DIV", matches: () => false, other: true }],
    ["no editor", { editor: false }, inside],
  ];
  for (const [name, opts, target] of cases) {
    const s = keys({ elements: [rect("a", 0, 0, 10, 10)], selection: ["a"], ...opts });
    fire(s, "keydown", ev("keydown", target, { key: "Escape" }));
    assert.equal(s.updates.length, 0, name);
  }
  const s = keys({ elements: [rect("a", 0, 0, 10, 10)], selection: ["a"] });
  s.doc.querySelector = () => ({});
  fire(s, "keydown", ev("keydown", inside, { key: "Escape" }));
  assert.equal(s.updates.length, 0, "overlay open");
});

test("Enter on one selected line opens point editing and prevents the default", () => {
  const s = keys({ elements: [line("l")], selection: ["l"] });
  const e = fire(s, "keydown", ev("keydown", inside, { key: "Enter" }));
  assert.deepEqual(s.calls, [["toggleLinearEditor", "api"]]);
  assert.equal(e.defaultPrevented, true);
});

test("Enter is ignored for other selections, modifiers and guards", () => {
  const two = keys({ elements: [line("l"), line("m")], selection: ["l", "m"] });
  const rc = keys({ elements: [rect("r", 0, 0, 10, 10)], selection: ["r"] });
  const none = keys({ elements: [line("l")], selection: [] });
  const elbow = keys({ elements: [line("l", { type: "arrow", elbowed: true })], selection: ["l"] });
  const arrow = keys({ elements: [line("l", { type: "arrow" })], selection: ["l"] });
  const locked = keys({ elements: [line("l", { locked: true })], selection: ["l"] });
  const mod = keys({ elements: [line("l")], selection: ["l"] });
  const text = keys({ elements: [line("l")], selection: ["l"], state: { editingTextElement: {} } });
  const tool = keys({ elements: [line("l")], selection: ["l"], tool: "line" });
  const outside = keys({ elements: [line("l")], selection: ["l"] });
  const overlay = keys({ elements: [line("l")], selection: ["l"] });
  overlay.doc.querySelector = () => ({});
  const pe = keys({ elements: [line("l")], selection: ["l"], state: { editingLinearElement: {} } });
  const cases = [[two, inside], [rc, inside], [none, inside], [elbow, inside], [arrow, inside], [locked, inside], [text, inside], [tool, inside], [outside, other], [overlay, inside], [pe, inside]];
  for (const [s, target] of cases) {
    const e = fire(s, "keydown", ev("keydown", target, { key: "Enter" }));
    assert.deepEqual(s.calls, []);
    assert.equal(e.defaultPrevented, false);
  }
  for (const m of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) {
    const e = fire(mod, "keydown", ev("keydown", inside, { key: "Enter", [m]: true }));
    assert.equal(e.defaultPrevented, false);
  }
  assert.deepEqual(mod.calls, []);
});

test("Find on canvas runs the native search action, or says it is not available", () => {
  const s = keys();
  gestures.commands(s.env).find((r) => r.id === "find").run();
  assert.deepEqual(s.calls, [["searchMenu", "api"]]);
  const n = keys();
  n.app.actionManager = { actions: {}, executeAction: () => {} };
  gestures.commands(n.env).find((r) => r.id === "find").run();
  assert.deepEqual(n.toasts, ["Not available here"]);
  const none = keys({ editor: false });
  gestures.commands(none.env).find((r) => r.id === "find").run();
  assert.deepEqual(none.calls, []);
});

test("Find on canvas opens the tag and note search when the drawing has tags, and the native search when it has none", () => {
  const tagged = { ...baseElement("t", "rectangle", 0, 0, 10, 10), customData: { plexus: { tags: ["pump"] } } };
  const s = keys({ elements: [tagged] });
  s.env.doc.createElement = (t) => new El(t);
  gestures.commands(s.env).find((r) => r.id === "find").run();
  assert.deepEqual(s.calls, []);
  const plain = keys({ elements: [rect("p", 0, 0, 10, 10)] });
  gestures.commands(plain.env).find((r) => r.id === "find").run();
  assert.deepEqual(plain.calls, [["searchMenu", "api"]]);
});

const present = (...classes) => (sel) => (sel.split(",").map((x) => x.trim()).some((x) => classes.includes(x)) ? {} : null);

test("a scripted lasso mounts no overlay and says it needs the pointer", async () => {
  for (const id of ["lasso", "lasso-repeat"]) {
    const s = setup({ elements: lassoEls() });
    await s.env.runScripted(() => row(s, id).run(), []);
    assert.equal(s.doc.body.children.length, 0, id);
    assert.equal(s.toasts.at(-1), "Lasso needs the pointer", id);
  }
});

test("an active lasso is cancelled by the next key event once the drawing is closed", async () => {
  const s = setup({ elements: lassoEls() });
  const stop = gestures.setup(s.env);
  const done = row(s, "lasso").run();
  const overlay = s.doc.body.children[0];
  s.setEditor(false);
  fire(s, "keydown", ev("keydown", s.doc.body, { key: "a" }));
  await done;
  assert.equal(overlay.removed, true);
  stop();
});

test("Escape leaves the selection alone while the focus veil or a Plexus dialog is open", () => {
  for (const sel of [".plexus-focus-veil", '.plexus-portal[role="dialog"]']) {
    const s = keys({ elements: [rect("a", 0, 0, 10, 10)], selection: ["a"] });
    s.doc.querySelector = present(sel);
    fire(s, "keydown", ev("keydown", inside, { key: "Escape" }));
    assert.equal(s.updates.length, 0, sel);
  }
});

test("Enter on a button or link inside the editor is not swallowed", () => {
  const s = keys({ elements: [line("l")], selection: ["l"] });
  const button = { tagName: "BUTTON", matches: () => false, closest: (sel) => (/button/.test(sel) ? button : null) };
  s.ed.el.contains = (t) => t === button;
  const e = fire(s, "keydown", ev("keydown", button, { key: "Enter" }));
  assert.deepEqual(s.calls, []);
  assert.equal(e.defaultPrevented, false);
});
