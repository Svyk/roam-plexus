import assert from "node:assert/strict";
import test from "node:test";

import {
  EXPORT_DEFAULTS, SCENE_KEYWORD, base64ToUtf8, exportAppState, exportFields, exportOptionChanges, hasSavedExport, isPng, mergeExport, pngInsertText,
  pngReadText, pngScale, pngWithScene, readChoice, readSceneFromImage, svgReadScene, svgSize, svgWithScene, utf8ToBase64,
} from "../src/model/export-tools.js";
import { importElements } from "../src/model/import-scene.js";
import { baseElement } from "../src/model/embeds.js";

const PNG_1X1 = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="5" height="5"/></svg>';
const scene = { type: "excalidraw", version: 2, elements: [{ ...baseElement("a", "rectangle", 0, 0, 10, 10) }], appState: {}, files: {} };

test("mergeExport: drawing options beat the last values, which beat the defaults", () => {
  assert.deepEqual(mergeExport(undefined, undefined), EXPORT_DEFAULTS);
  const last = { background: "transparent", padding: 4, scale: 3 };
  const merged = mergeExport({ padding: 30, theme: "dark" }, last);
  assert.equal(merged.padding, 30);
  assert.equal(merged.theme, "dark");
  assert.equal(merged.background, "transparent");
  assert.equal(merged.scale, 3);
  assert.equal(merged.scene, false);
  assert.equal(mergeExport({}, { format: "svg", scope: "selection" }).format, "svg");
});

test("mergeExport does not mutate the defaults", () => {
  mergeExport({ padding: 1 }, { scale: 4 });
  assert.equal(EXPORT_DEFAULTS.padding, 10);
  assert.ok(Object.isFrozen(EXPORT_DEFAULTS));
});

test("exportFields prefills, and offers the selection only when there is one", () => {
  const plain = exportFields({ ...EXPORT_DEFAULTS, scope: "selection" }, { hasSelection: false });
  assert.equal(plain.find((f) => f.key === "area").value, "all");
  assert.equal(plain.find((f) => f.key === "area").options.map((o) => o.value).join(","), "all,box");
  assert.equal(plain.some((f) => f.key === "output"), false);
  const withSel = exportFields({ ...EXPORT_DEFAULTS, scope: "selection", theme: "dark", padding: 7 }, { hasSelection: true, withOutput: true });
  assert.equal(withSel.find((f) => f.key === "area").value, "selection");
  assert.equal(withSel.find((f) => f.key === "theme").value, "dark");
  assert.equal(withSel.find((f) => f.key === "padding").value, 7);
  assert.equal(withSel.some((f) => f.key === "output"), true);
  assert.equal(withSel.find((f) => f.key === "remember").value, false);
});

test("exportFields ticks Remember when the drawing has saved export options", () => {
  assert.equal(exportFields(EXPORT_DEFAULTS, { saved: true }).find((f) => f.key === "remember").value, true);
  assert.equal(exportFields(EXPORT_DEFAULTS, { saved: false }).find((f) => f.key === "remember").value, false);
  assert.equal(hasSavedExport({ format: "svg" }), true);
  assert.equal(hasSavedExport({ mode: "view" }), false);
  assert.equal(hasSavedExport({}), false);
});

test("readChoice cleans values, clamps ranges and refuses non-numbers", () => {
  const ok = readChoice({ scope: "selection", format: "svg", output: "insert", background: "transparent", theme: "follow", padding: "600", scale: "0.1", scene: true, remember: true }, { hasSelection: true });
  assert.deepEqual(ok.choice, { area: "selection", scope: "selection", format: "svg", output: "insert", background: "transparent", theme: "follow", padding: 500, scale: 0.5, scene: true, remember: true });
  assert.equal(readChoice({ scope: "selection", padding: 1, scale: 1 }, { hasSelection: false }).choice.scope, "all");
  assert.equal(readChoice({ padding: "x", scale: 2 }).error, "Padding must be a number");
  assert.equal(readChoice({ padding: 1, scale: "" }).error, "Scale must be a number");
  const odd = readChoice({ format: "gif", output: "email", background: "x", theme: "y", padding: 1, scale: 2 }).choice;
  assert.equal(odd.format, "png");
  assert.equal(odd.output, "download");
  assert.equal(odd.background, "solid");
  assert.equal(odd.theme, "light");
  assert.equal(readChoice(undefined).error, "Padding must be a number");
});

