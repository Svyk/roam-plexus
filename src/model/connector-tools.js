import { absPoints, centerOf, isContainer, newElement, rotatePoint, withAbsPoints } from "./elements.js";
import { computeBoundTextPosition } from "./arrange.js";
import { elementBounds } from "./scene.js";

// Pure geometry and element construction for the connectors pack. Nothing here reads the DOM or the scene array:
// callers pass elements in and get new elements or patches out. Inputs are never mutated.
export const BINDING_GAP = 4;
export const TIDY_GAP = 8;
const EPS = 1e-6;

const num = (v) => (Number.isFinite(v) ? v : 0);
const fin = (pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]);
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

const CONNECTABLE = new Set(["rectangle", "ellipse", "diamond", "image", "frame", "magicframe", "embeddable", "iframe"]);

// Shapes an arrow can bind to: containers, images, frames, embeds and free text (text inside a container is not).
export const isConnectable = (el) => !!el && !el.isDeleted && (CONNECTABLE.has(el.type) || (el.type === "text" && !el.containerId));

const area = (el) => Math.abs(num(el.width) * num(el.height));

// The element that stands for a selection unit: the largest connectable one (bound text never counts).
export function representative(unit) {
  let best = null;
  for (const el of unit?.elements ?? []) {
    if (!isConnectable(el) || el.locked) continue;
    if (!best || area(el) > area(best)) best = el;
  }
  return best;
}

// ---- outline geometry (works in the shape's own frame, so rotated shapes are fine) ----

// Point where the line from the shape's centre towards `toward` leaves its outline, pushed `gap` further out.
export function outlinePoint(el, toward, gap = 0) {
  if (!el || !fin(toward)) return null;
  const c = centerOf(el);
  const angle = num(el.angle);
  const t = angle ? rotatePoint(toward, c, -angle) : toward;
  let dx = t[0] - c[0];
  let dy = t[1] - c[1];
  const len = Math.hypot(dx, dy);
  if (len < EPS) { dx = 1; dy = 0; } else { dx /= len; dy /= len; }
  const a = Math.abs(num(el.width)) / 2;
  const b = Math.abs(num(el.height)) / 2;
  let reach;
  if (a < EPS || b < EPS) reach = 0;
  else if (el.type === "ellipse") reach = 1 / Math.sqrt((dx / a) ** 2 + (dy / b) ** 2);
  else if (el.type === "diamond") reach = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);
  else reach = Math.min(dx ? a / Math.abs(dx) : Infinity, dy ? b / Math.abs(dy) : Infinity);
  if (!Number.isFinite(reach)) return null;
  const local = [c[0] + dx * (reach + gap), c[1] + dy * (reach + gap)];
  const out = angle ? rotatePoint(local, c, angle) : local;
  return fin(out) ? out : null;
}

const SIDES = [
  { side: "right", normal: [1, 0], fixed: [1, 0.5] },
  { side: "bottom", normal: [0, 1], fixed: [0.5, 1] },
  { side: "left", normal: [-1, 0], fixed: [0, 0.5] },
  { side: "top", normal: [0, -1], fixed: [0.5, 0] },
];

const worldNormal = (el, normal) => {
  const angle = num(el.angle);
  return angle ? rotatePoint(normal, [0, 0], angle) : normal;
};

// The side of `el` whose outward normal best matches the world direction `dir`, with the point `gap` outside it.
export function sidePoint(el, dir, gap = 0) {
  let best = null;
  for (const s of SIDES) {
    const n = worldNormal(el, s.normal);
    const score = n[0] * dir[0] + n[1] * dir[1];
    if (!best || score > best.score) best = { ...s, n, score };
  }
  const c = centerOf(el);
  const local = [num(el.x) + best.fixed[0] * num(el.width), num(el.y) + best.fixed[1] * num(el.height)];
  const onEdge = num(el.angle) ? rotatePoint(local, c, num(el.angle)) : local;
  return { point: [onEdge[0] + best.n[0] * gap, onEdge[1] + best.n[1] * gap], normal: best.n, fixedPoint: [...best.fixed], side: best.side };
}

const axisOf = (n) => (Math.abs(n[0]) >= Math.abs(n[1]) ? "h" : "v");

