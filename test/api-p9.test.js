import assert from "node:assert/strict";
import test from "node:test";

import { API_VERSION, createPublicApi, createSceneRegistry } from "../src/api.js";
import { createWriteGuard } from "../src/host/guard.js";

const measure = (s, fs) => s.length * fs * 0.5;
const el = (id, x, y, w, h, extra = {}) => ({ id, type: "rectangle", x, y, width: w, height: h, angle: 0, isDeleted: false, groupIds: [], frameId: null, boundElements: null, version: 1, ...extra });

function makeEmitter() {
  const bags = new Map();
  return {
    on(type, cb) { if (!bags.has(type)) bags.set(type, new Set()); bags.get(type).add(cb); },
    off(type, cb) { bags.get(type)?.delete(cb); },
    emit(type, detail) { for (const cb of [...(bags.get(type) || [])]) cb(detail); },
    count: () => [...bags.values()].reduce((n, b) => n + b.size, 0),
  };
}

function fixture({ elements, host = {}, native: nativeExtra = {}, win } = {}) {
  const changeListeners = new Set();
  const app = {
    state: { selectedElementIds: {}, selectedGroupIds: {}, scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 800, height: 600, offsetLeft: 0, offsetTop: 0, viewModeEnabled: false, viewBackgroundColor: "#ffffff" },
    els: elements ?? [el("a", 0, 0, 10, 10), el("b", 20, 0, 10, 10), el("c", 40, 0, 10, 10)],
    files: {},
    updates: [],
    onChangeEmitter: { on: (cb) => { changeListeners.add(cb); return () => changeListeners.delete(cb); } },
    getSceneElementsIncludingDeleted() { return this.els; },
    updateScene(u) { this.updates.push(u); if (u.elements) this.els = u.elements; if (u.appState) Object.assign(this.state, u.appState); changeListeners.forEach((cb) => cb()); },
  };
  const ctx = { drawingUid: "d1", app };
  const captures = [];
  const native = {
    activeEditor: () => ctx.app && ctx,
    captureSelectionSvg: async (a, ids) => { captures.push({ kind: "svg", ids, state: { ...a.state } }); return '<svg width="10" height="10"></svg>'; },
    captureSelectionPng: async (a, ids, o) => { captures.push({ kind: "png", ids, o, state: { ...a.state } }); return { size: 1 }; },
    ...nativeExtra,
  };
  const guard = createWriteGuard({ toaster: { show() {} } });
  const reg = createSceneRegistry({ native, doc: {}, raf: (fn) => fn(), guard, measure });
  const emitter = makeEmitter();
  const api = createPublicApi({ host: { graphName: () => "g", pullBlock: () => ({ string: "" }), ...host }, actions: {}, emitter, version: "0.36.0", scenes: reg, win });
  return { app, ctx, reg, api, emitter, captures, changeListeners, scene: () => reg.sceneFor(app, "d1") };
}

test("apiVersion is 10 and every addition is described by spec()", () => {
  const { api } = fixture();
  assert.equal(API_VERSION, 10);
  assert.equal(api.apiVersion, 10);
  const spec = api.spec();
  assert.deepEqual(spec.hooks, ["viewmode", "linkhover", "canvascolor", "paste", "drop"]);
  for (const name of ["cloneElements", "boundText", "newId", "measureText", "wrapText", "refreshTextSize", "templates", "readDrawing", "on", "hook", "execute"]) {
    assert.ok(spec.methods.includes(name), name);
    assert.equal(typeof spec.described[name], "string", name);
  }
  for (const [name, line] of Object.entries(spec.described)) assert.ok(line.length > 10 && line.length <= 140, name);
  for (const name of ["geometry.bounds", "color.lighten", "color.palette", "scene.moveToIndex", "scene.inArea", "builder.blob", "builder.fill", "scene.exportSvg"]) assert.ok(name in spec.described, name);
  assert.deepEqual(api.validate("method", "geometry.bounds"), { ok: true, data: "geometry.bounds" });
  assert.equal(api.validate("method", "geometry.nope").ok, false);
  assert.deepEqual(api.validate("apiVersion", 9), { ok: true, data: 9 });
  assert.deepEqual(api.validate("apiVersion", 8), { ok: true, data: 8 });
  assert.match(api.help(), /apiVersion 10/);
  assert.ok(Object.isFrozen(api.geometry) && Object.isFrozen(api.color));
});

