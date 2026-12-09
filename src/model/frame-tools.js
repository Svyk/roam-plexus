import { elementBounds, liveElements } from "./scene.js";
import { bump, translate } from "./elements.js";
import { nearestFrame } from "./frames.js";
import { boundsOf, fitView } from "./select-tools.js";

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const isFrame = (el) => !!el && (el.type === "frame" || el.type === "magicframe");
const nameOf = (el) => String(el?.name ?? "").trim();

export const liveFrames = (elements) => liveElements(elements).filter(isFrame);

const byPosition = (a, b) => num(a.y) - num(b.y) || num(a.x) - num(b.x) || String(a.id).localeCompare(String(b.id));

// Frames in reading order: by name (natural numbers) when every frame has one, else rows top to bottom,
// left to right. A frame joins a row when its vertical range overlaps the row's first frame by half or more.
export function readingOrder(frames) {
  const list = (Array.isArray(frames) ? frames : []).filter(isFrame);
  if (!list.length) return [];
  if (list.every((f) => nameOf(f))) {
    return [...list].sort((a, b) => collator.compare(nameOf(a), nameOf(b)) || byPosition(a, b));
  }
  const rows = [];
  for (const f of [...list].sort(byPosition)) {
    const top = num(f.y);
    const height = Math.max(0, num(f.height));
    const bottom = top + height;
    const row = rows.find((r) => {
      const overlap = Math.min(bottom, r.bottom) - Math.max(top, r.top);
      const smaller = Math.min(height, r.bottom - r.top);
      return overlap > 0 && (smaller <= 0 || overlap >= smaller / 2);
    });
    if (row) row.items.push(f);
    else rows.push({ top, bottom, items: [f] });
  }
  return rows.flatMap((r) => r.items.sort((a, b) => num(a.x) - num(b.x) || byPosition(a, b)));
}

// [{ id, label, frame }] in reading order. An unnamed frame is "Frame N" by its place in the order.
export function frameChoices(frames) {
  return readingOrder(frames).map((frame, i) => ({ id: frame.id, label: nameOf(frame) || `Frame ${i + 1}`, frame }));
}

export const childrenOf = (elements, frame) => liveElements(elements).filter((el) => el.frameId === frame.id && el.id !== frame.id);

// Children plus the bound text of those children (bound text may not carry the frame id).
export function unitIds(elements, frame) {
  const ids = new Set(childrenOf(elements, frame).map((el) => el.id));
  for (const el of liveElements(elements)) if (el.type === "text" && el.containerId && ids.has(el.containerId)) ids.add(el.id);
  return ids;
}

export const emptyFrames = (elements) => liveFrames(elements).filter((f) => !childrenOf(elements, f).length);

export function viewCentre(state) {
  const zoom = num(state?.zoom?.value, 1) || 1;
  return { x: num(state?.width) / 2 / zoom - num(state?.scrollX), y: num(state?.height) / 2 / zoom - num(state?.scrollY) };
}

// appState patch that frames `frame` in the view with `margin` px around it; null when the canvas has no size.
export function zoomPatch(frame, state, margin = 48) {
  const [minX, minY, maxX, maxY] = elementBounds(frame);
  const view = fitView({ minX, minY, maxX, maxY }, state, margin);
  if (!view || ![view.zoom, view.scrollX, view.scrollY].every(Number.isFinite)) return null;
  return { zoom: { value: view.zoom }, scrollX: view.scrollX, scrollY: view.scrollY };
}

// The frame a step starts from: the selected one (last in order going forward, first going back), else the one
// nearest the view centre.
export function stepStart(ordered, selectedIds, state, dir) {
  const sel = ordered.filter((f) => selectedIds.has(f.id));
  if (sel.length) return dir < 0 ? sel[0] : sel[sel.length - 1];
  return nearestFrame(ordered, viewCentre(state)) ?? ordered[0] ?? null;
}

