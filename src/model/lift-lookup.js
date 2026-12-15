// Lift a photo back, the lookup half: which print record a photo belongs to, what the sheet looked like when it was printed,
// and whether a dropped image is worth a quick look for marks. Pure: no DOM, no Roam calls.
import { PAPER_SIZES } from "../vendor/lift/index.js";
import { elementBounds, exportBounds, liveElements } from "./scene.js";
import { SHEET_MACRO } from "./lift-sheet.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const flat = (value, depth = 0) => {
  if (Array.isArray(value)) return value.map((v) => flat(v, depth + 1));
  if (!isObject(value) || depth > 8) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k.startsWith(":") ? k.slice(1) : k] = flat(v, depth + 1);
  return out;
};

export const NO_RECORD = "No print record for this sheet";
export const FROM_DIAGRAM = "Printed from Plexus Diagram; lift it there";
export const FROM_OTHER = "Printed from another drawing";
export const NO_MARKS_TEXT = "No marks found. Choose the sheet and put the four corner handles on the paper corners";
export const NO_CODE_TEXT = "The sheet code did not read. Choose the sheet";

// Every row of sheetIdsQuery ([uid, string, props]) as a sheet record, whatever program printed it. `usable` is true for a
// record this plugin can lift (an Excalidraw sheet with its scene rectangle and size).
export function parseSheetRows(rows) {
  const out = [];
  for (const row of rows ?? []) {
    const string = String(row?.[1] ?? "");
    if (!string.includes(SHEET_MACRO)) continue;
    let props = row?.[2];
    if (typeof props === "string") { try { props = JSON.parse(props); } catch { continue; } }
    const sheet = isObject(props) ? flat(props)?.plexus?.sheet : null;
    if (!isObject(sheet) || !Number.isInteger(sheet.id) || sheet.id < 1) continue;
    const r = sheet.sceneRect;
    const kind = typeof sheet.kind === "string" ? sheet.kind : "excalidraw";
    const usable = kind === "excalidraw" && isObject(r) && [r.x, r.y, r.w, r.h].every(finite) && r.w > 0 && r.h > 0 && finite(sheet.w) && finite(sheet.h) && sheet.w > 0 && sheet.h > 0;
    out.push({
      uid: String(row?.[0] ?? ""), id: sheet.id, kind, drawingUid: String(sheet.drawingUid ?? ""), usable,
      sceneRect: usable ? { x: r.x, y: r.y, w: r.w, h: r.h } : null,
      w: finite(sheet.w) ? sheet.w : 0, h: finite(sheet.h) ? sheet.h : 0, paper: sheet.paper ?? "", made: finite(sheet.made) ? sheet.made : 0,
      print: isObject(sheet.print) ? { theme: sheet.print.theme === "dark" ? "dark" : "light", background: sheet.print.background === "white" ? "white" : "drawn", includeFrames: sheet.print.includeFrames === true } : null,
      lifted: Array.isArray(sheet.lifted) ? sheet.lifted : [],
    });
  }
  return out;
}

// This drawing's liftable sheets, newest first.
export function pickList(records, drawingUid) {
  return (records ?? []).filter((r) => r.usable && r.drawingUid === drawingUid).sort((a, b) => b.made - a.made || b.id - a.id);
}

// Sizes (mm) liftPhoto tries to read a sheet code at: the graph's own printed sizes first, then the core's papers both ways round.
export function sheetSizes(records, papers = PAPER_SIZES) {
  const seen = new Set();
  const out = [];
  const add = (w, h) => {
    const key = `${Math.round(w * 100)}x${Math.round(h * 100)}`;
    if (!(w > 0) || !(h > 0) || seen.has(key)) return;
    seen.add(key);
    out.push({ w, h });
  };
  for (const r of records ?? []) if (r.usable) add(r.w, r.h);
  for (const p of Object.values(papers)) { add(p.w, p.h); add(p.h, p.w); }
  return out;
}

