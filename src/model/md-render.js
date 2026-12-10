// A Roam block tree drawn as an SVG picture: text, tspans, rects and lines only. No foreignObject, because Chromium
// taints a canvas that draws one and PNG export and drawing thumbnails would break. Pure: the caller passes the
// measurer and resolves block references.

export const MD_FONT = '-apple-system, "Segoe UI", Helvetica, Arial, sans-serif';
export const MD_MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
export const MD_LINE_CAP = 200;
export const MD_WIDTH = 500;
export const MD_STYLES = ["plain", "card"];

const PAD = 12;
const SIZE = 14;
const LINE = 1.45;
const INDENT = 18;
const BLOCK_GAP = 2;
const HEADING = { 1: 22, 2: 18, 3: 16 };
const REF_DEPTH = 2;

export const MD_PALETTES = Object.freeze({
  light: Object.freeze({ text: "#1e1e1e", muted: "#868e96", accent: "#1971c2", bg: "transparent", highlight: "#ffec99", code: "#f1f3f5", card: "#ffffff", border: "#dee2e6" }),
  dark: Object.freeze({ text: "#e9ecef", muted: "#909296", accent: "#74c0fc", bg: "transparent", highlight: "#5c4d00", code: "#2c2e33", card: "#1e1e1e", border: "#373a40" }),
});

const MARKS = { "**": "b", __: "i", "^^": "h", "~~": "s" };
const REF_RE = /^\(\(([A-Za-z0-9_-]{1,64})\)\)/;
const TAG_RE = /^#([^\s#[\](){}"',;!?]+)/;

const styleKey = (st) => `${st.b ? 1 : 0}${st.i ? 1 : 0}${st.h ? 1 : 0}${st.s ? 1 : 0}${st.code ? 1 : 0}${st.link ? 1 : 0}${st.u ? 1 : 0}${st.muted ? 1 : 0}`;

// Index of the close marker that matches the open marker at i, nesting counted; -1 when there is none.
function matchClose(str, i, open, close) {
  let depth = 0;
  let j = i;
  while (j < str.length) {
    if (str.startsWith(open, j)) { depth++; j += open.length; continue; }
    if (str.startsWith(close, j)) {
      depth--;
      if (depth === 0) return j;
      j += close.length;
      continue;
    }
    j++;
  }
  return -1;
}

const stripBrackets = (s) => s.replace(/\[\[|\]\]/g, "");

// [label](target) starting at i: { label, end } or null. The target may hold ((uid)) or [[page]].
function labelLinkAt(str, i) {
  if (str[i] !== "[") return null;
  let depth = 0;
  let j = i;
  for (; j < str.length; j++) {
    if (str[j] === "[") depth++;
    else if (str[j] === "]") { depth--; if (depth === 0) break; }
  }
  if (j >= str.length || str[j + 1] !== "(") return null;
  const label = str.slice(i + 1, j);
  let k = j + 1;
  depth = 0;
  for (; k < str.length; k++) {
    if (str[k] === "(") depth++;
    else if (str[k] === ")") { depth--; if (depth === 0) break; }
  }
  if (k >= str.length) return null;
  return { label, end: k + 1 };
}

// A formula starting at i: $$tex$$, or $tex$ when the tex has no space at either end, no line break, and the closing $
// is not followed by a digit (so "$5 and $6" stays text). { tex, end, double } or null.
export function mathAt(str, i) {
  if (str[i] !== "$") return null;
  if (str[i + 1] === "$") {
    const end = str.indexOf("$$", i + 2);
    if (end <= i + 2) return null;
    const tex = str.slice(i + 2, end).trim();
    return tex ? { tex, end: end + 2, double: true } : null;
  }
  const first = str[i + 1];
  if (!first || /\s|\$/.test(first)) return null;
  for (let j = i + 2; j < str.length && j < i + 1000; j++) {
    const ch = str[j];
    if (ch === "\n") return null;
    if (ch !== "$") continue;
    if (/\s/.test(str[j - 1]) || /\d/.test(str[j + 1] ?? "")) continue;
    return { tex: str.slice(i + 1, j), end: j + 1, double: false };
  }
  return null;
}

