import { nonce, selectionUnits } from "./elements.js";
import { classifyLink } from "./link-tools.js";
import { commonBounds } from "./scene.js";

// Excalidraw library files (.excalidrawlib): build items from a selection, write and read the file, and place an
// item back into a drawing. Pure: no DOM, no Roam.
export const LIBRARY_TYPE = "excalidrawlib";
export const MAX_ITEMS = 2000;
export const MAX_BYTES = 5 * 1024 * 1024;
export const NAME_LIMIT = 40;

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const randomId = () => `plx${Math.random().toString(36).slice(2, 12)}`;

const nameOf = (elements) => {
  const t = elements.find((el) => el.type === "text" && typeof el.text === "string" && el.text.trim());
  return t ? t.text.replace(/\s+/g, " ").trim().slice(0, NAME_LIMIT).trim() : "";
};

// Deep copy of a list of elements with fresh ids. References that leave the list are dropped; groups get fresh ids.
export function cloneElements(elements, { newId = randomId, now = Date.now() } = {}) {
  const fresh = elements.map(() => String(newId()));
  const idMap = new Map();
  elements.forEach((el, i) => { if (!idMap.has(el.id)) idMap.set(el.id, fresh[i]); });
  const groupMap = new Map();
  const mapGroup = (g) => {
    if (!groupMap.has(g)) groupMap.set(g, String(newId()));
    return groupMap.get(g);
  };
  const binding = (b) => (b && idMap.has(b.elementId) ? { ...b, elementId: idMap.get(b.elementId) } : null);
  return elements.map((el, i) => {
    const copy = JSON.parse(JSON.stringify(el));
    copy.id = fresh[i];
    copy.frameId = null;
    copy.isDeleted = false;
    copy.locked = false;
    copy.index = null;
    copy.version = 1;
    copy.versionNonce = nonce();
    copy.updated = now;
    copy.groupIds = Array.isArray(el.groupIds) ? el.groupIds.map(mapGroup) : [];
    if (el.type === "text") copy.containerId = idMap.get(el.containerId) ?? null;
    if (Array.isArray(el.boundElements)) {
      copy.boundElements = el.boundElements.filter((b) => b && idMap.has(b.id)).map((b) => ({ ...b, id: idMap.get(b.id) }));
    }
    if ("startBinding" in el) copy.startBinding = binding(el.startBinding);
    if ("endBinding" in el) copy.endBinding = binding(el.endBinding);
    return copy;
  });
}

// One item per selection unit. { items, images } where images counts image elements left out.
export function libraryItems(elements, selectedIds, { newId = randomId, now = Date.now() } = {}) {
  const usable = (Array.isArray(elements) ? elements : []).filter((el) => el && !el.isDeleted && !el.locked);
  const units = selectionUnits(usable, selectedIds ?? []);
  const items = [];
  let images = 0;
  for (const unit of units) {
    const kept = unit.elements.filter((el) => el.type !== "image");
    images += unit.elements.length - kept.length;
    if (!kept.length) continue;
    items.push({
      id: String(newId()), status: "published", created: now, name: nameOf(kept),
      elements: cloneElements(kept, { newId, now }),
    });
  }
  return { items, images };
}

export function libraryFile(items, { source = "plexus" } = {}) {
  return JSON.stringify({ type: LIBRARY_TYPE, version: 2, source: String(source), libraryItems: items });
}

const validElement = (el) => !!el && typeof el === "object" && typeof el.type === "string" && finite(el.x) && finite(el.y)
  && (el.width === undefined || finite(el.width)) && (el.height === undefined || finite(el.height));

const SAFE_LINK = new Set(["page", "block", "url"]);

// Own "__proto__" keys (JSON.parse keeps them) are not copied; an unsafe link is cleared.
function sanitizeElement(el) {
  const out = {};
  for (const key of Object.keys(el)) if (key !== "__proto__") out[key] = el[key];
  if (out.link != null && !SAFE_LINK.has(classifyLink(out.link)?.kind)) out.link = null;
  return out;
}

// { items, error }. Accepts version 2 (`libraryItems`) and version 1 (`library`, a list of element lists).
export function parseLibraryFile(text, { newId = randomId, now = Date.now() } = {}) {
  if (typeof text !== "string" || !text.trim()) return { items: [], error: "The file is empty" };
  if (text.length > MAX_BYTES) return { items: [], error: "The library file is too large (5 MB limit)" };
  let data;
  try { data = JSON.parse(text); } catch { return { items: [], error: "This is not a library file" }; }
  if (!data || typeof data !== "object") return { items: [], error: "This is not a library file" };
  if (data.type !== undefined && data.type !== LIBRARY_TYPE) return { items: [], error: "This is not a library file" };
  const raw = Array.isArray(data.libraryItems) ? data.libraryItems : Array.isArray(data.library) ? data.library : null;
  if (!raw) return { items: [], error: "This is not a library file" };
  if (raw.length > MAX_ITEMS) return { items: [], error: `The library has more than ${MAX_ITEMS} shapes` };
  const items = [];
  const seen = new Set();
  for (const entry of raw) {
    const list = Array.isArray(entry) ? entry : Array.isArray(entry?.elements) ? entry.elements : null;
    if (!list) continue;
    const elements = list.filter(validElement).map(sanitizeElement);
    if (!elements.length) continue;
    let id = !Array.isArray(entry) && typeof entry.id === "string" && entry.id ? entry.id : String(newId());
    if (seen.has(id)) id = String(newId());
    seen.add(id);
    items.push({
      id,
      status: !Array.isArray(entry) && entry.status === "unpublished" ? "unpublished" : "published",
      created: !Array.isArray(entry) && finite(entry.created) ? entry.created : now,
      name: !Array.isArray(entry) && typeof entry.name === "string" ? entry.name.slice(0, 200) : "",
      elements,
    });
  }
  if (!items.length) return { items: [], error: "The library has no shapes" };
  return { items, error: null };
}

// Fresh-id copy of an item, centred on `center`. Never mutates the item.
export function instantiateItem(item, center, { newId = randomId, now = Date.now() } = {}) {
  const elements = cloneElements(item?.elements ?? [], { newId, now });
  const b = commonBounds(elements);
  if (!b || !finite(center?.x) || !finite(center?.y)) return elements;
  const dx = center.x - (b[0] + b[2]) / 2;
  const dy = center.y - (b[1] + b[3]) / 2;
  if (!finite(dx) || !finite(dy)) return elements;
  return elements.map((el) => ({ ...el, x: el.x + dx, y: el.y + dy }));
}

export function itemLabel(item, index) {
  const n = item?.elements?.length ?? 0;
  const count = `${n} ${n === 1 ? "element" : "elements"}`;
  return item?.name ? `${item.name} (${count})` : `Shape ${index + 1} (${count})`;
}

export function fileName(raw) {
  const clean = String(raw ?? "")
    .trim()
    .replace(/\.excalidrawlib$/i, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
    .trim()
    .slice(0, 80)
    .trim();
  return clean || "plexus-library";
}
