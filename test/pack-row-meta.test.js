import assert from "node:assert/strict";
import test from "node:test";

import { PACKS } from "../src/packs/index.js";
import { packCommands } from "../src/packs/registry.js";

const SKIP = new Set(["gestures", "view", "images"]);

// Row construction only reads settings; every other env member is looked up when a row runs.
const env = new Proxy(function fake() {}, {
  get: (_t, key) => (key === "settings" ? () => ({}) : env),
  apply: () => env,
});

const packs = PACKS.filter((p) => !SKIP.has(p.id));

test("every row of the first-release packs says when it applies", () => {
  for (const pack of packs) {
    const rows = pack.commands(env);
    assert.ok(rows.length, `${pack.id} has rows`);
    const registered = new Map(packCommands(env, { warn: () => {}, packs: [pack] }).map((r) => [r.id, r]));
    for (const row of rows) {
      const where = `${pack.id}/${row.id}`;
      const entry = registered.get(`pack.${pack.id}.${row.id}`);
      assert.ok(entry, `${where} registers`);
      assert.ok(entry.when !== undefined, `${where} has a valid when`);
      if (entry.when !== "any") {
        assert.ok(Object.keys(entry.when).length > 0, `${where} when names a requirement`);
        const { min = 1, max = Infinity } = entry.when;
        assert.ok(min <= max, `${where} min is not above max`);
      }
    }
  }
});

test("every row of the first-release packs has a hint of 1 to 60 characters that differs from its label", () => {
  for (const pack of packs) {
    for (const row of pack.commands(env)) {
      const where = `${pack.id}/${row.id}`;
      assert.equal(typeof row.hint, "string", `${where} has a hint`);
      assert.ok(row.hint.length >= 1 && row.hint.length <= 60, `${where} hint is ${row.hint.length} characters`);
      assert.notEqual(row.hint.trim().toLowerCase(), row.label.trim().toLowerCase(), `${where} hint repeats the label`);
      assert.ok(!/\.$/.test(row.hint), `${where} hint has no trailing full stop`);
    }
  }
});
