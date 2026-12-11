import assert from "node:assert/strict";
import test from "node:test";

import {
  BUILTIN_PENS, DEFAULT_TOOLBAR_PENS, MAX_SMOOTH_POINTS, addToolbarPen, appStatePatch, parseToolbarPens, planToolbarPens,
  postProcessStroke, removeToolbarPen, replaceToolbarPen, serializeToolbarPens, smoothPoints, strokePatch, taperPressureAt,
  taperPressures,
} from "../src/model/pen-tools.js";
import {
  EXPORT_DEFAULTS, cropRectGeometry, cropSvgToRect, exportFields, exportImagesPlan, exportOptionChanges, exportOutputSize,
  exportPairNames, mergeExport, parseExportDefaults, pngCropTransform, readChoice, serializeExportDefaults,
} from "../src/model/export-tools.js";
import { GROUPS, planOverflow } from "../src/model/toolbar-groups.js";
import { baseElement } from "../src/model/embeds.js";
import * as pens from "../src/packs/pens.js";
import * as options from "../src/packs/options.js";

// ---- pen slots ----

test("toolbar pens: default is the first three built-ins, blank is none, the cap is five", () => {
  assert.equal(DEFAULT_TOOLBAR_PENS, BUILTIN_PENS.slice(0, 3).map((p) => p.id).join(","));
  assert.deepEqual(parseToolbarPens(undefined), ["fine", "pen", "marker"]);
  assert.deepEqual(parseToolbarPens(""), []);
  assert.deepEqual(parseToolbarPens(" pen, pen ,marker,,brush,pencil,highlighter,fine"), ["pen", "marker", "brush", "pencil", "highlighter"]);
  const slots = planToolbarPens("highlighter,nope,fine", BUILTIN_PENS);
  assert.deepEqual(slots.map((s) => s.id), ["highlighter", "fine"]);
  assert.equal(slots[0].group, "pens");
  assert.equal(slots[0].short, "Highlight");
  assert.equal(slots[0].color, "#ffd43b");
  assert.ok(slots.every((s) => s.hint.length < 60));
});

test("toolbar pens: add, remove and change keep order, refuse duplicates and a full bar", () => {
  assert.deepEqual(addToolbarPen("fine,pen", "brush"), { ids: ["fine", "pen", "brush"], added: true, reason: null });
  assert.equal(addToolbarPen("fine,pen", "pen").reason, "duplicate");
  assert.equal(addToolbarPen("fine,pen,marker,brush,pencil", "highlighter").reason, "full");
  assert.deepEqual(removeToolbarPen("fine,pen,marker", "pen"), ["fine", "marker"]);
  assert.deepEqual(replaceToolbarPen("fine,pen,marker", "pen", "brush"), ["fine", "brush", "marker"]);
  assert.deepEqual(replaceToolbarPen("fine,pen,marker", "pen", "marker"), ["fine", "marker"]);
  assert.equal(serializeToolbarPens(["a", "a", "b"]), "a,b");
});

test("the Pens group sits in the toolbar group order and overflows like the others", () => {
  assert.deepEqual(GROUPS.slice(0, 2), ["create", "pens"]);
  const items = [{ group: "create" }, { group: "create" }, { group: "pens" }, { group: "pens" }, { group: "view" }];
  const all = planOverflow({ items, available: 10000 });
  assert.equal(all.keep, 5);
  const tight = planOverflow({ items, available: 170 });
  assert.equal(tight.overflow, true);
  assert.ok(tight.keep === 2 || tight.keep === 4, `cut at a group edge, got ${tight.keep}`);
});

// ---- pen to Excalidraw state ----

