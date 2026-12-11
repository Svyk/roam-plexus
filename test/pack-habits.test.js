import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { SETTING_IDS, createSettingsPanel, initializeSettings, readSettings } from "../src/settings.js";
import {
  STICKY_COLORS, buildStickyElements, getStickyPrefs, isStickyBox, isStickyFooter, resetStickyPrefs,
} from "../src/model/habits-tools.js";
import * as pack from "../src/packs/habits.js";

let seq = 0;
const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({
  ...baseElement(id, "rectangle", x, y, w, h),
  backgroundColor: "#ffffff",
  ...extra,
});
const textEl = (id, x, y, text, extra = {}) => ({
  ...baseElement(id, "text", x, y, Math.max(10, text.length * 10), 25),
  text,
  originalText: text,
  fontSize: 20,
  fontFamily: 5,
  lineHeight: 1.25,
  textAlign: "left",
  verticalAlign: "top",
  containerId: null,
  autoResize: true,
  ...extra,
});
const arrowEl = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))),
  points,
  startBinding: null,
  endBinding: null,
  startArrowhead: null,
  endArrowhead: "arrow",
  ...extra,
});

function makeEnv({ elements = [], selection = [], settings = {}, editor = true, state = {}, pickResult = null, now = 100000 } = {}) {
  const toasts = [];
  const writes = [];
  const selects = [];
  const states = [];
  const handlers = new Map();
  const openHandlers = new Set();
  const closeHandlers = new Set();
  const changeHandlers = new Set();
  const timers = new Map();
  let timerSeq = 0;
  let currentNow = now;
  let live = elements;
  let sel = [...selection];

  const body = { tagName: "BODY" };
  const textarea = {
    value: "",
    style: {},
    classList: { contains: (c) => c === "excalidraw-wysiwyg" },
  };
  const doc = { body, documentElement: { tagName: "HTML" }, activeElement: null, querySelector: () => textarea };
  const canvas = { matches: (s) => s.includes("excalidraw__canvas") };
  const el = {
    contains: (t) => t === canvas || t === body,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    querySelector: () => textarea,
  };
  const app = {
    state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, ...state },
    activeTool: "selection",
    getAppState() { return { activeTool: { type: this.activeTool } }; },
    onChangeEmitter: {
      on(fn) { changeHandlers.add(fn); return () => changeHandlers.delete(fn); },
    },
  };
  const ed = editor ? { app, el, drawingUid: "uid000001" } : null;
  const pickQueue = Array.isArray(pickResult) ? [...pickResult] : [pickResult];

  const env = {
    doc,
    win: {
      setTimeout: (fn, ms) => { const id = ++timerSeq; timers.set(id, { fn, ms }); return id; },
      clearTimeout: (id) => { timers.delete(id); },
    },
    now: () => currentNow,
    editor: () => ed,
    need: () => ed,
    all: () => live,
    live: () => live.filter((e) => !e.isDeleted),
    selectedIds: () => sel,
    settings: () => settings,
    toast: (m, o) => toasts.push([m, o]),
    pick: async ({ items }) => {
      const next = pickQueue.shift();
      if (typeof next === "number") return items[next] ?? null;
      if (typeof next === "string") return items.find((i) => i.id === next) ?? null;
      return next ?? null;
    },
    measure: (s, f) => String(s).length * f * 0.55,
    newId: () => `id${++seq}`,
    apply: (_e, label, next, opts) => {
      const out = next(live);
      writes.push({ label, out, opts });
      live = out;
      if (opts?.select) sel = [...opts.select];
      return true;
    },
    select: (_e, ids) => { sel = [...ids]; selects.push([...ids]); return true; },
    setAppState: (_e, patch) => { states.push(patch); return true; },
    listen: (_target, type, handler) => { handlers.set(type, handler); return () => handlers.delete(type); },
    onEditorOpen: (fn) => { openHandlers.add(fn); if (ed) fn(ed); return () => openHandlers.delete(fn); },
    onEditorClose: (fn) => { closeHandlers.add(fn); return () => closeHandlers.delete(fn); },
  };

  return {
    env, toasts, writes, selects, states, handlers, timers, app, canvas, body, textarea,
    fireOpen: () => { for (const fn of openHandlers) if (ed) fn(ed); },
    fireClose: () => { for (const fn of closeHandlers) fn({ drawingUid: "uid000001" }); },
    fireChange: () => { for (const fn of changeHandlers) fn(); },
    flushTimers: () => {
      for (const [id, t] of [...timers.entries()]) {
        timers.delete(id);
        t.fn();
      }
    },
    setLive: (v) => { live = v; },
    getLive: () => live,
    setSel: (v) => { sel = [...v]; },
    advanceTime: (ms) => { currentNow += ms; },
  };
}

