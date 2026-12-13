// Pure helpers for the "links" command pack: which shapes can carry a link, how a link is read and checked, the rows
// of the link list and the view that reveals a shape. No DOM, no Roam, nothing here mutates its input.
import { bump, boundTextOf, containerOf, isFrameLike, newElement } from "./elements.js";
import { resolveElementRef } from "./compass-tools.js";
import { liveElements } from "./scene.js";
import { fitView } from "./select-tools.js";
import { RAW_KEY } from "./raw-text.js";

export const LIST_CAP = 200;
export const TITLE_MAX = 300;
const TEXT_CUT = 60;
const CARRIERS = new Set(["rectangle", "ellipse", "diamond", "image", "embeddable", "iframe", "frame", "magicframe"]);
const UID_RE = /^[A-Za-z0-9_-]{9,10}$/;
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

// Shapes a link can sit on: the carrier types, and free text (text bound to a container belongs to the container).
export const canCarry = (el) => !!el && !el.isDeleted && (CARRIERS.has(el.type) || (el.type === "text" && !el.containerId));
export const hasLink = (el) => typeof el?.link === "string" && el.link.trim() !== "";

// The shapes a command acts on, from the (already expanded) selection: bound text counts as its container,
// arrows, lines and freedraw are skipped, locked shapes are counted apart. `targets` keeps selection order.
export function targetsOf(elements, selection) {
  const all = Array.isArray(elements) ? elements : [];
  const targets = [];
  let locked = 0;
  const seen = new Set();
  for (const picked of liveElements(selection)) {
    const el = picked.type === "text" && picked.containerId ? containerOf(all, picked) : picked;
    if (!el || seen.has(el.id) || !canCarry(el)) continue;
    seen.add(el.id);
    if (el.locked) { locked += 1; continue; }
    targets.push(el);
  }
  return { targets, locked };
}

// Same as targetsOf but locked shapes stay in: reading a link never writes.
export function readableTargets(elements, selection) {
  const all = Array.isArray(elements) ? elements : [];
  const out = [];
  const seen = new Set();
  for (const picked of liveElements(selection)) {
    const el = picked.type === "text" && picked.containerId ? containerOf(all, picked) : picked;
    if (!el || seen.has(el.id) || !canCarry(el)) continue;
    seen.add(el.id);
    out.push(el);
  }
  return out;
}

const cut = (value, max = TEXT_CUT) => [...String(value ?? "").replace(/\s+/g, " ").trim()].slice(0, max).join("");

// Own text, else the text bound to the shape; one short line.
export function textOfShape(elements, el) {
  if (!el) return "";
  if (el.type === "text") return cut(el.originalText ?? el.text);
  const bound = boundTextOf(Array.isArray(elements) ? elements : [], el);
  return bound ? cut(bound.originalText ?? bound.text) : "";
}

// "[[Page]]" or "Page" -> the title; empty, bracketed or multi-line titles -> null.
export function normalisePage(text) {
  let t = String(text ?? "").trim();
  const wrapped = /^\[\[([\s\S]*)\]\]$/.exec(t);
  if (wrapped) t = wrapped[1].trim();
  t = t.replace(/\s+/g, " ");
  if (!t || t.length > TITLE_MAX || /[[\]]/.test(t)) return null;
  return { title: t, link: `[[${t}]]` };
}

// "((uid))" or a bare 9 to 10 character uid -> { uid, link } or null.
export function normaliseBlock(text) {
  const t = String(text ?? "").trim();
  const wrapped = /^\(\(([^()]*)\)\)$/.exec(t);
  const uid = wrapped ? wrapped[1].trim() : t;
  if (!UID_RE.test(uid)) return null;
  return { uid, link: `((${uid}))` };
}

