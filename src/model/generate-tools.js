import { bump, newElement, nonce } from "./elements.js";
import { DEFAULT_STYLE } from "./build.js";

// Generators for the Generate pack: calendars, repeat, golden ratio, Voronoi cells, function plots.
// Pure: no DOM, no Roam. Every builder returns new elements (never touches scene elements), all in one group, and
// throws GenError (a short message for a toast) when the request is unusable or too big.
export const MAX_ELEMENTS = 2000;
export const PHI = (1 + Math.sqrt(5)) / 2;
const LINE_HEIGHT = 1.25;
const INK = "#1e1e1e";
const MUTED = "#868e96";
const SOFT = "#f1f3f5";
const TAU = Math.PI * 2;

export class GenError extends Error {
  constructor(message) { super(message); this.name = "GenError"; }
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const isNum = Number.isFinite;

export function checkCount(n) {
  if (n > MAX_ELEMENTS) throw new GenError(`That would create ${n} elements; the limit is ${MAX_ELEMENTS}`);
}

export function fmtNum(v) {
  const n = Number(Number(v).toFixed(6));
  return Object.is(n, -0) ? "0" : String(n);
}

// Makes grouped, sharp, roughness 0 elements. `measure(text, fontSize)` gives a text width.
export function createMaker({ newId, measure, style = {} } = {}) {
  const gid = String(newId());
  const base = { strokeColor: style.strokeColor ?? DEFAULT_STYLE.strokeColor, strokeWidth: style.strokeWidth ?? DEFAULT_STYLE.strokeWidth };
  const widthOf = (line, fs) => {
    let w = NaN;
    try { w = measure ? measure(line, fs) : NaN; } catch { /* estimate below */ }
    return isNum(w) ? w : line.length * fs * 0.6;
  };
  const shape = (type, x, y, w, h, extra = {}) => newElement(type, {
    x, y, width: w, height: h, ...base, roughness: 0, fillStyle: "solid", backgroundColor: "transparent", groupIds: [gid],
    ...(type === "rectangle" ? { roundness: null } : {}), ...extra,
  }, { newId });
  const poly = (type, abs, extra = {}) => {
    const [x0, y0] = abs[0];
    return newElement(type, {
      x: x0, y: y0, points: abs.map(([px, py]) => [px - x0, py - y0]), ...base, roughness: 0, fillStyle: "solid",
      backgroundColor: "transparent", groupIds: [gid], ...extra,
    }, { newId });
  };
  // anchor: where x sits in the text (left, center, right). valign: where y sits (top, middle, bottom).
  const text = (x, y, str, { fontSize = DEFAULT_STYLE.fontSize, color = INK, anchor = "left", valign = "top", ...extra } = {}) => {
    const s = String(str);
    const lines = s.split("\n");
    let w = 0;
    for (const l of lines) w = Math.max(w, widthOf(l, fontSize));
    w = Math.ceil(w);
    const h = lines.length * fontSize * LINE_HEIGHT;
    const px = anchor === "center" ? x - w / 2 : anchor === "right" ? x - w : x;
    const py = valign === "middle" ? y - h / 2 : valign === "bottom" ? y - h : y;
    return newElement("text", {
      x: px, y: py, width: w, height: h, text: s, originalText: s, fontSize, strokeColor: color, strokeWidth: 1, roughness: 0,
      textAlign: anchor, groupIds: [gid], ...extra,
    }, { newId });
  };
  return { gid, shape, text, line: (abs, extra) => poly("line", abs, extra), arrow: (abs, extra) => poly("arrow", abs, extra), width: widthOf };
}

export function boundsOf(elements) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const el of elements) {
    if (Array.isArray(el.points) && el.points.length) {
      for (const [px, py] of el.points) {
        minX = Math.min(minX, el.x + px); maxX = Math.max(maxX, el.x + px);
        minY = Math.min(minY, el.y + py); maxY = Math.max(maxY, el.y + py);
      }
    } else {
      minX = Math.min(minX, el.x); maxX = Math.max(maxX, el.x + el.width);
      minY = Math.min(minY, el.y); maxY = Math.max(maxY, el.y + el.height);
    }
  }
  return isNum(minX) ? { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 } : null;
}

