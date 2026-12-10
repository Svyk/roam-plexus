import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  ROW_H, ancestorKeys, applyChangedTo, buildTree, containerKeys, dropAt, flatten, frameOfSelection, hideElement, hideIds,
  hiddenIds, planMove, planStep, rangeIds, renameChanged, renameTarget, rowName, rowSelected, sceneSignature, scrollToRow,
  showAllChanged, showElement, toggleHidden, toggleIds, toggleLocked, windowRange, zoomPatch,
} from "../src/model/layer-tools.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });
const text = (id, body, extra = {}) => el(id, "text", { text: body, ...extra });
const keys = (rows) => rows.map((r) => r.key);
const ids = (arr) => arr.filter((e) => !e.isDeleted).map((e) => e.id);
const best = (fn, n = 3) => { let b = Infinity; for (let i = 0; i < n; i += 1) { const t = performance.now(); fn(); b = Math.min(b, performance.now() - t); } return b; };

test("names: stored, text, frame name, type words", () => {
  assert.equal(rowName(el("a", "rectangle")), "Rectangle");
  assert.equal(rowName(el("a", "arrow")), "Arrow");
  assert.equal(rowName(el("a", "image")), "Image");
  assert.equal(rowName(el("a", "freedraw")), "Freehand");
  assert.equal(rowName(el("f", "frame", { name: "Intro" })), "Intro");
  assert.equal(rowName(el("f", "frame")), "Frame");
  assert.equal(rowName(text("t", "x".repeat(60))).length, 40);
  assert.equal(rowName(el("r", "rectangle"), text("t", "Hello  world")), "Hello world");
  assert.equal(rowName(el("r", "rectangle", { customData: { plexus: { name: "Header" } } }), text("t", "Hello")), "Header");
  assert.equal(rowName(el("r", "rectangle", { customData: { plexus: { name: "   " } } })), "Rectangle");
});

test("tree: the front of the drawing comes first", () => {
  const tree = buildTree([el("a", "rectangle"), el("b", "ellipse"), el("c", "diamond")]);
  assert.deepEqual(tree.roots.map((n) => n.el.id), ["c", "b", "a"]);
  assert.equal(tree.size, 3);
  assert.equal(tree.byKey.get("e:b").name, "Ellipse");
});

test("tree: deleted elements and bound text do not get rows; a container and its text are one row", () => {
  const els = [el("a", "rectangle", { boundElements: [{ id: "t", type: "text" }] }), text("t", "Label", { containerId: "a" }), el("d", "rectangle", { isDeleted: true })];
  const tree = buildTree(els);
  assert.deepEqual(keys(flatten(tree)), ["e:a"]);
  const node = tree.byKey.get("e:a");
  assert.equal(node.name, "Label");
  assert.deepEqual(node.ids, ["a", "t"]);
  assert.deepEqual(node.selectIds, ["a"]);
  assert.equal(tree.byKey.has("e:t"), false);
});

test("tree: text whose container is gone gets its own row", () => {
  const tree = buildTree([text("t", "Orphan", { containerId: "gone" })]);
  assert.deepEqual(keys(flatten(tree)), ["e:t"]);
});

test("tree: frames own their children; group order follows the topmost member", () => {
  const els = [el("x", "rectangle", { frameId: "F" }), el("y", "ellipse", { frameId: "F" }), el("z", "diamond"), el("F", "frame", { name: "Slide" })];
  const tree = buildTree(els);
  assert.deepEqual(tree.roots.map((n) => n.key), ["e:F", "e:z"]);
  const frame = tree.byKey.get("e:F");
  assert.equal(frame.kind, "frame");
  assert.deepEqual(frame.children.map((n) => n.el.id), ["y", "x"]);
  assert.deepEqual(frame.selectIds, ["F"]);
  assert.deepEqual([...frame.ids].sort(), ["F", "x", "y"]);
  assert.equal(tree.byKey.get("e:x").parent, frame);
  assert.deepEqual(ancestorKeys(tree.byKey.get("e:x")), ["e:F"]);
});

test("tree: a child whose frame is missing sits at the top level", () => {
  const tree = buildTree([el("x", "rectangle", { frameId: "gone" })]);
  assert.equal(tree.roots[0].parent, null);
});

