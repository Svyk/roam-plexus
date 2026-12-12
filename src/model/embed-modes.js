// Display modes of a page or block embed drawn on the canvas: one line, a short snippet, or the full card.
// The mode and depth live in the anchor's customData.plexus (embedMode, embedDepth); nothing is written to Roam.
import { embedLabel, mergePlexusData, parseEmbedRef } from "./embeds.js";

export const EMBED_MODES = ["title", "snippet", "full"];
export const DEPTH_MIN = 1;
export const DEPTH_MAX = 4;
export const SNIPPET_LINES = 3;
export const FIT_MIN_HEIGHT = 32;
export const FIT_MAX_HEIGHT = 4000;
const LINE_MAX = 160;

// "title" | "snippet" | "full". A missing or unknown value is "full", so embeds made before this stay as they were.
export function embedModeOf(el) {
  const mode = el?.customData?.plexus?.embedMode;
  return EMBED_MODES.includes(mode) ? mode : "full";
}

// Levels of child blocks a card shows: a block shows two, a page one, unless embedDepth (1 to 4) says otherwise.
export function defaultDepth(kind) {
  return kind === "page" ? 1 : 2;
}

// The stored embedDepth as a whole number from 1 to 4, or null when none is stored.
export function embedDepthOf(el) {
  const depth = el?.customData?.plexus?.embedDepth;
  return Number.isInteger(depth) && depth >= DEPTH_MIN && depth <= DEPTH_MAX ? depth : null;
}

// Roam inline markup (**bold**, __italic__, ^^highlight^^, ~~strike~~) shows as plain text in a one-line card.
const unmark = (text) => String(text ?? "").replace(/\*\*|__|\^\^|~~/g, "");
const plain = (text, max = LINE_MAX) => embedLabel(unmark(text), max);

function textLines(text) {
  return String(text ?? "").split(/\r?\n/).map((line) => plain(line)).filter(Boolean);
}

// The one line "title" mode shows: the page title, or the first line of the block (its page title when it has no text).
export function titleLine(content) {
  if (!content) return "";
  if (content.kind === "page") return plain(content.title);
  return textLines(content.string)[0] ?? plain(content.pageTitle);
}

// The lines "snippet" mode shows under the header: the first lines of a block's text, or the first blocks of a page.
export function snippetLines(content, max = SNIPPET_LINES) {
  if (!content) return [];
  const firsts = (content.children ?? []).flatMap((child) => textLines(child?.string).slice(0, 1));
  // A block's snippet is its own text, then its first child blocks; a page's is its first blocks.
  const lines = content.kind === "page" ? firsts : [...textLines(content.string), ...firsts];
  return lines.slice(0, Math.max(0, max));
}

// "Page not made yet" for a page reference, "Block not found" for anything else.
export function missingLabel(ref) {
  return parseEmbedRef(ref)?.kind === "page" ? "Page not made yet" : "Block not found";
}

// True for a pulled embed that is gone: the pull returned nothing for a page or block reference.
export function isMissing(ref, content) {
  const kind = parseEmbedRef(ref)?.kind;
  return !content && (kind === "page" || kind === "block");
}

const isCard = (el) => !!el && !el.isDeleted && el.type === "rectangle" && typeof el.customData?.plexus?.embed === "string";

// The page and block embeds among some elements.
export const embedCards = (elements) => (Array.isArray(elements) ? elements.filter(isCard) : []);

// Elements to write so every embed card in the list shows `mode`; a card that already shows it is left out.
export function modePatches(elements, mode) {
  if (!EMBED_MODES.includes(mode)) return new Map();
  const out = new Map();
  for (const el of embedCards(elements)) {
    if (el.locked || embedModeOf(el) === mode) continue;
    out.set(el.id, { customData: mergePlexusData(el.customData, { embedMode: mode }) });
  }
  return out;
}

// The patch that sets a card's height to what its content needs, or null when the height is unknown or already right.
export function fitHeightPatch(el, measured) {
  const value = Number(measured);
  if (!el || !Number.isFinite(value) || value <= 0) return null;
  const height = Math.min(FIT_MAX_HEIGHT, Math.max(FIT_MIN_HEIGHT, Math.ceil(value)));
  return Math.abs(height - el.height) < 1 ? null : { height };
}

// What the header arrow opens: { kind: "page", title } or { kind: "block", uid }, or null for a query or an unreadable ref.
export function openTarget(ref, todayTitle = null) {
  const parsed = parseEmbedRef(ref);
  if (parsed?.kind === "page") return { kind: "page", title: parsed.title };
  if (parsed?.kind === "block") return { kind: "block", uid: parsed.uid };
  if (parsed?.kind === "today" && todayTitle) return { kind: "page", title: todayTitle };
  return null;
}

// The scene with one embed card pointed at another page or block, or null when the card or the reference is not usable.
export function relinkElements(elements, anchorId, ref) {
  const parsed = parseEmbedRef(typeof ref === "object" && ref ? ref.ref : ref);
  if (!parsed || (parsed.kind !== "page" && parsed.kind !== "block")) return null;
  const card = embedCards(elements).find((el) => el.id === anchorId);
  if (!card || card.locked) return null;
  return elements.map((el) => (el.id === anchorId ? { ...el, customData: mergePlexusData(el.customData, { embed: parsed.ref }), link: parsed.ref, version: (el.version || 0) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } : el));
}
