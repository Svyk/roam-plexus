// Named shape libraries kept on Roam pages. Pure: names, titles, queries, rows and the plan of a move or copy.
// Layout (the same as Plexus/Templates): the page `Plexus/Libraries/<Name>` holds one block per shape, the shape's
// name as plain text, and under it one drawing block with the shape's elements.
export const LIBRARIES_PREFIX = "Plexus/Libraries/";
export const LIBRARY_CAP = 500;
export const LIBRARY_NAME_MAX = 40;
export const SHAPE_NAME_MAX = 60;
export const DEVICE = "device";
export const DEVICE_LABEL = "This device";
export const COMPUTER_LABEL = "This computer";
export const LIBRARY_EMPTY_GRAPH = "Select shapes and press Add selection. This library syncs through your graph.";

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
  if (sameName(name, DEVICE_LABEL) || sameName(name, COMPUTER_LABEL) || sameName(name, DEVICE)) return { name, error: "That name is taken by the editor library" };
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
export function transferMessage({ move, count, to, skipped = 0, failed = 0, kept = [] }) {
  const label = to === DEVICE ? DEVICE_LABEL : to;
  const n = `${count} ${count === 1 ? "shape" : "shapes"}`;
  const verb = move ? "Moved" : "Copied";
  const names = (kept ?? []).filter(Boolean);
  const shown = names.slice(0, 3).join(", ") + (names.length > 3 ? ` and ${names.length - 3} more` : "");
  const failure = failed ? (shown ? `${failed} failed: ${shown}` : `${failed} failed`) : "";
  const tail = [skipped ? `${skipped} left out` : "", failure].filter(Boolean).join(", ");
  return `${verb} ${n} to ${label}${tail ? ` (${tail})` : ""}`;
}

// ---- where a library lives
export const GRAPH_GROUP = "In this graph";
export const DEVICE_GROUP = "On this computer";
export const SYNCED_NOTE = "Synced with the graph";
export const DEVICE_NOTE = "Only on this computer";

// "Saved on this computer only" is what the native Add to library does; the graph libraries are the way out of it.
export const NATIVE_ADD_NOTE = "Saved on this computer only";

// The target the setting names. Returns { target } (DEVICE or a library name) or { ask: true }. `names` are the
// libraries that exist. auto: the one library when there is exactly one, else ask. A library that is gone asks.
export function resolveLibraryTarget(setting, names = []) {
  const text = String(setting ?? "").replace(/\s+/g, " ").trim();
  const list = Array.isArray(names) ? names : [];
  const lower = text.toLowerCase();
  if (!text || lower === "auto") return list.length === 1 ? { target: list[0] } : { ask: true };
  if (lower === "ask") return { ask: true };
  if (lower === DEVICE || lower === DEVICE_LABEL.toLowerCase() || lower === COMPUTER_LABEL.toLowerCase()) return { target: DEVICE };
  const hit = list.find((n) => n.toLowerCase() === lower);
  return hit ? { target: hit } : { ask: true };
}

// The label of the toast action after a native Add to library: one graph library is named, else a chooser.
export function moveActionLabel(names = []) {
  const list = Array.isArray(names) ? names : [];
  return list.length === 1 ? `Move to ${list[0]}` : "Move to a library…";
}

// Ids that appear in `after` and not in `before`, in `after` order. Items without an id are ignored.
export function newItemIds(before, after) {
  const had = new Set((Array.isArray(before) ? before : []).map((it) => it?.id).filter((id) => id != null));
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(after) ? after : []) {
    const id = it?.id;
    if (id == null || had.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

// Rows of the "Move device shapes" form: one checkbox per device shape, key `i<index>`, all checked.
export function deviceChoices(rows) {
  return (Array.isArray(rows) ? rows : []).map((row, i) => ({ key: `i${i}`, label: `${row.name} (${row.meta || "shape"})`, row }));
}

// The rows whose checkbox is ticked in `values`.
export function pickedChoices(choices, values) {
  return (choices ?? []).filter((c) => values?.[c.key]).map((c) => c.row);
}

// ---- built-in read-only shape libraries (registered at startup, e.g. starter library)
const builtins = new Map();

// Registers a read-only built-in library ({ id, name, items }). Re-registering the same id replaces it.
// Returns an unregister function.
export function registerBuiltinLibrary({ id, name, items } = {}) {
  const key = String(id ?? "").trim();
  const label = String(name ?? "").trim();
  if (!key || !label) throw new Error("A built-in library needs an id and a name");
  const raw = typeof items === "function" ? items() : items;
  const list = (Array.isArray(raw) ? raw : []).filter((it) => it && Array.isArray(it.elements) && it.elements.length);
  const entry = Object.freeze({ id: key, name: label, items: Object.freeze(list) });
  builtins.set(key, entry);
  return () => {
    if (builtins.get(key) === entry) builtins.delete(key);
  };
}

// Returns all registered built-in libraries in registration order.
export function builtinLibraries() {
  return [...builtins.values()];
}
