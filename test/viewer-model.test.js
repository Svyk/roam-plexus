import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { clampWidth, parseOverrides, serializeOverrides, showPatch, withOverride } from "../src/model/refdisplay.js";
import {
  baseElement, embedTextOptions, exportSourceUid, formatEmbedText, frameChoices, latestDrawings, layoutAnchorLabel, makeEmbedAnchor, viewKey, viewRegion,
} from "../src/model/embeds.js";
import {
  actualView, clampZoom, createLongPress, dragWidth, fitView, keyWidth, panBy, pinchState, viewerKey, wantsSharp, wheelFactor, zoomAt, zoomFloor,
} from "../src/model/viewer-tools.js";

const frame = (id, name, x = 0, order = 0) => ({ ...baseElement(id, "frame", x, 0, 100, 100), name, customData: { plexus: { order } } });
const rect = (id, x = 0) => baseElement(id, "rectangle", x, 0, 10, 10);

// refdisplay

test("show, view padding and width are kept, validated and serialized", () => {
  const map = withOverride({}, "blk000001", "reg000001", { show: "whole", vpad: 24, w: 320 });
  assert.deepEqual(map["blk000001|reg000001"], { show: "whole", vpad: 24, w: 320 });
  assert.deepEqual(serializeOverrides(map)["blk000001|reg000001"], { show: "whole", vpad: 24, w: 320 });
  const framed = withOverride(map, "blk000001", "reg000001", { show: "frame", frame: "fr-1" });
  assert.equal(framed["blk000001|reg000001"].frame, "fr-1");
  const cleared = withOverride(framed, "blk000001", "reg000001", { show: null, vpad: null, w: null });
  assert.deepEqual(cleared, {});
});

test("a frame choice needs a frame id, and a width outside the range is dropped", () => {
  assert.deepEqual(parseOverrides({ a: { show: "frame" } }), {});
  assert.deepEqual(parseOverrides({ a: { show: "frame", frame: "bad id!" } }), {});
  assert.deepEqual(parseOverrides({ a: { w: 5 } }), {});
  assert.deepEqual(parseOverrides({ a: { w: 99999 } }), {});
  assert.deepEqual(parseOverrides({ a: { w: 12.5 } }), {});
  assert.deepEqual(parseOverrides({ a: { vpad: 201 } }), {});
  assert.deepEqual(parseOverrides({ a: { vpad: 0 } }), { a: { vpad: 0 } });
});

test("leaving the frame choice drops the stored frame id", () => {
  const a = withOverride({}, "b", "r", { show: "frame", frame: "fr-1" });
  const b = withOverride(a, "b", "r", { show: "whole" });
  assert.deepEqual(b["b|r"], { show: "whole" });
});

test("older entries keep working next to the new fields", () => {
  const map = parseOverrides({ "a|b": "link", "c|d": { mode: "image", size: "l" } });
  assert.deepEqual(map, { "a|b": { mode: "link" }, "c|d": { mode: "image", size: "l" } });
  assert.deepEqual(serializeOverrides(map), { "a|b": "link", "c|d": { mode: "image", size: "l" } });
});

test("clampWidth rounds, clamps and rejects non-numbers; showPatch builds the write", () => {
  assert.equal(clampWidth(10), 40);
  assert.equal(clampWidth(333.4), 333);
  assert.equal(clampWidth(99999), 4000);
  assert.equal(clampWidth("x"), null);
  assert.deepEqual(showPatch({ show: "whole", vpad: 12 }), { vpad: 12, show: "whole", frame: null });
  assert.deepEqual(showPatch({ show: "frame", frame: "fr-1" }), { vpad: null, show: "frame", frame: "fr-1" });
  assert.deepEqual(showPatch({ show: "frame", frame: "no way" }), { vpad: null, show: null, frame: null });
  assert.deepEqual(showPatch({ show: "region", vpad: 0 }), { vpad: null, show: null, frame: null });
});

