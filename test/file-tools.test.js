import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { invertDarkOf, invertDarkPlan, withInvertDark } from "../src/model/image-tools.js";
import {
  annotatePlan, buildFileCard, dataURLToBytes, fileKindOf, finishAnnotatePlan, formatSize, imageBounds, imagePlacement,
  isAnnotateFrame, isRoamStored, maskPatch, maskPlan, nameFromSource, parseUploadResult, repointPatch, shapeOutline, shortName, webSourceOf,
} from "../src/model/file-tools.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const image = (id, x, y, w, h, extra = {}) => ({ ...el(id, "image", x, y, w, h), fileId: `f-${id}`, status: "saved", scale: [1, 1], crop: null, ...extra });
const finite = (v) => (typeof v === "number" ? Number.isFinite(v) : v && typeof v === "object" ? Object.values(v).every(finite) : true);
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const ids = () => { let n = 0; return () => `n${++n}`; };

test("fileKindOf reads the type first, then the extension", () => {
  assert.equal(fileKindOf({ name: "a.bin", type: "image/png" }), "image");
  assert.equal(fileKindOf({ name: "a.PDF", type: "" }), "pdf");
  assert.equal(fileKindOf({ name: "song.mp3" }), "audio");
  assert.equal(fileKindOf("https://x.org/clip.mov?x=1"), "video");
  assert.equal(fileKindOf({ name: "notes.txt", type: "text/plain" }), "file");
  assert.equal(fileKindOf(null), "file");
});

test("formatSize and shortName", () => {
  assert.equal(formatSize(0), "0 B");
  assert.equal(formatSize(1536), "1.5 KB");
  assert.equal(formatSize(5 * 1024 * 1024), "5.0 MB");
  assert.equal(formatSize(300 * 1024 * 1024), "300 MB");
  assert.equal(formatSize(-1), "");
  assert.equal(formatSize(NaN), "");
  assert.equal(shortName("short.pdf"), "short.pdf");
  const long = shortName(`${"a".repeat(80)}.pdf`);
  assert.ok(long.length <= 40 && long.endsWith(".pdf") && long.includes("…"));
  assert.equal(shortName(""), "file");
});

test("parseUploadResult handles images, media blocks, bare urls and junk", () => {
  assert.deepEqual(parseUploadResult("![](https://f.test/a.png?x=1)"), { url: "https://f.test/a.png?x=1", kind: "image" });
  assert.deepEqual(parseUploadResult("{{[[pdf]]: https://f.test/a.pdf}}"), { url: "https://f.test/a.pdf", kind: "pdf" });
  assert.deepEqual(parseUploadResult("{{[[video]]:https://f.test/a.mp4}}"), { url: "https://f.test/a.mp4", kind: "video" });
  assert.deepEqual(parseUploadResult("https://f.test/a.txt"), { url: "https://f.test/a.txt", kind: "file" });
  assert.deepEqual(parseUploadResult({ url: "https://f.test/b" }), { url: "https://f.test/b", kind: "file" });
  assert.equal(parseUploadResult(""), null);
  assert.equal(parseUploadResult("not a url"), null);
  assert.equal(parseUploadResult(null), null);
});

test("dataURLToBytes and nameFromSource", () => {
  const out = dataURLToBytes("data:text/plain;base64,aGk=");
  assert.equal(out.mime, "text/plain");
  assert.deepEqual([...out.bytes], [104, 105]);
  assert.deepEqual([...dataURLToBytes("data:text/plain,hi%20").bytes], [104, 105, 32]);
  assert.equal(dataURLToBytes("https://x.org"), null);
  assert.equal(dataURLToBytes("data:text/plain;base64,@@@"), null);
  assert.equal(nameFromSource("https://x.org/a/b%20c.png?x=1"), "b c.png");
  assert.equal(nameFromSource("data:image/png;base64,AA", "fallback"), "fallback");
  assert.equal(nameFromSource(""), "file");
});

test("imagePlacement fits a third of the view, never scales up, full keeps natural", () => {
  const state = { width: 1200, height: 900, zoom: { value: 1 } };
  assert.deepEqual(imagePlacement({ width: 2000, height: 1000 }, state), { width: 400, height: 200 });
  assert.deepEqual(imagePlacement({ width: 100, height: 50 }, state), { width: 100, height: 50 });
  assert.deepEqual(imagePlacement({ width: 2000, height: 1000 }, state, true), { width: 2000, height: 1000 });
  const zoomed = imagePlacement({ width: 2000, height: 1000 }, { ...state, zoom: { value: 2 } });
  assert.equal(zoomed.width, 200);
  assert.deepEqual(imagePlacement(null, null), { width: 480, height: 360 });
  assert.ok(finite(imagePlacement({ width: 0, height: NaN }, { width: 0, zoom: { value: 0 } })));
});

