// Named shape libraries kept on Roam pages. Pure: names, titles, queries, rows and the plan of a move or copy.
// Layout (the same as Plexus/Templates): the page `Plexus/Libraries/<Name>` holds one block per shape, the shape's
// name as plain text, and under it one drawing block with the shape's elements.
export const LIBRARIES_PREFIX = "Plexus/Libraries/";
export const LIBRARY_CAP = 500;
export const LIBRARY_NAME_MAX = 40;
export const SHAPE_NAME_MAX = 60;
export const DEVICE = "device";
export const DEVICE_LABEL = "This device";

const finite = (n) => typeof n === "number" && Number.isFinite(n);

// A library name that is safe in a page title: no brackets, tags, slashes or attribute marks.
export function cleanLibraryName(raw) {
  return String(raw ?? "")
    .replace(/\[\[|\]\]|#|[\\/]|::/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, LIBRARY_NAME_MAX)
    .trim();
}

// A shape name that is safe as plain block text: no refs, tags or attribute marks, one line.
export function cleanShapeName(raw, fallback = "") {
  const clean = String(raw ?? "")
    .replace(/\[\[|\]\]|\(\(|\)\)|#|::|\{\{|\}\}/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, SHAPE_NAME_MAX)
    .trim();
  return clean || fallback;
}

export const libraryTitle = (name) => `${LIBRARIES_PREFIX}${name}`;

export function libraryNameFromTitle(title) {
  const t = String(title ?? "");
  if (!t.startsWith(LIBRARIES_PREFIX)) return null;
  const name = t.slice(LIBRARIES_PREFIX.length);
  return name && !name.includes("/") ? name : null;
}

const sameName = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// { name, error }. `names` are the libraries that exist; `except` is the library being renamed.
export function checkLibraryName(raw, names = [], { except = null } = {}) {
  const name = cleanLibraryName(raw);
  if (!name) return { name: "", error: "Give the library a name" };
  if (sameName(name, DEVICE_LABEL) || sameName(name, DEVICE)) return { name, error: "That name is taken by the editor library" };
  if ((names ?? []).some((n) => sameName(n, name) && !(except != null && sameName(n, except)))) return { name, error: "A library with that name exists" };
  return { name, error: null };
}

// Page titles under Plexus/Libraries/, as [{ name, title, uid }] sorted by name.
export const LIBRARIES_QUERY = `[:find ?t ?u :where [?p :node/title ?t] [?p :block/uid ?u] [(clojure.string/starts-with? ?t "${LIBRARIES_PREFIX}")]]`;

export function mapLibraryRows(rows) {
  const out = [];
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const title = String(row?.[0] ?? "");
    const name = libraryNameFromTitle(title);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ name, title, uid: String(row?.[1] ?? "") });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}

// The shapes of one library page: a name block with a drawing block under it. Arguments travel as data.
export const SHAPES_QUERY = `[:find ?nu ?ns ?no ?du ?dt :in $ ?title :where [?p :node/title ?title] [?p :block/children ?n] [?n :block/uid ?nu] [?n :block/string ?ns] [?n :block/order ?no] [?n :block/children ?d] [?d :block/uid ?du] [?d :block/string ?ds] [(clojure.string/starts-with? ?ds "{{[[excalidraw]]}}")] [?d :edit/time ?dt]]`;

export function mapShapeRows(rows) {
  const byBlock = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const blockUid = String(row?.[0] ?? "");
    const drawingUid = String(row?.[3] ?? "");
    if (!blockUid || !drawingUid) continue;
    const prev = byBlock.get(blockUid);
    const order = finite(Number(row[2])) ? Number(row[2]) : 0;
    if (prev && prev.drawingUid <= drawingUid) continue;
    byBlock.set(blockUid, { blockUid, drawingUid, name: cleanShapeName(row[1]), order, editTime: finite(Number(row[4])) ? Number(row[4]) : 0 });
  }
  return [...byBlock.values()].sort((a, b) => a.order - b.order || (a.blockUid < b.blockUid ? -1 : 1));
}

// How many shapes may still be added.
export const roomLeft = (count) => Math.max(0, LIBRARY_CAP - (finite(count) ? count : 0));

// Names for new shapes: the item's own name, else "Shape N" counting on from what the library holds.
export function shapeNames(items, existing = 0) {
  return (items ?? []).map((item, i) => cleanShapeName(item?.name, `Shape ${existing + i + 1}`));
}

// What a move or copy does. `from` and `to` are DEVICE or a library name; ids are the item keys. Returns
// { error } or { from, to, move, count }.
export function planTransfer({ from, to, count, move }) {
  if (!count) return { error: "Select a shape first" };
  if (from === to) return { error: "Pick a different library" };
  return { from, to, move: !!move, count };
}

// A one-line sentence for the toast after a transfer.
export function transferMessage({ move, count, to, skipped = 0, failed = 0 }) {
  const label = to === DEVICE ? DEVICE_LABEL : to;
  const n = `${count} ${count === 1 ? "shape" : "shapes"}`;
  const verb = move ? "Moved" : "Copied";
  const tail = [skipped ? `${skipped} left out` : "", failed ? `${failed} failed` : ""].filter(Boolean).join(", ");
  return `${verb} ${n} to ${label}${tail ? ` (${tail})` : ""}`;
}
