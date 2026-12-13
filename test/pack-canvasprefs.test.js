import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { createEditorEvents, createPackEnv } from "../src/packs/env.js";
import { packCommands } from "../src/packs/registry.js";
import { baseElement } from "../src/model/embeds.js";
import * as prefs from "../src/packs/canvasprefs.js";

const rect = (id, x, y, w, h) => ({ ...baseElement(id, "rectangle", x, y, w, h), backgroundColor: "#fff" });
const canvas = { matches: (sel) => sel.includes("canvas"), tagName: "CANVAS" };
const other = { matches: () => false, tagName: "DIV" };

function setup({ elements = [], settings = {}, editor = true, withSetSetting = true, withEvents = true, withObserver = true } = {}) {
  const listeners = [];
  const timers = [];
  const win = new EventTarget();
  let timerSeq = 0;
  win.setTimeout = (fn, ms) => { const id = ++timerSeq; timers.push({ id, fn, ms }); return id; };
  win.clearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
  const observers = [];
  if (withObserver) {
    win.ResizeObserver = class {
      constructor(cb) { this.cb = cb; this.observed = []; this.disconnected = false; observers.push(this); }
      observe(el) { this.observed.push(el); }
      disconnect() { this.disconnected = true; }
    };
  }
  const doc = new EventTarget();
  const add = doc.addEventListener.bind(doc);
  const rem = doc.removeEventListener.bind(doc);
  doc.addEventListener = (type, fn, opts) => { listeners.push({ type, fn, opts }); add(type, fn, opts); };
  doc.removeEventListener = (type, fn, opts) => { const i = listeners.findIndex((l) => l.type === type && l.fn === fn); if (i >= 0) listeners.splice(i, 1); rem(type, fn, opts); };
  doc.defaultView = win;
  const updates = [];
  const fits = [];
  const app = {
    state: { activeTool: { type: "selection" }, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, width: 800, height: 600, viewBackgroundColor: "#ffd8a8", theme: "light", selectedElementIds: {} },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene: (u) => { updates.push(u); if (u.appState?.zoom) { app.state.zoom = u.appState.zoom; app.state.scrollX = u.appState.scrollX; app.state.scrollY = u.appState.scrollY; } },
    scrollToContent: (...a) => fits.push(a),
  };
  const styleProps = new Map();
  const excalidrawEl = { style: { setProperty: (k, v) => styleProps.set(k, v), removeProperty: (k) => styleProps.delete(k) } };
  const el = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), querySelector: (sel) => (sel === ".excalidraw" ? excalidrawEl : null) };
  const ed = { app, el, drawingUid: "uid000001" };
  let editorOpen = editor;
  let editorCalls = 0;
  const native = { activeEditor: () => { editorCalls++; return editorOpen ? ed : null; }, selectedElementIds: () => [] };
  const toasts = [];
  const editorEvents = withEvents ? createEditorEvents() : undefined;
  const live = { ...settings };
  const saved = [];
  const base = createPackEnv({
    doc, native, guard: { guardedWrite: () => true }, toaster: { show: (m) => toasts.push(m) },
    measure: (t, s) => t.length * s, openList: () => null, getSettings: () => live, editorEvents,
  });
  let now = 0;
  const env = { ...base, now: () => now, ...(withSetSetting ? { setSetting: (id, value) => { saved.push([id, value]); return true; } } : {}) };
  return {
    env, doc, win, app, ed, listeners, timers, updates, fits, toasts, live, saved, observers, styleProps, editorEvents,
    setEditor: (v) => { editorOpen = v; },
    editorCalls: () => editorCalls,
    tick: (ms = 300) => { now += ms; },
    flush: () => { while (timers.length) { const t = timers.shift(); t.fn(); } },
  };
}

const ev = (type, target, extra = {}) => ({
  type, target, button: 0, clientX: 50, clientY: 50, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, deltaY: 0, deltaMode: 0,
  defaultPrevented: false, stopped: false,
  preventDefault() { this.defaultPrevented = true; },
  stopPropagation() { this.stopped = true; },
  ...extra,
});
const fire = (s, type, e) => { for (const l of [...s.listeners]) if (l.type === type) l.fn(e); return e; };
const row = (s, id) => prefs.commands(s.env).find((r) => r.id === id);

