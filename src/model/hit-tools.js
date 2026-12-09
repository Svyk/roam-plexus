// Pure hit testing and lasso geometry for the gestures pack. Points are [x, y] in scene units.
import { expandSelection } from "./elements.js";

const live = (el) => !!el && !el.isDeleted;
const num = (v) => (Number.isFinite(v) ? v : 0);
const isBoundText = (el) => el.type === "text" && !!el.containerId;
const isLinearLike = (el) => el.type === "line" || el.type === "arrow" || el.type === "freedraw";
const isTransparent = (el) => !el.backgroundColor || el.backgroundColor === "transparent";

// Unrotated box [minX, minY, maxX, maxY] and its centre, the rotation pivot. Lines, arrows and freedraw rotate around
// the bbox of their points (scene.js elementBounds), not around the element's x/y/width/height box.
export function frameOf(el) {
  const x = num(el.x);
  const y = num(el.y);
  const pts = isLinearLike(el) && Array.isArray(el.points) ? el.points.filter((p) => Array.isArray(p) && p.length >= 2) : [];
  let box = [x, y, x + num(el.width), y + num(el.height)];
  if (pts.length) {
    box = [
      x + Math.min(...pts.map((p) => num(p[0]))), y + Math.min(...pts.map((p) => num(p[1]))),
      x + Math.max(...pts.map((p) => num(p[0]))), y + Math.max(...pts.map((p) => num(p[1]))),
    ];
  }
  return { box, center: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] };
}

const centerPt = (el) => frameOf(el).center;

function rotate([x, y], [cx, cy], angle) {
  if (!angle) return [x, y];
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [(x - cx) * cos - (y - cy) * sin + cx, (x - cx) * sin + (y - cy) * cos + cy];
}

export function pointInPolygon([px, py], polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distToSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const onSeg = (a, b, p) => Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

export function segmentsIntersect(a, b, c, d) {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (d1 === 0 && onSeg(c, d, a)) return true;
  if (d2 === 0 && onSeg(c, d, b)) return true;
  if (d3 === 0 && onSeg(a, b, c)) return true;
  if (d4 === 0 && onSeg(a, b, d)) return true;
  return false;
}

function boxCorners(el) {
  const x = num(el.x);
  const y = num(el.y);
  const w = num(el.width);
  const h = num(el.height);
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
}

function diamondVerts(el) {
  const x = num(el.x);
  const y = num(el.y);
  const w = num(el.width);
  const h = num(el.height);
  return [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
}

function ellipsePoints(el, count = 16) {
  const [cx, cy] = centerPt(el);
  const rx = num(el.width) / 2;
  const ry = num(el.height) / 2;
  const out = [];
  for (let i = 0; i < count; i++) {
    const t = (2 * Math.PI * i) / count;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return out;
}

const midpoints = (poly) => poly.map((p, i) => {
  const q = poly[(i + 1) % poly.length];
  return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
});

function linearPoints(el) {
  if (!Array.isArray(el.points) || !el.points.length) return boxCorners(el);
  return el.points.map(([px, py]) => [num(el.x) + num(px), num(el.y) + num(py)]);
}

// Vertex ring of a shape (closed) or polyline (open), rotation applied.
function rotatedRing(el) {
  let pts;
  let closed = true;
  if (el.type === "ellipse") pts = ellipsePoints(el);
  else if (el.type === "diamond") pts = diamondVerts(el);
  else if (isLinearLike(el)) { pts = linearPoints(el); closed = false; } else pts = boxCorners(el);
  const c = centerPt(el);
  const angle = num(el.angle);
  return { pts: pts.map((p) => rotate(p, c, angle)), closed };
}

// Sample points on the element's outline, rotation applied: corners and edge midpoints for boxes and diamonds,
// 16 points for ellipses, every point for lines, arrows and freedraw.
export function outlinePoints(el) {
  if (!el) return [];
  const c = centerPt(el);
  const angle = num(el.angle);
  let pts;
  if (el.type === "ellipse") pts = ellipsePoints(el);
  else if (el.type === "diamond") { const v = diamondVerts(el); pts = [...v, ...midpoints(v)]; } else if (isLinearLike(el)) pts = linearPoints(el);
  else { const v = boxCorners(el); pts = [...v, ...midpoints(v)]; }
  return pts.map((p) => rotate(p, c, angle));
}

function edgesOf(el) {
  const { pts, closed } = rotatedRing(el);
  const out = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i], pts[i + 1]]);
  if (closed && pts.length > 2) out.push([pts[pts.length - 1], pts[0]]);
  if (pts.length === 1) out.push([pts[0], pts[0]]);
  return out;
}

const pickable = (el) => live(el) && !el.locked && !isBoundText(el);

