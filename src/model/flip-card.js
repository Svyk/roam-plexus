// Pure model for flipping a shape or an embedded card in place: which selected things flip, what the back of each
// one is, the size of the back, and when a back has anything on it. No DOM, no Roam, nothing here mutates its input.
import { canCarry, classifyLink } from "./link-tools.js";
import { readBind } from "./bind-tools.js";
import { parseEmbedRef } from "./embeds.js";
import { containerOf } from "./elements.js";
import { liveElements } from "./scene.js";
import { isDrawingString } from "./nesting.js";
import { notesBlockOf } from "./card-tools.js";
import { backBlocks } from "./flip-draw.js";

export const FLIP_CHILD_CAP = 30;
export const FLIP_REF_CAP = 30;
export const BACK_MIN_WIDTH = 220;
export const BACK_SCREEN_CAP = 480;
export const BADGE_TTL_MS = 30000;

const outerGroup = (el) => (el.groupIds?.length ? el.groupIds[el.groupIds.length - 1] : null);
const area = (el) => Math.abs(Number(el.width) || 0) * Math.abs(Number(el.height) || 0);

// The back of one element:
// { kind: "note", uid }     a block (the note behind a shape, or the block a shape is bound to): shown with its children
// { kind: "children", uid } a block card: the children of the block it shows
// { kind: "drawing", uid }  a nested drawing card (or shape linked to another drawing): that drawing's Notes back
// { kind: "refs", title }   a page card: the page's linked references, read only
// { kind: "none" }          a card that has no back (today, query)
// { kind: "blocked" }       a shape whose link points at a page or an address: a note would replace it
// { kind: "region" }        a shape whose link points at a Plexus block (a region): not a back, never flipped
// null                      nothing yet
// opts.pull(uid) -> { string } | null reads a linked block, to tell a region or nested drawing from a note. Without it every block link is a note.
const isInternalString = (string) => typeof string === "string" && string.trimStart().startsWith("{{[[plexus-");
export const isRegionBlock = (block) => isInternalString(block?.string);
export function isRegionLink(uid, pull) {
  if (typeof pull !== "function") return false;
  try { return isInternalString(pull(uid)?.string); } catch { return false; }
}
export function isDrawingLink(uid, pull) {
  if (typeof pull !== "function") return false;
  try { return isDrawingString(pull(uid)?.string); } catch { return false; }
}

// A link as backOf reads it: classifyLink, plus Roam's alias form `[label](((uid)))`, which is a block link with a label.
const ALIAS_BLOCK_RE = /^\[[^\]]*\]\(\(\(([A-Za-z0-9_-]{9,10})\)\)\)$/;
export function backLink(link) {
  const got = classifyLink(link);
  if (got?.kind !== "other") return got;
  const m = ALIAS_BLOCK_RE.exec(String(link).trim());
  return m ? { kind: "block", uid: m[1], ref: `((${m[1]}))` } : got;
}

export function backOf(elements, el, { pull = null } = {}) {
  if (!el) return null;
  const embed = typeof el.customData?.plexus?.embed === "string" ? parseEmbedRef(el.customData.plexus.embed) : null;
  if (embed) {
    if (embed.kind === "block") return isDrawingLink(embed.uid, pull) ? { kind: "drawing", uid: embed.uid } : { kind: "children", uid: embed.uid };
    if (embed.kind === "page") return { kind: "refs", title: embed.title };
    return { kind: "none" };
  }
  const own = backLink(el.link);
  if (own?.kind === "block") {
    if (isRegionLink(own.uid, pull)) return { kind: "region" };
    return isDrawingLink(own.uid, pull) ? { kind: "drawing", uid: own.uid } : { kind: "note", uid: own.uid };
  }
  const bind = readBind(el);
  if (bind) return { kind: "note", uid: bind.uid };
  if (own) return { kind: "blocked" };
  if (el.type === "text") return null;
  const text = (Array.isArray(elements) ? elements : []).find((t) => t && !t.isDeleted && t.type === "text" && t.containerId === el.id);
  const inner = text ? backLink(text.link) : null;
  if (inner?.kind === "block") {
    if (isRegionLink(inner.uid, pull)) return { kind: "region" };
    return isDrawingLink(inner.uid, pull) ? { kind: "drawing", uid: inner.uid } : { kind: "note", uid: inner.uid };
  }
  return null;
}

