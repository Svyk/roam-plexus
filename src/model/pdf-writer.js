// A small PDF 1.4 writer with no dependencies (API-56). Pure: no DOM, no Roam.
// getPagePDFDimensions gives page sizes in PDF points (1/72 inch). createPDF lays out pages from SVG text (drawn as
// vector paths and Helvetica text) or from raster pictures (JPEG as DCTDecode, non-alpha 8-bit PNG through Flate with
// PNG predictors, or raw RGB bytes) and returns the file as a Uint8Array with an exact xref table.
import { parseColor } from "./color-tools.js";

const MM = 72 / 25.4;
// Width x height in points, portrait. Ledger is the landscape twin of Tabloid; HD (16:9) and screen are slide sizes.
export const PAGE_SIZES = Object.freeze({
  A3: [297 * MM, 420 * MM],
  A4: [210 * MM, 297 * MM],
  A5: [148 * MM, 210 * MM],
  A6: [105 * MM, 148 * MM],
  LETTER: [612, 792],
  LEGAL: [612, 1008],
  TABLOID: [792, 1224],
  LEDGER: [1224, 792],
  HD: [540, 960],
  "16:9": [540, 960],
  SCREEN: [675, 1080],
});
export const PAGE_SIZE_NAMES = Object.freeze(["A3", "A4", "A5", "A6", "Letter", "Legal", "Tabloid", "Ledger", "HD", "16:9", "screen", "auto"]);
const UNIT = { pt: 1, mm: MM, cm: MM * 10, in: 72, px: 0.75 };
const ALIGNMENTS = new Set(["center", "top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"]);
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const r3 = (n) => {
  const v = Math.round(n * 1000) / 1000;
  return Object.is(v, -0) ? "0" : String(v);
};

// { width, height, contentWidth, contentHeight, margin, orientation } in points. pageSize is a name (case ignored)
// or { width, height, unit? } (unit pt by default; mm, cm, in or px). orientation "landscape" or "portrait" turns a
// named size; a custom size keeps its own proportions unless orientation is given. The margin is cut down so the
// content area stays at least 1 point.
export function getPagePDFDimensions(pageSize = "A4", orientation = "landscape", margin = 20) {
  let w;
  let h;
  let custom = false;
  if (pageSize && typeof pageSize === "object") {
    const unit = UNIT[String(pageSize.unit ?? "pt").toLowerCase()];
    if (!unit) throw new Error("unit must be pt, mm, cm, in or px");
    if (!(isNum(pageSize.width) && pageSize.width > 0 && isNum(pageSize.height) && pageSize.height > 0)) throw new Error("A custom page size needs a positive width and height");
    w = pageSize.width * unit;
    h = pageSize.height * unit;
    custom = true;
  } else {
    const key = String(pageSize ?? "A4").trim().toUpperCase();
    const found = PAGE_SIZES[key];
    if (!found) throw new Error(`Unknown page size ${pageSize}; use ${PAGE_SIZE_NAMES.filter((n) => n !== "auto").join(", ")} or { width, height }`);
    [w, h] = found;
  }
  if (w > 14400 || h > 14400) throw new Error("A PDF page can be at most 14400 points on a side");
  const want = orientation === undefined || orientation === null ? (custom ? null : "landscape") : String(orientation).toLowerCase();
  if (want !== null && want !== "landscape" && want !== "portrait") throw new Error("orientation must be landscape or portrait");
  if (want === "landscape" && h > w) [w, h] = [h, w];
  if (want === "portrait" && w > h) [w, h] = [h, w];
  const m0 = isNum(margin) && margin > 0 ? margin : 0;
  const m = Math.min(m0, Math.max(0, (Math.min(w, h) - 1) / 2));
  const round = (n) => Math.round(n * 100) / 100;
  return { width: round(w), height: round(h), contentWidth: round(w - 2 * m), contentHeight: round(h - 2 * m), margin: round(m), orientation: w >= h ? "landscape" : "portrait" };
}

// ---- bytes ----

const latin1 = (text) => {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
};

function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));
export function base64ToBytes(text) {
  const clean = String(text ?? "").replace(/[^A-Za-z0-9+/]/g, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const c of clean) {
    value = (value << 6) | B64_INDEX.get(c);
    bits += 6;
    if (bits >= 8) { bits -= 8; out[at++] = (value >> bits) & 0xff; }
  }
  return out.subarray(0, at);
}

// { width, height, components } of a baseline or progressive JPEG, or null.
export function jpegInfo(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) { i += 1; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xff) { i += marker === 0xff ? 1 : 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      const components = bytes[i + 9];
      return width > 0 && height > 0 ? { width, height, components } : null;
    }
    i += 2 + len;
  }
  return null;
}

