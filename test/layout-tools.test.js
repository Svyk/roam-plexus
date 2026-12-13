import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { elementBounds } from "../src/model/scene.js";
import {
  buildGraph, layoutNodes, layoutOptions, parseGap, planLayout, resolveOverlaps, routeConnection,
} from "../src/model/layout-tools.js";

const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const arrow = (id, a, b, extra = {}) => ({
  ...baseElement(id, "arrow", 0, 0, 10, 0), points: [[0, 0], [10, 0]], startArrowhead: null, endArrowhead: "arrow", elbowed: false,
  startBinding: { elementId: a, focus: 0, gap: 4 }, endBinding: { elementId: b, focus: 0, gap: 4 }, ...extra,
});
const text = (id, container, x, y) => ({ ...baseElement(id, "text", x, y, 40, 20), containerId: container, text: id });

const boxOf = (el) => { const [x1, y1, x2, y2] = elementBounds(el); return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }; };
const overlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-6;
const apply = (elements, changes) => elements.map((el) => changes.get(el.id) ?? el);
const byId = (elements) => new Map(elements.map((el) => [el.id, el]));
function assertNoOverlap(boxes) {
  for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) assert.ok(!overlap(boxes[i], boxes[j]), `boxes ${i} and ${j} overlap`);
}
const finiteAll = (els) => els.every((el) => [el.x, el.y, el.width, el.height].every(Number.isFinite) && (el.points ?? []).every((p) => p.every(Number.isFinite)));
const randomCrowd = (n, m, seed = 7) => {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const els = [];
  for (let i = 0; i < n; i += 1) els.push(rect(`n${i}`, Math.floor(rnd() * 3000), Math.floor(rnd() * 3000), 60 + Math.floor(rnd() * 80), 30 + Math.floor(rnd() * 50)));
  const pairs = new Set();
  while (pairs.size < m) {
    const a = Math.floor(rnd() * n);
    const b = Math.floor(rnd() * n);
    if (a !== b) pairs.add(`${a}>${b}`);
  }
  for (const key of pairs) { const [a, b] = key.split(">"); els.push(arrow(`e${a}_${b}`, `n${a}`, `n${b}`)); }
  return els;
};

test("options clamp gaps, validate choices and parseGap rejects non-numbers", () => {
  assert.deepEqual(layoutOptions({}), { kind: "layered", direction: "right", layerGap: 80, nodeGap: 40, route: true, routing: "keep", align: "center", compact: false });
  assert.equal(layoutOptions({ kind: "nope", direction: "sideways" }).kind, "layered");
  assert.equal(layoutOptions({ layerGap: -5, nodeGap: 99999 }).layerGap, 0);
  assert.equal(layoutOptions({ layerGap: -5, nodeGap: 99999 }).nodeGap, 2000);
  assert.equal(layoutOptions({ route: false }).route, false);
  assert.equal(parseGap("abc"), null);
  assert.equal(parseGap(""), null);
  assert.equal(parseGap("12"), 12);
});

test("chain lays out left to right with equal layers and the same row", () => {
  const els = [rect("a", 300, 500), rect("b", 0, 0), rect("c", 900, 100), arrow("ab", "a", "b"), arrow("bc", "b", "c")];
  const before = JSON.stringify(els);
  const plan = planLayout(els, ["a", "b", "c"]);
  assert.equal(plan.ok, true);
  assert.equal(JSON.stringify(els), before);
  const out = byId(apply(els, plan.changes));
  assert.ok(out.get("a").x < out.get("b").x && out.get("b").x < out.get("c").x);
  assert.equal(out.get("b").x - out.get("a").x, 180);
  assert.equal(out.get("a").y, out.get("b").y);
  assert.equal(out.get("b").y, out.get("c").y);
});

test("directions: down, left and up run along the arrows", () => {
  const els = [rect("a", 0, 0), rect("b", 0, 0), arrow("ab", "a", "b")];
  const at = (direction) => { const p = planLayout(els, ["a", "b"], { direction }); const o = byId(apply(els, p.changes)); return [o.get("a"), o.get("b")]; };
  const [da, db] = at("down");
  assert.ok(db.y > da.y && Math.abs(da.x - db.x) < 1e-6);
  const [la, lb] = at("left");
  assert.ok(lb.x < la.x);
  const [ua, ub] = at("up");
  assert.ok(ub.y < ua.y);
});