test("every method named in spec().described exists", () => {
  const { api, scene } = fixture();
  const s = scene();
  const builder = api.build();
  for (const name of Object.keys(api.spec().described)) {
    const [ns, fn] = name.includes(".") ? name.split(".") : [null, name];
    const owner = ns === "scene" ? s : ns === "builder" ? builder : ns ? api[ns] : api;
    assert.equal(typeof owner[fn], "function", name);
  }
});

test("existing exportSvg(ids) still captures without touching the state", async () => {
  const { app, scene, captures } = fixture();
  const svg = await scene().exportSvg(["a"]);
  assert.match(svg, /<svg/);
  assert.equal(app.updates.length, 0);
  assert.deepEqual(captures[0].ids, ["a"]);
});

test("exportSvg sets theme, background and padding for the capture and puts them back", async () => {
  const { app, scene, captures } = fixture();
  app.state.exportWithDarkMode = false;
  app.state.exportBackground = true;
  await scene().exportSvg(["a"], { theme: "dark", background: "teal", padding: 24, gridSize: 20 });
  assert.equal(captures[0].state.exportWithDarkMode, true);
  assert.equal(captures[0].state.viewBackgroundColor, "#008080");
  assert.equal(captures[0].state.exportPadding, 24);
  assert.equal(app.state.exportWithDarkMode, false);
  assert.equal(app.state.viewBackgroundColor, "#ffffff");
  assert.equal(app.state.exportBackground, true);
});

test("exportSvg restores the state when the capture fails and rejects bad options before touching anything", async () => {
  const { app, scene } = fixture({ native: { captureSelectionSvg: async () => { throw new Error("boom"); } } });
  await assert.rejects(scene().exportSvg(["a"], { theme: "dark" }), /boom/);
  assert.equal(app.state.exportWithDarkMode, undefined);
  const before = app.updates.length;
  await assert.rejects(scene().exportSvg(["a"], { theme: "sepia" }), /theme/);
  await assert.rejects(scene().exportSvg(["a"], { background: "nope" }), /background/);
  await assert.rejects(scene().exportSvg(["a"], { padding: -1 }), /padding/);
  await assert.rejects(scene().exportSvg(["a"], { padding: NaN }), /padding/);
  await assert.rejects(scene().exportSvg(["a"], { gridSize: -3 }), /gridSize/);
  assert.equal(app.updates.length, before);
});

test("exportSvg transparent background turns the export background off", async () => {
  const { scene, captures } = fixture();
  await scene().exportSvg(["a"], { background: "transparent" });
  assert.equal(captures[0].state.exportBackground, false);
});

test("exportPng passes scale, dark and padding to the native capture", async () => {
  const { scene, captures } = fixture();
  const blob = await scene().exportPng(["a"], { scale: 3, theme: "dark", padding: 8 });
  assert.deepEqual(blob, { size: 1 });
  assert.deepEqual(captures[0].o, { scale: 3, dark: true, padding: 8 });
  await scene().exportPng(["a"]);
  assert.deepEqual(captures[1].o, { scale: 2, dark: false, padding: null });
  await assert.rejects(scene().exportPng(["a"], { scale: 9 }), /scale/);
  await assert.rejects(scene().exportPng(["a"], { scale: NaN }), /scale/);
});

test("exportPng refuses when the host has no PNG capture", async () => {
  const { scene } = fixture({ native: { captureSelectionPng: undefined } });
  await assert.rejects(scene().exportPng(["a"]), /not available/);
});

