import { BINDING_GAP, isConnectable, outlinePoint } from "./connector-tools.js";
import { bump, centerOf, newElement, removeElement, withAbsPoints } from "./elements.js";
import { placeBound, relayoutText } from "./text-tools.js";
import {
  FILL_STYLES, closeLinePatch, finitePoints, isClosedPoints, lineFromPoints, pathLength, rotatedAbsPoints, shapeOutline, simplify, splineSample, styleOf,
} from "./line-tools.js";

// Pure geometry for the Sketch pack: stroke recogniser, region (face) finder, handwriting tidy. Nothing here touches the
// scene or the DOM, and no input element is mutated. Points are [x, y] in scene units.

export { FILL_STYLES };

const EPS = 1e-9;
const finite = Number.isFinite;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function boundsLoop(pts) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const p of pts) {
    if (p[0] < x1) x1 = p[0];
    if (p[0] > x2) x2 = p[0];
    if (p[1] < y1) y1 = p[1];
    if (p[1] > y2) y2 = p[1];
  }
  return [x1, y1, x2, y2];
}

// ---- recogniser -----------------------------------------------------------------------------------------------------

const RES = 64;
const MAX_RESIDUAL = 0.08;
const CLOSED_GAP = 0.15;

// n points evenly spaced along the polyline by arc length, both ends kept exactly. null for a path with no length.
export function resampleN(pts, n = RES) {
  const m = pts.length;
  if (m < 2 || n < 2) return null;
  const cum = new Float64Array(m);
  for (let i = 1; i < m; i += 1) cum[i] = cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const total = cum[m - 1];
  if (!(total > EPS)) return null;
  const out = new Array(n);
  out[0] = [pts[0][0], pts[0][1]];
  let j = 1;
  for (let k = 1; k < n - 1; k += 1) {
    const target = (total * k) / (n - 1);
    while (j < m - 1 && cum[j] < target) j += 1;
    const seg = cum[j] - cum[j - 1];
    const t = seg > EPS ? (target - cum[j - 1]) / seg : 0;
    out[k] = [pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * t, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * t];
  }
  out[n - 1] = [pts[m - 1][0], pts[m - 1][1]];
  return { pts: out, total };
}

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 < EPS ? 0 : clamp(((px - ax) * dx + (py - ay) * dy) / l2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const ramanujan = (a, b) => Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));

// Fit a rectangle, diamond or ellipse with its axes turned by theta: extents give the box, the mean distance of the
// points to the candidate outline (over a quarter of its perimeter) gives the residual.
function boxAt(kind, pts, theta) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  const n = pts.length;
  const us = new Float64Array(n);
  const vs = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const u = pts[i][0] * c + pts[i][1] * s;
    const v = -pts[i][0] * s + pts[i][1] * c;
    us[i] = u;
    vs[i] = v;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const a = (maxU - minU) / 2;
  const b = (maxV - minV) / 2;
  if (!(a > EPS) || !(b > EPS)) return null;
  const cu = (minU + maxU) / 2;
  const cv = (minV + maxV) / 2;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const x = us[i] - cu;
    const y = vs[i] - cv;
    let d;
    if (kind === "rectangle") {
      const qx = Math.abs(x) - a;
      const qy = Math.abs(y) - b;
      d = Math.abs(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0));
    } else if (kind === "diamond") {
      const ax = Math.abs(x);
      const ay = Math.abs(y);
      d = segDist(ax, ay, a, 0, 0, b);
    } else {
      const g = Math.sqrt((x / a) ** 2 + (y / b) ** 2);
      if (g < 1e-9) d = Math.min(a, b);
      else {
        const grad = Math.hypot(x / (a * a), y / (b * b)) / g;
        d = grad > EPS ? Math.abs(g - 1) / grad : Math.min(a, b);
      }
    }
    sum += d;
  }
  const perim = kind === "rectangle" ? 4 * (a + b) : kind === "diamond" ? 4 * Math.hypot(a, b) : ramanujan(a, b);
  return {
    theta, a, b, perim, res: sum / n / (perim / 4),
    cx: (cu * c) - (cv * s), cy: (cu * s) + (cv * c),
  };
}

function fitBox(kind, pts) {
  let best = null;
  for (let k = 0; k < 18; k += 1) {
    const r = boxAt(kind, pts, (k * Math.PI) / 36);
    if (r && (!best || r.res < best.res)) best = r;
  }
  if (!best) return null;
  const base = best.theta;
  for (const d of [-2.5, -1.25, 1.25, 2.5]) {
    const r = boxAt(kind, pts, base + (d * Math.PI) / 180);
    if (r && r.res < best.res) best = r;
  }
  // Turn into (-45, 45] degrees; a quarter turn only swaps the axes, which boxAt does by itself.
  const q = Math.round(best.theta / (Math.PI / 2));
  let theta = best.theta - q * (Math.PI / 2);
  let fit = boxAt(kind, pts, theta) ?? best;
  const snap = (angle) => {
    const alt = boxAt(kind, pts, angle);
    if (alt && alt.res <= fit.res * 1.3 + 0.003) { fit = alt; theta = angle; }
  };
  const round = kind === "ellipse" && Math.max(fit.a, fit.b) / Math.min(fit.a, fit.b) <= 1.12;
  if (round || Math.abs(theta) <= (6 * Math.PI) / 180) snap(0);
  return { ...fit, theta };
}

