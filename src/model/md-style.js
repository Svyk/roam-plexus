// The look of a markdown image: font, size, colours, border, padding, corners and a CSS box, as one plain object that
// lives in customData.plexusMd.look. Pure: normalising, the CSS sanitiser, the stored default and the swap helpers.
import { MD_FONT, MD_MONO, sanitizeCss } from "./md-render.js";

export { MD_CSS_MAX, sanitizeCss } from "./md-render.js";
export const MD_SLIDER_MIN = 200;
export const MD_SLIDER_MAX = 1200;

// An SVG drawn as an image cannot load the page's web fonts (Excalifont, Virgil, Nunito, Lilita One), so every family
// here is a stack of fonts the system already has. The canvas measures with the same stack, so wrapping matches.
export const MD_FONTS = Object.freeze([
  Object.freeze({ value: "roam", label: "Roam UI", css: MD_FONT }),
  Object.freeze({ value: "normal", label: "Normal (Helvetica)", css: "Helvetica, Arial, sans-serif" }),
  Object.freeze({ value: "hand", label: "Hand-drawn", css: '"Comic Sans MS", "Chalkboard SE", "Comic Neue", cursive' }),
  Object.freeze({ value: "code", label: "Code", css: MD_MONO }),
  Object.freeze({ value: "serif", label: "Serif", css: 'Georgia, "Times New Roman", serif' }),
]);

export const MD_BORDERS = Object.freeze(["none", "thin", "card"]);

export const DEFAULT_LOOK = Object.freeze({ font: "roam", size: 14, color: "", background: "", border: "none", padding: 12, radius: 8, css: "" });

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);

const intIn = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && v !== "" && v !== null ? Math.min(hi, Math.max(lo, n)) : fallback;
};

export const hexOrBlank = (v) => (typeof v === "string" && HEX.test(v.trim()) ? v.trim().toLowerCase() : "");

export const fontCss = (key) => (MD_FONTS.find((f) => f.value === key) ?? MD_FONTS[0]).css;

// Any input -> a complete, safe look. Unknown keys are dropped.
export function readLook(raw) {
  const o = isPlain(raw) ? raw : {};
  return {
    font: MD_FONTS.some((f) => f.value === o.font) ? o.font : DEFAULT_LOOK.font,
    size: intIn(o.size, 10, 48, DEFAULT_LOOK.size),
    color: hexOrBlank(o.color),
    background: hexOrBlank(o.background),
    border: MD_BORDERS.includes(o.border) ? o.border : DEFAULT_LOOK.border,
    padding: intIn(o.padding, 0, 64, DEFAULT_LOOK.padding),
    radius: intIn(o.radius, 0, 32, DEFAULT_LOOK.radius),
    css: sanitizeCss(o.css),
  };
}

// The look of a stored image. 0.37/0.38 stored only style "plain" | "card"; those read as border none | card.
export function lookOf(md) {
  if (isPlain(md?.look)) return readLook(md.look);
  return readLook({ border: md?.style === "card" ? "card" : "none" });
}

// The legacy style word kept next to the look, so 0.38 still draws a card as a card.
export const styleOfLook = (look) => (look?.border === "card" ? "card" : "plain");

export const sameLook = (a, b) => JSON.stringify(readLook(a)) === JSON.stringify(readLook(b));

// Options for renderBlockSvg from a look.
export function renderOpts(look) {
  const l = readLook(look);
  const out = { style: styleOfLook(l), border: l.border, fontFamily: fontCss(l.font), size: l.size, padding: l.padding, radius: l.radius, css: l.css };
  if (l.color) out.text = l.color;
  if (l.background) out.bg = l.background;
  return out;
}

// The "Set as default" setting: a JSON object { width, look }. Bad or missing input gives null.
export function readDefaults(value) {
  let raw = value;
  if (typeof value === "string") {
    if (!value.trim()) return null;
    try { raw = JSON.parse(value); } catch { return null; }
  }
  if (!isPlain(raw) || (!isPlain(raw.look) && raw.width == null)) return null;
  return { width: intIn(raw.width, MD_SLIDER_MIN, MD_SLIDER_MAX, 500), look: readLook(raw.look) };
}

export const writeDefaults = ({ width, look }) => JSON.stringify({ width: intIn(width, MD_SLIDER_MIN, MD_SLIDER_MAX, 500), look: readLook(look) });

// The card ref for a tree: [[Title]] for a page, ((uid)) for a block.
export const embedRefOf = (tree) => (tree?.page ? `[[${tree.string}]]` : `((${tree?.uid ?? ""}))`);

// What a card keeps so a later swap back draws the same picture.
export function swapMemo(el) {
  const memo = el?.customData?.plexusMdSwap;
  if (!isPlain(memo)) return null;
  const width = Math.round(Number(memo.width));
  return { width: Number.isFinite(width) && width > 0 ? width : null, look: readLook(memo.look) };
}
