// Lift a photo back, the planning half: what a lifted photo becomes on the drawing and in Roam. Pure: no DOM, no Roam
// calls. The lift core (src/vendor/lift) gives strokes and highlight rectangles in sheet units; the sheet record gives the
// scene rectangle the whole paper covered, so a sheet point (x mm, y mm) is the scene point
// (rect.x + x / sheet.w * rect.w, rect.y + y / sheet.h * rect.h).
//
// planLiftApply({ sheet, result, toggles, clips, elements, existing, now, newId }) -> { elements, groupId, pdfHighlights,
//   refreshClips, fingerprints, fresh, skipped, boundUpdates, blankNotes }
//   Every element it makes carries its fingerprint in customData.plexus.lift.fp (see liftedFingerprints); each pdfHighlights entry
//   carries its own `fp`, for the caller to record once the highlight's block was written.
//   sheet: { id, w, h, sceneRect } the sheet record. result: liftPhoto's result. toggles: { pen, highlighter, other }.
//   clips: [{ id, x, y, width, height, clip: { pin, pdf, pg, f } }] the clipping images on the drawing.
//   elements: the live elements an arrow may bind to (default: the clips). existing: fingerprints already lifted (the live lifted
//   elements' and the sheet record's PDF highlights').
// Marks (spec P6): result.marks from the core, each { id, kind: highlight|underline|sidebar|note|arrow|drawing, color, box, strokes,
//   highlights, lines, tail, head, from, to, anchor } with every box, line, tail and head in sheet fractions; strokes and highlights are
//   indices into result.strokes / result.highlights. A note's text is not in the result: the dialog sets mark.text. A stroke or
//   highlight a mark other than a drawing claims is not also plain ink. With no marks (the core at cf17ee58 gives none) all pen is ink.
//   result.other [{ box, color, area }] is thick dark ink as regions (box in sheet fractions, area in sheet units squared); each becomes
//   one thick stroke along the region's long side (otherStrokes). A legacy stroke-shaped entry (points) passes through unchanged.
//   Pen width: a stroke's own width (mm), else its mark's width, else result.width, else PEN_DEFAULT_MM.
// Linked notes (RP-B): a typed note whose mark has anchors (result.marks[].anchors, the core's links from the note to
//   highlights, underlines and side bars) becomes a note the graph knows when newUid (Roam's uid maker) is given: a block
//   planned under the drawing's Notes, its text element tied to that block and grouped with its own ink, and one link per
//   kept anchor. A link to a highlight on a clipping (made by this lift, or lifted before and still known by its block uid) is
//   a `label:: ((highlight))` attribute under the note (planNoteWrites) and a margin arrow to RP-A's highlight anchor, drawn at
//   Apply. Any other link is an arrow only. links: { [noteMarkId]: [{ mark, on, label }] } the dialog's ticks and labels.
import { bump, newElement } from "./elements.js";
import { mergePlexusData } from "./embeds.js";
import { HIGHLIGHT_FILL } from "./clip.js";
import { anchorOf, noteBlockPlan, planPicks } from "./margin.js";
import { DEFAULT_LABEL, checkLabel } from "../vendor/margin/core/index.js";
import { inkToExcalidrawElements } from "../vendor/ink-excalidraw.js";

export const LIFT_KEY = "lift";
export const FINGERPRINT_CAP = 4000;
export const FINGERPRINT_IOU = 0.6;
export const CLIP_OVERLAP = 0.5;
// Re-lift tolerances, in sheet mm: a candidate this close to what the sheet already put on the drawing is the same mark again.
export const COVER_PEN_MM = 1.5;
export const COVER_PEN_SHARE = 0.8;
export const COVER_ARROW_MM = 3;
export const COVER_IOU = 0.5;
// A highlight, underline, sidebar or note box this much inside a box the sheet already lifted is that box again (a repainted clipping leaves edge slivers around a lifted highlight).
export const COVER_INSIDE = 0.6;
// An underline or sidebar becomes a highlight or band only when its line is thin (mm) and at least three times as long as it is thick.
export const FLAT_MAX_MM = 3;
export const FLAT_RATIO = 3;
export const BAND_OPACITY = 40;
// Excalidraw draws a freedraw outline strokeWidth * 4.25 scene units wide (packages/element/src/freedrawPath.ts `size: element.strokeWidth * 4.25`,
// shape.ts VARIABLE_WIDTH_FREEDRAW.SIZE_FACTOR); a fractional strokeWidth survives restoreElements and the drawing save.
export const FREEDRAW_SIZE_FACTOR = 4.25;
export const PEN_DEFAULT_MM = 0.5;

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const half = (n) => Math.round(n * 2) / 2;
const r1 = (n) => Math.round(n * 10) / 10;
// The strokeWidth that draws a freedraw outline `scene` units wide.
const inkStrokeWidth = (scene) => Math.min(4, Math.max(0.05, Math.round((scene / FREEDRAW_SIZE_FACTOR) * 100) / 100));

// ---- colours ----

// The Excalidraw ink palette the vendored converter knows (its hex table), with "" for the dark default.
const PALETTE_HEX = {
  gray: "#6b7280", red: "#dc2626", orange: "#ea580c", yellow: "#ca8a04", green: "#16a34a",
  teal: "#0d9488", blue: "#2563eb", indigo: "#4f46e5", purple: "#9333ea", pink: "#db2777",
};

