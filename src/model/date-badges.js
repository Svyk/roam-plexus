// Date badges: how far a region's or a card's date is from today ("3d overdue", "Today", "in 4d", "12d ago"), read from
// a Roam attribute (Due::, BT_attrDue::, any date attribute) or the block's :edit/time. Pure, plus a read-only reader:
// nothing here writes the graph or the scene. BT_attr* attributes are read, never rewritten.
import { parseDailyTitle, parseDateInput } from "./pin-meta.js";
import { createAttrReader, loneRef, pickAttr } from "./back-attrs.js";
import { regionEntity } from "./heat.js";
import { parseEmbedRef } from "./embeds.js";
import { regionBBox } from "./snip.js";
import { elementBounds, liveElements } from "./scene.js";

const DAY_MS = 86400000;
const UID = "[A-Za-z0-9_-]{9}";
const EDIT_TIME = ":edit/time";
const EDIT_NAMES = new Set([":edit/time", "edit/time", "edited", "last edited", "edit time"]);
const DONE_MACRO_START = /^\s*\{\{\s*(?:\[\[)?DONE(?:\]\])?\s*\}\}/i;
const DONE_VALUE = /^(?:done|closed|complete|completed|resolved)$/i;
const STATUS_NAMES = ["Status", "BT_attrStatus"];
const PAGE_REF_RE = /\[\[([^\]]+)\]\]/g;
const ISO_IN_TEXT = /\b(\d{4})-(\d{2})-(\d{2})\b/;
const ROAM_URL_UID = new RegExp(`/page/(${UID})(?:[/?#]|$)`);
const DRAWN_KINDS = new Set(["area", "group", "frame", "cframe", "rect", "poly", "box"]);

export const DONE_COLOUR = "#868e96";
export const NONE_COLOUR = "#d9d9d9";
// Fills light enough that the pill text must be dark.
const LIGHT_FILLS = new Set(["#fab005", NONE_COLOUR]);
export const inkFor = (colour) => (LIGHT_FILLS.has(String(colour).toLowerCase()) ? "#212529" : "#ffffff");

const STATE_LABELS = {
  overdue: "Overdue",
  today: "Today",
  soon: "Due soon",
  upcoming: "Upcoming",
  recent: "Recent",
  aging: "Aging",
  stale: "Stale",
  future: "In the future",
  done: "Done",
  none: "No date",
};
const STATE_ORDER = ["overdue", "today", "soon", "upcoming", "recent", "aging", "stale", "future", "done", "none"];

const pad2 = (n) => String(n).padStart(2, "0");
const blank = (v) => v == null || (typeof v === "string" && v.trim() === "");

// True when the name means the block's last edit time rather than an attribute.
export const isEditTimeAttr = (name) => EDIT_NAMES.has(String(name ?? "").trim().toLowerCase());

// Whole local days from `now`'s day to the target day. Calendar days, so DST and the time of day never shift it.
export function localDayDelta(year, month, day, now = new Date()) {
  const ref = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const target = Date.UTC(year, month - 1, day);
  const today = Date.UTC(ref.getFullYear(), ref.getMonth(), ref.getDate());
  return Math.round((target - today) / DAY_MS);
}

function fromYmd(year, month, day, now) {
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return { iso: `${year}-${pad2(month)}-${pad2(day)}`, date, daysDelta: localDayDelta(year, month, day, now) };
}

function fromInstant(ms, now) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return fromYmd(d.getFullYear(), d.getMonth() + 1, d.getDate(), now);
}

// A date from what Roam holds: epoch ms (:edit/time), a Date, a daily title or [[ref]], ISO, US or short dates, or a
// daily-page ref inside longer text. { iso, date, daysDelta } or null.
export function parseDateValue(raw, now = new Date()) {
  if (raw == null) return null;
  if (raw instanceof Date) return fromInstant(raw.getTime(), now);
  if (typeof raw === "number") return Number.isFinite(raw) ? fromInstant(raw, now) : null;
  const text = String(raw).trim();
  if (!text) return null;
  // 13-digit epoch ms (2001–2286): matches stringified :edit/time without misreading 10–11 digit phone numbers as 1970.
  if (/^\d{13}$/.test(text)) return fromInstant(Number(text), now);
  const direct = parseDateInput(text, now);
  if (direct?.due) return fromYmd(direct.due.year, direct.due.month, direct.due.day, now);
  for (const m of text.matchAll(PAGE_REF_RE)) {
    const daily = parseDailyTitle(m[1]);
    if (daily) return fromYmd(daily.year, daily.month, daily.day, now);
  }
  const iso = ISO_IN_TEXT.exec(text);
  if (iso) return fromYmd(Number(iso[1]), Number(iso[2]), Number(iso[3]), now);
  return null;
}

