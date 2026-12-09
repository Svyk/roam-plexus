import { centerOf, newElement, withAbsPoints } from "./elements.js";
import {
  BINDING_GAP, connectionGeometry, headsFor, isConnectable, orthogonalRoute, sidePoint, styleOf,
} from "./connector-tools.js";

// The connect op of px_apply (CLI-15): one bound arrow between two shapes, optionally leaving and arriving by a named
// side. Pure; built on connector-tools.
export const SIDES = Object.freeze(["auto", "top", "right", "bottom", "left"]);
export const CONNECT_KINDS = Object.freeze(["straight", "curved", "elbow"]);
export const CONNECT_HEADS = Object.freeze(["end", "both", "none"]);
const OUT = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
const axisOf = (n) => (Math.abs(n[0]) >= Math.abs(n[1]) ? "h" : "v");
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

const toward = (from, to) => {
  const a = centerOf(from);
  const b = centerOf(to);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return len < 1e-6 ? [1, 0] : [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
};

// Points, bindings and flags for an arrow from a to b. null when the two ends are too close to draw between.
export function connectGeometry(a, b, { fromSide = "auto", toSide = "auto", kind = "straight", gap = BINDING_GAP } = {}) {
  if (!isConnectable(a) || !isConnectable(b) || a.id === b.id) return null;
  if (fromSide === "auto" && toSide === "auto") return connectionGeometry(a, b, { kind, gap });
  const dirA = fromSide === "auto" ? toward(a, b) : OUT[fromSide];
  const dirB = toSide === "auto" ? toward(b, a) : OUT[toSide];
  if (!dirA || !dirB) return null;
  const sa = sidePoint(a, dirA, gap);
  const sb = sidePoint(b, dirB, gap);
  const len = dist(sa.point, sb.point);
  if (!(len >= 1)) return null;
  const bind = (el, fixedPoint) => ({ elementId: el.id, focus: 0, gap, fixedPoint });
  let points;
  if (kind === "elbow") points = orthogonalRoute(sa.point, axisOf(sa.normal), sb.point, axisOf(sb.normal));
  else if (kind === "curved") {
    const bow = Math.min(60, len * 0.2);
    const [p0, p1] = [sa.point, sb.point];
    points = [p0, [(p0[0] + p1[0]) / 2 + (-(p1[1] - p0[1]) / len) * bow, (p0[1] + p1[1]) / 2 + ((p1[0] - p0[0]) / len) * bow], p1];
  } else points = [sa.point, sb.point];
  if (points.length < 2 || points.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return null;
  return {
    points,
    startBinding: bind(a, sa.fixedPoint),
    endBinding: bind(b, sb.fixedPoint),
    elbowed: kind === "elbow",
    roundness: kind === "curved" ? { type: 2 } : null,
  };
}

// The new arrow element for a connect op, or null when there is no room. frameId follows the shapes when both share one.
export function buildConnectArrow(a, b, opts, newId) {
  const geo = connectGeometry(a, b, opts);
  if (!geo) return null;
  const patch = withAbsPoints({}, geo.points);
  return newElement("arrow", {
    ...styleOf(a), ...patch, points: patch.points,
    startBinding: geo.startBinding, endBinding: geo.endBinding, ...headsFor(opts?.heads ?? "end"),
    ...(geo.elbowed
      ? { elbowed: true, roundness: null, fixedSegments: null, startIsSpecial: null, endIsSpecial: null }
      : { elbowed: false, roundness: geo.roundness }),
    frameId: a.frameId && a.frameId === b.frameId ? a.frameId : null,
  }, { newId });
}