// Where a scene point sits on a shape as a 0..1 fraction of its own (unrotated) box.
export function fixedPointOf(el, point) {
  const c = centerOf(el);
  const p = num(el.angle) ? rotatePoint(point, c, -num(el.angle)) : point;
  const w = Math.abs(num(el.width)) || 1;
  const h = Math.abs(num(el.height)) || 1;
  const clamp = (v) => Math.min(1, Math.max(0, v));
  return [clamp((p[0] - num(el.x)) / w), clamp((p[1] - num(el.y)) / h)];
}

// Heading axis ("h" or "v") an elbow leaves a shape by, taken from the edge nearest to a point on it.
export function headingAtPoint(el, point) {
  const [fx, fy] = fixedPointOf(el, point);
  const edges = [[fx, [-1, 0]], [1 - fx, [1, 0]], [fy, [0, -1]], [1 - fy, [0, 1]]];
  edges.sort((p, q) => p[0] - q[0]);
  return axisOf(worldNormal(el, edges[0][1]));
}

// Orthogonal point list from p0 (leaving along ax0) to p1 (arriving along ax1). L shape when the axes differ, Z
// shape when they agree. Zero-length steps are dropped, so the result always has at least two points.
export function orthogonalRoute(p0, ax0, p1, ax1) {
  let pts;
  if (ax0 === ax1) {
    if (ax0 === "h") {
      if (Math.abs(p0[1] - p1[1]) < 0.5) pts = [p0, [p1[0], p0[1]]];
      else { const mx = (p0[0] + p1[0]) / 2; pts = [p0, [mx, p0[1]], [mx, p1[1]], p1]; }
    } else if (Math.abs(p0[0] - p1[0]) < 0.5) pts = [p0, [p0[0], p1[1]]];
    else { const my = (p0[1] + p1[1]) / 2; pts = [p0, [p0[0], my], [p1[0], my], p1]; }
  } else {
    pts = ax0 === "h" ? [p0, [p1[0], p0[1]], p1] : [p0, [p0[0], p1[1]], p1];
  }
  const out = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) > 0.01) out.push([p[0], p[1]]);
  if (out.length < 2) out.push([p1[0], p1[1]]);
  return out;
}

// ---- style and bindings ----

export function styleOf(el) {
  return {
    strokeColor: el?.strokeColor || "#1e1e1e",
    strokeWidth: el?.type === "text" ? 1 : Math.max(1, num(el?.strokeWidth) || 1),
    strokeStyle: el?.strokeStyle || "solid",
    roughness: Number.isFinite(el?.roughness) ? el.roughness : 0,
    opacity: Number.isFinite(el?.opacity) ? el.opacity : 100,
  };
}

export const withBound = (el, arrowId) => [...(el.boundElements ?? []), { id: arrowId, type: "arrow" }];

export function headsFor(mode) {
  if (mode === "both") return { startArrowhead: "arrow", endArrowhead: "arrow" };
  if (mode === "none") return { startArrowhead: null, endArrowhead: null };
  return { startArrowhead: null, endArrowhead: "arrow" };
}

const ARROW_KINDS = new Set(["straight", "curved", "elbow"]);

