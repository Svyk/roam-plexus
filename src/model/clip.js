// Clippings: a passage cut from a PDF page and placed on a drawing as the real typeset region, with the page's Roam
// highlights painted on top. Pure: page-fraction maths, the highlight paint list, the image element and the refresh plan.
// No DOM, no Roam calls. Highlight reading follows Plexus Diagram's src/model/highlight.js and pdf-annotate.js.
import { bump } from "./elements.js";
import { mergePlexusData } from "./embeds.js";
import { placedImage } from "./image-insert.js";
import { normalizeFrac } from "./region.js";

export const CLIP_KEY = "clip";
export const CLIP_WIDTH = 420;
export const CLIP_MAX_PX = 2400;
export const CLIP_PAD = 0.004;
export const CLIP_ALPHA = 0.35;

// Plexus highlight colour names (Diagram HIGHLIGHT_COLORS) to the fill painted over the clipped text.
export const HIGHLIGHT_FILL = Object.freeze({
  yellow: "#ffd400", green: "#4cd964", blue: "#4da3ff", pink: "#ff7ac8", purple: "#b57cff", orange: "#ff9f40", red: "#ff5252", gray: "#9aa0a6",
});

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clamp01 = (n) => Math.min(1, Math.max(0, n));
const COLOR_TOKEN = /#h\/([A-Za-z]+)/;
const PDF_BLOCK = /^\s*\{\{(?:\[\[pdf\]\]|pdf):\s*(\S+?)\s*\}\}/i;

// Props as Roam returns them (":pdf-highlight" keys, nested) with the leading colon removed from every key.
export function plainKeys(value, depth = 0) {
  if (Array.isArray(value)) return value.map((v) => plainKeys(v, depth + 1));
  if (!isObject(value) || depth > 12) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k.startsWith(":") ? k.slice(1) : k] = plainKeys(v, depth + 1);
  return out;
}

function highlightRecord(props) {
  if (typeof props === "string") {
    try { props = JSON.parse(props); } catch { return null; }
  }
  if (!isObject(props)) return null;
  const raw = plainKeys(props)["pdf-highlight"];
  return isObject(raw) ? raw : null;
}

export function isHighlightProps(props) {
  return !!highlightRecord(props);
}

// { x1, y1, x2, y2 } in page fractions from a stored rect (page pixels over the page width and height), or null.
function rectFractions(rect) {
  if (!isObject(rect)) return null;
  const w = Number(rect.width);
  const h = Number(rect.height);
  const v = [rect.x1, rect.y1, rect.x2, rect.y2].map(Number);
  if (!(w > 0) || !(h > 0) || !v.every(Number.isFinite)) return null;
  const box = { x1: clamp01(v[0] / w), y1: clamp01(v[1] / h), x2: clamp01(v[2] / w), y2: clamp01(v[3] / h) };
  return box.x2 > box.x1 && box.y2 > box.y1 ? box : null;
}

const r6 = (n) => Math.round(n * 1e6) / 1e6;
const toXywh = (b) => ({ x: r6(b.x1), y: r6(b.y1), w: r6(b.x2 - b.x1), h: r6(b.y2 - b.y1) });

// { page, frac, text } for a highlight block's props: its bounding rect as page fractions, padded a little. Null when it has none.
export function fracFromHighlight(props, pad = CLIP_PAD) {
  const rec = highlightRecord(props);
  const position = isObject(rec?.position) ? rec.position : null;
  const rect = isObject(position?.boundingRect) ? position.boundingRect : null;
  const box = rectFractions(rect);
  if (!box) return null;
  const page = Number(rect.pageNumber ?? position.pageNumber);
  if (!Number.isInteger(page) || page < 1) return null;
  const p = Math.max(0, Number(pad) || 0);
  const x1 = clamp01(box.x1 - p);
  const y1 = clamp01(box.y1 - p);
  const x2 = clamp01(box.x2 + p);
  const y2 = clamp01(box.y2 + p);
  const frac = normalizeFrac([x1, y1, x2 - x1, y2 - y1]);
  if (!frac) return null;
  const text = isObject(rec.content) && typeof rec.content.text === "string" ? rec.content.text : "";
  return { page, frac, text };
}

