import { bump, translate } from "./elements.js";
import { checkLayout } from "./agent-layout.js";
import { planOps } from "./agent-ops.js";
import { LAYOUT_KINDS, LAYOUT_DIRECTIONS, planLayout } from "./layout-tools.js";
import { C } from "./starter/kit.js";

// px_draw_graph: nodes and links in, placed elements out. Pure. The shapes and bound arrows come from the same op
// compiler px_apply uses (planOps); planLayout then places them and routes the arrows.
export const MAX_GRAPH_NODES = 150;
export const MAX_GRAPH_EDGES = 300;
export const GRAPH_SHAPES = Object.freeze(["box", "round", "ellipse", "diamond", "sticky", "text"]);
export const EDGE_STYLES = Object.freeze(["solid", "dashed", "dotted"]);
export const EDGE_HEADS = Object.freeze(["end", "both", "none"]);
export const EDGE_KINDS = Object.freeze(["elbow", "straight", "curved"]);
export const GRAPH_COLORS = Object.freeze({
  yellow: C.yellow, blue: C.blue, green: C.green, coral: C.coral, sand: C.sand, paper: C.paper,
  red: "#ffa8a8", teal: "#96f2d7", grey: "#dee2e6",
});
export const GRAPH_GAP = 160;
const NODE_ID = /^[A-Za-z0-9_.-]{1,40}$/;
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const MIN_WIDTH = 120;
const FRAME_PAD = 40;
const SIZED = new Set(["rectangle", "ellipse", "diamond"]);
const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const nodeKey = (id) => `n/${id}`;