// Absolute points, bindings and flags for an arrow that joins shape a to shape b. Null when there is no room.
export function connectionGeometry(a, b, { kind = "straight", gap = BINDING_GAP } = {}) {
  if (!isConnectable(a) || !isConnectable(b) || a.id === b.id) return null;
  const ca = centerOf(a);
  const cb = centerOf(b);
  if (!fin(ca) || !fin(cb)) return null;
  const k = ARROW_KINDS.has(kind) ? kind : "straight";
  const bind = (el, fixedPoint) => ({ elementId: el.id, focus: 0, gap, ...(fixedPoint ? { fixedPoint } : {}) });
  if (k === "elbow") {
    const dx = cb[0] - ca[0];
    const dy = cb[1] - ca[1];
    const dir = Math.abs(dx) >= Math.abs(dy) ? [Math.sign(dx) || 1, 0] : [0, Math.sign(dy) || 1];
    const sa = sidePoint(a, dir, gap);
    const sb = sidePoint(b, [-dir[0], -dir[1]], gap);
    if (dist(sa.point, sb.point) < 1) return null;
    const pts = orthogonalRoute(sa.point, axisOf(sa.normal), sb.point, axisOf(sb.normal));
    return { points: pts, startBinding: bind(a, sa.fixedPoint), endBinding: bind(b, sb.fixedPoint), elbowed: true, roundness: null };
  }
  const p0 = outlinePoint(a, cb, gap);
  const p1 = outlinePoint(b, ca, gap);
  if (!p0 || !p1) return null;
  const len = dist(p0, p1);
  const forward = (p1[0] - p0[0]) * (cb[0] - ca[0]) + (p1[1] - p0[1]) * (cb[1] - ca[1]);
  if (len < 1 || forward <= 0) return null;
  let pts = [p0, p1];
  if (k === "curved") {
    const bow = Math.min(60, len * 0.2);
    const mid = [(p0[0] + p1[0]) / 2 + (-(p1[1] - p0[1]) / len) * bow, (p0[1] + p1[1]) / 2 + ((p1[0] - p0[0]) / len) * bow];
    pts = [p0, mid, p1];
  }
  return { points: pts, startBinding: bind(a), endBinding: bind(b), elbowed: false, roundness: k === "curved" ? { type: 2 } : null };
}

const elbowFlags = (on) => (on ? { elbowed: true, roundness: null, fixedSegments: null, startIsSpecial: null, endIsSpecial: null } : { elbowed: false });

// One bound arrow from a to b, styled after a. Null when the shapes overlap or coincide.
export function buildConnection(a, b, { kind = "straight", heads = "end", gap = BINDING_GAP } = {}, newId) {
  const geo = connectionGeometry(a, b, { kind, gap });
  if (!geo) return null;
  const patch = withAbsPoints({}, geo.points);
  return newElement("arrow", {
    ...styleOf(a), ...patch, points: patch.points,
    startBinding: geo.startBinding, endBinding: geo.endBinding, ...headsFor(heads),
    ...(geo.elbowed ? elbowFlags(true) : { elbowed: false, roundness: geo.roundness }),
    frameId: a.frameId && a.frameId === b.frameId ? a.frameId : null,
  }, { newId });
}

// pairs: [[i, j], ...] indexes into shapes. Returns the new arrows, the boundElements patch for every shape that
// gained one (Map id -> array) and how many pairs had no room for an arrow.
export function buildConnections(shapes, pairs, opts, newId) {
  const arrows = [];
  const bound = new Map();
  let skipped = 0;
  for (const [i, j] of pairs) {
    const arrow = buildConnection(shapes[i], shapes[j], opts, newId);
    if (!arrow) { skipped += 1; continue; }
    arrows.push(arrow);
    for (const s of [shapes[i], shapes[j]]) bound.set(s.id, withBound({ ...s, boundElements: bound.get(s.id) ?? s.boundElements }, arrow.id));
  }
  return { arrows, bound, skipped };
}

export const chainPairs = (n) => Array.from({ length: Math.max(0, n - 1) }, (_, i) => [i, i + 1]);
export const hubPairs = (n) => Array.from({ length: Math.max(0, n - 1) }, (_, i) => [0, i + 1]);

// Representatives of the selection units in the requested order: "selection" (as given), "x" (left to right, then
// top to bottom) or "y" (top to bottom, then left to right). Units without a connectable element are dropped.
export function orderedShapes(units, { order = "selection", selectionIds = [] } = {}) {
  const rank = new Map((selectionIds || []).map((id, i) => [id, i]));
  const items = (units || []).map((u) => ({ el: representative(u), at: Math.min(...u.ids.map((id) => rank.get(id) ?? Infinity)) })).filter((it) => it.el);
  const cx = (el) => centerOf(el)[0];
  const cy = (el) => centerOf(el)[1];
  if (order === "x") items.sort((p, q) => cx(p.el) - cx(q.el) || cy(p.el) - cy(q.el));
  else if (order === "y") items.sort((p, q) => cy(p.el) - cy(q.el) || cx(p.el) - cx(q.el));
  else if (items.some((it) => Number.isFinite(it.at))) items.sort((p, q) => p.at - q.at);
  else items.sort((p, q) => cx(p.el) - cx(q.el) || cy(p.el) - cy(q.el));
  return items.map((it) => it.el);
}

