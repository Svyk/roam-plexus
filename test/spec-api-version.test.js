// RPF-9: spec section 8 records the live apiVersion and a row for each bump.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { API_VERSION } from "../src/api.js";

const spec = readFileSync(new URL("../docs/spec-plexus.md", import.meta.url), "utf8");

test("the Compass contract in the spec names the current apiVersion and has a row for every version from 9 on", () => {
  const line = spec.split("\n").find((l) => l.startsWith("`window.RoamPlexus` (frozen,"));
  assert.ok(line, "the section 8 heading line");
  assert.match(line, new RegExp(`\`apiVersion: ${API_VERSION}\``));
  assert.match(line, new RegExp(`v2 to v${API_VERSION - 1} callers are unaffected`));
  for (let v = 9; v <= API_VERSION; v += 1) assert.ok(spec.includes(`| API ${v} members |`), `row for API ${v}`);
  assert.match(spec, /\| API 12 members \|.*`marginLinksOf\(drawingUid\)`/);
});
