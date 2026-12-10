import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  editTexPatch, formulasOffTheme, readTexForm, selectedFormula, svgSize, texColor, texImageElement, texOf, texPictureKey, texUrls, themeTexPatch,
} from "../src/model/extras-tex.js";
import { budget } from "./helpers-bench.js";

const form = { tex: "\\frac{a}{b}", display: true, fontSize: 20, color: "#e03131" };
const formula = (extra = {}) => ({
  ...baseElement("f1", "image", 100, 50, 80, 40), fileId: "file1", status: "saved", scale: [1, 1], crop: null,
  customData: { firebaseUrl: "https://x/old.svg", other: 1, plexusTex: { tex: "x^2", display: false, fontSize: 30, color: "#123456", width: 40, height: 20 } },
  ...extra,
});

test("svgSize reads the pixel size of the root svg", () => {
  assert.deepEqual(svgSize('<svg xmlns="x" width="94.03" height="41.04" viewBox="0 0 1 1"><g width="1"/></svg>'), { width: 94.03, height: 41.04 });
  assert.deepEqual(svgSize("<svg width='10px' height='5px'>"), { width: 10, height: 5 });
  assert.equal(svgSize('<svg width="4ex" height="2ex">'), null);
  assert.equal(svgSize('<svg width="0" height="5">'), null);
  assert.equal(svgSize(""), null);
  assert.equal(svgSize(null), null);
});

test("texColor keeps hex colours and falls back to ink", () => {
  assert.equal(texColor("#E03131"), "#e03131");
  assert.equal(texColor("#abc"), "#abc");
  assert.equal(texColor("transparent"), "#1e1e1e");
  assert.equal(texColor("red"), "#1e1e1e");
  assert.equal(texColor(undefined), "#1e1e1e");
});

test("readTexForm trims, clamps and rejects", () => {
  assert.deepEqual(readTexForm({ tex: "  x ", display: false, fontSize: "500", color: "#fff" }), { tex: "x", display: false, fontSize: 200, color: "#fff" });
  assert.equal(readTexForm({ tex: "x", fontSize: 1 }).fontSize, 8);
  assert.equal(readTexForm({ tex: "x", fontSize: 20.6 }).fontSize, 21);
  assert.equal(readTexForm({ tex: "x", fontSize: 20 }).display, true);
  assert.equal(readTexForm({ tex: "  ", fontSize: 20 }).error, "Type a formula first");
  assert.equal(readTexForm({ tex: "x", fontSize: "abc" }).error, "Size needs a number");
  assert.equal(readTexForm({ tex: "x".repeat(5001), fontSize: 20 }).error, "That formula is too long");
});

test("texOf reads a stored formula and ignores anything else", () => {
  assert.deepEqual(texOf(formula()), { tex: "x^2", display: false, fontSize: 30, color: "#123456", width: 40, height: 20, renderer: null, theme: "light", urls: {} });
  assert.equal(texOf({ ...formula(), isDeleted: true }), null);
  assert.equal(texOf({ ...formula(), type: "rectangle" }), null);
  assert.equal(texOf({ ...formula(), customData: { plexusTex: { tex: "  " } } }), null);
  assert.equal(texOf({ ...formula(), customData: null }), null);
  assert.equal(texOf(null), null);
  const odd = texOf({ ...formula(), customData: { plexusTex: { tex: "y", fontSize: "big", width: -1 } } });
  assert.deepEqual([odd.fontSize, odd.width, odd.display, odd.color], [20, null, true, "#1e1e1e"]);
});

