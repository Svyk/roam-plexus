import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { ALREADY_SHOWN, NEST_MAX_DEPTH, NEST_MAX_NODES, nestStep, walkNesting } from "../src/model/nesting.js";

const graph = (edges) => (uid) => edges[uid] ?? [];

test("nestStep: a drawing already in the chain is refused by identity", () => {
  assert.deepEqual(nestStep(["A"], "A"), { ok: false, reason: "cycle", label: ALREADY_SHOWN });
  assert.deepEqual(nestStep(["A", "B", "C"], "A").reason, "cycle");
  assert.deepEqual(nestStep(["A", "B"], "C"), { ok: true, chain: ["A", "B", "C"] });
  assert.equal(ALREADY_SHOWN, "Already shown above");
});

test("nestStep: depth stops at five levels below the open drawing", () => {
  const chain = (n) => Array.from({ length: n }, (_, i) => `d${i}`);
  assert.equal(nestStep(chain(5), "x").ok, true);
  assert.equal(nestStep(chain(6), "x").ok, false);
  assert.equal(nestStep(chain(6), "x").reason, "depth");
  assert.equal(NEST_MAX_DEPTH, 5);
  assert.equal(nestStep(chain(3), "x", 2).reason, "depth");
});

test("nestStep: bad input is refused without throwing and the chain is not mutated", () => {
  for (const uid of [undefined, null, "", 7]) assert.equal(nestStep(["A"], uid).reason, "invalid");
  assert.equal(nestStep(undefined, "A").ok, true);
  const chain = Object.freeze(["A", "B"]);
  assert.deepEqual(nestStep(chain, "C").chain, ["A", "B", "C"]);
  assert.deepEqual(chain, ["A", "B"]);
});

test("walkNesting: a drawing nested directly inside itself is refused", () => {
  const out = walkNesting("A", graph({ A: ["A"] }));
  assert.deepEqual(out.shown, []);
  assert.deepEqual(out.refused, [{ uid: "A", depth: 1, parent: "A", reason: "cycle", chain: ["A"] }]);
});

test("walkNesting: a two-step cycle shows B once and refuses the way back to A", () => {
  const out = walkNesting("A", graph({ A: ["B"], B: ["A"] }));
  assert.deepEqual(out.shown.map((s) => s.uid), ["B"]);
  assert.equal(out.refused.length, 1);
  assert.deepEqual(out.refused[0], { uid: "A", depth: 2, parent: "B", reason: "cycle", chain: ["A", "B"] });
});

test("walkNesting: a three-step cycle shows B and C and refuses A", () => {
  const out = walkNesting("A", graph({ A: ["B"], B: ["C"], C: ["A"] }));
  assert.deepEqual(out.shown.map((s) => [s.uid, s.depth]), [["B", 1], ["C", 2]]);
  assert.deepEqual(out.refused.map((r) => [r.uid, r.parent, r.reason, r.depth]), [["A", "C", "cycle", 3]]);
});

test("walkNesting: a cycle that does not include the root is refused where it closes", () => {
  const out = walkNesting("A", graph({ A: ["B"], B: ["C"], C: ["B"] }));
  assert.deepEqual(out.shown.map((s) => s.uid), ["B", "C"]);
  assert.deepEqual(out.refused.map((r) => [r.uid, r.parent]), [["B", "C"]]);
});

test("walkNesting: a long straight chain stops at depth five", () => {
  const edges = { d0: ["d1"], d1: ["d2"], d2: ["d3"], d3: ["d4"], d4: ["d5"], d5: ["d6"], d6: ["d7"] };
  const out = walkNesting("d0", graph(edges));
  assert.deepEqual(out.shown.map((s) => s.uid), ["d1", "d2", "d3", "d4", "d5"]);
  assert.deepEqual(out.refused.map((r) => [r.uid, r.reason, r.depth]), [["d6", "depth", 6]]);
});

test("walkNesting: a drawing shown twice side by side is not a cycle", () => {
  const out = walkNesting("A", graph({ A: ["B", "C"], B: ["D"], C: ["D"] }));
  assert.deepEqual(out.refused, []);
  assert.deepEqual(out.shown.filter((s) => s.uid === "D").length, 2);
  const again = walkNesting("A", graph({ A: ["B", "B"] }));
  assert.equal(again.shown.length, 2);
  assert.equal(again.refused.length, 0);
});

test("walkNesting: a failing lookup ends that branch, and a wide fan-out is capped", () => {
  const out = walkNesting("A", (uid) => { if (uid === "B") throw new Error("gone"); return ["B", "C"]; }, { max: 2 });
  assert.ok(out.shown.some((s) => s.uid === "B"));
  const wide = Array.from({ length: 2000 }, (_, i) => `k${i}`);
  const capped = walkNesting("A", (uid) => (uid === "A" ? wide : []));
  assert.equal(capped.capped, true);
  assert.equal(capped.shown.length + capped.refused.length, NEST_MAX_NODES);
  assert.deepEqual(walkNesting("A", () => null), { shown: [], refused: [], capped: false });
});

test("walkNesting: a deep fan-out finishes quickly", () => {
  const edges = (uid) => (uid.length < 6 ? ["a", "b", "c", "d"].map((c) => uid + c) : []);
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const t0 = performance.now();
    walkNesting("r", edges);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});
