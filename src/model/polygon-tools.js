// Polygon maths for the shapes pack: element outlines, a boolean clipper, hole bridging. Pure: no DOM, no Roam.
// A ring is an array of [x, y] with no repeated closing point. A region is an array of rings, outer rings with a
// positive shoelace area and holes with a negative one, so the interior is always on the left of every edge.
//
// The clipper nodes both regions against each other (every crossing, touch and overlap becomes a shared vertex),
// classifies each piece of edge as inside, outside or shared with the other region, keeps the pieces the operation
// needs and links them into rings. Shared edges and shared vertices are handled exactly, not by nudging.
import { absPoints, rotatePoint, withAbsPoints } from "./elements.js";

const TAU = Math.PI * 2;
const finite = (n) => Number.isFinite(n);

export const signedArea = (ring) => {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
};

export const regionArea = (rings) => rings.reduce((sum, ring) => sum + signedArea(ring), 0);

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const pointInRegion = (p, rings) => {
  let inside = false;
  for (const ring of rings) if (pointInRing(p, ring)) inside = !inside;
  return inside;
};

export function ringBounds(ring) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

// Drops repeated points, points on the straight line between their neighbours and spikes. [] when nothing is left.
export function cleanRing(ring, tol = 1e-9) {
  let cur = ring.filter((p) => finite(p[0]) && finite(p[1]));
  let changed = true;
  while (changed && cur.length >= 3) {
    changed = false;
    const n = cur.length;
    const out = [];
    for (let i = 0; i < n; i++) {
      const p = cur[(i + n - 1) % n];
      const c = cur[i];
      const q = cur[(i + 1) % n];
      if (Math.abs(c[0] - p[0]) <= tol && Math.abs(c[1] - p[1]) <= tol) { changed = true; continue; }
      const cr = (c[0] - p[0]) * (q[1] - c[1]) - (c[1] - p[1]) * (q[0] - c[0]);
      if (Math.abs(cr) <= tol * Math.hypot(q[0] - p[0], q[1] - p[1])) { changed = true; continue; }
      out.push(c);
    }
    cur = out;
  }
  return cur.length >= 3 ? cur : [];
}

// A single outline as a region: tidy, positive winding, nothing for a sliver.
export function orientRing(ring, tol = 1e-9) {
  const clean = cleanRing(ring, tol);
  if (clean.length < 3) return [];
  const area = signedArea(clean);
  if (!finite(area) || Math.abs(area) < 1e-12) return [];
  return [area < 0 ? clean.slice().reverse() : clean];
}

function segmentsCrossStrict(a, b, c, d) {
  const o1 = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const o2 = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
  const o3 = (d[0] - c[0]) * (a[1] - c[1]) - (d[1] - c[1]) * (a[0] - c[0]);
  const o4 = (d[0] - c[0]) * (b[1] - c[1]) - (d[1] - c[1]) * (b[0] - c[0]);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

// True when two edges that are not neighbours cross: the clipper needs simple outlines.
export function ringSelfIntersects(ring) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCrossStrict(a, b, ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

// A hash of two cell numbers; a clash only adds a candidate that the coordinate test then rejects.
const cellKey = (i, j) => (Math.imul(i | 0, 73856093) ^ Math.imul(j | 0, 19349663)) | 0;

// Vertex table: points closer than tol share one id, so shared corners stay shared.
function makeVertices(tol) {
  const pts = [];
  const cells = new Map();
  const add = (x, y) => {
    const ci = Math.floor(x / tol);
    const cj = Math.floor(y / tol);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const list = cells.get(cellKey(ci + di, cj + dj));
        if (!list) continue;
        for (const id of list) {
          if (Math.abs(pts[id][0] - x) <= tol && Math.abs(pts[id][1] - y) <= tol) return id;
        }
      }
    }
    const id = pts.length;
    pts.push([x, y]);
    const key = cellKey(ci, cj);
    const list = cells.get(key);
    if (list) list.push(id);
    else cells.set(key, [id]);
    return id;
  };
  return { pts, add };
}

function boundsOf(regions) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const rings of regions) {
    for (const ring of rings) {
      const b = ringBounds(ring);
      if (b.minX < minX) minX = b.minX;
      if (b.minY < minY) minY = b.minY;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.maxY > maxY) maxY = b.maxY;
    }
  }
  return { minX, minY, maxX, maxY };
}

