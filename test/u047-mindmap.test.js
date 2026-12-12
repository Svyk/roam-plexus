import assert from "node:assert/strict";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { createAgentTools } from "../src/agent-tools.js";
import { treeFromPull, visibleNodes } from "../src/model/mindmap.js";
import { createMindMap } from "../src/view/mindmap.js";

const PAGE_PULL = {
  ":block/uid": "pageuid01",
  ":node/title": "Project notes",
  ":block/children": [
    { ":block/uid": "kidtwo001", ":block/string": "Second", ":block/order": 1, ":block/children": [{ ":block/uid": "grand0001", ":block/string": "Deep", ":block/order": 0 }] },
    { ":block/uid": "kidone001", ":block/string": "First", ":block/order": 0 },
  ],
};

test("a page pull is a tree: the title is the root and the top-level blocks are its branches", () => {
  const tree = treeFromPull(PAGE_PULL);
  assert.equal(tree.string, "Project notes");
  assert.deepEqual(tree.children.map((c) => c.string), ["First", "Second"]);
  assert.equal(visibleNodes(tree).length, 4);
  const block = treeFromPull({ ":block/uid": "blk000001", ":block/string": "Topic", ":node/title": "ignored", ":block/children": [] });
  assert.equal(block.string, "Topic", "a block keeps its own text");
  assert.equal(treeFromPull({ ":block/uid": "k", ":block/string": "kid", ":block/children": [{ ":block/uid": "j", ":node/title": "no", ":block/string": "kid2" }] }).children[0].string, "kid2");
});

test("outlineInfo reads a page uid: title as the string, page flag, visible count", () => {
  const mm = createMindMap({ doc: {}, api: {}, writer: { pullTree: (uid) => (uid === "pageuid01" ? PAGE_PULL : null) }, measurer: {}, native: {}, toaster: { show() {} } });
  assert.deepEqual(mm.outlineInfo("pageuid01"), { string: "Project notes", page: true, visible: 4, total: 4 });
  assert.equal(mm.outlineInfo("nobody001"), null);
  const blockMm = createMindMap({ doc: {}, api: {}, writer: { pullTree: () => ({ ":block/uid": "blk000001", ":block/string": "Topic", ":block/children": [] }) }, measurer: {}, native: {}, toaster: { show() {} } });
  assert.equal(blockMm.outlineInfo("blk000001").page, false);
});

function actionsFor({ info = { string: "Topic", page: false, visible: 3, total: 3 }, pull = null, layoutOk = true } = {}) {
  const creates = [];
  const layouts = [];
  const toasts = [];
  const app = {};
  const mindmap = {
    NODE_CAP: 500, selectedNode: () => false, startRoot: () => null,
    outlineInfo: () => info, showOutline: async () => true,
    setLayout: (a, l) => { layouts.push(l); return layoutOk; },
  };
  const api = {
    data: {
      pull: pull ?? (() => ({ ":block/order": 3, ":block/_children": [{ ":block/uid": "parent001" }] })),
      block: { create: async (arg) => { creates.push(arg); } },
    },
    util: { generateUID: () => "newdraw01" },
  };
  const actions = createActions({
    host: { openBlock: async () => {} }, native: { activeEditor: () => ({ app, drawingUid: "newdraw01" }) }, cache: {}, cold: {},
    toaster: { show: (m) => toasts.push(m) }, spotlight() {}, getSettings: () => ({}), doc: { querySelectorAll: () => [] }, mindmap, api,
  });
  return { actions, creates, layouts, toasts };
}

test("buildMindMap on a page root puts the drawing last on the page and reports the node count and layout", async () => {
  const t = actionsFor({ info: { string: "Project notes", page: true, visible: 4, total: 4 } });
  const out = await t.actions.buildMindMap({ rootUid: "pageuid01", layout: "both" });
  assert.deepEqual(out, { ok: true, drawingUid: "newdraw01", rootUid: "pageuid01", nodes: 4, total: 4, hidden: 0, layout: "both" });
  assert.deepEqual(t.creates, [{ location: { "parent-uid": "pageuid01", order: "last" }, block: { uid: "newdraw01", string: "{{[[excalidraw]]}}" } }]);
  assert.deepEqual(t.layouts, ["both"]);
});

test("buildMindMap on a block puts the drawing next to it, or under place.parentUid; the default layout is not applied", async () => {
  let t = actionsFor();
  let out = await t.actions.buildMindMap({ rootUid: "abcdefghi" });
  assert.deepEqual([out.ok, out.layout, out.nodes], [true, "right", 3]);
  assert.deepEqual(t.creates[0].location, { "parent-uid": "parent001", order: 4 });
  assert.deepEqual(t.layouts, []);
  t = actionsFor();
  out = await t.actions.buildMindMap({ rootUid: "abcdefghi", parentUid: "elsewhere1" });
  assert.equal(out.ok, true);
  assert.deepEqual(t.creates[0].location, { "parent-uid": "elsewhere1", order: "last" });
});

