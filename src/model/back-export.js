// Backs in a picture and on paper: numbered markers on the fronts, a notes panel under an SVG, and notes pages for a
// print handout. Pure string work; the text comes from back-text.js.
import { backRows } from "./back-text.js";
import { elementBounds } from "./scene.js";

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const f2 = (n) => String(Math.round(n * 100) / 100);
const FONT = "Helvetica, Arial, sans-serif";
const PANEL = Object.freeze({
  light: { bg: "#ffffff", ink: "#1e1e1e", dim: "#868e96", rule: "#ced4da", dot: "#1971c2", dotInk: "#ffffff" },
  dark: { bg: "#1e1e1e", ink: "#e9ecef", dim: "#868e96", rule: "#495057", dot: "#a5d8ff", dotInk: "#1e1e1e" },
});
const VIEWBOX = /\sviewBox\s*=\s*["']\s*(-?[\d.eE+-]+)[\s,]+(-?[\d.eE+-]+)[\s,]+([\d.eE+-]+)[\s,]+([\d.eE+-]+)\s*["']/;

// Words broken to lines no wider than maxChars. Used when no measurer is given.
export function wrapPlain(text, maxChars) {
  const out = [];
  for (const para of String(text ?? "").split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line && line.length + 1 + word.length > maxChars) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
      while (line.length > maxChars) { out.push(line.slice(0, maxChars)); line = line.slice(maxChars); }
    }
    out.push(line);
  }
  return out;
}

// [{ n, x, y }] at each numbered card's top-right corner, in scene units. Cards outside `ids` get none.
export function markerPoints(cards, elements, ids = null) {
  const byId = new Map((Array.isArray(elements) ? elements : []).map((el) => [el.id, el]));
  const allowed = ids ? new Set(ids) : null;
  const out = [];
  for (const c of cards ?? []) {
    const el = byId.get(c.id);
    if (!el || (allowed && !allowed.has(el.id))) continue;
    const b = elementBounds(el);
    out.push({ n: c.n, x: b[2], y: b[1] });
  }
  return out;
}

const rootTag = (svg) => /<svg\b[^>]*>/.exec(svg);
const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1];
const setAttr = (tag, name, value) => {
  const re = new RegExp(`(\\s${name}\\s*=\\s*)(["'])[^"']*\\2`);
  return re.test(tag) ? tag.replace(re, `$1"${value}"`) : tag.replace(/\s*(\/?)>$/, ` ${name}="${value}"$1>`);
};

// The panel as SVG at (x, y), `width` wide: { svg, height }. wrap(text, maxWidth, fontSize) -> string[] of lines.
export function notesPanel(backs, { x = 0, y = 0, width, dark = false, wrap = null } = {}) {
  const rows = backRows(backs);
  if (!rows.length || !(width > 0)) return { svg: "", height: 0 };
  const c = dark ? PANEL.dark : PANEL.light;
  const body = Math.min(28, Math.max(12, width / 90));
  const head = body * 1.15;
  const lead = 1.35;
  const pad = body * 1.25;
  const step = body * 1.1;
  const wrapFn = typeof wrap === "function" ? wrap : (text, w, size) => wrapPlain(text, Math.max(8, Math.floor(w / (size * 0.55))));
  let cy = y + pad;
  const parts = [];
  rows.forEach((row, i) => {
    const size = row.kind === "head" ? head : body;
    const indent = row.kind === "line" ? step * Math.min(3, row.depth) : 0;
    const lines = wrapFn(row.text, width - 2 * pad - indent, size);
    if (row.kind === "head" && i > 0) cy += body * 0.6;
    for (const line of lines) {
      cy += size * lead;
      const fill = row.kind === "more" ? c.dim : c.ink;
      const weight = row.kind === "head" ? ' font-weight="bold"' : "";
      parts.push(`<text x="${f2(x + pad + indent)}" y="${f2(cy - size * 0.28)}" font-family="${FONT}" font-size="${f2(size)}" fill="${fill}"${weight}>${esc(line)}</text>`);
    }
  });
  cy += pad;
  const height = cy - y;
  const rect = `<rect x="${f2(x)}" y="${f2(y)}" width="${f2(width)}" height="${f2(height)}" fill="${c.bg}"/><line x1="${f2(x)}" y1="${f2(y)}" x2="${f2(x + width)}" y2="${f2(y)}" stroke="${c.rule}"/>`;
  return { svg: `<g class="plexus-backs">${rect}${parts.join("")}</g>`, height };
}

