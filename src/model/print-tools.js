// Print planning: page maths, tiling, handouts, page ranges, the dialog's field list and the sheet HTML.
// Pure: no DOM, no Roam, nothing is measured. Sizes in the plan are millimetres; item sizes are scene pixels.
export const MM_PER_PX = 25.4 / 96;
// Portrait [short, long] in mm. Tabloid is 11 x 17 in (Ledger is the same sheet turned); HD screen is 1920 x 1080 px at 96 dpi.
export const PAPERS = Object.freeze({
  a0: [841, 1189], a1: [594, 841], a2: [420, 594], a3: [297, 420], a4: [210, 297], a5: [148, 210], a6: [105, 148],
  letter: [215.9, 279.4], legal: [215.9, 355.6], tabloid: [279.4, 431.8], hd: [285.75, 508],
});
// "frame" is no paper: every page takes the size and orientation of the frame it prints (see planPrint).
export const PAPER_LABELS = Object.freeze({
  a4: "A4", a3: "A3", a5: "A5", letter: "Letter", legal: "Legal", tabloid: "Tabloid / Ledger", a2: "A2", a1: "A1", a0: "A0", a6: "A6",
  hd: "HD screen", frame: "Each frame's own size", custom: "Custom size",
});
const FRAME_PAPER = "frame";
export const SLIDE_MM = Object.freeze([254, 142.875]);
export const HANDOUT_LAYOUTS = Object.freeze(["1", "2", "3", "4", "6"]);
export const ALIGNS = Object.freeze(["tl", "tc", "tr", "ml", "mc", "mr", "bl", "bc", "br"]);
export const ALIGN_LABELS = Object.freeze({
  tl: "Top left", tc: "Top centre", tr: "Top right", ml: "Middle left", mc: "Centre", mr: "Middle right",
  bl: "Bottom left", bc: "Bottom centre", br: "Bottom right",
});
export const MAX_TILE_PAGES = 400;
export const MAX_PREVIEW = 12;
// Millimetres, as in the spec (P1.1): marks inset from the paper edge, the finder square, the height of the code strip.
// Stands in for the shared MARK_LAYOUT of Plexus Diagram's marks.js until that core is wired in.
export const LIFT_LAYOUT_FALLBACK = Object.freeze({ insetMm: 8, finderMm: 7, codeHeightMm: 4 });
const LIFT_CLEAR_MM = 2;
const GRID = { 1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [2, 2], 6: [2, 3] };
const GAP = 4;
const EPS = 0.01;

const num = (v, d = 0) => (Number.isFinite(Number(v)) && v !== "" && v !== null ? Number(v) : d);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const pos = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 1);
const oneOf = (v, list, d) => (list.includes(String(v)) ? String(v) : d);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const mm = (n) => `${Number((Number.isFinite(n) ? n : 0).toFixed(2))}mm`;

// Portrait [short, long] in mm. A custom size comes in either way round.
export function paperDims(paper, customW, customH) {
  if (paper === "custom") {
    const w = clamp(num(customW, SLIDE_MM[0]), 50, 2000);
    const h = clamp(num(customH, SLIDE_MM[1]), 50, 2000);
    return [Math.min(w, h), Math.max(w, h)];
  }
  return [...(PAPERS[paper] ?? PAPERS.letter)];
}

// "p" or "l": auto follows the content's shape (a square goes portrait).
export function orientFor(orientation, w, h) {
  if (orientation === "portrait") return "p";
  if (orientation === "landscape") return "l";
  return num(w) > num(h) ? "l" : "p";
}

