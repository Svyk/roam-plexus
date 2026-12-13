// Pure helpers for image occlusion cards: masks, which masks are drawn on a card, the picture area, the SVG overlay
// and the card text. No DOM, no Roam. Masks are rectangles (or ellipses the user tagged) with customData.plexus.mask.
import { bump, newElement } from "./elements.js";
import { mergePlexusData } from "./embeds.js";
import { commonBounds, elementBounds, liveElements } from "./scene.js";

export const MAX_CARDS = 60;
export const AREA_PAD = 24;
export const MASK_FILL = "#495057";
export const ACCENT_FILL = "#f59f00";
export const BG_FILL = "#ffffff";
export const MASK_SIZE = Object.freeze({ width: 160, height: 100 });
export const HIDDEN_OPACITY = 10;
export const MASK_FADE_MS = 200;
export const CONTAINER_STRING = "Flashcards";
export const MODES = Object.freeze({ one: "Hide one, show the rest", all: "Hide all, guess one" });

const fin = (n, d = 0) => (Number.isFinite(Number(n)) ? Number(n) : d);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round2 = (n) => Math.round(n * 100) / 100;

export const isMask = (el) => !!el && !el.isDeleted && (el.type === "rectangle" || el.type === "ellipse") && el.customData?.plexus?.mask === true;
export const masksOf = (elements) => liveElements(elements).filter(isMask);
const isFrame = (el) => !!el && (el.type === "frame" || el.type === "magicframe");

const maskProps = (extra = {}) => ({
  backgroundColor: MASK_FILL, fillStyle: "solid", strokeColor: "transparent", strokeWidth: 0, strokeStyle: "solid",
  roughness: 0, opacity: 100, roundness: null, ...extra,
});

// A new mask rectangle. bounds is [x1, y1, x2, y2]; a degenerate box gets the default size.
export function newMask(bounds, { newId } = {}) {
  const [x1, y1, x2, y2] = (bounds ?? []).map((n) => fin(n));
  const w = x2 - x1 > 0 ? x2 - x1 : MASK_SIZE.width;
  const h = y2 - y1 > 0 ? y2 - y1 : MASK_SIZE.height;
  return newElement("rectangle", {
    x: x1, y: y1, width: w, height: h, ...maskProps(),
    customData: { plexus: { mask: true } },
  }, newId ? { newId } : undefined);
}

// Mask rectangles for "Add mask": one per selected shape (sized to it), or one at the centre of the view.
export function planAdd(selected, centre, zoom = 1, { newId } = {}) {
  const shapes = (Array.isArray(selected) ? selected : []).filter((el) => el && !el.isDeleted && !el.locked && !isMask(el) && !isFrame(el) && el.type !== "text" && el.type !== "arrow" && el.type !== "line" && el.type !== "freedraw");
  if (shapes.length) return shapes.map((el) => newMask(elementBounds(el), { newId }));
  const k = clamp(fin(zoom, 1) || 1, 0.1, 10);
  const w = MASK_SIZE.width / k;
  const h = MASK_SIZE.height / k;
  const cx = fin(centre?.x);
  const cy = fin(centre?.y);
  return [newMask([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], { newId })];
}

// Patches that tag the given rectangles and ellipses as masks. Locked and deleted elements are skipped.
export function tagMasks(elements) {
  const out = new Map();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || el.locked || (el.type !== "rectangle" && el.type !== "ellipse")) continue;
    out.set(el.id, bump(el, { ...maskProps(), customData: mergePlexusData(el.customData, { mask: true }) }));
  }
  return out;
}

// Hide (faint) or show every mask in the drawing. The first run hides; a second restores the opacity they had.
export function toggleMasks(elements) {
  const masks = masksOf(elements).filter((el) => !el.locked);
  if (!masks.length) return { patches: new Map(), hiding: false };
  const hiding = masks.some((el) => el.customData.plexus.maskHidden !== true);
  const patches = new Map();
  for (const el of masks) {
    const p = el.customData.plexus;
    if (hiding && p.maskHidden !== true) {
      patches.set(el.id, bump(el, { opacity: HIDDEN_OPACITY, customData: mergePlexusData(el.customData, { maskHidden: true, maskOpacity: fin(el.opacity, 100) }) }));
    } else if (!hiding && p.maskHidden === true) {
      const back = clamp(fin(p.maskOpacity, 100), 1, 100);
      patches.set(el.id, bump(el, { opacity: back, customData: mergePlexusData(el.customData, { maskHidden: false }) }));
    }
  }
  return { patches, hiding };
}

// ---- which masks, and where ---------------------------------------------------------------------------------------

const rectOf = (el) => { const [x1, y1, x2, y2] = elementBounds(el); return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 }; };
const insideRect = (rect, el) => {
  const [x1, y1, x2, y2] = elementBounds(el);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  return cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h;
};
export const inFrame = (frame, el) => el.frameId === frame.id || insideRect(rectOf(frame), el);

