import { commonBounds, liveElements } from "./scene.js";
import { isContainer, isLinear, newElement, repositionBoundText } from "./elements.js";

// Pure colour and style helpers for the style pack. Nothing here touches the DOM, Roam or a scene array.

const NAMES = {
  black: "000000", silver: "c0c0c0", gray: "808080", grey: "808080", white: "ffffff", maroon: "800000", red: "ff0000",
  purple: "800080", fuchsia: "ff00ff", green: "008000", lime: "00ff00", olive: "808000", yellow: "ffff00",
  navy: "000080", blue: "0000ff", teal: "008080", aqua: "00ffff", orange: "ffa500",
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const hex2 = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");

// "#rgb", "#rgba", "#rrggbb", "#rrggbbaa" or a basic colour name -> { r, g, b, a } (a in 0..1), else null.
export function parseColor(input) {
  if (typeof input !== "string") return null;
  let s = input.trim().toLowerCase();
  if (!s || s === "transparent") return null;
  if (NAMES[s]) s = `#${NAMES[s]}`;
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (!m) return null;
  let h = m[1];
  if (h.length <= 4) h = [...h].map((c) => c + c).join("");
  const n = (i) => parseInt(h.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
}

export function formatColor({ r, g, b, a = 1 }) {
  const base = `#${hex2(r)}${hex2(g)}${hex2(b)}`;
  const alpha = Math.round(clamp(Number.isFinite(a) ? a : 1, 0, 1) * 255);
  return alpha >= 255 ? base : `${base}${hex2(alpha)}`;
}

export function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 };
}

export function hslToRgb(h, s, l) {
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const hn = (((h % 360) + 360) % 360) / 60;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs((hn % 2) - 1));
  const [r1, g1, b1] = hn < 1 ? [c, x, 0] : hn < 2 ? [x, c, 0] : hn < 3 ? [0, c, x] : hn < 4 ? [0, x, c] : hn < 5 ? [x, 0, c] : [c, 0, x];
  const m = ln - c / 2;
  return { r: Math.round((r1 + m) * 255), g: Math.round((g1 + m) * 255), b: Math.round((b1 + m) * 255) };
}

// Colour string -> colour string through fn({ h, s, l, a }) -> { h, s, l, a }. "transparent" and anything unparseable
// come back unchanged. Never throws.
export function mapColor(color, fn) {
  try {
    const rgb = parseColor(color);
    if (!rgb) return color;
    const next = fn({ ...rgbToHsl(rgb.r, rgb.g, rgb.b), a: rgb.a });
    if (![next?.h, next?.s, next?.l].every(Number.isFinite)) return color;
    const out = hslToRgb(next.h, next.s, next.l);
    return formatColor({ ...out, a: Number.isFinite(next.a) ? next.a : rgb.a });
  } catch {
    return color;
  }
}

// Relative move of a 0..100 value by p percent: toward 100 for p > 0, toward 0 for p < 0. p = +-100 reaches the end.
export function scaleToward(value, p) {
  const v = Number.isFinite(value) ? value : 0;
  const q = clamp(Number.isFinite(p) ? p : 0, -100, 100);
  return q >= 0 ? v + ((100 - v) * q) / 100 : v * (1 + q / 100);
}

export const shiftColor = (color, { hue = 0, saturation = 0, lightness = 0 } = {}) =>
  mapColor(color, (c) => ({ ...c, h: c.h + (Number(hue) || 0), s: scaleToward(c.s, saturation), l: scaleToward(c.l, lightness) }));

export const stepLightness = (color, delta) => mapColor(color, (c) => ({ ...c, l: clamp(c.l + delta, 0, 100) }));

export const invertColor = (color) => mapColor(color, (c) => ({ ...c, l: 100 - c.l }));

// alpha in 0..100; 100 gives a plain #rrggbb.
export function withAlpha(color, alphaPercent) {
  const rgb = parseColor(color);
  if (!rgb || !Number.isFinite(alphaPercent)) return color;
  return formatColor({ r: rgb.r, g: rgb.g, b: rgb.b, a: clamp(alphaPercent, 0, 100) / 100 });
}

