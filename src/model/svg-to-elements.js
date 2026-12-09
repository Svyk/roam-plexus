import { newElement, rotatePoint } from "./elements.js";
import {
  IDENTITY, applyMatrix, localName, multiply, parseColor, parseLength, parseNumberList, parsePathData, parsePoints,
  parseStyle, parseTransform, parseXml, translateMatrix,
} from "./svg-parse.js";

// SVG source to Excalidraw elements. Pure: no DOM. Curves are flattened into line elements; axis-aligned rect, circle
// and ellipse stay native shapes. Everything shares one new group id.

export const DEFAULT_COLOR = "#1e1e1e";
export const MAX_ELEMENTS = 1500;
const MAX_VISITS = 25000;
export const MAX_POINTS = 60000;
export const MAX_INPUT = 2000000;
const TOLERANCE = 0.25;
const MAX_SUBPATH_POINTS = 200;

const SILENT = new Set(["title", "desc", "metadata"]);
const GROUPS = new Set(["g", "a", "switch"]);
const SHAPES = new Set(["path", "line", "polyline", "polygon", "rect", "circle", "ellipse"]);
const STYLE_PROPS = ["fill", "stroke", "stroke-width", "opacity", "fill-opacity", "stroke-opacity", "stroke-dasharray", "display", "visibility"];
const near = (a, b) => Math.abs(a - b) < 1e-9;

function ownStyle(node) {
  const css = parseStyle(node.attrs.style);
  const out = {};
  for (const p of STYLE_PROPS) {
    const v = css[p] ?? node.attrs[p];
    if (v != null && String(v).trim() !== "" && String(v).trim() !== "inherit") out[p] = String(v).trim();
  }
  return out;
}

const ROOT_STYLE = Object.freeze({ fill: "black", stroke: "none", "stroke-width": "1", "fill-opacity": "1", "stroke-opacity": "1", "stroke-dasharray": "none", opacity: 1 });

function inherit(parent, node) {
  const own = ownStyle(node);
  const op = Number.parseFloat(own.opacity);
  return { ...parent, ...own, opacity: parent.opacity * (Number.isFinite(op) ? Math.max(0, Math.min(1, op)) : 1) };
}

// ---------- geometry: everything ends up as cubic or line segments ----------

function arcToCubics(x0, y0, rx, ry, rotDeg, large, sweep, x, y) {
  if (near(x0, x) && near(y0, y)) return [];
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (rx < 1e-12 || ry < 1e-12) return [["L", x, y]];
  const phi = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const x1p = cos * dx + sin * dy, y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const k = Math.sqrt(lambda); rx *= k; ry *= k; }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = den === 0 ? 0 : Math.sqrt(Math.max(0, num / den));
  if (!!large === !!sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x0 + x) / 2;
  const cy = sin * cxp + cos * cyp + (y0 + y) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const pt = (t) => {
    const ex = rx * Math.cos(t), ey = ry * Math.sin(t);
    return [cos * ex - sin * ey + cx, sin * ex + cos * ey + cy];
  };
  const dv = (t) => {
    const ex = -rx * Math.sin(t), ey = ry * Math.cos(t);
    return [cos * ex - sin * ey, sin * ex + cos * ey];
  };
  const out = [];
  let t = t1;
  for (let s = 0; s < n; s++) {
    const a = pt(t), da = dv(t), b = s === n - 1 ? [x, y] : pt(t + step), db = dv(t + step);
    out.push(["C", a[0] + k * da[0], a[1] + k * da[1], b[0] - k * db[0], b[1] - k * db[1], b[0], b[1]]);
    t += step;
  }
  return out;
}

// Parsed subpaths to { start, segs (L and C only), closed }.
function normalise(subpaths) {
  return subpaths.map((sp) => {
    let [x, y] = sp.start;
    const segs = [];
    for (const s of sp.segs) {
      if (s[0] === "L") { segs.push(s); [x, y] = [s[1], s[2]]; }
      else if (s[0] === "C") { segs.push(s); [x, y] = [s[5], s[6]]; }
      else if (s[0] === "Q") {
        const [, qx, qy, ex, ey] = s;
        segs.push(["C", x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey]);
        [x, y] = [ex, ey];
      } else if (s[0] === "A") {
        segs.push(...arcToCubics(x, y, s[1], s[2], s[3], s[4], s[5], s[6], s[7]));
        [x, y] = [s[6], s[7]];
      }
    }
    return { start: sp.start, segs, closed: sp.closed };
  });
}

