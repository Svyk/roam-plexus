import {
  absPoints, bump, centerOf, containerOf, isContainer, newElement, nonce, removeElement, repositionBoundText, rotatePoint,
} from "./elements.js";
import { arrowLabelRect, arrowLabelWrapWidth } from "./arrowlabel.js";
import { frameOf } from "./hit-tools.js";
import { detachRemoved } from "./line-tools.js";
import { wrapLines } from "./mindmap.js";
import { rawLines, rawText } from "./raw-text.js";

const STICKY_FILL = "#fff3bf";

// Pure text tools for the text pack. Every function takes `measure(text, fontSize) -> width` so tests can fake it.
// Plans: { changed: Map(id -> element), added: [], before: Map(id -> [elements put just under that id]), select: [] }.
// applyPlan() turns a plan into the next scene array.

export const LINE_HEIGHT = 1.25;
export const FONT_LADDER = Object.freeze([10, 13, 16, 20, 28, 36, 52, 72, 96]);
export const BOX_PADDING = 12;
export const STICKY_WRAP = 240;
export const STICKY_PAD_X = 14;
export const STICKY_PAD_Y = 10;
export const STICKY_MIN_W = 200;
export const STICKY_MIN_H = 140;
export const MAX_NOTES = 300;
export const MAX_REPEATS = 100;
export const MAX_LETTERS = 300;
const BOUND_PAD = 5;
const TAU = Math.PI * 2;

const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const lineHeightOf = (el) => (Number.isFinite(el?.lineHeight) && el.lineHeight > 0 ? el.lineHeight : LINE_HEIGHT);
const fontSizeOf = (el) => (Number.isFinite(el?.fontSize) && el.fontSize > 0 ? el.fontSize : 20);
const norm = (angle) => {
  const r = fin(angle) % TAU;
  return r < 0 ? r + TAU : r;
};
const meas = (measure, text, size) => {
  const w = Number(measure(String(text), size));
  return Number.isFinite(w) && w > 0 ? w : 0;
};

export const isFreeText = (el) => !!el && el.type === "text" && !el.containerId && !el.isDeleted && !el.locked;
const sourceText = (el) => rawText(el);
const byPosition = (a, b) => (fin(a.y) - fin(b.y)) || (fin(a.x) - fin(b.x));

export function measureBlock(text, fontSize, lineHeight, measure) {
  const lines = String(text).split("\n");
  let w = 0;
  for (const l of lines) w = Math.max(w, meas(measure, l, fontSize));
  return { width: Math.ceil(w), height: lines.length * fontSize * lineHeight };
}

// ---- scene assembly ----

export function applyPlan(current, { changed = new Map(), added = [], before = new Map() } = {}) {
  const fresh = (el) => (el.index === undefined ? { ...el, index: null } : el);
  const out = [];
  const used = new Set();
  const ids = new Set(current.map((el) => el.id));
  for (const el of current) {
    const pre = before.get(el.id);
    if (pre) {
      for (const p of pre) out.push(fresh(p));
      used.add(el.id);
    }
    out.push(changed.get(el.id) ?? el);
  }
  for (const [id, list] of before) if (!used.has(id) && !ids.has(id)) for (const p of list) out.push(fresh(p));
  for (const el of added) out.push(fresh(el));
  const removed = new Set();
  for (const el of current) if (!el.isDeleted && changed.get(el.id)?.isDeleted) removed.add(el.id);
  return detachRemoved(out, removed);
}

const emptyPlan = () => ({ changed: new Map(), added: [], before: new Map(), select: [] });
const isEmptyPlan = (plan) => !plan.changed.size && !plan.added.length && !plan.before.size;

// ---- text geometry ----

const STYLE_KEYS = ["strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity", "fontSize", "fontFamily", "lineHeight", "textAlign"];

function styleOf(el) {
  const out = {};
  for (const k of STYLE_KEYS) if (el[k] !== undefined) out[k] = el[k];
  return out;
}

function makeText(src, text, x, y, { newId, measure, groupIds, angle = 0, extra = {} }) {
  const fs = fontSizeOf(src);
  const lh = lineHeightOf(src);
  const m = measureBlock(text, fs, lh, measure);
  return newElement("text", {
    ...styleOf(src), fontSize: fs, lineHeight: lh, groupIds: [...(groupIds ?? src.groupIds ?? [])], frameId: src.frameId ?? null,
    text, originalText: text, x, y, width: m.width, height: m.height, angle, ...extra,
  }, { newId });
}