// op: "union" | "intersect" | "difference" (a minus b) | "xor". Both regions must be oriented (see orientRing).
export function clipRegions(regionA, regionB, op, { minArea = 1e-9 } = {}) {
  const A = regionA.filter((r) => r.length >= 3);
  const B = regionB.filter((r) => r.length >= 3);
  const copy = (rings) => rings.map((r) => r.map((p) => [p[0], p[1]]));
  if (!A.length) return op === "union" || op === "xor" ? copy(B) : [];
  if (!B.length) return op === "intersect" ? [] : copy(A);

  const all = boundsOf([A, B]);
  const diag = Math.hypot(all.maxX - all.minX, all.maxY - all.minY);
  const tol = 1e-9 * Math.max(diag, 1);
  const verts = makeVertices(tol);

  const segs = [];
  const special = new Set();
  const seen = [new Set(), new Set()];
  const addRegion = (rings, src) => {
    for (const ring of rings) {
      const ids = [];
      for (const p of ring) {
        const id = verts.add(p[0], p[1]);
        seen[src].add(id);
        if (!ids.length || ids[ids.length - 1] !== id) ids.push(id);
      }
      while (ids.length > 1 && ids[0] === ids[ids.length - 1]) ids.pop();
      for (let i = 0; i < ids.length; i++) {
        const a = ids[i];
        const b = ids[(i + 1) % ids.length];
        if (a !== b) segs.push({ a, b, src, splits: null });
      }
    }
  };
  addRegion(A, 0);
  addRegion(B, 1);
  for (const id of seen[0]) if (seen[1].has(id)) special.add(id);
  const split = (seg, t, v) => { (seg.splits ??= []).push({ t, v }); special.add(v); };

  const pts = verts.pts;
  const segsA = segs.filter((s) => s.src === 0);
  const segsB = segs.filter((s) => s.src === 1);
  const box = (list) => {
    const out = new Float64Array(list.length * 4);
    list.forEach((s, k) => {
      const p = pts[s.a];
      const q = pts[s.b];
      out[k * 4] = Math.min(p[0], q[0]) - tol;
      out[k * 4 + 1] = Math.min(p[1], q[1]) - tol;
      out[k * 4 + 2] = Math.max(p[0], q[0]) + tol;
      out[k * 4 + 3] = Math.max(p[1], q[1]) + tol;
    });
    return out;
  };
  const boxA = box(segsA);
  const boxB = box(segsB);

  for (let i = 0; i < segsA.length; i++) {
    const sa = segsA[i];
    const aMinX = boxA[i * 4];
    const aMinY = boxA[i * 4 + 1];
    const aMaxX = boxA[i * 4 + 2];
    const aMaxY = boxA[i * 4 + 3];
    const p1 = pts[sa.a];
    const p2 = pts[sa.b];
    const d1x = p2[0] - p1[0];
    const d1y = p2[1] - p1[1];
    const len1 = Math.hypot(d1x, d1y);
    for (let j = 0; j < segsB.length; j++) {
      const k4 = j * 4;
      if (boxB[k4] > aMaxX || boxB[k4 + 2] < aMinX || boxB[k4 + 1] > aMaxY || boxB[k4 + 3] < aMinY) continue;
      const sb = segsB[j];
      const p3 = pts[sb.a];
      const p4 = pts[sb.b];
      const d2x = p4[0] - p3[0];
      const d2y = p4[1] - p3[1];
      const len2 = Math.hypot(d2x, d2y);
      const denom = d1x * d2y - d1y * d2x;
      if (Math.abs(denom) <= 1e-12 * len1 * len2) {
        // Parallel: only a shared stretch matters. Each endpoint that lands inside the other edge splits it.
        const off = Math.abs((p3[0] - p1[0]) * d1y - (p3[1] - p1[1]) * d1x) / len1;
        if (off > tol) continue;
        const along = (p, o, dx, dy, len) => ((p[0] - o[0]) * dx + (p[1] - o[1]) * dy) / (len * len);
        const te1 = tol / len1;
        const te2 = tol / len2;
        for (const v of [sb.a, sb.b]) {
          const t = along(pts[v], p1, d1x, d1y, len1);
          if (t > te1 && t < 1 - te1) split(sa, t, v);
        }
        for (const v of [sa.a, sa.b]) {
          const u = along(pts[v], p3, d2x, d2y, len2);
          if (u > te2 && u < 1 - te2) split(sb, u, v);
        }
        continue;
      }
      const ex = p3[0] - p1[0];
      const ey = p3[1] - p1[1];
      const t = (ex * d2y - ey * d2x) / denom;
      const u = (ex * d1y - ey * d1x) / denom;
      const te1 = tol / len1;
      const te2 = tol / len2;
      if (t < -te1 || t > 1 + te1 || u < -te2 || u > 1 + te2) continue;
      const v1 = t <= te1 ? sa.a : t >= 1 - te1 ? sa.b : -1;
      const v2 = u <= te2 ? sb.a : u >= 1 - te2 ? sb.b : -1;
      if (v1 >= 0 && v2 >= 0) continue;
      if (v1 >= 0) { split(sb, u, v1); continue; }
      if (v2 >= 0) { split(sa, t, v2); continue; }
      const v = verts.add(p1[0] + t * d1x, p1[1] + t * d1y);
      split(sa, t, v);
      split(sb, u, v);
    }
  }

  const edges = [];
  for (const s of segs) {
    const chain = [s.a];
    if (s.splits) {
      s.splits.sort((x, y) => x.t - y.t);
      for (const { v } of s.splits) if (v !== chain[chain.length - 1] && v !== s.b) chain.push(v);
    }
    if (chain[chain.length - 1] !== s.b) chain.push(s.b);
    for (let k = 0; k + 1 < chain.length; k++) edges.push({ u: chain[k], v: chain[k + 1], src: s.src, keep: false, flip: false });
  }

  const nv = pts.length + 1;
  const shared = new Map();
  for (const e of edges) {
    const key = Math.min(e.u, e.v) * nv + Math.max(e.u, e.v);
    const slot = shared.get(key);
    if (slot) slot.push(e);
    else shared.set(key, [e]);
  }

  const bA = boundsOf([A]);
  const bB = boundsOf([B]);
  const inside = (p, other, b) => {
    if (p[0] < b.minX || p[0] > b.maxX || p[1] < b.minY || p[1] > b.maxY) return false;
    return pointInRegion(p, other);
  };

  let prev = null;
  for (const e of edges) {
    const key = Math.min(e.u, e.v) * nv + Math.max(e.u, e.v);
    const group = shared.get(key);
    const mate = group.find((o) => o !== e && o.src !== e.src);
    if (mate) {
      // One edge lies on both outlines. Same direction: both interiors are on the same side.
      const same = mate.u === e.u;
      if (e.src === 1) continue;
      if (op === "union" || op === "intersect") e.keep = same;
      else if (op === "difference") e.keep = !same;
      continue;
    }
    const p = pts[e.u];
    const q = pts[e.v];
    let isIn;
    // Along a run of original vertices nothing crosses, so the answer carries over from the previous piece.
    if (prev && prev.src === e.src && prev.v === e.u && prev.isIn !== undefined && !special.has(e.u)) isIn = prev.isIn;
    else {
      const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      isIn = e.src === 0 ? inside(mid, B, bB) : inside(mid, A, bA);
    }
    e.isIn = isIn;
    prev = e;
    if (op === "union") e.keep = !isIn;
    else if (op === "intersect") e.keep = isIn;
    else if (op === "difference") {
      if (e.src === 0) e.keep = !isIn;
      else { e.keep = isIn; e.flip = true; }
    } else {
      e.keep = true;
      e.flip = isIn;
    }
  }

  const out = new Map();
  const kept = [];
  for (const e of edges) {
    if (!e.keep) continue;
    const edge = e.flip ? { u: e.v, v: e.u, used: false } : { u: e.u, v: e.v, used: false };
    kept.push(edge);
    const list = out.get(edge.u);
    if (list) list.push(edge);
    else out.set(edge.u, [edge]);
  }

  const rings = [];
  for (const first of kept) {
    if (first.used) continue;
    first.used = true;
    const ids = [first.u];
    let prev = first.u;
    let cur = first.v;
    let guard = kept.length + 2;
    while (cur !== first.u && guard-- > 0) {
      ids.push(cur);
      const options = (out.get(cur) ?? []).filter((c) => !c.used);
      if (!options.length) break;
      let best = options[0];
      if (options.length > 1) {
        const bx = pts[prev][0] - pts[cur][0];
        const by = pts[prev][1] - pts[cur][1];
        let bestAngle = Infinity;
        for (const c of options) {
          const dx = pts[c.v][0] - pts[cur][0];
          const dy = pts[c.v][1] - pts[cur][1];
          let cw = -Math.atan2(bx * dy - by * dx, bx * dx + by * dy);
          if (cw <= 1e-12) cw += TAU;
          if (cw < bestAngle) { bestAngle = cw; best = c; }
        }
      }
      best.used = true;
      prev = cur;
      cur = best.v;
    }
    if (cur !== first.u) continue;
    const ring = cleanRing(ids.map((id) => [pts[id][0], pts[id][1]]), tol);
    if (ring.length >= 3 && Math.abs(signedArea(ring)) >= minArea) rings.push(ring);
  }
  return rings;
}