test("tree: nested groups nest, a group is one row with members under it", () => {
  const els = [
    el("a", "rectangle", { groupIds: ["inner", "outer"] }), el("b", "rectangle", { groupIds: ["inner", "outer"] }),
    el("c", "rectangle", { groupIds: ["outer"] }), el("d", "rectangle"),
  ];
  const tree = buildTree(els);
  assert.deepEqual(tree.roots.map((n) => n.key), ["e:d", "g:outer"]);
  const outer = tree.byKey.get("g:outer");
  assert.equal(outer.name, "Group");
  assert.deepEqual(outer.children.map((n) => n.key), ["e:c", "g:inner"]);
  assert.deepEqual([...tree.byKey.get("g:inner").selectIds].sort(), ["a", "b"]);
  assert.deepEqual([...outer.selectIds].sort(), ["a", "b", "c"]);
  assert.equal(tree.byKey.get("e:a").depth, 2);
});

test("tree: groups inside frames stay inside the frame", () => {
  const els = [
    el("a", "rectangle", { groupIds: ["g"], frameId: "F" }), el("b", "rectangle", { groupIds: ["g"], frameId: "F" }), el("F", "frame"),
  ];
  const tree = buildTree(els);
  assert.equal(tree.byKey.get("g:g").parent.key, "e:F");
});

test("tree: a stored group name shows on the group row", () => {
  const els = [
    el("a", "rectangle", { groupIds: ["g"], customData: { plexus: { groups: { g: "Header" } } } }), el("b", "rectangle", { groupIds: ["g"] }),
  ];
  assert.equal(buildTree(els).byKey.get("g:g").name, "Header");
});

test("tree: hidden and locked state, hidden elements do not count as locked", () => {
  const a = hideElement(el("a", "rectangle"));
  const b = el("b", "rectangle", { locked: true });
  const tree = buildTree([a, b]);
  assert.equal(tree.byKey.get("e:a").hidden, true);
  assert.equal(tree.byKey.get("e:a").locked, false);
  assert.equal(tree.byKey.get("e:b").locked, true);
  assert.equal(tree.byKey.get("e:b").hidden, false);
});

test("flatten: collapse hides children, hasChildren and collapsed are reported", () => {
  const els = [el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] }), el("c", "rectangle")];
  const tree = buildTree(els);
  assert.deepEqual(keys(flatten(tree)), ["e:c", "g:g", "e:b", "e:a"]);
  const rows = flatten(tree, new Set(["g:g"]));
  assert.deepEqual(keys(rows), ["e:c", "g:g"]);
  assert.equal(rows[1].collapsed, true);
  assert.equal(rows[1].hasChildren, true);
  assert.deepEqual(flatten(tree)[2].depth, 1);
  assert.deepEqual([...containerKeys(tree)], ["g:g"]);
});

test("flatten: filter matches name, text and type, keeps parents, ignores collapse", () => {
  const els = [
    el("a", "rectangle", { groupIds: ["g"] }), text("b", "Quarterly plan", { groupIds: ["g"] }), el("c", "ellipse"),
  ];
  const tree = buildTree(els);
  assert.deepEqual(keys(flatten(tree, new Set(["g:g"]), "quarterly")), ["g:g", "e:b"]);
  assert.deepEqual(keys(flatten(tree, new Set(), "ellipse")), ["e:c"]);
  assert.deepEqual(keys(flatten(tree, new Set(), "RECT")), ["g:g", "e:a"]);
  assert.deepEqual(keys(flatten(tree, new Set(), "nothing-like-this")), []);
  const withText = buildTree([el("r", "rectangle", { boundElements: [{ id: "t", type: "text" }] }), text("t", "inside words", { containerId: "r" })]);
  assert.deepEqual(keys(flatten(withText, new Set(), "words")), ["e:r"]);
});

test("flatten: a matching group keeps its whole subtree", () => {
  const els = [
    el("a", "rectangle", { groupIds: ["g"], customData: { plexus: { groups: { g: "Header" } } } }), el("b", "ellipse", { groupIds: ["g"] }),
  ];
  const tree = buildTree(els);
  assert.deepEqual(keys(flatten(tree, new Set(), "header")), ["g:g", "e:b", "e:a"]);
});

