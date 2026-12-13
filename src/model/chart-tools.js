import { GenError, checkCount, clamp, createMaker, finish, fmtNum } from "./generate-tools.js";

// Chart from table text (TSV, CSV, semicolon or Markdown pipe table), a Roam {{[[table]]}} block or a selected grid:
// parser plus layouts for bars, stacked bars, horizontal bars, lines, pie, donut, scatter and radar, all as ordinary grouped elements.
export const PALETTE = ["#1971c2", "#f08c00", "#2f9e44", "#e03131", "#6741d9", "#1098ad", "#c2255c", "#868e96"];
export const CHART_TYPES = ["bars", "stacked-bars", "hbar", "lines", "pie", "donut", "scatter", "radar"];
export const THEMES = {
  light: { ink: "#1e1e1e", muted: "#495057", grid: "#e9ecef", bg: "#ffffff" },
  dark: { ink: "#e9ecef", muted: "#adb5bd", grid: "#343a40", bg: "#121212" },
};
const TAU = Math.PI * 2;
const isNum = Number.isFinite;
const colorOf = (j) => PALETTE[j % PALETTE.length];

function splitLine(line, delim) {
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

// Most consistent split with the most columns; ties prefer tab, then comma, then semicolon.
export function detectDelimiter(lines) {
  let best = null;
  for (const delim of ["\t", ",", ";"]) {
    const counts = new Map();
    for (const l of lines) {
      const c = splitLine(l, delim).length;
      counts.set(c, (counts.get(c) || 0) + 1);
    }
    let cols = 1;
    let agree = 0;
    for (const [c, k] of counts) if (k > agree || (k === agree && c > cols)) { cols = c; agree = k; }
    if (cols < 2) continue;
    if (!best || agree > best.agree || (agree === best.agree && cols > best.cols)) best = { delim, cols, agree };
  }
  return best ? best.delim : null;
}

// ---------- Markdown pipe tables ----------

const PIPE_SEP = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?$/;

function splitPipe(line) {
  let s = line.trim();
  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; } else if (ch === "|") { cells.push(cur.trim()); cur = ""; } else cur += ch;
  }
  cells.push(cur.trim());
  if (s.startsWith("|")) cells.shift();
  if (/(^|[^\\])\|$/.test(s) && cells.length) cells.pop();
  return cells;
}

function isPipeTable(lines) {
  if (lines.length < 2) return false;
  const piped = (l) => /(^|[^\\])\|/.test(l);
  if (!lines.every(piped)) return false;
  return lines.some((l) => PIPE_SEP.test(l.trim())) || lines.every((l) => l.trim().startsWith("|"));
}

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

export function toNumber(cell) {
  let s = String(cell ?? "").replace(/[\s ]/g, "").replace(/^[$€£]/, "").replace(/%$/, "");
  if (!s) return null;
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^[-+]?\d+,\d+$/.test(s)) s = s.replace(",", ".");
  if (!NUMBER.test(s)) return null;
  const n = Number(s);
  return isNum(n) ? n : null;
}

// { labels, series: [{ name, values: (number|null)[] }], delimiter, header, labelName }
const HEADER_WORDS = new Set(["month", "year", "date", "day", "week", "quarter", "name", "label", "category", "item", "group", "type", "series", "x"]);