const turnAt = (p, i, k, m) => {
  const a = p[(i - k + m) % m];
  const b = p[i];
  const c = p[(i + k) % m];
  const v1x = b[0] - a[0];
  const v1y = b[1] - a[1];
  const v2x = c[0] - b[0];
  const v2y = c[1] - b[1];
  const l = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (!(l > EPS)) return 0;
  return Math.acos(clamp((v1x * v2x + v1y * v2y) / l, -1, 1));
};

function lineThrough(pts) {
  let mx = 0;
  let my = 0;
  for (const p of pts) { mx += p[0]; my += p[1]; }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    sxx += (p[0] - mx) ** 2;
    syy += (p[1] - my) ** 2;
    sxy += (p[0] - mx) * (p[1] - my);
  }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { x: mx, y: my, dx: Math.cos(ang), dy: Math.sin(ang) };
}

function meet(l1, l2) {
  const den = l1.dx * l2.dy - l1.dy * l2.dx;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((l2.x - l1.x) * l2.dy - (l2.y - l1.y) * l2.dx) / den;
  return [l1.x + l1.dx * t, l1.y + l1.dy * t];
}

function fitTriangle(rs) {
  const m = rs.length - 1;
  const k = 4;
  const turn = new Array(m);
  for (let i = 0; i < m; i += 1) turn[i] = turnAt(rs, i, k, m);
  const peaks = [];
  for (let i = 0; i < m; i += 1) {
    if (turn[i] < 0.6) continue;
    let top = true;
    for (let d = 1; d <= k && top; d += 1) {
      if (turn[(i - d + m) % m] >= turn[i] || turn[(i + d) % m] > turn[i]) top = false;
    }
    if (top) peaks.push(i);
  }
  if (peaks.length < 3) return null;
  const idx = peaks.sort((x, y) => turn[y] - turn[x]).slice(0, 3).sort((x, y) => x - y);
  const verts = idx.map((i) => rs[i]);
  const sides = [];
  for (let j = 0; j < 3; j += 1) {
    const from = idx[j];
    const count = (idx[(j + 1) % 3] - from + m) % m;
    const pts = [];
    for (let s = 3; s <= count - 3; s += 1) pts.push(rs[(from + s) % m]);
    sides.push(pts.length >= 3 ? lineThrough(pts) : null);
  }
  const tri = idx.map((_, j) => {
    const prev = sides[(j + 2) % 3];
    const next = sides[j];
    const hit = prev && next ? meet(prev, next) : null;
    return hit && finite(hit[0]) && finite(hit[1]) ? hit : verts[j];
  });
  const edges = [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]];
  const perim = edges.reduce((n, [a, b]) => n + dist(a, b), 0);
  if (!(perim > EPS)) return null;
  const area = Math.abs((tri[1][0] - tri[0][0]) * (tri[2][1] - tri[0][1]) - (tri[2][0] - tri[0][0]) * (tri[1][1] - tri[0][1])) / 2;
  if (area < perim * perim * 0.01) return null;
  let sum = 0;
  for (const p of rs) sum += Math.min(...edges.map(([a, b]) => segDist(p[0], p[1], a[0], a[1], b[0], b[1])));
  return { points: tri, perim, res: sum / rs.length / (perim / 4) };
}

// Arrow: a straight shaft A to B followed by a short hook back from the tip B. Returns { from, to, dev } or null.
function arrowFrom(rs, total) {
  const n = rs.length;
  const a = rs[0];
  let far = 0;
  for (let i = 1; i < n; i += 1) far = Math.max(far, dist(a, rs[i]));
  // The tip is the first point that gets (almost) as far as any: a hook that comes back to the tip must not move it.
  let t = 0;
  for (let i = 1; i < n; i += 1) if (dist(a, rs[i]) >= far * 0.985) { t = i; break; }
  if (t <= 2 || t >= n - 2 || !(far > EPS)) return null;
  const b = rs[t];
  const shaft = pathLength(rs.slice(0, t + 1));
  const tail = pathLength(rs.slice(t));
  if (shaft / total < 0.45 || tail / total < 0.1 || tail / total > 0.55) return null;
  if (far / shaft < 0.92) return null;
  const ux = (b[0] - a[0]) / far;
  const uy = (b[1] - a[1]) / far;
  let dev = 0;
  for (let i = 0; i <= t; i += 1) dev = Math.max(dev, Math.abs((rs[i][0] - a[0]) * uy - (rs[i][1] - a[1]) * ux));
  if (dev > 0.07 * far) return null;
  let hook = 0;
  let lateral = 0;
  let back = 0;
  for (let i = t; i < n; i += 1) {
    const dx = rs[i][0] - b[0];
    const dy = rs[i][1] - b[1];
    const d = Math.hypot(dx, dy);
    if (d > hook) { hook = d; back = -(dx * ux + dy * uy); }
    lateral = Math.max(lateral, Math.abs(dx * uy - dy * ux));
  }
  if (hook < 0.1 * far || lateral < 0.05 * far || back < 0.2 * hook) return null;
  return { from: a, to: b, dev: dev / (0.07 * far) };
}

