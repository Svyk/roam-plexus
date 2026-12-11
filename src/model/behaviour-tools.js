// Pure helpers for the behaviours pack: unlocked-wins picking, multi-line paste, relation ends, Alt+Arrow navigation,
// URL drops, readable link text and blob outlines. No DOM, no Roam. Points are [x, y] in scene units.
import { bump, expandSelection, newElement, removeElement } from "./elements.js";
import { frameOf, elementsAtPoint } from "./hit-tools.js";
import { blockCardTitle, parseHttpUrl, urlLabel } from "./paste-tools.js";
import { elementBounds } from "./scene.js";
import { growContainerFor, measureBlock, placeBound, relayoutText } from "./text-tools.js";
import { findTokens } from "./tokens.js";
import { rawText } from "./raw-text.js";

const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const isLive = (el) => !!el && !el.isDeleted;
const LINEAR = new Set(["arrow", "line", "freedraw"]);

// ---- FORK-04: the unlocked element under a click that a locked one covers ----

// Returns the unlocked element to select, or null. Only acts when a locked element is hit above an unlocked one.
export function unlockedUnderPoint(elements, point, tolerance = 8) {
  const live = (elements ?? []).filter(isLive);
  if (!live.some((el) => el.locked)) return null;
  const order = new Map(live.map((el, i) => [el.id, i]));
  const lockedHits = elementsAtPoint(live.filter((el) => el.locked).map((el) => ({ ...el, locked: false })), point, tolerance);
  if (!lockedHits.length) return null;
  const unlocked = elementsAtPoint(live, point, tolerance);
  if (!unlocked.length) return null;
  const topLocked = Math.max(...lockedHits.map((el) => order.get(el.id) ?? -1));
  const topUnlocked = order.get(unlocked[0].id) ?? -1;
  return topLocked > topUnlocked ? unlocked[0] : null;
}

// ---- FORK-15: multi-line paste as one text ----

export const isExcalidrawPayload = (text) => /^\s*\{\s*"type"\s*:\s*"excalidraw/.test(String(text ?? ""));

export function cleanPasteText(text) {
  return String(text ?? "").replace(/\r\n?/g, "\n").replace(/\s+$/, "").replace(/^\n+/, "");
}

export const isMultiline = (text) => {
  const t = cleanPasteText(text);
  return t.includes("\n") && t.split("\n").filter((l) => l.trim()).length >= 2;
};

// One text element centred on `center`.
export function multilineText({ text, center = { x: 0, y: 0 }, measure, newId, fontSize = 20, lineHeight = 1.25 } = {}) {
  const clean = cleanPasteText(text);
  if (!clean) return null;
  const m = measureBlock(clean, fontSize, lineHeight, measure ?? ((s, f) => s.length * f * 0.6));
  return newElement("text", {
    x: fin(center.x) - m.width / 2, y: fin(center.y) - m.height / 2, width: m.width, height: m.height,
    text: clean, originalText: clean, fontSize, lineHeight,
  }, { newId });
}

// ---- FORK-20: newest and by age ----

const stamp = (el) => (Number.isFinite(el?.customData?.plexusCreated) && el.customData.plexusCreated > 0 ? el.customData.plexusCreated : fin(el.updated, 0));
const pickable = (el) => isLive(el) && !el.locked;

// Elements changed within `windowMs` of the most recent change; ids grown to groups and bound text.
export function newestIds(elements, windowMs = 1500) {
  const list = (elements ?? []).filter(pickable);
  if (!list.length) return [];
  const top = Math.max(...list.map(stamp));
  if (!(top > 0)) return [];
  const hits = list.filter((el) => !el.containerId && stamp(el) >= top - windowMs).map((el) => el.id);
  return [...expandSelection(elements, hits)];
}

export function idsByAge(elements, now, minutes) {
  const mins = Number(minutes);
  if (!Number.isFinite(mins) || mins <= 0 || !Number.isFinite(now)) return [];
  const since = now - mins * 60000;
  const hits = (elements ?? []).filter((el) => pickable(el) && !el.containerId && stamp(el) >= since).map((el) => el.id);
  return hits.length ? [...expandSelection(elements, hits)] : [];
}

// ---- FORK-40: relation ends ----

export const RELATION_KINDS = Object.freeze(["one", "many", "one-or-many", "exactly-one", "zero-or-one", "zero-or-many"]);
export const RELATION_LABELS = Object.freeze({
  one: "One", many: "Many", "one-or-many": "One or many", "exactly-one": "Exactly one", "zero-or-one": "Zero or one", "zero-or-many": "Zero or many",
});
const DRAWN = new Set(["many", "one-or-many", "exactly-one", "zero-or-one", "zero-or-many"]);

// Tip of an arrow end and the unit vector pointing from the body into the tip. null for a degenerate arrow.
export function endFrame(arrow, end) {
  const pts = Array.isArray(arrow?.points) ? arrow.points.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) : [];
  if (pts.length < 2) return null;
  const abs = pts.map(([px, py]) => [fin(arrow.x) + px, fin(arrow.y) + py]);
  let rot = (p) => p;
  if (arrow.angle) {
    const [cx, cy] = frameOf(arrow).center;
    const cos = Math.cos(arrow.angle);
    const sin = Math.sin(arrow.angle);
    rot = ([x, y]) => [(x - cx) * cos - (y - cy) * sin + cx, (x - cx) * sin + (y - cy) * cos + cy];
  }
  const ordered = (end === "start" ? abs : abs.slice().reverse()).map(rot);
  const tip = ordered[0];
  for (let i = 1; i < ordered.length; i++) {
    const dx = tip[0] - ordered[i][0];
    const dy = tip[1] - ordered[i][1];
    const len = Math.hypot(dx, dy);
    if (len >= 0.5) return { tip, u: [dx / len, dy / len], segLen: len };
  }
  return null;
}

