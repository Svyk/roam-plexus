// Snips: a free rectangle of a drawing kept as a region block `{{[[plexus-region]]: k=box d=<uid> b=x,y,w,h}} caption`.
// Pure geometry and text for the snip tool, the picture mapping and the clipboard. No DOM, no graph.
import { MIN_BOX, normalizeBox, serializeRegion } from "./region.js";
import { VIEW_EXPORT_PADDING, boxSceneBBox, commonBounds, elementBounds, exportBounds, liveElements, regionSceneBBox } from "./scene.js";

export const SNAP_PX = 6;
export const SNAP_MARGIN = 4;
export const CAPTION_MAX = 60;
export const SNIP_WORD = "Snip";

const finite = (n) => Number.isFinite(n);

export { boxSceneBBox };

// regionSceneBBox knows boxes now; kept so callers that import it from here keep working.
export const regionBBox = regionSceneBBox;

// Two corners (any order) -> [x, y, w, h] in whole scene units, or null when smaller than MIN_BOX either way.
export function boxFromCorners(a, b) {
  if (!a || !b || ![a.x, a.y, b.x, b.y].every(finite)) return null;
  const x1 = Math.round(Math.min(a.x, b.x));
  const y1 = Math.round(Math.min(a.y, b.y));
  const x2 = Math.round(Math.max(a.x, b.x));
  const y2 = Math.round(Math.max(a.y, b.y));
  return normalizeBox([x1, y1, x2 - x1, y2 - y1]);
}

// The dragged rectangle { x1, y1, x2, y2 } from the press point to the pointer. square keeps the longer side on both.
export function dragRect(start, point, { square = false } = {}) {
  let dx = point.x - start.x;
  let dy = point.y - start.y;
  if (square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = (dx < 0 ? -1 : 1) * side;
    dy = (dy < 0 ? -1 : 1) * side;
  }
  return { x1: Math.min(start.x, start.x + dx), y1: Math.min(start.y, start.y + dy), x2: Math.max(start.x, start.x + dx), y2: Math.max(start.y, start.y + dy) };
}

export const moveRect = (r, dx, dy) => ({ x1: r.x1 + dx, y1: r.y1 + dy, x2: r.x2 + dx, y2: r.y2 + dy });

// Edges a box may snap to: just outside every live element's bounds (SNAP_MARGIN scene units), sorted. O(n log n).
export function snapTargets(elements, { margin = SNAP_MARGIN } = {}) {
  const xs = [];
  const ys = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted) continue;
    const b = elementBounds(el);
    if (!b || !b.every(finite)) continue;
    xs.push(b[0] - margin, b[2] + margin);
    ys.push(b[1] - margin, b[3] + margin);
  }
  xs.sort((p, q) => p - q);
  ys.sort((p, q) => p - q);
  return { xs, ys };
}

// The value in the sorted list nearest to v when within tol, else null. Binary search.
export function nearest(sorted, v, tol) {
  if (!Array.isArray(sorted) || !sorted.length || !finite(v)) return null;
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < v) lo = mid + 1; else hi = mid;
  }
  let best = null;
  for (const i of [lo - 1, lo]) {
    const c = sorted[i];
    if (c === undefined) continue;
    const d = Math.abs(c - v);
    if (d <= tol && (best === null || d < Math.abs(best - v))) best = c;
  }
  return best;
}

// Moves each edge of r to the nearest target within tol (scene units). which: the edges that may move.
export function snapRect(r, targets, tol, which = { x1: true, y1: true, x2: true, y2: true }) {
  if (!targets || !(tol > 0)) return { ...r };
  const out = { ...r };
  for (const key of ["x1", "x2"]) if (which[key]) { const s = nearest(targets.xs, r[key], tol); if (s !== null) out[key] = s; }
  for (const key of ["y1", "y2"]) if (which[key]) { const s = nearest(targets.ys, r[key], tol); if (s !== null) out[key] = s; }
  if (out.x2 - out.x1 < MIN_BOX || out.y2 - out.y1 < MIN_BOX) return { ...r };
  return out;
}