const NONE = Object.freeze({ kind: "none", confidence: 0 });

// Classify a freehand stroke (absolute points): line, arrow, rectangle, diamond, ellipse, triangle or none.
// { kind, confidence 0..1, shape } where shape is { cx, cy, width, height, angle } for rectangle, diamond and ellipse,
// and { points } for line and arrow (two points) and triangle (three).
export function recognise(points, { minSize = 12, minConfidence = 0.2 } = {}) {
  if (!Array.isArray(points) || points.length < 3 || !finitePoints(points)) return NONE;
  const [x1, y1, x2, y2] = boundsLoop(points);
  const diag = Math.hypot(x2 - x1, y2 - y1);
  if (Math.max(x2 - x1, y2 - y1) < minSize || !(diag > EPS)) return NONE;
  const first = points[0];
  const last = points[points.length - 1];
  let src = points;
  if (src.length > 600) src = resampleN(src, 600)?.pts ?? src;
  const work = simplify(src, Math.max(0.012 * diag, 0.25));
  const sampled = resampleN(work.length >= 2 ? work : src, RES);
  if (!sampled) return NONE;
  const rs = sampled.pts;
  const total = sampled.total;
  const gap = dist(first, last);
  if (gap > CLOSED_GAP * total) {
    const chord = dist(rs[0], rs[RES - 1]);
    const ux = (rs[RES - 1][0] - rs[0][0]) / chord;
    const uy = (rs[RES - 1][1] - rs[0][1]) / chord;
    let dev = 0;
    for (const p of rs) dev = Math.max(dev, Math.abs((p[0] - rs[0][0]) * uy - (p[1] - rs[0][1]) * ux));
    if (chord / total >= 0.88 && dev <= 0.07 * chord) {
      const confidence = clamp(1 - dev / (0.1 * chord), 0, 1);
      return confidence < minConfidence ? NONE : { kind: "line", confidence, shape: { points: [[first[0], first[1]], [last[0], last[1]]] } };
    }
    for (const forward of [true, false]) {
      const hit = arrowFrom(forward ? rs : [...rs].reverse(), total);
      if (hit) return { kind: "arrow", confidence: clamp(0.6 + 0.4 * (1 - hit.dev), 0.5, 1), shape: { points: [[hit.from[0], hit.from[1]], [hit.to[0], hit.to[1]]] } };
    }
    return NONE;
  }
  const cands = [];
  for (const kind of ["rectangle", "diamond", "ellipse"]) {
    const fit = fitBox(kind, rs);
    if (!fit) continue;
    const w = 2 * fit.a;
    const h = 2 * fit.b;
    if (Math.min(w, h) < 0.08 * Math.max(w, h)) continue;
    const ratio = total / fit.perim;
    if (ratio < 0.7 || ratio > 1.5) continue;
    cands.push({
      kind, score: fit.res + 0.015 * (Math.abs(fit.theta) / (Math.PI / 4)),
      shape: { cx: fit.cx, cy: fit.cy, width: w, height: h, angle: fit.theta },
    });
  }
  const tri = fitTriangle(rs);
  if (tri) {
    const ratio = total / tri.perim;
    if (ratio >= 0.7 && ratio <= 1.5) cands.push({ kind: "triangle", score: tri.res * 1.2, shape: { points: tri.points } });
  }
  let best = null;
  for (const c of cands) if (!best || c.score < best.score) best = c;
  if (!best || best.score > MAX_RESIDUAL) return NONE;
  const confidence = clamp(1 - best.score / MAX_RESIDUAL, 0, 1);
  if (confidence < minConfidence) return NONE;
  return { kind: best.kind, confidence, shape: best.shape };
}