export function innerWidthOf(c) {
  const w = fin(c.width);
  const v = c.type === "ellipse" ? Math.round((w / 2) * Math.SQRT2) - BOUND_PAD * 2 : c.type === "diamond" ? Math.round(w / 2) - BOUND_PAD * 2 : w - BOUND_PAD * 2;
  return Math.max(1, v);
}

export function innerHeightOf(c) {
  const h = fin(c.height);
  const v = c.type === "ellipse" ? Math.round((h / 2) * Math.SQRT2) - BOUND_PAD * 2 : c.type === "diamond" ? Math.round(h / 2) - BOUND_PAD * 2 : h - BOUND_PAD * 2;
  return Math.max(1, v);
}

// Position patch for a bound text inside its (possibly rotated) container. `text` carries the new width and height.
export function placeBound(container, text) {
  if (container.type === "arrow" && Array.isArray(container.points) && container.points.length) return arrowLabelRect(container, text.width, text.height);
  const pos = repositionBoundText(container, text);
  if (!container.angle) return pos;
  const [ccx, ccy] = centerOf(container);
  const [rx, ry] = rotatePoint([pos.x + text.width / 2, pos.y + text.height / 2], [ccx, ccy], container.angle);
  return { x: rx - text.width / 2, y: ry - text.height / 2 };
}

// Container size patch (grown around its centre) so a text of the given size fits; null when it already fits.
export function growContainerFor(container, textWidth, textHeight) {
  if (container.type === "arrow") return null;
  const k = container.type === "ellipse" ? Math.SQRT2 : container.type === "diamond" ? 2 : 1;
  const needW = Math.ceil((textWidth + BOUND_PAD * 2) * k);
  const needH = Math.ceil((textHeight + BOUND_PAD * 2) * k);
  const width = Math.max(fin(container.width), needW);
  const height = Math.max(fin(container.height), needH);
  if (width === container.width && height === container.height) return null;
  return { x: fin(container.x) - (width - fin(container.width)) / 2, y: fin(container.y) - (height - fin(container.height)) / 2, width, height };
}

// New text content laid out for the element: bound text wraps to its container, fixed-width text wraps to its width,
// auto-resize text follows its content. Returns the text fields only (no position).
export function relayoutText(el, original, measure, { container = null, fontSize = fontSizeOf(el) } = {}) {
  const lh = lineHeightOf(el);
  const fn = (s) => meas(measure, s, fontSize);
  let text = String(original);
  let width;
  if (container) {
    const wrapAt = container.type === "arrow" ? arrowLabelWrapWidth(fin(container.width), fontSize) : innerWidthOf(container);
    text = wrapLines(original, wrapAt, fn).join("\n");
  } else if (el.autoResize === false && fin(el.width) > 0) {
    text = wrapLines(original, el.width, fn).join("\n");
    width = el.width;
  }
  const m = measureBlock(text, fontSize, lh, measure);
  return { text, originalText: String(original), fontSize, width: width ?? m.width, height: m.height };
}

// Where a free text of a new size sits: keeps the edge its alignment points at (the centre when rotated).
function anchored(el, w, h) {
  const [cx, cy] = centerOf(el);
  if (el.angle) return { x: cx - w / 2, y: cy - h / 2 };
  const x = el.textAlign === "center" ? cx - w / 2 : el.textAlign === "right" ? fin(el.x) + fin(el.width) - w : fin(el.x);
  return { x, y: fin(el.y) };
}

// ---- 1. split and join ----

// The text with its [[links]] in place when the element shows them hidden, else the text as drawn.
const asDrawn = (el) => (rawLines(el) ? rawText(el) : String(el.text ?? ""));

export function splitTextLines(texts, { newId, measure }) {
  const plan = emptyPlan();
  for (const el of texts.filter(isFreeText)) {
    const drawn = rawLines(el);
    const lines = drawn ? drawn.map((l) => l.raw) : String(el.text ?? "").split("\n");
    const rows = lines.map((raw, i) => ({ line: raw.trim(), i })).filter((r) => r.line);
    if (rows.length < 2) continue;
    const fs = fontSizeOf(el);
    const pitch = fs * lineHeightOf(el);
    const [cx, cy] = centerOf(el);
    const ids = [];
    for (const { line, i } of rows) {
      const w = Math.ceil(meas(measure, line, fs));
      const ux = fin(el.x) + (el.textAlign === "center" ? (fin(el.width) - w) / 2 : el.textAlign === "right" ? fin(el.width) - w : 0);
      const uy = fin(el.y) + i * pitch;
      const [mx, my] = el.angle ? rotatePoint([ux + w / 2, uy + pitch / 2], [cx, cy], el.angle) : [ux + w / 2, uy + pitch / 2];
      const piece = makeText(el, line, mx - w / 2, my - pitch / 2, { newId, measure, angle: fin(el.angle) });
      piece.link = el.link ?? null;
      plan.added.push(piece);
      ids.push(piece.id);
    }
    plan.changed.set(el.id, removeElement(el));
    plan.select.push(...ids);
  }
  return isEmptyPlan(plan) ? null : plan;
}

