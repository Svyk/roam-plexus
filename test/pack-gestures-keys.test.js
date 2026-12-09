import assert from "node:assert/strict";
import test from "node:test";

import { createPackEnv } from "../src/packs/env.js";
import { baseElement } from "../src/model/embeds.js";
import { newElement } from "../src/model/elements.js";
import * as gestures from "../src/packs/gestures.js";

const inside = { tagName: "DIV", matches: () => false };
const canvas = { matches: (sel) => sel.includes("canvas"), tagName: "CANVAS" };
const field = { tagName: "INPUT", matches: () => false };

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
let n = 0;
const text = (id, str, x = 0, y = 0, extra = {}) => ({
  ...newElement("text", { text: str, originalText: str, x, y, width: str.length * 12, height: 25, ...extra }, { newId: () => `t${++n}` }), id,
});

function harness({ elements = [], selection = [], state = {}, settings = {}, editor = true, formAnswer, actions = true, tool = "selection" } = {}) {
  const listeners = [];
  const doc = new EventTarget();
  const add = doc.addEventListener.bind(doc);
  const rem = doc.removeEventListener.bind(doc);
  doc.addEventListener = (type, fn, opts) => { listeners.push({ type, fn, opts }); add(type, fn, opts); };
  doc.removeEventListener = (type, fn, opts) => { const i = listeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) listeners.splice(i, 1); rem(type, fn, opts); };
  doc.body = { tagName: "BODY" };
  doc.defaultView = new EventTarget();
  doc.activeElement = null;
  const updates = [];
  const calls = [];
  const app = {
    state: { activeTool: { type: tool }, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, selectedElementIds: Object.fromEntries(selection.map((i) => [i, true])), ...state },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene: (u) => updates.push(u),
    actionManager: actions ? { actions: { searchMenu: { name: "searchMenu" } }, executeAction: (a, src) => calls.push([a.name, src]) } : undefined,
  };
  app.getAppState = () => app.state;
  const ed = { app, el: { contains: (t) => t === inside || t === field, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) }, drawingUid: "uid000001" };
  let open = editor;
  const native = { activeEditor: () => (open ? ed : null), selectedElementIds: (a) => Object.keys(a.state.selectedElementIds).filter((k) => a.state.selectedElementIds[k]) };
  const toasts = [];
  const writes = [];
  const forms = [];
  const live = { settings };
  const env = createPackEnv({
    doc, native, guard: { guardedWrite: (a, o) => { writes.push(o); return true; } }, toaster: { show: (m) => toasts.push(m) },
    measure: (t, s) => t.length * s * 0.6, openList: () => null, getSettings: () => live.settings,
    openForm: (spec) => { forms.push(spec); spec.onSubmit?.(typeof formAnswer === "function" ? formAnswer(spec) : formAnswer ?? null); spec.onClose?.(); return {}; },
  });
  const cleanup = gestures.setup(env);
  const row = (id) => gestures.commands(env).find((r) => r.id === id);
  const result = (w) => w.next(elements);
  return { env, doc, listeners, updates, calls, toasts, writes, forms, app, live, cleanup, row, result, close: () => { open = false; } };
}

const ev = (type, target, extra = {}) => ({
  type, target, button: 0, clientX: 50, clientY: 50, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, repeat: false,
  defaultPrevented: false, stopped: false, immediate: false,
  preventDefault() { this.defaultPrevented = true; },
  stopPropagation() { this.stopped = true; },
  stopImmediatePropagation() { this.immediate = true; this.stopped = true; },
  ...extra,
});
const fire = (s, type, e) => { for (const l of [...s.listeners]) if (l.type === type) l.fn(e); return e; };
const key = (s, k, extra = {}, target = inside) => fire(s, "keydown", ev("keydown", target, { key: k, code: `Key${k.toUpperCase()}`, ...extra }));

// ---- Cmd/Ctrl+F ----