test("the layout stays centred on the old centre of the selection", () => {
  const els = [rect("a", 0, 0, 100, 100), rect("b", 1000, 400, 100, 100), arrow("ab", "a", "b")];
  const plan = planLayout(els, ["a", "b"]);
  const out = apply(els, plan.changes).filter((e) => e.type === "rectangle").map(boxOf);
  const cx = (Math.min(...out.map((b) => b.x)) + Math.max(...out.map((b) => b.x + b.w))) / 2;
  const cy = (Math.min(...out.map((b) => b.y)) + Math.max(...out.map((b) => b.y + b.h))) / 2;
  assert.ok(Math.abs(cx - 550) < 1e-6);
  assert.ok(Math.abs(cy - 250) < 1e-6);
});

test("tree: parent sits centred over its children and subtrees do not overlap", () => {
  const ids = ["r", "a", "b", "c", "a1", "a2", "a3", "a4"];
  const els = ids.map((id, i) => rect(id, i * 30, (i * 53) % 200));
  const edges = [["r", "a"], ["r", "b"], ["r", "c"], ["a", "a1"], ["a", "a2"], ["a", "a3"], ["a", "a4"]];
  const all = [...els, ...edges.map(([p, q]) => arrow(`${p}_${q}`, p, q))];
  const plan = planLayout(all, ids, { kind: "tree" });
  const out = byId(apply(all, plan.changes));
  const mid = (id) => out.get(id).y + out.get(id).height / 2;
  assert.ok(Math.abs(mid("a") - (mid("a1") + mid("a4")) / 2) < 1e-6);
  assert.ok(mid("r") > mid("a") && mid("r") < mid("c"));
  assert.ok(out.get("r").x < out.get("a").x);
  assertNoOverlap(els.map((e) => boxOf(out.get(e.id))));
});

test("tree: the last selected root wins when several have no incoming arrow", () => {
  const els = [rect("p", 0, 0), rect("q", 0, 200), rect("x", 300, 100), arrow("px", "p", "x"), arrow("qx", "q", "x")];
  const plan = planLayout(els, ["p", "q", "x"], { kind: "tree" }, { rootId: "q" });
  const out = byId(apply(els, plan.changes));
  assert.ok(out.get("q").x < out.get("x").x);
  assert.ok(out.get("x").x < out.get("p").x || out.get("p").x !== out.get("q").x);
});

test("diamond: two middle nodes share a layer and the ends sit centred", () => {
  const els = [rect("a", 0, 0), rect("b", 0, 0), rect("c", 0, 0), rect("d", 0, 0), arrow("ab", "a", "b"), arrow("ac", "a", "c"), arrow("bd", "b", "d"), arrow("cd", "c", "d")];
  const plan = planLayout(els, ["a", "b", "c", "d"]);
  const o = byId(apply(els, plan.changes));
  assert.equal(o.get("b").x, o.get("c").x);
  assert.notEqual(o.get("b").y, o.get("c").y);
  assert.ok(o.get("a").x < o.get("b").x && o.get("b").x < o.get("d").x);
  const m = (id) => o.get(id).y + 30;
  assert.ok(Math.abs(m("a") - (m("b") + m("c")) / 2) < 1e-6);
  assert.ok(Math.abs(m("d") - (m("b") + m("c")) / 2) < 1e-6);
});

test("a cycle still lays out in finite, non-overlapping ranks", () => {
  const els = [rect("a", 0, 0), rect("b", 0, 0), rect("c", 0, 0), arrow("ab", "a", "b"), arrow("bc", "b", "c"), arrow("ca", "c", "a")];
  const plan = planLayout(els, ["a", "b", "c"]);
  assert.equal(plan.ok, true);
  const out = apply(els, plan.changes);
  assert.ok(finiteAll(out));
  assertNoOverlap(["a", "b", "c"].map((id) => boxOf(byId(out).get(id))));
  const o = byId(out);
  assert.ok(o.get("a").x < o.get("b").x && o.get("b").x < o.get("c").x);
});

