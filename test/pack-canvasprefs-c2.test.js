import assert from "node:assert/strict";
import test from "node:test";

import { createEditorEvents, createPackEnv } from "../src/packs/env.js";
import { baseElement } from "../src/model/embeds.js";
import * as prefs from "../src/packs/canvasprefs.js";

const rect = (id, x, y, w, h) => ({ ...baseElement(id, "rectangle", x, y, w, h), backgroundColor: "#fff" });

const classNode = (cls = "") => {
  const node = {
    className: cls,
    classList: { contains: (c) => node.className.split(/\s+/).includes(c) },
    addClass(c) { node.className = `${node.className} ${c}`.trim(); },
    removeClass(c) { node.className = node.className.split(/\s+/).filter((x) => x && x !== c).join(" "); },
  };
  return node;
};

function setup({ elements = [], settings = {}, editor = true } = {}) {
  const timers = [];
  const win = new EventTarget();
  let seq = 0;
  win.setTimeout = (fn, ms) => { const id = ++seq; timers.push({ id, fn, ms }); return id; };
  win.clearTimeout = (id) => { const i = timers.findIndex((t) => t.id === id); if (i >= 0) timers.splice(i, 1); };
  const mos = [];
  win.MutationObserver = class {
    constructor(cb) { this.cb = cb; this.observed = []; this.disconnected = false; mos.push(this); }
    observe(node, opts) { this.observed.push([node, opts]); }
    disconnect() { this.disconnected = true; }
  };
  const doc = new EventTarget();
  doc.defaultView = win;
  doc.documentElement = classNode("");
  doc.body = classNode("roam-body");
  const updates = [];
  const fits = [];
  const app = {
    state: { activeTool: { type: "selection" }, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, width: 800, height: 600, viewBackgroundColor: "#ffffff", theme: "light", selectedElementIds: {} },
    getSceneElementsIncludingDeleted: () => elements,
    updateScene: (u) => { updates.push(u); if (u.appState?.theme) app.state.theme = u.appState.theme; },
    scrollToContent: (...a) => fits.push(a),
  };
  const ed = { app, el: { getBoundingClientRect: () => ({}) }, drawingUid: "uid000001" };
  const native = { activeEditor: () => (editor ? ed : null), selectedElementIds: () => [] };
  const editorEvents = createEditorEvents();
  const live = { ...settings };
  const env = createPackEnv({
    doc, native, guard: { guardedWrite: () => true }, toaster: { show: () => {} },
    measure: (t, s) => t.length * s, openList: () => null, getSettings: () => live, editorEvents,
  });
  return {
    env, doc, win, app, ed, updates, fits, timers, mos, live, editorEvents,
    flush: () => { while (timers.length) timers.shift().fn(); },
    hostFlip: (dark) => {
      if (dark) doc.body.addClass("bp3-dark"); else doc.body.removeClass("bp3-dark");
      mos[0].cb([]);
    },
  };
}

const themeUpdates = (s) => s.updates.filter((u) => u.appState?.theme);

test("SET-29: the canvas theme follows a live flip of Roam's theme while a drawing is open", () => {
  const s = setup({ settings: { themeFollow: true } });
  const off = prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  s.flush();
  assert.equal(s.mos.length, 1);
  s.hostFlip(true);
  assert.equal(s.timers.length, 1, "bursts wait for one debounce timer");
  s.hostFlip(false);
  s.hostFlip(true);
  s.flush();
  assert.deepEqual(themeUpdates(s).map((u) => u.appState.theme), ["dark"]);
  assert.equal(themeUpdates(s)[0].captureUpdate, "NEVER");
  s.hostFlip(false);
  s.flush();
  assert.deepEqual(themeUpdates(s).map((u) => u.appState.theme), ["dark", "light"]);
  off();
});

