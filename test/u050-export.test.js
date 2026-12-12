import assert from "node:assert/strict";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { EXPORT_MARK } from "../src/model/carry.js";
import { exportDark } from "../src/model/drawing-options.js";
import { exportImagesPlan } from "../src/model/export-tools.js";
import { parseOverrides, parseSizeToken, pixelBox, serializeOverrides, sizeToken, withOverride } from "../src/model/refdisplay.js";
import { readSettings } from "../src/settings.js";

test("size token parses width and width x height", () => {
  assert.deepEqual(parseSizeToken("400"), { w: 400, h: null });
  assert.deepEqual(parseSizeToken("400x300"), { w: 400, h: 300 });
  assert.deepEqual(parseSizeToken(" 400 X 300 "), { w: 400, h: 300 });
  assert.deepEqual(parseSizeToken("400px"), { w: 400, h: null });
  assert.deepEqual(parseSizeToken(""), { w: null, h: null });
  assert.equal(parseSizeToken("wide"), null);
  assert.equal(parseSizeToken("10"), null);
  assert.equal(parseSizeToken("400x5"), null);
  assert.equal(sizeToken({ w: 400 }), "400");
  assert.equal(sizeToken({ w: 400, h: 300 }), "400x300");
  assert.equal(sizeToken({ size: "m" }), "");
});

test("override round trip keeps w and h; h without w is dropped", () => {
  const map = withOverride({}, "blk000001", "reg000001", { w: 400, h: 300, size: "l" });
  const stored = serializeOverrides(map);
  const back = parseOverrides(JSON.stringify(stored));
  assert.deepEqual(back["blk000001|reg000001"], { size: "l", w: 400, h: 300 });
  const wOnly = parseOverrides({ "a|b": { w: 400 } });
  assert.deepEqual(wOnly["a|b"], { w: 400 });
  assert.equal(parseOverrides({ "a|b": { h: 300 } })["a|b"], undefined);
  const cleared = withOverride(map, "blk000001", "reg000001", { w: null, h: null });
  assert.deepEqual(cleared["blk000001|reg000001"], { size: "l" });
});

test("pixel size wins over s/m/l and width alone keeps the aspect", () => {
  assert.deepEqual(pixelBox({ size: "l", w: 400 }), { width: "400px", height: "auto", objectFit: "" });
  assert.deepEqual(pixelBox({ size: "s", w: 400, h: 300 }), { width: "400px", height: "300px", objectFit: "contain" });
  assert.equal(pixelBox({ size: "s" }), null);
  assert.equal(pixelBox({ h: 300 }), null);
});

test("export theme: light and dark win, follow and unset use Roam", () => {
  assert.equal(exportDark("dark", false), true);
  assert.equal(exportDark("light", true), false);
  assert.equal(exportDark("follow", true), true);
  assert.equal(exportDark(undefined, false), false);
  assert.equal(exportDark(undefined, true), true);
});

test("plan: format png keeps the old names, svg and both add svg slots", () => {
  const png = exportImagesPlan({ markChildren: [], hash: "h" });
  assert.deepEqual(png.slots.map((s) => [s.alt, s.file, s.ext]), [["drawing", "drawing.png", "png"]]);
  const svg = exportImagesPlan({ markChildren: [], hash: "h", format: "svg" });
  assert.deepEqual(svg.slots.map((s) => [s.alt, s.file, s.ext]), [["drawing-svg", "drawing.svg", "svg"]]);
  const both = exportImagesPlan({ markChildren: [], hash: "h", format: "both" });
  assert.deepEqual(both.slots.map((s) => s.file), ["drawing.png", "drawing.svg"]);
  const pairBoth = exportImagesPlan({ markChildren: [], hash: "h", format: "both", pair: true });
  assert.deepEqual(pairBoth.slots.map((s) => s.file), ["drawing-light.png", "drawing-dark.png", "drawing-svg-light.svg", "drawing-svg-dark.svg"]);
});

