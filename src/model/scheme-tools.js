import { contrast } from "./color-tools.js";
import { cleanPatch, formatColor, hslToRgb, mapColor, parseColor, rgbToHsl } from "./style-tools.js";

// Pure colour scheme helpers. A scheme is a named, ordered list of colour slots with a light and a dark canvas variant.
// Nothing here touches the DOM, Roam or a scene array.

export const SCHEME_STORAGE_KEY = "plexus-colour-schemes";
export const MAX_SAVED = 40;
export const MAX_NAME = 40;
export const MAX_SLOTS = 12;
export const TEXT_CONTRAST = 4.5;

const rev = (list) => [...list].reverse();
const builtin = (id, label, light, dark = rev(light)) => Object.freeze({ id, label, light: Object.freeze(light), dark: Object.freeze(dark) });

export const BUILTIN_SCHEMES = Object.freeze([
  builtin("roam", "Roam default", ["#1e1e1e", "#1971c2", "#2f9e44", "#f08c00", "#e03131", "#9c36b5"], ["#e9ecef", "#74c0fc", "#8ce99a", "#ffd43b", "#ff8787", "#da77f2"]),
  builtin("ink", "Ink", ["#1b1b1f", "#3b4252", "#5e6779", "#8a94a6", "#c3c9d4", "#eceff4"]),
  builtin("blueprint", "Blueprint", ["#0b3d91", "#1c6dd0", "#4f9ae0", "#8cc2f0", "#c6e2f9", "#e8f3fc"]),
  builtin("sepia", "Sepia", ["#4a3728", "#7a5a3c", "#a9825a", "#c9a97f", "#e3d0aa", "#f4e8d0"]),
  builtin("forest", "Forest", ["#1b4332", "#2d6a4f", "#40916c", "#74c69d", "#b7e4c7", "#d8f3dc"]),
  builtin("sunset", "Sunset", ["#6a040f", "#d00000", "#e85d04", "#f48c06", "#faa307", "#ffba08"]),
  builtin("mono", "Mono", ["#000000", "#343a40", "#6c757d", "#adb5bd", "#dee2e6", "#f8f9fa"]),
  builtin("contrast", "High contrast", ["#000000", "#0033cc", "#b30000", "#006600", "#7a3e00", "#ffffff"], ["#ffffff", "#66b3ff", "#ff6666", "#66ff66", "#ffcc66", "#000000"]),
]);

const norm = (color) => {
  const rgb = parseColor(color);
  return rgb ? formatColor({ ...rgb, a: 1 }) : null;
};

// The colour slots a scheme offers on a light or dark canvas.
export const schemeSlots = (scheme, dark = false) => {
  const list = dark ? scheme?.dark : scheme?.light;
  return Array.isArray(list) ? list : [];
};

// Every colour of the elements (stroke, background, text colour) with the area it covers, biggest first. Ties keep the
// order of first use. Transparent and unreadable colours are left out. Alpha is ignored for grouping.
export function distinctColours(elements) {
  const weights = new Map();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || el.type === "image") continue;
    const w = Math.abs(Number(el.width)) || 0;
    const h = Math.abs(Number(el.height)) || 0;
    const stroke = norm(el.strokeColor);
    if (stroke) {
      const weight = el.type === "text" ? Math.max(1, w * h) : Math.max(1, (w + h) * 2 * (Number(el.strokeWidth) || 1));
      weights.set(stroke, (weights.get(stroke) ?? 0) + weight);
    }
    const bg = norm(el.backgroundColor);
    if (bg) weights.set(bg, (weights.get(bg) ?? 0) + Math.max(1, w * h));
  }
  return [...weights.entries()].map(([color, weight], order) => ({ color, weight, order }))
    .sort((a, b) => b.weight - a.weight || a.order - b.order);
}