const order = (app) => app.els.filter((e) => !e.isDeleted).map((e) => e.id);

test("z-order moves go through one guarded write and never write an index", () => {
  const { app, scene } = fixture({ elements: [el("a", 0, 0, 1, 1, { index: "a0" }), el("b", 0, 0, 1, 1, { index: "a1" }), el("c", 0, 0, 1, 1, { index: "a2" })] });
  const s = scene();
  assert.equal(s.bringToFront(["a"]), 1);
  assert.deepEqual(order(app), ["b", "c", "a"]);
  assert.equal(app.updates.length, 1);
  assert.equal(app.updates[0].captureUpdate, "IMMEDIATELY");
  assert.deepEqual(Object.fromEntries(app.els.map((e) => [e.id, e.index])), { a: "a0", b: "a1", c: "a2" });
  assert.deepEqual(Object.fromEntries(app.els.map((e) => [e.id, e.version])), { a: 2, b: 1, c: 1 });
  assert.equal(s.sendToBack(["a"]), 1);
  assert.deepEqual(order(app), ["a", "b", "c"]);
  assert.equal(s.forward(["a"]), 1);
  assert.deepEqual(order(app), ["b", "a", "c"]);
  assert.equal(s.backward(["a"]), 1);
  assert.deepEqual(order(app), ["a", "b", "c"]);
  assert.equal(s.moveToIndex(["c"], 0), 1);
  assert.deepEqual(order(app), ["c", "a", "b"]);
});

test("z-order: nothing to do writes nothing; bad input is refused", () => {
  const { app, scene } = fixture();
  const s = scene();
  assert.equal(s.bringToFront(["c"]), 0);
  assert.equal(s.sendToBack(["nope"]), 0);
  assert.equal(s.forward([]), 0);
  assert.equal(app.updates.length, 0);
  assert.throws(() => s.moveToIndex(["a"], NaN), /finite/);
  assert.throws(() => s.moveToIndex(["a"], Infinity), /finite/);
  assert.equal(app.updates.length, 0);
});

test("z-order refuses when the drawing is no longer open", () => {
  const { ctx, scene } = fixture();
  const s = scene();
  ctx.app = null;
  assert.throws(() => s.bringToFront(["a"]), /no longer open/);
});

test("scene geometry queries return copies", () => {
  const frame = el("f", -5, -5, 200, 200, { type: "frame" });
  const { scene, app } = fixture({ elements: [frame, el("a", 0, 0, 10, 10, { groupIds: ["g"], frameId: "f" }), el("b", 20, 0, 10, 10, { groupIds: ["g"], frameId: "f" }), el("c", 60, 0, 30, 30)] });
  const s = scene();
  assert.deepEqual(s.bounds(["a", "b"]), { x: 0, y: 0, width: 30, height: 10 });
  assert.deepEqual(s.bounds(), { x: -5, y: -5, width: 200, height: 200 });
  assert.equal(s.bounds(["nope"]), null);
  assert.equal(s.largest(["a", "b", "c"]).id, "c");
  assert.deepEqual(s.maxGroups(["a", "b", "c"]).map((g) => g.map((e) => e.id)), [["a", "b"], ["c"]]);
  assert.equal(s.commonGroup(["a", "b"]), "g");
  assert.deepEqual(s.sameGroup("a").map((e) => e.id), ["a", "b"]);
  assert.deepEqual(s.sameGroup("missing"), []);
  assert.deepEqual(s.inFrame("f").map((e) => e.id), ["a", "b"]);
  assert.deepEqual(s.inFrame("a"), []);
  assert.deepEqual(s.inFrame("f", { includeFrame: true }).map((e) => e.id), ["f", "a", "b"]);
  assert.deepEqual(s.inArea({ x: 55, y: 0, width: 10, height: 10 }).map((e) => e.id), ["c"]);
  assert.deepEqual(s.intersectLine("a", { x: -10, y: 5 }, { x: 40, y: 5 }).map((p) => p.x), [0, 10]);
  assert.deepEqual(s.intersectLine("missing", { x: 0, y: 0 }, { x: 1, y: 1 }), []);
  s.largest(["c"]).x = 999;
  s.maxGroups()[0][0].x = 999;
  s.inArea({ x: 0, y: 0, width: 5, height: 5 })[0].x = 999;
  assert.equal(app.els.find((e) => e.id === "c").x, 60);
  assert.equal(app.els.find((e) => e.id === "a").x, 0);
  assert.equal(app.updates.length, 0);
});