export function joinTexts(texts, { newId, measure }) {
  const list = texts.filter(isFreeText).sort(byPosition);
  const lines = list.map((t) => asDrawn(t).replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
  if (list.length < 2 || lines.length < 2) return null;
  const x = Math.min(...list.map((t) => fin(t.x)));
  const joined = makeText(list[0], lines.join("\n"), x, fin(list[0].y), { newId, measure, extra: { textAlign: "left" } });
  const plan = emptyPlan();
  for (const t of list) plan.changed.set(t.id, removeElement(t));
  plan.added.push(joined);
  plan.select.push(joined.id);
  return plan;
}

// ---- 2. sticky notes ----

function stickyMetrics(text, fs, lh, measure) {
  const lines = wrapLines(text, STICKY_WRAP, (s) => meas(measure, s, fs));
  const block = measureBlock(lines.join("\n"), fs, lh, measure);
  return { lines, textWidth: block.width, textHeight: block.height, boxW: Math.max(block.width + 2 * STICKY_PAD_X, STICKY_MIN_W), boxH: Math.max(block.height + 2 * STICKY_PAD_Y, STICKY_MIN_H) };
}

// Rectangle plus bound label in the look of the Sticky note command.
export function stickyPair({ text, x, y, fontSize = 20, fontFamily = 5, lineHeight = LINE_HEIGHT, boxW, boxH, newId, measure }) {
  const m = stickyMetrics(text, fontSize, lineHeight, measure);
  const W = Math.max(fin(boxW, m.boxW), 1);
  const H = Math.max(fin(boxH, m.boxH), 1);
  const rect = newElement("rectangle", {
    x, y, width: W, height: H, backgroundColor: STICKY_FILL, fillStyle: "solid", strokeColor: "transparent", strokeWidth: 0, roughness: 0, roundness: null,
    customData: { plexusSticky: { v: 1 } },
  }, { newId });
  const label = newElement("text", {
    text: m.lines.join("\n"), originalText: String(text), fontSize, fontFamily, lineHeight, textAlign: "center", verticalAlign: "middle",
    containerId: rect.id, strokeColor: "#1e1e1e", x, y, width: m.textWidth, height: m.textHeight,
  }, { newId });
  rect.boundElements = [{ id: label.id, type: "text" }];
  Object.assign(label, placeBound(rect, label));
  return [rect, label];
}

export function textsToSticky(texts, { newId, measure }) {
  const list = texts.filter(isFreeText).filter((t) => asDrawn(t).trim()).slice(0, MAX_NOTES);
  if (!list.length) return null;
  const plan = emptyPlan();
  for (const t of list) {
    const fs = fontSizeOf(t);
    const lh = lineHeightOf(t);
    const m = stickyMetrics(asDrawn(t).trim(), fs, lh, measure);
    const [cx, cy] = centerOf(t);
    const [rect, label] = stickyPair({
      text: asDrawn(t).trim(), x: cx - m.boxW / 2, y: cy - m.boxH / 2, fontSize: fs, fontFamily: t.fontFamily ?? 5, lineHeight: lh, boxW: m.boxW, boxH: m.boxH, newId, measure,
    });
    plan.changed.set(t.id, removeElement(t));
    plan.added.push(rect, label);
    plan.select.push(rect.id);
  }
  return plan;
}

export function cleanGridOptions({ columns, gap } = {}) {
  const c = Math.round(Number(columns));
  const g = Number(gap);
  if (!Number.isFinite(c) || !Number.isFinite(g)) return null;
  return { columns: Math.min(20, Math.max(1, c)), gap: Math.min(400, Math.max(0, g)) };
}

export function linesToStickyGrid(texts, { columns = 3, gap = 20, newId, measure }) {
  const opts = cleanGridOptions({ columns, gap });
  const list = texts.filter(isFreeText).sort(byPosition);
  if (!opts || !list.length) return null;
  const rows = [];
  for (const t of list) {
    for (const raw of String(t.text ?? "").split("\n")) {
      const line = raw.trim();
      if (line) rows.push({ line, fs: fontSizeOf(t), lh: lineHeightOf(t), family: t.fontFamily ?? 5 });
    }
  }
  if (!rows.length) return null;
  const used = rows.slice(0, MAX_NOTES);
  const sizes = used.map((r) => stickyMetrics(r.line, r.fs, r.lh, measure));
  const W = Math.max(...sizes.map((s) => s.boxW));
  const H = Math.max(...sizes.map((s) => s.boxH));
  const ox = Math.min(...list.map((t) => fin(t.x)));
  const oy = Math.min(...list.map((t) => fin(t.y)));
  const plan = emptyPlan();
  used.forEach((r, i) => {
    const col = i % opts.columns;
    const row = Math.floor(i / opts.columns);
    const [rect, label] = stickyPair({
      text: r.line, x: ox + col * (W + opts.gap), y: oy + row * (H + opts.gap), fontSize: r.fs, fontFamily: r.family, lineHeight: r.lh, boxW: W, boxH: H, newId, measure,
    });
    plan.added.push(rect, label);
    plan.select.push(rect.id);
  });
  for (const t of list) plan.changed.set(t.id, removeElement(t));
  return plan;
}

// ---- 3. repeat text ----

const NUMBER_RE = /\d+/;
const firstNumber = (s) => {
  const m = NUMBER_RE.exec(String(s));
  return m ? Number(m[0]) : null;
};

function bumpNumber(s, value) {
  return String(s).replace(NUMBER_RE, (digits) => {
    const text = String(Math.abs(value));
    const padded = digits.length > 1 && digits.startsWith("0") ? text.padStart(digits.length, "0") : text;
    return (value < 0 ? "-" : "") + padded;
  });
}

// Units the repeat command works on: free texts, and containers that hold exactly one bound text.
export function repeatUnits(selection, scene) {
  const units = [];
  const seen = new Set();
  for (const el of selection) {
    if (!el || el.isDeleted || el.locked || seen.has(el.id)) continue;
    if (isFreeText(el)) {
      seen.add(el.id);
      units.push({ shape: null, text: el });
    } else if (isContainer(el)) {
      const labels = scene.filter((t) => t.type === "text" && !t.isDeleted && t.containerId === el.id);
      if (labels.length === 1) {
        seen.add(el.id);
        units.push({ shape: el, text: labels[0] });
      }
    }
  }
  return units;
}

function freshCopy(el, id) {
  return { ...structuredClone(el), id, version: 1, versionNonce: nonce(), seed: nonce(), updated: Date.now(), isDeleted: false, groupIds: [], index: null };
}

export function repeatTexts(units, count, { newId, measure }) {
  const n = Math.round(Number(count));
  if (units.length !== 2 || !Number.isFinite(n) || n < 1) return null;
  const kind = (u) => (u.shape ? u.shape.type : "text");
  if (kind(units[0]) !== kind(units[1])) return null;
  let [a, b] = units;
  const na = firstNumber(sourceText(a.text));
  const nb = firstNumber(sourceText(b.text));
  const numbered = na !== null && nb !== null;
  if (numbered && na > nb) [a, b] = [b, a];
  const step = numbered ? Math.abs(nb - na) : 0;
  const base = numbered ? Math.min(na, nb) + step : null;
  const anchorA = a.shape ?? a.text;
  const anchorB = b.shape ?? b.text;
  const dx = fin(anchorB.x) - fin(anchorA.x);
  const dy = fin(anchorB.y) - fin(anchorA.y);
  const plan = emptyPlan();
  const count2 = Math.min(n, MAX_REPEATS);
  for (let k = 1; k <= count2; k += 1) {
    const original = numbered && step ? bumpNumber(sourceText(b.text), base + k * step) : sourceText(b.text);
    const textCopy = freshCopy(b.text, String(newId()));
    const shapeCopy = b.shape ? freshCopy(b.shape, String(newId())) : null;
    for (const c of [shapeCopy, textCopy]) {
      if (!c) continue;
      c.x = fin(c.x) + k * dx;
      c.y = fin(c.y) + k * dy;
    }
    textCopy.boundElements = null;
    if (shapeCopy) {
      shapeCopy.boundElements = [{ id: textCopy.id, type: "text" }];
      textCopy.containerId = shapeCopy.id;
    }
    const laid = relayoutText(textCopy, original, measure, { container: shapeCopy });
    Object.assign(textCopy, laid);
    if (shapeCopy) Object.assign(textCopy, placeBound(shapeCopy, textCopy));
    if (shapeCopy) plan.added.push(shapeCopy);
    plan.added.push(textCopy);
    plan.select.push((shapeCopy ?? textCopy).id);
  }
  return plan;
}

// ---- 4. text outline ----

export function invertColor(color) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color ?? "").trim());
  if (!m) return "#ffffff";
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const v = parseInt(hex, 16);
  return `#${(0xffffff ^ v).toString(16).padStart(6, "0")}`;
}