// Fold a list of outlines (bottom to top) into one region.
export function combineRings(rings, op, opts) {
  const regions = rings.map((r) => orientRing(r));
  if (regions.some((r) => !r.length)) return [];
  const clip = (a, b, how) => clipRegions(a, b, how, opts);
  if (op === "subtract") {
    if (regions.length < 2) return regions[0] ?? [];
    let body = regions[0];
    for (let i = 1; i < regions.length - 1; i++) body = clip(body, regions[i], "union");
    return clip(body, regions[regions.length - 1], "difference");
  }
  const how = op === "exclude" ? "xor" : op;
  let acc = regions[0] ?? [];
  for (let i = 1; i < regions.length; i++) {
    acc = clip(acc, regions[i], how);
    if (!acc.length && how === "intersect") return [];
  }
  return acc;
}

function holeBridge(ring, hole, others) {
  let m = 0;
  for (let i = 1; i < hole.length; i++) if (hole[i][0] > hole[m][0]) m = i;
  const M = hole[m];
  const order = ring.map((p, i) => i).sort((a, b) => Math.hypot(ring[a][0] - M[0], ring[a][1] - M[1]) - Math.hypot(ring[b][0] - M[0], ring[b][1] - M[1]));
  const clear = (P) => {
    const eps = 1e-9 * Math.max(1, Math.hypot(P[0] - M[0], P[1] - M[1]));
    const edgesClear = (poly) => {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        if (segmentsCrossStrict(M, P, a, b)) return false;
      }
      return true;
    };
    const nearSeg = (poly) => {
      const dx = P[0] - M[0];
      const dy = P[1] - M[1];
      const len2 = dx * dx + dy * dy;
      if (len2 === 0) return true;
      for (const q of poly) {
        const t = ((q[0] - M[0]) * dx + (q[1] - M[1]) * dy) / len2;
        if (t <= 1e-9 || t >= 1 - 1e-9) continue;
        if (Math.abs((q[0] - M[0]) * dy - (q[1] - M[1]) * dx) / Math.sqrt(len2) <= eps) return true;
      }
      return false;
    };
    for (const poly of [ring, hole, ...others]) if (!edgesClear(poly) || nearSeg(poly)) return false;
    const mid = [(M[0] + P[0]) / 2, (M[1] + P[1]) / 2];
    if (!pointInRing(mid, ring) || pointInRing(mid, hole)) return false;
    return !others.some((o) => pointInRing(mid, o));
  };
  for (const idx of order) if (clear(ring[idx])) return { idx, m };
  return null;
}

