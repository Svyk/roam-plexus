// Mind-map cross-links: a curved dashed arrow between two nodes of one map, with an optional label that wraps at 24
// characters. The links live in the map root's marker (`links`), so they follow both nodes through every relayout and
// hide while either end is folded away. Pure: no DOM, no Roam calls. Elements are built here and placed by mmsync.reconcile.
const LINE_HEIGHT = 1.25;

export const MAX_LINKS = 60;
export const LABEL_WRAP = 24;
export const LABEL_MAX = 120;
export const LINK_FONT = 14;
export const LINK_COLOR = "#868e96";
export const LINK_GAP = 4;
export const LINK_BEND = 0.2;
export const LINK_BEND_MAX = 160;

const ID_RE = /^[A-Za-z0-9]{4,12}$/;
const UID_RE = /^[A-Za-z0-9_-]{4,40}$/;

export const xlinkId = (root, id) => `pmm-${root}-lnk-${id}`;
export const xlabelId = (root, id) => `${xlinkId(root, id)}-t`;

/** A short random id for a link. `rnd` returns a float in [0, 1). */
export function newLinkId(rnd = Math.random) {
  let out = "";
  for (let i = 0; i < 6; i++) out += "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(rnd() * 36) % 36];
  return out;
}

const cleanLabel = (label) => String(label ?? "").replace(/\s+/g, " ").trim().slice(0, LABEL_MAX);

/** Stored links from a root marker: well-formed entries only, no duplicate ids, at most MAX_LINKS. Never has undefined keys. */
export function sanitizeLinks(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const l of raw) {
    if (!l || typeof l !== "object" || !ID_RE.test(String(l.id)) || seen.has(l.id)) continue;
    if (!UID_RE.test(String(l.from)) || !UID_RE.test(String(l.to)) || l.from === l.to) continue;
    seen.add(l.id);
    const item = { id: l.id, from: l.from, to: l.to };
    const label = cleanLabel(l.label);
    if (label) item.label = label;
    if (typeof l.note === "string" && UID_RE.test(l.note)) item.note = l.note;
    out.push(item);
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

/** The pair already linked (either way round), or null. */
export const findLink = (links, a, b) => links.find((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a)) ?? null;

/** {links, link, created} or {error}. A second link between the same two nodes updates the label instead. */
export function addLink(links, { from, to, label, note, id } = {}) {
  const list = sanitizeLinks(links);
  if (!UID_RE.test(String(from)) || !UID_RE.test(String(to))) return { error: "missing" };
  if (from === to) return { error: "same" };
  const text = cleanLabel(label);
  const had = findLink(list, from, to);
  if (had) {
    const next = { id: had.id, from: had.from, to: had.to };
    if (text) next.label = text; else if (had.label) next.label = had.label;
    if (had.note) next.note = had.note;
    return { links: list.map((l) => (l === had ? next : l)), link: next, created: false };
  }
  if (list.length >= MAX_LINKS) return { error: "cap" };
  const link = { id: ID_RE.test(String(id)) ? id : newLinkId(), from, to };
  if (text) link.label = text;
  if (typeof note === "string" && UID_RE.test(note)) link.note = note;
  return { links: [...list, link], link, created: true };
}

export const removeLink = (links, id) => sanitizeLinks(links).filter((l) => l.id !== id);

/** New list with one link's label (empty clears it) and, when given, its note block. */
export function relabelLink(links, id, label, note) {
  return sanitizeLinks(links).map((l) => {
    if (l.id !== id) return l;
    const next = { id: l.id, from: l.from, to: l.to };
    const text = cleanLabel(label);
    if (text) next.label = text;
    const n = note === undefined ? l.note : note;
    if (typeof n === "string" && UID_RE.test(n)) next.note = n;
    return next;
  });
}

/** Greedy wrap on spaces at `width` characters; a word longer than the width is cut. */
export function wrapLabel(text, width = LABEL_WRAP) {
  const w = Number.isInteger(width) && width >= 4 ? width : LABEL_WRAP;
  const out = [];
  let line = "";
  for (const word of cleanLabel(text).split(" ")) {
    if (!word) continue;
    let rest = word;
    while (rest.length > w) {
      if (line) { out.push(line); line = ""; }
      out.push(rest.slice(0, w));
      rest = rest.slice(w);
    }
    if (!line) line = rest;
    else if (line.length + 1 + rest.length <= w) line += ` ${rest}`;
    else { out.push(line); line = rest; }
  }
  if (line) out.push(line);
  return out;
}

// The point where a ray from the rect's centre toward (tx, ty) leaves the rect, pushed out by `gap`.
function leave(r, tx, ty, gap) {
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return { x: cx, y: cy };
  const sx = dx === 0 ? Infinity : r.width / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : r.height / 2 / Math.abs(dy);
  const t = Math.min(sx, sy);
  return { x: cx + dx * t + (dx / len) * gap, y: cy + dy * t + (dy / len) * gap };
}

/**
 * Arrow geometry between two node rects {x, y, width, height}: {x, y, width, height, points, mid}. The arrow leaves each
 * box on the line between the centres and bows to one side through a middle point; `mid` is that point in scene space.
 * Null when a rect is missing or the centres coincide.
 */
export function linkGeometry(a, b, { bend = LINK_BEND, gap = LINK_GAP } = {}) {
  const ok = (r) => r && [r.x, r.y, r.width, r.height].every(Number.isFinite);
  if (!ok(a) || !ok(b)) return null;
  const ca = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const cb = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const dist = Math.hypot(cb.x - ca.x, cb.y - ca.y);
  if (!(dist > 0)) return null;
  const s = leave(a, cb.x, cb.y, gap);
  const e = leave(b, ca.x, ca.y, gap);
  const off = Math.min(LINK_BEND_MAX, dist * bend);
  const nx = -(cb.y - ca.y) / dist;
  const ny = (cb.x - ca.x) / dist;
  const mid = { x: (s.x + e.x) / 2 + nx * off, y: (s.y + e.y) / 2 + ny * off };
  const points = [[0, 0], [mid.x - s.x, mid.y - s.y], [e.x - s.x, e.y - s.y]];
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { x: s.x, y: s.y, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), points, mid };
}