// ---- connection point (SCR-93) ----

// A small bullet to the left of a free text, grouped with it. Returns { text, bullet } patches/elements or null.
export function connectionPoint(text, groupId, newId) {
  if (!text || text.type !== "text" || text.containerId || text.locked || !groupId) return null;
  const size = Math.max(2, num(text.fontSize) / 2 || 10);
  const lineH = num(text.fontSize) * (num(text.lineHeight) || 1.25);
  const tc = centerOf(text);
  const raw = [num(text.x) - 10 - size / 2, num(text.y) + lineH / 2];
  const c = num(text.angle) ? rotatePoint(raw, tc, num(text.angle)) : raw;
  if (!fin(c)) return null;
  const groupIds = [groupId, ...(text.groupIds ?? [])];
  const bullet = newElement("ellipse", {
    x: c[0] - size / 2, y: c[1] - size / 2, width: size, height: size,
    strokeColor: text.strokeColor || "#1e1e1e", backgroundColor: text.strokeColor || "#1e1e1e", fillStyle: "solid",
    strokeWidth: 1, opacity: Number.isFinite(text.opacity) ? text.opacity : 100, groupIds, frameId: text.frameId ?? null,
  }, { newId });
  return { textPatch: { groupIds }, bullet };
}

// ---- line style conversion (SCR-95) ----

const stripFixed = (b) => {
  if (!b) return b ?? null;
  const { fixedPoint: _f, ...rest } = b;
  return rest;
};

const endpoints = (el) => {
  const abs = absPoints(el);
  return abs.length >= 2 && abs.every(fin) ? abs : null;
};

// Patch that turns a line or arrow into an orthogonal (elbow) path between its end points. Bound ends gain a
// fixedPoint taken from where the end touches the shape. Null when it is already an elbow or cannot be done.
export function elbowPatch(el, byId = new Map()) {
  if (!el || (el.type !== "arrow" && el.type !== "line") || el.elbowed) return null;
  const abs = endpoints(el);
  if (!abs) return null;
  const p0 = abs[0];
  const p1 = abs[abs.length - 1];
  const isArrow = el.type === "arrow";
  const sShape = isArrow ? byId.get(el.startBinding?.elementId) : null;
  const eShape = isArrow ? byId.get(el.endBinding?.elementId) : null;
  const dominant = Math.abs(p1[0] - p0[0]) >= Math.abs(p1[1] - p0[1]) ? "h" : "v";
  const ax0 = sShape ? headingAtPoint(sShape, p0) : dominant;
  const ax1 = eShape ? headingAtPoint(eShape, p1) : dominant;
  const pts = orthogonalRoute(p0, ax0, p1, ax1);
  const patch = { ...withAbsPoints(el, pts), roundness: null };
  if (!isArrow) return patch;
  const bind = (b, shape, pt) => (b && shape ? { ...b, focus: 0, fixedPoint: fixedPointOf(shape, pt) } : b ?? null);
  return { ...patch, ...elbowFlags(true), startBinding: bind(el.startBinding, sShape, p0), endBinding: bind(el.endBinding, eShape, p1) };
}

// Straight patch: first and last point only, round or elbow flags cleared.
export function straightPatch(el) {
  if (!el || (el.type !== "arrow" && el.type !== "line")) return null;
  const abs = endpoints(el);
  if (!abs) return null;
  if (abs.length === 2 && !el.elbowed && el.roundness == null) return null;
  const patch = { ...withAbsPoints(el, [abs[0], abs[abs.length - 1]]), roundness: null };
  if (el.type !== "arrow") return patch;
  return { ...patch, elbowed: false, fixedSegments: null, startBinding: stripFixed(el.startBinding), endBinding: stripFixed(el.endBinding) };
}