test("buildMindMap refuses cleanly with a code and a recover line: missing, excluded and oversized roots", async () => {
  let t = actionsFor({ info: null });
  let out = await t.actions.buildMindMap({ rootUid: "abcdefghi" });
  assert.deepEqual([out.ok, out.code], [false, "NOT_FOUND"]);
  t = actionsFor({ info: { string: "{{[[excalidraw]]}}", page: false, visible: 1, total: 1 } });
  out = await t.actions.buildMindMap({ rootUid: "abcdefghi" });
  assert.deepEqual([out.ok, out.code], [false, "BAD_INPUT"]);
  assert.ok(out.recover);
  t = actionsFor({ info: { string: "Big", page: false, visible: 500, total: 812 } });
  out = await t.actions.buildMindMap({ rootUid: "abcdefghi" });
  assert.deepEqual([out.ok, out.code], [false, "TOO_LARGE"]);
  assert.match(out.recover, /sub-block/);
  assert.equal(t.creates.length, 0);
  assert.equal(t.toasts.length, 0, "the tool path never toasts; only the command does");
});

function toolSetup({ mindMap, open = false } = {}) {
  const calls = [];
  const host = {
    pageUidByTitle: (t) => (t === "Project notes" ? "pageuid01" : t === "Elsewhere" ? "pageuid02" : null),
    blockInfo: (u) => (u === "known0001" ? { pageTitle: "x" } : null),
    pageTitleOf: () => null,
  };
  const scenes = { activeApp: () => (open ? {} : null), activeUid: () => (open ? "draw00001" : null), measure: () => 10 };
  const fake = mindMap ?? (async (args) => { calls.push(args); return { ok: true, drawingUid: "newdraw01", rootUid: args.rootUid, nodes: 5, layout: args.layout ?? "right" }; });
  const tools = Object.fromEntries(createAgentTools({ host, publicApi: { apiVersion: 10 }, api: {}, scenes, guard: {}, native: {}, mindMap: fake, version: "9.9.9", extraToolCount: 2 }).map((tool) => [tool.name, tool]));
  return { tools, calls };
}

test("px_mindmap: a page title becomes its page uid as the root; blockUid and pageUid pass straight through", async () => {
  const t = toolSetup();
  const page = await t.tools.px_mindmap.execute({ page: "Project notes", layout: "radial" });
  assert.deepEqual([page.ok, page.drawingUid, page.rootUid, page.nodes, page.layout], [true, "newdraw01", "pageuid01", 5, "radial"]);
  assert.deepEqual(t.calls[0], { rootUid: "pageuid01", layout: "radial" });
  await t.tools.px_mindmap.execute({ blockUid: "blk000001" });
  await t.tools.px_mindmap.execute({ pageUid: "pageuid09", place: { page: "Elsewhere" } });
  await t.tools.px_mindmap.execute({ blockUid: "blk000001", place: { parentUid: "known0001" } });
  assert.deepEqual(t.calls.slice(1), [{ rootUid: "blk000001" }, { rootUid: "pageuid09", parentUid: "pageuid02" }, { rootUid: "blk000001", parentUid: "known0001" }]);
});

test("px_mindmap: bad input, missing page, an open drawing and a refused root answer with codes", async () => {
  const t = toolSetup();
  assert.equal((await t.tools.px_mindmap.execute({})).code, "BAD_INPUT");
  assert.equal((await t.tools.px_mindmap.execute({ blockUid: "a", page: "b" })).code, "BAD_INPUT");
  assert.equal((await t.tools.px_mindmap.execute({ blockUid: "blk000001", layout: "spiral" })).code, "BAD_INPUT");
  assert.equal((await t.tools.px_mindmap.execute({ page: "Nope" })).code, "NOT_FOUND");
  assert.equal((await t.tools.px_mindmap.execute({ blockUid: "blk000001", place: { page: "Nope" } })).code, "NOT_FOUND");
  assert.equal(t.calls.length, 0);
  const busy = toolSetup({ open: true });
  assert.equal((await busy.tools.px_mindmap.execute({ blockUid: "blk000001" })).code, "BUSY");
  const big = toolSetup({ mindMap: async () => ({ ok: false, code: "TOO_LARGE", error: "Collapse some branches first (812 blocks)", recover: "Pick a sub-block." }) });
  const out = await big.tools.px_mindmap.execute({ page: "Project notes" });
  assert.deepEqual([out.ok, out.code, out.recover], [false, "TOO_LARGE", "Pick a sub-block."]);
  const none = createAgentTools({ host: {}, publicApi: {}, api: {}, scenes: {}, guard: {}, native: {} }).find((x) => x.name === "px_mindmap");
  assert.equal((await none.execute({ blockUid: "blk000001" })).code, "UNAVAILABLE");
});

test("page-root mind map: editing or folding the root never writes to the page uid", async () => {
  const { createMmWriter } = await import("../src/host/mmwrites.js");
  const writes = [];
  const api = {
    graph: { name: "g" },
    data: {
      pull: (pattern, [, uid]) => (uid === "pg" ? { ":block/uid": "pg", ":node/title": "Recipe" } : null),
      block: { update: async (a) => { writes.push(a); } },
    },
  };
  const w = createMmWriter({ api, withLockFn: async (n, fn) => ({ acquired: true, value: await fn() }), raf: () => {} });
  assert.deepEqual(await w.updateString("pg", "pg", "New title", "Recipe"), { ok: false, reason: "page" });
  assert.deepEqual(await w.updateString("pg", "pg", "x", ""), { ok: false, reason: "page" });
  assert.deepEqual(await w.setOpen("pg", "pg", false), { ok: false, reason: "page" });
  assert.deepEqual(writes, []);
});
