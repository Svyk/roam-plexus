import { DRAWING_GALLERY_QUERY, galleryRows } from "./drawings.js";
import { ICONS, iconLabel, searchIcons } from "./icon-set.js";
import { commonBounds, fitZoom, liveElements, viewportToScene } from "./scene.js";
import { frameMembers, orderFrames } from "./slides.js";
import { isMarker } from "./marker-tools.js";
import { absPoints } from "./elements.js";

// Pure logic for the resource browser: item mapping, filtering, favourites and collections, discovery queries,
// miniature previews and a small load queue. No DOM, no Roam.
export const LIST_CAP = 200;
export const MORE_STEP = 200;
export const THUMB_PARALLEL = 6;
export const STORE_KEY = "plexus.resources.v1";
export const NAME_MAX = 40;
export const MAX_FAVOURITES = 2000;
export const MAX_COLLECTIONS = 50;
export const MAX_KEYS = 2000;

export const TAB_IDS = Object.freeze(["all", "drawings", "frames", "images", "icons", "library"]);

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const num = (n, d = 0) => (finite(Number(n)) ? Number(n) : d);

export const itemKey = (kind, id) => `${kind}:${id}`;

const wordsOf = (query) => String(query ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean);

export function matchesWords(item, words) {
  if (!words.length) return true;
  const hay = typeof item?.search === "string" ? item.search : `${item?.name ?? ""} ${item?.meta ?? ""}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

// Items that pass the search words, the favourites chip and the collection filter. Keeps the input order.
export function filterItems(items, { query = "", favouritesOnly = false, favourites = null, collection = null } = {}) {
  const words = wordsOf(query);
  const fav = favourites instanceof Set ? favourites : new Set(favourites ?? []);
  const inCollection = collection ? new Set(collection) : null;
  return (Array.isArray(items) ? items : []).filter((item) =>
    (!favouritesOnly || fav.has(item.key)) && (!inCollection || inCollection.has(item.key)) && matchesWords(item, words));
}

export function sortItems(items, mode = "recent") {
  const list = [...(items ?? [])];
  if (mode === "name") return list.sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: "base" }) || (a.key < b.key ? -1 : 1));
  return list.sort((a, b) => num(b.editTime) - num(a.editTime) || (a.key < b.key ? -1 : 1));
}

// The first `shown` items and whether more remain.
export function windowSlice(list, shown = LIST_CAP) {
  const n = Math.max(0, Math.floor(num(shown, LIST_CAP)));
  return { rows: list.slice(0, n), more: Math.max(0, list.length - n) };
}

// ---------------------------------------------------------------- favourites and collections

export const emptyStore = () => ({ v: 1, favourites: [], collections: [] });

export function cleanName(raw) {
  return String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim();
}

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
const keyList = (raw, cap) => {
  const out = [];
  const seen = new Set();
  for (const k of Array.isArray(raw) ? raw : []) {
    if (typeof k !== "string" || !k || k.length > 200 || seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= cap) break;
  }
  return out;
};

// Anything read from storage goes through here: wrong shapes become an empty store, never an exception.
export function sanitiseStore(raw) {
  const data = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const collections = [];
  for (const c of Array.isArray(data.collections) ? data.collections : []) {
    const name = cleanName(c?.name);
    if (!name || collections.some((x) => sameName(x.name, name))) continue;
    collections.push({ name, keys: keyList(c?.keys, MAX_KEYS) });
    if (collections.length >= MAX_COLLECTIONS) break;
  }
  return { v: 1, favourites: keyList(data.favourites, MAX_FAVOURITES), collections };
}

export function parseStore(text) {
  try { return sanitiseStore(JSON.parse(String(text))); } catch { return emptyStore(); }
}

export const serialiseStore = (store) => JSON.stringify(sanitiseStore(store));

export const isFavourite = (store, key) => store.favourites.includes(key);

export function toggleFavourite(store, key) {
  if (typeof key !== "string" || !key) return store;
  if (store.favourites.includes(key)) return { ...store, favourites: store.favourites.filter((k) => k !== key) };
  if (store.favourites.length >= MAX_FAVOURITES) return store;
  return { ...store, favourites: [...store.favourites, key] };
}

// { store, name, error }. An existing name (any case) is reused, so a second "Ideas" adds to the first.
export function addCollection(store, rawName) {
  const name = cleanName(rawName);
  if (!name) return { store, name: "", error: "Give the collection a name" };
  const existing = store.collections.find((c) => sameName(c.name, name));
  if (existing) return { store, name: existing.name, error: null };
  if (store.collections.length >= MAX_COLLECTIONS) return { store, name, error: `At most ${MAX_COLLECTIONS} collections` };
  return { store: { ...store, collections: [...store.collections, { name, keys: [] }] }, name, error: null };
}

export function addToCollection(store, name, keys) {
  const add = keyList(keys, MAX_KEYS);
  return {
    ...store,
    collections: store.collections.map((c) => (c.name === name ? { ...c, keys: keyList([...c.keys, ...add], MAX_KEYS) } : c)),
  };
}

export function removeFromCollection(store, name, keys) {
  const drop = new Set(keys ?? []);
  return { ...store, collections: store.collections.map((c) => (c.name === name ? { ...c, keys: c.keys.filter((k) => !drop.has(k)) } : c)) };
}

export const deleteCollection = (store, name) => ({ ...store, collections: store.collections.filter((c) => c.name !== name) });

export function collectionKeys(store, name) {
  const found = store.collections.find((c) => c.name === name);
  return found ? found.keys : null;
}

// One JSON value in `storage` (localStorage or any object with getItem and setItem). Falls back to memory when
// the browser refuses storage. subscribe() runs the callback after every change.
export function createStoreBinding({ storage = null, key = STORE_KEY } = {}) {
  let memory = null;
  const listeners = new Set();
  const read = () => {
    if (memory) return memory;
    let text = null;
    try { text = storage?.getItem?.(key) ?? null; } catch { text = null; }
    memory = text == null ? emptyStore() : parseStore(text);
    return memory;
  };
  const write = (store) => {
    memory = sanitiseStore(store);
    try { storage?.setItem?.(key, serialiseStore(memory)); } catch { /* storage full or blocked: memory still holds it */ }
    for (const cb of [...listeners]) {
      try { cb(memory); } catch (error) { console.warn("[plexus] resource store listener failed", error); }
    }
    return memory;
  };
  return {
    read,
    write,
    update: (fn) => write(fn(read())),
    subscribe: (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
  };
}

// ---------------------------------------------------------------- discovery rules (Drawings tab)

export const RULES = Object.freeze([
  { id: "graph", label: "Whole graph" },
  { id: "page", label: "This page" },
  { id: "linked", label: "Pages linking to this page" },
  { id: "tag", label: "Tagged with…" },
]);

// "#[[Plants]]", "[[Plants]]", "#Plants" and "Plants" all name the page Plants.
export function normaliseTag(text) {
  let t = String(text ?? "").trim();
  t = t.replace(/^#?\[\[([\s\S]*)\]\]$/, "$1").replace(/^#/, "").trim();
  return t.slice(0, 200);
}

const DRAWING_BLOCK = `[?b :block/uid ?uid] [?b :block/string ?s] [(clojure.string/starts-with? ?s "{{[[excalidraw]]}}")] [?b :edit/time ?t] [?b :block/page ?p] [?p :node/title ?page]`;

// { query, args } for Roam's data.q, or { error }. Page uids and tags travel as arguments, never inside the text.
export function discoveryQuery({ rule = "graph", pageUid = null, tag = "" } = {}) {
  if (rule === "graph") return { query: DRAWING_GALLERY_QUERY, args: [] };
  if (rule === "page" || rule === "linked") {
    if (!pageUid) return { error: "Open a drawing first to use this" };
    const where = rule === "page" ? "[?p :block/uid ?pg]" : "[?tg :block/uid ?pg] [?r :block/refs ?tg] [?r :block/page ?p]";
    return { query: `[:find ?uid ?t ?page :in $ ?pg :where ${where} ${DRAWING_BLOCK}]`, args: [String(pageUid)] };
  }
  if (rule === "tag") {
    const name = normaliseTag(tag);
    if (!name) return { error: "Type the page name of the tag" };
    return {
      query: `[:find ?uid ?t ?page :in $ ?tagname :where [?g :node/title ?tagname] ${DRAWING_BLOCK} (or-join [?b ?p ?g] [?b :block/refs ?g] (and [?x :block/page ?p] [?x :block/refs ?g]))]`,
      args: [name],
    };
  }
  return { error: "Unknown rule" };
}

export function mapDrawingRows(rows) {
  const seen = new Set();
  const out = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const uid = String(row?.[0] ?? "");
    if (!uid || seen.has(uid)) continue;
    seen.add(uid);
    out.push({ uid, editTime: num(row?.[1]), pageTitle: row?.[2] == null ? "" : String(row[2]) });
  }
  return out;
}

// ---------------------------------------------------------------- item mappers

export function drawingItems(rows) {
  return galleryRows(rows, Infinity).map((row) => ({
    kind: "drawing", id: row.uid, key: itemKey("drawing", row.uid), name: row.label, meta: row.pageTitle,
    editTime: row.editTime, rev: String(row.editTime), search: `${row.label} ${row.pageTitle}`.toLowerCase(),
  }));
}

const round = (n) => Math.round(num(n));

export function frameItems(elements) {
  const live = liveElements(Array.isArray(elements) ? elements : []);
  const children = new Map();
  for (const el of live) {
    if (!el.frameId) continue;
    if (!children.has(el.frameId)) children.set(el.frameId, []);
    children.get(el.frameId).push(el);
  }
  // A marker counts as a frame here: its children are what lies inside it.
  for (const el of live) if (isMarker(el)) children.set(el.id, frameMembers(live, el.id));
  return orderFrames(live).map((frame, i) => {
    const kids = children.get(frame.id) ?? [];
    const name = String(frame.name ?? "").trim() || `Frame ${i + 1}`;
    const rev = kids.reduce((sum, k) => sum + num(k.version), num(frame.version)) + kids.length * 31;
    return {
      kind: "frame", id: frame.id, key: itemKey("frame", frame.id), name,
      meta: `${round(frame.width)} × ${round(frame.height)}`, search: name.toLowerCase(), rev: String(rev),
      bbox: [num(frame.x), num(frame.y), num(frame.x) + num(frame.width), num(frame.y) + num(frame.height)],
      frame, children: kids,
    };
  });
}

export function imageItems(elements, files) {
  const items = [];
  for (const el of liveElements(Array.isArray(elements) ? elements : [])) {
    if (el.type !== "image") continue;
    const file = el.fileId && files ? files[el.fileId] : null;
    const name = `Image ${items.length + 1}`;
    items.push({
      kind: "image", id: el.id, key: itemKey("image", el.id), name,
      meta: `${round(el.width)} × ${round(el.height)}`, search: `${name} image`.toLowerCase(), rev: `${el.fileId ?? ""}|${num(el.version)}`,
      bbox: [num(el.x), num(el.y), num(el.x) + num(el.width), num(el.y) + num(el.height)],
      dataURL: typeof file?.dataURL === "string" ? file.dataURL : null,
    });
  }
  return items;
}

let iconCache = null;
export function iconItems() {
  if (!iconCache) {
    iconCache = ICONS.map((icon) => {
      const name = iconLabel(icon);
      return { kind: "icon", id: icon.n, key: itemKey("icon", icon.n), name, meta: "", search: `${icon.n} ${icon.t ?? ""} ${name}`.toLowerCase(), rev: "1", icon };
    });
  }
  return iconCache;
}

// Relevance order from the icon set's own search, so "arrow" puts arrow-right before icons that only mention it.
export function searchIconItems(items, query) {
  if (!wordsOf(query).length) return items;
  const byId = new Map(items.map((i) => [i.id, i]));
  return searchIcons(query, { limit: Math.max(LIST_CAP, 400) }).map((icon) => byId.get(icon.n)).filter(Boolean);
}

export function libraryRows(libraryItems) {
  return (Array.isArray(libraryItems) ? libraryItems : []).filter((it) => Array.isArray(it?.elements) && it.elements.length).map((item, i) => {
    const name = String(item.name ?? "").trim() || `Shape ${i + 1}`;
    const n = item.elements.length;
    return {
      kind: "library", id: `lib-${item.id ?? i}`, key: itemKey("library", `lib-${item.id ?? i}`), name,
      meta: `${n} ${n === 1 ? "element" : "elements"}`, search: name.toLowerCase(), rev: `${num(item.created, i)}|${name}`, elements: item.elements, source: "library",
      libId: item.id ?? null,
      category: item.category ?? null,
      keywords: Array.isArray(item.keywords) ? item.keywords : [],
    };
  });
}

// Tiles for the shapes of a named library page. `shapes` come from mapShapeRows (new or legacy format).
export function pageShapeRows(library, shapes) {
  return (Array.isArray(shapes) ? shapes : []).map((s, i) => {
    const name = String(s.name ?? "").trim() || `Shape ${i + 1}`;
    const uid = s.uid ?? s.blockUid;
    const dataUid = s.dataUid ?? s.drawingUid ?? null;
    const format = s.format ?? (s.drawingUid ? "drawing" : "shape");
    const keywords = Array.isArray(s.keywords) ? s.keywords : [];
    const category = s.category ?? null;
    const kwText = keywords.length ? ` ${keywords.join(" ")}` : "";
    return {
      kind: "library", id: `pg-${uid}`, key: itemKey("library", `pg-${uid}`), name, meta: "",
      search: `${name} ${library}${kwText}`.toLowerCase(), rev: `${num(s.editTime)}|${name}`, source: "page", library,
      uid, blockUid: uid, dataUid, drawingUid: format === "drawing" ? dataUid : null, format,
      category, keywords, editTime: num(s.editTime),
    };
  });
}

// Tiles for a registered read-only built-in library ({ id, name, getIndex?, items?, version? }).
// Uses getIndex() when available so elements are never built just to list the library.
export function builtinShapeRows(lib) {
  const id = String(lib?.id ?? "");
  const name = String(lib?.name ?? "");
  const version = String(lib?.version ?? "1");
  const useIndex = typeof lib?.getIndex === "function";
  const source = useIndex ? lib.getIndex() : (Array.isArray(lib?.items) ? lib.items : []);
  const list = useIndex ? source : source.filter((it) => Array.isArray(it?.elements) && it.elements.length);
  return list.map((item, i) => {
    const label = String(item.name ?? "").trim() || `Shape ${i + 1}`;
    const shapeId = item.id != null ? String(item.id) : String(i);
    const hasElements = Array.isArray(item.elements) && item.elements.length > 0;
    const n = hasElements ? item.elements.length : 0;
    const rowId = `bi-${id}-${shapeId}`;
    const keywords = Array.isArray(item.keywords) ? item.keywords : [];
    const category = item.category ?? null;
    const kwText = keywords.length ? ` ${keywords.join(" ")}` : "";
    return {
      kind: "library", id: rowId, key: itemKey("library", rowId), name: label,
      meta: hasElements ? `${n} ${n === 1 ? "element" : "elements"}` : "",
      search: `${label} ${name}${kwText}`.toLowerCase(),
      rev: `${version}|${num(item.created, i)}|${label}`,
      elements: hasElements ? item.elements : null,
      source: "builtin",
      builtinId: id,
      builtinVersion: version,
      shapeId,
      category,
      keywords,
      library: name,
    };
  });
}

// A library tile as the All tab shows it: the library name sits on the tile and is searchable.
export function withLibraryLabel(row) {
  if (!row?.library) return row;
  return { ...row, meta: row.meta ? `${row.library} · ${row.meta}` : row.library, search: `${row.search ?? ""} ${String(row.library).toLowerCase()}`.trim() };
}

export function frameworkRows(frameworks, groupName = () => "") {
  return (Array.isArray(frameworks) ? frameworks : []).map((fw) => ({
    kind: "library", id: `fw-${fw.id}`, key: itemKey("library", `fw-${fw.id}`), name: fw.name, meta: "Framework",
    search: `${fw.name} ${fw.summary ?? ""} ${groupName(fw.group)} framework`.toLowerCase(), rev: "1", framework: fw, source: "framework",
  }));
}

// ---------------------------------------------------------------- miniature previews

const f1 = (n) => String(Math.round(n * 10) / 10);

// Shape descriptors for a small preview: [{ tag, attrs }] in a width by height box. Text becomes a bar.
export function miniShapes(elements, { width = 96, height = 64, pad = 4, limit = 300 } = {}) {
  const live = liveElements(Array.isArray(elements) ? elements : []).filter((el) => !(el.type === "text" && el.containerId));
  const picked = live.slice(0, Math.max(0, limit));
  const b = commonBounds(picked);
  if (!b) return { width, height, shapes: [], empty: true, truncated: false };
  const bw = Math.max(b[2] - b[0], 1);
  const bh = Math.max(b[3] - b[1], 1);
  const s = Math.min((width - 2 * pad) / bw, (height - 2 * pad) / bh, 4);
  const ox = (width - bw * s) / 2 - b[0] * s;
  const oy = (height - bh * s) / 2 - b[1] * s;
  const X = (x) => x * s + ox;
  const Y = (y) => y * s + oy;
  const shapes = [];
  for (const el of picked) {
    const x = num(el.x);
    const y = num(el.y);
    const w = num(el.width);
    const h = num(el.height);
    const fill = typeof el.backgroundColor === "string" && el.backgroundColor !== "transparent" ? el.backgroundColor : null;
    const common = { ...(fill ? { fill, "fill-opacity": "0.45" } : {}), ...(el.angle ? { transform: `rotate(${f1((el.angle * 180) / Math.PI)} ${f1(X(x + w / 2))} ${f1(Y(y + h / 2))})` } : {}) };
    if (el.type === "ellipse") {
      shapes.push({ tag: "ellipse", attrs: { cx: f1(X(x + w / 2)), cy: f1(Y(y + h / 2)), rx: f1(Math.max(w * s / 2, 0.5)), ry: f1(Math.max(h * s / 2, 0.5)), ...common } });
    } else if (el.type === "diamond") {
      const pts = [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]].map(([px, py]) => `${f1(X(px))},${f1(Y(py))}`).join(" ");
      shapes.push({ tag: "polygon", attrs: { points: pts, ...common } });
    } else if (el.type === "line" || el.type === "arrow" || el.type === "freedraw") {
      let pts = absPoints(el);
      if (pts.length > 60) { const step = Math.ceil(pts.length / 60); pts = pts.filter((_, i) => i % step === 0 || i === pts.length - 1); }
      if (pts.length < 2) continue;
      shapes.push({ tag: "path", attrs: { d: pts.map(([px, py], i) => `${i ? "L" : "M"}${f1(X(px))} ${f1(Y(py))}`).join(" "), fill: "none" } });
    } else if (el.type === "text") {
      const my = Y(y + h / 2);
      shapes.push({ tag: "line", attrs: { x1: f1(X(x)), y1: f1(my), x2: f1(X(x + w)), y2: f1(my), "stroke-width": f1(Math.min(Math.max(h * s * 0.45, 1), 4)), "stroke-opacity": "0.55" } });
    } else {
      shapes.push({
        tag: "rect",
        attrs: { x: f1(X(x)), y: f1(Y(y)), width: f1(Math.max(w * s, 0.5)), height: f1(Math.max(h * s, 0.5)), ...(el.type === "image" ? { "stroke-dasharray": "2 2" } : {}), ...common },
      });
    }
  }
  return { width, height, shapes, empty: !shapes.length, truncated: live.length > picked.length };
}

// ---------------------------------------------------------------- placing and scrolling

// Copies of element groups laid out left to right with `gap` between them, the row centred on `centre`.
export function placeInRow(groups, centre, gap = 40) {
  const boxes = (groups ?? []).map((g) => ({ g, b: commonBounds(g) })).filter((x) => x.b);
  if (!boxes.length || !finite(centre?.x) || !finite(centre?.y)) return [];
  const total = boxes.reduce((sum, { b }) => sum + (b[2] - b[0]), 0) + gap * (boxes.length - 1);
  let cursor = centre.x - total / 2;
  const out = [];
  for (const { g, b } of boxes) {
    const dx = cursor - b[0];
    const dy = centre.y - (b[1] + b[3]) / 2;
    cursor += b[2] - b[0] + gap;
    for (const el of g) out.push({ ...el, x: num(el.x) + dx, y: num(el.y) + dy });
  }
  return out;
}

export const unionBBox = (boxes) => {
  const list = (boxes ?? []).filter((b) => Array.isArray(b) && b.length === 4 && b.every(finite));
  if (!list.length) return null;
  return [Math.min(...list.map((b) => b[0])), Math.min(...list.map((b) => b[1])), Math.max(...list.map((b) => b[2])), Math.max(...list.map((b) => b[3]))];
};

// App-state patch that brings `bbox` to the middle of the view. "fit" zooms to show it all; "keep" only scrolls.
export function viewPatch(state, bbox, { mode = "fit" } = {}) {
  const vw = num(state?.width);
  const vh = num(state?.height);
  if (!bbox || vw <= 0 || vh <= 0) return null;
  if (mode === "keep") {
    const z = (typeof state.zoom === "number" ? state.zoom : state.zoom?.value) || 1;
    return { scrollX: vw / (2 * z) - (bbox[0] + bbox[2]) / 2, scrollY: vh / (2 * z) - (bbox[1] + bbox[3]) / 2 };
  }
  const fit = fitZoom({ bbox, viewportWidth: vw, viewportHeight: vh, minZoom: 0.05, maxZoom: 2 });
  return { zoom: { value: fit.zoom }, scrollX: fit.scrollX, scrollY: fit.scrollY };
}

// ---------------------------------------------------------------- load queue and cache

// Runs at most `limit` jobs at once. add() resolves with the job's value; clear() resolves waiting jobs with null.
export function createLoadQueue({ limit = THUMB_PARALLEL } = {}) {
  let active = 0;
  let peak = 0;
  let stopped = false;
  const waiting = [];
  const pump = () => {
    while (!stopped && active < limit && waiting.length) {
      const job = waiting.shift();
      active += 1;
      peak = Math.max(peak, active);
      Promise.resolve().then(job.task).then(job.resolve, () => job.resolve(null)).finally(() => { active -= 1; pump(); });
    }
  };
  return {
    add(task) { return new Promise((resolve) => { if (stopped) { resolve(null); return; } waiting.push({ task, resolve }); pump(); }); },
    clear() { for (const job of waiting.splice(0)) job.resolve(null); },
    stop() { stopped = true; for (const job of waiting.splice(0)) job.resolve(null); },
    get active() { return active; },
    get pending() { return waiting.length; },
    get peak() { return peak; },
  };
}

export function createLru(cap = 400) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      while (map.size > cap) map.delete(map.keys().next().value);
    },
    clear() { map.clear(); },
    get size() { return map.size; },
  };
}

// ---------------------------------------------------------------- the All tab: one search over every type

export const MERGE_CAP = 60;

// Type order in the merged list, the chip label, the badge icon and the tab a "Show more" row jumps to.
export const KINDS = Object.freeze([
  { id: "drawing", label: "Drawings", icon: "square-pen", tab: "drawings" },
  { id: "frame", label: "Frames", icon: "frame", tab: "frames" },
  { id: "icon", label: "Icons", icon: "sticker", tab: "icons" },
  { id: "library", label: "Shapes", icon: "shapes", tab: "library" },
  { id: "image", label: "Images", icon: "image", tab: "images" },
]);

export const kindInfo = (kind) => KINDS.find((k) => k.id === kind) ?? null;

// parts: { [kind]: items | null }. A part that has not arrived yet (null) adds nothing. Each kind is searched with
// its own search (`searchers[kind](items, query)`, default: every word in name and meta), passed through `filter`
// (favourites, collections), capped at `cap`, and followed by a "Show more" row when hits were cut off.
export function mergeResults(parts, { query = "", kinds = null, cap = MERGE_CAP, filter = null, searchers = {} } = {}) {
  const want = kinds instanceof Set ? kinds : kinds ? new Set(kinds) : null;
  const words = wordsOf(query);
  const items = [];
  const more = [];
  for (const kind of KINDS) {
    if (want && want.size && !want.has(kind.id)) continue;
    const list = parts?.[kind.id];
    if (!Array.isArray(list)) continue;
    const found = searchers[kind.id] ? searchers[kind.id](list, query) : list.filter((item) => matchesWords(item, words));
    let hits = filter ? filter(found) : found;
    if (kind.id === "drawing" && !words.length) hits = sortItems(hits, "recent");
    const shown = hits.slice(0, Math.max(0, cap));
    items.push(...shown);
    if (hits.length > shown.length) {
      const n = hits.length - shown.length;
      const row = { kind: "more", more: true, id: kind.id, key: `more:${kind.id}`, name: `Show more ${kind.label.toLowerCase()} (${n})`, meta: "", tab: kind.tab, count: n, rev: String(n) };
      items.push(row);
      more.push(row);
    }
  }
  return { items, more };
}

// ---------------------------------------------------------------- dropping a tile on the canvas

// Scene point under a pointer at (clientX, clientY); `rect` is the canvas element's bounding box.
export function dropScenePoint(state, rect, clientX, clientY) {
  if (!finite(clientX) || !finite(clientY)) return null;
  const p = viewportToScene({ x: clientX, y: clientY, appState: { ...(state ?? {}), offsetLeft: num(rect?.left), offsetTop: num(rect?.top) } });
  return finite(p.x) && finite(p.y) ? p : null;
}

// ---------------------------------------------------------------- library item names

// A new list in which the item with `id` has `name`; null when the name is empty or no item has that id.
export function renameLibraryItem(items, id, rawName) {
  const name = cleanName(rawName);
  if (!name || id == null || !Array.isArray(items)) return null;
  let hit = false;
  const next = items.map((item) => {
    if (item?.id !== id) return item;
    hit = true;
    return { ...item, name };
  });
  return hit ? next : null;
}
