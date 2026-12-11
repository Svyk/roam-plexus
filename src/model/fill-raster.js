import { bump, newElement, withAbsPoints } from "./elements.js";
import { simplify } from "./line-tools.js";
import { viewportToScene } from "./scene.js";
import { outlineOf, pointInPolygon } from "./sketch-tools.js";
import { parseColor } from "./style-tools.js";

// Pure parts of the Fill tool: a raster of the visible strokes, a flood fill on it, the traced outline and the plan
// (recolour a fill, or add a filled polygon behind the strokes). Nothing here touches the DOM or the scene array.
// The raster is a Uint8Array walls grid in cells; a cell is about one screen pixel (never more than MAX_SIDE a side).

export const MAX_SIDE = 1400;
export const MAX_POINTS = 200;
export const MIN_RADIUS = 2;
export const FILL_MIN_SHARE = 0.85;

const finite = Number.isFinite;

export const isFillElement = (el) => !!el && el.customData?.plexus?.fill === true;

// Cheap change signature of a scene: the array itself, its length and the sum of element versions.
export function sceneSignature(elements) {
  let sum = 0;
  const list = Array.isArray(elements) ? elements : [];
  for (const el of list) sum += (el?.version || 0) + (el?.isDeleted ? 1 : 0);
  return `${list.length}:${sum}`;
}

// The cell grid over the visible part of the scene: { x0, y0, cell, w, h } in scene units, or null for an empty view.
export function viewGrid(appState, { maxSide = MAX_SIDE } = {}) {
  const zoom = Number(appState?.zoom?.value) || 1;
  const width = Number(appState?.width);
  const height = Number(appState?.height);
  if (!(zoom > 0) || !(width > 0) || !(height > 0)) return null;
  const origin = viewportToScene({ x: appState.offsetLeft || 0, y: appState.offsetTop || 0, appState });
  if (!finite(origin.x) || !finite(origin.y)) return null;
  const sceneW = width / zoom;
  const sceneH = height / zoom;
  const cell = Math.max(1 / zoom, Math.max(sceneW, sceneH) / maxSide);
  return { x0: origin.x, y0: origin.y, cell, w: Math.max(1, Math.ceil(sceneW / cell)), h: Math.max(1, Math.ceil(sceneH / cell)) };
}

export const toCell = (grid, [x, y]) => [Math.floor((x - grid.x0) / grid.cell), Math.floor((y - grid.y0) / grid.cell)];

const ringOf = (el, pts) => (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond" ? [...pts, pts[0]] : pts);

// The strokes that bound regions: visible, stroked, not a fill made by this tool. [{ el, pts }].
export function boundaryItems(elements) {
  const out = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || isFillElement(el) || el.opacity === 0) continue;
    if (!parseColor(el.strokeColor)) continue;
    const pts = outlineOf(el);
    if (pts) out.push({ el, pts: ringOf(el, pts) });
  }
  return out;
}

export const radiusOf = (el, cell) => Math.max(MIN_RADIUS, (Number(el?.strokeWidth) || 1) / cell / 2 + 0.5);

const discs = new Map();
function discOffsets(r) {
  const key = Math.round(r * 4);
  let list = discs.get(key);
  if (!list) {
    list = [];
    const rr = key / 4;
    const n = Math.ceil(rr);
    for (let dy = -n; dy <= n; dy += 1) for (let dx = -n; dx <= n; dx += 1) if (dx * dx + dy * dy <= rr * rr) list.push([dx, dy]);
    discs.set(key, list);
  }
  return list;
}

// Liang-Barsky: the part of segment a-b inside the box, as [t0, t1], or null.
function clipT(ax, ay, bx, by, x1, y1, x2, y2) {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const edges = [[-dx, ax - x1], [dx, x2 - ax], [-dy, ay - y1], [dy, y2 - ay]];
  for (const [p, q] of edges) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [t0, t1];
}