// "1-3, 5" and "9-" (open end) and "-3" (up to 3). Pages are 1-based in the text, 0-based in the answer.
export function parsePageRange(text, total) {
  const n = Math.max(0, Math.floor(num(total)));
  const raw = String(text ?? "").trim();
  if (!raw) return { ok: true, all: true, pages: Array.from({ length: n }, (_, i) => i) };
  const set = new Set();
  for (const tok of raw.split(/[,;]/)) {
    const t = tok.trim();
    if (!t) continue;
    let a;
    let b;
    let m = /^(\d+)$/.exec(t);
    if (m) { a = Number(m[1]); b = a; } else {
      m = /^(\d*)\s*-\s*(\d*)$/.exec(t);
      if (!m || (!m[1] && !m[2])) return { ok: false, error: `"${t.slice(0, 20)}" is not a page or a range` };
      a = m[1] ? Number(m[1]) : 1;
      b = m[2] ? Number(m[2]) : Math.max(n, a);
    }
    if (a < 1 || b < 1) return { ok: false, error: "Pages start at 1" };
    if (a > b) return { ok: false, error: `"${t.slice(0, 20)}" runs backwards` };
    for (let i = a; i <= Math.min(b, n); i++) set.add(i - 1);
  }
  if (n > 0 && !set.size) return { ok: false, error: `No pages in that range (there ${n === 1 ? "is 1 page" : `are ${n} pages`})` };
  return { ok: true, all: false, pages: [...set].sort((x, y) => x - y) };
}

const ax = (align) => ({ l: 0, c: 0.5, r: 1 })[String(align)[1]] ?? 0.5;
const ay = (align) => ({ t: 0, m: 0.5, b: 1 })[String(align)[0]] ?? 0.5;

// Where an item of cw x ch pixels goes in a box. fit: whole item inside; fill: covers the box and is cropped; actual: 1 px =
// 1/96 inch times scale. Returns the displayed size in mm.
export function fitSize(cw, ch, bw, bh, fit = "fit", scale = 100) {
  const w = pos(cw);
  const h = pos(ch);
  if (fit === "actual") {
    const k = MM_PER_PX * clamp(num(scale, 100), 1, 10000) / 100;
    return { w: w * k, h: h * k };
  }
  const k = fit === "fill" ? Math.max(bw / w, bh / h) : Math.min(bw / w, bh / h);
  return { w: w * k, h: h * k };
}

// Pages for a displayed size W x H in a box bw x bh, stepping by box minus overlap. [{ col, row, x, y, w, h }]
export function tileGrid(W, H, bw, bh, overlap = 0, cap = Infinity) {
  const ov = clamp(num(overlap), 0, Math.min(bw, bh) / 2);
  const stepX = bw - ov;
  const stepY = bh - ov;
  const cols = W <= bw + EPS ? 1 : Math.ceil((W - ov) / stepX - 1e-9);
  const rows = H <= bh + EPS ? 1 : Math.ceil((H - ov) / stepY - 1e-9);
  const tiles = [];
  if (cols * rows > cap) return { cols, rows, tiles, overlap: ov, tooMany: true };
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = col * stepX;
      const y = row * stepY;
      tiles.push({ col, row, x, y, w: Math.min(bw, W - x), h: Math.min(bh, H - y) });
    }
  }
  return { cols, rows, tiles, overlap: ov };
}

// Four-corner crop marks around a rect, drawn outside it. Each segment is { x, y, w, h } (a thin box).
export function cropMarks(rect, len, thick = 0.2) {
  const L = Math.max(0, len);
  if (L < 0.5) return [];
  const { x, y, w, h } = rect;
  const t = thick;
  const out = [];
  for (const [cx, cy, sx, sy] of [[x, y, -1, -1], [x + w, y, 1, -1], [x, y + h, -1, 1], [x + w, y + h, 1, 1]]) {
    out.push({ x: sx < 0 ? cx - L : cx, y: cy - t / 2, w: L, h: t });
    out.push({ x: cx - t / 2, y: sy < 0 ? cy - L : cy, w: t, h: L });
  }
  return out;
}

// The margin (mm) a sheet with lift marks needs so content stays clear of them: top, left and right clear the inset plus
// the finder square; the bottom clears the inset plus the larger of the finder and the code strip. One number, as planPrint
// takes one margin for all four sides.
export function liftMinMargin(layout = LIFT_LAYOUT_FALLBACK) {
  const inset = Number(layout?.insetMm);
  const finder = Number(layout?.finderMm);
  const code = Number(layout?.codeHeightMm);
  const side = inset + finder + LIFT_CLEAR_MM;
  const bottom = inset + Math.max(finder, code) + LIFT_CLEAR_MM;
  return Math.max(side, bottom);
}

const place = (iw, ih, box, align) => ({ x: (box.w - iw) * ax(align), y: (box.h - ih) * ay(align) });

