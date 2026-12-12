// {{[[plexus-sketch-log]]}}: a block macro showing every drawing changed on a day (the daily page's date, or today
// elsewhere). Pure parsing, date-window query building and tile data mapping; no DOM and no Roam writes.

import { CONTAINER_STRING } from "./region.js";
import { NOTES_TITLE } from "./card-tools.js";

export const SKETCH_LOG_COMPONENT = "plexus-sketch-log";
export const SKETCH_LOG_BUTTON_CLASS = "rm-xparser-default-plexus-sketch-log";
export const SKETCH_LOG_STRING = `{{[[${SKETCH_LOG_COMPONENT}]]}}`;
export const CARDS_CONTAINER = "{{[[plexus-cards]]}}";
export const DEFAULT_SKETCH_LOG_LIMIT = 60;

const MACRO_RE = /^\s*\{\{\s*\[\[plexus-sketch-log\]\]\s*(?::\s*[\s\S]*?)?\}\}\s*$/;
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DAILY_RE = /^(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th),\s*(\d{4})$/;

const ordinal = (n) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[n % 10] || "th");
const validDate = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? d : null);
const safe = (fn) => { try { return fn?.(); } catch { return undefined; } };
const byUid = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// True when a block string is the sketch-log macro.
export function isSketchLogMacro(string) {
  return typeof string === "string" && MACRO_RE.test(string);
}

// Formats a Date as Roam's daily-note page title, e.g. "April 21st, 2026".
export function formatDailyTitle(date) {
  const d = validDate(date);
  if (!d) return "";
  const day = d.getDate();
  return `${MONTHS[d.getMonth()]} ${day}${ordinal(day)}, ${d.getFullYear()}`;
}

// Parses a Roam daily-note title ("April 21st, 2026") to a local midnight Date, or null for any other title.
export function parseDailyTitle(title) {
  const m = DAILY_RE.exec(String(title ?? "").trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]);
  const day = Number(m[2]);
  const year = Number(m[3]);
  const d = new Date(year, month, day, 0, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month || d.getDate() !== day) return null;
  return d;
}

// Local-time [start, end) window in epoch ms for the calendar day of `date`. Uses date + 1 so DST days stay exact.
export function dayWindow(date) {
  const d = date instanceof Date ? validDate(date) : (typeof date === "number" && Number.isFinite(date) ? validDate(new Date(date)) : null);
  if (!d) return null;
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
  return { start, end };
}

// Picks the day a sketch-log block shows: the page's date on a daily note, else today.
export function resolveSketchDate({ pageTitle = "", pageTitleToDate = null, dateToPageTitle = null, now = () => new Date() } = {}) {
  const trimmed = String(pageTitle ?? "").trim();
  if (trimmed) {
    const parsed = validDate(safe(() => pageTitleToDate?.(trimmed))) ?? parseDailyTitle(trimmed);
    if (parsed) {
      const date = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 0, 0, 0, 0);
      return { date, label: trimmed, isDailyPage: true };
    }
  }
  const today = validDate(safe(now)) ?? new Date();
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
  const label = String(safe(() => dateToPageTitle?.(date)) || "").trim() || formatDailyTitle(date);
  return { date, label, isDailyPage: false };
}

// One batched datalog query over [?start, ?end): returns [drawingUid, pageTitle, editTime, kind, itemUid] for every
// drawing edited in the window, or with a region, card back, or Notes child edited in the window.
export const SKETCH_LOG_QUERY = [
  "[:find ?du ?page ?t ?kind ?item",
  ":in $ ?start ?end",
  ":where",
  "[?x :edit/time ?t]",
  "[(>= ?t ?start)]",
  "[(< ?t ?end)]",
  "(or-join [?x ?d ?kind ?item]",
  "  (and [?x :block/uid ?item] [?d :block/uid ?item] [(ground \"drawing\") ?kind])",
  `  (and [?c :block/children ?x] [?c :block/string "${CONTAINER_STRING}"] [?d :block/children ?c] [?x :block/uid ?item] [(ground "region") ?kind])`,
  `  (and [?x :block/parents ?r] [?c :block/children ?r] [?c :block/string "${CONTAINER_STRING}"] [?d :block/children ?c] [?r :block/uid ?item] [(ground "region") ?kind])`,
  `  (and [?c :block/children ?x] [?c :block/string "${CARDS_CONTAINER}"] [?d :block/children ?c] [?x :block/uid ?item] [(ground "back") ?kind])`,
  `  (and [?x :block/parents ?b] [?c :block/children ?b] [?c :block/string "${CARDS_CONTAINER}"] [?d :block/children ?c] [?b :block/uid ?item] [(ground "back") ?kind])`,
  `  (and [?n :block/children ?x] [?n :block/string "${NOTES_TITLE}"] [?d :block/children ?n] [?x :block/uid ?item] [(ground "back") ?kind])`,
  `  (and [?x :block/parents ?b] [?n :block/children ?b] [?n :block/string "${NOTES_TITLE}"] [?d :block/children ?n] [?b :block/uid ?item] [(ground "back") ?kind])`,
  `  (and [?d :block/children ?x] [?x :block/string "${NOTES_TITLE}"] [?x :block/uid ?item] [(ground "notes") ?kind]))`,
  "[?d :block/string ?ds]",
  "(or [(clojure.string/starts-with? ?ds \"{{[[excalidraw]]}}\")] [(clojure.string/starts-with? ?ds \"{{excalidraw}}\")])",
  "[?d :block/uid ?du]",
  "[?d :block/page ?p]",
  "[?p :node/title ?page]]",
].join(" ");

