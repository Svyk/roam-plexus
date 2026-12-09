import assert from "node:assert/strict";
import test from "node:test";

import { fitZoomFactor, themeFlip } from "../src/model/canvas-prefs-tools.js";
import { wantsPenOnOpen } from "../src/model/pen-tools.js";
import { applyCanvasPrefs, fitOptions, fitToContent } from "../src/host/canvas-prefs.js";
import {
  SETTING_IDS, createSettingsPanel, gestureKeysOf, initializeSettings, readSettings, zoomStepOf,
} from "../src/settings.js";

const fakeApi = (init = {}) => {
  const store = { ...init };
  return { store, settings: { get: (id) => store[id], set: async (id, v) => { store[id] = v; } } };
};

test("fitZoomFactor: percent to factor, blank and junk mean 100%, extremes clamp to 10% and 3000%", () => {
  assert.equal(fitZoomFactor("100"), 1);
  assert.equal(fitZoomFactor("250"), 2.5);
  assert.equal(fitZoomFactor(undefined), 1);
  assert.equal(fitZoomFactor(""), 1);
  assert.equal(fitZoomFactor("abc"), 1);
  assert.equal(fitZoomFactor("1"), 0.1);
  assert.equal(fitZoomFactor("999999"), 30);
  assert.equal(fitZoomFactor(NaN), 1);
  assert.equal(fitZoomFactor(Infinity), 1);
});

test("themeFlip: only a real flip of the host, only when enabled, never to the theme already shown", () => {
  assert.equal(themeFlip({ enabled: true, lastDark: false, nowDark: true, appTheme: "light" }), "dark");
  assert.equal(themeFlip({ enabled: true, lastDark: true, nowDark: false, appTheme: "dark" }), "light");
  assert.equal(themeFlip({ enabled: false, lastDark: false, nowDark: true, appTheme: "light" }), null);
  assert.equal(themeFlip({ enabled: true, lastDark: true, nowDark: true, appTheme: "light" }), null);
  assert.equal(themeFlip({ enabled: true, lastDark: false, nowDark: true, appTheme: "dark" }), null);
  assert.equal(themeFlip({ enabled: true, lastDark: undefined, nowDark: false, appTheme: "dark" }), null);
});

test("wantsPenOnOpen: never, touch (coarse pointer or pen), always", () => {
  assert.equal(wantsPenOnOpen("never", { coarse: true, pen: true }), false);
  assert.equal(wantsPenOnOpen(undefined, { coarse: true }), false);
  assert.equal(wantsPenOnOpen("always"), true);
  assert.equal(wantsPenOnOpen("touch", { coarse: true }), true);
  assert.equal(wantsPenOnOpen("touch", { pen: true }), true);
  assert.equal(wantsPenOnOpen("touch", {}), false);
  assert.equal(wantsPenOnOpen("touch"), false);
  assert.equal(wantsPenOnOpen("weird", { coarse: true }), false);
});

test("fitOptions and fitToContent pass maxZoom only when it is a positive number", () => {
  assert.deepEqual(fitOptions(2), { fitToContent: true, animate: false, maxZoom: 2 });
  assert.deepEqual(fitOptions(undefined), { fitToContent: true, animate: false });
  assert.deepEqual(fitOptions(0), { fitToContent: true, animate: false });
  assert.deepEqual(fitOptions(NaN), { fitToContent: true, animate: false });
  const calls = [];
  assert.equal(fitToContent({ scrollToContent: (...a) => calls.push(a) }, { maxZoom: 1.5 }), true);
  assert.deepEqual(calls, [[undefined, { fitToContent: true, animate: false, maxZoom: 1.5 }]]);
  const open = [];
  const applied = applyCanvasPrefs({ state: {}, scrollToContent: (...a) => open.push(a) }, { fitOnOpen: true, fitZoomMax: 3 });
  assert.equal(applied.fit, true);
  assert.deepEqual(open, [[undefined, { fitToContent: true, animate: false, maxZoom: 3 }]]);
});