// embed text (SET-62, SET-63, SET-64, VIEWB-40)

test("embedTextOptions reads the three settings and falls back on bad values", () => {
  assert.deepEqual(embedTextOptions({}), { wrap: 0, limit: 200, stripQuote: false });
  assert.deepEqual(embedTextOptions({ embedWrap: "40", embedLimit: "500", embedStripQuote: true }), { wrap: 40, limit: 500, stripQuote: true });
  assert.deepEqual(embedTextOptions({ embedWrap: "abc", embedLimit: "-3", embedStripQuote: "yes" }), { wrap: 0, limit: 200, stripQuote: false });
  assert.deepEqual(embedTextOptions(null), { wrap: 0, limit: 200, stripQuote: false });
});

test("formatEmbedText strips quotes, cuts page text at the limit and reports the wrap column", () => {
  assert.deepEqual(formatEmbedText("> one\n>> two\nthree", { stripQuote: true }), { text: "one\ntwo\nthree", wrapAt: 0 });
  assert.equal(formatEmbedText("> kept", { stripQuote: false }).text, "> kept");
  assert.equal(formatEmbedText("a".repeat(300), { isPage: true, limit: 200 }).text.length, 201);
  assert.equal(formatEmbedText("a".repeat(300), { isPage: false, limit: 200 }).text.length, 300);
  assert.equal(formatEmbedText("a".repeat(300), { isPage: true, limit: 0 }).text.length, 300);
  assert.equal(formatEmbedText("x", { wrap: 30 }).wrapAt, 30);
  assert.equal(formatEmbedText("x", { wrap: 2 }).wrapAt, 0);
  assert.equal(formatEmbedText(null).text, "");
});

test("wrapAt narrows the label lines and leaves the default alone", () => {
  const label = "alpha beta gamma delta epsilon zeta eta theta";
  const plain = layoutAnchorLabel({ label, width: 600, height: 200 });
  const narrow = layoutAnchorLabel({ label, width: 600, height: 200, wrapAt: 12 });
  assert.equal(plain.text.split("\n").length, 1);
  assert.ok(narrow.text.split("\n").length >= 4);
  assert.ok(narrow.text.split("\n").every((l) => l.length <= 12));
  const [, text] = makeEmbedAnchor({ ref: "((abcdefghi))", label, width: 600, height: 200, wrapAt: 12 });
  assert.equal(text.text, narrow.text);
  assert.ok(Number.isFinite(narrow.x) && Number.isFinite(narrow.y));
});

// show choices

test("frameChoices lists live frames in order and names the unnamed ones", () => {
  const els = [rect("r1"), frame("f2", "Second", 200, 2), frame("f1", "", 0, 1), { ...frame("f3", "Gone"), isDeleted: true }];
  const list = frameChoices(els);
  assert.equal(list.length, 2);
  assert.ok(list.every((f) => f.id && f.name));
  assert.deepEqual(frameChoices(null), []);
});

test("viewRegion: whole drawing, a named frame, padding, and fallbacks", () => {
  const els = [rect("a"), rect("b", 50), frame("fr1", "One"), { ...rect("gone"), isDeleted: true }];
  const region = { kind: "area", drawingUid: "drw000001", ids: ["a"], pad: 10, supported: true };
  const whole = viewRegion({ region, show: "whole", vpad: 24, elements: els });
  assert.equal(whole.kind, "area");
  assert.deepEqual(whole.ids, ["a", "b"]);
  assert.equal(whole.pad, 24);
  const framed = viewRegion({ region, show: "frame", frame: "fr1", elements: els });
  assert.equal(framed.kind, "frame");
  assert.equal(framed.frameId, "fr1");
  assert.equal(viewRegion({ region, show: "frame", frame: "missing", elements: els }), region);
  assert.equal(viewRegion({ region, show: "whole", elements: [] }), region);
  assert.equal(viewRegion({ region, elements: els }), region);
  assert.equal(viewRegion({ region, vpad: 30, elements: els }).pad, 30);
  const img = { kind: "imgrect", drawingUid: "blk000001", i: 0, f: [0, 0, 1, 1], supported: true };
  assert.equal(viewRegion({ region: img, show: "whole", elements: els }), img);
  assert.equal(viewRegion({ region: null }), null);
  assert.deepEqual(els.map((e) => e.id), ["a", "b", "fr1", "gone"]);
});