// Walls grid: 1 where a visible stroke is (thick enough that diagonal and tiny gaps do not leak). owner holds, per wall
// cell, 1 + the index of the item that drew it last. { walls, owner }.
export function rasterWalls(items, grid) {
  const { w, h } = grid;
  const walls = new Uint8Array(w * h);
  const owner = new Int32Array(w * h);
  items.forEach(({ el, pts }, index) => {
    const r = radiusOf(el, grid.cell);
    const disc = discOffsets(r);
    const pad = Math.ceil(r) + 1;
    let prev = null;
    for (const p of pts) {
      const cur = toCellF(grid, p);
      if (prev) {
        const seg = clipT(prev[0], prev[1], cur[0], cur[1], -pad, -pad, w - 1 + pad, h - 1 + pad);
        if (seg) {
          const ax = prev[0] + (cur[0] - prev[0]) * seg[0];
          const ay = prev[1] + (cur[1] - prev[1]) * seg[0];
          const bx = prev[0] + (cur[0] - prev[0]) * seg[1];
          const by = prev[1] + (cur[1] - prev[1]) * seg[1];
          const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
          for (let i = 0; i <= steps; i += 1) {
            const cx = Math.round(ax + ((bx - ax) * i) / steps);
            const cy = Math.round(ay + ((by - ay) * i) / steps);
            for (const [dx, dy] of disc) {
              const x = cx + dx;
              const y = cy + dy;
              if (x >= 0 && y >= 0 && x < w && y < h) { walls[y * w + x] = 1; owner[y * w + x] = index + 1; }
            }
          }
        }
      } else {
        const x = Math.round(cur[0]);
        const y = Math.round(cur[1]);
        if (x >= 0 && y >= 0 && x < w && y < h) { walls[y * w + x] = 1; owner[y * w + x] = index + 1; }
      }
      prev = cur;
    }
  });
  return { walls, owner };
}

const toCellF = (grid, [x, y]) => [(x - grid.x0) / grid.cell, (y - grid.y0) / grid.cell];

// The nearest open cell to (sx, sy) within `reach` cells (the cell itself first), or null.
export function openSeed(walls, w, h, sx, sy, reach = 4) {
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return null;
  if (!walls[sy * w + sx]) return [sx, sy];
  let best = null;
  let bestD = Infinity;
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) {
      const x = sx + dx;
      const y = sy + dy;
      if (x < 0 || y < 0 || x >= w || y >= h || walls[y * w + x]) continue;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = [x, y]; }
    }
  }
  return best;
}

// Scanline flood from the seed. { open: true } as soon as the area reaches the grid edge, else { mask, count }.
export function floodRegion(walls, w, h, sx, sy) {
  const mask = new Uint8Array(w * h);
  let count = 0;
  const stack = [sx, sy];
  while (stack.length) {
    const y = stack.pop();
    const x = stack.pop();
    const row = y * w;
    if (mask[row + x] || walls[row + x]) continue;
    let l = x;
    while (l > 0 && !walls[row + l - 1] && !mask[row + l - 1]) l -= 1;
    let r = x;
    while (r < w - 1 && !walls[row + r + 1] && !mask[row + r + 1]) r += 1;
    if (l === 0 || r === w - 1 || y === 0 || y === h - 1) return { open: true };
    for (let i = l; i <= r; i += 1) mask[row + i] = 1;
    count += r - l + 1;
    for (const ny of [y - 1, y + 1]) {
      const nrow = ny * w;
      let inSpan = false;
      for (let i = l; i <= r; i += 1) {
        const free = !walls[nrow + i] && !mask[nrow + i];
        if (free && !inSpan) stack.push(i, ny);
        inSpan = free;
      }
    }
  }
  return { mask, count };
}

// A copy of the mask grown by `d` cells into wall cells only, so a fill reaches the middle of the strokes around it.
export function growIntoWalls(mask, walls, w, h, d) {
  const out = Uint8Array.from(mask);
  let frontier = out;
  for (let step = 0; step < d; step += 1) {
    const add = [];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        if (out[i] || !walls[i]) continue;
        if ((x > 0 && frontier[i - 1]) || (x < w - 1 && frontier[i + 1]) || (y > 0 && frontier[i - w]) || (y < h - 1 && frontier[i + w])) add.push(i);
      }
    }
    if (!add.length) break;
    frontier = Uint8Array.from(out);
    for (const i of add) { out[i] = 1; frontier[i] = 1; }
  }
  return out;
}

const shoelace = (poly) => {
  let s = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return s / 2;
};

