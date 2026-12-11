import test from "node:test";
import assert from "node:assert/strict";
import { coverBoxes } from "../src/model/slides.js";
import { paintCovers } from "../src/host/image-source.js";

const base = { isDeleted: false, angle: 0, strokeWidth: 2 };

test("a hidden diagonal line gets a stroke cover, not a frame-sized box", () => {
  const line = { ...base, id: "l", type: "line", x: 0, y: 0, width: 100, height: 100, points: [[0, 0], [100, 100]] };
  const covers = coverBoxes([line], ["l"], [0, 0, 100, 100]);
  assert.equal(covers.length, 1);
  assert.equal(covers[0].w, undefined);
  assert.deepEqual(covers[0].poly, [[0, 0], [1, 1]]);
  assert.ok(Math.abs(covers[0].width - 8 / 100) < 1e-9);
});

test("box covers are padded by stroke width + 2 and clamped", () => {
  const r = { ...base, id: "r", type: "rectangle", x: 10, y: 10, width: 10, height: 10 };
  const [c] = coverBoxes([r], ["r"], [0, 0, 100, 100]);
  assert.ok(Math.abs(c.x - 0.06) < 1e-9 && Math.abs(c.w - 0.18) < 1e-9);
  const edge = { ...r, id: "e", x: 0, y: 0 };
  assert.equal(coverBoxes([edge], ["e"], [0, 0, 100, 100])[0].x, 0);
});

test("the painter strokes a poly cover with round caps", () => {
  const calls = [];
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (...a) => calls.push([k, ...a])), set: (t, k, v) => ((t[k] = v), calls.push(["set", k, v]), true) });
  paintCovers(ctx, 200, 100, [{ poly: [[0, 0], [1, 1]], width: 0.05 }]);
  assert.ok(calls.some((c) => c[0] === "lineTo" && c[1] === 200 && c[2] === 100));
  assert.ok(calls.some((c) => c[0] === "stroke"));
  assert.ok(calls.some((c) => c[0] === "set" && c[1] === "lineWidth" && c[2] === 10));
  assert.ok(calls.some((c) => c[0] === "set" && c[1] === "lineCap" && c[2] === "round"));
  assert.ok(!calls.some((c) => c[0] === "fillRect"));
});

test("a rotated line's cover follows the rotation", () => {
  const line = { ...base, id: "l", type: "line", x: 0, y: 50, width: 100, height: 0, angle: Math.PI / 2, points: [[0, 0], [100, 0]] };
  const [c] = coverBoxes([line], ["l"], [0, 0, 100, 100]);
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(near(c.poly[0][0], 0.5) && near(c.poly[0][1], 0) && near(c.poly[1][0], 0.5) && near(c.poly[1][1], 1));
});
