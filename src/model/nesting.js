// Nested drawings, the unplaced tray, block-ref text, and comment threads. Pure. No scene writes.
import { embedLabel, parseEmbedRef } from "./embeds.js";
import { drawingName } from "./drawing-name.js";
import { liveElements } from "./scene.js";
import { RAW_KEY, REFS_KEY, rawText } from "./raw-text.js";
import { NESTED_MARK, blockWords } from "./block-words.js";
import { SHEET_CONTAINER } from "./lift-sheet.js";

export const INBOX_CAP = 24;
export const THREAD_CAP = 20;
export const CRUMB_CAP = 8;

const DRAWING_RE = /^(\{\{\[\[excalidraw\]\]\}\}|\{\{excalidraw\}\})/;
const SKIP_EXACT = new Set(["{{[[mermaid]]}}", "{{[[plexus-cards]]}}", "{{[[plexus-regions]]}}"]);

// VIEWB-55: a drawing shown inside a drawing must never show itself again. `chain` is the uids from the open drawing down
// to the level being drawn (the open drawing first, the current level last). A drawing already in the chain is refused
// by identity, and no drawing may sit more than NEST_MAX_DEPTH levels below the open one, cycle or not.
export const NEST_MAX_DEPTH = 5;
export const ALREADY_SHOWN = "Already shown above";
export const NEST_MAX_NODES = 500;

// May `uid` be drawn one level below the last drawing of `chain`? { ok: true, chain } with the longer chain, or
// { ok: false, reason: "cycle" | "depth" | "invalid", label } where `label` is the words for the small card.
export function nestStep(chain, uid, max = NEST_MAX_DEPTH) {
  const list = Array.isArray(chain) ? chain.filter((u) => typeof u === "string" && u) : [];
  if (typeof uid !== "string" || !uid) return { ok: false, reason: "invalid", label: ALREADY_SHOWN };
  if (list.includes(uid)) return { ok: false, reason: "cycle", label: ALREADY_SHOWN };
  if (list.length > max) return { ok: false, reason: "depth", label: ALREADY_SHOWN };
  return { ok: true, chain: [...list, uid] };
}

// Walks the drawings nested under `rootUid`. childrenOf(uid) returns the uids of the drawings shown inside that drawing.
// Returns { shown, refused, capped }: shown are { uid, depth, chain } (the root excluded), refused are
// { uid, depth, parent, reason, chain } for each level that was cut. A drawing shown twice side by side (a diamond) is
// not a cycle; only the path from the root counts. The walk stops after NEST_MAX_NODES entries.
export function walkNesting(rootUid, childrenOf, { max = NEST_MAX_DEPTH, maxNodes = NEST_MAX_NODES } = {}) {
  const shown = [];
  const refused = [];
  let capped = false;
  const stack = [{ uid: rootUid, chain: [rootUid] }];
  while (stack.length) {
    const { uid: parent, chain } = stack.pop();
    let kids = [];
    try { kids = childrenOf(parent) ?? []; } catch { kids = []; }
    const pending = [];
    for (const kid of kids) {
      if (shown.length + refused.length >= maxNodes) { capped = true; break; }
      const step = nestStep(chain, kid, max);
      const depth = chain.length;
      if (!step.ok) {
        refused.push({ uid: kid, depth, parent, reason: step.reason, chain: [...chain] });
        continue;
      }
      shown.push({ uid: kid, depth, chain: step.chain });
      pending.push({ uid: kid, chain: step.chain });
    }
    for (let i = pending.length - 1; i >= 0; i -= 1) stack.push(pending[i]);
    if (capped) break;
  }
  return { shown, refused, capped };
}

// May the drawing `uid`, embedded in the open drawing `rootUid`, be drawn? { ok: true } or { ok: false, reason, label }.
// It is refused when it is the open drawing itself, when drawing it would lead back to a drawing above it (childrenOf
// says which drawings each one shows), or when it would sit deeper than NEST_MAX_DEPTH.
export function nestGuard(rootUid, uid, childrenOf, { max = NEST_MAX_DEPTH } = {}) {
  const first = nestStep([rootUid], uid, max);
  if (!first.ok) return { ok: false, reason: first.reason, label: first.label };
  if (typeof childrenOf !== "function") return { ok: true };
  const walk = walkNesting(rootUid, (parent) => (parent === rootUid ? [uid] : childrenOf(parent)), { max });
  const cut = walk.refused[0];
  return cut ? { ok: false, reason: cut.reason, label: ALREADY_SHOWN } : { ok: true };
}

export function isDrawingString(value) {
  return DRAWING_RE.test(String(value ?? "").trim());
}

function clip(text, max = 40) {
  return embedLabel(text, max);
}

