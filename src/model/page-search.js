// Pure parts of the Pages tab in Browse and of the linked-pages commands: result rows for pages, blocks and daily
// pages, the empty-box list, Strata results, finding an embed already on the canvas, and the cards and arrows that
// "Add pages it links to" and "Add pages that link here" place. No DOM, no Roam.
import { bump, newElement } from "./elements.js";
import { embedAnchors, embedCardLabel, makeEmbedAnchor, parseEmbedRef } from "./embeds.js";
import { blockSnippet, buildPageRows } from "./suggest.js";

export const SEARCH_CAP = 60;
export const RECENT_CAP = 30;
export const PER_KIND = 30;
export const STRATA_LIMIT = 25;
export const DEBOUNCE_MS = 120;
export const RECENT_TTL_MS = 10000;
export const LINKED_CAP = 12;

// The chips of the Pages tab, in order. All start on.
export const PAGE_CHIPS = Object.freeze([
  Object.freeze({ id: "pages", label: "Pages" }),
  Object.freeze({ id: "blocks", label: "Blocks" }),
  Object.freeze({ id: "days", label: "Days" }),
]);
export const allChips = () => new Set(PAGE_CHIPS.map((c) => c.id));

// The badge (All tab) and thumbnail icon of each row type.
export const ROW_INFO = Object.freeze({
  page: Object.freeze({ label: "Pages", icon: "file-text" }),
  day: Object.freeze({ label: "Days", icon: "calendar" }),
  block: Object.freeze({ label: "Blocks", icon: "list" }),
});

const DAILY_UID = /^(\d{2})-(\d{2})-(\d{4})$/;
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));

export const isDailyUid = (uid) => DAILY_UID.test(str(uid));

// Roam's uid for the daily page of `date`: MM-DD-YYYY.
export function dailyUid(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const two = (n) => String(n).padStart(2, "0");
  return `${two(date.getMonth() + 1)}-${two(date.getDate())}-${date.getFullYear()}`;
}

const systemPage = (title) => str(title).startsWith("roam/");

// ((uid)) becomes the text of that block (one level, from `lookup`), [[Page]] becomes Page, and runs of white space
// collapse. A ref `lookup` does not know stays as written.
export function resolveRefs(text, lookup = () => null) {
  const once = str(text).replace(/\(\(([A-Za-z0-9_-]{9})\)\)/g, (whole, uid) => {
    let found = null;
    try { found = lookup(uid); } catch { found = null; }
    return typeof found === "string" ? found.replace(/\(\([A-Za-z0-9_-]{9}\)\)/g, "…") : whole;
  });
  return once.replace(/\[\[([^[\]]*)\]\]/g, "$1").replace(/\s+/g, " ").trim();
}

export function pageItem({ uid, title, daily = isDailyUid(uid) } = {}) {
  const name = str(title).trim();
  const id = str(uid) || `t:${name.toLowerCase()}`;
  if (!name) return null;
  const kind = daily ? "day" : "page";
  return {
    kind: "page", id, key: `page:${id}`, name, meta: daily ? "Daily page" : "Page", search: name.toLowerCase(), rev: "1",
    uid: str(uid), title: name, daily: !!daily, ref: `[[${name}]]`, kindInfo: ROW_INFO[kind], icon: ROW_INFO[kind].icon,
  };
}

// path: the parent blocks' text from the top down. The subtitle reads "Page › parent › parent".
export function blockItem({ uid, string, pageTitle = "", path = [], query = "", lookup } = {}) {
  const id = str(uid);
  if (!id) return null;
  const text = resolveRefs(string, lookup);
  const crumbs = [str(pageTitle).trim(), ...(Array.isArray(path) ? path : []).map((p) => blockSnippet(resolveRefs(p, lookup), "", 40))].filter(Boolean);
  const name = blockSnippet(text, query) || "Empty block";
  return {
    kind: "block", id, key: `block:${id}`, name, meta: crumbs.join(" › "), search: `${text} ${crumbs.join(" ")}`.toLowerCase(), rev: "1",
    uid: id, string: str(string), pageTitle: str(pageTitle), ref: `((${id}))`, kindInfo: ROW_INFO.block, icon: ROW_INFO.block.icon,
  };
}

