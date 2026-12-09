import { GenError, checkCount, clamp, createMaker, finish, fmtNum } from "./generate-tools.js";

// Chart from pasted table text: parser plus layouts for bars, lines and radar, all as ordinary grouped elements.
export const PALETTE = ["#1971c2", "#f08c00", "#2f9e44", "#e03131", "#6741d9", "#1098ad", "#c2255c", "#868e96"];
const GRID = "#e9ecef";
const INK = "#1e1e1e";
const MUTED = "#495057";
const TAU = Math.PI * 2;
const isNum = Number.isFinite;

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

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

export function toNumber(cell) {
  let s = String(cell ?? "").replace(/[\s ]/g, "").replace(/^[$€£]/, "").replace(/%$/, "");
  if (!s) return null;
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^[-+]?\d+,\d+$/.test(s)) s = s.replace(",", ".");
  if (!NUMBER.test(s)) return null;
  const n = Number(s);
  return isNum(n) ? n : null;
}

// { labels, series: [{ name, values: (number|null)[] }], delimiter, header }
const HEADER_WORDS = new Set(["month", "year", "date", "day", "week", "quarter", "name", "label", "category", "item", "group", "type", "series", "x"]);

export function parseTable(text, { header: headerMode = "auto" } = {}) {
  const lines = String(text ?? "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!lines.length) throw new GenError("Paste some rows first");
  if (lines.length > 400) throw new GenError("Too many rows; the limit is 400");
  const delimiter = detectDelimiter(lines);
  const rows = lines.map((l) => (delimiter ? splitLine(l, delimiter) : [l.trim()]));
  const width = Math.max(...rows.map((r) => r.length));
  const num = (cell) => toNumber(cell);
  let header = false;
  if (headerMode === "yes" || headerMode === true) header = rows.length > 1;
  else if (headerMode === "auto" && rows.length > 1) {
    const first = rows[0];
    if (width > 1) {
      const firstText = first[0].trim() !== "" && num(first[0]) === null;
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
  return { labels, series, delimiter, header };
}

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

function legend(mk, els, series, x, y, fs) {
  series.forEach((s, i) => {
    const ly = y + i * (fs * 1.25 + 10);
    els.push(mk.shape("rectangle", x, ly + (fs * 1.25 - 14) / 2, 14, 14, { strokeColor: PALETTE[i % PALETTE.length], backgroundColor: PALETTE[i % PALETTE.length], strokeWidth: 1 }));
    els.push(mk.text(x + 22, ly, s.name, { fontSize: fs }));
  });
}

function cartesian(mk, { labels, series, plotW, plotH, title, kind }) {
  const all = series.flatMap((s) => s.values).filter((v) => v !== null);
  const sc = niceScale(Math.min(0, ...all), Math.max(0, ...all));
  const yOf = (v) => ((sc.max - v) / (sc.max - sc.min)) * plotH;
  const els = [];
  const slot = plotW / labels.length;
  const fs = 14;
  for (const t of sc.ticks) {
    const y = yOf(t);
    els.push(mk.line([[0, y], [plotW, y]], { strokeColor: t === 0 ? INK : GRID, strokeWidth: 1 }));
    els.push(mk.text(-8, y, fmtNum(t), { fontSize: fs, anchor: "right", valign: "middle", color: MUTED }));
  }
  els.push(mk.line([[0, 0], [0, plotH]], { strokeWidth: 1 }));
  labels.forEach((l, i) => els.push(mk.text((i + 0.5) * slot, plotH + 8, fit(mk, l, slot - 4, fs), { fontSize: fs, anchor: "center", color: MUTED })));
  const n = series.length;
  if (kind === "bars") {
    const barW = (slot * 0.8) / n;
    series.forEach((s, j) => s.values.forEach((v, i) => {
      if (v === null) return;
      const x = i * slot + slot * 0.1 + j * barW;
      const y0 = yOf(0);
      const y1 = yOf(v);
      const color = PALETTE[j % PALETTE.length];
      els.push(mk.shape("rectangle", x, Math.min(y0, y1), barW, Math.max(Math.abs(y1 - y0), 0.5), { strokeColor: color, backgroundColor: color, strokeWidth: 1 }));
    }));
  } else {
    series.forEach((s, j) => {
      const color = PALETTE[j % PALETTE.length];
      let run = [];
      const flush = () => { if (run.length >= 2) els.push(mk.line(run, { strokeColor: color, strokeWidth: 2 })); run = []; };
      s.values.forEach((v, i) => { if (v === null) flush(); else run.push([(i + 0.5) * slot, yOf(v)]); });
      flush();
      s.values.forEach((v, i) => {
        if (v !== null) els.push(mk.shape("ellipse", (i + 0.5) * slot - 4, yOf(v) - 4, 8, 8, { strokeColor: color, backgroundColor: color, strokeWidth: 1 }));
      });
    });
  }
  if (title) els.push(mk.text(plotW / 2, -44, title, { fontSize: 24, anchor: "center", valign: "bottom" }));
  if (n >= 2) legend(mk, els, series, plotW + 32, 0, fs);
  return els;
}

function radar(mk, { labels, series, title }) {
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
    els.push(mk.line([...ring, ring[0]], { strokeColor: GRID, strokeWidth: 1 }));
    els.push(mk.text(R + 6, R - r, fmtNum(t), { fontSize: 12, valign: "middle", color: MUTED }));
  }
  for (let i = 0; i < n; i++) {
    els.push(mk.line([[R, R], at(i, R)], { strokeColor: GRID, strokeWidth: 1 }));
    const [lx, ly] = at(i, R + 24);
    const c = Math.cos(-Math.PI / 2 + (TAU * i) / n);
    const s = Math.sin(-Math.PI / 2 + (TAU * i) / n);
    els.push(mk.text(lx, ly, labels[i], { fontSize: fs, anchor: c > 0.25 ? "left" : c < -0.25 ? "right" : "center", valign: s < -0.5 ? "bottom" : s > 0.5 ? "top" : "middle", color: MUTED }));
  }
  series.forEach((s, j) => {
    const pts = s.values.map((v, i) => at(i, (clamp(v ?? 0, 0, sc.max) / sc.max) * R));
    els.push(mk.line([...pts, pts[0]], { strokeColor: PALETTE[j % PALETTE.length], strokeWidth: 2 }));
  });
  if (title) els.push(mk.text(R, -52, title, { fontSize: 24, anchor: "center", valign: "bottom" }));
  if (series.length >= 2) legend(mk, els, series, 2 * R + 140, 0, fs);
  return els;
}

export function chartElements({ text, type = "bars", title = "", header = "auto", center = [0, 0], newId, measure } = {}) {
  const table = parseTable(text, { header });
  const { labels, series } = table;
  if (!["bars", "lines", "radar"].includes(type)) throw new GenError("Pick bars, lines or radar");
  checkCount(labels.length * (series.length + 2) + 40);
  const mk = createMaker({ newId, measure, style: { strokeWidth: 1 } });
  const t = String(title ?? "").trim();
  let els;
  if (type === "radar") els = radar(mk, { labels, series, title: t });
  else {
    const per = type === "bars" ? series.length * 20 + 16 : 48;
    els = cartesian(mk, { labels, series, plotW: clamp(labels.length * per, 320, 1100), plotH: 300, title: t, kind: type });
  }
  return finish(els, center);
}
