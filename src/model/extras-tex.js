// LaTeX formula images: the SVG a formula renderer draws (Roam's KaTeX or Plexus Extras) becomes an image element that keeps its TeX in
// customData.plexusTex, so the formula can be opened again. Pure: no DOM, no Roam.
import { placedImage } from "./image-insert.js";

export const TEX_SIZE = Object.freeze({ min: 8, max: 200, value: 20 });
const MAX_TEX = 5000;
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const DEFAULT_COLOR = "#1e1e1e";

const finite = (n) => Number.isFinite(n) && n > 0;

// The pixel size written on the root <svg>, or null.
export function svgSize(svg) {
  const open = /<svg\b[^>]*>/i.exec(String(svg ?? ""))?.[0] ?? "";
  const read = (name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)\\s*(?:px)?\\s*["']`, "i").exec(open);
    return m ? Number(m[1]) : NaN;
  };
  const width = read("width");
  const height = read("height");
  return finite(width) && finite(height) ? { width, height } : null;
}

// A colour the renderer can paint with: a hex colour, else the default ink. "transparent" and named colours fall back.
export function texColor(value) {
  const c = String(value ?? "").trim();
  return COLOR.test(c) ? c.toLowerCase() : DEFAULT_COLOR;
}

// Clamped form values, or { error } with one short sentence.
export function readTexForm(values = {}) {
  const tex = String(values.tex ?? "").trim();
  if (!tex) return { error: "Type a formula first" };
  if (tex.length > MAX_TEX) return { error: "That formula is too long" };
  const n = Number(values.fontSize);
  if (!Number.isFinite(n)) return { error: "Size needs a number" };
  const fontSize = Math.min(TEX_SIZE.max, Math.max(TEX_SIZE.min, Math.round(n)));
  return { tex, display: values.display !== false && values.display !== "false", fontSize, color: texColor(values.color) };
}

const RENDERERS = new Set(["roam", "extras"]);
const isUrl = (v) => typeof v === "string" && /^https?:\/\//i.test(v);

// Roam's uploaded file per theme: { light?, dark? } with http(s) addresses only.
export function texUrls(value) {
  const out = {};
  if (value && typeof value === "object") for (const theme of ["light", "dark"]) if (isUrl(value[theme])) out[theme] = value[theme];
  return out;
}

// The stored formula of an image element, or null. renderer is null for a formula drawn before 0.40 (Plexus Extras);
// theme is the theme its current picture was drawn for ("light" before 0.40).
export function texOf(el) {
  if (el?.type !== "image" || el.isDeleted) return null;
  const t = el.customData?.plexusTex;
  if (!t || typeof t !== "object" || typeof t.tex !== "string" || !t.tex.trim()) return null;
  const fontSize = Number(t.fontSize);
  return {
    tex: t.tex,
    display: t.display !== false,
    fontSize: Number.isFinite(fontSize) ? Math.min(TEX_SIZE.max, Math.max(TEX_SIZE.min, fontSize)) : TEX_SIZE.value,
    color: texColor(t.color),
    width: finite(Number(t.width)) ? Number(t.width) : null,
    height: finite(Number(t.height)) ? Number(t.height) : null,
    renderer: RENDERERS.has(t.renderer) ? t.renderer : null,
    theme: t.theme === "dark" ? "dark" : "light",
    urls: texUrls(t.urls),
  };
}

// The stored record. renderer, theme and urls are written only when known.
const record = ({ tex, display, fontSize, color }, size, { renderer = null, theme = null, urls = null } = {}) => {
  const out = { tex, display: !!display, fontSize, color: texColor(color), width: size.width, height: size.height };
  if (RENDERERS.has(renderer)) out.renderer = renderer;
  if (theme === "light" || theme === "dark") out.theme = theme;
  const u = texUrls(urls);
  if (Object.keys(u).length) out.urls = u;
  return out;
};