test("a pen maps to the current-item stroke colour, width, opacity and style", () => {
  const pen = { id: "p", label: "P", strokeWidth: 3, opacity: 70, color: "#e03131", strokeStyle: "dashed", taper: "end" };
  assert.deepEqual(appStatePatch(pen), {
    currentItemStrokeWidth: 3, currentItemOpacity: 70, currentItemStrokeColor: "#e03131", currentItemStrokeStyle: "dashed",
  });
  const plain = appStatePatch({ id: "q", label: "Q", strokeWidth: 1, opacity: 100, color: null }, { currentItemStrokeColor: "#000", currentItemStrokeStyle: "dotted" });
  assert.equal(plain.currentItemStrokeColor, "#000");
  assert.equal(plain.currentItemStrokeStyle, "dotted");
  const el = { ...baseElement("s", "freedraw", 0, 0, 30, 0), points: [[0, 0], [10, 0], [20, 0], [30, 0]] };
  const patch = strokePatch(el, pen);
  assert.equal(patch.strokeStyle, "dashed");
  assert.equal(patch.simulatePressure, false);
  assert.equal(patch.pressures.length, 4);
});

// ---- taper profiles ----

test("taper profiles: start, end, both and thick-thin-thick", () => {
  assert.ok(taperPressureAt("start", 0) < 0.1 && taperPressureAt("start", 1) === 1);
  assert.ok(taperPressureAt("end", 0) === 1 && taperPressureAt("end", 1) < 0.1);
  assert.ok(taperPressureAt("both", 0) < 0.1 && taperPressureAt("both", 1) < 0.1 && taperPressureAt("both", 0.5) > 0.99);
  assert.ok(taperPressureAt("thick-thin-thick", 0) === 1 && taperPressureAt("thick-thin-thick", 0.5) < 0.1);
  assert.equal(taperPressureAt("none", 0.3), 0.5);
  const p = taperPressures("start", [[0, 0], [1, 0], [2, 0], [100, 0]]);
  assert.ok(p[0] < p[1] && p[1] <= p[2] && p[2] <= p[3]);
  for (const v of p) assert.ok(v >= 0.05 && v <= 1);
});

// ---- smoothing ----

test("smoothing keeps both endpoints, caps the point count and never mutates the input", () => {
  const raw = Array.from({ length: 2000 }, (_, i) => [i, (i % 2) * 6]);
  const copy = JSON.stringify(raw);
  for (const mode of ["light", "strong"]) {
    const out = smoothPoints(raw, mode);
    assert.deepEqual(out[0], [0, 0]);
    assert.deepEqual(out.at(-1), raw.at(-1));
    assert.ok(out.length <= MAX_SMOOTH_POINTS, `${mode}: ${out.length}`);
  }
  assert.equal(JSON.stringify(raw), copy);
  const few = smoothPoints([[0, 0], [5, 9], [10, 0], [15, 9], [20, 0]], "strong");
  assert.deepEqual(few[0], [0, 0]);
  assert.deepEqual(few.at(-1), [20, 0]);
  assert.ok(Math.max(...few.map((p) => p[1])) < 9, "the zigzag flattens");
  assert.equal(smoothPoints(raw, "off").length, raw.length);
});

test("postProcessStroke: one patch with smoothed points and tapered pressures, nothing for a plain pen", () => {
  const el = { ...baseElement("s", "freedraw", 10, 10, 40, 8), points: [[0, 0], [10, 8], [20, 0], [30, 8], [40, 0]], pressures: [] };
  const patch = postProcessStroke(el, { id: "p", label: "P", strokeWidth: 2, opacity: 100, smooth: "light", taper: "both" });
  assert.ok(Array.isArray(patch.points));
  assert.deepEqual(patch.points[0], [0, 0]);
  assert.equal(patch.pressures.length, patch.points.length);
  assert.equal(patch.simulatePressure, false);
  assert.equal(postProcessStroke(el, { id: "q", label: "Q", strokeWidth: 2, opacity: 100 }), null);
});

