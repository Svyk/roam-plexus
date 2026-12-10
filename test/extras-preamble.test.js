import assert from "node:assert/strict";
import test from "node:test";

import { PREAMBLE_PAGE, createPreamble, lineCount, pageText, stripFences } from "../extras/src/preamble.js";

const block = (string, order, children) => ({ ":block/string": string, ":block/order": order, ...(children ? { ":block/children": children } : {}) });
const page = (children, uid = "pg1") => ({ ":block/uid": uid, ":block/children": children });

test("stripFences takes the code out of a Roam code block and leaves other text alone", () => {
  assert.equal(stripFences("```javascript\n\\newcommand{\\R}{\\mathbb{R}}\n```"), "\\newcommand{\\R}{\\mathbb{R}}");
  assert.equal(stripFences("```\n\\def\\a{1}```"), "\\def\\a{1}");
  assert.equal(stripFences("```plain text\n\n```"), "");
  assert.equal(stripFences("```\\def\\a{1}```"), "\\def\\a{1}");
  assert.equal(stripFences("\\def\\a{1}"), "\\def\\a{1}");
  assert.equal(stripFences(null), "");
});

test("pageText joins every block depth first in order and skips blank ones", () => {
  const tree = page([
    block("second", 1, [block("child b", 1), block("child a", 0)]),
    block("```js\n\\newcommand{\\R}{\\mathbb{R}}\n```", 0),
    block("   ", 2),
  ]);
  assert.equal(pageText(tree), "\\newcommand{\\R}{\\mathbb{R}}\nsecond\nchild a\nchild b");
  assert.equal(pageText(page([])), "");
  assert.equal(pageText(null), "");
  assert.equal(lineCount("a\n\n b \n"), 2);
});

function fakeRoam({ tree = null } = {}) {
  const log = { pulls: 0, watches: [], unwatched: [], pageCreates: [], blockCreates: [] };
  const state = { tree };
  const roam = {
    data: {
      pull: (_pattern, ident) => { log.pulls += 1; assert.deepEqual(ident, [":node/title", PREAMBLE_PAGE]); return state.tree; },
      addPullWatch: (pattern, ident, handler) => { log.watches.push({ pattern, ident, handler }); },
      removePullWatch: (pattern, ident, handler) => { log.unwatched.push({ pattern, ident, handler }); },
      page: { create: async (a) => { log.pageCreates.push(a); state.tree = page([], a.page.uid); } },
      block: { create: async (a) => { log.blockCreates.push(a); state.tree = page([block(a.block.string, 0)], state.tree[":block/uid"]); } },
    },
    util: { generateUID: (() => { let n = 0; return () => `u${++n}`; })() },
  };
  return { roam, log, state };
}

test("text() reads the page once while the cache is fresh, then again after it expires", () => {
  const f = fakeRoam({ tree: page([block("\\def\\a{1}", 0)]) });
  let t = 1000;
  const p = createPreamble({ roam: f.roam, now: () => t, ttl: 5000 });
  assert.equal(p.text(), "\\def\\a{1}");
  assert.equal(p.text(), "\\def\\a{1}");
  assert.equal(f.log.pulls, 1);
  t += 6000;
  f.state.tree = page([block("\\def\\a{2}", 0)]);
  assert.equal(p.text(), "\\def\\a{2}");
  assert.equal(f.log.pulls, 2);
});

test("a page change fires the pull watch and drops the cache at once", () => {
  const f = fakeRoam({ tree: page([block("one", 0)]) });
  const p = createPreamble({ roam: f.roam, now: () => 0, ttl: 60000 });
  assert.equal(p.text(), "one");
  assert.equal(f.log.watches.length, 1);
  assert.equal(f.log.watches[0].ident, `[:node/title "${PREAMBLE_PAGE}"]`);
  f.state.tree = page([block("two", 0)]);
  assert.equal(p.text(), "one", "still cached");
  f.log.watches[0].handler();
  assert.equal(p.text(), "two");
  assert.equal(f.log.watches.length, 1, "one watch, not one per read");
});

test("stop() removes the watch and clears the cache; no watch for a missing page", () => {
  const f = fakeRoam({ tree: page([block("x", 0)]) });
  const p = createPreamble({ roam: f.roam, now: () => 0 });
  p.text();
  p.stop();
  assert.equal(f.log.unwatched.length, 1);
  assert.equal(f.log.unwatched[0].handler, f.log.watches[0].handler);
  p.stop();
  assert.equal(f.log.unwatched.length, 1, "removed once");
  const none = fakeRoam({ tree: null });
  const q = createPreamble({ roam: none.roam });
  assert.equal(q.text(), "");
  assert.deepEqual(q.info(), { on: false, lines: 0, uid: null, page: PREAMBLE_PAGE });
  assert.equal(none.log.watches.length, 0);
});

test("info() counts the lines of the text", () => {
  const f = fakeRoam({ tree: page([block("a", 0), block("b\nc", 1), block("", 2)]) });
  const p = createPreamble({ roam: f.roam });
  assert.deepEqual(p.info(), { on: true, lines: 3, uid: "pg1", page: PREAMBLE_PAGE });
  const empty = createPreamble({ roam: fakeRoam({ tree: page([block("```plain text\n\n```", 0)]) }).roam });
  assert.deepEqual(empty.info(), { on: false, lines: 0, uid: "pg1", page: PREAMBLE_PAGE });
});

test("ensurePage returns the existing page and writes nothing", async () => {
  const f = fakeRoam({ tree: page([], "have") });
  const p = createPreamble({ roam: f.roam });
  assert.equal(await p.ensurePage(), "have");
  assert.deepEqual([f.log.pageCreates.length, f.log.blockCreates.length], [0, 0]);
});

test("ensurePage creates the page with one empty code block, the only graph write", async () => {
  const f = fakeRoam({ tree: null });
  const p = createPreamble({ roam: f.roam });
  const uid = await p.ensurePage();
  assert.equal(uid, "u1");
  assert.deepEqual(f.log.pageCreates, [{ page: { title: PREAMBLE_PAGE, uid: "u1" } }]);
  assert.equal(f.log.blockCreates.length, 1);
  assert.deepEqual(f.log.blockCreates[0].location, { "parent-uid": "u1", order: 0 });
  assert.equal(f.log.blockCreates[0].block.string, "```plain text\n\n```");
  assert.equal(p.text(), "", "an empty code block is no preamble");
});

test("ensurePage without Roam's create calls rejects", async () => {
  const p = createPreamble({ roam: { data: { pull: () => null } } });
  await assert.rejects(p.ensurePage(), /cannot create/);
});

test("a throwing pull is no preamble", () => {
  const p = createPreamble({ roam: { data: { pull: () => { throw new Error("x"); } } } });
  assert.equal(p.text(), "");
});