function hsl(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

const PALETTE_HUE = Object.fromEntries(Object.entries(PALETTE_HEX).filter(([k]) => k !== "gray").map(([k, v]) => [k, hsl(v).h]));

// A stroke colour (#rrggbb read from the photo) as an ink palette name; "" is the dark default. Dull or dark ink is "".
export function snapPenColour(hex) {
  const c = hsl(hex);
  if (!c) return "";
  if (c.s < 0.22 || c.l < 0.16) return c.l > 0.62 ? "gray" : "";
  let best = "";
  let bestD = Infinity;
  for (const [name, hue] of Object.entries(PALETTE_HUE)) {
    const d0 = Math.abs(c.h - hue);
    const d = Math.min(d0, 360 - d0);
    if (d < bestD) { bestD = d; best = name; }
  }
  return best;
}

// The core's separation options for a Strength slider 0..100 (50 = the core's defaults). More strength picks up fainter ink
// and paler highlighter.
export function separateOptionsFor(strength) {
  const s = Math.min(100, Math.max(0, Number.isFinite(Number(strength)) ? Number(strength) : 50)) / 50 - 1;
  const lerp = (mid, lo, hi) => (s >= 0 ? mid + (lo - mid) * s : mid + (hi - mid) * -s);
  return {
    margin: Math.round(lerp(45, 25, 65)),
    strong: Math.round(lerp(90, 60, 120)),
    hlChroma: Math.round(lerp(0.15, 0.08, 0.22) * 1000) / 1000,
  };
}

// ---- geometry ----

export const sheetToScene = (rect, sheet, x, y) => [rect.x + (x / sheet.w) * rect.w, rect.y + (y / sheet.h) * rect.h];

function bboxOf(points) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const p of points) {
    if (!finite(p?.x) || !finite(p?.y)) continue;
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return Number.isFinite(x0) ? [x0, y0, x1 - x0, y1 - y0] : null;
}

// Intersection over union of two [x, y, w, h] boxes (a zero-size box is padded by 0.25).
export function boxIou(a, b) {
  const pad = (v) => [v[0], v[1], Math.max(0.5, v[2]), Math.max(0.5, v[3])];
  const [A, B] = [pad(a), pad(b)];
  const w = Math.min(A[0] + A[2], B[0] + B[2]) - Math.max(A[0], B[0]);
  const h = Math.min(A[1] + A[3], B[1] + B[3]) - Math.max(A[1], B[1]);
  if (w <= 0 || h <= 0) return 0;
  const inter = w * h;
  return inter / (A[2] * A[3] + B[2] * B[3] - inter);
}

export const fingerprintOf = (kind, box) => ({ k: kind, b: box.map(half) });

// Fingerprints as stored (a list of { k, b }); anything malformed is dropped.
export function cleanFingerprints(list) {
  const out = [];
  for (const f of Array.isArray(list) ? list : []) {
    if (typeof f?.k === "string" && Array.isArray(f.b) && f.b.length === 4 && f.b.every(finite)) out.push({ k: f.k, b: f.b.map(half), ...(typeof f.uid === "string" && f.uid ? { uid: f.uid } : {}) });
  }
  return out;
}

const seen = (existing, fp, iou = FINGERPRINT_IOU) => existing.some((e) => e.k === fp.k && boxIou(e.b, fp.b) >= iou);

// The share of box a that lies inside box b (both [x, y, w, h]; a zero-size box is padded like boxIou does).
function boxInside(a, b) {
  const pad = (v) => [v[0], v[1], Math.max(0.5, v[2]), Math.max(0.5, v[3])];
  const [A, B] = [pad(a), pad(b)];
  const w = Math.min(A[0] + A[2], B[0] + B[2]) - Math.max(A[0], B[0]);
  const h = Math.min(A[1] + A[3], B[1] + B[3]) - Math.max(A[1], B[1]);
  return w > 0 && h > 0 ? (w * h) / (A[2] * A[3]) : 0;
}

// A candidate box mostly inside one already lifted: of its own kind, and for a highlight of any highlight-like kind (h, u, s).
const HIGHLIGHT_KINDS = new Set(["h", "u", "s"]);
const seenInside = (existing, fp) => existing.some((e) => (e.k === fp.k || (fp.k === "h" && HIGHLIGHT_KINDS.has(e.k))) && boxInside(fp.b, e.b) >= COVER_INSIDE);

// A line (mm box) is flat when it is thin and long enough; a sidebar is the same test turned a quarter.
const isFlat = (w, h) => h <= FLAT_MAX_MM && w >= FLAT_RATIO * h;
const isUpright = (w, h) => w <= FLAT_MAX_MM && h >= FLAT_RATIO * w;

