// Formulas in mind maps: a node whose whole block is `$$...$$` draws as a LaTeX picture, and "Reset LaTeX size" puts
// pictures back to their natural size. Pure: no DOM, no Roam. The renderer and the cache live in the view.
import { fnv1a } from "./hash.js";
import { texOf } from "./extras-tex.js";

export const MATH_MAX_TEX = 2000;
export const MATH_MAX_W = 600;
export const MATH_COLOR = "#1e1e1e";
export const MATH_BAD_STROKE = "#e03131";

export const mathId = (root, uid) => `pmm-${root}-${uid}-x`;
export const mathFileId = (tex, size) => `pmmtex${fnv1a(`${size}\u0000${tex}`)}`;

const WHOLE = /^\s*\$\$((?:(?!\$\$)[\s\S])+)\$\$\s*$/;

/** { tex } when the whole block is one `$$...$$` formula (the form Roam renders), else null. Mixed text stays text. */
export function formulaOf(string) {
  const m = WHOLE.exec(String(string ?? ""));
  if (!m) return null;
  const tex = m[1].trim();
  return tex && tex.length <= MATH_MAX_TEX ? { tex } : null;
}

/** The size a drawn formula takes on a node: its own size, scaled down only when wider than MATH_MAX_W. */
export function fitPicture(drawn) {
  const k = drawn.width > MATH_MAX_W ? MATH_MAX_W / drawn.width : 1;
  return { width: drawn.width * k, height: drawn.height * k };
}

// Picture nodes: a block that is only `![alt](https://...)` draws as that picture, at most PIC_MAX_W wide.
export const PIC_MAX_W = 240;
export const pictureFileId = (url) => `pmmpic${fnv1a(String(url))}`;
const PIC_WHOLE = /^\s*!\[([^\]]*)\]\(\s*(https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\s*\)\s*$/i;

/** { url, alt } when the whole block is one markdown image with an http(s) address, else null. */
export function pictureOf(string) {
  const m = PIC_WHOLE.exec(String(string ?? ""));
  return m && m[2].length <= 2000 ? { url: m[2], alt: m[1].trim() } : null;
}

const IMG_EXT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif" };

function sniffMime(b64) {
  if (b64.startsWith("iVBORw0KGgo")) return "image/png";
  if (b64.startsWith("/9j/")) return "image/jpeg";
  if (b64.startsWith("R0lGOD")) return "image/gif";
  if (b64.startsWith("PHN2Zy") || b64.startsWith("PD94bWwg")) return "image/svg+xml";
  if (b64.startsWith("UklGR")) {
    try { if (atob(b64.slice(0, 16)).slice(8, 12) === "WEBP") return "image/webp"; } catch { /* not base64 */ }
  }
  return null;
}

/** A picture's data URL and mime type with an image/* mime: Roam-hosted files come back as application/octet-stream, which Excalidraw refuses. */
export function pictureData(dataURL, url) {
  const m = /^data:([^;,]*)((?:;[^,]*)?),/.exec(String(dataURL ?? ""));
  if (!m) return { dataURL, mimeType: "image/png" };
  if (/^image\//i.test(m[1])) return { dataURL, mimeType: m[1].toLowerCase() };
  let mimeType = sniffMime(String(dataURL).slice(m[0].length));
  if (!mimeType) {
    let path = String(url ?? "").split(/[?#]/)[0];
    try { path = decodeURIComponent(path); } catch { /* keep raw path */ }
    const ext = /\.([a-z0-9]+)$/i.exec(path);
    mimeType = (ext && IMG_EXT[ext[1].toLowerCase()]) || "image/png";
  }
  return { dataURL: `data:${mimeType}${m[2]},${String(dataURL).slice(m[0].length)}`, mimeType };
}

/** The size a picture takes on a node: aspect kept, scaled down only when wider than PIC_MAX_W. */
export function fitPictureSize(w, h) {
  const k = w > PIC_MAX_W ? PIC_MAX_W / w : 1;
  return { width: w * k, height: h * k };
}

const marker = (el) => (el && el.customData && el.customData.plexus && el.customData.plexus.mm) || undefined;

/** True for a LaTeX picture, a mind map formula picture, or a mind map node that draws one. */
export function isResettable(el) {
  if (!el || el.isDeleted) return false;
  if (texOf(el)) return true;
  const mm = marker(el);
  return !!mm && (mm.math === true || (typeof mm.mathOf === "string" && Number(mm.w) > 0 && Number(mm.h) > 0));
}

/** Natural size of a picture: the size its renderer drew (stored with it), or null. */
function naturalSize(el) {
  const t = texOf(el);
  if (t && t.width && t.height) return { width: t.width, height: t.height };
  const mm = marker(el);
  if (mm && typeof mm.mathOf === "string" && Number(mm.w) > 0 && Number(mm.h) > 0) return { width: Number(mm.w), height: Number(mm.h) };
  return null;
}

/**
 * Patches that put every selected formula picture back to its natural size, keeping its top-left corner.
 * A mind map node stands for its picture. Returns [{ id, patch }]; pictures already at natural size are left out.
 */
export function resetSizePatches(selected, all) {
  const byId = new Map();
  for (const el of all ?? []) if (el && typeof el.id === "string") byId.set(el.id, el);
  const out = [];
  const seen = new Set();
  for (const el of selected ?? []) {
    if (!el || el.isDeleted) continue;
    let target = el;
    const mm = marker(el);
    if (!texOf(el) && mm && mm.math === true && typeof mm.uid === "string" && typeof mm.map === "string") target = byId.get(mathId(mm.map, mm.uid)) ?? null;
    if (!target || target.isDeleted || seen.has(target.id)) continue;
    const natural = naturalSize(target);
    if (!natural) continue;
    if (texOf(target) && target.locked) continue;
    seen.add(target.id);
    if (Math.abs(target.width - natural.width) > 0.5 || Math.abs(target.height - natural.height) > 0.5) out.push({ id: target.id, patch: { width: natural.width, height: natural.height } });
  }
  return out;
}
