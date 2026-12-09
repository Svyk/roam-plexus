// Mind-map look: spacing, line curve, saved looks, custom palettes and the layout-switch tween. Pure. No DOM, no Roam.
import { BRANCH_COLORS, CAUSE_LAYOUTS, EXTRA_LAYOUTS, FLOW_LAYOUT, LAYOUTS, LEVEL_GAP, ORG_SIBLING_GAP, PAD_Y, SIBLING_GAP } from "./mindmap.js";
import { MAX_PALETTE, PALETTES, customColours, customKey } from "./mmextra.js";

export const CURVES = Object.freeze(["curved", "straight", "elbow"]);
export const SPACING_LIMITS = Object.freeze({ sib: [0, 200], level: [10, 400], pad: [0, 60] });
export const LOOKS_KEY = "plexus-mindmap-looks";
export const MAX_LOOKS = 40;
export const TWEEN_MS = 110;
export const TWEEN_MAX_ELEMENTS = 600;

const clampInt = (v, [lo, hi]) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : undefined;
};

/** Marker `spacing` -> only the valid fields. Missing fields mean the built-in default. */
export function sanitizeSpacing(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const key of ["sib", "level", "pad"]) {
    const v = clampInt(raw[key], SPACING_LIMITS[key]);
    if (v !== undefined) out[key] = v;
  }
  if (CURVES.includes(raw.curve)) out.curve = raw.curve;
  return out;
}

/** The value a layout uses when nothing is stored. */
export const spacingDefaults = (layout) => ({ sib: layout === "org" ? ORG_SIBLING_GAP : SIBLING_GAP, level: LEVEL_GAP, pad: PAD_Y, curve: "straight" });

/** Stored fields over the defaults of `layout`. */
export const resolveSpacing = (raw, layout) => ({ ...spacingDefaults(layout), ...sanitizeSpacing(raw) });

/** Form values -> the marker value: fields equal to the layout's default are dropped; undefined when nothing is left. */
export function spacingToStore(values, layout) {
  const clean = sanitizeSpacing(values);
  const def = spacingDefaults(layout);
  const out = {};
  for (const key of Object.keys(clean)) if (clean[key] !== def[key]) out[key] = clean[key];
  return Object.keys(out).length ? out : undefined;
}

// ---- line curve ----

/** Points of an edge from (0,0) to (dx,dy). `axis` is the growth axis ("x" or "y"). */
export function curvePoints(dx, dy, curve, axis) {
  const straight = [[0, 0], [dx, dy]];
  if (curve !== "curved" && curve !== "elbow") return straight;
  const cross = axis === "x" ? dy : dx;
  if (Math.abs(cross) < 1) return straight;
  return axis === "x"
    ? [[0, 0], [dx / 2, 0], [dx / 2, dy], [dx, dy]]
    : [[0, 0], [0, dy / 2], [dx, dy / 2], [dx, dy]];
}

// ---- palettes ----

/** Branch colours a map shows right now: the custom list, a built-in palette, or the default five. */
export function branchColours(palette) {
  return customColours(palette) ?? PALETTES[palette]?.branch ?? BRANCH_COLORS;
}