test("a finished stroke with a smoothing pen is rewritten once, without its own undo step", () => {
  const storage = new Map([["plexus-pens", JSON.stringify([{ id: "custom-smooth", label: "Smooth", strokeWidth: 2, opacity: 100, smooth: "strong" }])]]);
  const store = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) };
  const stroke = { ...baseElement("s1", "freedraw", 0, 0, 40, 8), points: [[0, 0], [10, 8], [20, 0], [30, 8], [40, 0]] };
  let elements = [];
  const app = { state: { activeTool: { type: "selection" } }, setActiveTool: (t) => { app.state.activeTool = t; } };
  const writes = [];
  const listeners = [];
  const timers = [];
  const canvas = { matches: (sel) => sel.includes("excalidraw__canvas") };
  const env = {
    win: { localStorage: store, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {} },
    doc: {},
    editor: () => ({ app, drawingUid: "uid000001" }),
    need: () => ({ app, drawingUid: "uid000001" }),
    all: () => elements,
    listen: (_t, type, handler) => { listeners.push({ type, handler }); return () => listeners.splice(listeners.findIndex((l) => l.handler === handler), 1); },
    toast: () => {},
    setAppState: (_ed, patch) => { Object.assign(app.state, patch); return true; },
    apply: (_ed, label, next, opts) => { writes.push({ label, opts }); elements = next(elements); return true; },
    pick: async () => null,
    form: async () => null,
    settings: () => ({}),
  };
  pens.commands(env, { storage: store });
  const cleanup = pens.setup(env);
  const controls = pens.penControls(env, { storage: store });
  assert.equal(controls.apply({ app, drawingUid: "uid000001" }, "custom-smooth"), true);
  const fire = (type, e) => { for (const l of listeners.filter((x) => x.type === type)) l.handler(e); };
  fire("pointerdown", { target: canvas });
  elements = [stroke];
  fire("pointerup", {});
  for (const fn of timers.splice(0)) fn();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].label, "Pen stroke");
  assert.equal(writes[0].opts.undo, false);
  assert.deepEqual(elements[0].points[0], [0, 0]);
  assert.notDeepEqual(elements[0].points, stroke.points);
  cleanup();
  assert.equal(listeners.length, 0);
});

test("penControls: toolbar slots follow the setting and Remove from toolbar writes it", async () => {
  const set = [];
  let toolbarPens = "fine,highlighter";
  const env = {
    win: { localStorage: null }, doc: {},
    settings: () => ({ toolbarPens }),
    setSetting: async (k, v) => { set.push([k, v]); toolbarPens = v; return true; },
    toast: () => {}, pick: async () => null, form: async () => null,
  };
  const controls = pens.penControls(env);
  assert.deepEqual(controls.toolbarSlots().map((s) => s.id), ["fine", "highlighter"]);
  await controls.removeSlot("fine");
  assert.deepEqual(set, [["toolbarPens", "highlighter"]]);
  assert.deepEqual(controls.toolbarSlots().map((s) => s.id), ["highlighter"]);
});

// ---- export crop ----

test("crop maths: a box crossing shapes maps to the right SVG viewBox and PNG offset", () => {
  // elements span 0..200 x 0..100, exported with padding 10 into a 220 x 120 viewBox.
  const geo = cropRectGeometry({ elementsBounds: [0, 0, 200, 100], rect: { x: 50, y: -20, width: 100, height: 60 }, margin: 5, exportPadding: 10, svgViewBox: [0, 0, 220, 120] });
  assert.deepEqual(geo, { x: 55, y: -15, width: 110, height: 70 });
  const png = pngCropTransform({ elementsBounds: [0, 0, 200, 100], rect: { x: 50, y: -20, width: 100, height: 60 }, margin: 5, exportPadding: 10, pngWidth: 440, pngHeight: 240 });
  assert.deepEqual(png, { outWidth: 220, outHeight: 140, dx: -110, dy: 30, dw: 440, dh: 240 });
  assert.equal(cropRectGeometry({ elementsBounds: [0, 0, 1, 1], rect: { x: 0, y: 0, width: 0, height: 5 }, svgViewBox: [0, 0, 1, 1] }), null);
});