test("a two-node loop and a self loop do not hang", () => {
  const els = [rect("a", 0, 0), rect("b", 50, 0), arrow("ab", "a", "b"), arrow("ba", "b", "a"), arrow("aa", "a", "a")];
  const plan = planLayout(els, ["a", "b"]);
  assert.equal(plan.ok, true);
  assert.ok(finiteAll(apply(els, plan.changes)));
});

test("crossings are removed when the barycentre order can", () => {
  const els = [rect("a1", 0, 0), rect("a2", 0, 100), rect("b1", 300, 0), rect("b2", 300, 100), arrow("x", "a1", "b2"), arrow("y", "a2", "b1")];
  const plan = planLayout(els, ["a1", "a2", "b1", "b2"]);
  const o = byId(apply(els, plan.changes));
  const ordered = (p, q) => o.get(p).y < o.get(q).y;
  assert.equal(ordered("a1", "a2"), ordered("b2", "b1"));
});

test("two disconnected parts are laid out one after another without overlap", () => {
  const els = [rect("a", 0, 0), rect("b", 0, 0), rect("c", 0, 0), rect("d", 0, 0), arrow("ab", "a", "b"), arrow("cd", "c", "d")];
  const plan = planLayout(els, ["a", "b", "c", "d"]);
  const o = byId(apply(els, plan.changes));
  assert.equal(o.get("a").y, o.get("b").y);
  assert.equal(o.get("c").y, o.get("d").y);
  assert.ok(o.get("c").y >= o.get("a").y + 60);
  assertNoOverlap(["a", "b", "c", "d"].map((id) => boxOf(o.get(id))));
});

test("many unconnected shapes form a grid instead of one long column", () => {
  const els = Array.from({ length: 9 }, (_, i) => rect(`n${i}`, i * 5, 0));
  const plan = planLayout(els, els.map((e) => e.id));
  const out = apply(els, plan.changes);
  assert.ok(new Set(out.map((e) => e.x)).size === 3);
  assertNoOverlap(out.map(boxOf));
});

test("a group moves as one node with its members together", () => {
  const els = [
    rect("g1", 0, 0, 50, 50, { groupIds: ["G"] }), rect("g2", 60, 0, 50, 50, { groupIds: ["G"] }),
    rect("b", 500, 500), arrow("e", "g1", "b"),
  ];
  const plan = planLayout(els, ["g1", "g2", "b"]);
  assert.equal(plan.nodes, 2);
  const o = byId(apply(els, plan.changes));
  assert.equal(o.get("g2").x - o.get("g1").x, 60);
  assert.equal(o.get("g2").y, o.get("g1").y);
  assert.ok(o.get("b").x > o.get("g2").x);
});

test("a shape moves with its bound text", () => {
  const els = [rect("a", 0, 0, 100, 60, { boundElements: [{ id: "ta", type: "text" }] }), text("ta", "a", 30, 20), rect("b", 900, 900), arrow("ab", "a", "b")];
  const plan = planLayout(els, ["a", "b"]);
  const o = byId(apply(els, plan.changes));
  assert.equal(o.get("ta").x - o.get("a").x, 30);
  assert.equal(o.get("ta").y - o.get("a").y, 20);
});

test("nodes of very different sizes never overlap in any layout", () => {
  const sizes = [[400, 300], [20, 20], [150, 40], [60, 500], [30, 30], [260, 90], [10, 10], [330, 330]];
  const els = sizes.map(([w, h], i) => rect(`n${i}`, i * 7, i * 3, w, h));
  const links = [[0, 1], [0, 2], [0, 3], [1, 4], [2, 5], [3, 6], [3, 7], [5, 7]];
  const all = [...els, ...links.map(([a, b]) => arrow(`e${a}${b}`, `n${a}`, `n${b}`))];
  for (const kind of ["layered", "tree", "radial", "grid"]) {
    for (const direction of ["right", "down", "left", "up"]) {
      const plan = planLayout(all, els.map((e) => e.id), { kind, direction });
      const out = apply(all, plan.changes);
      assert.ok(finiteAll(out), `${kind} ${direction} finite`);
      assertNoOverlap(els.map((e) => boxOf(byId(out).get(e.id))));
    }
  }
});