test("pointer and center are in scene coordinates", () => {
  const { app, scene } = fixture();
  app.state.scrollX = 100;
  app.state.scrollY = -50;
  app.state.zoom = { value: 2 };
  app.state.offsetLeft = 10;
  app.state.offsetTop = 20;
  const s = scene();
  assert.equal(s.pointer(), null);
  assert.deepEqual(s.center(), { x: (10 + 400 - 10) / 2 - 100, y: (20 + 300 - 20) / 2 + 50 });
  app.lastViewportPosition = { x: 210, y: 220 };
  assert.deepEqual(s.pointer(), { x: 0, y: 150 });
  app.lastViewportPosition = { x: NaN, y: 1 };
  assert.equal(s.pointer(), null);
});

test("images lists image elements by element id or file id", () => {
  const els = [el("i1", 0, 0, 10, 10, { type: "image", fileId: "f1" }), el("i2", 5, 5, 10, 10, { type: "image", fileId: "f2" }), el("i3", 0, 0, 1, 1, { type: "image", fileId: "f1", isDeleted: true }), el("r", 0, 0, 1, 1)];
  const { app, scene } = fixture({ elements: els });
  app.files = { f1: { mimeType: "image/png" } };
  const s = scene();
  assert.deepEqual(s.images().map((i) => [i.id, i.hasFile, i.mimeType]), [["i1", true, "image/png"], ["i2", false, null]]);
  assert.deepEqual(s.images("f1").map((i) => i.id), ["i1"]);
  assert.deepEqual(s.images("i2").map((i) => i.id), ["i2"]);
  assert.deepEqual(s.images("nope"), []);
});

test("refreshText resizes a free text and re-centres a bound one", () => {
  const box = el("box", 100, 100, 200, 100, { boundElements: [{ id: "t", type: "text" }] });
  const text = el("t", 0, 0, 1, 1, { type: "text", text: "old", originalText: "abcdef", fontSize: 10, fontFamily: 5, lineHeight: 1.25, containerId: "box", textAlign: "center", verticalAlign: "middle" });
  const free = el("free", 0, 0, 1, 1, { type: "text", text: "x", originalText: "aaa bbb", fontSize: 10, fontFamily: 5, lineHeight: 1.25, containerId: null, textAlign: "left", verticalAlign: "top" });
  const { app, scene } = fixture({ elements: [box, text, free] });
  const s = scene();
  const bound = s.refreshText("t");
  assert.equal(bound.width, 30);
  assert.ok(bound.x > 100 && bound.y > 100);
  assert.equal(app.els.find((e) => e.id === "t").version, 2);
  const wrapped = s.refreshText("free", { maxWidth: 20 });
  assert.equal(wrapped.text, "aaa\nbbb");
  assert.throws(() => s.refreshText("box"), /No text element/);
  assert.throws(() => s.refreshText("nope"), /No text element/);
});

