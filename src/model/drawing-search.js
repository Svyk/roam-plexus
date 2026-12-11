// Pure index, parser, matcher, ranker and snippet extractor for searching inside drawings.
// No DOM, no Roam. Reuses the word tokeniser from src/model/shape-search.js.
import { drawingName } from "./drawing-name.js";
import { isMetaString } from "./drawing-options.js";
import { isMarkerTitle } from "./marker-tools.js";
import { rawText } from "./raw-text.js";
import { carrierRefs } from "./ref-carrier.js";
import { isContainerString, parseRegion } from "./region.js";
import { liveElements } from "./scene.js";
import { tokenizeText } from "./shape-search.js";
import { orderFrames } from "./slides.js";
import { noteOf, pageOfTag, tagsOf } from "./tag-tools.js";
import { findTokens } from "./tokens.js";

export const INDEX_BATCH_SIZE = 50;

// Roam pull pattern for batch indexing: block string (stored text + carrier), page title, refs, and two levels of
// children (Name::, roam/meta::, and {{[[plexus-regions]]}} with its region blocks). Never reads :block/props.
export const DRAWING_INDEX_PULL = "[:block/uid :block/string :edit/time {:block/page [:node/title]} {:block/refs [:node/title]} {:block/children [:block/uid :block/string :block/order {:block/children [:block/uid :block/string :block/order]}]}]";
export const DRAWING_BATCH_QUERY = `[:find (pull ?b ${DRAWING_INDEX_PULL}) :in $ [?u ...] :where [?b :block/uid ?u]]`;

export const MATCH_TIERS = Object.freeze({
  title: 1,
  frame: 2,
  text: 3,
  caption: 4,
  tag: 5,
});