export const isHexColor = (c) => /^#[0-9a-f]{6}$/i.test(String(c ?? ""));

export function textOutline(texts, { color, thickness = 2, newId }) {
  const t = Number(thickness);
  if (!isHexColor(color) || !Number.isFinite(t) || t <= 0) return null;
  const size = Math.min(t, 50);
  const plan = emptyPlan();
  for (const el of texts.filter(isFreeText)) {
    const gid = String(newId());
    const groupIds = [...(el.groupIds ?? []), gid];
    const copies = [];
    for (let i = 0; i < 8; i += 1) {
      const a = (i * Math.PI) / 4;
      const c = freshCopy(el, String(newId()));
      Object.assign(c, {
        x: fin(el.x) + Math.cos(a) * size, y: fin(el.y) + Math.sin(a) * size, strokeColor: color, groupIds: [...groupIds], boundElements: null, link: null,
      });
      copies.push(c);
    }
    plan.before.set(el.id, copies);
    plan.changed.set(el.id, bump(el, { groupIds }));
    plan.select.push(...copies.map((c) => c.id), el.id);
  }
  return isEmptyPlan(plan) ? null : plan;
}

// ---- 5. font size steps ----

export function stepFontSize(size, dir) {
  const s = Number.isFinite(size) && size > 0 ? size : 20;
  if (dir > 0) return FONT_LADDER.find((v) => v > s + 1e-9) ?? FONT_LADDER[FONT_LADDER.length - 1];
  const smaller = FONT_LADDER.filter((v) => v < s - 1e-9);
  return smaller.length ? smaller[smaller.length - 1] : FONT_LADDER[0];
}