// What this sheet already put on the drawing, in sheet mm: the lifted ink as a point grid (spacing under half the match distance, so
// a sparse stroke still matches a differently cut one), and the ends of the lifted arrows.
function liftedIndex(elements, sheet) {
  const rect = sheet.sceneRect;
  const cell = COVER_PEN_MM;
  const grid = new Map();
  const arrows = [];
  const toSheet = (X, Y) => [((X - rect.x) / rect.w) * sheet.w, ((Y - rect.y) / rect.h) * sheet.h];
  const put = (x, y) => {
    const key = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    const list = grid.get(key);
    if (list) list.push(x, y); else grid.set(key, [x, y]);
  };
  for (const el of elements ?? []) {
    const lift = el && !el.isDeleted ? liftOf(el) : null;
    if (!lift || lift.sheet !== sheet.id || !Array.isArray(el.points) || !el.points.length) continue;
    const abs = el.points.map((p) => toSheet(el.x + p[0], el.y + p[1]));
    if (el.type === "arrow" && lift.layer === "arrow") { arrows.push([abs[0], abs[abs.length - 1]]); continue; }
    if (el.type !== "freedraw" || lift.layer !== "ink" || lift.op === BAND_OPACITY) continue;
    for (let i = 0; i < abs.length; i++) {
      put(abs[i][0], abs[i][1]);
      if (i === 0) continue;
      const [x0, y0] = abs[i - 1];
      const [x1, y1] = abs[i];
      const steps = Math.floor(Math.hypot(x1 - x0, y1 - y0) / (cell / 3));
      for (let k = 1; k <= steps; k++) put(x0 + ((x1 - x0) * k) / (steps + 1), y0 + ((y1 - y0) * k) / (steps + 1));
    }
  }
  const near = (x, y) => {
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const list = grid.get(`${cx + i},${cy + j}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k += 2) if (Math.hypot(list[k] - x, list[k + 1] - y) <= COVER_PEN_MM) return true;
      }
    }
    return false;
  };
  return {
    empty: !grid.size && !arrows.length,
    penCovered: (pts) => grid.size > 0 && pts.length > 0 && pts.filter((p) => near(p.x, p.y)).length >= COVER_PEN_SHARE * pts.length,
    arrowCovered: (a) => arrows.some(([t, h]) => Math.hypot(t[0] - a.tail.x, t[1] - a.tail.y) <= COVER_ARROW_MM && Math.hypot(h[0] - a.head.x, h[1] - a.head.y) <= COVER_ARROW_MM),
  };
}

// How much of box A (scene [x0, y0, x1, y1]) lies inside box B, 0..1.
function insideFraction(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  const area = (a[2] - a[0]) * (a[3] - a[1]);
  return w > 0 && h > 0 && area > 0 ? (w * h) / area : 0;
}

// The clipping that holds most of a scene box (at least half of the box); not a turned, cropped or flipped one. Ties: the one drawn last (on top).
export function clipFor(clips, box) {
  let best = null;
  let bestF = 0;
  for (const c of clips) {
    if (Number(c.angle) && Math.abs(Number(c.angle)) > 1e-6) continue;
    // A cropped or flipped picture no longer shows the page the way `clip.f` says: its marks stay bands.
    if (c.crop) continue;
    if (Array.isArray(c.scale) && c.scale.some((k) => Number(k) < 0)) continue;
    const f = insideFraction(box, [c.x, c.y, c.x + c.width, c.y + c.height]);
    if (f >= CLIP_OVERLAP && f >= bestF) { best = c; bestF = f; }
  }
  return best;
}

// Page fractions { x1, y1, x2, y2 } of a scene box on a clipping image: the clip's `f` = [x, y, w, h] of the page spans the image.
export function pageBox(clipEl, box) {
  const [fx, fy, fw, fh] = clipEl.clip.f;
  const u = (x) => fx + ((x - clipEl.x) / clipEl.width) * fw;
  const v = (y) => fy + ((y - clipEl.y) / clipEl.height) * fh;
  const clamp = (n) => Math.min(1, Math.max(0, n));
  const out = { x1: clamp(u(box[0])), y1: clamp(v(box[1])), x2: clamp(u(box[2])), y2: clamp(v(box[3])) };
  return out.x2 - out.x1 > 0 && out.y2 - out.y1 > 0 ? out : null;
}

// ---- labels ----

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const PAPER_NAMES = { a4: "A4", a3: "A3", letter: "Letter", legal: "Legal", tabloid: "Tabloid", custom: "Custom" };

// "Sheet 0x3A1F2, Letter, printed Dec 14".
export function sheetLabel(sheet) {
  const code = `0x${Number(sheet?.id ?? 0).toString(16).toUpperCase()}`;
  const paper = PAPER_NAMES[sheet?.paper] ?? (sheet?.paper ? String(sheet.paper) : "");
  const d = Number.isFinite(Number(sheet?.made)) && Number(sheet.made) > 0 ? new Date(Number(sheet.made)) : null;
  const when = d ? `printed ${MONTHS[d.getMonth()]} ${d.getDate()}` : "";
  return [`Sheet ${code}`, paper, when].filter(Boolean).join(", ");
}

// result.other as strokes in sheet units: a region { box, color } becomes one stroke along its long side, as wide as its short
// side; an entry that already has points is a stroke and stays.
export function otherStrokes(result) {
  const sw = result?.sheet?.w;
  const sh = result?.sheet?.h;
  const out = [];
  for (const o of result?.other ?? []) {
    if (Array.isArray(o?.points)) { out.push(o); continue; }
    const b = o?.box;
    if (!b || ![b.x, b.y, b.w, b.h].every(finite) || !(sw > 0) || !(sh > 0)) continue;
    const x0 = b.x * sw;
    const y0 = b.y * sh;
    const w = b.w * sw;
    const h = b.h * sh;
    if (!(w > 0) || !(h > 0)) continue;
    const short = Math.min(w, h);
    const color = o.color || "#1e1e1e";
    const run = Math.max(0.2, Math.max(w, h) - short);
    const mid = h >= w ? [x0 + w / 2, y0 + h / 2 - run / 2, x0 + w / 2, y0 + h / 2 + run / 2] : [x0 + w / 2 - run / 2, y0 + h / 2, x0 + w / 2 + run / 2, y0 + h / 2];
    out.push({ width: short, color, points: [{ x: mid[0], y: mid[1], p: 0.5 }, { x: mid[2], y: mid[3], p: 0.5 }] });
  }
  return out;
}

// ---- the dialog's photo overlay ----

// The lifted marks in photo pixels, for the dialog to draw over the photo: result.H maps sheet units to photo pixels.
// { strokes: [{ color, width, points: [[x, y]] }], bands: [{ color, points: [[x, y] x4] }] }.
export function overlayShapes(result, toggles = { pen: true, highlighter: true, other: true }) {
  const H = result?.H;
  const out = { strokes: [], bands: [] };
  if (!Array.isArray(H) || H.length !== 9 || !result?.sheet) return out;
  const apply = (x, y) => {
    const d = H[6] * x + H[7] * y + H[8];
    return d ? [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d] : null;
  };
  const scale = Math.sqrt(Math.abs(H[0] * H[4] - H[1] * H[3])) || 1;
  const strokes = [...(toggles.pen === false ? [] : result.strokes ?? []), ...(toggles.other === false ? [] : otherStrokes(result))];
  for (const s of strokes) {
    const pts = (s.points ?? []).map((p) => apply(p.x, p.y)).filter(Boolean);
    if (pts.length) out.strokes.push({ color: s.color || "#1e1e1e", width: Math.max(1.5, (s.width || 0.6) * scale), points: pts });
  }
  if (toggles.highlighter !== false) {
    const rects = [...(result.highlights ?? []), ...(result.underlines ?? []).map((u) => ({ color: u.color || "yellow", x: u.x / result.sheet.w, y: u.y / result.sheet.h, w: u.w / result.sheet.w, h: u.h / result.sheet.h }))];
    for (const r of rects) {
      const x0 = r.x * result.sheet.w;
      const y0 = r.y * result.sheet.h;
      const x1 = (r.x + r.w) * result.sheet.w;
      const y1 = (r.y + r.h) * result.sheet.h;
      const points = [apply(x0, y0), apply(x1, y0), apply(x1, y1), apply(x0, y1)];
      if (points.every(Boolean)) out.bands.push({ color: HIGHLIGHT_FILL[r.color] ?? HIGHLIGHT_FILL.yellow, points });
    }
  }
  return out;
}

// ---- the plan ----

const hitTypes = new Set(["image", "text", "rectangle", "ellipse", "diamond", "embeddable", "iframe"]);

function hitElement(elements, x, y, pad = 6) {
  let found = null;
  for (const el of elements) {
    if (!el || el.isDeleted || el.locked || !hitTypes.has(el.type)) continue;
    if (el.type === "text" && el.containerId) continue; // a shape's label: the shape itself is tested instead
    if (anchorOf(el)) continue; // a margin anchor: the clipping under it is the target
    if (x >= el.x - pad && x <= el.x + el.width + pad && y >= el.y - pad && y <= el.y + el.height + pad) found = el;
  }
  return found;
}

const defaultMeasure = (text, fontSize) => {
  const lines = String(text).split("\n");
  return { width: Math.max(...lines.map((l) => l.length)) * fontSize * 0.6, height: lines.length * fontSize * 1.25 };
};

// A highlighter band the core split where it crosses dark printed lines (table rules) comes back as several rectangles on one line.
// Highlight rects of one colour whose vertical overlap is at least half the smaller height and whose horizontal gap is at most
// three times the larger height become their union (repeated until nothing merges).
function mergeBands(marks) {
  const list = marks.map((m) => ({ ...m, markIds: m.mark ? [m.mark] : [] }));
  const near = (a, b) => {
    if (a.kind !== "h" || b.kind !== "h" || a.colour !== b.colour) return false;
    const overlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    // A thin sliver touching the top or bottom of a band (gap up to 0.6 mm, under half the band's height, sharing half the
    // narrower width) is the same stroke of highlighter split by the core.
    const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    if (overlap >= -0.6 && Math.min(a.h, b.h) <= 0.5 * Math.max(a.h, b.h) && across >= 0.5 * Math.min(a.w, b.w)) return true;
    if (!(overlap >= 0.5 * Math.min(a.h, b.h))) return false;
    return Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w) <= 3 * Math.max(a.h, b.h);
  };
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < list.length && !again; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (!near(list[i], list[j])) continue;
        const a = list[i];
        const b = list[j];
        const x = Math.min(a.x, b.x);
        const y = Math.min(a.y, b.y);
        list[i] = { ...a, x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, markIds: [...new Set([...a.markIds, ...b.markIds])] };
        list.splice(j, 1);
        again = true;
        break;
      }
    }
  }
  return list;
}

// The block uid a lifted highlight fingerprint already has (the sheet record keeps one per PDF highlight that landed), when
// the candidate fingerprint is that highlight again; else null.
function liftedUid(known, fp) {
  for (const e of known) {
    if (!e.uid || !HIGHLIGHT_KINDS.has(e.k) || !HIGHLIGHT_KINDS.has(fp.k)) continue;
    if (boxIou(e.b, fp.b) >= COVER_IOU || boxInside(fp.b, e.b) >= COVER_INSIDE) return e.uid;
  }
  return null;
}

export function planLiftApply({
  sheet, result, toggles = {}, clips = [], elements = null, existing = [], now = Date.now(), newId, random = Math.random, measure = defaultMeasure,
  links = null, newUid = null, passThrough = [],
} = {}) {
  const empty = { elements: [], groupId: "", pdfHighlights: [], refreshClips: [], fingerprints: cleanFingerprints(existing), fresh: [], skipped: 0, boundUpdates: [], blankNotes: 0, notes: [], refused: [] };
  const rect = sheet?.sceneRect;
  if (!sheet || !result || typeof newId !== "function" || !rect || !finite(sheet.w) || !finite(sheet.h) || !(sheet.w > 0) || !(sheet.h > 0)) return empty;
  const on = { pen: toggles.pen !== false, highlighter: toggles.highlighter !== false, other: toggles.other !== false };
  const known = cleanFingerprints(existing);
  const fresh = [];
  const out = { ...empty, fingerprints: known };
  const groupId = newId();
  const pxPerMm = rect.w / sheet.w;
  const lift = (layer, op, fp) => ({ sheet: sheet.id, layer, at: now, ...(op === undefined ? {} : { op }), ...(fp ? { fp: { k: fp.k, b: fp.b } } : {}) });
  const stamp = (el, layer, op, fp) => { el.customData = mergePlexusData(el.customData, { [LIFT_KEY]: lift(layer, op, fp) }); return el; };
  const index = liftedIndex(elements, sheet);
  const boxKinds = new Set(["h", "u", "s", "n"]);
  const take = (kind, box, covered) => {
    const fp = fingerprintOf(kind, box);
    if (seen(known, fp) || (boxKinds.has(kind) && (seen(known, fp, COVER_IOU) || seenInside(known, fp))) || covered?.()) { out.skipped += 1; return null; }
    fresh.push(fp);
    return fp;
  };

  // P6 marks (result.marks, fields fixed by the core): raw pen ink always goes out in the hideable ink group, whatever mark claims it;
  // notes, arrows and underline/sidebar are added on top. A highlight mark claims its highlighter rects so they are not drawn twice.
  const marksIn = Array.isArray(result.marks) ? result.marks.filter((m) => m && typeof m.kind === "string") : [];
  const claimedH = new Set();
  for (const m of marksIn) {
    if (m.kind === "drawing") continue;
    for (const i of m.highlights ?? []) claimedH.add(i);
  }
  const fracBox = (b) => (b && [b.x, b.y, b.w, b.h].every(finite) ? [b.x * sheet.w, b.y * sheet.h, b.w * sheet.w, b.h * sheet.h] : null);

  // Pen (and other) ink: freedraw elements, one set per colour, in one group.
  const markWidth = new Map();
  for (const m of marksIn) if (finite(m.width) && m.width > 0) for (const i of m.strokes ?? []) markWidth.set(i, m.width);
  const penMm = (s, i) => (finite(s.width) && s.width > 0 ? s.width : markWidth.get(i) ?? (finite(result.width) && result.width > 0 ? result.width : null));
  const inkStrokes = [
    ...(on.pen ? (result.strokes ?? []).map((s, i) => [{ ...s, width: penMm(s, i) ?? s.width }, "p", i]) : []),
    ...(on.other ? otherStrokes(result) : []).map((s) => [s, "o"]),
  ];
  const byColour = new Map();
  for (const [s, kind, i] of inkStrokes) {
    const pts = Array.isArray(s?.points) ? s.points.filter((p) => finite(p?.x) && finite(p?.y)) : [];
    if (!pts.length) continue;
    const box = bboxOf(pts);
    const fp = take(kind, box, () => index.penCovered(pts));
    if (!fp) continue;
    const name = snapPenColour(s.color);
    const list = byColour.get(name) ?? [];
    list.push({
      src: kind === "p" ? i : -1,
      fp,
      mm: finite(s.width) && s.width > 0 ? s.width : PEN_DEFAULT_MM,
      width: Math.max(0.5, (finite(s.width) ? s.width : 0.6) * pxPerMm * 2),
      points: pts.map((p) => { const [X, Y] = sheetToScene(rect, sheet, p.x, p.y); return { x: X, y: Y, p: p.p }; }),
    });
    byColour.set(name, list);
  }
  const inkOf = new Map();
  for (const [name, list] of byColour) {
    inkToExcalidrawElements(list, { color: name, now, random, id: newId }).forEach((el, i) => {
      el.strokeWidth = inkStrokeWidth((list[i]?.mm ?? PEN_DEFAULT_MM) * pxPerMm);
      el.groupIds = [groupId];
      if (el.index === undefined) el.index = null;
      if (list[i]?.src >= 0) inkOf.set(list[i].src, el);
      out.elements.push(stamp(el, "ink", 100, list[i]?.fp));
    });
  }

  // Highlighter rectangles (mm boxes): a PDF highlight over a clipping, else a translucent band in the ink group.
  const marks = [];
  const markFor = new Map();
  const colourName = (c) => (HIGHLIGHT_FILL[c] ? c : ({ red: "red", orange: "orange", yellow: "yellow", green: "green", blue: "blue", purple: "purple", pink: "pink", indigo: "blue", teal: "green" })[snapPenColour(c)] ?? "yellow");
  if (on.highlighter) {
    const hl = result.highlights ?? [];
    if (!marksIn.length) {
      for (const r of hl) { const b = fracBox(r); if (b) marks.push({ kind: "h", colour: r.color, x: b[0], y: b[1], w: b[2], h: b[3] }); }
      for (const u of result.underlines ?? []) if ([u?.x, u?.y, u?.w, u?.h].every(finite)) marks.push({ kind: "u", colour: u.color || "yellow", x: u.x, y: u.y, w: u.w, h: u.h });
    } else {
      for (const m of marksIn) {
        if (m.closed === true) continue;
        if (m.kind === "highlight") {
          for (const i of m.highlights ?? []) { const b = fracBox(hl[i]); if (b) marks.push({ kind: "h", colour: hl[i].color || m.color, x: b[0], y: b[1], w: b[2], h: b[3], mark: m.id }); }
        } else if (m.kind === "underline" || m.kind === "sidebar") {
          const lines = (m.lines ?? []).map(fracBox).filter(Boolean);
          const flat = m.kind === "underline" ? isFlat : isUpright;
          for (const b of (lines.length ? lines : [fracBox(m.box)].filter(Boolean)).filter((l) => flat(l[2], l[3]))) marks.push({ kind: m.kind === "underline" ? "u" : "s", colour: colourName(m.color), x: b[0], y: b[1], w: b[2], h: b[3], mark: m.id });
        }
      }
    }
  }
  const refresh = new Set();
  const taken = [];
  // What each anchored mark became, for linked notes: { kind: "pdf", index } (a PDF highlight this lift writes), { kind: "known",
  // uid } (lifted before; uid null when its block is not known), or { kind: "band" }; each with the scene box, clip and page box.
  const markAs = new Map();
  const setAs = (ids, as) => { for (const id of ids) if (!markAs.has(id)) markAs.set(id, as); };
  for (const m of mergeBands(marks)) {
    // One line is one entry: an underline or sidebar line lying on a highlight (or on another line) this plan already wrote is not written again.
    const mm = [m.x, m.y, m.w, m.h];
    const [x0, y0] = sheetToScene(rect, sheet, m.x, m.y);
    const [x1, y1] = sheetToScene(rect, sheet, m.x + m.w, m.y + m.h);
    const box = [x0, y0, x1, y1];
    const clip = clipFor(clips, box);
    const page = clip ? pageBox(clip, box) : null;
    const same = taken.find((t) => boxIou(t.mm, mm) >= COVER_IOU);
    if (same) { setAs(m.markIds, same.as); continue; }
    const fp = take(m.kind, mm);
    if (!fp) { setAs(m.markIds, { kind: "known", uid: liftedUid(known, fingerprintOf(m.kind, mm)), box, clip, page, colour: m.colour }); continue; }
    for (const id of m.markIds) if (!markFor.has(id)) markFor.set(id, { box, clip });
    if (clip && page) {
      const as = { kind: "pdf", index: out.pdfHighlights.length, box, clip, page, colour: m.colour };
      taken.push({ mm, as });
      setAs(m.markIds, as);
      out.pdfHighlights.push({ pdfUid: clip.clip.pdf, page: clip.clip.pg, box: page, colour: m.colour, clipId: clip.id, kind: m.kind, fp, marks: [...m.markIds] });
      for (const c of clips) if (c.clip.pdf === clip.clip.pdf && c.clip.pg === clip.clip.pg) refresh.add(c.id);
      continue;
    }
    const as = { kind: "band", box, clip: null, page: null, colour: m.colour };
    taken.push({ mm, as });
    setAs(m.markIds, as);
    const height = Math.max(1, y1 - y0);
    const band = inkToExcalidrawElements([{ width: height * 2, points: [{ x: x0, y: (y0 + y1) / 2, p: 0.5 }, { x: x1, y: (y0 + y1) / 2, p: 0.5 }] }], {
      color: HIGHLIGHT_FILL[m.colour] ? m.colour : "yellow", now, random, id: newId,
    })[0];
    if (!band) continue;
    band.strokeColor = HIGHLIGHT_FILL[m.colour] ?? HIGHLIGHT_FILL.yellow;
    band.strokeWidth = inkStrokeWidth(height);
    band.opacity = BAND_OPACITY;
    band.groupIds = [groupId];
    if (band.index === undefined) band.index = null;
    out.elements.push(stamp(band, "ink", BAND_OPACITY, fp));
  }
  out.refreshClips = [...refresh];

  // Notes (text the user typed in the dialog) and arrows (bound by from/to, else by what lies under tail and head).
  const noteEls = new Map();
  const noteMarks = marksIn.filter((m) => m.kind === "note");
  const legacyNotes = marksIn.length ? [] : (result.notes ?? []).map((n) => ({ id: "", text: n.text, mm: [n.box?.x, n.box?.y, n.box?.w, n.box?.h] }));
  const noteSpecs = [
    ...noteMarks.map((m) => ({ id: m.id, text: m.text, anchor: m.anchor, anchors: m.anchors, strokes: m.strokes, mm: fracBox(m.box) })),
    ...legacyNotes,
  ];
  const markById = new Map(marksIn.map((m) => [m.id, m]));
  // Arrow and line marks that tie a linked note to one of its anchors: mark id -> { note, link }.
  const tiedBy = new Map();
  const nearLinks = [];
  for (const n of noteSpecs) {
    const text = String(n.text ?? "").trim();
    if (!text) { out.blankNotes += 1; continue; }
    if (!n.mm || !n.mm.every(finite)) continue;
    const noteFp = take("n", n.mm);
    if (!noteFp) continue;
    const [X, Y] = sheetToScene(rect, sheet, n.mm[0], n.mm[1]);
    const fontSize = Math.max(12, Math.min(28, Math.round(n.mm[3] * pxPerMm * 0.5)));
    const size = measure(text, fontSize);
    const anchored = n.anchor ? markFor.get(n.anchor)?.clip : null;
    const target = anchored ?? hitElement(clips.map((c) => ({ ...c, type: "image" })), X, Y, 40);
    const pin = target?.clip?.pin;
    const chosen = (Array.isArray(links?.[n.id]) ? links[n.id] : []);
    const kept = typeof newUid === "function" ? (Array.isArray(n.anchors) ? n.anchors : []).filter((a) => a?.mark && chosen.find((c) => c?.mark === a.mark)?.on !== false) : [];
    const uid = kept.length ? newUid() : "";
    const made = uid ? noteBlockPlan(text, uid) : null;
    const el = newElement("text", {
      x: r1(X), y: r1(Y), width: Math.ceil(size.width), height: Math.ceil(size.height), text, originalText: text, fontSize,
      ...(made ? { link: `((${uid}))` } : pin ? { link: `((${pin}))` } : {}),
    }, { newId });
    noteEls.set(n.id || el.id, stamp(el, "note", undefined, noteFp));
    if (!made) continue;
    // A linked note: its text and its own ink in one group, tied to its block; one link per kept anchor.
    const noteGroup = newId();
    el.groupIds = [noteGroup];
    for (const i of n.strokes ?? []) { const ink = inkOf.get(i); if (ink) ink.groupIds = [noteGroup]; }
    const noteLinks = [];
    for (const a of kept) {
      const raw = chosen.find((c) => c?.mark === a.mark)?.label;
      const check = checkLabel(String(raw ?? "").trim() === "" ? DEFAULT_LABEL : String(raw), { passThrough });
      if (!check.ok) { out.refused.push({ note: n.id, mark: a.mark, label: String(raw ?? ""), reason: check.reason }); continue; }
      const as = markAs.get(a.mark);
      const isHl = !!(as?.clip && as.page && (as.kind === "pdf" || (as.kind === "known" && as.uid)));
      const link = { mark: a.mark, via: a.via ?? "near", by: a.by ?? null, label: check.label, kind: isHl ? "highlight" : "plain" };
      if (isHl) Object.assign(link, { hl: as.kind === "pdf" ? as.index : null, uid: as.kind === "known" ? as.uid : null, clipId: as.clip.id, page: as.page, colour: as.colour, fp: null });
      noteLinks.push(link);
      if (link.by && markById.get(link.by)?.kind === "arrow") tiedBy.set(link.by, { note: n.id, link });
      else if (!isHl) nearLinks.push({ note: n, link });
    }
    out.notes.push({ mark: n.id, elId: el.id, uid, string: made.string, links: noteLinks });
  }
  out.elements.push(...noteEls.values());
  const pool = [...(elements ?? clips.map((c) => ({ ...c, type: "image" }))), ...noteEls.values()];
  const arrowSpecs = marksIn.length
    ? marksIn.filter((m) => m.kind === "arrow" && m.tail && m.head).map((m) => ({ tail: { x: m.tail.x * sheet.w, y: m.tail.y * sheet.h }, head: { x: m.head.x * sheet.w, y: m.head.y * sheet.h }, from: m.from, to: m.to, id: m.id }))
    : (result.arrows ?? []);
  const boxOf = (b) => [b[0] + b[2] / 2, b[1] + b[3] / 2];
  // A plain link with no arrow of its own on paper (the core's nearest rule): an arrow from the note to the anchor's middle.
  for (const { note, link } of nearLinks) {
    const to = fracBox(markById.get(link.mark)?.box);
    if (!to) continue;
    const [tx, ty] = boxOf(note.mm);
    const [hx, hy] = boxOf(to);
    arrowSpecs.push({ tail: { x: tx, y: ty }, head: { x: hx, y: hy }, from: note.id, to: link.mark, near: true });
  }
  const bbOf = (a) => [Math.min(a.tail.x, a.head.x), Math.min(a.tail.y, a.head.y), Math.abs(a.head.x - a.tail.x), Math.abs(a.head.y - a.tail.y)];
  const bound = new Map();
  const newNotes = new Set(noteEls.values());
  const noteIds = new Set(noteMarks.map((m) => m.id));
  const ends = (id, x, y) => {
    if (id && noteEls.has(id)) return noteEls.get(id);
    if (id && noteIds.has(id)) return null; // a note left blank is not made: that end stays unbound, it does not fall back to whatever lies under it
    const viaClip = id ? markFor.get(id)?.clip : null;
    if (viaClip) return pool.find((e) => e.id === viaClip.id) ?? null;
    return hitElement(pool, x, y);
  };
  for (const a of arrowSpecs) {
    if (![a?.tail?.x, a?.tail?.y, a?.head?.x, a?.head?.y].every(finite)) continue;
    const tie = a.id ? tiedBy.get(a.id) : null;
    // A link to a highlight is drawn at Apply as a margin arrow to the highlight's anchor; it carries this arrow's fingerprint.
    if (tie?.link.kind === "highlight") { tie.link.fp = take("a", bbOf(a), () => index.arrowCovered(a)); continue; }
    if (tie && a.from !== tie.note && a.to !== tie.note) {
      if (a.to === tie.link.mark) a.from = tie.note;
      else a.to = tie.note;
    }
    const arrowFp = a.near ? null : take("a", bbOf(a), () => index.arrowCovered(a));
    if (!arrowFp && !a.near) continue;
    const [tx, ty] = sheetToScene(rect, sheet, a.tail.x, a.tail.y);
    const [hx, hy] = sheetToScene(rect, sheet, a.head.x, a.head.y);
    let start = ends(a.from, tx, ty);
    let end = ends(a.to, hx, hy);
    // Both ends on one element (a page-size clipping): Excalidraw would pull both onto its edge, so the arrow stays where it was drawn.
    if (start && end && start.id === end.id) { start = null; end = null; }
    const el = newElement("arrow", { x: r1(tx), y: r1(ty), width: Math.abs(hx - tx), height: Math.abs(hy - ty), points: [[0, 0], [r1(hx - tx), r1(hy - ty)]] }, { newId });
    if (start) el.startBinding = { elementId: start.id, focus: 0, gap: 4 };
    if (end) el.endBinding = { elementId: end.id, focus: 0, gap: 4 };
    for (const t of [start, end]) {
      if (!t) continue;
      if (newNotes.has(t)) {
        // A note made by this plan is not in the scene yet: it lists the arrow itself.
        if (!(t.boundElements ?? []).some((b) => b.id === el.id)) t.boundElements = [...(t.boundElements ?? []), { id: el.id, type: "arrow" }];
      } else bound.set(t.id, [...(bound.get(t.id) ?? []), { id: el.id, type: "arrow" }]);
    }
    out.elements.push(stamp(el, "arrow", undefined, arrowFp ?? undefined));
  }
  out.boundUpdates = [...bound].map(([id, add]) => ({ id, add }));
  out.groupId = out.elements.some((e) => e.groupIds?.includes(groupId)) ? groupId : "";
  out.fresh = fresh;
  out.fingerprints = [...known, ...fresh].slice(-FINGERPRINT_CAP);
  return out;
}

// The graph half of the linked notes (plan.notes), once the PDF highlight blocks have their uids: per note its block and the
// core's link ops, one attribute per label. uidOf(index) is the block uid of plan.pdfHighlights[index], or null when it was
// not written (that link is dropped and counted). Arrow-only links write nothing.
// { ok: true, notes: [{ uid, string, elId, ops, links: [{ ...link, target }], dropped }] } or { ok: false, message }.
export function planNoteWrites(notes, { uidOf = () => null, newUid, passThrough = [] } = {}) {
  const out = [];
  for (const n of notes ?? []) {
    const links = [];
    let dropped = 0;
    for (const l of n.links ?? []) {
      if (l.kind !== "highlight") continue;
      const target = l.uid ?? (Number.isInteger(l.hl) ? uidOf(l.hl) : null);
      if (!target) { dropped += 1; continue; }
      links.push({ ...l, target });
    }
    const tree = { uid: n.uid, string: n.string, order: 0, children: [] };
    const planned = planPicks(tree, links.map((l) => ({ uid: l.target, label: l.label })), { newUid, passThrough });
    if (!planned.ok) return { ok: false, message: planned.message };
    out.push({ uid: n.uid, string: n.string, elId: n.elId, ops: planned.ops, links, dropped });
  }
  return { ok: true, notes: out };
}

// The graph links of one note as they are written: one per highlight and label, so two anchors that collapsed into one
// highlight (a highlight and an underline merged) are one link. Arrow-only links are not counted.
export function highlightLinkCount(links) {
  const keys = new Set();
  for (const l of links ?? []) {
    if (l?.kind !== "highlight") continue;
    keys.add(`${l.target ?? l.uid ?? `hl:${l.hl}`}|${String(l.label ?? "").trim()}`);
  }
  return keys.size;
}

// What the linked notes add to the graph, in plain words: "1 note, 2 links" (arrow-only links are not graph links). "" for none.
export function graphWords(notes) {
  const list = notes ?? [];
  if (!list.length) return "";
  const links = list.reduce((t, n) => t + highlightLinkCount(n.links), 0);
  const plural = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`;
  return `${plural(list.length, "note")}, ${plural(links, "link")}`;
}

// The scene after the arrows' targets list them as bound, applied to the live elements (the new ones are not in it yet).
export function applyBoundUpdates(current, updates) {
  const byId = new Map((updates ?? []).map((u) => [u.id, u.add]));
  return current.map((el) => {
    const add = byId.get(el.id);
    if (!add) return el;
    const have = Array.isArray(el.boundElements) ? el.boundElements : [];
    return bump(el, { boundElements: [...have, ...add.filter((a) => !have.some((h) => h.id === a.id))] });
  });
}

// ---- show or hide lifted ink ----

export const liftOf = (el) => el?.customData?.plexus?.[LIFT_KEY] ?? null;

// The fingerprints of the lifted elements still on the drawing (not deleted): what a re-lift of the same photo must not draw twice.
// Removing the elements (undo, delete) makes the same marks liftable again.
export const liftedFingerprints = (elements) => cleanFingerprints((elements ?? []).filter((el) => el && !el.isDeleted).map((el) => liftOf(el)?.fp));
const isInk = (el) => !el?.isDeleted && liftOf(el)?.layer === "ink";

// One scene update: hide every lifted ink element (opacity 0), or, when all are hidden, give each back its stored opacity.
// Returns { next, hidden, count } or null when there is no lifted ink.
export function toggleInkPlan(current) {
  const ink = (current ?? []).filter(isInk);
  if (!ink.length) return null;
  const hide = ink.some((el) => el.opacity > 0);
  const next = current.map((el) => {
    if (!isInk(el)) return el;
    const op = Number.isFinite(Number(liftOf(el).op)) && liftOf(el).op > 0 ? Number(liftOf(el).op) : 100;
    const target = hide ? 0 : op;
    return el.opacity === target ? el : bump(el, { opacity: target });
  });
  return { next, hidden: hide, count: ink.length };
}