// Ids chosen by a lasso polygon (scene points). mode "contain": every outline sample inside the polygon;
// "overlap": any sample inside, or an element edge crossing the lasso path. A group is picked whole and bound text follows its container.
export function lassoPick(elements, polygon, mode = "overlap") {
  const poly = (polygon ?? []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (poly.length < 3) return [];
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const [x, y] of poly) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  const lassoEdges = poly.map((p, i) => [p, poly[(i + 1) % poly.length]]);
  const hits = [];
  for (const el of elements ?? []) {
    if (!pickable(el)) continue;
    const pts = outlinePoints(el);
    if (!pts.length) continue;
    if (mode === "contain") {
      if (pts.every((p) => pointInPolygon(p, poly))) hits.push(el.id);
      continue;
    }
    let bx0 = Infinity; let by0 = Infinity; let bx1 = -Infinity; let by1 = -Infinity;
    for (const [x, y] of pts) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
    if (bx1 < minX || bx0 > maxX || by1 < minY || by0 > maxY) continue;
    if (pts.some((p) => pointInPolygon(p, poly))) { hits.push(el.id); continue; }
    if (edgesOf(el).some(([a, b]) => lassoEdges.some(([c, d]) => segmentsIntersect(a, b, c, d)))) hits.push(el.id);
  }
  if (!hits.length) return [];
  return [...expandSelection(elements, hits)];
}

function outlineDistance(el, p) {
  let best = Infinity;
  for (const [a, b] of edgesOf(el)) best = Math.min(best, distToSegment(p, a, b));
  return best;
}

function insideShape(el, p) {
  const c = centerPt(el);
  const [lx, ly] = rotate(p, c, -num(el.angle));
  const w = num(el.width);
  const h = num(el.height);
  if (el.type === "ellipse") {
    if (w <= 0 || h <= 0) return false;
    return ((lx - c[0]) / (w / 2)) ** 2 + ((ly - c[1]) / (h / 2)) ** 2 <= 1;
  }
  if (el.type === "diamond") {
    if (w <= 0 || h <= 0) return false;
    return Math.abs(lx - c[0]) / (w / 2) + Math.abs(ly - c[1]) / (h / 2) <= 1;
  }
  return lx >= num(el.x) && lx <= num(el.x) + w && ly >= num(el.y) && ly <= num(el.y) + h;
}

function inBoundingBox(el, p, margin) {
  const { box, center } = frameOf(el);
  const [lx, ly] = rotate(p, center, -num(el.angle));
  return lx >= box[0] - margin && lx <= box[2] + margin && ly >= box[1] - margin && ly <= box[3] + margin;
}

function strictHit(el, p, tolerance) {
  if (isLinearLike(el)) return outlineDistance(el, p) <= tolerance + num(el.strokeWidth) / 2;
  if (el.type === "rectangle" || el.type === "diamond" || el.type === "ellipse") {
    if (!isTransparent(el) && insideShape(el, p)) return true;
    return outlineDistance(el, p) <= tolerance;
  }
  return inBoundingBox(el, p, 0);
}

// Live, unlocked elements under a scene point, top to bottom. A hollow shape is hit near its outline;
// when nothing is hit that way, bounding boxes count. A bound label counts as its container.
export function elementsAtPoint(elements, point, tolerance = 8) {
  const list = (elements ?? []).filter(live);
  const byId = new Map(list.map((el) => [el.id, el]));
  const tol = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 8;
  const collect = (test) => {
    const out = [];
    const seen = new Set();
    for (let i = list.length - 1; i >= 0; i--) {
      let el = list[i];
      if (!test(el)) continue;
      if (isBoundText(el) && byId.has(el.containerId)) el = byId.get(el.containerId);
      if (el.locked || seen.has(el.id)) continue;
      seen.add(el.id);
      out.push(el);
    }
    return out;
  };
  const strict = collect((el) => (isBoundText(el) ? inBoundingBox(el, point, 0) : strictHit(el, point, tol)));
  if (strict.length) return strict;
  return collect((el) => inBoundingBox(el, point, isLinearLike(el) ? tol : 0));
}

const unitKey = (el) => (el.groupIds?.length ? `g:${el.groupIds[el.groupIds.length - 1]}` : `e:${el.id}`);

// Ids to select next when cycling a stack of hits (top to bottom): the unit below the selected one, wrapping to the top.
// null when there is nothing to cycle.
export function cycleTarget(elements, hits, selectedIds) {
  const units = [];
  const seen = new Set();
  for (const el of hits ?? []) {
    const key = unitKey(el);
    if (!seen.has(key)) { seen.add(key); units.push(el); }
  }
  if (units.length < 2) return null;
  const selected = new Set(selectedIds ?? []);
  const idx = units.findIndex((el) => selected.has(el.id));
  const next = units[(idx + 1) % units.length];
  return [...expandSelection(elements, [next.id])];
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 30;

// Zoom about a viewport point so the scene point under it stays put. state: { zoom, scrollX, scrollY, offsetLeft, offsetTop }.
export function zoomAtPoint(state, clientX, clientY, deltaY) {
  const zoom = (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;
  const scrollX = num(state?.scrollX);
  const scrollY = num(state?.scrollY);
  const left = num(state?.offsetLeft);
  const top = num(state?.offsetTop);
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return { zoom, scrollX, scrollY };
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * (1 - num(deltaY) * 0.0015)));
  const sceneX = (clientX - left) / zoom - scrollX;
  const sceneY = (clientY - top) / zoom - scrollY;
  return { zoom: next, scrollX: (clientX - left) / next - sceneX, scrollY: (clientY - top) / next - sceneY };
}