test("texImageElement centres the image and stores the TeX", () => {
  const el = texImageElement({ id: "e1", fileId: "f1", center: { x: 100, y: 100 }, size: { width: 80, height: 40 }, form, url: "https://x/f.svg" });
  assert.equal(el.type, "image");
  assert.deepEqual([el.x, el.y, el.width, el.height], [60, 80, 80, 40]);
  assert.equal(el.fileId, "f1");
  assert.equal(el.status, "saved");
  assert.deepEqual(el.scale, [1, 1]);
  assert.deepEqual(el.customData, { firebaseUrl: "https://x/f.svg", plexusTex: { tex: "\\frac{a}{b}", display: true, fontSize: 20, color: "#e03131", width: 80, height: 40 } });
  const noUrl = texImageElement({ id: "e1", fileId: "f1", center: { x: NaN, y: 0 }, size: { width: 10, height: 10 }, form });
  assert.equal(noUrl.customData.firebaseUrl, undefined);
  assert.equal(noUrl.x, -5);
  assert.equal(texImageElement({ id: "e1", fileId: "f1", size: { width: 0, height: 10 }, form }), null);
  assert.equal(texImageElement({ id: "", fileId: "f1", size: { width: 1, height: 10 }, form }), null);
});

test("editTexPatch keeps the corner, keeps the user's scale, swaps the file and the upload", () => {
  const el = formula();
  const before = structuredClone(el);
  const patch = editTexPatch(el, { fileId: "file2", size: { width: 60, height: 30 }, form, url: "https://x/new.svg" });
  assert.deepEqual(el, before, "input not mutated");
  assert.equal(patch.x, undefined, "the corner stays");
  assert.equal(patch.fileId, "file2");
  assert.deepEqual([patch.width, patch.height], [120, 60], "the element was twice its picture size, so it stays twice");
  assert.deepEqual(patch.customData, { other: 1, firebaseUrl: "https://x/new.svg", plexusTex: { tex: "\\frac{a}{b}", display: true, fontSize: 20, color: "#e03131", width: 60, height: 30 } });
  const noUpload = editTexPatch(el, { fileId: "file2", size: { width: 60, height: 30 }, form });
  assert.equal(noUpload.customData.firebaseUrl, undefined, "the old upload no longer matches the picture");
  const unknown = editTexPatch({ ...el, customData: { plexusTex: { tex: "y" } } }, { fileId: "f", size: { width: 10, height: 5 }, form });
  assert.deepEqual([unknown.width, unknown.height], [10, 5]);
  assert.equal(editTexPatch(el, { fileId: "f", size: { width: NaN, height: 5 }, form }), null);
  for (const n of [patch.width, patch.height]) assert.ok(Number.isFinite(n));
});

test("texImageElement and editTexPatch record the renderer, the theme and that theme's upload", () => {
  const el = texImageElement({ id: "e1", fileId: "f1", size: { width: 80, height: 40 }, form, url: "https://x/f.svg", renderer: "roam", theme: "dark" });
  assert.deepEqual(el.customData.plexusTex, { tex: "\\frac{a}{b}", display: true, fontSize: 20, color: "#e03131", width: 80, height: 40, renderer: "roam", theme: "dark", urls: { dark: "https://x/f.svg" } });
  const old = formula({ customData: { firebaseUrl: "https://x/old.svg", plexusTex: { tex: "x", width: 40, height: 20, theme: "light", urls: { light: "https://x/old.svg", dark: "https://x/oldd.svg" } } } });
  const patch = editTexPatch(old, { fileId: "f2", size: { width: 40, height: 20 }, form, url: "https://x/new.svg", renderer: "extras", theme: "light" });
  assert.deepEqual(patch.customData.plexusTex.urls, { light: "https://x/new.svg" }, "the edited TeX drops the other theme's picture");
  assert.equal(patch.customData.plexusTex.renderer, "extras");
  const odd = texImageElement({ id: "e1", fileId: "f1", size: { width: 8, height: 4 }, form, renderer: "mathjax", theme: "blue" });
  assert.deepEqual(Object.keys(odd.customData.plexusTex).sort(), ["color", "display", "fontSize", "height", "tex", "width"]);
});

test("texUrls keeps http(s) addresses per theme only", () => {
  assert.deepEqual(texUrls({ light: "https://a", dark: "javascript:x", blue: "https://b" }), { light: "https://a" });
  assert.deepEqual(texUrls(null), {});
});