test("buildFileCard makes a linked card with bound text, optionally inside a frame", () => {
  const plain = buildFileCard({ name: "report.pdf", kind: "pdf", size: 2048, url: "https://f.test/r.pdf", center: [100, 100], newId: ids(), measure: (t, s) => t.length * s * 0.5 });
  const [rect, text] = plain.elements;
  assert.equal(plain.elements.length, 2);
  assert.equal(rect.link, "https://f.test/r.pdf");
  assert.deepEqual(rect.boundElements, [{ type: "text", id: text.id }]);
  assert.equal(text.containerId, rect.id);
  assert.match(text.text, /report\.pdf\nPDF · 2\.0 KB/);
  near(rect.x + rect.width / 2, 100);
  near(rect.y + rect.height / 2, 100);
  assert.deepEqual(plain.select, [rect.id]);
  const framed = buildFileCard({ name: "report.pdf", kind: "pdf", url: "https://f.test/r.pdf", center: [0, 0], frame: true, newId: ids() });
  const frame = framed.elements.find((e) => e.type === "frame");
  assert.equal(frame.name, "report.pdf");
  assert.ok(framed.elements.filter((e) => e.type !== "frame").every((e) => e.frameId === frame.id));
  assert.deepEqual(framed.select, [frame.id]);
  assert.ok(finite(framed.elements));
});

test("webSourceOf finds http sources and skips Roam storage", () => {
  assert.equal(webSourceOf(image("a", 0, 0, 1, 1, { link: "https://site.org/p.png" })), "https://site.org/p.png");
  assert.equal(webSourceOf(image("a", 0, 0, 1, 1, { customData: { plexus: { src: "https://site.org/q.png" } } })), "https://site.org/q.png");
  assert.equal(webSourceOf(image("a", 0, 0, 1, 1, { customData: { firebaseUrl: "https://firebasestorage.googleapis.com/o/a" } })), null);
  assert.equal(webSourceOf(image("a", 0, 0, 1, 1, { link: "[[page]]" })), null);
  assert.equal(webSourceOf(null), null);
  assert.equal(isRoamStored("https://firebasestorage.googleapis.com/x"), true);
  assert.equal(isRoamStored("nonsense"), false);
});

test("repointPatch swaps the url and file, keeps other data, and moves a link that was the source", () => {
  const src = "https://site.org/p.png";
  const a = image("a", 0, 0, 1, 1, { link: src, customData: { keep: 1 } });
  const patch = repointPatch(a, { url: "https://f.test/new", fileId: "f2", source: src });
  assert.equal(patch.fileId, "f2");
  assert.equal(patch.link, "https://f.test/new");
  assert.equal(patch.customData.firebaseUrl, "https://f.test/new");
  assert.equal(patch.customData.keep, 1);
  assert.equal(patch.customData.plexus.copiedFrom, src);
  const b = image("b", 0, 0, 1, 1, { link: "https://other.org/page", customData: { src } });
  assert.equal("link" in repointPatch(b, { url: "u", fileId: "f", source: src }), false);
  assert.equal(a.customData.firebaseUrl, undefined);
});

test("annotatePlan frames the turned box, locks the image and records it", () => {
  const img = image("a", 10, 20, 100, 50);
  const plan = annotatePlan(img, { newId: ids() });
  assert.equal(plan.frame.type, "frame");
  assert.deepEqual([plan.frame.x, plan.frame.y, plan.frame.width, plan.frame.height], [10, 20, 100, 50]);
  assert.deepEqual(plan.imagePatch, { locked: true, frameId: plan.frame.id });
  assert.equal(isAnnotateFrame(plan.frame), true);
  const turned = annotatePlan(image("t", 0, 0, 100, 50, { angle: Math.PI / 2 }), { newId: ids() });
  near(turned.frame.width, 50);
  near(turned.frame.height, 100);
  assert.equal(annotatePlan(image("z", 0, 0, 0, 0), { newId: ids() }), null);
  assert.equal(img.locked, false);
  assert.equal(imageBounds(null), null);
});

