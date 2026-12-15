// Flip the whole drawing to its notes: which blocks are the back, whether the back has text, the hotkey dispatcher and
// the walk from a note block up to its drawing. Pure; the panel is src/view/flip-draw.js.
import { NOTES_TITLE, notesBlockOf } from "./card-tools.js";
import { isMetaString } from "./drawing-options.js";
import { isDrawingString } from "./nesting.js";
import { SHEET_CONTAINER } from "./lift-sheet.js";

// The "Drawing back shows" setting values, as the Depot select shows them.
export const FLIP_BACK_LABELS = Object.freeze(["Notes block", "All children of the drawing block"]);
export const flipBackOf = (value) => (value === FLIP_BACK_LABELS[1] || value === "all" ? "all" : "notes");
export const FLIP_PLACEHOLDER = "Notes about this drawing";

// Blocks Plexus keeps under a drawing block for itself: region, cards, outline, link and export containers, Name::
// roam/meta:: and the Print sheets container. The "all children" back skips them.
const INTERNAL_RE = /^\{\{\[\[plexus-[\w-]+\]\]\}\}/;
const NAME_RE = /^Name::/;

export function isInternalChild(string) {
  const text = String(string ?? "").trim();
  return INTERNAL_RE.test(text) || NAME_RE.test(text) || isMetaString(text) || text === SHEET_CONTAINER;
}

// The blocks that make up the back: the Notes block ("notes", at most one) or every child that is not a Plexus internal.
export function backBlocks(children, mode = "notes") {
  const list = Array.isArray(children) ? children : [];
  if (mode === "all") return list.filter((c) => c && typeof c.uid === "string" && c.uid && !isInternalChild(c.string));
  const notes = notesBlockOf(list);
  return notes ? [notes] : [];
}

// Sibling blocks beside the drawing (on its page or under its parent block), excluding the drawing itself, other
// drawings, and Plexus internal containers — safe to render without recursion when flipping to page/parent notes.
export function siblingBackBlocks(parentChildren, drawingUid) {
  const list = Array.isArray(parentChildren) ? parentChildren : [];
  return list.filter((c) => c && typeof c.uid === "string" && c.uid && c.uid !== drawingUid && !isInternalChild(c.string) && !isDrawingString(c.string));
}

// First direct child block that is a drawing macro, else null. Used by "Flip note to drawing".
export function findChildDrawing(children) {
  const list = Array.isArray(children) ? children : [];
  return list.find((c) => c && typeof c.uid === "string" && c.uid && isDrawingString(c.string)) ?? null;
}

// The blocks whose own text counts for the dot on the toggle: the Notes children in "notes" mode, else the shown children.
export const backHasText = (blocks) => (Array.isArray(blocks) ? blocks : []).some((b) => String(b?.string ?? "").trim() !== "");

// Alt+Shift+F: a selection flips itself (FLIPCARD), nothing selected flips the drawing. A missing or refusing
// flipSelection ends in a toast, never in a silent drawing flip.
export function dispatchFlip({ selected = 0, flipSelection = null, flipDrawing = null, toast = null } = {}) {
  if (selected > 0) {
    const fail = (out) => {
      if (out !== false) return out ?? true;
      try { toast?.("Select a shape to flip"); } catch { /* no toaster */ }
      return false;
    };
    if (typeof flipSelection !== "function") return fail(false);
    const out = flipSelection();
    return out && typeof out.then === "function" ? out.then(fail) : fail(out);
  }
  return typeof flipDrawing === "function" ? flipDrawing() : false;
}

// For a block under a drawing's Notes block (or the Notes block itself): { drawingUid, notesUid }, else null.
// read = { parentOf(uid) -> { uid, isPage } | null, pullBlock(uid) -> { string } | null }.
export function notesOwner(uid, read, cap = 12) {
  let cur = typeof uid === "string" && uid ? uid : null;
  for (let i = 0; cur && i < cap; i++) {
    const block = read.pullBlock(cur);
    if (block && String(block.string ?? "").trim() === NOTES_TITLE) {
      const parent = read.parentOf(cur);
      if (parent && !parent.isPage && isDrawingString(read.pullBlock(parent.uid)?.string)) return { drawingUid: parent.uid, notesUid: cur };
    }
    const up = read.parentOf(cur);
    if (!up || up.isPage) return null;
    cur = up.uid;
  }
  return null;
}
