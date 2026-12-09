import { isFrameLike, translate } from "./elements.js";
import { spacingUnits } from "./spacing-tools.js";
import { liveElements } from "./scene.js";

// Pure geometry for the align pack: edges, centres, equal gaps and centring in a frame.
// Units come from spacingUnits (a group, or a shape with its bound text; locked and lone arrows are left out).
// Every function returns Map(id -> moved element), or null when there is nothing to move. Inputs are never mutated.
const EPS = 1e-9;
const fin = (v) => typeof v === "number" && Number.isFinite(v);

export const ALIGN_EDGES = Object.freeze(["left", "centre", "right", "top", "middle", "bottom"]);

const bounds = (units) => ({
  minX: Math.min(...units.map((u) => u.bounds.minX)),
  minY: Math.min(...units.map((u) => u.bounds.minY)),
  maxX: Math.max(...units.map((u) => u.bounds.maxX)),
  maxY: Math.max(...units.map((u) => u.bounds.maxY)),
});

function shift(out, unit, dx, dy) {
  if (!fin(dx) || !fin(dy) || (Math.abs(dx) < EPS && Math.abs(dy) < EPS)) return;
  for (const el of unit.elements) out.set(el.id, translate(el, dx, dy));
}

export const alignableCount = (elements, ids) => spacingUnits(elements, ids).length;

// Every unit moves so its edge or centre matches the one of the whole selection's box.
export function alignUnits(elements, ids, edge = "left") {
  if (!ALIGN_EDGES.includes(edge)) return null;
  const units = spacingUnits(elements, ids);
  if (units.length < 2) return null;
  const box = bounds(units);
  const out = new Map();
  for (const u of units) {
    const b = u.bounds;
    let dx = 0;
    let dy = 0;
    if (edge === "left") dx = box.minX - b.minX;
    else if (edge === "right") dx = box.maxX - b.maxX;
    else if (edge === "centre") dx = (box.minX + box.maxX) / 2 - b.cx;
    else if (edge === "top") dy = box.minY - b.minY;
    else if (edge === "bottom") dy = box.maxY - b.maxY;
    else dy = (box.minY + box.maxY) / 2 - b.cy;
    shift(out, u, dx, dy);
  }
  return out.size ? out : null;
}

// The two outermost units stay; the others get equal gaps between neighbours, in their current order along the axis.
export function distributeUnits(elements, ids, axis = "horizontal") {
  const row = axis !== "vertical";
  const units = spacingUnits(elements, ids);
  if (units.length < 3) return null;
  const lo = (u) => (row ? u.bounds.minX : u.bounds.minY);
  const hi = (u) => (row ? u.bounds.maxX : u.bounds.maxY);
  const mid = (u) => (row ? u.bounds.cx : u.bounds.cy);
  const order = new Map(units.map((u, i) => [u, i]));
  const sorted = [...units].sort((a, b) => mid(a) - mid(b) || order.get(a) - order.get(b));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const span = hi(last) - lo(first);
  const sizes = sorted.reduce((sum, u) => sum + (hi(u) - lo(u)), 0);
  const gap = (span - sizes) / (sorted.length - 1);
  if (!fin(gap)) return null;
  const out = new Map();
  let cursor = hi(first) + gap;
  for (let i = 1; i < sorted.length - 1; i++) {
    const u = sorted[i];
    const d = cursor - lo(u);
    shift(out, u, row ? d : 0, row ? 0 : d);
    cursor += hi(u) - lo(u) + gap;
  }
  return out.size ? out : null;
}

// Units that sit in a frame, grouped by that frame.
function framedGroups(elements, ids) {
  const frames = new Map(liveElements(elements).filter(isFrameLike).map((f) => [f.id, f]));
  const groups = new Map();
  for (const u of spacingUnits(elements, ids)) {
    const owner = u.elements.find((el) => el.frameId && frames.has(el.frameId));
    if (!owner) continue;
    if (!groups.has(owner.frameId)) groups.set(owner.frameId, { frame: frames.get(owner.frameId), units: [] });
    groups.get(owner.frameId).units.push(u);
  }
  return groups;
}

export const framedCount = (elements, ids) => {
  let n = 0;
  for (const g of framedGroups(elements, ids).values()) n += g.units.length;
  return n;
};

// Units in the same frame move as one block, so their places relative to each other stay.
export function centreInFrame(elements, ids) {
  const out = new Map();
  for (const { frame, units } of framedGroups(elements, ids).values()) {
    if (![frame.x, frame.y, frame.width, frame.height].every(fin)) continue;
    const box = bounds(units);
    const dx = frame.x + frame.width / 2 - (box.minX + box.maxX) / 2;
    const dy = frame.y + frame.height / 2 - (box.minY + box.maxY) / 2;
    for (const u of units) shift(out, u, dx, dy);
  }
  return out.size ? out : null;
}