test("flatten: hide locked and only one frame", () => {
  const els = [el("a", "rectangle", { locked: true }), el("b", "rectangle"), el("x", "rectangle", { frameId: "F" }), el("F", "frame"), el("o", "rectangle")];
  const tree = buildTree(els);
  assert.ok(!keys(flatten(tree, new Set(), { hideLocked: true })).includes("e:a"));
  assert.ok(keys(flatten(tree, new Set(), { hideLocked: true })).includes("e:b"));
  const only = flatten(tree, new Set(), { frameId: "F" });
  assert.deepEqual(keys(only), ["e:F", "e:x"]);
  assert.equal(only[0].depth, 0);
  assert.equal(only[1].depth, 1);
  assert.deepEqual(keys(flatten(tree, new Set(), { frameId: "missing" })), []);
});

test("frame of the selection", () => {
  const tree = buildTree([el("x", "rectangle", { frameId: "F" }), el("F", "frame"), el("o", "rectangle")]);
  assert.equal(frameOfSelection(tree, new Set(["x"])), "F");
  assert.equal(frameOfSelection(tree, new Set(["F"])), "F");
  assert.equal(frameOfSelection(tree, new Set(["o"])), null);
  assert.equal(frameOfSelection(tree, new Set()), null);
});

test("selection maths: range both ways, toggle, row selected", () => {
  const tree = buildTree([el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle"), el("d", "rectangle")]);
  const rows = flatten(tree);
  assert.deepEqual(rangeIds(rows, "e:d", "e:b").sort(), ["b", "c", "d"]);
  assert.deepEqual(rangeIds(rows, "e:b", "e:d").sort(), ["b", "c", "d"]);
  assert.deepEqual(rangeIds(rows, null, "e:c"), ["c"]);
  assert.deepEqual(rangeIds(rows, "e:a", "e:zz"), []);
  const node = tree.byKey.get("e:a");
  assert.deepEqual(toggleIds(["b"], node).sort(), ["a", "b"]);
  assert.deepEqual(toggleIds(["a", "b"], node), ["b"]);
  assert.equal(rowSelected(node, new Set(["a"])), true);
  assert.equal(rowSelected(node, new Set(["b"])), false);
});

test("range over a group selects each member once", () => {
  const tree = buildTree([el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] })]);
  const rows = flatten(tree);
  assert.deepEqual(rangeIds(rows, rows[0].key, rows[rows.length - 1].key).sort(), ["a", "b"]);
});

test("hide and show round trip restores opacity and the earlier lock state", () => {
  const a = el("a", "rectangle", { opacity: 60, locked: false });
  const hidden = hideElement(a);
  assert.equal(hidden.opacity, 0);
  assert.equal(hidden.locked, true);
  assert.deepEqual(hidden.customData.plexus.hidden, { opacity: 60, locked: false });
  assert.ok(hidden.version > a.version);
  assert.equal(a.opacity, 60);
  assert.equal(hideElement(hidden), hidden);
  const back = showElement(hidden);
  assert.equal(back.opacity, 60);
  assert.equal(back.locked, false);
  assert.equal(back.customData, undefined);
  assert.equal(showElement(a), a);
  const locked = showElement(hideElement(el("l", "rectangle", { locked: true })));
  assert.equal(locked.locked, true);
});

test("hide keeps other custom data and other plexus keys", () => {
  const a = el("a", "rectangle", { customData: { other: 1, plexus: { name: "N", embed: "((x))" } } });
  const back = showElement(hideElement(a));
  assert.deepEqual(back.customData, { other: 1, plexus: { name: "N", embed: "((x))" } });
});

test("toggleHidden hides, then shows; showAll restores every hidden element", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle", { opacity: 30 })];
  const first = toggleHidden(els, ["a", "b"]);
  assert.equal(first.showing, false);
  const next = applyChangedTo(els, first.changed);
  assert.deepEqual(hiddenIds(next).sort(), ["a", "b"]);
  assert.equal(toggleHidden(next, ["a", "b"]).showing, true);
  const restored = applyChangedTo(next, showAllChanged(next));
  assert.equal(restored.find((e) => e.id === "b").opacity, 30);
  assert.equal(hiddenIds(restored).length, 0);
  assert.equal(showAllChanged(restored).size, 0);
  assert.equal(hideIds(els, ["a"]).size, 1);
  assert.equal(hideIds(next, ["a"]).size, 0);
  assert.equal(applyChangedTo(els, new Map()), els);
});