function rectPath(x, y, w, h, rx, ry) {
  rx = Math.min(rx, w / 2); ry = Math.min(ry, h / 2);
  if (rx <= 0 || ry <= 0) return [{ start: [x, y], segs: [["L", x + w, y], ["L", x + w, y + h], ["L", x, y + h]], closed: true }];
  const A = (ex, ey, sx, sy) => arcToCubics(sx, sy, rx, ry, 0, 0, 1, ex, ey);
  return [{
    start: [x + rx, y],
    segs: [
      ["L", x + w - rx, y], ...A(x + w, y + ry, x + w - rx, y),
      ["L", x + w, y + h - ry], ...A(x + w - rx, y + h, x + w, y + h - ry),
      ["L", x + rx, y + h], ...A(x, y + h - ry, x + rx, y + h),
      ["L", x, y + ry], ...A(x + rx, y, x, y + ry),
    ],
    closed: true,
  }];
}

function ellipsePath(cx, cy, rx, ry) {
  const A = (sx, sy, ex, ey) => arcToCubics(sx, sy, rx, ry, 0, 0, 1, ex, ey);
  return [{
    start: [cx + rx, cy],
    segs: [...A(cx + rx, cy, cx, cy + ry), ...A(cx, cy + ry, cx - rx, cy), ...A(cx - rx, cy, cx, cy - ry), ...A(cx, cy - ry, cx + rx, cy)],
    closed: true,
  }];
}

function transformSubpaths(subpaths, m) {
  const tp = (x, y) => applyMatrix(m, [x, y]);
  return subpaths.map((sp) => ({
    start: tp(...sp.start),
    closed: sp.closed,
    segs: sp.segs.map((s) => (s[0] === "L" ? ["L", ...tp(s[1], s[2])] : ["C", ...tp(s[1], s[2]), ...tp(s[3], s[4]), ...tp(s[5], s[6])])),
  }));
}

function lineDist([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-12) return Math.hypot(px - ax, py - ay);
  return Math.abs((px - ax) * dy - (py - ay) * dx) / len;
}

function flattenCubic(p0, p1, p2, p3, tol, out, depth = 0) {
  if (![p0, p1, p2, p3].every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) { out.push(p3); return; }
  if (depth >= 18 || Math.max(lineDist(p1, p0, p3), lineDist(p2, p0, p3)) <= tol) { out.push(p3); return; }
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const p01 = mid(p0, p1), p12 = mid(p1, p2), p23 = mid(p2, p3);
  const p012 = mid(p01, p12), p123 = mid(p12, p23), m = mid(p012, p123);
  flattenCubic(p0, p01, p012, m, tol, out, depth + 1);
  flattenCubic(m, p123, p23, p3, tol, out, depth + 1);
}

// One subpath (already in final coordinates) to a point list: within tol of the curve, at most maxPoints points.
export function flattenSubpath(sp, tol = TOLERANCE, maxPoints = MAX_SUBPATH_POINTS) {
  const run = (t) => {
    const pts = [sp.start];
    let cur = sp.start;
    for (const s of sp.segs) {
      if (s[0] === "L") { cur = [s[1], s[2]]; pts.push(cur); }
      else { flattenCubic(cur, [s[1], s[2]], [s[3], s[4]], [s[5], s[6]], t, pts); cur = [s[5], s[6]]; }
    }
    if (sp.closed) {
      const [fx, fy] = pts[0];
      const [lx, ly] = pts[pts.length - 1];
      if (Math.hypot(fx - lx, fy - ly) > 1e-9) pts.push([fx, fy]);
      else pts[pts.length - 1] = [fx, fy];
    }
    return pts;
  };
  let t = tol;
  let pts = run(t);
  for (let k = 0; pts.length > maxPoints && k < 12; k++) { t *= 2; pts = run(t); }
  if (pts.length > maxPoints) {
    const step = (pts.length - 1) / (maxPoints - 1);
    pts = Array.from({ length: maxPoints }, (_, k) => pts[Math.round(k * step)]);
  }
  return pts;
}

// ---------- tree walk ----------

