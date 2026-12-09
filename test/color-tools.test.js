import assert from "node:assert/strict";
import test from "node:test";

import { alpha, cm, contrast, darken, desaturate, hslToRgb, lighten, luminance, mix, nameToHex, palette, parseColor, readable, rgbToHsl, saturate, toHex, toHslString, toRgbString } from "../src/model/color-tools.js";

test("parseColor reads hex, rgb, hsl, names and transparent", () => {
  assert.deepEqual(parseColor("#f00"), { r: 255, g: 0, b: 0, a: 1 });
  assert.deepEqual(parseColor("#1e1e1e"), { r: 30, g: 30, b: 30, a: 1 });
  assert.equal(parseColor("#ff000080").a.toFixed(2), "0.50");
  assert.deepEqual(parseColor("rgb(10, 20, 30)"), { r: 10, g: 20, b: 30, a: 1 });
  assert.deepEqual(parseColor("rgba(10 20 30 / 50%)"), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.deepEqual(parseColor("rgb(100%, 0%, 0%)"), { r: 255, g: 0, b: 0, a: 1 });
  assert.deepEqual(parseColor("hsl(120, 100%, 50%)"), { r: 0, g: 255, b: 0, a: 1 });
  assert.deepEqual(parseColor("hsl(0.5turn 100% 50%)"), { r: 0, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor("Rebeccapurple"), { r: 102, g: 51, b: 153, a: 1 });
  assert.deepEqual(parseColor("transparent"), { r: 0, g: 0, b: 0, a: 0 });
  assert.deepEqual(parseColor({ r: 300, g: -4, b: 5.4 }), { r: 255, g: 0, b: 5, a: 1 });
});

test("parseColor returns null for anything it cannot read and never throws", () => {
  for (const bad of ["", "#12", "#gggggg", "rgb(1,2)", "rgb(a,b,c)", "hsl(x 1 2)", "notacolour", null, undefined, 5, {}, [], "x".repeat(200), "rgb(NaN,1,1)", { r: NaN, g: 0, b: 0 }]) {
    assert.equal(parseColor(bad), null, String(bad));
  }
});

test("hex, rgb and hsl output", () => {
  assert.equal(toHex("red"), "#ff0000");
  assert.equal(toHex("rgba(255, 0, 0, 0.5)"), "#ff000080");
  assert.equal(toHex("nope"), null);
  assert.equal(toRgbString("#0a141e"), "rgb(10, 20, 30)");
  assert.equal(toRgbString("rgba(10,20,30,0.25)"), "rgba(10, 20, 30, 0.25)");
  assert.equal(toHslString("#00ff00"), "hsl(120, 100%, 50%)");
  assert.equal(toHslString("#808080"), "hsl(0, 0%, 50%)");
  assert.equal(nameToHex(" Teal "), "#008080");
  assert.equal(nameToHex("nothing"), null);
  assert.equal(nameToHex(3), null);
});

test("hsl and rgb conversions round trip", () => {
  for (const hex of ["#e03131", "#1971c2", "#2f9e44", "#f08c00", "#868e96", "#000000", "#ffffff"]) {
    const c = parseColor(hex);
    const { h, s, l } = rgbToHsl(c.r, c.g, c.b);
    const back = hslToRgb(h, s, l);
    assert.ok(Math.abs(back.r - c.r) <= 1 && Math.abs(back.g - c.g) <= 1 && Math.abs(back.b - c.b) <= 1, hex);
  }
  assert.equal(rgbToHsl(NaN, 0, 0), null);
  assert.equal(hslToRgb(0, Infinity, 0.5), null);
  assert.deepEqual(hslToRgb(720, 1, 0.5), { r: 255, g: 0, b: 0 });
});

test("lighten, darken, saturate, desaturate move one HSL channel and clamp", () => {
  assert.equal(lighten("#808080", 0.1), "#9a9a9a");
  assert.equal(darken("#808080", 0.1), "#676767");
  assert.equal(lighten("#fafafa", 0.5), "#ffffff");
  assert.equal(darken("#050505", 0.5), "#000000");
  assert.equal(desaturate("#ff0000", 1), "#808080");
  assert.equal(toHex(saturate("#bf4040", 1)), "#ff0000");
  assert.equal(lighten("#808080", NaN), null);
  assert.equal(lighten("nope", 0.1), null);
  assert.equal(lighten("rgba(128,128,128,0.5)", 0.1), "#9a9a9a80");
});

test("mix and alpha", () => {
  assert.equal(mix("#000000", "#ffffff"), "#808080");
  assert.equal(mix("#ff0000", "#0000ff", 0), "#ff0000");
  assert.equal(mix("#ff0000", "#0000ff", 1), "#0000ff");
  assert.equal(mix("#ff0000", "#0000ff", 5), "#0000ff");
  assert.equal(mix("#ff0000", "nope"), null);
  assert.equal(mix("#ff0000", "#0000ff", Infinity), null);
  assert.equal(alpha("#ff0000", 0.5), "#ff000080");
  assert.equal(alpha("#ff0000", 2), "#ff0000");
  assert.equal(alpha("#ff0000", NaN), null);
});

test("luminance, contrast and readable follow WCAG", () => {
  assert.equal(luminance("#000000"), 0);
  assert.ok(Math.abs(luminance("#ffffff") - 1) < 1e-9);
  assert.ok(Math.abs(contrast("#000000", "#ffffff") - 21) < 1e-9);
  assert.equal(contrast("#777777", "#777777"), 1);
  assert.equal(contrast("#fff", "nope"), null);
  assert.equal(readable("#1e1e1e"), "#ffffff");
  assert.equal(readable("#fff9db"), "#1e1e1e");
  assert.equal(readable("#ffffff", { light: "#eeeeee", dark: "#222222" }), "#222222");
  assert.equal(readable("nope"), null);
});

test("cm chains and returns null for a bad colour", () => {
  const c = cm("#808080");
  assert.equal(c.lighten(0.1).stringHEX(), "#9a9a9a");
  assert.equal(c.darken(0.1).lighten(0.1).stringHEX(), "#818181");
  assert.equal(c.alphaTo(0.5).stringHEX(), "#80808080");
  assert.equal(c.mix("#ffffff").stringHEX(), "#c0c0c0");
  assert.equal(c.stringRGB(), "rgb(128, 128, 128)");
  assert.equal(c.stringHSL(), "hsl(0, 0%, 50%)");
  assert.ok(c.contrast("#ffffff") > 3);
  assert.ok(Object.isFrozen(c));
  assert.equal(c.lighten(NaN), null);
  assert.equal(cm("nope"), null);
});

test("palette gives the picker colours and fresh arrays", () => {
  assert.equal(palette("sky"), null);
  const canvas = palette("canvas");
  assert.deepEqual(canvas.picks, ["#ffffff", "#f8f9fa", "#f5faff", "#fffce8", "#fdf8f6"]);
  assert.deepEqual(canvas.shades, {});
  const stroke = palette("stroke");
  assert.equal(stroke.picks[0], "#1e1e1e");
  assert.equal(stroke.shades.red.length, 5);
  assert.deepEqual(stroke.shades.black, ["#1e1e1e"]);
  const fill = palette("fill");
  assert.equal(fill.picks[0], "transparent");
  assert.deepEqual(fill.shades.transparent, ["transparent"]);
  fill.picks.push("x");
  fill.shades.red.push("x");
  assert.equal(palette("fill").picks.length, 5);
  assert.equal(palette("fill").shades.red.length, 5);
  for (const kind of ["canvas", "fill", "stroke"]) {
    for (const c of palette(kind).picks) assert.ok(c === "transparent" || parseColor(c), c);
  }
});
