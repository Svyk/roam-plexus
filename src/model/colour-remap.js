import { contrast, luminance, readable } from "./color-tools.js";
import { fnv1a } from "./hash.js";
import { rotatedAbsPoints } from "./line-tools.js";
import { cleanPatch, formatColor, parseColor } from "./style-tools.js";

// Pure parts of the Colours panel: which colours a selection (or drawing) uses, a remap of one colour everywhere in
// scope, SVG pictures rewritten with the new colour, a canvas palette, a dark-canvas proposal and a mini preview.
// Nothing here touches the DOM, Roam or a scene array. Colours are "#rrggbb" in lower case.

export const MAX_SVG_BYTES = 2_000_000;
export const PREVIEW_LIMIT = 300;

export const normHex = (color) => {
  const rgb = parseColor(color);
  return rgb ? formatColor({ ...rgb, a: 1 }) : null;
};

const SVG_MIME = /^image\/svg\+xml$/i;
const inScope = (el) => el && !el.isDeleted;
const unlocked = (el) => inScope(el) && !el.locked;

// ---- SVG pictures ---------------------------------------------------------------------------------------------------

const utf8 = (bytes) => new TextDecoder().decode(bytes);

// The SVG source of a data URL, or null when it is not an SVG, is too big or cannot be read.
export function decodeSvgUrl(dataURL) {
  if (typeof dataURL !== "string" || dataURL.length > MAX_SVG_BYTES * 1.4) return null;
  const m = /^data:image\/svg\+xml(;[^,]*)?,([\s\S]*)$/i.exec(dataURL);
  if (!m) return null;
  try {
    let text;
    if (/;base64/i.test(m[1] || "")) {
      const bin = atob(m[2].replace(/\s+/g, ""));
      text = utf8(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    } else text = decodeURIComponent(m[2]);
    return text.length <= MAX_SVG_BYTES && /<svg[\s>]/i.test(text) ? text : null;
  } catch { return null; }
}

// A data URL for the SVG text, in the same style (base64 or percent-encoded) as `like`.
export function encodeSvgUrl(text, like = "") {
  if (/^data:image\/svg\+xml[^,]*;base64,/i.test(like)) {
    const bytes = new TextEncoder().encode(text);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return `data:image/svg+xml;base64,${btoa(bin)}`;
  }
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`;
}

const RGB_FN = /^rgb\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)$/i;
const svgColour = (raw) => {
  const v = String(raw ?? "").trim();
  if (!v || /^(none|currentcolor|inherit|transparent|url\()/i.test(v)) return null;
  const fn = RGB_FN.exec(v);
  if (fn) return normHex(`#${[fn[1], fn[2], fn[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`);
  return normHex(v);
};

const ATTR = /(\b(?:fill|stroke|stop-color|flood-color|lighting-color)\s*=\s*)(["'])(.*?)\2/gi;
const PROP = /(\b(?:fill|stroke|stop-color|flood-color|lighting-color)\s*:\s*)([^;"'}<]+)/gi;

function eachColour(text, fn) {
  return text.replace(ATTR, (all, head, quote, value) => {
    const c = svgColour(value);
    if (!c) return all;
    const next = fn(c);
    return next ? `${head}${quote}${next}${quote}` : all;
  }).replace(PROP, (all, head, value) => {
    const c = svgColour(value);
    if (!c) return all;
    const next = fn(c);
    return next ? `${head}${next}` : all;
  });
}

// Map(colour -> number of places it is painted) in the SVG source.
export function svgColours(text) {
  const out = new Map();
  if (typeof text !== "string") return out;
  eachColour(text, (c) => { out.set(c, (out.get(c) ?? 0) + 1); return null; });
  return out;
}

// The SVG source with every colour in the mapping replaced. Unmapped colours, gradients and `currentColor` stay.
export function recolourSvg(text, mapping) {
  return eachColour(text, (c) => mapping.get(c) ?? null);
}

const fileOf = (files, el) => (el?.fileId && files ? files[el.fileId] : null);

function svgOf(files, el, cache) {
  if (!el?.fileId) return null;
  if (cache.has(el.fileId)) return cache.get(el.fileId);
  const file = fileOf(files, el);
  const text = file && SVG_MIME.test(String(file.mimeType ?? "")) ? decodeSvgUrl(file.dataURL) : null;
  const out = text ? { text, colours: svgColours(text), file } : null;
  cache.set(el.fileId, out);
  return out;
}

// ---- inventory ------------------------------------------------------------------------------------------------------

// Every distinct colour the elements use, most used first: [{ color, count, uses: { stroke, background, text, svg } }].
export function colourInventory(elements, files = {}) {
  const rows = new Map();
  const add = (color, kind, n = 1) => {
    if (!color) return;
    let row = rows.get(color);
    if (!row) { row = { color, count: 0, uses: { stroke: 0, background: 0, text: 0, svg: 0 }, order: rows.size }; rows.set(color, row); }
    row.count += n;
    row.uses[kind] += n;
  };
  const cache = new Map();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!inScope(el)) continue;
    if (el.type === "image") {
      const svg = svgOf(files, el, cache);
      if (svg) for (const [c, n] of svg.colours) add(c, "svg", n);
      continue;
    }
    add(normHex(el.strokeColor), el.type === "text" ? "text" : "stroke");
    add(normHex(el.backgroundColor), "background");
  }
  return [...rows.values()].sort((a, b) => b.count - a.count || a.order - b.order).map(({ order, ...row }) => row);
}

// The colours of the whole drawing as a palette to pick from, most used first (at most `limit`).
export function canvasPalette(elements, files = {}, limit = 24) {
  return colourInventory(elements, files).slice(0, limit).map((r) => r.color);
}

// ---- remap ----------------------------------------------------------------------------------------------------------

const withOriginalAlpha = (next, original) => {
  const old = parseColor(original);
  const rgb = parseColor(next);
  return rgb ? formatColor({ ...rgb, a: old ? old.a : 1 }) : next;
};

export const cleanMapping = (mapping) => {
  const out = new Map();
  const source = mapping instanceof Map ? mapping : new Map(Object.entries(mapping ?? {}));
  for (const [from, to] of source) {
    const a = normHex(from);
    const b = normHex(to);
    if (a && b && a !== b) out.set(a, b);
  }
  return out;
};

// What a remap changes. { patches: Map(id -> patch), newFiles: [{ id, dataURL, mimeType, created }], elements: count,
// pictures: count }. Locked and deleted elements are left alone. An SVG picture gets a new file id (the old file stays
// in the drawing until it is saved); pictures that share a file share the new file.
export function remapPlan(elements, files, mapping, { now = Date.now() } = {}) {
  const map = cleanMapping(mapping);
  const patches = new Map();
  const newFiles = new Map();
  let pictures = 0;
  if (!map.size) return { patches, newFiles: [], elements: 0, pictures };
  const cache = new Map();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!unlocked(el)) continue;
    if (el.type === "image") {
      const svg = svgOf(files, el, cache);
      if (!svg || ![...svg.colours.keys()].some((c) => map.has(c))) continue;
      const text = recolourSvg(svg.text, map);
      if (text === svg.text) continue;
      const id = `svg${fnv1a(text)}${fnv1a(`${text.length}:${text.slice(0, 64)}`)}`;
      if (!newFiles.has(id)) newFiles.set(id, { id, dataURL: encodeSvgUrl(text, svg.file.dataURL), mimeType: svg.file.mimeType, created: now });
      patches.set(el.id, { fileId: id });
      pictures += 1;
      continue;
    }
    const patch = {};
    const s = normHex(el.strokeColor);
    if (s && map.has(s)) patch.strokeColor = withOriginalAlpha(map.get(s), el.strokeColor);
    const b = normHex(el.backgroundColor);
    if (b && map.has(b)) patch.backgroundColor = withOriginalAlpha(map.get(b), el.backgroundColor);
    const clean = cleanPatch(el, patch);
    if (clean) patches.set(el.id, clean);
  }
  return { patches, newFiles: [...newFiles.values()], elements: patches.size - pictures, pictures };
}

// "Swap for dark canvas": every ink that would not read on the canvas (contrast under `min`) goes to the canvas
// foreground. A light canvas works the same way (near-white inks go dark). Map(from -> to).
export function canvasSwapMapping(rows, canvas = "#ffffff", { min = 3, light = "#e9ecef", dark = "#1e1e1e" } = {}) {
  const out = new Map();
  if (!normHex(canvas)) return out;
  const fg = readable(canvas, { light, dark });
  if (!fg) return out;
  for (const row of Array.isArray(rows) ? rows : []) {
    const c = typeof row === "string" ? row : row?.color;
    const hex = normHex(c);
    if (!hex || hex === fg) continue;
    const ratio = contrast(hex, canvas);
    if (ratio !== null && ratio < min) out.set(hex, fg);
  }
  return out;
}

export const isDarkCanvas = (canvas) => {
  const l = luminance(canvas);
  return l !== null && l < 0.4;
};

// ---- mini preview ---------------------------------------------------------------------------------------------------

const num = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : 0);
const colourOr = (value, mapping) => {
  const hex = normHex(value);
  if (!hex) return "none";
  return mapping?.get(hex) ?? hex;
};

