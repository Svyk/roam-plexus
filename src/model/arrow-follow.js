import { isConnectable, reaimArrow } from "./connector-tools.js";
import { routeArrow } from "./arrange.js";
import { arrowLabelRect } from "./arrowlabel.js";
import { absPoints, bump, centerOf, translate, withAbsPoints } from "./elements.js";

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

    const patch = reaimArrow(el, byId, { multi: true }) ?? (el.elbowed ? null : reroute(el, byId, prev, sId, eId));
    if (patch) {
      const arrow = bump(el, patch);
      patches.set(el.id, arrow);
      for (const t of labels.get(el.id) ?? []) {
        const pos = arrowLabelRect({ x: arrow.x, y: arrow.y, points: arrow.points }, num(t.width), num(t.height));
        if (Number.isFinite(pos.x) && Number.isFinite(pos.y)) patches.set(t.id, bump(t, pos));
      }
      continue;
    }

    const ends = [];
    if (sId) ends.push(sd);
    if (eId) ends.push(ed);
    const first = ends[0];
    if (!first || !first.pure) continue;
    if (!ends.every((d) => d && d.pure && Math.abs(d.dx - first.dx) < TOL && Math.abs(d.dy - first.dy) < TOL)) continue;
    patches.set(el.id, translate(el, first.dx, first.dy));
    for (const t of labels.get(el.id) ?? []) patches.set(t.id, translate(t, first.dx, first.dy));
  }
  if (!patches.size) return after;
  return after.map((el) => (el && patches.has(el.id) ? patches.get(el.id) : el));
}