// { errors, nodes, edges, warnings, layout }: normalized input, or the list of problems (each names the field).
export function checkGraphInput({ nodes, edges, layout, at, frame } = {}) {
  const errors = [];
  const warnings = [];
  if (!Array.isArray(nodes) || nodes.length < 1 || nodes.length > MAX_GRAPH_NODES) return { errors: [`nodes must be a list of 1 to ${MAX_GRAPH_NODES}`] };
  const list = edges === undefined ? [] : edges;
  if (!Array.isArray(list) || list.length > MAX_GRAPH_EDGES) return { errors: [`edges must be a list of at most ${MAX_GRAPH_EDGES}`] };
  const ids = new Set();
  const outNodes = [];
  nodes.forEach((n, i) => {
    const at_ = `nodes[${i}]`;
    if (!isPlain(n)) { errors.push(`${at_} must be an object`); return; }
    for (const key of Object.keys(n)) if (!["id", "label", "shape", "color", "width"].includes(key)) errors.push(`${at_}: unknown field ${key}`);
    if (typeof n.id !== "string" || !NODE_ID.test(n.id)) { errors.push(`${at_}.id must be 1-40 characters of letters, digits, _ . -`); return; }
    if (ids.has(n.id)) { errors.push(`${at_}: duplicate node id ${n.id}`); return; }
    ids.add(n.id);
    if (typeof n.label !== "string" || !n.label.trim() || n.label.length > 500) errors.push(`${at_}.label must be 1-500 characters`);
    const shape = n.shape ?? "round";
    if (!GRAPH_SHAPES.includes(shape)) errors.push(`${at_}.shape must be one of ${GRAPH_SHAPES.join(", ")}`);
    if (n.color !== undefined && !(typeof n.color === "string" && (Object.hasOwn(GRAPH_COLORS, n.color) || HEX.test(n.color)))) errors.push(`${at_}.color must be ${Object.keys(GRAPH_COLORS).join(", ")} or #hex`);
    if (n.width !== undefined && !(Number.isFinite(n.width) && n.width >= 40 && n.width <= 1000)) errors.push(`${at_}.width must be 40 to 1000`);
    outNodes.push({ id: n.id, label: n.label, shape, color: n.color, width: n.width });
  });
  const outEdges = [];
  list.forEach((e, i) => {
    const at_ = `edges[${i}]`;
    if (!isPlain(e)) { errors.push(`${at_} must be an object`); outEdges.push(null); return; }
    for (const key of Object.keys(e)) if (!["from", "to", "label", "style", "heads", "kind"].includes(key)) errors.push(`${at_}: unknown field ${key}`);
    for (const end of ["from", "to"]) if (typeof e[end] !== "string" || !ids.has(e[end])) errors.push(`${at_}.${end} names no node${typeof e[end] === "string" ? ` (${e[end]})` : ""}`);
    if (e.label !== undefined && !(typeof e.label === "string" && e.label.length <= 200)) errors.push(`${at_}.label must be a string up to 200 characters`);
    if (e.style !== undefined && !EDGE_STYLES.includes(e.style)) errors.push(`${at_}.style must be one of ${EDGE_STYLES.join(", ")}`);
    if (e.heads !== undefined && !EDGE_HEADS.includes(e.heads)) errors.push(`${at_}.heads must be one of ${EDGE_HEADS.join(", ")}`);
    if (e.kind !== undefined && !EDGE_KINDS.includes(e.kind)) errors.push(`${at_}.kind must be one of ${EDGE_KINDS.join(", ")}`);
    if (e.from === e.to && typeof e.from === "string") { warnings.push(`edges[${i}] joins ${e.from} to itself and was dropped`); outEdges.push(null); return; }
    outEdges.push({ from: e.from, to: e.to, label: e.label, style: e.style, heads: e.heads, kind: e.kind });
  });
  if (layout !== undefined && !isPlain(layout)) errors.push("layout must be an object");
  const lay = isPlain(layout) ? layout : {};
  if (lay.kind !== undefined && !LAYOUT_KINDS.some((k) => k.value === lay.kind)) errors.push(`layout.kind must be one of ${LAYOUT_KINDS.map((k) => k.value).join(", ")}`);
  if (lay.direction !== undefined && !LAYOUT_DIRECTIONS.includes(lay.direction)) errors.push(`layout.direction must be one of ${LAYOUT_DIRECTIONS.join(", ")}`);
  for (const key of ["layerGap", "nodeGap"]) if (lay[key] !== undefined && !(Number.isFinite(lay[key]) && lay[key] >= 0 && lay[key] <= 2000)) errors.push(`layout.${key} must be 0 to 2000`);
  if (at !== undefined && !(isPlain(at) && Number.isFinite(at.x) && Number.isFinite(at.y))) errors.push("at must be {x, y} with finite numbers");
  if (frame !== undefined && !(typeof frame === "string" && frame.trim() && frame.length <= 100)) errors.push("frame must be a name of 1 to 100 characters");
  if (errors.length) return { errors };
  return {
    errors, warnings, nodes: outNodes, edges: outEdges,
    layout: { kind: lay.kind ?? "layered", direction: lay.direction ?? "down", ...(lay.layerGap !== undefined ? { layerGap: lay.layerGap } : {}), ...(lay.nodeGap !== undefined ? { nodeGap: lay.nodeGap } : {}), route: true },
  };
}

const nodeOp = (n, x, y, size) => {
  const fill = n.color === undefined ? undefined : GRAPH_COLORS[n.color] ?? n.color;
  const style = fill ? { backgroundColor: fill } : {};
  const id = nodeKey(n.id);
  if (n.shape === "sticky") return { op: "add", element: { id, type: "sticky", x, y, text: n.label, ...style } };
  if (n.shape === "text") return { op: "add", element: { id, type: "text", x, y, text: n.label, ...style } };
  const type = n.shape === "ellipse" ? "ellipse" : n.shape === "diamond" ? "diamond" : "rectangle";
  const w = size ? Math.max(MIN_WIDTH, n.width ?? 0, size.width) : n.width;
  return { op: "add", element: { id, type, x, y, label: n.label, ...(w !== undefined ? { width: w } : {}), ...(size ? { height: size.height } : {}), ...style } };
};

