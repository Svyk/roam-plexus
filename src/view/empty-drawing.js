// A card for a drawing with nothing in it, shown where the drawing is embedded in a block (the embed would otherwise be
// a blank area). "Empty drawing. Click to draw." Sized like the embed, a button that opens the drawing. The host calls
// decorateEmptyDrawing(container, deps) for each embedded drawing it lays out; the card goes away when the drawing gets
// its first element (call it again) and with removeEmptyDrawingCards on unload. Pure parts first, then the DOM builder.
export const EMPTY_TITLE = "Empty drawing.";
export const EMPTY_HINT = "Click to draw.";
export const CARD_CLASS = "plexus-empty-drawing";
export const MIN_W = 160;
export const MIN_H = 96;
export const DEFAULT_W = 480;
export const DEFAULT_H = 270;
const MAX_H = 640;

// True when the scene has no live element (a missing scene counts as empty only when it is an empty list).
export const isEmptyDrawing = (elements) => Array.isArray(elements) && !elements.some((el) => el && !el.isDeleted);

// Card size for an embed box: the box's own size when it has one, else 16:9 of its width, never below the minimum.
export function cardSize(rect) {
  const w = Number(rect?.width);
  const h = Number(rect?.height);
  const width = Number.isFinite(w) && w > 0 ? w : DEFAULT_W;
  const height = Number.isFinite(h) && h >= MIN_H ? h : width * (9 / 16);
  return { width: Math.round(Math.max(MIN_W, width)), height: Math.round(Math.min(MAX_H, Math.max(MIN_H, height))) };
}

// Builds the card. onOpen() runs on a click, Enter or Space. Returns the button node.
export function buildEmptyDrawingCard({ doc, width, height, onOpen } = {}) {
  const card = doc.createElement("button");
  card.type = "button";
  card.className = CARD_CLASS;
  card.style.width = `${Math.round(width)}px`;
  card.style.height = `${Math.round(height)}px`;
  card.setAttribute("aria-label", `${EMPTY_TITLE} ${EMPTY_HINT}`);
  card.title = "Open this drawing";
  const title = doc.createElement("span");
  title.className = "plexus-empty-drawing-title";
  title.textContent = EMPTY_TITLE;
  const hint = doc.createElement("span");
  hint.className = "plexus-empty-drawing-hint";
  hint.textContent = EMPTY_HINT;
  card.append(title, hint);
  card.addEventListener("click", (e) => { e.stopPropagation?.(); e.preventDefault?.(); try { onOpen?.(); } catch (error) { console.warn("[plexus] open empty drawing failed", error); } });
  return card;
}

// decorateEmptyDrawing(container, { doc, uid, elements (array or null when unknown), open(uid) }) -> the card node, or
// null (nothing added: the drawing has content, or its scene is not known). Safe to call again: it adds one card at
// most and removes it once the drawing has content.
export function decorateEmptyDrawing(container, { doc, uid, elements, open } = {}) {
  if (!container || !doc) return null;
  const existing = container.querySelector?.(`.${CARD_CLASS}`) ?? null;
  const empty = isEmptyDrawing(elements);
  if (!empty) { existing?.remove(); return null; }
  if (existing) return existing;
  let rect = null;
  try { rect = container.getBoundingClientRect?.() ?? null; } catch { rect = null; }
  const { width, height } = cardSize(rect);
  const card = buildEmptyDrawingCard({ doc, width, height, onOpen: () => open?.(uid) });
  const color = textColorOutside(container, doc);
  if (color) card.style.color = color;
  container.append(card);
  return card;
}

// The text colour of the block around the embed. Roam's Excalidraw container sets its own (light theme) ink, so a card
// that inherits from it is dark-on-dark under a dark theme that does not mark itself with bp3-dark.
export function textColorOutside(container, doc) {
  try {
    const outer = container.closest?.(".excalidraw-outer-container") ?? container;
    const around = outer.parentElement;
    if (!around) return null;
    const color = doc.defaultView?.getComputedStyle?.(around)?.color;
    return typeof color === "string" && color ? color : null;
  } catch { return null; }
}

export function removeEmptyDrawingCards(doc) {
  let n = 0;
  try { for (const card of Array.from(doc.querySelectorAll?.(`.${CARD_CLASS}`) ?? [])) { card.remove(); n += 1; } } catch { /* no document */ }
  return n;
}
