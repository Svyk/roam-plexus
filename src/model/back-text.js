// Plain text of the backs of a drawing, for exports and print handouts: one drawing Notes back and one back per card
// that has text. Pure: blocks come in through `pull(uid)` -> { uid, string, children: [{ uid, string }] } (shallow).
import { backBlocks } from "./flip-draw.js";
import { backOf } from "./flip-card.js";
import { cardOrder } from "./card-order.js";
import { attrPlain } from "./back-attrs.js";
import { notesBlockOf } from "./card-tools.js";
import { isDrawingString } from "./nesting.js";
import { SHEET_CONTAINER } from "./lift-sheet.js";

export const BACK_MAX_DEPTH = 3;
export const BACK_LINE_CAP = 40;
export const BACK_CARD_CAP = 50;

const safe = (pull, uid) => { try { return pull(uid) ?? null; } catch { return null; } };
// Blocks an export never walks into: Plexus containers (region, cards, export data, Print sheets) and drawing blocks, whose Name:: and
// internals belong to that drawing.
const unexported = (string) => {
  const text = String(string ?? "").trimStart();
  return text.startsWith("{{[[plexus-") || isDrawingString(text) || text.trimEnd() === SHEET_CONTAINER;
};

// Markup out of one block's text. `ref` swaps a block ref for the text of that block (already cleaned of refs).
function strip(text, ref) {
  let t = String(text ?? "");
  t = t.replace(/\(\(([^()\s]+)\)\)/g, (_m, uid) => ref(uid));
  for (let i = 0; i < 3; i++) t = t.replace(/\{\{[^{}]*\}\}/g, "");
  return t
    .replace(/\[([^\]]*)\]\((?:[^)]*)\)/g, "$1")
    .replace(/#?\[\[([^\]]*)\]\]/g, "$1")
    .replace(/(\*\*|__|\^\^|~~)/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
}

// One level of refs: a ref becomes the text of the block it names; refs inside that text are dropped.
export function cleanBackString(string, pull) {
  const ref = (uid) => strip(safe(pull, uid)?.string ?? "", () => "");
  return strip(string, ref);
}

// Lines of one block and what lies under it, indented two spaces a level down to maxDepth. Empty blocks are skipped.
// self: false leaves out the block's own text and starts with its children. skip: a Set of uids left out with what
// lies under them. At most `cap` lines; a cut ends in "…".
export function backLines(root, pull, { self = true, maxDepth = BACK_MAX_DEPTH, cap = BACK_LINE_CAP, skip = null } = {}) {
  const out = [];
  let cut = false;
  const seen = new Set();
  const push = (depth, text) => {
    if (out.length >= cap) { cut = true; return false; }
    out.push(`${"  ".repeat(depth)}${text}`);
    return true;
  };
  const walk = (node, depth, own) => {
    if (!node || cut) return;
    if (skip && node.uid && skip.has(node.uid)) return;
    if (own && unexported(node.string)) return;
    if (own) {
      const text = cleanBackString(attrPlain(node.string), pull);
      if (text && !push(depth, text)) return;
    }
    if (depth >= maxDepth || !node.uid || seen.has(node.uid)) return;
    seen.add(node.uid);
    const kids = Array.isArray(node.children) ? node.children : safe(pull, node.uid)?.children ?? [];
    for (const kid of kids) {
      if (cut) return;
      walk(kid, own ? depth + 1 : depth, true);
    }
  };
  if (root) {
    if (!root.children && root.uid) walk({ ...root, children: safe(pull, root.uid)?.children ?? [] }, 0, self);
    else walk(root, 0, self);
  }
  if (cut) out.push("…");
  return out;
}

export const backText = (root, pull, opts) => backLines(root, pull, opts).join("\n");

// Everything an export needs from the backs: the drawing's own Notes back and the numbered cards.
// elements: the exported elements. drawingUid: the drawing block. mode: "notes" | "all" (the flipBack setting).
// Returns { notes: string[] | null, cards: [{ n, id, label, lines }], more, any }.
export function exportBacks({ elements, drawingUid = null, pull, mode = "notes", cardCap = BACK_CARD_CAP, lineCap = BACK_LINE_CAP } = {}) {
  const read = typeof pull === "function" ? pull : () => null;
  const all = Array.isArray(elements) ? elements : [];
  const found = [];
  for (const card of cardOrder(all, { pull: read })) {
    const back = backOf(all, card.el, { pull: read });
    if (!back?.uid) continue;
    const head = safe(read, back.uid);
    if (!head) continue;
    let lines;
    if (back.kind === "drawing") {
      // A nested drawing's back is its Notes children; in "all" mode also its other non-internal children. The Notes
      // block's own title never shows, so "notes" and "all" export the same lines for a drawing that only has Notes.
      lines = [];
      const notesUid = notesBlockOf(head.children ?? [])?.uid ?? null;
      for (const b of backBlocks(head.children ?? [], mode)) {
        if (lines.length >= lineCap) break;
        if (isDrawingString(b.string)) continue;
        lines.push(...backLines({ uid: b.uid, string: b.string }, read, { self: mode === "all" && b.uid !== notesUid, cap: lineCap - lines.length }));
      }
    } else {
      lines = backLines({ uid: back.uid, string: head.string }, read, { self: back.kind === "note", cap: lineCap });
    }
    if (lines.length) found.push({ id: card.id, label: card.label, lines, uid: back.uid, kind: back.kind });
  }
  const cards = found.slice(0, cardCap).map((c, i) => ({ n: i + 1, ...c }));
  const more = Math.max(0, found.length - cards.length);
  // The Notes back leaves out the blocks that are a card's back: they show under their card.
  let notes = null;
  if (drawingUid) {
    const skip = new Set(cards.map((c) => c.uid));
    const kids = safe(read, drawingUid)?.children ?? [];
    const lines = [];
    for (const b of backBlocks(kids, mode)) {
      if (lines.length >= lineCap) break;
      lines.push(...backLines({ uid: b.uid, string: b.string }, read, { self: mode === "all", cap: lineCap - lines.length, skip }));
    }
    if (lines.some((l) => l.trim() && l !== "…")) notes = lines;
  }
  return { notes, cards, more, any: !!notes || cards.length > 0 };
}

// "n. label" plus the lines, as one flat list of { text, depth, kind } rows for a panel or a page.
export function backRows(backs) {
  const rows = [];
  if (backs?.notes?.length) {
    rows.push({ kind: "head", text: "Notes", depth: 0 });
    for (const l of backs.notes) rows.push({ kind: "line", text: l.trimStart(), depth: (l.length - l.trimStart().length) / 2 });
  }
  for (const c of backs?.cards ?? []) {
    rows.push({ kind: "head", text: `${c.n}. ${c.label}`, depth: 0 });
    for (const l of c.lines) rows.push({ kind: "line", text: l.trimStart(), depth: (l.length - l.trimStart().length) / 2 });
  }
  if (backs?.more > 0) rows.push({ kind: "more", text: `and ${backs.more} more`, depth: 0 });
  return rows;
}