export function parseTable(text, { header: headerMode = "auto" } = {}) {
  let lines = String(text ?? "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!lines.length) throw new GenError("Paste some rows first");
  let delimiter;
  let rows;
  let pipeHeader = false;
  if (isPipeTable(lines)) {
    delimiter = "|";
    if (lines.length > 1 && PIPE_SEP.test(lines[1].trim())) pipeHeader = true;
    lines = lines.filter((l) => !PIPE_SEP.test(l.trim()));
    if (lines.length > 400) throw new GenError("Too many rows; the limit is 400");
    rows = lines.map(splitPipe);
  } else {
    if (lines.length > 400) throw new GenError("Too many rows; the limit is 400");
    delimiter = detectDelimiter(lines);
    rows = lines.map((l) => (delimiter ? splitLine(l, delimiter) : [l.trim()]));
  }
  if (!rows.length) throw new GenError("No data rows");
  const width = Math.max(...rows.map((r) => r.length));
  const num = (cell) => toNumber(cell);
  let header = false;
  if (headerMode === "yes" || headerMode === true) header = rows.length > 1;
  else if (headerMode === "auto" && pipeHeader) header = rows.length > 1;
  else if (headerMode === "auto" && rows.length > 1) {
    const first = rows[0];
    if (width > 1) {
      const firstText = (first[0] ?? "").trim() !== "" && num(first[0]) === null;
      const laterText = first.slice(1).some((c) => c.trim() !== "" && num(c) === null);
      const laterNums = rows.slice(1).some((r) => r.slice(1).some((c) => num(c) !== null));
      header = laterNums && firstText && (laterText || HEADER_WORDS.has(first[0].trim().toLowerCase()));
    } else {
      header = num(first[0]) === null && rows.slice(1).some((r) => num(r[0]) !== null);
    }
  }
  const body = header ? rows.slice(1) : rows;
  if (!body.length) throw new GenError("No data rows");
  let labels;
  const series = [];
  if (width === 1) {
    labels = body.map((_, i) => String(i + 1));
    series.push({ name: header ? rows[0][0] || "Values" : "Values", values: body.map((r) => num(r[0])) });
  } else {
    labels = body.map((r, i) => r[0] || String(i + 1));
    for (let c = 1; c < width; c++) {
      const values = body.map((r) => num(r[c]));
      if (values.some((v) => v !== null)) series.push({ name: (header && rows[0][c]) || `Series ${series.length + 1}`, values });
    }
  }
  if (!series.length || !series.some((s) => s.values.some((v) => v !== null))) throw new GenError("No numbers found");
  return { labels, series, delimiter, header, labelName: header && width > 1 ? rows[0][0] || "" : "" };
}

// True when text looks like a table with at least two data rows and numbers in them, so a clipboard of prose is ignored.
export function isTabularText(text) {
  const s = String(text ?? "");
  if (!s.trim() || s.length > 200000) return false;
  const lines = s.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length < 2 || lines.length > 402) return false;
  let t;
  try { t = parseTable(s); } catch { return false; }
  if (!t.delimiter || t.labels.length < 2) return false;
  const rowsWithNumbers = t.labels.filter((_, i) => t.series.some((ser) => ser.values[i] !== null)).length;
  return rowsWithNumbers >= 2 && rowsWithNumbers / t.labels.length >= 0.6;
}

// ---------- tables from Roam blocks and from a selected grid ----------

const cellText = (s) => String(s ?? "").replace(/[\t\r\n]+/g, " ").trim();
const blockString = (b) => b?.string ?? b?.text ?? b?.[":block/string"] ?? "";
const blockKids = (b) => {
  const kids = b?.children ?? b?.[":block/children"] ?? [];
  const list = Array.isArray(kids) ? [...kids] : [];
  return list.sort((a, c) => (a?.order ?? a?.[":block/order"] ?? 0) - (c?.order ?? c?.[":block/order"] ?? 0));
};
const TABLE_MARK = /\{\{\s*(\[\[table\]\]|table)\s*\}\}/i;

function findTable(block, depth = 0) {
  if (!block || depth > 50) return null;
  if (TABLE_MARK.test(blockString(block))) return block;
  for (const kid of blockKids(block)) {
    const hit = findTable(kid, depth + 1);
    if (hit) return hit;
  }
  return null;
}

// Roam table: each child of the {{[[table]]}} block starts a row; a cell's first child is the next cell to the right.
export function tableTextFromBlock(block) {
  const table = findTable(block) ?? block;
  if (!table) return null;
  const rows = [];
  for (const first of blockKids(table)) {
    const row = [];
    let cell = first;
    let guard = 0;
    while (cell && guard++ < 200) {
      row.push(cellText(blockString(cell)));
      cell = blockKids(cell)[0];
    }
    if (row.some((c) => c !== "")) rows.push(row);
  }
  return rows.length ? rows.map((r) => r.join("\t")).join("\n") : null;
}

const CONTAINERS = new Set(["rectangle", "ellipse", "diamond"]);

