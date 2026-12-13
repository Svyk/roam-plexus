// Pure model for study mode and "Backs to outline": which cards have text on the back, the order a study run visits
// them, what the bar says, which keys it answers, arrow-guided outline traversal (Writing Machine), and the markdown
// the outline command writes. No DOM, no Roam.
import { cardOrder, frontLabel } from "./card-order.js";
import { boundTextOf, containerOf } from "./elements.js";
import { FLIP_CHILD_CAP, backOf, hasBackContent } from "./flip-card.js";
import { notesBlockOf } from "./card-tools.js";
import { backBlocks } from "./flip-draw.js";
import { canCarry } from "./link-tools.js";
import { isDrawingString } from "./nesting.js";
import { liveElements } from "./scene.js";

export const NO_CARDS = "No cards with backs yet";
export const STUDY_BAR_BASE = 16;
export const STUDY_BAR_GAP = 12;

// Distance from the canvas bottom to the study bar's bottom edge. The bar is centred on the canvas, so it stands 12 px
// above the highest top edge of the bottom controls (toolbar, minimap, Excalidraw footer) it would overlap sideways.
// container: the canvas rect; barWidth in px; obstacles: rects { left, top, right, bottom }. Only the lower half counts.
export function studyBarBottom(container, barWidth, obstacles, { base = STUDY_BAR_BASE, gap = STUDY_BAR_GAP } = {}) {
  const c = container ?? {};
  const mid = (Number(c.left) + Number(c.right)) / 2;
  const half = (Number(barWidth) || 0) / 2;
  const lowest = (Number(c.top) + Number(c.bottom)) / 2;
  let bottom = base;
  for (const o of Array.isArray(obstacles) ? obstacles : []) {
    if (![o?.left, o?.right, o?.top, o?.bottom].every(Number.isFinite) || !(o.right > o.left) || !(o.bottom > o.top)) continue;
    if (o.right <= mid - half || o.left >= mid + half) continue;
    if (o.top < lowest || o.top >= c.bottom) continue;
    bottom = Math.max(bottom, c.bottom - o.top + gap);
  }
  return bottom;
}
export const OUTLINE_CHUNK = 50;

const blockBack = (kind) => kind === "note" || kind === "children" || kind === "drawing";
const modeOf = (mode) => (mode === "all" ? "all" : "notes");
const safeRead = (readBlock, uid) => {
  if (typeof readBlock !== "function" || !uid) return null;
  try { return readBlock(uid) ?? null; } catch { return null; }
};

// Cards a study run steps through: the fronts whose back is a block with text, in cardOrder order.
// readBlock(uid) -> { string, children } | null. mode: the "Drawing back shows" setting ("notes" | "all"), so a nested
// drawing joins the deck exactly when Flip would show something on its back.
export function studyDeck(elements, readBlock, { mode = "notes" } = {}) {
  return cardOrder(elements, { pull: readBlock }).filter((card) => {
    if (!blockBack(card.back?.kind)) return false;
    return hasBackContent(safeRead(readBlock, card.back.uid), card.back.kind, readBlock, modeOf(mode));
  });
}

// A copy in random order (Fisher-Yates). rnd returns [0, 1).
export function shuffled(list, rnd = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(rnd() * (i + 1)));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function barText(index, total) {
  return `${index + 1} of ${total} · Space flip · → next · ← previous · Esc stop`;
}