// A region as separate outlines, each outer ring with its holes joined in by a zero-width bridge so every outline is
// one closed point list. A hole that cannot be reached is dropped (it stays filled).
export function regionToOutlines(region) {
  const outers = [];
  const holes = [];
  for (const ring of region) (signedArea(ring) >= 0 ? outers : holes).push(ring);
  const owned = outers.map(() => []);
  for (const hole of holes) {
    let best = -1;
    let bestArea = Infinity;
    outers.forEach((outer, i) => {
      const area = Math.abs(signedArea(outer));
      if (area < bestArea && pointInRing(hole[0], outer)) { best = i; bestArea = area; }
    });
    if (best >= 0) owned[best].push(hole);
  }
  return outers.map((outer, i) => {
    let ring = outer.slice();
    const list = owned[i].slice().sort((a, b) => Math.max(...b.map((p) => p[0])) - Math.max(...a.map((p) => p[0])));
    list.forEach((hole, k) => {
      const bridge = holeBridge(ring, hole, list.slice(k + 1));
      if (!bridge) return;
      const { idx, m } = bridge;
      const loop = [];
      for (let s = 0; s <= hole.length; s++) loop.push(hole[(m + s) % hole.length]);
      ring = [...ring.slice(0, idx + 1), ...loop, ring[idx], ...ring.slice(idx + 1)];
    });
    return ring;
  });
}