// Drops keys that already hold the value; null when nothing is left.
export function cleanPatch(el, patch) {
  if (!patch) return null;
  const out = {};
  const sameColour = (a, b) => {
    const pa = parseColor(a);
    const pb = parseColor(b);
    return !!pa && !!pb && formatColor(pa) === formatColor(pb);
  };
  for (const [k, v] of Object.entries(patch)) {
    if (JSON.stringify(el?.[k] ?? null) === JSON.stringify(v ?? null)) continue;
    if ((k === "strokeColor" || k === "backgroundColor") && sameColour(el?.[k], v)) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

const colourable = (el) => el && el.type !== "image";

export function adjustPatch(el, { target = "both", hue = 0, saturation = 0, lightness = 0, opacity = 0 } = {}) {
  if (!el || el.locked || el.isDeleted) return null;
  const patch = {};
  const tweak = { hue, saturation, lightness };
  if (colourable(el)) {
    if (target === "stroke" || target === "both") patch.strokeColor = shiftColor(el.strokeColor, tweak);
    if (target === "background" || target === "both") patch.backgroundColor = shiftColor(el.backgroundColor, tweak);
  }
  const p = Number(opacity) || 0;
  if (p) patch.opacity = clamp(Math.round(scaleToward(Number.isFinite(el.opacity) ? el.opacity : 100, p)), 0, 100);
  return cleanPatch(el, patch);
}

export function stepPatch(el, which, delta) {
  if (!colourable(el) || el.locked || el.isDeleted) return null;
  const key = which === "stroke" ? "strokeColor" : "backgroundColor";
  return cleanPatch(el, { [key]: stepLightness(el[key], delta) });
}

export function fillOpacityPatch(el, alphaPercent) {
  if (!colourable(el) || el.locked || el.isDeleted) return null;
  return cleanPatch(el, { backgroundColor: withAlpha(el.backgroundColor, alphaPercent) });
}

export function invertPatch(el) {
  if (!colourable(el) || el.locked || el.isDeleted) return null;
  return cleanPatch(el, { strokeColor: invertColor(el.strokeColor), backgroundColor: invertColor(el.backgroundColor) });
}

export const STROKE_MIN = 0.25;
export const STROKE_MAX = 40;

export function strokeWidthPatch(el, width) {
  if (!el || el.locked || el.isDeleted || el.type === "text" || el.type === "image") return null;
  if (!Number.isFinite(width)) return null;
  return cleanPatch(el, { strokeWidth: clamp(width, STROKE_MIN, STROKE_MAX) });
}

export const FILL_STYLES = [
  { id: "hachure", label: "Hachure" },
  { id: "cross-hatch", label: "Cross-hatch" },
  { id: "solid", label: "Solid" },
  { id: "zigzag", label: "Zigzag" },
  { id: "dots", label: "Dots" },
  { id: "dashed", label: "Dashed" },
  { id: "zigzag-line", label: "Zigzag line" },
];

export const SKETCHINESS = [
  { id: "0", label: "Architect", value: 0 },
  { id: "1", label: "Artist", value: 1 },
  { id: "2", label: "Cartoonist", value: 2 },
  { id: "3", label: "Extra wobbly", value: 3 },
];

const drawn = (el) => el && !el.locked && !el.isDeleted && el.type !== "text" && el.type !== "image";

export function fillStylePatch(el, style) {
  if (!drawn(el) || !FILL_STYLES.some((s) => s.id === style)) return null;
  return cleanPatch(el, { fillStyle: style });
}

export function roughnessPatch(el, value) {
  if (!drawn(el) || !Number.isFinite(value)) return null;
  return cleanPatch(el, { roughness: clamp(Math.round(value), 0, 3) });
}

// ---- change shape ----

const BOX_CHOICES = [
  { id: "rectangle", label: "Rectangle" },
  { id: "diamond", label: "Diamond" },
  { id: "ellipse", label: "Ellipse" },
];
const LINE_CHOICES = [
  { id: "line", label: "Line" },
  { id: "arrow", label: "Arrow" },
  { id: "sharp", label: "Sharp" },
  { id: "curved", label: "Curved" },
];

const switchable = (el) => el && !el.locked && !el.isDeleted;
const plainLinear = (el) => isLinear(el) && !el.elbowed;

// The pick list for a selection: boxes when it has containers, line choices when it has lines or arrows.
export function shapeChoices(elements) {
  const list = (elements || []).filter(switchable);
  const out = [];
  if (list.some(isContainer)) out.push(...BOX_CHOICES);
  if (list.some(plainLinear)) out.push(...LINE_CHOICES);
  return out;
}

export function shapePatch(el, choice) {
  if (!switchable(el)) return null;
  if (BOX_CHOICES.some((c) => c.id === choice)) {
    if (!isContainer(el) || el.type === choice) return null;
    const rounded = el.roundness != null;
    const roundness = choice === "rectangle" ? (rounded ? { type: 3 } : null) : choice === "diamond" ? (rounded ? { type: 2 } : null) : null;
    return { type: choice, roundness };
  }
  if (!plainLinear(el)) return null;
  if (choice === "line") return el.type === "line" ? null : { type: "line", startArrowhead: null, endArrowhead: null, startBinding: null, endBinding: null, boundElements: null };
  if (choice === "arrow") return el.type === "arrow" ? null : { type: "arrow", startArrowhead: el.startArrowhead ?? null, endArrowhead: el.endArrowhead ?? "arrow" };
  if (choice === "sharp") return el.roundness == null ? null : { roundness: null };
  if (choice === "curved") return el.roundness?.type === 2 ? null : { roundness: { type: 2 } };
  return null;
}

// Patch ({ x, y }) that keeps a bound label in its container; a rotated container turns the label about its centre.
export function labelPatch(container, text) {
  if (!container || !text) return null;
  const pos = repositionBoundText(container, text);
  let { x, y } = pos;
  if (container.angle) {
    const ccx = (container.x || 0) + (container.width || 0) / 2;
    const ccy = (container.y || 0) + (container.height || 0) / 2;
    const tx = x + (text.width || 0) / 2 - ccx;
    const ty = y + (text.height || 0) / 2 - ccy;
    const cos = Math.cos(container.angle);
    const sin = Math.sin(container.angle);
    x = ccx + tx * cos - ty * sin - (text.width || 0) / 2;
    y = ccy + tx * sin + ty * cos - (text.height || 0) / 2;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

// ---- marker frame ----

export const MARKER = { padding: 30, width: 400, height: 300, color: "#868e96", fontSize: 16, lineHeight: 1.25, gap: 6 };

// The dashed rectangle and its label, grouped. `selection` may be empty: then the frame sits at `center` ({ x, y }).
// Returns [rect, text], or null when the numbers do not come out finite.
export function markerFrame(selection, { newId, measure, center } = {}) {
  const bounds = commonBounds(liveElements(selection || []));
  let x;
  let y;
  let width;
  let height;
  if (bounds) {
    x = bounds[0] - MARKER.padding;
    y = bounds[1] - MARKER.padding;
    width = bounds[2] - bounds[0] + MARKER.padding * 2;
    height = bounds[3] - bounds[1] + MARKER.padding * 2;
  } else {
    width = MARKER.width;
    height = MARKER.height;
    x = (center?.x ?? 0) - width / 2;
    y = (center?.y ?? 0) - height / 2;
  }
  const textWidth = Number(measure?.("Marker", MARKER.fontSize));
  const textHeight = MARKER.fontSize * MARKER.lineHeight;
  if (![x, y, width, height, textWidth].every(Number.isFinite)) return null;
  const groupId = String(newId());
  const rect = newElement("rectangle", {
    x, y, width, height, strokeColor: MARKER.color, strokeWidth: 2, strokeStyle: "dashed", backgroundColor: "transparent",
    roughness: 0, roundness: null, locked: false, groupIds: [groupId], customData: { plexusMarker: true },
  }, { newId });
  const text = newElement("text", {
    x, y: y - textHeight - MARKER.gap, width: textWidth, height: textHeight, text: "Marker", fontSize: MARKER.fontSize,
    strokeColor: MARKER.color, textAlign: "left", verticalAlign: "top", groupIds: [groupId], lineHeight: MARKER.lineHeight,
  }, { newId });
  return [rect, text];
}
