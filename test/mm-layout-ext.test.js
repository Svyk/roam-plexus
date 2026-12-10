import test from "node:test";
import { budget } from "./helpers-bench.js";
import assert from "node:assert/strict";
import { anyOverlap, layoutTree } from "../src/model/mindmap.js";
import { setBoxed } from "../src/model/mm-edit.js";
import {
  applyOps, edgeId, hullId, isEmptyOps, makeSizer, mmOf, nodeId, patchMarker, reconcile,
} from "../src/model/mmsync.js";

const measure = (s, fs) => s.length * fs * 0.5;
const sizes = makeSizer(measure);

function mk(spec) {
  const [uid, kids = [], open = true, string] = spec;
  return { uid, string: string ?? `text ${uid}`, open, children: kids.map(mk) };
}
const run = (elements, tree, extra = {}) => reconcile({ elements, tree, sizes, layout: "right", ...extra });
const build = (tree, elements = [], extra = {}) => applyOps(elements, run(elements, tree, extra));
const live = (els) => els.filter((e) => !e.isDeleted);
const get = (els, id) => els.find((e) => e.id === id);
const withRoot = (els, uid, patch) => els.map((e) => (e.id === nodeId(uid, uid) ? patchMarker(e, patch) : e));

function bigTree(n, fan, labelOf = (i) => `n${i}`) {
  let count = 0;
  const make = (depth) => {
    const node = { uid: `u${count}`, string: labelOf(count), open: true, children: [] };
    count += 1;
    return node;
  };
  const root = make(0);
  const queue = [root];
  for (let head = 0; head < queue.length && count < n; head++) {
    for (let k = 0; k < fan && count < n; k++) {
      const c = make(1);
      queue[head].children.push(c);
      queue.push(c);
    }
  }
  return root;
}
const sizeMapOf = (tree, w = 90, h = 36) => {
  const out = {};
  const stack = [tree];
  while (stack.length) { const t = stack.pop(); out[t.uid] = { width: w, height: h }; stack.push(...t.children); }
  return out;
};
const rectsOf = (pos, sz) => Object.entries(pos).map(([uid, p]) => ({ x: p.x, y: p.y, width: sz[uid].width, height: sz[uid].height }));

const T = () => mk(["R", [["a", [["a1"], ["a2", [["a21"]]]]], ["b", [["b1"], ["b2"]]], ["c"]]]);

test("every growth mode lays a 300-node tree out without overlap, long labels wrapped", () => {
  const tree = bigTree(300, 4);
  const sz = sizeMapOf(tree);
  for (const layout of ["right", "down", "left", "up", "radial", "both", "updown", "org"]) {
    const pos = layoutTree({ tree, sizes: sz, layout });
    assert.equal(Object.keys(pos).length, 300, layout);
    assert.equal(anyOverlap(rectsOf(pos, sz)), false, layout);
  }
});

test("a wide star in radial does not overlap either", () => {
  const tree = { uid: "r", string: "r", open: true, children: Array.from({ length: 60 }, (_, i) => ({ uid: `k${i}`, string: "k", open: true, children: [{ uid: `g${i}`, string: "g", open: true, children: [] }] })) };
  const sz = sizeMapOf(tree, 120, 40);
  const pos = layoutTree({ tree, sizes: sz, layout: "radial" });
  assert.equal(anyOverlap(rectsOf(pos, sz)), false);
});

test("up and down puts the first half of the branches above the root and the rest below", () => {
  const tree = mk(["r", [["a"], ["b"], ["c"], ["d"]]]);
  const sz = sizeMapOf(tree);
  const pos = layoutTree({ tree, sizes: sz, layout: "updown" });
  const above = ["a", "b", "c", "d"].filter((u) => pos[u].y < pos.r.y);
  const below = ["a", "b", "c", "d"].filter((u) => pos[u].y > pos.r.y);
  assert.ok(above.length >= 1 && below.length >= 1);
  assert.equal(above.length + below.length, 4);
});

test("layout speed: 2,000 nodes in every growth mode, best of three under 50 ms", () => {
  const tree = bigTree(2000, 5);
  const sz = sizeMapOf(tree);
  for (const layout of ["right", "down", "left", "up", "radial", "both", "updown", "org"]) {
    layoutTree({ tree, sizes: sz, layout });
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      layoutTree({ tree, sizes: sz, layout });
      best = Math.min(best, performance.now() - t0);
    }
    console.log(`[bench] layoutTree ${layout} 2000 nodes: ${best.toFixed(2)} ms`);
    assert.ok(best < budget(50), `${layout} ${best}`);
  }
});