test("plan: switching png to svg reuses the image block and removes nothing extra", () => {
  const children = [{ uid: "i1", string: "![drawing](https://f/one.png)" }, { uid: "h1", string: "`h`" }];
  const toSvg = exportImagesPlan({ markChildren: children, hash: "h", format: "svg" });
  assert.equal(toSvg.action, "update");
  assert.equal(toSvg.slots[0].uid, "i1");
  assert.equal(toSvg.slots[0].oldUrl, "https://f/one.png");
  assert.deepEqual(toSvg.remove, []);
  const settled = [{ uid: "i1", string: "![drawing-svg](https://f/one.svg)" }, { uid: "h1", string: "`h:svg`" }];
  assert.deepEqual(exportImagesPlan({ markChildren: settled, hash: "h", format: "svg" }), { action: "skip" });
  const fromBoth = [{ uid: "i1", string: "![drawing](https://f/a.png)" }, { uid: "i2", string: "![drawing-svg](https://f/a.svg)" }, { uid: "h1", string: "`h:both`" }];
  const toPng = exportImagesPlan({ markChildren: fromBoth, hash: "h", format: "png" });
  assert.deepEqual(toPng.remove, [{ uid: "i2", url: "https://f/a.svg" }]);
});

test("setting: Keep export image as defaults to png and accepts svg and both", () => {
  assert.equal(readSettings({ settings: { get: () => undefined } }).exportFormat, "png");
  const pick = (value) => readSettings({ settings: { get: (id) => (id === "export-format" ? value : undefined) } }).exportFormat;
  assert.equal(pick("svg"), "svg");
  assert.equal(pick("both"), "both");
  assert.equal(pick("gif"), "png");
});

const DRAWING = "draw00001";

function graph(seed = []) {
  let n = 0;
  const blocks = new Map();
  const put = (uid, string, parentUid, order) => {
    const rec = { uid, string, order: typeof order === "number" ? order : 0, children: [] };
    blocks.set(uid, rec);
    const parent = parentUid ? blocks.get(parentUid) : null;
    if (parent) { parent.children.push(rec); parent.children.sort((a, b) => a.order - b.order); }
    return rec;
  };
  put(DRAWING, "{{[[excalidraw]]}}", null, 0);
  for (const row of seed) put(row.uid, row.string, row.parent ?? DRAWING, row.order);
  const pull = (uid) => {
    const rec = blocks.get(uid);
    return rec ? { uid: rec.uid, string: rec.string, children: rec.children.map((c) => ({ uid: c.uid, string: c.string })) } : null;
  };
  const deletedFiles = [];
  return {
    blocks, pull, deletedFiles,
    host: {
      pullBlock: pull,
      createBlock: async ({ parentUid, order, string }) => { n += 1; put(`made${n}`, string, parentUid, order); return `made${n}`; },
      deleteBlock: async (uid) => { blocks.delete(uid); for (const p of blocks.values()) p.children = p.children.filter((c) => c.uid !== uid); return true; },
      regionsOf: () => [],
      graphName: () => "notes",
    },
    api: {
      data: { block: { update: async ({ block }) => { const rec = blocks.get(block.uid); if (rec) rec.string = block.string; } } },
      file: { delete: async (arg) => { deletedFiles.push(arg.url); } },
    },
  };
}

function rig({ settings = {}, theme = "light", seed = [] } = {}) {
  const g = graph([{ uid: "mark00001", string: EXPORT_MARK, order: 0 }, ...seed]);
  const elements = [{ id: "r1", type: "rectangle", isDeleted: false, version: 1 }];
  const state = { theme, editingTextElement: null, exportWithDarkMode: false };
  const app = {
    state,
    files: {},
    getSceneElements: () => elements,
    getSceneElementsIncludingDeleted: () => elements,
    updateScene(update) { if (update.appState) Object.assign(state, update.appState); },
  };
  const calls = { png: [], svg: [], uploads: [] };
  let n = 0;
  const actions = createActions({
    host: g.host,
    native: {
      activeEditor: () => ({ app, drawingUid: DRAWING }),
      selectedElementIds: () => [],
      captureSelectionPng: async (_a, _ids, opts) => { calls.png.push(opts.dark); return new Blob(["png"], { type: "image/png" }); },
      captureSelectionSvg: async () => { calls.svg.push(state.exportWithDarkMode); return '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'; },
    },
    toaster: { show() {} },
    doc: {},
    clipboard: { write() {} },
    api: g.api,
    getSettings: () => settings,
    upload: async (file) => { n += 1; calls.uploads.push(file.name); return `https://files.example/${n}-${file.name}`; },
  });
  const images = () => g.pull("mark00001").children.filter((c) => c.string.startsWith("![")).map((c) => c.string);
  return { actions, app, g, calls, images, state };
}

