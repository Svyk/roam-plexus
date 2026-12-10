import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { alignUnits, alignableCount, centreInFrame, distributeUnits, framedCount } from "../src/model/align-tools.js";

const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const text = (id, containerId, x, y) => ({ ...baseElement(id, "text", x, y, 40, 20), containerId });
const frame = (id, x, y, w, h) => baseElement(id, "frame", x, y, w, h);

const trio = () => [rect("a", 0, 0, 100, 50), rect("b", 300, 40, 60, 80), rect("c", 150, 200, 20, 20)];
const ids = ["a", "b", "c"];
const at = (map, id, key) => map.get(id)?.[key];

test("align left, centre, right use the selection box", () => {
  const els = trio();
  const left = alignUnits(els, ids, "left");
  assert.equal(at(left, "b", "x"), 0);
  assert.equal(at(left, "c", "x"), 0);
  assert.ok(!left.has("a"));
  const right = alignUnits(els, ids, "right");
  assert.equal(at(right, "a", "x"), 260);
  assert.equal(at(right, "c", "x"), 340);
  const centre = alignUnits(els, ids, "centre");
  assert.equal(at(centre, "a", "x"), 130);
  assert.equal(at(centre, "b", "x"), 150);
  assert.equal(at(centre, "c", "x"), 170);
});

test("align top, middle, bottom", () => {
  const els = trio();
  const top = alignUnits(els, ids, "top");
  assert.equal(at(top, "b", "y"), 0);
  assert.equal(at(top, "c", "y"), 0);
  const bottom = alignUnits(els, ids, "bottom");
  assert.equal(at(bottom, "a", "y"), 170);
  assert.equal(at(bottom, "b", "y"), 140);
  const middle = alignUnits(els, ids, "middle");
  assert.equal(at(middle, "a", "y"), 85);
  assert.equal(at(middle, "c", "y"), 100);
});

test("align keeps the other axis, bumps what it moves and never mutates the input", () => {
  const els = trio();
  const before = JSON.stringify(els);
  const out = alignUnits(els, ids, "left");
  assert.equal(at(out, "b", "y"), 40);
  assert.ok(out.get("b").version > els[1].version);
  assert.equal(JSON.stringify(els), before);
});

test("already aligned, one unit, empty and a bad edge give null", () => {
  const els = [rect("a", 10, 0, 50, 50), rect("b", 10, 100, 80, 20)];
  assert.equal(alignUnits(els, ["a", "b"], "left"), null);
  assert.equal(alignUnits(trio(), ["a"], "left"), null);
  assert.equal(alignUnits(trio(), [], "left"), null);
  assert.equal(alignUnits(trio(), ids, "diagonal"), null);
});

test("a shape moves with its bound text and a group moves as one", () => {
  const els = [
    rect("a", 0, 0, 100, 50, { boundElements: [{ id: "t", type: "text" }] }), text("t", "a", 30, 15),
    rect("g1", 300, 0, 40, 40, { groupIds: ["G"] }), rect("g2", 360, 0, 40, 40, { groupIds: ["G"] }),
  ];
  const out = alignUnits(els, ["a", "g1", "g2"], "left");
  assert.equal(at(out, "g1", "x"), 0);
  assert.equal(at(out, "g2", "x"), 60);
  assert.ok(!out.has("a") && !out.has("t"));
  const right = alignUnits(els, ["a", "g1", "g2"], "right");
  assert.equal(at(right, "a", "x"), 300);
  assert.equal(at(right, "t", "x"), 330);
});

test("locked units are left alone and do not set the box", () => {
  const els = [rect("a", 0, 0, 50, 50), rect("b", 200, 0, 50, 50), rect("c", -500, 0, 50, 50, { locked: true })];
  const out = alignUnits(els, ["a", "b", "c"], "left");
  assert.equal(at(out, "b", "x"), 0);
  assert.ok(!out.has("c"));
  assert.equal(alignableCount(els, ["a", "b", "c"]), 2);
});

test("a rotated shape aligns by its rotated bounds", () => {
  const els = [rect("a", 0, 0, 100, 20), rect("b", 300, 0, 100, 20, { angle: Math.PI / 2 })];
  const out = alignUnits(els, ["a", "b"], "top");
  assert.ok(Math.abs(at(out, "a", "y") + 40) < 1e-6);
  assert.ok(!out.has("b"));
});