test.afterEach(() => { prefs.resetSessionOverrides(); });

test("pack exports id, group, commands and setup; rows carry when and hint, labels are plain and unique", () => {
  const s = setup();
  assert.equal(prefs.id, "canvasprefs");
  assert.equal(prefs.group, "Canvas");
  const rows = prefs.commands(s.env);
  assert.deepEqual(rows.map((r) => r.id), ["zoom-limits", "fit-on-resize", "canvas-tint", "fit-on-resize-mode", "input-device", "arrow-binding", "midpoint-snap"]);
  assert.deepEqual(rows.map((r) => r.label), ["Zoom limits…", "Toggle fit on resize", "Canvas tint…", "Fit on resize…", "Input device…", "Toggle arrow binding", "Snap arrows to midpoints"]);
  for (const r of rows) {
    assert.equal(r.when, "any");
    assert.ok(typeof r.hint === "string" && r.hint.length > 0 && r.hint.length <= 60);
    assert.equal(typeof r.run, "function");
  }
  const out = packCommands(s.env, { packs: [prefs], warn: () => {} });
  assert.deepEqual(out.map((r) => r.id), ["pack.canvasprefs.zoom-limits", "pack.canvasprefs.fit-on-resize", "pack.canvasprefs.canvas-tint", "pack.canvasprefs.fit-on-resize-mode", "pack.canvasprefs.input-device", "pack.canvasprefs.arrow-binding", "pack.canvasprefs.midpoint-snap"]);
  assert.deepEqual(out.map((r) => r.when), ["any", "any", "any", "any", "any", "any", "any"]);
  assert.ok(out.every((r) => r.hint));
});

test("setup installs five capture listeners and cleanup removes every one, timers and observers too", () => {
  const s = setup({ settings: { dynamicStyle: "grey" } });
  const off = prefs.setup(s.env);
  assert.deepEqual(s.listeners.map((l) => l.type).sort(), ["contextmenu", "dblclick", "keydown", "pointerup", "wheel"]);
  assert.ok(s.listeners.every((l) => l.opts?.capture === true));
  s.editorEvents.fireOpen({});
  assert.equal(s.observers.length, 1);
  assert.ok(s.timers.length > 0);
  s.flush();
  assert.ok(s.styleProps.size > 0);
  s.editorEvents.fireOpen({});
  assert.equal(s.observers[0].disconnected, true);
  off();
  assert.equal(s.listeners.length, 0);
  assert.equal(s.observers.at(-1).disconnected, true);
  assert.equal(s.timers.length, 0);
  assert.equal(s.styleProps.size, 0);
});

test("setup tolerates a missing editor event hub, missing ResizeObserver, and a window without timers", () => {
  const s = setup({ withEvents: false, withObserver: false });
  const off = prefs.setup(s.env);
  assert.equal(s.listeners.length, 5);
  off();
  assert.equal(s.listeners.length, 0);
});

test("SET-19 double-click: default leaves it alone; off cancels it only on empty canvas", () => {
  const s = setup({ elements: [rect("a", 0, 0, 100, 100)], settings: { dblclickText: true } });
  prefs.setup(s.env);
  const free = ev("dblclick", canvas, { clientX: 500, clientY: 500 });
  fire(s, "dblclick", free);
  assert.equal(free.defaultPrevented, false);
  s.live.dblclickText = false;
  s.tick();
  const empty = fire(s, "dblclick", ev("dblclick", canvas, { clientX: 500, clientY: 500 }));
  assert.equal(empty.defaultPrevented, true);
  assert.equal(empty.stopped, true);
  const onShape = fire(s, "dblclick", ev("dblclick", canvas, { clientX: 50, clientY: 50 }));
  assert.equal(onShape.defaultPrevented, false);
  assert.equal(onShape.stopped, false);
  const calls = s.editorCalls();
  const away = fire(s, "dblclick", ev("dblclick", other));
  assert.equal(away.defaultPrevented, false);
  assert.equal(s.editorCalls(), calls, "a double-click off the canvas never asks for the editor");
  s.setEditor(false);
  assert.equal(fire(s, "dblclick", ev("dblclick", canvas, { clientX: 500, clientY: 500 })).defaultPrevented, false);
});

