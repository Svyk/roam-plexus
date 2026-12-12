// Pure model logic for shapes bound to live Roam blocks: binding metadata, markup-to-label conversion, outline
// attribute reading (plain, page ref, Better Tasks, TODO/DONE), value-to-colour map, two-way write-back planning,
// echo fencing, idempotent scene sync, bulk markdown formatting, and link dot placement. No DOM, no Roam calls.
import { blockWords } from "./block-words.js";
import { stripTaskGlyph } from "./task-glyphs.js";
import { META_STRING, isMetaString, safeText } from "./drawing-options.js";
import { boundTextOf, bump, containerOf, newElement } from "./elements.js";
import { taskParts } from "./mindmap.js";
import { findTokens } from "./tokens.js";
import { parseAttr } from "./page-card.js";
import { RAW_KEY, REFS_KEY, rawText, shownText } from "./raw-text.js";
import { elementBounds } from "./scene.js";
import { placeBound, relayoutText } from "./text-tools.js";

export const BIND_KEY = "plexusBind";
export const DEFAULT_ATTR = "Status";
export const STATUS_COLOURS_OPTION = "Status colours";
export const BIND_WATCH_PATTERN = "[:block/uid :block/string :edit/time {:block/children [:block/uid :block/string :block/order]}]";
export const BIND_WATCH_CAP = 200;
export const BIND_DOT_SIZE = 14;
export const BIND_DOT_GAP = 2;
export const BIND_DOT_CAP = 400;
export const BIND_MANY_CAP = 100;
export const ECHO_TTL_MS = 5000;

const UID_RE = /^[A-Za-z0-9_-]{9}$/;
const HEX6_RE = /^#?([0-9a-f]{6})$/i;
const HEX_PAIR_RE = /^#?([0-9a-f]{6})\s*\/\s*#?([0-9a-f]{6})$/i;
const PAGE_REF_RE = /^#?\[\[([^[\]\n]+)\]\]$/;
const ALIAS_PAGE_RE = /^\[[^[\]\n]*\]\(\[\[([^[\]\n]+)\]\]\)$/;
const TAG_RE = /^#([^\s#[\]()]+)$/;
const ATTR_FORBIDDEN_RE = /[[\]{}#`::\r\n]/;

export const BIND_TONES = Object.freeze({
  green: Object.freeze({ fill: "#b2f2bb", stroke: "#2f9e44", name: "green" }),
  yellow: Object.freeze({ fill: "#fff3bf", stroke: "#f08c00", name: "yellow" }),
  red: Object.freeze({ fill: "#ffc9c9", stroke: "#e03131", name: "red" }),
  grey: Object.freeze({ fill: "#e9ecef", stroke: "#868e96", name: "grey" }),
  gray: Object.freeze({ fill: "#e9ecef", stroke: "#868e96", name: "grey" }),
  blue: Object.freeze({ fill: "#a5d8ff", stroke: "#1971c2", name: "blue" }),
  purple: Object.freeze({ fill: "#d0bfff", stroke: "#6741d9", name: "purple" }),
  orange: Object.freeze({ fill: "#ffd8a8", stroke: "#e8590c", name: "orange" }),
  teal: Object.freeze({ fill: "#c3fae8", stroke: "#099268", name: "teal" }),
  pink: Object.freeze({ fill: "#fcc2d7", stroke: "#c2255c", name: "pink" }),
});

export const DEFAULT_COLOUR_ENTRIES = Object.freeze([
  Object.freeze(["Done", "green"]),
  Object.freeze(["Complete", "green"]),
  Object.freeze(["Yes", "green"]),
  Object.freeze(["In progress", "yellow"]),
  Object.freeze(["Doing", "yellow"]),
  Object.freeze(["Blocked", "red"]),
  Object.freeze(["No", "red"]),
  Object.freeze(["Todo", "grey"]),
  Object.freeze(["Not started", "grey"]),
]);

export const isValidUid = (uid) => typeof uid === "string" && UID_RE.test(uid);

export function cleanAttrName(name) {
  if (name == null) return null;
  const s = String(name).trim();
  if (!s || s.length > 60 || ATTR_FORBIDDEN_RE.test(s) || s.includes("::")) return null;
  return s;
}

export const isBindable = (el) =>
  !!el && !el.isDeleted && !el.locked && (el.type === "rectangle" || el.type === "ellipse" || el.type === "diamond");

export function readBind(el) {
  if (!el || el.isDeleted) return null;
  const raw = el.customData?.[BIND_KEY];
  if (!raw || typeof raw !== "object" || !isValidUid(raw.uid)) return null;
  return {
    uid: raw.uid,
    label: raw.label === "none" ? "none" : "text",
    colour: raw.colour === null ? null : cleanAttrName(raw.colour),
  };
}

export const isBound = (el) => !!readBind(el);

// Resolves a selection to its target shapes (a selected bound text resolves to its container). Deduplicated.
export function bindTargets(elements, selection, { requireBound = false } = {}) {
  const list = Array.isArray(elements) ? elements : [];
  const targets = [];
  const seen = new Set();
  let locked = 0;
  for (const el of Array.isArray(selection) ? selection : []) {
    if (!el || el.isDeleted) continue;
    const shape = el.type === "text" && el.containerId ? containerOf(list, el) : el;
    if (!shape || shape.isDeleted || seen.has(shape.id)) continue;
    if (shape.type !== "rectangle" && shape.type !== "ellipse" && shape.type !== "diamond") continue;
    if (requireBound && !isBound(shape)) continue;
    seen.add(shape.id);
    if (shape.locked) { locked += 1; continue; }
    targets.push(shape);
  }
  return { targets, locked };
}

export function withBind(el, { uid, label = "text", colour = DEFAULT_ATTR } = {}) {
  if (!el || !isValidUid(uid)) return null;
  const nextBind = {
    uid,
    label: label === "none" ? "none" : "text",
    colour: colour === null ? null : cleanAttrName(colour),
  };
  const customData = { ...(el.customData && typeof el.customData === "object" ? el.customData : {}), [BIND_KEY]: nextBind };
  return bump(el, { customData });
}

export function withoutBind(el) {
  if (!el || !Object.hasOwn(el.customData ?? {}, BIND_KEY)) return null;
  const rest = { ...el.customData };
  delete rest[BIND_KEY];
  return bump(el, { customData: Object.keys(rest).length ? rest : undefined });
}

export function boundShapes(elements) {
  return (Array.isArray(elements) ? elements : []).filter((el) => isBound(el));
}

// Distinct bound block uids in scene order, at most `cap`.
export function boundUids(elements, { cap = BIND_WATCH_CAP } = {}) {
  const out = new Set();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (out.size >= cap) break;
    const bind = readBind(el);
    if (bind) out.add(bind.uid);
  }
  return [...out];
}

