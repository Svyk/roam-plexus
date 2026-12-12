import { elementBounds } from "./scene.js";

// px_check_layout (CLI-41, CLI-42): read-only checks over a scene. Pure; advice, not a quality verdict.
export const FINDING_CAP = 40;
const GAP = 40;
const PAD = 8;
const OVERLAP_RUN = 24;
const OVERLAP_TOL = 3;
const OVERLAP_MAX = 400;
const SHAPES = new Set(["rectangle", "ellipse", "diamond", "image", "embeddable"]);
const INSET = Object.freeze({ rectangle: 1, ellipse: 0.707, diamond: 0.5 });

const fin = (v) => typeof v === "number" && Number.isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10;
const isLinear = (el) => el.type === "arrow" || el.type === "line";

function numbersOk(el) {
  for (const key of ["x", "y", "width", "height", "angle"]) if (el[key] !== undefined && !fin(el[key])) return false;
  if (Array.isArray(el.points)) for (const p of el.points) if (!Array.isArray(p) || !fin(p[0]) || !fin(p[1])) return false;
  return true;
}

function pathLength(el) {
  const pts = Array.isArray(el.points) ? el.points : [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return total;
}

function absPolyline(el) {
  const pts = Array.isArray(el.points) ? el.points : [];
  if (pts.length < 2) return null;
  return pts.map((p) => [el.x + p[0], el.y + p[1]]);
}

// Length of the stretch where segment pq and segment rs lie on one line (within tol), 0 when they do not.
function collinearRun(p, q, r, s, tol) {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return 0;
  const ux = dx / len;
  const uy = dy / len;
  const off = (t) => Math.abs((t[0] - p[0]) * uy - (t[1] - p[1]) * ux);
  if (off(r) > tol || off(s) > tol) return 0;
  const a = (r[0] - p[0]) * ux + (r[1] - p[1]) * uy;
  const b = (s[0] - p[0]) * ux + (s[1] - p[1]) * uy;
  return Math.max(0, Math.min(len, Math.max(a, b)) - Math.max(0, Math.min(a, b)));
}

function boxOf(el) {
  const b = elementBounds(el);
  return b && b.every(fin) ? b : null;
}

function median(sorted) {
  const n = sorted.length;
  return n ? (n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2) : 0;
}

// elements: the scene (deleted ones are ignored). Returns { findings, counts, bounds, free }.
// findings: [{ code, ids, message, fix }]; at most FINDING_CAP per code, `counts` has the full totals.
export function checkLayout(elements) {
  const findings = [];
  const counts = {};
  const add = (code, ids, message, fix) => {
    counts[code] = (counts[code] || 0) + 1;
    if (counts[code] <= FINDING_CAP) findings.push({ code, ids, message, fix });
  };
  const live = [];
  const byId = new Map();
  const seen = new Set();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || typeof el !== "object" || el.isDeleted) continue;
    if (typeof el.id !== "string" || !el.id) { add("MISSING_ID", [], "An element has no id.", "Remove it or give it an id."); continue; }
    if (seen.has(el.id)) { add("DUPLICATE_ID", [el.id], "Two elements share this id.", "Delete one of them and re-add it."); continue; }
    seen.add(el.id);
    live.push(el);
    byId.set(el.id, el);
  }

  const usable = [];
  for (const el of live) {
    if (!numbersOk(el)) { add("NON_FINITE", [el.id], "A position, size, angle or point is not a finite number.", "Update it with real numbers or delete it."); continue; }
    usable.push(el);
  }

  for (const el of usable) {
    if (el.type === "text" && el.containerId) {
      const owner = byId.get(el.containerId);
      if (!owner) { add("DANGLING_BINDING", [el.id], "This text is bound to a container that is gone.", "Update its containerId or delete it."); continue; }
      if (isLinear(owner)) {
        const length = pathLength(owner);
        if ((el.width || 0) > length + 0.5) add("ARROW_LABEL_LONG", [owner.id, el.id], "The label is longer than its arrow.", "Lengthen the arrow or shorten the label.");
        continue;
      }
      const inset = INSET[owner.type] ?? 1;
      const room = Math.max(0, (owner.width || 0) * inset - PAD);
      const roomH = Math.max(0, (owner.height || 0) * inset - PAD);
      if ((el.width || 0) > room + 0.5 || (el.height || 0) > roomH + 0.5) {
        add("TEXT_OVERFLOW", [owner.id, el.id], "The label is larger than its shape.", "Widen the shape or shorten the label.");
      }
    }
    if (isLinear(el)) {
      for (const end of ["startBinding", "endBinding"]) {
        const id = el[end]?.elementId;
        if (!id) continue;
        const target = byId.get(id);
        if (!target) add("DANGLING_BINDING", [el.id], "An arrow end is bound to a shape that is gone.", "Update the arrow's start or end, or delete it.");
      }
    }
  }

  // Two arrows drawn along one path (B to A on top of A to B). Arrows that fan out of, or into, one shape may share the
  // trunk next to it; arrows joining the same two shapes, or no common shape, may not.
  const lines = [];
  for (const el of usable) {
    if (!isLinear(el)) continue;
    const pts = absPolyline(el);
    if (!pts) continue;
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const ends = [el.startBinding?.elementId, el.endBinding?.elementId].filter(Boolean);
    lines.push({ el, pts, ends: new Set(ends), both: ends.length === 2, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
  }
  if (lines.length <= OVERLAP_MAX) {
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        const a = lines[i];
        const b = lines[j];
        if (a.box[2] + OVERLAP_TOL < b.box[0] || b.box[2] + OVERLAP_TOL < a.box[0] || a.box[3] + OVERLAP_TOL < b.box[1] || b.box[3] + OVERLAP_TOL < a.box[1]) continue;
        const common = [...a.ends].filter((id) => b.ends.has(id)).length;
        const samePair = a.both && b.both && a.ends.size === 2 && b.ends.size === 2 && common === 2;
        if (common > 0 && !samePair) continue;
        let hit = false;
        for (let m = 1; m < a.pts.length && !hit; m++) {
          for (let n = 1; n < b.pts.length && !hit; n++) {
            if (collinearRun(a.pts[m - 1], a.pts[m], b.pts[n - 1], b.pts[n], OVERLAP_TOL) >= OVERLAP_RUN) hit = true;
          }
        }
        if (hit) add("ARROW_OVERLAP", [a.el.id, b.el.id], "Two arrows run along the same path.", "Route one round the outside or bend it.");
      }
    }
  }

  // Overlap: sweep over x. Containment is allowed (cards inside a panel); a partial overlap is reported.
  const shapes = [];
  for (const el of usable) {
    if (!SHAPES.has(el.type) || el.containerId) continue;
    const b = boxOf(el);
    if (b) shapes.push({ el, b });
  }
  shapes.sort((a, c) => a.b[0] - c.b[0]);
  const linked = new Map();
  for (const el of usable) {
    if (!isLinear(el)) continue;
    const a = el.startBinding?.elementId;
    const c = el.endBinding?.elementId;
    if (a && c) { (linked.get(a) ?? linked.set(a, new Set()).get(a)).add(c); (linked.get(c) ?? linked.set(c, new Set()).get(c)).add(a); }
  }
  let active = [];
  for (const s of shapes) {
    active = active.filter((o) => o.b[2] > s.b[0]);
    for (const o of active) {
      const ix = Math.min(o.b[2], s.b[2]) - Math.max(o.b[0], s.b[0]);
      const iy = Math.min(o.b[3], s.b[3]) - Math.max(o.b[1], s.b[1]);
      if (!(ix > 2 && iy > 2)) continue;
      const contains = (p, q) => p.b[0] <= q.b[0] && p.b[1] <= q.b[1] && p.b[2] >= q.b[2] && p.b[3] >= q.b[3];
      if (contains(o, s) || contains(s, o)) continue;
      const gs = new Set(s.el.groupIds || []);
      if ((o.el.groupIds || []).some((g) => gs.has(g))) continue;
      if (linked.get(o.el.id)?.has(s.el.id)) continue;
      add("OVERLAP", [o.el.id, s.el.id], "Two shapes overlap and are not grouped or joined by an arrow.", "Move one of them apart, or group them.");
    }
    active.push(s);
  }

  // Far outside the rest: centre far from the median centre compared with the typical spread.
  const boxes = [];
  for (const el of usable) {
    if (el.type === "text" && el.containerId) continue;
    const b = boxOf(el);
    if (b) boxes.push({ id: el.id, cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2 });
  }
  if (boxes.length >= 5) {
    const mx = median(boxes.map((b) => b.cx).sort((a, c) => a - c));
    const my = median(boxes.map((b) => b.cy).sort((a, c) => a - c));
    const dist = boxes.map((b) => Math.hypot(b.cx - mx, b.cy - my));
    const sorted = [...dist].sort((a, c) => a - c);
    const limit = Math.max(2000, 6 * sorted[Math.floor(sorted.length * 0.75)]);
    boxes.forEach((b, i) => {
      if (dist[i] > limit) add("OUTLIER", [b.id], "This element sits far away from the rest of the drawing.", "Move it next to the others or delete it.");
    });
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of usable) {
    const b = boxOf(el);
    if (!b) continue;
    minX = Math.min(minX, b[0]); minY = Math.min(minY, b[1]); maxX = Math.max(maxX, b[2]); maxY = Math.max(maxY, b[3]);
  }
  const has = Number.isFinite(minX);
  const bounds = has ? { x: r1(minX), y: r1(minY), width: r1(maxX - minX), height: r1(maxY - minY) } : null;
  const free = has
    ? { right: { x: r1(maxX + GAP), y: r1(minY) }, below: { x: r1(minX), y: r1(maxY + GAP) }, gap: GAP }
    : { right: { x: 0, y: 0 }, below: { x: 0, y: 0 }, gap: GAP };
  return { findings, counts, total: Object.values(counts).reduce((a, n) => a + n, 0), elementCount: live.length, bounds, free };
}