test("rotated nodes lay out by their bounding boxes", () => {
  const els = [rect("a", 0, 0, 200, 40, { angle: Math.PI / 2 }), rect("b", 5, 5, 200, 40, { angle: Math.PI / 4 }), rect("c", 9, 9, 100, 100), arrow("ab", "a", "b"), arrow("bc", "b", "c"), arrow("ac", "a", "c")];
  const before = byId(els);
  const plan = planLayout(els, ["a", "b", "c"]);
  const out = byId(apply(els, plan.changes));
  assertNoOverlap(["a", "b", "c"].map((id) => boxOf(out.get(id))));
  assert.equal(out.get("a").angle, before.get("a").angle);
  assert.equal(out.get("b").angle, before.get("b").angle);
  assert.equal(out.get("a").width, 200);
});

test("locked nodes stay put and the others lay out around them", () => {
  const els = [
    rect("a", 0, 0), rect("b", 200, 20, 100, 60, { locked: true }), rect("c", 40, 40), rect("d", 1000, 800),
    arrow("ab", "a", "b"), arrow("bc", "b", "c"), arrow("cd", "c", "d"),
  ];
  const plan = planLayout(els, ["a", "b", "c", "d"]);
  assert.equal(plan.ok, true);
  assert.equal(plan.changes.has("b"), false);
  const o = byId(apply(els, plan.changes));
  assert.equal(o.get("b").x, 200);
  assert.equal(o.get("b").y, 20);
  assertNoOverlap(["a", "b", "c", "d"].map((id) => boxOf(o.get(id))));
});

test("all locked, a single node and nothing give a reason and no changes", () => {
  const locked = [rect("a", 0, 0, 10, 10, { locked: true }), rect("b", 50, 0, 10, 10, { locked: true })];
  assert.equal(planLayout(locked, ["a", "b"]).reason, "locked");
  assert.equal(planLayout([rect("a", 0, 0)], ["a"]).reason, "one");
  assert.equal(planLayout([rect("a", 0, 0)], []).reason, "empty");
  assert.equal(planLayout([], []).reason, "empty");
  assert.equal(planLayout([text("t", null, 0, 0), arrow("x", "n", "m")], ["t", "x"]).reason, "empty");
});

test("free text and unbound arrows are left alone", () => {
  const free = { ...baseElement("t", "text", 5, 5, 30, 20), containerId: null, text: "hi" };
  const loose = { ...arrow("x", "a", "b"), startBinding: null, endBinding: null };
  const els = [rect("a", 0, 0), rect("b", 0, 0), free, loose, arrow("ab", "a", "b")];
  const plan = planLayout(els, ["a", "b", "t", "x"]);
  assert.equal(plan.changes.has("t"), false);
  assert.equal(plan.changes.has("x"), false);
});

test("route arrows: straight arrows get two points between the moved shapes", () => {
  const els = [rect("a", 0, 0), rect("b", 900, 700), arrow("ab", "a", "b", { points: [[0, 0], [20, 30], [40, 10]] })];
  const plan = planLayout(els, ["a", "b"]);
  const o = byId(apply(els, plan.changes));
  const arr = o.get("ab");
  assert.equal(arr.points.length, 2);
  assert.deepEqual(arr.points[0], [0, 0]);
  assert.ok(Math.abs(arr.x - (o.get("a").x + 100 + 4)) < 1e-6);
  assert.ok(arr.version > 1);
  assert.equal(plan.rerouted, 1);
});

test("route arrows off leaves the arrows to the bound-arrow follow", () => {
  const els = [rect("a", 0, 0), rect("b", 900, 700), arrow("ab", "a", "b")];
  const plan = planLayout(els, ["a", "b"], { route: false });
  assert.equal(plan.changes.has("ab"), false);
  assert.equal(plan.rerouted, 0);
});

