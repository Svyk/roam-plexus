// Pen presets: pure data, patches, taper profiles, smoothing and toolbar slot planning.
// No DOM, no Roam. Optional fields (strokeStyle, taper, smooth, streamline, easing) are omitted when at their defaults so existing stored
// presets keep their compact shape.
import { absPoints, withAbsPoints } from "./elements.js";

export const MAX_CUSTOM = 12;
export const STORAGE_KEY = "plexus-pens";
export const OVERRIDES_STORAGE_KEY = "plexus-pen-overrides";
export const PENS_CHANGE_EVENT = "plexus-pens-change";

export const STROKE_STYLES = Object.freeze(["solid", "dashed", "dotted"]);
export const TAPER_PROFILES = Object.freeze(["none", "start", "end", "both", "thick-thin-thick"]);
export const SMOOTH_MODES = Object.freeze(["off", "light", "strong"]);

export const EASINGS = Object.freeze(["linear", "easeIn", "easeOut", "easeInOut", "easeInSine", "easeOutSine"]);
export const POST_MARK = "plexusPenPost";

export const MAX_TOOLBAR_PENS = 5;
export const DEFAULT_TOOLBAR_PENS = "fine,pen,marker";
export const MAX_SMOOTH_POINTS = 512;

export const BUILTIN_PENS = Object.freeze([
  { id: "fine", label: "Fine liner", strokeWidth: 1, opacity: 100, color: null },
  { id: "pen", label: "Pen", strokeWidth: 2, opacity: 100, color: null },
  { id: "marker", label: "Marker", strokeWidth: 4, opacity: 100, color: null },
  { id: "brush", label: "Brush", strokeWidth: 8, opacity: 100, color: null },
  { id: "pencil", label: "Pencil", strokeWidth: 1, opacity: 60, color: null },
  { id: "highlighter", label: "Highlighter", strokeWidth: 8, opacity: 40, color: "#ffd43b" },
].map((p) => Object.freeze(p)));

const BUILTIN_IDS = new Set(BUILTIN_PENS.map((p) => p.id));
const SHORT_BUILTINS = Object.freeze({
  fine: "Fine",
  pen: "Pen",
  marker: "Marker",
  brush: "Brush",
  pencil: "Pencil",
  highlighter: "Highlight",
});

const num = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};
const colour = (v) => (typeof v === "string" && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : null);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export const strokeStyleOf = (v) => (STROKE_STYLES.includes(v) ? v : "solid");
export const taperOf = (v) => (TAPER_PROFILES.includes(v) ? v : "none");
export const smoothOf = (v) => (SMOOTH_MODES.includes(v) ? v : "off");
export const easingOf = (v) => (EASINGS.includes(v) ? v : "linear");
export const streamlineOf = (v) => num(v, 0, 1, 0);
export const isBuiltinPen = (id) => BUILTIN_IDS.has(id);

// Rebuilds a preset from untrusted data; null when it has no usable id or label.
export function cleanPreset(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const label = typeof raw.label === "string" ? raw.label.trim().slice(0, 30) : "";
  if (!id || !label) return null;
  const out = {
    id: id.slice(0, 60), label,
    strokeWidth: num(raw.strokeWidth, 0.5, 40, 2),
    opacity: num(raw.opacity, 0, 100, 100),
    color: colour(raw.color),
  };
  const strokeStyle = strokeStyleOf(raw.strokeStyle);
  const taper = taperOf(raw.taper);
  const smooth = smoothOf(raw.smooth);
  if (strokeStyle !== "solid") out.strokeStyle = strokeStyle;
  if (taper !== "none") out.taper = taper;
  if (smooth !== "off") out.smooth = smooth;
  const streamline = streamlineOf(raw.streamline);
  const easing = easingOf(raw.easing);
  if (streamline > 0) out.streamline = streamline;
  if (easing !== "linear") out.easing = easing;
  return out;
}

