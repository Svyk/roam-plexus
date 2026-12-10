import assert from "node:assert/strict";
import test from "node:test";

import { createPublicApi, createSceneRegistry } from "../src/api.js";
import { createWriteGuard } from "../src/host/guard.js";
import { latexExtras, latexForm, latexToSvg } from "../src/model/latex-api.js";
import { svgTextFromDataURL } from "../src/model/image-tools.js";
import { texOf } from "../src/model/extras-tex.js";

const SVG = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30" viewBox="0 0 6 3"><g fill="${c}"/></svg>`;
const versions = { api: 1, extras: "0.2.0", tex: "3.2.2" };

function fakeExtras({ mode = "always", active = true, failed = false, error = null, noPreamble = false } = {}) {
  const calls = [];
  return {
    calls,
    versions,
    features: { tex: { isActive: () => active, mode: () => mode, label: () => "", failed: () => failed, enable: () => { throw new Error("must not be asked"); }, disable() {} } },
    tex2svg: async (tex, opts) => { calls.push({ tex, ...opts }); if (error) throw error; return SVG(opts.color); },
    ...(noPreamble ? {} : { preamble: { info: () => ({ on: false, lines: 0, uid: null }) } }),
  };
}

function fixture({ extras = fakeExtras(), upload = async () => ({ url: "https://roam/f.svg" }) } = {}) {
  const win = extras ? { PlexusExtras: extras } : {};
  const app = {
    state: { selectedElementIds: {}, selectedGroupIds: {}, scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 800, height: 600, offsetLeft: 0, offsetTop: 0 },
    els: [], files: {}, added: [],
    onChangeEmitter: { on: () => () => {} },
    getSceneElementsIncludingDeleted() { return this.els; },
    updateScene(u) { if (u.elements) this.els = u.elements; if (u.appState) Object.assign(this.state, u.appState); },
    addFiles(list) { this.added.push(...list); for (const f of list) this.files[f.id] = f; },
  };
  const ctx = { drawingUid: "d1", app };
  const native = { activeEditor: () => ctx, waitNotLoading: async () => true };
  const guard = createWriteGuard({ toaster: { show() {} } });
  const imageTools = { upload, makeFile: (bytes, name, type) => ({ bytes, name, type }) };
  const reg = createSceneRegistry({ native, doc: { defaultView: win }, raf: (fn) => fn(), guard, measure: (s, fs) => s.length * fs * 0.5, imageTools });
  const api = createPublicApi({ host: { graphName: () => "g", pullBlock: () => ({ string: "{{[[excalidraw]]}}" }) }, actions: {}, emitter: { on() {}, off() {}, emit() {} }, version: "0.38.0", scenes: reg, win });
  return { app, api, extras, scene: () => reg.sceneFor(app, "d1") };
}

const live = (app) => app.els.filter((e) => !e.isDeleted);
const code = (c) => (e) => e.code === c;

test("latexForm validates and clamps the options", () => {
  assert.deepEqual(latexForm(" x ", { size: 500, color: "#E03131", display: false }), { tex: "x", display: false, fontSize: 200, color: "#e03131" });
  assert.deepEqual(latexForm("x"), { tex: "x", display: true, fontSize: 20, color: "#1e1e1e" });
  assert.throws(() => latexForm(5), /tex must be a string/);
  assert.throws(() => latexForm("x", { display: "yes" }), /display/);
  assert.throws(() => latexForm("x", { size: "big" }), /size/);
  assert.throws(() => latexForm("x", { preamble: 3 }), /preamble/);
  assert.throws(() => latexForm("x", []), /options/);
  assert.throws(() => latexForm("  "), /Type a formula first/);
});

test("latexExtras: missing, old, off and not-allowed Extras are DEPENDENCY_UNAVAILABLE and never ask", () => {
  assert.throws(() => latexExtras({}), (e) => e.code === "DEPENDENCY_UNAVAILABLE" && e.reason === "missing" && /Install Plexus Extras/.test(e.message));
  assert.throws(() => latexExtras({ PlexusExtras: fakeExtras() && { ...fakeExtras(), versions: { api: 1, extras: "0.0.1" } } }), (e) => e.code === "DEPENDENCY_UNAVAILABLE" && e.reason === "old");
  assert.throws(() => latexExtras({ PlexusExtras: fakeExtras({ mode: "off", active: false }) }), (e) => e.code === "DEPENDENCY_UNAVAILABLE" && e.reason === "off");
  assert.throws(() => latexExtras({ PlexusExtras: fakeExtras({ mode: "ask", active: false }) }), (e) => e.code === "DEPENDENCY_UNAVAILABLE" && e.reason === "not-allowed");
  assert.throws(() => latexExtras({ PlexusExtras: fakeExtras({ failed: true }) }), code("DEPENDENCY_UNAVAILABLE"));
  const extras = fakeExtras();
  assert.equal(latexExtras({ PlexusExtras: extras }), extras);
});