test("cropSvgToRect rewrites the root viewBox and size and stretches the background, keeping every shape", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120" width="220" height="120"><rect x="0" y="0" width="220" height="120" fill="#ffffff"></rect><g><path d="M0 0L300 0"/></g></svg>';
  const out = cropSvgToRect(svg, { elementsBounds: [0, 0, 200, 100], rect: { x: 50, y: 0, width: 100, height: 50 }, margin: 0, exportPadding: 10 });
  assert.match(out, /<svg[^>]*viewBox="60 10 100 50"/);
  assert.match(out, /<svg[^>]*width="100"/);
  assert.match(out, /<svg[^>]*height="50"/);
  assert.match(out, /<rect x="60" y="10" width="100" height="50" fill="#ffffff">/);
  assert.match(out, /M0 0L300 0/);
});

test("output size: padding and scale in pixels, SVG at 1x, Match screen uses the display scale", () => {
  assert.deepEqual(exportOutputSize({ sceneSize: { w: 100, h: 50 }, padding: 10, scale: 2 }), { w: 240, h: 140, baseW: 120, baseH: 70, scale: 2, capped: false });
  assert.equal(exportOutputSize({ sceneSize: { w: 100, h: 50 }, padding: 0, format: "svg" }).w, 100);
  assert.equal(exportOutputSize({ sceneSize: { w: 100, h: 50 }, padding: 0, scale: "screen", dpr: 3 }).w, 300);
  assert.equal(exportOutputSize({ sceneSize: null }), null);
  const fields = exportFields(EXPORT_DEFAULTS, { dpr: 2 });
  assert.equal(fields.find((f) => f.key === "scale").screenScale, 2);
});

test("the area field offers frames and a box, and readChoice keeps the chosen frame or box", () => {
  const frames = [{ id: "f1", name: "Intro" }, { id: "f2", name: "" }];
  const fields = exportFields({ ...EXPORT_DEFAULTS, area: "frame", frameId: "f2" }, { hasSelection: true, frames });
  assert.deepEqual(fields.find((f) => f.key === "area").options.map((o) => o.value), ["all", "selection", "frame", "box"]);
  const frameField = fields.find((f) => f.key === "frameId");
  assert.equal(frameField.value, "f2");
  assert.deepEqual(frameField.options.map((o) => o.label), ["Intro", "Frame 2"]);
  assert.equal(readChoice({ area: "frame", frameId: "zz", padding: 1, scale: 1 }, { frames }).choice.frameId, "f1");
  assert.equal(readChoice({ area: "frame", padding: 1, scale: 1 }).choice.area, "all");
  const box = readChoice({ area: "box", box: { x: 1, y: 2, width: 30, height: 40 }, padding: 1, scale: 1 }).choice;
  assert.deepEqual(box.box, { x: 1, y: 2, width: 30, height: 40 });
});

// ---- remembered options ----

test("remembered export options round-trip, and the drawing's own options win over the global default", () => {
  const choice = readChoice({ area: "box", format: "svg", background: "transparent", theme: "dark", padding: 12, scale: 3, scene: true }).choice;
  const stored = serializeExportDefaults(choice);
  assert.deepEqual(parseExportDefaults(stored), { format: "svg", background: "transparent", theme: "dark", area: "box", padding: 12, scale: 3, scene: true });
  assert.deepEqual(parseExportDefaults("not json"), {});
  assert.deepEqual(parseExportDefaults('{"format":"gif","padding":"x","scope":"selection"}'), { area: "selection" });
  const merged = mergeExport({ format: "png", area: "all" }, null, { ...EXPORT_DEFAULTS, ...parseExportDefaults(stored) });
  assert.equal(merged.format, "png");
  assert.equal(merged.area, "all");
  assert.equal(merged.theme, "dark");
  assert.deepEqual(exportOptionChanges(choice), { format: "svg", area: "box", background: "transparent", theme: "dark", padding: 12, scale: 3, scene: true });
});