// Local shapes of one marker; `a` runs back from the tip along the arrow, `b` across it. Sizes in px at scale 1.
function markerShapes(kind, q) {
  const F = 14 * q;
  const H = 8 * q;
  const R = 5 * q;
  const foot = [{ line: [[F, 0], [0, H]] }, { line: [[F, 0], [0, -H]] }];
  const bar = (a) => ({ line: [[a, -H], [a, H]] });
  switch (kind) {
    case "many": return foot;
    case "one-or-many": return [...foot, bar(F + 5 * q)];
    case "exactly-one": return [bar(5 * q), bar(10 * q)];
    case "zero-or-one": return [bar(5 * q), { circle: { a: 5 * q + 2 * q + R, r: R } }];
    case "zero-or-many": return [...foot, { circle: { a: F + 2 * q + R, r: R } }];
    default: return [];
  }
}

const extentOf = (shapes) => Math.max(1, ...shapes.map((s) => (s.line ? Math.max(s.line[0][0], s.line[1][0]) : s.circle.a + s.circle.r)));

export const markerOwner = (el) => el?.customData?.plexus?.cardinality ?? null;

// New elements drawing one marker at an arrow end. Run again after the arrow moved to get fresh ones.
export function cardinalityMarkers({ arrow, end, kind, newId }) {
  if (!DRAWN.has(kind)) return [];
  const frame = endFrame(arrow, end);
  if (!frame) return [];
  const sw = fin(arrow.strokeWidth, 2);
  const q0 = Math.min(2, Math.max(0.8, 0.6 + sw * 0.2));
  const base = markerShapes(kind, q0);
  const fit = Math.min(1, (frame.segLen * 0.8) / extentOf(base));
  const shapes = markerShapes(kind, q0 * fit);
  const [ux, uy] = frame.u;
  const [nx, ny] = [-uy, ux];
  const at = (a, b) => [frame.tip[0] - ux * a + nx * b, frame.tip[1] - uy * a + ny * b];
  const group = `card-${arrow.id}-${end}`;
  const style = {
    strokeColor: arrow.strokeColor, strokeWidth: sw, strokeStyle: "solid", roughness: fin(arrow.roughness, 0), opacity: fin(arrow.opacity, 100),
    fillStyle: "solid", frameId: arrow.frameId ?? null, groupIds: [group],
    customData: { plexus: { cardinality: { arrow: arrow.id, end, kind } } },
  };
  return shapes.map((s) => {
    if (s.line) {
      const [p, r] = [at(s.line[0][0], s.line[0][1]), at(s.line[1][0], s.line[1][1])];
      return newElement("line", { ...style, x: p[0], y: p[1], points: [[0, 0], [r[0] - p[0], r[1] - p[1]]] }, { newId });
    }
    const [cx, cy] = at(s.circle.a, 0);
    const d = s.circle.r * 2;
    return newElement("ellipse", { ...style, x: cx - s.circle.r, y: cy - s.circle.r, width: d, height: d, backgroundColor: "transparent" }, { newId });
  });
}