// input: the checked result of checkGraphInput. sceneBounds: {x, y, width, height} of what is already in the drawing, or null.
// Returns { ok, elements, ids, edgeIds, errors, warnings } — elements are the new ones, ready to add as a base.
// A to B and B to A would draw on one path. The edge that runs against the layout (or the later one) goes round the
// outside instead: side to side for an elbow arrow, a bow for a straight or curved one.
const LOOP_GAP = 36;
const BIND_GAP = 4;
// Excalidraw 0.18 rounds a diamond's corners with a cubic whose control points sit on the vertex, so the visible tip is
// a quarter of the corner radius inside the bounding box. Type 1 and 2 use a quarter of the half-extent; type 3 caps at 32.
function cornerRadius(x, roundness) {
  if (!roundness) return 0;
  if (roundness.type === 1 || roundness.type === 2) return x * 0.25;
  const fixed = Number.isFinite(roundness.value) ? roundness.value : 32;
  return x <= fixed / 0.25 ? x * 0.25 : fixed;
}
function tipInset(el, horizontalTip) {
  return cornerRadius((horizontalTip ? el.width : el.height) / 2, el.roundness) / 4;
}
function splitMutualEdges(els, edges, edgeIds, ids, layout) {
  const byId = new Map(els.map((el) => [el.id, el]));
  const centre = (el) => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });
  const vertical = layout.direction === "down" || layout.direction === "up";
  const forward = { down: (a, b) => b.y - a.y, up: (a, b) => a.y - b.y, right: (a, b) => b.x - a.x, left: (a, b) => a.x - b.x }[layout.direction] ?? ((a, b) => b.y - a.y);
  const seen = new Map();
  const moved = new Map();
  edges.forEach((e, i) => {
    if (!e || !edgeIds[i]) return;
    const back = seen.get(`${e.to}>${e.from}`);
    seen.set(`${e.from}>${e.to}`, i);
    if (back === undefined) return;
    const a = byId.get(ids[e.from]);
    const b = byId.get(ids[e.to]);
    if (!a || !b) return;
    // Bend whichever of the two runs against the layout direction; on a tie, this later one.
    const against = forward(centre(a), centre(b)) < 0 ? i : forward(centre(b), centre(a)) < 0 ? back : i;
    const edge = edges[against];
    const arrow = byId.get(edgeIds[against]);
    const from = byId.get(ids[edge.from]);
    const to = byId.get(ids[edge.to]);
    if (!arrow || !from || !to || moved.has(arrow.id)) return;
    moved.set(arrow.id, routeAround(arrow, from, to, vertical));
  });
  // An elbow edge that runs against the layout and passes through another node goes round the outside as well.
  const nodeEls = Object.values(ids).map((id) => byId.get(id)).filter(Boolean);
  const hits = (arrow, box) => {
    const pts = arrow.points.map(([x, y]) => [arrow.x + x, arrow.y + y]);
    for (let i = 1; i < pts.length; i++) {
      const lo = [Math.min(pts[i - 1][0], pts[i][0]), Math.min(pts[i - 1][1], pts[i][1])];
      const hi = [Math.max(pts[i - 1][0], pts[i][0]), Math.max(pts[i - 1][1], pts[i][1])];
      if (hi[0] > box.x && lo[0] < box.x + box.width && hi[1] > box.y && lo[1] < box.y + box.height) return true;
    }
    return false;
  };
  edges.forEach((e, i) => {
    if (!e || !edgeIds[i]) return;
    const arrow = byId.get(edgeIds[i]);
    const from = byId.get(ids[e.from]);
    const to = byId.get(ids[e.to]);
    if (!arrow || !from || !to || !arrow.elbowed || moved.has(arrow.id)) return;
    if (!(forward(centre(from), centre(to)) < 0)) return;
    const others = nodeEls.filter((n) => n.id !== from.id && n.id !== to.id && hits(arrow, n));
    if (!others.length) return;
    const lo = vertical ? Math.min(from.y, to.y) : Math.min(from.x, to.x);
    const hi = vertical ? Math.max(from.y + from.height, to.y + to.height) : Math.max(from.x + from.width, to.x + to.width);
    const span = nodeEls.filter((n) => (vertical ? n.y + n.height > lo && n.y < hi : n.x + n.width > lo && n.x < hi));
    const wide = vertical
      ? { min: Math.min(...span.map((n) => n.x)), max: Math.max(...span.map((n) => n.x + n.width)) }
      : { min: Math.min(...span.map((n) => n.y)), max: Math.max(...span.map((n) => n.y + n.height)) };
    moved.set(arrow.id, routeAround(arrow, from, to, vertical, wide));
  });
  if (!moved.size) return els;
  const labels = new Map();
  const out = els.map((el) => {
    const m = moved.get(el.id);
    if (!m) return el;
    labels.set(el.id, m.mid);
    return m.arrow;
  });
  return out.map((el) => {
    const mid = el.type === "text" && el.containerId ? labels.get(el.containerId) : null;
    return mid ? { ...el, x: mid.x - el.width / 2, y: mid.y - el.height / 2 } : el;
  });
}

