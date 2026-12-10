import test from "node:test";
import assert from "node:assert/strict";
import {
  BORDERS, applyNodeStyle, branchMemberIds, foldChanges, groupedBranchOf, isUnboxed, nodeView, setBoxed, subtreeUids, toggleBranchGroup,
  treeStubs, zoomCycleNext,
} from "../src/model/mm-edit.js";
import { convexHull, hullOutline } from "../src/model/mm-hull.js";
import { mmOf } from "../src/model/mmsync.js";

const n = (uid, children = [], open) => ({ uid, text: uid, open, children });
const tree = n("r", [n("a", [n("a1", [n("a11")]), n("a2")]), n("b", [n("b1")]), n("c")]);

test("fold: level 1 closes every branch below the root's children, level 0 opens all", () => {
  const f1 = foldChanges(tree, 1);
  assert.deepEqual(f1.map((c) => c.uid).sort(), ["a", "a1", "b"]);
  assert.ok(f1.every((c) => c.open === false));
  const f2 = foldChanges(tree, 2).map((c) => c.uid).sort();
  assert.deepEqual(f2, ["a1"]);
  assert.deepEqual(foldChanges(tree, 0), []);
  const closed = n("r", [n("a", [n("a1")], false)], false);
  assert.deepEqual(foldChanges(closed, 0).map((c) => c.uid).sort(), ["a", "r"]);
  assert.deepEqual(foldChanges(null, 1), []);
  assert.deepEqual(foldChanges(tree, 9), []);
});

test("zoom cycle: fit, then the node at 100%, then the view that was there before", () => {
  const view = { zoom: 0.5, scrollX: 10, scrollY: 20 };
  const a = zoomCycleNext(null, view);
  assert.equal(a.action, "fit");
  const b = zoomCycleNext(a.state, { zoom: 0.2 });
  assert.equal(b.action, "node");
  const c = zoomCycleNext(b.state, { zoom: 1 });
  assert.equal(c.action, "restore");
  assert.deepEqual(c.view, view);
  assert.equal(zoomCycleNext(c.state, view).action, "fit");
  assert.deepEqual(nodeView({ x: 100, y: 50, width: 40, height: 20 }, 800, 600), { zoom: 1, scrollX: 280, scrollY: 240 });
});

test("subtreeUids lists the node and everything under it", () => {
  assert.deepEqual(subtreeUids(tree.children[0]).sort(), ["a", "a1", "a11", "a2"]);
  assert.deepEqual(subtreeUids(null), []);
});

const box = (uid, extra = {}) => ({ id: `pmm-R-${uid}`, type: "rectangle", x: 0, y: 0, width: 10, height: 10, backgroundColor: "#ffec99", strokeColor: "#1e1e1e", strokeWidth: 2, version: 1, customData: { plexus: { mm: { map: "R", uid } } }, ...extra });
const txt = (uid) => ({ id: `pmm-R-${uid}-t`, type: "text", x: 0, y: 0, width: 5, height: 5, strokeColor: "#1e1e1e", version: 1, customData: { plexus: { mm: { map: "R", uid } } } });

test("node style: text colour and border reach the listed nodes only, and clear again", () => {
  const els = [box("a"), txt("a"), box("b"), txt("b")];
  const out = applyNodeStyle(els, "R", ["a"], { textColor: "#AA0000", border: "thick" });
  assert.equal(out[0].strokeWidth, 4);
  assert.equal(mmOf(out[0]).textColor, "#aa0000");
  assert.equal(mmOf(out[0]).border, "thick");
  assert.equal(out[1].strokeColor, "#aa0000");
  assert.equal(out[2], els[2]);
  assert.equal(out[3], els[3]);
  const back = applyNodeStyle(out, "R", ["a"], { textColor: "", border: "default" });
  assert.equal(back[0].strokeWidth, 2);
  assert.equal(mmOf(back[0]).textColor, undefined);
  assert.equal(mmOf(back[0]).border, undefined);
  assert.equal(back[1].strokeColor, "#1e1e1e");
  assert.equal(applyNodeStyle(els, "R", ["a"], { textColor: "red", border: "wavy" }), els);
  assert.equal(applyNodeStyle(els, "R", ["a"], {}), els);
  assert.ok(Object.keys(BORDERS).includes("none"));
});

test("box and unbox: fill and stroke go and come back", () => {
  const els = [box("a")];
  const un = setBoxed(els, "R", "a", false);
  assert.equal(un[0].backgroundColor, "transparent");
  assert.equal(un[0].strokeColor, "transparent");
  assert.equal(isUnboxed(un[0]), true);
  assert.equal(setBoxed(un, "R", "a", false)[0], un[0]);
  const re = setBoxed(un, "R", "a", true);
  assert.equal(re[0].backgroundColor, "#ffec99");
  assert.equal(re[0].strokeColor, "#1e1e1e");
  assert.equal(isUnboxed(re[0]), false);
  assert.equal(setBoxed(els, "R", "a", true)[0], els[0]);
});