// Handout cells on one page: slide box, optional notes box. Slides fit their box, top left, so notes line up.
export function handoutCells(count, { w, h, margin, notes = "none", orient = "p" } = {}) {
  const n = HANDOUT_LAYOUTS.includes(String(count)) ? String(count) : "4";
  let [cols, rows] = GRID[n];
  if (orient === "l" && n !== "1" && n !== "4") [cols, rows] = [rows, cols];
  const bx = margin;
  const by = margin;
  const bw = Math.max(10, w - 2 * margin);
  const bh = Math.max(10, h - 2 * margin);
  const cw = (bw - GAP * (cols - 1)) / cols;
  const ch = (bh - GAP * (rows - 1)) / rows;
  const mode = notes === "none" && n === "3" ? "lines" : notes;
  const out = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = bx + c * (cw + GAP);
      const y = by + r * (ch + GAP);
      let slide = { x, y, w: cw, h: ch };
      let note = null;
      if (mode === "beside" || mode === "lines") {
        const sw = cw * 0.55;
        slide = { x, y, w: sw - GAP / 2, h: ch };
        note = { x: x + sw + GAP / 2, y, w: cw - sw - GAP / 2, h: ch, mode: mode === "lines" ? "lines" : "text" };
      } else if (mode === "under") {
        const sh = ch * 0.62;
        slide = { x, y, w: cw, h: sh - GAP / 2 };
        note = { x, y: y + sh + GAP / 2, w: cw, h: ch - sh - GAP / 2, mode: "text" };
      }
      out.push({ slide, note });
    }
  }
  return out;
}

// Several slides on a page, or one slide with its notes: the handout path.
export const isHandout = (c) => c.what === "frames" && ((HANDOUT_LAYOUTS.includes(String(c.layout)) && String(c.layout) !== "1") || c.notes === "beside" || c.notes === "under");

export const defaultChoice = (over = {}) => ({
  what: "frames", layout: "1", notes: "none", skipped: false, paper: "letter", customW: SLIDE_MM[0], customH: SLIDE_MM[1],
  orientation: "auto", margin: 10, fit: "fit", scale: 100, overlap: 0, marks: false, align: "mc", background: "drawn",
  theme: "light", range: "", backs: false, lift: false, ...over,
});