// The step ladder of FORK-28: five named sizes, then a Fibonacci-like tail.
export const FONT_STEPS = Object.freeze([
  Object.freeze({ id: "xs", label: "XS", size: 12 }),
  Object.freeze({ id: "s", label: "S", size: 16 }),
  Object.freeze({ id: "m", label: "M", size: 20 }),
  Object.freeze({ id: "l", label: "L", size: 28 }),
  Object.freeze({ id: "xl", label: "XL", size: 36 }),
  ...[44, 56, 72, 92, 116, 148].map((size) => Object.freeze({ id: `s${size}`, label: String(size), size })),
]);
export const FONT_STEP_DEFAULT = 20;
export const FONT_MIN = 6;
export const FONT_MAX = 400;

// The next (dir > 0) or previous (dir < 0) size of FONT_STEPS. A size between two steps goes to the nearer one in that
// direction; at either end it stays.
export function stepFontLadder(size, dir) {
  const sizes = FONT_STEPS.map((s) => s.size);
  const s = Number.isFinite(size) && size > 0 ? size : FONT_STEP_DEFAULT;
  if (dir > 0) return sizes.find((v) => v > s + 1e-9) ?? sizes[sizes.length - 1];
  const smaller = sizes.filter((v) => v < s - 1e-9);
  return smaller.length ? smaller[smaller.length - 1] : sizes[0];
}

// The size at which a text reads as M (20) on screen at this zoom. Clamped; a bad zoom counts as 1.
export function sizeForZoom(zoom, readAs = FONT_STEP_DEFAULT) {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round((readAs / z) * 10) / 10));
}

// selection: texts (free or bound); scene: every live element, so a bound label can find its container.
export function fontSizeStep(selection, scene, dir, { measure }) {
  return fontSizeSet(selection, scene, (el) => stepFontSize(el.fontSize, dir), { measure });
}

