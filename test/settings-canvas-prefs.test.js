import test from "node:test";
import assert from "node:assert/strict";
import { SETTING_IDS, createSettingsPanel, initializeSettings, readSettings } from "../src/settings.js";
import { fitToContent } from "../src/host/canvas-prefs.js";

const fakeApi = (init = {}) => {
  const store = { ...init };
  return { store, settings: { get: (id) => store[id], set: async (id, v) => { store[id] = v; } } };
};

test("canvas preference settings: ids, defaults and normalisation", () => {
  const d = readSettings(fakeApi());
  assert.deepEqual(
    [d.dblclickText, d.canvasMenu, d.wheelInvert, d.fitOnResize, d.zoomMin, d.zoomMax, d.dynamicStyle, d.laserLength],
    [true, true, false, false, "10", "3000", "none", "medium"],
  );
  assert.deepEqual(
    [d.embedWrap, d.embedLimit, d.embedStripQuote, d.linkCtrlClick, d.linkDblClick, d.linkLongPress, d.linkTarget],
    ["0", "200", false, true, true, true, "main"],
  );
  assert.deepEqual([d.thumbRename, d.openMode, d.pasteMultiline, d.autoShape, d.selectionBar, d.toolbarPins], ["always", "edit", "ask", false, true, "[]"]);
  const ids = {
    dblclickText: "dblclick-text", canvasMenu: "canvas-menu", wheelInvert: "wheel-invert", fitOnResize: "fit-on-resize", zoomMin: "zoom-min", zoomMax: "zoom-max",
    dynamicStyle: "dynamic-style", laserLength: "laser-length", embedWrap: "embed-wrap", embedLimit: "embed-limit", embedStripQuote: "embed-strip-quote",
    linkCtrlClick: "link-ctrl-click", linkDblClick: "link-dbl-click", linkLongPress: "link-long-press", linkTarget: "link-target", thumbRename: "thumb-rename",
    openMode: "open-mode", pasteMultiline: "paste-multiline", autoShape: "auto-shape", selectionBar: "selection-bar", toolbarPins: "toolbar-pins",
  };
  for (const [key, id] of Object.entries(ids)) assert.equal(SETTING_IDS[key], id, key);
  const stored = readSettings(fakeApi({
    "dblclick-text": false, "canvas-menu": "false", "wheel-invert": "true", "fit-on-resize": true, "zoom-min": "50", "zoom-max": 800,
    "dynamic-style": "grey", "laser-length": "long", "embed-wrap": "80", "embed-limit": "500", "embed-strip-quote": true,
    "link-ctrl-click": false, "link-dbl-click": "false", "link-long-press": false, "link-target": "sidebar", "thumb-rename": "never",
    "open-mode": "zen", "paste-multiline": "each", "auto-shape": true, "selection-bar": false, "toolbar-pins": '["a","b"]',
  }));
  assert.deepEqual(
    [stored.dblclickText, stored.canvasMenu, stored.wheelInvert, stored.fitOnResize, stored.zoomMin, stored.zoomMax, stored.dynamicStyle, stored.laserLength],
    [false, false, true, true, "50", "800", "grey", "long"],
  );
  assert.deepEqual([stored.embedWrap, stored.embedLimit, stored.embedStripQuote, stored.linkCtrlClick, stored.linkDblClick, stored.linkLongPress, stored.linkTarget], ["80", "500", true, false, false, false, "sidebar"]);
  assert.deepEqual([stored.thumbRename, stored.openMode, stored.pasteMultiline, stored.autoShape, stored.selectionBar, stored.toolbarPins], ["never", "zen", "lines", true, false, '["a","b"]']);
  assert.equal(readSettings(fakeApi({ "paste-multiline": "lines" })).pasteMultiline, "lines");
  assert.equal(readSettings(fakeApi({ "paste-multiline": "one" })).pasteMultiline, "one");
  const bad = readSettings(fakeApi({
    "zoom-min": "1", "zoom-max": "999999", "dynamic-style": "zzz", "laser-length": 5, "embed-wrap": "-3", "embed-limit": "abc", "link-target": "x",
    "thumb-rename": "", "open-mode": null, "paste-multiline": "many", "toolbar-pins": "{not json", "dblclick-text": "weird",
  }));
  assert.deepEqual([bad.zoomMin, bad.zoomMax, bad.dynamicStyle, bad.laserLength, bad.embedWrap, bad.embedLimit, bad.linkTarget], ["10", "3000", "none", "medium", "0", "200", "main"]);
  assert.deepEqual([bad.thumbRename, bad.openMode, bad.pasteMultiline, bad.toolbarPins, bad.dblclickText], ["always", "edit", "ask", "[]", true]);
  assert.equal(readSettings(fakeApi({ "toolbar-pins": '{"a":1}' })).toolbarPins, "[]");
  assert.equal(readSettings(fakeApi({ "zoom-min": "500" })).zoomMin, "100");
  assert.equal(readSettings(fakeApi({ "zoom-max": "5" })).zoomMax, "100");
});

test("canvas preference settings: initializeSettings writes the new defaults and the Depot panel lists them, but not the stored-only pins", async () => {
  const api = fakeApi();
  await initializeSettings(api);
  assert.equal(api.store["zoom-max"], "3000");
  assert.equal(api.store["dblclick-text"], true);
  assert.equal(api.store["toolbar-pins"], "[]");
  assert.equal(api.store["embed-limit"], "200");
  const items = createSettingsPanel().settings;
  for (const id of [
    "dblclick-text", "canvas-menu", "wheel-invert", "fit-on-open", "fit-on-resize", "zoom-min", "zoom-max", "dynamic-style", "laser-length", "embed-wrap",
    "embed-limit", "embed-strip-quote", "link-ctrl-click", "link-dbl-click", "link-long-press", "link-target", "thumb-rename", "open-mode", "paste-multiline",
    "auto-shape", "selection-bar",
  ]) assert.ok(items.some((x) => x.id === id), id);
  assert.equal(items.some((x) => x.id === "toolbar-pins"), false);
  assert.deepEqual(items.find((x) => x.id === "dynamic-style").action.items, ["none", "colourful", "grey"]);
  assert.equal(new Set(items.map((x) => x.id)).size, items.length, "no duplicate panel ids");
});

test("fitToContent fits without animation and reports false when it cannot", () => {
  const calls = [];
  assert.equal(fitToContent({ scrollToContent: (...a) => calls.push(a) }), true);
  assert.deepEqual(calls, [[undefined, { fitToContent: true, animate: false }]]);
  assert.equal(fitToContent(null), false);
  assert.equal(fitToContent({}), false);
  const warn = console.warn;
  console.warn = () => {};
  try { assert.equal(fitToContent({ scrollToContent: () => { throw new Error("x"); } }), false); } finally { console.warn = warn; }
});