// The things a flip acts on, from the selected ids: bound text counts as its container, a group counts once through
// its main shape (the member that already has a back, else the largest). Selection order is kept.
export function flipUnits(elements, selectedIds, { pull = null } = {}) {
  const all = Array.isArray(elements) ? elements : [];
  const live = liveElements(all);
  const byId = new Map(live.map((el) => [el.id, el]));
  const units = [];
  const seen = new Set();
  for (const id of selectedIds ?? []) {
    let el = byId.get(id);
    if (!el) continue;
    if (el.type === "text" && el.containerId) el = containerOf(live, el) ?? null;
    if (!el || !canCarry(el)) continue;
    const group = outerGroup(el);
    let main = el;
    if (group) {
      const members = live.filter((m) => m.groupIds?.includes(group) && canCarry(m) && !(m.type === "text" && m.containerId));
      main = members.find((m) => {
        const back = backOf(all, m, { pull });
        return back && back.kind !== "blocked" && back.kind !== "region";
      }) ?? members.reduce((best, m) => (area(m) > area(best) ? m : best), members[0] ?? el);
    }
    const key = group ? `g:${group}` : main.id;
    if (seen.has(key)) continue;
    seen.add(key);
    units.push({ id: main.id, el: main, group, back: backOf(all, main, { pull }) });
  }
  return units;
}

// Size of a back in screen px: as wide as the shape (never narrower than a readable column, never wider than the
// canvas), at least as tall, growing to twice the shape or BACK_SCREEN_CAP, whichever is smaller, then scrolling.
// headerHeight (screen px above the outline, when known) keeps room for the outline: at least 120 px of it, and the cap
// is never lower than the header plus 200 px, so a small shape still shows some text.
export const BACK_CONTENT_MIN = 120;
export const BACK_CONTENT_ROOM = 200;
export function backBox(el, zoom, containerWidth = Infinity, headerHeight = null) {
  const z = Number(zoom) > 0 ? Number(zoom) : 1;
  const w = Math.abs(Number(el?.width) || 0) * z;
  const h = Math.abs(Number(el?.height) || 0) * z;
  const width = Math.min(Math.max(w, BACK_MIN_WIDTH), containerWidth > 0 ? containerWidth : Infinity);
  const head = Number(headerHeight);
  if (Number.isFinite(head) && head > 0) {
    const minHeight = Math.max(h, head + BACK_CONTENT_MIN);
    const maxHeight = Math.max(minHeight, Math.min(BACK_SCREEN_CAP, Math.max(2 * h, head + BACK_CONTENT_ROOM)));
    return { width, minHeight, maxHeight };
  }
  const minHeight = h;
  const maxHeight = Math.max(minHeight, Math.min(2 * h, BACK_SCREEN_CAP));
  return { width, minHeight, maxHeight };
}

// Elements whose back is a block, for the dog-ear: [{ id, uid, kind }]. Page cards have no cheap check and get none,
// unless `pages` is set (the card attribute chip reads their page): then they come with { kind: "refs", title }.
export function badgeCandidates(elements, { pages = false, pull = null } = {}) {
  const all = Array.isArray(elements) ? elements : [];
  const out = [];
  for (const el of all) {
    if (!el || el.isDeleted || !canCarry(el) || (el.type === "text" && el.containerId)) continue;
    const back = backOf(all, el, { pull });
    if (back && (back.kind === "note" || back.kind === "children" || back.kind === "drawing")) out.push({ id: el.id, uid: back.uid, kind: back.kind });
    else if (pages && back?.kind === "refs") out.push({ id: el.id, title: back.title, kind: "refs" });
  }
  return out;
}

const blockKids = (node, pull) => {
  if (Array.isArray(node?.children)) return node.children;
  if (typeof pull === "function" && node?.uid) {
    try { return pull(node.uid)?.children ?? []; } catch { return []; }
  }
  return [];
};

const filled = (node, pull) => String(node?.string ?? "").trim() !== "" || blockKids(node, pull).length > 0;
// Blocks never shown on a nested drawing's back: Plexus containers and drawing blocks (a drawing never renders inside a back).
const hiddenOnBack = (string) => isInternalString(string) || isDrawingString(string);