// A replacement element for a freedraw stroke (rotation is baked into the points first), or null when the stroke is not
// recognised. Same stroke colour and width, fill off.
export function shapeFromStroke(el, { newId, minConfidence } = {}) {
  if (el?.type !== "freedraw" || el.isDeleted || !finitePoints(el.points) || el.points.length < 3) return null;
  const pts = rotatedAbsPoints(el);
  const found = recognise(pts, { minConfidence });
  if (found.kind === "none") return null;
  const { shape } = found;
  const clear = { backgroundColor: "transparent", roundness: null };
  let element;
  if (found.kind === "line" || found.kind === "arrow") {
    element = lineFromPoints(el, shape.points, { newId, type: found.kind, extra: { ...clear, endArrowhead: found.kind === "arrow" ? "arrow" : null } });
  } else if (found.kind === "triangle") {
    element = lineFromPoints(el, [...shape.points, shape.points[0]], { newId, extra: clear });
  } else {
    const { cx, cy, width, height, angle } = shape;
    const style = styleOf(el);
    element = newElement(found.kind, { ...style, x: cx - width / 2, y: cy - height / 2, width, height, angle }, { newId });
    element.backgroundColor = "transparent";
  }
  const nums = [element.x, element.y, element.width, element.height, element.angle];
  if (!nums.every(finite) || (element.points && !finitePoints(element.points))) return null;
  return { element, kind: found.kind, confidence: found.confidence };
}

// Replace each recognised stroke by its shape. { map (id -> [removed stroke, shape]), ids (new ids), kinds, skipped }.
export function convertStrokes(strokes, { newId, minConfidence } = {}) {
  const map = new Map();
  const ids = [];
  const kinds = [];
  let skipped = 0;
  for (const el of strokes) {
    if (el?.type !== "freedraw" || el.locked || el.isDeleted) continue;
    const made = shapeFromStroke(el, { newId, minConfidence });
    if (!made) { skipped += 1; continue; }
    map.set(el.id, [removeElement(el), made.element]);
    ids.push(made.element.id);
    kinds.push(made.kind);
  }
  return { map, ids, kinds, skipped };
}

// The newest live, unlocked freedraw element of a scene, or null.
export function newestStroke(elements) {
  for (let i = elements.length - 1; i >= 0; i -= 1) {
    const el = elements[i];
    if (el && el.type === "freedraw" && !el.isDeleted) return el;
  }
  return null;
}

// ---- regions --------------------------------------------------------------------------------------------------------

const MAX_SEGMENTS = 2000;

// Absolute outline of a selected element as a polyline (curves sampled, strokes thinned), or null.
export function outlineOf(el) {
  if (!el || el.isDeleted) return null;
  if (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond") return shapeOutline(el);
  if (el.type !== "line" && el.type !== "arrow" && el.type !== "freedraw") return null;
  if (!finitePoints(el.points) || el.points.length < 2) return null;
  let pts = rotatedAbsPoints(el);
  if (el.type === "line" && el.roundness && pts.length >= 3) pts = splineSample(pts);
  if (pts.length > 200) {
    const [a, b, c, d] = boundsLoop(pts);
    pts = simplify(pts, Math.max(0.004 * Math.hypot(c - a, d - b), 0.25));
  }
  return pts.length >= 2 && finitePoints(pts) ? pts : null;
}

function intersectParams(a, b) {
  const rx = a[2] - a[0];
  const ry = a[3] - a[1];
  const sx = b[2] - b[0];
  const sy = b[3] - b[1];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) <= 1e-9 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) return null;
  const qx = b[0] - a[0];
  const qy = b[1] - a[1];
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return [clamp(t, 0, 1), clamp(u, 0, 1)];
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

export function pointInPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function dropCollinear(poly) {
  let out = poly;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = out.filter((p, i) => {
      const a = out[(i - 1 + out.length) % out.length];
      const b = out[(i + 1) % out.length];
      const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
      const l = dist(a, p) * dist(p, b);
      return l > EPS && Math.abs(cross) / l > 1e-6;
    });
    if (next.length === out.length || next.length < 3) break;
    out = next;
  }
  return out;
}

