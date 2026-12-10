// Pure math for masking an image with shapes: which shapes can mask, their outlines, the map from scene units to the
// picture's own pixels (rotation, flip and crop honoured), the new box, and the output size. No DOM, no canvas: the
// pack draws what planMask describes.
import { bump, rotatePoint } from "./elements.js";
import { elementToRing, isClosedLine } from "./polygon-tools.js";

export const MAX_SIDE = 4096;
export const FEATHER_MAX = 8;
const EPS = 1e-9;

const finite = (v) => Number.isFinite(v);
const num = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const positive = (v) => Number.isFinite(v) && v > 0;

export const isMaskImage = (el) => el?.type === "image" && !el.isDeleted && positive(el.width) && positive(el.height);

// Rectangle, ellipse, diamond, and a line or freehand stroke that closes on itself (or is marked as a polygon).
export function isMaskShape(el) {
  if (!el || el.isDeleted) return false;
  if (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond") return positive(el.width) && positive(el.height);
  return (el.type === "line" || el.type === "freedraw") && isClosedLine(el);
}

// Shoelace sum. Every outline runs the same way round, so overlapping shapes join into one clip instead of cancelling.
export function signedArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

// A shape's outline in scene units, rotation applied: { kind: "ellipse", cx, cy, rx, ry, angle } or
// { kind: "ring", points }. Null when the element is not a usable mask shape.
export function outlineOf(el) {
  if (!isMaskShape(el)) return null;
  if (el.type === "ellipse") {
    return { kind: "ellipse", cx: el.x + el.width / 2, cy: el.y + el.height / 2, rx: el.width / 2, ry: el.height / 2, angle: num(el.angle) };
  }
  const ring = elementToRing(el);
  if (!ring) return null;
  return { kind: "ring", points: signedArea(ring) < 0 ? [...ring].reverse() : ring };
}

const spin = (outline, about, angle) => {
  if (!angle) return outline;
  if (outline.kind === "ellipse") {
    const [cx, cy] = rotatePoint([outline.cx, outline.cy], about, angle);
    return { ...outline, cx, cy, angle: outline.angle + angle };
  }
  return { kind: "ring", points: outline.points.map((p) => rotatePoint(p, about, angle)) };
};

// [x1, y1, x2, y2] of an outline.
export function outlineBounds(outline) {
  if (outline.kind === "ellipse") {
    const cos = Math.cos(outline.angle);
    const sin = Math.sin(outline.angle);
    const hx = Math.sqrt((outline.rx * cos) ** 2 + (outline.ry * sin) ** 2);
    const hy = Math.sqrt((outline.rx * sin) ** 2 + (outline.ry * cos) ** 2);
    return [outline.cx - hx, outline.cy - hy, outline.cx + hx, outline.cy + hy];
  }
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of outline.points) {
    if (x < x1) x1 = x;
    if (y < y1) y1 = y;
    if (x > x2) x2 = x;
    if (y > y2) y2 = y;
  }
  return [x1, y1, x2, y2];
}

export function unionBounds(list) {
  let out = null;
  for (const b of list) {
    out = out ? [Math.min(out[0], b[0]), Math.min(out[1], b[1]), Math.max(out[2], b[2]), Math.max(out[3], b[3])] : [...b];
  }
  return out;
}

// ---- 2D matrices in canvas order [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f -------------------------

export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);

// Applies `second` after `first`.
export function matThen(first, second) {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = second;
  return [
    a2 * a1 + c2 * b1, b2 * a1 + d2 * b1,
    a2 * c1 + c2 * d1, b2 * c1 + d2 * d1,
    a2 * e1 + c2 * f1 + e2, b2 * e1 + d2 * f1 + f2,
  ];
}

export const matApply = ([a, b, c, d, e, f], [x, y]) => [a * x + c * y + e, b * x + d * y + f];

export function matRotateAbout(angle, [cx, cy]) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
}

// ---- image space ----------------------------------------------------------------------------------------------------

// The part of the picture the element shows, in the picture's own pixels: { x, y, width, height }.
export function shownPixels(image, natural) {
  const c = image?.crop;
  if (c && positive(c.width) && positive(c.height)) return { x: num(c.x), y: num(c.y), width: c.width, height: c.height };
  return { x: 0, y: 0, width: natural.width, height: natural.height };
}

const flipOf = (image) => [Array.isArray(image?.scale) && image.scale[0] < 0, Array.isArray(image?.scale) && image.scale[1] < 0];

// The element's unrotated frame -> pixels of the picture: its box onto the shown part of the picture, mirrored when the
// element is flipped.
export function localToPixel(image, natural) {
  const shown = shownPixels(image, natural);
  const [flipX, flipY] = flipOf(image);
  const kx = shown.width / image.width;
  const ky = shown.height / image.height;
  const ex = flipX ? shown.x + shown.width + image.x * kx : shown.x - image.x * kx;
  const ey = flipY ? shown.y + shown.height + image.y * ky : shown.y - image.y * ky;
  return [(flipX ? -1 : 1) * kx, 0, 0, (flipY ? -1 : 1) * ky, ex, ey];
}

// Scene units -> pixels of the picture: undoes the element's rotation about its centre, then localToPixel.
export function sceneToPixel(image, natural) {
  const unrotate = matRotateAbout(-num(image.angle), [image.x + image.width / 2, image.y + image.height / 2]);
  return matThen(unrotate, localToPixel(image, natural));
}