test("SET-29: watches only the class attribute of body and html, without subtree, and only while a drawing is open", () => {
  const s = setup();
  const off = prefs.setup(s.env);
  assert.equal(s.mos.length, 0, "no observer before a drawing opens");
  s.editorEvents.fireOpen({});
  assert.equal(s.mos.length, 1);
  assert.deepEqual(s.mos[0].observed.map(([n]) => n), [s.doc.documentElement, s.doc.body]);
  for (const [, opts] of s.mos[0].observed) assert.deepEqual(opts, { attributes: true, attributeFilter: ["class"] });
  s.editorEvents.fireClose({ drawingUid: "uid000001" });
  assert.equal(s.mos[0].disconnected, true);
  s.editorEvents.fireOpen({});
  assert.equal(s.mos.length, 2);
  off();
  assert.equal(s.mos[1].disconnected, true);
});

test("SET-29: no flip when follow is off, when only unrelated classes changed, or when the canvas already has the theme", () => {
  const off = setup({ settings: { themeFollow: false } });
  prefs.setup(off.env);
  off.editorEvents.fireOpen({});
  off.flush();
  off.hostFlip(true);
  off.flush();
  assert.equal(themeUpdates(off).length, 0);

  const same = setup({ settings: { themeFollow: true } });
  prefs.setup(same.env);
  same.editorEvents.fireOpen({});
  same.flush();
  same.doc.body.addClass("sidebar-open");
  same.mos[0].cb([]);
  same.flush();
  assert.equal(themeUpdates(same).length, 0, "the host did not flip");

  const already = setup({ settings: { themeFollow: true } });
  prefs.setup(already.env);
  already.editorEvents.fireOpen({});
  already.flush();
  already.app.state.theme = "dark";
  already.hostFlip(true);
  already.flush();
  assert.equal(themeUpdates(already).length, 0);
});

test("SET-29: a theme picked inside the canvas stays until Roam flips again", () => {
  const s = setup({ settings: { themeFollow: true } });
  prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  s.flush();
  s.app.state.theme = "dark";
  s.doc.body.addClass("something-else");
  s.mos[0].cb([]);
  s.flush();
  assert.equal(themeUpdates(s).length, 0);
});

test("SET-29: closing the drawing before the debounce fires writes nothing", () => {
  const s = setup({ settings: { themeFollow: true } });
  prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  s.flush();
  s.hostFlip(true);
  s.editorEvents.fireClose({});
  s.flush();
  assert.equal(themeUpdates(s).length, 0);
});

test("SET-36: fit on open stops at the fit zoom limit, and only with fit on open switched on and something to fit", () => {
  const s = setup({ elements: [rect("a", 0, 0, 10, 10)], settings: { fitOnOpen: true, fitZoomMax: "250" } });
  prefs.setup(s.env);
  s.editorEvents.fireOpen({});
  assert.deepEqual(s.fits, [[undefined, { fitToContent: true, animate: false, maxZoom: 2.5 }]]);

  const defaults = setup({ elements: [rect("a", 0, 0, 10, 10)], settings: { fitOnOpen: true } });
  prefs.setup(defaults.env);
  defaults.editorEvents.fireOpen({});
  assert.equal(defaults.fits[0][1].maxZoom, 1);

  const offSetting = setup({ elements: [rect("a", 0, 0, 10, 10)], settings: { fitOnOpen: false } });
  prefs.setup(offSetting.env);
  offSetting.editorEvents.fireOpen({});
  assert.equal(offSetting.fits.length, 0);

  const emptyDrawing = setup({ settings: { fitOnOpen: true } });
  prefs.setup(emptyDrawing.env);
  emptyDrawing.editorEvents.fireOpen({});
  assert.equal(emptyDrawing.fits.length, 0);
});

test("SET-36: a nonsense limit falls back to 100%, and an extreme one is clamped", () => {
  const bad = setup({ elements: [rect("a", 0, 0, 10, 10)], settings: { fitOnOpen: true, fitZoomMax: "abc" } });
  prefs.setup(bad.env);
  bad.editorEvents.fireOpen({});
  assert.equal(bad.fits[0][1].maxZoom, 1);
  const big = setup({ elements: [rect("a", 0, 0, 10, 10)], settings: { fitOnOpen: true, fitZoomMax: "99999" } });
  prefs.setup(big.env);
  big.editorEvents.fireOpen({});
  assert.equal(big.fits[0][1].maxZoom, 30);
});
