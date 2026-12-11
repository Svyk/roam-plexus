import assert from "node:assert/strict";
import test from "node:test";

import { ARROWHEAD_VALUES, FONT_FAMILY_NAMES, ROUNDNESS_VALUES, planOps } from "../src/model/agent-ops.js";

const ids = () => { let n = 0; return () => `n${++n}`; };
const measure = (text, size) => text.length * size * 0.5;
const plan = (ops, elements = []) => planOps(elements, ops, { newId: ids(), measure });
const add = (element) => plan([{ op: "add", element }]);
const made = (out) => out.next.find((el) => el.id === out.created[0].id);
const err = (out) => out.errors[0]?.error;

test("exports the allowed sets for the guide", () => {
  assert.deepEqual([...ROUNDNESS_VALUES], ["round", "sharp"]);
  assert.ok(ARROWHEAD_VALUES.includes("triangle") && ARROWHEAD_VALUES.includes("bar"));
  assert.deepEqual(Object.keys(FONT_FAMILY_NAMES), ["hand", "normal", "code"]);
});

test("roundness: round gives a smooth line and rounded corners, sharp and null clear it, odd values are refused", () => {
  const line = made(add({ type: "line", x: 0, y: 0, points: [[0, 0], [50, 40], [100, 0]], roundness: "round" }));
  assert.deepEqual(line.roundness, { type: 2 });
  const arrow = made(add({ type: "arrow", x: 0, y: 0, points: [[0, 0], [50, 40], [100, 0]], roundness: "round" }));
  assert.deepEqual(arrow.roundness, { type: 2 });
  assert.deepEqual(made(add({ type: "rectangle", x: 0, y: 0, roundness: "round" })).roundness, { type: 3 });
  assert.equal(made(add({ type: "rectangle", x: 0, y: 0, roundness: "sharp" })).roundness, null);
  assert.equal(made(add({ type: "diamond", x: 0, y: 0, roundness: null })).roundness, null);
  assert.deepEqual(made(add({ type: "line", x: 0, y: 0, points: [[0, 0], [9, 9]], roundness: { type: 3 } })).roundness, { type: 3 });
  assert.match(err(add({ type: "line", x: 0, y: 0, roundness: "wavy" })), /roundness must be one of round, sharp/);
  assert.match(err(add({ type: "text", x: 0, y: 0, text: "hi", roundness: "round" })), /roundness is for/);
});

test("roundness can be changed with update", () => {
  const a = plan([{ op: "add", element: { id: "r", type: "rectangle", x: 0, y: 0 } }, { op: "update", id: "r", set: { roundness: "sharp" } }]);
  assert.equal(a.errors.length, 0);
  assert.equal(a.next.find((el) => el.id === a.created[0].id).roundness, null);
  const b = plan([{ op: "add", element: { id: "l", type: "line", x: 0, y: 0, points: [[0, 0], [50, 40], [100, 0]] } }, { op: "update", id: "l", set: { roundness: "round" } }]);
  assert.deepEqual(b.next.find((el) => el.id === b.created[0].id).roundness, { type: 2 });
});

test("arrowheads: set on add and update, null removes, unknown names list the allowed ones", () => {
  const arrow = made(add({ type: "arrow", x: 0, y: 0, width: 100, startArrowhead: "dot", endArrowhead: "triangle" }));
  assert.equal(arrow.startArrowhead, "dot");
  assert.equal(arrow.endArrowhead, "triangle");
  assert.equal(made(add({ type: "arrow", x: 0, y: 0, width: 100, endArrowhead: null })).endArrowhead, null);
  assert.match(err(add({ type: "arrow", x: 0, y: 0, endArrowhead: "spear" })), /endArrowhead must be null or one of arrow, bar, dot, circle/);
  assert.match(err(add({ type: "line", x: 0, y: 0, endArrowhead: "arrow" })), /arrows only/);
  const out = plan([{ op: "add", element: { id: "a", type: "arrow", x: 0, y: 0, width: 80 } }, { op: "update", id: "a", set: { startArrowhead: "bar", endArrowhead: null } }]);
  const el = out.next.find((e) => e.id === out.created[0].id);
  assert.equal(el.startArrowhead, "bar");
  assert.equal(el.endArrowhead, null);
  const rej = plan([{ op: "add", element: { id: "a", type: "arrow", x: 0, y: 0, width: 80 } }, { op: "update", id: "a", set: { endArrowhead: "nope" } }]);
  assert.match(err(rej), /one of arrow, bar/);
});