// State, colour and pill text for a day delta. Done never reads as overdue.
export function classifyDateDelta(daysDelta, { mode = "countdown", soonDays = 7, done = false } = {}) {
  if (done === true) return { state: "done", colour: DONE_COLOUR, text: "Done" };
  if (daysDelta == null || !Number.isFinite(daysDelta)) return { state: "none", colour: NONE_COLOUR, text: "No date" };
  const soon = Number.isFinite(soonDays) && soonDays > 0 ? soonDays : 7;
  if (mode === "age") {
    if (daysDelta === 0) return { state: "today", colour: "#2f9e44", text: "Today" };
    if (daysDelta > 0) return { state: "future", colour: "#1971c2", text: `in ${daysDelta}d` };
    const age = -daysDelta;
    if (age <= soon) return { state: "recent", colour: "#2f9e44", text: `${age}d ago` };
    if (age <= soon * 4) return { state: "aging", colour: "#fab005", text: `${age}d ago` };
    return { state: "stale", colour: "#f08c00", text: `${age}d ago` };
  }
  if (daysDelta < 0) return { state: "overdue", colour: "#e03131", text: `${-daysDelta}d overdue` };
  if (daysDelta === 0) return { state: "today", colour: "#f08c00", text: "Today" };
  if (daysDelta <= soon) return { state: "soon", colour: "#fab005", text: `in ${daysDelta}d` };
  return { state: "upcoming", colour: "#2f9e44", text: `in ${daysDelta}d` };
}

function refTarget(text) {
  if (typeof text !== "string" || !text.trim()) return null;
  const ref = loneRef(text);
  if (ref?.kind === "page") return { kind: "page", title: ref.title };
  if (ref?.kind === "block") return { kind: "block", uid: ref.uid };
  const m = ROAM_URL_UID.exec(text.trim());
  if (m) return { kind: "block", uid: m[1] };
  return null;
}

function embedTarget(raw) {
  if (typeof raw !== "string") return null;
  const ref = parseEmbedRef(raw);
  if (ref?.kind === "block") return { kind: "block", uid: ref.uid };
  if (ref?.kind === "page") return { kind: "page", title: ref.title };
  return null;
}

function backTarget(back) {
  if (!back) return null;
  if (typeof back === "string") return embedTarget(back) ?? refTarget(back);
  if (typeof back === "object") {
    if (typeof back.uid === "string" && back.uid) return { kind: "block", uid: back.uid };
    if (typeof back.title === "string" && back.title) return { kind: "page", title: back.title };
  }
  return null;
}

// The one Roam block or page a canvas shape stands for: its embed, its back, its link, its own text or its bound text
// when that is exactly one ((uid)) or [[Title]]. { kind: "block", uid } | { kind: "page", title } | null.
export function extractCardTarget(el, elements = null) {
  if (!el || el.isDeleted) return null;
  const plexus = el.customData?.plexus;
  const found = embedTarget(plexus?.embed) ?? backTarget(plexus?.back) ?? refTarget(el.link);
  if (found) return found;
  if (el.type === "text") return refTarget(el.originalText ?? el.text);
  const bound = Array.isArray(elements)
    ? elements.find((t) => t && !t.isDeleted && t.type === "text" && t.containerId === el.id)
    : null;
  return bound ? refTarget(bound.link) ?? refTarget(bound.originalText ?? bound.text) : null;
}

const valueTexts = (attr) => {
  const out = [];
  for (const v of attr?.values ?? []) {
    if (!blank(v?.text)) out.push(String(v.text).trim());
    if (!blank(v?.title)) out.push(String(v.title).trim());
  }
  return out;
};

