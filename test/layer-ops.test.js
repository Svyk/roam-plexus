import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { buildTree } from "../src/model/layer-tools.js";
import { layerTargets, planDelete, planGroup, planMoveToLayer, planOrder, planUngroup, ROOT_KEY, topNodes } from "../src/model/layer-ops.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 50), ...extra });
const nodesOf = (elements, ...keys) => { const t = buildTree(elements); return { tree: t, nodes: keys.map((k) => t.byKey.get(k)) }; };
const ids = (list) => list.filter((e) => !e.isDeleted).map((e) => e.id);
let n = 0;
const newId = () => `g${(n += 1)}`;

test("planGroup groups two shapes with one new group id, keeping the order", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle")];
  const { nodes } = nodesOf(els, "e:a", "e:b");
  const r = planGroup(els, nodes, newId);
  assert.equal(r.moved, 2);
  assert.deepEqual(r.elements.map((e) => e.groupIds), [[r.elements[0].groupIds[0]], [r.elements[0].groupIds[0]], []]);
  assert.ok(r.elements[0].groupIds[0]);
  assert.deepEqual(ids(r.elements), ["a", "b", "c"]);
  assert.deepEqual(r.select.sort(), ["a", "b"]);
  assert.ok(r.elements[0].version > els[0].version);
});

test("planGroup sits the new group inside the parent group of the rows", () => {
  const els = [el("a", "rectangle", { groupIds: ["inner"] }), el("b", "rectangle", { groupIds: ["inner"] }), el("c", "rectangle", { groupIds: ["inner"] })];
  const t = buildTree(els);
  const r = planGroup(els, [t.byKey.get("e:a"), t.byKey.get("e:b")], () => "new");
  assert.deepEqual(r.elements[0].groupIds, ["new", "inner"]);
  assert.deepEqual(r.elements[2].groupIds, ["inner"]);
});

test("planGroup groups a container with its label and refuses one row, frames and mixed levels", () => {
  const els = [el("c", "rectangle", { boundElements: [{ id: "t", type: "text" }] }), el("t", "text", { containerId: "c" }), el("o", "rectangle"), el("f", "frame")];
  const t = buildTree(els);
  const r = planGroup(els, [t.byKey.get("e:c"), t.byKey.get("e:o")], () => "G");
  assert.deepEqual(r.elements.find((e) => e.id === "t").groupIds, ["G"]);
  assert.ok(planGroup(els, [t.byKey.get("e:c")], newId).error);
  assert.ok(planGroup(els, [t.byKey.get("e:c"), t.byKey.get("e:f")], newId).error);
  const framed = [el("f", "frame"), el("x", "rectangle", { frameId: "f" }), el("y", "rectangle")];
  const t2 = buildTree(framed);
  assert.ok(planGroup(framed, [t2.byKey.get("e:x"), t2.byKey.get("e:y")], newId).error);
});

test("planUngroup removes one level and leaves the members alone", () => {
  const els = [el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] }), el("c", "rectangle")];
  const { nodes } = nodesOf(els, "g:g");
  const r = planUngroup(els, nodes);
  assert.deepEqual(r.elements.map((e) => e.groupIds), [[], [], []]);
  assert.deepEqual(ids(r.elements), ["a", "b", "c"]);
  const nested = [el("a", "rectangle", { groupIds: ["in", "out"] }), el("b", "rectangle", { groupIds: ["out"] })];
  const t = buildTree(nested);
  const r2 = planUngroup(nested, [t.byKey.get("g:out")]);
  assert.deepEqual(r2.elements[0].groupIds, ["in"]);
  assert.deepEqual(r2.elements[1].groupIds, []);
  assert.ok(planUngroup(els, nodesOf(els, "e:c").nodes).error);
});

test("planDelete removes rows with their label, a frame with its children, and nothing else", () => {
  const els = [el("c", "rectangle", { boundElements: [{ id: "t", type: "text" }] }), el("t", "text", { containerId: "c" }), el("f", "frame"), el("x", "rectangle", { frameId: "f" }), el("o", "rectangle")];
  const r = planDelete(els, nodesOf(els, "e:c", "e:f").nodes);
  assert.deepEqual(ids(r.elements), ["o"]);
  assert.equal(r.moved, 2);
  assert.deepEqual(r.select, []);
  assert.equal(r.elements.length, els.length);
  assert.ok(planDelete(els, []).error);
});

test("planOrder: forward and backward step one place, front and back go to the end", () => {
  const els = [el("a", "rectangle"), el("b", "rectangle"), el("c", "rectangle"), el("d", "rectangle")];
  const t = buildTree(els);
  const pick = (k) => [t.byKey.get(k)];
  assert.deepEqual(ids(planOrder(els, t, pick("e:b"), "forward").elements), ["a", "c", "b", "d"]);
  assert.deepEqual(ids(planOrder(els, t, pick("e:b"), "backward").elements), ["b", "a", "c", "d"]);
  assert.deepEqual(ids(planOrder(els, t, pick("e:a"), "front").elements), ["b", "c", "d", "a"]);
  assert.deepEqual(ids(planOrder(els, t, pick("e:d"), "back").elements), ["d", "a", "b", "c"]);
  assert.equal(planOrder(els, t, pick("e:d"), "front").moved, 0);
  assert.equal(planOrder(els, t, pick("e:a"), "back").moved, 0);
  assert.ok(planOrder(els, t, [], "front").error);
  assert.ok(planOrder(els, t, pick("e:a"), "sideways").error);
});

