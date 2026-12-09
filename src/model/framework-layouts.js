import { newElement } from "./elements.js";
import { baseElement } from "./embeds.js";
import { commonBounds } from "./scene.js";

// Layout engine for thinking frameworks. A framework is data ({ id, name, group, summary, layout: { kind, ... } });
// each layout kind is a pure function (spec, { measure, newId, origin }) => elements. Every kind draws real
// rectangles, text, lines and arrows; `buildFramework` wraps the result in one named frame.
export const TITLE_SIZE = 20;
export const HINT_SIZE = 14;
export const FRAME_PAD = 40;
export const MUTED = "#868e96";
const INK = "#1e1e1e";
const SOFT = "#495057";
const LH = 1.25;
const PAD = 12;
const HEADER_FILL = "#e9ecef";
export const TONES = ["#e7f5ff", "#fff3bf", "#ebfbee", "#fff0f6", "#f3f0ff", "#fff4e6", "#e3fafc", "#f8f9fa"];
const STROKES = ["#1971c2", "#e03131", "#2f9e44", "#f08c00"];

const num = (v, d) => (Number.isFinite(v) ? v : d);
const sum = (arr) => arr.reduce((a, b) => a + b, 0);

export function wrapWords(text, size, maxW, measure) {
  const lines = [];
  const limit = Math.max(size, num(maxW, 1e9));
  for (const para of String(text ?? "").split("\n")) {
    let cur = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const trial = cur ? `${cur} ${word}` : word;
      if (measure(trial, size) <= limit) { cur = trial; continue; }
      if (cur) { lines.push(cur); cur = ""; }
      let w = word;
      while (w.length > 1 && measure(w, size) > limit) {
        let k = w.length - 1;
        while (k > 1 && measure(w.slice(0, k), size) > limit) k -= 1;
        lines.push(w.slice(0, k));
        w = w.slice(k);
      }
      cur = w;
    }
    lines.push(cur);
  }
  return lines;
}