// The content on a nested drawing's back: its Notes children ("notes" mode), or its non-internal children with the Notes
// block opened up into its children ("all"). Never Name::, roam/meta::, Plexus containers or drawing blocks.
// Returns { notesUid, blocks, has }: has is true when one of the blocks has text or children.
export function drawingBackContent(block, pull = null, mode = "notes") {
  if (!block) return { notesUid: null, blocks: [], has: false };
  const kids = blockKids(block, pull);
  const notes = notesBlockOf(kids);
  const notesKids = notes ? blockKids(notes, pull).filter((k) => k && !hiddenOnBack(k.string)) : [];
  let blocks = notesKids;
  if (mode === "all") {
    blocks = [];
    for (const child of backBlocks(kids, "all")) {
      if (isDrawingString(child.string)) continue;
      if (notes && child.uid === notes.uid) blocks.push(...notesKids);
      else blocks.push(child);
    }
  }
  return { notesUid: notes?.uid ?? null, blocks, has: blocks.some((b) => filled(b, pull)) };
}

// The blocks the Notes face renders live for a nested drawing: the Notes block ("notes"), or every non-internal child
// that is not a drawing ("all"), an empty Notes block left out. [] means nothing to show yet ("Click to write").
export function drawingFaceUids(block, pull = null, mode = "notes") {
  if (!block) return [];
  const kids = blockKids(block, pull);
  const notes = notesBlockOf(kids);
  const notesHas = notes ? blockKids(notes, pull).length > 0 : false;
  if (mode !== "all") return notes && notesHas ? [notes.uid] : [];
  return backBlocks(kids, "all")
    .filter((c) => !isDrawingString(c.string) && (c.uid !== notes?.uid || notesHas))
    .map((c) => c.uid)
    .slice(0, FLIP_CHILD_CAP);
}

// True when a pulled block has something on its back: its own text (a note), children (a card), or Notes text (a drawing).
export function hasBackContent(block, kind, pull = null, mode = "notes") {
  if (!block) return false;
  if (kind === "drawing") return drawingBackContent(block, pull, mode).has;
  const kids = Array.isArray(block.children) ? block.children.length : 0;
  if (kind === "children") return kids > 0;
  return String(block.string ?? "").trim() !== "" || kids > 0;
}

export const PEEK_DELAY_MS = 350;
export const PEEK_LINES = 8;
export const PEEK_LINE_CHARS = 140;
export const FLIP_ALL_CAP = 12;
export const USES_SHOWN = 2;

// The faces of a back, front to rear. A block back has its own text and then the blocks that reference it; a page card
// has its references only. `count` is filled in by the layer for the references face.
export function facesOf(back) {
  if (!back) return [];
  if (back.kind === "note" || back.kind === "drawing") return [{ key: "notes", label: "Notes" }, { key: "refs", label: "References" }];
  if (back.kind === "children") return [{ key: "children", label: "Children" }, { key: "refs", label: "References" }];
  if (back.kind === "refs") return [{ key: "refs", label: "References" }];
  return [];
}

// The face after `index`, or -1 when the last face turns back to the front.
export function nextFace(faces, index) {
  const n = Array.isArray(faces) ? faces.length : 0;
  return index + 1 < n ? index + 1 : -1;
}

export const faceLabel = (face, count) => (face.key === "refs" && count > 0 ? `${face.label} ${count}` : face.label);

// Scene box that holds the shape and its back. `screen` is the back's box in viewport px ({ left, top, width, height }),
// `toScene` turns a viewport point into a scene point (current zoom and scroll).
export function zoomBackBox(el, screen, toScene) {
  if (!el || !screen || typeof toScene !== "function") return null;
  const a = toScene({ x: screen.left, y: screen.top });
  const b = toScene({ x: screen.left + screen.width, y: screen.top + screen.height });
  const x0 = Math.min(el.x, el.x + el.width, a.x, b.x);
  const y0 = Math.min(el.y, el.y + el.height, a.y, b.y);
  const x1 = Math.max(el.x, el.x + el.width, a.x, b.x);
  const y1 = Math.max(el.y, el.y + el.height, a.y, b.y);
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  return { minX: x0, minY: y0, maxX: x1, maxY: y1 };
}

export const ZOOM_BACK_MARGIN = 24;
export const ZOOM_BACK_MAX = 2;