function viewBoxOf(node) {
  const vb = parseNumberList(node.attrs.viewBox);
  return vb.length === 4 && vb[2] > 0 && vb[3] > 0 ? vb : null;
}

// Matrix mapping a viewBox into a viewport of width w and height h (xMidYMid meet).
function viewBoxMatrix(vb, w, h) {
  if (!vb) return [...IDENTITY];
  const vw = w ?? vb[2], vh = h ?? vb[3];
  const s = Math.min(vw / vb[2], vh / vb[3]);
  const tx = (vw - vb[2] * s) / 2 - vb[0] * s;
  const ty = (vh - vb[3] * s) / 2 - vb[1] * s;
  return [s, 0, 0, s, tx, ty];
}

function collect(root) {
  const ids = new Map();
  const index = (n) => { if (n.attrs?.id && !ids.has(n.attrs.id)) ids.set(n.attrs.id, n); for (const c of n.children) index(c); };
  index(root);
  const items = [];
  const stats = { skipped: 0 };
  const using = new Set();

  const shape = (node, m, style) => {
    const a = node.attrs;
    const num = (k, d = 0) => parseLength(a[k], d);
    const name = localName(node.name);
    if (name === "path") {
      const parsed = parsePathData(a.d);
      if (parsed.error) stats.skipped += parsed.subpaths.length ? 0 : 1;
      if (parsed.subpaths.length) items.push({ kind: "path", subpaths: normalise(parsed.subpaths), m, style });
    } else if (name === "line") {
      items.push({ kind: "path", subpaths: [{ start: [num("x1"), num("y1")], segs: [["L", num("x2"), num("y2")]], closed: false }], m, style, open: true });
    } else if (name === "polyline" || name === "polygon") {
      const pts = parsePoints(a.points);
      if (pts.length >= 2) items.push({ kind: "path", subpaths: [{ start: pts[0], segs: pts.slice(1).map((p) => ["L", p[0], p[1]]), closed: name === "polygon" }], m, style });
    } else if (name === "rect") {
      const w = num("width"), h = num("height");
      if (!(w > 0 && h > 0)) return;
      let rx = parseLength(a.rx, null), ry = parseLength(a.ry, null);
      if (rx == null) rx = ry ?? 0;
      if (ry == null) ry = rx;
      items.push({ kind: "rect", x: num("x"), y: num("y"), w, h, rx: Math.max(0, rx), ry: Math.max(0, ry), m, style });
    } else if (name === "circle") {
      const r = num("r");
      if (r > 0) items.push({ kind: "ellipse", cx: num("cx"), cy: num("cy"), rx: r, ry: r, m, style });
    } else if (name === "ellipse") {
      const rx = num("rx"), ry = num("ry");
      if (rx > 0 && ry > 0) items.push({ kind: "ellipse", cx: num("cx"), cy: num("cy"), rx, ry, m, style });
    }
  };

  let visits = 0;
  let overflow = false;
  const walk = (node, m, parentStyle, depth) => {
    if (overflow) return;
    if (++visits > MAX_VISITS || items.length > MAX_ELEMENTS * 4) { overflow = true; return; }
    if (depth > 64) return;
    const name = localName(node.name);
    if (SILENT.has(name)) return;
    if (name === "defs" || name === "symbol") return;
    const style = inherit(parentStyle, node);
    if (style.display === "none") return;
    if (node.attrs["clip-path"] || node.attrs.mask || node.attrs.filter) stats.skipped++;
    const t = parseTransform(node.attrs.transform);
    let mm = node.attrs.transform ? multiply(m, t.matrix) : m;
    if (GROUPS.has(name)) {
      for (const c of node.children) walk(c, mm, style, depth + 1);
    } else if (name === "svg") {
      const vb = viewBoxOf(node);
      const x = parseLength(node.attrs.x, 0), y = parseLength(node.attrs.y, 0);
      mm = multiply(multiply(mm, translateMatrix(x, y)), viewBoxMatrix(vb, parseLength(node.attrs.width, null), parseLength(node.attrs.height, null)));
      for (const c of node.children) walk(c, mm, style, depth + 1);
    } else if (name === "use") {
      const href = node.attrs.href ?? node.attrs["xlink:href"] ?? "";
      const id = href.startsWith("#") ? href.slice(1) : null;
      const target = id ? ids.get(id) : null;
      if (!target || using.has(id) || using.size >= 8) { stats.skipped++; return; }
      using.add(id);
      mm = multiply(mm, translateMatrix(parseLength(node.attrs.x, 0), parseLength(node.attrs.y, 0)));
      if (localName(target.name) === "symbol") {
        const sStyle = inherit(style, target);
        const vb = viewBoxOf(target);
        const sm = multiply(mm, viewBoxMatrix(vb, parseLength(node.attrs.width, null), parseLength(node.attrs.height, null)));
        for (const c of target.children) walk(c, sm, sStyle, depth + 1);
      } else {
        walk(target, mm, style, depth + 1);
      }
      using.delete(id);
    } else if (SHAPES.has(name)) {
      if (style.visibility === "hidden" || style.visibility === "collapse") return;
      shape(node, mm, style);
    } else {
      stats.skipped++;
    }
  };

  const rootStyle = inherit(ROOT_STYLE, root);
  const rootM = parseTransform(root.attrs.transform).matrix;
  for (const c of root.children) walk(c, rootM, rootStyle, 1);
  if (overflow) return { error: `This SVG is too detailed to import (over ${MAX_ELEMENTS.toLocaleString("en-US")} shapes)` };
  return { items, skipped: stats.skipped };
}

