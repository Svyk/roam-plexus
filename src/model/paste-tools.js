import { newElement, removeElement, replaceById } from "./elements.js";
import { parseEmbedRef } from "./embeds.js";
import { urlCard } from "./url-card.js";
import { detectDelimiter } from "./chart-tools.js";
import { FILLS, FONT_SIZE, LINE_HEIGHT, PAD_X, PAD_Y } from "./snapshot.js";
import { placedImage } from "./image-insert.js";

// Paste pack: clipboard text becomes a code block, a link card, linked cards or a grid. Pure: no DOM, no Roam.
export const CODE_FONT_FAMILY = 3; // Cascadia, the editor's monospace face
export const CODE_FONT_SIZE = 16;
export const CODE_PAD = 12;
export const CODE_CHAR_EM = 0.6; // Cascadia: every character is about 0.586 em wide
export const BLOCK_TEXT_MAX = 60;
export const CODE_MAX_LINES = 200;
export const CODE_MAX_CHARS = 20000;
export const CARD_GAP = 24;
export const CARDS_MAX = 200;
export const COLUMNS_MAX = 8;
export const URL_LABEL_MAX = 48;
export const TABLE_MAX_ROWS = 40;
export const TABLE_MAX_COLS = 12;
export const HEADER_FILL = "#e9ecef";
const CODE_FILL = "#f1f3f5";
const CODE_STROKE = "#868e96";
const CELL_MIN_W = 40;

const isNum = Number.isFinite;
const num = (v, d = 0) => (isNum(v) ? v : d);

export class PasteError extends Error {
  constructor(message) { super(message); this.name = "PasteError"; }
}

const splitLines = (text) => String(text ?? "").replace(/\r\n?/g, "\n").split("\n");

function widthOf(measure, line, fontSize) {
  let w = NaN;
  try { w = measure ? measure(line, fontSize) : NaN; } catch { /* estimate below */ }
  return Math.max(1, Math.ceil(isNum(w) ? w : line.length * fontSize * 0.6));
}

// Tabs to two spaces, blank lines at both ends dropped, 200 lines and 20,000 characters at most.
export function cleanCode(text) {
  let lines = splitLines(text).map((l) => l.replace(/\t/g, "  ").replace(/\s+$/, ""));
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  while (lines.length && lines[0] === "") lines.shift();
  let cut = false;
  if (lines.length > CODE_MAX_LINES) { lines = lines.slice(0, CODE_MAX_LINES); cut = true; }
  let out = lines.join("\n");
  if (out.length > CODE_MAX_CHARS) { out = out.slice(0, CODE_MAX_CHARS); cut = true; }
  return { text: out, cut };
}

// One shape with bound text. `look` = { fill, stroke, strokeWidth, roughness, rounded }.
function boundBox({ x, y, width, height, link = null, look, label, group, newId }) {
  const rect = newElement("rectangle", {
    x, y, width, height, strokeWidth: look.strokeWidth ?? 2, roughness: look.roughness ?? 1, fillStyle: "solid",
    backgroundColor: look.fill ?? "transparent", ...(look.stroke ? { strokeColor: look.stroke } : {}),
    ...(look.rounded ? {} : { roundness: null }), link, ...(group ? { groupIds: [group] } : {}),
  }, { newId });
  if (!label.text) return { rect, text: null };
  const text = newElement("text", {
    x: x + label.dx, y: y + label.dy, width: label.width, height: label.height, text: label.text, originalText: label.text,
    fontSize: label.fontSize, fontFamily: label.fontFamily, textAlign: label.textAlign, verticalAlign: label.verticalAlign,
    lineHeight: LINE_HEIGHT, containerId: rect.id, roughness: 0, ...(group ? { groupIds: [group] } : {}),
  }, { newId });
  rect.boundElements = [{ id: text.id, type: "text" }];
  return { rect, text };
}

// Code block: one rounded rectangle, text inside as bound text. Centred on `center`.
export function codeBlockElements({ text, center = { x: 0, y: 0 }, newId } = {}) {
  const { text: body, cut } = cleanCode(text);
  if (!body.trim()) throw new PasteError("Nothing to paste");
  const lines = body.split("\n");
  const textW = Math.max(1, Math.ceil(Math.max(...lines.map((l) => [...l].length)) * CODE_FONT_SIZE * CODE_CHAR_EM));
  const textH = Math.ceil(lines.length * CODE_FONT_SIZE * LINE_HEIGHT);
  const width = textW + CODE_PAD * 2;
  const height = textH + CODE_PAD * 2;
  const { rect, text: t } = boundBox({
    x: num(center.x) - width / 2, y: num(center.y) - height / 2, width, height, newId,
    look: { fill: CODE_FILL, stroke: CODE_STROKE, strokeWidth: 1, roughness: 0, rounded: true },
    label: { text: body, dx: CODE_PAD, dy: CODE_PAD, width: textW, height: textH, fontSize: CODE_FONT_SIZE, fontFamily: CODE_FONT_FAMILY, textAlign: "left", verticalAlign: "top" },
  });
  return { elements: [rect, t], cut };
}