// Output size for a pixel region: { width, height, scale, capped }. The long side never passes `maxSide`.
export function outputSize(region, maxSide = MAX_SIDE) {
  const long = Math.max(region.width, region.height);
  const scale = long > maxSide ? maxSide / long : 1;
  return {
    width: Math.max(1, Math.round(region.width * scale)),
    height: Math.max(1, Math.round(region.height * scale)),
    scale,
    capped: scale < 1,
  };
}

export function clampFeather(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(FEATHER_MAX, Math.max(0, Math.round(n * 2) / 2));
}

// Everything the pack needs to mask `image` with `shapes` (elements): the outlines, the scene -> output-pixel matrix,
// the new box for the element, the pixel region and the output size. `natural` is the picture's own size. Null when the
// shapes do not overlap the shown picture.
export function planMask(image, shapes, natural, { feather = 0, maxSide = MAX_SIDE } = {}) {
  if (!isMaskImage(image) || !natural || !positive(natural.width) || !positive(natural.height)) return null;
  const outlines = (Array.isArray(shapes) ? shapes : []).map(outlineOf).filter(Boolean);
  if (!outlines.length) return null;
  const angle = num(image.angle);
  const center = [image.x + image.width / 2, image.y + image.height / 2];
  const local = unionBounds(outlines.map((o) => outlineBounds(spin(o, center, -angle))));
  const box = [
    Math.max(local[0], image.x), Math.max(local[1], image.y),
    Math.min(local[2], image.x + image.width), Math.min(local[3], image.y + image.height),
  ];
  if (!(box[2] - box[0] > EPS) || !(box[3] - box[1] > EPS)) return null;

  const [ax, ay] = matApply(localToPixel(image, natural), [box[0], box[1]]);
  const [bx, by] = matApply(localToPixel(image, natural), [box[2], box[3]]);
  const shown = shownPixels(image, natural);
  const u1 = Math.max(shown.x, Math.min(ax, bx));
  const v1 = Math.max(shown.y, Math.min(ay, by));
  const u2 = Math.min(shown.x + shown.width, Math.max(ax, bx));
  const v2 = Math.min(shown.y + shown.height, Math.max(ay, by));
  const region = { x: u1, y: v1, width: u2 - u1, height: v2 - v1 };
  if (!(region.width > EPS) || !(region.height > EPS)) return null;
  const out = outputSize(region, maxSide);

  // Scene units -> pixels of the new picture.
  const matrix = matThen(sceneToPixel(image, natural), [out.scale, 0, 0, out.scale, -region.x * out.scale, -region.y * out.scale]);

  // The new box keeps the element's angle: its centre is the middle of the clipped box, turned back into the scene.
  const lc = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
  const [cx, cy] = rotatePoint(lc, center, angle);
  const width = box[2] - box[0];
  const height = box[3] - box[1];
  return {
    outlines,
    matrix,
    region,
    out,
    feather: clampFeather(feather),
    box: { x: cx - width / 2, y: cy - height / 2, width, height },
  };
}

// What the element held before the mask, kept in customData.plexusMask. An older mask on the element stays: Remove mask
// then goes back to the picture as it was before the first one.
export function originalOf(image) {
  const kept = image?.customData?.plexusMask;
  if (kept && typeof kept === "object" && kept.fileId) return kept;
  return {
    fileId: image.fileId, x: image.x, y: image.y, width: image.width, height: image.height,
    crop: image.crop ?? null,
    firebaseUrl: typeof image.customData?.firebaseUrl === "string" ? image.customData.firebaseUrl : null,
  };
}

export const hasMask = (el) => el?.type === "image" && !el.isDeleted && !!el.customData?.plexusMask?.fileId;

// The element after masking: new file, clipped box, no crop (the new picture is already cropped). The old upload url goes,
// so Roam uploads the masked picture; the url stays in plexusMask for Remove mask.
export function maskedImage(image, plan, fileId) {
  const { firebaseUrl: _old, ...rest } = image.customData ?? {};
  return bump(image, {
    fileId,
    x: plan.box.x, y: plan.box.y, width: plan.box.width, height: plan.box.height,
    crop: null,
    customData: { ...rest, plexusMask: originalOf(image) },
  });
}

// The element with the picture and the box it had before the first mask. Null when it has no mask.
export function unmaskedImage(image) {
  if (!hasMask(image)) return null;
  const saved = image.customData.plexusMask;
  const { plexusMask: _gone, firebaseUrl: _masked, ...rest } = image.customData;
  if (typeof saved.firebaseUrl === "string" && saved.firebaseUrl) rest.firebaseUrl = saved.firebaseUrl;
  return bump(image, {
    fileId: saved.fileId,
    x: finite(saved.x) ? saved.x : image.x,
    y: finite(saved.y) ? saved.y : image.y,
    width: positive(saved.width) ? saved.width : image.width,
    height: positive(saved.height) ? saved.height : image.height,
    crop: saved.crop ?? null,
    customData: Object.keys(rest).length ? rest : undefined,
  });
}

// Points of an outline, for tests and the fallback polygon draw: an ellipse as `steps` points.
export function outlinePoints(outline, steps = 64) {
  if (outline.kind === "ring") return outline.points;
  const cos = Math.cos(outline.angle);
  const sin = Math.sin(outline.angle);
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const x = outline.rx * Math.cos(t);
    const y = outline.ry * Math.sin(t);
    pts.push([outline.cx + x * cos - y * sin, outline.cy + x * sin + y * cos]);
  }
  return pts;
}