// Selected boxes (with their bound labels) or loose text laid out in rows and columns, read as TSV.
export function tableTextFromSelection(elements) {
  const live = (elements ?? []).filter((el) => el && !el.isDeleted);
  const byId = new Map(live.map((el) => [el.id, el]));
  const labelOf = new Map();
  for (const el of live) if (el.type === "text" && el.containerId && byId.has(el.containerId)) labelOf.set(el.containerId, el);
  const cells = [];
  for (const el of live) {
    if (CONTAINERS.has(el.type)) {
      const t = labelOf.get(el.id);
      cells.push({ el, text: t ? cellText(t.originalText ?? t.text) : "" });
    } else if (el.type === "text" && !(el.containerId && byId.has(el.containerId))) {
      cells.push({ el, text: cellText(el.originalText ?? el.text) });
    }
  }
  if (cells.length < 2) return null;
  for (const c of cells) {
    c.cx = c.el.x + (c.el.width || 0) / 2;
    c.cy = c.el.y + (c.el.height || 0) / 2;
  }
  const heights = cells.map((c) => Math.abs(c.el.height || 0)).sort((a, b) => a - b);
  const tol = Math.max(1, heights[Math.floor(heights.length / 2)] / 2);
  cells.sort((a, b) => a.cy - b.cy);
  const rows = [];
  for (const c of cells) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(c.cy - row.cy) <= tol) {
      row.cells.push(c);
      row.cy = row.cells.reduce((s, x) => s + x.cy, 0) / row.cells.length;
    } else rows.push({ cy: c.cy, cells: [c] });
  }
  if (rows.length < 2) return null;
  const lines = rows.map((r) => r.cells.sort((a, b) => a.cx - b.cx).map((c) => c.text));
  if (!lines.some((r) => r.some((t) => toNumber(t) !== null))) return null;
  return lines.map((r) => r.join("\t")).join("\n");
}

// ---------- scales and helpers ----------

// Round axis with about `target` steps that contains [min, max].
export function niceScale(min, max, target = 5) {
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);
  if (hi - lo < 1e-12) { hi = lo + 1; }
  const rough = (hi - lo) / target;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const ticks = [];
  for (let k = first; k <= last; k++) ticks.push(Number((k * step).toPrecision(12)));
  return { min: ticks[0], max: ticks[ticks.length - 1], step, ticks };
}

const fit = (mk, text, maxW, fs) => {
  let s = String(text);
  if (mk.width(s, fs) <= maxW) return s;
  while (s.length > 1 && mk.width(`${s}…`, fs) > maxW) s = s.slice(0, -1);
  return `${s}…`;
};

export const fmtValue = (v) => (Math.abs(v) >= 1000 ? fmtNum(Math.round(v)) : fmtNum(Number(Number(v).toPrecision(4))));
const fmtPct = (p) => fmtNum(p >= 10 ? Math.round(p) : Math.round(p * 10) / 10);
const VALUE_FS = 12;

function legend(mk, els, entries, x, y, fs, th) {
  entries.forEach((e, i) => {
    const ly = y + i * (fs * 1.25 + 10);
    els.push(mk.shape("rectangle", x, ly + (fs * 1.25 - 14) / 2, 14, 14, { strokeColor: e.color, backgroundColor: e.color, strokeWidth: 1 }));
    els.push(mk.text(x + 22, ly, e.name, { fontSize: fs, color: th.ink }));
  });
}
const seriesLegend = (series) => series.map((s, j) => ({ name: s.name, color: colorOf(j) }));

function sortTable(table, sort) {
  if (sort !== "desc" && sort !== "asc") return table;
  const key = table.series[0].values;
  const order = table.labels.map((_, i) => i).sort((a, b) => {
    const va = key[a];
    const vb = key[b];
    if (va === null && vb === null) return a - b;
    if (va === null) return 1;
    if (vb === null) return -1;
    return (sort === "desc" ? vb - va : va - vb) || a - b;
  });
  return {
    ...table,
    labels: order.map((i) => table.labels[i]),
    series: table.series.map((s) => ({ ...s, values: order.map((i) => s.values[i]) })),
  };
}

// ---------- layouts ----------