test("SET-19 double-click honours zoom when hit testing near an outline", () => {
  const s = setup({ elements: [{ ...rect("a", 0, 0, 100, 100), backgroundColor: "transparent" }], settings: { dblclickText: false } });
  s.app.state.zoom = { value: 0.25 };
  prefs.setup(s.env);
  const near = fire(s, "dblclick", ev("dblclick", canvas, { clientX: 100 * 0.25 + 4, clientY: 50 * 0.25 }));
  assert.equal(near.defaultPrevented, false, "4 px from the outline is inside the 8 px pick tolerance");
});

test("SET-19 double-click on a 5,000 element scene stays well under 50 ms", () => {
  const elements = Array.from({ length: 5000 }, (_, i) => rect(`e${i}`, (i % 100) * 60, Math.floor(i / 100) * 60, 50, 50));
  const s = setup({ elements, settings: { dblclickText: false } });
  prefs.setup(s.env);
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    fire(s, "dblclick", ev("dblclick", canvas, { clientX: 5, clientY: 5000 }));
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `best of 3 was ${best.toFixed(1)} ms`);
});

test("SET-20 canvas menu: default keeps it; off stops it on the canvas only, and not without an editor", () => {
  const s = setup({ settings: { canvasMenu: true } });
  prefs.setup(s.env);
  assert.equal(fire(s, "contextmenu", ev("contextmenu", canvas)).defaultPrevented, false);
  s.live.canvasMenu = false;
  s.tick();
  const blocked = fire(s, "contextmenu", ev("contextmenu", canvas));
  assert.equal(blocked.defaultPrevented, true);
  assert.equal(blocked.stopped, true);
  const calls = s.editorCalls();
  const roam = fire(s, "contextmenu", ev("contextmenu", other));
  assert.equal(roam.defaultPrevented, false, "Roam's own menus are never touched");
  assert.equal(s.editorCalls(), calls);
  s.setEditor(false);
  assert.equal(fire(s, "contextmenu", ev("contextmenu", canvas)).defaultPrevented, false);
});

test("SET-33 reversed wheel: Ctrl/Cmd wheel zooms the other way, plain wheel and off do nothing", () => {
  const s = setup({ settings: { wheelInvert: false } });
  prefs.setup(s.env);
  const off = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: 10 }));
  assert.equal(off.defaultPrevented, false);
  assert.equal(s.updates.length, 0);
  s.live.wheelInvert = true;
  s.tick();
  const plain = fire(s, "wheel", ev("wheel", canvas, { deltaY: 10 }));
  assert.equal(plain.defaultPrevented, false);
  assert.equal(s.updates.length, 0);
  const calls = s.editorCalls();
  fire(s, "wheel", ev("wheel", other, { ctrlKey: true, deltaY: 10 }));
  assert.equal(s.editorCalls(), calls);
  const down = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: 10, clientX: 400, clientY: 300 }));
  assert.equal(down.defaultPrevented, true);
  assert.equal(down.stopped, true);
  assert.equal(s.updates.length, 1);
  assert.ok(Math.abs(s.updates[0].appState.zoom.value - 1.1) < 1e-9);
  assert.equal(s.updates[0].captureUpdate, "NEVER");
  const meta = fire(s, "wheel", ev("wheel", canvas, { metaKey: true, deltaY: -10 }));
  assert.equal(meta.defaultPrevented, true);
  assert.ok(s.app.state.zoom.value < 1.1);
  const zero = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: 0 }));
  assert.equal(zero.defaultPrevented, false);
});

