import { elementBounds, exportBounds, VIEW_EXPORT_PADDING } from "./scene.js";
import { VIEW_PAD_MAX } from "./refdisplay.js";

// The zoom lens on a drawing embed. All boxes are { x, y, w, h } in pixels of the full-drawing render, whose
// pixel (0, 0) is the export bounds' top-left corner less the export padding (the same mapping as viewPngCropRect).

export const LENS_STEP = 0.1;
export const PAD_KINDS = new Set(["area", "group", "frame"]);

const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);
export const clampT = (t) => Math.min(1, Math.max(0, finite(Number(t))));

// Where the shown region sits in the full render, and the size of that render. Null when the drawing is empty or
// the render does not match the drawing.
export function lensGeometry({ elements, appState, bbox, naturalWidth, naturalHeight, padding = VIEW_EXPORT_PADDING } = {}) {
  const cb = exportBounds(elements ?? [], appState);
  if (!cb || !Array.isArray(bbox) || !(naturalWidth > 0) || !(naturalHeight > 0)) return null;
  const ox = cb[0] - padding;
  const oy = cb[1] - padding;
  const x1 = Math.max(0, bbox[0] - ox);
  const y1 = Math.max(0, bbox[1] - oy);
  const x2 = Math.min(naturalWidth, bbox[2] - ox);
  const y2 = Math.min(naturalHeight, bbox[3] - oy);
  if (!(x2 > x1) || !(y2 > y1)) return null;
  return {
    origin: [ox, oy],
    region: { x: x1, y: y1, w: x2 - x1, h: y2 - y1 },
    whole: { x: 0, y: 0, w: naturalWidth, h: naturalHeight },
  };
}

const lerp = (a, b, t) => a + (b - a) * t;

// The box between the region (t = 0) and the whole drawing (t = 1), before it is fitted to the embed's shape.
export function lensBox(region, whole, t) {
  const k = clampT(t);
  const x1 = lerp(region.x, whole.x, k);
  const y1 = lerp(region.y, whole.y, k);
  const x2 = lerp(region.x + region.w, whole.x + whole.w, k);
  const y2 = lerp(region.y + region.h, whole.y + whole.h, k);
  return { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) };
}

// The view the embed shows at lens position t: the lens box grown to the embed's aspect ratio around its centre,
// then moved so its centre is `center` when one is given (a jump from the inset map), kept over the drawing.
export function lensView({ region, whole, t = 0, boxW, boxH, center = null } = {}) {
  if (!region || !whole) return null;
  const box = lensBox(region, whole, t);
  const aspect = boxW > 0 && boxH > 0 ? boxW / boxH : box.w / box.h;
  let w = box.w;
  let h = box.h;
  if (w / h < aspect) w = h * aspect;
  else h = w / aspect;
  let cx = box.x + box.w / 2;
  let cy = box.y + box.h / 2;
  if (center && Number.isFinite(center[0]) && Number.isFinite(center[1])) {
    cx = center[0];
    cy = center[1];
    const keep = (c, half, lo, hi) => (2 * half >= hi - lo ? (lo + hi) / 2 : Math.min(hi - half, Math.max(lo + half, c)));
    cx = keep(cx, w / 2, whole.x, whole.x + whole.w);
    cy = keep(cy, h / 2, whole.y, whole.y + whole.h);
  }
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

// CSS placement of the full render inside a boxW x boxH embed so that `view` fills the box.
export function lensPlacement({ view, boxW, boxH } = {}) {
  if (!view || !(view.w > 0) || !(boxW > 0) || !(boxH > 0)) return { left: 0, top: 0, scale: 1 };
  const scale = boxW / view.w;
  return { left: -view.x * scale, top: -view.y * scale, scale };
}

// The inset map: the whole render scaled into maxW x maxH, and the view as a box in map pixels.
export function mapLayout({ whole, view, maxW = 96, maxH = 72 } = {}) {
  if (!whole || !(whole.w > 0) || !(whole.h > 0)) return null;
  const k = Math.min(maxW / whole.w, maxH / whole.h);
  const w = Math.max(1, Math.round(whole.w * k));
  const h = Math.max(1, Math.round(whole.h * k));
  const box = view
    ? { x: (view.x - whole.x) * k, y: (view.y - whole.y) * k, w: view.w * k, h: view.h * k }
    : null;
  return { w, h, k, box };
}

// A click at (mx, my) map pixels as a centre in render pixels.
export function mapPointToCenter({ whole, k, mx, my } = {}) {
  if (!whole || !(k > 0)) return null;
  return [whole.x + finite(mx) / k, whole.y + finite(my) / k];
}

// Elements that carry a link, as boxes in render pixels, in scene order. Linear in the number of elements.
export function linkMarks(elements, origin, { cap = 200 } = {}) {
  const out = [];
  if (!Array.isArray(elements) || !origin) return out;
  for (const el of elements) {
    if (out.length >= cap) break;
    if (!el || el.isDeleted || typeof el.link !== "string" || !el.link.trim()) continue;
    const b = elementBounds(el);
    if (!b || !b.every(Number.isFinite)) continue;
    out.push({ id: el.id, link: el.link.trim(), x: b[0] - origin[0], y: b[1] - origin[1], w: Math.max(1, b[2] - b[0]), h: Math.max(1, b[3] - b[1]) });
  }
  return out;
}

// Marks that overlap the view, placed in embed pixels.
export function marksInView(marks, view, scale) {
  if (!Array.isArray(marks) || !view || !(scale > 0)) return [];
  const out = [];
  for (const m of marks) {
    if (m.x + m.w <= view.x || m.x >= view.x + view.w || m.y + m.h <= view.y || m.y >= view.y + view.h) continue;
    out.push({ ...m, left: (m.x - view.x) * scale, top: (m.y - view.y) * scale, width: m.w * scale, height: m.h * scale });
  }
  return out;
}

// The padding to store for a kept lens: the largest growth of the lens box past the region, added to the padding the
// region already has. Null when the shown kind takes no padding. whole is true when the lens is fully out.
export function keepPadding({ region, whole, t, kind, basePad = 10 } = {}) {
  const k = clampT(t);
  if (k >= 1) return { whole: true };
  if (!PAD_KINDS.has(kind) || !region || !whole) return null;
  const box = lensBox(region, whole, k);
  const grow = Math.max(region.x - box.x, region.y - box.y, box.x + box.w - (region.x + region.w), box.y + box.h - (region.y + region.h), 0);
  const base = Number.isInteger(basePad) ? basePad : 10;
  return { vpad: Math.min(VIEW_PAD_MAX, Math.max(0, Math.round(base + grow))) };
}

// The view picker rows: whole drawing, each frame, each saved region on the drawing. `current` marks the shown one.
export function viewChoices({ frames = [], regions = [], current = "region", cap = 200 } = {}) {
  const rows = [{ value: "region", label: "This region" }, { value: "whole", label: "Whole drawing" }];
  for (const f of frames) {
    if (rows.length >= cap) break;
    rows.push({ value: `frame:${f.id}`, label: `Frame: ${f.name}` });
  }
  for (const r of regions) {
    if (rows.length >= cap) break;
    rows.push({ value: `ref:${r.uid}`, label: `Region: ${r.label}` });
  }
  return rows.map((row) => ({ ...row, current: row.value === current }));
}

// Next index in a row of n items for an arrow or Home/End key; null for other keys.
export function rovingIndex(index, n, key) {
  if (!(n > 0)) return null;
  if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % n;
  if (key === "ArrowLeft" || key === "ArrowUp") return (index - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}