test("themeTexPatch swaps the picture in place, keeps the scale and the TeX, and keeps both themes' uploads", () => {
  const el = formula();
  const before = structuredClone(el);
  const patch = themeTexPatch(el, { fileId: "dark1", size: { width: 40, height: 20 }, theme: "dark", url: "https://x/dark.svg", renderer: "roam" });
  assert.deepEqual(el, before, "input not mutated");
  assert.equal(patch.x, undefined, "the corner stays");
  assert.deepEqual([patch.fileId, patch.width, patch.height], ["dark1", 80, 40], "twice its picture, as before");
  assert.equal(patch.customData.firebaseUrl, "https://x/dark.svg");
  assert.equal(patch.customData.other, 1);
  assert.deepEqual(patch.customData.plexusTex, {
    tex: "x^2", display: false, fontSize: 30, color: "#123456", width: 40, height: 20, theme: "dark", renderer: "roam",
    urls: { light: "https://x/old.svg", dark: "https://x/dark.svg" },
  });
  const back = themeTexPatch({ ...el, ...patch }, { fileId: "file1", size: { width: 40, height: 20 }, theme: "light", url: "https://x/old.svg" });
  assert.equal(back.customData.plexusTex.theme, "light");
  assert.deepEqual(back.customData.plexusTex.urls, { light: "https://x/old.svg", dark: "https://x/dark.svg" });
  const local = themeTexPatch(formula({ customData: { plexusTex: { tex: "y", width: 10, height: 5 } } }), { fileId: "f", size: { width: 10, height: 5 }, theme: "dark" });
  assert.equal(local.customData.firebaseUrl, undefined);
  assert.equal(local.customData.plexusTex.urls, undefined);
  assert.equal(themeTexPatch(el, { fileId: "f", size: { width: 1, height: 1 }, theme: "blue" }), null);
  assert.equal(themeTexPatch(baseElement("r", "rectangle", 0, 0, 1, 1), { fileId: "f", size: { width: 1, height: 1 }, theme: "dark" }), null);
});

test("formulasOffTheme lists formulas drawn for the other theme; before 0.40 counts as light", () => {
  const light = formula();
  const dark = formula({ id: "f2", customData: { plexusTex: { tex: "y", theme: "dark" } } });
  const gone = formula({ id: "f3", isDeleted: true });
  const plain = baseElement("r", "rectangle", 0, 0, 1, 1);
  assert.deepEqual(formulasOffTheme([light, dark, gone, plain], "dark").map((e) => e.id), ["f1"]);
  assert.deepEqual(formulasOffTheme([light, dark, gone, plain], "light").map((e) => e.id), ["f2"]);
  assert.deepEqual(formulasOffTheme(undefined, "dark"), []);
});

test("formulasOffTheme: a 5,000 element scan is linear and fast", () => {
  const scene = Array.from({ length: 5000 }, (_, i) => (i % 50 ? baseElement(`r${i}`, "rectangle", i, i, 5, 5) : formula({ id: `f${i}` })));
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    assert.equal(formulasOffTheme(scene, "dark").length, 100);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(20), `took ${best} ms`);
});

test("texPictureKey separates renderer, size, ink and TeX", () => {
  const f = { tex: "x", display: true, fontSize: 20 };
  const keys = new Set([
    texPictureKey(f, "#000000", "roam"), texPictureKey(f, "#000000", "extras"), texPictureKey(f, "#d3d3d3", "roam"),
    texPictureKey({ ...f, fontSize: 21 }, "#000000", "roam"), texPictureKey({ ...f, display: false }, "#000000", "roam"), texPictureKey({ ...f, tex: "y" }, "#000000", "roam"),
  ]);
  assert.equal(keys.size, 6);
});

test("selectedFormula: exactly one unlocked formula", () => {
  assert.equal(selectedFormula([formula()]).id, "f1");
  assert.equal(selectedFormula([formula(), formula({ id: "f2" })]), null);
  assert.equal(selectedFormula([formula({ locked: true })]), null);
  assert.equal(selectedFormula([baseElement("r", "rectangle", 0, 0, 1, 1)]), null);
  assert.equal(selectedFormula([]), null);
  assert.equal(selectedFormula(undefined), null);
});