// A pulled block (pattern BLOCK_PULL) -> { pageTitle, path, refs } with the parents ordered from the top down by how
// many parents each has.
export function blockContext(pulled) {
  const pageTitle = str(pulled?.[":block/page"]?.[":node/title"]);
  const parents = (Array.isArray(pulled?.[":block/parents"]) ? pulled[":block/parents"] : [])
    .filter((p) => p && p[":node/title"] == null && typeof p[":block/string"] === "string")
    .map((p) => ({ text: p[":block/string"], depth: Array.isArray(p[":block/parents"]) ? p[":block/parents"].length : 0 }))
    .sort((a, b) => a.depth - b.depth);
  const refs = new Map();
  for (const r of Array.isArray(pulled?.[":block/refs"]) ? pulled[":block/refs"] : []) {
    const uid = r?.[":block/uid"];
    if (typeof uid !== "string") continue;
    const text = r[":block/string"] ?? r[":node/title"];
    if (typeof text === "string") refs.set(uid, text);
  }
  return { pageTitle, path: parents.map((p) => p.text), refs };
}

export const BLOCK_PULL = "[:block/uid :block/string {:block/page [:node/title]} {:block/refs [:block/uid :block/string :node/title]} {:block/parents [:block/string :node/title {:block/parents [:db/id]}]}]";
export const BLOCK_DETAILS_QUERY = `[:find (pull ?b ${BLOCK_PULL}) :in $ [?u ...] :where [?b :block/uid ?u]]`;
export const RECENT_QUERY = "[:find ?t ?u ?e :where [?p :node/title ?t] [?p :block/uid ?u] [?p :edit/time ?e]]";

const chipSet = (kinds) => (kinds instanceof Set && kinds.size ? kinds : allChips());

// One result list for a typed query. pages: [{ uid, title }] from the page search (daily pages among them go to Days);
// blocks: [{ uid, string, pageTitle, path, refs }]; date: { title, uid } for a natural date ("next friday") or null.
// Page rows are ranked like the Embed picker (buildPageRows); then blocks; at most `cap` rows.
export function searchRows({ query = "", pages = [], blocks = [], date = null, kinds, cap = SEARCH_CAP } = {}) {
  const want = chipSet(kinds);
  const list = (Array.isArray(pages) ? pages : []).filter((p) => p && typeof p.title === "string" && p.title && !systemPage(p.title));
  const usable = list.filter((p) => (isDailyUid(p.uid) ? want.has("days") : want.has("pages")));
  const dateTitle = want.has("days") && date?.title ? date.title : "";
  const uidOf = new Map(list.map((p) => [p.title.toLowerCase(), p.uid]));
  if (dateTitle && date.uid && !uidOf.has(dateTitle.toLowerCase())) uidOf.set(dateTitle.toLowerCase(), date.uid);
  const out = [];
  const seen = new Set();
  const push = (item) => {
    if (!item || seen.has(item.key) || out.length >= cap) return;
    seen.add(item.key);
    out.push(item);
  };
  for (const row of buildPageRows({ query, results: usable.map((p) => ({ kind: "page", title: p.title, uid: p.uid })), dateTitle })) {
    const uid = row.uid ?? uidOf.get(row.title.toLowerCase()) ?? "";
    push(pageItem({ uid, title: row.title, daily: row.kind === "date" || isDailyUid(uid) }));
  }
  if (want.has("blocks")) {
    for (const b of Array.isArray(blocks) ? blocks : []) {
      if (!b?.uid || systemPage(b.pageTitle)) continue;
      const refs = b.refs instanceof Map ? b.refs : new Map();
      push(blockItem({ uid: b.uid, string: b.string, pageTitle: b.pageTitle, path: b.path, query, lookup: (u) => refs.get(u) ?? null }));
    }
  }
  return out;
}

