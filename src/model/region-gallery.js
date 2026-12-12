// {{[[plexus-gallery]]: filter}}: a block that shows the crops of every region a filter picks, live. Pure parsing and
// matching; the renderer in view/region-gallery.js does the drawing and the host does the reading. Nothing here writes.

import { attrMatches, loneRef, parseAttr } from "./back-attrs.js";
import { parseRegion } from "./region.js";

export const GALLERY_COMPONENT = "plexus-gallery";
export const GALLERY_BUTTON_CLASS = "rm-xparser-default-plexus-gallery";
export const DEFAULT_LIMIT = 40;
export const MAX_LIMIT = 100;
export const SORTS = Object.freeze(["newest", "drawing"]);

const MACRO_RE = /^\s*\{\{\s*\[\[plexus-gallery\]\]\s*:?\s*([\s\S]*?)\}\}\s*$/;
const UID_RE = /^[A-Za-z0-9_-]{9}$/;
const OPTION_RE = /(?:^|\s)(limit|sort)=(\S*)\s*$/i;

// The filter text of a gallery block's string, or null when the string is not a gallery macro.
export function parseGalleryMacro(string) {
  const m = MACRO_RE.exec(typeof string === "string" ? string : "");
  return m ? m[1].trim() : null;
}

// The macro block string for a filter text.
export const galleryString = (filter) => {
  const text = String(filter ?? "").trim();
  return text ? `{{[[${GALLERY_COMPONENT}]]: ${text}}}` : `{{[[${GALLERY_COMPONENT}]]}}`;
};

// Filter text -> { kind: "page"|"attr"|"drawing"|"here", ..., limit, sort } or { error }.
export function parseGalleryFilter(text) {
  let rest = String(text ?? "").trim();
  let limit = DEFAULT_LIMIT;
  let sort = "newest";
  const seen = new Set();
  for (let m = OPTION_RE.exec(rest); m; m = OPTION_RE.exec(rest)) {
    const key = m[1].toLowerCase();
    const value = m[2];
    if (seen.has(key)) return { error: `${key} is set twice` };
    seen.add(key);
    if (key === "limit") {
      if (!/^\d+$/.test(value) || Number(value) < 1) return { error: "Limit must be a number from 1 to 100" };
      limit = Math.min(MAX_LIMIT, Number(value));
    } else {
      const want = value.toLowerCase();
      if (!SORTS.includes(want)) return { error: "Sort must be newest or drawing" };
      sort = want;
    }
    rest = rest.slice(0, m.index).trim();
  }
  if (!rest) return { kind: "here", limit, sort };

  const drawing = /^drawing\s+\(\(([^)]*)\)\)$/i.exec(rest);
  if (drawing) {
    if (!UID_RE.test(drawing[1])) return { error: "Drawing needs a block reference like drawing ((uid))" };
    return { kind: "drawing", uid: drawing[1], limit, sort };
  }
  if (/^drawing(\s|$)/i.test(rest)) return { error: "Drawing needs a block reference like drawing ((uid))" };

  const ref = loneRef(rest);
  if (ref?.kind === "page") return { kind: "page", title: ref.title, limit, sort };
  if (ref?.kind === "block") return { error: "Use drawing ((uid)) to pick a drawing" };

  const attr = parseAttr(rest);
  if (attr) {
    const tail = attr.tail.trim();
    const tailRef = loneRef(tail);
    const value = tailRef?.kind === "page" ? tailRef.title : tail;
    return { kind: "attr", name: attr.name, value, limit, sort };
  }
  return { error: "Use [[Page]], #tag, Name:: value or drawing ((uid))" };
}

const REF_RE = /\[\[([^\]]+)\]\]|#\[\[([^\]]+)\]\]|(?:^|[\s(])#([^\s[\]#.,)]+)/g;

// The page titles a text mentions, lowercased: [[Page]], #[[Page]] and #tag. Class tags (#.x) do not count.
export function refTitlesIn(text) {
  const out = new Set();
  const source = String(text ?? "");
  REF_RE.lastIndex = 0;
  let m;
  while ((m = REF_RE.exec(source))) {
    const title = (m[1] ?? m[2] ?? m[3] ?? "").trim().toLowerCase();
    if (title && !title.startsWith(".")) out.add(title);
  }
  return out;
}

const byUid = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// rows: [{ uid, string }] (every region block). refsOf(uid) -> titles the region block mentions in its caption or any
// descendant (Set of lowercase titles, or an array). attrsOf(target) -> attrs of the entity (target is a lone ref
// ({ kind: "page", title } | { kind: "block", uid }) or { kind: "self", uid }). pageOf(drawingUid) -> the page uid of a
// drawing. herePage: the page uid for the empty filter. timeOf(uid) -> a sortable time, only for sort=newest.
// Returns { uids, total } with uids ordered and capped at the filter's limit.
export function matchRegions(rows, filter, { refsOf = null, attrsOf = null, pageOf = null, herePage = null, timeOf = null } = {}) {
  if (!filter || filter.error || !Array.isArray(rows)) return { uids: [], total: 0 };
  const safe = (fn, ...args) => { try { return fn?.(...args); } catch { return undefined; } };
  const want = filter.kind === "page" ? String(filter.title ?? "").trim().toLowerCase() : "";
  const hits = [];
  for (const row of rows) {
    const region = parseRegion(row?.string);
    if (!region?.supported || !row.uid) continue;
    let ok = false;
    if (filter.kind === "drawing") ok = region.drawingUid === filter.uid;
    else if (filter.kind === "here") ok = !!herePage && safe(pageOf, region.drawingUid) === herePage;
    else if (filter.kind === "page") {
      const refs = safe(refsOf, row.uid);
      ok = !!want && !!refs && (refs instanceof Set ? refs.has(want) : Array.isArray(refs) && refs.some((t) => String(t).trim().toLowerCase() === want));
    } else if (filter.kind === "attr") {
      const lone = loneRef(region.caption);
      const target = lone ?? { kind: "self", uid: row.uid };
      const attrs = safe(attrsOf, target);
      ok = Array.isArray(attrs) && attrMatches(attrs, filter.name, filter.value);
    }
    if (ok) hits.push({ uid: row.uid, drawingUid: region.drawingUid });
  }
  if (filter.sort === "drawing") {
    hits.sort((a, b) => byUid(a.drawingUid, b.drawingUid) || byUid(a.uid, b.uid));
  } else {
    const time = new Map();
    for (const h of hits) time.set(h.uid, Number(safe(timeOf, h.uid)) || 0);
    hits.sort((a, b) => time.get(b.uid) - time.get(a.uid) || byUid(b.uid, a.uid));
  }
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(filter.limit) || DEFAULT_LIMIT));
  return { uids: hits.slice(0, limit).map((h) => h.uid), total: hits.length };
}

// The header line: "12 regions", "1 region", "No regions", with "showing first N" when capped.
export function galleryHeader(total, shown) {
  if (!(total > 0)) return "No regions";
  const base = `${total} ${total === 1 ? "region" : "regions"}`;
  return shown < total ? `${base}, showing first ${shown}` : base;
}
