// Pure logic for the habits pack (Unit C, 0.45):
// - FORK-19: sticky notes with auto-fit font (12-36 px), flat look, 6 soft colours, optional date footer, conversion.
// - FORK-16: duplicate continues list markers (1., 1), a., a), A., i., I., (1), Step 1) in reading order.
// - FORK-41: double-click within 10 px of an arrow start/end toggles its arrowhead.
// - FORK-44: Alt+Arrow / Alt+Shift+Arrow picks the next flowchart shape (connected first, then 45 deg cone).
// - FORK-20: creation timestamps (customData.plexusCreated) and creation-age ordering.
// No DOM, no Roam. Every function is deterministic and unit-tested.
import {
  boundTextOf, bump, centerOf, containerOf, expandSelection, newElement, removeElement, rotatePoint,
} from "./elements.js";
import { frameOf } from "./hit-tools.js";
import { wrapLines } from "./mindmap.js";
import { rawText } from "./raw-text.js";
import { elementBounds } from "./scene.js";
import { LINE_HEIGHT, growContainerFor, measureBlock, placeBound, relayoutText } from "./text-tools.js";

const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const isLive = (el) => !!el && !el.isDeleted;
const meas = (measure, text, size) => {
  const fn = typeof measure === "function" ? measure : (s, f) => String(s).length * f * 0.6;
  const w = Number(fn(String(text), size));
  return Number.isFinite(w) && w > 0 ? w : 0;
};

// ============================================================================
// FORK-19: Sticky notes (auto-fit, flat look, 6 colours, date footer, convert)
// ============================================================================

export const STICKY_SIZE = 200;
export const STICKY_PAD_X = 16;
export const STICKY_PAD_Y = 16;
export const STICKY_FOOTER_FONT = 11;
export const STICKY_FOOTER_RESERVE = 24;
export const STICKY_FONT_MIN = 12;
export const STICKY_FONT_MAX = 36;
export const STICKY_TEXT_COLOR = "#1e1e1e";
export const STICKY_FOOTER_COLOR = "#868e96";

export const STICKY_COLORS = Object.freeze([
  Object.freeze({ id: "yellow", name: "Yellow", fill: "#fff3bf" }),
  Object.freeze({ id: "pink", name: "Pink", fill: "#ffc9c9" }),
  Object.freeze({ id: "blue", name: "Blue", fill: "#d0ebff" }),
  Object.freeze({ id: "green", name: "Green", fill: "#d3f9d8" }),
  Object.freeze({ id: "lavender", name: "Lavender", fill: "#e5dbff" }),
  Object.freeze({ id: "peach", name: "Peach", fill: "#ffe8cc" }),
]);

const stickyPrefs = { fill: STICKY_COLORS[0].fill, showDate: false };

export function getStickyPrefs() {
  return { ...stickyPrefs };
}

export function setStickyPrefs(patch = {}) {
  if (typeof patch.fill === "string" && patch.fill.trim()) stickyPrefs.fill = patch.fill;
  if (typeof patch.showDate === "boolean") stickyPrefs.showDate = patch.showDate;
  return getStickyPrefs();
}

export function resetStickyPrefs() {
  stickyPrefs.fill = STICKY_COLORS[0].fill;
  stickyPrefs.showDate = false;
}

export const isStickyBox = (el) => !!el && !el.isDeleted && el.type === "rectangle" && !!el.customData?.plexusSticky;

export const isStickyFooter = (el) =>
  !!el && !el.isDeleted && el.type === "text" && typeof el.customData?.plexusStickyFooter === "string";

export function stickyColorByFill(fill) {
  const target = String(fill ?? "").trim().toLowerCase();
  return STICKY_COLORS.find((c) => c.fill.toLowerCase() === target) ?? null;
}

export function nextStickyColor(fill) {
  const target = String(fill ?? "").trim().toLowerCase();
  const idx = STICKY_COLORS.findIndex((c) => c.fill.toLowerCase() === target);
  return STICKY_COLORS[(idx + 1) % STICKY_COLORS.length];
}

// Picker items ordered starting from the next colour in the cycle, so pressing Enter cycles through the 6 colours.
export function stickyColorChoices(currentFill) {
  const target = String(currentFill ?? "").trim().toLowerCase();
  const idx = STICKY_COLORS.findIndex((c) => c.fill.toLowerCase() === target);
  const start = idx >= 0 ? (idx + 1) % STICKY_COLORS.length : 0;
  const out = [];
  for (let i = 0; i < STICKY_COLORS.length; i += 1) {
    const c = STICKY_COLORS[(start + i) % STICKY_COLORS.length];
    out.push({
      id: c.id,
      label: c.name,
      fill: c.fill,
      detail: c.fill.toLowerCase() === target ? "Current" : i === 0 ? "Next" : undefined,
    });
  }
  return out;
}