// The empty box: today's page first (Days), then pages by latest edit. rows: [[title, uid, editTime]].
export function recentRows(rows, { kinds, today = null, cap = RECENT_CAP } = {}) {
  const want = chipSet(kinds);
  const out = [];
  const seen = new Set();
  if (want.has("days") && today?.title) {
    const item = pageItem({ uid: today.uid, title: today.title, daily: true });
    if (item) { out.push(item); seen.add(item.key); }
  }
  if (!want.has("pages") && !want.has("days")) return out;
  const list = (Array.isArray(rows) ? rows : [])
    .filter((r) => Array.isArray(r) && typeof r[0] === "string" && r[0] && typeof r[1] === "string" && !systemPage(r[0]))
    .filter((r) => (isDailyUid(r[1]) ? want.has("days") : want.has("pages")))
    .sort((a, b) => (finite(b[2]) ? b[2] : 0) - (finite(a[2]) ? a[2] : 0));
  for (const [title, uid] of list) {
    if (out.length >= cap) break;
    const item = pageItem({ uid, title });
    if (!item || seen.has(item.key)) continue;
    seen.add(item.key);
    out.push(item);
  }
  return out;
}

// Strata's strata_search answer -> { items } in Strata's order, or { error } with Strata's own message.
export function strataRows(response, { kinds } = {}) {
  if (!response || typeof response !== "object") return { items: [], error: "Strata gave no answer." };
  if (response.ok === false) return { items: [], error: str(response.error) || "Strata could not search." };
  const want = chipSet(kinds);
  const items = [];
  const seen = new Set();
  for (const r of Array.isArray(response.results) ? response.results : []) {
    if (!r || typeof r.uid !== "string" || !r.uid) continue;
    let item;
    if (r.type === "page") {
      if (!(isDailyUid(r.uid) ? want.has("days") : want.has("pages"))) continue;
      item = pageItem({ uid: r.uid, title: str(r.page || r.text) });
      if (item && Array.isArray(r.path) && r.path.length) item.meta = r.path.map(str).join(" › ");
    } else {
      if (!want.has("blocks")) continue;
      item = blockItem({ uid: r.uid, string: r.text, pageTitle: r.page, path: Array.isArray(r.path) ? r.path.map(str) : [] });
    }
    if (!item || seen.has(item.key)) continue;
    const points = Number(r.points);
    if (Number.isFinite(points)) { item.badge = String(Math.round(points)); item.rev = `s${item.badge}`; }
    seen.add(item.key);
    items.push(item);
  }
  return { items };
}

// The embed card on the canvas that shows this page or block, or null. Page titles compare without case.
export function findEmbedded(elements, item) {
  if (!item) return null;
  const title = item.kind === "page" ? str(item.title).toLowerCase() : "";
  const uid = item.kind === "block" ? str(item.uid) : "";
  for (const el of embedAnchors(elements ?? [])) {
    const ref = parseEmbedRef(el.customData.plexus.embed);
    if (!ref) continue;
    if (title && ref.kind === "page" && ref.title.toLowerCase() === title) return el;
    if (uid && ref.kind === "block" && ref.uid === uid) return el;
  }
  return null;
}

// The card the Embed… command makes for a page or block (360 × 200, same label rules), its top left at (x, y).
export function embedCard(item, settings, { x = 0, y = 0 } = {}) {
  const isPage = item?.kind === "page";
  const ref = isPage ? `[[${item.title}]]` : `((${item?.uid}))`;
  const card = embedCardLabel(isPage ? item.title : item?.string ?? item?.name ?? "", settings, { isPage });
  return makeEmbedAnchor({ ref, label: card.label, wrapAt: card.wrapAt, maxChars: card.maxChars, x, y, width: 360, height: 200, idPrefix: "plexus-embed-" });
}

// A text element that reads ((uid)), centred on `center`, the block twin of pageLinkText.
export function blockLinkText({ uid, center = { x: 0, y: 0 }, measure, newId, fontSize = 20, lineHeight = 1.25 } = {}) {
  if (!/^[A-Za-z0-9_-]{9}$/.test(str(uid))) return null;
  const text = `((${uid}))`;
  let w = NaN;
  try { w = measure ? measure(text, fontSize) : NaN; } catch { /* estimate below */ }
  const width = Math.max(1, Math.ceil(Number.isFinite(w) ? w : text.length * fontSize * 0.6));
  const height = fontSize * lineHeight;
  const cx = finite(center?.x) ? center.x : 0;
  const cy = finite(center?.y) ? center.y : 0;
  return newElement("text", { x: cx - width / 2, y: cy - height / 2, width, height, text, originalText: text, fontSize, lineHeight }, { newId });
}

