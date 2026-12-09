// Pure helpers for the quick look viewer and the embed resize handle. No DOM here.
import { WIDTH_MAX, WIDTH_MIN, clampWidth } from "./refdisplay.js";

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 8;
export const SHARP_ABOVE = 1.5;
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP = 10;
const FIT_MARGIN = 24;
const PAN_STEP = 60;

const finite = (n, d = 0) => (Number.isFinite(n) ? n : d);

export function clampZoom(scale, min = ZOOM_MIN, max = ZOOM_MAX) {
  const s = finite(Number(scale), 1);
  return Math.max(min, Math.min(max, s));
}

// The lowest zoom allowed: a quarter size, or the fit size when the picture is so large that fit is smaller.
export function zoomFloor(fitScale) {
  return Math.min(ZOOM_MIN, clampZoom(fitScale, 0.001, ZOOM_MAX));
}

// View { scale, tx, ty }: the picture's natural size times scale, its top-left at (tx, ty) inside the box.
export function fitView(box, img, margin = FIT_MARGIN) {
  const bw = Math.max(1, finite(box?.w, 1));
  const bh = Math.max(1, finite(box?.h, 1));
  const iw = Math.max(1, finite(img?.w, 1));
  const ih = Math.max(1, finite(img?.h, 1));
  const scale = clampZoom(Math.min(Math.max(1, bw - 2 * margin) / iw, Math.max(1, bh - 2 * margin) / ih), 0.001, ZOOM_MAX);
  return { scale, tx: (bw - iw * scale) / 2, ty: (bh - ih * scale) / 2 };
}

// Natural size (100%) centred in the box.
export function actualView(box, img) {
  const bw = Math.max(1, finite(box?.w, 1));
  const bh = Math.max(1, finite(box?.h, 1));
  const iw = Math.max(1, finite(img?.w, 1));
  const ih = Math.max(1, finite(img?.h, 1));
  return { scale: 1, tx: (bw - iw) / 2, ty: (bh - ih) / 2 };
}

// Zoom by a factor keeping the picture point under (px, py) fixed. floor is the lowest allowed scale.
export function zoomAt(view, factor, px, py, floor = ZOOM_MIN) {
  const f = finite(factor, 1);
  const from = clampZoom(view.scale, 0.001, ZOOM_MAX);
  const to = clampZoom(from * (f > 0 ? f : 1), floor, ZOOM_MAX);
  const k = to / from;
  return { scale: to, tx: finite(px) - (finite(px) - view.tx) * k, ty: finite(py) - (finite(py) - view.ty) * k };
}

export function panBy(view, dx, dy) {
  return { scale: view.scale, tx: view.tx + finite(dx), ty: view.ty + finite(dy) };
}

// Wheel delta -> zoom factor. A ctrl wheel (trackpad pinch) is steeper than a plain wheel.
export function wheelFactor(deltaY, deltaMode = 0, ctrl = false) {
  const dy = finite(deltaY) * (deltaMode === 1 ? 16 : deltaMode === 2 ? 100 : 1);
  return Math.exp(-dy * (ctrl ? 0.01 : 0.002));
}

// Two touch points -> { dist, cx, cy } for pinch zoom.
export function pinchState(a, b) {
  return { dist: Math.hypot(b.x - a.x, b.y - a.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
}

// Key -> viewer action. Returns null for keys the viewer leaves alone.
export function viewerKey(key, { shift = false } = {}) {
  switch (key) {
    case "Escape": return { type: "close" };
    case "+": case "=": return { type: "zoom", factor: 1.25 };
    case "-": case "_": return { type: "zoom", factor: 0.8 };
    case "0": return { type: "actual" };
    case "f": case "F": return { type: "fit" };
    case "ArrowLeft": return { type: "pan", dx: PAN_STEP * (shift ? 4 : 1), dy: 0 };
    case "ArrowRight": return { type: "pan", dx: -PAN_STEP * (shift ? 4 : 1), dy: 0 };
    case "ArrowUp": return { type: "pan", dx: 0, dy: PAN_STEP * (shift ? 4 : 1) };
    case "ArrowDown": return { type: "pan", dx: 0, dy: -PAN_STEP * (shift ? 4 : 1) };
    default: return null;
  }
}

// Whether the sharper image is worth fetching: zoomed past 150% of the cached picture's size.
export function wantsSharp(scale, alreadySharp = false) {
  return !alreadySharp && finite(scale) > SHARP_ABOVE;
}

// Pixel size of a PNG from its first 24 bytes (IHDR), divided by scale for a logical size. Null when not a PNG.
export function pngSize(bytes, scale = 1) {
  if (!bytes || bytes.length < 24) return null;
  if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) return null;
  const word = (i) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  const k = Number(scale) > 0 ? Number(scale) : 1;
  const w = word(16) / k;
  const h = word(20) / k;
  return w > 0 && h > 0 ? { w, h } : null;
}

// Resize width from a drag: the start width plus the horizontal travel, in range. Null when the numbers are bad.
export function dragWidth(startWidth, dx) {
  const start = Number(startWidth);
  if (!Number.isFinite(start) || start <= 0) return null;
  return clampWidth(start + finite(Number(dx)));
}

// Alt+Arrow resize: Left and Right change the width by 10 (50 with Shift), Up and Down by 40. Null for other keys.
export function keyWidth(startWidth, key, { shift = false } = {}) {
  const start = Number(startWidth);
  if (!Number.isFinite(start) || start <= 0) return null;
  const step = key === "ArrowRight" ? (shift ? 50 : 10) : key === "ArrowLeft" ? (shift ? -50 : -10) : key === "ArrowUp" ? 40 : key === "ArrowDown" ? -40 : 0;
  if (!step) return null;
  const next = clampWidth(start + step);
  return next === Math.round(start) ? null : next;
}

export { WIDTH_MAX, WIDTH_MIN };

// A long press that fires after ms unless the pointer moves more than slop or lifts. Timers are injected for tests.
export function createLongPress({ onFire, ms = LONG_PRESS_MS, slop = LONG_PRESS_SLOP, setT = (...a) => setTimeout(...a), clearT = (id) => clearTimeout(id) } = {}) {
  let timer = null;
  let origin = null;
  let fired = false;
  const cancel = () => {
    if (timer != null) clearT(timer);
    timer = null;
    origin = null;
  };
  return {
    start(x, y) {
      cancel();
      fired = false;
      origin = { x: finite(x), y: finite(y) };
      timer = setT(() => {
        timer = null;
        origin = null;
        fired = true;
        onFire?.();
      }, ms);
    },
    move(x, y) {
      if (!origin) return;
      if (Math.hypot(finite(x) - origin.x, finite(y) - origin.y) > slop) cancel();
    },
    end() {
      cancel();
    },
    // True once, right after a press fired: the click that follows the release must be swallowed.
    consumeFired() {
      const was = fired;
      fired = false;
      return was;
    },
    active: () => timer != null,
  };
}