// ---------- paint ----------

function paintOf(value, current, stats) {
  const p = parseColor(value);
  if (!p || p.none) return null;
  if (p.current) return { color: current, alpha: 1 };
  if (p.url) {
    stats.skipped++;
    const fb = p.fallback;
    if (fb && !fb.none && !fb.url) return fb.current ? { color: current, alpha: 1 } : fb;
    return { color: "#888888", alpha: 1 };
  }
  return p;
}

const unit = (v) => {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
};

function resolveStyle(style, current, stats) {
  const fill = paintOf(style.fill, current, stats);
  const sw = parseLength(style["stroke-width"], 1);
  const stroke = sw > 0 ? paintOf(style.stroke, current, stats) : null;
  const fillA = fill ? fill.alpha * unit(style["fill-opacity"]) : 0;
  const strokeA = stroke ? stroke.alpha * unit(style["stroke-opacity"]) : 0;
  const dash = String(style["stroke-dasharray"] ?? "none").trim().toLowerCase();
  return {
    fill: fill?.color ?? null,
    stroke: stroke?.color ?? null,
    strokeWidth: sw,
    dashed: dash !== "none" && dash !== "" && parseNumberList(dash).some((n) => n > 0),
    opacity: Math.round(Math.max(0, Math.min(1, style.opacity * Math.max(fillA, strokeA))) * 100),
  };
}

// ---------- bounds ----------

function itemSubpaths(it) {
  if (it.kind === "rect") return rectPath(it.x, it.y, it.w, it.h, it.rx, it.ry);
  if (it.kind === "ellipse") return ellipsePath(it.cx, it.cy, it.rx, it.ry);
  return it.subpaths;
}

function boundsOf(items) {
  let ctrl = [Infinity, Infinity, -Infinity, -Infinity];
  const grow = (b, [x, y]) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  const all = items.map((it) => transformSubpaths(itemSubpaths(it), it.m));
  for (const sps of all) for (const sp of sps) { grow(ctrl, sp.start); for (const s of sp.segs) for (let k = 1; k < s.length; k += 2) grow(ctrl, [s[k], s[k + 1]]); }
  if (!Number.isFinite(ctrl[0])) return null;
  const tol = Math.max(1e-6, Math.hypot(ctrl[2] - ctrl[0], ctrl[3] - ctrl[1]) / 4000);
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const sps of all) for (const sp of sps) for (const p of flattenSubpath(sp, tol, Infinity)) grow(b, p);
  return b;
}

// The frame the import is fitted to: the root viewport when the SVG declares one, else the drawn content.
function frameOf(root, items) {
  const vb = viewBoxOf(root);
  const w = parseLength(root.attrs.width, null), h = parseLength(root.attrs.height, null);
  if (vb) {
    let [x, y, fw, fh] = vb;
    if (w > 0 && h > 0) {
      const s = Math.min(w / fw, h / fh);
      const ew = w / s, eh = h / s;
      x -= (ew - fw) / 2; y -= (eh - fh) / 2; fw = ew; fh = eh;
    }
    return { x, y, w: fw, h: fh };
  }
  if (w > 0 && h > 0) return { x: 0, y: 0, w, h };
  const b = boundsOf(items);
  if (!b) return null;
  return { x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1] };
}

