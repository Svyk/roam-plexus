import { liveElements } from "./scene.js";
import { framesIn } from "./frames.js";
import { taskGlyphs } from "./task-glyphs.js";
import { wrapTokenAware } from "./tokens.js";

const EXPORT_MARK = "{{[[plexus-export]]}}";
const REF_RE = /^\(\(([A-Za-z0-9_-]{9})\)\)$/;
const PAGE_RE = /^\[\[([^\]]+)\]\]$/;
const UID_RE = /^[A-Za-z0-9_-]{9}$/;

// Token for the live "today" embed. Only this exact string; "[[today]]" stays an ordinary page ref.
export const TODAY_REF = "plexus:today";
export const QUERY_REF = "plexus:query";

// "((uid))", "[[Title]]", a bare 9-char uid or the today token -> { kind, uid?, title?, ref } or null.
export function parseEmbedRef(text) {
  if (typeof text !== "string") return null;
  const t = text.trim();
  if (t === TODAY_REF) return { kind: "today", ref: TODAY_REF };
  if (t === QUERY_REF) return { kind: "query", ref: QUERY_REF };
  let m = REF_RE.exec(t);
  if (m) return { kind: "block", uid: m[1], ref: `((${m[1]}))` };
  m = PAGE_RE.exec(t);
  if (m && m[1].trim()) return { kind: "page", title: m[1].trim(), ref: `[[${m[1].trim()}]]` };
  if (UID_RE.test(t)) return { kind: "block", uid: t, ref: `((${t}))` };
  return null;
}