// The outer boundary of a mask as grid-corner points (clockwise, no repeated end), or null.
export function traceOuter(mask, w, h) {
  const stride = w + 1;
  const edges = new Map();
  const add = (ax, ay, bx, by) => {
    const k = ay * stride + ax;
    const list = edges.get(k);
    const to = by * stride + bx;
    if (list) list.push(to); else edges.set(k, [to]);
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!mask[y * w + x]) continue;
      if (y === 0 || !mask[(y - 1) * w + x]) add(x, y, x + 1, y);
      if (x === w - 1 || !mask[y * w + x + 1]) add(x + 1, y, x + 1, y + 1);
      if (y === h - 1 || !mask[(y + 1) * w + x]) add(x + 1, y + 1, x, y + 1);
      if (x === 0 || !mask[y * w + x - 1]) add(x, y + 1, x, y);
    }
  }
  let best = null;
  let bestArea = 0;
  while (edges.size) {
    const start = edges.keys().next().value;
    const loop = [];
    let at = start;
    for (;;) {
      const list = edges.get(at);
      if (!list || !list.length) break;
      loop.push([at % stride, Math.floor(at / stride)]);
      const next = list.pop();
      if (!list.length) edges.delete(at);
      at = next;
      if (at === start) break;
    }
    if (loop.length >= 3) {
      const area = shoelace(loop);
      if (area > bestArea) { bestArea = area; best = loop; }
    }
  }
  return best;
}

const dropStraight = (ring) => ring.filter((p, i) => {
  const a = ring[(i - 1 + ring.length) % ring.length];
  const b = ring[(i + 1) % ring.length];
  return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
});

// Ring in scene units, at most `limit` points. Tolerance starts under a cell and doubles-ish until it fits.
export function simplifyRing(ring, cell, limit = MAX_POINTS) {
  let pts = dropStraight(ring);
  let tol = cell * 0.75;
  let guard = 0;
  while (pts.length > limit && guard < 40) {
    const open = simplify([...pts, pts[0]], tol);
    pts = open.slice(0, -1);
    tol *= 1.5;
    guard += 1;
  }
  return pts.length >= 3 ? pts : null;
}

export function ringArea(ring) { return Math.abs(shoelace(ring)); }

// The raster of a view: { grid, items, walls }, or null for an empty view.
export function prepareRaster(elements, appState, opts) {
  const grid = viewGrid(appState, opts);
  if (!grid) return null;
  const items = boundaryItems(elements);
  return { grid, items, ...rasterWalls(items, grid) };
}

// The region around a scene point. { error } | { open: true } | { points (closed ring in scene units, first not repeated),
// area, touching: Set of element ids whose stroke borders it (only with { touching: true }) }.
export function regionAt(raster, point, { touching = false } = {}) {
  if (!raster || !point || !finite(point.x) || !finite(point.y)) return { error: "Click inside the drawing" };
  const { grid, items, walls, owner } = raster;
  const [cx, cy] = toCell(grid, [point.x, point.y]);
  const seed = openSeed(walls, grid.w, grid.h, cx, cy);
  if (!seed) return { error: "Click inside an area" };
  const flood = floodRegion(walls, grid.w, grid.h, seed[0], seed[1]);
  if (flood.open) return { open: true };
  if (flood.count < 2) return { error: "That area is too small" };
  const grown = growIntoWalls(flood.mask, walls, grid.w, grid.h, MIN_RADIUS);
  const corners = traceOuter(grown, grid.w, grid.h);
  if (!corners) return { error: "That area is too small" };
  const ring = simplifyRing(corners.map(([x, y]) => [grid.x0 + x * grid.cell, grid.y0 + y * grid.cell]), grid.cell);
  if (!ring) return { error: "That area is too small" };
  const out = { points: ring, area: ringArea(ring) };
  if (touching) out.touching = bordering(flood.mask, owner, items, grid);
  return out;
}

// Ids of the elements whose strokes touch the flooded cells.
function bordering(mask, owner, items, grid) {
  const { w, h } = grid;
  const ids = new Set();
  const seen = new Set();
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!mask[y * w + x]) continue;
      const near = [x > 0 ? owner[y * w + x - 1] : 0, x < w - 1 ? owner[y * w + x + 1] : 0, y > 0 ? owner[(y - 1) * w + x] : 0, y < h - 1 ? owner[(y + 1) * w + x] : 0];
      for (const o of near) {
        if (o && !seen.has(o)) { seen.add(o); ids.add(items[o - 1].el.id); }
      }
    }
  }
  return ids;
}