const DAILY_TITLE_RE = /^(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(st|nd|rd|th), \d{4}$/;

export function isDailyTitle(title) {
  return DAILY_TITLE_RE.test(String(title ?? "").trim());
}

// read(uid) -> { string, parentUid, isPage, title, name } or null. Root first, current last.
// A daily page row carries daily: true, and a drawing with no name carries unnamed: true (neither key is set otherwise).
export function breadcrumbRows(uid, read) {
  const out = [];
  const seen = new Set();
  let cur = uid;
  for (let i = 0; i < CRUMB_CAP && cur && !seen.has(cur); i += 1) {
    seen.add(cur);
    let row = null;
    try { row = read(cur); } catch { row = null; }
    if (!row) break;
    if (row.isPage) {
      out.push({ uid: cur, label: clip(row.title || "Page"), page: true, drawing: false, ...(isDailyTitle(row.title) ? { daily: true } : {}) });
      break;
    }
    if (isDrawingString(row.string)) {
      out.push({ uid: cur, label: clip(row.name || "Drawing"), page: false, drawing: true, ...(row.name ? {} : { unnamed: true }) });
      cur = row.parentUid || null;
      continue;
    }
    out.push({ uid: cur, label: clip(row.string) || "Block", page: false, drawing: false });
    break;
  }
  return out.reverse();
}

export function referencedUids(elements) {
  const found = new Set();
  for (const el of liveElements(elements)) {
    const plexus = el?.customData?.plexus;
    if (plexus && typeof plexus === "object") {
      const embed = parseEmbedRef(plexus.embed);
      if (embed?.uid) found.add(embed.uid);
      for (const key of ["transclude", "comment", "query"]) {
        if (typeof plexus[key] === "string" && plexus[key]) found.add(plexus[key]);
      }
    }
    for (const raw of [el?.link, el?.type === "text" ? rawText(el) : null, el?.originalText, el?.text]) {
      const ref = parseEmbedRef(String(raw ?? "").trim());
      if (ref?.kind === "block") found.add(ref.uid);
    }
  }
  return found;
}

export function skipInbox(string) {
  const text = String(string ?? "").trim();
  if (!text) return false;
  if (text.startsWith("Name::")) return true;
  if (SKIP_EXACT.has(text)) return true;
  if (text.startsWith("{{[[plexus-")) return true;
  if (text === SHEET_CONTAINER) return true;
  return false;
}

export function inboxLabel(child) {
  if (isDrawingString(child?.string)) return clip(child.name || "Drawing", 60);
  return clip(child?.string, 60) || "(empty)";
}

// Children of the drawing that no live element already points at. Capped.
export function inboxList(children, elements) {
  const placed = referencedUids(elements);
  const all = [];
  for (const child of children || []) {
    if (!child?.uid || placed.has(child.uid) || skipInbox(child.string)) continue;
    all.push({ uid: child.uid, label: inboxLabel(child) });
  }
  return { rows: all.slice(0, INBOX_CAP), total: all.length };
}

export function transcludeUid(el) {
  if (!el || el.type !== "text" || el.containerId) return null;
  const stored = el.customData?.plexus?.transclude;
  if (typeof stored === "string" && stored) return stored;
  const ref = parseEmbedRef(rawText(el).trim()) || parseEmbedRef(String(el.originalText ?? "").trim()) || parseEmbedRef(String(el.text ?? "").trim());
  return ref?.kind === "block" ? ref.uid : null;
}

// A new text element, or null when the words and the uid are already current. Does not write the block. The element
// keeps "((uid))" as its words as written (customData.plexusRawText) and shows the block's words, the same shape the
// block-ref pass in src/view/link-brackets.js writes, so both agree on what the element holds.
export function transcludePatch(el, blockString, { brackets = "show", glyphs = false } = {}) {
  const uid = transcludeUid(el);
  if (!uid) return null;
  const text = blockWords(blockString, { brackets, glyphs }) || NESTED_MARK;
  const current = el.text === text && el.originalText === text;
  if (current && el.customData?.[RAW_KEY] === `((${uid}))` && el.customData?.[REFS_KEY]?.[uid] === text) return null;
  return {
    ...el,
    text,
    originalText: text,
    version: (Number(el.version) || 1) + 1,
    customData: {
      ...(el.customData && typeof el.customData === "object" ? el.customData : {}),
      [RAW_KEY]: `((${uid}))`,
      [REFS_KEY]: { [uid]: text },
      plexus: { ...(el.customData?.plexus || {}), transclude: uid },
    },
  };
}

// stringOf(uid) returns the block string, or null when the block is missing.
export function refreshTransclusions(elements, stringOf, opts = {}) {
  let changed = false;
  const next = (elements || []).map((el) => {
    const uid = transcludeUid(el);
    if (!uid) return el;
    let raw = null;
    try { raw = stringOf(uid); } catch { return el; }
    if (typeof raw !== "string") return el;
    const patch = transcludePatch(el, raw, opts);
    if (!patch) return el;
    changed = true;
    return patch;
  });
  return changed ? next : null;
}

export function threadRows(block, cap = THREAD_CAP) {
  const children = Array.isArray(block?.children) ? block.children : [];
  return {
    uid: block?.uid ?? null,
    text: embedLabel(block?.string, 160) || "(empty)",
    replies: children.slice(0, cap).map((child) => ({
      uid: child.uid,
      text: embedLabel(child.string, 160) || "(empty)",
    })),
    total: children.length,
  };
}

export function drawingNameOf(children) {
  return drawingName(children)?.value || "";
}