// items: [{ w, h, ... }] in scene pixels. choice: the validated answers. Returns
// { ok, error?, pages (all), shown (after the range), total, count, grid, used: Set of item indexes in shown }.
// opts.liftLayout: the mark layout a lift sheet clears (default LIFT_LAYOUT_FALLBACK).
export function planPrint(items, choiceIn, { liftLayout = LIFT_LAYOUT_FALLBACK } = {}) {
  const c = { ...defaultChoice(), ...choiceIn };
  const list = Array.isArray(items) ? items : [];
  const [short, long] = paperDims(c.paper, c.customW, c.customH);
  const lifted = c.lift === true && !isHandout(c);
  const margin = clamp(Math.max(num(c.margin, 10), lifted ? liftMinMargin(liftLayout) : 0), 0, 50);
  const dims = (o) => (o === "l" ? { w: long, h: short } : { w: short, h: long });
  const pages = [];
  const handout = isHandout(c);
  const sheet = (orient) => {
    const d = dims(orient);
    if (d.w - 2 * margin < 10 || d.h - 2 * margin < 10) return null;
    return d;
  };
  const tooBig = { ok: false, error: "The margin leaves no room on the page", pages: [], shown: [], total: 0, count: 0, grid: null, used: new Set() };
  let grid = null;
  if (handout) {
    const n = Number(c.layout);
    const orient = c.orientation === "landscape" ? "l" : "p";
    const d = sheet(orient);
    if (!d) return tooBig;
    for (let i = 0; i < list.length; i += n) {
      const cells = handoutCells(n, { ...d, margin, notes: c.notes, orient });
      pages.push({
        number: pages.length + 1, orient, w: d.w, h: d.h,
        cells: cells.slice(0, Math.min(n, list.length - i)).map((cell, k) => {
          const item = list[i + k];
          const size = fitSize(item.w, item.h, cell.slide.w, cell.slide.h, "fit");
          return { kind: "slide", item: i + k, box: { x: cell.slide.x, y: cell.slide.y, w: size.w, h: size.h }, img: { x: 0, y: 0, w: size.w, h: size.h }, note: cell.note, border: true };
        }),
      });
    }
  } else {
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      // Each frame's own size: the page is the frame at its size on paper (96 px to the inch), turned the way the frame is.
      const own = c.paper === FRAME_PAPER;
      const orient = own ? (num(item.w) > num(item.h) ? "l" : "p") : orientFor(c.orientation, item.w, item.h);
      const d = own
        ? (() => {
          const w = clamp(Math.round(pos(item.w) * MM_PER_PX * 100) / 100, 10, 2000);
          const h = clamp(Math.round(pos(item.h) * MM_PER_PX * 100) / 100, 10, 2000);
          return w - 2 * margin < 10 || h - 2 * margin < 10 ? null : { w, h };
        })()
        : sheet(orient);
      if (!d) return tooBig;
      const fitMode = own ? "fit" : c.fit;
      const box = { x: margin, y: margin, w: d.w - 2 * margin, h: d.h - 2 * margin };
      const size = fitSize(item.w, item.h, box.w, box.h, fitMode, c.scale);
      const tiled = fitMode === "actual" && (size.w > box.w + EPS || size.h > box.h + EPS);
      if (tiled) {
        const g = tileGrid(size.w, size.h, box.w, box.h, num(c.overlap), MAX_TILE_PAGES);
        if (g.tooMany) {
          return { ok: false, error: `That would take ${g.cols * g.rows} pages. Lower the scale or pick a larger paper.`, pages: [], shown: [], total: 0, count: 0, grid: null, used: new Set() };
        }
        if (list.length === 1) grid = { cols: g.cols, rows: g.rows };
        const marks = !!c.marks && margin >= 2;
        for (const t of g.tiles) {
          pages.push({
            number: pages.length + 1, orient, w: d.w, h: d.h,
            cells: [{ kind: "tile", item: i, box: { x: margin, y: margin, w: t.w, h: t.h }, img: { x: -t.x, y: -t.y, w: size.w, h: size.h }, marks, markLen: Math.min(margin - 0.5, 6) }],
          });
        }
        continue;
      }
      const at = place(size.w, size.h, box, c.align);
      const cell = fitMode === "fill"
        ? { kind: "image", item: i, box: { ...box }, img: { x: at.x, y: at.y, w: size.w, h: size.h } }
        : { kind: "image", item: i, box: { x: box.x + at.x, y: box.y + at.y, w: size.w, h: size.h }, img: { x: 0, y: 0, w: size.w, h: size.h } };
      pages.push({ number: pages.length + 1, orient, w: d.w, h: d.h, cells: [cell] });
    }
  }
  const range = parsePageRange(c.range, pages.length);
  if (!range.ok) return { ok: false, error: range.error, pages, shown: [], total: pages.length, count: 0, grid, used: new Set() };
  const shown = range.pages.map((i) => pages[i]);
  const used = new Set();
  for (const p of shown) for (const cell of p.cells) used.add(cell.item);
  return { ok: true, pages, shown, total: pages.length, count: shown.length, grid, used };
}

// "7 pages", "3 × 2 pages", "2 of 6 pages". Empty when there is nothing to print.
export function describePlan(plan) {
  if (!plan?.ok) return plan?.error ?? "";
  if (!plan.total) return "Nothing to print";
  const word = (n) => `${n} page${n === 1 ? "" : "s"}`;
  if (plan.count < plan.total) return `${plan.count} of ${word(plan.total)}`;
  if (plan.grid && plan.grid.cols * plan.grid.rows > 1) return `${plan.grid.cols} × ${plan.grid.rows} pages`;
  return word(plan.total);
}

// The small strip in the dialog: at most `max` pages and how many more there are.
export function previewPages(plan, max = MAX_PREVIEW) {
  const shown = plan?.ok ? plan.shown : [];
  return {
    pages: shown.slice(0, max).map((p) => ({ number: p.number, orient: p.orient, w: p.w, h: p.h, item: p.cells[0]?.item ?? 0, cells: p.cells.length })),
    more: Math.max(0, shown.length - max),
  };
}