function routeAround(arrow, from, to, vertical, wide = null) {
  const cf = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const ct = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  if (arrow.elbowed) {
    // Leave and enter on the outer side: left/right for a top-down flow, top/bottom for a sideways one.
    // wide: the cross-axis extent of every shape between the two ends; the loop goes outside it, on the nearer side.
    const mean = vertical ? (cf.x + ct.x) / 2 : (cf.y + ct.y) / 2;
    const low = wide ? mean - wide.min <= wide.max - mean : vertical ? cf.x <= ct.x : cf.y <= ct.y;
    const fp = vertical ? [low ? 0 : 1, 0.5] : [0.5, low ? 0 : 1];
    // A rounded diamond's visible tip sits inside its bounding box: end BIND_GAP outside that tip, as a bound arrow does.
    const off = (el) => (el.type === "diamond" ? BIND_GAP - tipInset(el, vertical) : 0);
    const side = (el) => {
      const o = off(el);
      return vertical ? { x: low ? el.x - o : el.x + el.width + o, y: el.y + el.height / 2 } : { x: el.x + el.width / 2, y: low ? el.y - o : el.y + el.height + o };
    };
    const s = side(from);
    const t = side(to);
    const pts = vertical
      ? (() => { const X = low ? Math.min(s.x, t.x, wide ? wide.min : Infinity) - LOOP_GAP : Math.max(s.x, t.x, wide ? wide.max : -Infinity) + LOOP_GAP; return [s, { x: X, y: s.y }, { x: X, y: t.y }, t]; })()
      : (() => { const Y = low ? Math.min(s.y, t.y, wide ? wide.min : Infinity) - LOOP_GAP : Math.max(s.y, t.y, wide ? wide.max : -Infinity) + LOOP_GAP; return [s, { x: s.x, y: Y }, { x: t.x, y: Y }, t]; })();
    return {
      arrow: shaped(arrow, pts, { startBinding: arrow.startBinding ? { ...arrow.startBinding, fixedPoint: fp } : arrow.startBinding, endBinding: arrow.endBinding ? { ...arrow.endBinding, fixedPoint: fp } : arrow.endBinding }),
      mid: { x: (pts[1].x + pts[2].x) / 2, y: (pts[1].y + pts[2].y) / 2 },
    };
  }
  const p0 = { x: arrow.x, y: arrow.y };
  const last = arrow.points[arrow.points.length - 1];
  const p1 = { x: arrow.x + last[0], y: arrow.y + last[1] };
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const len = Math.hypot(dx, dy) || 1;
  const bow = Math.min(48, Math.max(24, len * 0.25));
  const mid = { x: p0.x + dx / 2 + (-dy / len) * bow, y: p0.y + dy / 2 + (dx / len) * bow };
  return { arrow: shaped(arrow, [p0, mid, p1], { roundness: { type: 2 } }), mid };
}