export function formatStickyDate(ms) {
  const d = new Date(Number.isFinite(ms) ? ms : Date.now());
  if (Number.isNaN(d.getTime())) return "";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function wordsFitWidth(text, availW, measure, fs) {
  for (const para of String(text).split("\n")) {
    for (const word of para.split(" ")) {
      if (word && meas(measure, word, fs) > availW + 0.5) return false;
    }
  }
  return true;
}

function layoutStickyAt(text, availW, fs, lineHeight, measure) {
  const lines = wrapLines(text, availW, (s) => meas(measure, s, fs));
  const joined = lines.join("\n");
  const block = measureBlock(joined, fs, lineHeight, (s, f) => meas(measure, s, f));
  return { lines, text: joined, width: block.width, height: block.height };
}

// Binary search for the largest integer font size in [min, max] where `text` fits inside (boxWidth, boxHeight)
// with padding (and optional bottom reserve for the date footer) without breaking normal words mid-word.
export function fitStickyFontSize(text, boxWidth, boxHeight, {
  measure,
  min = STICKY_FONT_MIN,
  max = STICKY_FONT_MAX,
  padX = STICKY_PAD_X,
  padY = STICKY_PAD_Y,
  hasFooter = false,
  lineHeight = LINE_HEIGHT,
} = {}) {
  const loBound = Math.max(1, Math.round(fin(min, STICKY_FONT_MIN)));
  const hiBound = Math.max(loBound, Math.round(fin(max, STICKY_FONT_MAX)));
  const lh = Number.isFinite(lineHeight) && lineHeight > 0 ? lineHeight : LINE_HEIGHT;
  const raw = String(text ?? "");
  const availW = Math.max(20, fin(boxWidth, STICKY_SIZE) - fin(padX, STICKY_PAD_X) * 2);
  const footerPad = hasFooter ? STICKY_FOOTER_RESERVE : 0;
  const availH = Math.max(20, fin(boxHeight, STICKY_SIZE) - fin(padY, STICKY_PAD_Y) * 2 - footerPad);

  if (!raw.trim()) {
    const empty = layoutStickyAt("", availW, hiBound, lh, measure);
    return { fontSize: hiBound, text: raw, width: Math.max(1, empty.width), height: Math.max(hiBound * lh, empty.height) };
  }

  let lo = loBound;
  let hi = hiBound;
  let bestFs = loBound;
  let bestLayout = null;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const okWords = wordsFitWidth(raw, availW, measure, mid);
    const laid = okWords ? layoutStickyAt(raw, availW, mid, lh, measure) : null;
    if (okWords && laid.height <= availH + 0.5 && laid.width <= availW + 0.5) {
      bestFs = mid;
      bestLayout = laid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const final = bestLayout ?? layoutStickyAt(raw, availW, bestFs, lh, measure);
  return { fontSize: bestFs, text: final.text, width: final.width, height: final.height };
}

// Position for bound text inside a sticky box (shifts centre slightly up when the date footer is shown).
export function placeStickyText(rect, textSize, { hasFooter = false } = {}) {
  const w = fin(textSize?.width, 0);
  const h = fin(textSize?.height, 0);
  const boxW = fin(rect?.width, STICKY_SIZE);
  const boxH = fin(rect?.height, STICKY_SIZE);
  const availH = hasFooter ? Math.max(20, boxH - STICKY_FOOTER_RESERVE) : boxH;
  const ux = fin(rect?.x, 0) + (boxW - w) / 2;
  const uy = fin(rect?.y, 0) + (availH - h) / 2;
  if (!rect?.angle) return { x: ux, y: uy };
  const [ccx, ccy] = centerOf(rect);
  const [rx, ry] = rotatePoint([ux + w / 2, uy + h / 2], [ccx, ccy], rect.angle);
  return { x: rx - w / 2, y: ry - h / 2 };
}

export function makeStickyFooter(rect, { created = Date.now(), newId, measure, groupId } = {}) {
  const label = formatStickyDate(created);
  const fs = STICKY_FOOTER_FONT;
  const m = measureBlock(label, fs, LINE_HEIGHT, (s, f) => meas(measure, s, f));
  const boxW = fin(rect?.width, STICKY_SIZE);
  const boxH = fin(rect?.height, STICKY_SIZE);
  const ux = fin(rect?.x, 0) + Math.max(8, boxW - m.width - 10);
  const uy = fin(rect?.y, 0) + Math.max(4, boxH - m.height - 6);
  let pos = { x: ux, y: uy };
  if (rect?.angle) {
    const [ccx, ccy] = centerOf(rect);
    const [rx, ry] = rotatePoint([ux + m.width / 2, uy + m.height / 2], [ccx, ccy], rect.angle);
    pos = { x: rx - m.width / 2, y: ry - m.height / 2 };
  }
  const groupIds = groupId ? [...(rect.groupIds ?? []).filter((g) => g !== groupId), groupId] : [...(rect.groupIds ?? [])];
  return newElement("text", {
    x: pos.x,
    y: pos.y,
    width: m.width,
    height: m.height,
    angle: fin(rect?.angle, 0),
    text: label,
    originalText: label,
    fontSize: fs,
    fontFamily: 5,
    lineHeight: LINE_HEIGHT,
    textAlign: "right",
    verticalAlign: "bottom",
    strokeColor: STICKY_FOOTER_COLOR,
    opacity: 85,
    groupIds,
    frameId: rect?.frameId ?? null,
    customData: { plexusStickyFooter: rect.id, plexusCreated: created },
  }, { newId });
}

export function buildStickyElements({
  x = 0,
  y = 0,
  size = STICKY_SIZE,
  text = "Note",
  fill = STICKY_COLORS[0].fill,
  showDate = false,
  created = Date.now(),
  newId,
  measure,
} = {}) {
  const side = Math.max(40, fin(size, STICKY_SIZE));
  const raw = String(text ?? "");
  const groupId = showDate ? String(typeof newId === "function" ? newId() : `plxsg${Math.random().toString(36).slice(2, 10)}`) : null;
  const groupIds = groupId ? [groupId] : [];
  const fit = fitStickyFontSize(raw, side, side, { measure, hasFooter: !!showDate });
  const rect = newElement("rectangle", {
    x: fin(x),
    y: fin(y),
    width: side,
    height: side,
    backgroundColor: fill || STICKY_COLORS[0].fill,
    fillStyle: "solid",
    strokeColor: "transparent",
    strokeWidth: 0,
    roughness: 0,
    roundness: null,
    groupIds,
    customData: { plexusSticky: { v: 1 }, plexusCreated: created },
  }, { newId });
  const pos = placeStickyText(rect, fit, { hasFooter: !!showDate });
  const label = newElement("text", {
    x: pos.x,
    y: pos.y,
    width: fit.width,
    height: fit.height,
    text: fit.text,
    originalText: raw,
    fontSize: fit.fontSize,
    fontFamily: 5,
    lineHeight: LINE_HEIGHT,
    textAlign: "center",
    verticalAlign: "middle",
    strokeColor: STICKY_TEXT_COLOR,
    containerId: rect.id,
    groupIds: [...groupIds],
    customData: { plexusCreated: created },
  }, { newId });
  rect.boundElements = [{ id: label.id, type: "text" }];
  if (!showDate) return [rect, label];
  const footer = makeStickyFooter(rect, { created, newId, measure, groupId });
  return [rect, label, footer];
}

// Auto-fit pass for all live sticky notes in a scene. Changes ONLY the bound text's fontSize, wrapped text,
// dimensions and position; never touches the sticky rectangle. Returns Map(textId -> bumpedTextEl).
export function planStickyAutoFit(elements, { measure, skipIds = null } = {}) {
  const live = (elements ?? []).filter(isLive);
  const footers = new Set();
  for (const el of live) if (isStickyFooter(el)) footers.add(el.customData.plexusStickyFooter);
  const byContainer = new Map();
  for (const el of live) if (el.type === "text" && el.containerId) byContainer.set(el.containerId, el);
  const changed = new Map();
  for (const rect of live) {
    if (!isStickyBox(rect) || rect.locked) continue;
    const textEl = byContainer.get(rect.id);
    if (!textEl || textEl.locked || skipIds?.has?.(textEl.id)) continue;
    const hasFooter = footers.has(rect.id);
    const original = String(textEl.originalText ?? textEl.text ?? "");
    const fit = fitStickyFontSize(original, rect.width, rect.height, {
      measure,
      hasFooter,
      lineHeight: Number.isFinite(textEl.lineHeight) && textEl.lineHeight > 0 ? textEl.lineHeight : LINE_HEIGHT,
    });
    const pos = placeStickyText(rect, fit, { hasFooter });
    const sameFont = textEl.fontSize === fit.fontSize;
    const sameText = textEl.text === fit.text;
    const samePos = Math.abs(fin(textEl.x) - pos.x) < 0.5 && Math.abs(fin(textEl.y) - pos.y) < 0.5;
    const sameSize = Math.abs(fin(textEl.width) - fit.width) < 0.5 && Math.abs(fin(textEl.height) - fit.height) < 0.5;
    if (sameFont && sameText && samePos && sameSize) continue;
    changed.set(textEl.id, bump(textEl, {
      fontSize: fit.fontSize,
      text: fit.text,
      width: fit.width,
      height: fit.height,
      x: pos.x,
      y: pos.y,
    }));
  }
  return changed;
}

// Selected unlocked sticky boxes from `selectedIds` (follows groups and bound text).
export function selectedStickyBoxes(elements, selectedIds) {
  const live = (elements ?? []).filter(isLive);
  const picked = expandSelection(live, selectedIds, { groups: true, boundText: true });
  const byId = new Map(live.map((el) => [el.id, el]));
  const seen = new Set();
  const out = [];
  for (const id of picked) {
    const el = byId.get(id);
    if (!el || el.locked) continue;
    const box = isStickyBox(el) ? el : el.containerId && isStickyBox(byId.get(el.containerId)) ? byId.get(el.containerId) : null;
    if (box && !box.locked && !seen.has(box.id)) {
      seen.add(box.id);
      out.push(box);
    }
  }
  return out;
}

// Convert selected unlocked rectangle-with-bound-text elements into flat, auto-fitting sticky notes.
export function planMakeSticky(elements, selectedIds, {
  newId,
  measure,
  fill = STICKY_COLORS[0].fill,
  showDate = false,
  now = Date.now(),
} = {}) {
  const live = (elements ?? []).filter(isLive);
  const picked = expandSelection(live, selectedIds, { groups: true, boundText: true });
  const byId = new Map(live.map((el) => [el.id, el]));
  const footers = new Map();
  for (const el of live) if (isStickyFooter(el)) footers.set(el.customData.plexusStickyFooter, el);

  const rects = [];
  const seen = new Set();
  for (const id of picked) {
    const el = byId.get(id);
    if (!el || el.locked) continue;
    const rect = el.type === "rectangle" ? el : el.type === "text" && el.containerId ? byId.get(el.containerId) : null;
    if (!rect || rect.type !== "rectangle" || rect.locked || seen.has(rect.id)) continue;
    const textEl = boundTextOf(live, rect);
    if (!textEl || textEl.locked) continue;
    seen.add(rect.id);
    rects.push({ rect, textEl });
  }
  if (!rects.length) return null;

  const changed = new Map();
  const added = [];
  const select = [];
  for (const { rect, textEl } of rects) {
    const existingFooter = footers.get(rect.id) ?? null;
    const wantFooter = showDate || !!existingFooter;
    const created = Number.isFinite(rect.customData?.plexusCreated) ? rect.customData.plexusCreated : now;
    const nextFill = stickyColorByFill(rect.backgroundColor)?.fill ?? fill ?? STICKY_COLORS[0].fill;
    let groupIds = [...(rect.groupIds ?? [])];
    let addedGroupId = null;
    if (wantFooter && !existingFooter) {
      addedGroupId = String(typeof newId === "function" ? newId() : `plxsg${Math.random().toString(36).slice(2, 10)}`);
      groupIds = [...groupIds, addedGroupId];
    }
    const nextRect = bump(rect, {
      backgroundColor: nextFill,
      fillStyle: "solid",
      strokeColor: "transparent",
      strokeWidth: 0,
      roughness: 0,
      roundness: null,
      groupIds,
      customData: { ...(rect.customData ?? {}), plexusSticky: { v: 1 }, plexusCreated: created },
    }, now);
    const original = String(textEl.originalText ?? textEl.text ?? "");
    const fit = fitStickyFontSize(original, nextRect.width, nextRect.height, {
      measure,
      hasFooter: wantFooter,
      lineHeight: Number.isFinite(textEl.lineHeight) && textEl.lineHeight > 0 ? textEl.lineHeight : LINE_HEIGHT,
    });
    const pos = placeStickyText(nextRect, fit, { hasFooter: wantFooter });
    const nextText = bump(textEl, {
      fontSize: fit.fontSize,
      text: fit.text,
      width: fit.width,
      height: fit.height,
      x: pos.x,
      y: pos.y,
      textAlign: "center",
      verticalAlign: "middle",
      strokeColor: STICKY_TEXT_COLOR,
      groupIds: [...groupIds],
    }, now);
    changed.set(rect.id, nextRect);
    changed.set(textEl.id, nextText);
    select.push(rect.id);
    if (wantFooter && !existingFooter) {
      const footer = makeStickyFooter(nextRect, { created, newId, measure, groupId: addedGroupId });
      added.push(footer);
      select.push(footer.id);
    }
  }
  return { changed, added, select };
}

export function planStickyColour(elements, selectedIds, fill) {
  if (typeof fill !== "string" || !fill.trim()) return null;
  const boxes = selectedStickyBoxes(elements, selectedIds);
  if (!boxes.length) return null;
  const changed = new Map();
  for (const box of boxes) {
    if (String(box.backgroundColor ?? "").toLowerCase() === fill.toLowerCase()) continue;
    changed.set(box.id, bump(box, { backgroundColor: fill }));
  }
  if (!changed.size) return null;
  return { changed, select: boxes.map((b) => b.id) };
}

// Adds or removes the creation-date footer on selected sticky boxes (and refits their bound text).
export function planStickyDateToggle(elements, selectedIds, showDate, { newId, measure, now = Date.now() } = {}) {
  const live = (elements ?? []).filter(isLive);
  const boxes = selectedStickyBoxes(live, selectedIds);
  if (!boxes.length) return null;
  const footers = new Map();
  for (const el of live) if (isStickyFooter(el)) footers.set(el.customData.plexusStickyFooter, el);
  const changed = new Map();
  const added = [];
  const select = [];
  for (const box of boxes) {
    const existing = footers.get(box.id) ?? null;
    const textEl = boundTextOf(live, box);
    if (showDate && !existing) {
      const created = Number.isFinite(box.customData?.plexusCreated) ? box.customData.plexusCreated : now;
      const gid = box.groupIds?.length
        ? box.groupIds[box.groupIds.length - 1]
        : String(typeof newId === "function" ? newId() : `plxsg${Math.random().toString(36).slice(2, 10)}`);
      const groupIds = box.groupIds?.includes(gid) ? [...box.groupIds] : [...(box.groupIds ?? []), gid];
      const nextBox = box.groupIds?.includes(gid) ? box : bump(box, { groupIds }, now);
      if (nextBox !== box) changed.set(box.id, nextBox);
      const footer = makeStickyFooter(nextBox, { created, newId, measure, groupId: gid });
      added.push(footer);
      select.push(box.id, footer.id);
      if (textEl && !textEl.locked) {
        const original = String(textEl.originalText ?? textEl.text ?? "");
        const fit = fitStickyFontSize(original, nextBox.width, nextBox.height, { measure, hasFooter: true });
        const pos = placeStickyText(nextBox, fit, { hasFooter: true });
        changed.set(textEl.id, bump(textEl, { fontSize: fit.fontSize, text: fit.text, width: fit.width, height: fit.height, x: pos.x, y: pos.y, groupIds: [...groupIds] }, now));
      }
    } else if (!showDate && existing) {
      changed.set(existing.id, removeElement(existing));
      select.push(box.id);
      if (textEl && !textEl.locked) {
        const original = String(textEl.originalText ?? textEl.text ?? "");
        const fit = fitStickyFontSize(original, box.width, box.height, { measure, hasFooter: false });
        const pos = placeStickyText(box, fit, { hasFooter: false });
        changed.set(textEl.id, bump(textEl, { fontSize: fit.fontSize, text: fit.text, width: fit.width, height: fit.height, x: pos.x, y: pos.y }, now));
      }
    }
  }
  if (!changed.size && !added.length) return null;
  return { changed, added, select };
}

// ============================================================================
// FORK-16: Duplicate continues list markers
// ============================================================================

const ROMAN_PAIRS = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
  [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
  [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

export function toRoman(n) {
  let num = Math.floor(Number(n));
  if (!Number.isFinite(num) || num < 1 || num > 3999) return null;
  let out = "";
  for (const [val, sym] of ROMAN_PAIRS) {
    while (num >= val) { out += sym; num -= val; }
  }
  return out;
}

export function fromRoman(str) {
  const s = String(str ?? "").toUpperCase();
  if (!s || !/^[MDCLXVI]+$/.test(s)) return null;
  const vals = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < s.length; i += 1) {
    const cur = vals[s[i]];
    const next = vals[s[i + 1]] ?? 0;
    total += cur < next ? -cur : cur;
  }
  return toRoman(total) === s ? total : null;
}

// Bijective base-26: 1 -> a, 26 -> z, 27 -> aa.
export function toAlpha(n, upper = false) {
  let num = Math.floor(Number(n));
  if (!Number.isFinite(num) || num < 1) return null;
  let out = "";
  const base = upper ? 65 : 97;
  while (num > 0) {
    num -= 1;
    out = String.fromCharCode(base + (num % 26)) + out;
    num = Math.floor(num / 26);
  }
  return out;
}

export function fromAlpha(str) {
  const s = String(str ?? "").toLowerCase();
  if (!s || !/^[a-z]+$/.test(s)) return null;
  let total = 0;
  for (let i = 0; i < s.length; i += 1) total = total * 26 + (s.charCodeAt(i) - 96);
  return total;
}

const STEP_RE = /^(\s*)(Step)(\s+)(\d+)((?::|\.| - |-|\)|\s|$)[\s\S]*)$/i;
const NUM_DOT_RE = /^(\s*)(\d+)\.(\s+[\s\S]*|)$/;
const NUM_PAREN_RE = /^(\s*)(\d+)\)(\s+[\s\S]*|)$/;
const PAREN_NUM_RE = /^(\s*)\((\d+)\)(\s+[\s\S]*|)$/;
const ALPHA_LOWER_PAREN_RE = /^(\s*)([a-z]+)\)(\s+[\s\S]*|)$/;
const ALPHA_UPPER_PAREN_RE = /^(\s*)([A-Z]+)\)(\s+[\s\S]*|)$/;
const WORD_LOWER_DOT_RE = /^(\s*)([a-z]+)\.(\s+[\s\S]*|)$/;
const WORD_UPPER_DOT_RE = /^(\s*)([A-Z]+)\.(\s+[\s\S]*|)$/;

