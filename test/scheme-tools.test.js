import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { contrast } from "../src/model/color-tools.js";
import { baseElement } from "../src/model/embeds.js";
import {
  BUILTIN_SCHEMES, MAX_SAVED, addSaved, allSchemes, buildMapping, captureColours, cleanName, distinctColours, ensureContrast,
  findScheme, parseSaved, removeSaved, schemePatches, schemeSlots, serializeSaved,
} from "../src/model/scheme-tools.js";
import { parseColor, rgbToHsl } from "../src/model/style-tools.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 60), ...extra });
const finite = (v) => !JSON.stringify(v, (_k, x) => (typeof x === "number" && !Number.isFinite(x) ? "BAD" : x)).includes("BAD");

test("there are at least eight built-ins, each with light and dark slots that parse", () => {
  assert.ok(BUILTIN_SCHEMES.length >= 8);
  assert.equal(new Set(BUILTIN_SCHEMES.map((s) => s.id)).size, BUILTIN_SCHEMES.length);
  for (const s of BUILTIN_SCHEMES) {
    for (const dark of [false, true]) {
      const slots = schemeSlots(s, dark);
      assert.ok(slots.length >= 5, s.id);
      for (const c of slots) assert.ok(parseColor(c), `${s.id} ${c}`);
    }
  }
  assert.deepEqual(schemeSlots(null), []);
});

test("distinctColours orders by area covered, drops transparent and images, ignores alpha", () => {
  const big = el("a", "rectangle", { width: 400, height: 400, strokeColor: "#112233", backgroundColor: "#ff0000" });
  const small = el("b", "rectangle", { width: 10, height: 10, strokeColor: "#112233", backgroundColor: "transparent" });
  const img = el("i", "image", { strokeColor: "#abcdef" });
  const gone = el("g", "rectangle", { strokeColor: "#00ff00", isDeleted: true });
  const out = distinctColours([small, big, img, gone]);
  assert.deepEqual(out.map((c) => c.color), ["#ff0000", "#112233"]);
  assert.ok(out.every((c) => finite(c) && c.weight > 0));
  assert.deepEqual(distinctColours([]), []);
  assert.deepEqual(distinctColours(null), []);
});

test("buildMapping assigns slots in order, cycles, and keeps lightness on request", () => {
  const colours = [{ color: "#ff0000" }, { color: "#00ff00" }, { color: "#0000ff" }];
  const map = buildMapping(colours, ["#111111", "#eeeeee"]);
  assert.equal(map.get("#ff0000"), "#111111");
  assert.equal(map.get("#00ff00"), "#eeeeee");
  assert.equal(map.get("#0000ff"), "#111111");
  assert.equal(buildMapping(colours, []).size, 0);
  const kept = buildMapping([{ color: "#808080" }], ["#ff0000"], { keepLightness: true });
  const hsl = rgbToHsl(...Object.values(parseColor(kept.get("#808080"))).slice(0, 3));
  assert.ok(Math.abs(hsl.l - rgbToHsl(128, 128, 128).l) < 1);
  assert.ok(hsl.s > 90);
});

test("ensureContrast changes lightness only, reaching 4.5:1", () => {
  const fixed = ensureContrast("#cccccc", "#ffffff");
  assert.ok(contrast(fixed, "#ffffff") >= 4.5);
  const blue = ensureContrast("#8080ff", "#ffffff");
  assert.ok(contrast(blue, "#ffffff") >= 4.5);
  const hue = (c) => { const p = parseColor(c); return rgbToHsl(p.r, p.g, p.b).h; };
  assert.ok(Math.abs(hue(blue) - hue("#8080ff")) < 8);
  assert.equal(ensureContrast("#000000", "#ffffff"), "#000000");
  assert.ok(contrast(ensureContrast("#333333", "#1e1e1e"), "#1e1e1e") >= 4.5);
  assert.equal(ensureContrast("#777777", "not a colour"), ensureContrast("#777777", "#ffffff"));
});

test("schemePatches recolours, keeps transparent, skips locked and images, and does not mutate", () => {
  const a = el("a", "rectangle", { width: 300, height: 300, strokeColor: "#1e1e1e", backgroundColor: "#ffc9c9" });
  const b = el("b", "ellipse", { strokeColor: "#1e1e1e", backgroundColor: "transparent" });
  const locked = el("l", "rectangle", { strokeColor: "#1e1e1e", locked: true });
  const img = el("i", "image", { strokeColor: "#1e1e1e" });
  const before = JSON.stringify([a, b, locked, img]);
  const scheme = findScheme([], "blueprint");
  const p = schemePatches([a, b, locked, img], scheme, {});
  assert.equal(JSON.stringify([a, b, locked, img]), before);
  assert.ok(p.has("a") && p.has("b"));
  assert.ok(!p.has("l") && !p.has("i"));
  assert.equal(p.get("b").backgroundColor, undefined);
  assert.ok(finite([...p.values()]));
  assert.equal(schemePatches([], scheme, {}).size, 0);
});