test("SET-33 reversed wheel respects the zoom limits and still blocks the native zoom at the edge", () => {
  const s = setup({ settings: { wheelInvert: true, zoomMax: "110" } });
  s.app.state.zoom = { value: 1.1 };
  prefs.setup(s.env);
  const edge = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: 10 }));
  assert.equal(edge.defaultPrevented, true);
  assert.equal(s.updates.length, 0);
});

test("SET-38 zoom limits: nothing is scheduled at the native range", () => {
  const s = setup({ settings: {} });
  prefs.setup(s.env);
  const calls = s.editorCalls();
  fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: 10 }));
  fire(s, "keydown", ev("keydown", canvas, { ctrlKey: true, code: "Equal" }));
  fire(s, "pointerup", ev("pointerup", { closest: () => ({}) }));
  assert.equal(s.timers.length, 0);
  assert.equal(s.editorCalls(), calls);
});

test("SET-38 zoom limits: after a native wheel zoom the zoom is corrected once, with no loop", () => {
  const s = setup({ settings: { zoomMax: "200" } });
  prefs.setup(s.env);
  const wheel = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -10 }));
  assert.equal(wheel.defaultPrevented, false, "the native zoom still runs");
  assert.equal(s.timers.length, 1);
  s.app.state.zoom = { value: 5 };
  s.flush();
  assert.equal(s.updates.length, 1);
  assert.equal(s.updates[0].appState.zoom.value, 2);
  assert.equal(s.app.state.zoom.value, 2);
  s.flush();
  assert.equal(s.updates.length, 1, "inside the limits now, so nothing more is written");
  fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -10 }));
  fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -10 }));
  assert.equal(s.timers.length, 1, "wheel bursts share one check");
});

test("SET-38 zoom limits: zoom keys and the zoom buttons trigger the check, other keys and clicks do not", () => {
  const s = setup({ settings: { zoomMin: "50" } });
  prefs.setup(s.env);
  fire(s, "keydown", ev("keydown", canvas, { ctrlKey: true, code: "KeyA" }));
  fire(s, "keydown", ev("keydown", canvas, { code: "Minus" }));
  assert.equal(s.timers.length, 0);
  fire(s, "keydown", ev("keydown", canvas, { ctrlKey: true, code: "Minus" }));
  assert.equal(s.timers.length, 1);
  s.app.state.zoom = { value: 0.2 };
  s.flush();
  assert.equal(s.updates.at(-1).appState.zoom.value, 0.5);
  fire(s, "pointerup", ev("pointerup", { closest: () => null }));
  assert.equal(s.timers.length, 0);
  fire(s, "pointerup", ev("pointerup", { closest: () => ({}) }));
  assert.equal(s.timers.length, 1);
});

test("SET-38 zoom limits: a drawing that opens outside the limits is corrected", () => {
  const s = setup({ settings: { zoomMax: "300" } });
  s.app.state.zoom = { value: 12 };
  prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  s.flush();
  assert.equal(s.updates.at(-1).appState.zoom.value, 3);
});

test("SET-35 fit on resize: refits after the debounce, only while the view is where the last fit left it", () => {
  const s = setup({ settings: { fitOnResize: true } });
  prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  assert.equal(s.observers.length, 1);
  assert.deepEqual(s.observers[0].observed, [s.ed.el]);
  s.flush();
  const ro = s.observers[0];
  ro.cb();
  assert.equal(s.timers.length, 0, "the observer's first callback is the initial one");
  ro.cb();
  ro.cb();
  assert.equal(s.timers.length, 1, "bursts are debounced into one timer");
  assert.equal(s.timers[0].ms, 150);
  s.flush();
  assert.equal(s.fits.length, 1);
  assert.deepEqual(s.fits[0], [undefined, { fitToContent: true, animate: false, maxZoom: 1 }]);
  ro.cb();
  s.flush();
  assert.equal(s.fits.length, 2, "after a fit the new camera is the baseline");
  s.app.state.scrollX = 120;
  ro.cb();
  s.flush();
  assert.equal(s.fits.length, 2, "the user panned, so the view stays");
});

