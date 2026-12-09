// Smoothed outline around a set of boxes (a mind-map subtree). Pure.

const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

/** Convex hull of [x, y] points (monotone chain). Fewer than three distinct points come back as they are. */
export function convexHull(points) {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const uniq = pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
  if (uniq.length < 3) return uniq;
  const lower = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

/**
 * rects: [{x, y, width, height}]. Returns the closed outline as a line element wants it: {x, y, width, height,
 * points} with points[0] = [0, 0] and the last point equal to the first. Corners are pushed out by `pad`, and a
 * long straight side gets a middle point so the curve through them does not cut across the boxes.
 * Returns null for no usable boxes.
 */
export function hullOutline(rects, pad = 18) {
  const corners = [];
  for (const r of rects || []) {
    if (!r || ![r.x, r.y, r.width, r.height].every(Number.isFinite)) continue;
    corners.push([r.x - pad, r.y - pad], [r.x + r.width + pad, r.y - pad], [r.x + r.width + pad, r.y + r.height + pad], [r.x - pad, r.y + r.height + pad]);
  }
  if (!corners.length) return null;
  const hull = convexHull(corners);
  const ring = [];
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    ring.push(a);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 4 * pad) ring.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  const [ox, oy] = ring[0];
  const points = [...ring, ring[0]].map(([px, py]) => [px - ox, py - oy]);
  let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
  for (const [px, py] of points) { x1 = Math.min(x1, px); y1 = Math.min(y1, py); x2 = Math.max(x2, px); y2 = Math.max(y2, py); }
  return { x: ox, y: oy, width: x2 - x1, height: y2 - y1, points };
}