// Clean, bounded answers from raw form values. { choice } or { error }.
export function readPrintChoice(values, base = {}) {
  const v = { ...defaultChoice(), ...base, ...(values ?? {}) };
  const number = (raw, what, lo, hi) => {
    const s = String(raw ?? "").trim();
    const n = s === "" ? NaN : Number(s);
    if (!Number.isFinite(n) || n < lo || n > hi) return { error: `${what} must be a number from ${lo} to ${hi}` };
    return { n };
  };
  const margin = number(v.margin, "Margin", 0, 50);
  if (margin.error) return margin;
  const scale = number(v.scale, "Scale", 10, 1000);
  if (scale.error) return scale;
  const overlap = number(v.overlap, "Overlap", 0, 50);
  if (overlap.error) return overlap;
  let customW = v.customW;
  let customH = v.customH;
  if (v.paper === "custom") {
    const w = number(v.customW, "Paper width", 50, 2000);
    if (w.error) return w;
    const h = number(v.customH, "Paper height", 50, 2000);
    if (h.error) return h;
    customW = w.n;
    customH = h.n;
  }
  // "markers" prints one page per marker frame that holds something; it takes no handout layout and no notes.
  const what = oneOf(v.what, ["frames", "markers", "selection", "drawing"], "frames");
  const range = String(v.range ?? "").trim().slice(0, 200);
  const layout = what === "frames" ? oneOf(v.layout, HANDOUT_LAYOUTS, "1") : "1";
  const notes = what === "markers" ? "none" : oneOf(v.notes, ["none", "beside", "under"], "none");
  if (range) {
    const r = parsePageRange(range, 100000);
    if (!r.ok) return { error: r.error };
  }
  return {
    choice: {
      what,
      layout,
      notes,
      skipped: what !== "markers" && (v.skipped === true || v.skipped === "yes"),
      paper: oneOf(v.paper, Object.keys(PAPER_LABELS), "letter"),
      customW: Number(customW) || SLIDE_MM[0],
      customH: Number(customH) || SLIDE_MM[1],
      orientation: oneOf(v.orientation, ["auto", "portrait", "landscape"], "auto"),
      margin: margin.n,
      fit: oneOf(v.fit, ["fit", "actual", "fill"], "fit"),
      scale: scale.n,
      overlap: overlap.n,
      marks: v.marks === true || v.marks === "yes",
      align: oneOf(v.align, ALIGNS, "mc"),
      background: oneOf(v.background, ["drawn", "white"], "drawn"),
      theme: oneOf(v.theme, ["light", "dark", "shown"], "light"),
      range,
      ...(v.backs === true || v.backs === "yes" ? { backs: true } : {}),
      lift: (v.lift === true || v.lift === "yes") && !isHandout({ what, layout, notes }),
    },
  };
}