test("toggleLocked locks when any is unlocked, unlocks when all locked, skips hidden", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle", { locked: true }), hideElement(el("h", "rectangle"))];
  const lock = toggleLocked(els, ["a", "b", "h"]);
  assert.equal(lock.locking, true);
  assert.deepEqual([...lock.changed.keys()], ["a"]);
  const all = applyChangedTo(els, lock.changed);
  const unlock = toggleLocked(all, ["a", "b", "h"]);
  assert.equal(unlock.locking, false);
  assert.deepEqual([...unlock.changed.keys()].sort(), ["a", "b"]);
});

test("rename: element, group, frame, empty name clears", () => {
  const els = [el("a", "rectangle"), el("g1", "rectangle", { groupIds: ["g"] }), el("g2", "rectangle", { groupIds: ["g"] }), el("F", "frame", { name: "Old" })];
  const tree = buildTree(els);
  const one = renameChanged(els, tree.byKey.get("e:a"), "  Header  ");
  assert.equal(one.get("a").customData.plexus.name, "Header");
  assert.equal(els[0].customData, undefined);
  const named = applyChangedTo(els, one);
  assert.equal(buildTree(named).byKey.get("e:a").name, "Header");
  const cleared = renameChanged(named, buildTree(named).byKey.get("e:a"), "");
  assert.equal(cleared.get("a").customData, undefined);
  const group = renameChanged(els, tree.byKey.get("g:g"), "Cards");
  assert.deepEqual([...group.keys()].sort(), ["g1", "g2"]);
  assert.equal(buildTree(applyChangedTo(els, group)).byKey.get("g:g").name, "Cards");
  const frame = renameChanged(els, tree.byKey.get("e:F"), "New");
  assert.equal(frame.get("F").name, "New");
  assert.equal(renameChanged(els, tree.byKey.get("e:F"), "Old").size, 0);
  assert.equal(renameChanged(els, tree.byKey.get("e:a"), "").size, 0);
});

test("rename target: one element or one whole group, else null", () => {
  const els = [el("a", "rectangle"), el("g1", "rectangle", { groupIds: ["g"] }), el("g2", "rectangle", { groupIds: ["g"] }), el("c", "rectangle", { boundElements: [{ id: "t", type: "text" }] }), text("t", "L", { containerId: "c" })];
  assert.equal(renameTarget(els, ["a"]).key, "e:a");
  assert.equal(renameTarget(els, ["g1", "g2"]).key, "g:g");
  assert.equal(renameTarget(els, ["g1"]).key, "e:g1");
  assert.equal(renameTarget(els, ["a", "g1", "g2"]), null);
  assert.equal(renameTarget(els, ["c", "t"]).key, "e:c");
  assert.equal(renameTarget(els, []), null);
});

// ---- reorder plans

test("move: within the top level, front is the top of the list", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle"), el("d", "rectangle")];
  const tree = buildTree(els);
  const toFront = planMove(els, tree, ["e:a"], "e:d", "before");
  assert.deepEqual(ids(toFront.elements), ["b", "c", "d", "a"]);
  assert.equal(toFront.moved, 1);
  const toBack = planMove(els, tree, ["e:d"], "e:a", "after");
  assert.deepEqual(ids(toBack.elements), ["d", "a", "b", "c"]);
  const middle = planMove(els, tree, ["e:a"], "e:c", "after");
  assert.deepEqual(ids(middle.elements), ["b", "a", "c", "d"]);
  assert.equal(planMove(els, tree, ["e:d"], "e:c", "before").moved, 0);
  assert.equal(planMove(els, tree, ["e:a"], "e:a", "before").moved, 0);
  assert.equal(planMove(els, tree, ["e:a"], "e:nope", "before").moved, 0);
  assert.equal(planMove(els, tree, [], "e:c", "before").moved, 0);
});

test("move: deleted elements keep their slots and the scene is not mutated", () => {
  const els = [el("a", "rectangle"), el("x", "rectangle", { isDeleted: true }), el("b", "rectangle"), el("c", "rectangle")];
  const snapshot = JSON.stringify(els);
  const out = planMove(els, buildTree(els), ["e:a"], "e:c", "before");
  assert.equal(out.elements[1].id, "x");
  assert.deepEqual(ids(out.elements), ["b", "c", "a"]);
  assert.equal(JSON.stringify(els), snapshot);
  assert.equal(out.elements.length, els.length);
});

