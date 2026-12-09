import { bump, isContainer, isLinear, moveUnit, newElement, repositionBoundText, replaceById, selectionUnits } from "./elements.js";
import { DEFAULT_STYLE } from "./build.js";
import { commonBounds, liveElements } from "./scene.js";

// Pure geometry for the spacing pack: spacing, stretching, sizing, positioning and boxes around units.
// A unit is a group, or one element with its bound text (selectionUnits). Nothing here touches the scene or mutates input.
const EPS = 1e-6;
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const turned = (el) => Math.abs(Number(el.angle) || 0) > 1e-9;
const isBoundText = (el) => el.type === "text" && !!el.containerId;

const unitLocked = (unit) => unit.elements.some((el) => el.locked);

// True for a unit that is only arrows or lines (and their labels): they follow their shapes instead.
function loneLinear(unit) {
  const linear = new Set(unit.elements.filter(isLinear).map((el) => el.id));
  if (!linear.size) return false;
  return unit.elements.every((el) => isLinear(el) || (el.type === "text" && linear.has(el.containerId)));
}

// Units that spacing and stretching work on: not locked, not a lone arrow or line.
export const spacingUnits = (elements, ids) => selectionUnits(elements, ids).filter((u) => !unitLocked(u) && !loneLinear(u));

// Units that can be moved or boxed: not locked.
export const movableUnits = (elements, ids) => selectionUnits(elements, ids).filter((u) => !unitLocked(u));

// Ids to select after a change: every element of the units except bound text (its container stands for it).
export function selectionIds(elements, ids) {
  return movableUnits(elements, ids).flatMap((u) => u.elements.filter((el) => !isBoundText(el)).map((el) => el.id));
}

// Drops changed elements that would write a non-finite number into the scene.
function finiteOnly(map) {
  for (const [id, el] of map) {
    const nums = [el.x, el.y, el.width, el.height];
    if (nums.some((v) => !fin(v)) || (Array.isArray(el.points) && el.points.some((p) => !fin(p[0]) || !fin(p[1])))) map.delete(id);
  }
  return map.size ? map : null;
}

// ---- Space evenly (row / column, gap between edges or distance between centres) ----
export function spaceUnits(elements, ids, { direction = "row", measure = "edges", value = 40 } = {}) {
  const gap = Number(value);
  if (!fin(gap)) return null;
  const units = spacingUnits(elements, ids);
  if (units.length < 2) return null;
  const row = direction !== "column";
  const edges = measure !== "centres";
  const lo = (b) => (row ? b.minX : b.minY);
  const hi = (b) => (row ? b.maxX : b.maxY);
  const mid = (b) => (row ? b.cx : b.cy);
  const sorted = [...units].sort((a, b) => lo(a.bounds) - lo(b.bounds));
  const out = new Map();
  let prevHi = hi(sorted[0].bounds);
  let prevMid = mid(sorted[0].bounds);
  for (let i = 1; i < sorted.length; i++) {
    const u = sorted[i];
    const d = edges ? prevHi + gap - lo(u.bounds) : prevMid + gap - mid(u.bounds);
    if (Math.abs(d) > 1e-9) for (const [id, el] of moveUnit(elements, u, row ? d : 0, row ? 0 : d)) out.set(id, el);
    prevHi = hi(u.bounds) + d;
    prevMid = mid(u.bounds) + d;
  }
  return finiteOnly(out);
}

// ---- Set inner gap: each later unit sits at the anchor's edge plus value times its index ----
export function innerGap(elements, ids, { edge = "left", value = 10 } = {}) {
  const step = Number(value);
  if (!fin(step)) return null;
  const units = spacingUnits(elements, ids);
  if (units.length < 2) return null;
  const horizontal = edge === "left" || edge === "right";
  const pick = (b) => (edge === "left" ? b.minX : edge === "right" ? b.maxX : edge === "top" ? b.minY : b.maxY);
  const anchor = pick(units[0].bounds);
  const out = new Map();
  for (let i = 1; i < units.length; i++) {
    const d = anchor + step * i - pick(units[i].bounds);
    if (Math.abs(d) > 1e-9) for (const [id, el] of moveUnit(elements, units[i], horizontal ? d : 0, horizontal ? 0 : d)) out.set(id, el);
  }
  return finiteOnly(out);
}

