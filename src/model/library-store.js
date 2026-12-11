import { parseCategoryLine, parseKeywordsLine } from "./shape-payload.js";

// Named shape libraries kept on Roam pages. Pure: names, titles, queries, rows and the plan of a move or copy.
// Layout: the page `Plexus/Libraries/<Name>` holds one collapsed plain-text block per shape, with optional
// `Category:: [[Shapes/<Category>]]` and `Keywords:: a, b` children plus a ```` ```plexus-shape ```` data child.
// Legacy libraries with a `{{[[excalidraw]]}}` drawing child continue to be read untouched.
export const LIBRARIES_PREFIX = "Plexus/Libraries/";
export const LIBRARY_SOFT_LIMIT = 10000;
export const LIBRARY_CAP = LIBRARY_SOFT_LIMIT;
export const LIBRARY_NAME_MAX = 40;
export const SHAPE_NAME_MAX = 60;
export const DEVICE = "device";
export const DEVICE_LABEL = "This device";
export const COMPUTER_LABEL = "This computer";
export const LIBRARY_EMPTY_GRAPH = "Select shapes and press Add selection. This library syncs through your graph.";

// True when a block string is a Roam attribute block (`Name:: value`), e.g. `Source:: https://...` on a library page.
export const isAttributeBlock = (text) => /^[^:\r\n]+::/.test(String(text ?? "").trim());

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

// Light index query for one library page. Selective clause (`:node/title`) first; never returns payload strings.
// Matches any code fence containing `plexus-shape/` (including ```plain text from fromMarkdown and ```plexus-shape),
// plus the legacy {{[[excalidraw]]}} format, Category:: and Keywords::. Page-level attribute blocks (`Name::`) are ignored.
export const SHAPES_QUERY = `[:find ?nu ?ns ?no ?cu ?ct ?kind ?meta :in $ ?title :where [?p :node/title ?title] [?p :block/children ?n] [?n :block/uid ?nu] [?n :block/string ?ns] (not [(clojure.string/includes? ?ns "::")]) [?n :block/order ?no] [?n :block/children ?c] [?c :block/uid ?cu] [?c :block/string ?cs] [(get-else $ ?c :edit/time 0) ?ct] (or (and [(clojure.string/starts-with? ?cs "\`\`\`")] [(clojure.string/includes? ?cs "plexus-shape/")] [(ground "shape") ?kind] [(ground "") ?meta]) (and [(clojure.string/starts-with? ?cs "{{[[excalidraw]]}}")] [(ground "drawing") ?kind] [(ground "") ?meta]) (and [(clojure.string/starts-with? ?cs "Category::")] [(ground "category") ?kind] [(str ?cs) ?meta]) (and [(clojure.string/starts-with? ?cs "Keywords::")] [(ground "keywords") ?kind] [(str ?cs) ?meta]))]`;

// Maps query rows (both new 7-column rows and legacy 5-column drawing rows) into a light shape index:
// [{ uid, blockUid, name, order, category, keywords, dataUid, drawingUid, editTime, format }].
// Ignores direct-child page attribute blocks (e.g. `Source:: ...`).
export function mapShapeRows(rows) {
  const byBlock = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row)) continue;
    const uid = String(row[0] ?? "");
    const childUid = String(row[3] ?? "");
    if (!uid || !childUid) continue;
    if (isAttributeBlock(row[1])) continue;
    const order = finite(Number(row[2])) ? Number(row[2]) : 0;
    const editTime = finite(Number(row[4])) ? Number(row[4]) : 0;
    const kind = row.length >= 6 && row[5] != null ? String(row[5]) : "drawing";
    const meta = row.length >= 7 && row[6] != null ? String(row[6]) : "";

    let entry = byBlock.get(uid);
    if (!entry) {
      entry = {
        uid,
        blockUid: uid,
        name: cleanShapeName(row[1]),
        order,
        category: null,
        keywords: [],
        dataUid: null,
        drawingUid: null,
        editTime: 0,
        format: null,
      };
      byBlock.set(uid, entry);
    }

    if (kind === "shape") {
      if (entry.format !== "shape" || (entry.dataUid && childUid < entry.dataUid)) {
        entry.dataUid = childUid;
        entry.editTime = editTime;
        entry.format = "shape";
        entry.drawingUid = null;
      }
    } else if (kind === "drawing") {
      if (entry.format !== "shape") {
        if (!entry.dataUid || childUid < entry.dataUid) {
          entry.dataUid = childUid;
          entry.drawingUid = childUid;
          entry.editTime = editTime;
          entry.format = "drawing";
        }
      }
    } else if (kind === "category") {
      const cat = parseCategoryLine(meta);
      if (cat && !entry.category) entry.category = cat;
    } else if (kind === "keywords") {
      const kws = parseKeywordsLine(meta);
      if (kws.length) {
        const seen = new Set(entry.keywords.map((k) => k.toLowerCase()));
        for (const kw of kws) {
          if (!seen.has(kw.toLowerCase())) {
            seen.add(kw.toLowerCase());
            entry.keywords.push(kw);
          }
        }
      }
    }
  }

  return [...byBlock.values()]
    .filter((e) => e.dataUid && e.format)
    .sort((a, b) => a.order - b.order || (a.uid < b.uid ? -1 : 1));
}