// A moved box snaps as a whole: the smallest shift that puts one of its edges on a target, each axis on its own.
export function snapMove(r, targets, tol) {
  if (!targets || !(tol > 0)) return { ...r };
  const shift = (list, a, b) => {
    const sa = nearest(list, a, tol);
    const sb = nearest(list, b, tol);
    const da = sa === null ? null : sa - a;
    const db = sb === null ? null : sb - b;
    if (da === null) return db ?? 0;
    if (db === null) return da;
    return Math.abs(da) <= Math.abs(db) ? da : db;
  };
  return moveRect(r, shift(targets.xs, r.x1, r.x2), shift(targets.ys, r.y1, r.y2));
}

const textOf = (el) => String(el?.originalText ?? el?.text ?? "");

// Words a caption may carry: no [[ ]], no ((uid)), no {{ }}, one space between words.
export function plainWords(text) {
  return String(text ?? "")
    .replace(/\(\([A-Za-z0-9_-]{9}\)\)/g, " ")
    .replace(/\{\{[^}]*\}\}/g, " ")
    .replace(/#?\[\[|\]\]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// At most max characters, cut at a word when one ends close enough, with an ellipsis when cut.
export function cutCaption(text, max = CAPTION_MAX) {
  const t = String(text ?? "").trim();
  if (t.length <= max) return t;
  const room = t.slice(0, max - 1);
  const space = room.lastIndexOf(" ");
  const cut = space >= max * 0.6 ? room.slice(0, space) : room;
  return `${cut.replace(/[\s,;:.-]+$/, "")}…`;
}

// The caption of a snip: the words of the text elements whose centre lies in the box, row by row, left to right in a row,
// at most CAPTION_MAX characters; "Snip N" when there are none.
export function snipCaption(elements, bbox, n = 1) {
  const hits = [];
  if (Array.isArray(bbox)) {
    for (const el of Array.isArray(elements) ? elements : []) {
      if (!el || el.isDeleted || el.type !== "text") continue;
      const b = elementBounds(el);
      const cx = (b[0] + b[2]) / 2;
      const cy = (b[1] + b[3]) / 2;
      if (cx < bbox[0] || cx > bbox[2] || cy < bbox[1] || cy > bbox[3]) continue;
      const words = plainWords(textOf(el));
      if (words) hits.push({ y: b[1], bottom: b[3], cy, x: b[0], words });
    }
  }
  // Rows first: a text whose middle lies within the row's height reads with that row, left to right.
  hits.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const h of hits) {
    const row = rows[rows.length - 1];
    if (row && h.cy >= row.top && h.cy <= row.bottom) { row.items.push(h); row.bottom = Math.max(row.bottom, h.bottom); }
    else rows.push({ top: h.y, bottom: h.bottom, items: [h] });
  }
  const ordered = rows.flatMap((row) => row.items.sort((a, b) => a.x - b.x));
  const text = cutCaption(ordered.map((h) => h.words).join(" "));
  return text || `${SNIP_WORD} ${Math.max(1, Math.floor(Number(n) || 1))}`;
}

