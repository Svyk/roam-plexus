// Pure placement for a new mind map root: step down from the wanted spot until its box clears the drawing's elements.
// No DOM, no editor. view/mindmap.js calls this from startRoot.
export const ROOT_W = 140;
export const ROOT_H = 48;
export const ROOT_STEP = 72;
export const ROOT_TRIES = 12;

const num = (v) => (Number.isFinite(v) ? v : null);

// The boxes of the elements that are not deleted and have a finite position and size. Rotation is ignored.
export function elementBoxes(elements) {
  const out = [];
  for (const el of elements ?? []) {
    if (!el || el.isDeleted) continue;
    const x = num(el.x);
    const y = num(el.y);
    const w = num(el.width);
    const h = num(el.height);
    if (x === null || y === null || w === null || h === null) continue;
    out.push({ x0: Math.min(x, x + w), y0: Math.min(y, y + h), x1: Math.max(x, x + w), y1: Math.max(y, y + h) });
  }
  return out;
}

// box: { x, y, width, height }. Tries the spot, then `tries` spots each `step` lower; the first free one wins, else the
// last candidate. One pass over the boxes per candidate.
export function freeRootSpot(box, boxes, { step = ROOT_STEP, tries = ROOT_TRIES } = {}) {
  const w = num(box?.width) ?? ROOT_W;
  const h = num(box?.height) ?? ROOT_H;
  const x = num(box?.x) ?? 0;
  const y0 = num(box?.y) ?? 0;
  const list = boxes ?? [];
  let y = y0;
  for (let i = 0; i <= tries; i += 1) {
    y = y0 + i * step;
    let hit = false;
    for (const b of list) {
      if (x < b.x1 && x + w > b.x0 && y < b.y1 && y + h > b.y0) { hit = true; break; }
    }
    if (!hit) return { x, y };
  }
  return { x, y };
}