const TIER_KEYS = Object.freeze(["title", "frame", "text", "caption", "tag"]);
const SYSTEM_REFS = new Set(["excalidraw", "plexus-region", "plexus-regions", "-"]);
const DRAWING_MACRO_PREFIX = /^\s*\{\{\s*(?:\[\[excalidraw\]\]|excalidraw)\s*\}\}/i;
const REGION_MACRO_PREFIX = /^\s*\{\{\s*(?:\[\[plexus-region\]\]|plexus-region)\s*:[^}]*\}\}/i;
const TEXT_HEADER_RE = /\{\{-:\s*Text elements in drawing:\s*/gi;

const str = (v) => (v == null ? "" : String(v));
const foldSpace = (s) => str(s).replace(/\s+/g, " ").trim();
const num = (v, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

// Extracts text elements' strings from Roam's stored `{{-: Text elements in drawing: ...}}` component without parsing
// any scene JSON. Counts nested `{{` / `}}` so embedded Roam macros inside text do not truncate early.
export function extractStoredDrawingText(blockString) {
  const source = str(blockString);
  if (!source || !source.includes("Text elements in drawing:")) return [];
  const out = [];
  TEXT_HEADER_RE.lastIndex = 0;
  let match;
  while ((match = TEXT_HEADER_RE.exec(source)) !== null) {
    let i = match.index + match[0].length;
    let depth = 1;
    let end = source.length;
    while (i < source.length) {
      if (source[i] === "{" && source[i + 1] === "{") {
        depth += 1;
        i += 2;
        continue;
      }
      if (source[i] === "}" && source[i + 1] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
        i += 2;
        continue;
      }
      i += 1;
    }
    const body = source.slice(match.index + match[0].length, end);
    for (const part of body.split(/[;\n]+/)) {
      const cleaned = foldSpace(part);
      if (cleaned) out.push(cleaned);
    }
    TEXT_HEADER_RE.lastIndex = Math.min(source.length, end + 2);
  }
  return out;
}

const byOrder = (a, b) => num(a?.[":block/order"] ?? a?.order) - num(b?.[":block/order"] ?? b?.order);

function normalizeChildren(rawChildren) {
  if (!Array.isArray(rawChildren)) return [];
  return [...rawChildren].sort(byOrder).map((c) => ({
    uid: str(c?.[":block/uid"] ?? c?.uid),
    string: str(c?.[":block/string"] ?? c?.string),
    order: num(c?.[":block/order"] ?? c?.order),
    children: normalizeChildren(c?.[":block/children"] ?? c?.children),
  }));
}

// Converts a Roam pull result (from pull_many / async.q using DRAWING_INDEX_PULL) plus optional fallback fields into a
// raw row ready for buildDrawingEntry().
export function extractPulledDrawing(pulled, fallback = {}) {
  const p = pulled && typeof pulled === "object" && !Array.isArray(pulled) ? pulled : null;
  const uid = str(p?.[":block/uid"] ?? fallback.uid ?? fallback.id);
  const editTime = num(p?.[":edit/time"] ?? fallback.editTime);
  const page = p?.[":block/page"];
  const pageObj = Array.isArray(page) ? page[0] : page;
  const pageTitle = foldSpace(pageObj?.[":node/title"] ?? fallback.pageTitle ?? fallback.meta);
  const blockString = str(p?.[":block/string"] ?? fallback.string);
  const children = p ? normalizeChildren(p[":block/children"]) : normalizeChildren(fallback.children);
  const metaBlock = children.find((c) => isMetaString(c.string));
  const named = drawingName(children, metaBlock?.children);
  const regionContainer = children.find((c) => isContainerString(c.string));
  const regions = regionContainer && regionContainer.children.length
    ? regionContainer.children
    : (Array.isArray(fallback.regions) ? fallback.regions : []);
  const refs = [];
  if (Array.isArray(p?.[":block/refs"])) {
    for (const r of p[":block/refs"]) {
      const title = foldSpace(r?.[":node/title"]);
      if (title && !SYSTEM_REFS.has(title.toLowerCase())) refs.push(title);
    }
  }
  if (Array.isArray(fallback.refs)) {
    for (const r of fallback.refs) {
      const title = foldSpace(r);
      if (title && !SYSTEM_REFS.has(title.toLowerCase())) refs.push(title);
    }
  }
  return {
    uid,
    editTime,
    title: named?.value || fallback.title || "",
    label: fallback.label ?? fallback.name ?? "",
    pageTitle,
    string: blockString,
    regions,
    refs,
    links: fallback.links,
    elements: fallback.elements ?? null,
    frames: fallback.frames,
    texts: fallback.texts,
    tags: fallback.tags,
    notes: fallback.notes,
    deep: fallback.deep !== false,
  };
}

function makeFieldItem(text, extra = {}) {
  const folded = foldSpace(text);
  if (!folded) return null;
  const foldedLower = folded.toLowerCase();
  const words = tokenizeText(foldedLower);
  return {
    ...extra,
    text: folded,
    foldedLower,
    words,
    norm: words.join(" "),
  };
}

function buildTier(items) {
  const wordSet = new Set();
  const foldedParts = [];
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    foldedParts.push(it.foldedLower);
    for (let j = 0; j < it.words.length; j += 1) wordSet.add(it.words[j]);
  }
  const words = [...wordSet];
  return {
    items,
    words,
    norm: words.join(" "),
    foldedLower: foldedParts.join("\u0000"),
  };
}

function addPageTokensFromText(text, addRef) {
  if (!text) return;
  for (const tok of findTokens(text)) {
    if (tok.kind === "page" && tok.title) addRef(tok.title);
  }
}

// Builds one pre-tokenised index entry for a drawing.
// Accepts mocked rows or pulled Roam rows: { uid, editTime, title?, name?, label?, pageTitle?, string?, elements?,
// frames?, texts?, regions?, tags?, notes?, links?, refs?, deep? }.
export function buildDrawingEntry(raw) {
  const uid = str(raw?.uid ?? raw?.id);
  const editTime = num(raw?.editTime);
  const pageTitle = foldSpace(raw?.pageTitle ?? raw?.meta);
  const blockString = str(raw?.string);
  const deep = raw?.deep !== false;

  const pageRefsMap = new Map();
  const addRef = (rawPage) => {
    const title = foldSpace(rawPage);
    if (!title) return;
    const key = title.toLowerCase();
    if (SYSTEM_REFS.has(key)) return;
    if (!pageRefsMap.has(key)) pageRefsMap.set(key, title);
  };

  // 1. Titles (Name::, explicit title/label, page title)
  const titleItems = [];
  const seenTitles = new Set();
  for (const candidate of [raw?.title, raw?.name, raw?.label, pageTitle]) {
    const folded = foldSpace(candidate);
    if (!folded) continue;
    const key = folded.toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    const item = makeFieldItem(folded, { kind: "title" });
    if (item) titleItems.push(item);
  }
  const displayTitle = titleItems[0]?.text || pageTitle || "Drawing";

  // 2. Frames
  const frameItems = [];
  const seenFrames = new Set();
  const pushFrame = (name, frameId = null) => {
    const folded = foldSpace(name);
    if (!folded) return;
    const dedupe = `${frameId ?? ""}|${folded.toLowerCase()}`;
    if (seenFrames.has(dedupe)) return;
    seenFrames.add(dedupe);
    const item = makeFieldItem(folded, { kind: "frame", frameId: frameId || null, elementId: frameId || null });
    if (item) {
      frameItems.push(item);
      addPageTokensFromText(folded, addRef);
    }
  };
  const hasElements = Array.isArray(raw?.elements);
  const live = hasElements ? liveElements(raw.elements) : [];
  if (hasElements && live.length) {
    for (const f of orderFrames(live)) {
      pushFrame(f.name, f.id);
    }
  }
  if (Array.isArray(raw?.frames)) {
    for (const f of raw.frames) {
      if (typeof f === "string") pushFrame(f, null);
      else if (f && typeof f === "object") pushFrame(f.name ?? f.text ?? f.label, f.frameId ?? f.id ?? null);
    }
  }

  // 3. Text elements' text (prefer stored drawing text when no scene is loaded; use scene elements when loaded so
  // elementIds are preserved and rawText is used, with stored text fallback).
  const textItems = [];
  const storedTexts = extractStoredDrawingText(blockString);
  const pushText = (text, elementId = null) => {
    const item = makeFieldItem(text, { kind: "text", elementId: elementId || null });
    if (item) {
      textItems.push(item);
      addPageTokensFromText(item.text, addRef);
    }
  };
  if (Array.isArray(raw?.texts) && raw.texts.length) {
    for (const t of raw.texts) {
      if (typeof t === "string") pushText(t, null);
      else if (t && typeof t === "object") pushText(t.text, t.elementId ?? t.id ?? null);
    }
  } else if (hasElements && live.length) {
    let addedFromScene = 0;
    for (const el of live) {
      if (el.type !== "text" || isMarkerTitle(el)) continue;
      const text = rawText(el);
      if (!foldSpace(text)) continue;
      pushText(text, el.containerId || el.id);
      addedFromScene += 1;
    }
    if (addedFromScene === 0 && storedTexts.length) {
      for (const t of storedTexts) pushText(t, null);
    }
  } else if (storedTexts.length) {
    for (const t of storedTexts) pushText(t, null);
  }

  // 4. Region captions and region block text
  const captionItems = [];
  if (Array.isArray(raw?.regions)) {
    for (const r of raw.regions) {
      if (typeof r === "string") {
        const parsed = parseRegion(r);
        const cap = foldSpace(parsed?.caption ?? r.replace(REGION_MACRO_PREFIX, ""));
        if (cap) {
          const item = makeFieldItem(cap, {
            kind: "caption",
            regionUid: null,
            frameId: parsed?.frameId ?? null,
            elementIds: parsed?.ids ?? (parsed?.el ? [parsed.el] : null),
          });
          if (item) {
            captionItems.push(item);
            addPageTokensFromText(cap, addRef);
          }
        }
        continue;
      }
      if (!r || typeof r !== "object") continue;
      const regionUid = str(r.uid ?? r.id) || null;
      const rawStr = str(r.string);
      const parsed = r.region ?? (rawStr ? parseRegion(rawStr) : null);
      const caption = foldSpace(r.caption ?? parsed?.caption);
      const tail = foldSpace(rawStr ? rawStr.replace(REGION_MACRO_PREFIX, "") : "");
      const extraBlockText = foldSpace(r.blockText ?? r.text);
      const childText = Array.isArray(r.children)
        ? foldSpace(r.children.map((c) => str(c?.string ?? c)).join(" "))
        : "";
      const meta = {
        kind: "caption",
        regionUid,
        frameId: parsed?.frameId ?? r.frameId ?? null,
        elementIds: parsed?.ids ?? (parsed?.el ? [parsed.el] : (Array.isArray(r.elementIds) ? r.elementIds : null)),
      };
      const seenCap = new Set();
      for (const candidate of [caption, tail, extraBlockText, childText]) {
        if (!candidate) continue;
        const key = candidate.toLowerCase();
        if (seenCap.has(key)) continue;
        seenCap.add(key);
        const item = makeFieldItem(candidate, meta);
        if (item) {
          captionItems.push(item);
          addPageTokensFromText(candidate, addRef);
        }
      }
    }
  }

  // 5. Hidden tags and notes on shapes
  const tagItems = [];
  const pushTag = (text, kind, elementId = null) => {
    const item = makeFieldItem(text, { kind, elementId: elementId || null });
    if (item) {
      tagItems.push(item);
      if (kind === "tag") {
        const page = pageOfTag(item.text);
        if (page) addRef(page);
      }
      addPageTokensFromText(item.text, addRef);
    }
  };
  if (hasElements && live.length) {
    for (const el of live) {
      const ownerId = el.type === "text" && el.containerId ? el.containerId : el.id;
      for (const t of tagsOf(el)) pushTag(t, "tag", ownerId);
      const note = noteOf(el);
      if (foldSpace(note)) pushTag(note, "note", ownerId);
    }
  }
  if (Array.isArray(raw?.tags)) {
    for (const t of raw.tags) {
      if (typeof t === "string") pushTag(t, "tag", null);
      else if (t && typeof t === "object") pushTag(t.text ?? t.tag, "tag", t.elementId ?? t.id ?? null);
    }
  }
  if (Array.isArray(raw?.notes)) {
    for (const n of raw.notes) {
      if (typeof n === "string") pushTag(n, "note", null);
      else if (n && typeof n === "object") pushTag(n.text ?? n.note, "note", n.elementId ?? n.id ?? null);
    }
  }

  // 6. Pages linked from the carrier (and block refs)
  for (const ref of carrierRefs(blockString)) {
    const m = /^\[\[([\s\S]+)\]\]$/.exec(ref);
    if (m) addRef(m[1]);
  }
  if (blockString) {
    const withoutLead = blockString.replace(DRAWING_MACRO_PREFIX, "");
    addPageTokensFromText(withoutLead, addRef);
  }
  for (const list of [raw?.links, raw?.refs, raw?.carrierPages]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const cleaned = str(item).trim().replace(/^#?\[\[([\s\S]+)\]\]$/, "$1").replace(/^#/, "");
      addRef(cleaned);
    }
  }

  return {
    uid,
    editTime,
    deep,
    title: displayTitle,
    pageTitle,
    tiers: {
      title: buildTier(titleItems),
      frame: buildTier(frameItems),
      text: buildTier(textItems),
      caption: buildTier(captionItems),
      tag: buildTier(tagItems),
    },
    pageRefsMap,
    pageRefsLower: new Set(pageRefsMap.keys()),
  };
}

// Parses a query into { raw, words, phrases, pageFilters, pageFiltersLower, isEmpty }.
// - Quoted phrases `"exact phrase"` match exact case-insensitive substrings.
// - `[[Page]]`, `#[[Page]]` and `#tag` filter to drawings referencing that page.
// - Remaining words are tokenised with shape-search's tokenizeText and ANDed.
export function parseDrawingQuery(raw) {
  const input = str(raw);
  let rest = input;
  const phrases = [];
  const pageFilters = [];
  const seenFilters = new Set();

  const pushFilter = (name) => {
    const cleaned = foldSpace(name);
    if (!cleaned) return;
    const lower = cleaned.toLowerCase();
    if (seenFilters.has(lower)) return;
    seenFilters.add(lower);
    pageFilters.push(cleaned);
  };

  // 1. Quoted exact phrases (closed pairs only; an unclosed trailing quote falls through to words).
  rest = rest.replace(/"([^"]+)"/g, (_m, inner) => {
    const folded = foldSpace(inner).toLowerCase();
    if (folded) phrases.push(folded);
    return " ";
  });

  // 2. [[Page]] and #[[Page]] filters (may contain spaces).
  rest = rest.replace(/#?\[\[([^\[\]]+)\]\]/g, (_m, inner) => {
    pushFilter(inner);
    return " ";
  });

  // 3. #tag filters.
  rest = rest.replace(/(?:^|\s)#([^\s#,[\]]+)/g, (_m, tag) => {
    pushFilter(tag);
    return " ";
  });

  // Strip stray quote characters before word tokenising.
  const words = tokenizeText(rest.replace(/"/g, " "));
  const pageFiltersLower = pageFilters.map((f) => f.toLowerCase());
  const isEmpty = words.length === 0 && phrases.length === 0 && pageFilters.length === 0;
  return { raw: input, words, phrases, pageFilters, pageFiltersLower, isEmpty };
}

function anyStartsWith(words, prefix) {
  for (let i = 0; i < words.length; i += 1) {
    if (words[i].startsWith(prefix)) return true;
  }
  return false;
}

function isWordBoundaryBefore(textLower, index) {
  if (index <= 0) return true;
  const ch = textLower.charCodeAt(index - 1);
  // Not [a-z0-9]
  return !((ch >= 97 && ch <= 122) || (ch >= 48 && ch <= 57));
}

function findMatchRanges(text, terms) {
  const lower = text.toLowerCase();
  const ranges = [];
  for (let i = 0; i < terms.length; i += 1) {
    const term = str(terms[i]).toLowerCase().trim();
    if (!term) continue;
    const isPhrase = term.includes(" ");
    const wordStartHits = [];
    const subHits = [];
    let pos = 0;
    while (pos <= lower.length - term.length) {
      const idx = lower.indexOf(term, pos);
      if (idx < 0) break;
      if (isPhrase || isWordBoundaryBefore(lower, idx)) {
        wordStartHits.push([idx, idx + term.length]);
      } else {
        subHits.push([idx, idx + term.length]);
      }
      pos = idx + term.length;
    }
    const chosen = wordStartHits.length ? wordStartHits : subHits;
    for (let j = 0; j < chosen.length; j += 1) ranges.push(chosen[j]);
  }
  if (!ranges.length) return [];
  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i += 1) {
    const prev = merged[merged.length - 1];
    const cur = ranges[i];
    if (cur[0] <= prev[1]) {
      if (cur[1] > prev[1]) prev[1] = cur[1];
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

// Extracts a one-line snippet around the first match with merged highlight segments [{ text, hit }].
export function extractSnippet(text, terms = [], { maxLen = 80 } = {}) {
  const clean = foldSpace(text);
  if (!clean) return { text: "", segments: [] };
  const list = Array.isArray(terms) ? terms.filter((t) => typeof t === "string" && t.trim()) : [];
  const ranges = findMatchRanges(clean, list);

  let sliceStart = 0;
  let sliceEnd = clean.length;
  const budget = Math.max(16, num(maxLen, 80));

  if (clean.length > budget) {
    if (ranges.length) {
      const first = ranges[0];
      const lead = Math.min(20, Math.floor(budget * 0.25));
      sliceStart = Math.max(0, first[0] - lead);
      if (sliceStart > 0) {
        const space = clean.indexOf(" ", sliceStart);
        if (space > 0 && space < first[0] && first[0] - space <= lead) sliceStart = space + 1;
      }
      sliceEnd = Math.min(clean.length, sliceStart + budget);
      if (sliceEnd < clean.length) {
        const space = clean.lastIndexOf(" ", sliceEnd);
        if (space > first[1] && sliceEnd - space < 16) sliceEnd = space;
      }
    } else {
      sliceEnd = budget;
      const space = clean.lastIndexOf(" ", sliceEnd);
      if (space > budget * 0.6) sliceEnd = space;
    }
  }

  const headEllipsis = sliceStart > 0 ? "…" : "";
  const tailEllipsis = sliceEnd < clean.length ? "…" : "";
  const body = clean.slice(sliceStart, sliceEnd);
  const windowed = `${headEllipsis}${body}${tailEllipsis}`;

  const segments = [];
  if (headEllipsis) segments.push({ text: headEllipsis, hit: false });
  let cursor = sliceStart;
  for (let i = 0; i < ranges.length; i += 1) {
    const [rStart, rEnd] = ranges[i];
    if (rEnd <= sliceStart) continue;
    if (rStart >= sliceEnd) break;
    const a = Math.max(sliceStart, rStart);
    const b = Math.min(sliceEnd, rEnd);
    if (a > cursor) segments.push({ text: clean.slice(cursor, a), hit: false });
    if (b > a) segments.push({ text: clean.slice(a, b), hit: true });
    cursor = b;
  }
  if (cursor < sliceEnd) segments.push({ text: clean.slice(cursor, sliceEnd), hit: false });
  if (tailEllipsis) segments.push({ text: tailEllipsis, hit: false });
  if (!segments.length && windowed) segments.push({ text: windowed, hit: false });

  return { text: windowed, segments };
}

// Scores an indexed drawing entry against a parsed query.
// Lower rank is better; returns null when the drawing does not match.
// Ranks 1..5: word-start / exact phrase in title(1) > frame(2) > text(3) > caption(4) > tag(5).
// Ranks 6..10: mid-word substring fallback in title(6) > frame(7) > text(8) > caption(9) > tag(10).
export function scoreEntry(entry, parsed) {
  if (!entry || !parsed) return null;

  // Page / tag filters: every requested page must be referenced by the drawing.
  for (let i = 0; i < parsed.pageFiltersLower.length; i += 1) {
    if (!entry.pageRefsLower.has(parsed.pageFiltersLower[i])) return null;
  }

  const phrases = parsed.phrases;
  const words = parsed.words;
  if (phrases.length === 0 && words.length === 0) {
    return { rank: MATCH_TIERS.tag, bestRank: MATCH_TIERS.tag };
  }

  let worstRank = 1;
  let bestRank = 99;

  for (let i = 0; i < phrases.length; i += 1) {
    const p = phrases[i];
    let hitTier = 0;
    for (let t = 0; t < TIER_KEYS.length; t += 1) {
      if (entry.tiers[TIER_KEYS[t]].foldedLower.includes(p)) {
        hitTier = t + 1;
        break;
      }
    }
    if (!hitTier) return null;
    if (hitTier > worstRank) worstRank = hitTier;
    if (hitTier < bestRank) bestRank = hitTier;
  }

  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    let hitRank = 0;
    for (let t = 0; t < TIER_KEYS.length; t += 1) {
      if (anyStartsWith(entry.tiers[TIER_KEYS[t]].words, w)) {
        hitRank = t + 1;
        break;
      }
    }
    if (!hitRank) {
      for (let t = 0; t < TIER_KEYS.length; t += 1) {
        const tier = entry.tiers[TIER_KEYS[t]];
        if (tier.norm.includes(w) || tier.foldedLower.includes(w)) {
          hitRank = 5 + t + 1;
          break;
        }
      }
    }
    if (!hitRank) return null;
    if (hitRank > worstRank) worstRank = hitRank;
    if (hitRank < bestRank) bestRank = hitRank;
  }

  return { rank: worstRank, bestRank };
}

function itemHitScore(item, phrases, words) {
  let phraseHits = 0;
  for (let i = 0; i < phrases.length; i += 1) {
    if (item.foldedLower.includes(phrases[i])) phraseHits += 1;
  }
  let wordStartHits = 0;
  let subHits = 0;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (anyStartsWith(item.words, w)) wordStartHits += 1;
    else if (item.norm.includes(w) || item.foldedLower.includes(w)) subHits += 1;
  }
  return {
    total: phraseHits + wordStartHits + subHits,
    strong: phraseHits + wordStartHits,
  };
}

function makeTarget(item, terms) {
  if (!item || item.kind === "title" || item.kind === "link") return null;
  return {
    kind: item.kind,
    frameId: item.frameId ?? null,
    elementId: item.elementId ?? null,
    elementIds: item.elementIds ?? null,
    regionUid: item.regionUid ?? null,
    matchText: item.text,
    terms: [...terms],
  };
}

// Chooses the best item inside a matched drawing for the snippet, "where it matched" label, and click-to-glide target.
export function pickMatchDetail(entry, parsed, { maxLen = 80 } = {}) {
  const { phrases, words, pageFilters, pageFiltersLower } = parsed;
  const totalTerms = phrases.length + words.length;
  const highlightTerms = [...phrases, ...words];

  // Filter-only query (e.g. `#haccp` or `[[Sanitation]]` with no words/phrases).
  if (totalTerms === 0 && pageFilters.length > 0) {
    const firstFilter = pageFiltersLower[0];
    const displayName = entry.pageRefsMap.get(firstFilter) ?? pageFilters[0];
    const filterTerms = [displayName];
    for (const tierKey of ["tag", "caption", "text", "frame"]) {
      for (const item of entry.tiers[tierKey].items) {
        if (item.foldedLower.includes(firstFilter)) {
          const snippet = extractSnippet(item.text, filterTerms, { maxLen });
          return {
            kind: item.kind,
            whereLabel: item.kind,
            text: snippet.text,
            segments: snippet.segments,
            target: makeTarget(item, filterTerms),
          };
        }
      }
    }
    const label = `[[${displayName}]]`;
    const snippet = extractSnippet(label, filterTerms, { maxLen });
    return {
      kind: "link",
      whereLabel: "link",
      text: snippet.text,
      segments: snippet.segments,
      target: null,
    };
  }

  // If a title item matches ALL query terms by itself, show the title match (no specific sub-element target).
  let bestTitle = null;
  for (const item of entry.tiers.title.items) {
    const s = itemHitScore(item, phrases, words);
    if (!s.total) continue;
    if (!bestTitle || s.total > bestTitle.total || (s.total === bestTitle.total && s.strong > bestTitle.strong)) {
      bestTitle = { item, ...s };
    }
  }
  if (bestTitle && bestTitle.total === totalTerms && bestTitle.strong === totalTerms) {
    const snippet = extractSnippet(bestTitle.item.text, highlightTerms, { maxLen });
    return {
      kind: "title",
      whereLabel: "title",
      text: snippet.text,
      segments: snippet.segments,
      target: null,
    };
  }

  // Otherwise check inside-drawing tiers (frame > text > caption > tag) so the user sees what inside matched and can
  // glide straight to it on click.
  let bestInside = null;
  for (let t = 1; t < TIER_KEYS.length; t += 1) {
    const tierItems = entry.tiers[TIER_KEYS[t]].items;
    for (let i = 0; i < tierItems.length; i += 1) {
      const item = tierItems[i];
      const s = itemHitScore(item, phrases, words);
      if (!s.total) continue;
      if (
        !bestInside
        || s.total > bestInside.total
        || (s.total === bestInside.total && s.strong > bestInside.strong)
      ) {
        bestInside = { item, tier: t + 1, ...s };
      }
    }
  }

  const chosen = bestInside && (!bestTitle || bestInside.total >= bestTitle.total || bestTitle.total < totalTerms)
    ? bestInside.item
    : (bestTitle?.item ?? bestInside?.item ?? null);

  if (!chosen) {
    const snippet = extractSnippet(entry.title, highlightTerms, { maxLen });
    return { kind: "title", whereLabel: "title", text: snippet.text, segments: snippet.segments, target: null };
  }

  const snippet = extractSnippet(chosen.text, highlightTerms, { maxLen });
  return {
    kind: chosen.kind,
    whereLabel: chosen.kind,
    text: snippet.text,
    segments: snippet.segments,
    target: makeTarget(chosen, highlightTerms),
  };
}

// Resolves a match target to live scene elements in an opened drawing, ready to compute a bounding box for glide+pulse.
export function resolveMatchElements(elements, target) {
  if (!target || !Array.isArray(elements)) return [];
  const live = liveElements(elements);
  if (!live.length) return [];
  const byId = new Map(live.map((el) => [el.id, el]));

  const ownerOf = (el) => {
    if (!el) return null;
    if (el.type === "text" && el.containerId && byId.has(el.containerId)) return byId.get(el.containerId);
    return el;
  };

  if (target.frameId && byId.has(target.frameId)) {
    return [byId.get(target.frameId)];
  }
  if (target.elementId && byId.has(target.elementId)) {
    const hit = ownerOf(byId.get(target.elementId));
    return hit ? [hit] : [];
  }
  if (Array.isArray(target.elementIds) && target.elementIds.length) {
    const found = target.elementIds.map((id) => ownerOf(byId.get(id))).filter(Boolean);
    if (found.length) return found;
  }

  const needle = foldSpace(target.matchText).toLowerCase();
  const terms = Array.isArray(target.terms) ? target.terms.map((t) => str(t).toLowerCase()).filter(Boolean) : [];

  const pickBest = (candidates) => {
    let best = null;
    for (const c of candidates) {
      const text = foldSpace(c.text).toLowerCase();
      if (!text) continue;
      if (needle && text === needle) return [c.el];
      let score = 0;
      if (needle && text.includes(needle)) score += 100;
      for (const term of terms) {
        if (text.includes(term)) score += 10;
      }
      if (score > 0 && (!best || score > best.score)) best = { el: c.el, score };
    }
    return best ? [best.el] : [];
  };

  if (target.kind === "frame") {
    return pickBest(orderFrames(live).map((f) => ({ el: byId.get(f.id) ?? f, text: f.name })));
  }
  if (target.kind === "text") {
    return pickBest(
      live
        .filter((el) => el.type === "text" && !isMarkerTitle(el))
        .map((el) => ({ el: ownerOf(el), text: rawText(el) })),
    );
  }
  if (target.kind === "tag" || target.kind === "note") {
    const cands = [];
    for (const el of live) {
      const owner = ownerOf(el);
      for (const t of tagsOf(el)) cands.push({ el: owner, text: t });
      const n = noteOf(el);
      if (n) cands.push({ el: owner, text: n });
    }
    return pickBest(cands);
  }
  return [];
}

// In-memory index keyed by drawing uid + :edit/time.
// Supports lightweight seeding (title/page only, deep: false) followed by lazy deep upserts in yielding batches.
export function createDrawingSearchIndex() {
  const cache = new Map();

  function has(uid, editTime) {
    const rec = cache.get(str(uid));
    return !!rec && rec.deep && rec.editTime === num(editTime);
  }

  function get(uid) {
    return cache.get(str(uid)) ?? null;
  }

  function set(entry) {
    if (!entry?.uid) return null;
    cache.set(entry.uid, entry);
    return entry;
  }

  function upsert(raw) {
    const entry = buildDrawingEntry(raw);
    if (!entry.uid) return null;
    cache.set(entry.uid, entry);
    return entry;
  }

  // Seeds lightweight title/page entries for drawings not yet cached, without clobbering already-deep entries with the
  // same editTime. Allows instant title search on keystroke 0 while deep batch indexing runs in the background.
  function seed(rows) {
    let added = 0;
    for (const row of Array.isArray(rows) ? rows : []) {
      const uid = str(row?.uid ?? row?.id);
      if (!uid) continue;
      const editTime = num(row?.editTime);
      const prev = cache.get(uid);
      if (prev && prev.editTime === editTime) continue;
      cache.set(uid, buildDrawingEntry({
        uid,
        editTime,
        label: row?.label ?? row?.name ?? "",
        pageTitle: row?.pageTitle ?? row?.meta ?? "",
        deep: false,
      }));
      added += 1;
    }
    return added;
  }

  // Returns rows that are missing from the cache, only seeded (not deep), or whose editTime changed.
  function stale(rows, { forceUids = null } = {}) {
    const force = forceUids ? new Set(forceUids) : null;
    const out = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const uid = str(row?.uid ?? row?.id);
      if (!uid) continue;
      const editTime = num(row?.editTime);
      const prev = cache.get(uid);
      if (!prev || !prev.deep || prev.editTime !== editTime || (force && force.has(uid))) {
        out.push(row);
      }
    }
    return out;
  }

  function remove(uid) {
    return cache.delete(str(uid));
  }

  function prune(validUids) {
    const keep = validUids instanceof Set ? validUids : new Set(validUids ?? []);
    let removed = 0;
    for (const uid of [...cache.keys()]) {
      if (!keep.has(uid)) {
        cache.delete(uid);
        removed += 1;
      }
    }
    return removed;
  }

  function clear() {
    cache.clear();
  }

  // Searches the index and returns ranked results: [{ uid, editTime, rank, bestRank, match, entry }].
  // When `uids` is provided, only drawings in that set are considered.
  function search(query, { uids = null, maxSnippet = 80 } = {}) {
    const parsed = parseDrawingQuery(query);
    const allowed = uids ? (uids instanceof Set ? uids : new Set(uids)) : null;

    if (parsed.isEmpty) {
      const all = [];
      for (const entry of cache.values()) {
        if (allowed && !allowed.has(entry.uid)) continue;
        all.push({ uid: entry.uid, editTime: entry.editTime, rank: 0, bestRank: 0, match: null, entry });
      }
      all.sort((a, b) => b.editTime - a.editTime || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
      return all;
    }

    const hits = [];
    for (const entry of cache.values()) {
      if (allowed && !allowed.has(entry.uid)) continue;
      const scored = scoreEntry(entry, parsed);
      if (!scored) continue;
      hits.push({ uid: entry.uid, editTime: entry.editTime, rank: scored.rank, bestRank: scored.bestRank, entry });
    }

    hits.sort((a, b) =>
      a.rank - b.rank
      || a.bestRank - b.bestRank
      || b.editTime - a.editTime
      || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));

    for (let i = 0; i < hits.length; i += 1) {
      hits[i].match = pickMatchDetail(hits[i].entry, parsed, { maxLen: maxSnippet });
    }
    return hits;
  }

  return {
    size: () => cache.size,
    has,
    get,
    set,
    upsert,
    seed,
    stale,
    remove,
    prune,
    clear,
    entries: () => [...cache.values()],
    search,
  };
}

