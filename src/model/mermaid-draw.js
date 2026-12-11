import { baseElement } from "./embeds.js";
import { newElement } from "./elements.js";
import { GenError, boundsOf, checkFinite, finish } from "./generate-tools.js";
import { PALETTE } from "./chart-tools.js";
import { mindmapToMermaid } from "./mermaid-parse.js";
import { rawText } from "./raw-text.js";

// Draws parsed Mermaid diagrams (see mermaid-parse.js) as ordinary Excalidraw elements inside one frame.
// Pure: no DOM, no Roam. Text sizes come from `measure(text, fontSize)`; every number is finite.
const INK = "#1e1e1e";
const MUTED = "#868e96";
const GRID = "#e9ecef";
const LH = 1.25;
const LIGHT = ["#d0ebff", "#ffe8cc", "#d3f9d8", "#ffc9c9", "#e5dbff", "#c5f6fa", "#fcc2d7", "#e9ecef"];
const isNum = Number.isFinite;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------- element kit ----------

function kit({ newId, measure }) {
  const widthOf = (line, fs) => {
    let w = NaN;
    try { w = measure ? measure(line, fs) : NaN; } catch { /* estimate below */ }
    return isNum(w) ? w : line.length * fs * 0.6;
  };
  const textW = (str, fs) => Math.ceil(Math.max(0, ...String(str).split("\n").map((l) => widthOf(l, fs))));
  const textH = (str, fs) => String(str).split("\n").length * fs * LH;
  const base = { strokeWidth: 1, roughness: 0, fillStyle: "solid", backgroundColor: "transparent", strokeColor: INK };
  const mk = (type, props) => newElement(type, { ...base, ...props }, { newId });
  const gid = () => [String(newId())];

  const text = (x, y, str, { fs = 14, color = INK, anchor = "left", valign = "top", g = [], ...extra } = {}) => {
    const s = String(str);
    const w = textW(s, fs);
    const h = textH(s, fs);
    const px = anchor === "center" ? x - w / 2 : anchor === "right" ? x - w : x;
    const py = valign === "middle" ? y - h / 2 : valign === "bottom" ? y - h : y;
    return mk("text", { x: px, y: py, width: w, height: h, text: s, originalText: s, fontSize: fs, strokeColor: color, textAlign: anchor, groupIds: g, ...extra });
  };
  const shape = (type, x, y, w, h, { g = [], round = false, ...extra } = {}) =>
    mk(type, { x, y, width: w, height: h, groupIds: g, ...(type === "rectangle" ? { roundness: round ? { type: 3 } : null } : {}), ...extra });
  // A shape with its label as bound text, so the label edits with the shape.
  const box = (x, y, w, h, label, { type = "rectangle", fs = 14, fill = "transparent", stroke = INK, color = INK, round = true, dashed = false, g = [], width = 1 } = {}) => {
    const s = shape(type, x, y, w, h, { g, round, backgroundColor: fill, strokeColor: stroke, strokeWidth: width, strokeStyle: dashed ? "dashed" : "solid" });
    const tw = textW(label, fs);
    const th = textH(label, fs);
    const t = mk("text", {
      x: x + (w - tw) / 2, y: y + (h - th) / 2, width: tw, height: th, text: label, originalText: label, fontSize: fs, strokeColor: color,
      textAlign: "center", verticalAlign: "middle", containerId: s.id, groupIds: g,
    });
    s.boundElements = [{ id: t.id, type: "text" }];
    return { shape: s, text: t, list: [s, t] };
  };
  const poly = (type, abs, { g = [], dashed = false, color = INK, width = 1, startArrowhead = null, endArrowhead = "arrow", ...extra } = {}) => {
    const [x0, y0] = abs[0];
    return mk(type, {
      x: x0, y: y0, points: abs.map(([px, py]) => [px - x0, py - y0]), strokeColor: color, strokeWidth: width,
      strokeStyle: dashed ? "dashed" : "solid", groupIds: g, ...(type === "arrow" ? { startArrowhead, endArrowhead } : {}), ...extra,
    });
  };
  // Width and height of a label's shape: pad inside a rectangle, more room inside an ellipse or diamond.
  const fit = (label, fs, type = "rectangle", minW = 0, minH = 0) => {
    const tw = textW(label, fs);
    const th = textH(label, fs);
    let w = tw + 28;
    let h = th + 16;
    if (type === "ellipse") { w = tw * 1.45 + 24; h = th * 1.45 + 14; }
    if (type === "diamond") { w = tw * 2 + 24; h = th * 2 + 14; }
    return { w: Math.ceil(Math.max(w, minW)), h: Math.ceil(Math.max(h, minH)), tw, th };
  };
  return { text, shape, box, line: (abs, o) => poly("line", abs, o), arrow: (abs, o) => poly("arrow", abs, o), fit, textW, textH, gid, mk };
}

