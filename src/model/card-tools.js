// Pure helpers for the cards pack: notes behind shapes, text to block, selection to a new drawing.
import { bump } from "./elements.js";
import { embedLabel, makeEmbedAnchor, parseEmbedRef } from "./embeds.js";
import { referenceOf } from "./link-tools.js";
import { dropElement, turnIntoEmbed } from "./turninto.js";

export const NOTES_TITLE = "Notes";
export const LIST_CAP = 200;
export const TEXT_CAP = 100;
export const BACK_TEMPLATE_CAP = 20;
const TITLE_MAX = 200;
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

const live = (elements) => (Array.isArray(elements) ? elements.filter((el) => el && !el.isDeleted) : []);

// The block a shape stands for: its link, or the block its card shows. Null when it points anywhere else.
export function noteUidOf(elements, el) {
  const ref = referenceOf(elements, el);
  return ref?.kind === "block" ? ref.uid : null;
}

// First shape in the list that points at a block: { el, uid } or null.
export function firstNote(elements, shapes) {
  for (const el of shapes ?? []) {
    const uid = noteUidOf(elements, el);
    if (uid) return { el, uid };
  }
  return null;
}

// A block card: the dashed anchor Plexus draws for an embedded block.
export function isBlockCard(el) {
  if (!el || el.isDeleted || el.type !== "rectangle") return false;
  return parseEmbedRef(String(el.customData?.plexus?.embed ?? ""))?.kind === "block";
}

// The `Notes` block among the children of a drawing block: { uid, string } or null.
export function notesBlockOf(children) {
  const list = Array.isArray(children) ? children : [];
  return list.find((c) => String(c?.string ?? "").trim() === NOTES_TITLE) ?? null;
}

export function noteLabel(string) {
  return embedLabel(String(string ?? "").split("\n")[0], 60) || "(empty note)";
}

// Rows for the picker: the notes, in order, at most LIST_CAP.
export function noteRows(children, cap = LIST_CAP) {
  const out = [];
  for (const c of Array.isArray(children) ? children : []) {
    if (!c || typeof c.uid !== "string" || !c.uid) continue;
    out.push({ id: c.uid, label: noteLabel(c.string) });
    if (out.length >= cap) break;
  }
  return out;
}

