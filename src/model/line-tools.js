import { absPoints, bump, newElement, rotatePoint, withAbsPoints, removeElement } from "./elements.js";

// Pure geometry and element construction for the Lines pack. Nothing here touches the scene or the DOM, and no input
// element is mutated. Rotation is always baked into the points (the result gets angle 0).

const TAU = Math.PI * 2;
const EPS = 1e-9;
const finite = (n) => Number.isFinite(n);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export const finitePoints = (pts) => Array.isArray(pts) && pts.every((p) => Array.isArray(p) && finite(p[0]) && finite(p[1]));

export const boundsOf = (pts) => {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

// Style every converted element keeps from its source.
export const styleOf = (el) => ({
  strokeColor: el.strokeColor, backgroundColor: el.backgroundColor, fillStyle: el.fillStyle,
  strokeWidth: el.strokeWidth, strokeStyle: el.strokeStyle, roughness: el.roughness, opacity: el.opacity,
  groupIds: [...(el.groupIds || [])], frameId: el.frameId ?? null,
});

// Absolute scene points of a line, arrow or freedraw with its rotation applied (rotation is about the points' box centre).
export function rotatedAbsPoints(el) {
  const pts = absPoints(el);
  if (!pts.length || !el.angle || !finite(el.angle)) return pts;
  const [x1, y1, x2, y2] = boundsOf(pts);
  const c = [(x1 + x2) / 2, (y1 + y2) / 2];
  return pts.map((p) => rotatePoint(p, c, el.angle));
}

export const isClosedPoints = (pts, eps = 0.01) => pts.length >= 3 && dist(pts[0], pts[pts.length - 1]) <= eps;

function closeLoop(pts) {
  const out = pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]) > EPS);
  if (out.length && dist(out[0], out[out.length - 1]) > EPS) out.push([...out[0]]);
  else if (out.length > 1) out[out.length - 1] = [...out[0]];
  return out;
}

// Line from absolute points; x and y sit on the first point.
export function lineFromPoints(src, pts, { newId, type = "line", extra = {} } = {}) {
  return newElement(type, { ...styleOf(src), ...withAbsPoints(null, pts), angle: 0, ...extra }, { newId });
}

// ---- shape outlines -------------------------------------------------------------------------------------------------

export function cornerRadius(el) {
  if (!el.roundness) return 0;
  const m = Math.min(el.width, el.height);
  if (!(m > 0)) return 0;
  let r;
  if (el.roundness.type === 3) {
    const fixed = finite(el.roundness.value) ? el.roundness.value : 32;
    r = m <= fixed / 0.25 ? m * 0.25 : fixed;
  } else r = m * 0.25;
  return clamp(r, 0, m / 2);
}

function arc(cx, cy, rx, ry, a0, a1, steps) {
  const out = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = a0 + ((a1 - a0) * i) / steps;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

function rectangleOutline(el) {
  const { x, y, width: w, height: h } = el;
  const r = cornerRadius(el);
  if (!(r > 0)) return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const q = Math.PI / 2;
  return [
    ...arc(x + r, y + r, r, r, Math.PI, Math.PI + q, 16),
    ...arc(x + w - r, y + r, r, r, Math.PI + q, TAU, 16),
    ...arc(x + w - r, y + h - r, r, r, 0, q, 16),
    ...arc(x + r, y + h - r, r, r, q, Math.PI, 16),
  ];
}

function diamondOutline(el) {
  const { x, y, width: w, height: h } = el;
  const v = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]];
  const r = cornerRadius(el);
  if (!(r > 0)) return v;
  const out = [];
  for (let i = 0; i < 4; i += 1) {
    const cur = v[i];
    const prev = v[(i + 3) % 4];
    const next = v[(i + 1) % 4];
    const lp = dist(cur, prev);
    const ln = dist(cur, next);
    const d = Math.min(r, lp / 2, ln / 2);
    const a = [cur[0] + ((prev[0] - cur[0]) / lp) * d, cur[1] + ((prev[1] - cur[1]) / lp) * d];
    const b = [cur[0] + ((next[0] - cur[0]) / ln) * d, cur[1] + ((next[1] - cur[1]) / ln) * d];
    for (let s = 0; s <= 8; s += 1) {
      const t = s / 8;
      const u = 1 - t;
      out.push([u * u * a[0] + 2 * u * t * cur[0] + t * t * b[0], u * u * a[1] + 2 * u * t * cur[1] + t * t * b[1]]);
    }
  }
  return out;
}