function shaped(arrow, pts, extra) {
  const x0 = pts[0].x;
  const y0 = pts[0].y;
  const points = pts.map((p) => [p.x - x0, p.y - y0]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...arrow, ...extra, x: x0, y: y0, points, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

export function planGraph(input, { at = null, frame = null, sceneBounds = null, newId, measure } = {}) {
  const { nodes, edges, layout, warnings } = input;
  // Far apart so a connect never finds two shapes overlapping before the layout places them.
  const provisional = (i) => ({ x: (i % 10) * 1200, y: Math.floor(i / 10) * 800 });
  const toOps = (sizes) => nodes.map((n, i) => {
    const p = provisional(i);
    return nodeOp(n, p.x, p.y, sizes?.get(n.id));
  });
  const connect = (i, e) => ({
    op: "connect", id: `e/${i}`, from: nodeKey(e.from), to: nodeKey(e.to),
    kind: e.kind ?? (layout.kind === "layered" ? "elbow" : "straight"), heads: e.heads ?? "end",
    ...(e.label ? { label: e.label } : {}),
  });
  const edgeOps = edges.flatMap((e, i) => (e ? [connect(i, e)] : []));
  // Pass 1 measures the labels; pass 2 builds the same shapes at least MIN_WIDTH wide.
  const first = planOps([], [...toOps(null), ...edgeOps], { newId, measure });
  if (first.errors.length) return { ok: false, errors: first.errors };
  const sizes = new Map();
  for (const n of nodes) {
    const c = first.created.find((k) => k.clientId === nodeKey(n.id));
    const el = c && first.next.find((x) => x.id === c.id);
    if (el && SIZED.has(el.type)) sizes.set(n.id, { width: el.width, height: el.height });
  }
  const plan = planOps([], [...toOps(sizes), ...edgeOps], { newId, measure });
  if (plan.errors.length) return { ok: false, errors: plan.errors };
  const realOf = (clientId) => plan.created.find((k) => k.clientId === clientId)?.id;
  const ids = Object.fromEntries(nodes.map((n) => [n.id, realOf(nodeKey(n.id))]));
  const edgeIds = edges.map((e, i) => (e ? realOf(`e/${i}`) ?? null : null));
  const edgeSet = new Map();
  edges.forEach((e, i) => { if (e) edgeSet.set(edgeIds[i], e); });
  let els = plan.next.map((el) => {
    const n = nodes.find((x) => ids[x.id] === el.id);
    if (n && n.shape === "box" && el.type === "rectangle") return { ...el, roundness: null };
    if (n && n.shape === "round" && el.type === "rectangle") return { ...el, roundness: { type: 3 } };
    const e = edgeSet.get(el.id);
    return e && e.style ? { ...el, strokeStyle: e.style } : el;
  });
  if (nodes.length > 1) {
    const done = planLayout(els, nodes.map((n) => ids[n.id]), layout);
    if (done.ok) els = els.map((el) => done.changes.get(el.id) ?? el);
  }
  els = splitMutualEdges(els, edges, edgeIds, ids, layout);
  const b0 = checkLayout(els).bounds;
  const home = at ?? (sceneBounds ? { x: sceneBounds.x + sceneBounds.width + GRAPH_GAP, y: sceneBounds.y } : { x: 0, y: 0 });
  if (b0) {
    const dx = home.x - b0.x;
    const dy = home.y - b0.y;
    if (dx || dy) els = els.map((el) => translate(el, dx, dy));
  }
  if (frame) {
    const b = checkLayout(els).bounds;
    const ops = [
      { op: "add", element: { type: "frame", x: b.x - FRAME_PAD, y: b.y - FRAME_PAD - 20, width: b.width + 2 * FRAME_PAD, height: b.height + 2 * FRAME_PAD + 20, label: frame.trim() } },
    ];
    const framed = planOps(els, ops, { newId, measure });
    if (framed.errors.length) return { ok: false, errors: framed.errors };
    const frameEl = framed.next.find((el) => el.type === "frame" && !els.some((x) => x.id === el.id));
    els = [frameEl, ...els.map((el) => bump(el, { frameId: frameEl.id }))];
  }
  return { ok: true, elements: els, ids, edgeIds, warnings };
}

// Arrow labels are measured against the path (ARROW_LABEL_LONG), so the plain check fits graphs.
export const checkGraphLayout = (elements) => checkLayout(elements);