// Page fractions of a reader selection. rects: DOM client rects of the selected text; pageRect: the page element's
// client rect; pad: extra margin as a fraction of the page. Rects that miss the page are ignored. Null when none fall on it.
export function fracFromClientRects(rects, pageRect, pad = CLIP_PAD) {
  const pw = Number(pageRect?.width);
  const ph = Number(pageRect?.height);
  const pl = Number(pageRect?.left);
  const pt = Number(pageRect?.top);
  if (![pw, ph, pl, pt].every(Number.isFinite) || !(pw > 0) || !(ph > 0)) return null;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const r of Array.from(rects || [])) {
    const left = Number(r?.left);
    const top = Number(r?.top);
    const width = Number(r?.width ?? (r?.right - r?.left));
    const height = Number(r?.height ?? (r?.bottom - r?.top));
    if (![left, top, width, height].every(Number.isFinite) || !(width > 0) || !(height > 0)) continue;
    const a = (left - pl) / pw;
    const b = (top - pt) / ph;
    const c = (left + width - pl) / pw;
    const d = (top + height - pt) / ph;
    if (c <= 0 || d <= 0 || a >= 1 || b >= 1) continue;
    x1 = Math.min(x1, a);
    y1 = Math.min(y1, b);
    x2 = Math.max(x2, c);
    y2 = Math.max(y2, d);
  }
  if (!Number.isFinite(x1)) return null;
  const p = Math.max(0, Number(pad) || 0);
  x1 = clamp01(x1 - p);
  y1 = clamp01(y1 - p);
  x2 = clamp01(x2 + p);
  y2 = clamp01(y2 + p);
  return normalizeFrac([x1, y1, x2 - x1, y2 - y1]);
}

export function highlightColorName(string) {
  const m = COLOR_TOKEN.exec(typeof string === "string" ? string : "");
  const name = m ? m[1].toLowerCase() : "";
  return Object.hasOwn(HIGHLIGHT_FILL, name) ? name : "gray";
}

// Every text or area highlight on `page` among the blocks: [{ uid, color, text, rects: [{ x, y, w, h }] }] in page fractions.
// blocks: [{ uid, string, props }].
export function highlightsOnPage(blocks, page) {
  const want = Number(page);
  const out = [];
  if (!Number.isInteger(want) || want < 1) return out;
  for (const block of blocks || []) {
    const rec = highlightRecord(block?.props);
    const position = isObject(rec?.position) ? rec.position : null;
    if (!position) continue;
    const n = Number(position.boundingRect?.pageNumber ?? position.pageNumber);
    if (n !== want) continue;
    const list = Array.isArray(position.rects) && position.rects.length ? position.rects : [position.boundingRect];
    const rects = list.map(rectFractions).filter(Boolean).map(toXywh);
    if (!rects.length) continue;
    out.push({
      uid: block.uid || "",
      color: highlightColorName(block.string),
      text: isObject(rec.content) && typeof rec.content.text === "string" ? rec.content.text : "",
      rects,
    });
  }
  return out;
}

// The highlight rects that overlap the clip rect, each cut to it and mapped into clip-local fractions (0..1):
// [{ uid, color, fill, x, y, w, h }].
export function paintList(highlights, frac) {
  const f = normalizeFrac(frac);
  if (!f) return [];
  const [fx, fy, fw, fh] = f;
  const out = [];
  for (const hl of highlights || []) {
    for (const r of hl?.rects || []) {
      const x1 = Math.max(fx, r.x);
      const y1 = Math.max(fy, r.y);
      const x2 = Math.min(fx + fw, r.x + r.w);
      const y2 = Math.min(fy + fh, r.y + r.h);
      if (x2 - x1 <= 1e-6 || y2 - y1 <= 1e-6) continue;
      const color = Object.hasOwn(HIGHLIGHT_FILL, hl.color) ? hl.color : "gray";
      out.push({
        uid: hl.uid || "", color, fill: HIGHLIGHT_FILL[color],
        x: r6((x1 - fx) / fw), y: r6((y1 - fy) / fh), w: r6((x2 - x1) / fw), h: r6((y2 - y1) / fh),
      });
    }
  }
  return out;
}

// Render scale (pixels per PDF point) that gives the clip about 2x its element width in pixels, capped so neither side
// passes maxPx. Returns { scale, width, height } (canvas pixels, at least 1).
export function clipScale({ frac, pageWidth, pageHeight, targetWidth = CLIP_WIDTH, maxPx = CLIP_MAX_PX, sharpness = 2 } = {}) {
  const f = normalizeFrac(frac);
  const pw = Number(pageWidth);
  const ph = Number(pageHeight);
  if (!f || !(pw > 0) || !(ph > 0)) return null;
  const clipW = f[2] * pw;
  const clipH = f[3] * ph;
  let scale = (sharpness * targetWidth) / clipW;
  scale = Math.min(scale, maxPx / clipW, maxPx / clipH);
  if (!(scale > 0)) return null;
  return { scale, width: Math.max(1, Math.round(clipW * scale)), height: Math.max(1, Math.round(clipH * scale)) };
}