export function ellipsePoints(el, segments = 48) {
  const rx = el.width / 2;
  const ry = el.height / 2;
  return arc(el.x + rx, el.y + ry, rx, ry, 0, TAU, segments);
}

// Closed absolute outline of a rectangle, diamond or ellipse with its rotation applied; null for anything else or a bad box.
export function shapeOutline(el) {
  if (!el || !finite(el.x) || !finite(el.y) || !(el.width > 0) || !(el.height > 0)) return null;
  let pts;
  if (el.type === "rectangle") pts = rectangleOutline(el);
  else if (el.type === "diamond") pts = diamondOutline(el);
  else if (el.type === "ellipse") pts = ellipsePoints(el);
  else return null;
  if (el.angle && finite(el.angle)) {
    const c = [el.x + el.width / 2, el.y + el.height / 2];
    pts = pts.map((p) => rotatePoint(p, c, el.angle));
  }
  return closeLoop(pts);
}

export function shapeToLine(el, { newId } = {}) {
  const pts = shapeOutline(el);
  if (!pts || pts.length < 3 || !finitePoints(pts)) return null;
  return lineFromPoints(el, pts, { newId });
}

// ---- scene bookkeeping ----------------------------------------------------------------------------------------------

// Map(id -> bumped element) that frees the text bound to the removed ids, unbinds arrows tied to them and drops the
// removed ids from every other live element's boundElements. Elements in `ids` are never patched.
export function detachFrom(current, ids) {
  const out = new Map();
  for (const el of current) {
    if (el.isDeleted || ids.has(el.id)) continue;
    const patch = {};
    if (el.type === "text" && el.containerId && ids.has(el.containerId)) patch.containerId = null;
    if (el.type === "arrow") {
      if (el.startBinding && ids.has(el.startBinding.elementId)) patch.startBinding = null;
      if (el.endBinding && ids.has(el.endBinding.elementId)) patch.endBinding = null;
    }
    if (Array.isArray(el.boundElements) && el.boundElements.some((b) => b && ids.has(b.id))) {
      const kept = el.boundElements.filter((b) => !(b && ids.has(b.id)));
      patch.boundElements = kept.length ? kept : null;
    }
    if (Object.keys(patch).length) out.set(el.id, bump(el, patch));
  }
  return out;
}

// `list` with detachFrom applied for the ids that are removed (deleted) in it; same instance when nothing is tied to them.
export function detachRemoved(list, ids) {
  if (!ids.size) return list;
  const patches = detachFrom(list, ids);
  return patches.size ? list.map((el) => patches.get(el.id) ?? el) : list;
}

// Same order; every id in `map` becomes the array of elements it maps to (originals as removed + new ones after them).
export function expandInPlace(current, map) {
  const out = [];
  for (const el of current) {
    const hit = map.get(el.id);
    if (hit === undefined) out.push(el);
    else if (Array.isArray(hit)) out.push(...hit);
    else out.push(hit);
  }
  return out;
}

// removed original followed by its replacements
export const replaceWith = (el, ...added) => [removeElement(el), ...added];

// ---- join, close, open ----------------------------------------------------------------------------------------------

export const isJoinable = (el) => (el?.type === "line" || el?.type === "arrow") && !el.elbowed && !el.locked && !el.isDeleted && finitePoints(el.points) && el.points.length >= 2;

