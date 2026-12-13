import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createCompanion } from "../extras/src/companion.js";
import { SETTING_LATEX, SETTING_LATEX_UNTIL, SETTING_PDF, SETTING_PDF_UNTIL, installExtras } from "../extras/src/extension.js";
import { createGate } from "../extras/src/gate.js";
import { finishSvg } from "../extras/src/tex-render.js";
import { EXTRAS_API, EXTRAS_VERSION, PDF_VERSION, TEX_VERSION } from "../extras/src/version.js";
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
  assert.deepEqual(seen[0], ["x", { display: false, color: "#ff0000", fontSize: 30, preamble: "" }]);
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
  assert.deepEqual(r.win.PlexusExtras.versions, { api: EXTRAS_API, extras: EXTRAS_VERSION, tex: TEX_VERSION, pdf: PDF_VERSION });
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
  const pdfSetting = r.panels[0].settings[1];
  assert.equal(pdfSetting.id, SETTING_PDF);
  assert.equal(pdfSetting.name, "PDF pages");
  assert.deepEqual(pdfSetting.action.items, ["Off", "Ask each time", "Allow for 30 minutes", "Always"]);
  assert.equal(r.win.PlexusExtras.features.pdf.isActive(), false, "LaTeX on does not turn PDF pages on");
  pdfSetting.action.onChange("Always");
  assert.equal(r.win.PlexusExtras.features.pdf.isActive(), true);
  assert.equal(r.values[SETTING_PDF], "Always");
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
  assert.equal(fresh.values[SETTING_PDF], "Ask each time");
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
  r.win.PlexusExtras.features.pdf.enable("minutes", 30);
  assert.equal(r.values[SETTING_PDF], "Allow for 30 minutes");
  assert.equal(r.values[SETTING_PDF_UNTIL], 5000 + 30 * 60000);
  teardown();
  const again = await installExtras({ win: r.win, doc: r.doc, extensionAPI: r.extensionAPI, timers });
  assert.equal(r.win.PlexusExtras.features.tex.isActive(), true);
  assert.equal(r.win.PlexusExtras.features.pdf.isActive(), true);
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

function withPreamble(text) {
  const calls = { ensure: 0, stopped: 0 };
  return {
    calls,
    preamble: { text: () => text, info: () => ({ on: !!text, lines: text ? text.split("\n").length : 0, uid: "pg", page: "Plexus/LaTeX preamble" }), ensurePage: async () => { calls.ensure += 1; return "pg"; }, stop: () => { calls.stopped += 1; } },
  };
}

test("tex2svg uses the preamble page by default, none for false, and a given string as it is", async () => {
  const seen = [];
  const pre = withPreamble("\\def\\a{1}");
  const gate = createGate().init();
  gate.enable("session");
  const api = createCompanion({ versions: { api: 1, extras: "0.2.0", tex: "3.2.2" }, gate, preamble: pre.preamble, loadRenderer: async () => ({ createTexRenderer: () => ({ render: (tex, o) => { seen.push(o.preamble); return SVG; } }) }) });
  await api.tex2svg("x");
  await api.tex2svg("x", { preamble: false });
  await api.tex2svg("x", { preamble: "\\def\\b{2}" });
  await api.tex2svg("x", { preamble: "" });
  assert.deepEqual(seen, ["\\def\\a{1}", "", "\\def\\b{2}", ""]);
});

test("tex2svg passes PREAMBLE_ERROR through with its message", async () => {
  const { api } = companion({ loadRenderer: async () => ({ createTexRenderer: () => ({ render: () => { throw Object.assign(new Error("The LaTeX preamble has an error: Missing close brace"), { code: "PREAMBLE_ERROR" }); } }) }) });
  await assert.rejects(api.tex2svg("x"), (e) => e.code === "PREAMBLE_ERROR" && /^The LaTeX preamble has an error/.test(e.message));
});

test("the preamble report and ensure() are on the API; without Roam they say so", async () => {
  const pre = withPreamble("a\nb");
  const gate = createGate().init();
  const api = createCompanion({ versions: { api: 1, extras: "0.2.0", tex: "3.2.2" }, gate, preamble: pre.preamble, loadRenderer: async () => ({}) });
  assert.deepEqual(api.preamble.info(), { on: true, lines: 2, uid: "pg", page: "Plexus/LaTeX preamble" });
  assert.equal(await api.preamble.ensure(), "pg");
  assert.ok(Object.isFrozen(api.preamble));
  const bare = createCompanion({ versions: {}, gate, loadRenderer: async () => ({}) });
  assert.deepEqual(bare.preamble.info(), { on: false, lines: 0, uid: null, page: null });
  await assert.rejects(bare.preamble.ensure(), (e) => e.code === "NO_ROAM");
});