test("branch group: members are the node, its text and everything below; toggling groups then ungroups", () => {
  const node = n("a", [n("a1"), n("a2", [n("a21")])]);
  const ids = branchMemberIds("R", node);
  assert.ok(ids.includes("pmm-R-a") && ids.includes("pmm-R-a-t") && ids.includes("pmm-R-a21-e") && ids.includes("pmm-R-a2-e-t"));
  assert.ok(!ids.includes("pmm-R-a-e"), "the branch's own edge stays out");
  const els = [box("a"), txt("a"), box("a1"), box("other"), { ...box("gone"), isDeleted: true }];
  const g = toggleBranchGroup(els, "R", node);
  assert.equal(g.grouped, true);
  assert.equal(g.count, 3);
  assert.deepEqual(g.elements[0].groupIds, ["pmm-R-a-g"]);
  assert.equal(g.elements[3], els[3]);
  const sel = groupedBranchOf(g.elements, ["pmm-R-a", "pmm-R-a-t"]);
  assert.deepEqual(sel, { root: "R", uid: "a" });
  assert.equal(groupedBranchOf(els, ["pmm-R-a"]), null);
  const u = toggleBranchGroup(g.elements, "R", node);
  assert.equal(u.grouped, false);
  assert.deepEqual(u.elements[0].groupIds, []);
  assert.deepEqual(toggleBranchGroup(els, "R", n("zzz")), { elements: els, grouped: false, count: 0 });
  assert.equal(toggleBranchGroup([box("x")], "R", n("a", [])).count, 0);
});

test("branch group: ids stay ordered deepest node first, whichever branch is grouped first", () => {
  const b = n("b", [n("b1")]);
  const a = n("a", [b]);
  const els = [box("b"), txt("b"), box("b1")];
  const aThenB = toggleBranchGroup(toggleBranchGroup(els, "R", a).elements, "R", b).elements;
  assert.deepEqual(aThenB[0].groupIds, ["pmm-R-b-g", "pmm-R-a-g"]);
  const bThenA = toggleBranchGroup(toggleBranchGroup(els, "R", b).elements, "R", a).elements;
  assert.deepEqual(bThenA[0].groupIds, ["pmm-R-b-g", "pmm-R-a-g"]);
});

test("branch group: a user group stays inside, and ungrouping the middle of three removes only its id", () => {
  const c = n("c");
  const b = n("b", [c]);
  const a = n("a", [b]);
  const els = [{ ...box("c"), groupIds: ["user1"] }, box("b")];
  let cur = toggleBranchGroup(els, "R", a).elements;
  cur = toggleBranchGroup(cur, "R", c).elements;
  cur = toggleBranchGroup(cur, "R", b).elements;
  assert.deepEqual(cur[0].groupIds, ["user1", "pmm-R-c-g", "pmm-R-b-g", "pmm-R-a-g"]);
  const un = toggleBranchGroup(cur, "R", b).elements;
  assert.deepEqual(un[0].groupIds, ["user1", "pmm-R-c-g", "pmm-R-a-g"]);
});

test("connect as tree: the first shape along the growth axis is the parent, stubs reach each child, overlaps are counted", () => {
  const shapes = [
    { id: "p", x: 0, y: 40, width: 100, height: 40 },
    { id: "k1", x: 200, y: 0, width: 80, height: 40 },
    { id: "k2", x: 200, y: 100, width: 80, height: 40 },
    { id: "bad", x: 50, y: 200, width: 40, height: 40 },
  ];
  const r = treeStubs(shapes, "right");
  assert.equal(r.parentId, "p");
  assert.equal(r.skipped, 1);
  assert.equal(r.lines.length, 2);
  for (const l of r.lines) {
    assert.equal(l.x, 100);
    assert.equal(l.y, 60);
    assert.deepEqual(l.points[0], [0, 0]);
  }
  const k1 = r.lines.find((l) => l.childId === "k1");
  assert.deepEqual(k1.points.at(-1), [100, -40]);
  const d = treeStubs([{ id: "p", x: 0, y: 0, width: 60, height: 30 }, { id: "c", x: 100, y: 100, width: 60, height: 30 }], "down");
  assert.deepEqual([d.lines[0].x, d.lines[0].y], [30, 30]);
  assert.deepEqual(d.lines[0].points.at(-1), [100, 70]);
  assert.equal(treeStubs([shapes[0]], "right"), null);
  assert.equal(treeStubs(null, "down"), null);
  assert.deepEqual(treeStubs([{ id: "a", x: 0, y: 0, width: 50, height: 50 }, { id: "b", x: 10, y: 10, width: 5, height: 5 }], "right").lines, []);
});

test("hull: convex hull drops inner points and outline closes with padded corners", () => {
  const h = convexHull([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [5, 0]]);
  assert.equal(h.length, 4);
  assert.deepEqual(convexHull([[1, 1], [1, 1]]), [[1, 1]]);
  const o = hullOutline([{ x: 0, y: 0, width: 100, height: 40 }, { x: 200, y: 60, width: 80, height: 40 }], 10);
  assert.deepEqual(o.points[0], [0, 0]);
  assert.deepEqual(o.points.at(-1), [0, 0]);
  assert.ok(o.points.length >= 7);
  assert.ok(o.x <= -10 && o.y <= -10);
  assert.ok(o.width >= 280 + 20 - 1);
  assert.equal(hullOutline([], 10), null);
  assert.equal(hullOutline([{ x: NaN, y: 0, width: 1, height: 1 }]), null);
  const one = hullOutline([{ x: 0, y: 0, width: 10, height: 10 }]);
  assert.equal(one.points.length, 5);
});