test("viewKey keeps each choice apart and is empty for the saved region", () => {
  assert.equal(viewKey({}), "");
  assert.equal(viewKey({ show: "whole" }), "|view:whole::");
  assert.notEqual(viewKey({ show: "whole", vpad: 5 }), viewKey({ show: "whole" }));
  assert.notEqual(viewKey({ show: "frame", frame: "a" }), viewKey({ show: "frame", frame: "b" }));
});

test("viewRegion and frameChoices stay fast on 5000 elements", () => {
  const els = [];
  for (let i = 0; i < 5000; i += 1) els.push(i % 50 === 0 ? frame(`f${i}`, `Frame ${i}`, i, i) : rect(`r${i}`, i));
  const region = { kind: "area", drawingUid: "drw000001", ids: ["r1"], pad: 10, supported: true };
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    viewRegion({ region, show: "whole", elements: els });
    frameChoices(els);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `took ${best}ms`);
});

// latest drawings and export source

test("latestDrawings sorts newest first, drops duplicates and bad rows, and caps the list", () => {
  const rows = [["a", 10], ["b", 30], ["a", 99], ["c", 20], [null, 5], ["d", "x"], { uid: "e", time: 25 }];
  assert.deepEqual(latestDrawings(rows, 3).map((d) => d.uid), ["b", "e", "c"]);
  assert.deepEqual(latestDrawings(rows, 0), []);
  assert.deepEqual(latestDrawings(null), []);
  assert.equal(latestDrawings(rows, 10).at(-1).time, 0);
});

test("exportSourceUid needs an image under the export mark under a drawing block", () => {
  const ok = { imageString: "![drawing](https://x/y.png)", parentString: "{{[[plexus-export]]}}", grandparentString: "{{[[excalidraw]]}}", grandparentUid: "drw000001" };
  assert.equal(exportSourceUid(ok), "drw000001");
  assert.equal(exportSourceUid({ ...ok, grandparentString: "{{excalidraw}}" }), "drw000001");
  assert.equal(exportSourceUid({ ...ok, imageString: "just text" }), null);
  assert.equal(exportSourceUid({ ...ok, parentString: "something else" }), null);
  assert.equal(exportSourceUid({ ...ok, grandparentString: "plain block" }), null);
  assert.equal(exportSourceUid({ ...ok, grandparentUid: "short" }), null);
  assert.equal(exportSourceUid(), null);
});

// viewer math

const box = { w: 800, h: 600 };

test("fitView centres the picture with a margin and never returns NaN", () => {
  const v = fitView(box, { w: 400, h: 300 });
  assert.ok(Math.abs(v.scale - 1.84) < 0.01);
  assert.ok(Math.abs(v.tx + v.scale * 200 - 400) < 0.001);
  for (const bad of [{ w: 0, h: 0 }, { w: NaN, h: 10 }, undefined]) {
    const f = fitView(box, bad);
    assert.ok(Number.isFinite(f.scale) && Number.isFinite(f.tx) && Number.isFinite(f.ty));
  }
  assert.deepEqual(actualView(box, { w: 400, h: 200 }), { scale: 1, tx: 200, ty: 200 });
});