// Outline points of a rounded rectangle: six points per corner.
export function roundedRectRing(x, y, w, h, r, perCorner = 6) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rad <= 0) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const corners = [[x + w - rad, y + rad, -Math.PI / 2], [x + w - rad, y + h - rad, 0], [x + rad, y + h - rad, Math.PI / 2], [x + rad, y + rad, Math.PI]];
  const out = [];
  for (const [cx, cy, start] of corners) {
    for (let k = 0; k < perCorner; k++) {
      const a = start + ((Math.PI / 2) * k) / (perCorner - 1);
      out.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
    }
  }
  return out;
}

export function ellipseRing(cx, cy, rx, ry, count = 48) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const a = (TAU * i) / count;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

// Corner radius of a rectangle with `roundness` (Excalidraw: legacy and proportional 25 percent, adaptive capped).
export function cornerRadius(el) {
  const r = el?.roundness;
  if (!r) return 0;
  const side = Math.min(Math.abs(el.width || 0), Math.abs(el.height || 0));
  if (r.type === 3) {
    const fixed = finite(r.value) && r.value > 0 ? r.value : 32;
    return side <= fixed / 0.25 ? side * 0.25 : fixed;
  }
  return side * 0.25;
}

export function isClosedLine(el) {
  if (el?.type !== "line" && el?.type !== "freedraw") return false;
  const pts = absPoints(el);
  if (pts.length < 3) return false;
  if (el.polygon === true) return true;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const gap = Math.hypot(first[0] - last[0], first[1] - last[1]);
  if (pts.length < 4 && gap > 1e-6) return false;
  if (el.type === "line") return gap <= 1e-6;
  const b = ringBounds(pts);
  return gap <= Math.max(1e-6, 0.02 * Math.hypot(b.maxX - b.minX, b.maxY - b.minY));
}

// ---- true curve sampling (SCR-63) ----

// Chord tolerance (scene px) for curve sampling: a curve's polygon stays within this distance of the drawn outline.
export const CURVE_TOLERANCE = 0.5;
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.ceil(v)));

// Segments for an arc of `radius` swept through `angle` radians so the chord error stays under `tol`.
export function arcSegments(radius, angle = TAU, tol = CURVE_TOLERANCE, { min = 4, max = 256 } = {}) {
  const r = Math.abs(radius);
  if (!(r > tol) || !finite(angle)) return min;
  const step = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tol / r)));
  return clampInt(Math.abs(angle) / (step || 1e-3), min, max);
}

// Points along a quadratic Bezier from p0 (excluded) to p2 (included) with control c.
function quadPoints(p0, c, p2, n) {
  const out = [];
  for (let i = 1; i <= n; i += 1) {
    const t = i / n;
    const u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * c[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * p2[1]]);
  }
  return out;
}

// A polygon with each vertex rounded the way Excalidraw draws it: the corner is a quadratic curve whose control point is
// the vertex, from `cut(prev)` to `cut(next)` along the two edges. cuts: [fx, fy] fractions of each edge, per vertex.
function roundCorners(verts, cuts, tol) {
  const n = verts.length;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const v = verts[i];
    const prev = verts[(i + n - 1) % n];
    const next = verts[(i + 1) % n];
    const [fx, fy] = cuts[i];
    const a = [v[0] + fx * (prev[0] - v[0]), v[1] + fy * (prev[1] - v[1])];
    const b = [v[0] + fx * (next[0] - v[0]), v[1] + fy * (next[1] - v[1])];
    const reach = Math.max(Math.hypot(a[0] - v[0], a[1] - v[1]), Math.hypot(b[0] - v[0], b[1] - v[1]));
    const segs = arcSegments(reach, Math.PI / 2, tol, { min: 6, max: 48 });
    out.push(a, ...quadPoints(a, v, b, segs));
  }
  return cleanRing(out);
}

