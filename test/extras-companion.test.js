import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createCompanion } from "../extras/src/companion.js";
import { SETTING_LATEX, SETTING_LATEX_UNTIL, installExtras } from "../extras/src/extension.js";
import { createGate } from "../extras/src/gate.js";
import { finishSvg } from "../extras/src/tex-render.js";
import { EXTRAS_API, EXTRAS_VERSION, TEX_VERSION } from "../extras/src/version.js";
import { FakeDoc } from "./helpers-fake-dom.js";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="5"></svg>';
const quiet = (fn) => async () => {
  const warn = console.warn;
  console.warn = () => {};
  try { await fn(); } finally { console.warn = warn; }
};

function companion({ loadRenderer, active = true } = {}) {
  const gate = createGate().init();
  if (active) gate.enable("session");
  const notices = [];
  const api = createCompanion({ versions: { api: 1, extras: "0.1.0", tex: "3.2.2" }, gate, loadRenderer, notice: (m) => notices.push(m) });
  return { api, gate, notices };
}

test("the renderer starts on the first formula, once, and renders with the options", async () => {
  let loads = 0;
  const seen = [];
  const { api } = companion({ loadRenderer: async () => { loads += 1; return { createTexRenderer: () => ({ render: (tex, o) => { seen.push([tex, o]); return SVG; } }) }; } });
  assert.equal(loads, 0);
  assert.equal(await api.tex2svg("x", { display: false, color: "#ff0000", fontSize: 30 }), SVG);
  assert.equal(await api.tex2svg("y"), SVG);
  assert.equal(loads, 1);
  assert.deepEqual(seen[0], ["x", { display: false, color: "#ff0000", fontSize: 30 }]);
  assert.ok(Object.isFrozen(api) && Object.isFrozen(api.versions) && Object.isFrozen(api.features.tex));
});

test("tex2svg refuses while the gate is off", async () => {
  const { api } = companion({ active: false, loadRenderer: async () => ({ createTexRenderer: () => ({ render: () => SVG }) }) });
  await assert.rejects(api.tex2svg("x"), (e) => e.code === "FEATURE_OFF");
});

test("a renderer that cannot start: one notice, failed, RENDERER_FAILED; enable retries", quiet(async () => {
  let broken = true;
  let loads = 0;
  const { api, notices } = companion({
    loadRenderer: async () => { loads += 1; if (broken) throw new Error("boom"); return { createTexRenderer: () => ({ render: () => SVG }) }; },
  });
  await assert.rejects(api.tex2svg("x"), (e) => e.code === "RENDERER_FAILED");
  await assert.rejects(api.tex2svg("x"), (e) => e.code === "RENDERER_FAILED");
  assert.equal(loads, 1, "a failed start is not retried on its own");
  assert.equal(notices.length, 1);
  assert.equal(api.features.tex.failed(), true);
  assert.equal(api.features.tex.label(), "Could not start");
  broken = false;
  api.features.tex.enable("session");
  assert.equal(api.features.tex.failed(), false);
  assert.equal(await api.tex2svg("x"), SVG);
  assert.equal(loads, 2);
  assert.equal(notices.length, 1, "one notice per session");
}));

test("a renderer constructor that throws is contained too; setMode retries", quiet(async () => {
  let broken = true;
  const { api } = companion({ loadRenderer: async () => ({ createTexRenderer: () => { if (broken) throw new Error("x"); return { render: () => SVG }; } }) });
  await assert.rejects(api.tex2svg("x"), (e) => e.code === "RENDERER_FAILED");
  broken = false;
  api.features.tex.setMode("always");
  assert.equal(await api.tex2svg("x"), SVG);
}));

test("a TeX error comes back as TEX_ERROR with the message", async () => {
  const { api } = companion({ loadRenderer: async () => ({ createTexRenderer: () => ({ render: () => { throw Object.assign(new Error("Missing close brace"), { code: "TEX_ERROR" }); } }) }) });
  await assert.rejects(api.tex2svg("\\frac{a"), (e) => e.code === "TEX_ERROR" && e.message === "Missing close brace");
});

function fakeRoam(stored = {}) {
  const values = { ...stored };
  const panels = [];
  const extensionAPI = { settings: { get: (k) => values[k], set: (k, v) => { values[k] = v; }, panel: { create: (p) => { panels.push(p); } } } };
  const events = [];
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } }
  const win = { CustomEvent, dispatchEvent: (e) => { events.push(e.type); return true; } };
  return { values, panels, extensionAPI, events, win, doc: new FakeDoc() };
}

