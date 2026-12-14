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
export const isHexColor = (value) => COLOR.test(String(value ?? "").trim());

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

// The stored formula of an image element, or null. renderer is null for a formula drawn before 0.40 (Plexus Extras).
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
  };
}

// The stored record. renderer is written only when known.
const record = ({ tex, display, fontSize, color }, size, renderer = null) => {
  const out = { tex, display: !!display, fontSize, color: texColor(color), width: size.width, height: size.height };
  if (RENDERERS.has(renderer)) out.renderer = renderer;
  return out;
};

// A new formula image centred on `center`. url is Roam's copy of the file when the upload worked. renderer says what
// drew the picture.
export function texImageElement({ id, fileId, center = { x: 0, y: 0 }, size, form, url = null, renderer = null }) {
  if (!id || !fileId || !size || !finite(size.width) || !finite(size.height)) return null;
  const cx = Number.isFinite(center?.x) ? center.x : 0;
  const cy = Number.isFinite(center?.y) ? center.y : 0;
  const el = placedImage({
    elementId: id, fileId, url: url || "x",
    x: cx - size.width / 2, y: cy - size.height / 2, width: size.width, height: size.height,
  });
  el.crop = null;
  el.index = null;
  el.strokeColor = texColor(form.color);
  el.customData = url ? { firebaseUrl: url, plexusTex: record(form, size, renderer) } : { plexusTex: record(form, size, renderer) };
  return el;
}

// Patch for an edited formula: same id, same top-left corner, the new file. A formula the user scaled keeps that
// scale: the new size is the new picture's size times (current width / the stored picture width).
export function editTexPatch(el, { fileId, size, form, url = null, renderer = null }) {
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
    strokeColor: texColor(form.color),
    customData: { ...rest, ...(url ? { firebaseUrl: url } : {}), plexusTex: record(form, size, renderer) },
  };
}

// The one selected formula image, or null when the selection is not exactly one formula.
export function selectedFormula(elements) {
  const live = (elements ?? []).filter((el) => el && !el.isDeleted);
  if (live.length !== 1) return null;
  const el = live[0];
  return texOf(el) && !el.locked ? el : null;
}

// Selected, unlocked formula images whose element strokeColor is an unseen hex colour differing from their rendered colour.
// When `seenStroke` (Map<id, hex>) is supplied: matching formulas refresh their seen colour, while mismatches whose
// colour was already processed or failed are skipped (prevents undo-stack traps and infinite retry loops).
export function pendingTexRecolor(elements, selectedIds, { seenStroke = null } = {}) {
  if (!Array.isArray(elements) || !selectedIds || typeof selectedIds !== "object") return [];
  let need = 0;
  for (const k in selectedIds) { if (selectedIds[k]) need += 1; }
  if (!need) return [];
  const out = [];
  let visited = 0;
  for (let i = 0; i < elements.length; i += 1) {
    const el = elements[i];
    if (!el || !selectedIds[el.id]) continue;
    visited += 1;
    if (!el.isDeleted && !el.locked && el.type === "image") {
      const tex = texOf(el);
      if (tex && isHexColor(el.strokeColor)) {
        const nextColor = texColor(el.strokeColor);
        if (nextColor === tex.color) {
          seenStroke?.set(el.id, nextColor);
        } else if (!seenStroke || seenStroke.get(el.id) !== nextColor) {
          out.push({ el, tex, nextColor });
        }
      }
    }
    if (visited >= need) break;
  }
  return out;
}