test("fontFamily, textAlign and verticalAlign on text, on labels, and through update", () => {
  const text = made(add({ type: "text", x: 0, y: 0, text: "hi", fontFamily: "code", textAlign: "right", verticalAlign: "bottom" }));
  assert.equal(text.fontFamily, 3);
  assert.equal(text.textAlign, "right");
  assert.equal(text.verticalAlign, "bottom");
  assert.equal(made(add({ type: "text", x: 0, y: 0, text: "hi", fontFamily: "hand" })).fontFamily, 5);
  assert.equal(made(add({ type: "text", x: 0, y: 0, text: "hi", fontFamily: "normal" })).fontFamily, 6);
  assert.equal(made(add({ type: "text", x: 0, y: 0, text: "hi", fontFamily: 8 })).fontFamily, 8);
  const boxed = add({ type: "rectangle", x: 0, y: 0, label: "Plan", fontFamily: "code", textAlign: "left" });
  const label = boxed.next.find((el) => el.id === boxed.created[0].labelId);
  assert.equal(label.fontFamily, 3);
  assert.equal(label.textAlign, "left");
  assert.match(err(add({ type: "text", x: 0, y: 0, text: "hi", fontFamily: "comic" })), /fontFamily must be one of hand, normal, code/);
  assert.match(err(add({ type: "text", x: 0, y: 0, text: "hi", textAlign: "justify" })), /textAlign must be one of left, center, right/);
  assert.match(err(add({ type: "text", x: 0, y: 0, text: "hi", verticalAlign: "mid" })), /verticalAlign must be one of top, middle, bottom/);
  assert.match(err(add({ type: "rectangle", x: 0, y: 0, textAlign: "left" })), /that has a label/);
  const out = plan([{ op: "add", element: { id: "b", type: "rectangle", x: 0, y: 0, label: "Plan" } }, { op: "update", id: "b", set: { fontFamily: "code" } }]);
  assert.equal(out.next.find((el) => el.id === out.created[0].labelId).fontFamily, 3);
  const none = plan([{ op: "add", element: { id: "b", type: "rectangle", x: 0, y: 0 } }, { op: "update", id: "b", set: { textAlign: "left" } }]);
  assert.match(err(none), /that has a label/);
});

test("freedraw: points, pressures, simulatePressure and the same size checks as lines", () => {
  const out = add({ type: "freedraw", x: 10, y: 20, points: [[0, 0], [10, 5], [20, 0]] });
  assert.equal(out.errors.length, 0);
  const el = made(out);
  assert.equal(el.type, "freedraw");
  assert.deepEqual(el.points, [[0, 0], [10, 5], [20, 0]]);
  assert.equal(el.simulatePressure, true);
  assert.deepEqual(el.pressures, []);
  assert.equal(el.width, 20);
  assert.equal(el.height, 5);
  assert.equal(el.x, 10);
  const pressed = made(add({ type: "freedraw", x: 0, y: 0, points: [[0, 0], [5, 5]], pressures: [0.2, 0.9], simulatePressure: false }));
  assert.deepEqual(pressed.pressures, [0.2, 0.9]);
  assert.equal(pressed.simulatePressure, false);
  assert.match(err(add({ type: "freedraw", x: 0, y: 0 })), /needs points/);
  assert.match(err(add({ type: "freedraw", x: 0, y: 0, points: [[0, 0]] })), /2 to 1000/);
  assert.match(err(add({ type: "freedraw", x: 0, y: 0, points: [[0, 0], [NaN, 1]] })), /finite/);
  assert.match(err(add({ type: "freedraw", x: 0, y: 0, points: [[0, 0], [1, 1]], pressures: [0.5] })), /one value per point/);
  assert.match(err(add({ type: "freedraw", x: 0, y: 0, points: [[0, 0], [1, 1]], pressures: [0.5, 3] })), /0 to 1/);
  assert.match(err(add({ type: "rectangle", x: 0, y: 0, pressures: [1] })), /freedraw only/);
  assert.match(err(add({ type: "freedraw", x: 0, y: 0, points: [[0, 0], [1, 1]], label: "no" })), /cannot hold a label/);
  const moved = plan([{ op: "add", element: { id: "f", type: "freedraw", x: 0, y: 0, points: [[0, 0], [10, 10]] } }, { op: "update", id: "f", set: { points: [[0, 0], [30, 10], [60, 0]] } }]);
  assert.equal(moved.errors.length, 0);
  assert.equal(moved.next.find((e) => e.id === moved.created[0].id).width, 60);
});

test("unknown fields are still refused", () => {
  assert.match(err(add({ type: "rectangle", x: 0, y: 0, cornerRadius: 4 })), /Unknown field cornerRadius/);
});