const hasFill = (el) => typeof el.backgroundColor === "string" && el.backgroundColor !== "" && el.backgroundColor !== "transparent";

// Topmost unlocked filled element whose outline contains the point, with its outline: { el, ring, index } | null.
export function filledAt(elements, point) {
  const list = Array.isArray(elements) ? elements : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const el = list[i];
    if (!el || el.isDeleted || el.locked || !hasFill(el)) continue;
    if (el.type === "text" || el.type === "image" || el.type === "frame") continue;
    const ring = outlineOf(el);
    if (!ring || ring.length < 3) continue;
    if (pointInPolygon([point.x, point.y], ring)) return { el, ring, index: i };
  }
  return null;
}

// The outline the Fill tool would paint for a click at `point` (what the hover tints), or null.
export function previewRing({ elements, raster, point } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  if (!point || !finite(point.x) || !finite(point.y)) return null;
  const hit = filledAt(list, point);
  if (hit && isFillElement(hit.el)) return hit.ring;
  const region = regionAt(raster, point);
  if (region.error) return null;
  if (region.open) return hit ? hit.ring : null;
  if (hit && region.area >= FILL_MIN_SHARE * ringArea(hit.ring)) return hit.ring;
  return region.points;
}

export function fillElement(points, { color, newId, frameId = null } = {}) {
  const ring = [...points.map((p) => [p[0], p[1]]), [points[0][0], points[0][1]]];
  return newElement("line", {
    ...withAbsPoints(null, ring), angle: 0, strokeColor: "transparent", backgroundColor: color, fillStyle: "solid",
    strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, groupIds: [], frameId,
    customData: { plexus: { fill: true } },
  }, { newId });
}

// What a click with the Fill tool does. { error } | { recolour: el, patch } | { added: el, at: index to insert at }.
// `raster` is optional (a cache); it is built from `elements` and `appState` otherwise.
export function planFillClick({ elements, appState, point, color, newId, raster } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  if (!point || !finite(point.x) || !finite(point.y)) return { error: "Click inside the drawing" };
  if (!parseColor(color)) return { error: "Pick a fill colour first" };
  const hit = filledAt(list, point);
  const recolour = (h) => {
    const patch = h.el.backgroundColor === color ? null : { backgroundColor: color };
    return patch ? { recolour: h.el, patch } : { error: "Already that colour" };
  };
  if (hit && isFillElement(hit.el)) return recolour(hit);
  const rast = raster ?? prepareRaster(list, appState);
  if (!rast) return { error: "Open a drawing first" };
  const region = regionAt(rast, point, { touching: true });
  if (region.error) return { error: region.error };
  if (region.open) return hit ? recolour(hit) : { error: "That area is not closed" };
  if (hit && region.area >= FILL_MIN_SHARE * ringArea(hit.ring)) return recolour(hit);
  let lowest = -1;
  list.forEach((el, i) => { if (region.touching.has(el.id) && lowest < 0) lowest = i; });
  let at = Math.max(lowest, 0);
  let frameId = lowest >= 0 ? list[lowest].frameId ?? null : null;
  const above = filledAt(list, point);
  if (above && above.index >= at) at = above.index + 1;
  if (lowest < 0) frameId = null;
  return { added: fillElement(region.points, { color, newId, frameId }), at, area: region.area };
}

// `current` with the new element inserted at `at` (clamped).
export function insertAt(current, element, at) {
  const out = [...current];
  out.splice(Math.min(Math.max(0, at), out.length), 0, element);
  return out;
}

// `current` with the patch applied to one element, version bumped.
export function patchOne(current, id, patch) {
  return current.map((el) => (el.id === id ? bump(el, patch) : el));
}

// Colour of one canvas pixel as "#rrggbb", or null when it is blank (alpha 0) or cannot be read.
export function sampleHex(ctx, x, y) {
  try {
    const d = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
    if (!d || d.length < 4 || d[3] === 0) return null;
    return `#${[d[0], d[1], d[2]].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  } catch { return null; }
}