test("move: reorder inside a frame keeps the frame", () => {
  const els = [el("x", "rectangle", { frameId: "F" }), el("y", "rectangle", { frameId: "F" }), el("z", "rectangle"), el("F", "frame")];
  const out = planMove(els, buildTree(els), ["e:x"], "e:y", "before");
  assert.deepEqual(ids(out.elements), ["y", "x", "z", "F"]);
  assert.equal(out.elements[1].frameId, "F");
  assert.equal(out.elements[1].id, "x");
  assert.ok(out.elements[1].version > els[0].version);
  assert.equal(out.elements[0], els[1]);
});

test("move: a pure reorder bumps the rows that moved and no others", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle"), el("d", "rectangle")];
  const out = planMove(els, buildTree(els), ["e:a"], "e:d", "before").elements;
  const v = (id) => out.find((e) => e.id === id).version;
  assert.ok(v("a") > els[0].version);
  assert.equal(v("b"), els[1].version);
  assert.equal(v("c"), els[2].version);
  assert.equal(v("d"), els[3].version);
  assert.equal(planMove(els, buildTree(els), ["e:d"], "e:c", "before").moved, 0);
});

test("move: dragging one member of a group into a frame takes the whole group and its bound text", () => {
  const els = [
    el("R1", "rectangle", { groupIds: ["g"], boundElements: [{ id: "t", type: "text" }] }), text("t", "L", { containerId: "R1", groupIds: ["g"] }),
    el("R2", "rectangle", { groupIds: ["g"] }), el("z", "rectangle"), el("F", "frame"),
  ];
  const out = planMove(els, buildTree(els), ["e:R1"], "e:F", "inside");
  const by = (id) => out.elements.find((e) => e.id === id);
  assert.equal(by("R1").frameId, "F");
  assert.equal(by("R2").frameId, "F");
  assert.equal(by("t").frameId, "F");
  assert.equal(by("z").frameId, null);
  assert.deepEqual(by("R2").groupIds, ["g"]);
});

test("move: a group already inside the target frame is not widened", () => {
  const els = [el("R1", "rectangle", { groupIds: ["g"], frameId: "F" }), el("R2", "rectangle", { groupIds: ["g"], frameId: "F" }), el("y", "rectangle", { frameId: "F" }), el("F", "frame")];
  const out = planMove(els, buildTree(els), ["e:R1"], "e:y", "before");
  assert.deepEqual(out.elements.filter((e) => !e.isDeleted).map((e) => e.frameId), ["F", "F", "F", null]);
});

test("move: onto a frame row puts the element in that frame", () => {
  const els = [el("x", "rectangle", { frameId: "F" }), el("z", "rectangle"), el("F", "frame")];
  const out = planMove(els, buildTree(els), ["e:z"], "e:F", "inside");
  assert.equal(out.elements.find((e) => e.id === "z").frameId, "F");
  assert.deepEqual(ids(out.elements), ["x", "z", "F"]);
  assert.ok(out.elements.find((e) => e.id === "z").version > els[1].version);
  assert.equal(els[1].frameId, null);
});

test("move: beside a row of a frame joins that frame, beside a top-level row leaves it", () => {
  const els = [el("x", "rectangle", { frameId: "F" }), el("y", "rectangle", { frameId: "F" }), el("z", "rectangle"), el("F", "frame")];
  const tree = buildTree(els);
  const join = planMove(els, tree, ["e:z"], "e:x", "before");
  assert.equal(join.elements.find((e) => e.id === "z").frameId, "F");
  const leave = planMove(els, tree, ["e:x"], "e:z", "before");
  assert.equal(leave.elements.find((e) => e.id === "x").frameId, null);
  assert.equal(leave.moved, 1);
});

test("move: a text bound to a moved container follows and takes the frame", () => {
  const els = [el("c", "rectangle", { boundElements: [{ id: "t", type: "text" }] }), text("t", "L", { containerId: "c" }), el("z", "rectangle"), el("F", "frame")];
  const out = planMove(els, buildTree(els), ["e:c"], "e:F", "inside");
  assert.equal(out.elements.find((e) => e.id === "t").frameId, "F");
  assert.equal(out.elements.find((e) => e.id === "c").frameId, "F");
  assert.deepEqual(ids(out.elements), ["z", "c", "t", "F"]);
});

