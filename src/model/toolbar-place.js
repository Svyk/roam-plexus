export const MIN_BAR_WIDTH = 280;

const sized = (b) => !!b && Number.isFinite(b.left) && Number.isFinite(b.right) && Number.isFinite(b.top) && b.right - b.left > 0 && (b.bottom ?? b.top + 1) - b.top > 0;

// rect: canvas box {left, bottom, top, width}. leftBoxes / rightBoxes: boxes of the native bottom-left and
// bottom-right controls (zero-size ones are ignored). Returns { left, top, maxWidth } for a bar centred in the visible canvas.
export function placeToolbar({ rect, inset = 0, leftBoxes = [], rightBoxes = [], barHeight = 40 }) {
  const visible = Math.max(0, rect.width - Math.max(0, inset));
  const lefts = leftBoxes.filter(sized);
  const rights = rightBoxes.filter(sized);
  const visibleRight = rect.left + visible;
  const leftDistance = lefts.length ? Math.max(0, Math.max(...lefts.map((b) => b.right)) - rect.left) : 0;
  const rightDistance = rights.length ? Math.max(0, visibleRight - Math.min(...rights.map((b) => b.left))) : 0;
  const reserve = lefts.length || rights.length ? Math.max(leftDistance, rightDistance) + 12 : 0;
  const left = rect.left + visible / 2;
  let maxWidth = Math.max(0, visible - 2 * reserve);
  let top = rect.bottom - 16 - barHeight;
  if (reserve > 0 && maxWidth < MIN_BAR_WIDTH) {
    maxWidth = Math.max(0, visible - 24);
    const cornerTop = Math.min(...[...lefts, ...rights].map((b) => b.top));
    top = Math.max(rect.top + 8, cornerTop - 8 - barHeight);
  } else if (reserve === 0) {
    maxWidth = Math.max(0, visible - 24);
  }
  return { left, top, maxWidth };
}