// ---------- output ----------

const round = (v) => Math.round(v * 100) / 100;

// Options: size (longer side, default 400) and center [x, y], or box { x, y, width, height, angle } to place it
// exactly; newId, groupId, currentColor (for currentColor and as the default), groupIds (extra outer groups), frameId.
// Returns { elements, skipped, compoundFills, title } or { error }.
export function svgToElements(source, opts = {}) {
  const text = String(source ?? "");
  if (!text.trim()) return { error: "The SVG is empty" };
  if (text.length > MAX_INPUT) return { error: "The SVG is over 2,000,000 characters" };
  const parsed = parseXml(text);
  if (parsed.error) return { error: `Not a readable SVG: ${parsed.error}` };
  const root = parsed.root;
  const collected = collect(root);
  if (collected.error) return { error: collected.error };
  const { items, skipped } = collected;
  const stats = { skipped };
  const current = opts.currentColor || DEFAULT_COLOR;
  const title = root.children.find((c) => localName(c.name) === "title")?.text?.trim() || null;
  if (!items.length) return { error: "The SVG has no shapes Plexus can import" };
  const frame = frameOf(root, items);
  if (!frame) return { error: "The SVG has no shapes Plexus can import" };

  let fit;
  const box = opts.box;
  if (box && box.width > 0 && box.height > 0) {
    const sx = box.width / (frame.w || 1), sy = box.height / (frame.h || 1);
    fit = [frame.w > 0 ? sx : 1, 0, 0, frame.h > 0 ? sy : 1, box.x - frame.x * (frame.w > 0 ? sx : 1), box.y - frame.y * (frame.h > 0 ? sy : 1)];
    if (!(frame.w > 0)) fit[4] = box.x + box.width / 2 - frame.x;
    if (!(frame.h > 0)) fit[5] = box.y + box.height / 2 - frame.y;
  } else {
    const size = Number.isFinite(opts.size) && opts.size > 0 ? opts.size : 400;
    const [cx, cy] = Array.isArray(opts.center) ? opts.center : [0, 0];
    const longer = Math.max(frame.w, frame.h);
    const s = longer > 0 ? size / longer : 1;
    fit = [s, 0, 0, s, cx - (frame.x + frame.w / 2) * s, cy - (frame.y + frame.h / 2) * s];
  }
  if (!fit.every(Number.isFinite)) return { error: "The SVG has no usable size" };

  const groupId = opts.groupId ?? `plxg${Math.random().toString(36).slice(2, 12)}`;
  const groupIds = [groupId, ...(opts.groupIds ?? [])];
  const frameId = opts.frameId ?? null;
  const newId = opts.newId;
  const angle = box && Number.isFinite(box.angle) ? box.angle : 0;
  const pivot = box ? [box.x + box.width / 2, box.y + box.height / 2] : null;
  const elements = [];
  let points = 0;
  let compoundFills = 0;
  const base = (st, scale) => ({
    strokeColor: st.stroke ?? "transparent",
    backgroundColor: st.fill ?? "transparent",
    fillStyle: "solid",
    strokeWidth: st.stroke ? Math.max(0.5, Math.min(20, round(st.strokeWidth * scale))) : 1,
    strokeStyle: st.dashed ? "dashed" : "solid",
    roughness: 0,
    opacity: st.opacity,
    groupIds: [...groupIds],
    frameId,
  });
  const push = (el) => {
    if (angle) {
      const xs = el.points ? el.points.map((p) => p[0]) : [0, el.width];
      const ys = el.points ? el.points.map((p) => p[1]) : [0, el.height];
      const c = [el.x + (Math.min(...xs) + Math.max(...xs)) / 2, el.y + (Math.min(...ys) + Math.max(...ys)) / 2];
      const [nx, ny] = rotatePoint(c, pivot, angle);
      el.x = round(el.x + nx - c[0]);
      el.y = round(el.y + ny - c[1]);
      el.angle = angle;
    }
    const vals = [el.x, el.y, el.width, el.height, ...(el.points ? el.points.flat() : [])];
    if (!vals.every(Number.isFinite)) { stats.skipped++; return false; }
    elements.push(el);
    return true;
  };

  for (const it of items) {
    const st = resolveStyle(it.style, current, stats);
    if (!st.fill && !st.stroke) continue;
    if (st.opacity <= 0) continue;
    const T = multiply(fit, it.m);
    const scale = Math.sqrt(Math.abs(T[0] * T[3] - T[1] * T[2]));
    if (!Number.isFinite(scale) || scale === 0) continue;
    const axis = near(T[1], 0) && near(T[2], 0);
    if (axis && it.kind === "rect") {
      const [x0, y0] = applyMatrix(T, [it.x, it.y]);
      const [x1, y1] = applyMatrix(T, [it.x + it.w, it.y + it.h]);
      const r = Math.min(it.rx * Math.abs(T[0]), it.ry * Math.abs(T[3]));
      push(newElement("rectangle", {
        ...base(st, scale), x: round(Math.min(x0, x1)), y: round(Math.min(y0, y1)), width: round(Math.abs(x1 - x0)), height: round(Math.abs(y1 - y0)),
        roundness: r > 0 ? { type: 3, value: round(r) } : null,
      }, { newId }));
      points += 4;
      continue;
    }
    if (axis && it.kind === "ellipse") {
      const [x0, y0] = applyMatrix(T, [it.cx - it.rx, it.cy - it.ry]);
      const [x1, y1] = applyMatrix(T, [it.cx + it.rx, it.cy + it.ry]);
      push(newElement("ellipse", {
        ...base(st, scale), x: round(Math.min(x0, x1)), y: round(Math.min(y0, y1)), width: round(Math.abs(x1 - x0)), height: round(Math.abs(y1 - y0)),
      }, { newId }));
      points += 4;
      continue;
    }
    const sps = transformSubpaths(itemSubpaths(it), T);
    if (st.fill && sps.length > 1) compoundFills++;
    for (const sp of sps) {
      const fillHere = !!st.fill && !it.open && (sp.closed || !st.stroke);
      if (!st.stroke && !fillHere) continue;
      const pts = flattenSubpath(fillHere && !sp.closed ? { ...sp, closed: true } : sp);
      if (pts.length < 2) continue;
      const [ox, oy] = pts[0];
      if (pts.every(([x, y]) => x === ox && y === oy)) continue;
      const rel = pts.map(([x, y]) => [round(x - ox), round(y - oy)]);
      rel[0] = [0, 0];
      if (fillHere) rel[rel.length - 1] = [0, 0];
      push(newElement("line", { ...base({ ...st, fill: fillHere ? st.fill : null }, scale), x: round(ox), y: round(oy), points: rel, roundness: null }, { newId }));
      points += rel.length;
      if (elements.length > MAX_ELEMENTS) return { error: `This SVG is too detailed to import (over ${MAX_ELEMENTS.toLocaleString("en-US")} shapes)` };
      if (points > MAX_POINTS) return { error: `This SVG is too detailed to import (over ${MAX_POINTS.toLocaleString("en-US")} points)` };
    }
    if (elements.length > MAX_ELEMENTS) return { error: `This SVG is too detailed to import (over ${MAX_ELEMENTS.toLocaleString("en-US")} shapes)` };
  }
  if (!elements.length) return { error: "The SVG has no visible shapes" };
  return { elements, skipped: stats.skipped, compoundFills, title, groupId };
}

// SVG text from a data: URL (base64 or percent-encoded). Null when it is not an SVG data URL.
export function svgFromDataURL(url) {
  const s = String(url ?? "");
  const m = /^data:([^,]*?),(.*)$/s.exec(s);
  if (!m) return null;
  const meta = m[1].toLowerCase();
  if (!meta.startsWith("image/svg+xml")) return null;
  try {
    if (/;base64$/.test(meta)) {
      const bin = atob(m[2].replace(/\s+/g, ""));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder("utf-8").decode(bytes);
    }
    return decodeURIComponent(m[2]);
  } catch {
    return null;
  }
}

// data:image/svg+xml;base64 URL for SVG text (UTF-8).
export function svgToDataURL(svg) {
  const bytes = new TextEncoder().encode(String(svg));
  let bin = "";
  for (let k = 0; k < bytes.length; k += 0x8000) bin += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}
