import assert from "node:assert/strict";
import test from "node:test";

import {
  BUBBLE_KINDS, bodyRing, bodySize, bubbleElements, buildBubble, currentParams, pickStyle, rayExit, reaimBubble, tailFromSide, tipTowards, wrapText,
} from "../src/model/callout-tools.js";
import { ringBounds, ringSelfIntersects, signedArea } from "../src/model/polygon-tools.js";

const base = (kind) => ({ kind, x: 0, y: 0, w: 200, h: 100, seed: 7, tip: null });
const finiteRing = (ring) => ring.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
let counter = 0;
const newId = () => `id${++counter}`;

test("every body kind is a finite simple outline with one winding", () => {
  for (const kind of BUBBLE_KINDS) {
    const ring = bodyRing(kind, 0, 0, 200, 100, 7);
    assert.ok(ring.length >= 4, kind);
    assert.ok(finiteRing(ring), kind);
    assert.ok(signedArea(ring) > 0 || signedArea(ring) < 0, kind);
    assert.ok(!ringSelfIntersects(ring), `${kind} crosses itself`);
    const b = ringBounds(ring);
    assert.ok(b.minX >= -1 && b.maxX <= 201 && b.minY >= -1 && b.maxY <= 101, `${kind} stays in its box`);
  }
});

test("a bubble with a tail is one closed outline that reaches the tip", () => {
  for (const kind of ["rounded", "oval", "cloud", "shout"]) {
    const tip = [60, 190];
    const built = buildBubble({ ...base(kind), tip });
    assert.ok(finiteRing(built.outline), kind);
    assert.ok(signedArea(built.outline) > 0, `${kind} winds the positive way`);
    assert.ok(!ringSelfIntersects(built.outline), `${kind} outline crosses itself`);
    assert.ok(built.tail, kind);
    assert.ok(built.outline.some((p) => Math.hypot(p[0] - tip[0], p[1] - tip[1]) < 1e-6), `${kind} has the tip`);
    assert.equal(built.dots.length, 0);
  }
});

test("a tip inside the body draws no tail, and without a tip the body is the outline", () => {
  const inside = buildBubble({ ...base("oval"), tip: [100, 50] });
  assert.equal(inside.tail, null);
  const none = buildBubble(base("rounded"));
  assert.equal(none.tail, null);
  assert.ok(signedArea(none.outline) > 0);
});

test("a thought bubble keeps the body outline and adds shrinking dots toward the tip", () => {
  const built = buildBubble({ ...base("thought"), tip: [20, 220] });
  assert.equal(built.dots.length, 3);
  assert.ok(built.dots[0].rx > built.dots[1].rx && built.dots[1].rx > built.dots[2].rx);
  assert.ok(built.dots.every((d) => Number.isFinite(d.cx) && Number.isFinite(d.cy) && d.rx > 0));
  assert.ok(ringBounds(built.outline).maxY <= 101);
  const tiny = buildBubble({ ...base("thought"), tip: [100, 104] });
  assert.equal(tiny.dots.length, 0);
});

test("a tail can leave on every side", () => {
  for (const side of ["bottom-left", "bottom", "bottom-right", "left", "right", "top-left", "top", "top-right"]) {
    const params = base("oval");
    const tip = tailFromSide(params, side, 40);
    assert.ok(tip && tip.every(Number.isFinite), side);
    const built = buildBubble({ ...params, tip });
    assert.ok(built.tail, side);
    assert.ok(!ringSelfIntersects(built.outline), side);
  }
  assert.equal(tailFromSide(base("oval"), "none", 40), null);
  assert.equal(tailFromSide(base("oval"), "bottom", 0), null);
});

test("the tip points toward a target and stops short of it", () => {
  const target = { x: 400, y: 0, width: 100, height: 100 };
  const tip = tipTowards(base("oval"), target, 8);
  assert.ok(tip[0] > 100 && tip[0] < 400 - 8 + 1e-6);
  assert.ok(Math.abs(tip[1] - 50) < 1e-6);
  assert.equal(tipTowards(base("oval"), { x: 100, y: 50, width: 0, height: 0 }), null);
});

test("rayExit finds the far side of a ring", () => {
  const ring = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.deepEqual(rayExit(ring, [5, 5], [1, 0]), [10, 5]);
  assert.equal(rayExit(ring, [5, 5], [0, 0]), null);
});