// Built-in pens (with optional saved overrides merged by id), followed by custom pens.
export function allPens(custom = [], overrides = null) {
  const ov = overrides && typeof overrides === "object" && !Array.isArray(overrides) ? overrides : null;
  const builtins = ov
    ? BUILTIN_PENS.map((b) => {
      const patch = ov[b.id];
      return patch ? (cleanPreset({ ...b, ...patch, id: b.id }) ?? b) : b;
    })
    : BUILTIN_PENS;
  return [...builtins, ...(Array.isArray(custom) ? custom : [])];
}

export const findPen = (id, custom = [], overrides = null) => allPens(custom, overrides).find((p) => p.id === id) ?? null;

// `stash` is values kept from before the first pen; a colourless or default-style preset puts the stashed value back.
export function appStatePatch(preset, stash = null) {
  if (!preset) return null;
  const patch = {
    currentItemStrokeWidth: preset.strokeWidth,
    currentItemOpacity: preset.opacity,
  };
  const ink = preset.color ?? stash?.currentItemStrokeColor;
  if (ink) patch.currentItemStrokeColor = ink;
  if (preset.strokeStyle && STROKE_STYLES.includes(preset.strokeStyle)) {
    patch.currentItemStrokeStyle = preset.strokeStyle;
  } else if (stash?.currentItemStrokeStyle) {
    patch.currentItemStrokeStyle = stash.currentItemStrokeStyle;
  }
  return patch;
}

export const STASH_KEYS = ["currentItemStrokeWidth", "currentItemOpacity", "currentItemStrokeColor", "currentItemStrokeStyle"];

// The current-item values a pen overrides, read from the editor state; undefined entries are left out.
export function takeStash(state) {
  const out = {};
  for (const k of STASH_KEYS) if (state?.[k] !== undefined) out[k] = state[k];
  return out;
}

export function strokePatch(el, preset) {
  if (!preset || el?.type !== "freedraw" || el.locked || el.isDeleted) return null;
  const patch = { strokeWidth: preset.strokeWidth, opacity: preset.opacity };
  if (preset.color) patch.strokeColor = preset.color;
  if (preset.strokeStyle && STROKE_STYLES.includes(preset.strokeStyle)) patch.strokeStyle = preset.strokeStyle;
  const taper = taperOf(preset.taper);
  if (taper !== "none" && Array.isArray(el.points) && el.points.length >= 2) {
    patch.pressures = taperPressures(taper, absPoints(el));
    patch.simulatePressure = false;
  }
  return patch;
}

export const slug = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

// The current-item style of an editor, as a custom preset named `name`. Null for an empty name.
export function presetFromState(state, name) {
  const label = String(name ?? "").trim().slice(0, 30);
  const s = slug(label);
  if (!s) return null;
  const out = {
    id: `custom-${s}`, label,
    strokeWidth: num(state?.currentItemStrokeWidth, 0.5, 40, 2),
    opacity: num(state?.currentItemOpacity, 0, 100, 100),
    color: colour(state?.currentItemStrokeColor),
  };
  const style = strokeStyleOf(state?.currentItemStrokeStyle);
  if (style !== "solid") out.strokeStyle = style;
  return out;
}

// Adds or replaces (same id) and keeps the newest MAX_CUSTOM. Never mutates the input.
export function mergeCustom(list, preset) {
  const clean = cleanPreset(preset);
  const base = (Array.isArray(list) ? list : []).filter((p) => p.id !== clean?.id);
  return (clean ? [...base, clean] : base).slice(-MAX_CUSTOM);
}

export const removeCustom = (list, id) => (Array.isArray(list) ? list : []).filter((p) => p.id !== id);

export function clashesBuiltin(label, excludeId = null) {
  const l = String(label ?? "").trim().toLowerCase();
  return BUILTIN_PENS.some((p) => p.id !== excludeId && p.label.toLowerCase() === l);
}

