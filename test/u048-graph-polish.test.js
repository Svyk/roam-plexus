import assert from "node:assert/strict";
import test from "node:test";

import { checkGraphInput, planGraph } from "../src/model/agent-graph.js";
import { checkLayout } from "../src/model/agent-layout.js";

const measure = (t, s) => t.length * s * 0.5;

function mutual(shapeA, shapeB, direction = "down") {
  let n = 0;
  const input = checkGraphInput({
    nodes: [{ id: "a", label: "Top step", shape: shapeA }, { id: "b", label: "Bottom step", shape: shapeB }],
    edges: [{ from: "a", to: "b" }, { from: "b", to: "a" }],
    layout: { kind: "layered", direction },
  });
  const p = planGraph(input, { newId: () => `id${++n}`, measure });
  assert.ok(p.ok, JSON.stringify(p.errors));
  const el = (id) => p.elements.find((x) => x.id === id);
  const arrows = p.edgeIds.map(el);
  const loop = arrows.find((x) => x.points.length === 4);
  assert.ok(loop, "one arrow is routed round the outside");
  const abs = loop.points.map(([x, y]) => [loop.x + x, loop.y + y]);
  return { p, el, loop, start: abs[0], end: abs[abs.length - 1], from: el(loop.startBinding.elementId), to: el(loop.endBinding.elementId) };
}

test("a loop that ends on a diamond lands on its rounded visible tip plus the bound-arrow gap", () => {
  const r = mutual("diamond", "diamond");
  for (const [pt, shape] of [[r.start, r.from], [r.end, r.to]]) {
    assert.equal(shape.type, "diamond");
    const inset = shape.width / 32;
    const cy = shape.y + shape.height / 2;
    const right = Math.abs(pt[0] - (shape.x + shape.width)) < Math.abs(pt[0] - shape.x);
    const want = right ? shape.x + shape.width - inset + 4 : shape.x + inset - 4;
    assert.ok(Math.abs(pt[0] - want) <= 2, `x ${pt[0]} vs ${want}`);
    assert.ok(Math.abs(pt[1] - cy) <= 2, `y ${pt[1]} vs ${cy}`);
  }
});

test("a sideways loop on a diamond uses the top and bottom tips", () => {
  const r = mutual("diamond", "diamond", "right");
  for (const [pt, shape] of [[r.start, r.from], [r.end, r.to]]) {
    const inset = shape.height / 32;
    const cx = shape.x + shape.width / 2;
    const bottom = Math.abs(pt[1] - (shape.y + shape.height)) < Math.abs(pt[1] - shape.y);
    const want = bottom ? shape.y + shape.height - inset + 4 : shape.y + inset - 4;
    assert.ok(Math.abs(pt[1] - want) <= 0.5, `y ${pt[1]} vs ${want}`);
    assert.ok(Math.abs(pt[0] - cx) <= 2, `x ${pt[0]} vs ${cx}`);
  }
});

test("a loop between rectangles still ends on the bounding-box side", () => {
  const r = mutual("box", "box");
  for (const [pt, shape] of [[r.start, r.from], [r.end, r.to]]) {
    const onSide = Math.abs(pt[0] - shape.x) < 0.01 || Math.abs(pt[0] - (shape.x + shape.width)) < 0.01;
    assert.ok(onSide, `x ${pt[0]} is on a side of ${shape.x}..${shape.x + shape.width}`);
  }
});

const rect = (id, x, y) => ({ id, type: "rectangle", x, y, width: 100, height: 60, angle: 0 });
const arrow = (id, x, y, points, extra = {}) => ({ id, type: "arrow", x, y, width: 0, height: 0, angle: 0, points, ...extra });
const bind = (id) => ({ elementId: id, focus: 0, gap: 4 });
const overlaps = (els) => checkLayout(els).findings.filter((f) => f.code === "ARROW_OVERLAP");