const usableMath = (m) => !!m && typeof m.svg === "string" && Number(m.width) > 0 && Number(m.height) > 0 && Number.isFinite(Number(m.width)) && Number.isFinite(Number(m.height));

function componentToken(inner) {
  const name = stripBrackets(String(inner).trim()).split(/[:\s]/)[0] || "";
  if (name === "TODO") return "☐";
  if (name === "DONE") return "☑";
  return `{{${name}}}`;
}

// Roam inline marks to styled runs [{ text, st }]. Adjacent runs with the same style are merged.
export function parseInline(input, opts = {}, base = {}, out = [], depth = 0) {
  const str = String(input ?? "");
  let buf = "";
  const push = (text, st) => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last && !last.math && styleKey(last.st) === styleKey(st)) last.text += text;
    else out.push({ text, st });
  };
  const flush = () => { push(buf, base); buf = ""; };
  let i = 0;
  while (i < str.length) {
    const c = str[i];
    const two = str.slice(i, i + 2);
    if (c === "`") {
      const end = str.indexOf("`", i + 1);
      if (end > i + 1) { flush(); push(str.slice(i + 1, end), { ...base, code: true }); i = end + 1; continue; }
    }
    // Formulas: only when the caller can draw them; otherwise the $ signs stay ordinary text.
    if (c === "$" && typeof opts.math === "function") {
      const m = mathAt(str, i);
      if (m) {
        flush();
        const display = depth === 0 && m.double && !str.slice(0, i).trim() && !str.slice(m.end).trim();
        let got = null;
        try { got = opts.math(m.tex, { display, size: opts.size ?? SIZE }); } catch { got = null; }
        if (usableMath(got)) out.push({ text: m.tex, st: { ...base, math: true }, math: got });
        else push(str.slice(i, m.end), base);
        i = m.end;
        continue;
      }
    }
    if (MARKS[two]) {
      const end = str.indexOf(two, i + 2);
      if (end > i + 2) { flush(); parseInline(str.slice(i + 2, end), opts, { ...base, [MARKS[two]]: true }, out, depth); i = end + 2; continue; }
    }
    if (two === "[[") {
      const end = matchClose(str, i, "[[", "]]");
      if (end > i) { flush(); push(stripBrackets(str.slice(i + 2, end)), { ...base, link: true }); i = end + 2; continue; }
    }
    if (c === "#" && (i === 0 || /[\s(]/.test(str[i - 1]))) {
      if (str.startsWith("#[[", i)) {
        const end = matchClose(str, i + 1, "[[", "]]");
        if (end > i) { flush(); push(`#${stripBrackets(str.slice(i + 3, end))}`, { ...base, link: true }); i = end + 2; continue; }
      } else {
        const m = TAG_RE.exec(str.slice(i, i + 200));
        if (m) {
          const tag = m[1].replace(/[.:]+$/, "");
          if (tag) { flush(); push(`#${tag}`, { ...base, link: true }); i += tag.length + 1; continue; }
        }
      }
    }
    if (two === "((") {
      const m = REF_RE.exec(str.slice(i, i + 70));
      if (m) {
        flush();
        let text = null;
        if (depth < REF_DEPTH && typeof opts.resolveRef === "function") {
          try { text = opts.resolveRef(m[1]); } catch { text = null; }
        }
        if (typeof text === "string") parseInline(text, opts, base, out, depth + 1);
        else push(`((${m[1]}))`, { ...base, muted: true });
        i += m[0].length;
        continue;
      }
    }
    if (two === "{{") {
      const end = matchClose(str, i, "{{", "}}");
      if (end > i) { flush(); push(componentToken(str.slice(i + 2, end)), { ...base, muted: true }); i = end + 2; continue; }
    }
    if (two === "![") {
      const m = labelLinkAt(str, i + 1);
      if (m) { flush(); push("image", { ...base, muted: true }); i = m.end; continue; }
    }
    if (c === "[") {
      const m = labelLinkAt(str, i);
      if (m) { flush(); parseInline(m.label, opts, { ...base, link: true, u: true }, out, depth); i = m.end; continue; }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

export function fontOf(st, size, bold = false, family = MD_FONT) {
  const px = st.code ? Math.round(size * 9) / 10 : size;
  return `${st.i ? "italic " : ""}${st.b || bold ? "bold " : ""}${px}px ${st.code ? MD_MONO : family}`;
}

// Greedy word wrap of runs into lines of positioned segments. "\n" forces a break; a word wider than the line is
// broken between characters.
export function wrapRuns(runs, { width, size = SIZE, bold = false, measure, family = MD_FONT }) {
  const avail = Math.max(20, width);
  const lines = [];
  let line = { segs: [], w: 0 };
  const cache = new Map();
  const wOf = (text, st) => {
    const font = fontOf(st, size, bold, family);
    const key = `${font}\u0000${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      w = Number(measure(text, font));
      if (!Number.isFinite(w) || w < 0) w = text.length * size * 0.55;
      cache.set(key, w);
    }
    return w;
  };
  const add = (text, st, w, math) => {
    const last = line.segs[line.segs.length - 1];
    if (!math && last && !last.math && styleKey(last.st) === styleKey(st)) { last.text += text; last.w += w; } else line.segs.push(math ? { text, st, x: line.w, w, math } : { text, st, x: line.w, w });
    line.w += w;
  };
  const newLine = () => { lines.push(line); line = { segs: [], w: 0 }; };
  let word = [];
  let space = null;
  const placeWord = () => {
    if (!word.length) return;
    const total = word.reduce((s, p) => s + p.w, 0);
    const gap = line.segs.length && space ? space.w : 0;
    if (line.segs.length && line.w + gap + total > avail) newLine();
    else if (gap) add(space.text, space.st, space.w);
    if (total > avail) {
      for (const p of word) {
        if (p.math) {
          if (line.segs.length && line.w + p.w > avail) newLine();
          add(p.text, p.st, p.w, p.math);
          continue;
        }
        for (const ch of Array.from(p.text)) {
          const cw = wOf(ch, p.st);
          if (line.segs.length && line.w + cw > avail) newLine();
          add(ch, p.st, cw);
        }
      }
    } else for (const p of word) add(p.text, p.st, p.w, p.math);
    word = [];
    space = null;
  };
  for (const run of runs) {
    if (run.math) { word.push({ text: run.text, st: run.st, w: Number(run.math.width), math: run.math }); continue; }
    for (const piece of String(run.text).split(/(\n|[ \t]+)/)) {
      if (!piece) continue;
      if (piece === "\n") { placeWord(); space = null; newLine(); continue; }
      if (/^[ \t]+$/.test(piece)) {
        placeWord();
        if (!space) space = { text: " ", st: run.st, w: wOf(" ", run.st) };
        continue;
      }
      word.push({ text: piece, st: run.st, w: wOf(piece, run.st) });
    }
  }
  placeWord();
  lines.push(line);
  return lines;
}

const num = (v) => String(Math.round(v * 100) / 100);
const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;

export function escapeXml(text) {
  return String(text ?? "").replace(INVALID_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function blockRuns(string, opts) {
  const s = String(string ?? "");
  const fence = /^```[^\n]*\n?([\s\S]*?)\n?```\s*$/.exec(s);
  if (fence) return [{ text: fence[1], st: { code: true } }];
  return parseInline(s, opts);
}

export const MD_CSS_MAX = 2000;

// CSS for the <style> inside the picture. Comments and backslash escapes go first so nothing can be spelled around the
// filter; then url(, @import, expression(, image-set(, -moz-binding and javascript: are removed until none is left.
const FORBIDDEN_CSS = /url\s*\(|@import|expression\s*\(|image-set\s*\(|-moz-binding|javascript\s*:|behavior\s*:/gi;
export function sanitizeCss(input) {
  let css = String(input ?? "").slice(0, MD_CSS_MAX * 2);
  css = css.replace(/\/\*[\s\S]*?(\*\/|$)/g, "").replace(/\\/g, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  let prev;
  do { prev = css; css = css.replace(FORBIDDEN_CSS, ""); } while (css !== prev);
  return css.slice(0, MD_CSS_MAX).trim();
}

const TABLE_RE = /^\{\{\s*(?:\[\[table\]\]|table)\s*\}\}$/i;
const TABLE_COLS = 12;
const CELL_PAD = 6;

export const isTableBlock = (node) => TABLE_RE.test(String(node?.string ?? "").trim()) && Array.isArray(node?.children) && node.children.length > 0;

// A Roam table: each child of the table block is a row; a row's cells run down its first-child chain.
export function tableCells(node) {
  const rows = [];
  for (const row of Array.isArray(node?.children) ? node.children : []) {
    const cells = [];
    for (let cell = row; cell && typeof cell === "object" && cells.length < TABLE_COLS; cell = Array.isArray(cell.children) ? cell.children[0] : null) cells.push(cell);
    rows.push(cells);
  }
  return rows;
}

// A formula's own SVG placed as a nested <svg> at (x, y, w, h). Its ids get a prefix so two formulas never share one.
export function nestFormula(svg, { x, y, w, h, prefix }) {
  let s = String(svg ?? "").replace(/<\?xml[^>]*>/g, "").replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "").trim();
  const open = /<svg\b[^>]*>/i.exec(s);
  if (!open) return "";
  const attrs = open[0].slice(4, -1).replace(/\/\s*$/, "").replace(/\s(?:width|height|x|y|style)\s*=\s*("[^"]*"|'[^']*')/gi, "");
  s = `<svg x="${num(x)}" y="${num(y)}" width="${num(w)}" height="${num(h)}"${attrs}>${s.slice(open.index + open[0].length)}`;
  return s.replace(/\sid="([^"]+)"/g, ` id="${prefix}$1"`).replace(/(href\s*=\s*")#/g, `$1#${prefix}`).replace(/url\(#/g, `url(#${prefix}`);
}

// Every formula the tree shows, as { tex, display, size }: what a caller renders before drawing. Refs are followed.
export function mathIn(tree, { resolveRef, size = SIZE } = {}) {
  const out = [];
  const seen = new Set();
  const math = (tex, { display, size: s }) => {
    const key = `${display ? 1 : 0}|${s}|${tex}`;
    if (!seen.has(key)) { seen.add(key); out.push({ tex, display, size: s }); }
    return null;
  };
  const walk = (node, depth) => {
    if (!node || typeof node !== "object" || depth > MD_TREE_WALK) return;
    const heading = HEADING[node.heading] ? Number(node.heading) : 0;
    blockRuns(node.string, { resolveRef, math, size: heading ? headingSize(heading, size) : size });
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child, depth + 1);
  };
  walk(tree, 0);
  return out;
}

const MD_TREE_WALK = 64;
const headingSize = (heading, base) => (base === SIZE ? HEADING[heading] : Math.round((HEADING[heading] * base) / SIZE));

// { svg, width, height, lines, capped, math } for a tree { string, heading, children }.
// Look options: fontFamily, size, padding, radius, border ("none" | "thin" | "card", else from style), css.
// math(tex, { display, size }) -> { svg, width, height } | null draws formulas; without it they stay text.
export function renderBlockSvg(tree, opts = {}) {
  const width = Math.max(120, Math.round(Number(opts.width) || MD_WIDTH));
  const style = opts.style === "card" ? "card" : "plain";
  const border = ["none", "thin", "card"].includes(opts.border) ? opts.border : style === "card" ? "card" : "none";
  const explicit = opts.border !== undefined;
  const family = typeof opts.fontFamily === "string" && opts.fontFamily ? opts.fontFamily : MD_FONT;
  const fit = (v, lo, hi, d) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, Number(v))) : d);
  const SZ = fit(opts.size, 8, 64, SIZE);
  const PADDING = fit(opts.padding, 0, 64, PAD);
  const radius = fit(opts.radius, 0, 32, 8);
  const pal = { ...(opts.theme === "dark" ? MD_PALETTES.dark : MD_PALETTES.light) };
  for (const key of ["text", "muted", "accent", "bg", "highlight"]) if (typeof opts[key] === "string" && opts[key]) pal[key] = opts[key];
  // Every colour goes into an attribute, so each is escaped once here.
  for (const key of Object.keys(pal)) pal[key] = escapeXml(pal[key]);
  const measure = typeof opts.measure === "function" ? opts.measure : (text, font) => String(text).length * (parseFloat(/(\d+(\.\d+)?)px/.exec(font)?.[1]) || SIZE) * 0.55;
  const mathFn = typeof opts.math === "function" ? opts.math : null;
  const inline = (size) => ({ resolveRef: opts.resolveRef, math: mathFn ?? undefined, size });
  const cap = MD_LINE_CAP;
  const rows = [];
  let count = 0;
  let capped = false;
  let y = PADDING;
  const lineH = (line, size) => {
    let h = size * LINE;
    for (const seg of line.segs) if (seg.math) h = Math.max(h, Number(seg.math.height) + 4);
    return h;
  };
  const table = (node, depth) => {
    const grid = tableCells(node);
    const ncol = Math.max(1, ...grid.map((r) => r.length));
    const x0 = PADDING + depth * INDENT;
    const colW = Math.max(24, (width - PADDING - x0) / ncol);
    grid.forEach((cells, r) => {
      if (capped) return;
      const laid = [];
      let h = 0;
      for (let c = 0; c < ncol; c++) {
        const cell = cells[c];
        const lines = cell ? wrapRuns(blockRuns(cell.string, inline(SZ)), { width: colW - CELL_PAD * 2, size: SZ, bold: r === 0, measure, family }) : [];
        const sized = lines.map((line) => ({ line, lh: lineH(line, SZ) }));
        laid.push(sized);
        h = Math.max(h, sized.reduce((s, l) => s + l.lh, 0));
      }
      const lines = Math.max(1, ...laid.map((l) => l.length));
      if (count + lines > cap) { capped = true; return; }
      count += lines;
      const rowH = Math.max(SZ * LINE, h) + CELL_PAD * 2;
      rows.push({ kind: "table", x0, top: y, colW, h: rowH, cells: laid, size: SZ, bold: r === 0 });
      y += rowH;
    });
  };
  const walk = (node, depth) => {
    if (capped || !node || typeof node !== "object") return;
    if (isTableBlock(node)) {
      table(node, depth);
      if (!capped) y += BLOCK_GAP;
      return;
    }
    const heading = HEADING[node.heading] ? Number(node.heading) : 0;
    const size = heading ? headingSize(heading, SZ) : SZ;
    const x0 = PADDING + depth * INDENT;
    const lines = wrapRuns(blockRuns(node.string, inline(size)), { width: width - PADDING - x0, size, bold: !!heading, measure, family });
    lines.forEach((line, k) => {
      if (capped) return;
      if (count >= cap) { capped = true; return; }
      const lh = lineH(line, size);
      rows.push({ line, x0, top: y, size, lh, bold: !!heading, bullet: depth > 0 && k === 0 });
      count++;
      y += lh;
    });
    if (capped) return;
    y += BLOCK_GAP;
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child, depth + 1);
  };
  walk(tree, 0);
  if (capped) {
    rows.push({ line: { segs: [{ text: "…", st: { muted: true }, x: 0, w: SZ }], w: SZ }, x0: PADDING, top: y, size: SZ, lh: SZ * LINE, bold: false, bullet: false });
    count++;
    y += SZ * LINE;
  }
  const height = Math.max(Math.ceil(y + PADDING - (rows.length && !capped ? BLOCK_GAP : 0)), PADDING * 2 + Math.ceil(SZ * LINE));
  const parts = [];
  let formulas = 0;
  const hasBg = pal.bg && pal.bg !== "transparent";
  if (border === "card") parts.push(`<rect x="0.5" y="0.5" width="${num(width - 1)}" height="${num(height - 1)}" rx="${num(radius)}" fill="${explicit && hasBg ? pal.bg : pal.card}" stroke="${pal.border}"/>`);
  else if (border === "thin") parts.push(`<rect x="0.5" y="0.5" width="${num(width - 1)}" height="${num(height - 1)}" rx="${num(radius)}" fill="${hasBg ? pal.bg : "none"}" stroke="${pal.border}"/>`);
  else if (hasBg) parts.push(`<rect x="0" y="0" width="${width}" height="${height}"${explicit && radius ? ` rx="${num(radius)}"` : ""} fill="${pal.bg}"/>`);
  const drawLine = (line, x0, top, size, lh, bold) => {
    const base = top + (lh - size) / 2 + size * 0.82;
    const boxH = size * 1.25;
    const boxY = top + (lh - boxH) / 2;
    const tspans = [];
    const marks = [];
    for (const seg of line.segs) {
      const sx = x0 + seg.x;
      const st = seg.st;
      if (seg.math) {
        const h = Number(seg.math.height);
        marks.push(nestFormula(seg.math.svg, { x: sx, y: top + (lh - h) / 2, w: seg.w, h, prefix: `f${++formulas}-` }));
        continue;
      }
      const fill = st.muted ? pal.muted : st.link ? pal.accent : pal.text;
      if (st.h) parts.push(`<rect x="${num(sx)}" y="${num(boxY)}" width="${num(seg.w)}" height="${num(boxH)}" rx="2" fill="${pal.highlight}"/>`);
      if (st.code) parts.push(`<rect x="${num(sx - 1)}" y="${num(boxY)}" width="${num(seg.w + 2)}" height="${num(boxH)}" rx="3" fill="${pal.code}"/>`);
      const attrs = [`x="${num(sx)}"`];
      if (st.b || bold) attrs.push('font-weight="bold"');
      if (st.i) attrs.push('font-style="italic"');
      if (st.code) attrs.push(`font-family="${escapeXml(MD_MONO)}" font-size="${num(Math.round(size * 9) / 10)}"`);
      if (fill !== pal.text) attrs.push(`fill="${fill}"`);
      tspans.push(`<tspan ${attrs.join(" ")}>${escapeXml(seg.text)}</tspan>`);
      if (st.s) marks.push(`<line x1="${num(sx)}" y1="${num(base - size * 0.3)}" x2="${num(sx + seg.w)}" y2="${num(base - size * 0.3)}" stroke="${fill}" stroke-width="1"/>`);
      if (st.u) marks.push(`<line x1="${num(sx)}" y1="${num(base + 2)}" x2="${num(sx + seg.w)}" y2="${num(base + 2)}" stroke="${fill}" stroke-width="1"/>`);
    }
    if (tspans.length) parts.push(`<text y="${num(base)}" font-family="${escapeXml(family)}" font-size="${num(size)}" fill="${pal.text}">${tspans.join("")}</text>`);
    parts.push(...marks);
  };
  for (const row of rows) {
    if (row.kind === "table") {
      row.cells.forEach((lines, c) => {
        const cx = row.x0 + c * row.colW;
        parts.push(`<rect x="${num(cx)}" y="${num(row.top)}" width="${num(row.colW)}" height="${num(row.h)}" fill="none" stroke="${pal.border}"/>`);
        let top = row.top + CELL_PAD;
        for (const { line, lh } of lines) { drawLine(line, cx + CELL_PAD, top, row.size, lh, row.bold); top += lh; }
      });
      continue;
    }
    const { line, x0, top, size, lh, bold } = row;
    if (row.bullet) parts.push(`<rect x="${num(x0 - 11)}" y="${num(top + lh / 2 - 2.5)}" width="5" height="5" rx="2.5" fill="${pal.muted}"/>`);
    drawLine(line, x0, top, size, lh, bold);
  }
  const clean = sanitizeCss(opts.css);
  const css = clean ? `<style>${escapeXml(clean)}</style>` : "";
  const xlink = formulas ? ' xmlns:xlink="http://www.w3.org/1999/xlink"' : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"${xlink} width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xml:space="preserve" style="white-space:pre">${css}${parts.join("")}</svg>`;
  return { svg, width, height, lines: count, capped, math: formulas };
}

// The tree as plain text: marks dropped, refs resolved, children as indented bullets.
export function mdPlainText(tree, opts = {}) {
  const out = [];
  const walk = (node, depth) => {
    if (!node || typeof node !== "object" || out.length >= MD_LINE_CAP) return;
    const text = blockRuns(node.string, { resolveRef: opts.resolveRef }).map((r) => r.text).join("");
    const lead = depth > 0 ? `${"  ".repeat(depth - 1)}• ` : "";
    text.split("\n").forEach((part, k) => out.push(`${k === 0 ? lead : " ".repeat(lead.length)}${part}`));
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child, depth + 1);
  };
  walk(tree, 0);
  return out.slice(0, MD_LINE_CAP).join("\n");
}