test("latexToSvg returns the svg with its pixel size and passes the preamble choice through", async () => {
  const extras = fakeExtras();
  const win = { PlexusExtras: extras };
  const out = await latexToSvg(win, "x^2", { color: "#2f9e44", size: 24 });
  assert.deepEqual([out.width, out.height], [60, 30]);
  assert.match(out.svg, /^<svg/);
  assert.deepEqual(extras.calls[0], { tex: "x^2", display: true, color: "#2f9e44", fontSize: 24 });
  await latexToSvg(win, "y", { preamble: false });
  assert.equal(extras.calls[1].preamble, false);
  await latexToSvg(win, "z", { preamble: "\\def\\a{1}" });
  assert.equal(extras.calls[2].preamble, "\\def\\a{1}");
});

test("latexToSvg keeps the renderer's own error codes and maps a stopped renderer to DEPENDENCY_UNAVAILABLE", async () => {
  const win = (error) => ({ PlexusExtras: fakeExtras({ error }) });
  await assert.rejects(latexToSvg(win({ code: "TEX_ERROR", message: "Missing close brace" }), "\\frac{a"), (e) => e.code === "TEX_ERROR" && e.message === "Missing close brace");
  await assert.rejects(latexToSvg(win({ code: "PREAMBLE_ERROR", message: "The LaTeX preamble has an error: x" }), "a"), (e) => e.code === "PREAMBLE_ERROR");
  await assert.rejects(latexToSvg(win({ code: "FEATURE_OFF", message: "off" }), "a"), code("DEPENDENCY_UNAVAILABLE"));
  await assert.rejects(latexToSvg(win({ code: "RENDERER_FAILED", message: "no" }), "a"), code("DEPENDENCY_UNAVAILABLE"));
  await assert.rejects(latexToSvg(win(new Error("boom")), "a"), code("RENDER_FAILED"));
});

test("RoamPlexus.latex.toSvg returns { svg, width, height } only", async () => {
  const { api, extras } = fixture();
  const out = await api.latex.toSvg("e^{i\\pi}+1=0");
  assert.deepEqual(Object.keys(out).sort(), ["height", "svg", "width"]);
  assert.equal(extras.calls.length, 1);
  assert.ok(Object.isFrozen(api.latex));
});

test("RoamPlexus.latex.toSvg rejects without Extras, off, or not allowed", async () => {
  await assert.rejects(fixture({ extras: null }).api.latex.toSvg("x"), code("DEPENDENCY_UNAVAILABLE"));
  await assert.rejects(fixture({ extras: fakeExtras({ mode: "off", active: false }) }).api.latex.toSvg("x"), code("DEPENDENCY_UNAVAILABLE"));
  await assert.rejects(fixture({ extras: fakeExtras({ mode: "ask", active: false }) }).api.latex.toSvg("x"), code("DEPENDENCY_UNAVAILABLE"));
});

test("scene.addLatex adds one image that keeps its TeX, uploaded, centred on x and y, in one write", async () => {
  const { app, scene, extras } = fixture();
  const out = await scene().addLatex("e^{i\\pi}+1=0", { x: 300, y: 200, display: false, size: 30, color: "#e03131" });
  assert.equal(typeof out.id, "string");
  const els = live(app);
  assert.equal(els.length, 1);
  const [el] = els;
  assert.equal(el.id, out.id);
  assert.equal(el.type, "image");
  assert.deepEqual([el.x, el.y, el.width, el.height], [270, 185, 60, 30]);
  assert.equal(el.customData.firebaseUrl, "https://roam/f.svg");
  assert.deepEqual(texOf(el), { tex: "e^{i\\pi}+1=0", display: false, fontSize: 30, color: "#e03131", width: 60, height: 30, renderer: "extras", theme: "light", urls: { light: "https://roam/f.svg" } });
  assert.equal(app.added.length, 1);
  assert.equal(app.added[0].id, el.fileId);
  assert.equal(app.added[0].mimeType, "image/svg+xml");
  assert.match(svgTextFromDataURL(app.added[0].dataURL), /fill="#e03131"/);
  assert.deepEqual(extras.calls[0], { tex: "e^{i\\pi}+1=0", display: false, color: "#e03131", fontSize: 30 });
  assert.deepEqual(app.state.selectedElementIds, { [el.id]: true });
});