test("SET-35 fit on resize: off by default, and a closed drawing stops the observer", () => {
  const s = setup({ settings: {} });
  prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  s.flush();
  const ro = s.observers[0];
  ro.cb();
  ro.cb();
  s.flush();
  assert.equal(s.fits.length, 0);
  s.live.fitOnResize = true;
  s.tick();
  s.editorEvents.fireClose({ drawingUid: "uid000001" });
  assert.equal(ro.disconnected, true);
  ro.cb();
  s.flush();
  assert.equal(s.fits.length, 0);
});

test("SET-35 fit on resize: a zoom the user changed before the first resize blocks the refit", () => {
  const s = setup({ settings: { fitOnResize: true } });
  prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  s.flush();
  s.app.state.zoom = { value: 2 };
  const ro = s.observers[0];
  ro.cb();
  ro.cb();
  s.flush();
  assert.equal(s.fits.length, 0);
});

test("SET-25 canvas tint: sets the toolbar variables from the scene background and takes them off again", () => {
  const s = setup({ settings: { dynamicStyle: "colourful" } });
  prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  s.flush();
  assert.equal(s.styleProps.size, 5);
  assert.ok([...s.styleProps.keys()].includes("--island-bg-color"));
  const first = s.styleProps.get("--island-bg-color");
  s.app.state.viewBackgroundColor = "#a5d8ff";
  fire(s, "pointerup", ev("pointerup", { closest: () => ({}) }));
  s.flush();
  assert.notEqual(s.styleProps.get("--island-bg-color"), first);
  s.app.state.theme = "dark";
  fire(s, "pointerup", ev("pointerup", { closest: () => ({}) }));
  s.flush();
  assert.match(s.styleProps.get("--island-bg-color"), /^#[0-9a-f]{6}$/);
  s.live.dynamicStyle = "none";
  s.tick();
  fire(s, "pointerup", ev("pointerup", { closest: () => ({}) }));
  s.flush();
  assert.equal(s.styleProps.size, 0);
});

test("SET-25 canvas tint: off by default sets nothing, a transparent background sets nothing, and closing clears it", () => {
  const off = setup({ settings: {} });
  prefs.setup(off.env);
  off.editorEvents.fireOpen({});
  off.flush();
  assert.equal(off.styleProps.size, 0);
  const clear = setup({ settings: { dynamicStyle: "grey" } });
  clear.app.state.viewBackgroundColor = "transparent";
  prefs.setup(clear.env);
  clear.editorEvents.fireOpen({});
  clear.flush();
  assert.equal(clear.styleProps.size, 0);
  const closing = setup({ settings: { dynamicStyle: "grey" } });
  prefs.setup(closing.env);
  closing.editorEvents.fireOpen({});
  closing.flush();
  assert.equal(closing.styleProps.size, 5);
  closing.editorEvents.fireClose({ drawingUid: "uid000001" });
  assert.equal(closing.styleProps.size, 0);
});

test("zoom limits command: no editor needed, one form, saves both values and clamps an open drawing", async () => {
  const s = setup({ settings: {} });
  s.app.state.zoom = { value: 12 };
  prefs.setup(s.env);
  await s.env.runScripted(() => row(s, "zoom-limits").run(), [{ min: 25, max: 800 }]);
  assert.deepEqual(s.saved, [["zoom-min", "25"], ["zoom-max", "800"]]);
  assert.equal(s.updates.at(-1).appState.zoom.value, 8);
  assert.deepEqual(s.toasts, ["Zoom limits: 25% to 800%"]);
});

test("zoom limits command: default answers keep the stored values, a bad number toasts and writes nothing, cancel is silent", async () => {
  const s = setup({ settings: { zoomMin: "20", zoomMax: "500" } });
  prefs.setup(s.env);
  await s.env.runScripted(() => row(s, "zoom-limits").run(), [{}]);
  assert.deepEqual(s.saved, [["zoom-min", "20"], ["zoom-max", "500"]]);
  s.saved.length = 0;
  s.toasts.length = 0;
  await s.env.runScripted(() => row(s, "zoom-limits").run(), [{ min: 5, max: 800 }]);
  await s.env.runScripted(() => row(s, "zoom-limits").run(), [{ min: 50, max: 99999 }]);
  await s.env.runScripted(() => row(s, "zoom-limits").run(), [{ min: "abc", max: 800 }]);
  assert.deepEqual(s.saved, []);
  assert.equal(s.toasts.length, 3);
  assert.ok(s.toasts.every((t) => /Smallest is 10 to 100/.test(t)));
  s.toasts.length = 0;
  await s.env.runScripted(() => row(s, "zoom-limits").run(), [null]);
  assert.deepEqual(s.saved, []);
  assert.deepEqual(s.toasts, []);
  assert.equal(s.updates.length, 0);
});

test("without env.setSetting a command lasts for the session, says so, and the listeners follow it", async () => {
  const s = setup({ settings: {}, withSetSetting: false });
  prefs.setup(s.env);
  await s.env.runScripted(() => row(s, "zoom-limits").run(), [{ min: 10, max: 150 }]);
  assert.deepEqual(s.toasts, ["Zoom limits: 10% to 150% until Roam reloads"]);
  fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: -10 }));
  assert.equal(s.timers.length, 1, "the session value switched the clamp on");
  s.app.state.zoom = { value: 3 };
  s.flush();
  assert.equal(s.updates.at(-1).appState.zoom.value, 1.5);
});