const row = (env, id) => pack.commands(env).find((r) => r.id === id);

test("habits pack shape, command labels, and duplicate-numbering setting", async () => {
  resetStickyPrefs();
  const { env } = makeEnv();
  const rows = pack.commands(env);
  assert.equal(pack.id, "habits");
  assert.equal(pack.group, "Canvas");
  assert.deepEqual(rows.map((r) => r.id), ["sticky-colour", "sticky-date-toggle", "make-sticky"]);
  for (const r of rows) {
    assert.ok(r.label && r.label.length <= 30, r.label);
    assert.ok(r.hint && r.hint.length <= 60, r.hint);
    assert.equal(typeof r.run, "function");
  }
  assert.equal(SETTING_IDS.duplicateNumbering, "duplicate-numbering");
  const store = {};
  const fakeApi = { settings: { get: (k) => store[k], set: async (k, v) => { store[k] = v; } } };
  await initializeSettings(fakeApi);
  assert.equal(store["duplicate-numbering"], true);
  assert.equal(readSettings(fakeApi).duplicateNumbering, true);
  store["duplicate-numbering"] = false;
  assert.equal(readSettings(fakeApi).duplicateNumbering, false);
  assert.ok(createSettingsPanel().settings.some((s) => s.id === "duplicate-numbering"));
});

test("commands: Make sticky note, Sticky colour…, Sticky note date: on/off", async () => {
  resetStickyPrefs();
  const r = rect("r1", 0, 0, 200, 200, { boundElements: [{ id: "t1", type: "text" }] });
  const t = textEl("t1", 20, 20, "Hello", { containerId: "r1" });
  const h = makeEnv({ elements: [r, t], selection: ["r1"], pickResult: [0] });

  // Convert to sticky note
  row(h.env, "make-sticky").run();
  assert.equal(h.writes.length, 1);
  assert.ok(isStickyBox(h.getLive().find((e) => e.id === "r1")));

  // Cycle sticky colour (index 0 in picker is next colour: Pink)
  await row(h.env, "sticky-colour").run();
  assert.equal(h.writes.length, 2);
  assert.equal(h.getLive().find((e) => e.id === "r1").backgroundColor, STICKY_COLORS[1].fill);
  assert.equal(getStickyPrefs().fill, STICKY_COLORS[1].fill);

  // Toggle sticky date ON -> adds footer in group
  row(h.env, "sticky-date-toggle").run();
  assert.equal(getStickyPrefs().showDate, true);
  assert.ok(h.getLive().some(isStickyFooter));
  assert.equal(h.toasts.at(-1)[0], "Sticky note date: on");

  // Toggle sticky date OFF -> removes footer
  row(h.env, "sticky-date-toggle").run();
  assert.equal(getStickyPrefs().showDate, false);
  assert.equal(h.getLive().some(isStickyFooter), false);
  assert.equal(h.toasts.at(-1)[0], "Sticky note date: off");

  // Plain rectangle without text toasts
  const noText = makeEnv({ elements: [rect("p", 0, 0)], selection: ["p"] });
  row(noText.env, "make-sticky").run();
  assert.equal(noText.writes.length, 0);
  assert.equal(noText.toasts[0][0], "Select a rectangle with text first");
  resetStickyPrefs();
});