// The view for "Zoom to back": the scene box `bounds` ({ minX, minY, maxX, maxY }, the shape and its open back) inside the
// canvas with `margin` px around it. A box that already fits at the current zoom is only centred; otherwise the zoom is
// the one that fits, never more than `maxZoom`. state: { zoom: { value }, width, height }.
// Returns { zoom, scrollX, scrollY, centreOnly, factor } (factor: the share of the canvas the box may fill, per axis, for
// scrollToContent) or null.
export function zoomBackView(bounds, state, { margin = ZOOM_BACK_MARGIN, maxZoom = ZOOM_BACK_MAX } = {}) {
  const w = Number(state?.width);
  const h = Number(state?.height);
  if (!bounds || ![bounds.minX, bounds.minY, bounds.maxX, bounds.maxY, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) return null;
  const cur = Number(state?.zoom?.value) > 0 ? Number(state.zoom.value) : 1;
  const bw = Math.max(0, bounds.maxX - bounds.minX);
  const bh = Math.max(0, bounds.maxY - bounds.minY);
  const availW = Math.max(1, w - 2 * margin);
  const availH = Math.max(1, h - 2 * margin);
  const centreOnly = bw * cur <= availW && bh * cur <= availH;
  const fit = Math.min(bw > 0 ? availW / bw : Infinity, bh > 0 ? availH / bh : Infinity);
  const zoom = centreOnly ? cur : Math.max(0.1, Math.min(fit, maxZoom));
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return { zoom, scrollX: w / 2 / zoom - cx, scrollY: h / 2 / zoom - cy, centreOnly, factor: Math.min(availW / w, availH / h) };
}

// Where else the back block is a front: other drawings (or other shapes of this one), never the Notes rows. One name
// per drawing, the first `shown` of them, and how many more there are.
export function alsoOn(rows, { drawingUid = null, elementId = null, shown = USES_SHOWN } = {}) {
  const seen = new Set();
  const list = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.role === "notes" || !row.drawingUid || !row.elementId) continue;
    if (row.drawingUid === drawingUid && row.elementId === elementId) continue;
    if (seen.has(row.drawingUid)) continue;
    seen.add(row.drawingUid);
    list.push({ drawingUid: row.drawingUid, drawingName: String(row.drawingName || "Untitled"), elementId: row.elementId });
  }
  return { rows: list.slice(0, shown), more: Math.max(0, list.length - shown) };
}

const plainLine = (text, resolve) => {
  let s = String(text ?? "");
  s = s.replace(/\(\(([A-Za-z0-9_-]{9})\)\)/g, (_m, uid) => {
    let got = "";
    try { got = String(resolve?.(uid) ?? ""); } catch { got = ""; }
    return got.replace(/\(\([A-Za-z0-9_-]{9}\)\)/g, "");
  });
  s = s.replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\s+/g, " ").trim();
  return s.length > PEEK_LINE_CHARS ? `${s.slice(0, PEEK_LINE_CHARS - 1)}…` : s;
};

// Plain lines for the peek: the block's own text (a note) and its first-level children, `((ref))` resolved to the text
// it points at, `[[page]]` shown as page. A block card's own text is its front, so only its children show; a nested
// drawing shows its Notes children (never Name:: or Plexus internal containers).
export function peekLines(block, kind, resolve, cap = PEEK_LINES, { pull = null, mode = "notes" } = {}) {
  if (!block) return [];
  if (kind === "drawing") {
    const { blocks } = drawingBackContent(block, pull, mode);
    return blocks.map((b) => plainLine(b?.string, resolve)).filter(Boolean).slice(0, cap);
  }
  const out = [];
  if (kind !== "children") out.push(plainLine(block.string, resolve));
  for (const child of Array.isArray(block.children) ? block.children : []) out.push(plainLine(child?.string, resolve));
  return out.filter(Boolean).slice(0, cap);
}

// Flip all: the fronts with a block back, nearest the view centre first, at most `cap`. `units` come from flipUnits.
export function nearestFirst(units, centre, cap = FLIP_ALL_CAP) {
  const dist = (u) => Math.hypot(u.el.x + u.el.width / 2 - centre.x, u.el.y + u.el.height / 2 - centre.y);
  const sorted = units.map((u, i) => ({ u, i, d: dist(u) })).sort((a, b) => a.d - b.d || a.i - b.i).map((x) => x.u);
  return { picked: sorted.slice(0, cap), total: sorted.length };
}