// ---------------------------------------------------------------- the debounced search

// get(key, args): the cached { items, error } for `key`, or { pending: true } after starting `run(args)` `delay` ms
// later. A newer key drops the older run's answer. onUpdate() runs when an answer for the wanted key arrives.
export function createSearcher({ run, onUpdate, delay = DEBOUNCE_MS, ttl = 30000, cap = 20, now = () => Date.now(), setTimeout: setT = globalThis.setTimeout, clearTimeout: clearT = globalThis.clearTimeout } = {}) {
  const cache = new Map();
  let wanted = null;
  let timer = null;
  let seq = 0;
  const stopTimer = () => { if (timer != null) clearT(timer); timer = null; };
  const fresh = (key) => {
    const hit = cache.get(key);
    if (!hit) return null;
    if (now() - hit.at > ttl) {
      cache.delete(key);
      if (wanted === key) wanted = null;
      return null;
    }
    return hit;
  };
  return {
    get(key, args) {
      const hit = fresh(key);
      if (hit) return { items: hit.items, error: hit.error, pending: false };
      if (wanted === key) return { items: [], error: "", pending: true };
      wanted = key;
      seq += 1;
      stopTimer();
      const mine = seq;
      timer = setT(async () => {
        timer = null;
        let out;
        try { out = await run(args); } catch (error) { out = { items: [], error: String(error?.message || "Search failed.") }; }
        if (mine !== seq) return;
        wanted = null;
        cache.set(key, { items: Array.isArray(out?.items) ? out.items : [], error: typeof out?.error === "string" ? out.error : "", at: now() });
        while (cache.size > cap) cache.delete(cache.keys().next().value);
        try { onUpdate?.(key); } catch (error) { console.warn("[plexus] page search update failed", error); }
      }, delay);
      return { items: [], error: "", pending: true };
    },
    cancel() { seq += 1; wanted = null; stopTimer(); },
    clear() { cache.clear(); },
  };
}

// ---------------------------------------------------------------- linked pages

export const LINKS_OUT_PAGE = "[:find ?t ?u ?b ?x :in $ ?src :where [?p :block/uid ?src] [?b :block/page ?p] [?b :block/refs ?r] [?r :node/title ?t] [?r :block/uid ?u] [?b :block/string ?x]]";
export const LINKS_OUT_BLOCK = "[:find ?t ?u ?b ?x :in $ ?src :where [?b :block/uid ?src] [?b :block/refs ?r] [?r :node/title ?t] [?r :block/uid ?u] [?b :block/string ?x]]";
export const LINKS_OUT_CHILDREN = "[:find ?t ?u ?b ?x :in $ ?src :where [?s :block/uid ?src] [?b :block/parents ?s] [?b :block/refs ?r] [?r :node/title ?t] [?r :block/uid ?u] [?b :block/string ?x]]";
export const LINKS_IN = "[:find ?t ?u ?b :in $ ?src :where [?x :block/uid ?src] [?b :block/refs ?x] [?b :block/page ?p] [?p :node/title ?t] [?p :block/uid ?u]]";

// Query rows [[title, uid, blockId]] -> pages ranked by how many blocks link, then by title. `skip`: uids to leave out.
const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// True when `text` names `title` only as a component ({{[[TODO]]}}, {{[[excalidraw]]}}, {{embed: ...}}), not as a link.
export function componentOnly(title, text) {
  if (typeof text !== "string" || typeof title !== "string" || !title) return false;
  const t = reEsc(title);
  const comp = new RegExp(`\\{\\{\\s*(?:\\[\\[${t}\\]\\]|${t}(?=[\\s:}]))`, "g");
  if (!comp.test(text)) return false;
  const rest = text.replace(comp, "");
  return !new RegExp(`\\[\\[${t}\\]\\]|#\\[\\[${t}\\]\\]|#${t}(?![\\w/-])|(?:^|\\n)\\s*${t}::`).test(rest);
}