test("Cmd+F and Ctrl+F open the canvas search when focus is on the canvas, and consume the event", () => {
  for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
    const s = harness();
    const e = key(s, "f", mod);
    assert.deepEqual(s.calls, [["searchMenu", "api"]]);
    assert.equal(e.defaultPrevented, true);
    assert.equal(e.stopped, true);
    s.cleanup();
  }
  const b = harness();
  key(b, "F", { metaKey: true }, b.doc.body);
  assert.equal(b.calls.length, 1);
});

test("Cmd+F is left to the page: no drawing, outside the editor, typing in a field or text, a dialog, other modifiers, switch off", () => {
  const cases = [
    [{ editor: false }, { metaKey: true }, inside],
    [{}, { metaKey: true }, { tagName: "DIV", matches: () => false }],
    [{}, { metaKey: true }, field],
    [{ state: { editingTextElement: {} } }, { metaKey: true }, inside],
    [{ state: { openDialog: { name: "x" } } }, { metaKey: true }, inside],
    [{}, {}, inside],
    [{}, { metaKey: true, shiftKey: true }, inside],
    [{}, { metaKey: true, altKey: true }, inside],
    [{ settings: { canvasFind: false } }, { metaKey: true }, inside],
    [{ settings: { canvasFind: "false" } }, { metaKey: true }, inside],
    [{ settings: { gestureKeys: '{"find":false}' } }, { metaKey: true }, inside],
    [{ actions: false }, { metaKey: true }, inside],
  ];
  for (const [opts, mods, target] of cases) {
    const s = harness(opts);
    const e = key(s, "f", mods, target);
    assert.equal(e.defaultPrevented || e.stopped, false, JSON.stringify([opts, mods]));
    assert.deepEqual(s.calls, []);
    s.cleanup();
  }
});

test("Find on canvas row carries its key text and a when and hint", () => {
  const s = harness();
  const r = s.row("find");
  assert.equal(r.hotkey, "Cmd/Ctrl+F");
  assert.equal(r.when, "any");
  r.run();
  assert.deepEqual(s.calls, [["searchMenu", "api"]]);
});

// ---- W ----

test("W boxes a free text: one write, the new box selected", () => {
  const t = text("t", "hello", 10, 10);
  const s = harness({ elements: [t], selection: ["t"] });
  const e = key(s, "w");
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].label, "Wrap in boxes");
  const next = s.writes[0].next([t]);
  assert.equal(next.filter((x) => x.type === "rectangle").length, 1);
  assert.equal(next.find((x) => x.id === "t").containerId, next.find((x) => x.type === "rectangle").id);
  assert.deepEqual(Object.keys(s.writes[0].appState.selectedElementIds), [next.find((x) => x.type === "rectangle").id]);
});

test("W on a labelled box releases the text; W on two shapes frames them; W on a frame releases it", () => {
  const c0 = rect("c", 0, 0, 100, 50);
  const t = text("t", "hi", 10, 10, { containerId: "c" });
  const c = { ...c0, boundElements: [{ id: "t", type: "text" }] };
  const un = harness({ elements: [c, t], selection: ["c"] });
  key(un, "w");
  assert.equal(un.writes[0].label, "Unwrap boxes");
  assert.equal(un.writes[0].next([c, t]).find((x) => x.id === "c").isDeleted, true);

  const a = rect("a", 0, 0, 10, 10);
  const b = rect("b", 100, 0, 10, 10);
  const fr = harness({ elements: [a, b], selection: ["a", "b"] });
  key(fr, "w");
  assert.equal(fr.writes[0].label, "Wrap in a frame");
  const framed = fr.writes[0].next([a, b]);
  const frame = framed.find((x) => x.type === "frame");
  assert.ok(frame);
  assert.deepEqual(framed.filter((x) => x.frameId === frame.id).map((x) => x.id).sort(), ["a", "b"]);

  const f = { ...baseElement("f", "frame", 0, 0, 200, 100), name: null };
  const ia = rect("ia", 10, 10, 10, 10, { frameId: "f" });
  const rel = harness({ elements: [ia, f], selection: ["f"] });
  key(rel, "w");
  assert.equal(rel.writes[0].label, "Release frame");
  assert.equal(rel.writes[0].next([ia, f]).find((x) => x.id === "ia").frameId, null);
});