export function stepFrame(ordered, start, dir) {
  if (!ordered.length) return null;
  const at = ordered.findIndex((f) => f.id === start?.id);
  if (at < 0) return ordered[dir < 0 ? ordered.length - 1 : 0];
  return ordered[(at + (dir < 0 ? -1 : 1) + ordered.length) % ordered.length];
}

export function numberedNames(ordered, prefix = "", start = 1) {
  const first = Math.trunc(num(start, 1));
  const p = String(prefix ?? "").trim();
  return new Map(ordered.map((f, i) => [f.id, p ? `${p} ${first + i}` : `${first + i}`]));
}

// Map(id -> bumped frame) for frames renamed to `names` (id -> name); locked frames and unchanged names are left out.
export function renamePatches(elements, names) {
  const out = new Map();
  for (const f of liveFrames(elements)) {
    if (f.locked || !names.has(f.id)) continue;
    const name = names.get(f.id);
    if ((f.name ?? null) === name) continue;
    out.set(f.id, bump(f, { name }));
  }
  return out;
}

// { changed: Map(id -> bumped frame), skipped } where each frame wraps its children (bound text included) with padding.
export function fitPatches(elements, frames, padding = 24) {
  const pad = Math.max(0, num(padding, 24));
  const byId = new Map(liveElements(elements).map((el) => [el.id, el]));
  const changed = new Map();
  let skipped = 0;
  for (const f of frames) {
    const current = byId.get(f.id);
    if (!current || !isFrame(current) || current.locked) continue;
    const box = boundsOf([...unitIds(elements, current)].map((id) => byId.get(id)).filter(Boolean));
    if (!box) { skipped += 1; continue; }
    const rect = { x: box.minX - pad, y: box.minY - pad, width: box.maxX - box.minX + 2 * pad, height: box.maxY - box.minY + 2 * pad };
    if (!Object.values(rect).every(Number.isFinite) || rect.width <= 0 || rect.height <= 0) { skipped += 1; continue; }
    changed.set(current.id, bump(current, rect));
  }
  return { changed, skipped };
}

// Grid slots for `ordered` frames, row-major, top-left at the set's current top-left. Columns share the widest
// frame's width and rows the tallest frame's height. Returns Map(id -> { x, y }).
export function gridSlots(ordered, columns = 3, gap = 80) {
  if (!ordered.length) return new Map();
  const cols = Math.min(Math.max(1, Math.trunc(num(columns, 3))), ordered.length);
  const g = Math.max(0, num(gap, 80));
  const colW = Array(cols).fill(0);
  const rowH = [];
  ordered.forEach((f, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    colW[c] = Math.max(colW[c], Math.max(0, num(f.width)));
    rowH[r] = Math.max(rowH[r] ?? 0, Math.max(0, num(f.height)));
  });
  const x0 = Math.min(...ordered.map((f) => num(f.x)));
  const y0 = Math.min(...ordered.map((f) => num(f.y)));
  const colX = colW.map((_, c) => x0 + colW.slice(0, c).reduce((s, w) => s + w + g, 0));
  const rowY = rowH.map((_, r) => y0 + rowH.slice(0, r).reduce((s, h) => s + h + g, 0));
  return new Map(ordered.map((f, i) => [f.id, { x: colX[i % cols], y: rowY[Math.floor(i / cols)] }]));
}

// Map(id -> bumped element) for the tidy: each unlocked frame and its unlocked children (bound text included)
// move by the frame's offset to its slot.
export function tidyPatches(elements, ordered, columns = 3, gap = 80) {
  const slots = gridSlots(ordered, columns, gap);
  const byId = new Map(liveElements(elements).map((el) => [el.id, el]));
  const out = new Map();
  for (const f of ordered) {
    if (f.locked) continue;
    const slot = slots.get(f.id);
    const dx = slot.x - num(f.x);
    const dy = slot.y - num(f.y);
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) continue;
    out.set(f.id, translate(f, dx, dy));
    for (const id of unitIds(elements, f)) {
      const el = byId.get(id);
      if (el && !el.locked && !out.has(id)) out.set(id, translate(el, dx, dy));
    }
  }
  return out;
}
