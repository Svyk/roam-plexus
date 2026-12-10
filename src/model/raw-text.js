// Link brackets hidden in the scene itself (linkBrackets "hide"). A text element that holds [[Page]] or #[[Two words]]
// keeps its words as written in customData.plexusRawText; its `text` and `originalText` hold the display text (Page,
// #Two words), so the canvas, PNG and SVG exports and Roam's own thumbnail all read without brackets. Everything in
// Plexus that reads links from a text reads rawText(el). Pure: no DOM, no editor.
//
// The stored raw text counts only while it still matches what the element shows: when something else rewrote the text
// (an undo, another device, a command that did not know about the field), the element's own text is the raw text again.
import { findTokens, alignWrapped } from "./tokens.js";
import { bump, centerOf } from "./elements.js";
import { placeBound, relayoutText } from "./text-tools.js";

export const RAW_KEY = "plexusRawText";

const EMPTY = Object.freeze({ text: "", toRaw: Int32Array.of(0) });

// The text with the brackets of page references dropped, plus toRaw: for every index of the hidden text (and one past
// its end) the index in `src` it came from. [[Page]] reads Page, #[[Two words]] reads #Two words; aliased links, block
// references and everything else stay as written. The first letter of a hidden [[Page]] maps to the opening brackets,
// so a slice of `src` from a line start keeps them.
export function hideLinks(src) {
  const s = String(src ?? "");
  if (!s) return EMPTY;
  const identity = () => {
    const map = new Int32Array(s.length + 1);
    for (let i = 0; i <= s.length; i++) map[i] = i;
    return { text: s, toRaw: map };
  };
  if (!s.includes("[[")) return identity();
  let text = "";
  const map = [];
  let at = 0;
  const copy = (from, to) => {
    for (let i = from; i < to; i++) map.push(i);
    text += s.slice(from, to);
  };
  for (const t of findTokens(s)) {
    if (t.kind === "block" || t.start < at) continue;
    const raw = s.slice(t.start, t.end);
    const hash = raw.startsWith("#[[");
    if (!(hash || raw.startsWith("[[")) || !raw.endsWith("]]")) continue;
    copy(at, t.start);
    const open = t.start + (hash ? 3 : 2);
    if (hash) { map.push(t.start); text += "#"; }
    for (let i = open; i < t.end - 2; i++) map.push(i === open && !hash ? t.start : i);
    text += s.slice(open, t.end - 2);
    at = t.end;
  }
  if (at === 0) return identity();
  copy(at, s.length);
  map.push(s.length);
  return { text, toRaw: Int32Array.from(map) };
}

export const hideText = (src) => hideLinks(src).text;

// What the element shows, unwrapped.
export const shownText = (el) => (typeof el?.originalText === "string" ? el.originalText : typeof el?.text === "string" ? el.text : "");

const rawCache = new WeakMap();

// The words of a text element as written, with every [[ ]] in place. Same as originalText (else text) unless the
// element carries a valid plexusRawText.
export function rawText(el) {
  if (!el || typeof el !== "object") return "";
  const shown = shownText(el);
  const raw = el.customData?.[RAW_KEY];
  if (typeof raw !== "string" || raw === shown) return shown;
  const hit = rawCache.get(el);
  if (hit && hit.raw === raw && hit.shown === shown) return hit.out;
  const out = hideText(raw) === shown ? raw : shown;
  rawCache.set(el, { raw, shown, out });
  return out;
}

// True when the element shows its text with links hidden.
export const isHidden = (el) => rawText(el) !== shownText(el);

// For a hidden element: { raw, map } with map from every index of the wrapped `text` (and one past its end) to the
// index in the raw text. Null when the element is not hidden or its wrapped text does not line up with originalText.
export function wrappedToRaw(el) {
  if (!el || el.type !== "text") return null;
  const raw = rawText(el);
  const shown = shownText(el);
  if (raw === shown) return null;
  const text = typeof el.text === "string" ? el.text : shown;
  const wrap = text === shown ? null : alignWrapped(text, shown);
  if (text !== shown && !wrap) return null;
  const { toRaw } = hideLinks(raw);
  const map = new Int32Array(text.length + 1);
  for (let i = 0; i <= text.length; i++) map[i] = toRaw[wrap ? wrap[i] : i] ?? raw.length;
  return { raw, map };
}