// What a key does while the bar is open: "flip" | "next" | "prev" | "stop" | null. Nothing while focus is in a text
// editor (a back is an editable block, typing there must not step cards) or when a modifier is held.
export function studyKey(event, { typing = false } = {}) {
  if (typing || !event || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  if (event.key === " " || event.code === "Space") return "flip";
  if (event.key === "ArrowRight") return "next";
  if (event.key === "ArrowLeft") return "prev";
  if (event.key === "Escape") return "stop";
  return null;
}

// True when the element takes typed text: an input, a textarea, or something editable.
export function isTextTarget(el) {
  if (!el) return false;
  const tag = String(el.tagName ?? "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (el.isContentEditable === true) return true;
  try { return !!el.closest?.("textarea, input, [contenteditable='true'], [contenteditable='']"); } catch { return false; }
}

const heading = (label) => `**${String(label ?? "").replace(/\*\*/g, "").replace(/\s+/g, " ").trim() || "Card"}**`;

// The cards the outline writes, in order. Page cards always count (their back is a link); a block or drawing back
// counts when it has text, or always when onlyText is off.
export function outlineEntries(elements, readBlock, { onlyText = true, mode = "notes" } = {}) {
  return cardOrder(elements, { withRefs: true, pull: readBlock }).filter((card) => {
    const back = card.back;
    if (back?.kind === "refs") return true;
    if (!blockBack(back?.kind)) return false;
    if (!onlyText) return true;
    return hasBackContent(safeRead(readBlock, back.uid), back.kind, readBlock, modeOf(mode));
  });
}

// The blocks a nested drawing's back is made of, to embed in the outline: its Notes block ("notes"), or every child
// that is not a Plexus internal (Name::, roam/meta::, containers) and not another drawing ("all"). Never the drawing
// itself: embedding it would put a live canvas in the article.
export function drawingBackUids(drawingUid, readBlock, mode = "notes") {
  const kids = safeRead(readBlock, drawingUid)?.children;
  const list = Array.isArray(kids) ? [...kids].sort((a, b) => (a?.order ?? 0) - (b?.order ?? 0)) : [];
  if (modeOf(mode) === "all") {
    return backBlocks(list, "all").filter((c) => !isDrawingString(c.string)).slice(0, FLIP_CHILD_CAP).map((c) => c.uid);
  }
  const notes = notesBlockOf(list);
  return notes?.uid ? [notes.uid] : [];
}

function cardLines(card, depth, { readBlock = null, includeVisual = false, mode = "notes" } = {}) {
  const pad = "  ".repeat(depth);
  const sub = "  ".repeat(depth + 1);
  if (card.back?.kind === "children") return [`${pad}- {{[[embed]]: ((${card.back.uid}))}}`];
  if (card.back?.kind === "drawing") {
    // The visual front is a block ref to the drawing, once; the back is the Notes embed (or the shown children). A
    // drawing with neither keeps its heading alone rather than repeating the visual ref.
    const out = [`${pad}- ${heading(card.label)}`];
    if (includeVisual) out.push(`${sub}- ((${card.back.uid}))`);
    for (const uid of drawingBackUids(card.back.uid, readBlock, mode)) out.push(`${sub}- {{[[embed]]: ((${uid}))}}`);
    return out;
  }
  const child = card.back?.kind === "refs" ? `[[${card.back.title}]]` : `{{[[embed]]: ((${card.back.uid}))}}`;
  return [`${pad}- ${heading(card.label)}`, `${sub}- ${child}`];
}

// One markdown block per top-level entry: [{ markdown, count }]. The Notes embed (when given) leads, or one embed per
// block of notesUids when some of the Notes children are card backs. A block card is one embed of its block; any other
// card is its label in bold with the embedded back, or its page link, as the child.
export function outlineChunks({ notesUid = null, notesUids = null, entries = [], readBlock = null, includeVisual = false, mode = "notes" } = {}, size = OUTLINE_CHUNK) {
  const lines = [];
  if (Array.isArray(notesUids)) for (const uid of notesUids) lines.push([`- {{[[embed]]: ((${uid}))}}`]);
  else if (notesUid) lines.push([`- {{[[embed]]: ((${notesUid}))}}`]);
  for (const card of entries) lines.push(cardLines(card, 0, { readBlock, includeVisual, mode }));
  const out = [];
  for (let i = 0; i < lines.length; i += size) {
    const part = lines.slice(i, i + size);
    out.push({ markdown: part.flat().join("\n"), count: part.length });
  }
  return out;
}

// ---- Arrow-guided outline (Excalidraw Writing Machine) ----

const outerGroup = (el) => (el?.groupIds?.length ? el.groupIds[el.groupIds.length - 1] : null);
const area = (el) => Math.abs(Number(el?.width) || 0) * Math.abs(Number(el?.height) || 0);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function canonicalMap(elements, pull) {
  const all = Array.isArray(elements) ? elements : [];
  const live = liveElements(all);
  const byId = new Map(live.map((el) => [el.id, el]));
  const groupMain = new Map();
  const mainOf = (el) => {
    if (!el) return null;
    if (el.type === "text" && el.containerId) el = containerOf(live, el) ?? null;
    if (!el || !canCarry(el)) return null;
    const g = outerGroup(el);
    if (!g) return el;
    if (!groupMain.has(g)) {
      const members = live.filter((m) => m.groupIds?.includes(g) && canCarry(m) && !(m.type === "text" && m.containerId));
      const picked = members.find((m) => {
        const b = backOf(all, m, { pull });
        return b && b.kind !== "blocked" && b.kind !== "region";
      }) ?? members.reduce((best, m) => (area(m) > area(best) ? m : best), members[0] ?? el);
      groupMain.set(g, picked);
    }
    return groupMain.get(g);
  };
  const resolveId = (id) => mainOf(byId.get(id))?.id ?? null;
  return { all, live, byId, resolveId };
}

const flat = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

// The words written on a node itself (its text, its bound text, a frame's name), "" when it has none: an unlabelled
// shape in a flow passes its chain through without a heading.
const ownText = (all, el) => flat(el?.type === "text" ? el.text : el?.type === "frame" ? el.name : boundTextOf(all, el)?.text);

// Directed graph of the live arrows: startBinding -> endBinding, both ends resolved to the canonical node (bound text
// to its container, a group to its card or largest member). Unbound, half-bound, deleted and self-loop arrows add no
// edge; a second arrow between the same two nodes only lends its label when the first had none.
function buildArrowGraph(elements, pull) {
  const ctx = canonicalMap(elements, pull);
  const edges = new Map();
  for (const el of ctx.live) {
    if (el.type !== "arrow") continue;
    const from = ctx.resolveId(el.startBinding?.elementId);
    const to = ctx.resolveId(el.endBinding?.elementId);
    if (!from || !to || from === to) continue;
    const label = flat(boundTextOf(ctx.all, el)?.text);
    let list = edges.get(from);
    if (!list) { list = []; edges.set(from, list); }
    const existing = list.find((e) => e.to === to);
    if (existing) { if (!existing.label && label) existing.label = label; continue; }
    list.push({ to, label });
  }
  // Spatial branch ordering (top-to-bottom, left-to-right of target), so moving cards reorders sections cleanly.
  for (const list of edges.values()) {
    list.sort((a, b) => {
      const ea = ctx.byId.get(a.to);
      const eb = ctx.byId.get(b.to);
      return num(ea?.y) - num(eb?.y) || num(ea?.x) - num(eb?.x) || String(a.to).localeCompare(String(b.to));
    });
  }
  return { ...ctx, edges };
}

// True when at least one selected node starts a directed arrow to another node.
export function hasOutgoingFlow(elements, selectedIds, pull = null) {
  const ids = Array.isArray(selectedIds) ? selectedIds : [];
  if (!ids.length) return false;
  const g = buildArrowGraph(elements, pull);
  for (const id of ids) {
    const canon = g.resolveId(id);
    if (canon && (g.edges.get(canon)?.length ?? 0) > 0) return true;
  }
  return false;
}

// Nodes reachable from `from` along arrows (not counting `from` itself unless a cycle leads back to it).
function reachable(edges, from) {
  const seen = new Set();
  const stack = [...(edges.get(from) ?? []).map((e) => e.to)];
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of edges.get(id) ?? []) if (!seen.has(e.to)) stack.push(e.to);
  }
  return seen;
}