// Indexes stale rows in yielding batches of `batchSize` (default 50) so UI typing stays responsive.
export async function indexDrawingsInBatches(index, rows, {
  batchSize = INDEX_BATCH_SIZE,
  fetchBatch,
  yieldFn = () => new Promise((resolve) => setTimeout(resolve, 0)),
  onBatch = null,
  isCancelled = () => false,
  prune = false,
  forceUids = null,
} = {}) {
  const list = Array.isArray(rows) ? rows : [];
  if (prune) index.prune(list.map((r) => str(r?.uid ?? r?.id)).filter(Boolean));
  index.seed(list);
  const todo = index.stale(list, { forceUids });
  const size = Math.max(1, Math.floor(num(batchSize, INDEX_BATCH_SIZE)));
  let indexed = 0;
  let batches = 0;
  for (let i = 0; i < todo.length; i += size) {
    if (isCancelled()) return { indexed, batches, cancelled: true };
    const chunk = todo.slice(i, i + size);
    const fetched = await fetchBatch(chunk);
    if (isCancelled()) return { indexed, batches, cancelled: true };
    for (const raw of Array.isArray(fetched) ? fetched : []) {
      if (index.upsert(raw)) indexed += 1;
    }
    batches += 1;
    try { onBatch?.({ indexed, batches, total: todo.length }); } catch { /* caller error */ }
    if (i + size < todo.length) await yieldFn();
  }
  return { indexed, batches, cancelled: false };
}