// Sets each selected text to `sizeOf(el)`; bound texts re-wrap and their container grows when the text needs it.
export function fontSizeSet(selection, scene, sizeOf, { measure }) {
  const plan = emptyPlan();
  const done = new Set();
  const containers = new Map();
  for (const el of selection) {
    if (!el || el.type !== "text" || el.isDeleted || el.locked || done.has(el.id)) continue;
    done.add(el.id);
    const next = sizeOf(el);
    if (!Number.isFinite(next) || next <= 0) continue;
    if (next === fontSizeOf(el) && Number.isFinite(el.fontSize)) continue;
    if (el.containerId) {
      const c = containers.get(el.containerId) ?? containerOf(scene, el);
      if (!c || c.locked) continue;
      let work = c;
      const laid = relayoutText(el, sourceText(el), measure, { container: work, fontSize: next });
      const grow = growContainerFor(work, laid.width, laid.height);
      if (grow) {
        work = bump(work, grow);
        Object.assign(laid, relayoutText(el, sourceText(el), measure, { container: work, fontSize: next }));
        plan.changed.set(work.id, work);
        containers.set(work.id, work);
      }
      const sized = { ...el, ...laid };
      plan.changed.set(el.id, bump(el, { ...laid, ...placeBound(work, sized) }));
    } else {
      const laid = relayoutText(el, sourceText(el), measure, { fontSize: next });
      const [cx, cy] = centerOf(el);
      plan.changed.set(el.id, bump(el, { ...laid, x: cx - laid.width / 2, y: cy - laid.height / 2 }));
    }
  }
  return plan.changed.size ? plan : null;
}

// ---- 6. fit text width ----

// "auto" or "" -> { auto: true }; "300" or "300px" -> { width: 300 }; anything else null.
export function parseWidth(input) {
  const s = String(input ?? "").trim().toLowerCase();
  if (s === "" || s === "auto") return { auto: true };
  const m = /^(\d+(?:\.\d+)?)\s*(?:px)?$/.exec(s);
  if (!m) return null;
  const w = Number(m[1]);
  if (!Number.isFinite(w) || w < 20 || w > 5000) return null;
  return { width: w };
}

export function fitTextWidth(texts, spec, { measure }) {
  if (!spec || (!spec.auto && !Number.isFinite(spec.width))) return null;
  const plan = emptyPlan();
  for (const el of texts.filter(isFreeText)) {
    const original = sourceText(el);
    const fs = fontSizeOf(el);
    const lh = lineHeightOf(el);
    let patch;
    if (spec.auto) {
      const m = measureBlock(original, fs, lh, measure);
      patch = { autoResize: true, text: original, originalText: original, width: m.width, height: m.height };
    } else {
      const lines = wrapLines(original, spec.width, (s) => meas(measure, s, fs));
      const text = lines.join("\n");
      patch = { autoResize: false, text, originalText: original, width: spec.width, height: measureBlock(text, fs, lh, measure).height };
    }
    plan.changed.set(el.id, bump(el, { ...patch, ...anchored(el, patch.width, patch.height) }));
  }
  return plan.changed.size ? plan : null;
}

// ---- 7. wrap in boxes ----

export function wrapInBoxes(texts, { newId }) {
  const plan = emptyPlan();
  for (const t of texts.filter(isFreeText)) {
    const bw = Math.max(fin(t.width), 1) + 2 * BOX_PADDING;
    const bh = Math.max(fin(t.height), 1) + 2 * BOX_PADDING;
    const [cx, cy] = centerOf(t);
    const rect = newElement("rectangle", {
      x: cx - bw / 2, y: cy - bh / 2, width: bw, height: bh, angle: fin(t.angle), strokeColor: t.strokeColor ?? "#1e1e1e", strokeWidth: 2, roughness: 0,
      groupIds: [...(t.groupIds ?? [])], frameId: t.frameId ?? null, boundElements: [{ id: t.id, type: "text" }],
    }, { newId });
    const bound = { ...t, containerId: rect.id, textAlign: "center", verticalAlign: "middle" };
    plan.before.set(t.id, [rect]);
    plan.changed.set(t.id, bump(t, { containerId: rect.id, textAlign: "center", verticalAlign: "middle", ...placeBound(rect, bound) }));
    plan.select.push(rect.id);
  }
  return isEmptyPlan(plan) ? null : plan;
}

export function unwrapBoxes(selection, scene) {
  const plan = emptyPlan();
  const gone = new Set();
  for (const c of selection) {
    if (!isContainer(c) || c.isDeleted || c.locked || gone.has(c.id)) continue;
    const label = scene.find((t) => t.type === "text" && !t.isDeleted && t.containerId === c.id);
    if (!label) continue;
    gone.add(c.id);
    plan.changed.set(c.id, removeElement(c));
    plan.changed.set(label.id, bump(label, { containerId: null, verticalAlign: "top" }));
    plan.select.push(label.id);
  }
  if (!gone.size) return null;
  for (const a of scene) {
    if (a.isDeleted || (a.type !== "arrow" && a.type !== "line")) continue;
    const patch = {};
    if (a.startBinding && gone.has(a.startBinding.elementId)) patch.startBinding = null;
    if (a.endBinding && gone.has(a.endBinding.elementId)) patch.endBinding = null;
    if (Object.keys(patch).length) plan.changed.set(a.id, bump(a, patch));
  }
  return plan;
}