// Excalidraw's rounded rectangle: straight sides and a quadratic curve at each corner (control point on the corner).
export function roundedRectCurveRing(x, y, w, h, r, tol = CURVE_TOLERANCE) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  const verts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  if (rad <= 0 || !(w > 0) || !(h > 0)) return verts;
  return roundCorners(verts, verts.map(() => [rad / w, rad / h]), tol);
}

// Excalidraw's diamond corner radius for one half-extent (legacy and proportional 25 percent, adaptive capped at 32).
function diamondRadius(extent, roundness) {
  if (roundness?.type === 3) {
    const fixed = finite(roundness.value) && roundness.value > 0 ? roundness.value : 32;
    return extent <= fixed / 0.25 ? extent * 0.25 : fixed;
  }
  return extent * 0.25;
}

// A diamond's outline, its corners rounded as Excalidraw draws them when `roundness` is set.
export function diamondRing(x, y, w, h, roundness = null, tol = CURVE_TOLERANCE) {
  const verts = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
  if (!roundness || !(w > 0) || !(h > 0)) return verts;
  const fx = Math.min(0.5, diamondRadius(w / 2, roundness) / (w / 2));
  const fy = Math.min(0.5, diamondRadius(h / 2, roundness) / (h / 2));
  return roundCorners(verts, verts.map(() => [fx, fy]), tol);
}

// An ellipse sampled densely enough for its size: the chord error stays under `tol`.
export function smoothEllipseRing(cx, cy, rx, ry, tol = CURVE_TOLERANCE) {
  return ellipseRing(cx, cy, rx, ry, Math.max(24, arcSegments(Math.max(Math.abs(rx), Math.abs(ry)), TAU, tol, { min: 24, max: 360 })));
}

// Dense points along the Catmull-Rom spline Excalidraw draws through a curved (round) line's points. `closed` wraps the
// spline back to its first point; the result has no repeated closing point when closed.
export function catmullRomRing(pts, closed = true, tol = CURVE_TOLERANCE) {
  const base = closed && pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 1e-6 ? pts.slice(0, -1) : pts;
  const n = base.length;
  if (n < 3) return base.map((p) => [p[0], p[1]]);
  const at = (i) => (closed ? base[((i % n) + n) % n] : base[Math.min(n - 1, Math.max(0, i))]);
  const out = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i += 1) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    const len = Math.hypot(c1[0] - p1[0], c1[1] - p1[1]) + Math.hypot(c2[0] - c1[0], c2[1] - c1[1]) + Math.hypot(p2[0] - c2[0], p2[1] - c2[1]);
    const steps = clampInt(Math.sqrt(len / Math.max(tol, 1e-3)), 2, 64);
    out.push([p1[0], p1[1]]);
    for (let s = 1; s < steps; s += 1) {
      const t = s / steps;
      const u = 1 - t;
      const b0 = u * u * u;
      const b1 = 3 * u * u * t;
      const b2 = 3 * u * t * t;
      const b3 = t * t * t;
      out.push([b0 * p1[0] + b1 * c1[0] + b2 * c2[0] + b3 * p2[0], b0 * p1[1] + b1 * c1[1] + b2 * c2[1] + b3 * p2[1]]);
    }
  }
  if (!closed) out.push([base[n - 1][0], base[n - 1][1]]);
  return out;
}