// Curved patch: round corners; a bow is added to a two-point path so the curve is visible.
export function curvedPatch(el) {
  if (!el || (el.type !== "arrow" && el.type !== "line")) return null;
  const abs = endpoints(el);
  if (!abs) return null;
  let pts = abs;
  if (abs.length === 2) {
    const [p0, p1] = abs;
    const len = dist(p0, p1);
    if (len < 1) return null;
    const bow = Math.min(60, len * 0.2);
    pts = [p0, [(p0[0] + p1[0]) / 2 - ((p1[1] - p0[1]) / len) * bow, (p0[1] + p1[1]) / 2 + ((p1[0] - p0[0]) / len) * bow], p1];
  } else if (el.roundness && !el.elbowed) return null;
  const patch = { ...withAbsPoints(el, pts), roundness: { type: 2 } };
  if (el.type !== "arrow") return patch;
  return { ...patch, elbowed: false, fixedSegments: null, startBinding: stripFixed(el.startBinding), endBinding: stripFixed(el.endBinding) };
}

// ---- re-aiming bound arrows (SCR-96, FORK-73) ----

// Patch that moves a bound end onto the outline of its shape along the centre line. `gap` null keeps each binding's
// own gap. Multi-point arrows aim at the neighbouring point; with `multi` false only straight two-point arrows pass.
export function reaimArrow(el, byId, { gap = null, multi = false } = {}) {
  if (!el || el.type !== "arrow" || el.elbowed || num(el.angle)) return null;
  const abs = endpoints(el);
  if (!abs || (!multi && abs.length !== 2)) return null;
  const n = abs.length;
  const sShape = el.startBinding ? byId.get(el.startBinding.elementId) : null;
  const eShape = el.endBinding ? byId.get(el.endBinding.elementId) : null;
  const sOk = sShape && isConnectable(sShape);
  const eOk = eShape && isConnectable(eShape);
  if (!sOk && !eOk) return null;
  const g = (b) => (gap == null ? num(b?.gap) : gap);
  const next = abs.map((p) => [p[0], p[1]]);
  const sTarget = n === 2 && eOk ? centerOf(eShape) : abs[1];
  const eTarget = n === 2 && sOk ? centerOf(sShape) : abs[n - 2];
  if (sOk) { const p = outlinePoint(sShape, sTarget, g(el.startBinding)); if (p) next[0] = p; }
  if (eOk) { const p = outlinePoint(eShape, eTarget, g(el.endBinding)); if (p) next[n - 1] = p; }
  if (n === 2) {
    const before = [abs[1][0] - abs[0][0], abs[1][1] - abs[0][1]];
    const after = [next[1][0] - next[0][0], next[1][1] - next[0][1]];
    if (Math.hypot(...after) < 1 || (before[0] * after[0] + before[1] * after[1] < 0 && Math.hypot(...before) > 1)) return null;
  }
  const moved = next.some((p, i) => Math.abs(p[0] - abs[i][0]) > 0.01 || Math.abs(p[1] - abs[i][1]) > 0.01);
  const rebind = (b, ok) => (b && ok ? { ...b, focus: 0, ...(gap == null ? {} : { gap }) } : b ?? null);
  const startBinding = rebind(el.startBinding, sOk);
  const endBinding = rebind(el.endBinding, eOk);
  const bindChanged = (b, o) => (b?.focus ?? 0) !== (o?.focus ?? 0) || (b?.gap ?? 0) !== (o?.gap ?? 0);
  if (!moved && !bindChanged(startBinding, el.startBinding) && !bindChanged(endBinding, el.endBinding)) return null;
  return { ...withAbsPoints(el, next), startBinding, endBinding };
}

// ---- cycling arrowheads (FORK-41) ----

// end only -> both -> start only -> none -> end only. Keeps the head shape the arrow already uses.
export function cycleHeads(el) {
  if (!el || el.type !== "arrow") return null;
  const head = el.endArrowhead ?? el.startArrowhead ?? "arrow";
  const s = !!el.startArrowhead;
  const e = !!el.endArrowhead;
  if (!s && e) return { startArrowhead: head, endArrowhead: head };
  if (s && e) return { startArrowhead: head, endArrowhead: null };
  if (s) return { startArrowhead: null, endArrowhead: null };
  return { startArrowhead: null, endArrowhead: head };
}

// ---- label on an arrow ----