test("route arrows: an elbow arrow keeps its elbow and the label follows", () => {
  const els = [
    rect("a", 0, 0), rect("b", 900, 700),
    arrow("ab", "a", "b", { elbowed: true, points: [[0, 0], [10, 0], [10, 10]], boundElements: [{ id: "lab", type: "text" }] }),
    text("lab", "ab", 0, 0),
  ];
  const plan = planLayout(els, ["a", "b"]);
  const o = byId(apply(els, plan.changes));
  assert.equal(o.get("ab").elbowed, true);
  assert.ok(o.get("ab").points.length >= 2);
  const pts = o.get("ab").points;
  for (let i = 1; i < pts.length; i += 1) assert.ok(pts[i][0] === pts[i - 1][0] || pts[i][1] === pts[i - 1][1]);
  assert.ok(o.get("lab").version > 1);
});

test("curved arrows are not rerouted", () => {
  const els = [rect("a", 0, 0), rect("b", 900, 700), arrow("ab", "a", "b", { roundness: { type: 2 }, points: [[0, 0], [5, 5], [10, 0]] })];
  const plan = planLayout(els, ["a", "b"]);
  assert.equal(plan.changes.has("ab"), false);
});

test("routeConnection: guards zero distance, missing shapes and unbound arrows", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 0, 0);
  assert.equal(routeConnection(arrow("x", "a", "b"), a, b), null);
  assert.equal(routeConnection(arrow("x", "a", "b"), null, b), null);
  assert.equal(routeConnection({ ...arrow("x", "a", "b"), startBinding: null }, a, rect("c", 300, 0)), null);
  const patch = routeConnection(arrow("x", "a", "b"), a, rect("c", 300, 0));
  assert.ok([patch.x, patch.y, patch.width, patch.height].every(Number.isFinite));
});

test("frames: nodes stay inside their frame and the frame grows when needed", () => {
  const frame = { ...baseElement("f", "frame", 0, 0, 300, 200), name: "F" };
  const kids = ["a", "b", "c"].map((id, i) => rect(id, 20 + i * 5, 20 + i * 5, 80, 40, { frameId: "f" }));
  const els = [frame, ...kids, arrow("ab", "a", "b"), arrow("bc", "b", "c")];
  const plan = planLayout(els, ["a", "b", "c"], { layerGap: 200 });
  const o = byId(apply(els, plan.changes));
  const f = o.get("f");
  assert.ok(f.version > 1);
  for (const id of ["a", "b", "c"]) {
    const k = o.get(id);
    assert.ok(k.x >= f.x && k.y >= f.y && k.x + k.width <= f.x + f.width && k.y + k.height <= f.y + f.height);
  }
  assert.ok(f.width > 300);
});

test("frames: a locked frame leaves its nodes alone", () => {
  const frame = { ...baseElement("f", "frame", 0, 0, 300, 200), locked: true };
  const els = [frame, rect("a", 10, 10, 80, 40, { frameId: "f" }), rect("b", 150, 100, 80, 40, { frameId: "f" }), arrow("ab", "a", "b")];
  const plan = planLayout(els, ["a", "b"]);
  assert.equal(plan.moved, 0);
});

test("the same input gives the same output", () => {
  const els = randomCrowd(60, 90);
  const ids = els.filter((e) => e.type === "rectangle").map((e) => e.id);
  const sig = () => JSON.stringify([...planLayout(els, ids).changes].map(([id, el]) => [id, el.x, el.y]));
  assert.equal(sig(), sig());
});

