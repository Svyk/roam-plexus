import { commonBounds, elementBounds, liveElements } from "./scene.js";

// Geometry for the script API (RoamPlexus.geometry and the scene queries). Pure: inputs are never changed, and any
// non-finite number in the input gives an empty or null result instead of NaN in a scene.

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const outerGroup = (el) => (el?.groupIds?.length ? el.groupIds[el.groupIds.length - 1] : null);
const isFrameEl = (el) => el?.type === "frame" || el?.type === "magicframe";

// { x, y, width, height } of the live elements (rotation and curves counted), or null when there are none.
export function bounds(elements) {
  const b = commonBounds(elements);
  if (!b || !b.every(isNum)) return null;
  return { x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1] };
}

// The live element with the largest bounding box (the first one on a tie), or null.
export function largest(elements) {
  let best = null;
  let bestArea = -1;
  for (const el of liveElements(elements)) {
    const a = area(elementBounds(el));
    if (a > bestArea) { best = el; bestArea = a; }
  }
  return best;
}

// Top-level groups, in scene order of their first element. An element in no group stands alone.
export function maxGroups(elements) {
  const out = [];
  const index = new Map();
  for (const el of liveElements(elements)) {
    const g = outerGroup(el);
    if (g === null) { out.push([el]); continue; }
    if (!index.has(g)) { index.set(g, out.length); out.push([]); }
    out[index.get(g)].push(el);
  }
  return out;
}

// The innermost group id that every element is in, or null.
export function commonGroup(elements) {
  const list = liveElements(elements);
  if (!list.length) return null;
  for (const g of list[0].groupIds || []) if (list.every((el) => el.groupIds?.includes(g))) return g;
  return null;
}

// The elements of `elements` that share the top-level group of `element`, itself included. An ungrouped element
// gives [element]. includeFrame adds a frame's children when `element` is a frame.
export function sameGroup(element, elements, { includeFrame = false } = {}) {
  if (!element) return [];
  const list = liveElements(elements);
  const g = outerGroup(element);
  const out = g === null ? [element] : list.filter((el) => el.groupIds?.includes(g));
  if (includeFrame && isFrameEl(element)) for (const el of list) if (el.frameId === element.id && !out.includes(el)) out.push(el);
  return out;
}

// The live elements whose frameId is the frame's. includeFrame puts the frame first.
export function inFrame(frame, elements, { includeFrame = false } = {}) {
  if (!frame) return [];
  const out = liveElements(elements).filter((el) => el.frameId === frame.id);
  return includeFrame ? [frame, ...out] : out;
}

// Live elements of an area in scene order. rect is { x, y, width, height }; margin grows it on every side.
// intersect true (default) keeps what touches the area, false only what lies fully inside. Frames are skipped unless
// includeFrames. Bound text follows its container. withBound also adds bound labels and the ends of arrows that qualify.
export function inArea(elements, rect, { margin = 0, intersect = true, withBound = false, includeFrames = false } = {}) {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(isNum)) return [];
  const m = isNum(margin) ? Math.max(0, margin) : 0;
  const x1 = Math.min(rect.x, rect.x + rect.width) - m;
  const y1 = Math.min(rect.y, rect.y + rect.height) - m;
  const x2 = Math.max(rect.x, rect.x + rect.width) + m;
  const y2 = Math.max(rect.y, rect.y + rect.height) + m;
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const hit = (el) => {
    const b = elementBounds(el);
    if (!b.every(isNum)) return false;
    return intersect ? b[0] <= x2 && b[2] >= x1 && b[1] <= y2 && b[3] >= y1 : b[0] >= x1 && b[2] <= x2 && b[1] >= y1 && b[3] <= y2;
  };
  const picked = new Set();
  for (const el of live) {
    if (el.type === "text" && el.containerId && byId.has(el.containerId)) continue;
    if (!includeFrames && isFrameEl(el)) continue;
    if (hit(el)) picked.add(el.id);
  }
  for (const el of live) {
    if (el.type === "text" && el.containerId && picked.has(el.containerId)) picked.add(el.id);
  }
  if (withBound) {
    for (const el of live) {
      if (!picked.has(el.id) || el.type !== "arrow") continue;
      for (const b of [el.startBinding, el.endBinding]) if (b?.elementId && byId.has(b.elementId)) picked.add(b.elementId);
    }
    for (const el of live) {
      if (!picked.has(el.id)) continue;
      for (const b of el.boundElements || []) if (b?.type === "text" && byId.has(b.id)) picked.add(b.id);
    }
  }
  return live.filter((el) => picked.has(el.id));
}