// The current text inside a bindable shape (from its bound text element, raw).
export function shapeText(elements, shape) {
  if (!shape) return "";
  const t = boundTextOf(elements, shape);
  return t ? rawText(t).trim() : "";
}

// ---- markup to label ----

// Turns a block's string into plain words for a bound shape's label, reusing blockWords. Attribute children are never
// part of the block string and so are never shown.
export function bindLabel(string, { lookup = null, brackets = "hide" } = {}) {
  return blockWords(string, { brackets, lookup });
}

// ---- colour map ----

const normKey = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();

// Resolves a tone name ("green", "yellow", "red", "grey", ...) or hex spec ("b2f2bb/2f9e44", "#b2f2bb") to { fill, stroke, name }.
export function resolveTone(spec) {
  const s = String(spec ?? "").trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (low === "none" || low === "unchanged" || low === "clear") return null;
  if (Object.hasOwn(BIND_TONES, low)) return BIND_TONES[low];
  const pair = HEX_PAIR_RE.exec(s);
  if (pair) {
    const fill = `#${pair[1].toLowerCase()}`;
    const stroke = `#${pair[2].toLowerCase()}`;
    return { fill, stroke, name: `${pair[1].toLowerCase()}/${pair[2].toLowerCase()}` };
  }
  const one = HEX6_RE.exec(s);
  if (one) {
    const hex = one[1].toLowerCase();
    return { fill: `#${hex}`, stroke: "#1e1e1e", name: hex };
  }
  return null;
}