// PNG chunks read without inflating: { width, height, colorType, bitDepth, interlace, palette, idat }, or null.
export function pngInfo(bytes) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!(bytes instanceof Uint8Array) || bytes.length < 33 || sig.some((b, i) => bytes[i] !== b)) return null;
  const u32 = (i) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  let i = 8;
  let head = null;
  let palette = null;
  const idat = [];
  while (i + 8 <= bytes.length) {
    const len = u32(i);
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const data = bytes.subarray(i + 8, i + 8 + len);
    if (type === "IHDR") head = { width: u32(i + 8), height: u32(i + 12), bitDepth: data[8], colorType: data[9], interlace: data[12] };
    else if (type === "PLTE") palette = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    i += 12 + len;
  }
  if (!head || !idat.length) return null;
  return { ...head, palette, idat: concat(idat) };
}

// ---- SVG text to a tree (no DOM) ----

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescapeXml = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === "#") {
    const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : m;
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});

// A plain element tree: { name, attrs, children, text }. Comments, CDATA, doctype and processing instructions are skipped.
export function parseSvgTree(svg) {
  const root = { name: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<\/([A-Za-z_][\w:.-]*)\s*>|<([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(String(svg ?? ""))) !== null) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) { top.text += m[1]; continue; }
    if (m[2] !== undefined) {
      const name = m[2].toLowerCase();
      for (let k = stack.length - 1; k > 0; k -= 1) if (stack[k].name === name) { stack.length = k; break; }
      continue;
    }
    if (m[3] !== undefined) {
      const attrs = {};
      let a;
      attrRe.lastIndex = 0;
      while ((a = attrRe.exec(m[4] || "")) !== null) attrs[a[1].toLowerCase()] = unescapeXml(a[2] ?? a[3] ?? a[4] ?? "");
      const node = { name: m[3].toLowerCase(), attrs, children: [], text: "" };
      top.children.push(node);
      if (!m[5]) stack.push(node);
      continue;
    }
    if (m[6] !== undefined && stack.length > 1) {
      top.text += unescapeXml(m[6]);
      top.children.push({ name: "#text", attrs: {}, children: [], text: unescapeXml(m[6]) });
    }
  }
  return root;
}

const findFirst = (node, name) => {
  if (node.name === name) return node;
  for (const c of node.children) { const f = findFirst(c, name); if (f) return f; }
  return null;
};

const numAttr = (v, fallback = 0) => {
  const n = parseFloat(String(v ?? ""));
  return Number.isFinite(n) ? n : fallback;
};

// { x, y, width, height } of an SVG's drawing area: its viewBox, else its width and height, else null.
export function svgViewBox(svg) {
  const tree = typeof svg === "string" ? parseSvgTree(svg) : svg;
  const el = findFirst(tree, "svg");
  if (!el) return null;
  const vb = String(el.attrs.viewbox ?? "").trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0) return { x: vb[0], y: vb[1], width: vb[2], height: vb[3] };
  const w = numAttr(el.attrs.width, NaN);
  const h = numAttr(el.attrs.height, NaN);
  return w > 0 && h > 0 ? { x: 0, y: 0, width: w, height: h } : null;
}

// ---- geometry ----

const IDENTITY = [1, 0, 0, 1, 0, 0];
const mul = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