// Every element finite, counted against the cap, moved so the whole thing is centred on `center`.
export function finish(elements, center = [0, 0]) {
  checkCount(elements.length);
  const b = boundsOf(elements);
  const [cx, cy] = [isNum(center?.[0]) ? center[0] : 0, isNum(center?.[1]) ? center[1] : 0];
  const dx = b ? cx - b.cx : 0;
  const dy = b ? cy - b.cy : 0;
  return checkFinite(elements.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy })));
}

export function checkFinite(elements) {
  for (const el of elements) {
    const nums = [el.x, el.y, el.width, el.height, el.fontSize, ...(el.points ?? []).flat()].filter((v) => v !== undefined);
    if (!nums.every(isNum)) throw new GenError("Could not build that: a number was not finite");
  }
  return elements;
}

// ---------- calendars ----------

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m];
// 0 = Sunday. m is 0-based, d is 1-based.
export function weekdayOf(y, m, d) {
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const yy = m < 2 ? y - 1 : y;
  return (yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) + t[m] + d) % 7;
}

function calendarArgs({ year, weekStart, cell }) {
  const y = Math.trunc(Number(year));
  if (!isNum(y) || y < 1 || y > 9999) throw new GenError("Year must be between 1 and 9999");
  const c = clamp(isNum(Number(cell)) ? Number(cell) : 36, 16, 120);
  return { year: y, weekStart: Number(weekStart) === 0 ? 0 : 1, cell: c };
}

export function yearCalendar({ year, weekStart = 1, cell = 36, center = [0, 0], newId, measure } = {}) {
  const a = calendarArgs({ year, weekStart, cell });
  const mk = createMaker({ newId, measure });
  const c = a.cell;
  const fs = Math.max(8, Math.round(c * 0.4));
  const titleFs = Math.round(c * 0.55);
  const blockW = 7 * c;
  const titleH = c * 1.1;
  const headH = c * 0.8;
  const blockH = titleH + headH + 6 * c;
  const gapX = c * 1.2;
  const gapY = c * 0.8;
  const yearH = c * 1.8;
  const els = [mk.text(2 * blockW + 1.5 * gapX, 0, String(a.year), { fontSize: Math.round(c * 0.9), anchor: "center" })];
  for (let m = 0; m < 12; m++) {
    const bx = (m % 4) * (blockW + gapX);
    const by = yearH + Math.floor(m / 4) * (blockH + gapY);
    els.push(mk.text(bx + blockW / 2, by, MONTHS[m], { fontSize: titleFs, anchor: "center" }));
    for (let col = 0; col < 7; col++) {
      const wd = (a.weekStart + col) % 7;
      els.push(mk.text(bx + (col + 0.5) * c, by + titleH + headH / 2, LETTERS[wd], { fontSize: fs, anchor: "center", valign: "middle", color: wd === 0 || wd === 6 ? MUTED : INK }));
    }
    const offset = (weekdayOf(a.year, m, 1) - a.weekStart + 7) % 7;
    for (let d = 1; d <= daysInMonth(a.year, m); d++) {
      const slot = offset + d - 1;
      const x = bx + (slot % 7) * c;
      const y = by + titleH + headH + Math.floor(slot / 7) * c;
      const wd = weekdayOf(a.year, m, d);
      const weekend = wd === 0 || wd === 6;
      if (weekend) els.push(mk.shape("rectangle", x, y, c, c, { strokeColor: "transparent", backgroundColor: SOFT }));
      els.push(mk.text(x + c / 2, y + c / 2, String(d), { fontSize: fs, anchor: "center", valign: "middle", color: weekend ? MUTED : INK }));
    }
  }
  return finish(els, center);
}