test("move: a group moves as one", () => {
  const els = [el("a", "rectangle", { groupIds: ["g"] }), el("o1", "rectangle"), el("b", "rectangle", { groupIds: ["g"] }), el("o2", "rectangle")];
  const tree = buildTree(els);
  const out = planMove(els, tree, ["g:g"], "e:o2", "before");
  assert.deepEqual(ids(out.elements), ["o1", "o2", "a", "b"]);
  assert.equal(out.moved, 2);
  const under = planMove(els, tree, ["e:o2"], "g:g", "after");
  assert.deepEqual(ids(under.elements), ["o2", "a", "o1", "b"]);
});

test("move: a drop on a row inside a group is read as beside the whole group", () => {
  const els = [el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] }), el("o", "rectangle")];
  const out = planMove(els, buildTree(els), ["e:o"], "e:a", "after");
  assert.deepEqual(ids(out.elements), ["o", "a", "b"]);
});

test("move: nothing moves into itself", () => {
  const els = [el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] })];
  const tree = buildTree(els);
  assert.equal(planMove(els, tree, ["g:g"], "e:a", "before").moved, 0);
});

test("move: a frame carries its children and never goes into another frame", () => {
  const els = [
    el("x", "rectangle", { frameId: "F1" }), el("F1", "frame"), el("y", "rectangle", { frameId: "F2" }), el("F2", "frame"), el("o", "rectangle"),
  ];
  const tree = buildTree(els);
  const out = planMove(els, tree, ["e:F1"], "e:o", "before");
  assert.deepEqual(ids(out.elements), ["y", "F2", "o", "x", "F1"]);
  assert.equal(out.elements.find((e) => e.id === "x").frameId, "F1");
  assert.equal(planMove(els, tree, ["e:F1"], "e:F2", "inside").moved, 0);
  const beside = planMove(els, tree, ["e:F1"], "e:y", "before");
  assert.equal(beside.elements.find((e) => e.id === "F1").frameId ?? null, null);
});

test("step: moves rows one place over their sibling", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle")];
  const tree = buildTree(els);
  assert.deepEqual(ids(planStep(els, tree, ["e:a"], -1).elements), ["b", "a", "c"]);
  assert.deepEqual(ids(planStep(els, tree, ["e:c"], 1).elements), ["a", "c", "b"]);
  assert.equal(planStep(els, tree, ["e:c"], -1).moved, 0);
  assert.equal(planStep(els, tree, ["e:a"], 1).moved, 0);
  assert.equal(planStep(els, tree, ["nope"], 1).moved, 0);
});

test("step: a group steps over a whole sibling group", () => {
  const els = [el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] }), el("c", "rectangle")];
  const tree = buildTree(els);
  assert.deepEqual(ids(planStep(els, tree, ["e:c"], 1).elements), ["c", "a", "b"]);
  assert.deepEqual(ids(planStep(els, tree, ["g:g"], -1).elements), ["c", "a", "b"]);
});

test("step: several selected rows move together", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle"), el("d", "rectangle")];
  const tree = buildTree(els);
  const out = planStep(els, tree, ["e:b", "e:c"], -1);
  assert.deepEqual(ids(out.elements), ["a", "d", "b", "c"]);
  assert.equal(out.moved, 2);
});

// ---- windowing, scrolling, drop places, view

test("window range: rows in view plus overscan, clamped", () => {
  assert.deepEqual(windowRange({ scrollTop: 0, viewHeight: 280, total: 1000 }), { start: 0, end: 17, top: 0 });
  const mid = windowRange({ scrollTop: 2800, viewHeight: 280, total: 1000 });
  assert.equal(mid.start, 94);
  assert.equal(mid.end, 100 + 11 + 6);
  assert.equal(mid.top, 94 * ROW_H);
  assert.deepEqual(windowRange({ scrollTop: 99999, viewHeight: 280, total: 10 }), { start: 3, end: 10, top: 3 * ROW_H });
  assert.deepEqual(windowRange({ total: 0 }), { start: 0, end: 0, top: 0 });
  assert.deepEqual(windowRange({ scrollTop: -50, viewHeight: -1, total: 3 }), { start: 0, end: 3, top: 0 });
  const r = windowRange({ scrollTop: NaN, viewHeight: NaN, total: 100 });
  assert.ok(Number.isFinite(r.end));
});

test("scroll to row leaves a visible row alone", () => {
  assert.equal(scrollToRow({ index: 5, scrollTop: 0, viewHeight: 280 }), 0);
  assert.equal(scrollToRow({ index: 30, scrollTop: 0, viewHeight: 280 }), 30 * ROW_H + ROW_H - 280);
  assert.equal(scrollToRow({ index: 1, scrollTop: 500, viewHeight: 280 }), ROW_H);
});