// The masks the command can work on: { selected, frame, frameName, all }. Selected masks win, then the selected frame.
export function maskSets(elements, selectedIds) {
  const live = liveElements(elements);
  const all = live.filter(isMask);
  const ids = new Set(selectedIds ?? []);
  const selected = all.filter((el) => ids.has(el.id));
  const frames = live.filter((el) => isFrame(el) && ids.has(el.id));
  const frame = frames[0] ?? null;
  const inside = frame ? all.filter((el) => inFrame(frame, el)) : [];
  return { selected, frame, inside, all };
}

// Rectangle every picture of the run covers: the frame the masks sit in, else the masks plus 24 px.
export function cardArea(masks, elements, pad = AREA_PAD) {
  const list = (Array.isArray(masks) ? masks : []).filter(Boolean);
  if (!list.length) return null;
  const frames = liveElements(elements).filter(isFrame);
  const fid = list[0].frameId;
  if (fid && list.every((m) => m.frameId === fid)) {
    const frame = frames.find((f) => f.id === fid);
    if (frame) { const r = rectOf(frame); if (r.w > 0 && r.h > 0) return r; }
  }
  const b = commonBounds(list);
  if (!b) return null;
  return { x: b[0] - pad, y: b[1] - pad, w: b[2] - b[0] + 2 * pad, h: b[3] - b[1] + 2 * pad };
}

// Everything that is not a mask or a frame and touches the area, plus bound text of those shapes.
export function baseElements(elements, area) {
  if (!area) return [];
  const live = liveElements(elements).filter((el) => !isMask(el) && !isFrame(el));
  const hit = new Set();
  for (const el of live) {
    const [x1, y1, x2, y2] = elementBounds(el);
    if (x2 >= area.x && x1 <= area.x + area.w && y2 >= area.y && y1 <= area.y + area.h) hit.add(el.id);
  }
  for (const el of live) if (el.type === "text" && el.containerId && hit.has(el.containerId)) hit.add(el.id);
  return live.filter((el) => hit.has(el.id));
}

// ---- cards --------------------------------------------------------------------------------------------------------

export const cleanMode = (mode) => (mode === "all" ? "all" : "one");

// Masks drawn on a question: the asked one in the accent colour, and with "all" every other one as well.
export function questionMasks(masks, askedId, mode) {
  const m = cleanMode(mode);
  return (masks ?? []).filter((el) => m === "all" || el.id === askedId).map((el) => ({ mask: el, accent: el.id === askedId }));
}

// Masks drawn on an answer: the asked one is gone; with "all" the others stay.
export function answerMasks(masks, askedId, mode) {
  const m = cleanMode(mode);
  return m === "all" ? (masks ?? []).filter((el) => el.id !== askedId).map((el) => ({ mask: el, accent: false })) : [];
}

// Reading order for cards: top to bottom, then left to right.
export const readingMasks = (masks) => [...(masks ?? [])].sort((a, b) => fin(a.y) - fin(b.y) || fin(a.x) - fin(b.x) || String(a.id).localeCompare(String(b.id)));

export function buildPlan(masks, { cap = MAX_CARDS } = {}) {
  const ordered = readingMasks(masks);
  const limit = Math.max(0, Math.floor(fin(cap, MAX_CARDS)));
  const used = ordered.slice(0, limit);
  return { total: ordered.length, count: used.length, capped: ordered.length > used.length, masks: used };
}

export const cleanTag = (raw) => String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
export const cardText = (url, tag) => `![](${url})${cleanTag(tag) ? ` ${cleanTag(tag)}` : ""}`;
export const answerText = (url) => `![](${url})`;

// The question block of a plain card, from a template. {{question}} and {{answer}} are the pictures, {{label}} the
// mask's words, {{tag}} the card tag. The default reproduces cardText. A template with {{answer}} keeps the answer in
// the question block, so no answer child is written.
export const CARD_TEMPLATE = "{{question}} {{tag}}";
export const CARD_TOKENS = Object.freeze(["question", "answer", "label", "tag"]);
export function readCardTemplate(raw) {
  const s = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!s) return { template: CARD_TEMPLATE };
  if (s.length > 400) return { error: "The card template is too long" };
  if (!s.includes("{{question}}")) return { error: "The card template needs {{question}}" };
  return { template: s };
}
export const templateHasAnswer = (template) => String(template ?? "").includes("{{answer}}");
export function fillCardTemplate(template, { question = "", answer = "", label = "", tag = "" } = {}) {
  const values = { question: question ? `![](${question})` : "", answer: answer ? `![](${answer})` : "", label: String(label ?? "").replace(/\s+/g, " ").trim(), tag: cleanTag(tag) };
  return String(template || CARD_TEMPLATE).replace(/\{\{(question|answer|label|tag)\}\}/g, (_, k) => values[k]).replace(/\s+/g, " ").trim();
}