// True when the block is a {{[[DONE]]}} task or a Status / BT_attrStatus value says it is finished.
export function isTargetDone(attrs, blockString) {
  if (typeof blockString === "string" && DONE_MACRO_START.test(blockString)) return true;
  for (const name of STATUS_NAMES) {
    if (valueTexts(pickAttr(attrs, name)).some((t) => DONE_VALUE.test(t.replace(/^\[\[|\]\]$/g, "").replace(/^#/, "").trim()))) return true;
  }
  return false;
}

const keyOf = (target) => (target?.title != null ? `t:${target.title}` : `u:${target?.uid}`);
const lookupOf = (target) => (target?.title != null ? [":node/title", target.title] : [":block/uid", target?.uid]);
const READ_PATTERN = "[:block/string :edit/time :node/title]";

// Read only. pull and q are roamAlphaAPI.data.pull and .q. Reads are cached for the life of the reader (one run).
export function createDateBadgeReader({ pull, q = null } = {}) {
  const attrReader = createAttrReader({ pull, q });
  const cache = new Map();

  function readTarget(target) {
    if (!target || (target.uid == null && target.title == null)) return { attrs: [], string: "", editTime: null };
    const key = keyOf(target);
    if (cache.has(key)) return cache.get(key);
    let attrs = [];
    let string = "";
    let editTime = null;
    try { attrs = attrReader.read(target) ?? []; } catch { attrs = []; }
    try {
      const got = pull?.(READ_PATTERN, lookupOf(target)) ?? null;
      string = typeof got?.[":block/string"] === "string" ? got[":block/string"] : "";
      const t = Number(got?.[":edit/time"]);
      editTime = Number.isFinite(t) && t > 0 ? t : null;
    } catch { /* unreadable: no string, no time */ }
    const out = { attrs, string, editTime };
    cache.set(key, out);
    return out;
  }

  // The raw date value on one target for an attribute name (Due falls back to BT_attrDue).
  function rawOn(read, attr) {
    if (isEditTimeAttr(attr)) return read.editTime;
    const names = [attr];
    if (String(attr).trim().toLowerCase() === "due") names.push("BT_attrDue");
    for (const name of names) {
      const texts = valueTexts(pickAttr(read.attrs, name));
      if (texts.length) return texts;
    }
    return null;
  }

  // { raw, done }: the value on the target first, then on the region block (when there is one and it differs).
  function dateOf(target, regionUid = null, attr = "Due", now = new Date()) {
    const reads = [readTarget(target)];
    if (regionUid && keyOf(target) !== `u:${regionUid}`) reads.push(readTarget({ uid: regionUid }));
    const done = reads.some((r) => isTargetDone(r.attrs, r.string));
    for (const read of reads) {
      const raw = rawOn(read, attr);
      if (raw == null) continue;
      const list = Array.isArray(raw) ? raw : [raw];
      for (const value of list) {
        const parsed = parseDateValue(value, now);
        if (parsed) return { raw: value, parsed, done };
      }
    }
    return { raw: null, parsed: null, done };
  }

  // Attribute names whose first value parses as a date, in the order met. targets: [{ uid } | { title }].
  function discoverDateAttrs(targets, now = new Date()) {
    const seen = new Map();
    for (const target of Array.isArray(targets) ? targets : []) {
      const read = readTarget(target);
      for (const a of read.attrs) {
        const key = String(a?.name ?? "").toLowerCase();
        if (!key || seen.has(key)) continue;
        if (valueTexts(a).some((t) => parseDateValue(t, now))) seen.set(key, a.name);
      }
    }
    return [...seen.values()];
  }

  return { readTarget, dateOf, discoverDateAttrs };
}

const targetOfEntity = (entity) => (entity.kind === "page" ? { title: entity.title } : { uid: entity.uid });

// The read target of a region entry: the page or block its caption names, else the region block.
export function regionTarget(entry) {
  return targetOfEntity(regionEntity(entry));
}

const covers = (outer, inner, slack = 1) => outer[0] <= inner[0] + slack && outer[1] <= inner[1] + slack
  && outer[2] >= inner[2] - slack && outer[3] >= inner[3] - slack;

const attrTitle = (attr) => (isEditTimeAttr(attr) ? "Last edited" : String(attr));

function cardLabel(el, target, elements) {
  if (target?.title) return target.title;
  const own = el.type === "text" ? el.originalText ?? el.text : null;
  const bound = Array.isArray(elements) ? elements.find((t) => t && !t.isDeleted && t.type === "text" && t.containerId === el.id) : null;
  const text = String(own ?? bound?.originalText ?? bound?.text ?? "").replace(/\s+/g, " ").trim();
  return text || (target?.uid ? `((${target.uid}))` : "Card");
}

function regionLabel(entry, target) {
  const caption = String(entry?.region?.caption ?? "").replace(/\s+/g, " ").trim();
  if (target?.title) return target.title;
  return caption || "Region";
}

// Scene boxes for already computed items, no graph reads: used when shapes move while the badges are showing.
export function itemBoxes(items, { regions = [], elements = [], appState = {} } = {}) {
  const live = liveElements(elements);
  const index = { live, byId: new Map(live.map((el) => [el.id, el])) };
  const byRegion = new Map((Array.isArray(regions) ? regions : []).map((r) => [r?.uid, r]));
  const out = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    try {
      if (item.kind === "region") {
        const entry = byRegion.get(item.id);
        const got = entry ? regionBBox(entry.region, live, appState, index) : null;
        if (got?.bbox) out.set(item.id, got.bbox);
      } else {
        const el = index.byId.get(item.elementId);
        if (el) out.set(item.id, elementBounds(el));
      }
    } catch { /* keep the old box */ }
  }
  return out;
}

// Every dated region and card with its pill, a legend and the counts. Read only.
export function computeDateBadges({ regions = [], elements = [], appState = {}, options = {}, reader } = {}) {
  const { attr = "Due", mode = "countdown", soonDays = 7, includeCards = true, includeRegions = true, now = new Date() } = options;
  const items = [];
  const summary = { overdue: 0, today: 0, soon: 0, upcoming: 0, done: 0, none: 0, total: 0 };
  const count = (state) => { summary[state] = (summary[state] ?? 0) + 1; summary.total += 1; };
  const live = liveElements(elements);
  const index = { live, byId: new Map(live.map((el) => [el.id, el])) };
  const regionBoxes = [];

  const push = (base, found) => {
    const cls = classifyDateDelta(found.parsed?.daysDelta ?? null, { mode, soonDays, done: found.done });
    if (!found.parsed) { count("none"); return; }
    count(cls.state);
    items.push({ ...base, iso: found.parsed.iso, daysDelta: found.parsed.daysDelta, state: cls.state, colour: cls.colour, ink: inkFor(cls.colour), text: cls.text });
  };

  if (includeRegions) {
    for (const entry of Array.isArray(regions) ? regions : []) {
      const region = entry?.region;
      if (!entry?.uid || !region || !DRAWN_KINDS.has(region.kind)) continue;
      let got = null;
      try { got = regionBBox(region, live, appState, index); } catch { got = null; }
      if (!got?.bbox) continue;
      let target;
      try { target = regionTarget(entry); } catch { continue; }
      let found;
      try { found = reader.dateOf(target, entry.uid, attr, now); } catch { found = { parsed: null, done: false }; }
      regionBoxes.push({ key: keyOf(target), bbox: got.bbox });
      push({ id: entry.uid, kind: "region", label: regionLabel(entry, target), bbox: got.bbox, target, elementIds: Array.isArray(region.ids) ? [...region.ids] : [] }, found);
    }
  }

  if (includeCards) {
    for (const el of live) {
      if (el.type === "text" && el.containerId) continue;
      const target = extractCardTarget(el, live);
      if (!target) continue;
      const tgt = target.kind === "page" ? { title: target.title } : { uid: target.uid };
      let bbox;
      try { bbox = elementBounds(el); } catch { continue; }
      if (!bbox?.every?.(Number.isFinite)) continue;
      // A region that reads the same block and already covers this card says it once.
      if (regionBoxes.some((r) => r.key === keyOf(tgt) && covers(r.bbox, bbox))) continue;
      let found;
      try { found = reader.dateOf(tgt, null, attr, now); } catch { found = { parsed: null, done: false }; }
      push({ id: `el:${el.id}`, kind: "card", elementId: el.id, label: cardLabel(el, tgt, live), bbox, target: tgt, elementIds: [el.id] }, found);
    }
  }

  const rows = STATE_ORDER
    .filter((state) => (summary[state] ?? 0) > 0)
    .map((state) => {
      const colour = state === "none" ? NONE_COLOUR : state === "done" ? DONE_COLOUR : classifyDateDelta(sampleDelta(state, soonDays), { mode, soonDays }).colour;
      return { state, label: STATE_LABELS[state], colour, count: summary[state] };
    });
  const title = mode === "age" ? `Days since: ${attrTitle(attr)}` : attrTitle(attr);
  return { items, legend: { title, rows }, summary };
}

// A delta that lands in the given state, for the legend swatch colour.
function sampleDelta(state, soonDays) {
  const soon = Number.isFinite(soonDays) && soonDays > 0 ? soonDays : 7;
  switch (state) {
    case "overdue": return -1;
    case "today": return 0;
    case "soon": return 1;
    case "upcoming": return soon + 1;
    case "recent": return -1;
    case "aging": return -(soon + 1);
    case "stale": return -(soon * 4 + 1);
    case "future": return 1;
    default: return null;
  }
}

// "3 overdue · 1 today · 2 due soon (5 upcoming, 1 done)".
export function summaryText(summary) {
  const s = summary ?? {};
  const head = `${s.overdue ?? 0} overdue · ${s.today ?? 0} today · ${s.soon ?? 0} due soon`;
  return `${head} (${s.upcoming ?? 0} upcoming, ${s.done ?? 0} done)`;
}

export { EDIT_TIME };
