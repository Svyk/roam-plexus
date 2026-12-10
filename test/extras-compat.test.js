import assert from "node:assert/strict";
import test from "node:test";

import { DEPENDENCY_HINT, EXTRAS_URL, MIN_EXTRAS, checkExtras, compareVersions, extrasProblem, texGate } from "../src/model/extras-compat.js";

const extras = (versions, { failed = false, tex2svg = async () => "<svg/>" } = {}) => ({
  PlexusExtras: { versions, features: { tex: { isActive: () => true, mode: () => "always", label: () => "Always on", failed: () => failed } }, tex2svg },
});

test("the minimum is api 1 and extras 0.1.0, and the hint names the install URL", () => {
  assert.deepEqual({ ...MIN_EXTRAS }, { api: 1, extras: "0.1.0" });
  assert.equal(EXTRAS_URL, "https://svyk.github.io/roam-plexus/extras/");
  assert.equal(DEPENDENCY_HINT, `Install Plexus Extras from ${EXTRAS_URL}`);
});

test("compareVersions orders dotted versions by number", () => {
  assert.equal(compareVersions("0.1.0", "0.1.0"), 0);
  assert.equal(compareVersions("0.10.0", "0.9.3"), 1);
  assert.equal(compareVersions("0.0.9", "0.1.0"), -1);
  assert.equal(compareVersions("1", "0.9"), 1);
  assert.equal(compareVersions("0.1.0-beta", "0.1.0"), 0);
  assert.equal(compareVersions(undefined, "0.1.0"), -1);
});

test("checkExtras: missing", () => {
  for (const g of [undefined, null, {}, { PlexusExtras: null }, { PlexusExtras: {} }, { PlexusExtras: { versions: 3 } }]) {
    const r = checkExtras(g);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "missing");
    assert.equal(r.found, null);
    assert.deepEqual(r.needed, { api: 1, extras: "0.1.0" });
  }
  const throwing = { get PlexusExtras() { throw new Error("no"); } };
  assert.equal(checkExtras(throwing).reason, "missing");
});

test("checkExtras: old", () => {
  const r = checkExtras(extras({ api: 1, extras: "0.0.9", tex: "3.2.2" }));
  assert.deepEqual([r.ok, r.reason, r.found.extras], [false, "old", "0.0.9"]);
  assert.equal(checkExtras(extras({ api: 1 })).reason, "old");
});

test("checkExtras: api mismatch, or no tex feature", () => {
  assert.equal(checkExtras(extras({ api: 2, extras: "0.5.0" })).reason, "api");
  assert.equal(checkExtras(extras({ api: "1", extras: "0.5.0" })).reason, "api");
  assert.equal(checkExtras(extras({ api: 1, extras: "0.1.0" }, { tex2svg: null })).reason, "api");
  assert.equal(checkExtras({ PlexusExtras: { versions: { api: 1, extras: "0.1.0" } } }).reason, "api");
});

test("checkExtras: failed renderer", () => {
  const r = checkExtras(extras({ api: 1, extras: "0.1.0" }, { failed: true }));
  assert.deepEqual([r.ok, r.reason], [false, "failed"]);
});

test("checkExtras: ok", () => {
  const r = checkExtras(extras({ api: 1, extras: "0.2.0", tex: "3.2.2" }));
  assert.deepEqual([r.ok, r.reason], [true, null]);
  assert.deepEqual(r.found, { api: 1, extras: "0.2.0", tex: "3.2.2" });
});

test("extrasProblem says what is wrong in one sentence", () => {
  assert.equal(extrasProblem({ reason: "missing" }), "Plexus Extras is not installed.");
  assert.match(extrasProblem({ reason: "old", found: { extras: "0.0.9" }, needed: { extras: "0.1.0" } }), /0\.0\.9 is too old; 0\.1\.0 or newer/);
  assert.match(extrasProblem({ reason: "api" }), /does not match/);
  assert.match(extrasProblem({ reason: "failed" }), /could not start/);
  assert.equal(extrasProblem({ reason: null }), "");
});

test("texGate reads the feature and survives a broken one", () => {
  assert.deepEqual(texGate(extras({ api: 1, extras: "0.1.0" })), { active: true, mode: "always", label: "Always on" });
  assert.deepEqual(texGate({}), { active: false, mode: "ask", label: "" });
  const broken = { PlexusExtras: { features: { tex: { isActive: () => { throw new Error("x"); }, mode: () => "off" } } } };
  assert.deepEqual(texGate(broken), { active: false, mode: "off", label: "" });
});

test("preambleInfo reads Extras' preamble report, or null when this Extras has none", async () => {
  const { preambleInfo, preambleLabel } = await import("../src/model/extras-compat.js");
  assert.equal(preambleInfo({}), null);
  assert.equal(preambleInfo({ PlexusExtras: {} }), null);
  assert.equal(preambleInfo({ PlexusExtras: { preamble: { info: () => { throw new Error("x"); } } } }), null);
  assert.deepEqual(preambleInfo({ PlexusExtras: { preamble: { info: () => ({ on: true, lines: 4.7, uid: "u" }) } } }), { on: true, lines: 4, uid: "u" });
  assert.deepEqual(preambleInfo({ PlexusExtras: { preamble: { info: () => ({ on: "yes", lines: "x", uid: 5 }) } } }), { on: false, lines: 0, uid: null });
  assert.equal(preambleLabel(null), "");
  assert.equal(preambleLabel({ on: false, lines: 0 }), "Preamble: off");
  assert.equal(preambleLabel({ on: true, lines: 1 }), "Preamble: on (1 line)");
  assert.equal(preambleLabel({ on: true, lines: 12 }), "Preamble: on (12 lines)");
});
