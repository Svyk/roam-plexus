import assert from "node:assert/strict";
import test from "node:test";

import {
  NATIVE_MAX_ZOOM, NATIVE_MIN_ZOOM, TINT_VARS, clampZoomPatch, hslToHex, invertedWheelPatch, limitsAreNative, parseColour, rgbToHsl,
  shouldRefit, tintModeOf, tintVars, viewMoved, viewOf, zoomLimits, zoomOf,
} from "../src/model/canvas-prefs-tools.js";

const state = (extra = {}) => ({ zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, width: 800, height: 600, ...extra });
const finite = (patch) => [patch.zoom.value, patch.scrollX, patch.scrollY].every(Number.isFinite);
// The scene point under a viewport point, before and after a patch.
const sceneAt = (st, px, py) => [px / zoomOf(st) - st.scrollX, py / zoomOf(st) - st.scrollY];

test("zoomOf reads a number, an object, or falls back to 1", () => {
  assert.equal(zoomOf({ zoom: 2 }), 2);
  assert.equal(zoomOf({ zoom: { value: 0.5 } }), 0.5);
  for (const bad of [null, {}, { zoom: 0 }, { zoom: -1 }, { zoom: { value: NaN } }, { zoom: "x" }]) assert.equal(zoomOf(bad), 1);
});

test("zoomLimits turns percents into factors and falls back to native on a bad or crossed pair", () => {
  assert.deepEqual(zoomLimits(25, 800), { lo: 0.25, hi: 8 });
  assert.deepEqual(zoomLimits(10, 3000), { lo: NATIVE_MIN_ZOOM, hi: NATIVE_MAX_ZOOM });
  assert.deepEqual(zoomLimits(1, 99999), { lo: NATIVE_MIN_ZOOM, hi: NATIVE_MAX_ZOOM });
  assert.deepEqual(zoomLimits("abc", null), { lo: NATIVE_MIN_ZOOM, hi: NATIVE_MAX_ZOOM });
  assert.deepEqual(zoomLimits(100, 100), { lo: 1, hi: 1 });
  assert.equal(limitsAreNative(10, 3000), true);
  assert.equal(limitsAreNative(undefined, undefined), true);
  assert.equal(limitsAreNative(20, 3000), false);
  assert.equal(limitsAreNative(10, 800), false);
});

test("clampZoomPatch returns null inside the limits and keeps the viewport centre when it clamps", () => {
  assert.equal(clampZoomPatch(state({ zoom: { value: 1 } }), 25, 800), null);
  assert.equal(clampZoomPatch(state({ zoom: { value: 8 } }), 25, 800), null);
  const st = state({ zoom: { value: 20 }, scrollX: -100, scrollY: 40 });
  const patch = clampZoomPatch(st, 25, 800);
  assert.equal(patch.zoom.value, 8);
  assert.ok(finite(patch));
  const after = { ...st, zoom: patch.zoom, scrollX: patch.scrollX, scrollY: patch.scrollY };
  const before = sceneAt(st, 400, 300);
  const now = sceneAt(after, 400, 300);
  assert.ok(Math.abs(before[0] - now[0]) < 1e-6 && Math.abs(before[1] - now[1]) < 1e-6);
  const low = clampZoomPatch(state({ zoom: { value: 0.1 } }), 25, 800);
  assert.equal(low.zoom.value, 0.25);
  assert.equal(st.zoom.value, 20, "input is not changed");
});

test("clampZoomPatch copes with missing size and a missing state", () => {
  assert.ok(finite(clampZoomPatch({ zoom: 50 }, 10, 100) ?? { zoom: { value: 1 }, scrollX: 0, scrollY: 0 }));
  const patch = clampZoomPatch({ zoom: 50 }, 10, 100);
  assert.equal(patch.zoom.value, 1);
  assert.ok(finite(patch));
  assert.equal(clampZoomPatch(undefined, 10, 100), null);
});

test("invertedWheelPatch zooms in when the wheel moves down, out when it moves up, and keeps the cursor point fixed", () => {
  const st = state({ zoom: { value: 1 }, scrollX: 20, scrollY: -30, offsetLeft: 10, offsetTop: 5 });
  const down = invertedWheelPatch(st, 300, 200, 10);
  assert.ok(down.zoom.value > 1, "native zoom goes out on a positive delta, so the inverted one goes in");
  assert.ok(Math.abs(down.zoom.value - 1.1) < 1e-9);
  assert.ok(finite(down));
  const after = { ...st, zoom: down.zoom, scrollX: down.scrollX, scrollY: down.scrollY };
  const a = sceneAt(st, 290, 195);
  const b = sceneAt(after, 290, 195);
  assert.ok(Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6);
  const up = invertedWheelPatch(st, 300, 200, -10);
  assert.ok(Math.abs(up.zoom.value - 0.9) < 1e-9);
});