// Parses a drawing option colour map string, e.g. "Done=green, Waiting=purple, Blocked=red".
export function parseColourMap(raw) {
  const out = [];
  if (typeof raw !== "string" || !raw.trim()) return out;
  for (const part of raw.split(/[,;\n]/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    const sep = eq > 0 ? eq : trimmed.indexOf(":");
    if (sep <= 0 || trimmed.slice(sep, sep + 2) === "::") continue;
    const label = trimmed.slice(0, sep).trim().replace(/\s+/g, " ");
    const rhs = trimmed.slice(sep + 1).trim();
    if (!label || !rhs) continue;
    const lowRhs = rhs.toLowerCase();
    const removed = lowRhs === "none" || lowRhs === "unchanged" || lowRhs === "clear";
    const tone = removed ? null : resolveTone(rhs);
    if (!removed && !tone) continue;
    out.push({ label, key: normKey(label), tone, removed });
  }
  return out;
}

// Formats map entries for storage in Roam's `Status colours::` drawing option (no `#` so Roam never creates tag pages).
export function formatColourMap(entries) {
  const parts = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e?.label || !e?.tone?.name) continue;
    parts.push(`${e.label}=${String(e.tone.name).replace(/#/g, "")}`);
  }
  return parts.join(", ");
}

// Merges optional drawing overrides onto the default status colour map.
export function effectiveColourMap(rawOption = null) {
  const list = DEFAULT_COLOUR_ENTRIES.map(([label, toneName]) => ({
    label,
    key: normKey(label),
    tone: BIND_TONES[toneName],
  }));
  for (const item of parseColourMap(rawOption)) {
    const idx = list.findIndex((e) => e.key === item.key);
    if (item.removed) {
      if (idx >= 0) list.splice(idx, 1);
      continue;
    }
    if (idx >= 0) list[idx] = { label: item.label, key: item.key, tone: item.tone };
    else list.push({ label: item.label, key: item.key, tone: item.tone });
  }
  const byKey = new Map(list.map((e) => [e.key, e]));
  return {
    entries: list,
    byKey,
    lookup(value) {
      const k = normKey(value);
      return k ? (byKey.get(k)?.tone ?? null) : null;
    },
  };
}

export function colourForValue(value, colourMap = effectiveColourMap()) {
  if (value == null) return null;
  if (typeof colourMap?.lookup === "function") return colourMap.lookup(value);
  return effectiveColourMap(typeof colourMap === "string" ? colourMap : null).lookup(value);
}

export function statusMenuItems(colourMap, currentValue = null) {
  const map = typeof colourMap?.lookup === "function" ? colourMap : effectiveColourMap(typeof colourMap === "string" ? colourMap : null);
  const curKey = normKey(currentValue);
  return map.entries.map((entry) => ({
    id: entry.label,
    label: curKey && entry.key === curKey ? `${entry.label} (current)` : entry.label,
    detail: entry.tone.name,
  }));
}

// Reads the drawing's `Status colours::` option under the drawing block or its `roam/meta::` child.
const STATUS_OPT_RE = /^\s*status\s+colours\s*::\s*([\s\S]*?)\s*$/i;

export function readStatusColoursOption(pullBlock, drawingUid, { nested = false } = {}) {
  const block = pullBlock?.(drawingUid);
  const flag = (list) => (nested && Array.isArray(list)
    ? list.map((c) => (STATUS_OPT_RE.test(String(c?.string ?? "")) && c.hasChildren === undefined
      ? { ...c, hasChildren: (pullBlock?.(c.uid)?.children?.length ?? 0) > 0 }
      : c))
    : list);
  const children = flag(block?.children ?? []);
  const meta = children.find((c) => isMetaString(c.string)) ?? null;
  const metaChildren = meta ? flag(pullBlock?.(meta.uid)?.children ?? []) : null;
  const found = [];
  let value = null;
  let uid = null;
  const walk = (list) => {
    for (const child of Array.isArray(list) ? list : []) {
      const m = STATUS_OPT_RE.exec(String(child?.string ?? ""));
      if (!m) continue;
      const hasChildren = !!child.hasChildren || (Array.isArray(child.children) && child.children.length > 0);
      found.push({ uid: child.uid, string: String(child.string ?? ""), hasChildren });
      if (value == null && safeText(m[1])) {
        value = m[1].trim();
        uid = child.uid;
      }
    }
  };
  walk(children);
  walk(metaChildren);
  return { value, uid, found, children, metaChildren, metaUid: meta?.uid ?? null };
}