test("finishAnnotatePlan groups strokes with the image, unlocks it and clears the marker", () => {
  const img = image("a", 0, 0, 100, 50);
  const plan = annotatePlan(img, { newId: ids() });
  const locked = { ...img, ...plan.imagePatch };
  const stroke = el("s", "freedraw", 5, 5, 10, 10, { frameId: plan.frame.id, groupIds: ["old"] });
  const outside = el("o", "rectangle", 500, 500, 5, 5);
  const scene = [locked, stroke, outside, plan.frame];
  const before = JSON.stringify(scene);
  const out = finishAnnotatePlan(scene, { newId: ids() });
  assert.equal(JSON.stringify(scene), before);
  assert.equal(out.groups, 1);
  const g = out.changed.get("s").groupIds;
  assert.deepEqual(g.slice(0, 1), ["old"]);
  assert.equal(g.length, 2);
  assert.equal(out.changed.get("a").groupIds[0], g[1]);
  assert.equal(out.changed.get("a").locked, false);
  assert.equal(out.changed.has("o"), false);
  assert.equal(isAnnotateFrame(out.changed.get(plan.frame.id)), false);
  assert.deepEqual(new Set(out.select), new Set(["a", "s"]));
  assert.equal(finishAnnotatePlan(scene, { newId: ids(), onlyIds: new Set(["nothing"]) }).groups, 0);
  assert.equal(finishAnnotatePlan([], { newId: ids() }).groups, 0);
});

test("shapeOutline: rectangle, rotation, ellipse, diamond, closed and open lines", () => {
  const r = shapeOutline(el("r", "rectangle", 0, 0, 10, 20));
  assert.deepEqual(r, [[0, 0], [10, 0], [10, 20], [0, 20]]);
  const turned = shapeOutline(el("r", "rectangle", 0, 0, 10, 20, { angle: Math.PI / 2 }));
  near(turned[0][0], 15);
  near(turned[0][1], 5);
  assert.equal(shapeOutline(el("e", "ellipse", 0, 0, 10, 10)).length, 64);
  assert.equal(shapeOutline(el("d", "diamond", 0, 0, 10, 10)).length, 4);
  assert.equal(shapeOutline(el("z", "rectangle", 0, 0, 0, 10)), null);
  const closed = el("l", "line", 5, 5, 10, 10, { points: [[0, 0], [10, 0], [10, 10], [0, 0]] });
  assert.equal(shapeOutline(closed).length, 3);
  assert.equal(shapeOutline(el("o", "line", 0, 0, 10, 10, { points: [[0, 0], [10, 0], [10, 10]] })), null);
  assert.equal(shapeOutline(el("p", "line", 0, 0, 10, 10, { points: [[0, 0], [10, 0], [10, 10]], polygon: true })).length, 3);
  assert.equal(shapeOutline(el("t", "text", 0, 0, 10, 10)), null);
  assert.equal(shapeOutline(el("x", "rectangle", 0, 0, 10, 10, { isDeleted: true })), null);
  assert.equal(shapeOutline(null), null);
});

test("maskPlan: plain image, shape inside, canvas and clip in natural pixels", () => {
  const img = image("a", 100, 100, 200, 100);
  const shape = shapeOutline(el("s", "rectangle", 150, 120, 100, 50));
  const natural = { width: 400, height: 200 };
  const before = JSON.stringify([img, shape]);
  const plan = maskPlan(img, shape, natural);
  assert.equal(JSON.stringify([img, shape]), before);
  assert.deepEqual(plan.bounds, { x: 150, y: 120, width: 100, height: 50 });
  assert.deepEqual(plan.canvas, { width: 200, height: 100 });
  assert.deepEqual(plan.clip[0], [0, 0]);
  assert.deepEqual(plan.clip[2], [200, 100]);
  // draw matrix: image local (0,0) lands at (-(150-100)*2, -(120-100)*2)
  const [a, b, c, d, e, f] = plan.draw.matrix;
  near(a, 2); near(b, 0); near(c, 0); near(d, 2); near(e, -100); near(f, -40);
  assert.deepEqual(plan.draw.source, { x: 0, y: 0, width: 400, height: 200 });
  assert.deepEqual(maskPatch(plan, "new"), { fileId: "new", x: 150, y: 120, width: 100, height: 50, angle: 0, crop: null, scale: [1, 1] });
  assert.ok(finite(plan));
});

test("maskPlan: a rotated image maps its centre and corner correctly", () => {
  const img = image("a", 0, 0, 100, 100, { angle: Math.PI / 2 });
  const shape = shapeOutline(el("s", "rectangle", 0, 0, 100, 100));
  const plan = maskPlan(img, shape, { width: 100, height: 100 });
  const [a, b, c, d, e, f] = plan.draw.matrix;
  // image local (0,0) is the top-left corner; after a quarter turn about (50,50) it sits at (100, 0)
  near(a * 0 + c * 0 + e, 100);
  near(b * 0 + d * 0 + f, 0);
  // local (100,0) goes to (100,100)
  near(a * 100 + e, 100);
  near(b * 100 + f, 100);
});