test("an export saves its values as the global default, and the next drawing starts from them", async () => {
  let saved = null;
  const svgCalls = [];
  const elements = [baseElement("a", "rectangle", 0, 0, 10, 10), baseElement("b", "rectangle", 100, 100, 10, 10)];
  const make = (answers) => {
    const queue = [...answers];
    const app = { state: { theme: "light" }, files: {}, getSceneElementsIncludingDeleted: () => elements };
    const calls = { form: null, toasts: [] };
    const env = {
      doc: {}, api: {}, host: { pullBlock: (uid) => ({ uid, string: "{{[[excalidraw]]}}", children: [] }) },
      win: { Blob, File: class extends Blob {} },
      settings: () => ({ exportDefaults: saved ?? "{}" }),
      setSetting: async (k, v) => { if (k === "exportDefaults") saved = v; return true; },
      need: () => ({ app, drawingUid: "drw000001" }),
      live: () => elements, selectedIds: () => [], toast: (m) => calls.toasts.push(m), scripted: () => true,
      form: async (spec) => { calls.form = spec; const v = {}; for (const f of spec.fields) v[f.key] = f.value; return { ...v, ...queue.shift() }; },
      setAppState: () => true,
      plexus: () => ({ scene: () => ({ exportSvg: async (ids, opts) => { svgCalls.push({ ids, opts }); return '<svg viewBox="0 0 10 10" width="10" height="10"></svg>'; } }) }),
    };
    return { env, calls };
  };
  const first = make([{ area: "box", box: { x: 95, y: 95, width: 20, height: 20 }, format: "svg", theme: "dark", padding: 4 }]);
  await options.exportWithOptions(first.env);
  assert.deepEqual(svgCalls[0].opts, { rect: { x: 95, y: 95, width: 20, height: 20 }, margin: 4 });
  assert.ok(saved && JSON.parse(saved).theme === "dark");
  const second = make([null]);
  await options.exportWithOptions(second.env);
  const field = (k) => second.calls.form.fields.find((f) => f.key === k).value;
  assert.equal(field("theme"), "dark");
  assert.equal(field("padding"), 4);
});

// ---- pair naming ----

test("pair naming adds -light and -dark to the stored image name", () => {
  assert.deepEqual(exportPairNames("drawing", "png"), { lightAlt: "drawing-light", darkAlt: "drawing-dark", lightFile: "drawing-light.png", darkFile: "drawing-dark.png" });
  assert.equal(exportPairNames("drawing-dark.svg", "svg").lightFile, "drawing-light.svg");
  assert.equal(exportPairNames("", ".PNG").darkFile, "drawing-dark.png");
});

test("export image plan: single stays as before, pair reuses the image and adds the dark one, back to single removes it", () => {
  const single = [{ uid: "img", string: "![drawing](https://x/1.png)" }, { uid: "hsh", string: "`abc`" }];
  assert.deepEqual(exportImagesPlan({ markChildren: single, hash: "abc" }), { action: "skip" });
  const toPair = exportImagesPlan({ markChildren: single, hash: "abc", pair: true });
  assert.equal(toPair.action, "update");
  assert.equal(toPair.hash, "abc:pair");
  assert.deepEqual(toPair.slots.map((s) => [s.alt, s.uid, s.dark, s.file]), [["drawing-light", "img", false, "drawing-light.png"], ["drawing-dark", null, true, "drawing-dark.png"]]);
  assert.deepEqual(toPair.remove, []);
  const pair = [{ uid: "l", string: "![drawing-light](u1)" }, { uid: "d", string: "![drawing-dark](u2)" }, { uid: "h", string: "`abc:pair`" }];
  assert.deepEqual(exportImagesPlan({ markChildren: pair, hash: "abc", pair: true }), { action: "skip" });
  assert.equal(exportImagesPlan({ markChildren: pair, hash: "new", pair: true }).slots[1].uid, "d");
  const back = exportImagesPlan({ markChildren: pair, hash: "abc" });
  assert.deepEqual(back.slots.map((s) => [s.alt, s.uid]), [["drawing", "l"]]);
  assert.deepEqual(back.remove, [{ uid: "d", url: "u2" }]);
  const fresh = exportImagesPlan({ markChildren: [], hash: "abc", pair: true });
  assert.deepEqual(fresh.slots.map((s) => s.order), [0, 1]);
  assert.equal(fresh.hashUid, null);
});