test("spacing: gaps and padding move the boxes, and the default marker is the old layout", () => {
  const tree = T();
  const base = build(tree);
  const wide = build(tree, withRoot(base, "R", {}), {});
  assert.ok(isEmptyOps(run(wide, tree)));
  const tight = withRoot(base, "R", { spacing: { level: 30, sib: 4 } });
  const moved = applyOps(tight, run(tight, tree));
  const gapBase = get(base, nodeId("R", "a")).x - get(base, nodeId("R", "R")).x;
  const gapTight = get(moved, nodeId("R", "a")).x - get(moved, nodeId("R", "R")).x;
  assert.ok(gapTight < gapBase, `${gapTight} < ${gapBase}`);
  assert.ok(isEmptyOps(run(moved, tree)), "settled after one pass");
  const padded = withRoot(base, "R", { spacing: { pad: 30 } });
  const grown = applyOps(padded, run(padded, tree));
  assert.ok(get(grown, nodeId("R", "c")).height > get(base, nodeId("R", "c")).height);
});

test("curve: curved and elbow make bent four-point edges, back to straight restores two points", () => {
  const tree = T();
  const base = build(tree);
  for (const curve of ["curved", "elbow"]) {
    const marked = withRoot(base, "R", { spacing: { curve } });
    const out = applyOps(marked, run(marked, tree));
    const bent = live(out).filter((e) => e.type === "arrow" && e.points.length === 4);
    assert.ok(bent.length >= 3, curve);
    assert.ok(isEmptyOps(run(out, tree)), `${curve} settles`);
    const back = withRoot(out, "R", { spacing: undefined });
    const straight = applyOps(back, run(back, tree));
    assert.ok(live(straight).filter((e) => e.type === "arrow").every((e) => e.points.length === 2), `${curve} back`);
  }
});

test("custom palette colours the first level and removing it brings the built-in ones back", () => {
  const tree = T();
  const base = build(tree);
  const marked = withRoot(base, "R", { palette: "custom:#111111,#222222" });
  const out = applyOps(marked, run(marked, tree));
  assert.equal(get(out, nodeId("R", "a")).backgroundColor, "#111111");
  assert.equal(get(out, nodeId("R", "b")).backgroundColor, "#222222");
  const back = withRoot(out, "R", { palette: undefined });
  const restored = applyOps(back, run(back, tree));
  assert.equal(get(restored, nodeId("R", "a")).backgroundColor, get(base, nodeId("R", "a")).backgroundColor);
});

test("node text colour and unboxed nodes show in the plan, and settle", () => {
  const tree = T();
  let els = build(tree);
  els = setBoxed(els, "R", "a", false).map((e) => (e.id === nodeId("R", "a") ? patchMarker(e, { textColor: "#aa0000" }) : e));
  els = applyOps(els, run(els, tree));
  const text = live(els).find((e) => e.type === "text" && e.containerId === nodeId("R", "a"));
  assert.equal(text.strokeColor, "#aa0000");
  assert.equal(get(els, nodeId("R", "a")).backgroundColor, "transparent");
  assert.ok(isEmptyOps(run(els, tree)));
});

test("subtree outline: drawn behind the map, tagged, follows the subtree, removed with its marker, stable when nothing changed", () => {
  const tree = T();
  const base = build(tree);
  const marked = withRoot(base, "R", { hulls: ["a"] });
  const ops = run(marked, tree);
  assert.equal(ops.addBehind.length, 1);
  const out = applyOps(marked, ops);
  const hull = get(out, hullId("R", "a"));
  assert.equal(hull.type, "line");
  assert.equal(hull.polygon, true);
  assert.equal(hull.opacity, 25);
  assert.equal(mmOf(hull).hull, "a");
  assert.ok(out.indexOf(hull) < out.findIndex((e) => e.id.startsWith("pmm-R-") && e.id !== hull.id), "behind the map's first element");
  assert.ok(isEmptyOps(run(out, tree)), "idempotent");
  // The outline covers the branch's boxes.
  const a21 = get(out, nodeId("R", "a21"));
  assert.ok(hull.x <= get(out, nodeId("R", "a")).x);
  assert.ok(hull.y <= a21.y);
  // Growing the branch resizes it.
  const bigger = mk(["R", [["a", [["a1"], ["a2", [["a21"]]], ["a3", [["a31"], ["a32"], ["a33"]]]]], ["b", [["b1"], ["b2"]]], ["c"]]]);
  const grown = applyOps(out, run(out, bigger));
  assert.ok(get(grown, hullId("R", "a")).height > hull.height);
  // Removing the marker removes the outline.
  const gone = withRoot(grown, "R", { hulls: undefined });
  const cleared = applyOps(gone, run(gone, bigger));
  assert.equal(get(cleared, hullId("R", "a")).isDeleted, true);
  // A branch that no longer exists loses its outline.
  const lost = applyOps(grown, run(grown, mk(["R", [["b", [["b1"]]]]])));
  assert.equal(get(lost, hullId("R", "a")).isDeleted, true);
});

test("outline colour follows the branch colour at low opacity", () => {
  const tree = T();
  const marked = withRoot(build(tree), "R", { hulls: ["b"] });
  const out = applyOps(marked, run(marked, tree));
  const hull = get(out, hullId("R", "b"));
  assert.equal(hull.backgroundColor, get(out, nodeId("R", "b")).backgroundColor);
  assert.ok(hull.opacity <= 40);
  assert.ok(get(out, edgeId("R", "b")));
});