// Parse a leading list marker. `romanHint`: true forces v./x. as Roman, false forces i./I. as alpha, null uses default
// (i./I. and multi-char canonical Romans are Roman; other single letters a.-z./A.-Z. are alphabetic).
export function parseListMarker(text, { romanHint = null } = {}) {
  const s = String(text ?? "");
  let m;
  if ((m = STEP_RE.exec(s))) {
    const val = Number(m[4]);
    if (Number.isSafeInteger(val)) return { kind: "step", value: val, lead: m[1], word: m[2], gap: m[3], rest: m[5] };
  }
  if ((m = NUM_DOT_RE.exec(s))) {
    const val = Number(m[2]);
    if (Number.isSafeInteger(val)) return { kind: "num-dot", value: val, lead: m[1], rest: m[3] };
  }
  if ((m = NUM_PAREN_RE.exec(s))) {
    const val = Number(m[2]);
    if (Number.isSafeInteger(val)) return { kind: "num-paren", value: val, lead: m[1], rest: m[3] };
  }
  if ((m = PAREN_NUM_RE.exec(s))) {
    const val = Number(m[2]);
    if (Number.isSafeInteger(val)) return { kind: "paren-num", value: val, lead: m[1], rest: m[3] };
  }
  if ((m = ALPHA_LOWER_PAREN_RE.exec(s)) && m[2].length <= 2) {
    return { kind: "alpha-lower-paren", value: fromAlpha(m[2]), lead: m[1], rest: m[3] };
  }
  if ((m = ALPHA_UPPER_PAREN_RE.exec(s)) && m[2].length <= 2) {
    return { kind: "alpha-upper-paren", value: fromAlpha(m[2]), lead: m[1], rest: m[3] };
  }
  if ((m = WORD_LOWER_DOT_RE.exec(s))) {
    const token = m[2];
    const roman = fromRoman(token);
    if (roman !== null && (token.length >= 2 || (token === "i" && romanHint !== false) || ((token === "v" || token === "x") && romanHint === true))) {
      return { kind: "roman-lower-dot", value: roman, lead: m[1], rest: m[3] };
    }
    if (token.length === 1 || (token.length === 2 && roman === null)) {
      return { kind: "alpha-lower-dot", value: fromAlpha(token), lead: m[1], rest: m[3] };
    }
  }
  if ((m = WORD_UPPER_DOT_RE.exec(s))) {
    const token = m[2];
    const roman = fromRoman(token);
    if (roman !== null && (token.length >= 2 || (token === "I" && romanHint !== false) || ((token === "V" || token === "X") && romanHint === true))) {
      return { kind: "roman-upper-dot", value: roman, lead: m[1], rest: m[3] };
    }
    if (token.length === 1 || (token.length === 2 && roman === null)) {
      return { kind: "alpha-upper-dot", value: fromAlpha(token), lead: m[1], rest: m[3] };
    }
  }
  return null;
}