// What a lift knows about the photo's sheet: { status: "ok", record } | { status: "pick", reason, message } (ask which sheet) |
// { status: "stop", message, open? } (not ours to lift).
// info: what liftPhoto tells renderOriginal ({ sheetId, codeOk, codeGuess, marked }); picked: the uid of the record the user chose.
// A guessed code (codeGuess: the core matched the unread strip to one of the ids it was given) counts like a read one; it can
// only name an id the host passed in, and the record lookup below still has to find it.
export function lookupSheet({ info, records, drawingUid, picked = "" } = {}) {
  const list = records ?? [];
  if (picked) {
    const record = list.find((r) => r.uid === picked && r.usable && r.drawingUid === drawingUid);
    if (record) return { status: "ok", record };
  }
  if (!info?.marked) return { status: "pick", reason: "no-marks", message: NO_MARKS_TEXT };
  if (!(info.codeOk || info.codeGuess) || !info.sheetId) return { status: "pick", reason: "no-code", message: NO_CODE_TEXT };
  const same = list.filter((r) => r.id === info.sheetId);
  if (!same.length) return { status: "pick", reason: "unknown-id", message: NO_RECORD };
  const mine = same.find((r) => r.usable && r.drawingUid === drawingUid);
  if (mine) return { status: "ok", record: mine };
  const other = same.find((r) => r.kind !== "excalidraw") ?? null;
  if (other) return { status: "stop", message: FROM_DIAGRAM };
  const away = same.find((r) => r.usable && r.drawingUid && r.drawingUid !== drawingUid);
  if (away) return { status: "stop", message: FROM_OTHER, open: away.drawingUid };
  return { status: "pick", reason: "unknown-id", message: NO_RECORD };
}

// The elements the printed sheet showed and where their picture lands on a w x h canvas of the whole paper. sheet: a record
// with sceneRect; elements: the drawing's live elements; appState: with frameRendering set the way the sheet was printed.
// Elements a lift added (customData.plexus.lift, any layer) are left out, so a second lift of the same photo sees the sheet as printed.
// Roam's PNG covers exportBounds of the exported elements (no padding), so it sits at those bounds in the scene.
// The most pixels either side of the export may have, so one tile of a poster does not export the whole poster at full scale.
export const EXPORT_MAX_SIDE = 4096;

export function planOriginal({ sheet, w, h, elements, appState } = {}) {
  const rect = sheet?.sceneRect;
  if (!rect || !(w > 0) || !(h > 0)) return null;
  const hit = liveElements(elements ?? []).filter((el) => {
    if (el?.customData?.plexus?.lift) return false;
    const b = elementBounds(el);
    return b[2] > rect.x && b[0] < rect.x + rect.w && b[3] > rect.y && b[1] < rect.y + rect.h;
  });
  const kx = w / rect.w;
  const ky = h / rect.h;
  const base = { ids: [], bounds: null, draw: null, scale: 1 };
  if (!hit.length) return base;
  const eb = exportBounds(hit, appState);
  if (!eb) return base;
  // The export scale is what Roam's PNG export takes (1 to 4); drawImage shrinks the picture into `draw`. A large export is lowered
  // to stay within EXPORT_MAX_SIDE a side, but not below 1.
  const side = Math.max(eb[2] - eb[0], eb[3] - eb[1]);
  const wanted = Math.min(4, Math.max(1, Math.max(kx, ky)));
  return {
    ids: hit.map((el) => el.id),
    bounds: eb,
    draw: { x: (eb[0] - rect.x) * kx, y: (eb[1] - rect.y) * ky, w: (eb[2] - eb[0]) * kx, h: (eb[3] - eb[1]) * ky },
    scale: side > 0 ? Math.max(1, Math.min(wanted, EXPORT_MAX_SIDE / side)) : wanted,
  };
}

// ---- a dropped image ----

export const MIN_LIFT_BYTES = 120000;
export const PROBE_SIDE = 1200;
export const PROBE_MS = 300;

// The one image file of a drop worth a look for marks: exactly one file, a photo type, big enough to be a photo of a page.
export function dropCandidate(files, minBytes = MIN_LIFT_BYTES) {
  const list = Array.from(files ?? []);
  if (list.length !== 1) return null;
  const f = list[0];
  const type = String(f?.type ?? "").toLowerCase();
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(type)) return null;
  return Number(f.size) >= minBytes ? f : null;
}