test("text keeps 4.5:1 against its container, or against the canvas", () => {
  const box = el("box", "rectangle", { width: 200, height: 200, strokeColor: "#1e1e1e", backgroundColor: "#ffffff" });
  const bound = el("t", "text", { containerId: "box", strokeColor: "#1e1e1e", backgroundColor: "transparent" });
  const free = el("f", "text", { strokeColor: "#1e1e1e", backgroundColor: "transparent" });
  const scheme = findScheme([], "sepia");
  const all = [box, bound, free];
  const p = schemePatches(all, scheme, { canvas: "#ffffff", all });
  const newBox = p.get("box")?.backgroundColor ?? box.backgroundColor;
  assert.ok(contrast(p.get("t")?.strokeColor ?? bound.strokeColor, newBox) >= 4.5);
  assert.ok(contrast(p.get("f")?.strokeColor ?? free.strokeColor, "#ffffff") >= 4.5);
  const dark = schemePatches([free], findScheme([], "mono"), { dark: true, canvas: "#121212" });
  assert.ok(contrast(dark.get("f")?.strokeColor ?? free.strokeColor, "#121212") >= 4.5);
});

test("alpha on a colour survives the mapping", () => {
  const a = el("a", "rectangle", { strokeColor: "#1e1e1e", backgroundColor: "#ff000080" });
  const p = schemePatches([a], findScheme([], "ink"), {});
  assert.equal(p.get("a").backgroundColor.length, 9);
});

test("a 5,000 element apply finishes under 50 ms (best of 3)", () => {
  const colours = ["#1e1e1e", "#e03131", "#2f9e44", "#1971c2", "#f08c00", "#ffc9c9", "#b2f2bb"];
  const scene = [];
  for (let i = 0; i < 5000; i += 1) {
    scene.push(el(`e${i}`, i % 5 === 0 ? "text" : "rectangle", {
      width: 10 + (i % 90), height: 10 + (i % 40), strokeColor: colours[i % 5], backgroundColor: i % 3 ? colours[5 + (i % 2)] : "transparent",
      containerId: i % 5 === 0 && i > 0 ? `e${i - 1}` : null,
    }));
  }
  const scheme = findScheme([], "sunset");
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    const p = schemePatches(scene, scheme, { all: scene });
    best = Math.min(best, performance.now() - t);
    assert.ok(p.size > 4000);
  }
  assert.ok(best < budget(50), `took ${best}`);
});

test("captureColours lists colours in order of use, capped, without images or transparent", () => {
  const a = el("a", "rectangle", { strokeColor: "#111111", backgroundColor: "#222222" });
  const b = el("b", "rectangle", { strokeColor: "#222222", backgroundColor: "transparent" });
  const c = el("c", "image", { strokeColor: "#333333" });
  assert.deepEqual(captureColours([a, b, c]), ["#111111", "#222222"]);
  assert.deepEqual(captureColours([a], 1), ["#111111"]);
  assert.deepEqual(captureColours([]), []);
  assert.deepEqual(captureColours(null), []);
});

test("names are plain text of at most 40 characters", () => {
  assert.equal(cleanName("  <b>My   scheme</b>\n"), "b My scheme /b");
  assert.equal(cleanName("x".repeat(60)).length, 40);
  assert.equal(cleanName(null), "");
});

test("saved schemes: add, replace by name, refuse built-in names, cap at 40, remove, round trip", () => {
  let list = addSaved([], "Mine", ["#112233", "#445566"]);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].dark, list[0].light);
  list = addSaved(list, "mine", ["#aabbcc"]);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].light, ["#aabbcc"]);
  assert.equal(addSaved(list, "Sepia", ["#112233"]), null);
  assert.equal(addSaved(list, "", ["#112233"]), null);
  assert.equal(addSaved(list, "Empty", []), null);
  const back = parseSaved(serializeSaved(list));
  assert.deepEqual(back, list);
  assert.deepEqual(removeSaved(list, list[0].id), []);
  let full = [];
  for (let i = 0; i < MAX_SAVED; i += 1) full = addSaved(full, `S${i}`, ["#123456"]);
  assert.equal(full.length, MAX_SAVED);
  assert.equal(addSaved(full, "One more", ["#123456"]), null);
  assert.equal(allSchemes(full).length, BUILTIN_SCHEMES.length + MAX_SAVED);
});

test("parseSaved drops malformed storage and never throws", () => {
  for (const raw of ["", "not json", "{}", "null", "[1,2]", '[{"label":"x"}]', '[{"label":"","light":["#fff"]}]']) assert.deepEqual(parseSaved(raw), []);
  const ok = parseSaved('[{"label":"A","light":["#fff","zzz"]},{"label":"Sepia","light":["#fff"]}]');
  assert.equal(ok.length, 1);
  assert.deepEqual(ok[0].light, ["#ffffff"]);
});