// Old colour -> new colour. Biggest area takes slot 0, the next slot 1, and so on, cycling when there are more colours
// than slots. keepLightness keeps each colour's own lightness and takes only hue and saturation from the slot.
export function buildMapping(colours, slots, { keepLightness = false } = {}) {
  const map = new Map();
  const usable = (Array.isArray(slots) ? slots : []).filter((s) => parseColor(s));
  if (!usable.length) return map;
  colours.forEach(({ color }, i) => {
    const slot = parseColor(usable[i % usable.length]);
    const old = parseColor(color);
    if (!slot || !old) return;
    if (keepLightness) {
      const hs = rgbToHsl(slot.r, slot.g, slot.b);
      const keep = rgbToHsl(old.r, old.g, old.b);
      const rgb = hslToRgb(hs.h, hs.s, keep.l);
      map.set(color, formatColor({ ...rgb, a: 1 }));
    } else {
      map.set(color, formatColor({ r: slot.r, g: slot.g, b: slot.b, a: 1 }));
    }
  });
  return map;
}

// Moves the lightness of `color` away from `background` until the contrast reaches `min`; hue and saturation stay.
// Falls back to black or white when no lightness is enough.
export function ensureContrast(color, background, min = TEXT_CONTRAST) {
  const bg = parseColor(background) ? background : "#ffffff";
  const ratio = contrast(color, bg);
  if (ratio === null || ratio >= min) return color;
  const bgRgb = parseColor(bg);
  const lightBg = rgbToHsl(bgRgb.r, bgRgb.g, bgRgb.b).l > 50;
  for (let step = 1; step <= 50; step += 1) {
    const next = mapColor(color, (c) => ({ ...c, l: Math.max(0, Math.min(100, c.l + (lightBg ? -2 : 2) * step)) }));
    if (contrast(next, bg) >= min) return next;
  }
  return lightBg ? "#000000" : "#ffffff";
}

// Patches (element id -> patch) that move the elements onto the scheme. `all` is the whole drawing, used to find the
// colour behind a text. Locked, deleted and image elements are skipped. A text keeps contrast with its container, or
// with the canvas when it has none.
export function schemePatches(elements, scheme, { dark = false, keepLightness = false, canvas = "#ffffff", all = elements } = {}) {
  const targets = (Array.isArray(elements) ? elements : []).filter((el) => el && !el.isDeleted && !el.locked && el.type !== "image");
  const patches = new Map();
  if (!targets.length) return patches;
  const mapping = buildMapping(distinctColours(targets), schemeSlots(scheme, dark), { keepLightness });
  if (!mapping.size) return patches;
  const bgOf = new Map();
  for (const el of targets) bgOf.set(el.id, mapping.get(norm(el.backgroundColor)) ?? el.backgroundColor);
  const byId = new Map();
  for (const el of Array.isArray(all) ? all : []) if (el) byId.set(el.id, el);
  const cache = new Map();
  const readable = (color, bg) => {
    const key = `${color}|${bg}`;
    let out = cache.get(key);
    if (out === undefined) { out = ensureContrast(color, bg); cache.set(key, out); }
    return out;
  };
  for (const el of targets) {
    const patch = {};
    const stroke = norm(el.strokeColor);
    if (stroke && mapping.has(stroke)) patch.strokeColor = restoreAlpha(mapping.get(stroke), el.strokeColor);
    const bg = norm(el.backgroundColor);
    if (bg && mapping.has(bg)) patch.backgroundColor = restoreAlpha(mapping.get(bg), el.backgroundColor);
    if (el.type === "text") {
      const container = el.containerId ? byId.get(el.containerId) : null;
      let behind = canvas;
      if (container && !container.isDeleted) {
        const cbg = bgOf.has(container.id) ? bgOf.get(container.id) : container.backgroundColor;
        if (parseColor(cbg)) behind = cbg;
      }
      patch.strokeColor = readable(patch.strokeColor ?? el.strokeColor, behind);
    }
    const clean = cleanPatch(el, patch);
    if (clean) patches.set(el.id, clean);
  }
  return patches;
}

function restoreAlpha(next, original) {
  const rgb = parseColor(next);
  const old = parseColor(original);
  return rgb ? formatColor({ ...rgb, a: old ? old.a : 1 }) : next;
}

// The colours worth saving, in order of use (stroke before background, element by element), at most MAX_SLOTS.
export function captureColours(elements, limit = MAX_SLOTS) {
  const seen = new Set();
  const out = [];
  const add = (c) => {
    const n = norm(c);
    if (n && !seen.has(n) && out.length < limit) { seen.add(n); out.push(n); }
  };
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || el.type === "image") continue;
    add(el.strokeColor);
    add(el.backgroundColor);
  }
  return out;
}