// Bad JSON or a wrong shape gives []; bad entries are dropped, duplicates by id keep the first, the cap applies.
export function parseStored(text) {
  let data;
  try { data = JSON.parse(text); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of data) {
    const p = cleanPreset(raw);
    if (!p || seen.has(p.id) || BUILTIN_IDS.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out.slice(0, MAX_CUSTOM);
}

export const serialize = (list) => JSON.stringify((Array.isArray(list) ? list : []).slice(-MAX_CUSTOM));

// Built-in pen overrides stored as a JSON map { [builtinId]: preset }.
export function parseOverrides(text) {
  let data;
  try { data = JSON.parse(text); } catch { return {}; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out = {};
  for (const [id, raw] of Object.entries(data)) {
    if (!BUILTIN_IDS.has(id)) continue;
    const base = BUILTIN_PENS.find((b) => b.id === id);
    const clean = cleanPreset({ ...base, ...raw, id });
    if (clean) out[id] = clean;
  }
  return out;
}

export const serializeOverrides = (map) => JSON.stringify(map && typeof map === "object" && !Array.isArray(map) ? map : {});

export function mergeOverride(map, preset) {
  const base = map && typeof map === "object" && !Array.isArray(map) ? { ...map } : {};
  if (!preset || !BUILTIN_IDS.has(preset.id)) return base;
  const clean = cleanPreset(preset);
  if (clean) base[clean.id] = clean;
  return base;
}

export function clearOverride(map, id) {
  const base = map && typeof map === "object" && !Array.isArray(map) ? { ...map } : {};
  delete base[id];
  return base;
}

export const PEN_OPEN_MODES = Object.freeze(["never", "touch", "always"]);

// Whether a drawing should open with pen mode on. `touch` means the device reports a coarse pointer or a pen.
export function wantsPenOnOpen(mode, { coarse = false, pen = false } = {}) {
  if (mode === "always") return true;
  if (mode === "touch") return !!coarse || !!pen;
  return false;
}

// ---- Taper profiles -------------------------------------------------------------------------------------------------

const MIN_TAPER = 0.05;
const TAPER_SPAN = 0.4;
const EPS = 1e-9;

// Pressure in [MIN_TAPER, 1] along normalized arc length u in [0, 1].
// start: thin at start, full through end. end: full at start, thin at end.
// both: thin at both ends, thickest in the middle. thick-thin-thick: thick at both ends, thin in the middle.
export function taperPressureAt(profile, u) {
  const t = clamp(Number.isFinite(u) ? u : 0, 0, 1);
  switch (taperOf(profile)) {
    case "start": {
      const k = Math.min(1, t / TAPER_SPAN);
      return MIN_TAPER + (1 - MIN_TAPER) * (k * (2 - k));
    }
    case "end": {
      const k = Math.min(1, (1 - t) / TAPER_SPAN);
      return MIN_TAPER + (1 - MIN_TAPER) * (k * (2 - k));
    }
    case "both":
      return MIN_TAPER + (1 - MIN_TAPER) * Math.sin(Math.PI * t);
    case "thick-thin-thick":
      return 1 - (1 - MIN_TAPER) * Math.sin(Math.PI * t);
    default:
      return 0.5;
  }
}

export function taperPressures(profile, pts) {
  if (!Array.isArray(pts) || !pts.length) return [];
  if (pts.length === 1) return [taperPressureAt(profile, 0.5)];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) total += dist(pts[i], pts[i - 1]);
  let run = 0;
  return pts.map((p, i) => {
    if (i > 0) run += dist(p, pts[i - 1]);
    const u = total > EPS ? run / total : i / (pts.length - 1);
    return taperPressureAt(profile, u);
  });
}

// ---- Stroke smoothing -----------------------------------------------------------------------------------------------

function movingAverageOnce(pts) {
  const n = pts.length;
  if (n < 3) return pts.map((p) => [p[0], p[1]]);
  const out = [[pts[0][0], pts[0][1]]];
  for (let i = 1; i < n - 1; i += 1) {
    out.push([
      0.25 * pts[i - 1][0] + 0.5 * pts[i][0] + 0.25 * pts[i + 1][0],
      0.25 * pts[i - 1][1] + 0.5 * pts[i][1] + 0.25 * pts[i + 1][1],
    ]);
  }
  out.push([pts[n - 1][0], pts[n - 1][1]]);
  return out;
}

function chaikinOnce(pts) {
  const n = pts.length;
  if (n < 3) return pts.map((p) => [p[0], p[1]]);
  const out = [[pts[0][0], pts[0][1]]];
  for (let i = 0; i < n - 1; i += 1) {
    const a = pts[i];
    const b = pts[i + 1];
    if (i > 0) out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
    if (i < n - 2) out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
  }
  out.push([pts[n - 1][0], pts[n - 1][1]]);
  return out;
}

function capPoints(pts, maxPoints) {
  const cap = Math.max(2, Math.floor(Number(maxPoints) || MAX_SMOOTH_POINTS));
  if (pts.length <= cap) return pts;
  const out = [[pts[0][0], pts[0][1]]];
  const lastIdx = pts.length - 1;
  for (let i = 1; i < cap - 1; i += 1) {
    const idx = Math.round((i * lastIdx) / (cap - 1));
    out.push([pts[idx][0], pts[idx][1]]);
  }
  out.push([pts[lastIdx][0], pts[lastIdx][1]]);
  return out;
}

// Endpoint-preserving smoothing with a hard point-count cap. Never mutates the input.
export function smoothPoints(points, mode, { maxPoints = MAX_SMOOTH_POINTS } = {}) {
  if (!Array.isArray(points) || points.length === 0) return [];
  const valid = points.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [p[0], p[1]]);
  if (valid.length < 3) return valid;
  const m = smoothOf(mode);
  if (m === "off") return valid;
  const cap = Math.max(3, Math.floor(Number(maxPoints) || MAX_SMOOTH_POINTS));
  let cur = valid;
  if (m === "light") {
    cur = movingAverageOnce(cur);
    cur = cur.length * 2 <= cap ? chaikinOnce(cur) : movingAverageOnce(cur);
  } else {
    cur = movingAverageOnce(movingAverageOnce(cur));
    for (let k = 0; k < 2; k += 1) {
      cur = cur.length * 2 <= cap ? chaikinOnce(cur) : movingAverageOnce(cur);
    }
  }
  return capPoints(cur, cap);
}

function resamplePressures(pressures, count) {
  if (!Array.isArray(pressures) || !pressures.length || count <= 0) return [];
  if (pressures.length === count) return [...pressures];
  if (count === 1) return [pressures[0]];
  const out = [];
  const last = pressures.length - 1;
  for (let i = 0; i < count; i += 1) {
    const pos = (i * last) / (count - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(last, Math.ceil(pos));
    const f = pos - lo;
    out.push(pressures[lo] * (1 - f) + pressures[hi] * f);
  }
  return out;
}

// ---- Easing, streamline, simulated pressure ------------------------------------------------------------------------

const EASE_FNS = {
  linear: (t) => t,
  easeIn: (t) => t * t,
  easeOut: (t) => 1 - (1 - t) * (1 - t),
  easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t)),
  easeInSine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  easeOutSine: (t) => Math.sin((t * Math.PI) / 2),
};