// Point on the border of a box ({x, y, w, h, shape}) in the direction of (tx, ty) from its centre.
export function clipToBox(b, tx, ty) {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const hw = Math.max(b.w / 2, 1e-6);
  const hh = Math.max(b.h / 2, 1e-6);
  let t;
  if (b.shape === "ellipse") t = 1 / Math.hypot(dx / hw, dy / hh);
  else if (b.shape === "diamond") t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

// Binds an arrow to two shapes the way Excalidraw does, so it follows them when they move.
function bindArrow(arrow, from, to) {
  arrow.startBinding = { elementId: from.id, focus: 0, gap: 1 };
  arrow.endBinding = { elementId: to.id, focus: 0, gap: 1 };
  from.boundElements = [...(from.boundElements || []), { id: arrow.id, type: "arrow" }];
  if (to !== from) to.boundElements = [...(to.boundElements || []), { id: arrow.id, type: "arrow" }];
}

// True when the segment p-q crosses rect r (Liang-Barsky), r grown by 2 px.
function segmentHits(p, q, r) {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  let t0 = 0;
  let t1 = 1;
  const clip = (pp, qq) => {
    if (pp === 0) return qq >= 0;
    const t = qq / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
    return true;
  };
  return clip(-dx, p[0] - (r.x - 2)) && clip(dx, r.x + r.w + 2 - p[0]) && clip(-dy, p[1] - (r.y - 2)) && clip(dy, r.y + r.h + 2 - p[1]);
}

// Points for a line from box A to box B. Straight when nothing is in the way, else a three-segment detour around the
// boxes that are (to the right of them for a top-down layout, below them for a left-right one).
function routeLine(A, B, obstacles, dir) {
  const acx = A.x + A.w / 2;
  const acy = A.y + A.h / 2;
  const bcx = B.x + B.w / 2;
  const bcy = B.y + B.h / 2;
  const a = clipToBox(A, bcx, bcy);
  const b = clipToBox(B, acx, acy);
  const hit = obstacles.filter((r) => segmentHits(a, b, r));
  if (!hit.length) return [a, b];
  if (dir === "LR") {
    const sy = Math.max(A.y + A.h, B.y + B.h, ...hit.map((r) => r.y + r.h)) + 28;
    return [clipToBox(A, acx, sy), [acx, sy], [bcx, sy], clipToBox(B, bcx, sy)];
  }
  const sx = Math.max(A.x + A.w, B.x + B.w, ...hit.map((r) => r.x + r.w)) + 28;
  return [clipToBox(A, sx, acy), [sx, acy], [sx, bcy], clipToBox(B, sx, bcy)];
}

const unit = (from, to) => {
  const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
  return [(to[0] - from[0]) / len, (to[1] - from[1]) / len];
};

function frameAround(elements, name, newId, pad = 40) {
  const b = boundsOf(elements);
  const id = String(newId());
  const frame = {
    ...baseElement(id, "frame", b.minX - pad, b.minY - pad, b.width + 2 * pad, b.height + 2 * pad),
    name, strokeColor: "#bbb", strokeWidth: 2, roughness: 0,
  };
  return { elements: [...elements.map((el) => ({ ...el, frameId: id })), frame], frameId: id };
}

// ---------- layered layout (states, entities) ----------

// nodes [{ id, w, h }], edges [{ from, to, labelW?, labelH? }] -> { pos: Map(id -> { x, y }), w, h }, top-left corners.
// Ranks come from the longest path (back edges ignored), order inside a rank from two barycentre sweeps.
// Nodes without edges go into a grid below.
export function layered(nodes, edges, { dir = "TB", gapNode = 40, gapRank = 60 } = {}) {
  const n = nodes.length;
  const idx = new Map(nodes.map((node, i) => [node.id, i]));
  const adj = nodes.map(() => []);
  const seen = new Set();
  const used = new Uint8Array(n);
  const es = [];
  for (const e of edges) {
    const a = idx.get(e.from);
    const b = idx.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    used[a] = 1;
    used[b] = 1;
    const key = `${a}:${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    adj[a].push(b);
    es.push([a, b, e]);
  }
  const state = new Uint8Array(n);
  const dag = nodes.map(() => []);
  for (let s = 0; s < n; s++) {
    if (!used[s] || state[s]) continue;
    const stack = [[s, 0]];
    state[s] = 1;
    while (stack.length) {
      const top = stack[stack.length - 1];
      const u = top[0];
      if (top[1] >= adj[u].length) { state[u] = 2; stack.pop(); continue; }
      const v = adj[u][top[1]++];
      if (state[v] === 1) continue;
      dag[u].push(v);
      if (state[v] === 0) { state[v] = 1; stack.push([v, 0]); }
    }
  }
  const indeg = new Int32Array(n);
  const preds = nodes.map(() => []);
  for (let u = 0; u < n; u++) for (const v of dag[u]) { indeg[v]++; preds[v].push(u); }
  const rank = new Int32Array(n);
  const queue = [];
  for (let i = 0; i < n; i++) if (used[i] && !indeg[i]) queue.push(i);
  for (let q = 0; q < queue.length; q++) {
    const u = queue[q];
    for (const v of dag[u]) {
      rank[v] = Math.max(rank[v], rank[u] + 1);
      if (--indeg[v] === 0) queue.push(v);
    }
  }
  const R = queue.length ? Math.max(...queue.map((i) => rank[i])) + 1 : 0;
  const rows = Array.from({ length: R }, () => []);
  for (const i of queue) rows[rank[i]].push(i);
  for (const r of rows) r.sort((a, b) => a - b);
  const pos = new Float64Array(n);
  const reindex = (r) => r.forEach((i, k) => { pos[i] = k; });
  rows.forEach(reindex);
  const sortBy = (r, neighbours) => {
    const key = new Map(r.map((i) => {
      const list = neighbours[i];
      return [i, list.length ? list.reduce((sum, j) => sum + pos[j], 0) / list.length : pos[i]];
    }));
    r.sort((a, b) => key.get(a) - key.get(b) || pos[a] - pos[b]);
    reindex(r);
  };
  const succs = dag;
  for (let pass = 0; pass < 2; pass++) {
    for (let r = 1; r < R; r++) sortBy(rows[r], preds);
    for (let r = R - 2; r >= 0; r--) sortBy(rows[r], succs);
  }
  const TBdir = dir !== "LR";
  const depthOf = (i) => (TBdir ? nodes[i].h : nodes[i].w);
  const breadthOf = (i) => (TBdir ? nodes[i].w : nodes[i].h);
  const rankDepth = rows.map((r) => Math.max(0, ...r.map(depthOf)));
  const gaps = Array.from({ length: Math.max(0, R - 1) }, () => gapRank);
  for (const [a, b, e] of es) {
    const lo = Math.min(rank[a], rank[b]);
    if (Math.abs(rank[a] - rank[b]) !== 1) continue;
    const need = (TBdir ? e.labelH : e.labelW) || 0;
    if (need) gaps[lo] = Math.max(gaps[lo], need + 36);
  }
  const rowBreadth = rows.map((r) => r.reduce((sum, i) => sum + breadthOf(i), 0) + Math.max(0, r.length - 1) * gapNode);
  const maxB = Math.max(0, ...rowBreadth);
  const out = new Map();
  let depthAt = 0;
  rows.forEach((r, ri) => {
    let b = (maxB - rowBreadth[ri]) / 2;
    for (const i of r) {
      const depthPos = depthAt + (rankDepth[ri] - depthOf(i)) / 2;
      out.set(nodes[i].id, TBdir ? { x: b, y: depthPos } : { x: depthPos, y: b });
      b += breadthOf(i) + gapNode;
    }
    depthAt += rankDepth[ri] + (gaps[ri] ?? 0);
  });
  let w = TBdir ? maxB : depthAt;
  let h = TBdir ? depthAt : maxB;
  const loose = [];
  for (let i = 0; i < n; i++) if (!used[i]) loose.push(i);
  if (loose.length) {
    const cols = Math.max(1, Math.ceil(Math.sqrt(loose.length)));
    let x = 0;
    let y = R ? h + gapRank : 0;
    let rowH = 0;
    let right = 0;
    loose.forEach((i, k) => {
      if (k && k % cols === 0) { y += rowH + gapNode; x = 0; rowH = 0; }
      out.set(nodes[i].id, { x, y });
      x += nodes[i].w + gapNode;
      rowH = Math.max(rowH, nodes[i].h);
      right = Math.max(right, x - gapNode);
    });
    w = Math.max(w, right);
    h = y + rowH;
  }
  return { pos: out, w: Math.max(w, 0), h: Math.max(h, 0) };
}

// ---------- gantt ----------

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const STEPS = [
  { ms: 36e5 }, { ms: 72e5 }, { ms: 216e5 }, { ms: 432e5 }, { ms: 864e5 }, { ms: 1728e5 }, { ms: 6048e5 }, { ms: 12096e5 },
  { months: 1 }, { months: 3 }, { months: 6 }, { months: 12 }, { months: 24 }, { months: 60 },
];
const pad2 = (v) => String(v).padStart(2, "0");

function ticksFor(tmin, tmax, step) {
  const out = [];
  if (step.ms) {
    for (let t = tmin; t <= tmax + 1; t += step.ms) { out.push(t); if (out.length > 80) break; }
    return out;
  }
  const d = new Date(tmin);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth();
  let t = Date.UTC(y, m, 1);
  if (t < tmin) { m += 1; t = Date.UTC(y, m, 1); }
  while (t <= tmax && out.length <= 80) {
    out.push(t);
    m += step.months;
    t = Date.UTC(y, m, 1);
  }
  return out;
}

function tickLabel(t, step, longSpan) {
  const d = new Date(t);
  if (step.months) return step.months >= 12 ? String(d.getUTCFullYear()) : `${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  if (step.ms < 864e5) return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
  return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}${longSpan ? ` ${d.getUTCFullYear()}` : ""}`;
}

function statusStyle(t) {
  let fill = "#a5d8ff";
  let stroke = "#1971c2";
  if (t.active) fill = "#74c0fc";
  if (t.done) { fill = "#dee2e6"; stroke = "#868e96"; }
  if (t.crit) { stroke = "#e03131"; fill = t.done ? "#dee2e6" : t.active ? "#ff8787" : "#ffc9c9"; }
  if (t.milestone) { fill = "#ffd43b"; if (!t.crit) stroke = "#f08c00"; }
  return { fill, stroke };
}

function drawGantt(p, k) {
  const FS = 14;
  const ROW = 30;
  const BAR = 18;
  const PADX = 12;
  const tasks = p.tasks;
  let tmin = Infinity;
  let tmax = -Infinity;
  for (const t of tasks) { tmin = Math.min(tmin, t.start); tmax = Math.max(tmax, t.end); }
  const span = Math.max(tmax - tmin, 1);
  const named = p.sections.some((s) => s.name);
  const secW = named ? Math.max(...p.sections.map((s) => k.textW(s.name, FS))) + 24 : 0;
  const titleW = Math.max(...tasks.map((t) => k.textW(t.title, FS))) + 20;
  const x0 = secW + titleW + 12;
  const spanDays = span / 864e5;
  const chartW = clamp(Math.round(spanDays * 24), 480, 1100);
  const scale = chartW / span;
  const xOf = (t) => x0 + PADX + (t - tmin) * scale;
  const totalW = x0 + chartW + 2 * PADX;
  const axisH = 36;
  const bottom = axisH + tasks.length * ROW;
  const els = [];

  // time axis: smallest step whose labels do not touch
  const longSpan = spanDays > 300;
  let chosen = null;
  for (const step of STEPS) {
    const ticks = ticksFor(tmin, tmax, step);
    if (ticks.length > 60) continue;
    const maxW = Math.max(0, ...ticks.map((t) => k.textW(tickLabel(t, step, longSpan), 12)));
    let gap = Infinity;
    for (let i = 1; i < ticks.length; i++) gap = Math.min(gap, (ticks[i] - ticks[i - 1]) * scale);
    if (ticks.length >= 1 && gap >= maxW + 16) { chosen = { step, ticks }; break; }
  }
  if (!chosen) chosen = { step: STEPS[STEPS.length - 1], ticks: [tmin] };

  p.sections.forEach((sec, si) => {
    if (!sec.tasks.length) return;
    const g = k.gid();
    const y = axisH + sec.tasks[0] * ROW;
    const band = k.shape("rectangle", 0, y, totalW, sec.tasks.length * ROW, { g, backgroundColor: si % 2 ? "#f8f9fa" : "#f1f3f5", strokeColor: "transparent" });
    els.push(band);
    if (sec.name) els.push(k.text(10, y + (sec.tasks.length * ROW) / 2, sec.name, { fs: FS, color: MUTED, valign: "middle", g }));
  });
  for (const t of chosen.ticks) {
    const g = k.gid();
    const x = xOf(t);
    els.push(k.text(x, 2, tickLabel(t, chosen.step, longSpan), { fs: 12, color: MUTED, anchor: "center", g }));
    els.push(k.line([[x, 20], [x, bottom]], { color: GRID, g }));
  }
  els.push(k.line([[x0, axisH], [totalW, axisH]], { color: "#adb5bd" }));
  tasks.forEach((t, i) => {
    const g = k.gid();
    const rowTop = axisH + i * ROW;
    const { fill, stroke } = statusStyle(t);
    els.push(k.text(secW + 8, rowTop + ROW / 2, t.title, { fs: FS, valign: "middle", g }));
    if (t.milestone) {
      const cx = xOf(t.start + (t.end - t.start) / 2);
      els.push(k.shape("diamond", cx - 10, rowTop + (ROW - 20) / 2, 20, 20, { g, backgroundColor: fill, strokeColor: stroke, strokeWidth: 2 }));
    } else {
      const w = Math.max((t.end - t.start) * scale, 4);
      els.push(k.shape("rectangle", xOf(t.start), rowTop + (ROW - BAR) / 2, w, BAR, { g, round: true, backgroundColor: fill, strokeColor: stroke }));
    }
  });
  return els;
}

// ---------- timeline ----------

function drawTimeline(p, k) {
  const FS = 15;
  const GAP = 28;
  const named = p.sections.some((s) => s.name);
  const periods = [];
  p.sections.forEach((sec, si) => sec.periods.forEach((per) => periods.push({ ...per, si })));
  const colorOf = (per, i) => (named ? per.si : i) % PALETTE.length;
  let colW = 110;
  const metrics = periods.map((per) => {
    const head = k.fit(per.label, FS, "rectangle", 0, 36);
    const evs = per.events.map((e) => k.fit(e, FS - 1, "rectangle", 0, 32));
    colW = Math.max(colW, head.w, ...evs.map((e) => e.w));
    return { head, evs };
  });
  const headH = Math.max(36, ...metrics.map((m) => m.head.h));
  const secH = named ? 32 : 0;
  const periodsY = named ? secH + 20 : 0;
  const els = [];
  const xs = periods.map((_, i) => i * (colW + GAP));
  const totalW = Math.max(colW, periods.length * (colW + GAP) - GAP);
  if (named) {
    let i = 0;
    p.sections.forEach((sec, si) => {
      if (!sec.periods.length) return;
      const first = i;
      i += sec.periods.length;
      const x = xs[first];
      const w = xs[i - 1] + colW - x;
      const c = si % PALETTE.length;
      els.push(...k.box(x, 0, w, secH, sec.name || "Section", { fill: LIGHT[c], stroke: PALETTE[c], fs: FS, width: 2 }).list);
    });
  }
  els.push(k.arrow([[-16, periodsY + headH / 2], [totalW + 28, periodsY + headH / 2]], { color: "#adb5bd", width: 2 }));
  periods.forEach((per, i) => {
    const g = k.gid();
    const c = colorOf(per, i);
    const m = metrics[i];
    const cx = xs[i] + colW / 2;
    const evTop = periodsY + headH + 28;
    let y = evTop;
    const cards = [];
    per.events.forEach((_, ei) => {
      const ev = m.evs[ei];
      cards.push({ y, h: ev.h });
      y += ev.h + 14;
    });
    if (cards.length) els.push(k.line([[cx, periodsY + headH], [cx, cards[cards.length - 1].y + cards[cards.length - 1].h / 2]], { color: PALETTE[c], g }));
    els.push(...k.box(xs[i], periodsY, colW, headH, per.label, { fill: LIGHT[c], stroke: PALETTE[c], fs: FS, width: 2, g }).list);
    per.events.forEach((e, ei) => {
      els.push(...k.box(xs[i], cards[ei].y, colW, cards[ei].h, e, { fill: "#ffffff", stroke: PALETTE[c], fs: FS - 1, g }).list);
    });
  });
  return els;
}

// ---------- quadrant chart ----------

const QFILL = ["#d3f9d8", "#d0ebff", "#f1f3f5", "#fff3bf"];

const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function drawQuadrant(p, k) {
  const FS = 14;
  const [xl, xh] = p.xAxis;
  const S = Math.max(420, k.textW(xl, FS) + k.textW(xh, FS) + 80);
  const h = S;
  const els = [];
  const half = S / 2;
  const obstacles = [];
  // quadrant 1 top right, 2 top left, 3 bottom left, 4 bottom right
  const cells = [[half, 0], [0, 0], [0, half], [half, half]];
  p.quadrants.forEach((label, i) => {
    const g = k.gid();
    const [cx, cy] = cells[i];
    els.push(k.shape("rectangle", cx, cy, half, h / 2, { g, backgroundColor: QFILL[i], strokeColor: "#adb5bd" }));
    if (label) {
      const t = k.text(cx + half / 2, cy + 10, label, { fs: 15, color: MUTED, anchor: "center", g });
      els.push(t);
      obstacles.push({ x: t.x, y: t.y, w: t.width, h: t.height });
    }
  });
  const g = k.gid();
  els.push(k.arrow([[-14, h], [-14, 0]], { color: MUTED, g }));
  els.push(k.arrow([[0, h + 14], [S, h + 14]], { color: MUTED, g }));
  if (p.yAxis[0]) els.push(k.text(-24, h, p.yAxis[0], { fs: FS, color: MUTED, anchor: "right", valign: "bottom", g }));
  if (p.yAxis[1]) els.push(k.text(-24, 0, p.yAxis[1], { fs: FS, color: MUTED, anchor: "right", valign: "top", g }));
  if (xl) els.push(k.text(0, h + 22, xl, { fs: FS, color: MUTED, anchor: "left", g }));
  if (xh) els.push(k.text(S, h + 22, xh, { fs: FS, color: MUTED, anchor: "right", g }));
  const R = 6;
  const dots = p.points.map((pt) => ({ ...pt, cx: pt.x * S, cy: (1 - pt.y) * h }));
  const dotBoxes = dots.map((d) => ({ x: d.cx - R - 2, y: d.cy - R - 2, w: 2 * R + 4, h: 2 * R + 4 }));
  const placed = [];
  dots.forEach((d, i) => {
    const gg = k.gid();
    els.push(k.shape("ellipse", d.cx - R, d.cy - R, 2 * R, 2 * R, { g: gg, backgroundColor: PALETTE[0], strokeColor: PALETTE[0] }));
    const fs = 13;
    const tw = k.textW(d.name, fs);
    const th = k.textH(d.name, fs);
    const spots = [
      { x: d.cx + R + 6, y: d.cy - th / 2, anchor: "left" },
      { x: d.cx - R - 6 - tw, y: d.cy - th / 2, anchor: "right" },
      { x: d.cx - tw / 2, y: d.cy - R - 6 - th, anchor: "center" },
      { x: d.cx - tw / 2, y: d.cy + R + 6, anchor: "center" },
    ];
    let best = spots[0];
    let bestHits = Infinity;
    for (const spot of spots) {
      const r = { x: spot.x, y: spot.y, w: tw, h: th };
      let n = 0;
      for (const o of obstacles) if (hits(r, o)) n++;
      for (let j = 0; j < dotBoxes.length; j++) if (j !== i && hits(r, dotBoxes[j])) n++;
      for (const o of placed) if (hits(r, o)) n++;
      if (r.x < 0 || r.x + r.w > S) n += 2;
      if (n < bestHits) { best = spot; bestHits = n; }
      if (!n) break;
    }
    placed.push({ x: best.x, y: best.y, w: tw, h: th });
    els.push(k.text(best.anchor === "right" ? best.x + tw : best.anchor === "center" ? best.x + tw / 2 : best.x, best.y, d.name, { fs, anchor: best.anchor, g: gg }));
  });
  return els;
}

// ---------- ER diagram ----------

// Cardinality marks at one end of a relationship line. P is where the line meets the entity, u points along the line
// away from the entity.
function erMarks(k, P, u, kind, g) {
  const n = [-u[1], u[0]];
  const at = (t, s = 0) => [P[0] + u[0] * t + n[0] * s, P[1] + u[1] * t + n[1] * s];
  const out = [];
  const bar = (t) => out.push(k.line([at(t, -6), at(t, 6)], { g }));
  const foot = () => {
    const apex = at(12);
    out.push(k.line([apex, at(0, 7)], { g }), k.line([apex, at(0, -7)], { g }));
  };
  const circle = (t) => {
    const c = at(t);
    out.push(k.shape("ellipse", c[0] - 5, c[1] - 5, 10, 10, { g, backgroundColor: "#ffffff" }));
  };
  if (kind === "one") { bar(8); bar(14); } else if (kind === "zeroOne") { bar(8); circle(17); } else if (kind === "zeroMany") { foot(); circle(19); } else { foot(); bar(17); }
  return out;
}

function drawEr(p, k) {
  const FS = 14;
  const HEAD = 30;
  const boxes = new Map();
  const els = [];
  const metrics = new Map();
  p.entities.forEach((e, i) => {
    const title = e.alias || e.name;
    const cols = [e.attrs.map((a) => a.type), e.attrs.map((a) => a.name), e.attrs.map((a) => a.keys.join(", ")), e.attrs.map((a) => a.comment)]
      .map((c) => (c.some(Boolean) ? c.join("\n") : ""));
    const widths = cols.map((c) => (c ? k.textW(c, FS) : 0));
    const used = widths.filter(Boolean);
    const body = used.reduce((a, b) => a + b, 0) + Math.max(0, used.length - 1) * 14 + 20;
    const w = Math.max(120, k.textW(title, 15) + 28, e.attrs.length ? body : 0);
    const bodyH = e.attrs.length ? e.attrs.length * FS * LH + 16 : 0;
    metrics.set(e.name, { title, cols, widths, w, h: HEAD + bodyH, c: i % LIGHT.length });
  });
  const labelOf = (r) => r.label;
  const edges = p.rels.map((r) => ({
    from: r.a, to: r.b, labelW: labelOf(r) ? k.textW(labelOf(r), 13) : 0, labelH: labelOf(r) ? k.textH(labelOf(r), 13) : 0,
  }));
  const nodes = p.entities.map((e) => ({ id: e.name, w: metrics.get(e.name).w, h: metrics.get(e.name).h }));
  const lay = layered(nodes, edges, { dir: "LR", gapNode: 36, gapRank: 110 });
  for (const e of p.entities) {
    const m = metrics.get(e.name);
    const at = lay.pos.get(e.name) ?? { x: 0, y: 0 };
    const g = k.gid();
    boxes.set(e.name, { x: at.x, y: at.y, w: m.w, h: m.h, shape: "rectangle" });
    els.push(k.shape("rectangle", at.x, at.y, m.w, m.h, { g, round: false, backgroundColor: "#ffffff", strokeColor: PALETTE[m.c], strokeWidth: 2 }));
    els.push(...k.box(at.x, at.y, m.w, HEAD, m.title, { fs: 15, fill: LIGHT[m.c], stroke: PALETTE[m.c], round: false, width: 2, g }).list);
    let cx = at.x + 10;
    m.cols.forEach((c, ci) => {
      if (!c) return;
      els.push(k.text(cx, at.y + HEAD + 8, c, { fs: FS, color: ci === 3 ? MUTED : INK, g }));
      cx += m.widths[ci] + 14;
    });
  }
  const loopOut = 40;
  p.rels.forEach((r) => {
    const A = boxes.get(r.a);
    const B = boxes.get(r.b);
    const g = k.gid();
    const dash = r.dashed;
    let pts;
    let uA;
    let uB;
    if (r.a === r.b) {
      const y1 = A.y + A.h / 3;
      const y2 = A.y + (2 * A.h) / 3;
      pts = [[A.x + A.w, y1], [A.x + A.w + loopOut, y1], [A.x + A.w + loopOut, y2], [A.x + A.w, y2]];
      uA = [1, 0];
      uB = [1, 0];
    } else {
      pts = routeLine(A, B, [...boxes.entries()].filter(([name]) => name !== r.a && name !== r.b).map(([, b]) => b), "LR");
      uA = unit(pts[0], pts[1]);
      uB = unit(pts[pts.length - 1], pts[pts.length - 2]);
    }
    els.push(k.line(pts, { g, dashed: dash }));
    els.push(...erMarks(k, pts[0], uA, r.left, g));
    els.push(...erMarks(k, pts[pts.length - 1], uB, r.right, g));
    if (r.label) {
      const bent = pts.length > 2;
      const mid = r.a === r.b ? [A.x + A.w + loopOut, A.y + A.h / 2] : bent ? [(pts[1][0] + pts[2][0]) / 2, (pts[1][1] + pts[2][1]) / 2] : [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2];
      const th = k.textH(r.label, 13);
      const a = bent ? pts[1] : pts[0];
      const b = bent ? pts[2] : pts[pts.length - 1];
      const vertical = r.a !== r.b && Math.abs(b[0] - a[0]) < Math.abs(b[1] - a[1]);
      els.push(vertical || r.a === r.b
        ? k.text(mid[0] + 8, mid[1] - th / 2, r.label, { fs: 13, color: MUTED, g })
        : k.text(mid[0], mid[1] - th - 4, r.label, { fs: 13, color: MUTED, anchor: "center", g }));
    }
  });
  return els;
}

// ---------- state diagram ----------

const PAD = 18;
const SHEAD = 32;

function drawState(p, k) {
  const FS = 14;
  const byId = new Map(p.nodes.map((n) => [n.id, n]));
  const children = new Map();
  for (const n of p.nodes) {
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent).push(n);
  }
  const notesBy = new Map();
  for (const note of p.notes) {
    if (!notesBy.has(note.target)) notesBy.set(note.target, { left: [], right: [] });
    notesBy.get(note.target)[note.side].push(note);
  }
  const chain = (id) => {
    const out = [];
    let cur = byId.get(id);
    while (cur) { out.push(cur.parent); cur = byId.get(cur.parent); }
    return out;
  };
  const childUnder = (scope, id) => {
    let cur = byId.get(id);
    while (cur && cur.parent !== scope) cur = byId.get(cur.parent);
    return cur?.id ?? null;
  };
  const lifted = new Map();
  for (const t of p.trans) {
    const toScopes = new Set(chain(t.to));
    const scope = chain(t.from).find((s) => toScopes.has(s)) ?? "";
    const a = childUnder(scope, t.from);
    const b = childUnder(scope, t.to);
    if (!a || !b || a === b) continue;
    if (!lifted.has(scope)) lifted.set(scope, []);
    lifted.get(scope).push({ from: a, to: b, labelW: t.label ? k.textW(t.label, 13) : 0, labelH: t.label ? k.textH(t.label, 13) : 0 });
  }
  const results = new Map();
  const NOTE_FS = 13;
  const stateSize = (n, dir) => {
    if (n.kind === "start") return { w: 18, h: 18 };
    if (n.kind === "end") return { w: 22, h: 22 };
    if (n.kind === "choice") return { w: 30, h: 30 };
    if (n.kind === "fork") return dir === "LR" ? { w: 8, h: 70 } : { w: 70, h: 8 };
    const head = k.fit(n.label, FS, "rectangle", 70, 34);
    if (!n.desc.length) return { w: head.w, h: head.h };
    const desc = n.desc.join("\n");
    return { w: Math.max(head.w, k.textW(desc, 13) + 28), h: head.h + k.textH(desc, 13) + 14, headH: head.h };
  };
  const layoutScope = (scope, dir) => {
    const items = (children.get(scope) ?? []).map((n) => {
      let sz;
      if (n.composite) {
        const sub = layoutScope(n.id, n.dir);
        sz = { w: Math.max(140, sub.w + 2 * PAD), h: Math.max(70, sub.h + SHEAD + PAD) };
      } else sz = stateSize(n, dir);
      const notes = notesBy.get(n.id) ?? { left: [], right: [] };
      const mkNotes = (list) => list.map((note) => ({ note, ...k.fit(note.text, NOTE_FS, "rectangle", 60, 28) }));
      const left = mkNotes(notes.left);
      const right = mkNotes(notes.right);
      const stack = (list) => list.reduce((sum, x) => sum + x.h, 0) + Math.max(0, list.length - 1) * 10;
      const lw = left.length ? Math.max(...left.map((x) => x.w)) + 24 : 0;
      const rw = right.length ? Math.max(...right.map((x) => x.w)) + 24 : 0;
      const H = Math.max(sz.h, stack(left), stack(right));
      return { n, sz, left, right, lw, rw, W: lw + sz.w + rw, H, stackL: stack(left), stackR: stack(right) };
    });
    const info = new Map(items.map((it) => [it.n.id, it]));
    const lay = layered(items.map((it) => ({ id: it.n.id, w: it.W, h: it.H })), lifted.get(scope) ?? [], { dir, gapNode: 44, gapRank: 64 });
    const res = { info, lay, w: lay.w, h: lay.h };
    results.set(scope, res);
    return res;
  };
  const rootDir = p.dir;
  const root = layoutScope("", rootDir);
  const rects = new Map();
  const shapeEl = new Map();
  const els = [];
  const noteEls = [];
  const place = (scope, ox, oy, depth) => {
    const res = results.get(scope);
    for (const it of res.info.values()) {
      const at = res.lay.pos.get(it.n.id) ?? { x: 0, y: 0 };
      const x = ox + at.x + it.lw;
      const y = oy + at.y + (it.H - it.sz.h) / 2;
      const rect = { x, y, w: it.sz.w, h: it.sz.h, shape: "rectangle" };
      const n = it.n;
      const g = k.gid();
      if (n.composite) {
        const r = k.shape("rectangle", x, y, rect.w, rect.h, { g, round: true, backgroundColor: depth % 2 ? "#f1f3f5" : "#f8f9fa", strokeColor: MUTED });
        els.push(r, k.text(x + 12, y + 8, n.label, { fs: FS, g }));
        shapeEl.set(n.id, r);
        rects.set(n.id, rect);
        place(n.id, x + PAD, y + SHEAD, depth + 1);
      } else if (n.kind === "start") {
        const e = k.shape("ellipse", x, y, rect.w, rect.h, { g, backgroundColor: INK });
        els.push(e); shapeEl.set(n.id, e); rects.set(n.id, { ...rect, shape: "ellipse" });
      } else if (n.kind === "end") {
        const e = k.shape("ellipse", x, y, rect.w, rect.h, { g, backgroundColor: "#ffffff", strokeWidth: 2 });
        els.push(e, k.shape("ellipse", x + 5, y + 5, rect.w - 10, rect.h - 10, { g, backgroundColor: INK }));
        shapeEl.set(n.id, e); rects.set(n.id, { ...rect, shape: "ellipse" });
      } else if (n.kind === "choice") {
        const e = k.shape("diamond", x, y, rect.w, rect.h, { g, backgroundColor: "#ffffff" });
        els.push(e); shapeEl.set(n.id, e); rects.set(n.id, { ...rect, shape: "diamond" });
      } else if (n.kind === "fork") {
        const e = k.shape("rectangle", x, y, rect.w, rect.h, { g, backgroundColor: INK });
        els.push(e); shapeEl.set(n.id, e); rects.set(n.id, rect);
      } else if (!n.desc.length) {
        const b = k.box(x, y, rect.w, rect.h, n.label, { fs: FS, fill: "#ffffff", stroke: PALETTE[0], width: 2, g });
        els.push(...b.list); shapeEl.set(n.id, b.shape); rects.set(n.id, rect);
      } else {
        const r = k.shape("rectangle", x, y, rect.w, rect.h, { g, round: true, backgroundColor: "#ffffff", strokeColor: PALETTE[0], strokeWidth: 2 });
        const headH = it.sz.headH;
        els.push(r, k.text(x + rect.w / 2, y + headH / 2, n.label, { fs: FS, anchor: "center", valign: "middle", g }));
        els.push(k.line([[x, y + headH], [x + rect.w, y + headH]], { color: PALETTE[0], g }));
        els.push(k.text(x + 14, y + headH + 7, n.desc.join("\n"), { fs: 13, color: MUTED, g }));
        shapeEl.set(n.id, r); rects.set(n.id, rect);
      }
      for (const [side, list, stackH] of [["left", it.left, it.stackL], ["right", it.right, it.stackR]]) {
        let ny = oy + at.y + (it.H - stackH) / 2;
        for (const entry of list) {
          const nx = side === "right" ? x + rect.w + 24 : x - 24 - entry.w;
          const ng = k.gid();
          const b = k.box(nx, ny, entry.w, entry.h, entry.note.text, { fs: NOTE_FS, fill: "#fff3bf", stroke: "#f08c00", round: false, g: ng });
          noteEls.push(...b.list);
          const sx = side === "right" ? x + rect.w : x;
          noteEls.push(k.line([[nx + (side === "right" ? 0 : entry.w), ny + entry.h / 2], [sx, y + rect.h / 2]], { dashed: true, color: "#f08c00", g: ng }));
          ny += entry.h + 10;
        }
      }
    }
  };
  place("", 0, 0, 0);
  els.push(...noteEls);
  for (const t of p.trans) {
    const A = rects.get(t.from);
    const B = rects.get(t.to);
    if (!A || !B) continue;
    let pts;
    if (t.from === t.to) {
      pts = [[A.x + A.w, A.y + A.h / 2 - 8], [A.x + A.w + 34, A.y + A.h / 2 - 8], [A.x + A.w + 34, A.y + A.h / 2 + 8], [A.x + A.w, A.y + A.h / 2 + 8]];
    } else {
      const skip = new Set([t.from, t.to]);
      for (const [rid] of rects) if (chain(rid).includes(t.from) || chain(rid).includes(t.to) || chain(t.from).includes(rid) || chain(t.to).includes(rid)) skip.add(rid);
      pts = routeLine(A, B, [...rects.entries()].filter(([rid]) => !skip.has(rid)).map(([, b]) => b), rootDir);
    }
    const arrow = k.arrow(pts, { width: 1 });
    bindArrow(arrow, shapeEl.get(t.from), shapeEl.get(t.to));
    els.push(arrow);
    if (t.label) {
      const bent = pts.length > 2 && t.from !== t.to;
      const a = bent ? pts[1] : pts[0];
      const b = bent ? pts[2] : pts[pts.length - 1];
      const mid = t.from === t.to ? [A.x + A.w + 34, A.y + A.h / 2] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const th = k.textH(t.label, 13);
      const mostlyVertical = t.from === t.to || Math.abs(b[0] - a[0]) < Math.abs(b[1] - a[1]);
      els.push(mostlyVertical
        ? k.text(mid[0] + 8, mid[1] - th / 2, t.label, { fs: 13, color: MUTED })
        : k.text(mid[0], mid[1] - th - 4, t.label, { fs: 13, color: MUTED, anchor: "center" }));
    }
  }
  void root;
  return els;
}

// ---------- mindmap ----------

const MIND_FS = [18, 16, 14];

function drawMindmap(p, k) {
  const GAPX = 70;
  const GAPY = 14;
  const els = [];
  const lay = (node, depth) => {
    const fs = MIND_FS[Math.min(depth, MIND_FS.length - 1)];
    const type = node.shape === "round" ? "rectangle" : node.shape;
    const size = k.fit(node.text, fs, type, depth === 0 ? 80 : 50, depth === 0 ? 44 : 32);
    const kids = node.children.map((c) => lay(c, depth + 1));
    const sub = Math.max(size.h, kids.reduce((s, c) => s + c.sub, 0) + Math.max(0, kids.length - 1) * GAPY);
    return { node, fs, type, size, kids, sub, depth };
  };
  const root = lay(p.root, 0);
  const shapes = [];
  const place = (t, x, top, branch) => {
    let cy;
    const placed = [];
    let y = top;
    for (let i = 0; i < t.kids.length; i++) {
      const c = t.kids[i];
      const b = t.depth === 0 ? i : branch;
      placed.push(place(c, x + t.size.w + GAPX, y, b));
      y += c.sub + GAPY;
    }
    if (placed.length) cy = (placed[0].cy + placed[placed.length - 1].cy) / 2;
    else cy = top + t.sub / 2;
    const c = branch % PALETTE.length;
    const rootNode = t.depth === 0;
    const g = k.gid();
    const b = k.box(x, cy - t.size.h / 2, t.size.w, t.size.h, t.node.text, {
      type: t.type, fs: t.fs, fill: rootNode ? "#343a40" : LIGHT[c], stroke: rootNode ? "#343a40" : PALETTE[c], color: rootNode ? "#ffffff" : INK,
      round: t.node.shape !== "rectangle", width: 2, g,
    });
    els.push(...b.list);
    const rec = { ...t, x, cy, el: b.shape, box: { x, y: cy - t.size.h / 2, w: t.size.w, h: t.size.h, shape: t.type }, branch: c, placed };
    shapes.push(rec);
    return rec;
  };
  const top = place(root, 0, 0, 0);
  for (const rec of shapes) {
    for (const child of rec.placed) {
      const a = clipToBox(rec.box, child.box.x + child.box.w / 2, child.cy);
      const b = clipToBox(child.box, rec.box.x + rec.box.w / 2, rec.cy);
      const arrow = k.arrow([a, b], { color: PALETTE[child.branch], width: 2 });
      bindArrow(arrow, rec.el, child.el);
      els.push(arrow);
    }
  }
  void top;
  return els;
}

// ---------- entry points ----------

const NAMES = {
  gantt: "Gantt", timeline: "Timeline", quadrantChart: "Quadrant chart", erDiagram: "ER diagram", "stateDiagram-v2": "State diagram", mindmap: "Mind map",
};
const DRAW = { gantt: drawGantt, timeline: drawTimeline, quadrantChart: drawQuadrant, erDiagram: drawEr, "stateDiagram-v2": drawState, mindmap: drawMindmap };

// parsed: the result of parseMermaid. Returns { elements, frameId, name }; the frame is the last element.
export function drawMermaid(parsed, { newId, measure, center = [0, 0] } = {}) {
  const draw = DRAW[parsed?.kind];
  if (!draw) throw new GenError("That diagram kind is not supported");
  const k = kit({ newId, measure });
  const els = draw(parsed, k);
  checkFinite(els);
  const placed = finish(els, center);
  const name = parsed.title || NAMES[parsed.kind];
  const framed = frameAround(placed, name, newId);
  return { elements: framed.elements, frameId: framed.frameId, name };
}

// Wraps already built elements (a flowchart) in a frame named `name`, centred on `center`.
// wrap: false keeps the elements as they are (a drawing that holds its own frames, since frames cannot nest); frameId is then
// the first frame among them, or null.
export function frameElements(elements, name, { newId, center = [0, 0], wrap = true } = {}) {
  const placed = finish(elements, center);
  if (!wrap) return { elements: placed, frameId: placed.find((el) => el.type === "frame")?.id ?? null, name };
  const framed = frameAround(placed, name, newId);
  return { elements: framed.elements, frameId: framed.frameId, name };
}

// ---------- copy as Mermaid mindmap ----------

const BOX_TYPES = new Set(["rectangle", "ellipse", "diamond"]);

// Follows arrows out of the shape `rootId` and returns { text, count } (Mermaid mindmap text), or null when the
// root is not a shape. Arrows count when bound to a shape, or when an end sits within 12 px of one.
export function sceneToMindmap(elements, rootId, { maxNodes = 1000 } = {}) {
  const live = (elements ?? []).filter((el) => el && !el.isDeleted);
  const shapes = live.filter((el) => BOX_TYPES.has(el.type));
  const byId = new Map(shapes.map((el) => [el.id, el]));
  const root = byId.get(rootId);
  if (!root) return null;
  const labels = new Map();
  for (const el of live) if (el.type === "text" && el.containerId) labels.set(el.containerId, rawText(el) || el.text || "");
  const near = (pt, binding) => {
    if (binding?.elementId && byId.has(binding.elementId)) return binding.elementId;
    for (const s of shapes) {
      if (pt[0] >= s.x - 12 && pt[0] <= s.x + s.width + 12 && pt[1] >= s.y - 12 && pt[1] <= s.y + s.height + 12) return s.id;
    }
    return null;
  };
  const out = new Map();
  for (const a of live) {
    if (a.type !== "arrow" || !Array.isArray(a.points) || a.points.length < 2) continue;
    const first = a.points[0];
    const last = a.points[a.points.length - 1];
    const from = near([a.x + first[0], a.y + first[1]], a.startBinding);
    const to = near([a.x + last[0], a.y + last[1]], a.endBinding);
    if (!from || !to || from === to) continue;
    if (!out.has(from)) out.set(from, []);
    out.get(from).push(to);
  }
  const centre = (id) => { const s = byId.get(id); return [s.x + s.width / 2, s.y + s.height / 2]; };
  const seen = new Set();
  let count = 0;
  const build = (id) => {
    seen.add(id);
    count++;
    const s = byId.get(id);
    const kids = [...new Set(out.get(id) ?? [])]
      .filter((c) => !seen.has(c))
      .sort((a, b) => centre(a)[1] - centre(b)[1] || centre(a)[0] - centre(b)[0]);
    const children = [];
    for (const c of kids) {
      if (seen.has(c) || count >= maxNodes) continue;
      children.push(build(c));
    }
    return { text: labels.get(id) || "Node", shape: s.type, children };
  };
  const tree = build(rootId);
  return { text: mindmapToMermaid(tree), count };
}