// Where scene points land in an exported svg: `origin` is the scene point at the viewBox corner, `spanW` the scene width
// the viewBox covers. Returns the `map` svgWithBacks takes, or null when the svg has no usable viewBox.
export function sceneMap(svg, origin, spanW) {
  const m = rootTag(String(svg ?? ""));
  const vb = m ? VIEWBOX.exec(m[0]) : null;
  if (!vb || !(spanW > 0)) return null;
  const [vx, vy, vw] = vb.slice(1).map(Number);
  return { ox: vx, oy: vy, k: vw / spanW, x0: origin.x, y0: origin.y };
}

// An exported SVG with numbered markers on the fronts and the notes panel below, same width as the picture.
// map: from sceneMap; svgX = ox + (X - x0) * k. Without it only the panel is added.
export function svgWithBacks(svg, backs, { markers = [], map = null, dark = false, wrap = null } = {}) {
  const src = String(svg ?? "");
  const m = rootTag(src);
  if (!m || !backs?.any) return src;
  const tag = m[0];
  const vb = VIEWBOX.exec(tag);
  if (!vb) return src;
  const [vx, vy, vw, vh] = vb.slice(1).map(Number);
  const c = dark ? PANEL.dark : PANEL.light;
  let dots = "";
  if (map) {
    for (const mk of markers) {
      const px = map.ox + (mk.x - map.x0) * map.k;
      const py = map.oy + (mk.y - map.y0) * map.k;
      if (px < vx || px > vx + vw || py < vy || py > vy + vh) continue;
      const r = 9;
      const cx = Math.min(vx + vw - r, Math.max(vx + r, px));
      const cy = Math.min(vy + vh - r, Math.max(vy + r, py));
      dots += `<g class="plexus-back-marker"><circle cx="${f2(cx)}" cy="${f2(cy)}" r="${r}" fill="${c.dot}"/><text x="${f2(cx)}" y="${f2(cy + 3.5)}" font-family="${FONT}" font-size="${mk.n > 9 ? 9 : 11}" font-weight="bold" text-anchor="middle" fill="${c.dotInk}">${mk.n}</text></g>`;
    }
  }
  const panel = notesPanel(backs, { x: vx, y: vy + vh, width: vw, dark, wrap });
  let next = setAttr(tag, "viewBox", `${f2(vx)} ${f2(vy)} ${f2(vw)} ${f2(vh + panel.height)}`);
  const hAttr = /^([\d.]+)(px)?$/.exec(attr(tag, "height") ?? "");
  if (hAttr && vh > 0) next = setAttr(next, "height", `${f2(Number(hAttr[1]) * (vh + panel.height) / vh)}${hAttr[2] ?? ""}`);
  const rest = src.slice(m.index + tag.length);
  const close = rest.lastIndexOf("</svg>");
  if (close < 0) return src;
  return src.slice(0, m.index) + next + rest.slice(0, close) + dots + panel.svg + rest.slice(close);
}

// ---- print handout pages ----

const MM_PER_PT = 25.4 / 72;

// Rows split over pages of w x h mm with `margin`. Returns [rows[]]. Lines are counted by an estimate of how many
// characters fit a line; a page always holds at least one row.
export function paginateBacks(backs, { w, h, margin = 10, pt = 9.5 } = {}) {
  const rows = backRows(backs);
  const lineMm = pt * MM_PER_PT * 1.4;
  const charMm = pt * MM_PER_PT * 0.5;
  const room = Math.max(lineMm, h - 2 * margin);
  const across = Math.max(10, Math.floor((w - 2 * margin) / charMm));
  const pages = [];
  let page = [];
  let used = 0;
  for (const row of rows) {
    const size = row.kind === "head" ? 1.15 : 1;
    const n = Math.max(1, Math.ceil((row.text.length + 4 * row.depth) / across));
    const cost = n * lineMm * size + (row.kind === "head" && page.length ? lineMm * 0.5 : 0);
    if (page.length && used + cost > room) { pages.push(page); page = []; used = 0; }
    page.push(row);
    used += cost;
  }
  if (page.length) pages.push(page);
  return pages;
}

// HTML of one notes page body (inside .pg). Classes come from buildSheetsHtml.
export function backsPageHtml(rows, { margin = 10 } = {}) {
  const body = rows.map((r) => {
    if (r.kind === "head") return `<h2>${esc(r.text)}</h2>`;
    if (r.kind === "more") return `<p class="mo">${esc(r.text)}</p>`;
    return `<p class="d${Math.min(3, Math.round(r.depth))}">${esc(r.text)}</p>`;
  }).join("");
  return `<div class="bk" style="left:${f2(margin)}mm;top:${f2(margin)}mm;right:${f2(margin)}mm;bottom:${f2(margin)}mm">${body}</div>`;
}