// ---- 8. link alias ----

const TARGET_RE = /^(\[\[[^\]\n]+\]\]|\(\([A-Za-z0-9_-]+\)\))$/;
const TOKEN_SRC = "\\[([^\\]\\n]*)\\]\\((\\[\\[[^\\]\\n]+\\]\\]|\\(\\([A-Za-z0-9_-]+\\)\\))\\)|\\[\\[[^\\]\\n]+\\]\\]|\\(\\([A-Za-z0-9_-]+\\)\\)";
const tokenRe = () => new RegExp(TOKEN_SRC, "g");

export const isRoamTarget = (s) => TARGET_RE.test(String(s ?? "").trim());

// Distinct link targets the selection can carry an alias for: tokens in texts, and the link of a container with a blank label.
export function aliasTargets(selection, scene) {
  const found = new Map();
  const add = (target, alias) => { if (!found.has(target)) found.set(target, alias || ""); };
  for (const el of selection) {
    if (!el || el.isDeleted || el.locked) continue;
    if (el.type === "text") {
      for (const m of sourceText(el).matchAll(tokenRe())) add(m[2] ?? m[0], m[1]);
    } else if (isContainer(el) && isRoamTarget(el.link)) {
      const label = scene.find((t) => t.type === "text" && !t.isDeleted && t.containerId === el.id);
      if (label && !String(label.text ?? "").trim()) add(el.link.trim(), "");
    }
  }
  return [...found].map(([target, alias]) => ({ target, alias }));
}

export function replaceAliases(text, aliases) {
  return String(text).replace(tokenRe(), (all, oldAlias, aliased) => {
    const target = aliased ?? all;
    const alias = String(aliases.get(target) ?? "").replace(/[\][\n]/g, " ").trim();
    return alias ? `[${alias}](${target})` : all;
  });
}

export function applyAliases(selection, scene, aliases, { measure }) {
  const map = aliases instanceof Map ? aliases : new Map(Object.entries(aliases ?? {}));
  const plan = emptyPlan();
  const seen = new Set();
  const retext = (el, original) => {
    const container = el.containerId ? containerOf(scene, el) : null;
    let work = container;
    let laid = relayoutText(el, original, measure, { container: work });
    if (work) {
      const grow = growContainerFor(work, laid.width, laid.height);
      if (grow) {
        work = bump(work, grow);
        plan.changed.set(work.id, work);
        laid = relayoutText(el, original, measure, { container: work });
      }
      plan.changed.set(el.id, bump(el, { ...laid, ...placeBound(work, { ...el, ...laid }) }));
    } else {
      plan.changed.set(el.id, bump(el, { ...laid, ...anchored(el, laid.width, laid.height) }));
    }
  };
  for (const el of selection) {
    if (!el || el.isDeleted || el.locked || seen.has(el.id)) continue;
    seen.add(el.id);
    if (el.type === "text") {
      const before = sourceText(el);
      const after = replaceAliases(before, map);
      if (after !== before) retext(el, after);
    } else if (isContainer(el) && isRoamTarget(el.link)) {
      const label = scene.find((t) => t.type === "text" && !t.isDeleted && t.containerId === el.id);
      const alias = String(map.get(el.link.trim()) ?? "").replace(/\n/g, " ").trim();
      if (label && alias && !String(label.text ?? "").trim() && !seen.has(label.id)) {
        seen.add(label.id);
        retext(label, alias);
      }
    }
  }
  return plan.changed.size ? plan : null;
}

// ---- 9. text on an arc and along a line ----

const lettersOf = (text) => Array.from(String(text)).filter((c) => c !== "\n" && c !== "\r");