// The size a photo is shrunk to for the quick look: the long side at most `side`.
export function probeSize(width, height, side = PROBE_SIDE) {
  const long = Math.max(width, height);
  if (!(long > 0)) return { width: 1, height: 1 };
  const k = long > side ? side / long : 1;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

// After the quick look: "prompt" (marks found in time: ask) or "insert" (the ordinary picture insert, now).
export const dropChoice = ({ marked = false, timedOut = false } = {}) => (marked && !timedOut ? "prompt" : "insert");

// ---- the words under a highlight ----

// The text of the pdf.js items whose vertical centre lies inside `box` and that overlap it sideways (page fractions { x1, y1, x2, y2 }), in reading order.
// items: getTextContent().items; view: { width, height, transform } of the page at scale 1 (pdf.js viewport).
// The part of one wide text item (a scanned page's OCR row can be a whole line) whose character centres lie inside the box,
// trimmed to whole words; a box inside one word gives that word. Returns { text, start } or null.
function charsInside(str, left, right, box) {
  const n = str.length;
  const width = right - left;
  let lo = -1;
  let hi = -1;
  for (let i = 0; i < n; i++) {
    const c = left + ((i + 0.5) / n) * width;
    if (c < box.x1 || c > box.x2) continue;
    if (lo < 0) lo = i;
    hi = i;
  }
  if (lo < 0) return null;
  const sp = (i) => /\s/.test(str[i]);
  if (lo > 0 && !sp(lo - 1) && !sp(lo)) {
    const next = str.slice(lo, hi + 1).search(/\s/);
    if (next < 0) { while (lo > 0 && !sp(lo - 1)) lo--; } else lo += next;
  }
  if (hi < n - 1 && !sp(hi + 1) && !sp(hi)) {
    const part = str.slice(lo, hi + 1);
    const at = part.search(/\s\S*$/);
    if (at < 0) { while (hi < n - 1 && !sp(hi + 1)) hi++; } else hi = lo + at;
  }
  const text = str.slice(lo, hi + 1).trim();
  return text ? { text, start: lo } : null;
}

export function textInBox(items, view, box) {
  const t = view?.transform;
  if (!Array.isArray(t) || t.length !== 6 || !(view.width > 0) || !(view.height > 0) || !box) return "";
  const at = (x, y) => [t[0] * x + t[2] * y + t[4], t[1] * x + t[3] * y + t[5]];
  const rows = [];
  for (const it of items ?? []) {
    const str = typeof it?.str === "string" ? it.str : "";
    const m = it?.transform;
    if (!str.trim() || !Array.isArray(m) || m.length < 6) continue;
    const [ax, ay] = at(m[4], m[5]);
    const [bx, by] = at(m[4] + (Number(it.width) || 0), m[5] + (Number(it.height) || 0));
    const cy = (ay + by) / 2 / view.height;
    const left = Math.min(ax, bx) / view.width;
    const right = Math.max(ax, bx) / view.width;
    if (cy < box.y1 || cy > box.y2 || right < box.x1 || left > box.x2) continue;
    let text = str;
    let from = Math.min(ax, bx);
    if (left < box.x1 || right > box.x2) {
      const part = charsInside(str, left, right, box);
      if (!part) continue;
      from = Math.min(ax, bx) + (part.start / str.length) * Math.abs(bx - ax);
      text = part.text;
    }
    rows.push({ str: text, x: from, y: (ay + by) / 2, h: Math.max(1, Math.abs(by - ay)) });
  }
  rows.sort((p, q) => p.y - q.y || p.x - q.x);
  const lines = [];
  for (const r of rows) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(r.y - last.y) < 0.5 * Math.max(r.h, last.h)) last.parts.push(r);
    else lines.push({ y: r.y, parts: [r] });
  }
  return lines.map((l) => l.parts.sort((p, q) => p.x - q.x).map((p) => p.str).join(" ")).join(" ").replace(/\s+/g, " ").trim();
}
