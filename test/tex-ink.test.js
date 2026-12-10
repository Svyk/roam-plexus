import assert from "node:assert/strict";
import test from "node:test";

import { darkInk, formatColor, inkFor, parseColor, themeOf } from "../src/model/tex-ink.js";

test("parseColor reads hex, rgb, rgba and transparent; refuses the rest", () => {
  assert.deepEqual(parseColor("#fff"), { r: 1, g: 1, b: 1, a: 1 });
  assert.deepEqual(parseColor("#FF0000"), { r: 1, g: 0, b: 0, a: 1 });
  assert.equal(parseColor("#00000080").a.toFixed(2), "0.50");
  assert.deepEqual(parseColor("rgb(255, 0, 0)"), { r: 1, g: 0, b: 0, a: 1 });
  assert.equal(parseColor("rgba(0, 0, 0, 0.25)").a, 0.25);
  assert.equal(parseColor("rgb(0 0 0 / 50%)").a, 0.5);
  assert.deepEqual(parseColor("transparent"), { r: 0, g: 0, b: 0, a: 0 });
  for (const bad of ["red", "", null, undefined, "#12", "rgb(a, b, c)", "hsl(0, 0%, 0%)"]) assert.equal(parseColor(bad), null, String(bad));
});

test("formatColor writes hex, rgba or transparent", () => {
  assert.equal(formatColor({ r: 1, g: 0.5, b: 0 }), "#ff8000");
  assert.equal(formatColor({ r: 0, g: 0, b: 0, a: 0.5 }), "rgba(0, 0, 0, 0.5)");
  assert.equal(formatColor({ r: 0, g: 0, b: 0, a: 0 }), "transparent");
});

test("darkInk follows invert(93%) hue-rotate(180deg): greys invert, colours keep their hue", () => {
  assert.equal(darkInk("#1e1e1e"), "#d3d3d3");
  assert.equal(darkInk("#ffffff"), "#121212");
  assert.equal(darkInk("#000000"), "#ededed");
  assert.equal(darkInk("#ff0000"), "#ff9090", "red stays red, lighter");
  assert.equal(darkInk("rgba(30, 30, 30, 0.5)"), "rgba(211, 211, 211, 0.5)");
  assert.equal(darkInk("transparent"), "transparent");
  assert.equal(darkInk("nope"), null);
});

test("inkFor: light keeps the colour, dark gives the stroke's look; unknown colours pass through", () => {
  assert.equal(inkFor("#E03131", "light"), "#e03131");
  assert.equal(inkFor("#abc", "light"), "#aabbcc");
  assert.equal(inkFor("rgb(30, 30, 30)", "light"), "#1e1e1e");
  assert.equal(inkFor("#1e1e1e", "dark"), "#d3d3d3");
  assert.equal(inkFor("red", "dark"), "red");
  for (const c of ["#1971c2", "#2f9e44", "#f08c00", "#e03131", "#1e1e1e", "#ffffff"]) assert.match(inkFor(c, "dark"), /^#[0-9a-f]{6}$/);
});

test("themeOf: dark or light", () => {
  assert.equal(themeOf("dark"), "dark");
  for (const v of ["light", undefined, null, "DARK"]) assert.equal(themeOf(v), "light");
});
