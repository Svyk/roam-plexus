import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { healRefs } from "../src/model/ref-heal.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 10, 10), ...extra });
const arrow = (id, extra = {}) => el(id, "arrow", { points: [[0, 0], [5, 5]], startBinding: null, endBinding: null, ...extra });

test("same array instance when nothing is broken", () => {
  const list = [el("r", "rectangle", { boundElements: [{ id: "a", type: "arrow" }] }), arrow("a", { startBinding: { elementId: "r", focus: 0, gap: 1 } })];
  assert.equal(healRefs(list), list);
  assert.equal(healRefs([]).length, 0);
});

test("boundElements entries with a missing or deleted id are dropped", () => {
  const list = [el("r", "rectangle", { boundElements: [{ id: "gone", type: "arrow" }, { id: "dead", type: "arrow" }, { id: "a", type: "arrow" }] }), arrow("a"), arrow("dead", { isDeleted: true })];
  const out = healRefs(list);
  assert.notEqual(out, list);
  assert.deepEqual(out[0].boundElements, [{ id: "a", type: "arrow" }]);
  assert.ok(out[0].version > list[0].version);
  assert.equal(list[0].boundElements.length, 3);
  assert.equal(out[1], list[1]);
});

test("an emptied boundElements becomes null", () => {
  const out = healRefs([el("r", "rectangle", { boundElements: [{ id: "x", type: "arrow" }] })]);
  assert.equal(out[0].boundElements, null);
});

test("an arrow entry whose element is not an arrow is dropped", () => {
  const out = healRefs([el("r", "rectangle", { boundElements: [{ id: "l", type: "arrow" }] }), el("l", "line")]);
  assert.equal(out[0].boundElements, null);
});

test("a text entry needs a text whose containerId is this element", () => {
  const list = [
    el("r", "rectangle", { boundElements: [{ id: "t1", type: "text" }, { id: "t2", type: "text" }, { id: "t3", type: "text" }] }),
    el("t1", "text", { containerId: "r" }), el("t2", "text", { containerId: null }), el("t3", "rectangle"),
  ];
  assert.deepEqual(healRefs(list)[0].boundElements, [{ id: "t1", type: "text" }]);
});

test("arrow bindings to a missing or deleted target become null, a live one stays", () => {
  const list = [
    el("r", "rectangle"), el("d", "rectangle", { isDeleted: true }),
    arrow("a", { startBinding: { elementId: "r", focus: 0, gap: 1 }, endBinding: { elementId: "d", focus: 0, gap: 1 } }),
    arrow("b", { startBinding: { elementId: "none", focus: 0, gap: 1 } }),
  ];
  const out = healRefs(list);
  assert.equal(out[2].startBinding.elementId, "r");
  assert.equal(out[2].endBinding, null);
  assert.equal(out[3].startBinding, null);
});

test("deleted elements are never changed, containerId is left alone", () => {
  const dead = el("x", "rectangle", { isDeleted: true, boundElements: [{ id: "none", type: "arrow" }] });
  const t = el("t", "text", { containerId: "missing" });
  const list = [dead, t];
  const out = healRefs(list);
  assert.equal(out, list);
  assert.equal(out[1].containerId, "missing");
});

test("5,000 elements heal in under 50 ms", () => {
  const list = [];
  for (let i = 0; i < 2500; i += 1) {
    list.push(el(`r${i}`, "rectangle", { boundElements: [{ id: `a${i}`, type: "arrow" }, { id: `gone${i}`, type: "arrow" }] }));
    list.push(arrow(`a${i}`, { startBinding: { elementId: `r${i}`, focus: 0, gap: 1 } }));
  }
  healRefs(list);
  const t0 = performance.now();
  const out = healRefs(list);
  const ms = performance.now() - t0;
  assert.equal(out[0].boundElements.length, 1);
  assert.ok(ms < budget(50), `took ${ms}ms`);
});
