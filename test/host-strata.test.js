import assert from "node:assert/strict";
import test from "node:test";

import { strataAvailable, strataSearch, strataTool } from "../src/host/strata.js";
import { pulseRing } from "../src/view/pulse-ring.js";
import { FakeDoc } from "./helpers-fake-dom.js";

const winWith = (execute) => ({ RoamExtensionTools: { "roam-strata": { name: "Strata", tools: [{ name: "strata_similar", execute: () => null }, { name: "strata_search", execute }] } } });

test("strataTool finds strata_search in RoamExtensionTools; missing or odd registries give null", () => {
  const win = winWith(async () => ({ ok: true, results: [] }));
  assert.equal(strataTool(win).name, "strata_search");
  assert.equal(strataAvailable(win), true);
  assert.equal(strataAvailable({}), false);
  assert.equal(strataAvailable(null), false);
  assert.equal(strataAvailable({ RoamExtensionTools: { "roam-strata": { tools: "no" } } }), false);
  assert.equal(strataAvailable({ RoamExtensionTools: { "roam-strata": { tools: [{ name: "strata_search" }] } } }), false);
  const trap = { get RoamExtensionTools() { throw new Error("blocked"); } };
  assert.equal(strataTool(trap), null);
});

test("strataSearch passes the query and limit, and turns a throw or a missing tool into ok: false", async () => {
  const calls = [];
  const out = await strataSearch(winWith(async (args) => { calls.push(args); return { ok: true, results: [{ uid: "a" }] }; }), "seed trays", 25);
  assert.deepEqual(calls, [{ query: "seed trays", limit: 25 }]);
  assert.equal(out.ok, true);
  assert.deepEqual(await strataSearch(winWith(async () => { throw new Error("Index not ready"); }), "x"), { ok: false, error: "Index not ready" });
  assert.deepEqual(await strataSearch({}, "x"), { ok: false, error: "Strata is not installed." });
  assert.equal((await strataSearch(winWith(async () => null), "x")).ok, false);
});

test("pulseRing: a ring around the rectangle that removes itself; remove is safe twice", () => {
  const doc = new FakeDoc();
  const timers = [];
  const remove = pulseRing({ doc, rect: { left: 10, top: 20, width: 100, height: 50 }, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return 1; }, clearTimeout: () => {} });
  const ring = doc.body.children[0];
  assert.match(ring.className, /plexus-pg-pulse/);
  assert.deepEqual([ring.style.left, ring.style.top, ring.style.width, ring.style.height], ["4px", "14px", "112px", "62px"]);
  assert.equal(timers[0].ms, 900);
  timers[0].fn();
  assert.equal(doc.body.children.length, 0);
  remove();
  assert.equal(typeof pulseRing({ doc: null, rect: {} }), "function");
  const r2 = pulseRing({ doc, rect: { left: NaN, top: 0, width: -50, height: 0 }, setTimeout: () => 1, clearTimeout: () => {} });
  assert.equal(doc.body.children[0].style.width, "0px");
  r2();
  assert.equal(doc.body.children.length, 0);
});
