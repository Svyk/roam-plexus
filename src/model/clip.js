// Clippings: a passage cut from a PDF page and placed on a drawing as the real typeset region, with the page's Roam
// highlights painted on top. Pure: page-fraction maths, the highlight paint list, the image element and the refresh plan.
// No DOM, no Roam calls. Highlight reading follows Plexus Diagram's src/model/highlight.js and pdf-annotate.js.
import { bump } from "./elements.js";
import { mergePlexusData } from "./embeds.js";
import { placedImage } from "./image-insert.js";
import { ANNOT_HEX, INK_SPACE, safeInkPath } from "./pdf-annotations.js";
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

// { page, frac, text } for a highlight block's props: its bounding rect as page fractions, padded 0.6 rect heights left and
// right (so the last characters are not cut) and 0.3 rect heights up and down. pad scales both (1 = as stated, 0 = none). Null when it has no rect.
export const HIGHLIGHT_PAD_X = 0.6;
export const HIGHLIGHT_PAD_Y = 0.3;
export function fracFromHighlight(props, pad = 1) {
  const rec = highlightRecord(props);
  const position = isObject(rec?.position) ? rec.position : null;
  const rect = isObject(position?.boundingRect) ? position.boundingRect : null;
  const box = rectFractions(rect);
  if (!box) return null;
  const page = Number(rect.pageNumber ?? position.pageNumber);
  if (!Number.isInteger(page) || page < 1) return null;
  const k = Math.max(0, Number(pad) || 0);
  const rectH = Math.abs(Number(rect.y2) - Number(rect.y1));
  const px = (k * HIGHLIGHT_PAD_X * rectH) / Number(rect.width);
  const py = (k * HIGHLIGHT_PAD_Y * rectH) / Number(rect.height);
  const x1 = clamp01(box.x1 - px);
  const y1 = clamp01(box.y1 - py);
  const x2 = clamp01(box.x2 + px);
  const y2 = clamp01(box.y2 + py);
  const frac = normalizeFrac([x1, y1, x2 - x1, y2 - y1]);
  if (!frac) return null;
  const text = isObject(rec.content) && typeof rec.content.text === "string" ? rec.content.text : "";
  return { page, frac, text };
}