test("maskPlan: a flipped image mirrors, a crop sets the source rectangle", () => {
  const flipped = image("a", 0, 0, 100, 100, { scale: [-1, 1] });
  const shape = shapeOutline(el("s", "rectangle", 0, 0, 100, 100));
  const plan = maskPlan(flipped, shape, { width: 100, height: 100 });
  const [a, , , , e] = plan.draw.matrix;
  near(a, -1);
  near(a * 0 + e, 100);
  const cropped = image("c", 0, 0, 100, 100, { crop: { x: 10, y: 20, width: 50, height: 50, naturalWidth: 100, naturalHeight: 100 } });
  const p2 = maskPlan(cropped, shape, { width: 100, height: 100 });
  assert.deepEqual(p2.draw.source, { x: 10, y: 20, width: 50, height: 50 });
  assert.deepEqual(p2.canvas, { width: 50, height: 50 });
});

test("maskPlan: errors for no overlap, bad input and unknown size; large canvases are capped", () => {
  const img = image("a", 0, 0, 100, 100);
  const far = shapeOutline(el("s", "rectangle", 500, 500, 10, 10));
  assert.match(maskPlan(img, far, { width: 100, height: 100 }).error, /not over/);
  assert.ok(maskPlan(img, [[0, 0], [1, 1]], { width: 1, height: 1 }).error);
  assert.ok(maskPlan(null, far, null).error);
  assert.match(maskPlan(img, shapeOutline(el("s", "rectangle", 0, 0, 50, 50)), null).error, /read/);
  assert.ok(maskPlan(image("z", 0, 0, 0, 0), shapeOutline(el("s", "rectangle", 0, 0, 5, 5)), { width: 5, height: 5 }).error);
  const big = maskPlan(image("b", 0, 0, 100, 100), shapeOutline(el("s", "rectangle", 0, 0, 100, 100)), { width: 40000, height: 40000 });
  assert.ok(Math.max(big.canvas.width, big.canvas.height) <= 4096);
  assert.ok(finite(big));
});

test("invert in dark mode flag: set, read, clear, and the plan swaps files per theme", () => {
  const a = image("a", 0, 0, 10, 10, { customData: { keep: 1 } });
  const flagged = { ...a, customData: withInvertDark(a, { base: "f-a", inv: "f-a2" }) };
  assert.deepEqual(invertDarkOf(flagged), { base: "f-a", inv: "f-a2" });
  assert.equal(flagged.customData.keep, 1);
  assert.equal(invertDarkOf(a), null);
  assert.equal(invertDarkOf({ customData: { plexus: { invertDark: { base: 1 } } } }), null);
  assert.equal(invertDarkOf(withInvertDark(flagged, null)), null);
  assert.equal(withInvertDark(flagged, null).keep, 1);
  const have = (id) => id === "f-a" || id === "f-a2";
  const dark = invertDarkPlan([flagged], true, have);
  assert.deepEqual([...dark.patches], [["a", { fileId: "f-a2" }]]);
  assert.deepEqual(invertDarkPlan([flagged], false, have).patches.size, 0);
  const inDark = { ...flagged, fileId: "f-a2" };
  assert.deepEqual([...invertDarkPlan([inDark], false, have).patches], [["a", { fileId: "f-a" }]]);
  const missing = invertDarkPlan([flagged], true, () => false);
  assert.deepEqual(missing.missing, ["a"]);
  assert.equal(missing.patches.size, 0);
  assert.equal(invertDarkPlan([{ ...flagged, locked: true }, el("r", "rectangle", 0, 0, 1, 1)], true).patches.size, 0);
  assert.equal(invertDarkPlan(null, true).patches.size, 0);
});

test("a 5,000 element scene plans and finishes in well under 50 ms", () => {
  const img = image("a", 0, 0, 100, 100);
  const plan = annotatePlan(img, { newId: ids() });
  const scene = [{ ...img, ...plan.imagePatch }, plan.frame];
  for (let i = 0; i < 5000; i += 1) scene.push(el(`e${i}`, "freedraw", i, i, 5, 5, { frameId: i % 2 ? plan.frame.id : null }));
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t = performance.now();
    finishAnnotatePlan(scene, { newId: ids() });
    invertDarkPlan(scene, true);
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});