export function linearCalendar({ year, weekStart = 1, cell = 28, center = [0, 0], newId, measure } = {}) {
  const a = calendarArgs({ year, weekStart, cell });
  const mk = createMaker({ newId, measure });
  const c = a.cell;
  const fs = Math.max(8, Math.round(c * 0.4));
  const titleFs = Math.round(c * 0.8);
  const nameFs = Math.max(10, Math.round(c * 0.5));
  const offsets = MONTHS.map((_, m) => (weekdayOf(a.year, m, 1) - a.weekStart + 7) % 7);
  const cols = Math.max(...offsets.map((o, m) => o + daysInMonth(a.year, m)));
  const labelW = Math.ceil(Math.max(...MONTHS.map((n) => mk.width(n, nameFs))));
  const left = labelW + c * 0.5;
  const gridW = cols * c;
  const top = c * 1.6;
  const headRow = (y) => {
    const out = [];
    for (let col = 0; col < cols; col++) {
      const wd = (a.weekStart + col) % 7;
      out.push(mk.text(left + (col + 0.5) * c, y + c / 2, LETTERS[wd], { fontSize: fs, anchor: "center", valign: "middle", color: wd === 0 || wd === 6 ? MUTED : INK }));
    }
    return out;
  };
  const els = [mk.text(left + gridW / 2, 0, String(a.year), { fontSize: titleFs, anchor: "center" }), ...headRow(top)];
  for (let m = 0; m < 12; m++) {
    const y = top + c + m * c;
    els.push(mk.text(left - c * 0.5, y + c / 2, MONTHS[m], { fontSize: nameFs, anchor: "right", valign: "middle" }));
    els.push(mk.text(left + gridW + c * 0.5, y + c / 2, MONTHS[m], { fontSize: nameFs, anchor: "left", valign: "middle" }));
    for (let d = 1; d <= daysInMonth(a.year, m); d++) {
      const x = left + (offsets[m] + d - 1) * c;
      const wd = weekdayOf(a.year, m, d);
      const weekend = wd === 0 || wd === 6;
      if (weekend) els.push(mk.shape("rectangle", x, y, c, c, { strokeColor: "transparent", backgroundColor: SOFT }));
      els.push(mk.text(x + c / 2, y + c / 2, String(d), { fontSize: fs, anchor: "center", valign: "middle", color: weekend ? MUTED : INK }));
    }
  }
  els.push(...headRow(top + c + 12 * c));
  return finish(els, center);
}

// ---------- repeat ----------

const hasPoints = (el) => Array.isArray(el.points) && el.points.length > 0;

export function elementCenter(el) {
  if (hasPoints(el)) {
    const xs = el.points.map((p) => p[0]);
    const ys = el.points.map((p) => p[1]);
    return [el.x + (Math.min(...xs) + Math.max(...xs)) / 2, el.y + (Math.min(...ys) + Math.max(...ys)) / 2];
  }
  return [el.x + el.width / 2, el.y + el.height / 2];
}