// Where the segment a -> b crosses the outline of an element: 0, 1 or 2 points, nearest to a first. gap grows the shape.
// Rectangles, diamonds and ellipses use their own outline (rotation counted); lines, arrows and freedraw their path.
export function intersectLine(element, a, b, { gap = 0 } = {}) {
  if (!element || !a || !b || ![a.x, a.y, b.x, b.y].every(isNum)) return [];
  const g = isNum(gap) ? gap : 0;
  const w = (Number(element.width) || 0) + 2 * g;
  const h = (Number(element.height) || 0) + 2 * g;
  const x = (Number(element.x) || 0) - g;
  const y = (Number(element.y) || 0) - g;
  if (![x, y, w, h].every(isNum)) return [];
  const angle = Number(element.angle) || 0;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const turn = (p, t) => {
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    return { x: cx + (p.x - cx) * cos - (p.y - cy) * sin, y: cy + (p.x - cx) * sin + (p.y - cy) * cos };
  };
  const la = turn(a, -angle);
  const lb = turn(b, -angle);
  let hits = [];
  if (element.type === "ellipse") {
    const rx = w / 2;
    const ry = h / 2;
    if (rx > 0 && ry > 0) {
      const dx = lb.x - la.x;
      const dy = lb.y - la.y;
      const ox = la.x - cx;
      const oy = la.y - cy;
      const A = (dx / rx) ** 2 + (dy / ry) ** 2;
      const B = 2 * ((ox * dx) / (rx * rx) + (oy * dy) / (ry * ry));
      const C = (ox / rx) ** 2 + (oy / ry) ** 2 - 1;
      const disc = B * B - 4 * A * C;
      if (A > 0 && disc >= 0) {
        const root = Math.sqrt(disc);
        for (const t of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) if (t >= 0 && t <= 1) hits.push({ x: la.x + dx * t, y: la.y + dy * t });
      }
    }
  } else {
    let path;
    let closed = true;
    if (element.type === "line" || element.type === "arrow" || element.type === "freedraw") {
      const pts = (Array.isArray(element.points) ? element.points : []).filter((p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]));
      path = pts.map((p) => ({ x: (Number(element.x) || 0) + p[0], y: (Number(element.y) || 0) + p[1] }));
      closed = false;
      hits = segmentHits(path, closed, a, b);
    } else {
      path = element.type === "diamond"
        ? [{ x: cx, y }, { x: x + w, y: cy }, { x: cx, y: y + h }, { x, y: cy }]
        : [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
      hits = segmentHits(path, closed, la, lb);
    }
    if (!closed) return finish(hits, a);
  }
  return finish(hits.map((p) => turn(p, angle)), a);
}

function segmentHits(path, closed, p, q) {
  const out = [];
  const count = closed ? path.length : path.length - 1;
  for (let i = 0; i < count; i += 1) {
    const s = path[i];
    const e = path[(i + 1) % path.length];
    const rx = q.x - p.x;
    const ry = q.y - p.y;
    const sx = e.x - s.x;
    const sy = e.y - s.y;
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((s.x - p.x) * sy - (s.y - p.y) * sx) / den;
    const u = ((s.x - p.x) * ry - (s.y - p.y) * rx) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) out.push({ x: p.x + rx * t, y: p.y + ry * t });
  }
  return out;
}

function finish(points, from) {
  const uniq = [];
  for (const p of points) if (!uniq.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1e-6)) uniq.push(p);
  uniq.sort((m, n) => Math.hypot(m.x - from.x, m.y - from.y) - Math.hypot(n.x - from.x, n.y - from.y));
  const pick = uniq.length > 2 ? [uniq[0], uniq[uniq.length - 1]] : uniq;
  return pick.filter((p) => isNum(p.x) && isNum(p.y));
}