function makeKit({ measure, newId }) {
  const els = [];
  const fits = new Map();
  const add = (el) => { els.push(el); return el; };
  const wrap = (text, size, maxW) => wrapWords(text, size, maxW, measure);

  const text = (str, x, y, o = {}) => {
    const size = o.size ?? TITLE_SIZE;
    const lines = wrap(str, size, o.maxW);
    const w = Math.max(...lines.map((l) => measure(l, size)));
    const h = lines.length * size * LH;
    const align = o.align ?? "left";
    const ex = align === "center" ? x - w / 2 : align === "right" ? x - w : x;
    const body = lines.join("\n");
    const el = add(newElement("text", {
      x: ex, y, width: w, height: h, text: body, originalText: body, fontSize: size, textAlign: align,
      strokeColor: o.color ?? INK, lineHeight: LH,
    }, { newId }));
    if (o.fit) fits.set(el.id, o.fit);
    return el;
  };

  const rect = (x, y, w, h, o = {}) => add(newElement("rectangle", {
    x, y, width: w, height: h, roughness: 0, strokeWidth: o.strokeWidth ?? 1,
    strokeColor: o.stroke ?? SOFT, backgroundColor: o.fill ?? "transparent", strokeStyle: o.dash ? "dashed" : "solid",
  }, { newId }));

  const needH = (title, hint, w) => {
    const iw = w - 2 * PAD;
    const tl = title ? wrap(title, TITLE_SIZE, iw).length : 0;
    const hl = hint ? wrap(hint, HINT_SIZE, iw).length : 0;
    if (!tl && !hl) return 0;
    return Math.ceil(2 * PAD + tl * TITLE_SIZE * LH + (tl && hl ? 6 : 0) + hl * HINT_SIZE * LH);
  };

  // Writes title and prompt inside a box that already exists.
  const fill = (x, y, w, h, title, hint, o = {}) => {
    const iw = w - 2 * PAD;
    const centre = o.align === "center";
    const need = needH(title, hint, w);
    let ty = y + PAD + (centre ? Math.max(0, (h - need) / 2) : 0);
    const tx = centre ? x + w / 2 : x + PAD;
    const fit = [x, y, w, h];
    const common = { align: centre ? "center" : "left", maxW: iw, fit };
    if (title) {
      const t = text(title, tx, ty, { size: TITLE_SIZE, color: INK, ...common });
      ty += t.height + 6;
    }
    if (hint) text(hint, tx, ty, { size: HINT_SIZE, color: MUTED, ...common });
  };

  const card = (x, y, w, h, title, hint, o = {}) => {
    const r = rect(x, y, w, h, { fill: o.fill, stroke: o.stroke, dash: o.dash });
    fill(x, y, w, h, title, hint, o);
    return r;
  };

  const link = (a, b, from, to, o = {}) => {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) return null;
    const arrow = add(newElement("arrow", {
      x: from[0], y: from[1], points: [[0, 0], [dx, dy]], roughness: 0, strokeWidth: o.width ?? 2,
      strokeColor: o.color ?? SOFT, strokeStyle: o.dash ? "dashed" : "solid",
      startBinding: a ? { elementId: a.id, focus: 0, gap: 1 } : null,
      endBinding: b ? { elementId: b.id, focus: 0, gap: 1 } : null,
      startArrowhead: o.both ? "arrow" : null, endArrowhead: o.head === false ? null : "arrow",
    }, { newId }));
    if (a) a.boundElements = [...(a.boundElements || []), { id: arrow.id, type: "arrow" }];
    if (b) b.boundElements = [...(b.boundElements || []), { id: arrow.id, type: "arrow" }];
    return arrow;
  };

  const path = (pts, o = {}) => {
    const [x, y] = pts[0];
    const rel = pts.map(([px, py]) => [px - x, py - y]);
    return add(newElement(o.arrow ? "arrow" : "line", {
      x, y, points: rel, roughness: 0, strokeWidth: o.width ?? 2, strokeColor: o.color ?? SOFT,
      strokeStyle: o.dash ? "dashed" : "solid", backgroundColor: o.fill ?? "transparent",
      roundness: o.curved ? { type: 2 } : null, endArrowhead: o.arrow ? "arrow" : null, startArrowhead: null,
    }, { newId }));
  };

  const ellipse = (x, y, w, h, o = {}) => add(newElement("ellipse", {
    x, y, width: w, height: h, roughness: 0, strokeWidth: o.width ?? 2, strokeColor: o.stroke ?? SOFT,
    backgroundColor: o.fill ?? "transparent",
  }, { newId }));

  const finish = (origin) => {
    const ox = num(origin?.x, 0);
    const oy = num(origin?.y, 0);
    if (ox || oy) {
      for (const el of els) { el.x += ox; el.y += oy; }
      for (const [id, b] of fits) fits.set(id, [b[0] + ox, b[1] + oy, b[2], b[3]]);
    }
    Object.defineProperty(els, "fits", { value: fits, enumerable: false });
    return els;
  };

  return { els, fits, text, rect, card, fill, needH, link, path, ellipse, wrap, finish, measure };
}

function edgePoint(r, toward) {
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  const dx = toward[0] - cx;
  const dy = toward[1] - cy;
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return [cx, cy];
  const sx = Math.abs(dx) < 1e-6 ? Infinity : r.width / 2 / Math.abs(dx);
  const sy = Math.abs(dy) < 1e-6 ? Infinity : r.height / 2 / Math.abs(dy);
  const s = Math.min(sx, sy);
  return [cx + dx * s, cy + dy * s];
}
const centreOf = (r) => [r.x + r.width / 2, r.y + r.height / 2];
const toneFill = (i) => (Number.isInteger(i) && i >= 0 ? TONES[i % TONES.length] : "transparent");