test("W with one shape selected says what to select and writes nothing", () => {
  const a = rect("a", 0, 0, 10, 10);
  const s = harness({ elements: [a], selection: ["a"] });
  key(s, "w");
  assert.equal(s.writes.length, 0);
  assert.deepEqual(s.toasts, ["Select a text, a labelled box or two shapes"]);
});

test("W is ignored: nothing selected, modifiers, repeat, typing, other tool, view mode, text editing, switch off, no drawing", () => {
  const t = text("t", "hello");
  const cases = [
    [{ selection: [] }, {}, inside],
    [{ selection: ["t"] }, { ctrlKey: true }, inside],
    [{ selection: ["t"] }, { metaKey: true }, inside],
    [{ selection: ["t"] }, { shiftKey: true }, inside],
    [{ selection: ["t"] }, { repeat: true }, inside],
    [{ selection: ["t"] }, {}, field],
    [{ selection: ["t"], tool: "freedraw" }, {}, inside],
    [{ selection: ["t"], state: { viewModeEnabled: true } }, {}, inside],
    [{ selection: ["t"], state: { editingTextElement: {} } }, {}, inside],
    [{ selection: ["t"], settings: { gestureKeys: { wrap: false } } }, {}, inside],
    [{ selection: ["t"], editor: false }, {}, inside],
  ];
  for (const [opts, mods, target] of cases) {
    const s = harness({ elements: [t], ...opts });
    const e = key(s, "w", mods, target);
    assert.equal(e.defaultPrevented || e.stopped, false, JSON.stringify([opts, mods]));
    assert.equal(s.writes.length, 0);
    s.cleanup();
  }
});

test("W row: no editor opens nothing; nothing selected toasts; a run writes once", () => {
  const none = harness({ editor: false });
  none.row("wrap-selection").run();
  assert.equal(none.writes.length, 0);
  assert.deepEqual(none.toasts, ["Open a drawing full-screen first"]);
  const empty = harness();
  empty.row("wrap-selection").run();
  assert.equal(empty.writes.length, 0);
  assert.deepEqual(empty.toasts, ["Select something to wrap"]);
  const t = text("t", "hello");
  const ok = harness({ elements: [t], selection: ["t"] });
  ok.row("wrap-selection").run();
  assert.equal(ok.writes.length, 1);
  assert.equal(ok.row("wrap-selection").hotkey, "W");
  assert.deepEqual(ok.row("wrap-selection").when, { min: 1 });
});

// ---- Alt+W ----

test("Alt+W turns auto-sized texts into fixed-width ones, and back, one write each", () => {
  const t = text("t", "hello world", 0, 0);
  const s = harness({ elements: [t], selection: ["t"] });
  const e = key(s, "∑", { altKey: true, code: "KeyW" });
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.writes.length, 1);
  const fixed = s.writes[0].next([t]).find((x) => x.id === "t");
  assert.equal(fixed.autoResize, false);
  assert.equal(fixed.width, t.width);
  const s2 = harness({ elements: [fixed], selection: ["t"] });
  key(s2, "w", { altKey: true, code: "KeyW" });
  assert.equal(s2.writes[0].next([fixed]).find((x) => x.id === "t").autoResize, true);
});

test("Alt+W without a text selected toasts; with other modifiers or switched off it is left alone", () => {
  const a = rect("a", 0, 0, 10, 10);
  const s = harness({ elements: [a], selection: ["a"] });
  key(s, "w", { altKey: true, code: "KeyW" });
  assert.deepEqual(s.toasts, ["Select a text first"]);
  assert.equal(s.writes.length, 0);
  const t = text("t", "hello");
  for (const [mods, settings] of [[{ altKey: true, ctrlKey: true }, {}], [{ altKey: true, shiftKey: true }, {}], [{ altKey: true }, { gestureKeys: '{"autoresize":false}' }]]) {
    const o = harness({ elements: [t], selection: ["t"], settings });
    const e = key(o, "w", { code: "KeyW", ...mods });
    assert.equal(e.defaultPrevented, false);
    assert.equal(o.writes.length, 0);
  }
});

