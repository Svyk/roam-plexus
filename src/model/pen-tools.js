// Pen presets: pure data and patches. A preset is { id, label, strokeWidth, opacity, color }.
// Freehand strokes ignore stroke style and roughness in Excalidraw 0.18, so presets carry neither.
export const MAX_CUSTOM = 12;
export const STORAGE_KEY = "plexus-pens";

export const BUILTIN_PENS = Object.freeze([
  { id: "fine", label: "Fine liner", strokeWidth: 1, opacity: 100, color: null },
  { id: "pen", label: "Pen", strokeWidth: 2, opacity: 100, color: null },
  { id: "marker", label: "Marker", strokeWidth: 4, opacity: 100, color: null },
  { id: "brush", label: "Brush", strokeWidth: 8, opacity: 100, color: null },
  { id: "pencil", label: "Pencil", strokeWidth: 1, opacity: 60, color: null },
  { id: "highlighter", label: "Highlighter", strokeWidth: 8, opacity: 40, color: "#ffd43b" },
].map((p) => Object.freeze(p)));

const num = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};
const colour = (v) => (typeof v === "string" && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : null);

// Rebuilds a preset from untrusted data; null when it has no usable id or label.
export function cleanPreset(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const label = typeof raw.label === "string" ? raw.label.trim().slice(0, 30) : "";
  if (!id || !label) return null;
  return {
    id: id.slice(0, 60), label,
    strokeWidth: num(raw.strokeWidth, 0.5, 40, 2),
    opacity: num(raw.opacity, 0, 100, 100),
    color: colour(raw.color),
  };
}

export const allPens = (custom = []) => [...BUILTIN_PENS, ...custom];
export const findPen = (id, custom = []) => allPens(custom).find((p) => p.id === id) ?? null;

// `stash` is { color } kept from before the first pen; a colourless preset puts that ink back.
export function appStatePatch(preset, stash = null) {
  if (!preset) return null;
  const patch = {
    currentItemStrokeWidth: preset.strokeWidth,
    currentItemOpacity: preset.opacity,
  };
  const ink = preset.color ?? stash?.currentItemStrokeColor;
  if (ink) patch.currentItemStrokeColor = ink;
  return patch;
}

export const STASH_KEYS = ["currentItemStrokeWidth", "currentItemOpacity", "currentItemStrokeColor"];

// The three current-item values a pen overrides, read from the editor state; undefined entries are left out.
export function takeStash(state) {
  const out = {};
  for (const k of STASH_KEYS) if (state?.[k] !== undefined) out[k] = state[k];
  return out;
}

export function strokePatch(el, preset) {
  if (!preset || el?.type !== "freedraw" || el.locked || el.isDeleted) return null;
  const patch = { strokeWidth: preset.strokeWidth, opacity: preset.opacity };
  if (preset.color) patch.strokeColor = preset.color;
  return patch;
}

export const slug = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

// The current-item style of an editor, as a custom preset named `name`. Null for an empty name.
export function presetFromState(state, name) {
  const label = String(name ?? "").trim().slice(0, 30);
  const s = slug(label);
  if (!s) return null;
  return {
    id: `custom-${s}`, label,
    strokeWidth: num(state?.currentItemStrokeWidth, 0.5, 40, 2),
    opacity: num(state?.currentItemOpacity, 0, 100, 100),
    color: colour(state?.currentItemStrokeColor),
  };
}

// Adds or replaces (same id) and keeps the newest MAX_CUSTOM. Never mutates the input.
export function mergeCustom(list, preset) {
  const clean = cleanPreset(preset);
  const base = (Array.isArray(list) ? list : []).filter((p) => p.id !== clean?.id);
  return (clean ? [...base, clean] : base).slice(-MAX_CUSTOM);
}

export const removeCustom = (list, id) => (Array.isArray(list) ? list : []).filter((p) => p.id !== id);

export function clashesBuiltin(label) {
  const l = String(label ?? "").trim().toLowerCase();
  return BUILTIN_PENS.some((p) => p.label.toLowerCase() === l);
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
    if (!p || seen.has(p.id) || BUILTIN_PENS.some((b) => b.id === p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out.slice(0, MAX_CUSTOM);
}

export const serialize = (list) => JSON.stringify((Array.isArray(list) ? list : []).slice(-MAX_CUSTOM));

export const PEN_OPEN_MODES = Object.freeze(["never", "touch", "always"]);

// Whether a drawing should open with pen mode on. `touch` means the device reports a coarse pointer or a pen.
export function wantsPenOnOpen(mode, { coarse = false, pen = false } = {}) {
  if (mode === "always") return true;
  if (mode === "touch") return !!coarse || !!pen;
  return false;
}