function cartesian(mk, { labels, series, plotW, plotH, title, kind, showValues, th }) {
  const stacked = kind === "stacked-bars";
  let lo;
  let hi;
  const pos = labels.map((_, i) => series.reduce((s, ser) => s + Math.max(0, ser.values[i] ?? 0), 0));
  const neg = labels.map((_, i) => series.reduce((s, ser) => s + Math.min(0, ser.values[i] ?? 0), 0));
  if (stacked) { lo = Math.min(0, ...neg); hi = Math.max(0, ...pos); } else {
    const all = series.flatMap((s) => s.values).filter((v) => v !== null);
    lo = Math.min(0, ...all); hi = Math.max(0, ...all);
  }
  const sc = niceScale(lo, hi);
  const yOf = (v) => ((sc.max - v) / (sc.max - sc.min)) * plotH;
  const els = [];
  const slot = plotW / labels.length;
  const fs = 14;
  for (const t of sc.ticks) {
    const y = yOf(t);
    els.push(mk.line([[0, y], [plotW, y]], { strokeColor: t === 0 ? th.ink : th.grid, strokeWidth: 1 }));
    els.push(mk.text(-8, y, fmtNum(t), { fontSize: fs, anchor: "right", valign: "middle", color: th.muted }));
  }
  els.push(mk.line([[0, 0], [0, plotH]], { strokeWidth: 1, strokeColor: th.ink }));
  labels.forEach((l, i) => els.push(mk.text((i + 0.5) * slot, plotH + 8, fit(mk, l, slot - 4, fs), { fontSize: fs, anchor: "center", color: th.muted })));
  const n = series.length;
  const valueText = (x, y, v, up) => els.push(mk.text(x, up ? y - 4 : y + 4, fmtValue(v), { fontSize: VALUE_FS, anchor: "center", valign: up ? "bottom" : "top", color: th.ink }));
  if (kind === "bars") {
    const barW = (slot * 0.8) / n;
    series.forEach((s, j) => s.values.forEach((v, i) => {
      if (v === null) return;
      const x = i * slot + slot * 0.1 + j * barW;
      const y0 = yOf(0);
      const y1 = yOf(v);
      const color = colorOf(j);
      els.push(mk.shape("rectangle", x, Math.min(y0, y1), barW, Math.max(Math.abs(y1 - y0), 0.5), { strokeColor: color, backgroundColor: color, strokeWidth: 1 }));
      if (showValues) valueText(x + barW / 2, y1, v, v >= 0);
    }));
  } else if (stacked) {
    const barW = slot * 0.6;
    labels.forEach((_, i) => {
      let up = 0;
      let down = 0;
      const x = i * slot + slot * 0.2;
      series.forEach((s, j) => {
        const v = s.values[i];
        if (v === null || v === 0) return;
        const from = v > 0 ? up : down;
        const to = from + v;
        if (v > 0) up = to; else down = to;
        const y0 = yOf(from);
        const y1 = yOf(to);
        const color = colorOf(j);
        els.push(mk.shape("rectangle", x, Math.min(y0, y1), barW, Math.max(Math.abs(y1 - y0), 0.5), { strokeColor: color, backgroundColor: color, strokeWidth: 1 }));
      });
      if (showValues) {
        if (up > 0 || down === 0) valueText(x + barW / 2, yOf(up), pos[i], true);
        if (down < 0) valueText(x + barW / 2, yOf(down), neg[i], false);
      }
    });
  } else {
    series.forEach((s, j) => {
      const color = colorOf(j);
      let run = [];
      const flush = () => { if (run.length >= 2) els.push(mk.line(run, { strokeColor: color, strokeWidth: 2 })); run = []; };
      s.values.forEach((v, i) => { if (v === null) flush(); else run.push([(i + 0.5) * slot, yOf(v)]); });
      flush();
      s.values.forEach((v, i) => {
        if (v === null) return;
        els.push(mk.shape("ellipse", (i + 0.5) * slot - 4, yOf(v) - 4, 8, 8, { strokeColor: color, backgroundColor: color, strokeWidth: 1 }));
        if (showValues) valueText((i + 0.5) * slot, yOf(v) - 4, v, true);
      });
    });
  }
  if (title) els.push(mk.text(plotW / 2, -44, title, { fontSize: 24, anchor: "center", valign: "bottom", color: th.ink }));
  if (n >= 2) legend(mk, els, seriesLegend(series), plotW + 32, 0, fs, th);
  return els;
}