test("zoomAt keeps the point under the pointer fixed and clamps to 25% to 800%", () => {
  const start = { scale: 1, tx: 100, ty: 50 };
  const next = zoomAt(start, 2, 300, 200);
  assert.equal(next.scale, 2);
  assert.equal(300 - (300 - next.tx) / 2, 300 - (300 - start.tx) / 1);
  assert.equal(zoomAt(start, 1000, 0, 0).scale, 8);
  assert.equal(zoomAt(start, 0.0001, 0, 0).scale, 0.25);
  assert.equal(zoomAt(start, 0.0001, 0, 0, 0.1).scale, 0.1);
  assert.equal(zoomAt(start, NaN, 5, 5).scale, 1);
  assert.equal(zoomAt(start, -2, 5, 5).scale, 1);
  assert.equal(clampZoom(NaN), 1);
  assert.equal(zoomFloor(0.05), 0.05);
  assert.equal(zoomFloor(2), 0.25);
});

test("wheel, keys, pan and pinch give finite, sensible numbers", () => {
  assert.ok(wheelFactor(100) < 1);
  assert.ok(wheelFactor(-100) > 1);
  assert.ok(wheelFactor(-100, 0, true) > wheelFactor(-100, 0, false));
  assert.ok(wheelFactor(NaN) === 1);
  assert.deepEqual(viewerKey("Escape"), { type: "close" });
  assert.deepEqual(viewerKey("0"), { type: "actual" });
  assert.deepEqual(viewerKey("F"), { type: "fit" });
  assert.equal(viewerKey("+").factor, 1.25);
  assert.equal(viewerKey("-").factor, 0.8);
  assert.equal(viewerKey("ArrowLeft").dx, 60);
  assert.equal(viewerKey("ArrowLeft", { shift: true }).dx, 240);
  assert.equal(viewerKey("x"), null);
  assert.deepEqual(panBy({ scale: 2, tx: 1, ty: 2 }, 3, NaN), { scale: 2, tx: 4, ty: 2 });
  const p = pinchState({ x: 0, y: 0 }, { x: 30, y: 40 });
  assert.deepEqual(p, { dist: 50, cx: 15, cy: 20 });
});

test("sharper imagery is wanted only past 150%, once", () => {
  assert.equal(wantsSharp(1.4), false);
  assert.equal(wantsSharp(1.6), true);
  assert.equal(wantsSharp(3, true), false);
});

test("dragWidth and keyWidth clamp, and Alt+Arrow steps are 10, 50 with Shift, 40 vertical", () => {
  assert.equal(dragWidth(200, 50), 250);
  assert.equal(dragWidth(200, -500), 40);
  assert.equal(dragWidth(200, 99999), 4000);
  assert.equal(dragWidth(0, 10), null);
  assert.equal(dragWidth("x", 10), null);
  assert.equal(dragWidth(200, NaN), 200);
  assert.equal(keyWidth(200, "ArrowRight"), 210);
  assert.equal(keyWidth(200, "ArrowLeft", { shift: true }), 150);
  assert.equal(keyWidth(200, "ArrowUp"), 240);
  assert.equal(keyWidth(200, "ArrowDown"), 160);
  assert.equal(keyWidth(40, "ArrowLeft"), null);
  assert.equal(keyWidth(200, "a"), null);
  assert.equal(keyWidth(NaN, "ArrowRight"), null);
});

test("a long press fires after 500 ms, is cancelled by movement past 10 px or a lift, and swallows one click", () => {
  const timers = [];
  const setT = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  const cleared = [];
  const clearT = (id) => cleared.push(id);
  let fired = 0;
  const lp = createLongPress({ onFire: () => { fired += 1; }, setT, clearT });
  lp.start(10, 10);
  assert.equal(timers[0].ms, 500);
  lp.move(15, 15);
  assert.equal(lp.active(), true);
  lp.move(30, 10);
  assert.equal(lp.active(), false);
  assert.deepEqual(cleared, [1]);
  lp.start(0, 0);
  lp.end();
  assert.equal(lp.active(), false);
  lp.start(0, 0);
  timers.at(-1).fn();
  assert.equal(fired, 1);
  assert.equal(lp.consumeFired(), true);
  assert.equal(lp.consumeFired(), false);
});