test("invertedWheelPatch caps the step at 10, respects the limits, and ignores zero or bad input", () => {
  const big = invertedWheelPatch(state(), 100, 100, 5000);
  assert.ok(Math.abs(big.zoom.value - 1.1) < 1e-9);
  assert.equal(invertedWheelPatch(state(), 100, 100, 0), null);
  assert.equal(invertedWheelPatch(state(), NaN, 100, 5), null);
  assert.equal(invertedWheelPatch(state(), 100, 100, "abc"), null);
  assert.equal(invertedWheelPatch(state({ zoom: { value: 8 } }), 100, 100, 10, { minPct: 25, maxPct: 800 }), null);
  assert.equal(invertedWheelPatch(state({ zoom: { value: 0.25 } }), 100, 100, -10, { minPct: 25, maxPct: 800 }), null);
  const near = invertedWheelPatch(state({ zoom: { value: 7.95 } }), 100, 100, 10, { minPct: 25, maxPct: 800 });
  assert.equal(near.zoom.value, 8);
});

test("viewMoved and shouldRefit compare the camera with the last fit", () => {
  const st = state({ scrollX: 10, scrollY: 20, zoom: { value: 0.5 } });
  const base = viewOf(st);
  assert.deepEqual(base, { scrollX: 10, scrollY: 20, zoom: 0.5 });
  assert.equal(viewMoved(base, st), false);
  assert.equal(viewMoved(base, { ...st, scrollX: 10.3 }), false, "sub-pixel drift is not a pan");
  assert.equal(viewMoved(base, { ...st, scrollX: 14 }), true);
  assert.equal(viewMoved(base, { ...st, zoom: { value: 0.6 } }), true);
  assert.equal(viewMoved(null, st), true);
  assert.equal(shouldRefit({ enabled: true, base, state: st }), true);
  assert.equal(shouldRefit({ enabled: false, base, state: st }), false);
  assert.equal(shouldRefit({ enabled: true, base: null, state: st }), false);
  assert.equal(shouldRefit({ enabled: true, base, state: { ...st, scrollY: 99 } }), false);
});

test("parseColour reads hex and rgb, and rejects transparent, names and junk", () => {
  assert.deepEqual(parseColour("#fff"), [255, 255, 255]);
  assert.deepEqual(parseColour("#1e1e1e"), [30, 30, 30]);
  assert.deepEqual(parseColour("rgb(10, 20, 30)"), [10, 20, 30]);
  assert.deepEqual(parseColour("rgba(10,20,30,0.5)"), [10, 20, 30]);
  assert.equal(parseColour("rgba(10,20,30,0)"), null);
  for (const bad of ["transparent", "red", "", null, undefined, "#12", "#ggg"]) assert.equal(parseColour(bad), null);
  assert.deepEqual(parseColour("rgb(999, 0, 0)"), [255, 0, 0]);
});

test("rgb to hsl to hex round trips for primary and grey colours", () => {
  for (const hex of ["#ff0000", "#00ff00", "#0000ff", "#808080", "#ffffff", "#000000", "#c8a020"]) {
    const { h, s, l } = rgbToHsl(parseColour(hex));
    assert.equal(hslToHex({ h, s, l }), hex);
  }
  assert.equal(rgbToHsl([128, 128, 128]).s, 0);
});

test("tintVars: grey drops all colour, colourful keeps the hue, light and dark themes pick different lightness", () => {
  const grey = tintVars("#ffd8a8", "grey");
  assert.deepEqual(Object.keys(grey), [...TINT_VARS]);
  for (const value of Object.values(grey)) {
    const [r, g, b] = parseColour(value);
    assert.ok(r === g && g === b, value);
  }
  const colour = tintVars("#ffd8a8", "colourful");
  const hue = rgbToHsl(parseColour("#ffd8a8")).h;
  for (const value of Object.values(colour)) {
    const hsl = rgbToHsl(parseColour(value));
    assert.ok(Math.abs(hsl.h - hue) < 6, `${value} hue ${hsl.h}`);
    assert.ok(hsl.s > 0.15);
  }
  const lightL = rgbToHsl(parseColour(colour["--island-bg-color"])).l;
  const dark = tintVars("#ffd8a8", "colourful", { dark: true });
  const darkL = rgbToHsl(parseColour(dark["--island-bg-color"])).l;
  assert.ok(lightL > 0.9 && darkL < 0.3);
  const ordered = ["--color-surface-lowest", "--color-surface-low", "--color-surface-mid", "--color-surface-high"].map((n) => rgbToHsl(parseColour(colour[n])).l);
  assert.ok(ordered[0] > ordered[1] && ordered[1] > ordered[2] && ordered[2] > ordered[3], "surfaces get darker from lowest to high");
});

test("tintVars: a white or grey background has no hue to take, and off, transparent or bad input set nothing", () => {
  const white = tintVars("#ffffff", "colourful");
  for (const value of Object.values(white)) {
    const [r, g, b] = parseColour(value);
    assert.ok(r === g && g === b);
  }
  assert.equal(tintVars("#ffd8a8", "none"), null);
  assert.equal(tintVars("#ffd8a8", "bogus"), null);
  assert.equal(tintVars("transparent", "grey"), null);
  assert.equal(tintVars(undefined, "grey"), null);
  assert.equal(tintModeOf("grey"), "grey");
  assert.equal(tintModeOf("nope"), "none");
  assert.equal(tintModeOf(undefined), "none");
});