// First 80 chars of plain text: strips {}, backticks and [[ ]] brackets.
export const LABEL_MAX = 80;
export function embedLabel(text, max = LABEL_MAX) {
  const plain = String(text ?? "").replace(/[{}`]/g, "").replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim();
  return plain.slice(0, max).trimEnd();
}

// Merge a plexus payload into existing customData without dropping other keys (e.g. Roam's firebaseUrl).
export function mergePlexusData(customData, patch) {
  const base = customData && typeof customData === "object" ? customData : {};
  const plexus = base.plexus && typeof base.plexus === "object" ? base.plexus : {};
  return { ...base, plexus: { ...plexus, ...patch } };
}

const rnd = () => Math.floor(Math.random() * 2 ** 31);
const rid = (prefix) => `${prefix}${Math.random().toString(36).slice(2, 12)}`;

export function baseElement(id, type, x, y, width, height) {
  return {
    id, type, x, y, width, height, angle: 0,
    strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid",
    strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100,
    groupIds: [], frameId: null, roundness: null,
    seed: rnd(), version: 1, versionNonce: rnd(), isDeleted: false,
    boundElements: null, updated: Date.now(), link: null, locked: false, index: null,
  };
}

function wrapLines(text, perLine) {
  if (/\[\[|\(\(|#|\[[^\]]+\]\(/.test(text)) {
    const aware = wrapTokenAware(text, perLine);
    return aware ? aware.split("\n") : [""];
  }
  const lines = [];
  let cur = "";
  for (const word of text.split(" ")) {
    let w = word;
    while (w.length > perLine) {
      if (cur) { lines.push(cur); cur = ""; }
      lines.push(w.slice(0, perLine));
      w = w.slice(perLine);
    }
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= perLine) cur += ` ${w}`;
    else { lines.push(cur); cur = w; }
  }
  if (cur || !lines.length) lines.push(cur);
  return lines;
}

// Wrapped, centred label for an anchor box. x/y/width/height in the result are the bound text element's.
// Shared by creation and refresh so the two cannot drift; long labels are cut to the lines that fit, ending in "...".
export function layoutAnchorLabel({ label = "", x = 0, y = 0, width = 360, height = 200, fontSize = 16, lineHeight = 1.25, wrapAt = 0, maxChars = LABEL_MAX } = {}) {
  const text = embedLabel(label, maxChars);
  const fits = Math.max(4, Math.floor((width - 16) / (fontSize * 0.6)));
  const perLine = Number.isInteger(wrapAt) && wrapAt >= 4 ? Math.min(fits, wrapAt) : fits;
  let lines = wrapLines(text, perLine);
  const maxLines = Math.max(1, Math.floor((height - 8) / (fontSize * lineHeight)));
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    const last = lines[maxLines - 1];
    lines[maxLines - 1] = `${last.length >= perLine ? last.slice(0, Math.max(0, perLine - 1)) : last}\u2026`;
  }
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const tw = Math.min(width - 16, Math.max(10, Math.ceil(longest * fontSize * 0.6)));
  const th = Math.ceil(lines.length * fontSize * lineHeight);
  return { text: lines.join("\n"), originalText: text, x: x + (width - tw) / 2, y: y + (height - th) / 2, width: tw, height: th };
}

export function makeEmbedAnchor({ ref, link = ref, label = "", x = 0, y = 0, width = 360, height = 200, idPrefix = "plexus-embed-", wrapAt = 0, maxChars = LABEL_MAX } = {}) {
  const rectId = rid(idPrefix);
  const textId = rid(idPrefix);
  const fontSize = 16;
  const lineHeight = 1.25;
  const laid = layoutAnchorLabel({ label: embedLabel(label, maxChars) || embedLabel(ref), x, y, width, height, fontSize, lineHeight, wrapAt, maxChars });
  const rect = {
    ...baseElement(rectId, "rectangle", x, y, width, height),
    strokeStyle: "dashed",
    backgroundColor: "transparent",
    link,
    boundElements: [{ id: textId, type: "text" }],
    customData: { plexus: { embed: ref } },
  };
  const t = {
    ...baseElement(textId, "text", laid.x, laid.y, laid.width, laid.height),
    text: laid.text, originalText: laid.originalText, fontSize, fontFamily: 1, textAlign: "center", verticalAlign: "middle",
    containerId: rectId, autoResize: true, lineHeight,
  };
  return [rect, t];
}

export function embedAnchors(elements) {
  return liveElements(elements).filter((el) => el.type === "rectangle" && typeof el.customData?.plexus?.embed === "string");
}

// Settings for the text a block or page gives a card on the canvas: embedWrap ("0" = off), embedLimit (characters of
// page text, "0" = no limit) and embedStripQuote. Bad values fall back to the defaults.
export function embedTextOptions(input = {}) {
  const settings = input && typeof input === "object" ? input : {};
  const whole = (v, d, max) => {
    const n = Number(v);
    return Number.isInteger(n) && n >= 0 && n <= max ? n : d;
  };
  return {
    wrap: whole(settings.embedWrap, 0, 200),
    limit: whole(settings.embedLimit, 200, 10000),
    stripQuote: settings.embedStripQuote === true,
  };
}

// Comment spans removed from embedded text: %%...%% (also across lines), <!-- ... --> and {{comment ...}} / {{[[comment]]...}}.
// An unclosed %% or <!-- is left as written. Space left behind is tidied; the block itself is never changed.
const COMMENT_SPANS = [/%%[\s\S]*?%%/g, /<!--[\s\S]*?-->/g, /\{\{\s*(?:\[\[comment\]\]|comment\b)[^}]*\}\}/gi];
export function stripEmbedComments(text) {
  const src = String(text ?? "");
  if (!/%%|<!--|\{\{/.test(src)) return src;
  let out = src;
  for (const re of COMMENT_SPANS) out = out.replace(re, "");
  if (out === src) return src;
  return out.replace(/(\S)[ \t]{2,}(?=\S)/g, "$1 ").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

// The text a card shows for a block or page: optional leading ">" removed, page text cut at the limit, and the
// wrap column to hand to makeEmbedAnchor / layoutAnchorLabel as wrapAt.
export function formatEmbedText(text, { wrap = 0, limit = 0, stripQuote = false, stripComments = false, isPage = false } = {}) {
  let out = String(text ?? "");
  if (stripComments) out = stripEmbedComments(out);
  if (stripQuote) out = out.split("\n").map((line) => line.replace(/^\s*>+\s?/, "")).join("\n");
  out = out.replace(/\s+$/, "");
  if (isPage && Number.isInteger(limit) && limit > 0 && out.length > limit) out = `${out.slice(0, limit).trimEnd()}\u2026`;
  return { text: out, wrapAt: Number.isInteger(wrap) && wrap >= 4 ? wrap : 0 };
}

const isFrame = (el) => el && !el.isDeleted && (el.type === "frame" || el.type === "magicframe");

// Frames of a drawing for the "Show" list: [{ id, name }] in frame order, unnamed ones as "Frame N".
export function frameChoices(elements) {
  const live = (elements ?? []).filter(isFrame);
  const byId = new Map(live.map((el) => [el.id, el]));
  return framesIn(live).filter((f) => byId.has(f.elementId)).map((f, i) => ({ id: f.elementId, name: f.name.trim() || `Frame ${i + 1}` }));
}

// The region to render for a reference with a "Show" choice. "whole" is every live element, "frame" one frame;
// anything else (or a frame that is gone) returns the saved region. pad is the view padding in scene units.
export function viewRegion({ region, show, frame, vpad, elements } = {}) {
  if (!region || region.kind === "imgrect" || region.kind === "imgpoly") return region;
  const pad = Number.isInteger(vpad) && vpad >= 0 ? vpad : null;
  const live = (elements ?? []).filter((el) => el && !el.isDeleted);
  if (show === "frame") {
    const found = live.find((el) => el.id === frame && isFrame(el));
    if (found) return { ...region, kind: "frame", frameId: found.id, pad: pad ?? 10, supported: true, viewOverride: true };
    return region;
  }
  if (show === "whole") {
    const ids = live.filter((el) => !isFrame(el)).map((el) => el.id);
    const all = ids.length ? ids : live.map((el) => el.id);
    if (!all.length) return region;
    return { ...region, kind: "area", ids: all, pad: pad ?? 10, supported: true, viewOverride: true };
  }
  if (pad != null && (region.kind === "area" || region.kind === "group" || region.kind === "frame")) return { ...region, pad };
  return region;
}

// A short cache suffix for a viewRegion result so each Show choice keeps its own crop.
export function viewKey({ show, frame, vpad } = {}) {
  if (show !== "whole" && show !== "frame" && !(Number.isInteger(vpad) && vpad >= 0)) return "";
  return `|view:${show ?? "region"}:${show === "frame" ? frame : ""}:${Number.isInteger(vpad) ? vpad : ""}`;
}

// Drawings newest edit first: rows are [uid, editTime] pairs (an api.data.q result). At most n, never a duplicate uid.
export function latestDrawings(rows, n = 5) {
  const seen = new Set();
  const list = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const uid = Array.isArray(row) ? row[0] : row?.uid;
    const time = Number(Array.isArray(row) ? row[1] : row?.time);
    if (typeof uid !== "string" || !uid || seen.has(uid)) continue;
    seen.add(uid);
    list.push({ uid, time: Number.isFinite(time) ? time : 0 });
  }
  list.sort((a, b) => b.time - a.time);
  return list.slice(0, Math.max(0, n));
}

// The drawing an exported image block belongs to. chain is [imageBlockString, parentString, parentUid, grandparentString,
// grandparentUid] style data from the caller: parent must be the export mark and the grandparent a drawing block.
export function exportSourceUid({ imageString, parentString, grandparentString, grandparentUid } = {}) {
  if (!/!\[[^\]]*\]\([^)]+\)/.test(String(imageString ?? ""))) return null;
  if (String(parentString ?? "").trim() !== EXPORT_MARK) return null;
  if (!/^\s*\{\{(\[\[excalidraw\]\]|excalidraw)\}\}/.test(String(grandparentString ?? ""))) return null;
  return typeof grandparentUid === "string" && /^[A-Za-z0-9_-]{9}$/.test(grandparentUid) ? grandparentUid : null;
}

// One call for a card's label: embedTextOptions(settings) and formatEmbedText(text, { ...options, isPage }) in one step.
// Pass the result as { label, wrapAt, maxChars } to makeEmbedAnchor or layoutAnchorLabel. A page label may run to the
// "Page embed length" setting (no cap when it is 0); a block label keeps the usual 80 characters.
export function embedCardLabel(text, settings, { isPage = false } = {}) {
  const opts = embedTextOptions(settings);
  const glyphs = settings?.embedTaskGlyphs !== false && settings?.embedTaskGlyphs !== "false";
  const stripComments = settings?.embedStripComments !== false && settings?.embedStripComments !== "false";
  // A region block reads as its caption: the {{[[plexus-region]]: ...}} macro is data, not words.
  const words = String(text ?? "").replace(/^\s*\{\{\[\[plexus-region\]\]:[^}]*\}\}\s*/, "");
  const { text: label, wrapAt } = formatEmbedText(glyphs ? taskGlyphs(words) : words, { ...opts, stripComments, isPage });
  const maxChars = isPage ? (opts.limit > 0 ? Math.max(LABEL_MAX, opts.limit + 1) : 2000) : LABEL_MAX;
  return { label, wrapAt, maxChars };
}
