import { commonBounds, liveElements } from "./scene.js";
import { absPoints } from "./elements.js";

// Real-geometry SVG thumbnail renderer for Excalidraw shapes. Pure, no DOM, no rough.js, no Excalidraw export.
// Covers rectangles (including rounded), ellipses, diamonds, lines & arrows (with curves and arrowheads),
// freedraw strokes, and text (with font size, alignment, and multiline tspans).
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const num = (n, d = 0) => (finite(Number(n)) ? Number(n) : d);
const f1 = (n) => String(Math.round(n * 10) / 10);

const FONT_FAMILIES = Object.freeze({
  1: "Virgil, 'Segoe Print', cursive, sans-serif",
  2: "Helvetica, Arial, sans-serif",
  3: "Cascadia, 'SFMono-Regular', Menlo, monospace",
  4: "system-ui, sans-serif",
  5: "Excalifont, 'Segoe Print', cursive, sans-serif",
  6: "Nunito, system-ui, sans-serif",
  7: "'Lilita One', system-ui, sans-serif",
  8: "'Comic Shanns', cursive, sans-serif",
});

function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function attrsToString(attrs) {
  let out = "";
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === "") continue;
    out += ` ${k}="${escapeXml(v)}"`;
  }
  return out;
}

function strokeDash(style, sw) {
  if (style === "dashed") return `${f1(Math.max(4, sw * 3))} ${f1(Math.max(3, sw * 2))}`;
  if (style === "dotted") return `${f1(Math.max(1.5, sw))} ${f1(Math.max(3, sw * 2.5))}`;
  return null;
}

function fillValue(el) {
  const bg = el.backgroundColor;
  return typeof bg === "string" && bg && bg !== "transparent" ? bg : "none";
}

function strokeValue(el) {
  const sc = el.strokeColor;
  return typeof sc === "string" && sc && sc !== "transparent" ? sc : "none";
}

function opacityAttr(el) {
  const op = num(el.opacity, 100);
  return op < 100 ? f1(Math.max(0, op) / 100) : null;
}

function rotateAttr(el, cx, cy) {
  const angle = num(el.angle, 0);
  if (!angle) return null;
  return `rotate(${f1((angle * 180) / Math.PI)} ${f1(cx)} ${f1(cy)})`;
}

// Excalidraw corner radius for rounded rectangles: adaptive (type 3) vs proportional (type 1/2).
function cornerRadius(el) {
  if (!el.roundness) return 0;
  const minDim = Math.min(Math.abs(num(el.width)), Math.abs(num(el.height)));
  if (minDim <= 0) return 0;
  const val = finite(el.roundness.value) ? el.roundness.value : null;
  if (el.roundness.type === 3) {
    const adaptive = val ?? 32;
    return Math.min(minDim * 0.25, adaptive);
  }
  return minDim * (val ?? 0.25);
}