// a and b in z-order (b is the higher). Returns a new line or arrow, or null.
export function joinLines(a, b, { newId } = {}) {
  if (!isJoinable(a) || !isJoinable(b)) return null;
  const pa = rotatedAbsPoints(a);
  const pb = rotatedAbsPoints(b);
  const ends = (p) => [p[0], p[p.length - 1]];
  let best = null;
  ends(pa).forEach((ea, ia) => ends(pb).forEach((eb, ib) => {
    const d = dist(ea, eb);
    if (!best || d < best.d) best = { d, ia, ib };
  }));
  // a must end at the joint, b must start there
  const aRev = best.ia === 0;
  const bRev = best.ib === 1;
  const first = aRev ? [...pa].reverse() : pa;
  const second = bRev ? [...pb].reverse() : pb;
  const pts = best.d < 0.01 ? [...first, ...second.slice(1)] : [...first, ...second];
  if (!finitePoints(pts) || pts.length < 2) return null;
  const startHead = aRev ? a.endArrowhead : a.startArrowhead;
  const endHead = bRev ? b.startArrowhead : b.endArrowhead;
  const isArrow = a.type === "arrow" || b.type === "arrow";
  return lineFromPoints(b, pts, {
    newId, type: isArrow ? "arrow" : "line",
    extra: {
      roundness: b.roundness ?? null,
      ...(isArrow ? { startArrowhead: (a.type === "arrow" ? startHead : null) ?? null, endArrowhead: (b.type === "arrow" ? endHead : null) ?? null } : {}),
    },
  });
}

// Patch that closes an open line, or null when it is already closed or too short.
export function closeLinePatch(el, snap = 8) {
  if (el?.type !== "line" || el.locked || el.isDeleted || !finitePoints(el.points) || el.points.length < 3) return null;
  const pts = rotatedAbsPoints(el);
  const gap = dist(pts[0], pts[pts.length - 1]);
  if (gap <= 0.01) return null;
  const next = gap <= snap ? [...pts.slice(0, -1), [...pts[0]]] : [...pts, [...pts[0]]];
  return { ...withAbsPoints(el, next), angle: 0 };
}

// Patch that opens a closed line by dropping its closing point, or null.
export function openLinePatch(el) {
  if (el?.type !== "line" || el.locked || el.isDeleted || !finitePoints(el.points)) return null;
  const pts = rotatedAbsPoints(el);
  if (!isClosedPoints(pts) || pts.length < 4) return null;
  return { ...withAbsPoints(el, pts.slice(0, -1)), angle: 0 };
}

// ---- simplify, resample, spline -------------------------------------------------------------------------------------

function segDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (l2 < EPS) return dist(p, a);
  const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1);
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

// Ramer-Douglas-Peucker; first and last points are always kept.
export function simplify(pts, tolerance) {
  if (pts.length < 3 || !(tolerance > 0)) return pts.map((p) => [...p]);
  const keep = new Array(pts.length).fill(false);
  keep[0] = true;
  keep[pts.length - 1] = true;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let far = -1;
    let farD = tolerance;
    for (let i = s + 1; i < e; i += 1) {
      const d = segDist(pts[i], pts[s], pts[e]);
      if (d > farD) { farD = d; far = i; }
    }
    if (far >= 0) {
      keep[far] = true;
      stack.push([s, far], [far, e]);
    }
  }
  return pts.filter((_, i) => keep[i]).map((p) => [...p]);
}

export function pathLength(pts) {
  let n = 0;
  for (let i = 1; i < pts.length; i += 1) n += dist(pts[i], pts[i - 1]);
  return n;
}