export function formatListMarker(parsed, nextValue) {
  if (!parsed || !Number.isFinite(nextValue) || nextValue < 1) return null;
  const v = Math.floor(nextValue);
  switch (parsed.kind) {
    case "step": return `${parsed.lead}${parsed.word}${parsed.gap}${v}${parsed.rest}`;
    case "num-dot": return `${parsed.lead}${v}.${parsed.rest}`;
    case "num-paren": return `${parsed.lead}${v})${parsed.rest}`;
    case "paren-num": return `${parsed.lead}(${v})${parsed.rest}`;
    case "alpha-lower-dot": { const a = toAlpha(v, false); return a ? `${parsed.lead}${a}.${parsed.rest}` : null; }
    case "alpha-lower-paren": { const a = toAlpha(v, false); return a ? `${parsed.lead}${a})${parsed.rest}` : null; }
    case "alpha-upper-dot": { const a = toAlpha(v, true); return a ? `${parsed.lead}${a}.${parsed.rest}` : null; }
    case "alpha-upper-paren": { const a = toAlpha(v, true); return a ? `${parsed.lead}${a})${parsed.rest}` : null; }
    case "roman-lower-dot": { const r = toRoman(v); return r ? `${parsed.lead}${r.toLowerCase()}.${parsed.rest}` : null; }
    case "roman-upper-dot": { const r = toRoman(v); return r ? `${parsed.lead}${r}.${parsed.rest}` : null; }
    default: return null;
  }
}