test("ARROW_OVERLAP: B to A drawn along A to B is flagged", () => {
  const els = [
    rect("A", 0, 0), rect("B", 0, 200),
    arrow("ab", 50, 64, [[0, 0], [0, 132]], { startBinding: bind("A"), endBinding: bind("B") }),
    arrow("ba", 50, 196, [[0, 0], [0, -132]], { startBinding: bind("B"), endBinding: bind("A") }),
  ];
  const f = overlaps(els);
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].ids, ["ab", "ba"]);
  assert.equal(f[0].message, "Two arrows run along the same path.");
  assert.equal(f[0].fix, "Route one round the outside or bend it.");
  assert.equal(checkLayout(els).counts.ARROW_OVERLAP, 1);
});

test("ARROW_OVERLAP: arrows that share no shape but lie on one line are flagged", () => {
  const els = [
    arrow("p", 0, 0, [[0, 0], [100, 0]]),
    arrow("q", 40, 2, [[0, 0], [100, 0]]),
  ];
  assert.equal(overlaps(els).length, 1);
});

test("ARROW_OVERLAP: a fan-out of three elbow arrows from one node is not flagged", () => {
  const els = [
    rect("S", 100, 0), rect("T1", 0, 200), rect("T2", 100, 200), rect("T3", 200, 200),
    arrow("e1", 150, 64, [[0, 0], [0, 66], [-100, 66], [-100, 132]], { startBinding: bind("S"), endBinding: bind("T1") }),
    arrow("e2", 150, 64, [[0, 0], [0, 132]], { startBinding: bind("S"), endBinding: bind("T2") }),
    arrow("e3", 150, 64, [[0, 0], [0, 66], [100, 66], [100, 132]], { startBinding: bind("S"), endBinding: bind("T3") }),
  ];
  assert.deepEqual(overlaps(els), []);
});

test("ARROW_OVERLAP: crossing arrows are not flagged", () => {
  const els = [
    arrow("x1", 0, 0, [[0, 0], [100, 100]]),
    arrow("x2", 0, 100, [[0, 0], [100, -100]]),
  ];
  assert.deepEqual(overlaps(els), []);
});

test("ARROW_OVERLAP: a scene past 400 arrows is skipped", () => {
  const els = [];
  for (let i = 0; i < 401; i++) els.push(arrow(`l${i}`, 0, 0, [[0, 0], [100, 0]]));
  assert.deepEqual(overlaps(els), []);
});

test("planGraph for A<->B has no ARROW_OVERLAP once the second edge is routed round", () => {
  for (const direction of ["down", "right"]) {
    const r = mutual("box", "diamond", direction);
    assert.deepEqual(overlaps(r.p.elements), [], direction);
  }
});

test("the triage graph plans with zero findings: the loop back goes round the nodes it would cross", () => {
  let n = 0;
  const input = checkGraphInput({
    nodes: [
      { id: "start", label: "Patient arrives" },
      { id: "check", label: "Stable?", shape: "diamond" },
      { id: "treat", label: "Treat", color: "green" },
      { id: "wait", label: "Wait and watch", color: "yellow" },
      { id: "review", label: "Review", shape: "box" },
      { id: "done", label: "Discharge", shape: "ellipse" },
    ],
    edges: [
      { from: "start", to: "check" }, { from: "check", to: "treat", label: "yes" }, { from: "check", to: "wait", label: "no", style: "dashed" },
      { from: "wait", to: "review" }, { from: "treat", to: "done" }, { from: "review", to: "done" }, { from: "review", to: "start", label: "relapse", style: "dotted" },
    ],
  });
  const p = planGraph(input, { newId: () => `id${++n}`, measure });
  assert.ok(p.ok, JSON.stringify(p.errors));
  const report = checkLayout(p.elements);
  assert.deepEqual(report.findings, [], JSON.stringify(report.findings));
  const loop = p.elements.find((x) => x.id === p.edgeIds[6]);
  const xs = loop.points.map(([x]) => loop.x + x);
  const shapes = Object.values(p.ids).map((id) => p.elements.find((x) => x.id === id));
  const right = Math.max(...shapes.map((s) => s.x + s.width));
  const left = Math.min(...shapes.map((s) => s.x));
  assert.ok(Math.max(...xs) >= right + 30 || Math.min(...xs) <= left - 30, "the loop runs outside every node");
});