// Evenly spaced points along the polyline, both ends kept exactly. At most 5000 points.
export function resample(pts, step = 4) {
  if (pts.length < 2) return pts.map((p) => [...p]);
  const total = pathLength(pts);
  if (total < EPS) return [[...pts[0]]];
  const s = Math.max(finite(step) && step > 0 ? step : 4, total / 5000);
  const out = [[...pts[0]]];
  let carried = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const seg = dist(a, b);
    if (seg < EPS) continue;
    let at = s - carried;
    while (at < seg - EPS) {
      const t = at / seg;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      at += s;
    }
    carried = seg - (at - s);
  }
  const last = pts[pts.length - 1];
  if (out.length > 1 && dist(out[out.length - 1], last) < s * 0.5) out.pop();
  out.push([...last]);
  return out;
}

// Dense points along a Catmull-Rom spline through pts (closed when the first and last point coincide).
export function splineSample(pts, perSegment = 12) {
  if (pts.length < 3) return pts.map((p) => [...p]);
  const closed = isClosedPoints(pts, EPS);
  const base = closed ? pts.slice(0, -1) : pts;
  const n = base.length;
  const at = (i) => (closed ? base[((i % n) + n) % n] : base[clamp(i, 0, n - 1)]);
  const out = [];
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i += 1) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    for (let s = 0; s < perSegment; s += 1) {
      const t = s / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push([0, 1].map((k) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)));
    }
  }
  out.push([...(closed ? base[0] : base[n - 1])]);
  return out;
}

// ---- freedraw <-> line ----------------------------------------------------------------------------------------------

export function freehandToLine(el, tolerance, { newId } = {}) {
  if (el?.type !== "freedraw" || el.locked || el.isDeleted || !finitePoints(el.points) || el.points.length < 2) return null;
  const tol = finite(tolerance) && tolerance > 0 ? tolerance : 2;
  const simple = simplify(rotatedAbsPoints(el), tol);
  if (simple.length < 2 || pathLength(simple) < EPS) return null;
  return lineFromPoints(el, simple, {
    newId, extra: { roughness: 0, roundness: { type: 2 }, strokeWidth: clamp((el.strokeWidth || 1) * 3, 1, 64) },
  });
}

// Evenly spaced absolute points along a line or arrow; curved lines follow a Catmull-Rom spline through their points.
export function sampleLine(el, step = 4) {
  const pts = rotatedAbsPoints(el);
  const dense = el.type === "line" && el.roundness ? splineSample(pts) : pts;
  return resample(dense, step);
}

const freedrawFrom = (src, pts, pressures, { newId }) =>
  newElement("freedraw", {
    ...styleOf(src), ...withAbsPoints(null, pts), angle: 0, pressures, simulatePressure: false,
  }, { newId });

export function lineToFreehand(el, { newId, step = 4 } = {}) {
  if (el?.type !== "line" || el.locked || el.isDeleted || !finitePoints(el.points) || el.points.length < 2) return null;
  const pts = sampleLine(el, step);
  if (pts.length < 2 || !finitePoints(pts)) return null;
  return freedrawFrom(el, pts, pts.map(() => 0.5), { newId });
}

// ---- pressure profiles ----------------------------------------------------------------------------------------------

export const PROFILES = [
  { id: "thick-thin", label: "Thick to thin" },
  { id: "thin-thick", label: "Thin to thick" },
  { id: "thin-thick-thin", label: "Thin-thick-thin" },
  { id: "even", label: "Even" },
];

const MIN_PRESSURE = 0.05;

export function pressureAt(profile, t) {
  const u = clamp(finite(t) ? t : 0, 0, 1);
  switch (profile) {
    case "thick-thin": return 1 - (1 - MIN_PRESSURE) * u;
    case "thin-thick": return MIN_PRESSURE + (1 - MIN_PRESSURE) * u;
    case "thin-thick-thin": return MIN_PRESSURE + (1 - MIN_PRESSURE) * Math.sin(Math.PI * u);
    case "even": return 0.5;
    default: return null;
  }
}

// One pressure per point, following the profile along the arc length.
export function pressuresFor(profile, pts) {
  if (!PROFILES.some((p) => p.id === profile)) return null;
  const total = pathLength(pts);
  let run = 0;
  return pts.map((p, i) => {
    if (i > 0) run += dist(p, pts[i - 1]);
    return pressureAt(profile, total > EPS ? run / total : 0);
  });
}