test("Toggle text wrapping row: when needs a text; a run writes once", () => {
  const t = text("t", "hello world");
  const s = harness({ elements: [t], selection: ["t"] });
  const r = s.row("toggle-wrapping");
  assert.deepEqual(r.when, { min: 1, types: ["text"] });
  assert.equal(r.hotkey, "Alt+W");
  r.run();
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].label, "Wrap text");
});

// ---- wheel step ----

test("wheel step: without a step the native zoom is untouched", () => {
  const s = harness();
  const e = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -100 }));
  assert.equal(e.defaultPrevented || e.stopped, false);
  assert.equal(s.updates.length, 0);
});

test("wheel step: a setting of 20 percent zooms 20 percent per notch and consumes the event", () => {
  const s = harness({ settings: { zoomStep: "20" } });
  const e = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -100, clientX: 100, clientY: 60 }));
  assert.equal(e.defaultPrevented, true);
  assert.equal(e.immediate, true);
  const st = s.updates.at(-1);
  assert.equal(st.captureUpdate, "NEVER");
  assert.ok(Math.abs(st.appState.zoom.value - 1.2) < 1e-9);
  assert.ok(Math.abs(100 / st.appState.zoom.value - st.appState.scrollX - 100) < 1e-9);
  assert.ok(Number.isFinite(st.appState.scrollY));
});

test("wheel step: reversed wheel and limits from settings are respected; another handler that took the event wins", () => {
  const rev = harness({ settings: { zoomStep: "20", wheelInvert: true } });
  fire(rev, "wheel", ev("wheel", canvas, { metaKey: true, deltaY: -100 }));
  assert.ok(Math.abs(rev.updates.at(-1).appState.zoom.value - 0.8) < 1e-9);
  const cap = harness({ settings: { zoomStep: "30", zoomMax: "110" } });
  fire(cap, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -100 }));
  assert.ok(Math.abs(cap.updates.at(-1).appState.zoom.value - 1.1) < 1e-9);
  const taken = harness({ settings: { zoomStep: "20" } });
  fire(taken, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -100, defaultPrevented: true }));
  assert.equal(taken.updates.length, 0);
});

test("wheel step: ignored without Ctrl or Cmd, off the canvas, with no drawing, at the usual step, or with a bad setting", () => {
  const cases = [
    [{ zoomStep: "20" }, canvas, {}, true],
    [{ zoomStep: "20" }, { matches: () => false }, { ctrlKey: true }, true],
    [{ zoomStep: "20" }, canvas, { ctrlKey: true }, false],
    [{ zoomStep: "10" }, canvas, { ctrlKey: true }, true],
    [{ zoomStep: "99" }, canvas, { ctrlKey: true }, true],
    [{ zoomStep: "abc" }, canvas, { ctrlKey: true }, true],
  ];
  for (const [settings, target, mods, open] of cases) {
    const s = harness({ settings, editor: open });
    const e = fire(s, "wheel", ev("wheel", target, { deltaY: -100, ...mods }));
    assert.equal(e.defaultPrevented || e.stopped, false, JSON.stringify([settings, mods, open]));
    assert.equal(s.updates.length, 0);
    s.cleanup();
  }
});