// The selected nodes the walk starts from, in order: first every selected node no other selected node leads to (the
// entry points of the selection, top to bottom), then, for a selection that is a pure cycle, the topmost node of what
// is still unvisited. Marquee-selecting a whole A -> B -> C flow starts at A wherever B sits on the canvas.
function startOrder(g, startIds) {
  const picked = [];
  const seen = new Set();
  for (const id of startIds ?? []) {
    const c = g.resolveId(id);
    if (c && !seen.has(c)) { seen.add(c); picked.push(c); }
  }
  const byPlace = (a, b) => {
    const ea = g.byId.get(a);
    const eb = g.byId.get(b);
    return num(ea?.y) - num(eb?.y) || num(ea?.x) - num(eb?.x) || String(a).localeCompare(String(b));
  };
  picked.sort(byPlace);
  const reach = new Map(picked.map((id) => [id, reachable(g.edges, id)]));
  const entry = picked.filter((id) => !picked.some((other) => other !== id && reach.get(other).has(id)));
  const rest = picked.filter((id) => !entry.includes(id));
  return [...entry, ...rest];
}

// Re-indents a plan so it is a valid Roam outline: the first line at depth 0, and no line more than one level deeper
// than the line before it. A card's own lines keep their shape and move with their first line.
function normalizeDepths(entries) {
  const out = [];
  let prev = -1;
  for (const item of entries) {
    const lines = item.filter((line) => typeof line === "string" && line.trim() !== "");
    if (!lines.length) continue;
    const depthOf = (line) => Math.floor((line.length - line.trimStart().length) / 2);
    const want = depthOf(lines[0]);
    const shift = Math.min(want, prev + 1) - want;
    const moved = lines.map((line) => `${"  ".repeat(Math.max(0, depthOf(line) + shift))}${line.trimStart()}`);
    out.push(moved);
    prev = depthOf(moved[moved.length - 1]);
  }
  return out;
}

