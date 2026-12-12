// Compare two scenes and rebuild an earlier one without writing anything. Pure logic, no DOM.
import { commonBounds, liveElements } from "./scene.js";

const round = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n * 100) / 100 : n ?? null);
const rounded = (list) => (Array.isArray(list) ? list.map((p) => (Array.isArray(p) ? p.map(round) : p)) : null);
const bindingId = (b) => b?.elementId ?? null;
const plexusOf = (el) => (el?.customData && typeof el.customData === "object" ? el.customData.plexus ?? null : null);

// The parts of an element a person would call a change. Version counters, seeds and timestamps are left out.
function signatureOf(el) {
  return JSON.stringify([
    round(el.x), round(el.y), round(el.width), round(el.height), round(el.angle),
    el.text ?? null, el.originalText ?? null, rounded(el.points),
    el.strokeColor ?? null, el.backgroundColor ?? null, el.fillStyle ?? null, round(el.strokeWidth), el.strokeStyle ?? null,
    el.roundness ?? null, round(el.opacity), el.link ?? null, el.fileId ?? null,
    el.groupIds ?? null, el.frameId ?? null, el.containerId ?? null,
    bindingId(el.startBinding), bindingId(el.endBinding),
    round(el.fontSize), el.fontFamily ?? null, el.textAlign ?? null,
    plexusOf(el),
  ]);
}

// then and now are element lists (deleted ones allowed). Ids of live elements only, in scene order.
export function diffScenes(then, now) {
  const before = new Map();
  for (const el of liveElements(then)) before.set(el.id, el);
  const out = { added: [], removed: [], changed: [], same: [] };
  const seen = new Set();
  for (const el of liveElements(now)) {
    seen.add(el.id);
    const old = before.get(el.id);
    if (!old) out.added.push(el.id);
    else if (signatureOf(old) !== signatureOf(el)) out.changed.push(el.id);
    else out.same.push(el.id);
  }
  for (const id of before.keys()) if (!seen.has(id)) out.removed.push(id);
  return out;
}

// The scene as it was before guard entries 0..index (newest first), the way restoreTo would write it. Older "before"
// wins, and ids an entry added are gone again. Returns a new list; nothing passed in is changed.
export function sceneAsOf(current, entries, index = 0) {
  const list = (Array.isArray(entries) ? entries : []).slice(0, Math.max(0, index) + 1);
  const before = new Map();
  const added = new Set();
  for (const entry of list) {
    for (const old of entry?.before ?? []) before.set(old.id, old);
    for (const id of entry?.added ?? []) added.add(id);
  }
  for (const id of added) before.delete(id);
  const have = new Set();
  const out = [];
  for (const el of current ?? []) {
    if (!el) continue;
    have.add(el.id);
    const old = before.get(el.id);
    if (old) out.push({ ...old });
    else if (added.has(el.id) && !el.isDeleted) out.push({ ...el, isDeleted: true });
    else out.push(el);
  }
  for (const old of before.values()) if (!have.has(old.id)) out.push({ ...old });
  return out;
}

// [x1, y1, x2, y2] around every live element of every list, or null when all are empty.
export function unionBounds(...lists) {
  return commonBounds(lists.flatMap((l) => (Array.isArray(l) ? l : [])));
}