// Copies of `elements` (never mutated), each step moved, rotated and scaled about the selection centre.
// Returns { elements, selectIds } with bound text and arrow bindings remapped inside every copy.
export function repeatElements(elements, { copies, dx = 0, dy = 0, rotateDeg = 0, scalePct = 0, newId, now = Date.now() } = {}) {
  const src = (elements || []).filter((el) => el && !el.isDeleted && !el.locked);
  if (!src.length) return { elements: [], selectIds: [] };
  const n = Math.trunc(copies);
  if (!isNum(n) || n < 1 || n > 200) throw new GenError("Copies must be between 1 and 200");
  if (![dx, dy, rotateDeg, scalePct].every(isNum)) throw new GenError("Steps must be numbers");
  if (scalePct <= -100) throw new GenError("Scale step must be above -100%");
  checkCount(n * src.length);
  const b = boundsOf(src);
  const cx = b.cx;
  const cy = b.cy;
  const rot = (rotateDeg * Math.PI) / 180;
  const out = [];
  const selectIds = [];
  for (let k = 1; k <= n; k++) {
    const s = (1 + scalePct / 100) ** k;
    if (!isNum(s) || s < 0.001 || s > 10000) throw new GenError("The scale step makes the last copy too small or too large");
    const th = rot * k;
    const idMap = new Map(src.map((el) => [el.id, String(newId())]));
    const groups = new Map();
    const group = (g) => { if (!groups.has(g)) groups.set(g, String(newId())); return groups.get(g); };
    for (const el of src) {
      const [ox, oy] = elementCenter(el);
      const rx = (ox - cx) * s;
      const ry = (oy - cy) * s;
      const cos = Math.cos(th);
      const sin = Math.sin(th);
      const ncx = cx + rx * cos - ry * sin + k * dx;
      const ncy = cy + rx * sin + ry * cos + k * dy;
      const patch = { id: idMap.get(el.id), seed: nonce(), index: null, angle: (((el.angle || 0) + th) % TAU + TAU) % TAU };
      if (hasPoints(el)) {
        const pts = el.points.map(([px, py]) => [px * s, py * s]);
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        Object.assign(patch, {
          points: pts, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
          x: ncx - (Math.min(...xs) + Math.max(...xs)) / 2, y: ncy - (Math.min(...ys) + Math.max(...ys)) / 2,
        });
      } else {
        const w = el.width * s;
        const h = el.height * s;
        Object.assign(patch, { width: w, height: h, x: ncx - w / 2, y: ncy - h / 2 });
      }
      if (el.type === "text") patch.fontSize = Math.max(1, Math.round(el.fontSize * s * 100) / 100);
      patch.groupIds = (el.groupIds || []).map(group);
      patch.containerId = el.containerId && idMap.has(el.containerId) ? idMap.get(el.containerId) : null;
      patch.frameId = el.frameId && idMap.has(el.frameId) ? idMap.get(el.frameId) : null;
      if (el.boundElements) patch.boundElements = el.boundElements.filter((x) => idMap.has(x.id)).map((x) => ({ ...x, id: idMap.get(x.id) }));
      if (el.type === "arrow") {
        const remap = (bd) => (bd && idMap.has(bd.elementId) ? { ...bd, elementId: idMap.get(bd.elementId) } : null);
        patch.startBinding = remap(el.startBinding);
        patch.endBinding = remap(el.endBinding);
      }
      const copy = bump(structuredClone(el), patch, now);
      out.push(copy);
      if (!copy.containerId) selectIds.push(copy.id);
    }
  }
  const bad = out.find((el) => ![el.x, el.y, el.width, el.height, ...(el.points ?? []).flat()].every(isNum));
  if (bad) throw new GenError("Could not build that: a number was not finite");
  return { elements: out, selectIds };
}

// ---------- golden ratio ----------

