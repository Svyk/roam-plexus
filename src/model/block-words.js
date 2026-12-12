// The words a block ref shows inside canvas text, the way Roam shows a block ref in a block: the block's string with
// markup reduced to plain words. Bold, italic, highlight and strike markers and backticks are dropped, {{...}}
// components are dropped, [[Page]] follows the linkBrackets setting, an alias or a markdown link reads its label, an
// image reads its alt text, a nested ((ref)) shows that block's words one level deep and "…" below that, and
// `Name:: value` stays as written. Pure apart from the injected pull.
import { findTokens } from "./tokens.js";
import { taskGlyphs } from "./task-glyphs.js";

export const WORDS_MAX = 1000;
export const NESTED_MARK = "…";
export const BLOCK_PATTERN = "[:block/string :edit/time]";

const BLOCK_TOKEN_RE = /\(\([A-Za-z0-9_-]{9}\)\)/;
const MD_LINK_RE = /!?\[([^\]\n]*)\]\((?:https?:\/\/|www\.)[^)\s]*\)/g;
const MARKERS_RE = /\*\*|__|\^\^|~~|`/g;

// The string with every balanced {{...}} component removed. An unclosed {{ stays as written.
export function dropComponents(s) {
  if (!s.includes("{{")) return s;
  let out = "";
  let i = 0;
  while (i < s.length) {
    if (s[i] === "{" && s[i + 1] === "{") {
      let depth = 0;
      let j = i;
      let end = -1;
      while (j < s.length) {
        if (s[j] === "{" && s[j + 1] === "{") { depth++; j += 2; continue; }
        if (s[j] === "}" && s[j + 1] === "}") { depth--; j += 2; if (depth === 0) { end = j; break; } continue; }
        j++;
      }
      if (end > 0) { i = end; continue; }
    }
    out += s[i];
    i++;
  }
  return out;
}

const plain = (s) => s.replace(MD_LINK_RE, "$1").replace(MARKERS_RE, "");

const ALIAS_RE = /^\[([^[\]\n]*)\]\(/;

// lookup(uid) -> the block's string or null. depth 0 is the referenced block's own string.
// glyphs true shows {{[[TODO]]}} / {{[[DONE]]}} as a checkbox glyph instead of dropping it.
export function blockWords(string, { brackets = "show", lookup = null, depth = 0, max = WORDS_MAX, glyphs = false } = {}) {
  const src = dropComponents(glyphs ? taskGlyphs(String(string ?? "")) : String(string ?? ""));
  if (!src) return "";
  const hide = brackets === "hide";
  let out = "";
  let at = 0;
  for (const t of findTokens(src)) {
    if (t.start < at) continue;
    out += plain(src.slice(at, t.start));
    const raw = src.slice(t.start, t.end);
    const alias = ALIAS_RE.exec(raw);
    if (alias) out += plain(alias[1]);
    else if (t.kind === "block") {
      let nested = null;
      if (depth >= 1) nested = NESTED_MARK;
      else {
        let s = null;
        try { s = typeof lookup === "function" ? lookup(t.uid) : null; } catch { s = null; }
        if (typeof s === "string") nested = blockWords(s, { brackets, lookup, depth: depth + 1, max, glyphs });
      }
      out += nested ?? raw;
    } else if (raw.startsWith("#[[")) out += hide ? `#${t.title}` : raw;
    else if (raw.startsWith("[[")) out += hide ? t.title : raw;
    else out += raw;
    at = t.end;
  }
  out += plain(src.slice(at));
  out = out.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").trim();
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}${NESTED_MARK}` : out;
}

// Block strings and their words, cached per (uid, edit time). pull(uid) -> { string, time } or null (missing block).
// Words are cached per mode and checked against the edit times of the nested blocks they read.
export function createWordCache({ pull } = {}) {
  const blocks = new Map();
  const entry = (uid) => {
    if (blocks.has(uid)) return blocks.get(uid);
    let got = null;
    try { got = typeof pull === "function" ? pull(uid) : null; } catch { got = null; }
    const e = got && typeof got.string === "string" ? { string: got.string, time: Number(got.time) || 0, words: new Map() } : null;
    blocks.set(uid, e);
    return e;
  };
  const fresh = (deps) => deps.every(([uid, time]) => (entry(uid)?.time ?? -1) === time);
  // Words of `uid` for a mode, or null when the block is missing.
  const words = (uid, brackets = "show", glyphs = false) => {
    const e = entry(uid);
    if (!e) return null;
    const key = glyphs ? `${brackets}+glyphs` : brackets;
    const hit = e.words.get(key);
    if (hit && fresh(hit.deps)) return hit.text;
    const deps = [];
    const lookup = (inner) => {
      const n = entry(inner);
      deps.push([inner, n?.time ?? -1]);
      return n ? n.string : null;
    };
    const text = BLOCK_TOKEN_RE.test(e.string) ? blockWords(e.string, { brackets, lookup, glyphs }) : blockWords(e.string, { brackets, glyphs });
    e.words.set(key, { text, deps });
    return text;
  };
  return {
    words,
    // Takes what a pull watch saw: a string (and edit time) or null for a deleted block. True when it changed.
    set(uid, after) {
      const prev = blocks.get(uid);
      const string = after && typeof after[":block/string"] === "string" ? after[":block/string"] : null;
      if (string == null) {
        if (prev === null) return false;
        blocks.set(uid, null);
        return true;
      }
      const time = Number(after[":edit/time"]) || 0;
      if (prev && prev.string === string && prev.time === time) return false;
      blocks.set(uid, { string, time, words: new Map() });
      return true;
    },
    forget(uid) { blocks.delete(uid); },
    clear() { blocks.clear(); },
    has: (uid) => blocks.has(uid),
    // Uids the cached words of `uid` read (nested refs), for watching.
    depsOf(uid) {
      const e = blocks.get(uid);
      const out = new Set();
      if (e) for (const w of e.words.values()) for (const [d] of w.deps) out.add(d);
      return [...out];
    },
    size: () => blocks.size,
  };
}

// pull(uid) through roamAlphaAPI: { string, time } or null.
export function apiPull(api) {
  return (uid) => {
    const raw = api?.data?.pull?.(BLOCK_PATTERN, [":block/uid", uid]);
    if (!raw || typeof raw[":block/string"] !== "string") return null;
    return { string: raw[":block/string"], time: Number(raw[":edit/time"]) || 0 };
  };
}