// Bounded faces of the planar graph the polylines make. Open ends within `tolerance` of another line are joined to it,
// crossings become nodes, dangling spurs are pruned. { faces: [{ points, area }], reason? }; area > 0.
export function findFaces(polylines, { tolerance } = {}) {
  const segs = [];
  const owner = [];
  const ends = [];
  let all = [];
  polylines.forEach((pl, pi) => {
    if (!Array.isArray(pl) || pl.length < 2 || !finitePoints(pl)) return;
    const first = segs.length;
    for (let i = 1; i < pl.length; i += 1) {
      if (dist(pl[i - 1], pl[i]) <= EPS) continue;
      segs.push([pl[i - 1][0], pl[i - 1][1], pl[i][0], pl[i][1]]);
      owner.push(pi);
    }
    all = all.concat(pl);
    if (segs.length > first && dist(pl[0], pl[pl.length - 1]) > EPS) {
      ends.push({ p: pl[0], seg: first });
      ends.push({ p: pl[pl.length - 1], seg: segs.length - 1 });
    }
  });
  if (!segs.length) return { faces: [], reason: "empty" };
  if (segs.length > MAX_SEGMENTS) return { faces: [], reason: "too many" };
  const [bx1, by1, bx2, by2] = boundsLoop(all);
  const diag = Math.hypot(bx2 - bx1, by2 - by1);
  const tol = finite(tolerance) && tolerance >= 0 ? tolerance : Math.max(2, diag * 0.06);

  const base = segs.length;
  for (const e of ends) {
    let bestD = Infinity;
    let bestQ = null;
    for (let i = 0; i < base; i += 1) {
      if (i === e.seg) continue;
      const s = segs[i];
      const dx = s[2] - s[0];
      const dy = s[3] - s[1];
      const l2 = dx * dx + dy * dy;
      const t = l2 < EPS ? 0 : clamp(((e.p[0] - s[0]) * dx + (e.p[1] - s[1]) * dy) / l2, 0, 1);
      const q = [s[0] + dx * t, s[1] + dy * t];
      const d = dist(e.p, q);
      if (d < bestD) { bestD = d; bestQ = q; }
    }
    if (bestQ && bestD <= tol && bestD > 1e-9) { segs.push([e.p[0], e.p[1], bestQ[0], bestQ[1]]); owner.push(-1); }
  }
  if (segs.length > MAX_SEGMENTS * 1.5) return { faces: [], reason: "too many" };

  const cuts = segs.map(() => [0, 1]);
  const boxes = segs.map((s) => [Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3])]);
  for (let i = 0; i < segs.length; i += 1) {
    for (let j = i + 1; j < segs.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      if (a[2] < b[0] - 1e-9 || b[2] < a[0] - 1e-9 || a[3] < b[1] - 1e-9 || b[3] < a[1] - 1e-9) continue;
      const hit = intersectParams(segs[i], segs[j]);
      if (hit) { cuts[i].push(hit[0]); cuts[j].push(hit[1]); }
    }
  }

  const eps = Math.max(1e-6, diag * 1e-7);
  const cell = eps * 8;
  const nodes = [];
  const grid = new Map();
  const nodeAt = (x, y) => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        const list = grid.get(`${cx + dx}:${cy + dy}`);
        if (!list) continue;
        for (const id of list) if (Math.abs(nodes[id][0] - x) <= eps && Math.abs(nodes[id][1] - y) <= eps) return id;
      }
    }
    nodes.push([x, y]);
    const key = `${cx}:${cy}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(nodes.length - 1);
    return nodes.length - 1;
  };
  const edges = new Set();
  const adj = [];
  const link = (u, v) => {
    if (u === v) return;
    const key = u < v ? `${u}-${v}` : `${v}-${u}`;
    if (edges.has(key)) return;
    edges.add(key);
    (adj[u] ??= new Set()).add(v);
    (adj[v] ??= new Set()).add(u);
  };
  segs.forEach((s, i) => {
    const ts = [...new Set(cuts[i].map((t) => Math.round(t * 1e9) / 1e9))].sort((p, q) => p - q);
    let prev = null;
    for (const t of ts) {
      const id = t <= 0 ? nodeAt(s[0], s[1]) : t >= 1 ? nodeAt(s[2], s[3]) : nodeAt(s[0] + (s[2] - s[0]) * t, s[1] + (s[3] - s[1]) * t);
      if (prev !== null) link(prev, id);
      prev = id;
    }
  });
  const N = nodes.length;
  for (let i = 0; i < N; i += 1) adj[i] ??= new Set();
  const stack = [];
  for (let i = 0; i < N; i += 1) if (adj[i].size === 1) stack.push(i);
  while (stack.length) {
    const u = stack.pop();
    if (adj[u].size !== 1) continue;
    const [v] = adj[u];
    adj[u].delete(v);
    adj[v].delete(u);
    if (adj[v].size === 1) stack.push(v);
  }
  const order = adj.map((set, u) => [...set].sort((p, q) => Math.atan2(nodes[p][1] - nodes[u][1], nodes[p][0] - nodes[u][0]) - Math.atan2(nodes[q][1] - nodes[u][1], nodes[q][0] - nodes[u][0])));
  const slot = order.map((list) => new Map(list.map((v, i) => [v, i])));
  let directed = 0;
  for (const list of order) directed += list.length;
  const seen = new Set();
  const faces = [];
  for (let u0 = 0; u0 < N; u0 += 1) {
    for (const v0 of order[u0]) {
      if (seen.has(u0 * N + v0)) continue;
      const ring = [];
      let u = u0;
      let v = v0;
      let steps = 0;
      let closed = false;
      while (steps <= directed) {
        seen.add(u * N + v);
        ring.push(nodes[u]);
        const list = order[v];
        const w = list[(slot[v].get(u) - 1 + list.length) % list.length];
        u = v;
        v = w;
        steps += 1;
        if (u === u0 && v === v0) { closed = true; break; }
      }
      if (!closed || ring.length < 3) continue;
      const area = shoelace(ring);
      if (area > diag * diag * 1e-9) faces.push({ points: dropCollinear(ring), area });
    }
  }
  return { faces: faces.filter((f) => f.points.length >= 3) };
}

// The smallest face containing the point, or null.
export function pickFace(faces, point) {
  let best = null;
  for (const f of faces) if ((!best || f.area < best.area) && pointInPolygon(point, f.points)) best = f;
  return best;
}

// The region a set of outlines encloses around `point` (the biggest face when the point sits in none), as a closed
// polygon (first point repeated) with its area, or null.
export function findRegion(polylines, point, opts) {
  const { faces } = findFaces(polylines, opts);
  if (!faces.length) return null;
  let face = point ? pickFace(faces, point) : null;
  if (!face) face = faces.reduce((a, b) => (b.area > a.area ? b : a));
  const pts = face.points.map((p) => [p[0], p[1]]);
  return { points: [...pts, [...pts[0]]], area: face.area };
}

const isShapeEl = (el) => el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond";
const lengthOf = (pts) => pathLength(pts);

// What "Fill region" will do with the selection. { error } | { direct: Map } | { changed: Map, added: [el], anchorId }.
//  - one closed shape or line: its background is set (a closed freehand outline gets a filled copy behind it);
//  - several lines: the region they enclose becomes a filled, stroke-less closed line behind them, grouped with them.
export function planFill(selected, { color = "#a5d8ff", fillStyle = "solid", newId } = {}) {
  const els = (selected || []).filter((el) => el && !el.locked && !el.isDeleted && outlineOf(el));
  if (!els.length) return { error: "Select a closed outline or the lines around a region" };
  const style = FILL_STYLES.some((f) => f.value === fillStyle) ? fillStyle : "solid";
  const paint = { backgroundColor: color, fillStyle: style };
  if (els.length === 1) {
    const el = els[0];
    if (isShapeEl(el)) return { direct: new Map([[el.id, bump(el, paint)]]) };
    if (el.type === "arrow") return { error: "Arrows cannot be filled. Select a line or a shape" };
    const pts = rotatedAbsPoints(el);
    const len = lengthOf(pts);
    const gap = dist(pts[0], pts[pts.length - 1]);
    if (el.type === "line") {
      if (isClosedPoints(pts, 0.5)) return { direct: new Map([[el.id, bump(el, paint)]]) };
      if (pts.length >= 3 && gap <= 0.08 * len) return { direct: new Map([[el.id, bump(el, { ...closeLinePatch(el, gap + 1), ...paint })]]) };
      return { error: "That line is not closed" };
    }
    if (pts.length < 3 || gap > 0.08 * len) return { error: "That stroke is not closed" };
  }
  const lines = els.map(outlineOf);
  let region;
  if (els.length === 1) {
    const ring = isClosedPoints(lines[0], 0.5) ? lines[0].slice(0, -1) : lines[0];
    region = { points: [...ring.map((p) => [p[0], p[1]]), [ring[0][0], ring[0][1]]] };
  } else {
    let all = [];
    for (const pl of lines) all = all.concat(pl);
    const [x1, y1, x2, y2] = boundsLoop(all);
    region = findRegion(lines, [(x1 + x2) / 2, (y1 + y2) / 2]);
  }
  if (!region || !finitePoints(region.points)) return { error: "Those lines do not enclose a region" };
  const groupId = String(newId());
  const anchor = els[0];
  const added = lineFromPoints(anchor, region.points, {
    newId,
    extra: {
      ...paint, strokeColor: "transparent", strokeStyle: "solid", strokeWidth: 1, roughness: 0, opacity: 100,
      groupIds: [groupId], frameId: anchor.frameId ?? null, roundness: null,
    },
  });
  const changed = new Map(els.map((el) => [el.id, bump(el, { groupIds: [...(el.groupIds || []), groupId] })]));
  return { changed, added: [added], anchorId: anchor.id, ids: [...els.map((el) => el.id), added.id] };
}

// `current` with the added elements slipped in just under the lowest of the given ids, and the changed ones swapped in.
export function insertBehind(current, ids, added, changed = new Map()) {
  const lowest = current.findIndex((el) => ids.has(el.id));
  const out = [];
  current.forEach((el, i) => {
    if (i === lowest) out.push(...added);
    out.push(changed.get(el.id) ?? el);
  });
  if (lowest < 0) out.push(...added);
  return out;
}

// ---- handwriting ----------------------------------------------------------------------------------------------------

const median = (list) => {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

// Lines of writing from freehand strokes by vertical overlap, each line's baseline levelled and its gaps evened.
// { moves: Map(id -> { dx, dy }), lines, moved }. Strokes are never rotated or scaled; no text is read.
export function tidyHandwriting(strokes) {
  const items = [];
  for (const el of strokes || []) {
    if (el?.type !== "freedraw" || el.isDeleted || el.locked || !finitePoints(el.points) || el.points.length < 1) continue;
    const [x1, y1, x2, y2] = boundsLoop(rotatedAbsPoints(el));
    if (![x1, y1, x2, y2].every(finite)) continue;
    items.push({ id: el.id, x1, y1, x2, y2, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2 });
  }
  const moves = new Map();
  if (items.length < 2) return { moves, lines: items.length, moved: 0 };
  items.sort((a, b) => a.cy - b.cy);
  const lines = [];
  for (const it of items) {
    const h = Math.max(it.y2 - it.y1, 1e-6);
    let best = null;
    let bestRatio = 0.5;
    for (const line of lines) {
      const ratio = (Math.min(line.y2, it.y2) - Math.max(line.y1, it.y1)) / h;
      if (ratio >= bestRatio) { bestRatio = ratio; best = line; }
    }
    if (best) {
      best.items.push(it);
      best.y1 = Math.min(best.y1, it.y1);
      best.y2 = Math.max(best.y2, it.y2);
    } else lines.push({ y1: it.y1, y2: it.y2, items: [it] });
  }
  for (const line of lines) {
    const its = line.items;
    if (its.length < 2) continue;
    const heights = its.map((i) => i.y2 - i.y1);
    const xh = Math.max(median(heights), 1e-6);
    const mid = median(its.map((i) => i.y2));
    let base = its.filter((i) => Math.abs(i.y2 - mid) <= 0.4 * xh);
    if (!base.length) base = its;
    const baseline = median(base.map((i) => i.y2));
    const dy = new Map();
    for (const i of its) {
      if (Math.abs(i.y2 - mid) <= 0.4 * xh || base === its) dy.set(i.id, baseline - i.y2);
      else {
        let near = base[0];
        for (const b of base) if (Math.abs(b.cx - i.cx) < Math.abs(near.cx - i.cx)) near = b;
        dy.set(i.id, baseline - near.y2);
      }
    }
    const sorted = [...its].sort((a, b) => a.x1 - b.x1);
    const gaps = [];
    let right = sorted[0].x2;
    for (let k = 1; k < sorted.length; k += 1) {
      gaps.push(sorted[k].x1 - right);
      right = Math.max(right, sorted[k].x2);
    }
    const small = gaps.filter((g) => g > 0.05 * xh && g <= 0.8 * xh);
    const wide = gaps.filter((g) => g > 0.8 * xh);
    const smallTarget = median(small);
    const wideTarget = median(wide);
    let shift = 0;
    const dx = new Map([[sorted[0].id, 0]]);
    for (let k = 1; k < sorted.length; k += 1) {
      const g = gaps[k - 1];
      const target = g <= 0.05 * xh ? g : g <= 0.8 * xh ? smallTarget : wideTarget;
      shift += target - g;
      dx.set(sorted[k].id, shift);
    }
    for (const i of its) {
      const move = { dx: dx.get(i.id) ?? 0, dy: dy.get(i.id) ?? 0 };
      if (finite(move.dx) && finite(move.dy)) moves.set(i.id, move);
    }
  }
  let moved = 0;
  for (const m of moves.values()) if (Math.abs(m.dx) + Math.abs(m.dy) > 0.01) moved += 1;
  return { moves, lines: lines.length, moved };
}

export const movePatch = (el, move) => ({ x: (el.x || 0) + move.dx, y: (el.y || 0) + move.dy });

// ---- palm guard -----------------------------------------------------------------------------------------------------

// Should a touch pointerdown be dropped? Yes when a pen was seen within `windowMs` before it.
export const dropTouch = (lastPenAt, now, windowMs = 2000) => finite(lastPenAt) && finite(now) && now - lastPenAt >= 0 && now - lastPenAt < windowMs;

// ---- arrow end binding (FORK-21) ------------------------------------------------------------------------------------

const BINDABLE_SKIP = new Set(["frame", "magicframe"]);
const LABELS = { line: "Line", arrow: "Arrow", rectangle: "Rectangle", diamond: "Diamond", ellipse: "Ellipse", triangle: "Triangle" };

// Distance from a point to an element's outline (0 inside it). Rotation is honoured.
export function distanceToShape(el, point) {
  if (!el || !finite(point?.[0]) || !finite(point?.[1])) return Infinity;
  const c = centerOf(el);
  const edge = outlinePoint(el, point, 0);
  if (!edge) return Infinity;
  const toPoint = Math.hypot(point[0] - c[0], point[1] - c[1]);
  const toEdge = Math.hypot(edge[0] - c[0], edge[1] - c[1]);
  return toPoint <= toEdge ? 0 : toPoint - toEdge;
}

// The connectable shape an arrow end at `point` should bind to: inside one (the smallest wins) or within `tolerance` of
// its outline (the nearest wins). Frames, locked bound text and the ids in `skip` never count.
export function bindTargetAt(elements, point, { tolerance = 16, skip = new Set() } = {}) {
  let best = null;
  for (const el of elements ?? []) {
    if (!el || el.isDeleted || skip.has(el.id) || BINDABLE_SKIP.has(el.type) || !isConnectable(el)) continue;
    const d = distanceToShape(el, point);
    if (!(d <= tolerance)) continue;
    const area = Math.abs((el.width || 0) * (el.height || 0));
    if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) <= 1e-6 && area < best.area)) best = { el, d, area };
  }
  return best?.el ?? null;
}

const withBoundArrow = (el, arrowId) => {
  const list = Array.isArray(el.boundElements) ? el.boundElements.filter((b) => b && b.id !== arrowId) : [];
  return [...list, { id: arrowId, type: "arrow" }];
};

// A recognised two-point arrow or line whose ends touch shapes, bound to them: the ends move onto the outlines facing each
// other and startBinding / endBinding are set. A line that touches a shape becomes an arrow without heads (only arrows
// bind in Excalidraw). Returns { element, targets: Map(id -> bumped shape with the arrow in boundElements) } or null.
export function bindEnds(element, elements, { tolerance = 16, gap = BINDING_GAP } = {}) {
  if (!element || (element.type !== "arrow" && element.type !== "line") || !finitePoints(element.points) || element.points.length !== 2) return null;
  const abs = element.points.map(([px, py]) => [(element.x || 0) + px, (element.y || 0) + py]);
  const skip = new Set([element.id]);
  const start = bindTargetAt(elements, abs[0], { tolerance, skip });
  const end = bindTargetAt(elements, abs[1], { tolerance, skip });
  if (!start && !end) return null;
  if (start && end && start.id === end.id) return null;
  const p0 = start ? outlinePoint(start, end ? centerOf(end) : abs[1], gap) ?? abs[0] : abs[0];
  const p1 = end ? outlinePoint(end, start ? centerOf(start) : abs[0], gap) ?? abs[1] : abs[1];
  if (!finite(p0[0]) || !finite(p0[1]) || !finite(p1[0]) || !finite(p1[1]) || Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 2) return null;
  const heads = element.type === "line" ? { startArrowhead: null, endArrowhead: null } : {};
  const next = {
    ...element, ...withAbsPoints(element, [p0, p1]), type: "arrow", ...heads, elbowed: false, roundness: null,
    startBinding: start ? { elementId: start.id, focus: 0, gap } : null,
    endBinding: end ? { elementId: end.id, focus: 0, gap } : null,
  };
  const targets = new Map();
  for (const t of [start, end]) if (t) targets.set(t.id, bump(t, { boundElements: withBoundArrow(t, element.id) }));
  return { element: next, targets };
}

// convertStrokes' map with every new arrow or line bound to the shapes its ends touch in `current`. Returns
// { map, targets } where targets are the shapes that gained the arrow (merge them into the same write).
export function bindConverted(current, map, { tolerance = 16 } = {}) {
  const gone = new Set(map.keys());
  const scene = (current ?? []).filter((el) => el && !el.isDeleted && !gone.has(el.id));
  const out = new Map();
  const targets = new Map();
  for (const [id, list] of map) {
    const made = list[1];
    const bound = made ? bindEnds(made, scene.map((el) => targets.get(el.id) ?? el), { tolerance }) : null;
    if (!bound) { out.set(id, list); continue; }
    out.set(id, [list[0], bound.element, ...list.slice(2)]);
    for (const [tid, t] of bound.targets) {
      const prev = targets.get(tid);
      targets.set(tid, prev ? bump(prev, { boundElements: withBoundArrow(prev, bound.element.id) }) : t);
    }
  }
  return { map: out, targets };
}

// ---- live recognition preview ---------------------------------------------------------------------------------------

// What an unfinished stroke (absolute points) would snap to: { kind, label } or null when it would stay a stroke.
export function previewKind(points, { minConfidence = 0.3 } = {}) {
  const found = recognise(points, { minConfidence });
  return found.kind === "none" ? null : { kind: found.kind, label: LABELS[found.kind] ?? found.kind, confidence: found.confidence };
}

// ---- quick text edit (SCR-70) ---------------------------------------------------------------------------------------

// Patched text element for new content, laid out like Excalidraw does (bound text follows its container, free text
// keeps the edge its alignment points at). Null when nothing changes or the text is locked.
export function quickTextPatch(el, text, measure, { container = null } = {}) {
  if (!el || el.type !== "text" || el.locked || el.isDeleted) return null;
  const value = String(text ?? "").replace(/\r\n?/g, "\n");
  if (value === String(el.originalText ?? el.text ?? "")) return null;
  const fields = relayoutText(el, value, measure, { container });
  const sized = { ...el, ...fields };
  let pos;
  if (container) pos = placeBound(container, sized);
  else if (el.angle) {
    const c = centerOf(el);
    pos = { x: c[0] - fields.width / 2, y: c[1] - fields.height / 2 };
  } else if (el.textAlign === "center") pos = { x: (el.x || 0) + (el.width || 0) / 2 - fields.width / 2, y: el.y || 0 };
  else if (el.textAlign === "right") pos = { x: (el.x || 0) + (el.width || 0) - fields.width, y: el.y || 0 };
  else pos = { x: el.x || 0, y: el.y || 0 };
  return bump(el, { ...fields, ...pos });
}