function hbars(mk, { labels, series, title, showValues, th }) {
  const fs = 14;
  const n = series.length;
  const labelW = clamp(Math.max(...labels.map((l) => mk.width(String(l), fs))) + 4, 40, 260);
  const plotW = 480;
  const plotH = clamp(labels.length * (n * 18 + 14), 160, 1100);
  const all = series.flatMap((s) => s.values).filter((v) => v !== null);
  const sc = niceScale(Math.min(0, ...all), Math.max(0, ...all));
  const xOf = (v) => ((v - sc.min) / (sc.max - sc.min)) * plotW;
  const els = [];
  const slot = plotH / labels.length;
  for (const t of sc.ticks) {
    const x = xOf(t);
    els.push(mk.line([[x, 0], [x, plotH]], { strokeColor: t === 0 ? th.ink : th.grid, strokeWidth: 1 }));
    els.push(mk.text(x, plotH + 8, fmtNum(t), { fontSize: fs, anchor: "center", color: th.muted }));
  }
  els.push(mk.line([[0, plotH], [plotW, plotH]], { strokeWidth: 1, strokeColor: th.ink }));
  labels.forEach((l, i) => els.push(mk.text(-10, (i + 0.5) * slot, fit(mk, l, labelW, fs), { fontSize: fs, anchor: "right", valign: "middle", color: th.muted })));
  const barH = (slot * 0.8) / n;
  series.forEach((s, j) => s.values.forEach((v, i) => {
    if (v === null) return;
    const y = i * slot + slot * 0.1 + j * barH;
    const x0 = xOf(0);
    const x1 = xOf(v);
    const color = colorOf(j);
    els.push(mk.shape("rectangle", Math.min(x0, x1), y, Math.max(Math.abs(x1 - x0), 0.5), barH, { strokeColor: color, backgroundColor: color, strokeWidth: 1 }));
    if (showValues) els.push(mk.text(v >= 0 ? x1 + 6 : x1 - 6, y + barH / 2, fmtValue(v), { fontSize: VALUE_FS, anchor: v >= 0 ? "left" : "right", valign: "middle", color: th.ink }));
  }));
  if (title) els.push(mk.text(plotW / 2, -20, title, { fontSize: 24, anchor: "center", valign: "bottom", color: th.ink }));
  if (n >= 2) legend(mk, els, seriesLegend(series), plotW + (showValues ? 72 : 32), 0, fs, th);
  return els;
}

const STEP = (6 * Math.PI) / 180;

function wedge(R, a0, a1, [cx, cy]) {
  const steps = Math.max(2, Math.ceil((a1 - a0) / STEP));
  const pts = [[cx, cy]];
  for (let k = 0; k <= steps; k++) {
    const a = a0 + ((a1 - a0) * k) / steps;
    pts.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
  }
  pts.push([cx, cy]);
  return pts;
}

function pie(mk, { labels, series, title, showValues, donut, th }) {
  const s = series[0];
  const slices = [];
  s.values.forEach((v, i) => { if (v !== null && v > 0) slices.push({ label: labels[i], v, color: colorOf(slices.length) }); });
  if (!slices.length) throw new GenError(`${donut ? "Donut" : "Pie"} needs positive numbers in the first column of values`);
  const total = slices.reduce((a, b) => a + b.v, 0);
  const R = 150;
  const r = donut ? R * 0.55 : 0;
  const C = [R, R];
  const fs = 14;
  const els = [];
  let a = -Math.PI / 2;
  for (const sl of slices) {
    sl.pct = (sl.v / total) * 100;
    const a1 = a + (sl.v / total) * TAU;
    if (slices.length === 1) els.push(mk.shape("ellipse", 0, 0, 2 * R, 2 * R, { strokeColor: sl.color, backgroundColor: sl.color, strokeWidth: 1 }));
    else els.push(mk.line(wedge(R, a, a1, C), { strokeColor: sl.color, backgroundColor: sl.color, fillStyle: "solid", strokeWidth: 1 }));
    sl.mid = (a + a1) / 2;
    a = a1;
  }
  if (donut) els.push(mk.shape("ellipse", R - r, R - r, 2 * r, 2 * r, { strokeColor: th.bg, backgroundColor: th.bg, strokeWidth: 1 }));
  for (const sl of slices) {
    const txt = showValues ? `${fmtValue(sl.v)} (${fmtPct(sl.pct)}%)` : `${fmtPct(sl.pct)}%`;
    const c = Math.cos(sl.mid);
    const sn = Math.sin(sl.mid);
    if (sl.pct >= 6) {
      const rr = donut ? (R + r) / 2 : R * 0.62;
      els.push(mk.text(R + rr * c, R + rr * sn, txt, { fontSize: 13, anchor: "center", valign: "middle", color: "#ffffff" }));
    } else {
      els.push(mk.line([[R + R * c, R + R * sn], [R + (R + 14) * c, R + (R + 14) * sn]], { strokeColor: th.muted, strokeWidth: 1 }));
      els.push(mk.text(R + (R + 18) * c, R + (R + 18) * sn, txt, { fontSize: 12, anchor: c >= 0 ? "left" : "right", valign: "middle", color: th.muted }));
    }
  }
  if (donut) {
    els.push(mk.text(R, R - 4, fmtValue(total), { fontSize: 28, anchor: "center", valign: "bottom", color: th.ink }));
    els.push(mk.text(R, R + 2, "Total", { fontSize: 13, anchor: "center", valign: "top", color: th.muted }));
  }
  if (title) els.push(mk.text(R, -52, title, { fontSize: 24, anchor: "center", valign: "bottom", color: th.ink }));
  legend(mk, els, slices.map((sl) => ({ name: `${sl.label}: ${fmtValue(sl.v)} (${fmtPct(sl.pct)}%)`, color: sl.color })), 2 * R + 80, 0, fs, th);
  return els;
}