// The golden rectangle that fits in (mode "fit") or replaces one side of `rect` (mode "width" or "height").
// The centre stays where it was; a portrait rectangle stays portrait.
export function fitGolden(rect, mode = "fit") {
  const w0 = Math.max(1, Number(rect.width) || 1);
  const h0 = Math.max(1, Number(rect.height) || 1);
  const cx = (rect.x || 0) + w0 / 2;
  const cy = (rect.y || 0) + h0 / 2;
  const landscape = w0 >= h0;
  let w = w0;
  let h = h0;
  if (mode === "width") w = landscape ? h0 * PHI : h0 / PHI;
  else if (mode === "height") h = landscape ? w0 / PHI : w0 * PHI;
  else if (landscape) { w = Math.min(w0, h0 * PHI); h = w / PHI; } else { h = Math.min(h0, w0 * PHI); w = h / PHI; }
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

export const ORIENTATIONS = { tl: [-1, -1], tr: [1, -1], br: [1, 1], bl: [-1, 1] };
const ARC_COUNT = 20;
const ARCS = [
  { c: "BR", a: "BL", b: "TR" },
  { c: "BL", a: "TL", b: "BR" },
  { c: "TL", a: "TR", b: "BL" },
  { c: "TR", a: "BR", b: "TL" },
];
const corner = (sq, name) => [sq.x + (name[1] === "R" ? sq.s : 0), sq.y + (name[0] === "B" ? sq.s : 0)];

// Squares cut from a golden rectangle (width x height, centred on 0,0) in local coordinates, plus the spiral through them.
export function goldenGeometry({ width, height, steps = 8, orientation = "br" }) {
  let r = { x: -width / 2, y: -height / 2, w: width, h: height };
  let phase = width >= height ? 0 : 1;
  const squares = [];
  for (let i = 0; i < steps; i++) {
    const s = Math.min(r.w, r.h);
    if (!(s > 0.5)) break;
    let sq;
    if (phase === 0) { sq = { x: r.x, y: r.y, s }; r = { ...r, x: r.x + s, w: r.w - s }; }
    else if (phase === 1) { sq = { x: r.x, y: r.y, s }; r = { ...r, y: r.y + s, h: r.h - s }; }
    else if (phase === 2) { sq = { x: r.x + r.w - s, y: r.y, s }; r = { ...r, w: r.w - s }; }
    else { sq = { x: r.x, y: r.y + r.h - s, s }; r = { ...r, h: r.h - s }; }
    squares.push({ ...sq, phase });
    phase = (phase + 1) % 4;
  }
  const dividers = squares.map((sq) => {
    const { x, y, s, phase: p } = sq;
    if (p === 0) return [[x + s, y], [x + s, y + s]];
    if (p === 1) return [[x, y + s], [x + s, y + s]];
    if (p === 2) return [[x, y], [x, y + s]];
    return [[x, y], [x + s, y]];
  });
  let spiral = [];
  for (const sq of squares) {
    const arc = ARCS[sq.phase];
    const c = corner(sq, arc.c);
    const a = corner(sq, arc.a);
    const b = corner(sq, arc.b);
    const a0 = Math.atan2(a[1] - c[1], a[0] - c[0]);
    let d = Math.atan2(b[1] - c[1], b[0] - c[0]) - a0;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    for (let i = spiral.length ? 1 : 0; i <= ARC_COUNT; i++) {
      const t = a0 + (d * i) / ARC_COUNT;
      spiral.push([c[0] + sq.s * Math.cos(t), c[1] + sq.s * Math.sin(t)]);
    }
  }
  let flipX = 1;
  let flipY = 1;
  const last = squares[squares.length - 1];
  const target = ORIENTATIONS[orientation] ?? ORIENTATIONS.br;
  if (last) {
    const sx = Math.sign(Math.round((last.x + last.s / 2) * 1e6) / 1e6);
    const sy = Math.sign(Math.round((last.y + last.s / 2) * 1e6) / 1e6);
    if (sx !== 0 && sx !== target[0]) flipX = -1;
    if (sy !== 0 && sy !== target[1]) flipY = -1;
  }
  const mirror = ([px, py]) => [px * flipX, py * flipY];
  return {
    squares,
    dividers: dividers.map((d) => d.map(mirror)),
    spiral: spiral.map(mirror),
  };
}

export function goldenElements({ cx, cy, width, height, angle = 0, steps = 8, orientation = "br", output = "both", outline = true, newId, measure }) {
  const n = clamp(Math.trunc(Number(steps)) || 8, 2, 16);
  if (!(width > 1 && height > 1) || ![cx, cy, width, height, angle].every(isNum)) throw new GenError("The rectangle is too small");
  const g = goldenGeometry({ width, height, steps: n, orientation });
  const mk = createMaker({ newId, measure, style: { strokeWidth: 1 } });
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const place = ([px, py]) => [cx + px * cos - py * sin, cy + px * sin + py * cos];
  const els = [];
  if (outline) els.push(mk.shape("rectangle", cx - width / 2, cy - height / 2, width, height, { angle }));
  if (output !== "spiral") for (const d of g.dividers) els.push(mk.line(d.map(place)));
  if (output !== "squares" && g.spiral.length > 1) els.push(mk.line(g.spiral.map(place), { strokeColor: "#e8590c", strokeWidth: 2 }));
  // finish() would re-centre; keep the guides exactly where the rectangle is.
  checkCount(els.length);
  return checkFinite(els);
}

// ---------- Voronoi ----------

export const VORONOI_MAX_SITES = 200;

function clipHalfPlane(poly, a, b, c) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const dp = a * p[0] + b * p[1] - c;
    const dq = a * q[0] + b * q[1] - c;
    if (dp <= 0) out.push(p);
    if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
      const t = dp / (dp - dq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

export function dedupeSites(sites) {
  const seen = new Set();
  return sites.filter(([x, y]) => {
    const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Cell polygon (or null when degenerate) per site, clipped to the site bounding box grown by `pad`.
export function voronoiCells(sites, { pad } = {}) {
  const pts = dedupeSites((sites || []).filter((p) => p && isNum(p[0]) && isNum(p[1])));
  if (pts.length < 2) throw new GenError("Need at least two different points");
  if (pts.length > VORONOI_MAX_SITES) throw new GenError(`Too many points (${pts.length}); the limit is ${VORONOI_MAX_SITES}`);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...ys); const maxY = Math.max(...ys);
  const p = pad ?? Math.max(40, 0.15 * Math.max(maxX - minX, maxY - minY));
  const frame = [[minX - p, minY - p], [maxX + p, minY - p], [maxX + p, maxY + p], [minX - p, maxY + p]];
  return pts.map((s, i) => {
    let poly = frame;
    for (let j = 0; j < pts.length && poly.length; j++) {
      if (j === i) continue;
      const t = pts[j];
      const a = t[0] - s[0];
      const b = t[1] - s[1];
      poly = clipHalfPlane(poly, a, b, a * (s[0] + t[0]) / 2 + b * (s[1] + t[1]) / 2);
    }
    const clean = poly.filter((q, k) => k === 0 || Math.hypot(q[0] - poly[k - 1][0], q[1] - poly[k - 1][1]) > 1e-9);
    return clean.length >= 3 ? clean : null;
  });
}

export function voronoiElements(sites, { pad, newId, measure } = {}) {
  const cells = voronoiCells(sites, { pad }).filter(Boolean);
  const mk = createMaker({ newId, measure });
  const els = cells.map((poly) => mk.line([...poly, poly[0]]));
  checkCount(els.length);
  return checkFinite(els);
}

// ---------- expression parser and plot ----------

export class ExprError extends Error {
  constructor(message, position) { super(`${message} at position ${position}`); this.name = "ExprError"; this.position = position; }
}

const FUNCS = {
  sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan], asin: [1, Math.asin], acos: [1, Math.acos], atan: [1, Math.atan],
  sqrt: [1, Math.sqrt], abs: [1, Math.abs], ln: [1, Math.log], log: [1, Math.log10], exp: [1, Math.exp],
  floor: [1, Math.floor], ceil: [1, Math.ceil], round: [1, Math.round], min: [-1, Math.min], max: [-1, Math.max],
};
const CONSTS = { pi: Math.PI, e: Math.E };

function tokenize(src) {
  const toks = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(src.slice(i));
    if (num) { toks.push({ t: "num", v: Number(num[0]), pos: i + 1 }); i += num[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) { toks.push({ t: "id", v: id[0].toLowerCase(), pos: i + 1 }); i += id[0].length; continue; }
    if ("+-*/^(),".includes(ch)) { toks.push({ t: ch, pos: i + 1 }); i++; continue; }
    throw new ExprError(`Unexpected "${ch}"`, i + 1);
  }
  return toks;
}

// Recursive-descent parser. Returns { evaluate(x) }. Never evaluates user text as code.
export function parseExpression(src) {
  const text = String(src ?? "");
  if (!text.trim()) throw new ExprError("Empty expression", 1);
  if (text.length > 500) throw new ExprError("Expression too long", 501);
  const toks = tokenize(text);
  const endPos = text.length + 1;
  let i = 0;
  const peek = () => toks[i];
  const fail = (msg, tok = peek()) => { throw new ExprError(msg, tok ? tok.pos : endPos); };
  const expect = (type) => {
    const tok = peek();
    if (!tok || tok.t !== type) fail(tok ? `Expected "${type}" but found "${tok.v ?? tok.t}"` : `Expected "${type}"`);
    i++;
    return tok;
  };
  const startsPrimary = (tok) => !!tok && (tok.t === "num" || tok.t === "id" || tok.t === "(");
  let depth = 0;

  function expr() {
    let left = term();
    while (peek() && (peek().t === "+" || peek().t === "-")) {
      const op = toks[i++].t;
      const l = left;
      const r = term();
      left = op === "+" ? (x) => l(x) + r(x) : (x) => l(x) - r(x);
    }
    return left;
  }
  function term() {
    let left = unary();
    for (;;) {
      const tok = peek();
      if (tok && (tok.t === "*" || tok.t === "/")) {
        i++;
        const l = left;
        const r = unary();
        left = tok.t === "*" ? (x) => l(x) * r(x) : (x) => l(x) / r(x);
      } else if (startsPrimary(tok)) {
        const l = left;
        const r = unary();
        left = (x) => l(x) * r(x);
      } else return left;
    }
  }
  function unary() {
    const tok = peek();
    if (tok && tok.t === "-") { i++; const f = unary(); return (x) => -f(x); }
    if (tok && tok.t === "+") { i++; return unary(); }
    return power();
  }
  function power() {
    const base = primary();
    if (peek() && peek().t === "^") {
      i++;
      const exp = unary();
      return (x) => Math.pow(base(x), exp(x));
    }
    return base;
  }
  function primary() {
    const tok = peek();
    if (!tok) fail("Unexpected end");
    if (tok.t === "num") { i++; const v = tok.v; return () => v; }
    if (tok.t === "(") {
      if (++depth > 100) fail("Too many nested parentheses");
      i++;
      const f = expr();
      expect(")");
      depth--;
      return f;
    }
    if (tok.t === "id") {
      i++;
      if (tok.v === "x") return (x) => x;
      if (Object.hasOwn(CONSTS, tok.v)) { const v = CONSTS[tok.v]; return () => v; }
      if (Object.hasOwn(FUNCS, tok.v)) {
        if (!peek() || peek().t !== "(") fail(`Expected "(" after ${tok.v}`);
        i++;
        if (++depth > 100) fail("Too many nested parentheses");
        const args = [expr()];
        while (peek() && peek().t === ",") { i++; args.push(expr()); }
        expect(")");
        depth--;
        const [arity, fn] = FUNCS[tok.v];
        if (arity === 1 && args.length !== 1) fail(`${tok.v} takes one argument`, tok);
        return (x) => fn(...args.map((a) => a(x)));
      }
      fail(`Unknown name "${tok.v}"`, tok);
    }
    return fail(`Unexpected "${tok.t}"`);
  }

  const f = expr();
  if (i < toks.length) fail(`Unexpected "${toks[i].v ?? toks[i].t}"`);
  return { evaluate: (x) => f(x) };
}

// Integer ticks in [lo, hi], thinned to at most `max`; 0 is skipped (the axes cross there).
export function integerTicks(lo, hi, max = 12) {
  const a = Math.ceil(lo - 1e-9);
  const b = Math.floor(hi + 1e-9);
  if (!(b >= a) || Math.abs(a) > 1e9 || Math.abs(b) > 1e9) return [];
  const count = (st) => Math.floor(b / st) - Math.ceil(a / st) + 1;
  let step = 1;
  search: for (let mag = 1; mag <= 1e9; mag *= 10) {
    for (const u of [1, 2, 5]) {
      step = u * mag;
      if (count(step) <= max) break search;
    }
  }
  const out = [];
  const last = Math.floor(b / step);
  if (last - Math.ceil(a / step) + 1 > max * 2) return out;
  for (let k = Math.ceil(a / step); k <= last; k++) if (k !== 0) out.push(k * step);
  return out;
}

const CLIP_PX = 400;

export function plotFunction({ expression = "sin(x)", xFrom = -6.28, xTo = 6.28, xScale = 40, yScale = 40, samples = 200, center = [0, 0], newId, measure } = {}) {
  const fn = parseExpression(expression);
  if (![xFrom, xTo, xScale, yScale, samples].every(isNum)) throw new GenError("Plot settings must be numbers");
  if (!(xTo > xFrom)) throw new GenError("x to must be larger than x from");
  if (Math.abs(xFrom) > 1e9 || Math.abs(xTo) > 1e9) throw new GenError("x values must be between -1,000,000,000 and 1,000,000,000");
  const xs = clamp(xScale, 1, 1000);
  const ys = clamp(yScale, 1, 1000);
  const n = clamp(Math.trunc(samples), 20, 1000);
  if ((xTo - xFrom) * xs > 20000) throw new GenError("That plot is too wide; lower the scale or the range");
  const vals = [];
  for (let k = 0; k <= n; k++) {
    const x = xFrom + ((xTo - xFrom) * k) / n;
    let y = NaN;
    try { y = fn.evaluate(x); } catch { /* not finite */ }
    vals.push({ x, y: isNum(y) && Math.abs(y * ys) <= CLIP_PX ? y : null });
  }
  const visible = vals.filter((v) => v.y !== null);
  if (visible.length < 2) throw new GenError("Nothing to plot in that range");
  const top = Math.max(0, ...visible.map((v) => v.y * ys));
  const bottom = Math.min(0, ...visible.map((v) => v.y * ys));
  const height = Math.max(top - bottom, ys);
  const segments = [];
  let cur = [];
  let prev = null;
  const flush = () => { if (cur.length >= 2) segments.push(cur); cur = []; prev = null; };
  for (const v of vals) {
    if (v.y === null) { flush(); continue; }
    const py = -v.y * ys;
    if (prev !== null && Math.abs(py - prev) > height * 0.5) flush();
    cur.push([v.x * xs, py]);
    prev = py;
  }
  flush();
  if (!segments.length) throw new GenError("Nothing to plot in that range");
  if (segments.length > 800) throw new GenError("The curve breaks into too many pieces; try fewer samples");

  const mk = createMaker({ newId, measure });
  const axisX = clamp(0, xFrom, xTo) * xs;
  const els = [];
  const x0 = xFrom * xs;
  const x1 = xTo * xs;
  els.push(mk.arrow([[x0 - 16, 0], [x1 + 16, 0]], { strokeWidth: 1 }));
  els.push(mk.arrow([[axisX, -bottom + 16], [axisX, -top - 16]], { strokeWidth: 1 }));
  for (const t of integerTicks(xFrom, xTo)) {
    els.push(mk.line([[t * xs, -4], [t * xs, 4]], { strokeWidth: 1 }));
    els.push(mk.text(t * xs, 8, fmtNum(t), { fontSize: 12, anchor: "center", color: MUTED }));
  }
  for (const t of integerTicks(bottom / ys, top / ys)) {
    els.push(mk.line([[axisX - 4, -t * ys], [axisX + 4, -t * ys]], { strokeWidth: 1 }));
    els.push(mk.text(axisX - 8, -t * ys, fmtNum(t), { fontSize: 12, anchor: "right", valign: "middle", color: MUTED }));
  }
  for (const seg of segments) els.push(mk.line(seg, { strokeColor: "#1971c2", strokeWidth: 2 }));
  return finish(els, center);
}