test("drop places: edges before and after, middle of a frame row inside", () => {
  const tree = buildTree([el("a", "rectangle"), el("F", "frame")]);
  const rows = flatten(tree);
  assert.deepEqual(rows.map((r) => r.key), ["e:F", "e:a"]);
  assert.equal(dropAt(rows, 3).place, "before");
  assert.equal(dropAt(rows, 14).place, "inside");
  assert.equal(dropAt(rows, 26).place, "after");
  assert.equal(dropAt(rows, 26).line, ROW_H);
  assert.equal(dropAt(rows, ROW_H + 14).place, "after");
  assert.equal(dropAt(rows, ROW_H + 4).place, "before");
  assert.equal(dropAt(rows, 14, { movingKeys: new Set(["e:F"]) }).place, "after");
  assert.equal(dropAt(rows, 9999).key, "e:a");
  assert.equal(dropAt(rows, -5).key, "e:F");
  assert.equal(dropAt([], 5), null);
});

test("zoom patch fits with a margin and never goes above 100 percent", () => {
  const state = { width: 1000, height: 600 };
  const small = zoomPatch(state, [el("a", "rectangle", { x: 100, y: 100, width: 10, height: 10 })]);
  assert.equal(small.zoom.value, 1);
  assert.ok(Math.abs(small.scrollX - (500 - 105)) < 1e-9);
  const big = zoomPatch(state, [el("a", "rectangle", { x: 0, y: 0, width: 4000, height: 2000 })]);
  assert.ok(big.zoom.value < 0.3);
  const line = zoomPatch(state, [el("l", "line", { x: 10, y: 10, width: 100, height: 0, points: [[0, 0], [100, 0]] })]);
  assert.ok(Number.isFinite(line.scrollX));
  assert.equal(zoomPatch(state, []), null);
  assert.equal(zoomPatch({ width: 0, height: 0 }, [el("a", "rectangle")]), null);
});

test("scene signature changes with edits, order and deletion", () => {
  const a = el("a", "rectangle");
  const b = el("b", "rectangle");
  const s = sceneSignature([a, b]);
  assert.notEqual(s, sceneSignature([b, a]));
  assert.notEqual(s, sceneSignature([a]));
  assert.notEqual(s, sceneSignature([{ ...a, version: a.version + 1, versionNonce: 7 }, b]));
  assert.equal(s, sceneSignature([a, b]));
  assert.equal(sceneSignature([]), "0:0");
});

// ---- speed: 5,000 elements

const bigScene = () => {
  const els = [];
  for (let f = 0; f < 20; f += 1) els.push(el(`f${f}`, "frame", { name: `Frame ${f}` }));
  for (let i = 0; i < 4980; i += 1) {
    const extra = {};
    if (i % 5 === 0) extra.frameId = `f${i % 20}`;
    if (i % 7 === 0) extra.groupIds = [`g${i % 90}`];
    els.push(el(`e${i}`, i % 3 === 0 ? "ellipse" : "rectangle", extra));
  }
  return els;
};

test("5,000 elements: tree under 30 ms, flatten under 10 ms, outputs finite and inputs untouched", () => {
  const els = bigScene();
  const snapshot = JSON.stringify(els.slice(0, 50));
  let tree;
  const tBuild = best(() => { tree = buildTree(els); });
  assert.ok(tBuild < budget(30), `build ${tBuild.toFixed(1)} ms`);
  assert.equal(tree.byKey.has("e:e1"), true);
  let rows;
  const tFlat = best(() => { rows = flatten(tree, new Set(), ""); });
  assert.ok(tFlat < budget(10), `flatten ${tFlat.toFixed(1)} ms`);
  assert.ok(rows.length > 4000);
  const tFilter = best(() => flatten(tree, new Set(), "ellipse"));
  assert.ok(tFilter < budget(30), `filter ${tFilter.toFixed(1)} ms`);
  const tSig = best(() => sceneSignature(els));
  assert.ok(tSig < budget(10), `signature ${tSig.toFixed(1)} ms`);
  const tPlan = best(() => planMove(els, tree, ["e:e1"], "e:e4000", "before"));
  assert.ok(tPlan < budget(50), `plan ${tPlan.toFixed(1)} ms`);
  assert.equal(JSON.stringify(els.slice(0, 50)), snapshot);
});