/** Where a label of the given size sits: centred on the bow of the arrow. */
export const labelOrigin = (geom, w, h) => ({ x: geom.mid.x - w / 2, y: geom.mid.y - h / 2 });

export const linkLabelSize = (lines, measure) => {
  let width = 1;
  for (const l of lines) width = Math.max(width, Math.ceil(measure(l)));
  return { width, height: lines.length * LINK_FONT * LINE_HEIGHT };
};

// ---- the block that records a link in the outline ----

const NOTE_RE = /^Linked to \(\(([A-Za-z0-9_-]{9})\)\)(?:: ?(.*))?$/s;

/** `Linked to ((target)): label`. Prose, never an attribute: it starts with words and never holds `::`. */
export function linkNoteString(toUid, label) {
  const text = cleanLabel(label).replace(/::/g, ":");
  return text ? `Linked to ((${toUid})): ${text}` : `Linked to ((${toUid}))`;
}

/** True for a block written by a cross-link. The map does not draw such a block as a node. */
export const isLinkNote = (s) => typeof s === "string" && NOTE_RE.test(s);

export function parseLinkNote(s) {
  const m = typeof s === "string" ? NOTE_RE.exec(s) : null;
  return m ? { to: m[1], label: m[2] ?? "" } : null;
}

// ---- elements ----

const rnd = () => Math.floor(Math.random() * 2147483646) + 1;

function base(id, type, x, y, width, height, extra) {
  return {
    id, type, x, y, width, height,
    angle: 0, strokeColor: LINK_COLOR, backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "dashed",
    roughness: 1, opacity: 100, groupIds: [], frameId: null, index: null, roundness: null,
    seed: rnd(), version: 1, versionNonce: rnd(), isDeleted: false, boundElements: null, updated: Date.now(),
    link: null, locked: false, customData: undefined,
    ...extra,
  };
}

const marker = (mm) => ({ plexus: { mm } });

export function buildLinkArrow({ root, link, geom, nodeId, withLabel }) {
  return base(xlinkId(root, link.id), "arrow", geom.x, geom.y, geom.width, geom.height, {
    points: geom.points,
    roundness: { type: 2 },
    lastCommittedPoint: null,
    startBinding: { elementId: nodeId(root, link.from), focus: 0, gap: LINK_GAP },
    endBinding: { elementId: nodeId(root, link.to), focus: 0, gap: LINK_GAP },
    startArrowhead: null,
    endArrowhead: "arrow",
    elbowed: false,
    boundElements: withLabel ? [{ id: xlabelId(root, link.id), type: "text" }] : [],
    customData: marker({ xlink: link.id, from: link.from, to: link.to, map: root }),
  });
}

export function buildLinkLabel({ root, link, x, y, width, height, text, originalText }) {
  return base(xlabelId(root, link.id), "text", x, y, width, height, {
    strokeStyle: "solid", roughness: 0,
    text, originalText, fontSize: LINK_FONT, fontFamily: 5, textAlign: "center", verticalAlign: "middle",
    containerId: xlinkId(root, link.id), autoResize: true, lineHeight: LINE_HEIGHT,
    customData: marker({ xlabel: link.id, map: root }),
  });
}