test("top-level helpers: cloneElements, boundText, newId, text sizing", () => {
  const { api } = fixture();
  const [copy] = api.cloneElements([el("a", 0, 0, 1, 1)]);
  assert.notEqual(copy.id, "a");
  assert.equal(api.boundText([el("t", 0, 0, 1, 1, { type: "text", containerId: "box" })], "box").id, "t");
  assert.equal(api.boundText([], "box"), null);
  assert.notEqual(api.newId(), api.newId());
  assert.deepEqual(api.measureText("abcd", { fontSize: 10 }), { width: 20, height: 12.5, lines: 1 });
  assert.equal(api.wrapText("aaa bbb", 20, { fontSize: 10 }), "aaa\nbbb");
  const out = api.refreshTextSize({ id: "t", type: "text", text: "x", originalText: "abcd", fontSize: 10, fontFamily: 5, lineHeight: 1.25, version: 1 });
  assert.equal(out.width, 20);
});

test("geometry and color namespaces are wired", () => {
  const { api } = fixture();
  assert.deepEqual(api.geometry.bounds([el("a", 0, 0, 10, 10)]), { x: 0, y: 0, width: 10, height: 10 });
  assert.equal(api.color.lighten("#808080", 0.1), "#9a9a9a");
  assert.equal(api.color.cm("#808080").darken(0.1).stringHEX(), "#676767");
  assert.equal(api.color.palette("canvas").picks[0], "#ffffff");
});

test("templates lists starters and saved templates; failures leave the starters", () => {
  const host = { pageUidByTitle: (t) => (t === "Plexus/Templates" ? "tp" : null), pullBlock: (u) => (u === "tp" ? { children: [{ uid: "t1", string: "My [[Flow]]" }] } : { string: "" }) };
  const { api } = fixture({ host });
  const rows = api.templates();
  assert.ok(rows.some((r) => r.kind === "starter" && r.id === "five-why"));
  assert.deepEqual(rows[rows.length - 1], { id: "t1", name: "My Flow", kind: "saved" });
  const warn = console.warn;
  console.warn = () => {};
  let broken;
  try { broken = fixture({ host: { pageUidByTitle: () => { throw new Error("x"); } } }).api.templates(); } finally { console.warn = warn; }
  assert.ok(broken.length > 0 && broken.every((r) => r.kind === "starter"));
});

test("readDrawing returns stored elements of a closed drawing", () => {
  const host = { drawing: (uid) => (uid === "u1" ? { hash: "h", elements: [el("a", 0, 0, 1, 1), el("gone", 0, 0, 1, 1, { isDeleted: true })] } : null) };
  const { api } = fixture({ host });
  const got = api.readDrawing("u1");
  assert.deepEqual([got.uid, got.hash, got.elements.map((e) => e.id), got.open], ["u1", "h", ["a"], false]);
  got.elements[0].x = 5;
  assert.equal(api.readDrawing("u1").elements[0].x, 0);
  assert.equal(api.readDrawing("none"), null);
  assert.equal(fixture({ host: { drawing: () => { throw new Error("x"); } } }).api.readDrawing("u"), null);
});

test("build({ canvas }) and builder setters come through the public builder", () => {
  const { api } = fixture();
  const b = api.build({ canvas: { theme: "dark" } });
  assert.equal(b.canvas().theme, "dark");
  b.fill("hachure");
  b.blob(0, 0, 50, 50, { seed: 1 });
  assert.equal(b.elements()[0].fillStyle, "hachure");
  assert.throws(() => api.build({ canvas: { theme: "sepia" } }), /theme/);
});

test("execute runs an agent tool by name, looked up at call time", async () => {
  const win = {};
  const { api } = fixture({ win });
  assert.deepEqual(await api.execute({ tool: "px_x" }), { ok: false, error: "Unknown tool px_x" });
  assert.deepEqual(await api.execute(null), { ok: false, error: "tool is required" });
  assert.deepEqual(await api.execute({ tool: 5 }), { ok: false, error: "tool is required" });
  const seen = [];
  win.RoamExtensionTools = { "roam-plexus": { tools: [{ name: "px_x", execute: async (a) => { seen.push(a); return { ok: true, got: a }; } }, { name: "px_boom", execute() { throw new Error("bad"); } }, { name: "px_sync", execute: () => ({ ok: true }) }] } };
  const args = { n: 1 };
  assert.deepEqual(await api.execute({ tool: "px_x", args }), { ok: true, got: { n: 1 } });
  seen[0].n = 2;
  assert.equal(args.n, 1);
  assert.deepEqual(await api.execute({ tool: "px_x", args: [1] }), { ok: true, got: {} });
  assert.deepEqual(await api.execute({ tool: "px_sync" }), { ok: true });
  assert.deepEqual(await api.execute({ tool: "px_boom" }), { ok: false, error: "bad" });
});