// Paints the list on a 2d canvas context of `width` by `height` pixels: multiply blend at CLIP_ALPHA, state restored after.
export function paintOnto(ctx, list, width, height, alpha = CLIP_ALPHA) {
  if (!ctx || !list?.length) return 0;
  let n = 0;
  ctx.save?.();
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = alpha;
  for (const r of list) {
    ctx.fillStyle = r.fill;
    ctx.fillRect(r.x * width, r.y * height, r.w * width, r.h * height);
    n += 1;
  }
  ctx.restore?.();
  return n;
}

export function clipHeight(width, size) {
  const w = Number(size?.width);
  const h = Number(size?.height);
  return w > 0 && h > 0 ? Math.max(1, Math.round((width * h) / w)) : Math.round(width);
}

// The clipping image element. size: the rendered picture { width, height } in pixels (sets the aspect). The element
// links to its pin and carries customData.plexus.clip = { pin, pdf, pg, f, hl?, made }.
export function clipElementSpec({
  elementId, fileId, url = "pending", center = { x: 0, y: 0 }, width = CLIP_WIDTH, size, pin, pdf, page, frac, hl = "", made = Date.now(),
} = {}) {
  const f = normalizeFrac(frac);
  if (!elementId || !fileId || !pin || !pdf || !f || !Number.isInteger(page)) return null;
  const w = Math.max(1, Math.round(Number(width) || CLIP_WIDTH));
  const h = clipHeight(w, size);
  const cx = Number(center?.x ?? center?.[0]) || 0;
  const cy = Number(center?.y ?? center?.[1]) || 0;
  const el = placedImage({ elementId, fileId, url, link: `((${pin}))`, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), width: w, height: h });
  if (!el) return null;
  const clip = { pin, pdf, pg: page, f, ...(hl ? { hl } : {}), made };
  el.customData = mergePlexusData(el.customData, { [CLIP_KEY]: clip });
  return el;
}

export function clipOf(el) {
  const clip = el?.customData?.plexus?.[CLIP_KEY];
  if (!el || el.type !== "image" || el.isDeleted || !isObject(clip)) return null;
  if (!clip.pin || !clip.pdf || !Number.isInteger(clip.pg) || !normalizeFrac(clip.f)) return null;
  return clip;
}

// Image elements with a clipping record among `ids` (every element when ids is null): [{ id, clip }].
export function refreshPlan(elements, ids = null) {
  const want = ids ? new Set(ids) : null;
  const out = [];
  for (const el of elements || []) {
    if (want && !want.has(el.id)) continue;
    const clip = clipOf(el);
    if (clip) out.push({ id: el.id, clip });
  }
  return out;
}

// The element after a refresh: the new picture's file, the same place and size, the record's `made` set.
export function refreshedElement(el, { fileId, url = "", made = Date.now() } = {}) {
  const clip = clipOf(el);
  if (!clip || !fileId) return null;
  const base = mergePlexusData(el.customData, { [CLIP_KEY]: { ...clip, made } });
  return bump(el, { fileId, status: "saved", customData: url ? { ...base, firebaseUrl: url } : base });
}

const strip = (v) => (typeof v === "string" ? v.trim() : "");
const hashOf = (props) => {
  let value = props;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { value = {}; }
  }
  const flat = plainKeys(value) || {};
  return { hash: strip(flat["pdf-content-hash"]), fp: Array.isArray(flat["pdf-fingerprints"]) ? flat["pdf-fingerprints"].filter((v) => typeof v === "string") : [] };
};

export function pdfUrlOf(string) {
  const m = PDF_BLOCK.exec(typeof string === "string" ? string : "");
  return m ? m[1] : "";
}

// The PDF block on the highlight's page. blocks: [{ uid, string, props }] for the page. Several PDF blocks: the one whose
// content hash or fingerprint matches the highlight's, else the first. highlight: { props } of the highlight block.
export function resolvePdfBlock(blocks, highlight) {
  const pdfs = (blocks || []).filter((b) => b && typeof b.string === "string" && PDF_BLOCK.test(b.string));
  if (!pdfs.length) return null;
  if (pdfs.length === 1) return pdfs[0];
  const want = hashOf(highlight?.props);
  if (want.hash || want.fp.length) {
    for (const block of pdfs) {
      const got = hashOf(block.props);
      if (want.hash && got.hash === want.hash) return block;
      if (want.fp.length && got.fp.some((v) => want.fp.includes(v))) return block;
    }
  }
  return pdfs[0];
}