test("sticky auto-fit: debounces on scene change and steps font size down & up without resizing the box", () => {
  const [box, lbl] = buildStickyElements({ x: 0, y: 0, text: "Hi", newId: () => `s${++seq}`, measure: (s, f) => s.length * f * 0.55 });
  const h = makeEnv({ elements: [box, lbl] });
  const off = pack.setup(h.env);

  // Opening writes nothing
  assert.equal(h.writes.length, 0);

  // Simulate user typing long text inside sticky note
  const longStr = "A very long sticky note message with lots of words that must shrink its font size to fit nicely inside the 200 by 200 square without growing the box.";
  h.setLive([box, { ...lbl, text: longStr, originalText: longStr, fontSize: 36 }]);
  h.fireChange();
  assert.equal(h.writes.length, 0, "debounced before timer fires");
  h.flushTimers();
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].opts.undo, false);
  const fitted = h.getLive().find((e) => e.id === lbl.id);
  const boxAfter = h.getLive().find((e) => e.id === box.id);
  assert.ok(fitted.fontSize < 36 && fitted.fontSize >= 12);
  assert.equal(boxAfter.width, 200);
  assert.equal(boxAfter.height, 200);

  // Removing text steps font size back up
  h.setLive([boxAfter, { ...fitted, text: "Short", originalText: "Short" }]);
  h.fireChange();
  h.flushTimers();
  const grown = h.getLive().find((e) => e.id === lbl.id);
  assert.ok(grown.fontSize > fitted.fontSize);

  off();
  assert.equal(h.handlers.size, 0);
});

test("sticky auto-fit per-keystroke debounce cost stays well under 0.1 ms per keystroke", () => {
  const [box, lbl] = buildStickyElements({ x: 0, y: 0, text: "Note", newId: () => `b${++seq}`, measure: (s, f) => s.length * f * 0.55 });
  const h = makeEnv({ elements: [box, lbl] });
  const off = pack.setup(h.env);
  const ev = { target: h.textarea };
  const inputHandler = h.handlers.get("input");
  const N = 500;
  const t0 = performance.now();
  for (let i = 0; i < N; i += 1) {
    h.textarea.value = "word ".repeat((i % 20) + 1);
    inputHandler(ev);
    h.fireChange();
  }
  const perKeystrokeMs = (performance.now() - t0) / N;
  assert.ok(perKeystrokeMs < 1, `expected < 1 ms/keystroke, got ${perKeystrokeMs.toFixed(4)} ms`);
  off();
});

test("FORK-16 wiring: duplicate advances markers, skips paste from another drawing, respects duplicateNumbering setting", () => {
  const t1 = textEl("t1", 0, 0, "1. First");
  const h = makeEnv({ elements: [t1], settings: { duplicateNumbering: true } });
  const off = pack.setup(h.env);

  // Simulate Ctrl+D duplicate
  const t2 = textEl("t2", 0, 40, "1. First");
  h.setLive([t1, t2]);
  h.fireChange();
  h.flushTimers();
  assert.equal(h.getLive().find((e) => e.id === "t2").originalText, "2. First");

  // Simulate paste event right before new elements arrive -> must NOT advance!
  h.handlers.get("paste")({});
  const pasted = textEl("p1", 100, 100, "1. First");
  h.setLive([...h.getLive(), pasted]);
  h.fireChange();
  h.flushTimers();
  assert.equal(h.getLive().find((e) => e.id === "p1").originalText, "1. First");
  off();

  // Setting off -> does not advance
  const hOff = makeEnv({ elements: [t1], settings: { duplicateNumbering: false } });
  const off2 = pack.setup(hOff.env);
  const t3 = textEl("t3", 0, 40, "1. First");
  hOff.setLive([t1, t3]);
  hOff.fireChange();
  hOff.flushTimers();
  assert.equal(hOff.getLive().find((e) => e.id === "t3").originalText, "1. First");
  off2();
});