/** A new order of the colours; never the same order when there is more than one colour. `rnd` is injectable. */
export function shuffleColours(list, rnd = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(rnd() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (out.length > 1 && out.every((c, i) => c === list[i])) out.push(out.shift());
  return out;
}

/** Palette id for a colour list (up to MAX_PALETTE); undefined for an empty list. */
export const paletteIdFor = (colours) => (colours.length ? customKey(colours.slice(0, MAX_PALETTE)) : undefined);

// ---- looks ----

export const BUILT_IN_LOOKS = Object.freeze([
  Object.freeze({ id: "compact", name: "Compact", look: Object.freeze({ spacing: Object.freeze({ sib: 8, level: 40, pad: 6, curve: "straight" }) }) }),
  Object.freeze({ id: "airy", name: "Airy", look: Object.freeze({ spacing: Object.freeze({ sib: 32, level: 110, pad: 18, curve: "curved" }) }) }),
  Object.freeze({ id: "org", name: "Org chart", look: Object.freeze({ layout: "org", spacing: Object.freeze({ sib: 36, level: 60, pad: 10, curve: "elbow" }) }) }),
]);

const LOOK_LAYOUTS = new Set([...LAYOUTS, ...EXTRA_LAYOUTS, ...CAUSE_LAYOUTS]);
const validPalette = (id) => id === "ink" || id === "leaf" || customColours(id) !== null;

/** A look from untrusted data: only known fields survive. */
export function sanitizeLook(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  if (typeof raw.layout === "string" && raw.layout !== FLOW_LAYOUT && LOOK_LAYOUTS.has(raw.layout)) out.layout = raw.layout;
  const spacing = sanitizeSpacing(raw.spacing);
  if (Object.keys(spacing).length) out.spacing = spacing;
  if (raw.nodeShape === "ellipse") out.nodeShape = "ellipse";
  if (raw.connector === "arrow") out.connector = "arrow";
  if (typeof raw.palette === "string" && validPalette(raw.palette)) out.palette = raw.palette;
  if (raw.contrast === true) out.contrast = true;
  return out;
}

/** The look a map has now, read from its root marker. */
export function lookFromMarker(mm) {
  return sanitizeLook({
    layout: mm?.layout, spacing: mm?.spacing, nodeShape: mm?.nodeShape, connector: mm?.connector, palette: mm?.palette, contrast: mm?.contrast,
  });
}

/** Root marker patch that makes a map wear `look`. Every look field is set or cleared, so the look replaces the old one. */
export function markerPatchFromLook(look, currentLayout) {
  const clean = sanitizeLook(look);
  const layout = clean.layout ?? currentLayout;
  return {
    ...(clean.layout ? { layout: clean.layout } : {}),
    spacing: spacingToStore(clean.spacing ?? {}, layout),
    nodeShape: clean.nodeShape,
    connector: clean.connector,
    palette: clean.palette,
    contrast: clean.contrast,
  };
}

/** Stored text -> [{ name, look }], newest last. Bad data gives an empty list. */
export function parseLooks(text) {
  let data;
  try { data = JSON.parse(String(text ?? "")); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const seen = new Set();
  const out = [];
  for (const row of data) {
    const name = typeof row?.name === "string" ? row.name.trim().slice(0, 40) : "";
    if (!name || seen.has(name.toLowerCase())) continue;
    const look = sanitizeLook(row.look);
    if (!Object.keys(look).length) continue;
    seen.add(name.toLowerCase());
    out.push({ name, look });
    if (out.length >= MAX_LOOKS) break;
  }
  return out;
}

export const serialiseLooks = (list) => JSON.stringify(list.map(({ name, look }) => ({ name, look })));

/** List with `name` set to `look` (same name, any case, is replaced). */
export function withLook(list, name, look) {
  const clean = String(name ?? "").trim().slice(0, 40);
  if (!clean) return list;
  const kept = list.filter((row) => row.name.toLowerCase() !== clean.toLowerCase());
  return [...kept, { name: clean, look: sanitizeLook(look) }].slice(-MAX_LOOKS);
}

export const withoutLook = (list, name) => list.filter((row) => row.name !== name);

// ---- tween ----

const mix = (a, b, t) => a + (b - a) * t;

/**
 * Elements of `after` with positions part of the way from `before`: x, y, width, height and the points of the
 * elements whose id starts with `prefix` and sit in both lists. Everything else is `after` as it is. New objects only.
 */
export function tweenElements(before, after, t, prefix) {
  const was = new Map();
  for (const el of before) if (el && typeof el.id === "string") was.set(el.id, el);
  return after.map((el) => {
    if (!el || typeof el.id !== "string" || !el.id.startsWith(prefix) || el.isDeleted) return el;
    const old = was.get(el.id);
    if (!old || old.isDeleted) return el;
    const next = { ...el };
    for (const k of ["x", "y", "width", "height"]) if (Number.isFinite(old[k]) && Number.isFinite(el[k])) next[k] = mix(old[k], el[k], t);
    if (Array.isArray(el.points) && Array.isArray(old.points) && el.points.length === old.points.length) {
      next.points = el.points.map((p, i) => [mix(old.points[i][0], p[0], t), mix(old.points[i][1], p[1], t)]);
    }
    next.version = (el.version || 0) + 1;
    return next;
  });
}

/** Elements of one map that move: how many, to decide whether a tween is worth it. */
export const tweenCount = (elements, prefix) => elements.reduce((n, el) => (el && !el.isDeleted && typeof el.id === "string" && el.id.startsWith(prefix) ? n + 1 : n), 0);