// Plans updating or clearing `Status colours::` inside the drawing's `roam/meta::` options container.
export function planStatusColoursOption(state, rawValue) {
  const found = state?.found ?? [];
  const clear = rawValue == null || !String(rawValue).trim();
  if (clear) {
    if (!found.length) return { action: "none" };
    if (found.some((f) => f.hasChildren)) {
      return { action: "refuse", reason: `${STATUS_COLOURS_OPTION} has blocks nested under it. Move them out first.`, nested: true };
    }
    const uids = found.map((f) => f.uid);
    const meta = state?.metaUid && Array.isArray(state?.metaChildren) ? state.metaChildren : null;
    const emptied = !!meta && meta.length > 0 && meta.every((c) => uids.includes(c.uid));
    return { action: "delete", uids, ...(emptied ? { deleteMeta: state.metaUid } : {}) };
  }
  const text = String(rawValue).trim();
  if (!safeText(text)) return { action: "refuse", reason: `Not a valid value for ${STATUS_COLOURS_OPTION}` };
  const string = `${STATUS_COLOURS_OPTION}:: ${text}`;
  if (found.length) {
    if (state.value === text && state.uid === found[0].uid) return { action: "none" };
    return { action: "update", uid: found[0].uid, string };
  }
  if (state?.metaUid) return { action: "create", parentUid: state.metaUid, string };
  return { action: "create-meta", string: META_STRING, child: string };
}

// ---- reading status/attribute from outline ----

// Unwraps plain text, [[Page]], #[[Page]], #Tag, [alias]([[Page]]), or {{[[TODO]]}}/{{[[DONE]]}} from an attribute tail.
export function extractAttrValue(tail) {
  const s = String(tail ?? "").trim();
  if (!s) return null;
  const task = taskParts(s);
  if (task.state && !task.rest.trim()) return task.state === "DONE" ? "Done" : "Todo";
  const alias = ALIAS_PAGE_RE.exec(s);
  if (alias) return alias[1].trim() || null;
  const page = PAGE_REF_RE.exec(s);
  if (page) return page[1].trim() || null;
  const tag = TAG_RE.exec(s);
  if (tag) return tag[1].trim() || null;
  return s;
}

const isPageRefTail = (tail) => PAGE_REF_RE.test(String(tail ?? "").trim());

// Reads an attribute from a block's children outline (never :harc).
// Priority: plain `<attr>::` child -> `BT_attr<attr>::` child -> (for Status) {{[[TODO]]}}/{{[[DONE]]}} in block string
// or `BT_attrCompleted::`. Returns { value, source, childUid, rawName, isPageRef } or null.
export function readOutlineAttribute(block, attrName = DEFAULT_ATTR) {
  if (!block || typeof block !== "object") return null;
  const target = cleanAttrName(attrName);
  if (!target) return null;
  const wantLow = target.toLowerCase();
  const btWant = `bt_attr${wantLow.replace(/\s+/g, "")}`;
  const isStatus = wantLow === "status";
  const children = Array.isArray(block.children) ? [...block.children].sort((a, b) => (a?.order ?? 0) - (b?.order ?? 0)) : [];

  let btHit = null;
  let completedHit = null;
  for (const child of children) {
    const parsed = parseAttr(child?.string);
    if (!parsed) continue;
    const nameLow = parsed.name.toLowerCase();
    const val = extractAttrValue(parsed.value);
    if (!val) continue;
    if (nameLow === wantLow) {
      return { value: val, source: "attr", childUid: child.uid ?? null, rawName: parsed.name, isPageRef: isPageRefTail(parsed.value) };
    }
    if (!btHit && nameLow === btWant) {
      btHit = { value: val, source: "bt", childUid: child.uid ?? null, rawName: parsed.name, isPageRef: isPageRefTail(parsed.value) };
    }
    if (isStatus && !completedHit && nameLow === "bt_attrcompleted") {
      completedHit = { value: "Done", source: "bt", childUid: child.uid ?? null, rawName: parsed.name, isPageRef: isPageRefTail(parsed.value) };
    }
  }
  if (btHit) return btHit;
  if (isStatus) {
    const tp = taskParts(String(block.string ?? ""));
    if (tp.state === "DONE") return { value: "Done", source: "task", childUid: null, rawName: null, isPageRef: false };
    if (tp.state === "TODO") return { value: "Todo", source: "task", childUid: null, rawName: null, isPageRef: false };
    if (completedHit) return completedHit;
  }
  return null;
}

