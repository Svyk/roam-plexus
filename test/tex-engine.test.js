import assert from "node:assert/strict";
import test from "node:test";

import { extrasRenderer, isTexError, setTexChoiceSource, texChoice, texChoiceOf, texEngine } from "../src/model/tex-engine.js";

const fake = (id, { available = true, error = null, log = [] } = {}) => ({
  id, log,
  available: () => available,
  tex2svg: async (tex, opts) => { log.push({ id, tex, ...opts }); if (error) throw error; return `<svg id="${id}"/>`; },
});
const extrasWin = ({ mode = "always", active = mode === "always", log = [] } = {}) => ({
  PlexusExtras: {
    versions: { api: 1, extras: "0.2.0" },
    features: { tex: { isActive: () => active, mode: () => mode, label: () => "", failed: () => false } },
    tex2svg: async (tex, opts) => { log.push({ tex, ...opts }); return "<svg/>"; },
  },
});

test("texChoiceOf and the choice source", () => {
  assert.equal(texChoiceOf("extras"), "extras");
  for (const v of ["roam", undefined, "x"]) assert.equal(texChoiceOf(v), "roam");
  assert.equal(texChoice(), "roam");
  let value = "extras";
  const off = setTexChoiceSource(() => value);
  assert.equal(texChoice(), "extras");
  value = "bad";
  assert.equal(texChoice(), "roam");
  const throwing = setTexChoiceSource(() => { throw new Error("x"); });
  assert.equal(texChoice(), "roam");
  off();
  throwing();
  assert.equal(texChoice(), "roam");
});

test("texEngine: the chosen renderer first, else the other, else none", async () => {
  assert.deepEqual(texEngine({ choice: "roam", roam: fake("roam"), extras: fake("extras") }).order, ["roam", "extras"]);
  assert.deepEqual(texEngine({ choice: "extras", roam: fake("roam"), extras: fake("extras") }).order, ["extras", "roam"]);
  assert.equal(texEngine({ choice: "extras", roam: fake("roam"), extras: fake("extras", { available: false }) }).id, "roam");
  assert.equal(texEngine({ choice: "roam", roam: fake("roam", { available: false }), extras: fake("extras") }).id, "extras");
  const none = texEngine({ roam: null, extras: fake("extras", { available: false }) });
  assert.equal(none.id, null);
  assert.equal(none.available(), false);
  await assert.rejects(none.render("x"), (e) => e.code === "DEPENDENCY_UNAVAILABLE");
});

test("texEngine: prefer overrides the choice when that renderer can run", () => {
  assert.equal(texEngine({ choice: "roam", prefer: "extras", roam: fake("roam"), extras: fake("extras") }).id, "extras");
  assert.equal(texEngine({ choice: "roam", prefer: "extras", roam: fake("roam"), extras: fake("extras", { available: false }) }).id, "roam");
});

test("texEngine: a failure that is not TeX tries the other; a TeX error is shown as is", async () => {
  const log = [];
  const engine = texEngine({ choice: "roam", roam: fake("roam", { error: { code: "RENDER_FAILED", message: "x" }, log }), extras: fake("extras", { log }) });
  assert.deepEqual(await engine.render("a", { color: "#000" }), { svg: '<svg id="extras"/>', renderer: "extras" });
  assert.deepEqual(log.map((l) => l.id), ["roam", "extras"]);
  const tex = texEngine({ choice: "roam", roam: fake("roam", { error: { code: "TEX_ERROR", message: "Missing }" } }), extras: fake("extras", { log: [] }) });
  await assert.rejects(tex.render("a"), (e) => e.code === "TEX_ERROR");
  const both = texEngine({ roam: fake("roam", { error: new Error("first") }), extras: fake("extras", { error: new Error("second") }) });
  await assert.rejects(both.render("a"), /first/);
  assert.equal(await texEngine({ roam: fake("roam") }).tex2svg("a"), '<svg id="roam"/>');
  assert.ok(isTexError({ code: "PREAMBLE_ERROR" }) && !isTexError({ code: "RENDER_FAILED" }) && !isTexError(null));
});

test("extrasRenderer: usable when allowed; ask counts an Ask-each-time gate only for the dialog; gets the final ink", async () => {
  assert.equal(extrasRenderer({}).available(), false);
  assert.equal(extrasRenderer(extrasWin()).available(), true);
  assert.equal(extrasRenderer(extrasWin({ mode: "ask" })).available(), false);
  assert.equal(extrasRenderer(extrasWin({ mode: "ask" }), { ask: true }).available(), true);
  assert.equal(extrasRenderer(extrasWin({ mode: "off" }), { ask: true }).available(), false);
  const log = [];
  const r = extrasRenderer(extrasWin({ log }));
  await r.tex2svg("x", { display: true, color: "#1e1e1e", fontSize: 20, theme: "dark" });
  await r.tex2svg("y", { display: false, color: "#1e1e1e", fontSize: 20, ink: "#e9ecef", preamble: false });
  assert.deepEqual(log, [
    { tex: "x", display: true, color: "#d3d3d3", fontSize: 20 },
    { tex: "y", display: false, color: "#e9ecef", fontSize: 20, preamble: false },
  ]);
});