// A closed shape as a ring in scene coordinates with its rotation applied, or null when it is not a closed shape.
// Curves are sampled as drawn (SCR-63): rounded corners as Excalidraw's quadratic corners, ellipses densely enough for
// their size, and a curved (round) closed line along its spline rather than through its control points.
export function elementToRing(el, { tolerance = CURVE_TOLERANCE } = {}) {
  if (!el || el.isDeleted) return null;
  const w = el.width || 0;
  const h = el.height || 0;
  const x = el.x || 0;
  const y = el.y || 0;
  let ring = null;
  if (el.type === "rectangle") ring = roundedRectCurveRing(x, y, w, h, cornerRadius(el), tolerance);
  else if (el.type === "diamond") ring = diamondRing(x, y, w, h, el.roundness ?? null, tolerance);
  else if (el.type === "ellipse") ring = smoothEllipseRing(x + w / 2, y + h / 2, w / 2, h / 2, tolerance);
  else if (isClosedLine(el)) {
    ring = absPoints(el);
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (ring.length > 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) <= Math.max(1e-6, 0.02 * Math.hypot(w, h))) ring = ring.slice(0, -1);
    if (el.type === "line" && el.roundness && ring.length >= 3) ring = catmullRomRing(ring, true, tolerance);
  }
  if (!ring || ring.length < 3) return null;
  const angle = el.angle || 0;
  if (angle) {
    const c = [x + w / 2, y + h / 2];
    ring = ring.map((p) => rotatePoint(p, c, angle));
  }
  return ring.every((p) => finite(p[0]) && finite(p[1])) ? ring : null;
}