export const easeOf = (name) => {
  const f = EASE_FNS[easingOf(name)];
  return (t) => f(clamp(Number.isFinite(t) ? t : 0, 0, 1));
};

// Exponential moving average over the raw points; the true last point is appended so the stroke ends at the pen lift.
export function streamlinePoints(points, streamline) {
  const pts = (Array.isArray(points) ? points : []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const k = 1 - streamlineOf(streamline) * 0.9;
  if (pts.length < 2) return pts.map((p) => [p[0], p[1]]);
  const out = [[pts[0][0], pts[0][1]]];
  for (let i = 1; i < pts.length; i += 1) {
    const prev = out[i - 1];
    out.push([prev[0] + (pts[i][0] - prev[0]) * k, prev[1] + (pts[i][1] - prev[1]) * k]);
  }
  const last = pts[pts.length - 1];
  const tail = out[out.length - 1];
  if (Math.abs(tail[0] - last[0]) > EPS || Math.abs(tail[1] - last[1]) > EPS) out.push([last[0], last[1]]);
  return out;
}

function simulatedPressures(pts) {
  const n = pts.length;
  if (n === 0) return [];
  if (n === 1) return [0.7];
  const seg = [];
  for (let i = 1; i < n; i += 1) seg.push(dist(pts[i], pts[i - 1]));
  const mean = seg.reduce((a, b) => a + b, 0) / seg.length || 1;
  let prev = null;
  return pts.map((_, i) => {
    const v = seg[Math.min(i, seg.length - 1)] / mean;
    const raw = clamp(1 - 0.35 * v, 0.2, 1);
    prev = prev === null ? raw : prev * 0.5 + raw * 0.5;
    return prev;
  });
}

// Per-point pressure in [0, 1]: real pressures (`base`) when present, else speed-based when `simulate`, else neutral 1;
// mapped through the easing curve, then multiplied by the taper profile.
export function strokePressures(points, { easing = "linear", simulate = false, taper = "none", base = null } = {}) {
  const pts = Array.isArray(points) ? points : [];
  if (!pts.length) return [];
  const ease = easeOf(easing);
  let raw;
  if (Array.isArray(base) && base.length) raw = resamplePressures(base, pts.length);
  else if (simulate) raw = simulatedPressures(pts);
  else raw = pts.map(() => 1);
  const tp = taperOf(taper) !== "none" ? taperPressures(taper, pts) : null;
  return raw.map((r, i) => clamp(ease(clamp(Number.isFinite(r) ? r : 1, 0, 1)) * (tp ? tp[i] : 1), 0, 1));
}

export const needsPostProcess = (pen) => !!pen && (taperOf(pen.taper) !== "none" || smoothOf(pen.smooth) !== "off"
  || streamlineOf(pen.streamline) > 0 || easingOf(pen.easing) !== "linear");

// Patch for a newly finished freedraw element drawn with `pen` active. Null when nothing should change or the stroke is
// already marked processed. Order: streamline, smoothing, pressures (easing x taper).
export function postProcessStroke(el, pen) {
  if (!el || el.type !== "freedraw" || el.locked || el.isDeleted || !needsPostProcess(pen)) return null;
  if (!Array.isArray(el.points) || el.points.length < 2 || el.customData?.[POST_MARK]) return null;
  const taper = taperOf(pen.taper);
  const smooth = smoothOf(pen.smooth);
  const streamline = streamlineOf(pen.streamline);
  const easing = easingOf(pen.easing);
  let pts = absPoints(el);
  const patch = {};
  if (streamline > 0) pts = streamlinePoints(pts, streamline);
  if (smooth !== "off" && pts.length >= 3) pts = smoothPoints(pts, smooth);
  else if (pts.length > MAX_SMOOTH_POINTS) pts = capPoints(pts, MAX_SMOOTH_POINTS);
  if (streamline > 0 || (smooth !== "off" && pts.length >= 3) || pts.length !== el.points.length) Object.assign(patch, withAbsPoints(el, pts));
  const real = Array.isArray(el.pressures) && el.pressures.length && el.simulatePressure === false ? el.pressures : null;
  if (taper !== "none" || easing !== "linear") {
    patch.pressures = strokePressures(pts, { easing, taper, base: real, simulate: !real && easing !== "linear" });
    patch.simulatePressure = false;
  } else if ("points" in patch && Array.isArray(el.pressures) && el.pressures.length) {
    patch.pressures = resamplePressures(el.pressures, pts.length);
  }
  if (!Object.keys(patch).length) return null;
  patch.customData = { ...(el.customData ?? {}), [POST_MARK]: 1 };
  return patch;
}

// ---- Live preview SVG (uses the same taperPressures code) -----------------------------------------------------------

const fmt = (n) => String(Math.round(n * 100) / 100);

// Draws a smooth S-curve ribbon in an SVG using taperPressures so the pen editor preview matches the canvas stroke.
export function previewStrokeSvg(pen, { width = 240, height = 56 } = {}) {
  const p = pen ?? {};
  const sw = clamp(Number(p.strokeWidth) || 2, 0.5, 40);
  const opacity = clamp(Number(p.opacity ?? 100), 0, 100) / 100;
  const color = colour(p.color) ?? "currentColor";
  const style = strokeStyleOf(p.strokeStyle);
  const taper = taperOf(p.taper);
  const streamline = streamlineOf(p.streamline);
  const easing = easingOf(p.easing);

  const steps = 40;
  const padX = 18;
  const midY = height / 2;
  const amp = Math.max(6, Math.min(14, height * 0.24));
  let pts = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = padX + (width - 2 * padX) * t;
    const y = midY - Math.sin(t * Math.PI * 2) * amp;
    // Jitter the sample so steadiness shows in the preview; streamlining flattens it.
    pts.push([x, streamline > 0 ? y + (i % 2 ? 1 : -1) * Math.min(4, amp * 0.3) : y]);
  }
  if (streamline > 0) pts = streamlinePoints(pts, streamline);
  const shaped = taper !== "none" || easing !== "linear";
  const pressures = shaped ? strokePressures(pts, { easing, simulate: easing !== "linear", taper }) : pts.map(() => 1);
  const displayWidth = Math.min(18, Math.max(1.5, sw * 1.4));

  // For dashed/dotted or untapered strokes, a stroked path shows the dash pattern cleanly; tapered solid strokes use
  // the variable-width polygon outline built directly from taperPressures.
  if (style !== "solid") {
    const dash = style === "dotted" ? `${fmt(Math.max(1, displayWidth * 0.8))} ${fmt(Math.max(3, displayWidth * 1.8))}` : `${fmt(Math.max(6, displayWidth * 2.4))} ${fmt(Math.max(4, displayWidth * 1.6))}`;
    const d = pts.map((pt, i) => `${i === 0 ? "M" : "L"}${fmt(pt[0])} ${fmt(pt[1])}`).join(" ");
    const segs = [];
    if (shaped) {
      for (let i = 1; i < pts.length; i += 1) {
        const pr = (pressures[i - 1] + pressures[i]) / 2;
        const w = Math.max(0.6, displayWidth * pr);
        segs.push(`<line x1="${fmt(pts[i - 1][0])}" y1="${fmt(pts[i - 1][1])}" x2="${fmt(pts[i][0])}" y2="${fmt(pts[i][1])}" stroke="${color}" stroke-width="${fmt(w)}" stroke-linecap="round" stroke-dasharray="${dash}" opacity="${fmt(opacity)}" />`);
      }
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">${segs.join("")}</svg>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><path d="${d}" fill="none" stroke="${color}" stroke-width="${fmt(displayWidth)}" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="${dash}" opacity="${fmt(opacity)}" /></svg>`;
  }

  const left = [];
  const right = [];
  for (let i = 0; i < pts.length; i += 1) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dy = next[1] - prev[1];
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const half = Math.max(0.4, (displayWidth * (shaped ? pressures[i] : 0.5)) / 1);
    left.push([pts[i][0] + nx * half, pts[i][1] + ny * half]);
    right.push([pts[i][0] - nx * half, pts[i][1] - ny * half]);
  }
  const outline = [...left, ...right.reverse()];
  const d = `${outline.map((pt, i) => `${i === 0 ? "M" : "L"}${fmt(pt[0])} ${fmt(pt[1])}`).join(" ")} Z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><path d="${d}" fill="${color}" opacity="${fmt(opacity)}" /></svg>`;
}