test("exportOptionChanges and exportAppState", () => {
  const choice = readChoice({ background: "transparent", theme: "dark", padding: 12, scale: 3, scene: true }).choice;
  assert.deepEqual(exportOptionChanges(choice), { format: "png", area: "all", background: "transparent", theme: "dark", padding: 12, scale: 3, scene: true });
  assert.deepEqual(exportAppState(choice), { exportBackground: false, exportWithDarkMode: true, exportEmbedScene: false, exportPadding: 12 });
  assert.equal(exportAppState({ ...choice, theme: "follow" }, { dark: true }).exportWithDarkMode, true);
  assert.equal(exportAppState({ ...choice, theme: "follow" }, { dark: false }).exportWithDarkMode, false);
  assert.equal(exportAppState({ ...choice, theme: "light" }, { dark: true }).exportWithDarkMode, false);
  assert.equal(exportAppState({ ...choice, background: "solid" }).exportBackground, true);
});

test("svgSize reads width and height, falls back to the viewBox, and gives null otherwise", () => {
  assert.deepEqual(svgSize(SVG), { w: 120, h: 80 });
  assert.deepEqual(svgSize('<svg viewBox="0 0 50 25"></svg>'), { w: 50, h: 25 });
  assert.deepEqual(svgSize('<svg width="30px" height="20px"></svg>'), { w: 30, h: 20 });
  assert.equal(svgSize("<div></div>"), null);
  assert.equal(svgSize('<svg width="0" height="0"></svg>'), null);
  assert.equal(svgSize(null), null);
});

test("pngScale caps the longest side", () => {
  assert.equal(pngScale({ w: 100, h: 100 }, 2), 2);
  assert.ok(pngScale({ w: 4000, h: 100 }, 5) * 4000 <= 8192);
  assert.equal(pngScale(null, 3), 3);
  assert.ok(pngScale({ w: 1e9, h: 1 }, 2) >= 0.1);
});

test("a PNG gets a tEXt chunk that reads back and keeps its signature, IHDR and IEND", () => {
  assert.equal(isPng(PNG_1X1), true);
  const out = pngInsertText(PNG_1X1, "plexus-note", "hello");
  assert.equal(isPng(out), true);
  assert.equal(pngReadText(out, "plexus-note"), "hello");
  assert.equal(pngReadText(out, "other"), null);
  assert.equal(out.length > PNG_1X1.length, true);
  const tail = String.fromCharCode(...out.subarray(out.length - 8, out.length - 4));
  assert.equal(tail, "IEND");
  assert.deepEqual([...out.subarray(0, 33)], [...PNG_1X1.subarray(0, 33)]);
  assert.equal(pngReadText(PNG_1X1, "plexus-note"), null);
});

test("the tEXt chunk has a valid CRC", () => {
  const out = pngInsertText(PNG_1X1, "k", "v");
  const at = out.length - 12 - (12 + 3);
  const view = new DataView(out.buffer, out.byteOffset);
  const len = view.getUint32(at);
  assert.equal(String.fromCharCode(...out.subarray(at + 4, at + 8)), "tEXt");
  const body = out.subarray(at + 4, at + 8 + len);
  let crc = 0xffffffff;
  for (const b of body) {
    crc ^= b;
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  assert.equal(view.getUint32(at + 8 + len), (crc ^ 0xffffffff) >>> 0);
});

test("pngInsertText returns null for something that is not a PNG, and the input is untouched", () => {
  assert.equal(pngInsertText(new Uint8Array([1, 2, 3]), "k", "v"), null);
  assert.equal(pngInsertText(new Uint8Array(0), "k", "v"), null);
  const copy = Uint8Array.from(PNG_1X1);
  pngInsertText(PNG_1X1, "k", "v");
  assert.deepEqual(PNG_1X1, copy);
  assert.equal(pngReadText(null, "k"), null);
});

test("the scene round-trips through a PNG, including non-Latin text", () => {
  const json = JSON.stringify({ ...scene, note: "Résumé – 図" });
  const png = pngWithScene(PNG_1X1, json);
  assert.equal(readSceneFromImage(png), json);
  assert.equal(pngReadText(png, SCENE_KEYWORD) != null, true);
});

test("the scene round-trips through an SVG, as text and as a data URL", () => {
  const json = JSON.stringify(scene);
  const svg = svgWithScene(SVG, json);
  assert.match(svg, /<metadata id="plexus-scene">/);
  assert.equal(svg.indexOf("<metadata"), SVG.indexOf(">") + 1);
  assert.equal(svgReadScene(svg), json);
  assert.equal(readSceneFromImage(svg), json);
  assert.equal(readSceneFromImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`), json);
  assert.equal(readSceneFromImage(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`), json);
  const png = pngWithScene(PNG_1X1, json);
  assert.equal(readSceneFromImage(`data:image/png;base64,${Buffer.from(png).toString("base64")}`), json);
});