test("install: turning LaTeX off or unloading removes the preamble watch", async () => {
  const log = { watched: 0, unwatched: 0 };
  const r = fakeRoam();
  r.win.roamAlphaAPI = {
    data: {
      pull: () => ({ ":block/uid": "pg", ":block/children": [{ ":block/string": "\\def\\a{1}", ":block/order": 0 }] }),
      addPullWatch: () => { log.watched += 1; },
      removePullWatch: () => { log.unwatched += 1; },
    },
  };
  const teardown = await installExtras({ win: r.win, doc: r.doc, extensionAPI: r.extensionAPI, loadRenderer: async () => ({ createTexRenderer: () => ({ render: () => SVG }) }) });
  const x = r.win.PlexusExtras;
  x.features.tex.enable("session");
  await x.tex2svg("x");
  assert.equal(x.preamble.info().on, true);
  assert.equal(log.watched, 1);
  x.features.tex.disable();
  assert.equal(log.unwatched, 1, "off removes the watch");
  x.features.tex.enable("session");
  x.preamble.info();
  assert.equal(log.watched, 2);
  teardown();
  assert.equal(log.unwatched, 2, "unload removes it too");
});

test("the PDF version constant matches the installed pdfjs-dist", async () => {
  const pkg = JSON.parse(await readFile(new URL("../node_modules/pdfjs-dist/package.json", import.meta.url), "utf8"));
  assert.equal(PDF_VERSION, pkg.version);
});

test("a companion made without a PDF gate keeps PDF pages off and LaTeX working", async () => {
  const { api } = companion({ loadRenderer: async () => ({ createTexRenderer: () => ({ render: () => SVG }) }) });
  assert.equal(api.features.pdf.isActive(), false);
  assert.equal(api.features.pdf.mode(), "off");
  assert.ok(Object.isFrozen(api.features) && Object.isFrozen(api.features.pdf));
  await assert.rejects(api.inspectPdf(new Uint8Array([1])), (e) => e.code === "FEATURE_OFF");
  await assert.rejects(api.renderPdfPages(new Uint8Array([1])), (e) => e.code === "FEATURE_OFF");
  assert.equal(await api.tex2svg("x"), SVG);
});

test("the PDF renderer starts once on first use; a failed start is contained and enable retries", quiet(async () => {
  let broken = true;
  let loads = 0;
  const pdfGate = createGate().init();
  pdfGate.enable("session");
  const notices = [];
  const api = createCompanion({
    versions: {}, gate: createGate().init(), pdfGate, notice: (m) => notices.push(m),
    loadRenderer: async () => { throw new Error("tex is not used"); },
    loadPdfRenderer: async () => {
      loads += 1;
      if (broken) throw new Error("boom");
      return { createPdfRenderer: () => ({ inspect: async () => ({ numPages: 2, pages: [] }), renderPages: async (_b, o) => ({ numPages: 2, rendered: [], o }) }) };
    },
  });
  await assert.rejects(api.inspectPdf(new Uint8Array([1])), (e) => e.code === "RENDERER_FAILED");
  await assert.rejects(api.renderPdfPages(new Uint8Array([1])), (e) => e.code === "RENDERER_FAILED");
  assert.equal(loads, 1);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /could not start PDF pages/);
  assert.equal(api.features.pdf.failed(), true);
  assert.equal(api.features.tex.failed(), false, "a PDF failure leaves LaTeX alone");
  broken = false;
  api.features.pdf.enable("session");
  assert.deepEqual(await api.inspectPdf(new Uint8Array([1])), { numPages: 2, pages: [] });
  assert.deepEqual((await api.renderPdfPages(new Uint8Array([1]), { pages: "1", scale: 3 })).o, { pages: "1", scale: 3 });
  assert.equal(loads, 2);
}));

test("PDF renderer errors keep their code; unknown ones become RENDER_FAILED", async () => {
  const pdfGate = createGate().init();
  pdfGate.enable("session");
  let err = Object.assign(new Error("Page 9 is not in this PDF"), { code: "PDF_BAD_RANGE" });
  const api = createCompanion({ versions: {}, gate: createGate().init(), pdfGate, loadPdfRenderer: async () => ({ createPdfRenderer: () => ({ inspect: async () => { throw err; }, renderPages: async () => { throw err; } }) }) });
  await assert.rejects(api.renderPdfPages(new Uint8Array([1]), { pages: "9" }), (e) => e.code === "PDF_BAD_RANGE" && /Page 9/.test(e.message));
  err = new Error("weird");
  await assert.rejects(api.inspectPdf(new Uint8Array([1])), (e) => e.code === "RENDER_FAILED");
});
