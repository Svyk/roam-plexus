import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { PACKS } from "../src/packs/index.js";
import { packCommands } from "../src/packs/registry.js";

// Row construction only reads settings; every other env member is looked up when a row runs.
const env = new Proxy(function fake() {}, {
  get: (_t, key) => (key === "settings" ? () => ({}) : env),
  apply: () => env,
});

const packs = PACKS;

test("every row of every pack says when it applies", () => {
  for (const pack of packs) {
    const rows = pack.commands(env);
    assert.ok(rows.length || typeof pack.setup === "function", `${pack.id} has rows or a setup`);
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

test("every row of every pack has a hint of 1 to 60 characters that differs from its label", () => {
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

test("every core row has a group, a when and a hint", () => {
  const source = readFileSync(new URL("../src/extension.js", import.meta.url), "utf8");
  const start = source.indexOf("const coreCommands = [");
  const end = source.indexOf("const packEnv = createPackEnv(", start);
  assert.ok(start > 0 && end > start, "core command list found");
  const block = source.slice(start, end);
  // Each row opens with `{ id: "x"` on its own line or with `{` then `id: "x"` on the next line.
  const parts = block.split(/\n {6}\{(?: id: |\n {8}id: )/).slice(1);
  assert.ok(parts.length > 80, `found ${parts.length} core rows`);
  for (const part of parts) {
    const name = part.match(/^"([^"]+)"/)?.[1] ?? "?";
    assert.match(part, /\bgroup: "/, `${name} has a group`);
    assert.match(part, /\bwhen: /, `${name} has a when`);
    assert.match(part, /\bhint: "/, `${name} has a hint`);
  }
});

test("the registry passes short, icon, hotkey and match, and trims or drops what does not fit", () => {
  const match = (el) => el.type === "text";
  const pack = {
    id: "demo",
    group: "Demo",
    commands: () => [
      { id: "a", label: "A", when: { min: 1, match }, hint: "Does a", short: "  Shorty ", icon: " star ", hotkey: " Alt+A ", run() {} },
      { id: "b", label: "B", when: { min: 1, match: "nope" }, hint: "Does b", short: "x".repeat(40), icon: "y".repeat(40), hotkey: "z".repeat(40), run() {} },
      { id: "c", label: "C", when: "any", hint: "Does c", short: 5, icon: "", hotkey: null, run() {} },
    ],
  };
  const [a, b, c] = packCommands(env, { warn: () => {}, packs: [pack] });
  assert.equal(a.short, "Shorty");
  assert.equal(a.icon, "star");
  assert.equal(a.hotkey, "Alt+A");
  assert.equal(a.when.match, match);
  assert.equal(b.short.length, 14);
  assert.equal(b.icon.length, 32);
  assert.equal(b.hotkey.length, 24);
  assert.equal("match" in b.when, false);
  for (const key of ["short", "icon", "hotkey"]) assert.equal(key in c, false, `${key} is left off`);
});