// Top-left of a bound arrow label: centred on the point halfway along the arrow's path.
export function arrowLabelPosition(arrow, text) {
  const abs = endpoints(arrow);
  if (!abs) return null;
  let total = 0;
  for (let i = 1; i < abs.length; i += 1) total += dist(abs[i - 1], abs[i]);
  let left = total / 2;
  let at = abs[0];
  for (let i = 1; i < abs.length; i += 1) {
    const seg = dist(abs[i - 1], abs[i]);
    if (left <= seg || i === abs.length - 1) {
      const f = seg ? Math.min(1, left / seg) : 0;
      at = [abs[i - 1][0] + (abs[i][0] - abs[i - 1][0]) * f, abs[i - 1][1] + (abs[i][1] - abs[i - 1][1]) * f];
      break;
    }
    left -= seg;
  }
  const pos = { x: at[0] - num(text.width) / 2, y: at[1] - num(text.height) / 2 };
  return fin([pos.x, pos.y]) ? pos : null;
}

// ---- next step (SCR-98) ----

export const DIRECTIONS = { right: [1, 0], down: [0, 1], left: [-1, 0], up: [0, -1] };

const innerWidth = (box) => {
  const w = Math.abs(num(box.width));
  if (box.type === "ellipse") return Math.max(10, w * Math.SQRT1_2 - 10);
  if (box.type === "diamond") return Math.max(10, w / 2 - 10);
  return Math.max(10, w - 10);
};

// Greedy word wrap by measured width. Explicit line breaks stay.
export function wrapLines(text, maxWidth, measure, fontSize) {
  const out = [];
  for (const para of String(text).split("\n")) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const trial = cur ? `${cur} ${word}` : word;
      if (cur && measure(trial, fontSize) > maxWidth) { out.push(cur); cur = word; } else cur = trial;
    }
    out.push(cur);
  }
  return out;
}

// A new box beside `src` (same size and style) holding `text`, plus a bound arrow src -> box. `srcText` is the
// source's bound text, used for font settings. Returns { box, textEl, arrow, srcBound } or null.
export function nextStep(src, srcText, { text = "", direction = "right", gap = 80, measure }, newId) {
  const dir = DIRECTIONS[direction];
  if (!dir || !isConnectable(src) || !Number.isFinite(gap) || typeof measure !== "function") return null;
  const g = Math.max(0, gap);
  const fontSrc = src.type === "text" ? src : srcText;
  const fontSize = num(fontSrc?.fontSize) || 20;
  const fontFamily = fontSrc?.fontFamily ?? 5;
  const lineHeight = num(fontSrc?.lineHeight) || 1.25;
  const textColor = fontSrc?.strokeColor || src.strokeColor || "#1e1e1e";
  const container = isContainer(src);
  const style = styleOf(src);
  let width = Math.abs(num(src.width));
  let height = Math.abs(num(src.height));
  if (src.type === "text") { width = Math.max(120, width + 40); height = Math.max(60, height + 24); }
  if (width < 1 || height < 1) return null;
  const proto = { type: container ? src.type : "rectangle", width, height };
  let lines = [];
  let textW = 0;
  let textH = 0;
  if (String(text).trim()) {
    lines = wrapLines(String(text).trim(), innerWidth(proto), measure, fontSize);
    textW = Math.max(...lines.map((l) => num(measure(l, fontSize))));
    textH = lines.length * fontSize * lineHeight;
    if (textW > innerWidth(proto)) width += textW - innerWidth(proto);
    if (textH > height - 10) height = textH + 10;
  }
  const sc = centerOf(src);
  const cx = sc[0] + dir[0] * (Math.abs(num(src.width)) / 2 + g + width / 2);
  const cy = sc[1] + dir[1] * (Math.abs(num(src.height)) / 2 + g + height / 2);
  const boxX = (dir[0] ? cx : sc[0]) - width / 2;
  const boxY = (dir[1] ? cy : sc[1]) - height / 2;
  const box = newElement(proto.type, {
    ...style, x: boxX, y: boxY, width, height,
    backgroundColor: container ? src.backgroundColor ?? "transparent" : "transparent",
    fillStyle: container ? src.fillStyle ?? "solid" : "solid",
    roundness: container ? src.roundness ?? null : { type: 3 },
    frameId: src.frameId ?? null,
  }, { newId });
  if (!Number.isFinite(box.x) || !Number.isFinite(box.y)) return null;
  const arrow = buildConnection(src, box, { kind: "straight", heads: "end", gap: BINDING_GAP }, newId);
  if (!arrow) return null;
  let textEl = null;
  const boundRefs = [];
  if (lines.length) {
    textEl = newElement("text", {
      x: 0, y: 0, width: textW, height: textH, text: lines.join("\n"), originalText: String(text).trim(), fontSize, fontFamily,
      strokeColor: textColor, textAlign: "center", verticalAlign: "middle", containerId: box.id, lineHeight,
      frameId: box.frameId,
    }, { newId });
    Object.assign(textEl, computeBoundTextPosition(box, textEl));
    boundRefs.push({ id: textEl.id, type: "text" });
  }
  boundRefs.push({ id: arrow.id, type: "arrow" });
  box.boundElements = boundRefs;
  return { box, textEl, arrow, srcBound: withBound(src, arrow.id) };
}