test("install sets window.PlexusExtras with versions, announces it, and unload removes it", async () => {
  const r = fakeRoam();
  const teardown = await installExtras({ win: r.win, doc: r.doc, extensionAPI: r.extensionAPI, loadRenderer: async () => ({ createTexRenderer: () => ({ render: () => SVG }) }) });
  assert.deepEqual(r.win.PlexusExtras.versions, { api: EXTRAS_API, extras: EXTRAS_VERSION, tex: TEX_VERSION });
  assert.deepEqual(r.events, ["plexus-extras-ready"]);
  for (const fn of ["isActive", "enable", "disable", "label"]) assert.equal(typeof r.win.PlexusExtras.features.tex[fn], "function");
  assert.equal(r.panels[0].tabTitle, "Plexus Extras");
  const setting = r.panels[0].settings[0];
  assert.equal(setting.id, SETTING_LATEX);
  assert.equal(setting.name, "LaTeX formulas");
  assert.deepEqual(setting.action.items, ["Off", "Ask each time", "Allow for 30 minutes", "Always"]);
  assert.equal(r.win.PlexusExtras.features.tex.isActive(), false);
  setting.action.onChange("Always");
  assert.equal(r.win.PlexusExtras.features.tex.isActive(), true);
  assert.equal(r.values[SETTING_LATEX], "Always");
  teardown();
  assert.equal(r.win.PlexusExtras, undefined);
  assert.deepEqual(r.events, ["plexus-extras-ready", "plexus-extras-gone"]);
});

test("the Extras README shows enable() as three separate calls", async () => {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(new URL("../extras/README.md", import.meta.url), "utf8");
  assert.doesNotMatch(text, /enable\("minutes", 30 \|/);
  for (const call of ['enable("minutes", 30)', 'enable("session")', 'enable("permanent")']) assert.ok(text.includes(`\`${call}\``), call);
});

test("install seeds an unset LaTeX setting to Ask each time and keeps a stored one", async () => {
  const fresh = fakeRoam();
  const off1 = await installExtras({ win: fresh.win, doc: fresh.doc, extensionAPI: fresh.extensionAPI });
  assert.equal(fresh.values[SETTING_LATEX], "Ask each time");
  off1();
  const kept = fakeRoam({ [SETTING_LATEX]: "Off" });
  const off2 = await installExtras({ win: kept.win, doc: kept.doc, extensionAPI: kept.extensionAPI });
  assert.equal(kept.values[SETTING_LATEX], "Off");
  off2();
});

test("install resumes a stored 30-minute window and stores the end time when enabled", async () => {
  const r = fakeRoam();
  const timers = { now: () => 5000, setTimer: () => 1, clearTimer: () => {} };
  const teardown = await installExtras({ win: r.win, doc: r.doc, extensionAPI: r.extensionAPI, timers });
  r.win.PlexusExtras.features.tex.enable("minutes", 30);
  assert.equal(r.values[SETTING_LATEX], "Allow for 30 minutes");
  assert.equal(r.values[SETTING_LATEX_UNTIL], 5000 + 30 * 60000);
  teardown();
  const again = await installExtras({ win: r.win, doc: r.doc, extensionAPI: r.extensionAPI, timers });
  assert.equal(r.win.PlexusExtras.features.tex.isActive(), true);
  again();
});

test("the TeX version constant matches the installed mathjax-full", async () => {
  const pkg = JSON.parse(await readFile(new URL("../node_modules/mathjax-full/package.json", import.meta.url), "utf8"));
  assert.equal(TEX_VERSION, pkg.version);
});

test("real render: \\frac{a}{b} is a self-contained SVG with pixel size and the colour asked for", async () => {
  const r = fakeRoam();
  const teardown = await installExtras({ win: r.win, doc: r.doc, extensionAPI: r.extensionAPI });
  r.win.PlexusExtras.features.tex.enable("session");
  const svg = await r.win.PlexusExtras.tex2svg("\\frac{a}{b}", { color: "#e03131", fontSize: 20 });
  assert.match(svg, /^<svg/);
  assert.match(svg, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.doesNotMatch(svg, /foreignObject/i);
  assert.doesNotMatch(svg, /href/i);
  assert.doesNotMatch(svg, /currentColor/);
  assert.match(svg, /#e03131/);
  assert.match(svg.slice(0, svg.indexOf(">")), /width="[\d.]+" height="[\d.]+"/);
  await assert.rejects(r.win.PlexusExtras.tex2svg("\\frac{a"), (e) => e.code === "TEX_ERROR");
  await assert.rejects(r.win.PlexusExtras.tex2svg("\\notamacro"), (e) => e.code === "TEX_ERROR");
  const chem = await r.win.PlexusExtras.tex2svg("\\ce{H2O}");
  assert.match(chem, /^<svg/);
  teardown();
});

test("finishSvg converts ex to pixels, drops the style and falls back on a bad colour", () => {
  const out = finishSvg('<svg width="4ex" height="2ex" style="vertical-align: -1ex" viewBox="0 0 10 5"><g fill="currentColor"/></svg>', { color: "url(x)", fontSize: 20 });
  assert.match(out, /width="40" height="20"/);
  assert.doesNotMatch(out, /style=/);
  assert.match(out, /fill="#1e1e1e"/);
  assert.throws(() => finishSvg("<div></div>"), (e) => e.code === "TEX_ERROR");
});