test("distribute keeps the outer two and gives equal gaps", () => {
  const els = [rect("a", 0, 0, 100, 10), rect("b", 120, 0, 50, 10), rect("c", 400, 0, 100, 10), rect("d", 150, 0, 30, 10)];
  const out = distributeUnits(els, ["a", "b", "c", "d"], "horizontal");
  const x = (id) => at(out, id, "x") ?? els.find((e) => e.id === id).x;
  const w = (id) => els.find((e) => e.id === id).width;
  const order = ["a", "b", "d", "c"].sort((p, q) => x(p) - x(q));
  assert.deepEqual(order, ["a", "b", "d", "c"]);
  const gap1 = x("b") - (x("a") + w("a"));
  const gap2 = x("d") - (x("b") + w("b"));
  const gap3 = x("c") - (x("d") + w("d"));
  assert.ok(Math.abs(gap1 - gap2) < 1e-9 && Math.abs(gap2 - gap3) < 1e-9);
  assert.ok(!out.has("a") && !out.has("c"));
});

test("distribute vertically, and needs three units", () => {
  const els = [rect("a", 0, 0, 10, 40), rect("b", 0, 50, 10, 40), rect("c", 0, 300, 10, 20)];
  const out = distributeUnits(els, ["a", "b", "c"], "vertical");
  assert.equal(at(out, "b", "y"), 150);
  assert.equal(distributeUnits(els, ["a", "b"], "vertical"), null);
  assert.equal(distributeUnits(els, ["a", "b", "c"], "horizontal"), null);
});

test("distribute with equal gaps already gives null and never mutates", () => {
  const els = [rect("a", 0, 0, 10, 10), rect("b", 20, 0, 10, 10), rect("c", 40, 0, 10, 10)];
  const before = JSON.stringify(els);
  assert.equal(distributeUnits(els, ["a", "b", "c"], "horizontal"), null);
  assert.equal(JSON.stringify(els), before);
});

test("centre in frame centres one unit and a block of units as one", () => {
  const els = [
    frame("F", 0, 0, 400, 200),
    rect("a", 10, 10, 100, 40, { frameId: "F" }),
    rect("b", 150, 10, 100, 40, { frameId: "F" }),
    rect("loose", 900, 900, 10, 10),
  ];
  const one = centreInFrame(els, ["a"]);
  assert.equal(at(one, "a", "x"), 150);
  assert.equal(at(one, "a", "y"), 80);
  const both = centreInFrame(els, ["a", "b", "loose"]);
  assert.equal(at(both, "a", "x"), 80);
  assert.equal(at(both, "b", "x"), 220);
  assert.equal(at(both, "a", "y"), 80);
  assert.ok(!both.has("loose"));
  assert.equal(framedCount(els, ["a", "b", "loose"]), 2);
});

test("centre in frame: nothing in a frame, a deleted frame, or already centred", () => {
  const els = [frame("F", 0, 0, 400, 200), rect("a", 150, 80, 100, 40, { frameId: "F" }), rect("b", 5, 5, 10, 10)];
  assert.equal(framedCount(els, ["b"]), 0);
  assert.equal(centreInFrame(els, ["b"]), null);
  assert.equal(centreInFrame(els, ["a"]), null);
  const gone = [{ ...frame("F", 0, 0, 400, 200), isDeleted: true }, rect("a", 5, 5, 10, 10, { frameId: "F" })];
  assert.equal(framedCount(gone, ["a"]), 0);
});

test("outputs are finite", () => {
  const els = [rect("a", 0, 0, 0, 0), rect("b", 10, 10, 0, 0), rect("c", 5, 50, 0, 0)];
  for (const edge of ["left", "centre", "right", "top", "middle", "bottom"]) {
    const out = alignUnits(els, ["a", "b", "c"], edge);
    for (const el of out?.values() ?? []) assert.ok(Number.isFinite(el.x) && Number.isFinite(el.y));
  }
  const out = distributeUnits(els, ["a", "b", "c"], "vertical");
  for (const el of out?.values() ?? []) assert.ok(Number.isFinite(el.x) && Number.isFinite(el.y));
});

test("5,000 elements with 500 selected: each plan under 30 ms", () => {
  const els = [];
  for (let i = 0; i < 5000; i++) els.push(rect(`e${i}`, (i % 100) * 70 + (i % 7), Math.floor(i / 100) * 60 + (i % 5), 40 + (i % 9), 30 + (i % 4)));
  els.push(frame("F", -10, -10, 8000, 4000));
  const sel = [];
  for (let i = 0; i < 500; i++) { sel.push(`e${i * 10}`); els[i * 10] = { ...els[i * 10], frameId: "F" }; }
  const best = (fn) => {
    let low = Infinity;
    for (let i = 0; i < 3; i++) { const t = performance.now(); fn(); low = Math.min(low, performance.now() - t); }
    return low;
  };
  assert.ok(best(() => alignUnits(els, sel, "left")) < budget(30));
  assert.ok(best(() => alignUnits(els, sel, "middle")) < budget(30));
  assert.ok(best(() => distributeUnits(els, sel, "horizontal")) < budget(30));
  assert.ok(best(() => centreInFrame(els, sel)) < budget(30));
});