// choices: { start, end } each "keep" | "none" | a RELATION_KINDS member. Returns { changed, added, select } or null.
export function planRelationEnds(elements, arrows, choices, { newId } = {}) {
  const targets = (arrows ?? []).filter((a) => isLive(a) && !a.locked && (a.type === "arrow" || a.type === "line"));
  if (!targets.length) return null;
  const ids = new Set(targets.map((a) => a.id));
  const changed = new Map();
  const added = [];
  const sides = [["start", choices?.start], ["end", choices?.end]].filter(([, c]) => c && c !== "keep" && (c === "none" || RELATION_KINDS.includes(c)));
  if (!sides.length) return null;
  const old = (elements ?? []).filter((el) => isLive(el) && markerOwner(el) && ids.has(markerOwner(el).arrow));
  for (const arrow of targets) {
    const patch = {};
    for (const [side, choice] of sides) {
      for (const m of old) if (markerOwner(m).arrow === arrow.id && markerOwner(m).end === side) changed.set(m.id, removeElement(m));
      if (arrow.type === "arrow") patch[side === "start" ? "startArrowhead" : "endArrowhead"] = choice === "one" ? "bar" : null;
      added.push(...cardinalityMarkers({ arrow, end: side, kind: choice, newId }));
    }
    if (Object.keys(patch).length) changed.set(arrow.id, bump(arrow, patch));
  }
  if (!changed.size && !added.length) return null;
  return { changed, added, select: targets.map((a) => a.id) };
}

// ---- NEW-39: Alt+Arrow to the visually next shape ----

const DIR = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
const SKIP = new Set(["arrow", "line", "freedraw"]);

const centreOf = (el) => {
  const b = elementBounds(el);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
};

// The id of the nearest shape in the 45 degree cone of `dir`, preferring shapes joined to `fromId` by an arrow.
export function nextShapeInDirection(elements, fromId, dir) {
  const d = DIR[dir];
  if (!d) return null;
  const live = (elements ?? []).filter(isLive);
  const from = live.find((el) => el.id === fromId);
  if (!from || SKIP.has(from.type)) return null;
  const [fx, fy] = centreOf(from);
  const group = new Set(from.groupIds ?? []);
  const joined = new Set();
  for (const el of live) {
    if (el.type !== "arrow") continue;
    const a = el.startBinding?.elementId;
    const b = el.endBinding?.elementId;
    if (a === fromId && b) joined.add(b);
    if (b === fromId && a) joined.add(a);
  }
  let bestJoined = null;
  let bestAny = null;
  const cone = Math.SQRT1_2 - 1e-9;
  for (const el of live) {
    if (el.id === fromId || el.locked || SKIP.has(el.type) || el.containerId) continue;
    if (group.size && el.groupIds?.some((g) => group.has(g))) continue;
    const [cx, cy] = centreOf(el);
    const dx = cx - fx;
    const dy = cy - fy;
    const dist = Math.hypot(dx, dy);
    if (!(dist > 0) || (dx * d[0] + dy * d[1]) / dist < cone) continue;
    if (!bestAny || dist < bestAny.dist) bestAny = { el, dist };
    if (joined.has(el.id) && (!bestJoined || dist < bestJoined.dist)) bestJoined = { el, dist };
  }
  return (bestJoined ?? bestAny)?.el ?? null;
}

