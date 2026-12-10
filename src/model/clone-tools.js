// Copies and z-order for the script API. Pure: inputs are never changed.
import { bump } from "./elements.js";

const rnd = () => Math.floor(Math.random() * 2 ** 31);
const newElementId = () => `plx${Math.random().toString(36).slice(2, 12)}`;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

export const makeId = newElementId;

// Copies of the live elements with new ids and seeds. Everything that points at another element in the set is remapped
// to the copy: boundElements, containerId, arrow bindings, groupIds (each group gets one new id) and frameId. A pointer to
// something outside the set is dropped (bindings and frames become null; an arrow keeps its points).
// input is an array, or clipboard JSON { elements }. offset { x, y } moves every copy.
export function cloneElements(input, { newId = newElementId, now = Date.now(), offset = null } = {}) {
  const list = Array.isArray(input) ? input : Array.isArray(input?.elements) ? input.elements : [];
  const src = list.filter((el) => el && typeof el === "object" && typeof el.id === "string" && !el.isDeleted);
  const ids = new Map();
  for (const el of src) if (!ids.has(el.id)) ids.set(el.id, String(newId()));
  const groups = new Map();
  const mapGroup = (g) => {
    if (!groups.has(g)) groups.set(g, `g${newElementId()}`);
    return groups.get(g);
  };
  const dx = isNum(offset?.x) ? offset.x : 0;
  const dy = isNum(offset?.y) ? offset.y : 0;
  return src.map((el) => {
    const out = structuredClone(el);
    out.id = ids.get(el.id);
    out.groupIds = (el.groupIds || []).map(mapGroup);
    out.seed = rnd();
    out.version = 1;
    out.versionNonce = rnd();
    out.updated = now;
    out.index = null;
    if (Array.isArray(el.boundElements)) out.boundElements = el.boundElements.filter((b) => ids.has(b?.id)).map((b) => ({ ...b, id: ids.get(b.id) }));
    if (el.containerId !== undefined) out.containerId = ids.get(el.containerId) ?? null;
    if (el.frameId !== undefined) out.frameId = ids.get(el.frameId) ?? null;
    for (const key of ["startBinding", "endBinding"]) {
      if (el[key] && typeof el[key] === "object") out[key] = ids.has(el[key].elementId) ? { ...el[key], elementId: ids.get(el[key].elementId) } : null;
    }
    if (dx || dy) {
      if (isNum(out.x)) out.x += dx;
      if (isNum(out.y)) out.y += dy;
    }
    return out;
  });
}

// The bound text of a container or arrow (by element or id), or null.
export function boundTextFor(elements, target) {
  const id = typeof target === "string" ? target : target?.id;
  if (!id || !Array.isArray(elements)) return null;
  return elements.find((el) => el && !el.isDeleted && el.type === "text" && el.containerId === id) ?? null;
}

export const Z_MODES = Object.freeze(["front", "back", "forward", "backward"]);

// New scene array with the elements (and the bound text of containers) moved in the stacking order of the live
// elements. how is "front", "back", "forward", "backward", or a position among the live elements. Deleted elements keep
// their slots and no `index` is written: Excalidraw re-derives indices from the array order. moved is 0 when nothing changed.
export function reorderElements(all, ids, how) {
  const arr = Array.isArray(all) ? all : [];
  const want = new Set(Array.isArray(ids) ? ids : [ids]);
  const liveSlots = [];
  arr.forEach((el, i) => { if (el && !el.isDeleted) liveSlots.push(i); });
  const live = liveSlots.map((i) => arr[i]);
  const picked = new Set();
  for (const el of live) if (want.has(el.id) || (el.type === "text" && el.containerId && want.has(el.containerId))) picked.add(el.id);
  if (!picked.size) return { elements: arr, moved: 0 };
  const sel = live.filter((el) => picked.has(el.id));
  const rest = live.filter((el) => !picked.has(el.id));
  let order;
  if (how === "front") order = [...rest, ...sel];
  else if (how === "back") order = [...sel, ...rest];
  else if (isNum(how)) {
    const at = Math.min(rest.length, Math.max(0, Math.round(how)));
    order = [...rest.slice(0, at), ...sel, ...rest.slice(at)];
  } else if (how === "forward") {
    order = [...live];
    for (let i = order.length - 2; i >= 0; i -= 1) {
      if (picked.has(order[i].id) && !picked.has(order[i + 1].id)) [order[i], order[i + 1]] = [order[i + 1], order[i]];
    }
  } else if (how === "backward") {
    order = [...live];
    for (let i = 1; i < order.length; i += 1) {
      if (picked.has(order[i].id) && !picked.has(order[i - 1].id)) [order[i], order[i - 1]] = [order[i - 1], order[i]];
    }
  } else {
    throw new Error("Unknown z-order move");
  }
  if (!order.some((el, i) => el !== live[i])) return { elements: arr, moved: 0 };
  // Change detection reads (id, version) only, so each picked element that changed place gets a new version.
  const was = new Map(live.map((el, i) => [el.id, i]));
  const next = arr.slice();
  liveSlots.forEach((slot, k) => { next[slot] = picked.has(order[k].id) && was.get(order[k].id) !== k ? bump(order[k]) : order[k]; });
  return { elements: next, moved: sel.length };
}