// ---- branch lines (SCR-44) ----

// Stub connector from a parent shape to several children. The trunk sits halfway between the parent's edge and the
// nearest child. Direction is "right" or "down", chosen from where the children are. Returns { elements, bound }
// or { error } when the children are not clearly to the right of or below the parent.
export function branchLines(parent, children, newId) {
  const kids = (children || []).filter((k) => isConnectable(k) && k.id !== parent?.id);
  if (!isConnectable(parent) || !kids.length) return { error: "Select a parent and at least one more shape" };
  const pb = elementBounds(parent);
  const kb = kids.map((k) => elementBounds(k));
  const pc = centerOf(parent);
  const mean = (i) => kids.reduce((s, k) => s + centerOf(k)[i], 0) / kids.length;
  const dx = mean(0) - pc[0];
  const dy = mean(1) - pc[1];
  const down = dy > 0 && dy >= Math.abs(dx);
  if (!down && dx <= 0) return { error: "Put the other shapes to the right of or below the first" };
  // Work along (main axis) and across, so right and down share one code path.
  const a = down ? 1 : 0;
  const c = 1 - a;
  const edgeEnd = pb[a + 2];
  const nearest = Math.min(...kb.map((b) => b[a]));
  if (nearest - edgeEnd < 16) return { error: "Leave some space between the first shape and the others" };
  const trunk = edgeEnd + (nearest - edgeEnd) / 2;
  const real = (along, across) => (down ? [across, along] : [along, across]);
  const style = styleOf(parent);
  const elements = [];
  const bound = new Map();
  const bind = (shape, arrowId) => bound.set(shape.id, withBound({ ...shape, boundElements: bound.get(shape.id) ?? shape.boundElements }, arrowId));
  const arrowFrom = (p0, p1, extra) => {
    const patch = withAbsPoints({}, [p0, p1]);
    return newElement("arrow", { ...style, ...patch, points: patch.points, elbowed: false, startArrowhead: null, endArrowhead: null, ...extra }, { newId });
  };
  const parentStart = outlinePoint(parent, real(trunk, pc[c]), BINDING_GAP);
  if (!parentStart) return { error: "Could not place the branch" };
  const lead = arrowFrom(parentStart, real(trunk, pc[c]), { endArrowhead: "dot", startBinding: { elementId: parent.id, focus: 0, gap: BINDING_GAP } });
  elements.push(lead);
  bind(parent, lead.id);
  const crosses = [pc[c]];
  for (const k of kids) {
    const kc = centerOf(k);
    const from = real(trunk, kc[c]);
    const end = outlinePoint(k, from, BINDING_GAP);
    if (!end) continue;
    const stub = arrowFrom(from, end, { endBinding: { elementId: k.id, focus: 0, gap: BINDING_GAP } });
    elements.push(stub);
    bind(k, stub.id);
    crosses.push(kc[c]);
  }
  if (elements.length < 2) return { error: "Could not place the branch" };
  const lo = Math.min(...crosses);
  const hi = Math.max(...crosses);
  if (hi - lo > 0.5) {
    const patch = withAbsPoints({}, [real(trunk, lo), real(trunk, hi)]);
    elements.push(newElement("line", { ...style, ...patch, points: patch.points }, { newId }));
  }
  return { elements, bound, direction: down ? "down" : "right" };
}
