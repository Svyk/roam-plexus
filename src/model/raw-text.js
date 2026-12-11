// Link brackets hidden in the scene itself (linkBrackets "hide"), and block refs shown as the block's words. A text
// element that holds [[Page]], #[[Two words]] or ((uid)) keeps its words as written in customData.plexusRawText; its
// `text` and `originalText` hold the display text (Page, #Two words, the referenced block's words), so the canvas, PNG
// and SVG exports and Roam's own thumbnail all read the display text. customData.plexusRefWords keeps, per uid, the
// words the display text was made with. Everything in Plexus that reads links from a text reads rawText(el). Pure: no
// DOM, no editor.
//
// The stored raw text counts only while it still matches what the element shows: when something else rewrote the text
// (an undo, another device, a command that did not know about the field), the element's own text is the raw text again.
import { findTokens, alignWrapped } from "./tokens.js";
import { bump, centerOf } from "./elements.js";
import { placeBound, relayoutText } from "./text-tools.js";

export const RAW_KEY = "plexusRawText";
export const REFS_KEY = "plexusRefWords";

const EMPTY = Object.freeze({ text: "", toRaw: Int32Array.of(0) });

// The display text of `src`, plus toRaw: for every index of the display text (and one past its end) the index in `src`
// it came from. With `hide`, [[Page]] reads Page and #[[Two words]] reads #Two words; the first letter of a hidden
// [[Page]] maps to the opening brackets, so a slice of `src` from a line start keeps them. With `words(uid)` returning
// a string, a block ref ((uid)) reads those words; every letter of them maps to the start of the ref, so the ref goes
// with the line its words end on and a click on any of them lands inside the ref. Aliased links and everything else
// stay as written. `used`, when given, collects the words each shown ref was given.
export function hideLinks(src, { hide = true, words = null, used = null } = {}) {
  const s = String(src ?? "");
  if (!s) return EMPTY;
  const identity = () => {
    const map = new Int32Array(s.length + 1);
    for (let i = 0; i <= s.length; i++) map[i] = i;
    return { text: s, toRaw: map };
  };
  const pages = hide && s.includes("[[");
  const blocks = typeof words === "function" && s.includes("((");
  if (!pages && !blocks) return identity();
  let text = "";
  const map = [];
  let at = 0;
  const copy = (from, to) => {
    for (let i = from; i < to; i++) map.push(i);
    text += s.slice(from, to);
  };
  for (const t of findTokens(s)) {
    if (t.start < at) continue;
    if (t.kind === "block") {
      if (!blocks || s[t.start] !== "(") continue;
      let w = null;
      try { w = words(t.uid); } catch { w = null; }
      if (typeof w !== "string") continue;
      copy(at, t.start);
      for (let i = 0; i < w.length; i++) map.push(t.start);
      text += w;
      if (used) used[t.uid] = w;
      at = t.end;
      continue;
    }
    if (!pages) continue;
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

export const hideText = (src, opts) => hideLinks(src, opts).text;

// What the element shows, unwrapped.
export const shownText = (el) => (typeof el?.originalText === "string" ? el.originalText : typeof el?.text === "string" ? el.text : "");

// words(uid) from a stored plexusRefWords object, or null when there is none.
export function storedWords(snap) {
  if (!snap || typeof snap !== "object") return null;
  return (uid) => (Object.hasOwn(snap, uid) && typeof snap[uid] === "string" ? snap[uid] : null);
}

const matchCache = new WeakMap();

// { raw, hide, words } when the element's stored raw text still makes what it shows, else null.
function matchOf(el) {
  if (!el || typeof el !== "object") return null;
  const shown = shownText(el);
  const raw = el.customData?.[RAW_KEY];
  if (typeof raw !== "string" || raw === shown) return null;
  const snap = el.customData?.[REFS_KEY];
  const hit = matchCache.get(el);
  if (hit && hit.raw === raw && hit.shown === shown && hit.snap === snap) return hit.out;
  const words = storedWords(snap);
  let out = null;
  if (hideText(raw, { hide: true, words }) === shown) out = { raw, hide: true, words };
  else if (words && hideText(raw, { hide: false, words }) === shown) out = { raw, hide: false, words };
  matchCache.set(el, { raw, shown, snap, out });
  return out;
}

// The words of a text element as written, with every [[ ]] and ((uid)) in place. Same as originalText (else text)
// unless the element carries a valid plexusRawText.
export function rawText(el) {
  if (!el || typeof el !== "object") return "";
  return matchOf(el)?.raw ?? shownText(el);
}

// True when the element shows something other than its words as written.
export const isHidden = (el) => rawText(el) !== shownText(el);

// For a hidden element: { raw, map } with map from every index of the wrapped `text` (and one past its end) to the
// index in the raw text. Null when the element is not hidden or its wrapped text does not line up with originalText.
export function wrappedToRaw(el) {
  if (!el || el.type !== "text") return null;
  const m = matchOf(el);
  if (!m) return null;
  const raw = m.raw;
  const shown = shownText(el);
  const text = typeof el.text === "string" ? el.text : shown;
  const wrap = text === shown ? null : alignWrapped(text, shown);
  if (text !== shown && !wrap) return null;
  const { toRaw } = hideLinks(raw, { hide: m.hide, words: m.words });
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
  delete rest[REFS_KEY];
  return Object.keys(rest).length ? rest : undefined;
};

const withKeys = (customData, raw, snap) => {
  const out = { ...(customData && typeof customData === "object" ? customData : {}), [RAW_KEY]: raw };
  if (snap) out[REFS_KEY] = snap;
  else delete out[REFS_KEY];
  return out;
};

function sameSnap(a, b) {
  const ka = a && typeof a === "object" ? Object.keys(a) : [];
  const kb = b && typeof b === "object" ? Object.keys(b) : [];
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (a[k] !== b?.[k]) return false;
  return true;
}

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

// Patch that shows the element for a mode ("hide" | "show"), or null when it already does. Block refs show the words
// `words(uid)` gives (a string; anything else leaves the ref as written); without `words` the words the element was
// last shown with are kept.
export function toDisplay(el, { mode = "hide", measure, container = null, words = null } = {}) {
  if (!el || el.type !== "text") return null;
  const m = matchOf(el);
  const raw = m ? m.raw : shownText(el);
  const shown = shownText(el);
  const lookup = typeof words === "function" ? words : m?.words ?? null;
  const used = {};
  const display = hideText(raw, { hide: mode === "hide", words: lookup, used });
  const snap = Object.keys(used).length ? used : null;
  const carries = !!el.customData && (Object.hasOwn(el.customData, RAW_KEY) || Object.hasOwn(el.customData, REFS_KEY));
  if (display === raw) {
    if (shown === raw) return carries ? { customData: withoutKey(el.customData) } : null;
    return { ...laidOut(el, raw, measure, container), customData: withoutKey(el.customData) };
  }
  if (display === shown) {
    if (el.customData?.[RAW_KEY] === raw && sameSnap(el.customData?.[REFS_KEY], snap)) return null;
    return { customData: withKeys(el.customData, raw, snap) };
  }
  return { ...laidOut(el, display, measure, container), customData: withKeys(el.customData, raw, snap) };
}

// Patch that shows the element with its links hidden, or null when it already does (or has nothing to hide).
export const toHidden = (el, opts = {}) => toDisplay(el, { ...opts, mode: "hide" });

// Patch that puts the words as written back into the element, or null when it carries no raw text.
export function toShown(el, { measure, container = null } = {}) {
  if (!el || el.type !== "text" || !Object.hasOwn(el.customData ?? {}, RAW_KEY)) return null;
  const raw = rawText(el);
  const customData = withoutKey(el.customData);
  if (raw === shownText(el)) return { customData };
  return { ...laidOut(el, raw, measure, container), customData };
}

const carriesRaw = (el) => !!el.customData && (Object.hasOwn(el.customData, RAW_KEY) || Object.hasOwn(el.customData, REFS_KEY));

// One pass over the scene for a mode ("hide" | "show"): Map(id -> next element) for every text element that must change.
// Linear; a scene without bracketed links or block refs costs one scan and returns an empty Map. `skip` is an id left
// alone (the text being edited). measure(text, fontSize, element) -> width. words(uid) -> the words a block ref shows
// (a string), or anything else to leave the ref as written; without it block refs keep the words they were shown with.
export function bracketPatches(elements, mode, { measure, skip = null, words = null } = {}) {
  const out = new Map();
  if (!Array.isArray(elements) || typeof measure !== "function") return out;
  const hide = mode === "hide";
  const blocks = typeof words === "function";
  let byId = null;
  const containerOf = (el) => {
    if (!el.containerId) return null;
    if (!byId) { byId = new Map(); for (const e of elements) if (e && !e.isDeleted) byId.set(e.id, e); }
    const c = byId.get(el.containerId);
    return c && !c.isDeleted ? c : null;
  };
  for (const el of elements) {
    if (!el || el.type !== "text" || el.isDeleted || el.id === skip) continue;
    const t = typeof el.text === "string" ? el.text : "";
    if (!((hide && t.includes("[[")) || (blocks && t.includes("((")) || carriesRaw(el))) continue;
    const container = containerOf(el);
    if (el.containerId && !container) continue;
    const patch = toDisplay(el, { mode, measure, container, words });
    if (patch) out.set(el.id, bump(el, patch));
  }
  return out;
}

// Block refs a scene holds that Roam's own text tail cannot see, because the canvas shows them as words: ((uid)) of
// every live text element that shows block words, and with brackets hidden [[Page]] too. In scene order, deduplicated,
// at most `cap`. These are the refs the drawing block carries in its "Refs in drawing" component (src/model/ref-carrier.js).
export function hiddenRefs(elements, { cap = 200 } = {}) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(elements)) return out;
  for (const el of elements) {
    if (out.length >= cap) break;
    if (!el || el.type !== "text" || el.isDeleted) continue;
    const m = matchOf(el);
    if (!m) continue;
    const shown = shownText(el);
    for (const t of findTokens(m.raw)) {
      const raw = m.raw.slice(t.start, t.end);
      let ref = null;
      if (t.kind === "block" && raw.startsWith("((")) ref = raw;
      else if (t.kind !== "block" && (raw.startsWith("[[") || raw.startsWith("#[[")) && raw.endsWith("]]")) ref = `[[${t.title}]]`;
      if (!ref || seen.has(ref) || shown.includes(ref)) continue;
      seen.add(ref);
      out.push(ref);
      if (out.length >= cap) break;
    }
  }
  return out;
}
