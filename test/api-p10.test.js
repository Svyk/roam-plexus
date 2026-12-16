import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { API_VERSION, createPublicApi, createSceneRegistry } from "../src/api.js";
import { METHODS } from "../src/model/api-docs.js";
import { createWriteGuard } from "../src/host/guard.js";

const measure = (s, fs) => s.length * fs * 0.5;
const el = (id, x, y, w, h, extra = {}) => ({ id, type: "rectangle", x, y, width: w, height: h, angle: 0, isDeleted: false, groupIds: [], frameId: null, boundElements: null, version: 1, ...extra });
const best = (fn, runs = 3) => { let min = Infinity; for (let i = 0; i < runs; i += 1) { const t = performance.now(); fn(); min = Math.min(min, performance.now() - t); } return min; };

function makeEmitter() {
  const bags = new Map();
  return {
    on(type, cb) { if (!bags.has(type)) bags.set(type, new Set()); bags.get(type).add(cb); },
    off(type, cb) { bags.get(type)?.delete(cb); },
    emit(type, detail) { for (const cb of [...(bags.get(type) || [])]) cb(detail); },
    count: () => [...bags.values()].reduce((n, b) => n + b.size, 0),
  };
}

function fixture({ elements, host = {}, native: nativeExtra = {}, imageTools, open = true } = {}) {
  const changeListeners = new Set();
  const app = {
    state: { selectedElementIds: {}, selectedGroupIds: {}, scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 800, height: 600, offsetLeft: 0, offsetTop: 0, viewModeEnabled: false, viewBackgroundColor: "#ffffff" },
    els: elements ?? [el("a", 0, 0, 10, 10), el("b", 20, 0, 10, 10), el("c", 40, 0, 10, 10)],
    files: {},
    added: [],
    updates: [],
    onChangeEmitter: { on: (cb) => { changeListeners.add(cb); return () => changeListeners.delete(cb); } },
    getSceneElementsIncludingDeleted() { return this.els; },
    updateScene(u) { this.updates.push(u); if (u.elements) this.els = u.elements; if (u.appState) Object.assign(this.state, u.appState); changeListeners.forEach((cb) => cb()); },
    addFiles(list) { this.added.push(...list); for (const f of list) this.files[f.id] = f; },
  };
  const ctx = { drawingUid: "d1", app };
  const captures = [];
  const zooms = [];
  const native = {
    activeEditor: () => (open ? ctx : null),
    waitNotLoading: async () => true,
    zoomTo: (a, bbox, opts) => { zooms.push({ bbox, opts }); },
    captureSelectionSvg: async (a, ids) => { captures.push({ kind: "svg", ids }); return '<svg width="10" height="10"></svg>'; },
    captureSelectionPng: async (a, ids, o) => { captures.push({ kind: "png", ids, o }); return { size: 1 }; },
    ...nativeExtra,
  };
  const guard = createWriteGuard({ toaster: { show() {} } });
  const reg = createSceneRegistry({ native, doc: {}, raf: (fn) => fn(), guard, measure, imageTools });
  const emitter = makeEmitter();
  const hostObj = { graphName: () => "g", pullBlock: () => ({ string: "{{[[excalidraw]]}}" }), ...host };
  const api = createPublicApi({ host: hostObj, actions: {}, emitter, version: "0.36.0", scenes: reg, measure });
  return { app, ctx, reg, api, emitter, captures, zooms, changeListeners, host: hostObj, scene: () => reg.sceneFor(app, "d1") };
}

const live = (app) => app.els.filter((e) => !e.isDeleted);

test("apiVersion is 12 and the new methods are described in spec()", () => {
  const { api, scene } = fixture();
  assert.equal(API_VERSION, 12);
  assert.equal(api.apiVersion, 12);
  for (const v of [6, 7, 8, 9, 10, 11, 12]) assert.deepEqual(api.validate("apiVersion", v), { ok: true, data: v });
  assert.deepEqual(api.validate("apiVersion", 13), { ok: false, error: "apiVersion must be 12" });
  const spec = api.spec();
  for (const name of ["icons", "listMethods", "create", "on", "scene.group", "scene.ungroup", "scene.addMermaid", "scene.addIcon", "scene.importSvg", "scene.addImage", "scene.imageOriginalSize", "scene.resetImageRatio", "scene.selected", "scene.inView", "scene.zoomTo", "scene.zoomToFit", "builder.sticky", "builder.connect", "builder.arrowThrough", "builder.label", "builder.group", "builder.embed"]) {
    assert.equal(typeof spec.described[name], "string", name);
    assert.ok(spec.described[name].length > 10 && spec.described[name].length <= 140, name);
  }
  assert.match(api.help(), /apiVersion 12/);
  const s = scene();
  const builder = api.build();
  for (const name of Object.keys(spec.described)) {
    const [ns, fn] = name.includes(".") ? name.split(".") : [null, name];
    const owner = ns === "scene" ? s : ns === "builder" ? builder : ns ? api[ns] : api;
    assert.equal(typeof owner[fn], "function", name);
  }
});

// ---- API-92 self-describing ----