// A freedraw becomes a patch (same element, new pressures); a line or arrow becomes a new freedraw. Null when unsuitable.
export function taperStroke(el, profile, { newId } = {}) {
  if (!el || el.locked || el.isDeleted || !finitePoints(el.points) || el.points.length < 2) return null;
  if (el.type === "freedraw") {
    const pressures = pressuresFor(profile, absPoints(el));
    return pressures ? { patch: { pressures, simulatePressure: false } } : null;
  }
  if ((el.type !== "line" && el.type !== "arrow") || el.elbowed) return null;
  const pts = sampleLine(el);
  if (pts.length < 2 || !finitePoints(pts)) return null;
  const pressures = pressuresFor(profile, pts);
  return pressures ? { replacement: freedrawFrom(el, pts, pressures, { newId }) } : null;
}

export function evenWidthPatch(el) {
  if (el?.type !== "freedraw" || el.locked || el.isDeleted || !Array.isArray(el.points) || !el.points.length) return null;
  return { pressures: el.points.map(() => 0.5), simulatePressure: false };
}

export function highlighterPatch(el) {
  if (el?.type !== "freedraw" || el.locked || el.isDeleted) return null;
  return { opacity: 40, strokeWidth: clamp((el.strokeWidth || 1) * 3, 1, 16), index: null };
}

// ---- split ellipse, pie wedge ---------------------------------------------------------------------------------------

const frame = (el) => ({ c: [el.x + el.width / 2, el.y + el.height / 2], rx: el.width / 2, ry: el.height / 2, angle: finite(el.angle) ? el.angle : 0 });
const toLocal = (f, p) => { const q = rotatePoint(p, f.c, -f.angle); return [q[0] - f.c[0], q[1] - f.c[1]]; };
const toWorld = (f, p) => (f.angle ? rotatePoint([f.c[0] + p[0], f.c[1] + p[1]], f.c, f.angle) : [f.c[0] + p[0], f.c[1] + p[1]]);
const onEllipse = (f, a) => [f.rx * Math.cos(a), f.ry * Math.sin(a)];

// Sorted, distinct parametric angles (0..2pi) where the lines' polylines cross the ellipse outline.
export function cutAngles(ellipse, lines) {
  if (!(ellipse?.width > 0) || !(ellipse?.height > 0)) return [];
  const f = frame(ellipse);
  const angles = [];
  for (const line of lines) {
    if (!finitePoints(line?.points) || line.points.length < 2) continue;
    const pts = rotatedAbsPoints(line).map((p) => toLocal(f, p));
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const d = [pts[i][0] - a[0], pts[i][1] - a[1]];
      const A = (d[0] * d[0]) / (f.rx * f.rx) + (d[1] * d[1]) / (f.ry * f.ry);
      if (A < EPS) continue;
      const B = 2 * ((a[0] * d[0]) / (f.rx * f.rx) + (a[1] * d[1]) / (f.ry * f.ry));
      const C = (a[0] * a[0]) / (f.rx * f.rx) + (a[1] * a[1]) / (f.ry * f.ry) - 1;
      const disc = B * B - 4 * A * C;
      if (disc <= EPS) continue;
      const root = Math.sqrt(disc);
      for (const t of [(-B - root) / (2 * A), (-B + root) / (2 * A)]) {
        if (t < -EPS || t > 1 + EPS) continue;
        const x = a[0] + t * d[0];
        const y = a[1] + t * d[1];
        const ang = Math.atan2(y / f.ry, x / f.rx);
        angles.push(ang < 0 ? ang + TAU : ang);
      }
    }
  }
  angles.sort((p, q) => p - q);
  const out = [];
  for (const a of angles) if (!out.length || a - out[out.length - 1] > 1e-6) out.push(a);
  if (out.length > 1 && out[0] + TAU - out[out.length - 1] <= 1e-6) out.pop();
  return out;
}