// ---- Toolbar pen slot planning --------------------------------------------------------------------------------------

export function shortPenName(label, id = "") {
  if (id && SHORT_BUILTINS[id]) return SHORT_BUILTINS[id];
  const clean = String(label ?? "").trim();
  if (!clean) return "Pen";
  if (clean.length <= 10) return clean;
  const first = clean.split(/\s+/)[0];
  return (first.length >= 2 && first.length <= 10 ? first : clean.slice(0, 9).trimEnd() + "…");
}

// Parses the `toolbar-pens` setting (comma list of pen ids). Null/undefined falls back to the first 3 built-ins; an
// explicit empty string means the user removed all pen slots.
export function parseToolbarPens(raw, max = MAX_TOOLBAR_PENS) {
  const src = raw == null ? DEFAULT_TOOLBAR_PENS : raw;
  const list = Array.isArray(src) ? src : String(src).split(",");
  const seen = new Set();
  const out = [];
  for (const part of list) {
    const id = String(part ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

export function serializeToolbarPens(ids, max = MAX_TOOLBAR_PENS) {
  return parseToolbarPens(Array.isArray(ids) ? ids : [], max).join(",");
}

export function penHint(pen) {
  const bits = [`width ${pen?.strokeWidth ?? 2}`];
  if (Number.isFinite(pen?.opacity) && pen.opacity < 100) bits.push(`${Math.round(pen.opacity)}%`);
  const style = strokeStyleOf(pen?.strokeStyle);
  if (style !== "solid") bits.push(style);
  const taper = taperOf(pen?.taper);
  if (taper !== "none") bits.push(`taper ${taper}`);
  const smooth = smoothOf(pen?.smooth);
  if (smooth !== "off") bits.push(`smooth ${smooth}`);
  if (streamlineOf(pen?.streamline) > 0) bits.push("steady");
  const easing = easingOf(pen?.easing);
  if (easing !== "linear") bits.push(easing);
  return `Freehand pen (${bits.join(", ")})`.slice(0, 59);
}

// Resolves toolbar pen slots from the setting string and the available pen list, capping at max (5).
export function planToolbarPens(settingRaw, pens = BUILTIN_PENS, { max = MAX_TOOLBAR_PENS } = {}) {
  const ids = parseToolbarPens(settingRaw, max);
  const byId = new Map((Array.isArray(pens) ? pens : []).map((p) => [p.id, p]));
  const out = [];
  for (const id of ids) {
    const pen = byId.get(id);
    if (!pen) continue;
    out.push({
      id: pen.id,
      key: `pen:${pen.id}`,
      group: "pens",
      label: pen.label,
      short: shortPenName(pen.label, pen.id),
      hint: penHint(pen),
      color: pen.color,
      strokeWidth: pen.strokeWidth,
      opacity: pen.opacity,
      strokeStyle: strokeStyleOf(pen.strokeStyle),
      taper: taperOf(pen.taper),
      smooth: smoothOf(pen.smooth),
      pen,
    });
    if (out.length >= max) break;
  }
  return out;
}

export function addToolbarPen(ids, penId, max = MAX_TOOLBAR_PENS) {
  const list = parseToolbarPens(ids, max);
  const clean = String(penId ?? "").trim();
  if (!clean) return { ids: list, added: false, reason: "invalid" };
  if (list.includes(clean)) return { ids: list, added: false, reason: "duplicate" };
  if (list.length >= max) return { ids: list, added: false, reason: "full" };
  return { ids: [...list, clean], added: true, reason: null };
}

export function removeToolbarPen(ids, penId) {
  const list = parseToolbarPens(ids);
  return list.filter((id) => id !== penId);
}

export function replaceToolbarPen(ids, oldId, newId, max = MAX_TOOLBAR_PENS) {
  const list = parseToolbarPens(ids, max);
  const clean = String(newId ?? "").trim();
  if (!clean) return list;
  const at = list.indexOf(oldId);
  if (at < 0) return list;
  const next = list.filter((id, i) => i === at || id !== clean);
  const target = next.indexOf(oldId);
  next[target] = clean;
  return next.slice(0, max);
}
