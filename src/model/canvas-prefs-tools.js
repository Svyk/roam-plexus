// Pure helpers for the canvas preferences pack: zoom limits, inverted wheel zoom, refit policy and toolbar tint colours.
// Zoom is Excalidraw's factor (1 = 100%); limits come in as percents.

export const NATIVE_MIN_ZOOM = 0.1;
export const NATIVE_MAX_ZOOM = 30;
export const TINT_MODES = Object.freeze(["none", "colourful", "grey"]);
export const TINT_VARS = Object.freeze(["--island-bg-color", "--color-surface-lowest", "--color-surface-low", "--color-surface-mid", "--color-surface-high"]);

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const zoomOf = (state) => {
  const raw = typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value;
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
};

// Limits as factors. A bad or crossed pair falls back to the native range, so a typo never traps the zoom.
export function zoomLimits(minPct, maxPct) {
  const lo = clamp(num(minPct, 10) / 100, NATIVE_MIN_ZOOM, 1);
  const hi = clamp(num(maxPct, 3000) / 100, 1, NATIVE_MAX_ZOOM);
  return lo <= hi ? { lo, hi } : { lo: NATIVE_MIN_ZOOM, hi: NATIVE_MAX_ZOOM };
}

export const limitsAreNative = (minPct, maxPct) => {
  const { lo, hi } = zoomLimits(minPct, maxPct);
  return lo <= NATIVE_MIN_ZOOM + 1e-9 && hi >= NATIVE_MAX_ZOOM - 1e-9;
};

// Moves the zoom to `next` and keeps the scene point under the viewport point (px, py) where it was.
function zoomKeeping(state, next, px, py) {
  const zoom = zoomOf(state);
  const scrollX = num(state?.scrollX);
  const scrollY = num(state?.scrollY);
  const sceneX = px / zoom - scrollX;
  const sceneY = py / zoom - scrollY;
  return { zoom: { value: next }, scrollX: px / next - sceneX, scrollY: py / next - sceneY };
}

// Patch that brings the zoom back inside the limits around the viewport centre, or null when it is already inside.
export function clampZoomPatch(state, minPct, maxPct) {
  const { lo, hi } = zoomLimits(minPct, maxPct);
  const zoom = zoomOf(state);
  const next = clamp(zoom, lo, hi);
  if (Math.abs(next - zoom) < 1e-9) return null;
  return zoomKeeping(state, next, num(state?.width) / 2, num(state?.height) / 2);
}

// Ctrl/Cmd wheel zoom with the direction reversed. The step is Excalidraw's own: delta capped at 10, divided by 100.
// The point under the cursor stays put. deltaY must already be in pixels.
export function invertedWheelPatch(state, clientX, clientY, deltaY, { minPct = 10, maxPct = 3000 } = {}) {
  const delta = clamp(num(deltaY), -10, 10);
  if (!delta || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const { lo, hi } = zoomLimits(minPct, maxPct);
  const zoom = zoomOf(state);
  const next = clamp(zoom + delta / 100, lo, hi);
  if (Math.abs(next - zoom) < 1e-9) return null;
  return zoomKeeping(state, next, clientX - num(state?.offsetLeft), clientY - num(state?.offsetTop));
}

export const viewOf = (state) => ({ scrollX: num(state?.scrollX), scrollY: num(state?.scrollY), zoom: zoomOf(state) });

export function viewMoved(base, state, eps = 0.5) {
  if (!base) return true;
  const now = viewOf(state);
  return Math.abs(now.scrollX - base.scrollX) > eps || Math.abs(now.scrollY - base.scrollY) > eps || Math.abs(now.zoom - base.zoom) > 1e-6;
}

// Refit only when the person has not panned or zoomed since the last fit (or since the drawing opened).
export const shouldRefit = ({ enabled, base, state }) => !!enabled && !!base && !viewMoved(base, state);

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RGB = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?))?\s*\)$/i;

export function parseColour(value) {
  const s = String(value ?? "").trim();
  if (HEX.test(s)) {
    const h = s.slice(1);
    const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  }
  const m = RGB.exec(s);
  if (m) {
    const alpha = m[4] == null ? 1 : m[4].endsWith("%") ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
    if (alpha === 0) return null;
    return [m[1], m[2], m[3]].map((n) => clamp(Number(n), 0, 255));
  }
  return null;
}

export function rgbToHsl([r, g, b]) {
  const R = r / 255;
  const G = g / 255;
  const B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === R) h = ((G - B) / d) % 6;
  else if (max === G) h = (B - R) / d + 2;
  else h = (R - G) / d + 4;
  return { h: (h * 60 + 360) % 360, s: clamp(s, 0, 1), l };
}

export function hslToHex({ h, s, l }) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round(clamp(v + m, 0, 1) * 255).toString(16).padStart(2, "0")).join("")}`;
}

const LIGHT = { "--island-bg-color": 0.96, "--color-surface-lowest": 0.98, "--color-surface-low": 0.95, "--color-surface-mid": 0.91, "--color-surface-high": 0.86 };
const DARK = { "--island-bg-color": 0.17, "--color-surface-lowest": 0.12, "--color-surface-low": 0.15, "--color-surface-mid": 0.2, "--color-surface-high": 0.25 };

// CSS variables for the native toolbar and panels, tinted from the scene background colour.
// Light themes get pale surfaces and dark themes dark ones, so the native text stays readable. null means "set nothing".
export function tintVars(background, mode, { dark = false } = {}) {
  if (mode !== "colourful" && mode !== "grey") return null;
  const rgb = parseColour(background);
  if (!rgb) return null;
  const { h, s } = rgbToHsl(rgb);
  const sat = mode === "grey" || s < 0.05 ? 0 : clamp(s * 0.9, 0.25, 0.55);
  const levels = dark ? DARK : LIGHT;
  const out = {};
  for (const name of TINT_VARS) out[name] = hslToHex({ h, s: sat, l: levels[name] });
  return out;
}

export const tintModeOf = (value) => (TINT_MODES.includes(value) ? value : "none");

// Highest zoom for a fit, as a factor, from the "Fit zoom limit (%)" setting. Anything unusable means 100%.
export const fitZoomFactor = (value) => clamp(Math.round(num(value, 100)), 10, 3000) / 100;

// The canvas theme to switch to after Roam's theme changed while a drawing is open, or null for "leave it".
// Only a real flip of the host counts, so a theme the person picked inside the canvas stays until Roam flips again.
export function themeFlip({ enabled, lastDark, nowDark, appTheme }) {
  if (!enabled || !!lastDark === !!nowDark) return null;
  const want = nowDark ? "dark" : "light";
  return appTheme === want ? null : want;
}
