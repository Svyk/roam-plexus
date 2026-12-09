import assert from "node:assert/strict";
import test from "node:test";

import { reverseArrow } from "../src/model/arrow-tools.js";
import { absPoints } from "../src/model/elements.js";
import { baseElement } from "../src/model/embeds.js";
import * as arrows from "../src/packs/arrows.js";

const arrow = (id, x, y, points, extra = {}) => {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(id, "arrow", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: "arrow", ...extra };
};

test("a straight arrow flips: first point is [0, 0] again and x, y move to the old end", () => {
  const a = arrow("a", 10, 20, [[0, 0], [50, 30]]);
  const patch = reverseArrow(a);
  assert.equal(patch.x, 60);
  assert.equal(patch.y, 50);
  assert.deepEqual(patch.points, [[0, 0], [-50, -30]]);
  assert.equal(patch.width, 50);
  assert.equal(patch.height, 30);
  assert.deepEqual(absPoints({ ...a, ...patch }), [[60, 50], [10, 20]]);
  assert.equal(patch.startArrowhead, "arrow");
  assert.equal(patch.endArrowhead, null);
});

test("a three-point arrow keeps its shape in reverse order", () => {
  const a = arrow("a", 0, 0, [[0, 0], [40, 10], [80, 0]]);
  const patch = reverseArrow(a);
  assert.deepEqual(absPoints({ ...a, ...patch }), [[80, 0], [40, 10], [0, 0]]);
  assert.deepEqual(patch.points[0], [0, 0]);
  assert.equal(patch.width, 80);
  assert.equal(patch.height, 10);
});

test("bindings and different arrowheads swap sides", () => {
  const start = { elementId: "s", focus: 0.1, gap: 4 };
  const end = { elementId: "e", focus: -0.2, gap: 6 };
  const a = arrow("a", 0, 0, [[0, 0], [10, 10]], { startBinding: start, endBinding: end, startArrowhead: "dot", endArrowhead: "triangle" });
  const patch = reverseArrow(a);
  assert.deepEqual(patch.startBinding, end);
  assert.deepEqual(patch.endBinding, start);
  assert.equal(patch.startArrowhead, "triangle");
  assert.equal(patch.endArrowhead, "dot");
  const free = reverseArrow(arrow("b", 0, 0, [[0, 0], [1, 1]], { endBinding: end }));
  assert.equal(free.startBinding.elementId, "e");
  assert.equal(free.endBinding, null);
});

test("rotation is left alone", () => {
  const a = arrow("a", 0, 0, [[0, 0], [10, 10]], { angle: 1.2 });
  assert.ok(!("angle" in reverseArrow(a)));
});

test("the pack row reverses selected arrows, skips locked ones and keeps the selection", () => {
  const live = [arrow("a", 0, 0, [[0, 0], [10, 0]]), arrow("l", 0, 0, [[0, 0], [10, 0]], { locked: true }), { ...baseElement("r", "rectangle", 0, 0, 5, 5) }];
  const toasts = [];
  const writes = [];
  const app = {};
  const env = {
    need: () => ({ app, drawingUid: "uid000001" }),
    selected: (_app, opts) => { assert.deepEqual(opts, { groups: true, boundText: false }); return live; },
    toast: (m) => toasts.push(m),
    apply: (editor, label, next, opts) => { writes.push({ label, next: next(live), opts }); return true; },
  };
  const [row] = arrows.commands(env);
  assert.equal(row.label, "Reverse arrows");
  assert.deepEqual(row.keywords, ["flip", "swap", "direction"]);
  row.run({});
  assert.deepEqual(toasts, []);
  const out = writes[0].next;
  assert.equal(writes[0].opts, undefined);
  assert.equal(out[0].x, 10);
  assert.ok(out[0].version > live[0].version);
  assert.equal(out[1], live[1]);
  assert.equal(out[2], live[2]);
});

test("with no arrow selected it toasts and writes nothing", () => {
  const toasts = [];
  let wrote = false;
  const env = {
    need: () => ({ app: {}, drawingUid: "u" }),
    selected: () => [{ ...baseElement("r", "rectangle", 0, 0, 5, 5) }],
    toast: (m) => toasts.push(m),
    apply: () => { wrote = true; },
  };
  arrows.commands(env)[0].run({});
  assert.deepEqual(toasts, ["Select an arrow first"]);
  assert.equal(wrote, false);
  const closed = { need: () => null, toast: () => assert.fail("need already toasted") };
  arrows.commands(closed)[0].run({});
});