test("new settings: ids, defaults and normalisation", () => {
  const ids = {
    fitZoomMax: "fit-zoom-max", penOnOpen: "pen-on-open", offerFrameworks: "offer-frameworks", canvasFind: "canvas-find", zoomStep: "zoom-step",
    gestureKeys: "gesture-keys", pasteUrl: "paste-url", markerFrames: "marker-frames",
  };
  for (const [key, id] of Object.entries(ids)) assert.equal(SETTING_IDS[key], id, key);
  const d = readSettings(fakeApi());
  assert.deepEqual(
    [d.fitZoomMax, d.penOnOpen, d.offerFrameworks, d.canvasFind, d.zoomStep, d.gestureKeys, d.pasteUrl, d.markerFrames],
    ["100", "never", true, true, "", "{}", "ask", true],
  );
  const s = readSettings(fakeApi({
    "fit-zoom-max": "250", "pen-on-open": "touch", "offer-frameworks": false, "canvas-find": "false", "zoom-step": "12",
    "gesture-keys": '{"a":1}', "paste-url": "card", "marker-frames": "false",
  }));
  assert.deepEqual(
    [s.fitZoomMax, s.penOnOpen, s.offerFrameworks, s.canvasFind, s.zoomStep, s.gestureKeys, s.pasteUrl, s.markerFrames],
    ["250", "touch", false, false, "12", '{"a":1}', "card", false],
  );
  const bad = readSettings(fakeApi({
    "fit-zoom-max": "5", "pen-on-open": "x", "zoom-step": "abc", "gesture-keys": "[1]", "paste-url": "x",
  }));
  assert.deepEqual([bad.fitZoomMax, bad.penOnOpen, bad.zoomStep, bad.gestureKeys, bad.pasteUrl], ["10", "never", "", "{}", "ask"]);
  assert.equal(readSettings(fakeApi({ "fit-zoom-max": "99999" })).fitZoomMax, "3000");
  assert.equal(readSettings(fakeApi({ "fit-zoom-max": "" })).fitZoomMax, "100");
  assert.equal(readSettings(fakeApi({ "gesture-keys": "{oops" })).gestureKeys, "{}");
});

test("zoomStepOf: blank stays blank, otherwise a whole percent from 1 to 50", () => {
  assert.equal(zoomStepOf(""), "");
  assert.equal(zoomStepOf("  "), "");
  assert.equal(zoomStepOf(null), "");
  assert.equal(zoomStepOf("0"), "");
  assert.equal(zoomStepOf("-4"), "");
  assert.equal(zoomStepOf("7.6"), "8");
  assert.equal(zoomStepOf(500), "50");
  assert.equal(zoomStepOf("x"), "");
  assert.equal(gestureKeysOf({ a: 1 }), '{"a":1}');
  assert.equal(gestureKeysOf(null), "{}");
});

test("pasteMultiline: lines is the third value, and a stored each still reads as lines", () => {
  assert.equal(readSettings(fakeApi({ "paste-multiline": "lines" })).pasteMultiline, "lines");
  assert.equal(readSettings(fakeApi({ "paste-multiline": "each" })).pasteMultiline, "lines");
  assert.equal(readSettings(fakeApi({ "paste-multiline": "one" })).pasteMultiline, "one");
  assert.equal(readSettings(fakeApi({ "paste-multiline": "many" })).pasteMultiline, "ask");
  const row = createSettingsPanel().settings.find((x) => x.id === "paste-multiline");
  assert.deepEqual(row.action.items, ["ask", "one", "lines"]);
});

test("new settings: defaults are written on first run, Depot rows exist except the stored-only ones", async () => {
  const api = fakeApi();
  await initializeSettings(api);
  assert.deepEqual(
    ["fit-zoom-max", "pen-on-open", "offer-frameworks", "canvas-find", "zoom-step", "gesture-keys", "paste-url", "marker-frames"].map((id) => api.store[id]),
    ["100", "never", true, true, "", "{}", "ask", true],
  );
  const items = createSettingsPanel().settings;
  for (const id of ["fit-zoom-max", "pen-on-open", "offer-frameworks", "canvas-find", "zoom-step", "paste-url"]) assert.ok(items.some((x) => x.id === id), id);
  assert.equal(items.some((x) => x.id === "gesture-keys"), false);
  assert.equal(items.some((x) => x.id === "marker-frames"), false);
  assert.deepEqual(items.find((x) => x.id === "pen-on-open").action.items, ["never", "touch", "always"]);
  assert.deepEqual(items.find((x) => x.id === "paste-url").action.items, ["ask", "card", "text"]);
  assert.equal(new Set(items.map((x) => x.id)).size, items.length);
});