// The dialog and the scripted form share this list. `show(values)` hides a row that does not apply.
// lift: the mark renderer is wired, so "Add lift marks" is offered (not on a handout page).
export function printFields(initial, { hasSelection = false, hasFrames = true, hasMarkers = false, lift = false } = {}) {
  const v = { ...defaultChoice(), ...initial };
  const opt = (value, label) => ({ value, label });
  const whats = [];
  if (hasFrames) whats.push(opt("frames", "Frames, in slide order"));
  if (hasMarkers) whats.push(opt("markers", "Marker frames only"));
  if (hasSelection) whats.push(opt("selection", "The selection"));
  whats.push(opt("drawing", "The whole drawing"));
  const isFrames = (x) => x.what === "frames";
  const handout = (x) => isHandout(x);
  const actual = (x) => x.fit === "actual";
  const what = whats.some((w) => w.value === v.what) ? v.what : whats[0].value;
  return [
    { key: "what", type: "select", label: "Print", value: what, options: whats },
    { key: "layout", type: "select", label: "Layout", value: v.layout, show: isFrames, options: [
      opt("1", "One per page"), opt("2", "2 slides per page"), opt("3", "3 slides per page, ruled notes"), opt("4", "4 slides per page"), opt("6", "6 slides per page"),
    ] },
    { key: "notes", type: "select", label: "Slide notes", value: v.notes, show: isFrames, options: [opt("none", "Leave out"), opt("beside", "Beside the slide"), opt("under", "Under the slide")] },
    { key: "skipped", type: "checkbox", label: "Leave out skipped slides", value: v.skipped, show: isFrames },
    { key: "paper", type: "select", label: "Paper", value: v.paper, options: Object.keys(PAPER_LABELS).map((k) => opt(k, PAPER_LABELS[k])) },
    { key: "customW", type: "number", label: "Width (mm)", value: v.customW, min: 50, max: 2000, step: 1, show: (x) => x.paper === "custom" },
    { key: "customH", type: "number", label: "Height (mm)", value: v.customH, min: 50, max: 2000, step: 1, show: (x) => x.paper === "custom" },
    { key: "orientation", type: "select", label: "Orientation", value: v.orientation, options: [opt("auto", "Automatic"), opt("portrait", "Portrait"), opt("landscape", "Landscape")] },
    { key: "margin", type: "number", label: "Margin (mm)", value: v.margin, min: 0, max: 50, step: 1 },
    { key: "fit", type: "select", label: "Size", value: v.fit, show: (x) => !handout(x), options: [opt("fit", "Fit to the page"), opt("actual", "Actual size, across pages if needed"), opt("fill", "Fill the page")] },
    { key: "scale", type: "number", label: "Scale (%)", value: v.scale, min: 10, max: 1000, step: 5, show: (x) => actual(x) && !handout(x) },
    { key: "overlap", type: "number", label: "Overlap between pages (mm)", value: v.overlap, min: 0, max: 50, step: 1, show: (x) => actual(x) && !handout(x) },
    { key: "marks", type: "checkbox", label: "Crop marks", value: v.marks, show: (x) => actual(x) && !handout(x), hint: "Needs a margin of at least 2 mm" },
    { key: "align", type: "select", label: "Place on the page", value: v.align, show: (x) => !handout(x), options: ALIGNS.map((k) => opt(k, ALIGN_LABELS[k])) },
    { key: "background", type: "select", label: "Background", value: v.background, options: [opt("drawn", "As drawn"), opt("white", "White")] },
    { key: "theme", type: "select", label: "Theme", value: v.theme, options: [opt("light", "Light"), opt("dark", "Dark"), opt("shown", "As shown")] },
    { key: "backs", type: "checkbox", label: "Include backs", value: !!v.backs },
    ...(lift ? [{
      key: "lift", type: "checkbox", label: "Add lift marks", value: !!v.lift, show: (x) => !handout(x),
      hint: "Corner marks and a sheet code, so a photo of the marked-up page can be lifted back",
    }] : []),
    { key: "range", type: "text", label: "Pages", value: v.range, placeholder: "All pages", hint: "For example 1-3, 5" },
  ];
}

// ---- the notes under a slide ----

