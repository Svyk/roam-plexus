// Pure model for study mode and "Backs to outline": which cards have text on the back, the order a study run visits
// them, what the bar says, which keys it answers, and the markdown the outline command writes. No DOM, no Roam.
import { cardOrder } from "./card-order.js";
import { hasBackContent } from "./flip-card.js";

export const NO_CARDS = "No cards with backs yet";
export const OUTLINE_CHUNK = 50;

// Cards a study run steps through: the fronts whose back is a block with text, in cardOrder order.
// readBlock(uid) -> { string, children } | null.
export function studyDeck(elements, readBlock) {
  return cardOrder(elements).filter((card) => {
    if (card.back?.kind !== "note" && card.back?.kind !== "children") return false;
    let block = null;
    try { block = readBlock?.(card.back.uid) ?? null; } catch { block = null; }
    return hasBackContent(block, card.back.kind);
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

// The cards the outline writes, in order. Page cards always count (their back is a link); a block back counts when it
// has text, or always when onlyText is off. notesHasText: the drawing's Notes block has children.
export function outlineEntries(elements, readBlock, { onlyText = true } = {}) {
  return cardOrder(elements, { withRefs: true }).filter((card) => {
    const back = card.back;
    if (back?.kind === "refs") return true;
    if (back?.kind !== "note" && back?.kind !== "children") return false;
    if (!onlyText) return true;
    let block = null;
    try { block = readBlock?.(back.uid) ?? null; } catch { block = null; }
    return hasBackContent(block, back.kind);
  });
}

// One markdown block per top-level entry: [{ markdown, cards }]. The Notes embed (when given) leads; each card is its
// label in bold with the embedded back, or its page link, as the child.
export function outlineChunks({ notesUid = null, entries = [] } = {}, size = OUTLINE_CHUNK) {
  const lines = [];
  if (notesUid) lines.push([`- {{[[embed]]: ((${notesUid}))}}`]);
  for (const card of entries) {
    const child = card.back?.kind === "refs" ? `[[${card.back.title}]]` : `{{[[embed]]: ((${card.back.uid}))}}`;
    lines.push([`- ${heading(card.label)}`, `  - ${child}`]);
  }
  const out = [];
  for (let i = 0; i < lines.length; i += size) {
    const part = lines.slice(i, i + size);
    out.push({ markdown: part.flat().join("\n"), count: part.length });
  }
  return out;
}