test("hooks: viewmode and canvascolor fire from the open editor's changes and stop on unsubscribe", () => {
  const { app, api, changeListeners } = fixture();
  const modes = [];
  const colors = [];
  assert.equal(changeListeners.size, 0);
  const offMode = api.on("viewmode", (d) => modes.push(d));
  const offColor = api.on("canvascolor", (d) => colors.push(d));
  assert.equal(changeListeners.size, 1);
  app.updateScene({ appState: { viewModeEnabled: true } });
  app.updateScene({ appState: { viewModeEnabled: true } });
  app.updateScene({ appState: { viewBackgroundColor: "#f5faff" } });
  assert.deepEqual(modes, [{ uid: "d1", enabled: true }]);
  assert.deepEqual(colors, [{ uid: "d1", color: "#f5faff", previous: "#ffffff" }]);
  offMode();
  app.updateScene({ appState: { viewModeEnabled: false } });
  assert.equal(modes.length, 1);
  assert.equal(changeListeners.size, 1);
  offColor();
  assert.equal(changeListeners.size, 0);
});

test("hooks: a throwing handler does not stop the others, and bad subscriptions are refused", () => {
  const { app, api } = fixture();
  const seen = [];
  const silence = console.error;
  console.error = () => {};
  try {
    api.on("viewmode", () => { throw new Error("x"); });
    api.on("viewmode", (d) => seen.push(d.enabled));
    app.updateScene({ appState: { viewModeEnabled: true } });
  } finally {
    console.error = silence;
  }
  assert.deepEqual(seen, [true]);
  assert.throws(() => api.on("nope", () => {}), /Unknown hook/);
  assert.throws(() => api.on("viewmode", null), /handler required/);
});

test("hooks: watching starts when an editor opens later and ends with the subscription", () => {
  const { app, ctx, api, emitter, changeListeners } = fixture();
  const saved = ctx.app;
  ctx.app = null;
  const seen = [];
  const off = api.on("viewmode", (d) => seen.push(d.enabled));
  assert.equal(changeListeners.size, 0);
  ctx.app = saved;
  emitter.emit("editor-open", { uid: "d1" });
  assert.equal(changeListeners.size, 1);
  app.updateScene({ appState: { viewModeEnabled: true } });
  assert.deepEqual(seen, [true]);
  ctx.app = null;
  emitter.emit("editor-close", { uid: "d1" });
  assert.equal(changeListeners.size, 0);
  off();
  assert.equal(emitter.count(), 0);
});

test("hooks: nothing is installed until someone subscribes", () => {
  const { changeListeners, emitter } = fixture();
  assert.equal(changeListeners.size, 0);
  assert.equal(emitter.count(), 0);
});

test("hook(linkhover) returns false when a handler vetoes", () => {
  const { api } = fixture();
  const seen = [];
  assert.equal(api.hook("linkhover", { link: "x" }), true);
  const off = api.on("linkhover", (d) => { seen.push(d.link); return d.link === "no" ? false : undefined; });
  assert.equal(api.hook("linkhover", { link: "ok" }), true);
  assert.equal(api.hook("linkhover", { link: "no" }), false);
  assert.deepEqual(seen, ["ok", "no"]);
  off();
  assert.equal(api.hook("linkhover", { link: "no" }), true);
  assert.equal(api.hook("unknown", {}), true);
});