// Walks directed arrows from `startIds` to build a hierarchical Roam outline from cards and section nodes.
// Linear chains stay siblings; forks (2+ outgoing arrows) and labeled arrows nest one level deeper; plain heading
// nodes nest their following chain underneath them; unlabelled shapes pass their chain through. Cycle-safe.
// mode: the "Drawing back shows" setting, for what a nested drawing card's back is.
export function arrowOutlinePlan(elements, startIds, readBlock, { onlyText = true, includeVisual = false, matches = null, mode = "notes" } = {}) {
  const g = buildArrowGraph(elements, readBlock);
  const roots = startOrder(g, startIds);
  const visited = new Set();
  const entries = [];
  const backUids = new Set();
  let cards = 0;

  const inspect = (id) => {
    const el = g.byId.get(id);
    if (!el) return null;
    const back = backOf(g.all, el, { pull: readBlock });
    const label = frontLabel(g.all, el, 120, { pull: readBlock });
    const validKind = back && (blockBack(back.kind) || back.kind === "refs");
    let hasCard = false;
    if (validKind) {
      if (back.kind === "refs") hasCard = true;
      else if (!onlyText) hasCard = true;
      else hasCard = hasBackContent(safeRead(readBlock, back.uid), back.kind, readBlock, modeOf(mode));
      if (hasCard && typeof matches === "function") {
        try { hasCard = !!matches({ id, el, back, label }); } catch { hasCard = false; }
      }
    }
    return { id, el, back, label, text: ownText(g.all, el), hasCard };
  };

  const walk = (id, depth, incomingLabel, isRoot) => {
    if (visited.has(id)) return;
    visited.add(id);
    const info = inspect(id);
    if (!info) return;
    let nodeDepth = depth;
    if (incomingLabel) {
      entries.push([`${"  ".repeat(depth)}- ${heading(incomingLabel)}`]);
      nodeDepth = depth + 1;
    }
    let nextDepth = nodeDepth;
    if (info.hasCard) {
      entries.push(cardLines({ id: info.id, el: info.el, back: info.back, label: info.label }, nodeDepth, { readBlock, includeVisual, mode }));
      cards += 1;
      if (info.back?.uid) backUids.add(info.back.uid);
    } else if (info.text) {
      entries.push([`${"  ".repeat(nodeDepth)}- ${heading(info.text)}`]);
      if (isRoot || (g.edges.get(id)?.length ?? 0) > 0) nextDepth = nodeDepth + 1;
    }
    const kids = (g.edges.get(id) ?? []).filter((e) => !visited.has(e.to));
    const branchDepth = kids.length > 1 ? nodeDepth + 1 : nextDepth;
    for (const edge of kids) walk(edge.to, branchDepth, edge.label, false);
  };

  for (const r of roots) walk(r, 0, "", true);
  return { entries: normalizeDepths(entries), cards, backUids };
}

// Chunks an arrow-outline plan into fromMarkdown payloads. Nested lines stay in the same chunk as their top-level root.
export function arrowOutlineChunks(plan, { notesUid = null, notesUids = null } = {}, size = OUTLINE_CHUNK) {
  const groups = [];
  if (Array.isArray(notesUids)) for (const uid of notesUids) groups.push([`- {{[[embed]]: ((${uid}))}}`]);
  else if (notesUid) groups.push([`- {{[[embed]]: ((${notesUid}))}}`]);
  for (const item of normalizeDepths(plan?.entries ?? [])) {
    const isTop = !item[0].startsWith(" ");
    if (isTop || !groups.length) groups.push([...item]);
    else groups[groups.length - 1].push(...item);
  }
  const out = [];
  for (let i = 0; i < groups.length; i += size) {
    const part = groups.slice(i, i + size);
    out.push({ markdown: part.flat().join("\n"), count: part.length });
  }
  return out;
}
