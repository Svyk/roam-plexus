// A formula laid out by Roam's KaTeX, traced into drawing items, written as one plain SVG: <text> runs, <rect> rules and
// KaTeX's own inner <svg> pieces. No <foreignObject> (Chromium taints a canvas that draws one). Fonts are embedded as
// data URLs, so the picture looks the same wherever it is drawn. Pure: the DOM tracing is in host/roam-katex.js.
//
// Items (coordinates in CSS px, any origin; the builder shifts them so the picture starts at `pad`):
//   { kind: "text", text, x, y (baseline), family, style, weight, size, fill, extent }
//   { kind: "rect", x, y, width, height, fill }
//   { kind: "svg", x, y, width, height, viewBox, preserveAspectRatio, body, color, clip? { x, y, width, height } }
// extent { x0, y0, x1, y1 } is the box a text run covers (for the picture's bounds).

const r2 = (n) => Math.round(Number(n) * 100) / 100;
const clamp01 = (v) => Math.min(1, Math.max(0, v));

// { r, g, b, a } in 0..1 for "#rgb", "#rrggbb", "#rrggbbaa", "rgb(...)", "rgba(...)" and "transparent"; null otherwise.
export function parseColor(value) {
  const c = String(value ?? "").trim().toLowerCase();
  if (c === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  let m = /^#([0-9a-f]{3})$/.exec(c);
  if (m) {
    const [r, g, b] = m[1].split("").map((d) => parseInt(d + d, 16) / 255);
    return { r, g, b, a: 1 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(c);
  if (m) {
    const n = (i) => parseInt(m[1].slice(i, i + 2), 16) / 255;
    return { r: n(0), g: n(2), b: n(4), a: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(c);
  if (m) {
    const ch = (s) => clamp01(Number(s) / 255);
    let a = 1;
    if (m[4] != null) a = m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    if (![m[1], m[2], m[3]].every((s) => Number.isFinite(Number(s))) || !Number.isFinite(a)) return null;
    return { r: ch(m[1]), g: ch(m[2]), b: ch(m[3]), a: clamp01(a) };
  }
  return null;
}

// A CSS colour as "#rrggbb", "rgba(r, g, b, a)" or "transparent"; a colour that does not parse comes back as it was.
export function cssColor(value) {
  const p = parseColor(value);
  if (!p) return value;
  if (p.a <= 0) return "transparent";
  const n = (v) => Math.round(clamp01(v) * 255);
  if (p.a >= 1) return `#${[p.r, p.g, p.b].map((v) => n(v).toString(16).padStart(2, "0")).join("")}`;
  return `rgba(${n(p.r)}, ${n(p.g)}, ${n(p.b)}, ${Math.round(p.a * 1000) / 1000})`;
}
const finite = (...ns) => ns.every((n) => Number.isFinite(Number(n)));

export function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
}

const SAFE_FAMILY = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_VIEWBOX = /^[\d\s.,eE+-]{1,80}$/;
const SAFE_ASPECT = /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?:\s+(?:meet|slice))?)$/;
const UNSAFE_BODY = /<\s*(?:script|foreignObject|iframe|image|use|a)\b|\son\w+\s*=|javascript:|url\s*\(/i;

// The file name of a KaTeX face, the way KaTeX ships them: KaTeX_Main + bold italic -> KaTeX_Main-BoldItalic.woff2.
export function katexFontFile(family, weight, style) {
  if (!SAFE_FAMILY.test(String(family ?? ""))) return null;
  const bold = Number(weight) >= 600 || weight === "bold";
  const italic = style === "italic" || style === "oblique";
  const variant = bold && italic ? "BoldItalic" : bold ? "Bold" : italic ? "Italic" : "Regular";
  return `${family}-${variant}.woff2`;
}

// One key per face: family, weight class (400 or 700) and style.
export function faceKey(family, weight, style) {
  const bold = Number(weight) >= 600 || weight === "bold";
  const italic = style === "italic" || style === "oblique";
  return `${family}|${bold ? 700 : 400}|${italic ? "italic" : "normal"}`;
}

// The faces a list of items uses, each once: [{ key, family, weight, style }].
export function facesOf(items) {
  const out = new Map();
  for (const it of items ?? []) {
    if (it?.kind !== "text" || !SAFE_FAMILY.test(String(it.family ?? ""))) continue;
    const key = faceKey(it.family, it.weight, it.style);
    if (out.has(key)) continue;
    const [family, weight, style] = key.split("|");
    out.set(key, { key, family, weight: Number(weight), style });
  }
  return [...out.values()];
}

// KaTeX's inner <svg> markup with currentColor resolved. Null when it holds anything but drawing markup.
export function cleanSvgBody(body, color) {
  const text = String(body ?? "");
  if (UNSAFE_BODY.test(text)) return null;
  return text.replace(/currentColor/g, escapeXml(color));
}

function extentOf(it) {
  if (it.kind === "text") {
    const e = it.extent;
    if (e && finite(e.x0, e.y0, e.x1, e.y1)) return e;
    const size = Number(it.size) || 0;
    return { x0: it.x, y0: it.y - size * 0.8, x1: it.x + String(it.text).length * size * 0.6, y1: it.y + size * 0.2 };
  }
  const box = it.kind === "svg" && it.clip ? it.clip : it;
  return { x0: box.x, y0: box.y, x1: box.x + box.width, y1: box.y + box.height };
}

const usable = (it) => {
  if (!it || typeof it !== "object") return false;
  if (it.kind === "text") return typeof it.text === "string" && it.text.length > 0 && finite(it.x, it.y, it.size) && it.size > 0;
  if (it.kind === "rect") return finite(it.x, it.y, it.width, it.height) && it.width > 0 && it.height > 0;
  if (it.kind === "svg") {
    if (!finite(it.x, it.y, it.width, it.height) || it.width <= 0 || it.height <= 0) return false;
    return !it.clip || (finite(it.clip.x, it.clip.y, it.clip.width, it.clip.height) && it.clip.width > 0 && it.clip.height > 0);
  }
  return false;
};

// { svg, width, height } or null when nothing can be drawn. fonts: [{ family, weight, style, url }] (data URLs).
export function buildKatexSvg({ items, fonts = [], pad = 1, box = null } = {}) {
  const list = (items ?? []).filter(usable);
  if (!list.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const grow = (e) => {
    if (!e || !finite(e.x0, e.y0, e.x1, e.y1)) return;
    x0 = Math.min(x0, e.x0); y0 = Math.min(y0, e.y0); x1 = Math.max(x1, e.x1); y1 = Math.max(y1, e.y1);
  };
  if (box && finite(box.x, box.y, box.width, box.height)) grow({ x0: box.x, y0: box.y, x1: box.x + box.width, y1: box.y + box.height });
  for (const it of list) grow(extentOf(it));
  if (!(x1 > x0) || !(y1 > y0)) return null;
  const p = Math.max(0, Number(pad) || 0);
  const dx = p - x0;
  const dy = p - y0;
  const width = r2(x1 - x0 + 2 * p);
  const height = r2(y1 - y0 + 2 * p);
  const X = (v) => r2(v + dx);
  const Y = (v) => r2(v + dy);

  const faces = (fonts ?? []).filter((f) => f && SAFE_FAMILY.test(String(f.family ?? "")) && typeof f.url === "string" && /^data:font\/woff2;base64,[A-Za-z0-9+/=]+$/.test(f.url));
  const style = [
    ...faces.map((f) => `@font-face{font-family:"${f.family}";src:url(${f.url}) format("woff2");font-weight:${Number(f.weight) >= 600 ? 700 : 400};font-style:${f.style === "italic" ? "italic" : "normal"}}`),
    ".k path{stroke:none}",
  ].join("");

  const parts = [];
  for (const it of list) {
    if (it.kind === "text") {
      const attrs = [
        `x="${X(it.x)}"`, `y="${Y(it.y)}"`,
        `font-family="${escapeXml(it.family || "KaTeX_Main")}"`,
        `font-size="${r2(it.size)}"`,
      ];
      if (it.style === "italic" || it.style === "oblique") attrs.push('font-style="italic"');
      if (Number(it.weight) >= 600 || it.weight === "bold") attrs.push('font-weight="700"');
      attrs.push(`fill="${escapeXml(it.fill || "#000000")}"`, 'xml:space="preserve"');
      parts.push(`<text ${attrs.join(" ")}>${escapeXml(it.text)}</text>`);
    } else if (it.kind === "rect") {
      parts.push(`<rect x="${X(it.x)}" y="${Y(it.y)}" width="${r2(it.width)}" height="${r2(it.height)}" fill="${escapeXml(it.fill || "#000000")}"/>`);
    } else {
      const color = it.color || "#000000";
      const body = cleanSvgBody(it.body, color);
      if (body == null) continue;
      const vb = SAFE_VIEWBOX.test(String(it.viewBox ?? "")) ? ` viewBox="${escapeXml(it.viewBox)}"` : "";
      const par = SAFE_ASPECT.test(String(it.preserveAspectRatio ?? "")) ? ` preserveAspectRatio="${escapeXml(it.preserveAspectRatio)}"` : "";
      const paint = `fill="${escapeXml(color)}" stroke="${escapeXml(color)}" class="k"`;
      if (it.clip) {
        const c = it.clip;
        parts.push(`<svg x="${X(c.x)}" y="${Y(c.y)}" width="${r2(c.width)}" height="${r2(c.height)}" overflow="hidden"><svg x="${r2(it.x - c.x)}" y="${r2(it.y - c.y)}" width="${r2(it.width)}" height="${r2(it.height)}"${vb}${par} ${paint}>${body}</svg></svg>`);
      } else {
        parts.push(`<svg x="${X(it.x)}" y="${Y(it.y)}" width="${r2(it.width)}" height="${r2(it.height)}"${vb}${par} ${paint}>${body}</svg>`);
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>${style}</style>${parts.join("")}</svg>`;
  return { svg, width, height };
}