// Pieces of the ellipse between the cut angles (64 points per full circle). With fewer than two cuts the whole ellipse
// comes back as one closed line (pieces: 1, cut: false). closeAlong closes each arc with a straight chord.
export function splitEllipse(ellipse, lines, { closeAlong = true, newId } = {}) {
  if (!(ellipse?.width > 0) || !(ellipse?.height > 0)) return { pieces: [], cut: false };
  const angles = cutAngles(ellipse, lines);
  if (angles.length < 2) {
    const whole = shapeToLine({ ...ellipse, roundness: null }, { newId });
    return { pieces: whole ? [whole] : [], cut: false };
  }
  const f = frame(ellipse);
  const pieces = [];
  for (let i = 0; i < angles.length; i += 1) {
    const a0 = angles[i];
    const a1 = i + 1 < angles.length ? angles[i + 1] : angles[0] + TAU;
    const steps = Math.max(2, Math.ceil((64 * (a1 - a0)) / TAU));
    const pts = [];
    for (let s = 0; s <= steps; s += 1) pts.push(toWorld(f, onEllipse(f, a0 + ((a1 - a0) * s) / steps)));
    if (closeAlong) pts.push([...pts[0]]);
    if (finitePoints(pts)) pieces.push(lineFromPoints(ellipse, pts, { newId }));
  }
  return { pieces, cut: true };
}

// Closed line: centre, arc every 5 degrees (start in degrees clockwise from the right, sweep 1 to 359), back to centre.
export function pieWedge(ellipse, startDeg, sweepDeg, { newId } = {}) {
  if (!(ellipse?.width > 0) || !(ellipse?.height > 0) || !finite(startDeg) || !finite(sweepDeg)) return null;
  const sweep = clamp(sweepDeg, 1, 359);
  const f = frame(ellipse);
  const a0 = (startDeg * Math.PI) / 180;
  const sw = (sweep * Math.PI) / 180;
  const steps = Math.max(1, Math.ceil(sweep / 5));
  const pts = [toWorld(f, [0, 0])];
  for (let i = 0; i <= steps; i += 1) pts.push(toWorld(f, onEllipse(f, a0 + (sw * i) / steps)));
  pts.push([...pts[0]]);
  if (!finitePoints(pts)) return null;
  const cut = ((startDeg % 360) + 360) % 360;
  return lineFromPoints(ellipse, pts, {
    newId,
    extra: { customData: { plexus: { pie: { cx: f.c[0], cy: f.c[1], rx: f.rx, ry: f.ry, start: cut, sweep } } } },
  });
}

// ---- fill open line -------------------------------------------------------------------------------------------------

export const FILL_STYLES = [
  { value: "hachure", label: "Hachure" },
  { value: "cross-hatch", label: "Cross-hatch" },
  { value: "solid", label: "Solid" },
];

export const isOpenStroke = (el) =>
  (el?.type === "line" || el?.type === "arrow" || el?.type === "freedraw") && !el.locked && !el.isDeleted
  && finitePoints(el.points) && el.points.length >= 2 && !isClosedPoints(rotatedAbsPoints(el));

// A closed, stroke-less clone of an open line, arrow or freedraw, filled with the given colour.
export function shadowFor(el, { color = "#696969", fillStyle = "hachure", inheritWidth = true, groupId = null, newId } = {}) {
  if (!isOpenStroke(el)) return null;
  const pts = rotatedAbsPoints(el);
  if (pts.length < 3) return null;
  const closed = [...pts, [...pts[0]]];
  const style = styleOf(el);
  return lineFromPoints(el, closed, {
    newId,
    extra: {
      strokeColor: "transparent", backgroundColor: color, fillStyle,
      strokeWidth: inheritWidth ? style.strokeWidth : 2, strokeStyle: "solid",
      groupIds: groupId ? [...style.groupIds, groupId] : style.groupIds,
    },
  });
}
