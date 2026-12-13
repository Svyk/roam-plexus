import { BINDING_GAP, isConnectable, reaimArrow } from "./connector-tools.js";
import { routeArrow } from "./arrange.js";
import { arrowLabelRect } from "./arrowlabel.js";
import { absPoints, bump, centerOf, rotatePoint, translate, withAbsPoints } from "./elements.js";

const num = (v) => (Number.isFinite(v) ? v : 0);
const GEOM = ["x", "y", "width", "height", "angle"];
const TOL = 1e-6;

// Fallback for a non-elbowed arrow that reaimArrow gave up on (typically the direction reversed): a straight route
// between the two shapes when both ends are bound, otherwise each bound end point shifts by its target's centre delta.
function reroute(el, byId, prev, sId, eId) {
  const abs = absPoints(el);
  if (abs.length < 2 || !abs.every(([px, py]) => Number.isFinite(px) && Number.isFinite(py))) return null;
  const s = sId ? byId.get(sId) : null;
  const e = eId ? byId.get(eId) : null;
  const sOk = isConnectable(s);
  const eOk = isConnectable(e);
  if (abs.length === 2 && sOk && eOk && !num(el.angle) && !num(s.angle) && !num(e.angle)) {
    const routed = routeArrow(el, s, e);
    if (routed) return routed;
  }
  const next = abs.map((p) => [...p]);
  const shift = (target, index) => {
    const old = prev.get(target.id);
    if (!old) return;
    const [ax, ay] = centerOf(target);
    const [bx, by] = centerOf(old);
    next[index][0] += ax - bx;
    next[index][1] += ay - by;
  };
  if (sOk) shift(s, 0);
  if (eOk) shift(e, next.length - 1);
  if (next.every((p, i) => p[0] === abs[i][0] && p[1] === abs[i][1])) return null;
  return withAbsPoints(el, next);
}

// ---- elbow routing ----

const DIRS = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
const finite = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// Axis-aligned box of a shape; a rotated shape is approximated by the box around its rotated corners.
function boxOf(el) {
  const x = num(el.x);
  const y = num(el.y);
  const w = Math.abs(num(el.width));
  const h = Math.abs(num(el.height));
  const a = num(el.angle);
  if (!a) return { x, y, w, h };
  const c = [x + w / 2, y + h / 2];
  const pts = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map((p) => rotatePoint(p, c, a));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

// Exit port of a bound end: the fixedPoint on the box (face = closest edge), or the face midpoint chosen from where
// the other end lies. The port sits `gap` outside the face.
function portOf(box, binding, toward) {
  const fp = binding?.fixedPoint;
  let face;
  let fx = 0.5;
  let fy = 0.5;
  if (finite(fp)) {
    fx = Math.min(1, Math.max(0, fp[0]));
    fy = Math.min(1, Math.max(0, fp[1]));
    face = [["left", fx], ["right", 1 - fx], ["top", fy], ["bottom", 1 - fy]].sort((p, q) => p[1] - q[1])[0][0];
  } else {
    const dx = toward[0] - (box.x + box.w / 2);
    const dy = toward[1] - (box.y + box.h / 2);
    face = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : (dy >= 0 ? "bottom" : "top");
    fx = face === "left" ? 0 : face === "right" ? 1 : 0.5;
    fy = face === "top" ? 0 : face === "bottom" ? 1 : 0.5;
  }
  const dir = DIRS[face];
  const gap = Number.isFinite(binding?.gap) ? binding.gap : BINDING_GAP;
  return { point: [box.x + fx * box.w + dir[0] * gap, box.y + fy * box.h + dir[1] * gap], dir, box };
}

const cleanPath = (pts) => {
  const out = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last[0] - p[0]) > TOL || Math.abs(last[1] - p[1]) > TOL) out.push(p);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const a = out[i - 1];
    const b = out[i];
    const c = out[i + 1];
    if (Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) < TOL) out.splice(i, 1);
  }
  return out;
};