// http and https only.
export function normaliseUrl(text) {
  const t = String(text ?? "").trim();
  if (!t || /\s/.test(t)) return null;
  let url;
  try { url = new URL(t); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  return { url: url.href, link: url.href };
}

// A free text element reading "[[Title]]", centred on `center`. Null when the title is not usable. Nothing is written to the graph.
export function pageLinkText({ title, center = { x: 0, y: 0 }, measure, newId, fontSize = 20, lineHeight = 1.25 } = {}) {
  const page = normalisePage(title);
  if (!page) return null;
  const text = page.link;
  let w = NaN;
  try { w = measure ? measure(text, fontSize) : NaN; } catch { /* estimate below */ }
  const width = Math.max(1, Math.ceil(Number.isFinite(w) ? w : text.length * fontSize * 0.6));
  const height = fontSize * lineHeight;
  return newElement("text", {
    x: num(center.x) - width / 2, y: num(center.y) - height / 2, width, height,
    text, originalText: text, fontSize, lineHeight,
  }, { newId });
}

// What a link string points at: { kind: "page", title, ref } | { kind: "block", uid, ref } | { kind: "url", url, ref } |
// { kind: "other", ref } | null for an empty link.
export function classifyLink(link) {
  if (typeof link !== "string" || !link.trim()) return null;
  const t = link.trim();
  const page = /^\[\[([^[\]]+)\]\]$/.exec(t);
  if (page && page[1].trim()) return { kind: "page", title: page[1].trim(), ref: `[[${page[1].trim()}]]` };
  const block = normaliseBlock(t);
  if (block && t.startsWith("((")) return { kind: "block", uid: block.uid, ref: block.link };
  const url = normaliseUrl(t);
  if (url) return { kind: "url", url: url.url, ref: t };
  return { kind: "other", ref: t };
}

// The reference of one shape: its own link, else the page or block it stands for (embed card, or text that is one ref).
export function referenceOf(elements, el) {
  const own = classifyLink(el?.link);
  if (own) return own;
  const ref = resolveElementRef(el, Array.isArray(elements) ? elements : []);
  if (!ref) return null;
  return ref.kind === "block" ? { kind: "block", uid: ref.uid, ref: ref.ref } : { kind: "page", title: ref.title, ref: ref.ref };
}

// First target that points anywhere: { el, ref } or null.
export function firstReference(elements, targets) {
  for (const el of targets ?? []) {
    const ref = referenceOf(elements, el);
    if (ref) return { el, ref };
  }
  return null;
}

// Link lines of the targets, duplicates dropped, in order.
export function referenceLines(elements, targets) {
  const out = [];
  for (const el of targets ?? []) {
    const ref = referenceOf(elements, el);
    if (ref && !out.includes(ref.ref)) out.push(ref.ref);
  }
  return out;
}

// Patches that set (or clear, with null) the link of the listed live, unlocked shapes. Map of id -> new element.
export function linkPatches(elements, ids, link) {
  const want = new Set(ids);
  const out = new Map();
  const value = link == null ? null : String(link);
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || el.locked || !want.has(el.id) || !canCarry(el)) continue;
    if ((el.link ?? null) === value) continue;
    out.set(el.id, bump(el, { link: value }));
  }
  return out;
}

// Shapes that can carry a link and do (`linked` true) or do not (false; frames never count as unlinked). Locked shapes are left out.
export function carriersByLink(elements, linked) {
  return liveElements(elements).filter((el) => {
    if (el.locked || !canCarry(el)) return false;
    if (hasLink(el)) return linked;
    return !linked && !isFrameLike(el);
  });
}

const readingOrder = (a, b) => num(a.y) - num(b.y) || num(a.x) - num(b.x) || String(a.id).localeCompare(String(b.id));

// Rows of the link list: { id, label, el }, top to bottom, left to right, capped.
export function listRows(elements) {
  const rows = [];
  for (const el of liveElements(elements).filter((e) => !e.locked && canCarry(e) && hasLink(e)).sort(readingOrder)) {
    const ref = classifyLink(el.link);
    const text = textOfShape(elements, el);
    rows.push({ id: el.id, label: text && text !== ref.ref ? `${ref.ref} · ${text}` : ref.ref, el });
    if (rows.length >= LIST_CAP) break;
  }
  return rows;
}