// 1 + the snips the drawing already has (or the largest "Snip N" when that is more).
export function nextSnipNumber(regions) {
  let count = 0;
  let max = 0;
  for (const entry of Array.isArray(regions) ? regions : []) {
    const r = entry?.region ?? entry;
    if (r?.kind !== "box") continue;
    count += 1;
    const m = /^Snip (\d+)$/.exec(String(r.caption ?? "").trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return Math.max(count, max) + 1;
}

// The region block string of a snip, or null when the box or the drawing uid is not usable.
export function snipString({ drawingUid, box, caption }) {
  const b = normalizeBox(box);
  if (!b) return null;
  try {
    return serializeRegion({ kind: "box", drawingUid, b, caption });
  } catch {
    return null;
  }
}

// The scene rectangle [x1, y1, x2, y2] a picture of the drawing shows. bbox null: Roam's whole view picture
// (the drawing's export bounds plus padding). Otherwise bbox cut to that picture, rounded the way the cold crop is.
export function pictureSceneRect({ elements, appState, bbox = null, padding = VIEW_EXPORT_PADDING } = {}) {
  const cb = exportBounds(elements, appState);
  if (!cb) return bbox && bbox.every(finite) ? [...bbox] : null;
  const ox = cb[0] - padding;
  const oy = cb[1] - padding;
  const ew = Math.round(cb[2] - cb[0] + 2 * padding);
  const eh = Math.round(cb[3] - cb[1] + 2 * padding);
  if (!bbox) return [ox, oy, ox + ew, oy + eh];
  const x1 = Math.min(ew - 1, Math.max(0, Math.round(bbox[0] - ox)));
  const y1 = Math.min(eh - 1, Math.max(0, Math.round(bbox[1] - oy)));
  const x2 = Math.min(ew, Math.max(x1 + 1, Math.round(bbox[2] - ox)));
  const y2 = Math.min(eh, Math.max(y1 + 1, Math.round(bbox[3] - oy)));
  return [ox + x1, oy + y1, ox + x2, oy + y2];
}

// Point mapping between a picture on screen ({ left, top, width, height }) and the scene rectangle it shows.
// Null when either has no size.
export function pictureMapper(imgRect, sceneRect) {
  if (!imgRect || !(imgRect.width > 0) || !(imgRect.height > 0) || !Array.isArray(sceneRect)) return null;
  const sw = sceneRect[2] - sceneRect[0];
  const sh = sceneRect[3] - sceneRect[1];
  if (!(sw > 0) || !(sh > 0)) return null;
  const kx = sw / imgRect.width;
  const ky = sh / imgRect.height;
  return {
    toScene: (cx, cy) => ({ x: sceneRect[0] + (cx - imgRect.left) * kx, y: sceneRect[1] + (cy - imgRect.top) * ky }),
    toScreen: (x, y) => ({ x: imgRect.left + (x - sceneRect[0]) / kx, y: imgRect.top + (y - sceneRect[1]) / ky }),
    unitsPerPx: Math.max(kx, ky),
  };
}

// The view of the whole drawing (its live elements' bounds), or null for an empty one.
export const wholeBBox = (elements) => commonBounds(liveElements(elements));

// Live elements whose bounds meet the box: what a hot export of the box must draw.
export function boxMemberIds(region, elements) {
  const box = boxSceneBBox(region);
  if (box.error) return [];
  const [x1, y1, x2, y2] = box.bbox;
  const out = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted) continue;
    const b = elementBounds(el);
    if (b[0] < x2 && b[2] > x1 && b[1] < y2 && b[3] > y1) out.push(el.id);
  }
  return out;
}

// The fraction of a hot export of `members` that the box covers, cut to their bounds; null when the box misses them.
// Feed it to cropSvgToFraction.
export function boxExportFraction(region, members, appState) {
  const box = boxSceneBBox(region);
  const cb = exportBounds(members, appState);
  if (box.error || !cb) return null;
  // cropSvgToFraction measures fractions inside the padding, so the box is cut to the members' bounds.
  const w = cb[2] - cb[0];
  const h = cb[3] - cb[1];
  if (!(w > 0) || !(h > 0)) return null;
  const [bx1, by1, bx2, by2] = box.bbox;
  const x1 = Math.max(bx1, cb[0]);
  const y1 = Math.max(by1, cb[1]);
  const x2 = Math.min(bx2, cb[2]);
  const y2 = Math.min(by2, cb[3]);
  if (!(x2 > x1) || !(y2 > y1)) return null;
  return [(x1 - cb[0]) / w, (y1 - cb[1]) / h, (x2 - x1) / w, (y2 - y1) / h];
}