// True when an axis-aligned segment passes through the inside of a box (touching the edge is fine).
function cuts(p, q, box) {
  if (!box || (box.w <= 0 && box.h <= 0)) return false;
  const e = 0.5;
  const x0 = box.x + e;
  const x1 = box.x + box.w - e;
  const y0 = box.y + e;
  const y1 = box.y + box.h - e;
  if (x1 <= x0 || y1 <= y0) return false;
  if (Math.abs(p[1] - q[1]) < TOL) return p[1] > y0 && p[1] < y1 && Math.max(p[0], q[0]) > x0 && Math.min(p[0], q[0]) < x1;
  if (Math.abs(p[0] - q[0]) < TOL) return p[0] > x0 && p[0] < x1 && Math.max(p[1], q[1]) > y0 && Math.min(p[1], q[1]) < y1;
  return false;
}

function pathCost(pts, boxes) {
  let len = 0;
  let bad = 0;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1];
    const q = pts[i];
    len += Math.abs(q[0] - p[0]) + Math.abs(q[1] - p[1]);
    for (const b of boxes) if (cuts(p, q, b)) bad++;
    if (i > 1) {
      const o = pts[i - 2];
      const dot = (p[0] - o[0]) * (q[0] - p[0]) + (p[1] - o[1]) * (q[1] - p[1]);
      if (dot < 0) bad++;
    }
  }
  return bad * 1e6 + len + (pts.length - 2) * 20;
}

function routeBetween(s, e, margin) {
  const s1 = s.margin ? [s.point[0] + s.dir[0] * margin, s.point[1] + s.dir[1] * margin] : s.point;
  const e1 = e.margin ? [e.point[0] + e.dir[0] * margin, e.point[1] + e.dir[1] * margin] : e.point;
  const boxes = [s.box, e.box].filter((b) => b && (b.w > 0 || b.h > 0));
  const xs = [s1[0], e1[0], (s1[0] + e1[0]) / 2];
  const ys = [s1[1], e1[1], (s1[1] + e1[1]) / 2];
  for (const b of boxes) xs.push(b.x - margin, b.x + b.w + margin), ys.push(b.y - margin, b.y + b.h + margin);
  let best = null;
  let bestCost = Infinity;
  const consider = (mid) => {
    const pts = cleanPath([s.point, s1, ...mid, e1, e.point]);
    const cost = pathCost(pts, boxes);
    if (cost < bestCost) { best = pts; bestCost = cost; }
  };
  for (const x of xs) consider([[x, s1[1]], [x, e1[1]]]);
  for (const y of ys) consider([[s1[0], y], [e1[0], y]]);
  return best;
}

// Orthogonal route for an elbowed arrow between its bound shapes, ports from each binding's fixedPoint or from the
// relative position of the two shapes. An unbound end keeps its current point. Null when it cannot or need not change.
export function rerouteElbow(el, byId) {
  if (!el || el.type !== "arrow" || !el.elbowed) return null;
  const abs = absPoints(el);
  if (abs.length < 2 || !abs.every(finite)) return null;
  const sShape = el.startBinding ? byId.get(el.startBinding.elementId) : null;
  const eShape = el.endBinding ? byId.get(el.endBinding.elementId) : null;
  const sOk = isConnectable(sShape);
  const eOk = isConnectable(eShape);
  if (!sOk && !eOk) return null;
  const sBox = sOk ? boxOf(sShape) : null;
  const eBox = eOk ? boxOf(eShape) : null;
  const sFree = abs[0];
  const eFree = abs[abs.length - 1];
  const centre = (b) => [b.x + b.w / 2, b.y + b.h / 2];
  const sTo = eBox ? centre(eBox) : eFree;
  const eTo = sBox ? centre(sBox) : sFree;
  const free = (pt, toward, box) => {
    const dx = toward[0] - pt[0];
    const dy = toward[1] - pt[1];
    const dir = Math.abs(dx) >= Math.abs(dy) ? [dx >= 0 ? 1 : -1, 0] : [0, dy >= 0 ? 1 : -1];
    return { point: pt, dir, box, margin: false };
  };
  const s = sBox ? { ...portOf(sBox, el.startBinding, sTo), margin: true } : free(sFree, eBox ? sTo : eFree, null);
  const e = eBox ? { ...portOf(eBox, el.endBinding, eTo), margin: true } : free(eFree, sBox ? eTo : sFree, null);
  const margin = 20 + (Number.isFinite(el.strokeWidth) ? el.strokeWidth : 2);
  const pts = routeBetween(s, e, margin);
  if (!pts || pts.length < 2) return null;
  const same = pts.length === abs.length && pts.every((p, i) => Math.abs(p[0] - abs[i][0]) < 0.01 && Math.abs(p[1] - abs[i][1]) < 0.01);
  const patch = { ...withAbsPoints(el, pts), fixedSegments: null };
  if (same && el.fixedSegments == null) return null;
  if ("startIsSpecial" in el) patch.startIsSpecial = null;
  if ("endIsSpecial" in el) patch.endIsSpecial = null;
  return patch;
}