export function advanceListMarker(text, step = 1, opts = {}) {
  const parsed = parseListMarker(text, opts);
  if (!parsed) return null;
  const inc = Math.max(1, Math.floor(fin(step, 1)));
  return formatListMarker(parsed, parsed.value + inc);
}

// Checks whether the scene has sibling markers that disambiguate v./x./i. between Roman and alphabetic.
function sceneRomanHint(elements, upper) {
  let hasRoman = false;
  let hasAlphaNeighbour = false;
  for (const el of elements) {
    if (!isLive(el) || el.type !== "text") continue;
    const raw = rawText(el);
    const m = (upper ? WORD_UPPER_DOT_RE : WORD_LOWER_DOT_RE).exec(raw);
    if (!m) continue;
    const tok = m[2];
    const lo = tok.toLowerCase();
    if (lo === "ii" || lo === "iii" || lo === "iv" || lo === "vi" || lo === "ix" || lo === "xi") hasRoman = true;
    if (lo === "h" || lo === "g" || lo === "u" || lo === "w") hasAlphaNeighbour = true;
  }
  if (hasRoman) return true;
  if (hasAlphaNeighbour) return false;
  return null;
}

function sameSize(a, b) {
  return Math.abs(fin(a?.width) - fin(b?.width)) <= 1 && Math.abs(fin(a?.height) - fin(b?.height)) <= 1;
}