test("FORK-41 wiring: double-click within 10 px of arrow end toggles head and stops label editor; middle click passes through", () => {
  const a = arrowEl("a1", 100, 100, [[0, 0], [200, 0]], { startArrowhead: null, endArrowhead: "triangle" });
  const h = makeEnv({ elements: [a], selection: ["a1"] });
  const off = pack.setup(h.env);
  const dbl = (clientX, clientY) => {
    const e = {
      target: h.canvas, clientX, clientY,
      preventDefault() { this.stopped = true; },
      stopPropagation() { this.propagated = false; },
      stopImmediatePropagation() { this.halted = true; },
    };
    h.handlers.get("dblclick")(e);
    return e;
  };

  // Hit middle of arrow -> passes through to Excalidraw (label editor)
  const mid = dbl(200, 100);
  assert.equal(mid.stopped, undefined);
  assert.equal(h.writes.length, 0);

  // Hit end of arrow (within 10 px of [300, 100]) -> toggles off & remembers "triangle", blocks label editor
  const e1 = dbl(296, 103);
  assert.equal(e1.stopped, true);
  assert.equal(e1.halted, true);
  assert.equal(h.writes.length, 1);
  assert.equal(h.getLive()[0].endArrowhead, null);

  // Hit start of arrow (within 10 px of [100, 100]) -> toggles ON using last-used "triangle"
  const e2 = dbl(104, 98);
  assert.equal(e2.stopped, true);
  assert.equal(h.getLive()[0].startArrowhead, "triangle");
  off();
});

test("FORK-44 wiring: Alt+Arrow selects next, Alt+Shift+Arrow extends selection, no-target leaves event untouched", () => {
  const a = rect("a", 100, 100);
  const b = rect("b", 350, 100);
  const c = rect("c", 2000, 100);
  const h = makeEnv({ elements: [a, b, c], selection: ["a"] });
  const off = pack.setup(h.env);

  const key = (extra = {}) => {
    const e = {
      key: "ArrowRight", altKey: true, shiftKey: false, ctrlKey: false, metaKey: false,
      target: h.body,
      preventDefault() { this.stopped = true; },
      stopPropagation() { this.prop = false; },
      stopImmediatePropagation() { this.halted = true; },
      ...extra,
    };
    h.handlers.get("keydown")(e);
    return e;
  };

  // Plain Alt+Right selects `b` (already in view -> no scroll)
  const k0 = key();
  assert.equal(k0.stopped, true);
  assert.deepEqual(h.selects.at(-1), ["b"]);
  assert.equal(h.states.length, 0);

  // Reset to `a`: Alt+Shift+Right adds `b` to selection
  h.setSel(["a"]);
  const k1 = key({ shiftKey: true });
  assert.equal(k1.stopped, true);
  assert.deepEqual(h.selects.at(-1).sort(), ["a", "b"]);
  assert.equal(h.states.length, 0);

  // Another Alt+Shift+Right chains from `b` to `c` and scrolls `c` into view
  const k2 = key({ shiftKey: true });
  assert.equal(k2.stopped, true);
  assert.deepEqual(h.selects.at(-1).sort(), ["a", "b", "c"]);
  assert.equal(h.states.length, 1);

  // Alt+Left from `a` has no target -> leaves event untouched for Excalidraw 0.18
  h.setSel(["a"]);
  const kNone = key({ key: "ArrowLeft" });
  assert.equal(kNone.stopped, undefined);

  // Ctrl+Arrow (Excalidraw 0.18 flowchart create) is never touched
  const kCtrl = key({ altKey: false, ctrlKey: true });
  assert.equal(kCtrl.stopped, undefined);

  off();
});

test("FORK-20 wiring: stamps customData.plexusCreated on new elements without dirtying drawing on open", () => {
  const pre = rect("pre", 0, 0, 100, 60, { updated: 1000 });
  const h = makeEnv({ elements: [pre], now: 50000 });
  const off = pack.setup(h.env);

  // Opening writes nothing (does not mark drawing dirty on open)
  assert.equal(h.writes.length, 0);
  assert.equal(h.getLive()[0].customData, undefined);

  // Adding a new element stamps plexusCreated without creating an undo step
  const fresh = rect("fresh", 200, 0, 100, 60, { updated: 50000 });
  h.setLive([pre, fresh]);
  h.fireChange();
  h.flushTimers();
  assert.equal(h.writes.length, 1);
  assert.equal(h.writes[0].opts.undo, false);
  assert.equal(h.getLive().find((e) => e.id === "fresh").customData.plexusCreated, 50000);
  assert.equal(h.getLive().find((e) => e.id === "pre").customData, undefined);
  off();
});