// One line, no brackets or macro characters, at most TITLE_MAX. Empty when nothing usable is left.
export function cleanTitle(text) {
  return String(text ?? "").split("\n")[0].replace(/[[\]{}#`]/g, "").replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).trim();
}

// A block string that cannot open a macro by accident.
export function safeBlockString(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").trim().replace(/\{\{/g, "{ {");
}

export const BACK_TEMPLATE_MAX_DEPTH = 4;

// A drawing or Plexus macro written into a card back would render a canvas inside the card that shows it. Only those
// macros are taken out; Roam's own {{[[TODO]]}}, {{[[query]]: ...}}, [[Page]], Attr::, #tag and ((uid)) stay as typed.
const DRAWING_MACRO = /\{\{\s*(?:\[\[\s*)?(?:excalidraw|plexus[\w/-]*)\b[^{}]*\}\}/gi;
const DRAWING_MACRO_OPEN = /\{\{(?=\s*(?:\[\[\s*)?(?:excalidraw|plexus[\w/-]*)\b)/gi;
export function safeTemplateLine(text) {
  return String(text ?? "").replace(DRAWING_MACRO, "").replace(DRAWING_MACRO_OPEN, "{ {").trim();
}

// Parses a multiline card-back template into [{ text, depth }]. Two spaces or one tab indent; a literal "\n" starts a
// new line and a literal "\t" at the start of a line indents, so the one-line Depot input can hold an outline. A line is
// at most one level deeper than the line above it, and at most BACK_TEMPLATE_MAX_DEPTH.
export function parseBackTemplate(raw, cap = BACK_TEMPLATE_CAP) {
  const src = String(raw ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\\n/g, "\n");
  if (!src.trim()) return [];
  const max = Number.isFinite(Number(cap)) && Number(cap) > 0 ? Math.floor(Number(cap)) : BACK_TEMPLATE_CAP;
  const out = [];
  // Indent widths of the lines on the path to the current line. A deeper indent nests one level under the line above;
  // the same indent is a sibling; a shallower one closes levels until it fits. One stray space is not an indent.
  const levels = [];
  for (const rawLine of src.split("\n")) {
    const line = rawLine.replace(/^(?:[\t ]|\\t)+/, (lead) => lead.replace(/\\t/g, "\t"));
    const indent = line.match(/^[\t ]*/)?.[0] ?? "";
    const text = safeTemplateLine(line.slice(indent.length));
    if (!text) continue;
    let width = 0;
    for (const ch of indent) width += ch === "\t" ? 2 : 1;
    width = Math.floor(width / 2);
    while (levels.length && levels[levels.length - 1] > width) levels.pop();
    if (!levels.length || width > levels[levels.length - 1]) levels.push(width);
    out.push({ text, depth: Math.min(BACK_TEMPLATE_MAX_DEPTH, levels.length - 1) });
    if (out.length >= max) break;
  }
  return out;
}

// Rows handed in as an array keep their text but get the same depth rules as parsed ones.
function normalizeRows(rows, cap) {
  const out = [];
  let prev = -1;
  for (const row of rows) {
    const text = typeof row?.text === "string" ? row.text.trim() : "";
    if (!text) continue;
    const d = Number(row.depth);
    const depth = Math.max(0, Math.min(BACK_TEMPLATE_MAX_DEPTH, Number.isFinite(d) ? Math.floor(d) : 0, prev + 1));
    out.push({ text, depth });
    prev = depth;
    if (out.length >= cap) break;
  }
  return out;
}

// Writes template rows under `parentUid` with the injected `createBlock({ parentUid, order, string })`, one at a time
// so the order holds. A row whose write fails or returns no uid is skipped together with the rows nested under it, so
// they never land under the wrong parent. Returns the uids made, in order. Never throws.
export async function writeBackTemplate(createBlock, parentUid, raw, cap = BACK_TEMPLATE_CAP) {
  if (typeof createBlock !== "function" || !parentUid) return [];
  const max = Number.isFinite(Number(cap)) && Number(cap) > 0 ? Math.floor(Number(cap)) : BACK_TEMPLATE_CAP;
  const rows = Array.isArray(raw) ? normalizeRows(raw, max) : parseBackTemplate(raw, max);
  const stack = [{ depth: -1, uid: parentUid }];
  const uids = [];
  let skipBelow = null;
  for (const row of rows) {
    if (skipBelow != null) {
      if (row.depth > skipBelow) continue;
      skipBelow = null;
    }
    while (stack.length > 1 && stack[stack.length - 1].depth >= row.depth) stack.pop();
    const target = stack[stack.length - 1].uid;
    let uid = null;
    try { uid = await createBlock({ parentUid: target, order: "last", string: row.text }); } catch (error) {
      console.warn("[plexus] card back template line failed", error);
      uid = null;
    }
    if (typeof uid !== "string" || !uid) { skipBelow = row.depth; continue; }
    uids.push(uid);
    stack.push({ depth: row.depth, uid });
  }
  return uids;
}

// What to write for one text element: one block string and, when `split` is set and there are several lines,
// the first line as the block and every other non-empty line as a child block.
export function blockPlan(text, split) {
  const raw = String(text ?? "").replace(/\r\n/g, "\n");
  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!split || lines.length < 2) return { string: safeBlockString(raw), children: [] };
  return { string: safeBlockString(lines[0]), children: lines.slice(1).map(safeBlockString) };
}

// Unbound, unlocked text elements of a selection, in scene order.
export function freeTexts(selection) {
  return live(selection).filter((el) => el.type === "text" && !el.containerId && !el.locked);
}

// Replace each job's text element with a block card. jobs: [{ id, ref, label }]. Returns the new scene and the card ids.
export function textsToCards(elements, jobs) {
  let list = Array.isArray(elements) ? elements : [];
  const cards = [];
  for (const job of jobs ?? []) {
    const next = turnIntoEmbed(list, job.id, { ref: job.ref, label: job.label });
    if (!next) continue;
    list = next;
    cards.push(next[next.length - 2].id);
  }
  return { next: list, cards };
}

// Point a block card at a page instead. Returns the changed rectangle, or null.
export function cardToPage(el, title) {
  if (!isBlockCard(el) || !title) return null;
  const ref = `[[${title}]]`;
  const plexus = el.customData?.plexus && typeof el.customData.plexus === "object" ? el.customData.plexus : {};
  return bump(el, { link: ref, customData: { ...(el.customData || {}), plexus: { ...plexus, embed: ref } } });
}

export function boundsOf(elements) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const el of elements ?? []) {
    const x = num(el?.x);
    const y = num(el?.y);
    x1 = Math.min(x1, x, x + num(el?.width));
    y1 = Math.min(y1, y, y + num(el?.height));
    x2 = Math.max(x2, x, x + num(el?.width));
    y2 = Math.max(y2, y, y + num(el?.height));
  }
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 };
}

// The selection plus the bound text of its shapes and every arrow whose two ends both sit in the selection.
export function withInnerArrows(elements, selection) {
  const all = live(elements);
  const ids = new Set(live(selection).map((el) => el.id));
  for (const el of all) {
    if (el.type !== "arrow" || ids.has(el.id)) continue;
    const a = el.startBinding?.elementId;
    const b = el.endBinding?.elementId;
    if (a && b && ids.has(a) && ids.has(b)) ids.add(el.id);
  }
  for (const el of all) if (el.type === "text" && el.containerId && ids.has(el.containerId)) ids.add(el.id);
  return all.filter((el) => ids.has(el.id));
}

// Copies of `picked` with fresh ids, moved by dx, dy. Links between the copies are remapped; links to anything outside
// the set (bindings, container, frame) are cut. The inputs are not changed.
export function cloneSelection(picked, { newId, dx = 0, dy = 0, now = Date.now() } = {}) {
  const src = live(picked);
  const make = typeof newId === "function" ? newId : () => `plx${Math.random().toString(36).slice(2, 12)}`;
  const idMap = new Map(src.map((el) => [el.id, String(make())]));
  const groupMap = new Map();
  const group = (g) => {
    if (!groupMap.has(g)) groupMap.set(g, `${String(make())}g`);
    return groupMap.get(g);
  };
  const bind = (b) => (b && idMap.has(b.elementId) ? { ...b, elementId: idMap.get(b.elementId) } : null);
  const elements = src.map((el) => {
    const copy = structuredClone(el);
    copy.id = idMap.get(el.id);
    copy.x = num(el.x) + dx;
    copy.y = num(el.y) + dy;
    copy.groupIds = (el.groupIds ?? []).map(group);
    copy.frameId = el.frameId && idMap.has(el.frameId) ? idMap.get(el.frameId) : null;
    if ("containerId" in copy) copy.containerId = el.containerId && idMap.has(el.containerId) ? idMap.get(el.containerId) : null;
    if (Array.isArray(el.boundElements)) {
      const kept = el.boundElements.filter((b) => idMap.has(b.id)).map((b) => ({ ...b, id: idMap.get(b.id) }));
      copy.boundElements = kept.length ? kept : null;
    }
    if (el.type === "arrow" || el.type === "line") {
      copy.startBinding = bind(el.startBinding);
      copy.endBinding = bind(el.endBinding);
    }
    copy.index = null;
    copy.version = 1;
    copy.versionNonce = Math.floor(Math.random() * 2147483647);
    copy.updated = now;
    copy.isDeleted = false;
    return copy;
  });
  return { elements, idMap };
}

// The image files the picked elements use, as a list ready for addFiles. Missing files are skipped.
export function filesFor(picked, files) {
  const map = files && typeof files === "object" ? files : {};
  const seen = new Set();
  const out = [];
  for (const el of live(picked)) {
    const id = el.type === "image" ? el.fileId : null;
    if (!id || seen.has(id) || !map[id]) continue;
    seen.add(id);
    out.push({ ...map[id], id });
  }
  return out;
}

// Delete the picked elements from a scene. Arrows from outside that pointed at them are unbound.
export function removeSelection(elements, picked) {
  let list = Array.isArray(elements) ? elements : [];
  for (const el of live(picked)) {
    const next = dropElement(list, el.id);
    if (next) list = next;
  }
  return list;
}

// A link card to a drawing block, in the top-left corner of the area the selection covered.
export function drawingCard(uid, label, area, { width = 200, height = 80 } = {}) {
  const x = num(area?.x);
  const y = num(area?.y);
  return makeEmbedAnchor({ ref: `((${uid}))`, label: label || "Drawing", x, y, width, height });
}

// ---- replace a selection with a live nested drawing ---------------------------------------------------------------------

export const NEST_MIN = 40;

// The elements that can move into a nested drawing: the selection without locked and deleted ones, plus inner arrows and
// bound text. Locked shapes stay where they are.
export function nestable(elements, selection) {
  const free = live(selection).filter((el) => !el.locked);
  return withInnerArrows(elements, free).filter((el) => !el.locked);
}

// Images the nested drawing could not show again: no uploaded copy (no firebase url) to reload them from.
export function imagesWithoutUpload(picked) {
  return live(picked).filter((el) => el.type === "image" && !el.customData?.firebaseUrl);
}

// The card that stands for the nested drawing: a block-embed card the size of the area the shapes covered, so the child
// shows live where they were. Returns [rect, text].
export function nestCard(uid, label, area, { minSize = NEST_MIN } = {}) {
  const width = Math.max(minSize, num(area?.width, minSize));
  const height = Math.max(minSize, num(area?.height, minSize));
  return makeEmbedAnchor({ ref: `((${uid}))`, label: label || "Drawing", x: num(area?.x), y: num(area?.y), width, height });
}

// The scene after the shapes are replaced by the card: the picked elements go (bound text with them), arrows from outside
// that were tied to a picked shape are tied to the card instead (start and end), and the card is added on top.
// Returns { next, rebound } and never changes its inputs.
export function replaceWithNested(elements, pickedIds, card) {
  const list = Array.isArray(elements) ? elements : [];
  const ids = new Set(pickedIds);
  const rect = card?.[0];
  if (!rect) return { next: list, rebound: 0 };
  const shapeIds = new Set(list.filter((el) => el && ids.has(el.id) && !el.isDeleted && el.type !== "text" && el.type !== "arrow" && el.type !== "line").map((el) => el.id));
  let rebound = 0;
  const tied = [];
  const retarget = (binding, arrowId) => {
    if (!binding || !shapeIds.has(binding.elementId)) return binding && ids.has(binding.elementId) ? null : binding;
    rebound += 1;
    tied.push({ id: arrowId, type: "arrow" });
    return { ...binding, elementId: rect.id };
  };
  const next = list.map((el) => {
    if (!el) return el;
    if (ids.has(el.id) && !el.isDeleted) return bump(el, { isDeleted: true, boundElements: null });
    if (el.type === "arrow" && !el.isDeleted && (ids.has(el.startBinding?.elementId) || ids.has(el.endBinding?.elementId))) {
      const patch = {};
      if (ids.has(el.startBinding?.elementId)) patch.startBinding = retarget(el.startBinding, el.id);
      if (ids.has(el.endBinding?.elementId)) patch.endBinding = retarget(el.endBinding, el.id);
      return bump(el, patch);
    }
    if (Array.isArray(el.boundElements) && el.boundElements.some((b) => ids.has(b.id))) {
      return bump(el, { boundElements: el.boundElements.filter((b) => !ids.has(b.id)) });
    }
    return el;
  });
  const placed = { ...rect, boundElements: [...(rect.boundElements ?? []), ...tied] };
  return { next: [...next, placed, ...card.slice(1)], rebound };
}

// May the new drawing be deleted now? Only while nothing points at it: no live card or link on a canvas that names it
// (elements is the parent's current scene) and no block reference in the graph (refCount is the number of blocks that
// reference it). Returns { ok } or { ok: false, reason }.
export function nestedDeletable(uid, elements, refCount) {
  if (!uid) return { ok: false, reason: "No drawing" };
  const needle = `((${uid}))`;
  for (const el of live(elements)) {
    const plexus = el.customData?.plexus;
    if (plexus && (plexus.embed === needle || plexus.transclude === uid || plexus.comment === uid)) return { ok: false, reason: "A card still shows it" };
    if (el.link === needle) return { ok: false, reason: "A shape still links to it" };
  }
  if (Number(refCount) > 0) return { ok: false, reason: "Another block refers to it" };
  return { ok: true };
}