test("embedding twice keeps one metadata element; a non-SVG is returned as it was", () => {
  const twice = svgWithScene(svgWithScene(SVG, "{}"), '{"a":1}');
  assert.equal(twice.match(/<metadata/g).length, 1);
  assert.equal(svgReadScene(twice), '{"a":1}');
  assert.equal(svgWithScene("nope", "{}"), "nope");
});

test("readSceneFromImage returns null for images without a scene and for junk", () => {
  assert.equal(readSceneFromImage(PNG_1X1), null);
  assert.equal(readSceneFromImage(SVG), null);
  assert.equal(readSceneFromImage(""), null);
  assert.equal(readSceneFromImage("data:image/png;base64,@@@"), null);
  assert.equal(readSceneFromImage(null), null);
  assert.equal(readSceneFromImage(new Uint8Array([1, 2, 3])), null);
});

test("readSceneFromImage reads a plain Excalidraw tEXt chunk", () => {
  const plain = pngInsertText(PNG_1X1, "application/vnd.excalidraw+json", JSON.stringify(scene));
  assert.equal(readSceneFromImage(plain), JSON.stringify(scene));
});

test("base64 helpers handle large text", () => {
  const big = "é".repeat(100000);
  assert.equal(base64ToUtf8(utf8ToBase64(big)), big);
});

test("importElements gives fresh ids, keeps frame membership, centres the scene and leaves the source alone", () => {
  const frame = baseElement("fr", "frame", 100, 100, 200, 200);
  const inner = { ...baseElement("in", "rectangle", 120, 120, 20, 20), frameId: "fr" };
  const gone = { ...baseElement("del", "rectangle", 0, 0, 5, 5), isDeleted: true };
  const doc = { ...scene, elements: [frame, inner, gone] };
  const before = JSON.stringify(doc);
  let n = 0;
  const made = importElements(JSON.stringify(doc), { newId: () => `new${++n}`, center: { x: 0, y: 0 } });
  assert.equal(made.elements.length, 2);
  assert.deepEqual(made.elements.map((e) => e.id), ["new1", "new2"]);
  assert.equal(made.elements[1].frameId, "new1");
  const cx = made.elements[0].x + made.elements[0].width / 2;
  assert.ok(Math.abs(cx) < 1e-9);
  assert.ok(made.elements.every((e) => Number.isFinite(e.x) && Number.isFinite(e.y)));
  assert.equal(JSON.stringify(doc), before);
});

test("importElements restores images that have their file and drops those that do not", () => {
  const withFile = { ...baseElement("i1", "image", 0, 0, 10, 10), fileId: "file1", status: "saved" };
  const lacking = { ...baseElement("i2", "image", 20, 0, 10, 10), fileId: "file2", status: "saved" };
  const doc = { ...scene, elements: [withFile, lacking], files: { file1: { id: "file1", dataURL: "data:image/png;base64,AAA", mimeType: "image/png", created: 1 } } };
  let n = 0;
  const made = importElements(JSON.stringify(doc), { newId: () => `n${++n}` });
  assert.equal(made.elements.length, 1);
  assert.equal(made.skipped, 1);
  assert.deepEqual(made.files.map((f) => f.id), ["file1"]);
});

test("importElements returns null for text that is not a scene or has nothing in it", () => {
  assert.equal(importElements("not json"), null);
  assert.equal(importElements(JSON.stringify({ type: "other" })), null);
  assert.equal(importElements(JSON.stringify({ ...scene, elements: [] })), null);
  assert.equal(importElements(JSON.stringify({ ...scene, elements: [{ ...baseElement("x", "rectangle", 0, 0, 1, 1), isDeleted: true }] })), null);
});