test("Wheel zoom step row: one form, default is the usual step; the answer sticks for the session", async () => {
  const s = harness({ formAnswer: (spec) => ({ step: 25 + spec.fields.length - 1 }) });
  await s.row("wheel-step").run();
  assert.equal(s.forms[0].fields[0].value, 10);
  assert.equal(s.forms[0].fields[0].min, 5);
  assert.equal(s.forms[0].fields[0].max, 50);
  assert.deepEqual(s.toasts, ["Zoom step: 25%"]);
  const e = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -100 }));
  assert.equal(e.defaultPrevented, true);
  assert.ok(Math.abs(s.updates.at(-1).appState.zoom.value - 1.25) < 1e-9);
  await s.row("wheel-step").run();
  assert.equal(s.forms[1].fields[0].value, 25);
  s.cleanup();
});

test("Wheel zoom step row: cancel changes nothing; a bad number toasts; the setting wins and the toast says so", async () => {
  const cancelled = harness();
  await cancelled.row("wheel-step").run();
  assert.deepEqual(cancelled.toasts, []);
  const bad = harness({ formAnswer: () => ({ step: 3 }) });
  await bad.row("wheel-step").run();
  assert.deepEqual(bad.toasts, ["Zoom step is 5 to 50 percent"]);
  const held = harness({ settings: { zoomStep: "30" }, formAnswer: () => ({ step: 15 }) });
  await held.row("wheel-step").run();
  assert.equal(held.forms[0].fields[0].value, 30);
  assert.deepEqual(held.toasts, ["Zoom step stays 30% while the setting is set"]);
  const e = fire(held, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -100 }));
  assert.ok(Math.abs(held.updates.at(-1).appState.zoom.value - 1.3) < 1e-9);
  assert.equal(e.defaultPrevented, true);
});

test("scripted runs reach the step form with answers", async () => {
  const s = harness();
  const out = await s.env.runScripted(() => s.row("wheel-step").run(), [{ step: 40 }]);
  assert.equal(out, undefined);
  assert.deepEqual(s.toasts, ["Zoom step: 40%"]);
  s.cleanup();
  const t = harness();
  await t.env.runScripted(() => t.row("wheel-step").run(), [{}]);
  assert.deepEqual(t.toasts, ["Zoom step: 10%"]);
});

// ---- key switches ----

test("Gesture keys row: switches keys off for the session; the setting wins", async () => {
  const t = text("t", "hello");
  const s = harness({ elements: [t], selection: ["t"], formAnswer: () => ({ find: false, wrap: false, autoresize: true }) });
  await s.row("gesture-keys").run();
  assert.deepEqual(s.forms[0].fields.map((f) => [f.key, f.value]), [["find", true], ["wrap", true], ["autoresize", true]]);
  assert.deepEqual(s.toasts, ["Gesture keys updated"]);
  assert.equal(key(s, "w").defaultPrevented, false);
  assert.equal(key(s, "f", { metaKey: true }).defaultPrevented, false);
  assert.equal(key(s, "w", { altKey: true, code: "KeyW" }).defaultPrevented, true);
  await s.row("gesture-keys").run();
  assert.deepEqual(s.forms[1].fields.map((f) => f.value), [false, false, true]);
  s.cleanup();

  const held = harness({ settings: { gestureKeys: '{"wrap":false}' }, formAnswer: () => ({ find: true, wrap: true, autoresize: true }) });
  await held.row("gesture-keys").run();
  assert.equal(held.forms[0].fields[1].value, false);
  assert.deepEqual(held.toasts, ["Some keys stay as the setting has them"]);
  held.cleanup();
  const open = harness({ elements: [t], selection: ["t"] });
  assert.equal(key(open, "w").defaultPrevented, true);
});

test("a cancelled keys form changes nothing", async () => {
  const s = harness();
  await s.row("gesture-keys").run();
  assert.deepEqual(s.toasts, []);
});

test("other keys are left alone, and cleanup removes every listener", () => {
  const t = text("t", "hello");
  const s = harness({ elements: [t], selection: ["t"] });
  for (const k of ["a", "q", "Enter", "ArrowUp"]) {
    const e = key(s, k);
    assert.equal(e.defaultPrevented || e.stopped, false);
  }
  assert.equal(s.writes.length, 0);
  s.cleanup();
  assert.equal(s.listeners.length, 0);
});