// Closed point list for a line element: the ring's first point is the origin and the list ends where it began.
export function ringToLine(ring) {
  const [x0, y0] = ring[0];
  const points = ring.map(([px, py]) => [px - x0, py - y0]);
  points.push([0, 0]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { x: x0, y: y0, points, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

// ---- pie wedges and ellipse arcs with angle handles (FORK-25) ----

export const ARC_KEY = "plexusArc";
const DEG = Math.PI / 180;
const norm360 = (d) => ((d % 360) + 360) % 360;
const clampSweep = (d) => Math.min(359, Math.max(1, d));

function arcBox(pts) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of pts) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

const onArc = (d, deg) => {
  const a = deg * DEG;
  const local = [d.rx * Math.cos(a), d.ry * Math.sin(a)];
  const p = [d.cx + local[0], d.cy + local[1]];
  return d.rot ? rotatePoint(p, [d.cx, d.cy], d.rot) : p;
};

// A clean arc description: { kind: "pie" | "arc", cx, cy, rx, ry, startDeg, sweepDeg, rot, closed }, or null.
export function normalArc(raw) {
  if (!raw || typeof raw !== "object") return null;
  const d = {
    kind: raw.kind === "arc" ? "arc" : "pie",
    cx: Number(raw.cx), cy: Number(raw.cy), rx: Math.abs(Number(raw.rx)), ry: Math.abs(Number(raw.ry)),
    startDeg: norm360(Number(raw.startDeg)), sweepDeg: clampSweep(Number(raw.sweepDeg)),
    rot: finite(Number(raw.rot)) ? Number(raw.rot) : 0, closed: raw.kind === "arc" ? raw.closed !== false : true,
  };
  return [d.cx, d.cy, d.rx, d.ry, d.startDeg, d.sweepDeg].every(finite) && d.rx > 0 && d.ry > 0 ? d : null;
}

// Absolute points of an arc: a pie runs centre, rim, centre; a closed arc runs along the rim and back along the chord;
// an open arc is the rim only. One point every 3 degrees or so.
export function arcAbsPoints(raw) {
  const d = normalArc(raw);
  if (!d) return null;
  const steps = Math.max(2, Math.ceil(d.sweepDeg / 3));
  const rim = [];
  for (let i = 0; i <= steps; i += 1) rim.push(onArc(d, d.startDeg + (d.sweepDeg * i) / steps));
  if (d.kind === "pie") return [[d.cx, d.cy], ...rim, [d.cx, d.cy]];
  return d.closed ? [...rim, [...rim[0]]] : rim;
}

// Line patch (position, points, size, no rotation) plus the stored description for an arc.
export function arcPatch(el, raw) {
  const d = normalArc(raw);
  const pts = d ? arcAbsPoints(d) : null;
  if (!pts || !pts.every((p) => finite(p[0]) && finite(p[1]))) return null;
  const box = arcBox(pts);
  const data = el?.customData && typeof el.customData === "object" ? el.customData : {};
  return { ...withAbsPoints(el ?? {}, pts), angle: 0, customData: { ...data, [ARC_KEY]: { ...d, box } } };
}

// The arc a line stands for, followed through any move, resize or rotation made since it was drawn. Reads
// customData.plexusArc, or the older customData.plexus.pie of a Pie wedge. null for any other element.
export function arcOf(el) {
  if (!el || el.type !== "line" || el.isDeleted || !Array.isArray(el.points) || el.points.length < 3) return null;
  let stored = el.customData?.[ARC_KEY];
  let d = normalArc(stored);
  if (!d) {
    const pie = el.customData?.plexus?.pie;
    if (!pie) return null;
    d = normalArc({ kind: "pie", cx: pie.cx, cy: pie.cy, rx: pie.rx, ry: pie.ry, startDeg: pie.start, sweepDeg: pie.sweep, rot: pie.rot ?? 0 });
    if (!d) return null;
    stored = { box: arcBox(arcAbsPoints(d)) };
  }
  const box0 = stored?.box;
  const now = arcBox(absPoints(el));
  if (box0 && box0.w > 1e-9 && box0.h > 1e-9 && now.w > 1e-9 && now.h > 1e-9) {
    const sx = now.w / box0.w;
    const sy = now.h / box0.h;
    d = { ...d, cx: now.x + (d.cx - box0.x) * sx, cy: now.y + (d.cy - box0.y) * sy, rx: d.rx * sx, ry: d.ry * sy };
  } else if (box0) {
    d = { ...d, cx: d.cx + now.x - box0.x, cy: d.cy + now.y - box0.y };
  }
  const angle = finite(el.angle) ? el.angle : 0;
  if (angle) {
    const pivot = [now.x + now.w / 2, now.y + now.h / 2];
    const [cx, cy] = rotatePoint([d.cx, d.cy], pivot, angle);
    d = { ...d, cx, cy, rot: d.rot + angle };
  }
  return d;
}

// Where the angle handles sit: on the rim at the start and at the end of the sweep, plus the centre.
export function arcHandles(raw) {
  const d = normalArc(raw);
  if (!d) return null;
  return { center: [d.cx, d.cy], start: onArc(d, d.startDeg), end: onArc(d, d.startDeg + d.sweepDeg) };
}

// The ellipse's own angle (degrees, 0 to the right, clockwise on screen) of a scene point.
export function arcAngleAt(raw, point) {
  const d = normalArc(raw);
  if (!d || !finite(point?.[0]) || !finite(point?.[1])) return null;
  const p = d.rot ? rotatePoint(point, [d.cx, d.cy], -d.rot) : point;
  const a = Math.atan2((p[1] - d.cy) / d.ry, (p[0] - d.cx) / d.rx) / DEG;
  return norm360(a);
}

// The arc after dragging its "start" or "end" handle to `point`: start moves and the end stays put, or the sweep follows
// the end. Angles snap to whole degrees, or to `snap` degrees when given (Shift: 15).
export function dragArc(raw, which, point, { snap = 1 } = {}) {
  const d = normalArc(raw);
  const at = d ? arcAngleAt(d, point) : null;
  if (at == null) return null;
  const step = finite(snap) && snap > 0 ? snap : 1;
  const angle = norm360(Math.round(at / step) * step);
  if (which === "start") {
    const end = d.startDeg + d.sweepDeg;
    return { ...d, startDeg: angle, sweepDeg: clampSweep(norm360(end - angle) || 360) };
  }
  if (which === "end") return { ...d, sweepDeg: clampSweep(norm360(angle - d.startDeg) || 360) };
  return null;
}

// The description for one piece of a split ellipse (absolute points along the rim, then back to the first point when
// `closed`). null when the piece does not follow the ellipse.
export function arcFromPiece(ellipse, piecePoints, closed = true) {
  if (!ellipse || !(ellipse.width > 0) || !(ellipse.height > 0) || !Array.isArray(piecePoints) || piecePoints.length < 3) return null;
  const base = { kind: "arc", cx: ellipse.x + ellipse.width / 2, cy: ellipse.y + ellipse.height / 2, rx: ellipse.width / 2, ry: ellipse.height / 2, startDeg: 0, sweepDeg: 90, rot: finite(ellipse.angle) ? ellipse.angle : 0, closed };
  const rim = closed ? piecePoints.slice(0, -1) : piecePoints;
  const a0 = arcAngleAt(base, rim[0]);
  const a1 = arcAngleAt(base, rim[rim.length - 1]);
  if (a0 == null || a1 == null) return null;
  const sweep = norm360(a1 - a0) || 360;
  return normalArc({ ...base, startDeg: a0, sweepDeg: sweep });
}