export function buildSketchLogQuery(date) {
  const win = dayWindow(date);
  if (!win) return null;
  return { query: SKETCH_LOG_QUERY, args: [win.start, win.end], start: win.start, end: win.end };
}

// Short summary of child edits for one drawing tile, e.g. "3 regions, 2 backs changed", or "" when only the drawing changed.
export function formatChangeSummary({ regions = 0, backs = 0, notesChanged = false } = {}) {
  const parts = [];
  if (regions > 0) parts.push(`${regions} ${regions === 1 ? "region" : "regions"}`);
  if (backs > 0) parts.push(`${backs} ${backs === 1 ? "back" : "backs"}`);
  else if (notesChanged) parts.push("notes");
  return parts.length ? `${parts.join(", ")} changed` : "";
}

// Collapses raw datalog rows into sorted tile records (newest first):
// [{ uid, title, page, editTime, drawingChanged, regions, backs, notesChanged, summary }].
export function mapSketchLogRows(rows, { nameOf = null, limit = DEFAULT_SKETCH_LOG_LIMIT } = {}) {
  if (!Array.isArray(rows) || !rows.length) return [];
  const byDrawing = new Map();
  for (const row of rows) {
    if (!row) continue;
    const isArr = Array.isArray(row);
    const uid = String(isArr ? row[0] ?? "" : row.drawingUid ?? row.uid ?? "").trim();
    if (!uid) continue;
    const page = String(isArr ? row[1] ?? "" : row.pageTitle ?? row.page ?? "").trim();
    const editTime = Number(isArr ? row[2] : row.editTime) || 0;
    const kind = String(isArr ? row[3] ?? "" : row.kind ?? "").trim().toLowerCase();
    const itemUid = String(isArr ? row[4] ?? "" : row.itemUid ?? "").trim();
    let entry = byDrawing.get(uid);
    if (!entry) {
      entry = { uid, page, editTime, drawingChanged: false, regions: new Set(), backs: new Set(), notesChanged: false };
      byDrawing.set(uid, entry);
    } else {
      if (!entry.page && page) entry.page = page;
      if (editTime > entry.editTime) entry.editTime = editTime;
    }
    if (kind === "drawing") entry.drawingChanged = true;
    else if (kind === "region" && itemUid) entry.regions.add(itemUid);
    else if (kind === "back" && itemUid) entry.backs.add(itemUid);
    else if (kind === "notes") entry.notesChanged = true;
  }
  const items = [];
  for (const entry of byDrawing.values()) {
    const customName = String(safe(() => nameOf?.(entry.uid)) || "").trim();
    const title = customName || entry.page || "Drawing";
    const regions = entry.regions.size;
    const backs = entry.backs.size;
    items.push({
      uid: entry.uid,
      title,
      page: entry.page,
      editTime: entry.editTime,
      drawingChanged: entry.drawingChanged,
      regions,
      backs,
      notesChanged: entry.notesChanged,
      summary: formatChangeSummary({ regions, backs, notesChanged: entry.notesChanged }),
    });
  }
  items.sort((a, b) => b.editTime - a.editTime || byUid(a.uid, b.uid));
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : items.length;
  return items.slice(0, cap);
}

export function sketchLogHeader(dateLabel, count) {
  const n = Math.max(0, Number(count) || 0);
  const label = String(dateLabel ?? "").trim();
  return label ? `Sketches on ${label} (${n})` : `Sketches (${n})`;
}