test("fit on resize command flips the setting and says the new state", async () => {
  const s = setup({ settings: {} });
  prefs.setup(s.env);
  await row(s, "fit-on-resize").run();
  assert.deepEqual(s.saved, [["fit-on-resize", true]]);
  assert.deepEqual(s.toasts, ["Fit on resize: on"]);
  s.live.fitOnResize = true;
  await row(s, "fit-on-resize").run();
  assert.deepEqual(s.saved.at(-1), ["fit-on-resize", false]);
  assert.equal(s.toasts.at(-1), "Fit on resize: off");
});

test("fit on resize command without env.setSetting toggles for the session", async () => {
  const s = setup({ settings: {}, withSetSetting: false });
  prefs.setup(s.env);
  await row(s, "fit-on-resize").run();
  assert.equal(s.toasts.at(-1), "Fit on resize: on until Roam reloads");
  await row(s, "fit-on-resize").run();
  assert.equal(s.toasts.at(-1), "Fit on resize: off until Roam reloads");
});

test("canvas tint command saves the mode, applies it at once, and a cancelled form changes nothing", async () => {
  const s = setup({ settings: {} });
  prefs.setup(s.env);
  await s.env.runScripted(() => row(s, "canvas-tint").run(), [null]);
  assert.deepEqual(s.saved, []);
  const run = s.env.runScripted(() => row(s, "canvas-tint").run(), [{ mode: "grey" }]);
  await run;
  assert.deepEqual(s.saved, [["dynamic-style", "grey"]]);
  assert.deepEqual(s.toasts, ["Canvas tint: grey"]);
  assert.equal(s.styleProps.size, 0, "the host setting is the source: this fake host did not store it");
});

test("canvas tint command without env.setSetting applies the session value immediately", async () => {
  const s = setup({ settings: {}, withSetSetting: false });
  prefs.setup(s.env);
  await s.env.runScripted(() => row(s, "canvas-tint").run(), [{ mode: "colourful" }]);
  assert.equal(s.toasts.at(-1), "Canvas tint: colourful until Roam reloads");
  assert.equal(s.styleProps.size, 5);
  await s.env.runScripted(() => row(s, "canvas-tint").run(), [{ mode: "none" }]);
  assert.equal(s.styleProps.size, 0);
  assert.equal(s.toasts.at(-1), "Canvas tint: off until Roam reloads");
});

test("unknown stored values fall back to the defaults without breaking a listener", () => {
  const s = setup({ settings: { zoomMax: "junk", dynamicStyle: "weird", wheelInvert: "false" } });
  prefs.setup(s.env);
  const e = fire(s, "wheel", ev("wheel", canvas, { ctrlKey: true, deltaY: 10 }));
  assert.equal(e.defaultPrevented, false);
  assert.equal(s.timers.length, 0);
});