test("scene.addLatex without x and y uses the middle of the view, and without an upload still works", async () => {
  const { app, scene } = fixture({ upload: async () => null });
  await scene().addLatex("x");
  const [el] = live(app);
  assert.deepEqual([el.x + el.width / 2, el.y + el.height / 2], [400, 300]);
  assert.equal(el.customData.firebaseUrl, undefined);
  assert.equal(texOf(el).tex, "x");
});

test("scene.addLatex is refused with DEPENDENCY_UNAVAILABLE when Extras is missing, off or not allowed, and writes nothing", async () => {
  for (const extras of [null, fakeExtras({ mode: "off", active: false }), fakeExtras({ mode: "ask", active: false })]) {
    const { app, scene } = fixture({ extras });
    await assert.rejects(scene().addLatex("x"), code("DEPENDENCY_UNAVAILABLE"));
    assert.equal(app.els.length, 0);
    assert.equal(app.added.length, 0);
  }
  const asking = fakeExtras({ mode: "ask", active: false });
  await assert.rejects(fixture({ extras: asking }).scene().addLatex("x"));
  assert.equal(asking.calls.length, 0, "no render, no prompt");
});

test("scene.addLatex checks its arguments before it renders", async () => {
  const { scene, extras } = fixture();
  await assert.rejects(scene().addLatex(7), /tex must be a string/);
  await assert.rejects(scene().addLatex("x", { x: 1 }), /x and y go together/);
  await assert.rejects(scene().addLatex("x", { x: NaN, y: 2 }), /at must be/);
  await assert.rejects(scene().addLatex("x", "big"), /options must be an object/);
  await assert.rejects(scene().addLatex("x", { display: 1 }), /display/);
  assert.equal(extras.calls.length, 0);
});

test("scene.addLatex passes a TeX error up as TEX_ERROR and writes nothing", async () => {
  const { app, scene } = fixture({ extras: fakeExtras({ error: { code: "TEX_ERROR", message: "Missing close brace" } }) });
  await assert.rejects(scene().addLatex("\\frac{a"), (e) => e.code === "TEX_ERROR");
  assert.equal(app.els.length, 0);
});

test("scene.addLatex and latex.toSvg are in the method table and spec().described", () => {
  const { api } = fixture();
  const listed = api.listMethods();
  assert.ok(listed.scene.some((m) => m.name === "scene.addLatex"));
  assert.ok(listed.latex.some((m) => m.name === "latex.toSvg"));
  const described = api.spec().described;
  assert.ok(described["scene.addLatex"] && described["latex.toSvg"]);
  assert.equal(api.validate("method", "latex.toSvg").ok, true);
  assert.equal(api.validate("call", { method: "scene.addLatex", args: ["x", { x: 1, y: 2 }] }).ok, true);
  assert.equal(api.validate("call", { method: "scene.addLatex", args: [5] }).ok, false);
});

test("latexToSvg draws through Roam's KaTeX by default and needs no Extras", async () => {
  const calls = [];
  const roam = { id: "roam", available: () => true, tex2svg: async (tex, opts) => { calls.push({ tex, ...opts }); return SVG(opts.color); } };
  const out = await latexToSvg({}, "\\ce{H2O}", { color: "#2f9e44", preamble: "\\def\\a{1}" }, { roam, theme: "dark" });
  assert.equal(out.renderer, "roam");
  assert.deepEqual(calls[0], { tex: "\\ce{H2O}", display: true, color: "#2f9e44", fontSize: 20, theme: "dark", preamble: "\\def\\a{1}" });
  const extras = fakeExtras();
  const chosen = await latexToSvg({ PlexusExtras: extras }, "x", {}, { roam, choice: "extras" });
  assert.equal(chosen.renderer, "extras");
  const off = { id: "roam", available: () => false, tex2svg: async () => "" };
  await assert.rejects(latexToSvg({}, "x", {}, { roam: off }), (e) => e.code === "DEPENDENCY_UNAVAILABLE" && /Roam's formula renderer is not available here\. Plexus Extras is not installed/.test(e.message));
});

test("scene.addLatex on a dark canvas draws in dark ink and records the theme", async () => {
  const { app, scene, extras } = fixture();
  app.state.theme = "dark";
  await scene().addLatex("x", { color: "#1e1e1e" });
  const [el] = live(app);
  assert.equal(extras.calls[0].color, "#d3d3d3");
  assert.deepEqual([texOf(el).color, texOf(el).theme, texOf(el).urls], ["#1e1e1e", "dark", { dark: "https://roam/f.svg" }]);
});
