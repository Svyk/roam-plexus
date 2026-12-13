// PDF pages on a drawing (EXP-8): the page list a person types and where each rendered page lands. Pure: the rendering
// itself is in Plexus Extras (pdf.js); Plexus keeps no PDF reader of its own.
import { baseElement } from "./embeds.js";
import { placedImage } from "./image-insert.js";

export const PDF_MAX_BYTES = 50 * 1024 * 1024;
export const PDF_MAX_PAGES = 30;
export const PDF_SCALES = Object.freeze([1, 1.5, 2, 3]);
export const PDF_LAYOUTS = Object.freeze(["column", "row", "grid"]);
export const PDF_META_KEY = "plexusPdf";

// "", "all", "3", "1-5", "1, 3-5, 8" -> { pages } in the order given, each once (a reversed range counts down), or
// { error } in plain words. Same rules as Extras' parsePageRange, so a bad list fails before anything renders.
export function parsePdfPageSpec(spec, totalPages, { maxPages = PDF_MAX_PAGES } = {}) {
  const total = Math.floor(Number(totalPages));
  if (!Number.isFinite(total) || total < 1) return { error: "The PDF has no pages" };
  const text = String(spec ?? "").trim().toLowerCase();
  if (!text || text === "all") {
    const pages = [];
    for (let p = 1; p <= Math.min(total, maxPages); p += 1) pages.push(p);
    return { pages };
  }
  const seen = new Set();
  const pages = [];
  for (const raw of text.split(",")) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part);
    if (!m) return { error: `"${part}" is not a page or a range like 1-5` };
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    const step = a <= b ? 1 : -1;
    for (let p = a; ; p += step) {
      if (p < 1 || p > total) return { error: `Page ${p} is not in this PDF (it has ${total} page${total === 1 ? "" : "s"})` };
      if (!seen.has(p)) {
        seen.add(p);
        pages.push(p);
        if (pages.length > maxPages) return { error: `Pick up to ${maxPages} pages at a time` };
      }
      if (p === b) break;
    }
  }
  if (!pages.length) return { error: "Pick at least one page" };
  return { pages };
}

const FRAME_PAD = 16;
const FRAME_TITLE = 8;

// Rendered pages to image elements (and frames), laid out as a column, a row or a grid and centred on `center`.
// rendered: Extras' [{ page, width, height }] in PDF points; fileIds and urls line up with it. A page without a url
// keeps its picture in the drawing's files only. Returns { elements, imageIds, frameIds }.
export function pdfPageElements({
  rendered, fileIds, urls = [], sourceName = "", totalPages = 0, center = { x: 0, y: 0 }, layout = "column", gap = 28,
  frame = false, lock = false, maxWidth = 720, newId,
} = {}) {
  const list = Array.isArray(rendered) ? rendered : [];
  const ids = Array.isArray(fileIds) ? fileIds : [];
  const mode = PDF_LAYOUTS.includes(layout) ? layout : "column";
  const space = Math.max(0, Number(gap) || 0) + (frame ? FRAME_PAD * 2 + FRAME_TITLE : 0);
  const cap = Number(maxWidth) > 0 ? Number(maxWidth) : 720;
  const sizes = list.map((r) => {
    const w = Math.max(1, Number(r?.width) || 1);
    const h = Math.max(1, Number(r?.height) || 1);
    const k = w > cap ? cap / w : 1;
    return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
  });

  // Top-left of each page relative to the layout's own top-left.
  const cols = mode === "column" ? 1 : mode === "row" ? Math.max(1, sizes.length) : Math.max(1, Math.ceil(Math.sqrt(sizes.length)));
  const colW = [];
  const rowH = [];
  sizes.forEach((s, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colW[c] = Math.max(colW[c] ?? 0, s.width);
    rowH[r] = Math.max(rowH[r] ?? 0, s.height);
  });
  const offset = (arr, n) => arr.slice(0, n).reduce((sum, v) => sum + v + space, 0);
  const totalW = colW.reduce((a, v) => a + v, 0) + space * Math.max(0, colW.length - 1);
  const totalH = rowH.reduce((a, v) => a + v, 0) + space * Math.max(0, rowH.length - 1);
  const cx = Number(center?.x ?? center?.[0]) || 0;
  const cy = Number(center?.y ?? center?.[1]) || 0;
  const left = cx - totalW / 2;
  // With frames the outer boxes are what gets centred: each frame's title strip sits above its page.
  const top = cy - totalH / 2 + (frame ? FRAME_TITLE / 2 : 0);

  const elements = [];
  const imageIds = [];
  const frameIds = [];
  list.forEach((r, i) => {
    const fileId = ids[i];
    if (!fileId) return;
    const size = sizes[i];
    const x = left + offset(colW, i % cols);
    const y = top + offset(rowH, Math.floor(i / cols));
    const url = typeof urls[i] === "string" && urls[i] ? urls[i] : null;
    const el = placedImage({ elementId: String(newId()), fileId, url: url ?? "pending", x, y, width: size.width, height: size.height });
    const meta = { page: Number(r?.page) || i + 1, totalPages: Number(totalPages) || 0, sourceName: String(sourceName ?? "") };
    el.customData = { ...(url ? { firebaseUrl: url } : {}), [PDF_META_KEY]: meta };
    if (lock) el.locked = true;
    imageIds.push(el.id);
    if (frame) {
      const frameEl = {
        ...baseElement(String(newId()), "frame", x - FRAME_PAD, y - FRAME_PAD - FRAME_TITLE, size.width + FRAME_PAD * 2, size.height + FRAME_PAD * 2 + FRAME_TITLE),
        name: meta.sourceName ? `${meta.sourceName} · p.${meta.page}` : `Page ${meta.page}`,
      };
      el.frameId = frameEl.id;
      frameIds.push(frameEl.id);
      elements.push(el, frameEl);
    } else {
      elements.push(el);
    }
  });
  return { elements, imageIds, frameIds };
}