// Scroll patch that brings `bounds` ([x1, y1, x2, y2]) into view, or null when it already is.
export function scrollToReveal(state, bounds, margin = 40) {
  const zoom = (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;
  const w = fin(state?.width) / zoom;
  const h = fin(state?.height) / zoom;
  if (!(w > 0) || !(h > 0) || !bounds || !bounds.every(Number.isFinite)) return null;
  const left = -fin(state.scrollX);
  const top = -fin(state.scrollY);
  const m = margin / zoom;
  const out = bounds[0] < left + m || bounds[2] > left + w - m || bounds[1] < top + m || bounds[3] > top + h - m;
  if (!out) return null;
  return { scrollX: -((bounds[0] + bounds[2]) / 2 - w / 2), scrollY: -((bounds[1] + bounds[3]) / 2 - h / 2) };
}

// ---- VIEW-14: a dropped web address ----

export function urlFromTransfer(dt) {
  const get = (t) => { try { return String(dt?.getData?.(t) ?? ""); } catch { return ""; } };
  for (const line of get("text/uri-list").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const u = parseHttpUrl(t);
    if (u) return u;
  }
  return parseHttpUrl(get("text/plain").trim());
}

// Plain linked text centred on `center` (the Shift-drop result).
export function linkedTextElement({ url, center = { x: 0, y: 0 }, measure, newId, fontSize = 20, lineHeight = 1.25 } = {}) {
  const href = parseHttpUrl(url);
  if (!href) return null;
  const label = urlLabel(href);
  const m = measureBlock(label, fontSize, lineHeight, measure ?? ((s, f) => s.length * f * 0.6));
  return newElement("text", {
    x: fin(center.x) - m.width / 2, y: fin(center.y) - m.height / 2, width: m.width, height: m.height,
    text: label, originalText: label, fontSize, lineHeight, link: href, strokeColor: "#1971c2",
  }, { newId });
}

// ---- VIEW-25: readable link text ----

const ALIAS_HEAD = /^\[([^[\]\n]*)\]\(/;

export function hasRefs(text) {
  return findTokens(text).some((t) => t.kind === "page" || t.kind === "block");
}

// [[Page]] -> Page, [alias]([[Page]]) -> alias, ((uid)) -> the block's first line when known.
export function readableText(text, blockText = null) {
  const src = String(text ?? "");
  let out = "";
  let at = 0;
  for (const t of findTokens(src)) {
    if (t.kind !== "page" && t.kind !== "block") continue;
    const raw = src.slice(t.start, t.end);
    const alias = ALIAS_HEAD.exec(raw);
    let label = null;
    if (alias) label = alias[1] || null;
    else if (t.kind === "page") label = t.title || null;
    else if (t.kind === "block") label = blockCardTitle(typeof blockText === "function" ? blockText(t.uid) : null);
    out += src.slice(at, t.start) + (label ?? raw);
    at = t.end;
  }
  return out + src.slice(at);
}

// Changed elements (a Map id -> element) that flip one text between raw and readable form, or null.
export function toggleReadable(text, container, { blockText, measure } = {}) {
  const plexus = text.customData?.plexus ?? {};
  const raw = typeof plexus.raw === "string" ? plexus.raw : null;
  let next;
  let rest;
  if (raw !== null) {
    next = raw;
    rest = { ...plexus };
    delete rest.raw;
  } else {
    const original = rawText(text);
    if (!hasRefs(original)) return null;
    next = readableText(original, blockText);
    if (next === original) return null;
    rest = { ...plexus, raw: original };
  }
  const meas = measure ?? ((s, f) => s.length * f * 0.6);
  const laid = relayoutText(text, next, meas, { container });
  const out = new Map();
  let host = container;
  if (container) {
    const grow = growContainerFor(container, laid.width, laid.height);
    if (grow) {
      host = bump(container, grow);
      out.set(container.id, host);
    }
  }
  const pos = host ? placeBound(host, { width: laid.width, height: laid.height }) : { x: fin(text.x), y: fin(text.y) };
  const customData = { ...(text.customData ?? {}), plexus: rest };
  if (!Object.keys(rest).length) delete customData.plexus;
  out.set(text.id, bump(text, { ...laid, ...pos, customData }));
  return out;
}

// ---- API-07: blob outline ----

function rng(seed) {
  let s = (Number(seed) >>> 0) || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Closed, seeded outline around (cx, cy): the last point repeats the first. Same arguments, same points.
export function blobPoints(cx, cy, r, { points = 12, wobble = 0.15, seed = 1 } = {}) {
  const n = Math.min(64, Math.max(5, Math.round(fin(points, 12))));
  const radius = Math.max(0, fin(r, 0));
  const w = Math.min(0.5, Math.max(0, fin(wobble, 0.15)));
  const next = rng(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = radius * (1 + (next() * 2 - 1) * w);
    out.push([fin(cx) + Math.cos(a) * k, fin(cy) + Math.sin(a) * k]);
  }
  out.push([out[0][0], out[0][1]]);
  return out;
}

export function blobElement({ center = { x: 0, y: 0 }, size = 160, wobble = 0.15, seed = 1, newId } = {}) {
  const abs = blobPoints(fin(center.x), fin(center.y), Math.max(8, fin(size, 160)) / 2, { wobble, seed });
  const [x, y] = abs[0];
  const points = abs.map(([px, py]) => [px - x, py - y]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return newElement("line", {
    x, y, points, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
    roundness: { type: 2 }, strokeWidth: 2,
  }, { newId });
}