// appState patch that brings `el` into view. It zooms out when the shape does not fit but never zooms in past the
// current zoom. Null when the canvas has no size.
export function revealPatch(el, state, margin = 80) {
  const w = num(el?.width);
  const h = num(el?.height);
  const x = num(el?.x);
  const y = num(el?.y);
  const view = fitView({ minX: x, minY: y, maxX: x + Math.abs(w), maxY: y + Math.abs(h) }, state, margin);
  if (!view || ![view.zoom, view.scrollX, view.scrollY].every(Number.isFinite)) return null;
  const current = num(state?.zoom?.value, 1) || 1;
  if (view.zoom <= current) return { zoom: { value: view.zoom }, scrollX: view.scrollX, scrollY: view.scrollY };
  const cx = x + w / 2;
  const cy = y + h / 2;
  return {
    zoom: { value: current },
    scrollX: num(state?.width) / 2 / current - cx,
    scrollY: num(state?.height) / 2 / current - cy,
  };
}

// ---- CMD-065: a link's alias (display label), kept apart from its target.
// Stored on the shape as customData.plexusLinkAlias; copied out as Markdown `[alias](target)`.
export const ALIAS_KEY = "plexusLinkAlias";
export const ALIAS_MAX = 200;

// One line, no square brackets (they would end the Markdown label), at most ALIAS_MAX characters. "" when empty.
export function cleanAlias(text) {
  return [...String(text ?? "").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim()].slice(0, ALIAS_MAX).join("");
}

// The alias stored on a shape, or "".
export const linkAliasOf = (el) => (typeof el?.customData?.[ALIAS_KEY] === "string" ? cleanAlias(el.customData[ALIAS_KEY]) : "");

// What a Markdown alias points at, written the way Roam reads it inside `(...)`.
const aliasTarget = (ref) => (ref.kind === "page" ? `[[${ref.title}]]` : ref.kind === "block" ? `((${ref.uid}))` : ref.kind === "url" ? ref.url : null);

// `[alias](target)` for a classified link; the plain reference when there is no alias or the link kind has no alias form.
export function aliasMarkdown(ref, alias) {
  if (!ref) return "";
  const label = cleanAlias(alias);
  const target = aliasTarget(ref);
  return label && target ? `[${label}](${target})` : ref.ref;
}

// Text typed in a link field: `[label](target)` splits into { alias, link }, anything else is { alias: null, link: text }.
export function splitAliasInput(text) {
  const t = String(text ?? "").trim();
  const m = /^\[([^[\]\n]*)\]\(((?:\[\[[^\n]+\]\])|(?:\(\([A-Za-z0-9_-]{9,10}\)\))|(?:https?:\/\/\S+))\)$/.exec(t);
  return m ? { alias: cleanAlias(m[1]), link: m[2] } : { alias: null, link: t };
}

// Patches that set (or clear, with "" / null) the alias of the listed live, unlocked shapes. With `relabel`, a free
// text whose words were the old alias or the link itself reads the new alias (width from measure(text, fontSize)).
export function aliasPatches(elements, ids, alias, { relabel = false, measure = null } = {}) {
  const want = new Set(ids);
  const next = cleanAlias(alias);
  const out = new Map();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || el.locked || !want.has(el.id) || !canCarry(el)) continue;
    const before = linkAliasOf(el);
    const data = { ...(el.customData || {}) };
    if (next) data[ALIAS_KEY] = next;
    else delete data[ALIAS_KEY];
    const patch = { customData: data };
    if (relabel && next && el.type === "text" && !el.containerId && !el.customData?.[RAW_KEY]) {
      const shown = String(el.originalText ?? el.text ?? "").trim();
      const link = String(el.link ?? "").trim();
      if (!shown.includes("\n") && (shown === before || shown === link || !shown)) {
        const fontSize = num(el.fontSize, 20);
        let w = NaN;
        try { w = measure ? measure(next, fontSize) : NaN; } catch { /* estimate below */ }
        Object.assign(patch, { text: next, originalText: next, width: Math.max(1, Math.ceil(Number.isFinite(w) ? w : next.length * fontSize * 0.6)) });
      }
    }
    if (before === next && !patch.text) continue;
    out.set(el.id, bump(el, patch));
  }
  return out;
}

// Link lines of the targets like referenceLines, a shape with an alias as `[alias](target)`.
export function aliasedReferenceLines(elements, targets) {
  const out = [];
  for (const el of targets ?? []) {
    const ref = referenceOf(elements, el);
    if (!ref) continue;
    const line = aliasMarkdown(ref, linkAliasOf(el));
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}