// A new formula image centred on `center`. url is Roam's copy of the file when the upload worked. renderer and theme
// say what drew the picture and for which canvas theme; the url is kept as that theme's picture.
export function texImageElement({ id, fileId, center = { x: 0, y: 0 }, size, form, url = null, renderer = null, theme = null }) {
  if (!id || !fileId || !size || !finite(size.width) || !finite(size.height)) return null;
  const cx = Number.isFinite(center?.x) ? center.x : 0;
  const cy = Number.isFinite(center?.y) ? center.y : 0;
  const el = placedImage({
    elementId: id, fileId, url: url || "x",
    x: cx - size.width / 2, y: cy - size.height / 2, width: size.width, height: size.height,
  });
  el.crop = null;
  el.index = null;
  const meta = { renderer, theme, urls: url && theme ? { [theme]: url } : null };
  el.customData = url ? { firebaseUrl: url, plexusTex: record(form, size, meta) } : { plexusTex: record(form, size, meta) };
  return el;
}

// Patch for an edited formula: same id, same top-left corner, the new file. A formula the user scaled keeps that
// scale: the new size is the new picture's size times (current width / the stored picture width).
// The edited TeX makes the stored pictures of other themes stale, so only this theme's url is kept.
export function editTexPatch(el, { fileId, size, form, url = null, renderer = null, theme = null }) {
  if (!el || !fileId || !size || !finite(size.width) || !finite(size.height)) return null;
  const old = texOf(el);
  const w = Number(el.width);
  const scale = old?.width && finite(w) ? w / old.width : 1;
  const k = finite(scale) ? scale : 1;
  const { firebaseUrl: _old, plexusTex: _tex, ...rest } = el.customData && typeof el.customData === "object" ? el.customData : {};
  return {
    fileId,
    width: size.width * k,
    height: size.height * k,
    crop: null,
    customData: { ...rest, ...(url ? { firebaseUrl: url } : {}), plexusTex: record(form, size, { renderer, theme, urls: url && theme ? { [theme]: url } : null }) },
  };
}

// Patch that swaps a formula's picture for the one drawn for `theme`: same id, same top-left corner, same scale, same
// TeX. url is the theme's uploaded picture (kept in urls[theme]); the old firebaseUrl is kept as the old theme's.
export function themeTexPatch(el, { fileId, size, theme, url = null, renderer = null }) {
  const old = texOf(el);
  if (!old || !fileId || !size || !finite(size.width) || !finite(size.height) || (theme !== "light" && theme !== "dark")) return null;
  const w = Number(el.width);
  const scale = old.width && finite(w) ? w / old.width : 1;
  const k = finite(scale) ? scale : 1;
  const { firebaseUrl: prevUrl, plexusTex: prev, ...rest } = el.customData && typeof el.customData === "object" ? el.customData : {};
  const urls = { ...old.urls };
  if (isUrl(prevUrl) && !urls[old.theme]) urls[old.theme] = prevUrl;
  if (isUrl(url)) urls[theme] = url;
  const plexusTex = { ...prev, width: size.width, height: size.height, theme, urls: texUrls(urls) };
  if (RENDERERS.has(renderer)) plexusTex.renderer = renderer;
  if (!Object.keys(plexusTex.urls).length) delete plexusTex.urls;
  return {
    fileId,
    width: size.width * k,
    height: size.height * k,
    customData: { ...rest, ...(isUrl(url) ? { firebaseUrl: url } : {}), plexusTex },
  };
}

// The formula images whose picture was drawn for another theme than `theme`. Linear; deleted elements are skipped.
export function formulasOffTheme(elements, theme) {
  const want = theme === "dark" ? "dark" : "light";
  const out = [];
  for (const el of elements ?? []) {
    if (!el || el.type !== "image" || el.isDeleted) continue;
    const t = el.customData?.plexusTex;
    if (!t || typeof t !== "object") continue;
    if ((t.theme === "dark" ? "dark" : "light") === want) continue;
    if (texOf(el)) out.push(el);
  }
  return out;
}

// The session cache key for one drawn picture.
export const texPictureKey = ({ tex, display, fontSize }, ink, renderer) => `${renderer}\u0000${display ? 1 : 0}\u0000${fontSize}\u0000${ink}\u0000${tex}`;

// The one selected formula image, or null when the selection is not exactly one formula.
export function selectedFormula(elements) {
  const live = (elements ?? []).filter((el) => el && !el.isDeleted);
  if (live.length !== 1) return null;
  const el = live[0];
  return texOf(el) && !el.locked ? el : null;
}