// Finds brand-new live text elements in `nextElements` that look like duplicates of elements that already existed
// in `prevElements` (and still exist in `nextElements`).
export function detectDuplicateTexts(prevElements, nextElements) {
  const prevLive = (prevElements ?? []).filter(isLive);
  const nextLive = (nextElements ?? []).filter(isLive);
  if (!prevLive.length || !nextLive.length) return [];

  const prevById = new Map(prevLive.map((el) => [el.id, el]));
  const nextById = new Map(nextLive.map((el) => [el.id, el]));

  // Sources: live texts that existed in prevElements AND still exist in nextElements.
  const prevFreeByText = new Map();
  const prevBoundByText = new Map();
  for (const el of prevLive) {
    if (el.type !== "text" || !nextById.has(el.id)) continue;
    const raw = rawText(el);
    if (!raw) continue;
    if (!el.containerId) {
      if (!prevFreeByText.has(raw)) prevFreeByText.set(raw, []);
      prevFreeByText.get(raw).push(el);
    } else {
      const container = prevById.get(el.containerId);
      if (!container || !nextById.has(container.id)) continue;
      if (!prevBoundByText.has(raw)) prevBoundByText.set(raw, []);
      prevBoundByText.get(raw).push({ textEl: el, container });
    }
  }

  const out = [];
  for (const el of nextLive) {
    if (el.type !== "text" || el.locked || prevById.has(el.id)) continue;
    if (isStickyFooter(el)) continue;
    const raw = rawText(el);
    if (!raw) continue;
    if (!el.containerId) {
      const sources = prevFreeByText.get(raw);
      if (!sources?.length) continue;
      const match = sources.find((s) => s.fontSize === el.fontSize && s.fontFamily === el.fontFamily) ?? sources[0];
      out.push({ textEl: el, container: null, source: match, sourceContainer: null, x: fin(el.x), y: fin(el.y), raw });
    } else {
      const container = nextById.get(el.containerId);
      if (!container || container.locked || prevById.has(container.id)) continue;
      const sources = prevBoundByText.get(raw);
      if (!sources?.length) continue;
      const match = sources.find((s) => s.container.type === container.type && sameSize(s.container, container));
      if (!match) continue;
      out.push({ textEl: el, container, source: match.textEl, sourceContainer: match.container, x: fin(container.x), y: fin(container.y), raw });
    }
  }
  return out;
}