// chars: [{ ch, w }]. Letters sit on a circle of `radius` around (0, 0); angles in degrees, y down, so a larger angle
// runs clockwise on screen. Returns [{ ch, w, cx, cy, angle }] with the rotation (radians) that makes each letter tangent.
export function arcLayout(chars, { radius, startDeg = -90, clockwise = true, spacing = 1 }) {
  const r = Number(radius);
  if (!Number.isFinite(r) || r <= 0) return [];
  const sp = Number.isFinite(spacing) && spacing > 0 ? spacing : 1;
  const dir = clockwise ? 1 : -1;
  const start = (fin(startDeg) * Math.PI) / 180;
  let run = 0;
  return chars.map(({ ch, w }) => {
    const adv = w * sp;
    const theta = start + (dir * (run + adv / 2)) / r;
    run += adv;
    return { ch, w, cx: Math.cos(theta) * r, cy: Math.sin(theta) * r, angle: norm(clockwise ? theta + Math.PI / 2 : theta - Math.PI / 2) };
  });
}

export function textOnArc(text, { radius = 200, startDeg = -90, clockwise = true, spacing = 1, newId, measure }) {
  if (!isFreeText(text) || String(text.text ?? "").includes("\n")) return null;
  const fs = fontSizeOf(text);
  const lh = lineHeightOf(text);
  const raw = lettersOf(text.text);
  if (!raw.length || raw.length > MAX_LETTERS) return null;
  const r = Number(radius);
  const sp = Number(spacing);
  if (!Number.isFinite(r) || r < 10 || r > 5000 || !Number.isFinite(sp) || sp <= 0 || !Number.isFinite(Number(startDeg))) return null;
  const chars = raw.map((ch) => ({ ch, w: Math.ceil(meas(measure, ch, fs)) || fs * 0.5 }));
  const laid = arcLayout(chars, { radius: r, startDeg: Number(startDeg), clockwise, spacing: sp });
  const [ox, oy] = centerOf(text);
  const gid = String(newId());
  const groupIds = [...(text.groupIds ?? []), gid];
  const plan = emptyPlan();
  for (const l of laid) {
    if (!l.ch.trim()) continue;
    const el = makeText(text, l.ch, ox + l.cx - l.w / 2, oy + l.cy - (fs * lh) / 2, { newId, measure, groupIds, angle: l.angle, extra: { textAlign: "center", width: l.w } });
    plan.added.push(el);
    plan.select.push(el.id);
  }
  if (!plan.added.length) return null;
  plan.changed.set(text.id, removeElement(text));
  return plan;
}

// Polyline sampler: point and tangent angle at arc length s. Outside [0, total] it continues along the end segments.
export function pathSampler(points) {
  const pts = [];
  for (const p of points) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null;
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-9) pts.push(p);
  }
  if (pts.length < 2) return null;
  const segs = [];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    segs.push({ from: pts[i - 1], to: pts[i], start: total, len, angle: Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]) });
    total += len;
  }
  const at = (s) => {
    const seg = s <= 0 ? segs[0] : s >= total ? segs[segs.length - 1] : segs.find((g) => s <= g.start + g.len) ?? segs[segs.length - 1];
    const t = (s - seg.start) / seg.len;
    return { x: seg.from[0] + (seg.to[0] - seg.from[0]) * t, y: seg.from[1] + (seg.to[1] - seg.from[1]) * t, angle: seg.angle };
  };
  return { total, at };
}

// Scene points of a line or arrow, rotation applied.
export function linePoints(el) {
  const pts = absPoints(el);
  if (!el.angle) return pts;
  const c = frameOf(el).center;
  return pts.map((p) => rotatePoint(p, c, el.angle));
}

export function textAlongLine(text, line, { newId, measure, gap = 2 }) {
  if (!isFreeText(text) || String(text.text ?? "").includes("\n") || !line || line.isDeleted) return null;
  const path = pathSampler(linePoints(line));
  const raw = lettersOf(text.text);
  if (!path || !raw.length || raw.length > MAX_LETTERS) return null;
  const fs = fontSizeOf(text);
  const h = fs * lineHeightOf(text);
  const gid = String(newId());
  const groupIds = [...(text.groupIds ?? []), gid];
  const plan = emptyPlan();
  let run = 0;
  for (const ch of raw) {
    const w = Math.ceil(meas(measure, ch, fs)) || fs * 0.5;
    const p = path.at(run + w / 2);
    run += w;
    if (!ch.trim()) continue;
    const cx = p.x + Math.sin(p.angle) * (h / 2 + gap);
    const cy = p.y - Math.cos(p.angle) * (h / 2 + gap);
    const el = makeText(text, ch, cx - w / 2, cy - h / 2, { newId, measure, groupIds, angle: norm(p.angle), extra: { textAlign: "center", width: w } });
    plan.added.push(el);
    plan.select.push(el.id);
  }
  if (!plan.added.length) return null;
  plan.changed.set(text.id, removeElement(text));
  return plan;
}