// One follow pass for pack commands: Excalidraw does not re-route bound arrows after updateScene, so an arrow whose
// bound shape was moved or resized by a command is re-aimed here. Arrows the command changed itself are left alone.
// Pure. Returns `after` itself when nothing needed to change.
export function followBound(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || before === after) return after;
  const prev = new Map();
  for (const el of before) if (el) prev.set(el.id, el);
  const byId = new Map();
  const deltas = new Map();
  for (const el of after) {
    if (!el) continue;
    byId.set(el.id, el);
    if (el.isDeleted || el.type === "arrow") continue;
    const old = prev.get(el.id);
    if (!old || old === el) continue;
    if (!GEOM.some((k) => Math.abs(num(el[k]) - num(old[k])) > TOL)) continue;
    const pure = Math.abs(num(el.width) - num(old.width)) <= TOL && Math.abs(num(el.height) - num(old.height)) <= TOL
      && Math.abs(num(el.angle) - num(old.angle)) <= TOL;
    deltas.set(el.id, { dx: num(el.x) - num(old.x), dy: num(el.y) - num(old.y), pure });
  }
  if (!deltas.size) return after;

  const labels = new Map();
  for (const el of after) {
    if (el && !el.isDeleted && el.type === "text" && el.containerId) {
      const list = labels.get(el.containerId);
      if (list) list.push(el); else labels.set(el.containerId, [el]);
    }
  }

  const patches = new Map();
  for (const el of after) {
    if (!el || el.isDeleted || el.type !== "arrow") continue;
    const sId = el.startBinding?.elementId;
    const eId = el.endBinding?.elementId;
    const sd = sId ? deltas.get(sId) : null;
    const ed = eId ? deltas.get(eId) : null;
    if (!sd && !ed) continue;
    const old = prev.get(el.id);
    if (old && old !== el && old.version !== el.version) continue;

    if (sId && eId && sd?.pure && ed?.pure && Math.abs(sd.dx - ed.dx) < TOL && Math.abs(sd.dy - ed.dy) < TOL) {
      patches.set(el.id, translate(el, sd.dx, sd.dy));
      for (const t of labels.get(el.id) ?? []) patches.set(t.id, translate(t, sd.dx, sd.dy));
      continue;
    }

    const patch = el.elbowed ? rerouteElbow(el, byId) : reaimArrow(el, byId, { multi: true }) ?? reroute(el, byId, prev, sId, eId);
    if (patch) {
      const arrow = bump(el, patch);
      patches.set(el.id, arrow);
      for (const t of labels.get(el.id) ?? []) {
        const pos = arrowLabelRect({ x: arrow.x, y: arrow.y, points: arrow.points }, num(t.width), num(t.height));
        if (Number.isFinite(pos.x) && Number.isFinite(pos.y)) patches.set(t.id, bump(t, pos));
      }
    }
  }
  if (!patches.size) return after;
  return after.map((el) => (el && patches.has(el.id) ? patches.get(el.id) : el));
}