test("layoutNodes: empty, single and bad input are finite", () => {
  assert.deepEqual(layoutNodes([]), []);
  const one = layoutNodes([{ x: 5, y: 6, w: 10, h: 10 }]);
  assert.equal(one.length, 1);
  assert.ok(Number.isFinite(one[0].x) && Number.isFinite(one[0].y));
  const odd = layoutNodes([{ x: NaN, y: undefined, w: 0, h: -4 }, { x: 1, y: 1, w: 50, h: 50 }], [[0, 1], [0, 1], [1, 5], [0, 0], ["a", 1]]);
  assert.ok(odd.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test("radial puts the root in the middle and every shape on a ring around it", () => {
  const els = ["r", "a", "b", "c", "d"].map((id) => rect(id, 0, 0, 80, 40));
  const links = [["r", "a"], ["r", "b"], ["r", "c"], ["r", "d"]];
  const all = [...els, ...links.map(([p, q]) => arrow(`${p}${q}`, p, q))];
  const plan = planLayout(all, ["r", "a", "b", "c", "d"], { kind: "radial" });
  const o = byId(apply(all, plan.changes));
  const mid = (id) => [o.get(id).x + 40, o.get(id).y + 20];
  const [rx, ry] = mid("r");
  const radii = ["a", "b", "c", "d"].map((id) => Math.hypot(mid(id)[0] - rx, mid(id)[1] - ry));
  assert.ok(Math.max(...radii) - Math.min(...radii) < 1e-6);
  assert.ok(radii[0] > 80);
  assertNoOverlap(els.map((e) => boxOf(o.get(e.id))));
});

test("grid by connection keeps connected shapes next to each other in reading order", () => {
  const els = ["a", "b", "c", "d"].map((id, i) => rect(id, i * 9, 0));
  const all = [...els, arrow("ad", "a", "d"), arrow("dc", "d", "c")];
  const plan = planLayout(all, ["a", "b", "c", "d"], { kind: "grid" });
  const o = byId(apply(all, plan.changes));
  const rows = [...new Set(["a", "d", "c", "b"].map((id) => o.get(id).y))];
  assert.equal(o.get("a").y, o.get("d").y);
  assert.ok(o.get("c").y > o.get("a").y);
  assert.ok(rows.length >= 2);
});

test("resolveOverlaps pushes the movable box and never the fixed one", () => {
  const boxes = [{ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 10, w: 100, h: 100 }];
  resolveOverlaps(boxes, [true, false], 0);
  assert.equal(boxes[0].x, 0);
  assert.ok(!overlap(boxes[0], boxes[1]));
});

test("buildGraph counts nodes, unique edges and skips arrows inside a group", () => {
  const els = [
    rect("a", 0, 0, 50, 50, { groupIds: ["G"] }), rect("b", 60, 0, 50, 50, { groupIds: ["G"] }), rect("c", 300, 0),
    arrow("in", "a", "b", { groupIds: ["G"] }), arrow("x1", "a", "c"), arrow("x2", "b", "c"),
  ];
  const g = buildGraph(els, ["a", "b", "c", "in"]);
  assert.equal(g.nodes.length, 2);
  assert.equal(g.edges.length, 1);
  assert.equal(g.arrows.length, 2);
});

test("speed: 500 nodes and 800 edges lay out in under 100 ms (best of 3), 2000 nodes finish", () => {
  const els = randomCrowd(500, 800);
  const ids = els.filter((e) => e.type === "rectangle").map((e) => e.id);
  const times = [];
  planLayout(els, ids);
  for (let i = 0; i < 3; i += 1) {
    const t = performance.now();
    const plan = planLayout(els, ids);
    times.push(performance.now() - t);
    assert.equal(plan.ok, true);
  }
  assert.ok(Math.min(...times) < budget(100), `best ${Math.min(...times).toFixed(1)} ms`);
  const big = randomCrowd(2000, 3000, 11);
  const bigIds = big.filter((e) => e.type === "rectangle").map((e) => e.id);
  const t = performance.now();
  const plan = planLayout(big, bigIds);
  assert.equal(plan.ok, true);
  assert.ok(performance.now() - t < budget(3000));
  assert.ok(finiteAll(apply(big, plan.changes)));
  const chain = [];
  for (let i = 0; i < 2000; i += 1) chain.push(rect(`c${i}`, i, 0));
  for (let i = 1; i < 2000; i += 1) chain.push(arrow(`l${i}`, `c${i - 1}`, `c${i}`));
  for (const kind of ["layered", "tree", "radial"]) {
    const start = performance.now();
    assert.equal(planLayout(chain, chain.slice(0, 2000).map((e) => e.id), { kind }).ok, true);
    assert.ok(performance.now() - start < budget(5000), kind);
  }
});