// Clean options from raw form values. { options } or { error }.
export function readOptions(values, { has = {} } = {}) {
  const raw = values ?? {};
  const which = ["selected", "frame", "all"].includes(raw.which) && has[raw.which] ? raw.which : (has.selected ? "selected" : has.frame ? "frame" : "all");
  if (!has[which]) return { error: "Add masks first" };
  const where = raw.where === "page" ? "page" : "drawing";
  const page = String(raw.page ?? "").replace(/\s+/g, " ").trim();
  if (where === "page" && !page) return { error: "Type the page title" };
  if (page.length > 300 || /\[\[|\]\]/.test(page)) return { error: "That page title does not work" };
  const review = raw.review === true || raw.review === "true";
  return { options: { which, mode: cleanMode(raw.mode), where, page, tag: cleanTag(raw.tag), review } };
}

// ---- the picture ---------------------------------------------------------------------------------------------------

const COLOUR = /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20}|rgba?\([\d\s.,%]+\))$/;
const colour = (c, fallback) => (typeof c === "string" && COLOUR.test(c.trim()) && c.trim() !== "transparent" ? c.trim() : fallback);

function maskShape(el, accent, ox, oy) {
  const x = round2(fin(el.x) - ox);
  const y = round2(fin(el.y) - oy);
  const w = Math.max(0, round2(fin(el.width)));
  const h = Math.max(0, round2(fin(el.height)));
  const fill = accent ? ACCENT_FILL : colour(el.backgroundColor, MASK_FILL);
  const opacity = accent ? 1 : clamp(fin(el.opacity, 100), 0, 100) / 100;
  const angle = fin(el.angle);
  const rot = angle ? ` transform="rotate(${round2((angle * 180) / Math.PI)} ${round2(x + w / 2)} ${round2(y + h / 2)})"` : "";
  const common = `fill="${fill}" fill-opacity="${opacity}"${rot}`;
  return el.type === "ellipse"
    ? `<ellipse cx="${round2(x + w / 2)}" cy="${round2(y + h / 2)}" rx="${round2(w / 2)}" ry="${round2(h / 2)}" ${common}/>`
    : `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${common}/>`;
}

// Crops an exported SVG (padding 0, origin at base [x1, y1]) to the area with an optional background fill.
export function cropSvgToBox(svg, { base, area, background = BG_FILL } = {}) {
  return maskedSvg(svg, { base, area, draw: [], background });
}

