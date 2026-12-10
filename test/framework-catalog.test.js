import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { FRAMEWORKS, GROUPS, findFramework, frameworksByGroup } from "../src/model/framework-catalog.js";
import { LAYOUT_KINDS, buildFramework } from "../src/model/framework-layouts.js";

test("ids and names are unique and every entry is complete", () => {
  assert.equal(new Set(FRAMEWORKS.map((f) => f.id)).size, FRAMEWORKS.length);
  assert.equal(new Set(FRAMEWORKS.map((f) => f.name.toLowerCase())).size, FRAMEWORKS.length);
  for (const f of FRAMEWORKS) {
    assert.ok(f.id && f.name && f.summary && f.layout, f.id);
    assert.ok(GROUPS.some((g) => g.id === f.group), `${f.id} has an unknown group`);
  }
});

test("every group has at least three frameworks and the set is large enough", () => {
  for (const g of frameworksByGroup()) assert.ok(g.items.length >= 3, g.name);
  assert.equal(GROUPS.length, 8);
  assert.ok(FRAMEWORKS.length >= 49);
});

test("every layout kind a framework names exists", () => {
  for (const f of FRAMEWORKS) assert.ok(LAYOUT_KINDS.includes(f.layout.kind), `${f.id}: ${f.layout.kind}`);
});

test("findFramework looks up by id", () => {
  assert.equal(findFramework("swot").name, "SWOT");
  assert.equal(findFramework("nope"), null);
});

test("the named set from the spec is all there", () => {
  const names = [
    "Futures wheel", "Sun ray diagram", "Prune the future", "Pre-mortem", "Dump, lump, jump", "SQUID", "Crazy eights", "Anti-problem",
    "Design the box", "Product Pinocchio", "Team working agreement", "History map", "Campfire", "Cover story", "Sailboat retrospective",
    "Argument map", "Evaporating clouds", "Five whys", "Fishbone", "SIPOC", "DMAIC", "Research question map", "Stakeholder map",
    "Book or article synthesis", "Affinity map", "Assumption test", "Service blueprint", "Planning radar", "Goal momentum matrix",
    "Urgent and important matrix", "MoSCoW", "RICE scoring", "$100 test", "Outcome story map", "Now, next, later", "Project breakdown",
    "Simple story", "Story arc", "Character arc", "Scene planner", "Business model canvas", "Business opportunity canvas", "SWOT",
    "PESTLE", "Wardley map", "Strategy choice cascade", "Growth-share matrix", "Ansoff matrix", "Break-even analysis",
  ].map((n) => n.toLowerCase());
  const have = new Set(FRAMEWORKS.map((f) => f.name.toLowerCase()));
  for (const n of names) assert.ok(have.has(n), `missing ${n}`);
});

test("every framework carries a six to ten word use-it-when line", () => {
  for (const f of FRAMEWORKS) {
    const words = f.use.trim().split(/\s+/).filter(Boolean).length;
    assert.ok(words >= 6 && words <= 10, `${f.id}: "${f.use}" has ${words} words`);
  }
});

test("the whole catalog builds in well under 200 ms", () => {
  const measure = (t, s) => String(t).length * s * 0.55;
  let n = 0;
  const newId = () => `c${(n += 1)}`;
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    for (const f of FRAMEWORKS) buildFramework(f, { measure, newId });
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(200), `built in ${best.toFixed(1)} ms`);
});