// Code as a picture: an SVG with one monospace line per code line on a light card. The source text rides along in
// customData so the picture can be turned back into text.
export const CODE_IMAGE_KEY = "plexusCode";
const IMG_FONT = 14;
const IMG_CHAR = 8.4;
const IMG_LINE = 20;
const IMG_PAD = 16;
const xmlEscape = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function codeImageSvg(text) {
  const { text: body, cut } = cleanCode(text);
  if (!body.trim()) throw new PasteError("Nothing to paste");
  const lines = body.split("\n");
  if (cut) lines.push("…");
  const width = Math.ceil(Math.max(...lines.map((l) => [...l].length)) * IMG_CHAR) + IMG_PAD * 2;
  const height = lines.length * IMG_LINE + IMG_PAD * 2;
  const rows = lines.map((l, i) => `<text x="${IMG_PAD}" y="${IMG_PAD + i * IMG_LINE + 15}" xml:space="preserve">${xmlEscape(l)}</text>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="6" fill="#f8f9fa" stroke="#dee2e6"/>`
    + `<g font-family="Menlo, Consolas, 'Courier New', monospace" font-size="${IMG_FONT}" fill="#212529">${rows}</g></svg>`;
  return { svg, width, height, body, cut };
}

export function codeImageElement({ id, fileId, center = { x: 0, y: 0 }, width, height, source } = {}) {
  if (!id || !fileId || !isNum(width) || !isNum(height)) return null;
  const el = placedImage({ elementId: id, fileId, url: "x", x: num(center.x) - width / 2, y: num(center.y) - height / 2, width, height });
  el.crop = null;
  el.index = null;
  el.customData = { [CODE_IMAGE_KEY]: { source: String(source ?? "") } };
  return el;
}

// The source text kept on a code picture, or null for any other element.
export function codeImageSource(el) {
  if (!el || el.type !== "image" || el.isDeleted) return null;
  const src = el.customData?.[CODE_IMAGE_KEY]?.source;
  return typeof src === "string" && src ? src : null;
}

// "https://host/path" -> the normalised URL, else null. Only http and https.
export function parseHttpUrl(value) {
  const s = String(value ?? "").trim();
  if (!s || /\s/.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
}

// Host plus a shortened path, 48 characters at most.
export function urlLabel(url) {
  let u;
  try { u = new URL(url); } catch { return String(url ?? "").slice(0, URL_LABEL_MAX); }
  const path = `${u.pathname === "/" ? "" : u.pathname}${u.search}`;
  const full = `${u.host.replace(/^www\./, "")}${path}`;
  return full.length > URL_LABEL_MAX ? `${full.slice(0, URL_LABEL_MAX - 1).trimEnd()}…` : full;
}

function cardGeometry(textLines, measure) {
  const widest = Math.max(1, ...textLines.map((l) => widthOf(measure, l, FONT_SIZE)));
  const textH = Math.max(1, Math.ceil(textLines.length * FONT_SIZE * LINE_HEIGHT));
  return { textW: widest, textH, width: widest + PAD_X * 2, height: textH + PAD_Y * 2 };
}

function cardAt({ title, link, x, y, width, height, geo, rounded, fill, newId }) {
  const { rect, text } = boundBox({
    x, y, width, height, link, newId,
    look: { fill, strokeWidth: 2, roughness: 1, rounded },
    label: { text: title, dx: (width - geo.textW) / 2, dy: (height - geo.textH) / 2, width: geo.textW, height: geo.textH, fontSize: FONT_SIZE, fontFamily: 5, textAlign: "center", verticalAlign: "middle" },
  });
  return [rect, text];
}

// One link card centred on `center`. The text is the title, else host plus a short path.
// Carries customData.plexus.embed (and urlTitle separately so ] or ) never break parsing) so view/embeds.js renders
// the local zero-network rich URL card (monogram, domain, path, Copy/Open).
export function urlCardElements({ url, title = "", center = { x: 0, y: 0 }, measure, newId } = {}) {
  const href = parseHttpUrl(url);
  if (!href) throw new PasteError("That is not a web address");
  const cleanTitle = String(title ?? "").replace(/\s+/g, " ").trim();
  const parsed = urlCard(href);
  const shown = cleanTitle || urlLabel(href) || parsed?.title || href;
  const rawGeo = cardGeometry([shown], measure);
  const geo = { ...rawGeo, width: Math.max(rawGeo.width, 240), height: Math.max(rawGeo.height, 96) };
  const elements = cardAt({
    title: shown, link: href, x: num(center.x) - geo.width / 2, y: num(center.y) - geo.height / 2, width: geo.width, height: geo.height,
    geo, rounded: true, fill: FILLS.center, newId,
  });
  if (elements[0]) {
    elements[0] = {
      ...elements[0],
      customData: {
        ...(elements[0].customData ?? {}),
        plexus: {
          ...(elements[0].customData?.plexus ?? {}),
          embed: href,
          ...(cleanTitle ? { urlTitle: cleanTitle } : {}),
        },
      },
    };
  }
  return { elements };
}

export const URL_PASTE_MODES = Object.freeze(["card", "text", "ask"]);

// The pasteUrl setting as one of card, text or ask; anything else means ask.
export const urlPasteMode = (value) => (URL_PASTE_MODES.includes(value) ? value : "ask");

// Swaps a link card (the ids of its box and label) for another element built at the card's centre. Returns the next
// scene and the id to select, or null when the card is gone (undone or deleted) or locked. Nothing is mutated.
export function swapCardForElement(current, ids, build) {
  const want = new Set(ids ?? []);
  const list = Array.isArray(current) ? current : [];
  const gone = new Map();
  let box = null;
  for (const el of list) {
    if (!el || !want.has(el.id)) continue;
    if (el.isDeleted || el.locked) return null;
    gone.set(el.id, removeElement(el));
    if (!el.containerId) box = el;
  }
  if (!box || gone.size !== want.size) return null;
  const replacement = build({ x: num(box.x) + num(box.width) / 2, y: num(box.y) + num(box.height) / 2 });
  if (!replacement) return null;
  return { next: replaceById(list, gone, [replacement]), select: [replacement.id] };
}

// One line -> { title, link }. List markers go first; an exact [[Page]] or ((uid)) becomes a link.
export function parseCardLine(line) {
  const t = String(line ?? "").replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "").trim();
  if (!t) return null;
  const ref = /^(\[\[.+\]\]|\(\([A-Za-z0-9_-]{9}\)\))$/.test(t) ? parseEmbedRef(t) : null;
  if (ref && (ref.kind === "page" || ref.kind === "block")) return { title: ref.kind === "page" ? ref.title : t, link: ref.ref };
  return { title: t, link: null };
}

// First line of a block's text, whitespace collapsed, 60 characters at most. null when there is nothing to show.
export function blockCardTitle(string) {
  if (typeof string !== "string") return null;
  const first = string.split(/\r?\n/).map((l) => l.replace(/\s+/g, " ").trim()).find(Boolean);
  if (!first) return null;
  const chars = [...first];
  return chars.length > BLOCK_TEXT_MAX ? `${chars.slice(0, BLOCK_TEXT_MAX - 1).join("").trimEnd()}…` : first;
}

export function cardRows(text, blockText = null) {
  const rows = [];
  for (const line of splitLines(text)) {
    const row = parseCardLine(line);
    if (!row) continue;
    if (blockText && row.link?.startsWith("((")) {
      let shown = null;
      try { shown = blockCardTitle(blockText(row.link.slice(2, -2))); } catch { shown = null; }
      if (shown) row.title = shown;
    }
    rows.push(row);
  }
  const cut = rows.length > CARDS_MAX;
  return { rows: cut ? rows.slice(0, CARDS_MAX) : rows, cut };
}

export const clampColumns = (v) => Math.min(COLUMNS_MAX, Math.max(1, Math.round(num(Number(v), 1)) || 1));

// Grid of cards, one per line. Column width = widest card; gap 24. Centred on `center`.
export function cardsGrid({ text, columns = 1, center = { x: 0, y: 0 }, measure, newId, blockText = null } = {}) {
  const { rows, cut } = cardRows(text, blockText);
  if (!rows.length) throw new PasteError("Nothing to paste");
  const cols = Math.min(clampColumns(columns), rows.length);
  const items = rows.map((r) => ({ ...r, geo: cardGeometry([r.title], measure) }));
  const colW = Array.from({ length: cols }, () => 0);
  const rowH = [];
  items.forEach((it, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colW[c] = Math.max(colW[c], it.geo.width);
    rowH[r] = Math.max(rowH[r] ?? 0, it.geo.height);
  });
  const sum = (a, n) => a.slice(0, n).reduce((s, v) => s + v, 0);
  const totalW = sum(colW, cols) + CARD_GAP * (cols - 1);
  const totalH = sum(rowH, rowH.length) + CARD_GAP * (rowH.length - 1);
  const x0 = num(center.x) - totalW / 2;
  const y0 = num(center.y) - totalH / 2;
  const elements = [];
  items.forEach((it, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    elements.push(...cardAt({
      title: it.title, link: it.link, x: x0 + sum(colW, c) + CARD_GAP * c, y: y0 + sum(rowH, r) + CARD_GAP * r,
      width: colW[c], height: it.geo.height, geo: it.geo, rounded: false, fill: it.link ? FILLS.north : FILLS.siblings, newId,
    }));
  });
  return { elements, cut };
}

function splitCells(line, delim) {
  if (!delim) return [line.trim()];
  const cells = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delim) { cells.push(cur.trim()); cur = ""; } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

const isSeparatorRow = (cells) => cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
const isNumberish = (c) => /^[-+]?[$€£]?\d[\d,.\s]*%?$/.test(c.trim());

// Text -> { rows: string[][], header: boolean }. Markdown table, tab, comma or semicolon separated.
// chart-tools parseTable is not reused: it needs numbers, caps rows at 400 and returns series, not cells.
export function parseGrid(text, headerMode = "auto") {
  const lines = splitLines(text).filter((l) => l.trim() !== "");
  if (!lines.length) throw new PasteError("Nothing to paste");
  const piped = lines.filter((l) => l.trim().startsWith("|")).length;
  const markdown = piped > 0 && piped >= lines.length - 1;
  let rows;
  let sawSeparator = false;
  if (markdown) {
    rows = [];
    for (const l of lines) {
      let t = l.trim();
      if (t.startsWith("|")) t = t.slice(1);
      if (t.endsWith("|")) t = t.slice(0, -1);
      const cells = t.split("|").map((c) => c.trim());
      if (isSeparatorRow(cells)) { sawSeparator = true; continue; }
      rows.push(cells);
    }
  } else {
    const delim = detectDelimiter(lines);
    rows = lines.map((l) => splitCells(l, delim));
  }
  if (!rows.length) throw new PasteError("Nothing to paste");
  const width = Math.max(...rows.map((r) => r.length));
  rows = rows.map((r) => [...r, ...Array(width - r.length).fill("")]);
  let header = false;
  if (headerMode === "yes" || headerMode === true) header = rows.length > 1;
  else if (headerMode === "auto" && rows.length > 1) {
    const first = rows[0];
    const firstText = first.some((c) => c !== "") && first.every((c) => c === "" || !isNumberish(c));
    const later = rows.slice(1).some((r) => r.some((c) => isNumberish(c)));
    header = sawSeparator || (firstText && later);
  }
  return { rows, header };
}

// One rectangle per cell with bound text; all share one group id. Capped at 40 rows by 12 columns.
export function tableElements({ text, header = "auto", center = { x: 0, y: 0 }, measure, newId } = {}) {
  const parsed = parseGrid(text, header);
  const cut = parsed.rows.length > TABLE_MAX_ROWS || parsed.rows[0].length > TABLE_MAX_COLS;
  const rows = parsed.rows.slice(0, TABLE_MAX_ROWS).map((r) => r.slice(0, TABLE_MAX_COLS));
  const cols = rows[0].length;
  const cells = rows.map((r) => r.map((c) => ({ text: c, geo: cardGeometry([c], measure), empty: c === "" })));
  const colW = Array.from({ length: cols }, (_, c) => Math.max(CELL_MIN_W, ...cells.map((r) => (r[c].empty ? 0 : r[c].geo.width))));
  const rowH = cells.map((r) => Math.max(FONT_SIZE * LINE_HEIGHT + PAD_Y * 2, ...r.map((cell) => (cell.empty ? 0 : cell.geo.height))));
  const totalW = colW.reduce((a, b) => a + b, 0);
  const totalH = rowH.reduce((a, b) => a + b, 0);
  const x0 = num(center.x) - totalW / 2;
  const group = String(newId());
  const elements = [];
  let y = num(center.y) - totalH / 2;
  cells.forEach((r, ri) => {
    let x = x0;
    r.forEach((cell, ci) => {
      const { rect, text: t } = boundBox({
        x, y, width: colW[ci], height: rowH[ri], newId, group,
        look: { fill: parsed.header && ri === 0 ? HEADER_FILL : "transparent", strokeWidth: 1, roughness: 0, rounded: false },
        label: { text: cell.empty ? "" : cell.text, dx: (colW[ci] - cell.geo.textW) / 2, dy: (rowH[ri] - cell.geo.textH) / 2, width: cell.geo.textW, height: cell.geo.textH, fontSize: FONT_SIZE, fontFamily: 5, textAlign: "center", verticalAlign: "middle" },
      });
      elements.push(rect);
      if (t) elements.push(t);
      x += colW[ci];
    });
    y += rowH[ri];
  });
  return { elements, cut, header: parsed.header, rows: rows.length, cols };
}
