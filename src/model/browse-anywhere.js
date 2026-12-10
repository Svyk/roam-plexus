// Browse outside a drawing: the pure part. Which tabs show on a Roam page, the graph queries (saved regions, backlink
// counts), the tiles of a drawing's frames and regions, the text an insert puts into a block, and where the panel sits
// next to Roam's main window. The DOM and the graph writes live in src/packs/browser.js.
import { frameItems } from "./resource-tools.js";
import { CONTAINER_STRING, DEFAULT_PAD, isId, parseRegion, serializeRegion } from "./region.js";

export const ANYWHERE_TABS = Object.freeze(["drawings", "frames", "regions", "icons", "pages"]);
export const MAIN_ANCHORS = Object.freeze([".roam-main", ".roam-body-main"]);
// Shift+Alt+B (Shift+Option+B on a Mac), matched by the physical key so a Mac's Option letter does not hide it.
export const BROWSE_CHORD = Object.freeze({ code: "KeyB", label: "Shift+Alt+B", macLabel: "Shift+Option+B" });
export const PALETTE_LABEL = "Plexus: Browse drawings";

const DRAWING_START = "{{[[excalidraw]]}}";

// Every saved region in the graph with its drawing: [regionUid, regionString, drawingUid, pageTitle, drawingEditTime].
export const REGION_ROWS_QUERY = `[:find ?ru ?rs ?du ?page ?t :where [?c :block/string "${CONTAINER_STRING}"] [?d :block/children ?c] [?d :block/uid ?du] [?d :edit/time ?t] [?d :block/page ?p] [?p :node/title ?page] [?c :block/children ?r] [?r :block/uid ?ru] [?r :block/string ?rs]]`;

// How many blocks refer to each drawing and each saved region: [uid, count]. One query for the whole graph.
export const USES_QUERY = `[:find ?u (count ?r) :where (or-join [?b] (and [?b :block/string ?s] [(clojure.string/starts-with? ?s "${DRAWING_START}")]) (and [?c :block/string "${CONTAINER_STRING}"] [?c :block/children ?b])) [?b :block/uid ?u] [?r :block/refs ?b]]`;

const finite = (n) => typeof n === "number" && Number.isFinite(n);
const str = (v) => (v == null ? "" : String(v));
const fold = (s) => str(s).replace(/\s+/g, " ").trim();

export function usesMap(rows) {
  const out = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const uid = str(row?.[0]);
    const n = Number(row?.[1]);
    if (uid && finite(n) && n >= 0) out.set(uid, Math.round(n));
  }
  return out;
}

export function usesNote(n) {
  if (!finite(n) || n <= 0) return "Not used in a block yet";
  return `Used in ${n} ${n === 1 ? "block" : "blocks"}`;
}

// The subtitle under the page: "3 frames · Used in 2 blocks". Parts that are empty drop out.
export const joinNote = (...parts) => parts.filter((p) => typeof p === "string" && p).join(" · ");

const KIND_NAME = { frame: "Frame", cframe: "Frame", area: "Area", group: "Group", rect: "Image crop", poly: "Shape", imgrect: "Image crop", imgpoly: "Image crop" };

export const REGION_INFO = Object.freeze({ label: "Regions", icon: "scan" });
export const DFRAME_INFO = Object.freeze({ label: "Frames", icon: "square-dashed" });