// The lines of a hidden element as drawn ({ shown, raw } per line of `text`, the raw one with its brackets back), or
// null when the element is not hidden.
export function rawLines(el) {
  const got = wrappedToRaw(el);
  if (!got) return null;
  const text = String(el.text ?? "");
  const out = [];
  let start = 0;
  for (const line of text.split("\n")) {
    const end = start + line.length;
    out.push({ shown: line, raw: got.raw.slice(got.map[start], got.map[end]).replace(/^\n+|\n+$/g, "") });
    start = end + 1;
  }
  return out;
}

const withoutKey = (customData) => {
  const rest = { ...(customData && typeof customData === "object" ? customData : {}) };
  delete rest[RAW_KEY];
  return Object.keys(rest).length ? rest : undefined;
};

const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);

// Text fields and position for `words` laid out the way the text pack does it (relayoutText): bound text wraps to its
// container and is placed in it; free text keeps the edge its alignment points at (its centre when rotated).
function laidOut(el, words, measure, container) {
  const fontSize = fin(el.fontSize, 20) > 0 ? fin(el.fontSize, 20) : 20;
  const meas = (s, f) => measure(s, f, el);
  const laid = relayoutText(el, words, meas, { container: container ?? null, fontSize });
  delete laid.fontSize;
  if (container) return { ...laid, ...placeBound(container, { ...el, ...laid }) };
  const w = fin(laid.width);
  const h = fin(laid.height);
  if (el.angle) {
    const [cx, cy] = centerOf(el);
    return { ...laid, x: cx - w / 2, y: cy - h / 2 };
  }
  const x = el.textAlign === "center" ? fin(el.x) + (fin(el.width) - w) / 2 : el.textAlign === "right" ? fin(el.x) + fin(el.width) - w : fin(el.x);
  return { ...laid, x, y: fin(el.y) };
}

// Patch that shows the element with its links hidden, or null when it already does (or has nothing to hide).
export function toHidden(el, { measure, container = null } = {}) {
  if (!el || el.type !== "text") return null;
  const raw = rawText(el);
  const shown = shownText(el);
  const hidden = hideText(raw);
  if (hidden === raw) return Object.hasOwn(el.customData ?? {}, RAW_KEY) ? { customData: withoutKey(el.customData) } : null;
  if (hidden === shown && el.customData?.[RAW_KEY] === raw) return null;
  return { ...laidOut(el, hidden, measure, container), customData: { ...(el.customData ?? {}), [RAW_KEY]: raw } };
}

// Patch that puts the words as written back into the element, or null when it carries no raw text.
export function toShown(el, { measure, container = null } = {}) {
  if (!el || el.type !== "text" || !Object.hasOwn(el.customData ?? {}, RAW_KEY)) return null;
  const raw = rawText(el);
  const customData = withoutKey(el.customData);
  if (raw === shownText(el)) return { customData };
  return { ...laidOut(el, raw, measure, container), customData };
}

const textMayHide = (el) => typeof el.text === "string" && el.text.includes("[[");
const carriesRaw = (el) => !!el.customData && Object.hasOwn(el.customData, RAW_KEY);

// One pass over the scene for a mode ("hide" | "show"): Map(id -> next element) for every text element that must change.
// Linear; a scene without bracketed links costs one scan and returns an empty Map. `skip` is an id left alone (the text
// being edited). measure(text, fontSize, element) -> width.
export function bracketPatches(elements, mode, { measure, skip = null } = {}) {
  const out = new Map();
  if (!Array.isArray(elements) || typeof measure !== "function") return out;
  const hide = mode === "hide";
  let byId = null;
  const containerOf = (el) => {
    if (!el.containerId) return null;
    if (!byId) { byId = new Map(); for (const e of elements) if (e && !e.isDeleted) byId.set(e.id, e); }
    const c = byId.get(el.containerId);
    return c && !c.isDeleted ? c : null;
  };
  for (const el of elements) {
    if (!el || el.type !== "text" || el.isDeleted || el.id === skip) continue;
    if (hide ? !(textMayHide(el) || carriesRaw(el)) : !carriesRaw(el)) continue;
    const container = containerOf(el);
    if (el.containerId && !container) continue;
    const patch = hide ? toHidden(el, { measure, container }) : toShown(el, { measure, container });
    if (patch) out.set(el.id, bump(el, patch));
  }
  return out;
}