// SVG markup (trusted: numbers and validated #rrggbb only) of the elements, scaled to fit width x height, with the
// colours of `mapping` applied. The first PREVIEW_LIMIT elements are drawn.
export function previewSvg(elements, mapping, { width = 120, height = 80, canvas = "#ffffff" } = {}) {
  const els = (Array.isArray(elements) ? elements : []).filter((el) => inScope(el) && el.type !== "frame").slice(0, PREVIEW_LIMIT);
  const map = mapping instanceof Map ? mapping : new Map();
  const bg = normHex(canvas) ?? "#ffffff";
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`;
  const frame = `<rect width="${width}" height="${height}" fill="${bg}"/>`;
  if (!els.length) return `${head}${frame}</svg>`;
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const el of els) {
    const pts = el.points ? rotatedAbsPoints(el) : [[el.x, el.y], [el.x + el.width, el.y + el.height]];
    for (const [px, py] of pts) {
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      x1 = Math.min(x1, px); y1 = Math.min(y1, py); x2 = Math.max(x2, px); y2 = Math.max(y2, py);
    }
  }
  if (!Number.isFinite(x1)) return `${head}${frame}</svg>`;
  const pad = 6;
  const scale = Math.min((width - pad * 2) / Math.max(x2 - x1, 1), (height - pad * 2) / Math.max(y2 - y1, 1));
  const ox = (width - (x2 - x1) * scale) / 2 - x1 * scale;
  const oy = (height - (y2 - y1) * scale) / 2 - y1 * scale;
  const tx = (x) => num(x * scale + ox);
  const ty = (y) => num(y * scale + oy);
  const sw = (el) => num(Math.max(0.6, Math.min(4, (Number(el.strokeWidth) || 1) * scale)));
  let body = "";
  for (const el of els) {
    const stroke = colourOr(el.strokeColor, map);
    const fill = colourOr(el.backgroundColor, map);
    const style = `fill="${fill}" stroke="${stroke}" stroke-width="${sw(el)}"`;
    const w = Math.abs(el.width) * scale;
    const h = Math.abs(el.height) * scale;
    if (el.type === "rectangle") body += `<rect x="${tx(el.x)}" y="${ty(el.y)}" width="${num(w)}" height="${num(h)}" ${style}/>`;
    else if (el.type === "ellipse") body += `<ellipse cx="${tx(el.x + el.width / 2)}" cy="${ty(el.y + el.height / 2)}" rx="${num(w / 2)}" ry="${num(h / 2)}" ${style}/>`;
    else if (el.type === "diamond") body += `<polygon points="${tx(el.x + el.width / 2)},${ty(el.y)} ${tx(el.x + el.width)},${ty(el.y + el.height / 2)} ${tx(el.x + el.width / 2)},${ty(el.y + el.height)} ${tx(el.x)},${ty(el.y + el.height / 2)}" ${style}/>`;
    else if (el.points && el.points.length >= 2) {
      const pts = rotatedAbsPoints(el).slice(0, 120).map(([px, py]) => `${tx(px)},${ty(py)}`).join(" ");
      body += `<polyline points="${pts}" fill="${el.type === "freedraw" || el.type === "line" ? fill : "none"}" stroke="${stroke}" stroke-width="${sw(el)}"/>`;
    } else if (el.type === "text") body += `<rect x="${tx(el.x)}" y="${num(ty(el.y + el.height / 2) - 1)}" width="${num(Math.max(w, 2))}" height="2" fill="${stroke}"/>`;
    else if (el.type === "image") body += `<rect x="${tx(el.x)}" y="${ty(el.y)}" width="${num(w)}" height="${num(h)}" fill="none" stroke="#868e96" stroke-width="0.8" stroke-dasharray="3 2"/>`;
  }
  return `${head}${frame}${body}</svg>`;
}