export function parseTransform(text) {
  let out = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/gi;
  let m;
  while ((m = re.exec(String(text ?? ""))) !== null) {
    const n = m[2].trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (!n.every(Number.isFinite)) continue;
    const kind = m[1].toLowerCase();
    let t = IDENTITY;
    if (kind === "matrix" && n.length === 6) t = n;
    else if (kind === "translate") t = [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0];
    else if (kind === "scale") t = [n[0] ?? 1, 0, 0, n[1] ?? n[0] ?? 1, 0, 0];
    else if (kind === "rotate") {
      const a = ((n[0] ?? 0) * Math.PI) / 180;
      const r = [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
      t = n.length >= 3 ? mul(mul([1, 0, 0, 1, n[1], n[2]], r), [1, 0, 0, 1, -n[1], -n[2]]) : r;
    } else if (kind === "skewx") t = [1, 0, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
    else if (kind === "skewy") t = [1, Math.tan(((n[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
    out = mul(out, t);
  }
  return out;
}

// An SVG path as absolute segments: [["M", x, y], ["L", x, y], ["C", x1, y1, x2, y2, x, y], ["Z"]].
export function parsePathData(d) {
  const tokens = String(d ?? "").match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || [];
  const out = [];
  let i = 0;
  let cmd = null;
  let cx = 0; let cy = 0; let sx = 0; let sy = 0;
  let lastC = null; let lastQ = null;
  const num = () => Number(tokens[i++]);
  const more = () => i < tokens.length && !/^[A-Za-z]$/.test(tokens[i]);
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (cmd === null) break;
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === "Z") {
      out.push(["Z"]);
      cx = sx; cy = sy; lastC = null; lastQ = null;
      cmd = null;
      continue;
    }
    if (!more()) { cmd = null; continue; }
    if (C === "M") {
      let x = num(); let y = num();
      if (rel) { x += cx; y += cy; }
      out.push(["M", x, y]);
      cx = sx = x; cy = sy = y;
      cmd = rel ? "l" : "L";
      lastC = lastQ = null;
    } else if (C === "L") {
      let x = num(); let y = num();
      if (rel) { x += cx; y += cy; }
      out.push(["L", x, y]); cx = x; cy = y; lastC = lastQ = null;
    } else if (C === "H") {
      let x = num(); if (rel) x += cx;
      out.push(["L", x, cy]); cx = x; lastC = lastQ = null;
    } else if (C === "V") {
      let y = num(); if (rel) y += cy;
      out.push(["L", cx, y]); cy = y; lastC = lastQ = null;
    } else if (C === "C" || C === "S") {
      let x1; let y1;
      if (C === "C") { x1 = num(); y1 = num(); if (rel) { x1 += cx; y1 += cy; } }
      else { x1 = lastC ? 2 * cx - lastC[0] : cx; y1 = lastC ? 2 * cy - lastC[1] : cy; }
      let x2 = num(); let y2 = num(); let x = num(); let y = num();
      if (rel) { x2 += cx; y2 += cy; x += cx; y += cy; }
      out.push(["C", x1, y1, x2, y2, x, y]);
      lastC = [x2, y2]; lastQ = null; cx = x; cy = y;
    } else if (C === "Q" || C === "T") {
      let qx; let qy;
      if (C === "Q") { qx = num(); qy = num(); if (rel) { qx += cx; qy += cy; } }
      else { qx = lastQ ? 2 * cx - lastQ[0] : cx; qy = lastQ ? 2 * cy - lastQ[1] : cy; }
      let x = num(); let y = num();
      if (rel) { x += cx; y += cy; }
      out.push(["C", cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y]);
      lastQ = [qx, qy]; lastC = null; cx = x; cy = y;
    } else if (C === "A") {
      const rx = num(); const ry = num(); const rot = num(); const large = num(); const sweep = num();
      let x = num(); let y = num();
      if (rel) { x += cx; y += cy; }
      for (const seg of arcToCubics(cx, cy, rx, ry, rot, large, sweep, x, y)) out.push(seg);
      cx = x; cy = y; lastC = lastQ = null;
    } else {
      i += 1;
    }
    if (out.length && out[out.length - 1].some((v, k) => k > 0 && !Number.isFinite(v))) out.pop();
  }
  return out;
}

// An elliptical arc as cubic segments (SVG implementation notes, section F.6).
function arcToCubics(x1, y1, rxIn, ryIn, angleDeg, largeArc, sweep, x2, y2) {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (!rx || !ry) return [["L", x2, y2]];
  if (x1 === x2 && y1 === y2) return [];
  const phi = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
  const sign = largeArc !== sweep ? 1 : -1;
  const numr = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = sign * Math.sqrt(Math.max(0, numr / den));
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  else if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
  const step = dt / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const point = (t) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const deriv = (t) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  const out = [];
  for (let s = 0; s < n; s += 1) {
    const a = t1 + s * step;
    const b = a + step;
    const p0 = point(a); const p3 = point(b); const d0 = deriv(a); const d3 = deriv(b);
    out.push(["C", p0[0] + k * d0[0], p0[1] + k * d0[1], p3[0] - k * d3[0], p3[1] - k * d3[1], p3[0], p3[1]]);
  }
  return out;
}

function shapeSegments(node) {
  const a = node.attrs;
  const n = (k, d = 0) => numAttr(a[k], d);
  switch (node.name) {
    case "path": return parsePathData(a.d);
    case "rect": {
      const x = n("x"); const y = n("y"); const w = n("width"); const h = n("height");
      if (!(w > 0 && h > 0)) return [];
      let rx = a.rx !== undefined ? n("rx") : a.ry !== undefined ? n("ry") : 0;
      let ry = a.ry !== undefined ? n("ry") : rx;
      rx = Math.min(Math.max(0, rx), w / 2); ry = Math.min(Math.max(0, ry), h / 2);
      if (!rx || !ry) return [["M", x, y], ["L", x + w, y], ["L", x + w, y + h], ["L", x, y + h], ["Z"]];
      return parsePathData(`M${x + rx},${y} H${x + w - rx} A${rx},${ry} 0 0 1 ${x + w},${y + ry} V${y + h - ry} A${rx},${ry} 0 0 1 ${x + w - rx},${y + h} H${x + rx} A${rx},${ry} 0 0 1 ${x},${y + h - ry} V${y + ry} A${rx},${ry} 0 0 1 ${x + rx},${y} Z`);
    }
    case "circle":
    case "ellipse": {
      const cx = n("cx"); const cy = n("cy");
      const rx = node.name === "circle" ? n("r") : n("rx");
      const ry = node.name === "circle" ? n("r") : n("ry");
      if (!(rx > 0 && ry > 0)) return [];
      return parsePathData(`M${cx + rx},${cy} A${rx},${ry} 0 0 1 ${cx},${cy + ry} A${rx},${ry} 0 0 1 ${cx - rx},${cy} A${rx},${ry} 0 0 1 ${cx},${cy - ry} A${rx},${ry} 0 0 1 ${cx + rx},${cy} Z`);
    }
    case "line": return [["M", n("x1"), n("y1")], ["L", n("x2"), n("y2")]];
    case "polyline":
    case "polygon": {
      const pts = String(a.points ?? "").trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
      if (pts.length < 4) return [];
      const out = [["M", pts[0], pts[1]]];
      for (let i = 2; i + 1 < pts.length; i += 2) out.push(["L", pts[i], pts[i + 1]]);
      if (node.name === "polygon") out.push(["Z"]);
      return out;
    }
    default: return [];
  }
}

// ---- SVG to PDF content ----

const INHERITED = ["fill", "stroke", "stroke-width", "fill-opacity", "stroke-opacity", "fill-rule", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "font-size", "font-family", "font-weight", "text-anchor", "visibility", "display"];
const SKIP = new Set(["defs", "style", "script", "clippath", "mask", "symbol", "metadata", "title", "desc", "lineargradient", "radialgradient", "pattern", "marker", "filter", "foreignobject"]);
const CAPS = { butt: 0, round: 1, square: 2 };
const JOINS = { miter: 0, round: 1, bevel: 2 };

function styleOf(node, parent) {
  const st = { ...parent, opacity: 1 };
  const own = { ...node.attrs };
  for (const part of String(node.attrs.style ?? "").split(";")) {
    const i = part.indexOf(":");
    if (i > 0) own[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
  }
  for (const k of INHERITED) if (own[k] !== undefined && own[k] !== "inherit") st[k] = own[k];
  if (own.opacity !== undefined) st.opacity = Math.max(0, Math.min(1, numAttr(own.opacity, 1)));
  return st;
}

const pdfText = (s) => String(s).replace(/[^\x20-\x7e\xa0-\xff]/g, "?").replace(/[\\()]/g, (c) => `\\${c}`);
const colorOps = (value, upper) => {
  if (value === undefined || value === null) return null;
  const v = String(value).trim();
  if (!v || v === "none" || v.startsWith("url(")) return null;
  const c = parseColor(v === "currentColor" ? "#000000" : v);
  if (!c || c.a === 0) return null;
  return { ops: `${r3(c.r / 255)} ${r3(c.g / 255)} ${r3(c.b / 255)} ${upper ? "RG" : "rg"}`, alpha: c.a };
};

function contentFromSvg(tree, ctx) {
  const ops = [];
  const walk = (node, inherited, depth) => {
    if (depth > 64) return;
    if (node.name === "#text" || SKIP.has(node.name)) return;
    const st = styleOf(node, inherited);
    if (st.display === "none" || st.visibility === "hidden") return;
    const tf = node.attrs.transform ? parseTransform(node.attrs.transform) : null;
    const alpha = st.opacity * (inherited.__alpha ?? 1);
    const nextInherited = { ...st, __alpha: alpha };
    const push = (body) => {
      if (!body.length) return;
      ops.push("q");
      if (tf) ops.push(`${tf.map(r3).join(" ")} cm`);
      ops.push(...body);
      ops.push("Q");
    };
    if (node.name === "g" || node.name === "svg" || node.name === "a" || node.name === "#root") {
      const inner = [];
      const saved = ops.length;
      for (const c of node.children) walk(c, nextInherited, depth + 1);
      const added = ops.splice(saved);
      inner.push(...added);
      if (node.name !== "#root" && node.name !== "svg" && tf) push(inner);
      else ops.push(...inner);
      return;
    }
    if (node.name === "use") {
      if (ops.length > 50000) return;
      const ref = String(node.attrs.href ?? node.attrs["xlink:href"] ?? "").replace(/^#/, "");
      const target = ref ? ctx.ids.get(ref) : null;
      if (!target) return;
      const visiting = ctx.visiting ?? (ctx.visiting = new Set());
      if (visiting.has(ref)) return;
      visiting.add(ref);
      const x = numAttr(node.attrs.x); const y = numAttr(node.attrs.y);
      const body = [];
      const saved = ops.length;
      try {
        if (target.name === "symbol") {
          const vb = String(target.attrs.viewbox ?? "").trim().split(/[\s,]+/).map(Number);
          const w = numAttr(node.attrs.width, NaN); const h = numAttr(node.attrs.height, NaN);
          ops.push("q", `1 0 0 1 ${r3(x)} ${r3(y)} cm`);
          if (vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0 && w > 0 && h > 0) ops.push(`${r3(w / vb[2])} 0 0 ${r3(h / vb[3])} ${r3(-vb[0] * (w / vb[2]))} ${r3(-vb[1] * (h / vb[3]))} cm`);
          const hasVb = vb.length === 4 && vb.every(Number.isFinite);
          const prevBox = ctx.box;
          ctx.box = hasVb ? { width: vb[2], height: vb[3] } : w > 0 && h > 0 ? { width: w, height: h } : prevBox;
          for (const c of target.children) walk(c, nextInherited, depth + 1);
          ctx.box = prevBox;
          ops.push("Q");
        } else {
          ops.push("q", `1 0 0 1 ${r3(x)} ${r3(y)} cm`);
          walk(target, nextInherited, depth + 1);
          ops.push("Q");
        }
      } finally {
        visiting.delete(ref);
      }
      body.push(...ops.splice(saved));
      push(body);
      return;
    }
    if (node.name === "image") {
      const href = String(node.attrs.href ?? node.attrs["xlink:href"] ?? "");
      const size = (v, whole) => (/%\s*$/.test(String(v ?? "")) ? (whole ?? NaN) * (numAttr(v, NaN) / 100) : numAttr(v, NaN));
      const w = size(node.attrs.width ?? "100%", ctx.box?.width);
      const h = size(node.attrs.height ?? "100%", ctx.box?.height);
      if (!(w > 0 && h > 0)) return;
      const x = numAttr(node.attrs.x); const y = numAttr(node.attrs.y);
      const img = ctx.image(href);
      if (img) {
        push([`${r3(w)} 0 0 ${r3(-h)} ${r3(x)} ${r3(y + h)} cm`, `/${img} Do`]);
      } else {
        push([`${ctx.gs(alpha, alpha)}`, "0.85 0.85 0.85 rg 0.54 0.54 0.54 RG 1 w", `${r3(x)} ${r3(y)} ${r3(w)} ${r3(h)} re B`].filter(Boolean));
        ctx.warn("A picture could not be embedded and was drawn as a grey box");
      }
      return;
    }
    if (node.name === "text") {
      const lines = [];
      const baseX = numAttr(node.attrs.x);
      const baseY = numAttr(node.attrs.y);
      const own = node.children.some((c) => c.name === "tspan") ? null : node.text;
      if (own !== null && String(own).trim()) lines.push({ x: baseX, y: baseY, text: own, st });
      let lastY = baseY;
      for (const c of node.children) {
        if (c.name !== "tspan") continue;
        const ts = styleOf(c, st);
        const y = c.attrs.y !== undefined ? numAttr(c.attrs.y) : lastY + numAttr(c.attrs.dy);
        const x = c.attrs.x !== undefined ? numAttr(c.attrs.x) : baseX + numAttr(c.attrs.dx);
        lastY = y;
        if (String(c.text).trim()) lines.push({ x, y, text: c.text, st: ts });
      }
      const body = [];
      for (const line of lines) {
        const fill = colorOps(line.st.fill ?? "#000000", false);
        if (!fill) continue;
        const size = Math.max(1, numAttr(line.st["font-size"], 16));
        const bold = /bold|[6-9]00/.test(String(line.st["font-weight"] ?? ""));
        const mono = /mono|courier|cascadia|code/i.test(String(line.st["font-family"] ?? ""));
        const font = mono ? "F3" : bold ? "F2" : "F1";
        const text = String(line.text).replace(/\s+/g, " ");
        const width = text.length * size * (mono ? 0.6 : 0.52);
        const anchor = String(line.st["text-anchor"] ?? "start");
        const x = anchor === "middle" ? line.x - width / 2 : anchor === "end" ? line.x - width : line.x;
        const g = ctx.gs(alpha * fill.alpha * numAttr(line.st["fill-opacity"], 1), 1);
        body.push(...(g ? [g] : []), fill.ops, "BT", `/${font} ${r3(size)} Tf`, `1 0 0 -1 ${r3(x)} ${r3(line.y)} Tm`, `(${pdfText(text)}) Tj`, "ET");
        ctx.fonts.add(font);
      }
      push(body);
      return;
    }
    const segs = shapeSegments(node);
    if (!segs.length) return;
    const path = [];
    for (const s of segs) {
      if (s[0] === "M") path.push(`${r3(s[1])} ${r3(s[2])} m`);
      else if (s[0] === "L") path.push(`${r3(s[1])} ${r3(s[2])} l`);
      else if (s[0] === "C") path.push(`${s.slice(1).map(r3).join(" ")} c`);
      else if (s[0] === "Z") path.push("h");
    }
    const openShape = node.name === "line" || node.name === "polyline";
    const fill = openShape ? null : colorOps(st.fill === undefined ? "#000000" : st.fill, false);
    const stroke = colorOps(st.stroke, true);
    if (!fill && !stroke) return;
    const body = [];
    const g = ctx.gs(fill ? alpha * fill.alpha * numAttr(st["fill-opacity"], 1) : 1, stroke ? alpha * stroke.alpha * numAttr(st["stroke-opacity"], 1) : 1);
    if (g) body.push(g);
    if (fill) body.push(fill.ops);
    if (stroke) {
      body.push(stroke.ops, `${r3(Math.max(0, numAttr(st["stroke-width"], 1)))} w`);
      if (CAPS[st["stroke-linecap"]] !== undefined) body.push(`${CAPS[st["stroke-linecap"]]} J`);
      if (JOINS[st["stroke-linejoin"]] !== undefined) body.push(`${JOINS[st["stroke-linejoin"]]} j`);
      const dash = String(st["stroke-dasharray"] ?? "").split(/[\s,]+/).map(Number).filter((v) => Number.isFinite(v) && v >= 0);
      if (dash.length && dash.some((v) => v > 0)) body.push(`[${dash.map(r3).join(" ")}] 0 d`);
    }
    body.push(...path);
    const evenOdd = st["fill-rule"] === "evenodd";
    body.push(fill && stroke ? (evenOdd ? "B*" : "B") : fill ? (evenOdd ? "f*" : "f") : "S");
    push(body);
  };
  walk(tree, { __alpha: 1 }, 0);
  return ops;
}

function collectIds(node, map) {
  if (node.attrs?.id) map.set(node.attrs.id, node);
  for (const c of node.children) collectIds(c, map);
  return map;
}

// ---- document ----

// Normalises one page input: a string is SVG text; an object may carry svg, or jpegBytes, pngBytes or rgb pixels.
function pageInput(page, i) {
  if (typeof page === "string") return { svg: page };
  if (page && typeof page === "object") return page;
  throw new Error(`Page ${i + 1} must be SVG text or { svg | jpegBytes | pngBytes | rgb, width, height }`);
}

// A raster XObject for bytes, or null (with reason) when it cannot be embedded without decoding.
export function rasterObject(input) {
  if (input.jpegBytes) {
    const bytes = input.jpegBytes instanceof Uint8Array ? input.jpegBytes : new Uint8Array(input.jpegBytes);
    const info = jpegInfo(bytes);
    if (!info) return { error: "jpegBytes is not a JPEG" };
    const cs = info.components === 1 ? "/DeviceGray" : info.components === 4 ? "/DeviceCMYK" : "/DeviceRGB";
    return { width: info.width, height: info.height, dict: `/Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /DCTDecode${info.components === 4 ? " /Decode [1 0 1 0 1 0 1 0]" : ""}`, data: bytes };
  }
  if (input.pngBytes) {
    const bytes = input.pngBytes instanceof Uint8Array ? input.pngBytes : new Uint8Array(input.pngBytes);
    const info = pngInfo(bytes);
    if (!info) return { error: "pngBytes is not a PNG" };
    if (info.interlace || info.bitDepth !== 8 || ![0, 2, 3].includes(info.colorType)) return { error: "Only 8-bit PNGs without transparency or interlacing embed directly; draw it on a canvas and pass rgb" };
    const colors = info.colorType === 2 ? 3 : 1;
    let cs = info.colorType === 2 ? "/DeviceRGB" : "/DeviceGray";
    if (info.colorType === 3) {
      if (!info.palette) return { error: "The PNG palette is missing" };
      const hex = [...info.palette].map((b) => b.toString(16).padStart(2, "0")).join("");
      cs = `[/Indexed /DeviceRGB ${info.palette.length / 3 - 1} <${hex}>]`;
    }
    return { width: info.width, height: info.height, dict: `/Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${cs} /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colors} /BitsPerComponent 8 /Columns ${info.width} >>`, data: info.idat };
  }
  if (input.rgb) {
    const w = input.width; const h = input.height;
    const bytes = input.rgb instanceof Uint8Array ? input.rgb : new Uint8Array(input.rgb);
    if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) return { error: "rgb needs whole-number width and height" };
    if (bytes.length !== w * h * 3) return { error: `rgb needs ${w * h * 3} bytes (width x height x 3)` };
    return { width: w, height: h, dict: `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8`, data: bytes };
  }
  return null;
}

// createPDF(pages, opts) -> Uint8Array of a PDF 1.4 file. pages: SVG strings or { svg | jpegBytes | pngBytes | rgb,
// width, height, background }. opts: pageSize (a name, "auto" for the content size, or { width, height, unit }),
// orientation, margin (points), scale ("fit", default, or points per SVG unit / per picture pixel), alignment
// (center, top-left, top, ... bottom-right), background (a colour behind every page), title.
// The result has an exact xref table and ends with %%EOF; onWarning(text) hears about anything that was simplified.
export function createPDF(pages, opts = {}) {
  if (!Array.isArray(pages) || !pages.length) throw new Error("createPDF needs at least one page");
  if (pages.length > 2000) throw new Error("createPDF takes at most 2000 pages");
  const o = opts && typeof opts === "object" ? opts : {};
  const align = o.alignment ?? "center";
  if (!ALIGNMENTS.has(align)) throw new Error(`alignment must be one of ${[...ALIGNMENTS].join(", ")}`);
  if (o.scale !== undefined && o.scale !== "fit" && !(isNum(o.scale) && o.scale > 0 && o.scale <= 100)) throw new Error("scale must be fit or a number above 0");
  const warnings = [];
  const warn = (t) => { if (!warnings.includes(t)) warnings.push(t); };

  const objects = [];
  const reserve = () => { objects.push(null); return objects.length; };
  const set = (n, body) => { objects[n - 1] = body; };
  const catalog = reserve();
  const pagesObj = reserve();
  const fontObjs = { F1: reserve(), F2: reserve(), F3: reserve() };
  set(fontObjs.F1, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  set(fontObjs.F2, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  set(fontObjs.F3, "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>");
  const kids = [];
  let firstSize = null;

  pages.forEach((raw, index) => {
    const page = pageInput(raw, index);
    const images = new Map();
    const xobjects = [];
    const states = new Map();
    const fonts = new Set();
    let content = [];
    let box;
    let draw;
    const gs = (fillA, strokeA) => {
      const f = Math.round(Math.max(0, Math.min(1, fillA)) * 1000) / 1000;
      const s = Math.round(Math.max(0, Math.min(1, strokeA)) * 1000) / 1000;
      if (f >= 1 && s >= 1) return "";
      const key = `${f}/${s}`;
      if (!states.has(key)) states.set(key, `GS${states.size + 1}`);
      return `/${states.get(key)} gs`;
    };
    const addImage = (spec) => {
      const made = rasterObject(spec);
      if (!made || made.error) return { error: made?.error ?? "No picture" };
      const n = reserve();
      objects[n - 1] = { dict: made.dict, data: made.data };
      const name = `Im${xobjects.length + 1}`;
      xobjects.push([name, n]);
      return { name, width: made.width, height: made.height };
    };
    if (typeof page.svg === "string" && page.svg.trim()) {
      const tree = parseSvgTree(page.svg);
      const vb = svgViewBox(tree);
      if (!vb) throw new Error(`Page ${index + 1}: the SVG has no viewBox or size`);
      box = { width: vb.width, height: vb.height };
      const ctx = {
        ids: collectIds(tree, new Map()),
        box: { width: vb.width, height: vb.height },
        fonts,
        warn,
        gs,
        image(href) {
          if (images.has(href)) return images.get(href);
          const m = /^data:image\/(png|jpe?g);base64,(.*)$/is.exec(href);
          let name = null;
          if (m) {
            const bytes = base64ToBytes(m[2]);
            const made = addImage(m[1].toLowerCase() === "png" ? { pngBytes: bytes } : { jpegBytes: bytes });
            if (!made.error) name = made.name;
          }
          images.set(href, name);
          return name;
        },
      };
      const body = contentFromSvg(tree, ctx);
      draw = [`1 0 0 1 ${r3(-vb.x)} ${r3(-vb.y)} cm`, ...body];
    } else {
      const made = addImage(page);
      if (!made || made.error) throw new Error(`Page ${index + 1}: ${made?.error ?? "needs svg, jpegBytes, pngBytes or rgb"}`);
      const w = isNum(page.width) && page.width > 0 ? page.width : made.width;
      const h = isNum(page.height) && page.height > 0 ? page.height : made.height;
      box = { width: w, height: h };
      draw = [`${r3(w)} 0 0 ${r3(-h)} 0 ${r3(h)} cm`, `/${made.name} Do`];
    }
    const autoSize = o.pageSize === "auto" || o.pageSize === "AUTO";
    const margin = isNum(o.margin) && o.margin >= 0 ? o.margin : 20;
    let dims;
    if (autoSize) {
      const k = isNum(o.scale) ? o.scale : 0.75;
      dims = getPagePDFDimensions({ width: box.width * k + 2 * margin, height: box.height * k + 2 * margin }, null, margin);
    } else {
      dims = getPagePDFDimensions(o.pageSize ?? "A4", o.orientation ?? "landscape", margin);
    }
    const k = isNum(o.scale) ? o.scale : Math.min(dims.contentWidth / box.width, dims.contentHeight / box.height);
    const w = box.width * k;
    const h = box.height * k;
    const col = align.endsWith("left") || align === "left" ? 0 : align.endsWith("right") || align === "right" ? 1 : 0.5;
    const row = align.startsWith("top") ? 0 : align.startsWith("bottom") ? 1 : 0.5;
    const ox = dims.margin + (dims.contentWidth - w) * col;
    const oy = dims.margin + (dims.contentHeight - h) * row;
    if (w > dims.contentWidth + 0.5 || h > dims.contentHeight + 0.5) warn("Content is larger than the page at that scale and is cut off at the page edge");
    const bg = colorOps(page.background ?? o.background, false);
    if (bg) content.push("q", bg.ops, `0 0 ${r3(dims.width)} ${r3(dims.height)} re f`, "Q");
    content.push("q", `1 0 0 -1 0 ${r3(dims.height)} cm`, `1 0 0 1 ${r3(ox)} ${r3(oy)} cm`, `${r3(k)} 0 0 ${r3(k)} 0 0 cm`, `0 0 ${r3(box.width)} ${r3(box.height)} re W n`, ...draw, "Q");
    content = content.filter(Boolean);
    const stream = latin1(content.join("\n"));
    const contentObj = reserve();
    objects[contentObj - 1] = { dict: "", data: stream };
    const res = [];
    const fontList = [...fonts];
    if (fontList.length) res.push(`/Font << ${fontList.map((f) => `/${f} ${fontObjs[f]} 0 R`).join(" ")} >>`);
    if (xobjects.length) res.push(`/XObject << ${xobjects.map(([nm, n]) => `/${nm} ${n} 0 R`).join(" ")} >>`);
    if (states.size) res.push(`/ExtGState << ${[...states].map(([key, nm]) => { const [f, s] = key.split("/"); return `/${nm} << /Type /ExtGState /ca ${f} /CA ${s} >>`; }).join(" ")} >>`);
    const pageObj = reserve();
    set(pageObj, `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${r3(dims.width)} ${r3(dims.height)}] /Resources << /ProcSet [/PDF /Text /ImageB /ImageC /ImageI] ${res.join(" ")} >> /Contents ${contentObj} 0 R >>`);
    kids.push(pageObj);
    if (!firstSize) firstSize = { width: dims.width, height: dims.height };
  });

  set(pagesObj, `<< /Type /Pages /Kids [${kids.map((n) => `${n} 0 R`).join(" ")}] /Count ${kids.length} >>`);
  set(catalog, `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);
  const info = reserve();
  const title = typeof o.title === "string" && o.title.trim() ? `/Title (${pdfText(o.title.trim().slice(0, 200))}) ` : "";
  set(info, `<< ${title}/Producer (Roam Plexus) >>`);

  const parts = [latin1("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")];
  let size = parts[0].length;
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(size);
    let chunk;
    if (body && typeof body === "object") {
      const head = latin1(`${i + 1} 0 obj\n<< ${body.dict ? `${body.dict} ` : ""}/Length ${body.data.length} >>\nstream\n`);
      chunk = concat([head, body.data, latin1("\nendstream\nendobj\n")]);
    } else {
      chunk = latin1(`${i + 1} 0 obj\n${body}\nendobj\n`);
    }
    parts.push(chunk);
    size += chunk.length;
  });
  const xrefAt = size;
  const rows = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n", ...offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`)];
  parts.push(latin1(`${rows.join("")}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`));
  const out = concat(parts);
  if (typeof o.onWarning === "function") for (const w of warnings) { try { o.onWarning(w); } catch { /* caller's handler */ } }
  return out;
}

// Reads back the basic facts of a PDF this module wrote (and of most simple PDFs): version, page count, MediaBoxes,
// and whether every xref offset points at its "N 0 obj" line. For tests and for a caller that wants to check a file.
export function inspectPDF(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const version = /^%PDF-(\d\.\d)/.exec(text)?.[1] ?? null;
  const start = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)?.[1]);
  const xrefOk = Number.isInteger(start) && text.startsWith("xref", start);
  let offsetsOk = xrefOk;
  if (xrefOk) {
    const head = /xref\s+0\s+(\d+)\s+/.exec(text.slice(start));
    const count = Number(head?.[1]);
    const rows = text.slice(start + head[0].length).split("\n").slice(0, count);
    rows.forEach((row, n) => {
      if (n === 0) return;
      const at = Number(row.slice(0, 10));
      if (!text.startsWith(`${n} 0 obj`, at)) offsetsOk = false;
    });
  }
  const boxes = [...text.matchAll(/\/Type \/Page \/Parent[^]*?\/MediaBox \[([^\]]+)\]/g)].map((m) => m[1].trim().split(/\s+/).map(Number));
  const count = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(text)?.[1]);
  return { version, pageCount: Number.isInteger(count) ? count : boxes.length, mediaBoxes: boxes, xrefOk, offsetsOk, endsWithEof: /%%EOF\s*$/.test(text) };
}
