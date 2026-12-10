import assert from "node:assert/strict";
import test from "node:test";

import { storeRelation } from "../src/host/link-relation.js";

// A graph whose pull is shallow like the real one: children carry uid and string only.
function graph() {
  const blocks = new Map([["srcpage01", { string: "", children: [] }]]);
  let n = 0;
  const host = {
    graphName: () => "g",
    blockInfo: () => ({ pageUid: "srcpage01" }),
    pageUidByTitle: () => "destpage1",
    pullBlock: (uid) => {
      const b = blocks.get(uid);
      if (!b) return null;
      return { uid, string: b.string, children: b.children.map((c) => ({ uid: c, string: blocks.get(c).string })) };
    },
    createBlock: async ({ parentUid, string }) => {
      await new Promise((r) => setTimeout(r, 5));
      const uid = `blk${String(++n).padStart(6, "0")}`;
      blocks.set(uid, { string, children: [] });
      blocks.get(parentUid).children.push(uid);
      return uid;
    },
    deleteBlock: async () => {},
  };
  const attrs = () => blocks.get("srcpage01").children.map((c) => blocks.get(c).string);
  const kids = () => blocks.get("srcpage01").children.flatMap((c) => blocks.get(c).children.map((k) => blocks.get(k).string));
  return { host, attrs, kids };
}

test("C2 relation: the same relation written twice makes one child", async () => {
  const g = graph();
  const env = { host: g.host };
  assert.equal(await storeRelation(env, "d", "Dest", "Child"), "Relation saved: Child");
  assert.equal(await storeRelation(env, "d", "Dest", "Child"), "Already related");
  assert.deepEqual(g.attrs(), ["Child::"]);
  assert.deepEqual(g.kids(), ["((destpage1))"]);
});

// A Web Locks stand-in that queues requests per name, like the browser.
function withFakeLocks(fn) {
  const queues = new Map();
  const fake = {
    request: (name, opts, cb) => {
      const run = typeof opts === "function" ? opts : cb;
      const prev = queues.get(name) ?? Promise.resolve();
      const next = prev.then(() => run({ name }));
      queues.set(name, next.catch(() => {}));
      return next;
    },
  };
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { locks: fake }, configurable: true, writable: true });
  return fn().finally(() => {
    if (saved) Object.defineProperty(globalThis, "navigator", saved);
    else delete globalThis.navigator;
  });
}

test("C2 relation: two writes at once make one attribute block and one child", () => withFakeLocks(async () => {
  const g = graph();
  const env = { host: g.host };
  const out = await Promise.all([storeRelation(env, "d", "Dest", "Child"), storeRelation(env, "d", "Dest", "Child")]);
  assert.deepEqual(out.sort(), ["Already related", "Relation saved: Child"]);
  assert.deepEqual(g.attrs(), ["Child::"]);
  assert.deepEqual(g.kids(), ["((destpage1))"]);
}));

test("C2 relation: a different destination reuses the attribute block", async () => {
  const g = graph();
  const env = { host: g.host };
  await storeRelation(env, "d", "Dest", "Child");
  g.host.pageUidByTitle = () => "destpage2";
  await storeRelation(env, "d", "Dest2", "Child");
  assert.deepEqual(g.attrs(), ["Child::"]);
  assert.deepEqual(g.kids(), ["((destpage1))", "((destpage2))"]);
});