// rows: [title, uid, block, string?]. A row whose block names the page only as a component is not a link.
export function linkedPages(rows, { skip = [] } = {}) {
  const leave = new Set(skip);
  const by = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(r)) continue;
    const [title, uid, b] = r;
    if (typeof title !== "string" || !title || typeof uid !== "string" || !uid || leave.has(uid) || systemPage(title)) continue;
    if (componentOnly(title, r[3])) continue;
    let rec = by.get(uid);
    if (!rec) { rec = { uid, title, blocks: new Set() }; by.set(uid, rec); }
    rec.blocks.add(b);
  }
  return [...by.values()]
    .map((r) => ({ uid: r.uid, title: r.title, count: r.blocks.size }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
}

export const LINKED_W = 280;
export const LINKED_H = 140;
const LINKED_GAP = 24;
const LINKED_REACH = 200;

// Top-left corners of `count` cards in one column beside `source` (right for "out", left for "in"), centred on it.
export function linkedSlots(source, count, direction = "out") {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const sx = finite(source?.x) ? source.x : 0;
  const sy = finite(source?.y) ? source.y : 0;
  const sw = finite(source?.width) && source.width > 0 ? source.width : 0;
  const sh = finite(source?.height) && source.height > 0 ? source.height : 0;
  const x = direction === "in" ? sx - LINKED_REACH - LINKED_W : sx + sw + LINKED_REACH;
  const total = n * LINKED_H + Math.max(0, n - 1) * LINKED_GAP;
  const top = sy + sh / 2 - total / 2;
  return Array.from({ length: n }, (_, i) => ({ x, y: top + i * (LINKED_H + LINKED_GAP) }));
}

// The page cards and bound arrows for `pages` beside `source` (an element). "out": source → page; "in": page → source.
export function linkedElements({ source, pages, direction = "out", newId, settings } = {}) {
  if (!source?.id || !Array.isArray(pages) || !pages.length || typeof newId !== "function") return { elements: [], cards: [], arrows: [] };
  const slots = linkedSlots(source, pages.length, direction);
  const sx = finite(source.x) ? source.x : 0;
  const sy = finite(source.y) ? source.y : 0;
  const sw = finite(source.width) ? source.width : 0;
  const sh = finite(source.height) ? source.height : 0;
  const elements = [];
  const cards = [];
  const arrows = [];
  pages.forEach((page, i) => {
    const at = slots[i];
    const label = embedCardLabel(page.title, settings, { isPage: true });
    const [rect, text] = makeEmbedAnchor({ ref: `[[${page.title}]]`, label: label.label, wrapAt: label.wrapAt, maxChars: label.maxChars, x: at.x, y: at.y, width: LINKED_W, height: LINKED_H, idPrefix: "plexus-embed-" });
    const cy = at.y + LINKED_H / 2;
    const out = direction !== "in";
    const from = out ? { id: source.id, x: sx + sw, y: sy + sh / 2 } : { id: rect.id, x: at.x + LINKED_W, y: cy };
    const to = out ? { id: rect.id, x: at.x, y: cy } : { id: source.id, x: sx, y: sy + sh / 2 };
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const arrow = newElement("arrow", {
      x: from.x, y: from.y, points: [[0, 0], [dx, dy]],
      startBinding: { elementId: from.id, focus: 0, gap: 4 }, endBinding: { elementId: to.id, focus: 0, gap: 4 },
    }, { newId });
    rect.boundElements = [...(rect.boundElements ?? []), { id: arrow.id, type: "arrow" }];
    elements.push(rect, text, arrow);
    cards.push(rect);
    arrows.push(arrow);
  });
  return { elements, cards, arrows };
}

// The scene with `added` appended and `sourceId` told about the new arrows (bumped, never mutated).
export function withLinked(current, added, sourceId) {
  const arrowIds = (added ?? []).filter((el) => el.type === "arrow").map((el) => ({ id: el.id, type: "arrow" }));
  const next = (current ?? []).map((el) => (el.id === sourceId && arrowIds.length ? bump(el, { boundElements: [...(el.boundElements ?? []), ...arrowIds] }) : el));
  return [...next, ...(added ?? [])];
}
