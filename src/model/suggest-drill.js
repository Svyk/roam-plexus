// The frames and saved regions of a drawing, as rows for the suggester: the pure part. Which blocks and pages hold
// drawings, the graph queries, the rows (frames, then saved regions), the filter, the text a pick inserts, and the
// wording. The DOM lives in src/view/suggest-drill.js and src/view/link-suggest.js.
import { drillItems, frameRefText, usesNote } from "./browse-anywhere.js";
const UID_RE = /^[A-Za-z0-9_-]{9}$/;
const isId = (v) => typeof v === "string" && UID_RE.test(v);

export const DRAWING_STRING = "{{[[excalidraw]]}}";
export const MAX_DRAWINGS = 6;
export const DRILL_LABEL = "Frames and regions";

// Every block that refers to page excalidraw: [pageTitle, uid, string]. Drawing blocks are the ones that start with the macro.
export const DRAWING_ROWS_QUERY = '[:find ?title ?u ?s :where [?x :node/title "excalidraw"] [?b :block/refs ?x] [?b :block/uid ?u] [?b :block/string ?s] [?b :block/page ?p] [?p :node/title ?title]]';

// How many blocks refer to each of the given blocks: [uid, count]. One query for one drill list.
export const USES_OF_Q = "[:find ?u (count ?r) :in $ [?u ...] :where [?b :block/uid ?u] [?r :block/refs ?b]]";

const str = (v) => (v == null ? "" : String(v));
const fold = (s) => str(s).replace(/\s+/g, " ").trim();
const DRAWING_RE = /^\s*\{\{\[\[excalidraw\]\]\}\}/;

export const isDrawingString = (s) => DRAWING_RE.test(str(s));

// { byTitle: Map(lowercase title -> uid[]), uids: Set } from DRAWING_ROWS_QUERY rows. Uids sort for a stable order.
export function drawingIndex(rows) {
  const byTitle = new Map();
  const uids = new Set();
  for (const row of Array.isArray(rows) ? rows : []) {
    const title = str(row?.[0]);
    const uid = str(row?.[1]);
    if (!title || !isId(uid) || !isDrawingString(row?.[2]) || uids.has(uid)) continue;
    uids.add(uid);
    const key = title.toLowerCase();
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push({ uid, title });
  }
  for (const list of byTitle.values()) list.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  return { byTitle, uids };
}

// The drawings a suggester row stands for: a drawing block, or a page that holds drawings. [] when it is neither.
export function drawingsOfRow(index, item) {
  if (!index || !item) return [];
  if (item.kind === "block") {
    const uid = str(item.uid);
    if (isId(uid) && (index.uids.has(uid) || isDrawingString(item.str))) return [{ uid, title: fold(item.pageTitle) }];
    return [];
  }
  if (item.kind === "page") return (index.byTitle.get(str(item.title).toLowerCase()) ?? []).slice(0, MAX_DRAWINGS);
  return [];
}

const KIND_LABEL = { frame: "Frame", cframe: "Frame", area: "Area", group: "Group", rect: "Image crop", imgrect: "Image crop", poly: "Shape", imgpoly: "Image crop", box: "Snip" };

export function kindLabel(kind) {
  if (KIND_LABEL[kind]) return KIND_LABEL[kind];
  const k = fold(kind);
  return k ? k[0].toUpperCase() + k.slice(1) : "Region";
}

const sum = (list, uses) => list.reduce((n, uid) => n + (uses.get(uid) ?? 0), 0);

// Rows for the drill list. `drawings` is [{ uid, title, elements, regions, rev }]; regions are host.regionsOf(uid) entries.
// Frames come first, then saved regions. Only regions the viewer can draw are listed (parseRegion says supported).
export function buildDrillRows(drawings, uses = new Map()) {
  const list = Array.isArray(drawings) ? drawings : [];
  const out = [];
  list.forEach((d, n) => {
    const uid = str(d?.uid);
    if (!isId(uid)) return;
    const regions = (Array.isArray(d.regions) ? d.regions : []).filter((e) => e?.region?.supported === true);
    const byFrame = new Map();
    for (const entry of regions) {
      const r = entry.region;
      if ((r.kind === "frame" || r.kind === "cframe") && r.frameId) {
        if (!byFrame.has(r.frameId)) byFrame.set(r.frameId, []);
        byFrame.get(r.frameId).push(entry.uid);
      }
    }
    const where = list.length > 1 ? fold(d.title) || `Drawing ${n + 1}` : "";
    const items = drillItems({ id: uid, meta: fold(d.title), rev: str(d.rev) }, { elements: d.elements, regions, uses });
    for (const item of items) {
      const isFrame = item.kind === "dframe";
      const owned = isFrame ? byFrame.get(item.frameId) ?? [] : [];
      const badge = isFrame ? "Frame" : kindLabel(item.regionKind);
      const note = isFrame ? usesNote(sum(owned, uses)) : item.note;
      const name = fold(item.name);
      out.push({
        kind: item.kind, key: item.key, id: item.id, name, badge, note, where, drawingUid: uid,
        frameId: item.frameId, regionUid: isFrame ? null : item.id, existingUid: owned[0] ?? null,
        regionKind: item.regionKind, frame: item.frame, children: item.children, rev: item.rev,
        search: `${name} ${badge}`.toLowerCase(),
        aria: [name, badge, where, note].filter(Boolean).join(", "),
      });
    }
  });
  return out;
}

// Every region uid a drill list asks the graph about: saved regions and the region blocks that stand for a frame.
export function usesUids(drawings) {
  const set = new Set();
  for (const d of Array.isArray(drawings) ? drawings : []) {
    for (const e of Array.isArray(d?.regions) ? d.regions : []) if (isId(str(e?.uid))) set.add(e.uid);
  }
  return [...set];
}

// Rows that match every word of the filter; names that start with it come first. Linear in the rows, and it allocates once.
export function filterDrill(rows, query) {
  const q = fold(query).toLowerCase();
  const list = Array.isArray(rows) ? rows : [];
  if (!q) return list.slice();
  const words = q.split(" ");
  const first = [];
  const rest = [];
  for (let i = 0; i < list.length; i++) {
    const row = list[i];
    const hay = row.search;
    let ok = true;
    for (let w = 0; w < words.length; w++) if (!hay.includes(words[w])) { ok = false; break; }
    if (!ok) continue;
    (hay.startsWith(q) ? first : rest).push(row);
  }
  return first.length ? first.concat(rest) : rest;
}

// The block reference a pick inserts, or null when the row has no region block yet (the caller makes one first).
export function refOf(row) {
  const uid = row?.kind === "region" ? row.regionUid : row?.existingUid;
  return isId(str(uid)) ? `((${uid}))` : null;
}

// The text of the region block that stands for a frame: a frame region with the default margin, named like the frame.
export function frameRegionText(row) {
  if (row?.kind !== "dframe") return null;
  return frameRefText({ drawingUid: row.drawingUid, frameId: row.frameId, name: row.name });
}

// What the drill list shows after the text that was already typed when it opened. null when the typed text no longer
// starts with that base (the person edited it away), which ends the drill.
export function drillFilter(base, query) {
  const b = str(base);
  const q = str(query);
  if (!q.startsWith(b)) return null;
  return q.slice(b.length).trim();
}

export function sourceLabel(drawings) {
  const list = Array.isArray(drawings) ? drawings : [];
  const title = fold(list[0]?.title);
  if (!title) return DRILL_LABEL;
  return list.length > 1 ? `${title} · ${list.length} drawings` : title;
}