// ---- Stretch to match: smaller units grow to the largest unit's height or width ----
// Containers of a unit that overlap on the stretched axis form one band (side by side shapes grow together).
// The slack is split over the bands and each band shifts by the growth of the bands before it, so they stay adjacent.
export function stretchUnits(elements, ids, { dimension = "height", keepText = true } = {}) {
  const vertical = dimension !== "width";
  const units = spacingUnits(elements, ids);
  if (units.length < 2) return null;
  const size = (b) => (vertical ? b.height : b.width);
  const target = Math.max(...units.map((u) => size(u.bounds)));
  const out = new Map();
  for (const u of units) {
    const slack = target - size(u.bounds);
    if (!(slack > EPS)) continue;
    const boxes = u.elements.filter((el) => isContainer(el) && !turned(el) && fin(el.x) && fin(el.y) && fin(el.width) && fin(el.height));
    if (!boxes.length) continue;
    const start = (el) => (vertical ? el.y : el.x);
    const end = (el) => start(el) + (vertical ? el.height : el.width);
    const bands = [];
    for (const el of [...boxes].sort((a, b) => start(a) - start(b))) {
      const last = bands[bands.length - 1];
      if (last && start(el) < last.end - EPS) { last.items.push(el); last.end = Math.max(last.end, end(el)); }
      else bands.push({ items: [el], end: end(el) });
    }
    const per = slack / bands.length;
    bands.forEach((band, j) => {
      const shift = per * j;
      for (const el of band.items) {
        const grown = bump(el, vertical ? { y: el.y + shift, height: el.height + per } : { x: el.x + shift, width: el.width + per });
        out.set(el.id, grown);
        for (const text of u.elements) {
          if (text.type !== "text" || text.containerId !== el.id) continue;
          const pos = keepText ? repositionBoundText(grown, text) : { x: text.x + (vertical ? 0 : shift), y: text.y + (vertical ? shift : 0) };
          out.set(text.id, bump(text, pos));
        }
      }
    });
  }
  return finiteOnly(out);
}

// ---- Same size: every shape of one type takes the largest width and the largest height of that type ----
export const SHAPE_LABELS = Object.freeze({ rectangle: "Rectangles", diamond: "Diamonds", ellipse: "Ellipses" });

const pickedShapes = (elements, ids) => {
  const set = new Set(ids || []);
  return liveElements(elements).filter((el) => set.has(el.id) && isContainer(el) && !el.locked && fin(el.width) && fin(el.height));
};

// Shape types present in the selection, in a fixed order, with their counts.
export function shapeTypes(elements, ids) {
  const shapes = pickedShapes(elements, ids);
  return Object.keys(SHAPE_LABELS).map((type) => ({ type, count: shapes.filter((el) => el.type === type).length })).filter((t) => t.count > 0);
}

export function sameSize(elements, ids, { type, anchor = "topleft" } = {}) {
  const types = shapeTypes(elements, ids);
  const chosen = type ?? (types.length === 1 ? types[0].type : null);
  if (!chosen) return null;
  const shapes = pickedShapes(elements, ids).filter((el) => el.type === chosen);
  if (shapes.length < 2) return null;
  const W = Math.max(...shapes.map((el) => el.width));
  const H = Math.max(...shapes.map((el) => el.height));
  const centre = anchor === "centre";
  const texts = liveElements(elements).filter((el) => isBoundText(el));
  const out = new Map();
  for (const el of shapes) {
    if (Math.abs(el.width - W) < 1e-9 && Math.abs(el.height - H) < 1e-9) continue;
    const grown = bump(el, { width: W, height: H, x: centre ? el.x - (W - el.width) / 2 : el.x, y: centre ? el.y - (H - el.height) / 2 : el.y });
    out.set(el.id, grown);
    const text = texts.find((t) => t.containerId === el.id);
    if (text) out.set(text.id, bump(text, repositionBoundText(grown, text)));
  }
  return finiteOnly(out);
}

// ---- Position and size ----
const round2 = (v) => Math.round(v * 100) / 100;

// Bounding box of the movable selection, rounded for the form, or null when nothing can move.
export function selectionBox(elements, ids) {
  const units = movableUnits(elements, ids);
  const b = commonBounds(units.flatMap((u) => u.elements));
  if (!b) return null;
  return { x: round2(b[0]), y: round2(b[1]), width: round2(b[2] - b[0]), height: round2(b[3] - b[1]), units: units.length };
}

function placeElement(el, b, m) {
  const mapX = (v) => m.x + (v - b.minX) * m.sx;
  const mapY = (v) => m.y + (v - b.minY) * m.sy;
  if (isLinear(el) || el.type === "freedraw") {
    const points = (el.points || []).map(([px, py]) => [px * m.sx, py * m.sy]);
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    return { x: mapX(el.x), y: mapY(el.y), points, width: xs.length ? Math.max(...xs) - Math.min(...xs) : el.width, height: ys.length ? Math.max(...ys) - Math.min(...ys) : el.height };
  }
  if (el.type === "text" || turned(el)) {
    const cx = mapX(el.x + el.width / 2);
    const cy = mapY(el.y + el.height / 2);
    return { x: cx - el.width / 2, y: cy - el.height / 2 };
  }
  return { x: mapX(el.x), y: mapY(el.y), width: el.width * m.sx, height: el.height * m.sy };
}