// Crops an exported SVG (padding 0, origin at base [x1, y1]) to the area, puts a background under it and draws the
// listed masks on top. null when the text is not an SVG or the area has no size.
export function maskedSvg(svg, { base, area, draw = [], background = BG_FILL }) {
  const text = String(svg ?? "");
  const m = /<svg\b[^>]*>/.exec(text);
  if (!m || !area || !(area.w > 0) || !(area.h > 0) || !base) return null;
  const ox = fin(base[0]);
  const oy = fin(base[1]);
  const vx = round2(area.x - ox);
  const vy = round2(area.y - oy);
  const w = round2(area.w);
  const h = round2(area.h);
  let tag = m[0].replace(/\s(width|height|viewBox)\s*=\s*("[^"]*"|'[^']*')/g, "");
  tag = tag.replace(/<svg\b/, `<svg width="${w}" height="${h}" viewBox="${vx} ${vy} ${w} ${h}"`);
  const bg = background && background !== "transparent" ? `<rect x="${vx}" y="${vy}" width="${w}" height="${h}" fill="${colour(background, BG_FILL)}"/>` : "";
  const shapes = draw.map((d) => maskShape(d.mask, d.accent, ox, oy)).join("");
  const head = text.slice(0, m.index) + tag + bg;
  const body = text.slice(m.index + m[0].length);
  const close = body.lastIndexOf("</svg>");
  if (close < 0) return null;
  return `${head}${body.slice(0, close)}${shapes}${body.slice(close)}`;
}

// ---- reveal masks while presenting (pure view state) ---------------------------------------------------------------

// Masks inside `frame` in reading order, as fractions of the frame box: { id, x, y, w, h, type, fill, opacity, angle }.
// Masks hidden by `hiddenIds` (e.g. a later build step) are left out.
export function slideMasks(elements, frame, hiddenIds = null) {
  if (!frame) return [];
  const [fx1, fy1, fx2, fy2] = elementBounds(frame);
  const fw = fx2 - fx1;
  const fh = fy2 - fy1;
  if (!(fw > 0) || !(fh > 0)) return [];
  const hidden = hiddenIds instanceof Set ? hiddenIds : new Set(hiddenIds ?? []);
  const found = readingMasks(masksOf(elements).filter((el) => !hidden.has(el.id) && inFrame(frame, el)));
  return found.map((el) => ({
    id: el.id,
    x: round2((fin(el.x) - fx1) / fw * 10000) / 10000,
    y: round2((fin(el.y) - fy1) / fh * 10000) / 10000,
    w: Math.max(0, round2((fin(el.width) / fw) * 10000) / 10000),
    h: Math.max(0, round2((fin(el.height) / fh) * 10000) / 10000),
    type: el.type === "ellipse" ? "ellipse" : "rectangle",
    fill: colour(el.backgroundColor, MASK_FILL),
    opacity: clamp(fin(el.opacity, 100), 0, 100) / 100,
    angle: fin(el.angle),
  }));
}

// Pure state machine for revealing masks on one slide while presenting.
// `maskIds` is in reading order (as returned by slideMasks). Nothing is ever written to the drawing.
export function createMaskRevealState(maskIds = []) {
  const ids = (Array.isArray(maskIds) ? maskIds : []).filter((id) => typeof id === "string" && id);
  const idSet = new Set(ids);
  const revealed = new Set();

  const isRevealed = (id) => revealed.has(id);
  const revealedIds = () => ids.filter((id) => revealed.has(id));
  const unrevealedIds = () => ids.filter((id) => !revealed.has(id));
  const nextUnrevealed = () => ids.find((id) => !revealed.has(id)) ?? null;

  const toggle = (id) => {
    if (!idSet.has(id)) return { changed: false, id, revealed: false };
    if (revealed.has(id)) {
      revealed.delete(id);
      return { changed: true, id, revealed: false };
    }
    revealed.add(id);
    return { changed: true, id, revealed: true };
  };

  const revealNext = () => {
    const id = nextUnrevealed();
    if (!id) return { changed: false, id: null };
    revealed.add(id);
    return { changed: true, id };
  };

  const revealAll = () => {
    const changed = [];
    for (const id of ids) {
      if (!revealed.has(id)) {
        revealed.add(id);
        changed.push(id);
      }
    }
    return { changed };
  };

  const hideAll = () => {
    const changed = [];
    for (const id of ids) {
      if (revealed.has(id)) {
        revealed.delete(id);
        changed.push(id);
      }
    }
    return { changed };
  };

  const reset = () => { revealed.clear(); };

  // Handles presenting keys for this slide's masks:
  // - Space / Right arrow: reveals the next mask in reading order, or returns "next" once all are revealed.
  // - R: reveals all masks on the slide.
  // - H: hides all masks on the slide.
  // - Anything else (or when disabled / no masks): returns "pass".
  const handleKey = (key, { enabled = true } = {}) => {
    if (!enabled || !ids.length) return { action: "pass" };
    if (key === "ArrowRight" || key === " " || key === "Spacebar") {
      const next = revealNext();
      if (next.changed) return { action: "reveal", id: next.id };
      return { action: "next" };
    }
    const lower = typeof key === "string" ? key.toLowerCase() : "";
    if (lower === "r") return { action: "reveal-all", changed: revealAll().changed };
    if (lower === "h") return { action: "hide-all", changed: hideAll().changed };
    return { action: "pass" };
  };

  return {
    ids: () => [...ids],
    isRevealed,
    revealedIds,
    unrevealedIds,
    nextUnrevealed,
    allRevealed: () => ids.length > 0 && revealed.size === ids.length,
    toggle,
    revealNext,
    revealAll,
    hideAll,
    reset,
    handleKey,
  };
}

// ---- what a card run records ---------------------------------------------------------------------------------------

export const cardsOf = (el) => (Array.isArray(el?.customData?.plexus?.cards) ? el.customData.plexus.cards.filter((u) => typeof u === "string" && u) : []);

// Patches that add block uids to the masks' own data. recorded is Map<maskId, uid[]>.
export function recordCards(elements, recorded) {
  const out = new Map();
  for (const el of Array.isArray(elements) ? elements : []) {
    const uids = recorded.get(el.id);
    if (!uids?.length) continue;
    out.set(el.id, bump(el, { customData: mergePlexusData(el.customData, { cards: [...new Set([...cardsOf(el), ...uids])] }) }));
  }
  return out;
}

// Every card block this drawing's masks recorded: { uids, patches } (patches clear the record, nothing else changes).
export function removalPlan(elements) {
  const uids = [];
  const patches = new Map();
  for (const el of liveElements(elements)) {
    const own = cardsOf(el);
    if (!own.length) continue;
    for (const u of own) if (!uids.includes(u)) uids.push(u);
    patches.set(el.id, bump(el, { customData: mergePlexusData(el.customData, { cards: [] }) }));
  }
  return { uids, patches };
}