test("text is wrapped and the body fits it", () => {
  assert.deepEqual(wrapText("one two three", 8), ["one two", "three"]);
  assert.deepEqual(wrapText("a\n\nb", 20), ["a", "", "b"]);
  assert.deepEqual(wrapText("", 20), [""]);
  assert.deepEqual(wrapText("supercalifragilistic", 5), ["supercalifragilistic"]);
  const round = bodySize("rounded", 100, 40, 20);
  const oval = bodySize("oval", 100, 40, 20);
  assert.ok(round.w >= 100 && round.h >= 40);
  assert.ok(oval.w > round.w - 40 && oval.h > 40);
  const empty = bodySize("oval", 0, 0, 20);
  assert.ok(empty.w > 0 && empty.h > 0);
});

test("bubbleElements: one closed line with its parameters, grouped text centred in the body", () => {
  const out = bubbleElements({
    params: { ...base("rounded"), side: "bottom-left", length: 40, tip: [40, 150] },
    lines: ["Hi", "there"], textWidth: 50, textHeight: 50, fontSize: 20, textColor: "#ff0000",
    style: pickStyle({ strokeColor: "#00f" }), newId,
  });
  const { line, text, dots } = out;
  assert.equal(line.type, "line");
  assert.deepEqual(line.points[0], [0, 0]);
  assert.deepEqual(line.points[line.points.length - 1], [0, 0]);
  assert.ok(line.points.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
  assert.equal(line.strokeColor, "#00f");
  assert.equal(line.backgroundColor, "#ffffff");
  assert.equal(line.roundness, null);
  const data = line.customData.plexus.bubble;
  assert.equal(data.kind, "rounded");
  assert.deepEqual(data.tip, [40, 150]);
  assert.deepEqual(data.anchor, [line.x, line.y]);
  assert.equal(dots.length, 0);
  assert.equal(text.type, "text");
  assert.equal(text.text, "Hi\nthere");
  assert.equal(text.containerId, null);
  assert.equal(text.x + text.width / 2, 100);
  assert.equal(text.y + text.height / 2, 50);
  assert.equal(text.strokeColor, "#ff0000");
  assert.deepEqual(text.groupIds, line.groupIds);
  assert.equal(line.groupIds.length, 1);
});

test("thought bubble dots are grouped with the line and tagged with its id", () => {
  const out = bubbleElements({
    params: { ...base("thought"), tip: [20, 220] }, lines: ["Hm"], textWidth: 30, textHeight: 25, fontSize: 20, style: pickStyle(null), newId,
  });
  assert.equal(out.dots.length, 3);
  for (const dot of out.dots) {
    assert.equal(dot.type, "ellipse");
    assert.deepEqual(dot.groupIds, out.line.groupIds);
    assert.equal(dot.customData.plexus.bubbleDot, out.line.id);
  }
});

test("reaimBubble rebuilds the outline toward a new tip and replaces the dots; a moved line moves the body", () => {
  const out = bubbleElements({
    params: { ...base("thought"), tip: [20, 220] }, lines: ["Hm"], textWidth: 30, textHeight: 25, fontSize: 20, style: pickStyle(null), newId,
  });
  const moved = { ...out.line, x: out.line.x + 500, y: out.line.y + 10 };
  const params = currentParams(moved);
  assert.ok(Math.abs(params.x - 500) < 1e-9 && Math.abs(params.y - 10) < 1e-9);
  assert.ok(Math.abs(params.tip[0] - 520) < 1e-9 && Math.abs(params.tip[1] - 230) < 1e-9);
  const next = reaimBubble(moved, out.dots, [900, 60], { newId });
  assert.ok(next.line.version > moved.version);
  assert.equal(next.removed.length, 3);
  assert.ok(next.removed.every((d) => d.isDeleted));
  assert.equal(next.added.length, 3);
  assert.deepEqual(next.line.customData.plexus.bubble.tip, [900, 60]);
  assert.equal(next.line.customData.plexus.bubble.side, "aim");
  assert.ok(next.added.every((d) => d.groupIds[0] === out.line.groupIds[0]));
  assert.notEqual(reaimBubble(moved, out.dots, [600, 60 + 1000], { newId }), null);
  assert.equal(reaimBubble({ ...moved, customData: null }, [], [0, 0], { newId }), null);
});

test("aiming at a point inside the body gives no new outline", () => {
  const out = bubbleElements({ params: { ...base("oval"), tip: [40, 150] }, lines: ["x"], textWidth: 10, textHeight: 25, fontSize: 20, style: pickStyle(null), newId });
  assert.equal(reaimBubble(out.line, [], [100, 50], { newId }), null);
});