const median = (list) => {
  const sorted = [...list].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// Client rects as { left, top, right, bottom } in page fractions; empty, non-finite and off-page ones are dropped.
function pageBoxes(rects, pageRect) {
  const pw = Number(pageRect?.width);
  const ph = Number(pageRect?.height);
  const pl = Number(pageRect?.left);
  const pt = Number(pageRect?.top);
  if (![pw, ph, pl, pt].every(Number.isFinite) || !(pw > 0) || !(ph > 0)) return null;
  const out = [];
  for (const r of Array.from(rects || [])) {
    const left = Number(r?.left);
    const top = Number(r?.top);
    const width = Number(r?.width ?? (r?.right - r?.left));
    const height = Number(r?.height ?? (r?.bottom - r?.top));
    if (![left, top, width, height].every(Number.isFinite) || !(width > 0) || !(height > 0)) continue;
    const box = { left: (left - pl) / pw, top: (top - pt) / ph, right: (left + width - pl) / pw, bottom: (top + height - pt) / ph };
    if (box.right <= 0 || box.bottom <= 0 || box.left >= 1 || box.top >= 1) continue;
    out.push(box);
  }
  return out;
}

// Text lines from span boxes: boxes whose vertical centres lie within half the median box height share a line.
function textLines(boxes) {
  if (!boxes.length) return [];
  const tol = median(boxes.map((b) => b.bottom - b.top)) * 0.5;
  const sorted = boxes.map((b) => ({ ...b, cy: (b.top + b.bottom) / 2 })).sort((a, b) => a.cy - b.cy);
  const lines = [];
  for (const b of sorted) {
    const last = lines[lines.length - 1];
    if (last && b.cy - last.cy <= tol) {
      last.top = Math.min(last.top, b.top);
      last.bottom = Math.max(last.bottom, b.bottom);
      last.n += 1;
      last.cy += (b.cy - last.cy) / last.n;
    } else lines.push({ top: b.top, bottom: b.bottom, cy: b.cy, n: 1 });
  }
  return lines;
}

const EDGE_GROW = 0.35;

// Page fractions of a reader selection, snapped to the text lines. selRects: client rects of the selected text;
// lineRects: client rects of every text-layer span on the page; pageRect: the page element's client rect; pad: extra
// margin as a fraction of the page, left and right. The crop top is the midpoint between the first selected line's top and
// the bottom of the nearest line above it (a line whose centre is above the selection); the bottom likewise below. With no
// line there, the edge sits 0.35 selected-line heights out. Null when no selected rect falls on the page.
export function fracFromSelection({ selRects, lineRects, pageRect, pad = CLIP_PAD } = {}) {
  const sel = pageBoxes(selRects, pageRect);
  if (!sel?.length) return null;
  const others = pageBoxes(lineRects, pageRect) || [];
  const x1 = Math.min(...sel.map((b) => b.left));
  const x2 = Math.max(...sel.map((b) => b.right));
  const top = Math.min(...sel.map((b) => b.top));
  const bottom = Math.max(...sel.map((b) => b.bottom));
  const h = median(sel.map((b) => b.bottom - b.top));
  const lines = textLines(others);
  const above = lines.filter((l) => l.cy < top).sort((a, b) => b.cy - a.cy)[0];
  const below = lines.filter((l) => l.cy > bottom).sort((a, b) => a.cy - b.cy)[0];
  const y1 = above ? Math.min(top, (top + above.bottom) / 2) : top - EDGE_GROW * h;
  const y2 = below ? Math.max(bottom, (bottom + below.top) / 2) : bottom + EDGE_GROW * h;
  const p = Math.max(0, Number(pad) || 0);
  const left = clamp01(x1 - p);
  const right = clamp01(x2 + p);
  const t = clamp01(y1);
  const b = clamp01(y2);
  return normalizeFrac([left, t, right - left, b - t]);
}

// Median selected-line height as a fraction of the page height; 0 when no selected rect falls on the page.
export function selectionLineFrac({ selRects, pageRect } = {}) {
  const sel = pageBoxes(selRects, pageRect);
  return sel?.length ? median(sel.map((b) => b.bottom - b.top)) : 0;
}

export const SETTLE_INK = 200;

// Crop edges that settle in white space. gray: w*h bytes (0 black .. 255 white) of a clip rendered with an extra band of
// pixels above and below. The top edge starts at row `top` (default band), the bottom edge at row `bottom` (default
// h - band). Each moves to the row with the least ink within `band` rows of where it started (ties: closest to the start),
// but only when that row is a gap (at most 0.5 % of the width inked); otherwise it stays. Returns { top, bottom } as rows:
// the crop is rows top..bottom-1.
export function settleEdges(gray, w, h, { band = 0, top, bottom } = {}) {
  const t0 = Math.round(Number.isFinite(top) ? top : band);
  const b0 = Math.round(Number.isFinite(bottom) ? bottom : h - band);
  const keep = { top: t0, bottom: b0 };
  const reach = Math.round(Number(band));
  if (!gray || !(w > 0) || !(h > 0) || gray.length < w * h || !(reach > 0) || !(b0 - t0 > 1)) return keep;
  const gap = Math.floor(w * 0.005);
  // Table rules run down through every row: a column inked in most rows of the strip is a rule, not text, and does not count.
  const y0 = Math.max(0, t0 - reach);
  const y1 = Math.min(h - 1, b0 + reach);
  const rows = y1 - y0 + 1;
  const rule = new Uint8Array(w);
  let ruled = 0;
  for (let x = 0; x < w; x += 1) {
    let n = 0;
    for (let y = y0; y <= y1; y += 1) if (gray[y * w + x] < SETTLE_INK) n += 1;
    if (n >= rows * 0.7) { rule[x] = 1; ruled += 1; }
  }
  if (ruled > w * 0.2) rule.fill(0);
  else for (let x = 0; x < w; x += 1) if (rule[x] === 1) { if (x > 0 && !rule[x - 1]) rule[x - 1] = 2; if (x < w - 1 && !rule[x + 1]) rule[x + 1] = 2; }
  const ink = (y) => {
    let n = 0;
    const base = y * w;
    for (let x = 0; x < w; x += 1) if (!rule[x] && gray[base + x] < SETTLE_INK) n += 1;
    return n;
  };
  const best = (edge) => {
    let row = edge;
    let least = Infinity;
    for (let y = Math.max(0, edge - reach); y <= Math.min(h - 1, edge + reach); y += 1) {
      const n = ink(y);
      if (n < least || (n === least && Math.abs(y - edge) < Math.abs(row - edge))) { least = n; row = y; }
    }
    return least <= gap ? row : edge;
  };
  const top1 = best(t0);
  const bottom1 = best(b0);
  return bottom1 - top1 > 1 ? { top: top1, bottom: bottom1 } : keep;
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

// Pen stroke width, as a fraction of the page width: Plexus Diagram draws ink 2.2 px wide on a page about 800 px across.
export const INK_WIDTH_FRAC = 2.2 / 800;
export const NOTE_DOT_FRAC = 0.006;
export const NOTE_LABEL_MAX = 40;

// Ink path (page space, 0..INK_SPACE) to points in clip-local fractions: local = page / INK_SPACE, shifted by the clip
// corner and divided by its size. Only M/L paths pass (safeInkPath).
export function inkPoints(d, frac) {
  const f = normalizeFrac(frac);
  const safe = safeInkPath(d);
  if (!f || !safe) return [];
  const nums = safe.match(/-?\d*\.?\d+/g)?.map(Number) ?? [];
  const out = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    out.push([r6((nums[i] / INK_SPACE - f[0]) / f[2]), r6((nums[i + 1] / INK_SPACE - f[1]) / f[3])]);
  }
  return out;
}

// The pen and note items of a page (pdfAnnotationsOnPage) that fall on the clip, in clip-local fractions:
// { kind: "ink", uid, color, hex, strokes: [[[x, y], ...]] } and { kind: "note", uid, color, hex, x, y, label }.
// A stroke wholly outside the clip is dropped, and so is an item with none left; a note outside the clip is dropped.
function annotationItems(annotations, f) {
  const [fx, fy, fw, fh] = f;
  const out = [];
  for (const item of annotations || []) {
    const color = Object.hasOwn(ANNOT_HEX, item?.color) ? item.color : "yellow";
    const hex = ANNOT_HEX[color];
    if (item?.kind === "ink") {
      const strokes = [];
      for (const d of item.paths || []) {
        const pts = inkPoints(d, f);
        if (!pts.length) continue;
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        if (Math.max(...xs) < 0 || Math.min(...xs) > 1 || Math.max(...ys) < 0 || Math.min(...ys) > 1) continue;
        strokes.push(pts);
      }
      if (strokes.length) out.push({ kind: "ink", uid: item.uid || "", color, hex, strokes });
    } else if (item?.kind === "note") {
      const x = (Number(item.x) - fx) / fw;
      const y = (Number(item.y) - fy) / fh;
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) continue;
      const text = String(item.text ?? "").replace(/\s+/g, " ").trim();
      out.push({ kind: "note", uid: item.uid || "", color, hex, x: r6(x), y: r6(y), label: text.slice(0, NOTE_LABEL_MAX) });
    }
  }
  return out;
}