// Markup out of a block's text, so the printed note reads as plain words.
export function cleanRoam(s) {
  return String(s ?? "")
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/\(\([^)]*\)\)/g, "")
    .replace(/\[([^\]]*)\]\((?:[^)]*)\)/g, "$1")
    .replace(/#?\[\[([^\]]*)\]\]/g, "$1")
    .replace(/(\*\*|__|\^\^|~~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// [{ string, children }] to printable lines: "• first", "– nested". At most `max` lines.
export function notesLines(children, { max = 60 } = {}) {
  const out = [];
  const walk = (rows, depth) => {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (out.length >= max) return;
      const text = cleanRoam(row?.string);
      if (text) out.push({ depth, text });
      walk(row?.children, depth + 1);
    }
  };
  walk(children, 0);
  return out;
}

// Which region block holds a frame's notes: a cframe region first, one that has children before one that has none.
export function notesRegionFor(regions, frameId, kids = () => 0) {
  const rank = { cframe: 0, frame: 1 };
  const cands = (Array.isArray(regions) ? regions : [])
    .filter((r) => r?.region?.supported && (r.region.kind === "cframe" || r.region.kind === "frame") && r.region.frameId === frameId)
    .sort((a, b) => rank[a.region.kind] - rank[b.region.kind]);
  return cands.find((r) => kids(r) > 0) ?? cands[0] ?? null;
}

// ---- Printable layout ----

// Page-sized frames over the content, row by row. content is [minX, minY, maxX, maxY] in scene pixels. Returns
// { cols, rows, frames: [{ x, y, width, height, col, row }] } or { error }.
export function layoutFrames(content, { paper = "a4", customW, customH, orientation = "portrait", overlap = 0, cap = MAX_TILE_PAGES } = {}) {
  if (!Array.isArray(content) || content.length < 4 || !content.every(Number.isFinite)) return { error: "Nothing to cover" };
  const [short, long] = paperDims(paper, customW, customH);
  const landscape = orientation === "landscape";
  const pw = (landscape ? long : short) / MM_PER_PX;
  const ph = (landscape ? short : long) / MM_PER_PX;
  const ov = clamp(num(overlap), 0, 50) / MM_PER_PX;
  const W = Math.max(1, content[2] - content[0]);
  const H = Math.max(1, content[3] - content[1]);
  const stepX = pw - Math.min(ov, pw / 2);
  const stepY = ph - Math.min(ov, ph / 2);
  const cols = W <= pw ? 1 : Math.ceil((W - (pw - stepX)) / stepX - 1e-9);
  const rows = H <= ph ? 1 : Math.ceil((H - (ph - stepY)) / stepY - 1e-9);
  if (cols * rows > cap) return { error: `That needs ${cols * rows} pages. Pick a larger paper.` };
  const x0 = content[0] - (cols * stepX + (pw - stepX) - W) / 2;
  const y0 = content[1] - (rows * stepY + (ph - stepY) - H) / 2;
  const frames = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      frames.push({ x: Math.round(x0 + col * stepX), y: Math.round(y0 + row * stepY), width: Math.round(pw), height: Math.round(ph), col, row });
    }
  }
  return { cols, rows, frames };
}

// The next number for "Page N" names, after the highest one already in the drawing.
export function nextPageNumber(names, prefix = "Page") {
  const re = new RegExp(`^${String(prefix).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(\\d+)$`, "i");
  let top = 0;
  for (const n of names ?? []) {
    const m = re.exec(String(n ?? "").trim());
    if (m) top = Math.max(top, Number(m[1]));
  }
  return top + 1;
}

// ---- the sheet document ----

