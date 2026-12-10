import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  FEATHER_MAX, MAX_SIDE, clampFeather, hasMask, isMaskImage, isMaskShape, matApply, matRotateAbout, matThen, maskedImage,
  originalOf, outlineBounds, outlineOf, outlinePoints, outputSize, planMask, sceneToPixel, shownPixels, signedArea, unionBounds,
  unmaskedImage,
} from "../src/model/mask-tools.js";

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);
const nearPair = (a, b, eps = 1e-6) => { near(a[0], b[0], eps); near(a[1], b[1], eps); };
const shape = (type, id, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const image = (x, y, w, h, extra = {}) => ({ ...baseElement("img", "image", x, y, w, h), fileId: "f0", status: "saved", scale: [1, 1], crop: null, ...extra });
const line = (id, x, y, pts, extra = {}) => {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { ...baseElement(id, "line", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points: pts, ...extra };
};
const NAT = { width: 400, height: 200 };

test("isMaskShape: rectangle, ellipse, diamond, closed line, closed freehand loop; not open lines, text or empty shapes", () => {
  assert.equal(isMaskShape(shape("rectangle", "r", 0, 0, 10, 10)), true);
  assert.equal(isMaskShape(shape("ellipse", "e", 0, 0, 10, 10)), true);
  assert.equal(isMaskShape(shape("diamond", "d", 0, 0, 10, 10)), true);
  assert.equal(isMaskShape(shape("rectangle", "r", 0, 0, 0, 10)), false);
  assert.equal(isMaskShape(shape("rectangle", "r", 0, 0, 10, 10, { isDeleted: true })), false);
  assert.equal(isMaskShape(shape("text", "t", 0, 0, 10, 10)), false);
  assert.equal(isMaskShape(null), false);
  const closed = line("l", 0, 0, [[0, 0], [100, 0], [100, 100], [0, 0]]);
  assert.equal(isMaskShape(closed), true);
  assert.equal(isMaskShape(line("l", 0, 0, [[0, 0], [100, 0], [100, 100]])), false);
  assert.equal(isMaskShape(line("l", 0, 0, [[0, 0], [100, 0], [100, 100]], { polygon: true })), true);
  assert.equal(isMaskShape(shape("arrow", "a", 0, 0, 10, 10, { points: [[0, 0], [10, 10], [0, 0]] })), false);
  const loop = { ...shape("freedraw", "f", 0, 0, 100, 100), points: [[0, 0], [100, 0], [100, 100], [0, 100], [1, 1]] };
  assert.equal(isMaskShape(loop), true);
  const open = { ...shape("freedraw", "f", 0, 0, 100, 100), points: [[0, 0], [100, 0], [100, 100], [60, 100]] };
  assert.equal(isMaskShape(open), false);
});

test("isMaskImage needs a live image with a size", () => {
  assert.equal(isMaskImage(image(0, 0, 10, 10)), true);
  assert.equal(isMaskImage(image(0, 0, 0, 10)), false);
  assert.equal(isMaskImage(image(0, 0, 10, 10, { isDeleted: true })), false);
  assert.equal(isMaskImage(shape("rectangle", "r", 0, 0, 10, 10)), false);
});

test("outlineOf: rectangle and diamond are rings, an ellipse keeps its exact form", () => {
  const rect = outlineOf(shape("rectangle", "r", 10, 20, 100, 50));
  assert.equal(rect.kind, "ring");
  assert.deepEqual(outlineBounds(rect).map(Math.round), [10, 20, 110, 70]);
  const dia = outlineOf(shape("diamond", "d", 0, 0, 100, 60));
  assert.deepEqual(dia.points, [[50, 0], [100, 30], [50, 60], [0, 30]]);
  const ell = outlineOf(shape("ellipse", "e", 10, 20, 100, 50));
  assert.deepEqual(ell, { kind: "ellipse", cx: 60, cy: 45, rx: 50, ry: 25, angle: 0 });
  assert.equal(outlineOf(shape("text", "t", 0, 0, 5, 5)), null);
});

test("outlineOf turns shapes with their angle", () => {
  const rect = outlineOf(shape("diamond", "d", 0, 0, 100, 60, { angle: Math.PI / 2 }));
  nearPair(rect.points[0], [80, 30]);
  nearPair(rect.points[1], [50, 80]);
  const ell = outlineOf(shape("ellipse", "e", 0, 0, 100, 40, { angle: Math.PI / 2 }));
  assert.equal(ell.angle, Math.PI / 2);
  const [x1, y1, x2, y2] = outlineBounds(ell);
  nearPair([x1, y1], [30, -30]);
  nearPair([x2, y2], [70, 70]);
});

test("every ring runs the same way round, even for a loop drawn the other way", () => {
  const cw = line("a", 0, 0, [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]);
  const ccw = line("b", 0, 0, [[0, 0], [0, 100], [100, 100], [100, 0], [0, 0]]);
  const a = outlineOf(cw);
  const b = outlineOf(ccw);
  assert.ok(signedArea(a.points) > 0);
  assert.ok(signedArea(b.points) > 0);
  assert.ok(signedArea(outlineOf(shape("rectangle", "r", 0, 0, 10, 10)).points) > 0);
  assert.equal(signedArea([]), 0);
});

test("outlineBounds and unionBounds", () => {
  assert.deepEqual(unionBounds([[0, 0, 10, 10], [5, -5, 20, 8]]), [0, -5, 20, 10]);
  assert.equal(unionBounds([]), null);
  const pts = outlinePoints({ kind: "ellipse", cx: 0, cy: 0, rx: 10, ry: 5, angle: 0 }, 8);
  assert.equal(pts.length, 8);
  nearPair(pts[0], [10, 0]);
});

test("matrices apply in order", () => {
  const m = matThen([1, 0, 0, 1, 10, 0], [2, 0, 0, 2, 0, 5]);
  assert.deepEqual(matApply(m, [1, 1]), [22, 7]);
  nearPair(matApply(matRotateAbout(Math.PI / 2, [10, 10]), [20, 10]), [10, 20]);
});

// The independent check: undo the rotation by hand, take the fraction of the box, scale to the shown pixels.
function expectedPixel(img, nat, [px, py]) {
  const c = [img.x + img.width / 2, img.y + img.height / 2];
  const cos = Math.cos(-img.angle);
  const sin = Math.sin(-img.angle);
  const lx = c[0] + (px - c[0]) * cos - (py - c[1]) * sin;
  const ly = c[1] + (px - c[0]) * sin + (py - c[1]) * cos;
  let fx = (lx - img.x) / img.width;
  let fy = (ly - img.y) / img.height;
  if (img.scale?.[0] < 0) fx = 1 - fx;
  if (img.scale?.[1] < 0) fy = 1 - fy;
  const s = shownPixels(img, nat);
  return [s.x + fx * s.width, s.y + fy * s.height];
}

test("sceneToPixel: plain image maps its box onto the whole picture", () => {
  const img = image(100, 50, 200, 100);
  const m = sceneToPixel(img, NAT);
  nearPair(matApply(m, [100, 50]), [0, 0]);
  nearPair(matApply(m, [300, 150]), [400, 200]);
  nearPair(matApply(m, [200, 100]), [200, 100]);
});

test("sceneToPixel honours crop, flip and rotation", () => {
  const cropped = image(0, 0, 200, 100, { crop: { x: 100, y: 50, width: 200, height: 100, naturalWidth: 400, naturalHeight: 200 } });
  nearPair(matApply(sceneToPixel(cropped, NAT), [0, 0]), [100, 50]);
  nearPair(matApply(sceneToPixel(cropped, NAT), [200, 100]), [300, 150]);
  const flipped = image(0, 0, 200, 100, { scale: [-1, 1] });
  nearPair(matApply(sceneToPixel(flipped, NAT), [0, 0]), [400, 0]);
  nearPair(matApply(sceneToPixel(flipped, NAT), [200, 0]), [0, 0]);
  const flippedY = image(0, 0, 200, 100, { scale: [1, -1] });
  nearPair(matApply(sceneToPixel(flippedY, NAT), [0, 100]), [0, 0]);
  for (const angle of [0, 0.4, Math.PI / 2, 2.5, -1.1]) {
    for (const extra of [{}, { scale: [-1, 1] }, { crop: { x: 20, y: 10, width: 300, height: 150 } }]) {
      const img = image(30, -20, 160, 90, { angle, ...extra });
      for (const p of [[30, -20], [190, 70], [100, 10], [-50, 80]]) {
        nearPair(matApply(sceneToPixel(img, NAT), p), expectedPixel(img, NAT, p), 1e-6);
      }
    }
  }
});

test("planMask: a rectangle over part of the image sets the box, the pixel region and the matrix", () => {
  const img = image(100, 50, 200, 100);
  const rect = shape("rectangle", "r", 150, 75, 100, 50);
  const plan = planMask(img, [rect], NAT);
  assert.deepEqual(plan.box, { x: 150, y: 75, width: 100, height: 50 });
  assert.deepEqual(plan.region, { x: 100, y: 50, width: 200, height: 100 });
  assert.deepEqual([plan.out.width, plan.out.height, plan.out.scale, plan.out.capped], [200, 100, 1, false]);
  nearPair(matApply(plan.matrix, [150, 75]), [0, 0]);
  nearPair(matApply(plan.matrix, [250, 125]), [200, 100]);
  assert.equal(plan.outlines.length, 1);
  assert.equal(plan.feather, 0);
});

test("planMask: an ellipse and a freehand loop together give the union box, clipped to the image", () => {
  const img = image(0, 0, 200, 100);
  const ell = shape("ellipse", "e", -40, 10, 100, 60);
  const loop = line("l", 120, 20, [[0, 0], [100, 0], [100, 60], [0, 60], [0, 0]]);
  const plan = planMask(img, [ell, loop], NAT);
  assert.deepEqual(plan.box, { x: 0, y: 10, width: 200, height: 70 });
  assert.equal(plan.outlines.length, 2);
  assert.equal(plan.outlines[0].kind, "ellipse");
  assert.equal(plan.outlines[1].kind, "ring");
  assert.deepEqual(plan.region, { x: 0, y: 20, width: 400, height: 140 });
});

test("planMask: shapes that miss the image, or nothing usable, give null", () => {
  const img = image(0, 0, 100, 100);
  assert.equal(planMask(img, [shape("rectangle", "r", 500, 500, 10, 10)], NAT), null);
  assert.equal(planMask(img, [], NAT), null);
  assert.equal(planMask(img, [shape("text", "t", 0, 0, 10, 10)], NAT), null);
  assert.equal(planMask(img, [shape("rectangle", "r", 0, 0, 10, 10)], { width: 0, height: 0 }), null);
  assert.equal(planMask(shape("rectangle", "r", 0, 0, 10, 10), [shape("rectangle", "q", 0, 0, 10, 10)], NAT), null);
  assert.equal(planMask(img, null, NAT), null);
});

test("planMask on a rotated image: the box keeps the angle and the matrix lands inside the output", () => {
  for (const angle of [Math.PI / 2, 0.6, -2]) {
    const img = image(100, 100, 200, 100, { angle });
    const c = [200, 150];
    const inside = (p) => {
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      return [c[0] + p[0] * cos - p[1] * sin, c[1] + p[0] * sin + p[1] * cos];
    };
    const spot = inside([20, 10]);
    const rect = shape("rectangle", "r", spot[0] - 30, spot[1] - 20, 60, 40);
    const plan = planMask(img, [{ ...rect, angle }], NAT);
    assert.ok(plan, `angle ${angle}`);
    near(plan.box.width, 60, 1e-6);
    near(plan.box.height, 40, 1e-6);
    nearPair([plan.box.x + 30, plan.box.y + 20], spot, 1e-6);
    nearPair(matApply(plan.matrix, spot), [plan.out.width / 2, plan.out.height / 2], 1e-6);
    near(plan.region.width, 120, 1e-6);
    near(plan.region.height, 80, 1e-6);
  }
});

test("planMask: a flipped image reads the mirrored pixels", () => {
  const img = image(0, 0, 200, 100, { scale: [-1, 1] });
  const plan = planMask(img, [shape("rectangle", "r", 0, 0, 50, 100)], NAT);
  assert.deepEqual(plan.region, { x: 300, y: 0, width: 100, height: 200 });
});

test("planMask: a cropped image masks inside what it shows", () => {
  const img = image(0, 0, 200, 100, { crop: { x: 100, y: 50, width: 200, height: 100, naturalWidth: 400, naturalHeight: 200 } });
  const plan = planMask(img, [shape("rectangle", "r", 100, 50, 100, 50)], NAT);
  assert.deepEqual(plan.region, { x: 200, y: 100, width: 100, height: 50 });
});

test("planMask caps the long side at 4096 and says so", () => {
  const img = image(0, 0, 800, 400);
  const plan = planMask(img, [shape("rectangle", "r", 0, 0, 800, 400)], { width: 8192, height: 4096 });
  assert.deepEqual([plan.out.width, plan.out.height, plan.out.scale, plan.out.capped], [4096, 2048, 0.5, true]);
  nearPair(matApply(plan.matrix, [800, 400]), [4096, 2048]);
  const small = planMask(img, [shape("rectangle", "r", 0, 0, 800, 400)], { width: 800, height: 400 });
  assert.equal(small.out.capped, false);
  assert.equal(MAX_SIDE, 4096);
  assert.deepEqual(outputSize({ width: 0.2, height: 0.2 }), { width: 1, height: 1, scale: 1, capped: false });
});

test("feather is clamped to 0 through 8 in half pixels", () => {
  assert.equal(clampFeather(3.3), 3.5);
  assert.equal(clampFeather(-2), 0);
  assert.equal(clampFeather(99), FEATHER_MAX);
  assert.equal(clampFeather("x"), 0);
  assert.equal(planMask(image(0, 0, 10, 10), [shape("rectangle", "r", 0, 0, 5, 5)], NAT, { feather: 20 }).feather, 8);
});

test("planMask does not change its inputs and every number it returns is finite", () => {
  const img = image(10, 10, 300, 150, { angle: 0.3 });
  const rect = shape("rectangle", "r", 50, 40, 120, 80);
  const before = JSON.stringify([img, rect]);
  const plan = planMask(img, [rect], NAT, { feather: 2 });
  assert.equal(JSON.stringify([img, rect]), before);
  const numbers = [...plan.matrix, ...Object.values(plan.box), ...Object.values(plan.region), plan.out.width, plan.out.height, plan.out.scale];
  assert.ok(numbers.every(Number.isFinite));
});

test("maskedImage keeps the id, swaps the file and box, drops the crop and remembers the original", () => {
  const img = image(100, 50, 200, 100, { crop: { x: 1, y: 2, width: 3, height: 4 }, customData: { keep: 1 } });
  const plan = planMask(img, [shape("rectangle", "r", 150, 75, 100, 50)], NAT);
  const next = maskedImage(img, plan, "f1");
  assert.equal(next.id, "img");
  assert.equal(next.fileId, "f1");
  assert.deepEqual([next.x, next.y, next.width, next.height, next.crop], [150, 75, 100, 50, null]);
  assert.deepEqual(next.customData, { keep: 1, plexusMask: { fileId: "f0", x: 100, y: 50, width: 200, height: 100, crop: { x: 1, y: 2, width: 3, height: 4 }, firebaseUrl: null } });
  assert.ok(next.version > img.version);
  assert.equal(img.fileId, "f0");
  assert.equal(hasMask(next), true);
  assert.equal(hasMask(img), false);
});

test("mask drops the upload url so Roam uploads the new picture; remove brings the first url back", () => {
  const url = "https://firebasestorage.example/o/a.png";
  const img = image(100, 50, 200, 100, { customData: { keep: 1, firebaseUrl: url } });
  const once = maskedImage(img, planMask(img, [shape("rectangle", "r", 150, 75, 100, 50)], NAT), "f1");
  assert.equal(once.customData.firebaseUrl, undefined);
  assert.equal(once.customData.plexusMask.firebaseUrl, url);
  assert.equal(img.customData.firebaseUrl, url);
  // Roam uploads the masked picture and writes its url; a second mask keeps the first original and its url.
  const uploaded = { ...once, customData: { ...once.customData, firebaseUrl: "https://firebasestorage.example/o/b.png" } };
  const twice = maskedImage(uploaded, planMask(uploaded, [shape("ellipse", "e", 160, 80, 40, 20)], NAT), "f2");
  assert.equal(twice.customData.firebaseUrl, undefined);
  assert.deepEqual(twice.customData.plexusMask, originalOf(img));
  assert.equal(twice.customData.plexusMask.firebaseUrl, url);
  for (const masked of [once, uploaded, twice]) {
    const back = unmaskedImage(masked);
    assert.equal(back.fileId, "f0");
    assert.deepEqual(back.customData, { keep: 1, firebaseUrl: url });
  }
  // No url before the mask: remove leaves none, also when Roam wrote one for the masked picture.
  const bare = image(100, 50, 200, 100);
  const m = maskedImage(bare, planMask(bare, [shape("rectangle", "r", 150, 75, 100, 50)], NAT), "f1");
  assert.equal(m.customData.plexusMask.firebaseUrl, null);
  const up = { ...m, customData: { ...m.customData, firebaseUrl: "https://x/b.png" } };
  assert.equal(unmaskedImage(up).customData, undefined);
});

test("unmaskedImage restores the first picture, box and crop exactly", () => {
  const crop = { x: 1, y: 2, width: 3, height: 4 };
  const img = image(100, 50, 200, 100, { crop });
  const once = maskedImage(img, planMask(img, [shape("rectangle", "r", 150, 75, 100, 50)], NAT), "f1");
  const twice = maskedImage(once, planMask(once, [shape("ellipse", "e", 160, 80, 40, 20)], NAT), "f2");
  assert.equal(twice.fileId, "f2");
  assert.deepEqual(twice.customData.plexusMask, originalOf(img));
  for (const masked of [once, twice]) {
    const back = unmaskedImage(masked);
    assert.deepEqual([back.fileId, back.x, back.y, back.width, back.height, back.crop], ["f0", 100, 50, 200, 100, crop]);
    assert.equal(back.customData, undefined);
  }
  const keep = unmaskedImage(maskedImage({ ...img, customData: { keep: 1 } }, planMask(img, [shape("rectangle", "r", 150, 75, 100, 50)], NAT), "f1"));
  assert.deepEqual(keep.customData, { keep: 1 });
  assert.equal(unmaskedImage(img), null);
  const nocrop = image(0, 0, 200, 100);
  assert.equal(unmaskedImage(maskedImage(nocrop, planMask(nocrop, [shape("rectangle", "r", 10, 10, 50, 50)], NAT), "g")).crop, null);
});
