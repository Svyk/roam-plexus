import assert from "node:assert/strict";
import test from "node:test";

import { MAP_BUDGET, anyOverlap, budgetFolds, countHidden, foldUids, isFolded, layoutTree, nodeSize, plainText, treeFromPull, visibleNodes } from "../src/model/mindmap.js";

const measure = (s, fs) => s.length * fs * 0.55;

function blk(uid, kids = []) {
  return { ":block/uid": uid, ":block/string": `Block ${uid} with some words`, ":block/children": kids.map((k, i) => ({ ...k, ":block/order": i })) };
}

// 5 top-level branches, 5 levels deep, about 170 blocks.
function bigPage() {
  let n = 0;
  const make = (depth) => {
    n += 1;
    const uid = `b${String(n).padStart(5, "0")}`;
    if (depth >= 5) return blk(uid);
    return blk(uid, Array.from({ length: 2 }, () => make(depth + 1)));
  };
  const kids = Array.from({ length: 5 }, () => make(1));
  return { ":block/uid": "pageuid01", ":node/title": "Big page", ":block/children": kids.map((k, i) => ({ ...k, ":block/order": i })) };
}

function fixtureSizes(tree) {
  const sizes = {};
  for (const v of visibleNodes(tree)) {
    const fs = v.depth === 0 ? 24 : v.depth === 1 ? 20 : 16;
    const label = isFolded(v.node) ? `${plainText(v.node.string)} (+${countHidden(v.node)})` : plainText(v.node.string);
    sizes[v.node.uid] = nodeSize(label, fs, measure);
  }
  return sizes;
}

function noOverlaps(tree, layout) {
  const sizes = fixtureSizes(tree);
  const pos = layoutTree({ tree, sizes, layout });
  const rects = visibleNodes(tree).map((v) => ({ ...pos[v.node.uid], width: sizes[v.node.uid].width, height: sizes[v.node.uid].height }));
  return !anyOverlap(rects);
}

test("a 155-node, 5-level page opens within the budget with every top-level branch visible", () => {
  const full = treeFromPull(bigPage());
  assert.ok(visibleNodes(full).length > 150);
  const tree = foldUids(full, budgetFolds(full));
  const vis = visibleNodes(tree);
  assert.ok(vis.length <= MAP_BUDGET, `visible ${vis.length}`);
  assert.ok(vis.length >= MAP_BUDGET - 1, "the budget is spent");
  assert.equal(vis.filter((v) => v.depth === 1).length, 5);
  const perBranch = new Map();
  for (const v of vis) if (v.depth === 2) perBranch.set(v.branch, (perBranch.get(v.branch) || 0) + 1);
  assert.equal(perBranch.size, 5, "depth 2 is spread across the branches, not eaten by the first");
  const hidden = visibleNodes(full).length - vis.length;
  assert.ok(hidden > 100);
  const foldedCounts = vis.filter((v) => isFolded(v.node)).map((v) => countHidden(v.node));
  assert.ok(foldedCounts.length > 0 && foldedCounts.every((c) => c > 0));
  assert.equal(foldedCounts.reduce((a, b) => a + b, 0), hidden, "every hidden node is counted in a folded node");
});

test("the budgeted map has no overlapping boxes in any layout", () => {
  const full = treeFromPull(bigPage());
  const tree = foldUids(full, budgetFolds(full));
  for (const layout of ["right", "left", "down", "up", "org", "both", "updown", "radial"]) assert.ok(noOverlaps(tree, layout), layout);
});

test("60 top-level blocks all show, all folded when they have children", () => {
  const kids = Array.from({ length: 60 }, (_, i) => blk(`t${String(i).padStart(7, "0")}`, [blk(`c${String(i).padStart(7, "0")}`), blk(`d${String(i).padStart(7, "0")}`)]));
  const full = treeFromPull({ ":block/uid": "pageuid02", ":node/title": "Wide", ":block/children": kids.map((k, i) => ({ ...k, ":block/order": i })) });
  const vis = visibleNodes(foldUids(full, budgetFolds(full)));
  assert.equal(vis.length, 61);
  assert.equal(vis.filter((v) => v.depth === 1).length, 60);
  assert.ok(vis.filter((v) => v.depth === 1).every((v) => isFolded(v.node) && countHidden(v.node) === 2));
});

test("a small page, an explicit budget and stored folds are left alone", () => {
  const small = treeFromPull({ ":block/uid": "pageuid03", ":node/title": "Small", ":block/children": [blk("a0000000a", [blk("a0000000b")]), blk("c0000000c")] });
  assert.equal(budgetFolds(small).size, 0);
  assert.equal(foldUids(small, budgetFolds(small)), small);
  const pull = bigPage();
  pull[":block/children"][0][":block/open"] = false;
  const full = treeFromPull(pull);
  const folds = budgetFolds(full);
  assert.ok(!folds.has(full.children[0].uid), "a stored fold is not in the budget set");
  const tree = foldUids(full, folds);
  assert.equal(tree.children[0].open, false);
  assert.ok(visibleNodes(tree).length <= MAP_BUDGET);
  const whole = treeFromPull(bigPage());
  const seen = visibleNodes(foldUids(whole, budgetFolds(whole, 100))).length;
  assert.equal(seen, 100);
});

test("buildMindMap opens a big outline on both sides of the root when no layout is asked for", async () => {
  const { createActions } = await import("../src/actions.js");
  const run = async (total, layout) => {
    const layouts = [];
    const fits = [];
    const mindmap = { NODE_CAP: 500, fitMap: (o) => { fits.push(o); return true; }, selectedNode: () => false, startRoot: () => null, outlineInfo: () => ({ string: "Big page", page: true, visible: total, total }), showOutline: async () => true, setLayout: (a, l) => { layouts.push(l); return true; } };
    const api = { data: { pull: () => ({}), block: { create: async () => {} } }, util: { generateUID: () => "newdraw01" } };
    const app = {};
    const actions = createActions({ host: { openBlock: async () => {} }, native: { activeEditor: () => ({ app, drawingUid: "newdraw01" }) }, cache: {}, cold: {}, toaster: { show() {} }, spotlight() {}, getSettings: () => ({}), doc: { querySelectorAll: () => [] }, mindmap, api });
    const out = await actions.buildMindMap({ rootUid: "pageuid01", ...(layout ? { layout } : {}) });
    return { out, layouts, fits };
  };
  const big = await run(172);
  assert.equal(big.fits.length, 1, "the view is fitted again to the both-sides layout");
  assert.equal(big.out.layout, "both");
  assert.deepEqual(big.layouts, ["both"]);
  const small = await run(20);
  assert.equal(small.out.layout, "right");
  assert.deepEqual(small.layouts, []);
  assert.equal(small.fits.length, 0);
  const asked = await run(172, "down");
  assert.equal(asked.out.layout, "down");
});