// ---- a region pasted onto another drawing: an image element that links to the region block and remembers the hash
// of the picture it shows, so it can be redrawn when the source drawing changes.
export const PICTURE_MAX = 800;
const UID_RE = /^[A-Za-z0-9_-]+$/;

export function snipMeta(el) {
  const m = el?.customData?.plexusSnip;
  return m && typeof m === "object" && typeof m.uid === "string" && UID_RE.test(m.uid) ? m : null;
}

export const isSnipPicture = (el) => !!el && !el.isDeleted && el.type === "image" && !!snipMeta(el);

// Width and height for a picture of a w x h region: its own size in scene units, scaled down so the longer side is at
// most max. Null for a size that is not usable.
export function pictureSize(w, h, max = PICTURE_MAX) {
  if (!(w > 0) || !(h > 0) || !finite(w) || !finite(h)) return null;
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.round(w * k * 100) / 100, height: Math.round(h * k * 100) / 100 };
}

// The image element: centred on at, linked to ((uid)). base comes from model/embeds.js baseElement.
export function snipPicture(base, { fileId, uid, hash, at, size }) {
  return {
    ...base,
    x: at.x - size.width / 2,
    y: at.y - size.height / 2,
    width: size.width,
    height: size.height,
    strokeColor: "transparent",
    fileId,
    status: "saved",
    scale: [1, 1],
    crop: null,
    link: `((${uid}))`,
    customData: { plexusSnip: { uid, hash: String(hash ?? "") } },
  };
}

// The patch after a redraw: same top-left and width, height from the new picture's proportions, the new hash.
// The old upload url is dropped so Roam uploads the new picture.
export function refreshedPicture(el, { fileId, hash, w, h }) {
  const width = Number(el.width) > 0 ? Number(el.width) : w;
  const height = w > 0 && h > 0 ? Math.max(1, Math.round((width * h) / w * 100) / 100) : el.height;
  const { firebaseUrl: _old, ...rest } = el.customData && typeof el.customData === "object" ? el.customData : {};
  return { fileId, width, height, scale: [1, 1], customData: { ...rest, plexusSnip: { uid: snipMeta(el).uid, hash: String(hash ?? "") } } };
}

// Pictures in the scene whose stored hash differs from the current one. hashOf(uid) -> string | null (null: skip).
export function stalePictures(elements, hashOf, cap = 50) {
  const out = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    if (out.length >= cap) break;
    if (!isSnipPicture(el) || el.locked) continue;
    const now = hashOf(snipMeta(el).uid);
    if (now != null && now !== snipMeta(el).hash) out.push(el);
  }
  return out;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// The text/html flavour of a copied snip: the picture, with the ref as its alt text. A data attribute marks it ours.
export function snipHtml(uid, dataUrl, { caption = "" } = {}) {
  const ref = `((${uid}))`;
  const src = typeof dataUrl === "string" && /^data:image\/(png|svg\+xml|jpeg|webp);/.test(dataUrl) ? dataUrl : "";
  const title = caption ? ` title="${escapeHtml(caption)}"` : "";
  if (!src) return `<span data-plexus-snip="${escapeHtml(uid)}">${escapeHtml(ref)}</span>`;
  return `<img data-plexus-snip="${escapeHtml(uid)}" src="${escapeHtml(src)}" alt="${escapeHtml(ref)}"${title}>`;
}

export const SNIP_HTML_MARK = "data-plexus-snip=";

// The uid a pasted text/plain + text/html pair holds when it is one of our snips; else null.
export function pastedSnipUid(plain, html) {
  const m = /^\s*\(\(([A-Za-z0-9_-]{9})\)\)\s*$/.exec(String(plain ?? ""));
  if (!m) return null;
  return String(html ?? "").includes(`${SNIP_HTML_MARK}"${m[1]}"`) ? m[1] : null;
}