// How many shapes remain below the soft limit of 10,000.
export const roomLeft = (count) => Math.max(0, LIBRARY_SOFT_LIMIT - (finite(count) ? count : 0));

// Names for new shapes: the item's own name, else "Shape N" counting on from what the library holds.
export function shapeNames(items, existing = 0) {
  return (items ?? []).map((item, i) => cleanShapeName(item?.name, `Shape ${existing + i + 1}`));
}

// Target graph library name for installing a built-in library ("Visual notes (starter)" -> "Visual notes").
export function targetNameForBuiltin(lib) {
  const raw = String(lib?.name ?? "");
  const stripped = cleanLibraryName(raw.replace(/\s*\(starter\)\s*$/i, ""));
  return stripped || cleanLibraryName(raw) || "Visual notes";
}

// Filters `incoming` shapes to only those whose cleaned name does not already exist in `existingNames`.
export function missingShapesToInstall(existingNames, incoming) {
  const have = new Set();
  for (const name of Array.isArray(existingNames) ? existingNames : []) {
    const clean = cleanShapeName(name);
    if (clean) have.add(clean.toLowerCase());
  }
  const out = [];
  for (const shape of Array.isArray(incoming) ? incoming : []) {
    const clean = cleanShapeName(shape?.name);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (have.has(key)) continue;
    have.add(key);
    out.push(shape);
  }
  return out;
}

// Computes how a built-in library chip should render given the graph libraries currently in the graph:
// - No matching graph library -> visible as `builtin.name` with button "Add to my graph".
// - Matching graph library holds every built-in shape name -> hidden.
// - Matching graph library is missing N names -> visible as "<target> (built-in)" with "Add N missing to my graph".
export function builtinChipState(builtin, graphLibs = [], existingNamesOf = () => []) {
  const target = targetNameForBuiltin(builtin);
  const rawName = String(builtin?.name ?? "").trim() || target;
  const match = (Array.isArray(graphLibs) ? graphLibs : []).find(
    (l) => l && (sameName(l.name, target) || sameName(l.name, rawName)),
  );
  if (!match) {
    return {
      hidden: false,
      label: rawName,
      buttonLabel: "Add to my graph",
      missingCount: null,
      target,
    };
  }
  const index = typeof builtin.getIndex === "function" ? builtin.getIndex() : (builtin.items ?? []);
  const existing = existingNamesOf(match.name) ?? [];
  const missing = missingShapesToInstall(existing, index);
  if (missing.length === 0) {
    return {
      hidden: true,
      label: `${target} (built-in)`,
      buttonLabel: "",
      missingCount: 0,
      target,
    };
  }
  return {
    hidden: false,
    label: `${target} (built-in)`,
    buttonLabel: `Add ${missing.length} missing to my graph`,
    missingCount: missing.length,
    target,
  };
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

// ---- built-in read-only shape libraries (registered lazily at startup, e.g. starter library)
const builtins = new Map();

// Registers a read-only built-in library ({ id, name, index, items, version }).
// Neither `index()` nor `items()` is called at registration time: `index()` runs when the panel first needs it,
// and `items()` runs only when an element is actually needed. Re-registering the same id replaces it.
// Returns an unregister function.
export function registerBuiltinLibrary({ id, name, index = null, items = null, version = "1" } = {}) {
  const key = String(id ?? "").trim();
  const label = String(name ?? "").trim();
  if (!key || !label) throw new Error("A built-in library needs an id and a name");
  const ver = String(version || "1");

  let cachedItems = null;
  let byId = null;
  let cachedIndex = null;

  const getItems = () => {
    if (!cachedItems) {
      const raw = typeof items === "function" ? items() : items;
      cachedItems = Object.freeze(
        (Array.isArray(raw) ? raw : [])
          .filter((it) => it && Array.isArray(it.elements) && it.elements.length)
          .map((it) => ({
            ...it,
            category: it.category ?? null,
            keywords: Array.isArray(it.keywords) ? it.keywords : [],
          })),
      );
      byId = new Map();
      cachedItems.forEach((it, i) => {
        const sid = it.id != null ? String(it.id) : String(i);
        byId.set(sid, it);
      });
    }
    return cachedItems;
  };

  const getIndex = () => {
    if (!cachedIndex) {
      const source = index != null ? (typeof index === "function" ? index() : index) : getItems();
      cachedIndex = Object.freeze(
        (Array.isArray(source) ? source : []).map((it, i) => Object.freeze({
          id: it?.id != null ? String(it.id) : String(i),
          name: String(it?.name ?? "").trim() || `Shape ${i + 1}`,
          category: it?.category ?? null,
          keywords: Object.freeze(Array.isArray(it?.keywords) ? it.keywords : []),
        })),
      );
    }
    return cachedIndex;
  };

  const elementsOf = (shapeId) => {
    getItems();
    return byId.get(String(shapeId))?.elements ?? [];
  };

  const entry = Object.freeze({
    id: key,
    name: label,
    version: ver,
    getIndex,
    getItems,
    elementsOf,
    get items() { return getItems(); },
  });
  builtins.set(key, entry);
  return () => {
    if (builtins.get(key) === entry) builtins.delete(key);
  };
}

// Returns all registered built-in libraries in registration order.
export function builtinLibraries() {
  return [...builtins.values()];
}