function scatter(mk, { labels, series, labelName, title, showValues, th }) {
  const nums = labels.map((l) => toNumber(l));
  const numericX = nums.every((v) => v !== null);
  const xs = numericX ? nums : labels.map((_, i) => i + 1);
  const ys = series.flatMap((s) => s.values).filter((v) => v !== null);
  const sx = niceScale(Math.min(...xs), Math.max(...xs));
  const sy = niceScale(Math.min(...ys), Math.max(...ys));
  const plotW = 480;
  const plotH = 320;
  const fs = 14;
  const xOf = (v) => ((v - sx.min) / (sx.max - sx.min)) * plotW;
  const yOf = (v) => ((sy.max - v) / (sy.max - sy.min)) * plotH;
  const els = [];
  for (const t of sy.ticks) {
    els.push(mk.line([[0, yOf(t)], [plotW, yOf(t)]], { strokeColor: th.grid, strokeWidth: 1 }));
    els.push(mk.text(-8, yOf(t), fmtNum(t), { fontSize: fs, anchor: "right", valign: "middle", color: th.muted }));
  }
  for (const t of sx.ticks) {
    els.push(mk.line([[xOf(t), 0], [xOf(t), plotH]], { strokeColor: th.grid, strokeWidth: 1 }));
    els.push(mk.text(xOf(t), plotH + 8, fmtNum(t), { fontSize: fs, anchor: "center", color: th.muted }));
  }
  els.push(mk.line([[0, 0], [0, plotH], [plotW, plotH]], { strokeWidth: 1, strokeColor: th.ink }));
  els.push(mk.text(plotW / 2, plotH + 34, numericX ? labelName || "X" : "Row", { fontSize: fs, anchor: "center", color: th.ink }));
  els.push(mk.text(-8, -12, series.length === 1 ? series[0].name : "Y", { fontSize: fs, anchor: "right", valign: "bottom", color: th.ink }));
  series.forEach((s, j) => {
    const color = colorOf(j);
    s.values.forEach((v, i) => {
      if (v === null) return;
      els.push(mk.shape("ellipse", xOf(xs[i]) - 5, yOf(v) - 5, 10, 10, { strokeColor: color, backgroundColor: color, strokeWidth: 1 }));
      if (showValues) els.push(mk.text(xOf(xs[i]), yOf(v) - 7, fmtValue(v), { fontSize: VALUE_FS, anchor: "center", valign: "bottom", color: th.ink }));
    });
  });
  if (title) els.push(mk.text(plotW / 2, -44, title, { fontSize: 24, anchor: "center", valign: "bottom", color: th.ink }));
  if (series.length >= 2) legend(mk, els, seriesLegend(series), plotW + 32, 0, fs, th);
  return els;
}