test("listMethods describes every public method, and every method is in the table", () => {
  const { api, scene } = fixture();
  const listed = api.listMethods();
  assert.deepEqual(Object.keys(listed), ["api", "scene", "builder", "geometry", "color", "selectionActions", "panel", "latex", "mindmap"]);
  const names = new Set(Object.values(listed).flat().map((m) => m.name));
  for (const rows of Object.values(listed)) for (const row of rows) assert.ok(row.description.length > 8, row.name);
  const owners = { api, scene: scene(), builder: api.build(), geometry: api.geometry, color: api.color, selectionActions: api.selectionActions, panel: api.panel, latex: api.latex, mindmap: api.mindmap };
  for (const [group, owner] of Object.entries(owners)) {
    for (const key of Object.keys(owner)) {
      if (typeof owner[key] !== "function" || key === "seal") continue;
      const name = group === "api" ? key : `${group}.${key}`;
      assert.ok(names.has(name), `${name} is missing from the method table`);
    }
  }
  for (const name of names) {
    const [ns, fn] = name.includes(".") ? name.split(".") : ["api", name];
    assert.equal(typeof owners[ns][fn], "function", `${name} is in the table but not on the API`);
  }
  assert.ok(Object.keys(METHODS).length >= 130);
});

test("validate('call') checks the argument count and types of every public method", () => {
  const { api } = fixture();
  assert.deepEqual(api.validate("call", { method: "scene.group", args: [["a", "b"]] }), { ok: true, data: { method: "scene.group", args: [["a", "b"]] } });
  assert.equal(api.validate("call", { method: "scene.group", args: ["a"] }).ok, false);
  assert.match(api.validate("call", { method: "scene.group", args: ["a"] }).error, /ids must be a array|ids must be an array/);
  assert.match(api.validate("call", { method: "scene.group" }).error, /ids is required/);
  assert.match(api.validate("call", { method: "scene.group", args: [[], []] }).error, /at most 1/);
  assert.match(api.validate("call", { method: "nope.nothing", args: [] }).error, /Unknown method/);
  assert.match(api.validate("call", { args: [] }).error, /needs/);
  assert.match(api.validate("call", "x").error, /needs/);
  assert.match(api.validate("call", { method: "newId", args: "x" }).error, /array/);
  assert.equal(api.validate("call", { method: "newId" }).ok, true);
  assert.equal(api.validate("call", { method: "scene.zoomTo", args: [["a"], { margin: 4 }] }).ok, true);
  assert.equal(api.validate("call", { method: "scene.zoomTo", args: [["a"], "x"] }).ok, false);
  assert.equal(api.validate("call", { method: "builder.rect", args: [0, 0, 10, 10] }).ok, true);
  assert.match(api.validate("call", { method: "builder.rect", args: [0, 0, 10, NaN] }).error, /height must be a number/);
  assert.equal(api.validate("method", "scene.group").ok, true);
  assert.equal(api.validate("method", "scene.nope").ok, false);
  const data = { method: "scene.add", args: [[{ id: "x" }]] };
  const out = api.validate("call", data);
  out.data.args[0][0].id = "changed";
  assert.equal(data.args[0][0].id, "x");
});

// ---- API-14 group ----

test("scene.group puts elements and their bound text in one new outer group, in one write", () => {
  const { app, scene } = fixture({ elements: [el("a", 0, 0, 10, 10, { boundElements: [{ id: "t", type: "text" }] }), el("t", 1, 1, 5, 5, { type: "text", containerId: "a" }), el("b", 20, 0, 10, 10, { groupIds: ["old"] }), el("c", 40, 0, 10, 10)] });
  const gid = scene().group(["a", "b"]);
  assert.match(gid, /^g/);
  assert.equal(app.updates.length, 1);
  const m = new Map(app.els.map((e) => [e.id, e]));
  assert.deepEqual(m.get("a").groupIds, [gid]);
  assert.deepEqual(m.get("t").groupIds, [gid]);
  assert.deepEqual(m.get("b").groupIds, ["old", gid]);
  assert.deepEqual(m.get("c").groupIds, []);
  assert.ok(m.get("a").version > 1);
  assert.equal(m.get("c").version, 1);
});

test("scene.group counts a listed bound text as its container, skips locked and frames, and refuses fewer than two", () => {
  const { app, scene } = fixture({ elements: [el("a", 0, 0, 10, 10), el("t", 1, 1, 5, 5, { type: "text", containerId: "a" }), el("b", 20, 0, 10, 10, { locked: true }), el("f", 0, 0, 100, 100, { type: "frame" }), el("c", 40, 0, 10, 10)] });
  const s = scene();
  assert.throws(() => s.group(["a", "t"]), /at least two/);
  assert.throws(() => s.group(["a", "b"]), /at least two/);
  assert.throws(() => s.group(["a", "f"]), /frame/);
  assert.throws(() => s.group("a"), /array/);
  assert.equal(app.updates.length, 0);
  const gid = s.group(["t", "c"]);
  assert.deepEqual(app.els.find((e) => e.id === "a").groupIds, [gid]);
});

test("scene.ungroup removes the outermost group of each element and nothing else", () => {
  const { app, scene } = fixture({ elements: [el("a", 0, 0, 10, 10, { groupIds: ["in", "out"] }), el("b", 20, 0, 10, 10, { groupIds: ["out"] }), el("c", 40, 0, 10, 10, { groupIds: ["other"] })] });
  const s = scene();
  assert.equal(s.ungroup(["a"]), 1);
  const m = new Map(app.els.map((e) => [e.id, e]));
  assert.deepEqual(m.get("a").groupIds, ["in"]);
  assert.deepEqual(m.get("b").groupIds, []);
  assert.deepEqual(m.get("c").groupIds, ["other"]);
  const writes = app.updates.length;
  assert.equal(s.ungroup(["b"]), 0);
  assert.equal(app.updates.length, writes);
  assert.throws(() => s.ungroup("a"), /array/);
});