// ---------------------------------------------------------------- grid
function gridLayout(spec, ctx) {
  const k = makeKit(ctx);
  const gap = spec.gap ?? 12;
  const cols = spec.cols;
  const cells = (spec.cells || []).map((c, i) => ({ colSpan: 1, rowSpan: 1, col: i % cols, row: Math.floor(i / cols), ...c }));
  const rows = spec.rows ?? Math.max(...cells.map((c) => c.row + c.rowSpan));
  const colW = Array.from({ length: cols }, (_, i) => spec.colWidths?.[i] ?? spec.cellW ?? 240);
  const minH = spec.cellH ?? 140;
  const spanW = (c) => sum(colW.slice(c.col, c.col + c.colSpan)) + gap * (c.colSpan - 1);
  const rowH = Array.from({ length: rows }, (_, i) => spec.rowHeights?.[i] ?? minH);
  const rowHeaderW = spec.rowHeaders ? spec.rowHeaderW ?? 130 : 0;
  spec.rowHeaders?.forEach((t, r) => {
    rowH[r] = Math.max(rowH[r], k.needH(t, "", rowHeaderW));
  });
  for (const c of cells) if (c.rowSpan === 1) rowH[c.row] = Math.max(rowH[c.row], k.needH(c.title, c.hint, spanW(c)));
  for (const c of cells) {
    if (c.rowSpan > 1) {
      const have = sum(rowH.slice(c.row, c.row + c.rowSpan)) + gap * (c.rowSpan - 1);
      const need = k.needH(c.title, c.hint, spanW(c));
      if (need > have) rowH[c.row + c.rowSpan - 1] += need - have;
    }
  }
  const axisW = spec.axes?.y ? 100 : 0;
  const x0 = (axisW ? axisW + 24 : 0) + (rowHeaderW ? rowHeaderW + gap : 0);
  const colX = colW.map((_, i) => x0 + sum(colW.slice(0, i)) + gap * i);
  const hh = spec.colHeaders ? Math.max(40, ...spec.colHeaders.map((t, i) => k.needH(t, "", colW[i] ?? colW[0]))) : 0;
  const y0 = hh ? hh + gap : 0;
  const rowY = rowH.map((_, i) => y0 + sum(rowH.slice(0, i)) + gap * i);
  const gridW = sum(colW) + gap * (cols - 1);
  const gridH = sum(rowH) + gap * (rows - 1);

  spec.colHeaders?.forEach((t, i) => {
    if (!t) return;
    k.card(colX[i], 0, colW[i], hh, t, "", { fill: HEADER_FILL, align: "center", stroke: HEADER_FILL });
  });
  spec.rowHeaders?.forEach((t, r) => {
    if (!t) return;
    k.card(axisW ? axisW + 24 : 0, rowY[r], rowHeaderW, rowH[r], t, "", { fill: HEADER_FILL, align: "center", stroke: HEADER_FILL });
  });
  for (const c of cells) {
    const w = spanW(c);
    const h = sum(rowH.slice(c.row, c.row + c.rowSpan)) + gap * (c.rowSpan - 1);
    k.card(colX[c.col], rowY[c.row], w, h, c.title, c.hint, { fill: toneFill(c.tone) });
  }
  if (spec.axes?.x) {
    const ay = y0 + gridH + 12;
    k.link(null, null, [x0, ay], [x0 + gridW, ay]);
    k.text(spec.axes.x, x0 + gridW / 2, ay + 10, { size: 16, color: SOFT, align: "center", maxW: gridW });
  }
  if (spec.axes?.y) {
    const ax = axisW + 8;
    k.link(null, null, [ax, y0 + gridH], [ax, y0]);
    const label = k.wrap(spec.axes.y, 16, axisW);
    k.text(label.join("\n"), axisW / 2 - 4, y0 + gridH / 2 - (label.length * 16 * LH) / 2, { size: 16, color: SOFT, align: "center" });
  }
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- columns
function columnsLayout(spec, ctx) {
  const k = makeKit(ctx);
  const colW = spec.colW ?? 260;
  const gap = spec.gap ?? 16;
  const items = spec.columns;
  const hh = Math.max(60, ...items.map((c) => k.needH(c.title, c.hint, colW)));
  items.forEach((c, i) => {
    const x = i * (colW + gap);
    k.card(x, 0, colW, hh, c.title, c.hint, { fill: toneFill(c.tone ?? i) });
    k.rect(x, hh, colW, spec.bodyH ?? 380);
  });
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- steps
function stepsLayout(spec, ctx) {
  const k = makeKit(ctx);
  const items = spec.items;
  const n = items.length;
  const column = spec.direction === "column";
  const boxW = spec.boxW ?? 200;
  const gap = spec.gap ?? 60;
  const perRow = column ? 1 : spec.perRow ?? n;
  const minShrink = spec.minShrink ?? 0.5;
  const widthOf = (i) => (spec.shrink && n > 1 ? Math.max(150, Math.round(boxW * (1 - (i * (1 - minShrink)) / (n - 1)))) : boxW);
  const label = (it, i) => (spec.numbered ? `${i + 1}. ${it.title}` : it.title);
  const boxH = Math.max(spec.boxH ?? 100, ...items.map((it, i) => k.needH(label(it, i), it.hint, widthOf(i))));
  const rects = [];
  items.forEach((it, i) => {
    const w = widthOf(i);
    let x;
    let y;
    if (column) {
      x = (boxW - w) / 2;
      y = i * (boxH + gap);
    } else {
      x = (i % perRow) * (boxW + gap);
      y = Math.floor(i / perRow) * (boxH + gap);
    }
    rects.push(k.card(x, y, w, boxH, label(it, i), it.hint, { fill: toneFill(it.tone ?? i), align: "center" }));
  });
  for (let i = 0; i < n - 1; i += 1) {
    const a = rects[i];
    const b = rects[i + 1];
    if (column) k.link(a, b, [a.x + a.width / 2, a.y + a.height], [b.x + b.width / 2, b.y]);
    else if (Math.floor(i / perRow) === Math.floor((i + 1) / perRow)) k.link(a, b, [a.x + a.width, a.y + a.height / 2], [b.x, b.y + b.height / 2]);
  }
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- cycle
function cycleLayout(spec, ctx) {
  const k = makeKit(ctx);
  const items = spec.items;
  const n = items.length;
  const boxW = spec.boxW ?? 200;
  const boxH = Math.max(spec.boxH ?? 80, ...items.map((it) => k.needH(it.title, it.hint, boxW)));
  const r = spec.radius ?? Math.max(230, ((Math.hypot(boxW, boxH) + 40) * n) / (2 * Math.PI));
  const cx = r + boxW / 2;
  const cy = r + boxH / 2;
  const ang = (i) => -Math.PI / 2 + (2 * Math.PI * i) / n;
  const on = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const rects = items.map((it, i) => {
    const [px, py] = on(ang(i));
    return k.card(px - boxW / 2, py - boxH / 2, boxW, boxH, it.title, it.hint, { fill: toneFill(it.tone ?? i), align: "center" });
  });
  const outside = (rc, p) => p[0] < rc.x - 10 || p[0] > rc.x + rc.width + 10 || p[1] < rc.y - 10 || p[1] > rc.y + rc.height + 10;
  const step = (2 * Math.PI) / n;
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    let a0 = ang(i);
    while (a0 < ang(i) + step / 2 && !outside(rects[i], on(a0))) a0 += 0.02;
    let a1 = ang(i) + step;
    while (a1 > ang(i) + step / 2 && !outside(rects[j], on(a1))) a1 -= 0.02;
    if (a1 - a0 < 0.05) continue;
    const pts = [0, 0.25, 0.5, 0.75, 1].map((f) => on(a0 + (a1 - a0) * f));
    k.path(pts, { arrow: true, curved: true });
  }
  if (spec.centre) k.text(spec.centre, cx, cy - TITLE_SIZE * LH * 0.6, { size: 24, align: "center", maxW: r });
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- pyramid
function pyramidLayout(spec, ctx) {
  const k = makeKit(ctx);
  const levels = spec.levels;
  const n = levels.length;
  const W = spec.width ?? 520;
  const lh = spec.levelH ?? 100;
  const gap = 4;
  const top = spec.topFrac ?? 0.3;
  const H = n * lh + gap * (n - 1);
  const hw = (y) => (W / 2) * (top + (1 - top) * Math.min(1, Math.max(0, y / H)));
  const cx = W / 2;
  levels.forEach((lv, i) => {
    const yt = i * (lh + gap);
    const yb = yt + lh;
    const pts = [[cx - hw(yt), yt], [cx + hw(yt), yt], [cx + hw(yb), yb], [cx - hw(yb), yb], [cx - hw(yt), yt]];
    k.path(pts, { fill: toneFill(lv.tone ?? i), width: 1 });
    const maxW = 2 * hw(yt + (lh - TITLE_SIZE * LH) / 2) - 24;
    const t = k.text(lv.title, cx, yt + (lh - TITLE_SIZE * LH * k.wrap(lv.title, TITLE_SIZE, maxW).length) / 2, { align: "center", maxW });
    k.fits.set(t.id, [cx - hw(yt), yt, 2 * hw(yt), lh]);
    if (lv.hint) {
      const x = cx + W / 2 + 30;
      const lines = k.wrap(lv.hint, HINT_SIZE, spec.hintW ?? 300).length;
      k.text(lv.hint, x, yt + (lh - lines * HINT_SIZE * LH) / 2, { size: HINT_SIZE, color: MUTED, maxW: spec.hintW ?? 300, fit: [x, yt, spec.hintW ?? 300, lh] });
    }
  });
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- venn
function vennLayout(spec, ctx) {
  const k = makeKit(ctx);
  const c = spec.circles;
  const three = c.length >= 3;
  const r = spec.r ?? 190;
  const d = Math.round(r * 1.05);
  const labelW = three ? d - 20 : 2 * r - 60;
  const block = (it) => {
    const t = k.wrap(it.title, TITLE_SIZE, labelW).length * TITLE_SIZE * LH;
    const h = it.hint ? k.wrap(it.hint, HINT_SIZE, labelW).length * HINT_SIZE * LH + 6 : 0;
    return t + h;
  };
  const headH = Math.max(block(c[0]), block(c[1])) + 16;
  const centres = three
    ? [[r, headH + r], [r + d, headH + r], [r + d / 2, headH + r + (d * Math.sqrt(3)) / 2]]
    : [[r, headH + r], [r + d, headH + r]];
  centres.forEach(([x, y], i) => {
    k.ellipse(x - r, y - r, 2 * r, 2 * r, { stroke: STROKES[i] });
    const it = c[i];
    const below = three && i === 2;
    const bh = block(it);
    let ty = below ? y + r + 12 : y - r - 12 - bh;
    const tx = x;
    const t = k.text(it.title, tx, ty, { align: "center", maxW: labelW, color: INK });
    ty += t.height + 6;
    if (it.hint) k.text(it.hint, tx, ty, { size: HINT_SIZE, color: MUTED, align: "center", maxW: labelW });
  });
  if (spec.overlap) {
    const mid = three
      ? [sum(centres.map((p) => p[0])) / 3, sum(centres.map((p) => p[1])) / 3]
      : [(centres[0][0] + centres[1][0]) / 2, centres[0][1]];
    const room = three ? Math.max(60, (r - d / Math.sqrt(3)) * 1.35) : Math.max(80, 2 * r - d - 40);
    const lines = k.wrap(spec.overlap, 16, room);
    const t = k.text(lines.join("\n"), mid[0], mid[1] - (lines.length * 16 * LH) / 2, { size: 16, align: "center", color: INK });
    k.fits.set(t.id, [mid[0] - room / 2 - 6, mid[1] - room / 2, room + 12, room]);
  }
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- radial
function radialLayout(spec, ctx) {
  const k = makeKit(ctx);
  const items = spec.items;
  const n = items.length;
  const boxW = spec.boxW ?? 200;
  const boxH = Math.max(spec.boxH ?? 80, ...items.map((it) => k.needH(it.title, it.hint, boxW)));
  const cw = spec.centreW ?? 220;
  const ch = Math.max(90, k.needH(spec.centre.title, spec.centre.hint, cw));
  const r = spec.radius ?? Math.max(250, (Math.hypot(boxW, boxH) + 30) / (2 * Math.sin(Math.PI / Math.max(3, n))));
  const cx = r + boxW / 2;
  const cy = r + boxH / 2;
  const centre = k.card(cx - cw / 2, cy - ch / 2, cw, ch, spec.centre.title, spec.centre.hint, { fill: "#ffec99", align: "center" });
  items.forEach((it, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    const px = cx + r * Math.cos(a);
    const py = cy + r * Math.sin(a);
    const rc = k.card(px - boxW / 2, py - boxH / 2, boxW, boxH, it.title, it.hint, { fill: toneFill(it.tone ?? i), align: "center" });
    k.link(centre, rc, edgePoint(centre, centreOf(rc)), edgePoint(rc, centreOf(centre)), { head: spec.heads !== false });
  });
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- tree
function treeLayout(spec, ctx) {
  const k = makeKit(ctx);
  const down = spec.direction === "down";
  const boxW = spec.boxW ?? 200;
  const gapDepth = spec.gapDepth ?? 60;
  const gapAcross = spec.gapAcross ?? 24;
  const all = [];
  const walk = (node, depth) => {
    node.depth = depth;
    all.push(node);
    (node.children || []).forEach((c) => walk(c, depth + 1));
  };
  const root = structuredClone(spec.root);
  walk(root, 0);
  const boxH = Math.max(spec.boxH ?? 80, ...all.map((nd) => k.needH(nd.title, nd.hint, boxW)));
  let leaf = 0;
  const place = (node) => {
    if (!node.children?.length) { node.pos = leaf; leaf += 1; return; }
    node.children.forEach(place);
    node.pos = (node.children[0].pos + node.children[node.children.length - 1].pos) / 2;
  };
  place(root);
  const draw = (node, parent) => {
    const x = down ? node.pos * (boxW + gapAcross) : node.depth * (boxW + gapDepth);
    const y = down ? node.depth * (boxH + gapDepth) : node.pos * (boxH + gapAcross);
    node.rect = k.card(x, y, boxW, boxH, node.title, node.hint, { fill: toneFill(node.tone ?? Math.min(node.depth, 7)), align: "center" });
    if (parent) {
      const a = parent.rect;
      const b = node.rect;
      if (down) k.link(a, b, [a.x + a.width / 2, a.y + a.height], [b.x + b.width / 2, b.y]);
      else k.link(a, b, [a.x + a.width, a.y + a.height / 2], [b.x, b.y + b.height / 2]);
    }
    (node.children || []).forEach((c) => draw(c, node));
  };
  draw(root, null);
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- fishbone
function fishboneLayout(spec, ctx) {
  const k = makeKit(ctx);
  const cats = spec.categories;
  const boxW = spec.boxW ?? 200;
  const sp = boxW + 70;
  const labelH = Math.max(70, ...cats.map((c) => k.needH(c.title, c.hint, boxW)));
  const ribH = spec.ribH ?? 150;
  const nTop = Math.ceil(cats.length / 2);
  const nBot = cats.length - nTop;
  const spineY = labelH + ribH;
  const spineLen = Math.max(nTop * sp, nBot * sp + sp / 2) + 40;
  const headW = spec.headW ?? 220;
  const headH = Math.max(100, k.needH(spec.head.title, spec.head.hint, headW));
  const head = k.card(spineLen, spineY - headH / 2, headW, headH, spec.head.title, spec.head.hint, { fill: "#ffc9c9", align: "center" });
  k.link(null, head, [0, spineY], [spineLen, spineY], { width: 3 });
  cats.forEach((c, i) => {
    const top = i % 2 === 0;
    const idx = Math.floor(i / 2);
    const x = idx * sp + (top ? 0 : sp / 2);
    const y = top ? 0 : spineY + ribH;
    k.card(x, y, boxW, labelH, c.title, c.hint, { fill: toneFill(i), align: "center" });
    const bx = x + boxW / 2;
    k.path(top ? [[bx, labelH], [bx + 70, spineY]] : [[bx, y], [bx + 70, spineY]], { width: 2 });
  });
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- axes
function axesLayout(spec, ctx) {
  const k = makeKit(ctx);
  const W = spec.w ?? 720;
  const H = spec.h ?? 460;
  const ox = 130;
  const oy = 44;
  const bottom = oy + H;
  const P = ([nx, ny]) => [ox + nx * W, bottom - ny * H];
  if (spec.quadrants) {
    spec.quadrants.forEach((q, i) => {
      const x = ox + (i % 2) * (W / 2);
      const y = oy + Math.floor(i / 2) * (H / 2);
      k.card(x, y, W / 2, H / 2, q.title, q.hint, { fill: toneFill(q.tone), stroke: "#ced4da" });
    });
  }
  const stops = spec.xStops || [];
  stops.forEach((s, i) => {
    const cw = W / stops.length;
    if (i > 0) k.path([[ox + i * cw, oy], [ox + i * cw, bottom]], { dash: true, color: "#ced4da", width: 1 });
    k.text(s, ox + (i + 0.5) * cw, bottom + 10, { size: 16, color: SOFT, align: "center", maxW: cw - 10 });
  });
  k.link(null, null, [ox, bottom], [ox + W, bottom], { width: 3 });
  k.link(null, null, [ox, bottom], [ox, oy - 8], { width: 3 });
  const ly = bottom + 10 + (stops.length ? 30 : 0);
  if (spec.xEnds) {
    k.text(spec.xEnds[0], ox, ly, { size: HINT_SIZE, color: MUTED, maxW: W / 3 });
    k.text(spec.xEnds[1], ox + W, ly, { size: HINT_SIZE, color: MUTED, align: "right", maxW: W / 3 });
  }
  if (spec.xLabel) k.text(spec.xLabel, ox + W / 2, ly, { size: 18, color: SOFT, align: "center", maxW: W / 2 });
  if (spec.yLabel) k.text(spec.yLabel, ox, oy - 40, { size: 18, color: SOFT, maxW: W });
  if (spec.yEnds) {
    k.text(spec.yEnds[1], ox - 12, oy, { size: HINT_SIZE, color: MUTED, align: "right", maxW: 100 });
    const lowLines = k.wrap(spec.yEnds[0], HINT_SIZE, 100).length;
    k.text(spec.yEnds[0], ox - 12, bottom - lowLines * HINT_SIZE * LH, { size: HINT_SIZE, color: MUTED, align: "right", maxW: 100 });
  }
  for (const l of spec.lines || []) {
    const a = P(l.from);
    const b = P(l.to);
    k.path([a, b], { color: l.color ?? STROKES[0], width: 3, dash: l.dash });
    if (l.label) k.text(l.label, b[0] + 8, b[1] - 10, { size: 16, color: l.color ?? STROKES[0], maxW: 160 });
  }
  if (spec.curve) k.path(spec.curve.points.map(P), { curved: true, width: 3, color: STROKES[0] });
  for (const m of spec.marks || []) {
    const [px, py] = P(m.at);
    k.ellipse(px - 6, py - 6, 12, 12, { stroke: STROKES[0], fill: STROKES[0], width: 1 });
    const lines = k.wrap(m.label, 16, 150).length;
    k.text(m.label, px, m.below ? py + 12 : py - 12 - lines * 16 * LH, { size: 16, align: "center", maxW: 150, color: INK });
  }
  return k.finish(ctx.origin);
}

// ---------------------------------------------------------------- nodes (free positions plus links)
function nodesLayout(spec, ctx) {
  const k = makeKit(ctx);
  const byId = new Map();
  spec.nodes.forEach((nd, i) => {
    const w = nd.w ?? 240;
    const h = Math.max(nd.h ?? 120, k.needH(nd.title, nd.hint, w));
    byId.set(nd.id, k.card(nd.x, nd.y, w, h, nd.title, nd.hint, { fill: toneFill(nd.tone ?? i), align: "center" }));
  });
  for (const l of spec.links || []) {
    const a = byId.get(l.from);
    const b = byId.get(l.to);
    if (!a || !b) continue;
    const from = edgePoint(a, centreOf(b));
    const to = edgePoint(b, centreOf(a));
    k.link(a, b, from, to, { both: l.both, dash: l.dash, color: l.color });
    if (l.label) k.text(l.label, (from[0] + to[0]) / 2 + 8, (from[1] + to[1]) / 2 - 10, { size: 14, color: SOFT, maxW: 120 });
  }
  return k.finish(ctx.origin);
}

export const LAYOUTS = Object.freeze({
  grid: gridLayout, columns: columnsLayout, steps: stepsLayout, cycle: cycleLayout, pyramid: pyramidLayout,
  venn: vennLayout, radial: radialLayout, tree: treeLayout, fishbone: fishboneLayout, axes: axesLayout, nodes: nodesLayout,
});
export const LAYOUT_KINDS = Object.freeze(Object.keys(LAYOUTS));

export function translateElements(elements, dx, dy) {
  for (const el of elements) { el.x += dx; el.y += dy; }
  return elements;
}

// One framework -> { elements (children first, frame last), frame, fits: Map(textId -> [x, y, w, h]) }.
export function buildFrameworkDetailed(fw, { measure, newId, origin = { x: 0, y: 0 } } = {}) {
  const layout = LAYOUTS[fw?.layout?.kind];
  if (!layout) throw new Error(`Unknown layout kind ${fw?.layout?.kind}`);
  if (typeof measure !== "function" || typeof newId !== "function") throw new Error("measure and newId are required");
  const body = layout(fw.layout, { measure, newId, origin: { x: 0, y: 0 } });
  const fits = new Map(body.fits);
  const raw = commonBounds(body);
  if (!raw) throw new Error("Empty framework");
  const contentW = raw[2] - raw[0];
  const sumW = Math.max(contentW, 420);
  const k = makeKit({ measure, newId });
  const summary = fw.summary ? k.text(fw.summary, 0, 0, { size: HINT_SIZE, color: MUTED, maxW: sumW }) : null;
  const shiftY = summary ? summary.height + 20 : 0;
  const elements = body;
  for (const el of elements) { el.x -= raw[0]; el.y += shiftY - raw[1]; }
  for (const [id, b] of fits) fits.set(id, [b[0] - raw[0], b[1] + shiftY - raw[1], b[2], b[3]]);
  if (summary) elements.unshift(summary);
  const box = commonBounds(elements);
  const fx = num(origin.x, 0);
  const fy = num(origin.y, 0);
  const dx = fx + FRAME_PAD - box[0];
  const dy = fy + FRAME_PAD - box[1];
  translateElements(elements, dx, dy);
  for (const [id, b] of fits) fits.set(id, [b[0] + dx, b[1] + dy, b[2], b[3]]);
  const frame = {
    ...baseElement(String(newId()), "frame", fx, fy, Math.ceil(box[2] - box[0] + 2 * FRAME_PAD), Math.ceil(box[3] - box[1] + 2 * FRAME_PAD)),
    name: fw.name, strokeColor: "#bbbbbb", strokeWidth: 2, roughness: 0,
  };
  for (const el of elements) el.frameId = frame.id;
  return { elements: [...elements, frame], frame, fits };
}

export const buildFramework = (fw, ctx) => buildFrameworkDetailed(fw, ctx).elements;

// Where a frame of `size` goes: centred on `centre`, shifted right past whatever is in the way until the spot is free.
export function placeFramework(elements, centre, size, gap = 80) {
  const cx = num(centre?.x, 0);
  const cy = num(centre?.y, 0);
  const y = cy - size.height / 2;
  let x = cx - size.width / 2;
  const boxes = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted) continue;
    const b = commonBounds([el]);
    if (b && b.every(Number.isFinite)) boxes.push(b);
  }
  for (let round = 0; round < 200; round += 1) {
    let edge = null;
    for (const b of boxes) {
      if (b[0] < x + size.width + gap / 2 && b[2] > x - gap / 2 && b[1] < y + size.height && b[3] > y) edge = edge === null ? b[2] : Math.max(edge, b[2]);
    }
    if (edge === null) return { x, y };
    x = edge + gap;
  }
  return { x, y };
}

// A text element listing every group and framework: a quick reference card.
export function referenceCard(groups, { measure, newId, origin = { x: 0, y: 0 }, width = 560 } = {}) {
  const k = makeKit({ measure, newId });
  const lines = [];
  for (const g of groups) {
    lines.push(`${g.name} (${g.items.length})`);
    lines.push(...k.wrap(g.items.map((i) => i.name).join(", "), 16, width));
    lines.push("");
  }
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  const body = lines.join("\n");
  const w = Math.max(...lines.map((l) => measure(l, 16)));
  return newElement("text", {
    x: num(origin.x, 0) - w / 2, y: num(origin.y, 0) - (lines.length * 16 * LH) / 2, width: w, height: lines.length * 16 * LH, text: body, originalText: body,
    fontSize: 16, lineHeight: LH,
  }, { newId });
}