// Plans marker advances for duplicated text elements (free text or bound to a shape), advancing multiple copies
// in reading order (top to bottom, then left to right). Returns Map(id -> bumpedEl).
// Alt-drag in Excalidraw 0.18 moves the originals and leaves the copies behind, so of each copy/source pair the one
// later in reading order is the one renumbered.
export function planDuplicateNumbering(prevElements, nextElements, { measure } = {}) {
  const found = detectDuplicateTexts(prevElements, nextElements);
  if (!found.length) return new Map();
  const nextById = new Map((nextElements ?? []).filter(isLive).map((el) => [el.id, el]));
  const taken = new Set();
  const dupes = [];
  for (const d of found) {
    const srcText = nextById.get(d.source.id);
    const srcHost = d.sourceContainer ? nextById.get(d.sourceContainer.id) : srcText;
    let item = d;
    if (srcText && srcHost && !srcText.locked && !srcHost.locked) {
      const sx = fin(srcHost.x);
      const sy = fin(srcHost.y);
      if ((sy - d.y || sx - d.x) > 0) {
        item = { ...d, textEl: srcText, container: d.sourceContainer ? srcHost : null, x: sx, y: sy };
      }
    }
    if (taken.has(item.textEl.id)) continue;
    taken.add(item.textEl.id);
    dupes.push(item);
  }

  const lowerHint = sceneRomanHint(prevElements ?? [], false);
  const upperHint = sceneRomanHint(prevElements ?? [], true);

  const byKind = new Map();
  for (const d of dupes) {
    const isUpper = /^[ \t]*[A-Z]+\./.test(d.raw);
    const parsed = parseListMarker(d.raw, { romanHint: isUpper ? upperHint : lowerHint });
    if (!parsed) continue;
    if (!byKind.has(parsed.kind)) byKind.set(parsed.kind, []);
    byKind.get(parsed.kind).push({ ...d, parsed });
  }
  if (!byKind.size) return new Map();

  const footers = new Set();
  for (const el of nextElements ?? []) if (isStickyFooter(el)) footers.add(el.customData.plexusStickyFooter);

  const changed = new Map();
  for (const group of byKind.values()) {
    group.sort((a, b) => (a.y - b.y) || (a.x - b.x));
    const base = Math.max(...group.map((g) => g.parsed.value));
    group.forEach((item, idx) => {
      const nextRaw = formatListMarker(item.parsed, base + 1 + idx);
      if (!nextRaw || nextRaw === item.raw) return;
      const { textEl, container } = item;
      const measFn = (s, f) => meas(measure, s, f);
      if (container && isStickyBox(container)) {
        const hasFooter = footers.has(container.id);
        const fit = fitStickyFontSize(nextRaw, container.width, container.height, { measure: measFn, hasFooter });
        const pos = placeStickyText(container, fit, { hasFooter });
        changed.set(textEl.id, bump(textEl, {
          text: fit.text, originalText: nextRaw, fontSize: fit.fontSize, width: fit.width, height: fit.height, x: pos.x, y: pos.y,
        }));
      } else {
        const laid = relayoutText(textEl, nextRaw, measFn, { container });
        let host = container;
        if (container) {
          const grow = growContainerFor(container, laid.width, laid.height);
          if (grow) {
            host = bump(container, grow);
            changed.set(container.id, host);
          }
        }
        const pos = host ? placeBound(host, { width: laid.width, height: laid.height }) : { x: fin(textEl.x), y: fin(textEl.y) };
        changed.set(textEl.id, bump(textEl, { ...laid, ...pos }));
      }
    });
  }
  return changed;
}

// ============================================================================
// FORK-41: Double-click an arrow end to toggle its arrowhead
// ============================================================================

export const ARROW_END_HIT_PX = 10;

// Exact world-space start and end points of an arrow, accounting for rotation around its points bbox centre.
export function arrowEndpoints(arrow) {
  const pts = Array.isArray(arrow?.points) ? arrow.points.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) : [];
  if (pts.length < 2) return null;
  let start = [fin(arrow.x) + pts[0][0], fin(arrow.y) + pts[0][1]];
  let end = [fin(arrow.x) + pts[pts.length - 1][0], fin(arrow.y) + pts[pts.length - 1][1]];
  if (arrow.angle) {
    const [cx, cy] = frameOf(arrow).center;
    start = rotatePoint(start, [cx, cy], arrow.angle);
    end = rotatePoint(end, [cx, cy], arrow.angle);
  }
  return { start, end };
}