// ---- two-way write-back plans ----

// Markup the label drops and a canvas edit cannot rebuild: components, bold/italic/highlight/strike markers, code,
// markdown links and images. A block holding any of these is not rewritten from the canvas.
const LOSSY_RE = /\{\{|\*\*|__|\^\^|~~|`|!?\[[^\]\n]*\]\((?:https?:\/\/|www\.)/;

const isWordChar = (ch) => !!ch && /[\p{L}\p{N}_]/u.test(ch);

// Puts refs back into edited canvas words: each page, tag, alias or block ref of the old body is matched, in order,
// by the words it showed on the canvas and swapped back to its raw form. Refs whose words were deleted drop out.
function restoreRefs(body, text, lookup) {
  let out = "";
  let rest = text;
  for (const t of findTokens(body)) {
    const raw = body.slice(t.start, t.end);
    const shown = blockWords(raw, { brackets: "hide", lookup });
    if (!shown || shown === raw) continue;
    let from = 0;
    let at = -1;
    while ((at = rest.indexOf(shown, from)) >= 0) {
      if (!isWordChar(rest[at - 1]) && !isWordChar(rest[at + shown.length])) break;
      from = at + 1;
    }
    if (at < 0) continue;
    out += rest.slice(0, at) + raw;
    rest = rest.slice(at + shown.length);
  }
  return out + rest;
}

// Plans writing edited canvas text back to the bound block, keeping any {{[[TODO]]}}/{{[[DONE]]}} prefix, the refs
// the edit kept, and the attribute children (never touched). Returns { changed, string, refused? }: refused when the
// block holds markup the shape cannot show, so a write would lose it.
export function planWriteBack(currentBlockString, newCanvasText, { lookup = null } = {}) {
  const cur = String(currentBlockString ?? "");
  const tp = taskParts(cur);
  const typed = String(newCanvasText ?? "").replace(/\r\n/g, "\n").trim();
  const clean = tp.state ? stripTaskGlyph(typed) : typed;
  if (clean === bindLabel(cur, { lookup })) return { changed: false, string: cur };
  const body = tp.rest;
  if (LOSSY_RE.test(body)) return { changed: false, string: cur, refused: true };
  const words = restoreRefs(body, clean, lookup);
  let next;
  if (tp.state) {
    if (taskParts(words).state) next = words;
    else next = words ? `{{[[${tp.state}]]}} ${words}` : `{{[[${tp.state}]]}}`;
  } else {
    next = words;
  }
  return { changed: next !== cur, string: next };
}

// Plans updating or creating `<attrName>:: <value>` under a bound block. Never edits BT_attr* children.
// Preserves [[Page]] wrapping when the existing attribute child used a page ref.
export function planStatusWrite(children, attrName, value) {
  const target = cleanAttrName(attrName) || DEFAULT_ATTR;
  const cleanVal = String(value ?? "").trim();
  if (!cleanVal) return { action: "none" };
  const wantLow = target.toLowerCase();
  const list = Array.isArray(children) ? [...children].sort((a, b) => (a?.order ?? 0) - (b?.order ?? 0)) : [];
  for (const child of list) {
    const parsed = parseAttr(child?.string);
    if (!parsed || parsed.bt) continue;
    if (parsed.name.toLowerCase() !== wantLow) continue;
    const formatted = isPageRefTail(parsed.value) ? `[[${cleanVal}]]` : cleanVal;
    const string = `${parsed.name}:: ${formatted}`;
    if (String(child.string ?? "").trim() === string) return { action: "none", uid: child.uid ?? null, string };
    return { action: "update", uid: child.uid, string };
  }
  return { action: "create", string: `${target}:: ${cleanVal}` };
}

// ---- echo fence ----

// Prevents canvas-originated writes from echoing back via pull watches as a second canvas update.
export function createEchoFence({ ttlMs = ECHO_TTL_MS, now = () => Date.now() } = {}) {
  const textWrites = new Map();
  const attrWrites = new Map();
  const attrKey = (uid, attrName) => `${uid}\u0000${normKey(attrName || DEFAULT_ATTR)}`;

  const fresh = (entry) => !!entry && (now() - entry.at) <= ttlMs;

  return {
    markText(uid, string) {
      if (!uid) return;
      textWrites.set(uid, { string: String(string ?? ""), at: now() });
    },
    markAttr(uid, attrName, value) {
      if (!uid) return;
      attrWrites.set(attrKey(uid, attrName), { value: normKey(value), at: now() });
    },
    isTextEcho(uid, string) {
      const entry = textWrites.get(uid);
      if (!entry) return false;
      if (!fresh(entry) || entry.string !== String(string ?? "")) {
        textWrites.delete(uid);
        return false;
      }
      return true;
    },
    isAttrEcho(uid, attrName, value) {
      const key = attrKey(uid, attrName);
      const entry = attrWrites.get(key);
      if (!entry) return false;
      if (!fresh(entry) || entry.value !== normKey(value)) {
        attrWrites.delete(key);
        return false;
      }
      return true;
    },
    clear(uid = null) {
      if (!uid) { textWrites.clear(); attrWrites.clear(); return; }
      textWrites.delete(uid);
      const prefix = `${uid}\u0000`;
      for (const k of [...attrWrites.keys()]) if (k.startsWith(prefix)) attrWrites.delete(k);
    },
    size: () => textWrites.size + attrWrites.size,
  };
}

// ---- scene sync ----

const clearRawKeys = (customData) => {
  if (!customData || (!Object.hasOwn(customData, RAW_KEY) && !Object.hasOwn(customData, REFS_KEY))) return customData;
  const rest = { ...customData };
  delete rest[RAW_KEY];
  delete rest[REFS_KEY];
  return Object.keys(rest).length ? rest : undefined;
};

// Computes idempotent scene patches for all bound shapes against `blockMap` (Map<uid, { string, children }>).
// Returns { changed: Map<id, Element>, added: Element[], hasChanges: boolean }.
export function planBindSync(elements, blockMap, {
  colourMap = effectiveColourMap(),
  measure,
  newId,
  skipTextId = null,
  onlyUids = null,
  ignoreTextUids = null,
  ignoreColourUids = null,
  lookup = null,
} = {}) {
  const changed = new Map();
  const added = [];
  if (!Array.isArray(elements) || !blockMap) return { changed, added, hasChanges: false };
  const meas = typeof measure === "function" ? measure : (s, f) => String(s).length * (f || 20) * 0.6;
  const makeId = typeof newId === "function" ? newId : () => `plxbind${Math.random().toString(36).slice(2, 10)}`;

  for (const shape of elements) {
    const bind = readBind(shape);
    if (!bind || shape.locked) continue;
    if (onlyUids && !onlyUids.has(bind.uid)) continue;
    const block = blockMap.get(bind.uid);
    if (!block) continue;

    let shapePatch = null;
    const patchShape = (p) => { shapePatch = { ...(shapePatch ?? {}), ...p }; };

    // 1. Colour follows attribute
    if (bind.colour && !ignoreColourUids?.has(bind.uid)) {
      const attr = readOutlineAttribute(block, bind.colour);
      const col = attr ? colourForValue(attr.value, colourMap) : null;
      if (col && (shape.backgroundColor !== col.fill || shape.strokeColor !== col.stroke)) {
        patchShape({ backgroundColor: col.fill, strokeColor: col.stroke });
      }
    }

    // 2. Label follows block string
    if (bind.label !== "none" && !ignoreTextUids?.has(bind.uid)) {
      const label = bindLabel(block.string, { lookup });
      const existing = boundTextOf(elements, shape);
      if (existing) {
        if (existing.id !== skipTextId && !existing.locked) {
          const curShown = shownText(existing);
          const hasRaw = Object.hasOwn(existing.customData ?? {}, RAW_KEY) || Object.hasOwn(existing.customData ?? {}, REFS_KEY);
          if (curShown !== label || hasRaw) {
            const laid = relayoutText(existing, label, (s, f) => meas(s, f, existing), { container: shape });
            delete laid.fontSize;
            const pos = placeBound(shape, { ...existing, ...laid });
            const patch = { ...laid, ...pos };
            if (hasRaw) patch.customData = clearRawKeys(existing.customData);
            changed.set(existing.id, bump(existing, patch));
          }
        }
      } else if (label) {
        const fontSize = 20;
        const lineHeight = 1.25;
        const draft = newElement("text", {
          containerId: shape.id,
          fontSize,
          fontFamily: 1,
          lineHeight,
          textAlign: "center",
          verticalAlign: "middle",
          strokeColor: "#1e1e1e",
          text: label,
          originalText: label,
          groupIds: [...(shape.groupIds ?? [])],
          frameId: shape.frameId ?? null,
        }, { newId: makeId });
        const laid = relayoutText(draft, label, (s, f) => meas(s, f, draft), { container: shape, fontSize });
        const pos = placeBound(shape, { ...draft, ...laid });
        const textEl = { ...draft, ...laid, ...pos };
        added.push(textEl);
        const bound = Array.isArray(shape.boundElements) ? [...shape.boundElements] : [];
        if (!bound.some((b) => b?.id === textEl.id)) bound.push({ id: textEl.id, type: "text" });
        patchShape({ boundElements: bound });
      }
    }

    if (shapePatch) changed.set(shape.id, bump(shape, shapePatch));
  }

  return { changed, added, hasChanges: changed.size > 0 || added.length > 0 };
}

export function applyBindSync(elements, plan) {
  if (!plan?.hasChanges) return elements;
  const out = elements.map((el) => plan.changed.get(el?.id) ?? el);
  for (const el of plan.added) out.push(el);
  return out;
}

// ---- bulk markdown for "Bind selection to blocks…" ----

export function safeBindLine(text, fallback = "Shape") {
  const clean = String(text ?? "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().replace(/\{\{/g, "{ {");
  return clean || fallback;
}

// One markdown bullet per shape, for a single roamAlphaAPI.data.block.fromMarkdown write.
export function formatBindBlocksMarkdown(entries) {
  return (Array.isArray(entries) ? entries : [])
    .map((entry, i) => `- ${safeBindLine(entry?.text, entry?.fallback ?? `Shape ${i + 1}`)}`)
    .join("\n");
}

// ---- link dots ----

// One dot per visible bound shape, anchored at its top-right corner in scene coordinates.
export function boundDotItems(elements) {
  const out = [];
  for (const el of Array.isArray(elements) ? elements : []) {
    const bind = readBind(el);
    if (!bind || el.opacity === 0) continue;
    const [, y1, x2] = elementBounds(el);
    if (!Number.isFinite(x2) || !Number.isFinite(y1)) continue;
    out.push({ id: el.id, uid: bind.uid, colour: bind.colour, x: x2, y: y1 });
  }
  return out;
}

const zoomOf = (state) => (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;

// Viewport positions of bound-shape dots (outside top-right corner, mirroring link marks at top-left).
export function placeBindDots(items, state, { size = BIND_DOT_SIZE, gap = BIND_DOT_GAP, cap = BIND_DOT_CAP } = {}) {
  const out = [];
  if (!Array.isArray(items) || !items.length) return out;
  const zoom = zoomOf(state);
  const sx = Number(state?.scrollX) || 0;
  const sy = Number(state?.scrollY) || 0;
  const width = Number(state?.width) || 0;
  const height = Number(state?.height) || 0;
  for (const item of items) {
    const left = (item.x + sx) * zoom + gap;
    const top = (item.y + sy) * zoom - size - gap;
    if (!Number.isFinite(left) || !Number.isFinite(top)) continue;
    if (left > width || top > height || left < -size || top < -size) continue;
    out.push({ id: item.id, uid: item.uid, colour: item.colour, left, top });
    if (out.length >= cap) break;
  }
  return out;
}

// Pull result from Roam -> normalized { uid, string, time, children }.
export function normalizePulledBlock(raw) {
  if (!raw || typeof raw !== "object") return null;
  const uid = raw[":block/uid"] ?? raw.uid;
  if (!isValidUid(uid)) return null;
  const string = typeof raw[":block/string"] === "string" ? raw[":block/string"] : typeof raw.string === "string" ? raw.string : "";
  const time = Number(raw[":edit/time"] ?? raw.editTime ?? raw.time) || 0;
  const rawKids = raw[":block/children"] ?? raw.children ?? [];
  const children = (Array.isArray(rawKids) ? rawKids : [])
    .map((c) => ({
      uid: c?.[":block/uid"] ?? c?.uid ?? "",
      string: typeof c?.[":block/string"] === "string" ? c[":block/string"] : typeof c?.string === "string" ? c.string : "",
      order: Number(c?.[":block/order"] ?? c?.order) || 0,
    }))
    .sort((a, b) => a.order - b.order);
  return { uid, string, time, children };
}