// Tiles for the Regions tab: one per parseable saved region, newest drawing first, stable by uid within a drawing.
export function regionItems(rows, uses = new Map()) {
  const out = [];
  const seen = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const uid = str(row?.[0]);
    if (!isId(uid) || seen.has(uid)) continue;
    const region = parseRegion(str(row?.[1]));
    if (!region || region.error) continue;
    seen.add(uid);
    const drawingUid = str(row?.[2]);
    const pageTitle = fold(row?.[3]);
    const editTime = Number(row?.[4]) || 0;
    const name = fold(region.caption) || `${KIND_NAME[region.kind] ?? "Region"} of ${pageTitle || "a drawing"}`;
    out.push({
      kind: "region", id: uid, key: `region:${uid}`, name, meta: pageTitle, note: usesNote(uses.get(uid) ?? 0),
      drawingUid, pageTitle, editTime, rev: String(editTime), regionKind: region.kind,
      search: `${name} ${pageTitle}`.toLowerCase(), kindInfo: REGION_INFO,
    });
  }
  return out.sort((a, b) => b.editTime - a.editTime || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

// The frames and saved regions of one drawing, as tiles. `regions` is host.regionsOf(uid): [{ uid, region }].
export function drillItems(drawing, { elements = [], regions = [], uses = new Map() } = {}) {
  const drawingUid = str(drawing?.id ?? drawing?.uid);
  const pageTitle = fold(drawing?.meta ?? drawing?.pageTitle);
  const rev = str(drawing?.rev ?? drawing?.editTime ?? "");
  const frames = frameItems(elements).map((f) => ({
    kind: "dframe", id: `${drawingUid}:${f.id}`, key: `dframe:${drawingUid}:${f.id}`, name: f.name, meta: pageTitle,
    note: f.meta, drawingUid, frameId: f.id, pageTitle, rev, search: `${f.name} ${pageTitle}`.toLowerCase(),
    frame: f.frame, children: f.children, kindInfo: DFRAME_INFO,
  }));
  const saved = [];
  for (const entry of Array.isArray(regions) ? regions : []) {
    const uid = str(entry?.uid);
    const region = entry?.region ?? parseRegion(str(entry?.string));
    if (!isId(uid) || !region || region.error) continue;
    const name = fold(region.caption) || `${KIND_NAME[region.kind] ?? "Region"} ${saved.length + 1}`;
    saved.push({
      kind: "region", id: uid, key: `region:${uid}`, name, meta: pageTitle, note: usesNote(uses.get(uid) ?? 0),
      drawingUid, pageTitle, rev, regionKind: region.kind, search: `${name} ${pageTitle}`.toLowerCase(), kindInfo: REGION_INFO,
    });
  }
  return [...frames, ...saved];
}

// The region text a frame link uses ("Copy link to frame"): a frame region with the default padding.
export function frameRefText({ drawingUid, frameId, name = "" } = {}) {
  if (!isId(drawingUid) || !isId(frameId)) return null;
  try {
    return serializeRegion({ kind: "frame", drawingUid, frameId, pad: DEFAULT_PAD, caption: fold(name), extra: [] });
  } catch { return null; }
}

// What an insert puts into a block for one tile, or null when the tile has no text form (an icon needs an upload).
export function outlineText(item) {
  switch (item?.kind) {
    case "drawing":
    case "region":
      return isId(item.id) ? `((${item.id}))` : null;
    case "dframe":
      return frameRefText({ drawingUid: item.drawingUid, frameId: item.frameId, name: item.name });
    case "page":
    case "block":
      return typeof item.ref === "string" && item.ref ? item.ref : null;
    default:
      return null;
  }
}

export const imageMarkdown = (name, url) => `![${fold(name).replace(/[[\]]/g, "")}](${url})`;

// Puts `text` into `string` at [start, end), with a space on each side where a word would touch it.
// Returns { string, caret } with the caret just after the inserted text.
export function spliceAt(string, start, end, text) {
  const s = str(string);
  const add = str(text);
  const a = Math.max(0, Math.min(s.length, Number.isInteger(start) ? start : s.length));
  const b = Math.max(a, Math.min(s.length, Number.isInteger(end) ? end : a));
  const before = s.slice(0, a);
  const after = s.slice(b);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = after && !/^\s/.test(after) ? " " : "";
  const next = `${before}${lead}${add}${trail}${after}`;
  return { string: next, caret: before.length + lead.length + add.length };
}

// A Roam block textarea's id is "block-input-<window id>-<block uid>"; uids are nine characters.
export function parseInputId(id) {
  const m = /^block-input-(.+)-([A-Za-z0-9_-]{9})$/.exec(str(id));
  return m ? { windowId: m[1], uid: m[2] } : null;
}

// Where the panel sits when it docks to Roam's main window: at its right edge, never over the right sidebar.
export function mainPlacement(rect, viewport = {}) {
  const vw = finite(viewport.width) && viewport.width > 0 ? viewport.width : 1200;
  const vh = finite(viewport.height) && viewport.height > 0 ? viewport.height : 800;
  if (!rect || !finite(rect.right) || !finite(rect.top)) return { top: 0, right: 0, bottom: 0, room: vw };
  const right = Math.max(0, Math.round(vw - rect.right));
  const top = Math.max(0, Math.round(rect.top));
  const bottom = finite(rect.bottom) ? Math.max(0, Math.round(vh - rect.bottom)) : 0;
  const room = finite(rect.width) && rect.width > 0 ? rect.width : Math.max(0, rect.right - (finite(rect.left) ? rect.left : 0));
  return { top, right, bottom, room: room > 0 ? room : vw };
}

export function isBrowseChord(e) {
  return !!e && e.code === BROWSE_CHORD.code && !!e.altKey && !!e.shiftKey && !e.ctrlKey && !e.metaKey;
}

export function isPaletteChord(e) {
  const key = e?.key;
  if (typeof key !== "string" || key.toLowerCase() !== "p") return false;
  return !!(e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
}