// Plain text name: control characters and angle brackets dropped, spaces collapsed, at most MAX_NAME characters.
export function cleanName(raw) {
  return String(raw ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
}

const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "scheme";
export const clashesBuiltin = (name) => BUILTIN_SCHEMES.some((s) => s.label.toLowerCase() === cleanName(name).toLowerCase());

const slotList = (raw) => (Array.isArray(raw) ? raw.map(norm).filter(Boolean).slice(0, MAX_SLOTS) : []);

// Saved schemes from storage text. Anything malformed is dropped; never throws.
export function parseSaved(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(data)) return [];
  const out = [];
  const seen = new Set();
  for (const item of data) {
    const label = cleanName(item?.label);
    const light = slotList(item?.light);
    if (!label || !light.length) continue;
    const dark = slotList(item?.dark);
    const id = `saved-${slug(label)}`;
    if (seen.has(id) || clashesBuiltin(label)) continue;
    seen.add(id);
    out.push({ id, label, light, dark: dark.length ? dark : light });
    if (out.length >= MAX_SAVED) break;
  }
  return out;
}

export const serializeSaved = (list) => JSON.stringify((Array.isArray(list) ? list : []).slice(0, MAX_SAVED).map(({ label, light, dark }) => ({ label, light, dark })));

// A new list with the scheme added (a scheme with the same name is replaced). Null when the name is empty or belongs to
// a built-in, there are no colours, or the list is full.
export function addSaved(list, name, colours) {
  const label = cleanName(name);
  const light = slotList(colours);
  if (!label || !light.length || clashesBuiltin(label)) return null;
  const id = `saved-${slug(label)}`;
  const rest = (Array.isArray(list) ? list : []).filter((s) => s.id !== id);
  if (rest.length >= MAX_SAVED) return null;
  return [...rest, { id, label, light, dark: light }];
}

export const removeSaved = (list, id) => (Array.isArray(list) ? list : []).filter((s) => s.id !== id);

export const allSchemes = (saved) => [...BUILTIN_SCHEMES, ...(Array.isArray(saved) ? saved : [])];
export const findScheme = (saved, id) => allSchemes(saved).find((s) => s.id === id) ?? null;

// The slots "Next accent" cycles through: every slot after the first (the base ink), or all of them in a short scheme.
export function accentSlots(scheme, dark = false) {
  const slots = schemeSlots(scheme, dark).map(norm).filter(Boolean);
  return slots.length > 2 ? slots.slice(1) : slots;
}

// Patches (element id -> patch) that move each stroke and background colour that is an accent of the scheme on to the
// next accent, wrapping round. Colours outside the accents (the base ink, anything else) stay. Both the light and the
// dark list of the scheme are recognised; the colour moves within the list it came from. Text keeps its contrast.
export function nextAccentPatches(elements, scheme, { canvas = "#ffffff", all = elements } = {}) {
  const lists = [accentSlots(scheme, false), accentSlots(scheme, true)].filter((l) => l.length);
  const patches = new Map();
  if (!lists.length) return patches;
  const step = (color) => {
    const c = norm(color);
    if (!c) return null;
    for (const list of lists) {
      const i = list.indexOf(c);
      if (i >= 0) return list[(i + 1) % list.length];
    }
    return null;
  };
  const byId = new Map();
  for (const el of Array.isArray(all) ? all : []) if (el) byId.set(el.id, el);
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || el.locked || el.type === "image") continue;
    const patch = {};
    const s = step(el.strokeColor);
    if (s) patch.strokeColor = restoreAlpha(s, el.strokeColor);
    const b = step(el.backgroundColor);
    if (b) patch.backgroundColor = restoreAlpha(b, el.backgroundColor);
    if (el.type === "text" && patch.strokeColor) {
      const container = el.containerId ? byId.get(el.containerId) : null;
      const behind = container && !container.isDeleted && parseColor(container.backgroundColor) ? container.backgroundColor : canvas;
      patch.strokeColor = ensureContrast(patch.strokeColor, behind);
    }
    const clean = cleanPatch(el, patch);
    if (clean) patches.set(el.id, clean);
  }
  return patches;
}
