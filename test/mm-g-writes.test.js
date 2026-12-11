import test from "node:test";
import assert from "node:assert/strict";
import { createMmWriter } from "../src/host/mmwrites.js";

const B = (uid, string, children = [], extra = {}) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": children.map((c, i) => ({ ...c, ":block/order": i })), ...extra });

function setup({ blocks = {}, trees = {}, refs = {}, kids = {} } = {}) {
  const writes = [];
  let n = 0;
  const api = {
    graph: { name: "g" },
    util: { generateUID: () => `gen${++n}` },
    data: {
      pull(pattern, [, uid]) {
        if (pattern.includes("_refs")) return blocks[uid] || refs[uid] || kids[uid]
          ? { ":block/uid": uid, ":block/string": blocks[uid]?.[":block/string"], ":block/children": (kids[uid] || []).map((u) => ({ ":block/uid": u })), ":block/_refs": (refs[uid] || []).map((u) => ({ ":block/uid": u })) } : null;
        if (pattern.includes("...")) return trees[uid] || null;
        return blocks[uid] ? { ":block/uid": uid, ...blocks[uid] } : null;
      },
      block: {
        create: async (a) => { writes.push(["create", a]); },
        update: async (a) => { writes.push(["update", a]); },
        move: async (a) => { writes.push(["move", a]); },
        delete: async (a) => { writes.push(["delete", a]); },
      },
      addPullWatch: () => {},
      removePullWatch: () => {},
    },
  };
  const withLockFn = async (name, fn) => ({ acquired: true, value: await fn() });
  return { writes, w: createMmWriter({ api, withLockFn, raf: (f) => f() }) };
}

test("copyBranch hands back a map from each source uid to its new uid", async () => {
  const tree = B("s", "root", [B("c1", "one", [B("g1", "grand")]), B("c2", "two")]);
  const s = setup({ blocks: { t: { ":block/open": true } }, trees: { s: tree } });
  const r = await s.w.copyBranch("r", "s", "t");
  assert.deepEqual(r.map, { s: "gen1", c1: "gen2", g1: "gen3", c2: "gen4" });
});

test("createBranch writes parents before children in order and returns the new uids in pre-order", async () => {
  const s = setup({ blocks: { t: { ":block/open": true } } });
  const tree = { string: "root ((abcdefghi))", open: true, children: [{ string: "one", children: [{ string: "deep", children: [] }] }, { string: "two", open: false, children: [{ string: "hid", children: [] }] }] };
  const r = await s.w.createBranch("r", "t", tree);
  assert.equal(r.ok, true);
  assert.equal(r.created, 5);
  assert.deepEqual(r.uids, ["gen1", "gen2", "gen3", "gen4", "gen5"]);
  const creates = s.writes.filter(([k]) => k === "create").map(([, a]) => [a.location["parent-uid"], a.block.string]);
  assert.deepEqual(creates, [["t", "root ((abcdefghi))"], ["gen1", "one"], ["gen2", "deep"], ["gen1", "two"], ["gen4", "hid"]]);
  assert.deepEqual(s.writes.filter(([k]) => k === "update").map(([, a]) => a.block), [{ uid: "gen4", open: false }]);
});

test("createBranch refuses a missing target, an over-sized payload and an excluded string, and writes nothing", async () => {
  const s = setup({ blocks: { t: {} } });
  assert.equal((await s.w.createBranch("r", "nope", { string: "x", children: [] })).reason, "missing-target");
  assert.equal((await s.w.createBranch("r", "t", { children: [] })).reason, "missing");
  const big = { string: "b", children: Array.from({ length: 200 }, () => ({ string: "x", children: [] })) };
  const r = await s.w.createBranch("r", "t", big);
  assert.deepEqual([r.ok, r.reason, r.count], [false, "too-large", 201]);
  assert.equal((await s.w.createBranch("r", "t", { string: "{{[[excalidraw]]}}", children: [] })).reason, "excluded");
  assert.equal(s.writes.length, 0);
});

test("removeNote deletes only an untouched note: same string, no children, no references", async () => {
  const str = "Linked to ((abcdefghi)): x";
  const ok = setup({ blocks: { n: { ":block/string": str } } });
  assert.deepEqual(await ok.w.removeNote("r", "n", str), { ok: true, written: true });
  assert.deepEqual(ok.writes, [["delete", { block: { uid: "n" } }]]);
  const edited = setup({ blocks: { n: { ":block/string": "Linked to ((abcdefghi)): changed" } } });
  assert.equal((await edited.w.removeNote("r", "n", str)).reason, "changed");
  const kid = setup({ blocks: { n: { ":block/string": str } }, kids: { n: ["k"] } });
  assert.equal((await kid.w.removeNote("r", "n", str)).reason, "changed");
  const ref = setup({ blocks: { n: { ":block/string": str } }, refs: { n: ["z"] } });
  assert.equal((await ref.w.removeNote("r", "n", str)).reason, "changed");
  for (const s of [edited, kid, ref]) assert.equal(s.writes.length, 0);
  const gone = setup();
  assert.deepEqual(await gone.w.removeNote("r", "n", str), { ok: true, written: false });
});