function radar(mk, { labels, series, title, th }) {
  if (labels.length < 3) throw new GenError("Radar needs at least three rows");
  const R = 150;
  const fs = 14;
  const all = series.flatMap((s) => s.values).filter((v) => v !== null && v > 0);
  const sc = niceScale(0, Math.max(1, ...all));
  const n = labels.length;
  const at = (i, r) => [R + r * Math.cos(-Math.PI / 2 + (TAU * i) / n), R + r * Math.sin(-Math.PI / 2 + (TAU * i) / n)];
  const els = [];
  for (const t of sc.ticks) {
    if (t <= 0) continue;
    const r = (t / sc.max) * R;
    const ring = Array.from({ length: n }, (_, i) => at(i, r));
    els.push(mk.line([...ring, ring[0]], { strokeColor: th.grid, strokeWidth: 1 }));
    els.push(mk.text(R + 6, R - r, fmtNum(t), { fontSize: 12, valign: "middle", color: th.muted }));
  }
  for (let i = 0; i < n; i++) {
    els.push(mk.line([[R, R], at(i, R)], { strokeColor: th.grid, strokeWidth: 1 }));
    const [lx, ly] = at(i, R + 24);
    const c = Math.cos(-Math.PI / 2 + (TAU * i) / n);
    const s = Math.sin(-Math.PI / 2 + (TAU * i) / n);
    els.push(mk.text(lx, ly, labels[i], { fontSize: fs, anchor: c > 0.25 ? "left" : c < -0.25 ? "right" : "center", valign: s < -0.5 ? "bottom" : s > 0.5 ? "top" : "middle", color: th.muted }));
  }
  series.forEach((s, j) => {
    const pts = s.values.map((v, i) => at(i, (clamp(v ?? 0, 0, sc.max) / sc.max) * R));
    els.push(mk.line([...pts, pts[0]], { strokeColor: colorOf(j), strokeWidth: 2 }));
  });
  if (title) els.push(mk.text(R, -52, title, { fontSize: 24, anchor: "center", valign: "bottom", color: th.ink }));
  if (series.length >= 2) legend(mk, els, seriesLegend(series), 2 * R + 140, 0, fs, th);
  return els;
}

// Upper bound of the elements a chart makes, checked before building so a huge table fails fast.
export function estimateCount(type, rows, nSeries, showValues = false) {
  const v = showValues ? 2 : 1;
  if (type === "pie" || type === "donut") return rows * (3 + v) + 10;
  if (type === "radar") return rows * 2 + nSeries + 30;
  if (type === "lines" || type === "scatter") return rows * nSeries * (1 + v) + nSeries * 3 + rows + 60;
  return rows * (nSeries * v + 3) + nSeries * 2 + 60;
}

export function chartElements({ text, type = "bars", title = "", header = "auto", showValues = false, sort = "none", theme = "light", center = [0, 0], newId, measure } = {}) {
  if (!CHART_TYPES.includes(type)) throw new GenError("Pick bars, stacked bars, horizontal bars, lines, pie, donut, scatter or radar");
  const parsed = parseTable(text, { header });
  const table = type === "scatter" ? parsed : sortTable(parsed, sort);
  const { labels, series, labelName } = table;
  checkCount(estimateCount(type, labels.length, series.length, !!showValues));
  const th = THEMES[theme] ?? THEMES.light;
  const mk = createMaker({ newId, measure, style: { strokeWidth: 1, strokeColor: th.ink } });
  const t = String(title ?? "").trim();
  const sv = !!showValues;
  let els;
  if (type === "radar") els = radar(mk, { labels, series, title: t, th });
  else if (type === "pie" || type === "donut") els = pie(mk, { labels, series, title: t, showValues: sv, donut: type === "donut", th });
  else if (type === "hbar") els = hbars(mk, { labels, series, title: t, showValues: sv, th });
  else if (type === "scatter") els = scatter(mk, { labels, series, labelName, title: t, showValues: sv, th });
  else {
    const per = type === "bars" ? series.length * 20 + 16 : type === "stacked-bars" ? 40 : 48;
    els = cartesian(mk, { labels, series, plotW: clamp(labels.length * per, 320, 1100), plotH: 300, title: t, kind: type, showValues: sv, th });
  }
  return finish(els, center);
}