test("scene methods throw once the drawing is gone", () => {
  const { ctx, scene } = fixture();
  const s = scene();
  ctx.app = null;
  for (const call of [() => s.group(["a", "b"]), () => s.ungroup(["a"]), () => s.selected(), () => s.inView(), () => s.zoomToFit(), () => s.zoomTo(["a"]), () => s.addIcon("check"), () => s.addMermaid("flowchart TD\nA-->B"), () => s.importSvg("<svg/>")]) {
    assert.throws(call, /no longer open/);
  }
});

// ---- API-18 mermaid ----

test("scene.addMermaid adds a flowchart as shapes and arrows around the point", () => {
  const { app, scene } = fixture({ elements: [] });
  const ids = scene().addMermaid("flowchart TD\nA[Start] --> B[Next]\nB --> C[End]", { at: { x: 500, y: 300 } });
  assert.equal(ids.length, app.els.length);
  const types = app.els.map((e) => e.type);
  assert.equal(types.filter((t) => t === "rectangle").length, 3);
  assert.equal(types.filter((t) => t === "arrow").length, 2);
  assert.ok(app.els.every((e) => Number.isFinite(e.x) && Number.isFinite(e.y)));
  assert.equal(new Set(app.els.map((e) => e.id)).size, app.els.length);
  assert.equal(app.updates.length, 1);
  const xs = app.els.filter((e) => e.type === "rectangle").map((e) => e.x + e.width / 2);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 500) < 400);
});

test("scene.addMermaid refuses text it cannot read", () => {
  const { app, scene } = fixture({ elements: [] });
  const s = scene();
  assert.throws(() => s.addMermaid(""), /needs the mermaid text/);
  assert.throws(() => s.addMermaid(42), /needs the mermaid text/);
  assert.throws(() => s.addMermaid("sequenceDiagram\nA->>B: hi"), /Only a flowchart/);
  assert.throws(() => s.addMermaid("flowchart TD\nA --> B", { at: { x: "1", y: 2 } }), /at must be/);
  assert.equal(app.updates.length, 0);
});

// ---- API-20 icons ----

test("icons(query) lists names and scene.addIcon adds one grouped icon at a size", () => {
  const { api, app, scene } = fixture({ elements: [] });
  const names = api.icons("check");
  assert.ok(names.length > 0 && names.every((n) => typeof n === "string"));
  assert.ok(api.icons("").length > 10);
  assert.ok(api.icons("", { limit: 5 }).length <= 5);
  assert.deepEqual(api.icons("zzzzqqq"), []);
  assert.throws(() => api.icons(5), /query/);
  assert.throws(() => api.icons("a", { limit: 0 }), /limit/);
  const out = scene().addIcon(names[0], { at: { x: 100, y: 100 }, size: 120 });
  assert.equal(out.icon, names[0]);
  assert.ok(out.ids.length > 0);
  assert.equal(out.ids.length, app.els.length);
  assert.ok(app.els.every((e) => e.groupIds.includes(out.groupId)));
  assert.ok(app.els.every((e) => Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.width)));
  const box = api.geometry.bounds(app.els);
  assert.ok(Math.max(box.width, box.height) <= 125);
  assert.ok(Math.abs(box.x + box.width / 2 - 100) < 15);
});

test("scene.addIcon takes a colour and refuses unknown names, bad sizes and bad colours", () => {
  const { app, scene } = fixture({ elements: [] });
  const s = scene();
  s.addIcon("check", { color: "red" });
  assert.ok(app.els.some((e) => e.strokeColor === "#ff0000"));
  const count = app.els.length;
  assert.throws(() => s.addIcon("not-an-icon"), /Unknown icon/);
  assert.throws(() => s.addIcon(""), /icon name/);
  assert.throws(() => s.addIcon("check", { size: 2 }), /size must be/);
  assert.throws(() => s.addIcon("check", { size: NaN }), /size must be/);
  assert.throws(() => s.addIcon("check", { color: "nope" }), /color must be/);
  assert.throws(() => s.addIcon("check", { at: { x: 1 } }), /at must be/);
  assert.equal(app.els.length, count);
});

// ---- API-21 svg ----

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="0" y="0" width="100" height="50" fill="#f00"/><circle cx="50" cy="25" r="10" fill="#00f"/></svg>';

test("scene.importSvg adds editable shapes at the natural size times scale", () => {
  const { app, scene } = fixture({ elements: [] });
  const out = scene().importSvg(SVG, { at: { x: 200, y: 100 } });
  assert.equal(out.ids.length, 2);
  const rect = app.els.find((e) => e.type === "rectangle");
  assert.ok(Math.abs(rect.width - 100) < 0.5 && Math.abs(rect.height - 50) < 0.5);
  assert.ok(Math.abs(rect.x + rect.width / 2 - 200) < 0.5);
  assert.ok(app.els.every((e) => e.groupIds.includes(out.groupId)));
  const big = fixture({ elements: [] });
  big.scene().importSvg(SVG, { scale: 3 });
  const r2 = big.app.els.find((e) => e.type === "rectangle");
  assert.ok(Math.abs(r2.width - 300) < 0.5);
});