test("planOrder moves several rows together and keeps a group whole", () => {
  const els = [el("a", "rectangle"), el("g1", "rectangle", { groupIds: ["g"] }), el("g2", "rectangle", { groupIds: ["g"] }), el("z", "rectangle")];
  const t = buildTree(els);
  const r = planOrder(els, t, [t.byKey.get("e:a"), t.byKey.get("e:z")], "front");
  assert.deepEqual(ids(r.elements).sort(), ["a", "g1", "g2", "z"]);
  assert.equal(r.elements.findIndex((e) => e.id === "g1") < r.elements.findIndex((e) => e.id === "a"), true);
  const grp = planOrder(els, t, [t.byKey.get("g:g")], "front");
  assert.deepEqual(ids(grp.elements).slice(-2).sort(), ["g1", "g2"]);
});

test("planOrder refuses rows at different levels", () => {
  const els = [el("f", "frame"), el("x", "rectangle", { frameId: "f" }), el("y", "rectangle")];
  const t = buildTree(els);
  assert.ok(planOrder(els, t, [t.byKey.get("e:x"), t.byKey.get("e:y")], "front").error);
});

test("layerTargets lists the drawing, frames and named groups, not what a row holds", () => {
  const els = [el("f", "frame", { name: "Plan" }), el("a", "rectangle", { frameId: "f" }), el("b", "rectangle", { groupIds: ["g"], customData: { plexus: { groups: { g: "Cards" } } } }), el("c", "rectangle", { groupIds: ["h"] })];
  const t = buildTree(els);
  const targets = layerTargets(t, [t.byKey.get("e:a")]);
  assert.deepEqual(targets.map((x) => x.key), [ROOT_KEY, "e:f", "g:g"]);
  assert.deepEqual(layerTargets(t, [t.byKey.get("e:f")]).map((x) => x.key), [ROOT_KEY, "g:g"]);
  assert.ok(targets[1].label.includes("Plan"));
});

test("planMoveToLayer into a frame, out to the drawing, and into a named group", () => {
  const els = [el("f", "frame", { name: "Plan" }), el("x", "rectangle"), el("a", "rectangle", { groupIds: ["g"], customData: { plexus: { groups: { g: "Cards" } } } }), el("b", "rectangle", { groupIds: ["g"] })];
  const t = buildTree(els);
  const intoFrame = planMoveToLayer(els, t, [t.byKey.get("e:x")], "e:f");
  assert.equal(intoFrame.elements.find((e) => e.id === "x").frameId, "f");
  const framed = [el("f", "frame"), el("x", "rectangle", { frameId: "f", groupIds: [] })];
  const t2 = buildTree(framed);
  const out = planMoveToLayer(framed, t2, [t2.byKey.get("e:x")], ROOT_KEY);
  assert.equal(out.elements.find((e) => e.id === "x").frameId, null);
  const intoGroup = planMoveToLayer(els, t, [t.byKey.get("e:x")], "g:g");
  const moved = intoGroup.elements.find((e) => e.id === "x");
  assert.deepEqual(moved.groupIds, ["g"]);
  const rebuilt = buildTree(intoGroup.elements);
  assert.equal(rebuilt.byKey.get("g:g").children.length, 3);
});

test("planMoveToLayer into a group inside a frame takes the frame; a label follows its container", () => {
  const els = [
    el("f", "frame"),
    el("a", "rectangle", { frameId: "f", groupIds: ["g"], customData: { plexus: { groups: { g: "Cards" } } } }),
    el("b", "rectangle", { frameId: "f", groupIds: ["g"] }),
    el("c", "rectangle", { boundElements: [{ id: "t", type: "text" }] }), el("t", "text", { containerId: "c" }),
  ];
  const t = buildTree(els);
  const r = planMoveToLayer(els, t, [t.byKey.get("e:c")], "g:g");
  for (const id of ["c", "t"]) {
    const e = r.elements.find((x) => x.id === id);
    assert.equal(e.frameId, "f");
    assert.deepEqual(e.groupIds, ["g"]);
  }
});

test("planMoveToLayer refuses a layer into itself, frames into a layer and a missing target", () => {
  const els = [el("f", "frame"), el("a", "rectangle", { frameId: "f" })];
  const t = buildTree(els);
  assert.ok(planMoveToLayer(els, t, [t.byKey.get("e:f")], "e:f").error);
  assert.ok(planMoveToLayer(els, t, [t.byKey.get("e:f")], "e:a").error);
  assert.ok(planMoveToLayer(els, t, [t.byKey.get("e:a")], "e:gone").error);
  const keep = JSON.stringify(els);
  planMoveToLayer(els, t, [t.byKey.get("e:a")], ROOT_KEY);
  assert.equal(JSON.stringify(els), keep);
});

test("topNodes drops rows whose parent is also listed", () => {
  const els = [el("a", "rectangle", { groupIds: ["g"] }), el("b", "rectangle", { groupIds: ["g"] })];
  const t = buildTree(els);
  assert.deepEqual(topNodes([t.byKey.get("g:g"), t.byKey.get("e:a")]).map((x) => x.key), ["g:g"]);
});
