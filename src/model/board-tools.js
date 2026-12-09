// Pure helpers for the boards pack: Roam refs on canvas elements, card batches for Plexus Diagram, and the
// board-to-drawing layout. No DOM, no Roam, no PlexusDiagram calls.
import { newElement, boundTextOf, isFrameLike } from "./elements.js";
import { parseEmbedRef } from "./embeds.js";
import { liveElements } from "./scene.js";

const BLOCK_REF = /^\(\(([A-Za-z0-9_-]{9})\)\)$/;
const PAGE_REF = /^\[\[([^[\]]+)\]\]$/;

export const BATCH_SIZE = 45;
export const CARD_PICK_CAP = 200;
export const DRAWING_CARD_CAP = 150;
export const DRAWING_WIDTH = 1600;

// "((uid))" or "[[Page]]" exactly; anything else is null. Result is the ref in Roam syntax.
export function roamRefOf(text) {
  if (typeof text !== "string") return null;
  const t = text.trim();
  if (BLOCK_REF.test(t)) return t;
  const m = PAGE_REF.exec(t);
  if (m && m[1].trim()) return `[[${m[1].trim()}]]`;
  return null;
}

export const uidOfRef = (ref) => BLOCK_REF.exec(String(ref ?? ""))?.[1] ?? null;
export const pageTitleOfRef = (ref) => PAGE_REF.exec(String(ref ?? ""))?.[1] ?? null;

// An embed anchor's ref, else a Roam link, else a text whose whole text is one ref.
export function refOfElement(el) {
  if (!el || el.isDeleted) return null;
  const embed = parseEmbedRef(el.customData?.plexus?.embed);
  if (embed && (embed.kind === "block" || embed.kind === "page")) return embed.ref;
  const linked = roamRefOf(el.link);
  if (linked) return linked;
  if (el.type === "text") return roamRefOf(el.text);
  return null;
}

const SKIP_MISSING = new Set(["frame", "magicframe", "arrow", "line"]);

// Refs of a selection: deduplicated, in selection order. A container takes the ref of its bound text when it has none.
// `missing` counts shapes with no ref (frames and connectors are not counted).
// `refs` rows: { ref, elementIds }, where elementIds are every element that carries that ref (and its container).
export function collectRefs(elements, selection) {
  const all = Array.isArray(elements) ? elements : [];
  const refs = [];
  const byRef = new Map();
  let missing = 0;
  for (const el of liveElements(selection)) {
    if (el.type === "text" && el.containerId) continue;
    const bound = boundTextOf(all, el);
    const ref = refOfElement(el) ?? (bound ? refOfElement(bound) : null);
    if (!ref) {
      if (!SKIP_MISSING.has(el.type)) missing += 1;
      continue;
    }
    let row = byRef.get(ref);
    if (!row) { row = { ref, elementIds: [] }; byRef.set(ref, row); refs.push(row); }
    row.elementIds.push(el.id);
    if (bound) row.elementIds.push(bound.id);
  }
  return { refs, missing };
}

export const cardsFromRefs = (refs) => refs.map((row) => ({ text: row.ref, ref: row.ref }));

