import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { FRAMEWORKS } from "../src/model/framework-catalog.js";
import {
  LAYOUT_KINDS, buildFramework, buildFrameworkDetailed, placeFramework, referenceCard, wrapWords,
} from "../src/model/framework-layouts.js";
import { commonBounds } from "../src/model/scene.js";

const measure = (t, s) => String(t).length * s * 0.55;
let counter = 0;
const newId = () => `t${(counter += 1)}`;
const ctx = { measure, newId };

const finiteDeep = (v, path = "") => {
  if (typeof v === "number") assert.ok(Number.isFinite(v), `non-finite number at ${path}`);
  else if (Array.isArray(v)) v.forEach((x, i) => finiteDeep(x, `${path}[${i}]`));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) finiteDeep(x, `${path}.${k}`);
};
const inside = (b, f, tol = 0.5) => b[0] >= f.x - tol && b[1] >= f.y - tol && b[2] <= f.x + f.width + tol && b[3] <= f.y + f.height + tol;

for (const fw of FRAMEWORKS) {
  test(`${fw.id}: builds one frame holding every element, finite, unique ids`, () => {
    const { elements, frame } = buildFrameworkDetailed(fw, ctx);
    finiteDeep(elements, fw.id);
    assert.equal(elements.filter((e) => e.type === "frame").length, 1);
    assert.equal(elements[elements.length - 1], frame);
    assert.equal(frame.name, fw.name);
    assert.equal(new Set(elements.map((e) => e.id)).size, elements.length);
    for (const el of elements) {
      if (el === frame) continue;
      assert.equal(el.frameId, frame.id);
      const b = commonBounds([el]);
      assert.ok(inside(b, frame), `${el.type} ${el.id} leaves the frame`);
    }
    assert.ok(frame.width > 0 && frame.height > 0);
  });

  test(`${fw.id}: text fits its cell and boxes do not overlap`, () => {
    const { elements, frame, fits } = buildFrameworkDetailed(fw, ctx);
    for (const el of elements) {
      if (el.type !== "text") continue;
      assert.ok(el.width > 0 && el.height > 0);
      const f = fits.get(el.id);
      if (!f) continue;
      assert.ok(el.x >= f[0] - 0.5 && el.y >= f[1] - 0.5 && el.x + el.width <= f[0] + f[2] + 0.5 && el.y + el.height <= f[1] + f[3] + 0.5,
        `text "${el.text.slice(0, 30)}" overflows its cell in ${fw.id}`);
    }
    const boxes = elements.filter((e) => e.type === "rectangle");
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
        assert.ok(!overlap, `rectangles overlap in ${fw.id}`);
      }
    }
    assert.ok(frame.width < 2600 && frame.height < 2200, `${fw.id} is ${frame.width}x${frame.height}`);
  });
}

test("every layout kind is used by at least one framework", () => {
  const used = new Set(FRAMEWORKS.map((f) => f.layout.kind));
  for (const kind of LAYOUT_KINDS) assert.ok(used.has(kind), kind);
});

test("origin moves the frame and the frame starts exactly there", () => {
  const fw = FRAMEWORKS[0];
  const a = buildFramework(fw, { ...ctx, origin: { x: 0, y: 0 } });
  const b = buildFramework(fw, { ...ctx, origin: { x: 500, y: -300 } });
  const fa = a[a.length - 1];
  const fb = b[b.length - 1];
  assert.equal(fb.x, 500);
  assert.equal(fb.y, -300);
  assert.equal(fa.width, fb.width);
  assert.equal(a[0].x + 500, b[0].x);
});

test("arrows keep points[0] at [0, 0] and bindings point at real elements", () => {
  for (const fw of FRAMEWORKS) {
    const els = buildFramework(fw, ctx);
    const ids = new Set(els.map((e) => e.id));
    for (const el of els.filter((e) => e.type === "arrow" || e.type === "line")) {
      assert.deepEqual(el.points[0], [0, 0]);
      for (const bd of [el.startBinding, el.endBinding]) if (bd) assert.ok(ids.has(bd.elementId));
    }
  }
});

test("bad input throws a clear error instead of writing garbage", () => {
  assert.throws(() => buildFramework({ name: "x", layout: { kind: "nope" } }, ctx), /Unknown layout kind/);
  assert.throws(() => buildFramework(FRAMEWORKS[0], { newId }), /measure and newId/);
});

test("wrapWords wraps on words, splits a long word and never returns an empty list", () => {
  assert.deepEqual(wrapWords("aaa bbb ccc", 10, 40, measure), ["aaa bbb", "ccc"]);
  const lines = wrapWords("abcdefghijklmnopqrstuvwxyz", 10, 60, measure);
  assert.ok(lines.length > 1 && lines.every((l) => measure(l, 10) <= 60));
  assert.deepEqual(wrapWords("", 10, 60, measure), [""]);
  assert.ok(wrapWords("a b", 10, 0, measure).length >= 1);
});

test("placeFramework centres on an empty scene and moves right of busy content", () => {
  const size = { width: 400, height: 200 };
  assert.deepEqual(placeFramework([], { x: 100, y: 100 }, size), { x: -100, y: 0 });
  const busy = [{ id: "a", type: "rectangle", x: 0, y: 0, width: 300, height: 300, angle: 0, isDeleted: false }];
  assert.deepEqual(placeFramework(busy, { x: 100, y: 100 }, size), { x: 380, y: 0 });
  const gone = [{ ...busy[0], isDeleted: true }];
  assert.deepEqual(placeFramework(gone, { x: 100, y: 100 }, size), { x: -100, y: 0 });
  const far = [{ ...busy[0], x: 2000 }];
  assert.deepEqual(placeFramework(far, { x: 100, y: 100 }, size), { x: -100, y: 0 });
  assert.equal(placeFramework(busy, { x: NaN, y: 0 }, size).x, 380);
});

test("placeFramework keeps shifting right past every blocker until the spot is free", () => {
  const size = { width: 400, height: 200 };
  const box = (id, x) => ({ id, type: "rectangle", x, y: 0, width: 300, height: 300, angle: 0, isDeleted: false });
  const row = [box("a", 0), box("b", 380), box("c", 760)];
  const at = placeFramework(row, { x: 100, y: 100 }, size);
  assert.deepEqual(at, { x: 760 + 300 + 80, y: 0 });
  for (const el of row) assert.ok(el.x + 300 <= at.x || el.x >= at.x + size.width);
});

test("placeFramework on 5,000 elements is fast", () => {
  const els = Array.from({ length: 5000 }, (_, i) => ({ id: `e${i}`, type: "rectangle", x: (i % 100) * 40, y: Math.floor(i / 100) * 40, width: 30, height: 30, angle: 0, isDeleted: false }));
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    const at = placeFramework(els, { x: 200, y: 200 }, { width: 400, height: 300 });
    best = Math.min(best, performance.now() - t0);
    assert.ok(Number.isFinite(at.x) && Number.isFinite(at.y));
  }
  assert.ok(best < budget(50), `took ${best.toFixed(1)} ms`);
});

test("referenceCard lists every group with its names", () => {
  const el = referenceCard([{ name: "G1", items: [{ name: "A" }, { name: "B" }] }, { name: "G2", items: [{ name: "C" }] }], { measure, newId });
  assert.equal(el.type, "text");
  assert.equal(el.text, "G1 (2)\nA, B\n\nG2 (1)\nC");
  finiteDeep(el);
});