function seeded(seed) {
  let s = (isNum(seed) ? Math.floor(seed) : 0) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Closed, slightly wobbly outline inside the box x, y, width, height: absolute points, the last equal to the first.
// The same input (seed included) always gives the same shape.
export function blobPoints({ x = 0, y = 0, width, height, seed = 1, count = 12, wobble = 0.12 } = {}) {
  if (![x, y, width, height].every(isNum) || !(width > 0) || !(height > 0)) return [];
  const n = isNum(count) ? Math.min(48, Math.max(5, Math.floor(count))) : 12;
  const wob = isNum(wobble) ? Math.min(0.4, Math.max(0, wobble)) : 0.12;
  const rnd = seeded(seed);
  const cx = x + width / 2;
  const cy = y + height / 2;
  const pts = [];
  for (let i = 0; i < n; i += 1) {
    const t = (2 * Math.PI * i) / n;
    const k = 1 - wob + rnd() * wob;
    pts.push([cx + (width / 2) * k * Math.cos(t), cy + (height / 2) * k * Math.sin(t)]);
  }
  pts.push([pts[0][0], pts[0][1]]);
  return pts;
}

// Axis-aligned box [x1, y1, x2, y2] of an element (rotation counted) or of a plain { x, y, width, height }; null when
// it has a non-finite number.
function boxOf(item) {
  if (!item || typeof item !== "object") return null;
  if (typeof item.type === "string") {
    const b = elementBounds(item);
    return b.every(isNum) ? b : null;
  }
  const { x, y, width, height } = item;
  if (![x, y, width, height].every(isNum)) return null;
  return [Math.min(x, x + width), Math.min(y, y + height), Math.max(x, x + width), Math.max(y, y + height)];
}

const OPPOSITE = { left: "right", right: "left", top: "bottom", bottom: "top" };

// The shared or facing edge of two elements or boxes (API-33): { p1, p2, midpoint, length, sideA, sideB, gap, axis,
// overlap, diagonal }. Side by side, the segment runs down the middle of the gap over the stretch both boxes cover; when
// they overlap it runs down the middle of the overlap on the shallower axis and gap is negative (the depth). Apart on
// both axes, the segment shrinks to the point halfway between the nearest corners and gap is the corner distance.
// minOverlap (default 0) is how much the two must share along an edge to count as facing. Boxes are axis-aligned
// bounds: a rotated shape uses the box around it. null when either input has no finite box.
export function commonEdge(a, b, { minOverlap = 0 } = {}) {
  const A = boxOf(a);
  const B = boxOf(b);
  if (!A || !B) return null;
  const need = isNum(minOverlap) ? Math.max(0, minOverlap) : 0;
  const ox1 = Math.max(A[0], B[0]);
  const ox2 = Math.min(A[2], B[2]);
  const oy1 = Math.max(A[1], B[1]);
  const oy2 = Math.min(A[3], B[3]);
  const gapX = Math.max(B[0] - A[2], A[0] - B[2]);
  const gapY = Math.max(B[1] - A[3], A[1] - B[3]);
  const aLeftOfB = (A[0] + A[2]) / 2 <= (B[0] + B[2]) / 2;
  const aAboveB = (A[1] + A[3]) / 2 <= (B[1] + B[3]) / 2;
  const make = (p1, p2, sideA, gap, extra = {}) => {
    const length = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    return {
      p1, p2,
      midpoint: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
      length,
      sideA,
      sideB: OPPOSITE[sideA],
      gap,
      axis: sideA === "left" || sideA === "right" ? "x" : "y",
      overlap: gap < 0,
      diagonal: false,
      ...extra,
    };
  };
  const vertical = (x, gap) => make({ x, y: oy1 }, { x, y: oy2 }, aLeftOfB ? "right" : "left", gap);
  const horizontal = (y, gap) => make({ x: ox1, y }, { x: ox2, y }, aAboveB ? "bottom" : "top", gap);
  if (gapX >= 0 && oy2 - oy1 >= need && (gapY < 0 || gapX >= gapY)) {
    const x = aLeftOfB ? (A[2] + B[0]) / 2 : (B[2] + A[0]) / 2;
    return vertical(x, gapX);
  }
  if (gapY >= 0 && ox2 - ox1 >= need) {
    const y = aAboveB ? (A[3] + B[1]) / 2 : (B[3] + A[1]) / 2;
    return horizontal(y, gapY);
  }
  if (gapX < 0 && gapY < 0) {
    const depthX = ox2 - ox1;
    const depthY = oy2 - oy1;
    return depthX <= depthY ? vertical((ox1 + ox2) / 2, -depthX) : horizontal((oy1 + oy2) / 2, -depthY);
  }
  const ax = aLeftOfB ? A[2] : A[0];
  const bx = aLeftOfB ? B[0] : B[2];
  const ay = aAboveB ? A[3] : A[1];
  const by = aAboveB ? B[1] : B[3];
  const mid = { x: (ax + bx) / 2, y: (ay + by) / 2 };
  const sideA = gapX >= gapY ? (aLeftOfB ? "right" : "left") : aAboveB ? "bottom" : "top";
  return make(mid, { ...mid }, sideA, Math.hypot(bx - ax, by - ay), { diagonal: true, corners: { a: { x: ax, y: ay }, b: { x: bx, y: by } } });
}