export function chunk(list, size = BATCH_SIZE) {
  const out = [];
  const n = Math.max(1, size | 0);
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function missingNote(missing) {
  if (!(missing > 0)) return "";
  return `${missing} ${missing === 1 ? "shape has" : "shapes have"} no Roam link`;
}

// "Board title" or "Board title · Page title".
export function boardLabel(row) {
  const title = String(row?.title ?? "").trim() || "Untitled board";
  const page = String(row?.pageTitle ?? "").trim();
  return page ? `${title} · ${page}` : title;
}

export function cardLabel(card) {
  const title = String(card?.title ?? "").replace(/\s+/g, " ").trim();
  return (title || String(card?.kind ?? "").trim() || String(card?.uid ?? "card")).slice(0, 120);
}

// Arrows whose two ends are bound to elements that became cards -> edges for PlexusDiagram.connect.
// cardOfElement: Map element id -> card uid. A bound text id may stand in for its container id.
export function edgesForCards(elements, cardOfElement) {
  const seen = new Set();
  const out = [];
  for (const el of liveElements(elements)) {
    if (el.type !== "arrow") continue;
    const a = cardOfElement.get(el.startBinding?.elementId);
    const b = cardOfElement.get(el.endBinding?.elementId);
    if (!a || !b || a === b) continue;
    const head0 = !!el.startArrowhead;
    const head1 = !!el.endArrowhead;
    let edge;
    if (head0 && head1) edge = { from: a, to: b, direction: "two" };
    else if (head0) edge = { from: b, to: a, direction: "one" };
    else if (head1) edge = { from: a, to: b, direction: "one" };
    else edge = { from: a, to: b, direction: "none" };
    const key = `${edge.from}>${edge.to}:${edge.direction}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(edge);
  }
  return out;
}

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const validRect = (r) => r && finite(r.x) && finite(r.y) && finite(r.w) && finite(r.h) && r.w >= 0 && r.h >= 0;

// Card rects scaled to fit `width` (never enlarged), relative to the top-left of the shown cards.
// Returns { items: [{ uid, title, kind, x, y, w, h }], total, shown, width, height, scale }.
export function layoutBoard(cards, { width = DRAWING_WIDTH, cap = DRAWING_CARD_CAP, minW = 60, minH = 32 } = {}) {
  const usable = (Array.isArray(cards) ? cards : []).filter((c) => c && c.uid && validRect(c.rect));
  const picked = usable.slice(0, Math.max(0, cap));
  if (!picked.length) return { items: [], total: usable.length, shown: 0, width: 0, height: 0, scale: 1 };
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const c of picked) {
    x1 = Math.min(x1, c.rect.x); y1 = Math.min(y1, c.rect.y);
    x2 = Math.max(x2, c.rect.x + c.rect.w); y2 = Math.max(y2, c.rect.y + c.rect.h);
  }
  const span = Math.max(1, x2 - x1);
  const scale = finite(width) && width > 0 ? Math.min(1, width / span) : 1;
  const items = picked.map((c) => ({
    uid: c.uid, title: c.title ?? "", kind: c.kind ?? "",
    x: (c.rect.x - x1) * scale, y: (c.rect.y - y1) * scale,
    w: Math.max(minW, c.rect.w * scale), h: Math.max(minH, c.rect.h * scale),
  }));
  const w = Math.max(...items.map((i) => i.x + i.w));
  const h = Math.max(...items.map((i) => i.y + i.h));
  return { items, total: usable.length, shown: picked.length, width: w, height: h, scale };
}

// Greedy word wrap by measured width; a word wider than the line is cut. At most maxLines, the last ends in an ellipsis.
export function wrapMeasured(text, maxWidth, fontSize, measure, maxLines = 6) {
  const words = String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines = [];
  let cur = "";
  const fits = (s) => measure(s, fontSize) <= maxWidth;
  for (const word of words) {
    let w = word;
    while (!fits(w) && w.length > 1) {
      let cut = w.length - 1;
      while (cut > 1 && !fits(w.slice(0, cut))) cut -= 1;
      if (cur) { lines.push(cur); cur = ""; }
      lines.push(w.slice(0, cut));
      w = w.slice(cut);
    }
    if (!cur) cur = w;
    else if (fits(`${cur} ${w}`)) cur = `${cur} ${w}`;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  const limit = Math.max(1, maxLines | 0);
  if (lines.length > limit) {
    const kept = lines.slice(0, limit);
    kept[limit - 1] = `${kept[limit - 1].replace(/[\s.…]+$/, "")}…`;
    return kept;
  }
  return lines;
}

// Rectangle + bound text per laid-out card; the rectangle's link is the card ref. origin: scene top-left of the drawing.
// Returns the elements to insert (rectangle then its text, card by card).
export function boardElements(items, { origin = { x: 0, y: 0 }, newId, measure, fontSize = 16, lineHeight = 1.25 } = {}) {
  const out = [];
  const ox = finite(origin?.x) ? origin.x : 0;
  const oy = finite(origin?.y) ? origin.y : 0;
  for (const item of items) {
    const x = ox + item.x;
    const y = oy + item.y;
    const rect = newElement("rectangle", {
      x, y, width: item.w, height: item.h, link: `((${item.uid}))`, backgroundColor: "#f1f3f5", fillStyle: "solid",
    }, { newId });
    out.push(rect);
    const label = String(item.title ?? "").replace(/\s+/g, " ").trim() || item.kind || `((${item.uid}))`;
    const maxLines = Math.max(1, Math.floor((item.h - 8) / (fontSize * lineHeight)));
    const lines = wrapMeasured(label, Math.max(10, item.w - 16), fontSize, measure, maxLines);
    if (!lines.length) continue;
    const tw = Math.max(1, Math.min(item.w - 16, Math.max(...lines.map((l) => measure(l, fontSize)))));
    const th = lines.length * fontSize * lineHeight;
    const text = newElement("text", {
      x: x + (item.w - tw) / 2, y: y + (item.h - th) / 2, width: tw, height: th,
      text: lines.join("\n"), originalText: lines.join("\n"), fontSize, textAlign: "center", verticalAlign: "middle",
      containerId: rect.id, lineHeight,
    }, { newId });
    rect.boundElements = [{ id: text.id, type: "text" }];
    out.push(text);
  }
  return out;
}

export const frameOf = (selection) => liveElements(selection).find(isFrameLike) ?? null;