// plan.shown pages and urls: Map(itemIndex -> image url). texts: Map(itemIndex -> [{ depth, text }]) for notes.
// labels: Map(itemIndex -> text) printed small at the foot of a page that holds one item (page numbers, frame names).
// extra: [{ orient, w, h, html }] pages of ready markup after the drawing pages (the backs of an "Include backs" print).
// overlays: Map(pageNumber -> svg markup in mm of the paper) laid over that page (the lift marks and sheet code).
export function buildSheetsHtml(pages, urls, { title = "Drawing", texts = new Map(), names = new Map(), labels = new Map(), extra = [], overlays = new Map() } = {}) {
  const list = Array.isArray(pages) ? pages : [];
  const more = Array.isArray(extra) ? extra : [];
  const rules = [];
  const seen = new Set();
  for (const p of [...list, ...more]) {
    const key = `${p.orient}${p.w}x${p.h}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rules.push({ key, p });
  }
  const css = [
    "html,body{margin:0;padding:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}",
    ...rules.map(({ key, p }, i) => `@page plx${i}{size:${mm(p.w)} ${mm(p.h)};margin:0}\n.pg.k${i}{page:plx${i};width:${mm(p.w)};height:${mm(p.h - 0.5)}}`),
    ".pg{position:relative;overflow:hidden;box-sizing:border-box;background:#fff}",
    ".pg:not(:last-child){break-after:page}",
    ".c{position:absolute;overflow:hidden}",
    ".c img{position:absolute;display:block;max-width:none;max-height:none}",
    ".b{outline:0.2mm solid #adb5bd;outline-offset:-0.1mm}",
    ".m{position:absolute;background:#000}",
    ".pn{position:absolute;left:0;right:0;bottom:2mm;text-align:center;font:8pt Arial,Helvetica,sans-serif;color:#495057}",
    ".n{position:absolute;overflow:hidden;font:8.5pt/1.35 Arial,Helvetica,sans-serif;color:#1e1e1e}",
    ".n p{margin:0 0 0.8mm}",
    ".n .d1{padding-left:3mm}.n .d2{padding-left:6mm}",
    ".bk{position:absolute;overflow:hidden;font:9.5pt/1.4 Arial,Helvetica,sans-serif;color:#1e1e1e}",
    ".bk h2{margin:2mm 0 0.8mm;font-size:11pt}.bk h2:first-child{margin-top:0}.bk p{margin:0 0 0.8mm}.bk .mo{color:#868e96}",
    ".bk .d1{padding-left:4mm}.bk .d2{padding-left:8mm}.bk .d3{padding-left:12mm}",
    ".ln{position:absolute;background-image:repeating-linear-gradient(to bottom,transparent 0,transparent 7.3mm,#868e96 7.3mm,#868e96 7.5mm)}",
  ].join("\n");
  const body = list.map((p) => {
    const k = rules.findIndex((r) => r.key === `${p.orient}${p.w}x${p.h}`);
    const cells = p.cells.map((cell) => {
      const url = urls.get(cell.item);
      const b = cell.box;
      const style = `left:${mm(b.x)};top:${mm(b.y)};width:${mm(b.w)};height:${mm(b.h)}`;
      const img = url ? `<img src="${esc(url)}" alt="${esc(names.get(cell.item) ?? "")}" style="left:${mm(cell.img.x)};top:${mm(cell.img.y)};width:${mm(cell.img.w)};height:${mm(cell.img.h)}">` : "";
      let html = `<div class="c${cell.border ? " b" : ""}" style="${style}">${img}</div>`;
      if (cell.marks) {
        html += cropMarks(b, cell.markLen).map((s) => `<div class="m" style="left:${mm(s.x)};top:${mm(s.y)};width:${mm(s.w)};height:${mm(s.h)}"></div>`).join("");
      }
      const n = cell.note;
      if (n?.mode === "lines") html += `<div class="ln" style="left:${mm(n.x)};top:${mm(n.y)};width:${mm(n.w)};height:${mm(n.h)}"></div>`;
      else if (n) {
        const lines = texts.get(cell.item) ?? [];
        const text = lines.map((l) => `<p class="d${Math.min(2, l.depth)}">${esc(`${l.depth ? "– " : "• "}${l.text}`)}</p>`).join("");
        html += `<div class="n" style="left:${mm(n.x)};top:${mm(n.y)};width:${mm(n.w)};height:${mm(n.h)}">${text}</div>`;
      }
      return html;
    }).join("");
    const label = p.cells.length === 1 ? labels.get(p.cells[0].item) : null;
    const number = label ? `<div class="pn">${esc(label)}</div>` : "";
    const over = overlays?.get?.(p.number);
    const marks = over ? `<svg class="lm" viewBox="0 0 ${Number(p.w.toFixed(2))} ${Number(p.h.toFixed(2))}" style="position:absolute;left:0;top:0;width:${mm(p.w)};height:${mm(p.h)}">${over}</svg>` : "";
    return `<div class="pg k${k}">${cells}${number}${marks}</div>`;
  }).concat(more.map((p) => `<div class="pg k${rules.findIndex((r) => r.key === `${p.orient}${p.w}x${p.h}`)}">${p.html}</div>`)).join("\n");
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${esc(title)}</title><style>\n${css}\n</style></head><body>\n${body}\n</body></html>`;
}

// Scale for one exported image: enough pixels for about 200 dpi at the largest size it is printed, 1 to 4, at most ~60 MP.
export function renderScale(item, maxMm) {
  const w = pos(item.w);
  const h = pos(item.h);
  const want = (Math.max(1, num(maxMm, 100)) / 25.4 * 200) / w;
  let k = clamp(Math.round(want * 2) / 2, 1, 4);
  while (k > 1 && w * k * h * k > 60e6) k -= 0.5;
  return Math.max(1, k);
}

// Largest displayed width in mm of each item across the pages: [itemIndex -> mm].
export function maxMmByItem(pages) {
  const out = new Map();
  for (const p of pages) for (const cell of p.cells) out.set(cell.item, Math.max(out.get(cell.item) ?? 0, cell.img.w));
  return out;
}
