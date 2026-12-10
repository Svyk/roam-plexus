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
    if (last && styleKey(last.st) === styleKey(st)) last.text += text;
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

export function fontOf(st, size, bold = false) {
  const px = st.code ? Math.round(size * 9) / 10 : size;
  return `${st.i ? "italic " : ""}${st.b || bold ? "bold " : ""}${px}px ${st.code ? MD_MONO : MD_FONT}`;
}

// Greedy word wrap of runs into lines of positioned segments. "\n" forces a break; a word wider than the line is
// broken between characters.
export function wrapRuns(runs, { width, size = SIZE, bold = false, measure }) {
  const avail = Math.max(20, width);
  const lines = [];
  let line = { segs: [], w: 0 };
  const cache = new Map();
  const wOf = (text, st) => {
    const font = fontOf(st, size, bold);
    const key = `${font}\u0000${text}`;
    let w = cache.get(key);
    if (w === undefined) {
      w = Number(measure(text, font));
      if (!Number.isFinite(w) || w < 0) w = text.length * size * 0.55;
      cache.set(key, w);
    }
    return w;
  };
  const add = (text, st, w) => {
    const last = line.segs[line.segs.length - 1];
    if (last && styleKey(last.st) === styleKey(st)) { last.text += text; last.w += w; } else line.segs.push({ text, st, x: line.w, w });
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
        for (const ch of Array.from(p.text)) {
          const cw = wOf(ch, p.st);
          if (line.segs.length && line.w + cw > avail) newLine();
          add(ch, p.st, cw);
        }
      }
    } else for (const p of word) add(p.text, p.st, p.w);
    word = [];
    space = null;
  };
  for (const run of runs) {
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

// { svg, width, height, lines, capped } for a tree { string, heading, children }.
export function renderBlockSvg(tree, opts = {}) {
  const width = Math.max(120, Math.round(Number(opts.width) || MD_WIDTH));
  const style = opts.style === "card" ? "card" : "plain";
  const pal = { ...(opts.theme === "dark" ? MD_PALETTES.dark : MD_PALETTES.light) };
  for (const key of ["text", "muted", "accent", "bg", "highlight"]) if (typeof opts[key] === "string" && opts[key]) pal[key] = opts[key];
  // Every colour goes into an attribute, so each is escaped once here.
  for (const key of Object.keys(pal)) pal[key] = escapeXml(pal[key]);
  const measure = typeof opts.measure === "function" ? opts.measure : (text, font) => String(text).length * (parseFloat(/(\d+(\.\d+)?)px/.exec(font)?.[1]) || SIZE) * 0.55;
  const inline = { resolveRef: opts.resolveRef };
  const cap = MD_LINE_CAP;
  const rows = [];
  let capped = false;
  let y = PAD;
  const walk = (node, depth) => {
    if (capped || !node || typeof node !== "object") return;
    const heading = HEADING[node.heading] ? Number(node.heading) : 0;
    const size = heading ? HEADING[heading] : SIZE;
    const lh = size * LINE;
    const x0 = PAD + depth * INDENT;
    const lines = wrapRuns(blockRuns(node.string, inline), { width: width - PAD - x0, size, bold: !!heading, measure });
    lines.forEach((line, k) => {
      if (capped) return;
      if (rows.length >= cap) { capped = true; return; }
      rows.push({ line, x0, top: y, size, lh, bold: !!heading, bullet: depth > 0 && k === 0 });
      y += lh;
    });
    if (capped) return;
    y += BLOCK_GAP;
    for (const child of Array.isArray(node.children) ? node.children : []) walk(child, depth + 1);
  };
  walk(tree, 0);
  if (capped) {
    rows.push({ line: { segs: [{ text: "…", st: { muted: true }, x: 0, w: SIZE }], w: SIZE }, x0: PAD, top: y, size: SIZE, lh: SIZE * LINE, bold: false, bullet: false });
    y += SIZE * LINE;
  }
  const height = Math.max(Math.ceil(y + PAD - (rows.length && !capped ? BLOCK_GAP : 0)), PAD * 2 + Math.ceil(SIZE * LINE));
  const parts = [];
  if (style === "card") parts.push(`<rect x="0.5" y="0.5" width="${num(width - 1)}" height="${num(height - 1)}" rx="8" fill="${pal.card}" stroke="${pal.border}"/>`);
  else if (pal.bg && pal.bg !== "transparent") parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${pal.bg}"/>`);
  for (const row of rows) {
    const { line, x0, top, size, lh, bold } = row;
    const base = top + (lh - size) / 2 + size * 0.82;
    const boxH = size * 1.25;
    const boxY = top + (lh - boxH) / 2;
    if (row.bullet) parts.push(`<rect x="${num(x0 - 11)}" y="${num(top + lh / 2 - 2.5)}" width="5" height="5" rx="2.5" fill="${pal.muted}"/>`);
    const tspans = [];
    const marks = [];
    for (const seg of line.segs) {
      const sx = x0 + seg.x;
      const st = seg.st;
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
    if (tspans.length) parts.push(`<text y="${num(base)}" font-family="${escapeXml(MD_FONT)}" font-size="${size}" fill="${pal.text}">${tspans.join("")}</text>`);
    parts.push(...marks);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xml:space="preserve" style="white-space:pre">${parts.join("")}</svg>`;
  return { svg, width, height, lines: rows.length, capped };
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