// Finds the closest start or end point of a currently selected unlocked arrow within `tolerance` scene units.
export function hitArrowEnd(elements, selectedIds, point, tolerance = ARROW_END_HIT_PX) {
  if (!Array.isArray(point) || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
  const tol = Math.max(0, fin(tolerance, ARROW_END_HIT_PX));
  const sel = new Set(Array.isArray(selectedIds) ? selectedIds : selectedIds instanceof Set ? selectedIds : []);
  if (!sel.size) return null;
  let best = null;
  for (const el of elements ?? []) {
    if (!isLive(el) || el.type !== "arrow" || el.locked || !sel.has(el.id)) continue;
    const ends = arrowEndpoints(el);
    if (!ends) continue;
    const ds = Math.hypot(point[0] - ends.start[0], point[1] - ends.start[1]);
    const de = Math.hypot(point[0] - ends.end[0], point[1] - ends.end[1]);
    const side = ds <= de ? "start" : "end";
    const dist = Math.min(ds, de);
    if (dist > tol) continue;
    if (!best || dist <= best.dist) best = { arrow: el, end: side, dist };
  }
  return best;
}

// Toggles one end of an arrow between null and `lastHead` (default "arrow").
// Returns { patch, head, remembered } where `remembered` is the arrowhead to remember for future toggles.
export function toggleArrowEndHead(arrow, end, lastHead = "arrow") {
  if (!arrow || arrow.type !== "arrow" || (end !== "start" && end !== "end")) return null;
  const field = end === "start" ? "startArrowhead" : "endArrowhead";
  const cur = arrow[field] ?? null;
  const fallback = typeof lastHead === "string" && lastHead && lastHead !== "none" ? lastHead : "arrow";
  if (cur) return { patch: { [field]: null }, head: null, remembered: cur };
  return { patch: { [field]: fallback }, head: fallback, remembered: fallback };
}

// ============================================================================
// FORK-44: Alt+Arrow / Alt+Shift+Arrow to the next box in a flowchart
// ============================================================================

const DIR = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const LINEAR_SKIP = new Set(["arrow", "line", "freedraw"]);
const FRAME_TYPES = new Set(["frame", "magicframe"]);
const CONE_45 = Math.SQRT1_2 - 1e-9;
const CONE_CONNECTED_WIDE = 0.5 - 1e-9; // 60 deg half-angle fallback for wide flowchart branches

const boxCentre = (el) => {
  const b = elementBounds(el);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
};

// Picks the next flowchart shape in `dir` from `fromId`:
// 1. Connected by an arrow in that direction (within 45 deg cone first, else within 60 deg half-angle).
// 2. Otherwise the nearest shape whose centre lies within a 45 deg cone.
// Skips linear/freedraw, locked elements, bound text, frames (unless `from` is a frame), group mates and `excludeIds`.
export function nextFlowTarget(elements, fromId, dir, { excludeIds = null } = {}) {
  const d = DIR[dir];
  if (!d) return null;
  const live = (elements ?? []).filter(isLive);
  const byId = new Map(live.map((el) => [el.id, el]));
  let from = byId.get(fromId);
  if (from?.type === "text" && from.containerId) from = byId.get(from.containerId) ?? from;
  if (!from || LINEAR_SKIP.has(from.type)) return null;

  const [fx, fy] = boxCentre(from);
  const fromGroups = new Set(from.groupIds ?? []);
  const fromUnitIds = new Set([from.id]);
  if (fromGroups.size) {
    for (const el of live) if (el.groupIds?.some((g) => fromGroups.has(g))) fromUnitIds.add(el.id);
  }
  const excluded = excludeIds instanceof Set ? excludeIds : new Set(Array.isArray(excludeIds) ? excludeIds : []);
  const fromIsFrame = FRAME_TYPES.has(from.type);

  const connected = new Set();
  for (const el of live) {
    if (el.type !== "arrow") continue;
    const a = el.startBinding?.elementId;
    const b = el.endBinding?.elementId;
    if (a && b) {
      if (fromUnitIds.has(a) && !fromUnitIds.has(b)) connected.add(b);
      if (fromUnitIds.has(b) && !fromUnitIds.has(a)) connected.add(a);
    }
  }

  let bestConnCone = null;
  let bestConnWide = null;
  let bestCone = null;

  for (const el of live) {
    if (fromUnitIds.has(el.id) || excluded.has(el.id)) continue;
    if (el.locked || LINEAR_SKIP.has(el.type) || el.containerId) continue;
    if (!fromIsFrame && FRAME_TYPES.has(el.type)) continue;
    if (isStickyFooter(el)) continue;
    const [cx, cy] = boxCentre(el);
    const dx = cx - fx;
    const dy = cy - fy;
    const dist = Math.hypot(dx, dy);
    if (!(dist > 0)) continue;
    const cos = (dx * d[0] + dy * d[1]) / dist;
    const isConn = connected.has(el.id);
    if (cos >= CONE_45) {
      if (!bestCone || dist < bestCone.dist) bestCone = { el, dist };
      if (isConn && (!bestConnCone || dist < bestConnCone.dist)) bestConnCone = { el, dist };
    } else if (isConn && cos >= CONE_CONNECTED_WIDE) {
      if (!bestConnWide || dist < bestConnWide.dist) bestConnWide = { el, dist };
    }
  }
  return (bestConnCone ?? bestConnWide ?? bestCone)?.el ?? null;
}

// Adds `nextEl` (expanded to its group and bound text) to `currentIds`.
export function extendSelectionIds(elements, currentIds, nextEl) {
  const out = new Set(Array.isArray(currentIds) ? currentIds : []);
  if (nextEl?.id) {
    for (const id of expandSelection(elements, [nextEl.id])) out.add(id);
  }
  return [...out];
}

// ============================================================================
// FORK-20: Creation time stamps (customData.plexusCreated)
// ============================================================================

export function createdStamp(el) {
  const c = el?.customData?.plexusCreated;
  return Number.isFinite(c) && c > 0 ? c : fin(el?.updated, 0);
}

// Plans creation-timestamp stamps for elements newly added while a drawing is open.
// Never touches elements already in `knownIds`, so opening a drawing produces zero changes.
// `skipIds` defers elements currently mid-draw (e.g. app.state.newElement).
export function planCreationStamps(elements, knownIds, now = Date.now(), { skipIds = null, prevCreatedStamps = null } = {}) {
  const known = knownIds instanceof Set ? knownIds : new Set(knownIds ?? []);
  const changed = new Map();
  const seenIds = [];
  const stampedIds = [];
  for (const el of elements ?? []) {
    if (!isLive(el) || known.has(el.id)) continue;
    if (skipIds?.has?.(el.id)) continue;
    seenIds.push(el.id);
    const existing = el.customData?.plexusCreated;
    const hasOwn = Number.isFinite(existing) && existing > 0;
    const clonedOld = hasOwn && prevCreatedStamps?.has?.(existing) && (now - existing) > 2000;
    if (hasOwn && !clonedOld) continue;
    const stamped = bump(el, {
      customData: { ...(el.customData ?? {}), plexusCreated: now },
    }, Number.isFinite(el.updated) && el.updated > 0 ? el.updated : now);
    changed.set(el.id, stamped);
    stampedIds.push(el.id);
  }
  return { changed, seenIds, stampedIds };
}

const pickable = (el) => isLive(el) && !el.locked;

// Live unlocked non-bound elements ordered newest-created first (ties broken by reverse scene order).
export function orderByCreation(elements) {
  return (elements ?? [])
    .map((el, idx) => ({ el, idx }))
    .filter(({ el }) => pickable(el) && !el.containerId)
    .sort((a, b) => (createdStamp(b.el) - createdStamp(a.el)) || (b.idx - a.idx))
    .map(({ el }) => el);
}

export function newestByCreation(elements, windowMs = 1500) {
  const list = (elements ?? []).filter(pickable);
  if (!list.length) return [];
  const top = Math.max(...list.map(createdStamp));
  if (!(top > 0)) return [];
  const hits = list.filter((el) => !el.containerId && createdStamp(el) >= top - windowMs).map((el) => el.id);
  return [...expandSelection(elements, hits)];
}

export function byCreationAge(elements, now, minutes) {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins <= 0 || !Number.isFinite(now)) return [];
  const since = now - mins * 60000;
  const hits = (elements ?? []).filter((el) => pickable(el) && !el.containerId && createdStamp(el) >= since).map((el) => el.id);
  return hits.length ? [...expandSelection(elements, hits)] : [];
}