// want: any of { x, y, width, height }. Each movable unit is moved or scaled to the given fields only; text and
// turned shapes move without changing size, bound text follows its container.
export function setBox(elements, ids, want = {}) {
  const given = ["x", "y", "width", "height"].filter((k) => want[k] !== undefined && want[k] !== null);
  if (!given.length || given.some((k) => !fin(want[k]))) return null;
  if ((given.includes("width") && want.width <= 0) || (given.includes("height") && want.height <= 0)) return null;
  const units = movableUnits(elements, ids);
  if (!units.length) return null;
  const out = new Map();
  for (const u of units) {
    const b = u.bounds;
    const resizable = u.elements.some((el) => !isBoundText(el) && el.type !== "text" && !turned(el));
    const m = {
      x: want.x ?? b.minX,
      y: want.y ?? b.minY,
      sx: resizable && want.width !== undefined && b.width > EPS ? want.width / b.width : 1,
      sy: resizable && want.height !== undefined && b.height > EPS ? want.height / b.height : 1,
    };
    const moved = new Map();
    for (const el of u.elements) {
      if (isBoundText(el)) continue;
      moved.set(el.id, bump(el, placeElement(el, b, m)));
    }
    for (const el of u.elements) {
      if (!isBoundText(el)) continue;
      const parent = moved.get(el.containerId);
      if (parent && isContainer(parent)) moved.set(el.id, bump(el, repositionBoundText(parent, el)));
      else moved.set(el.id, bump(el, { x: m.x + (el.x - b.minX) * m.sx, y: m.y + (el.y - b.minY) * m.sy }));
    }
    for (const [id, el] of moved) out.set(id, el);
  }
  for (const [id, el] of [...out]) {
    const before = elements.find((e) => e.id === id);
    if (before && ["x", "y", "width", "height"].every((k) => Math.abs((el[k] ?? 0) - (before[k] ?? 0)) < 1e-9)) out.delete(id);
  }
  return finiteOnly(out);
}

// ---- Boxes and ellipses around units ----
export const clampPadding = (v) => (fin(Number(v)) ? Math.min(1000, Math.max(0, Number(v))) : null);

// { x, y, width, height } of the box or ellipse that wraps bounds [minX, minY, maxX, maxY] with the padding.
// An ellipse uses half the size times root two as its axes, so the whole bounding box fits inside it.
export function wrapRect(bounds, { shape = "rectangle", padding = 24 } = {}) {
  const [x1, y1, x2, y2] = bounds;
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  let hw = (x2 - x1) / 2 + padding;
  let hh = (y2 - y1) / 2 + padding;
  if (shape === "ellipse") {
    hw = ((x2 - x1) / 2) * Math.SQRT2 + padding;
    hh = ((y2 - y1) / 2) * Math.SQRT2 + padding;
  }
  hw = Math.max(hw, 0.5);
  hh = Math.max(hh, 0.5);
  return { x: cx - hw, y: cy - hh, width: hw * 2, height: hh * 2 };
}

function makeBox(bounds, { shape, padding, rounded, groupIds, newId }) {
  const rect = wrapRect(bounds, { shape, padding });
  const { strokeColor, fillStyle, strokeWidth, roughness } = DEFAULT_STYLE;
  return newElement(shape, {
    ...rect, strokeColor, fillStyle, strokeWidth, roughness, backgroundColor: "transparent", groupIds,
    ...(shape === "rectangle" ? { roundness: rounded ? { type: 3 } : null } : {}),
  }, { newId });
}

const withGroup = (els, groupId) => new Map(els.map((el) => [el.id, bump(el, { groupIds: [...(el.groupIds || []), groupId] })]));

// One shape around the whole movable selection, grouped with it. Returns { changed, added, ids } or null.
export function boxAround(elements, ids, { shape = "rectangle", padding = 24, rounded = true, newId } = {}) {
  const pad = clampPadding(padding);
  if (pad === null || typeof newId !== "function") return null;
  const els = movableUnits(elements, ids).flatMap((u) => u.elements);
  const bounds = commonBounds(els);
  if (!bounds || bounds.some((v) => !fin(v))) return null;
  const groupId = `g${newId()}`;
  const box = makeBox(bounds, { shape, padding: pad, rounded, groupIds: [groupId], newId });
  return { changed: withGroup(els, groupId), added: [box], ids: els.map((el) => el.id) };
}

// One rectangle per unit, each grouped with its unit. Arrows bound to a unit's shape are not rebound.
export function boxEach(elements, ids, { padding = 24, rounded = true, newId } = {}) {
  const pad = clampPadding(padding);
  if (pad === null || typeof newId !== "function") return null;
  const units = spacingUnits(elements, ids);
  if (!units.length) return null;
  const changed = new Map();
  const added = [];
  for (const u of units) {
    const b = u.bounds;
    const groupId = `g${newId()}`;
    added.push(makeBox([b.minX, b.minY, b.maxX, b.maxY], { shape: "rectangle", padding: pad, rounded, groupIds: [groupId], newId }));
    for (const [id, el] of withGroup(u.elements, groupId)) changed.set(id, el);
  }
  if (added.some((el) => [el.x, el.y, el.width, el.height].some((v) => !fin(v)))) return null;
  return { changed, added, ids: units.flatMap((u) => u.ids) };
}

// New scene array: the grouped elements swapped in, the new shapes inserted just before the lowest selected element.
export function withBoxes(current, plan) {
  const next = replaceById(current, plan.changed);
  const set = new Set(plan.ids);
  const at = next.findIndex((el) => set.has(el.id));
  if (at < 0) return [...next, ...plan.added];
  return [...next.slice(0, at), ...plan.added, ...next.slice(at)];
}