// Smooth Catmull-Rom -> cubic Bezier path for curved lines/arrows (matches scene.js curveToBezier).
function curvedPath(pts) {
  const len = pts.length;
  if (len === 2) return `M${f1(pts[0][0])} ${f1(pts[0][1])} L${f1(pts[1][0])} ${f1(pts[1][1])}`;
  if (len === 3) {
    const [p0, p1, p2] = pts;
    return `M${f1(p0[0])} ${f1(p0[1])} Q${f1(p1[0])} ${f1(p1[1])} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  const padded = [pts[0], pts[0], ...pts.slice(1), pts[len - 1]];
  let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
  for (let i = 1; i + 2 < padded.length; i += 1) {
    const p = padded[i];
    const pNext = padded[i + 1];
    const c1x = p[0] + (pNext[0] - padded[i - 1][0]) / 6;
    const c1y = p[1] + (pNext[1] - padded[i - 1][1]) / 6;
    const c2x = pNext[0] + (p[0] - padded[i + 2][0]) / 6;
    const c2y = pNext[1] + (p[1] - padded[i + 2][1]) / 6;
    d += ` C${f1(c1x)} ${f1(c1y)} ${f1(c2x)} ${f1(c2y)} ${f1(pNext[0])} ${f1(pNext[1])}`;
  }
  return d;
}

function polylinePath(pts, closed = false) {
  let d = "";
  for (let i = 0; i < pts.length; i += 1) {
    d += `${i ? " L" : "M"}${f1(pts[i][0])} ${f1(pts[i][1])}`;
  }
  return closed ? `${d} Z` : d;
}

// Arrowhead SVG element(s) at `tip`, pointing along direction from `from` -> `tip`.
function renderArrowhead(type, from, tip, { stroke, strokeWidth, opacity, transform }) {
  if (!type) return "";
  const dx = tip[0] - from[0];
  const dy = tip[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return "";
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const size = Math.max(8, Math.min(24, strokeWidth * 5 + 6));
  const common = { stroke, "stroke-width": f1(strokeWidth), "stroke-linecap": "round", "stroke-linejoin": "round", opacity, transform };

  if (type === "bar") {
    const half = size * 0.5;
    const x1 = tip[0] + px * half;
    const y1 = tip[1] + py * half;
    const x2 = tip[0] - px * half;
    const y2 = tip[1] - py * half;
    return `<line${attrsToString({ x1: f1(x1), y1: f1(y1), x2: f1(x2), y2: f1(y2), ...common })} />`;
  }
  if (type === "dot" || type === "circle" || type === "circle_outline") {
    const r = size * 0.35;
    const fill = type === "circle_outline" ? "#ffffff" : stroke;
    return `<circle${attrsToString({ cx: f1(tip[0] - ux * r), cy: f1(tip[1] - uy * r), r: f1(r), fill, ...common })} />`;
  }
  if (type === "diamond" || type === "diamond_outline") {
    const half = size * 0.45;
    const midX = tip[0] - ux * size * 0.55;
    const midY = tip[1] - uy * size * 0.55;
    const backX = tip[0] - ux * size * 1.1;
    const backY = tip[1] - uy * size * 1.1;
    const pts = [
      `${f1(tip[0])},${f1(tip[1])}`,
      `${f1(midX + px * half)},${f1(midY + py * half)}`,
      `${f1(backX)},${f1(backY)}`,
      `${f1(midX - px * half)},${f1(midY - py * half)}`,
    ].join(" ");
    return `<polygon${attrsToString({ points: pts, fill: type === "diamond_outline" ? "#ffffff" : stroke, ...common })} />`;
  }
  if (type === "triangle" || type === "triangle_outline") {
    const spread = size * 0.48;
    const bx = tip[0] - ux * size;
    const by = tip[1] - uy * size;
    const pts = `${f1(tip[0])},${f1(tip[1])} ${f1(bx + px * spread)},${f1(by + py * spread)} ${f1(bx - px * spread)},${f1(by - py * spread)}`;
    return `<polygon${attrsToString({ points: pts, fill: type === "triangle_outline" ? "#ffffff" : stroke, ...common })} />`;
  }
  // Default open "arrow" (and crowfoot variants approximated cleanly as a V)
  const spread = size * 0.45;
  const bx = tip[0] - ux * size;
  const by = tip[1] - uy * size;
  const d = `M${f1(bx + px * spread)} ${f1(by + py * spread)} L${f1(tip[0])} ${f1(tip[1])} L${f1(bx - px * spread)} ${f1(by - py * spread)}`;
  return `<path${attrsToString({ d, fill: "none", ...common })} />`;
}

function renderElement(el) {
  const x = num(el.x);
  const y = num(el.y);
  const w = num(el.width);
  const h = num(el.height);
  const stroke = strokeValue(el);
  const fill = fillValue(el);
  const sw = Math.max(0.5, num(el.strokeWidth, 2));
  const dash = strokeDash(el.strokeStyle, sw);
  const opacity = opacityAttr(el);

  if (el.type === "rectangle" || el.type === "frame" || el.type === "magicframe" || el.type === "image") {
    const rx = cornerRadius(el);
    const transform = rotateAttr(el, x + w / 2, y + h / 2);
    return `<rect${attrsToString({
      x: f1(x), y: f1(y), width: f1(Math.max(w, 0.5)), height: f1(Math.max(h, 0.5)),
      ...(rx > 0 ? { rx: f1(rx), ry: f1(rx) } : {}),
      fill, stroke, "stroke-width": f1(sw),
      "stroke-dasharray": el.type === "image" ? "4 3" : dash,
      opacity, transform,
    })} />`;
  }

  if (el.type === "ellipse") {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const transform = rotateAttr(el, cx, cy);
    return `<ellipse${attrsToString({
      cx: f1(cx), cy: f1(cy), rx: f1(Math.max(Math.abs(w) / 2, 0.5)), ry: f1(Math.max(Math.abs(h) / 2, 0.5)),
      fill, stroke, "stroke-width": f1(sw), "stroke-dasharray": dash, opacity, transform,
    })} />`;
  }

  if (el.type === "diamond") {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const transform = rotateAttr(el, cx, cy);
    const points = `${f1(cx)},${f1(y)} ${f1(x + w)},${f1(cy)} ${f1(cx)},${f1(y + h)} ${f1(x)},${f1(cy)}`;
    return `<polygon${attrsToString({
      points, fill, stroke, "stroke-width": f1(sw), "stroke-linejoin": "round", "stroke-dasharray": dash, opacity, transform,
    })} />`;
  }

  if (el.type === "line" || el.type === "arrow") {
    const pts = absPoints(el);
    if (pts.length < 2) return "";
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const pcx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const pcy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const transform = rotateAttr(el, pcx, pcy);
    const first = pts[0];
    const last = pts[pts.length - 1];
    const closed = el.type === "line" && pts.length >= 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1;
    const curved = el.roundness != null && el.elbowed !== true && pts.length >= 3 && !closed;
    const d = curved ? curvedPath(pts) : polylinePath(pts, closed);
    const pathFill = closed ? fill : "none";
    const parts = [
      `<path${attrsToString({
        d, fill: pathFill, stroke, "stroke-width": f1(sw), "stroke-linecap": "round", "stroke-linejoin": "round",
        "stroke-dasharray": dash, opacity, transform,
      })} />`,
    ];
    if (el.type === "arrow") {
      if (el.startArrowhead) {
        parts.push(renderArrowhead(el.startArrowhead, pts[1], pts[0], { stroke, strokeWidth: sw, opacity, transform }));
      }
      if (el.endArrowhead) {
        parts.push(renderArrowhead(el.endArrowhead, pts[pts.length - 2], pts[pts.length - 1], { stroke, strokeWidth: sw, opacity, transform }));
      }
    }
    return parts.join("");
  }

  if (el.type === "freedraw") {
    let pts = absPoints(el);
    if (pts.length < 2) {
      if (pts.length === 1) {
        return `<circle${attrsToString({ cx: f1(pts[0][0]), cy: f1(pts[0][1]), r: f1(sw / 2), fill: stroke, opacity })} />`;
      }
      return "";
    }
    if (pts.length > 160) {
      const step = Math.ceil(pts.length / 160);
      pts = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
    }
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const transform = rotateAttr(el, (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2);
    const d = polylinePath(pts, false);
    return `<path${attrsToString({
      d, fill: "none", stroke, "stroke-width": f1(sw), "stroke-linecap": "round", "stroke-linejoin": "round", opacity, transform,
    })} />`;
  }

  if (el.type === "text") {
    const raw = String(el.text ?? "");
    if (!raw.trim()) return "";
    const fontSize = Math.max(6, num(el.fontSize, 20));
    const lineHeight = num(el.lineHeight, 1.25);
    const lines = raw.split("\n");
    const align = el.textAlign === "center" ? "middle" : el.textAlign === "right" ? "end" : "start";
    const tx = el.textAlign === "center" ? x + w / 2 : el.textAlign === "right" ? x + w : x;
    const totalH = lines.length * fontSize * lineHeight;
    const startY = el.verticalAlign === "middle"
      ? y + (h - totalH) / 2 + fontSize * 0.85
      : el.verticalAlign === "bottom"
        ? y + h - totalH + fontSize * 0.85
        : y + fontSize * 0.85;
    const transform = rotateAttr(el, x + w / 2, y + h / 2);
    const family = FONT_FAMILIES[el.fontFamily] ?? FONT_FAMILIES[5];
    const color = stroke !== "none" ? stroke : "#1e1e1e";
    if (lines.length === 1) {
      return `<text${attrsToString({
        x: f1(tx), y: f1(startY), fill: color, "font-size": f1(fontSize), "font-family": family,
        "text-anchor": align, opacity, transform,
      })}>${escapeXml(lines[0])}</text>`;
    }
    const tspans = lines.map((line, i) => `<tspan x="${f1(tx)}" y="${f1(startY + i * fontSize * lineHeight)}">${escapeXml(line)}</tspan>`).join("");
    return `<text${attrsToString({
      x: f1(tx), y: f1(startY), fill: color, "font-size": f1(fontSize), "font-family": family,
      "text-anchor": align, opacity, transform,
    })}>${tspans}</text>`;
  }

  return "";
}

// Renders live Excalidraw elements as a standalone SVG fitted to its content bounds with padding.
// Returns { svg, viewBox, width, height, empty }.
export function shapeSvg(elements, { width = 96, height = 64, pad = 6, limit = 400 } = {}) {
  const live = liveElements(Array.isArray(elements) ? elements : []);
  const picked = live.slice(0, Math.max(0, limit));
  const bounds = commonBounds(picked);
  if (!bounds) return { svg: "", viewBox: `0 0 ${width} ${height}`, width, height, empty: true };

  let maxStroke = 2;
  for (const el of picked) {
    const sw = num(el.strokeWidth, 2);
    if (sw > maxStroke) maxStroke = sw;
  }
  const bw = Math.max(bounds[2] - bounds[0], 1);
  const bh = Math.max(bounds[3] - bounds[1], 1);
  const margin = Math.max(maxStroke, Math.min(bw, bh) * 0.08, pad * (Math.max(bw / width, bh / height) || 1));
  const vx = bounds[0] - margin;
  const vy = bounds[1] - margin;
  const vw = bw + margin * 2;
  const vh = bh + margin * 2;
  const viewBox = `${f1(vx)} ${f1(vy)} ${f1(vw)} ${f1(vh)}`;

  const body = picked.map(renderElement).filter(Boolean).join("");
  if (!body) return { svg: "", viewBox, width, height, empty: true };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
  return { svg, viewBox, width, height, empty: false };
}

// Convenience helper returning the SVG string or null when empty.
export function renderShapeSvg(elements, opts = {}) {
  const out = shapeSvg(elements, opts);
  return out.empty ? null : out.svg;
}
