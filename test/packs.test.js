import assert from "node:assert/strict";
import test from "node:test";

import { PACKS } from "../src/packs/index.js";
import { packCommands } from "../src/packs/registry.js";

const pack = (id, rows, group = id.toUpperCase()) => ({ id, group, commands: () => rows });
const row = (id, label, run = () => {}) => ({ id, label, run });
const collect = () => { const w = []; return { w, warn: (...a) => w.push(a) }; };

test("rows become flat commands with namespaced ids, group, keywords and pack", () => {
  const out = packCommands({}, { warn() {}, packs: [pack("a", [{ ...row("x", "Do X"), keywords: ["k"] }, row("y", "Do Y")])] });
  assert.deepEqual(out.map((c) => [c.id, c.label, c.group, c.pack, c.keywords]), [
    ["pack.a.x", "Do X", "A", "a", ["k"]],
    ["pack.a.y", "Do Y", "A", "a", []],
  ]);
});

test("a throwing or rejecting run is caught and logged", async () => {
  const { w, warn } = collect();
  const out = packCommands({}, { warn, packs: [pack("a", [row("t", "Throws", () => { throw new Error("boom"); }), row("r", "Rejects", async () => { throw new Error("nope"); }), row("ok", "Fine", () => 7)])] });
  assert.equal(out[0].run({}), undefined);
  assert.equal(await out[1].run({}), undefined);
  assert.equal(out[2].run({}), 7);
  assert.deepEqual(w.map((a) => [a[0], a[1], a[2]]), [["[plexus]", "pack.a.t", "failed"], ["[plexus]", "pack.a.r", "failed"]]);
});

test("a pack whose commands() throws is skipped", () => {
  const { w, warn } = collect();
  const bad = { id: "bad", group: "Bad", commands: () => { throw new Error("x"); } };
  const out = packCommands({}, { warn, packs: [bad, pack("a", [row("x", "Do X")])] });
  assert.deepEqual(out.map((c) => c.id), ["pack.a.x"]);
  assert.equal(w.length, 1);
});

test("bad rows, duplicate ids and duplicate or taken labels are dropped", () => {
  const { w, warn } = collect();
  const rows = [
    row("a", "One"), row("a", "Other"), row("b", "one"), row("c", ""), { id: "d", label: "No run" },
    row("e", "Taken thing"), row("f", "Fine"), null,
  ];
  const out = packCommands({}, { warn, taken: ["taken THING"], packs: [pack("p", rows)] });
  assert.deepEqual(out.map((c) => c.id), ["pack.p.a", "pack.p.f"]);
  assert.equal(w.length, 6);
});

test("labels are also unique across packs", () => {
  const { warn } = collect();
  const out = packCommands({}, { warn, packs: [pack("a", [row("x", "Same")]), pack("b", [row("x", "SAME"), row("y", "Other")])] });
  assert.deepEqual(out.map((c) => c.id), ["pack.a.x", "pack.b.y"]);
});

test("the real packs are well formed with unique ids and labels", () => {
  const { w, warn } = collect();
  const env = {};
  for (const p of PACKS) {
    assert.match(p.id, /^[a-z][a-z0-9-]*$/);
    assert.equal(typeof p.group, "string");
    assert.equal(typeof p.commands, "function");
    const rows = p.commands(env);
    assert.ok(Array.isArray(rows) && rows.length > 0, `${p.id} has rows`);
    for (const r of rows) {
      assert.equal(typeof r.id, "string");
      assert.ok(r.label.trim());
      assert.equal(typeof r.run, "function");
      if (r.keywords) assert.ok(r.keywords.every((k) => typeof k === "string"));
    }
  }
  const out = packCommands(env, { warn });
  assert.deepEqual(w, []);
  assert.equal(new Set(out.map((c) => c.id)).size, out.length);
  assert.equal(new Set(out.map((c) => c.label.toLowerCase())).size, out.length);
  assert.ok(out.some((c) => c.id === "pack.arrows.reverse"));
});