// What to paint on a clip: the highlight rects that overlap the clip rect, each cut to it and mapped into clip-local
// fractions (0..1): [{ uid, color, fill, x, y, w, h }]; then the page's pen strokes and note markers on it (annotations:
// pdfAnnotationsOnPage items), as { kind: "ink" | "note", ... } items. Highlights come first so marks paint over them.
export function paintList(highlights, frac, annotations = []) {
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
  return out.concat(annotationItems(annotations, f));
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
    if (r.kind) continue;
    ctx.fillStyle = r.fill;
    ctx.fillRect(r.x * width, r.y * height, r.w * width, r.h * height);
    n += 1;
  }
  ctx.restore?.();
  return n;
}

// Paints the pen strokes and note markers of the list over the clip, after the highlights. pageWidthPx: the whole
// page's width at this render scale (canvas width over the clip's width fraction), which sets the pen width.
export function paintMarks(ctx, list, width, height, pageWidthPx, { Path2DCtor = globalThis.Path2D } = {}) {
  if (!ctx || !list?.some((i) => i.kind)) return 0;
  const pen = Math.max(1.5, INK_WIDTH_FRAC * (Number(pageWidthPx) || width));
  let n = 0;
  ctx.save?.();
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const item of list) {
    if (item.kind === "ink") {
      ctx.strokeStyle = item.hex;
      ctx.lineWidth = pen;
      for (const stroke of item.strokes) {
        const path = Path2DCtor ? new Path2DCtor() : ctx;
        if (!Path2DCtor) ctx.beginPath();
        const [x0, y0] = stroke[0];
        path.moveTo(x0 * width, y0 * height);
        if (stroke.length === 1) path.lineTo(x0 * width, y0 * height);
        for (const [x, y] of stroke.slice(1)) path.lineTo(x * width, y * height);
        if (Path2DCtor) ctx.stroke(path);
        else ctx.stroke();
      }
      n += 1;
    } else if (item.kind === "note") {
      const r = Math.max(3, NOTE_DOT_FRAC * (Number(pageWidthPx) || width));
      const cx = item.x * width;
      const cy = item.y * height;
      ctx.fillStyle = item.hex;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      if (item.label) {
        ctx.font = `${Math.round(r * 2.4)}px sans-serif`;
        ctx.textBaseline = "middle";
        ctx.fillStyle = item.hex;
        ctx.fillText(item.label, cx + r * 1.8, cy);
      }
      n += 1;
    }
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
// pageUrl: the `:pdf/url` of the highlight's page (Roam writes a highlight on the PDF's home page); the PDF blocks whose
// URL equals it come first.
export function resolvePdfBlock(blocks, highlight, pageUrl = "") {
  const all = (blocks || []).filter((b) => b && typeof b.string === "string" && PDF_BLOCK.test(b.string));
  const homed = pageUrl ? all.filter((b) => pdfUrlOf(b.string) === pageUrl) : [];
  const pdfs = homed.length ? homed : all;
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