test("Keep export image: png only uploads one png", async () => {
  const r = rig();
  await r.actions.keepExportImage();
  assert.deepEqual(r.calls.uploads, ["drawing.png"]);
  assert.deepEqual(r.calls.svg, []);
  assert.deepEqual(r.images(), ["![drawing](https://files.example/1-drawing.png)"]);
});

test("Keep export image: svg only uploads one svg and puts the dark flag back", async () => {
  const r = rig({ settings: { exportFormat: "svg" } });
  await r.actions.keepExportImage();
  assert.deepEqual(r.calls.uploads, ["drawing.svg"]);
  assert.deepEqual(r.calls.png, []);
  assert.deepEqual(r.images(), ["![drawing-svg](https://files.example/1-drawing.svg)"]);
  assert.equal(r.state.exportWithDarkMode, false);
});

test("Keep export image: both uploads png and svg; switching to png later deletes the svg file", async () => {
  const settings = { exportFormat: "both" };
  const r = rig({ settings });
  await r.actions.keepExportImage();
  assert.deepEqual(r.calls.uploads, ["drawing.png", "drawing.svg"]);
  assert.equal(r.images().length, 2);
  settings.exportFormat = "png";
  await r.actions.syncOnClose(r.app, DRAWING);
  assert.deepEqual(r.images(), ["![drawing](https://files.example/3-drawing.png)"]);
  assert.deepEqual(r.g.deletedFiles.sort(), ["https://files.example/1-drawing.png", "https://files.example/2-drawing.svg"]);
});

test("Keep export image: a drawing's Export theme beats Roam, Follow uses Roam", async () => {
  const dark = rig({ theme: "light", seed: [{ uid: "opt00001", string: "Export theme:: dark", order: 1 }] });
  await dark.actions.keepExportImage();
  assert.deepEqual(dark.calls.png, [true]);
  const light = rig({ theme: "dark", seed: [{ uid: "opt00001", string: "Export theme:: light", order: 1 }] });
  await light.actions.keepExportImage();
  assert.deepEqual(light.calls.png, [false]);
  const follow = rig({ theme: "dark", seed: [{ uid: "opt00001", string: "Export theme:: follow", order: 1 }] });
  await follow.actions.keepExportImage();
  assert.deepEqual(follow.calls.png, [true]);
  const none = rig({ theme: "dark" });
  await none.actions.keepExportImage();
  assert.deepEqual(none.calls.png, [true]);
});

test("Keep export image: svg export honours the drawing's Export theme", async () => {
  const r = rig({ settings: { exportFormat: "svg" }, theme: "light", seed: [{ uid: "opt00001", string: "Export theme:: dark", order: 1 }] });
  await r.actions.keepExportImage();
  assert.deepEqual(r.calls.svg, [true]);
  assert.equal(r.state.exportWithDarkMode, false);
});

test("Keep export image: changing the drawing's Export theme rewrites the picture", async () => {
  const r = rig({ theme: "light" });
  await r.actions.keepExportImage();
  r.g.blocks.set("opt00001", { uid: "opt00001", string: "Export theme:: dark", order: 1, children: [] });
  r.g.blocks.get(DRAWING).children.push(r.g.blocks.get("opt00001"));
  await r.actions.syncOnClose(r.app, DRAWING);
  assert.deepEqual(r.calls.png, [false, true]);
});