test("scene.importSvg refuses bad input and bad options without writing", () => {
  const { app, scene } = fixture({ elements: [] });
  const s = scene();
  assert.throws(() => s.importSvg(""), /needs the SVG/);
  assert.throws(() => s.importSvg(7), /needs the SVG/);
  assert.throws(() => s.importSvg("<svg><rect"), /readable|shapes/);
  assert.throws(() => s.importSvg("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), /no shapes|no visible/i);
  assert.throws(() => s.importSvg(SVG, { scale: 0 }), /scale/);
  assert.throws(() => s.importSvg(SVG, { scale: 1000 }), /scale/);
  assert.throws(() => s.importSvg(SVG, { scale: NaN }), /scale/);
  assert.equal(app.updates.length, 0);
});

// ---- API-15 images ----

const PNG = "data:image/png;base64,iVBORw0KGgo=";
function imageFixture(extra = {}) {
  const calls = { upload: [], fetch: [] };
  const tools = {
    loadSize: async () => ({ width: 1000, height: 500 }),
    readDataURL: async () => PNG,
    fetchBlob: async (url) => { calls.fetch.push(url); return { type: "image/png", size: 10 }; },
    makeFile: (bytes, name, type) => ({ bytes, name, type, size: bytes.length }),
    upload: async (file) => { calls.upload.push(file); return { url: "https://firebase.example/img.png" }; },
    ...extra,
  };
  return { ...fixture({ elements: [], imageTools: tools }), calls };
}

test("scene.addImage from a data URL registers the file, uploads it and adds a fitted image", async () => {
  const { app, scene, calls } = imageFixture();
  const out = await scene().addImage({ dataUrl: PNG, at: { x: 300, y: 200 } });
  assert.equal(app.added.length, 1);
  assert.equal(app.added[0].dataURL, PNG);
  assert.equal(app.added[0].mimeType, "image/png");
  assert.equal(calls.upload.length, 1);
  assert.equal(calls.upload[0].type, "image/png");
  const img = app.els.find((e) => e.type === "image");
  assert.equal(img.id, out.id);
  assert.equal(img.fileId, app.added[0].id);
  assert.equal(img.customData.firebaseUrl, "https://firebase.example/img.png");
  assert.deepEqual([img.width, img.height], [480, 240]);
  assert.ok(Math.abs(img.x + img.width / 2 - 300) < 0.01);
  assert.equal(app.updates.length, 1);
});

test("scene.addImage keeps the ratio when only one side is given, and uses both when both are", async () => {
  const one = imageFixture();
  await one.scene().addImage({ dataUrl: PNG, width: 200 });
  const a = one.app.els.find((e) => e.type === "image");
  assert.deepEqual([a.width, a.height], [200, 100]);
  const both = imageFixture();
  await both.scene().addImage({ dataUrl: PNG, width: 50, height: 90 });
  const b = both.app.els.find((e) => e.type === "image");
  assert.deepEqual([b.width, b.height], [50, 90]);
});

test("scene.addImage from a file reads it, and without Roam's upload it adds no firebase url", async () => {
  const { app, scene } = imageFixture({ upload: undefined });
  const file = { size: 2048, type: "image/png", name: "x.png" };
  await scene().addImage({ file });
  const img = app.els.find((e) => e.type === "image");
  assert.equal(img.customData, undefined);
  assert.equal(app.added.length, 1);
});

test("scene.addImage with a url uses it as given and fetches only when asked", async () => {
  const plain = imageFixture();
  await plain.scene().addImage({ url: "https://example.com/a.png", width: 300, height: 200 });
  const img = plain.app.els.find((e) => e.type === "image");
  assert.equal(img.customData.firebaseUrl, "https://example.com/a.png");
  assert.equal(plain.calls.fetch.length, 0);
  assert.equal(plain.app.added.length, 0);
  assert.deepEqual([img.width, img.height], [300, 200]);
  const bare = imageFixture();
  await bare.scene().addImage({ url: "https://example.com/b.png" });
  assert.deepEqual([bare.app.els[0].width, bare.app.els[0].height], [480, 360]);
  const fetched = imageFixture();
  await fetched.scene().addImage({ url: "https://example.com/c.png", fetch: true });
  assert.deepEqual(fetched.calls.fetch, ["https://example.com/c.png"]);
  assert.equal(fetched.app.added.length, 1);
});

test("scene.addImage refuses bad input before writing", async () => {
  const { app, scene } = imageFixture();
  const s = scene();
  await assert.rejects(s.addImage(), /needs/);
  await assert.rejects(s.addImage({}), /exactly one/);
  await assert.rejects(s.addImage({ dataUrl: PNG, url: "https://x.example/a.png" }), /exactly one/);
  await assert.rejects(s.addImage({ dataUrl: "hello" }), /data: URL/);
  await assert.rejects(s.addImage({ dataUrl: "data:text/plain;base64,AAAA" }), /hold an image/);
  await assert.rejects(s.addImage({ dataUrl: PNG, width: -2 }), /width must be/);
  await assert.rejects(s.addImage({ url: "ftp://x.example/a.png" }), /http/);
  await assert.rejects(s.addImage({ file: { size: 3, type: "text/plain" } }), /must be an image/);
  await assert.rejects(s.addImage({ file: "nope" }), /File or Blob/);
  await assert.rejects(s.addImage({ file: { size: 11 * 1024 * 1024, type: "image/png" } }), /over 10 MB/);
  await assert.rejects(s.addImage({ file: { size: 0, type: "image/png" } }), /empty/);
  const huge = `data:image/png;base64,${"A".repeat(15 * 1024 * 1024)}`;
  await assert.rejects(s.addImage({ dataUrl: huge }), /over 10 MB/);
  await assert.rejects(s.addImage({ dataUrl: PNG, at: { x: "a", y: 1 } }), /at must be/);
  assert.equal(app.updates.length, 0);
  assert.equal(app.added.length, 0);
});

test("scene.addImage refuses a fetched url that is not an image, and a gone editor", async () => {
  const notImage = imageFixture({ fetchBlob: async () => ({ type: "text/html", size: 9 }) });
  await assert.rejects(notImage.scene().addImage({ url: "https://x.example/a", fetch: true }), /did not return an image/);
  const { ctx, scene } = imageFixture();
  const s = scene();
  ctx.app = null;
  await assert.rejects(s.addImage({ dataUrl: PNG }), /no longer open/);
});

test("scene.imageOriginalSize and resetImageRatio read the natural size from the file", async () => {
  const image = { type: "image", id: "i", x: 100, y: 100, width: 200, height: 200, fileId: "f", angle: 0, isDeleted: false, groupIds: [], version: 1, boundElements: null };
  const { app, scene } = fixture({ elements: [image], imageTools: { loadSize: async () => ({ width: 640, height: 320 }) } });
  app.files.f = { dataURL: PNG };
  const s = scene();
  assert.deepEqual(await s.imageOriginalSize("i"), { width: 640, height: 320 });
  const out = await s.resetImageRatio("i");
  assert.deepEqual([out.width, out.height], [200, 100]);
  assert.equal(out.y, 150);
  assert.equal(app.els[0].height, 100);
  assert.equal(app.updates.length, 1);
  await assert.rejects(s.imageOriginalSize("nope"), /No image/);
  await assert.rejects(s.resetImageRatio("nope"), /No image/);
});

test("image size methods use the crop, refuse unloaded files and locked images", async () => {
  const cropped = { type: "image", id: "c", x: 0, y: 0, width: 50, height: 50, fileId: "f", crop: { width: 40, height: 20 }, angle: 0, isDeleted: false, groupIds: [], version: 1 };
  const locked = { type: "image", id: "l", x: 0, y: 0, width: 50, height: 50, fileId: "f", angle: 0, isDeleted: false, groupIds: [], version: 1, locked: true };
  const bare = { type: "image", id: "b", x: 0, y: 0, width: 50, height: 50, fileId: "gone", angle: 0, isDeleted: false, groupIds: [], version: 1 };
  const { app, scene } = fixture({ elements: [cropped, locked, bare], imageTools: { loadSize: async () => ({ width: 10, height: 10 }) } });
  app.files.f = { dataURL: PNG };
  const s = scene();
  assert.deepEqual(await s.imageOriginalSize("c"), { width: 40, height: 20 });
  await assert.rejects(s.resetImageRatio("l"), /locked/);
  await assert.rejects(s.imageOriginalSize("b"), /not loaded/);
  await assert.rejects(s.resetImageRatio("b"), /not loaded/);
});

// ---- API-36 / API-38 ----

test("scene.selected returns copies of the selection, and a selected frame brings its children", () => {
  const { app, scene } = fixture({ elements: [el("f", 0, 0, 100, 100, { type: "frame" }), el("a", 10, 10, 10, 10, { frameId: "f" }), el("b", 200, 0, 10, 10), el("d", 12, 12, 5, 5, { frameId: "f", isDeleted: true })] });
  const s = scene();
  assert.deepEqual(s.selected(), []);
  app.state.selectedElementIds = { f: true };
  assert.deepEqual(s.selected().map((e) => e.id), ["f", "a"]);
  assert.deepEqual(s.selected({ frameChildren: false }).map((e) => e.id), ["f"]);
  app.state.selectedElementIds = { b: true, a: true };
  const got = s.selected();
  assert.deepEqual(got.map((e) => e.id), ["a", "b"]);
  got[0].x = 999;
  assert.equal(app.els.find((e) => e.id === "a").x, 10);
});

test("scene.inView lists what touches the visible canvas and follows scroll and zoom", () => {
  const { app, scene } = fixture({ elements: [el("in", 100, 100, 50, 50), el("far", 5000, 5000, 50, 50), el("edge", 790, 590, 50, 50), el("gone", 100, 100, 5, 5, { isDeleted: true })] });
  const s = scene();
  assert.deepEqual(s.inView().map((e) => e.id), ["in", "edge"]);
  app.state.scrollX = -4900;
  app.state.scrollY = -4900;
  assert.deepEqual(s.inView().map((e) => e.id), ["far"]);
  app.state.zoom = { value: 0.1 };
  app.state.scrollX = 0;
  app.state.scrollY = 0;
  assert.equal(s.inView().length, 3);
  app.state.width = 0;
  assert.deepEqual(s.inView(), []);
});

test("scene.zoomTo takes margin and select, fits everything for an empty list, and still refuses nothing", () => {
  const { app, scene, zooms } = fixture();
  const s = scene();
  s.zoomTo(["a"], { margin: 10 });
  assert.deepEqual(zooms[0].bbox, [-10, -10, 20, 20]);
  s.zoomTo(["b", "c"], { select: true });
  assert.deepEqual(zooms[1].bbox, [20, 0, 50, 10]);
  assert.deepEqual(app.state.selectedElementIds, { b: true, c: true });
  s.zoomTo([]);
  assert.deepEqual(zooms[2].bbox, [0, 0, 50, 10]);
  s.zoomTo();
  assert.deepEqual(zooms[3].bbox, [0, 0, 50, 10]);
  assert.throws(() => s.zoomTo(["nope"]), /No elements/);
  assert.throws(() => s.zoomTo("a"), /array/);
  assert.throws(() => s.zoomTo(["a"], { margin: -1 }), /margin/);
  assert.throws(() => s.zoomTo(["a"], { margin: NaN }), /margin/);
  assert.equal(zooms.length, 4);
});

test("scene.zoomToFit fits the whole drawing without zooming past 100%", () => {
  const { scene, zooms } = fixture();
  scene().zoomToFit({ margin: 5 });
  assert.deepEqual(zooms[0].bbox, [-5, -5, 55, 15]);
  assert.deepEqual(zooms[0].opts, { maxZoom: 1 });
  const empty = fixture({ elements: [] });
  assert.throws(() => empty.scene().zoomToFit(), /Nothing to zoom/);
  assert.throws(() => empty.scene().zoomTo(), /No elements/);
  assert.throws(() => scene().zoomToFit({ margin: -2 }), /margin/);
});

// ---- API-54 export rect ----

test("exportSvg and exportPng with rect capture only what touches the area", async () => {
  const { scene, captures } = fixture({ elements: [el("a", 0, 0, 10, 10), el("b", 100, 0, 10, 10), el("c", 300, 0, 10, 10)] });
  const s = scene();
  await s.exportSvg(undefined, { rect: { x: -5, y: -5, width: 120, height: 30 } });
  assert.deepEqual(captures[0].ids, ["a", "b"]);
  await s.exportPng(["a", "c"], { rect: { x: -5, y: -5, width: 120, height: 30 } });
  assert.deepEqual(captures[1].ids, ["a"]);
  await s.exportSvg(undefined, { rect: { x: 200, y: -5, width: 50, height: 30 }, margin: 100 });
  assert.deepEqual(captures[2].ids, ["b", "c"]);
});

test("export rect refuses a bad rectangle, an empty area and a bad margin before capturing", async () => {
  const { scene, captures, app } = fixture();
  const s = scene();
  await assert.rejects(s.exportSvg(undefined, { rect: { x: 0, y: 0, width: 0, height: 5 } }), /width and a height/);
  await assert.rejects(s.exportSvg(undefined, { rect: { x: 0, y: 0, width: NaN, height: 5 } }), /rect must be/);
  await assert.rejects(s.exportSvg(undefined, { rect: "all" }), /rect must be/);
  await assert.rejects(s.exportSvg(undefined, { rect: { x: 9000, y: 9000, width: 5, height: 5 } }), /Nothing in that area/);
  await assert.rejects(s.exportPng(undefined, { rect: { x: 0, y: 0, width: 5, height: 5 }, margin: -1 }), /margin/);
  assert.equal(captures.length, 0);
  assert.equal(app.updates.length, 0);
});

// ---- API-61 scene hook ----

test("on('scene') without options is the scene event as before", () => {
  const { api, emitter } = fixture();
  const got = [];
  const off = api.on("scene", (d) => got.push(d));
  emitter.emit("scene", { uid: "d1", count: 3 });
  assert.deepEqual(got, [{ uid: "d1", count: 3 }]);
  off();
  emitter.emit("scene", { uid: "d1", count: 4 });
  assert.equal(got.length, 1);
  assert.equal(emitter.count(), 0);
  assert.throws(() => api.on("scene", "nope"), /handler required/);
  assert.throws(() => api.on("scene", () => {}, "x"), /options/);
  assert.throws(() => api.on("scene", () => {}, { keys: "zoom" }), /keys must be/);
  assert.throws(() => api.on("scene", () => {}, { track: [1] }), /track must be/);
});

test("on('scene', handler, { keys }) fires only when a watched app-state key changed", () => {
  const { api, app } = fixture();
  const got = [];
  const off = api.on("scene", (d) => got.push(d), { keys: ["zoom", "viewBackgroundColor"] });
  app.updateScene({ appState: { scrollX: 40 } });
  app.updateScene({ elements: app.els });
  assert.deepEqual(got, []);
  app.updateScene({ appState: { zoom: { value: 2 } } });
  assert.deepEqual(got, [{ uid: "d1", keys: ["zoom"], ids: [] }]);
  app.updateScene({ appState: { zoom: { value: 2 } } });
  assert.equal(got.length, 1);
  app.updateScene({ appState: { viewBackgroundColor: "#000" } });
  assert.deepEqual(got[1].keys, ["viewBackgroundColor"]);
  off();
  app.updateScene({ appState: { zoom: { value: 3 } } });
  assert.equal(got.length, 2);
  assert.equal(app.onChangeEmitter.on(() => {}) != null, true);
});

test("on('scene', handler, { track }) fires only when a tracked element changed", () => {
  const { api, app } = fixture();
  const got = [];
  api.on("scene", (d) => got.push(d), { track: ["a", "gone"] });
  app.updateScene({ elements: app.els.map((e) => (e.id === "b" ? { ...e, version: 2, x: 5 } : e)) });
  assert.deepEqual(got, []);
  app.updateScene({ elements: app.els.map((e) => (e.id === "a" ? { ...e, version: 2, x: 5 } : e)) });
  assert.deepEqual(got, [{ uid: "d1", keys: [], ids: ["a"] }]);
  app.updateScene({ elements: app.els.map((e) => (e.id === "a" ? { ...e, version: 3, isDeleted: true } : e)) });
  assert.deepEqual(got[1].ids, ["a"]);
  app.updateScene({ elements: [...app.els, el("gone", 0, 0, 1, 1)] });
  assert.deepEqual(got[2].ids, ["gone"]);
});

test("on('scene') with keys and track fires for either, a throwing handler does not stop the others, dispose cleans up", () => {
  const { api, app, reg, changeListeners } = fixture();
  const a = [];
  const b = [];
  api.on("scene", () => { throw new Error("boom"); }, { keys: ["zoom"] });
  api.on("scene", (d) => a.push(d), { keys: ["zoom"], track: ["b"] });
  api.on("scene", (d) => b.push(d), { track: ["c"] });
  const origError = console.error;
  console.error = () => {};
  try {
    app.updateScene({ appState: { zoom: { value: 2 } } });
    app.updateScene({ elements: app.els.map((e) => (e.id === "b" ? { ...e, version: 9 } : e)) });
  } finally { console.error = origError; }
  assert.equal(a.length, 2);
  assert.equal(b.length, 0);
  assert.equal(changeListeners.size, 1);
  reg.dispose();
  assert.equal(changeListeners.size, 0);
});

test("scene watchers re-attach when another drawing opens and detach when none is open", () => {
  const { api, emitter, ctx, app, changeListeners } = fixture();
  api.on("scene", () => {}, { keys: ["zoom"] });
  assert.equal(changeListeners.size, 1);
  const saved = ctx.app;
  ctx.app = null;
  emitter.emit("editor-close", { uid: "d1" });
  assert.equal(changeListeners.size, 0);
  ctx.app = saved;
  emitter.emit("editor-open", { uid: "d1" });
  assert.equal(changeListeners.size, 1);
  assert.ok(app);
});

test("a tracked scene watch costs little on a 5,000 element scene", () => {
  const elements = Array.from({ length: 5000 }, (_, i) => el(`e${i}`, i, i, 5, 5));
  const { api, app } = fixture({ elements });
  const got = [];
  api.on("scene", (d) => got.push(d), { track: ["e1", "e2", "e4999"], keys: ["zoom"] });
  const ms = best(() => app.updateScene({ appState: { scrollX: Math.random() } }));
  assert.ok(ms < budget(50), `${ms} ms`);
  assert.equal(got.length, 0);
  const next = elements.map((e, i) => (i === 4999 ? { ...e, version: 2 } : e));
  app.updateScene({ elements: next });
  assert.deepEqual(got[0].ids, ["e4999"]);
});

// ---- API-64 create hook, API-43 create options ----

test("on('create') fires for the API and for commands that call the host", async () => {
  const created = [];
  const { api, host } = fixture({ host: { createDrawing: async (a) => { created.push(a); return { uid: "n1", pageUid: "p1" }; } } });
  const got = [];
  const off = api.on("create", (d) => got.push(d));
  await api.create({ name: "Plan" });
  await host.createDrawing({ parentUid: "x" });
  assert.deepEqual(got, [{ uid: "n1", pageUid: "p1" }, { uid: "n1", pageUid: "p1" }]);
  assert.deepEqual(created[0], { title: "Plan" });
  off();
  await api.create({});
  assert.equal(got.length, 2);
  assert.throws(() => api.on("create", 5), /handler required/);
});

test("on('create') still fires when the host cannot be wrapped, and a throwing handler is isolated", async () => {
  const frozen = Object.freeze({ graphName: () => "g", pullBlock: () => ({ string: "" }), createDrawing: async () => ({ uid: "z", pageUid: null }) });
  const api = createPublicApi({ host: frozen, actions: {}, emitter: makeEmitter(), version: "1" });
  const got = [];
  api.on("create", () => { throw new Error("boom"); });
  api.on("create", (d) => got.push(d));
  const origError = console.error;
  console.error = () => {};
  try { await api.create(); } finally { console.error = origError; }
  assert.deepEqual(got, [{ uid: "z", pageUid: null }]);
});

test("dispose puts the host's createDrawing back", async () => {
  const original = async () => ({ uid: "u", pageUid: null });
  const { reg, host } = fixture({ host: { createDrawing: original } });
  assert.notEqual(host.createDrawing, original);
  reg.dispose();
  assert.equal(host.createDrawing, original);
});

test("create maps uid, name and where onto the host call and keeps the old keys working", async () => {
  const seen = [];
  const { api } = fixture({ host: { createDrawing: async (a) => { seen.push(a); return { uid: "n", pageUid: null }; } } });
  await api.create({ uid: "parent1", where: "first" });
  await api.create({ name: "Sketch", where: 3 });
  await api.create({ pageUid: "pg", title: "Old style", order: 2 });
  await api.create({ parentUid: "blk", where: "last" });
  assert.deepEqual(seen, [
    { parentUid: "parent1", order: 0 },
    { title: "Sketch", order: 3 },
    { pageUid: "pg", title: "Old style", order: 2 },
    { parentUid: "blk", order: "last" },
  ]);
});

test("create refuses bad options before it creates anything", async () => {
  const seen = [];
  const { api } = fixture({ host: { createDrawing: async (a) => { seen.push(a); return { uid: "n", pageUid: null }; } } });
  await assert.rejects(api.create("x"), /options object/);
  await assert.rejects(api.create({ name: 5 }), /name must be a string/);
  await assert.rejects(api.create({ where: "middle" }), /where must be/);
  await assert.rejects(api.create({ where: -1 }), /where must be/);
  await assert.rejects(api.create({ elements: "x" }), /elements must be/);
  await assert.rejects(api.create({ elements: [1] }), /elements must be/);
  await assert.rejects(api.create({ template: "5-why", elements: [{}] }), /not both/);
  await assert.rejects(api.create({ template: "no such template" }), /Unknown template/);
  assert.deepEqual(seen, []);
});

test("create with a starter template opens the new drawing and commits its elements", async () => {
  const committed = [];
  const { api, reg, host } = fixture({ host: { createDrawing: async () => ({ uid: "d1", pageUid: "pg" }), pageUidByTitle: () => null } });
  reg.commit = (elements, opts) => { committed.push({ elements, opts }); };
  const rows = api.templates();
  assert.ok(rows.some((t) => t.id === "five-why"));
  const out = await api.create({ template: "5-Why", name: "Why" });
  assert.equal(out.uid, "d1");
  assert.equal(committed.length, 1);
  assert.equal(committed[0].opts.uid, "d1");
  assert.ok(committed[0].elements.length > 5);
  assert.ok(out.ids.length > 0);
  assert.ok(host);
});

test("create with initial elements copies them with new ids", async () => {
  const committed = [];
  const { api, reg } = fixture({ host: { createDrawing: async () => ({ uid: "d1", pageUid: null }) } });
  reg.commit = (elements, opts) => { committed.push({ elements, opts }); };
  const source = [el("one", 0, 0, 50, 50, { boundElements: [{ id: "two", type: "text" }] }), el("two", 5, 5, 20, 10, { type: "text", containerId: "one" })];
  const out = await api.create({ elements: source });
  const [first, second] = committed[0].elements;
  assert.notEqual(first.id, "one");
  assert.equal(second.containerId, first.id);
  assert.deepEqual(out.ids, [first.id]);
  assert.equal(source[0].id, "one");
});

test("create says which drawing it made when it cannot fill it", async () => {
  const { api, reg } = fixture({ host: { createDrawing: async () => ({ uid: "d1", pageUid: null }) } });
  reg.commit = () => { throw new Error("not open"); };
  await assert.rejects(api.create({ elements: [el("one", 0, 0, 5, 5)] }), /Created the drawing d1 but could not fill it: not open/);
});

test("create with a saved template reads its drawing from the graph", async () => {
  const committed = [];
  const { api, reg } = fixture({
    host: {
      createDrawing: async () => ({ uid: "d1", pageUid: null }),
      pageUidByTitle: () => "tp",
      pullBlock: (uid) => (uid === "tp" ? { children: [{ uid: "tb", string: "My layout" }] } : { string: "{{[[excalidraw]]}}" }),
      firstDrawingChild: (uid) => (uid === "tb" ? "tdraw" : null),
      drawing: (uid) => (uid === "tdraw" ? { elements: [el("s1", 0, 0, 40, 40), el("s2", 100, 0, 40, 40)] } : null),
    },
  });
  reg.commit = (elements) => { committed.push(elements); };
  await api.create({ template: "my layout" });
  assert.equal(committed[0].length, 2);
  assert.ok(committed[0].every((e) => !["s1", "s2"].includes(e.id)));
});

// ---- builder through the public API ----

test("the public builder carries the new methods and commits them as one write", () => {
  const { api, app } = fixture({ elements: [] });
  const b = api.build();
  const a = b.sticky("hi", { x: 0, y: 0 });
  const c = b.embed("((abcdefghi))", { x: 400, y: 0 });
  b.connect(a, c, { fromSide: "right", toSide: "left" });
  b.group([a, c]);
  const ids = b.commit("d1");
  assert.ok(ids.length >= 5);
  assert.equal(app.updates.length, 1);
  assert.ok(app.els.every((e) => Number.isFinite(e.x) && Number.isFinite(e.y)));
  assert.throws(() => b.sticky("again"), /Already committed/);
});

test("group and ungroup, selected and inView stay fast on 5,000 elements", () => {
  const elements = Array.from({ length: 5000 }, (_, i) => el(`e${i}`, (i % 100) * 20, Math.floor(i / 100) * 20, 10, 10, i < 4 ? { frameId: null } : {}));
  const { app, scene } = fixture({ elements });
  const s = scene();
  app.state.selectedElementIds = Object.fromEntries(elements.slice(0, 2000).map((e) => [e.id, true]));
  assert.ok(best(() => s.selected()) < budget(50));
  assert.ok(best(() => s.inView()) < budget(50));
  let gid;
  assert.ok(best(() => { gid = s.group(elements.slice(0, 1000).map((e) => e.id)); }) < budget(50));
  assert.ok(best(() => s.ungroup(["e0"])) < budget(50));
  assert.ok(gid);
});

test("export with a rect on 5,000 elements stays fast", async () => {
  const elements = Array.from({ length: 5000 }, (_, i) => el(`e${i}`, (i % 100) * 20, Math.floor(i / 100) * 20, 10, 10));
  const { scene } = fixture({ elements });
  const s = scene();
  let min = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const t = performance.now();
    await s.exportSvg(undefined, { rect: { x: 0, y: 0, width: 400, height: 400 } });
    min = Math.min(min, performance.now() - t);
  }
  assert.ok(min < budget(50), `${min} ms`);
});

test("no editor open: scene(uid) is null and the top-level helpers still work", async () => {
  const { api, reg } = fixture({ open: false, host: { createDrawing: async () => ({ uid: "d9", pageUid: null }) } });
  assert.equal(api.scene("d1"), null);
  assert.equal(reg.sceneOf("d1"), null);
  assert.ok(api.icons("home").length >= 0);
  assert.ok(api.listMethods().scene.length > 20);
  await assert.rejects(api.create({ elements: [el("x", 0, 0, 1, 1)] }), /Created the drawing d9 but could not fill it/);
});
