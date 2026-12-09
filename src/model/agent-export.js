import { commonBounds, elementBounds, liveElements } from "./scene.js";

// Export options for px_export_image (CLI-21, CLI-22). Pure: no scene, no DOM.
export const DEFAULT_PADDING = 10;
export const MAX_PADDING = 200;
export const DEFAULT_SCALE = 2;
export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
export const MAX_EXPORT_IDS = 2000;

const fin = (v) => typeof v === "number" && Number.isFinite(v);

// { x, y, w, h } with w and h above 0, or null.
export function checkArea(area) {
  if (area === null || typeof area !== "object" || Array.isArray(area)) return null;
  const { x, y, w, h } = area;
  return fin(x) && fin(y) && fin(w) && fin(h) && w > 0 && h > 0 ? { x, y, w, h } : null;
}

// Ids of the live elements that touch the area (bound text follows its container). Linear in the element count.
export function idsInArea(elements, area) {
  const a = checkArea(area);
  if (!a) return [];
  const live = liveElements(elements);
  const keep = new Set();
  for (const el of live) {
    if (el.type === "text" && el.containerId) continue;
    const [x0, y0, x1, y1] = elementBounds(el);
    if (x1 >= a.x && x0 <= a.x + a.w && y1 >= a.y && y0 <= a.y + a.h) keep.add(el.id);
  }
  return live.filter((el) => keep.has(el.id) || (el.type === "text" && el.containerId && keep.has(el.containerId))).map((el) => el.id);
}

// Pixel size of a PNG of `elements` at `scale`, with `padding` on every side.
export function pngSize(elements, { scale = DEFAULT_SCALE, padding = DEFAULT_PADDING } = {}) {
  const b = commonBounds(elements);
  if (!b) return null;
  const width = Math.max(1, Math.ceil((b[2] - b[0] + 2 * padding) * scale));
  const height = Math.max(1, Math.ceil((b[3] - b[1] + 2 * padding) * scale));
  return { width, height, pixels: width * height };
}

// Lowers the scale in steps of 0.25 until the picture fits maxPixels (total) and maxWidth (one side), never below 1.
// { ok: true, scale, lowered, width, height, pixels } or { ok: false, pixels } when even scale 1 is too big.
export function fitScale(elements, { scale = DEFAULT_SCALE, padding = DEFAULT_PADDING, maxPixels = null, maxWidth = null } = {}) {
  let s = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
  const start = pngSize(elements, { scale: s, padding });
  if (!start) return { ok: false, pixels: 0, empty: true };
  const fits = (size) => (maxPixels === null || size.pixels <= maxPixels) && (maxWidth === null || Math.max(size.width, size.height) <= maxWidth);
  let size = start;
  while (!fits(size) && s > MIN_SCALE) {
    s = Math.max(MIN_SCALE, Math.round((s - 0.25) * 100) / 100);
    size = pngSize(elements, { scale: s, padding });
  }
  if (!fits(size)) return { ok: false, pixels: size.pixels, width: size.width, height: size.height };
  return { ok: true, scale: s, lowered: s < Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale)), ...size };
}
