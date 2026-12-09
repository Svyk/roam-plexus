import assert from "node:assert/strict";
import test from "node:test";

import { FRAMEWORKS, GROUPS, findFramework, frameworksByGroup } from "../src/model/framework-catalog.js";
import { LAYOUT_KINDS } from "../src/model/framework-layouts.js";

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
  assert.ok(FRAMEWORKS.length >= 40);
});

test("every layout kind a framework names exists", () => {
  for (const f of FRAMEWORKS) assert.ok(LAYOUT_KINDS.includes(f.layout.kind), `${f.id}: ${f.layout.kind}`);
});

test("findFramework looks up by id", () => {
  assert.equal(findFramework("swot").name, "SWOT");
  assert.equal(findFramework("nope"), null);
});
