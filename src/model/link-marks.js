// Pure logic for link marks: which shapes link somewhere, where a small mark goes on screen, and how canvas text reads
// with the [[ ]] brackets hidden. No DOM, no editor. The pack (src/packs/linkmarks.js) and the layer
// (src/view/link-glyphs.js) call these.
import { classifyLink } from "./link-tools.js";
import { findTokens } from "./tokens.js";
import { elementBounds } from "./scene.js";
import { hideText, rawText } from "./raw-text.js";
import { localImageLink } from "../host/web-images.js";

export const GLYPH_SIZE = 14;
export const GLYPH_GAP = 2;
export const GLYPH_CAP = 400;

export const GLYPH_ICONS = Object.freeze({ page: "file-symlink", block: "brackets", url: "external-link" });
export const LOCAL_ICON = "file-symlink";
export const GLYPH_WORDS = Object.freeze({ page: "page", block: "block", url: "web address" });

const URL_RE = /https?:\/\/[^\s<>"'()[\]]+/gi;
const TRAILING_RE = /[.,;:!?]+$/;
const QUICK_RE = /\[\[|#|\(\(|https?:\/\//i;

// First link in a text: { kind: "page", title } | { kind: "block", uid } | { kind: "url", url } or null.
// Page references, tags, block references and web addresses count; the one that starts first wins.
export function textRef(text) {
  const src = String(text ?? "");
  if (!src || !QUICK_RE.test(src)) return null;
  const urls = [];
  URL_RE.lastIndex = 0;
  for (let m = URL_RE.exec(src); m; m = URL_RE.exec(src)) {
    const url = m[0].replace(TRAILING_RE, "");
    if (url.length > "https://".length) urls.push({ start: m.index, end: m.index + url.length, url });
  }
  let best = null;
  for (const t of findTokens(src)) {
    if (urls.some((u) => t.start >= u.start && t.start < u.end)) continue;
    best = t.kind === "block" ? { kind: "block", uid: t.uid, start: t.start } : { kind: "page", title: t.title, start: t.start };
    break;
  }
  const first = urls[0];
  if (first && (!best || first.start < best.start)) return { kind: "url", url: first.url };
  if (!best) return null;
  return best.kind === "block" ? { kind: "block", uid: best.uid } : { kind: "page", title: best.title };
}

const textCache = new WeakMap();

// What a shape links to: { kind, title? | uid? | url? } or null. The element's own link wins; a text element without
// one reads its first reference (in its words as written, so a text shown without brackets still links). Pages and
// tags are both "page".
export function linkRef(el) {
  if (!el || el.isDeleted) return null;
  if (typeof el.link === "string" && el.link.trim()) {
    const own = classifyLink(el.link);
    if (own && own.kind !== "other") return own.kind === "page" ? { kind: "page", title: own.title } : own.kind === "block" ? { kind: "block", uid: own.uid } : { kind: "url", url: own.url };
    return null;
  }
  if (el.type !== "text") return null;
  if (typeof (el.originalText ?? el.text) !== "string") return null;
  const text = rawText(el);
  const hit = textCache.get(el);
  if (hit && hit.text === text) return hit.ref;
  const ref = textRef(text);
  textCache.set(el, { text, ref });
  return ref;
}

// "page" | "block" | "url" | null.
export const linkKind = (el) => linkRef(el)?.kind ?? null;

// One mark per shape that links: [{ id, kind, ref, x, y }] with (x, y) the top-left of the shape's box in scene units.
// Text inside a container is marked on the container, unless the container links by itself. Hidden shapes (opacity 0)
// and deleted ones get none. One pass, linear in the number of elements.
export function markedElements(elements) {
  const list = Array.isArray(elements) ? elements : [];
  const out = [];
  const seen = new Set();
  let byId = null;
  const add = (anchor, ref) => {
    if (seen.has(anchor.id) || anchor.opacity === 0) return;
    seen.add(anchor.id);
    const [x1, y1] = elementBounds(anchor);
    if (!Number.isFinite(x1) || !Number.isFinite(y1)) return;
    out.push({ id: anchor.id, kind: ref.kind, ref, x: x1, y: y1 });
  };
  for (const el of list) {
    if (!el || el.isDeleted) continue;
    if (el.containerId) continue;
    const ref = linkRef(el);
    if (ref) add(el, ref);
    else if (el.type === "image") {
      const local = localImageLink(el);
      if (local) add(el, { kind: "local", url: local.url, title: local.title });
    }
  }
  for (const el of list) {
    if (!el || el.isDeleted || el.type !== "text" || !el.containerId) continue;
    const ref = linkRef(el);
    if (!ref) continue;
    if (!byId) byId = new Map(list.filter((e) => e && !e.isDeleted).map((e) => [e.id, e]));
    const box = byId.get(el.containerId);
    if (box && !seen.has(box.id) && !linkRef(box)) add(box, ref);
  }
  return out;
}

const zoomOf = (state) => (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;

// Screen spots of the marks that fall in the view: [{ id, kind, left, top }] relative to the top-left of the drawing
// area. The mark sits outside the shape's top-left corner. At most `cap` marks; the rest are left out.
export function placeMarks(marks, state, { size = GLYPH_SIZE, gap = GLYPH_GAP, cap = GLYPH_CAP } = {}) {
  const out = [];
  if (!Array.isArray(marks) || !marks.length) return out;
  const zoom = zoomOf(state);
  const sx = Number(state?.scrollX) || 0;
  const sy = Number(state?.scrollY) || 0;
  const width = Number(state?.width) || 0;
  const height = Number(state?.height) || 0;
  for (const mark of marks) {
    const left = (mark.x + sx) * zoom - size - gap;
    const top = (mark.y + sy) * zoom - size - gap;
    if (!Number.isFinite(left) || !Number.isFinite(top)) continue;
    if (left > width || top > height || left < -size || top < -size) continue;
    out.push(mark.kind === "local" ? { id: mark.id, kind: mark.kind, left, top, title: mark.ref?.title } : { id: mark.id, kind: mark.kind, left, top });
    if (out.length >= cap) break;
  }
  return out;
}

// The rectangle of the drawing area in page coordinates, from the editor state.
export function areaOf(state) {
  return {
    left: Number(state?.offsetLeft) || 0,
    top: Number(state?.offsetTop) || 0,
    width: Math.max(0, Number(state?.width) || 0),
    height: Math.max(0, Number(state?.height) || 0),
  };
}

// Text with the brackets of page references dropped: [[Page]] reads Page, #[[Two words]] reads #Two words. Aliased
// links, block references and everything else stay as written. Anything but brackets "hide" returns the text as is.
export function displayText(text, { brackets = "show" } = {}) {
  const src = String(text ?? "");
  if (brackets !== "hide" || !src.includes("[[")) return src;
  return hideText(src);
}

// The scene with every text element shown without brackets, for exports and thumbnails. New element objects only
// where the text changed; the input and the saved text are not touched. Same array back when nothing changes.
export function displayElements(elements, { brackets = "show" } = {}) {
  if (brackets !== "hide" || !Array.isArray(elements)) return elements;
  let changed = false;
  const next = elements.map((el) => {
    if (!el || el.type !== "text" || typeof el.text !== "string") return el;
    const text = displayText(el.text, { brackets });
    if (text === el.text) return el;
    changed = true;
    const original = typeof el.originalText === "string" ? displayText(el.originalText, { brackets }) : text;
    return { ...el, text, originalText: original };
  });
  return changed ? next : elements;
}
