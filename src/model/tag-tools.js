// Hidden tags and notes on shapes. They live in customData.plexus.tags (a list of strings) and customData.plexus.note,
// are never drawn, and are found by Find on canvas and "Select by tag". A tag written #page, #[[Page Name]] or
// [[Page Name]] names a real Roam page. Pure: no DOM, no Roam; every change goes through bump().
import { plexusOf, setCustom } from "./layer-tools.js";
import { liveElements } from "./scene.js";
import { rawText } from "./raw-text.js";

export const TAG_MAX = 80;
export const TAGS_PER_SHAPE = 40;
export const NOTE_MAX = 400;

const clean = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export function tagsOf(el) {
  const t = plexusOf(el)?.tags;
  return Array.isArray(t) ? t.filter((x) => typeof x === "string" && x) : [];
}

export function noteOf(el) {
  const n = plexusOf(el)?.note;
  return typeof n === "string" ? n : "";
}

export const hasTagData = (el) => tagsOf(el).length > 0 || noteOf(el).trim() !== "";

// The page a tag stands for, or null for a plain word. [[Page]] and #[[Page]] keep spaces; #word is a one-word page.
export function pageOfTag(tag) {
  const t = String(tag ?? "").trim();
  let m = /^#?\[\[([^\[\]]+)\]\]$/.exec(t);
  if (m) return m[1].trim() || null;
  m = /^#([^\s#\[\]]+)$/.exec(t);
  return m ? m[1] : null;
}

// Typed text -> list of tags. [[Page Name]] and #[[Page Name]] keep their spaces; the rest splits at commas, semicolons
// and new lines. Duplicates (ignoring case) drop out.
export function parseTags(text) {
  const src = String(text ?? "");
  const found = [];
  const rest = src.replace(/#?\[\[[^\[\]]+\]\]/g, (m) => { found.push({ tag: m }); return "\u0000"; });
  const parts = rest.split(/[,;\n]/);
  const out = [];
  let bracketIndex = 0;
  for (const part of parts) {
    const pieces = part.split("\u0000");
    pieces.forEach((piece, i) => {
      if (i > 0) { const f = found[bracketIndex]; bracketIndex += 1; if (f) out.push(f.tag); }
      const word = piece.trim();
      if (word) out.push(word);
    });
  }
  const seen = new Set();
  const tags = [];
  for (const raw of out) {
    const tag = clean(raw, TAG_MAX);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags.slice(0, TAGS_PER_SHAPE);
}

export const formatTags = (tags) => (tags ?? []).join(", ");

// Elements the tagging commands act on: live, unlocked, and not a bound label (the container carries the tag).
export const taggable = (elements, ids) => {
  const want = new Set(ids ?? []);
  return liveElements(elements ?? []).filter((el) => want.has(el.id) && !el.locked && !(el.type === "text" && el.containerId));
};

// Tags every selected shape carries, in the first shape's order, and the note when they all share one.
export function sharedTagData(shapes) {
  if (!shapes.length) return { tags: [], note: "" };
  const lists = shapes.map(tagsOf);
  const tags = lists[0].filter((t) => lists.every((l) => l.some((x) => x.toLowerCase() === t.toLowerCase())));
  const notes = shapes.map(noteOf);
  return { tags, note: notes.every((n) => n === notes[0]) ? notes[0] : "" };
}

// Tags and note from the form -> Map(id -> element). `typed` is the tag list now in the field; tags that every shape
// had and are no longer typed are removed from every shape, new ones are added to every shape, and a tag only some
// shapes had stays where it is. The note is written only when it differs from the shared note shown in the form.
export function planTagging(shapes, typed, note, shown = { tags: [], note: "" }) {
  const changed = new Map();
  const typedKeys = new Set(typed.map((t) => t.toLowerCase()));
  const removed = new Set(shown.tags.map((t) => t.toLowerCase()).filter((k) => !typedKeys.has(k)));
  const writeNote = clean(note, NOTE_MAX) !== clean(shown.note, NOTE_MAX);
  const nextNote = clean(note, NOTE_MAX);
  for (const el of shapes) {
    const had = tagsOf(el);
    const kept = had.filter((t) => !removed.has(t.toLowerCase()));
    const keptKeys = new Set(kept.map((t) => t.toLowerCase()));
    const merged = [...kept, ...typed.filter((t) => !keptKeys.has(t.toLowerCase()))].slice(0, TAGS_PER_SHAPE);
    const same = merged.length === had.length && merged.every((t, i) => t === had[i]);
    const noteSame = !writeNote || nextNote === noteOf(el);
    if (same && noteSame) continue;
    const patch = { tags: merged.length ? merged : undefined };
    if (writeNote) patch.note = nextNote || undefined;
    changed.set(el.id, setCustom(el, patch));
  }
  return changed;
}

// Removes every tag and note from the shapes.
export function planClearTags(shapes) {
  const changed = new Map();
  for (const el of shapes) if (hasTagData(el)) changed.set(el.id, setCustom(el, { tags: undefined, note: undefined }));
  return changed;
}

export const hasAnyTags = (elements) => {
  for (const el of elements ?? []) if (!el.isDeleted && hasTagData(el)) return true;
  return false;
};

// Every tag in the drawing with how many shapes carry it, most used first.
export function allTags(elements) {
  const counts = new Map();
  for (const el of liveElements(elements ?? [])) {
    for (const t of tagsOf(el)) {
      const key = t.toLowerCase();
      const row = counts.get(key) ?? { tag: t, count: 0 };
      row.count += 1;
      counts.set(key, row);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

// Ids of the shapes that carry a tag (ignoring case), or any tag when `tag` is empty.
export function idsWithTag(elements, tag = "") {
  const key = String(tag ?? "").trim().toLowerCase();
  return liveElements(elements ?? [])
    .filter((el) => (key ? tagsOf(el).some((t) => t.toLowerCase() === key) : tagsOf(el).length > 0))
    .map((el) => el.id);
}

// Roam page names the tags of the drawing stand for, sorted, each once (ignoring case; first spelling wins).
export function tagPages(elements) {
  const seen = new Map();
  for (const el of liveElements(elements ?? [])) {
    for (const t of tagsOf(el)) {
      const page = pageOfTag(t);
      if (page && !seen.has(page.toLowerCase())) seen.set(page.toLowerCase(), page);
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

// Shapes (and text) that match a search. Result: { id, kinds: ["text"|"tag"|"note"], snippet, tag }.
// id is the shape a click selects: a bound label stands for its container. Scene order, one row per shape.
export function findMatches(elements, query, { limit = 200 } = {}) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return [];
  const live = liveElements(elements ?? []);
  const byId = new Map(live.map((el) => [el.id, el]));
  const rows = new Map();
  const add = (el, kind, snippet, tag) => {
    const owner = el.type === "text" && el.containerId && byId.has(el.containerId) ? byId.get(el.containerId) : el;
    const row = rows.get(owner.id) ?? { id: owner.id, kinds: [], snippet: "", tag: null };
    if (!row.kinds.includes(kind)) row.kinds.push(kind);
    if (!row.snippet || kind !== "text") row.snippet = snippet;
    if (tag && !row.tag) row.tag = tag;
    rows.set(owner.id, row);
  };
  for (const el of live) {
    if (el.type === "text") {
      const text = rawText(el);
      if (text.toLowerCase().includes(q)) add(el, "text", clean(text, 80));
    }
    for (const t of tagsOf(el)) {
      const shown = t.toLowerCase();
      const bare = (pageOfTag(t) ?? t).toLowerCase();
      if (shown.includes(q) || bare.includes(q)) add(el, "tag", t, t);
    }
    const note = noteOf(el);
    if (note && note.toLowerCase().includes(q)) add(el, "note", clean(note, 80));
  }
  return [...rows.values()].slice(0, Math.max(1, limit));
}

// ---------------------------------------------------------------- the block that makes tag pages link here

export const TAG_LINK_PREFIX = "Plexus tags::";

// The attribute block under the drawing block: `Plexus tags:: [[Page A]] [[Page B]]`. Roam indexes the refs in its
// tail as links from the drawing block to those pages and, as an attribute whose tail is only refs, as the values of
// "Plexus tags" on the drawing. null when no tag names a page.
export const tagLinkString = (pages) => (pages?.length ? `${TAG_LINK_PREFIX} ${pages.map((p) => `[[${p}]]`).join(" ")}` : null);
export const isTagLinkString = (s) => String(s ?? "").startsWith(TAG_LINK_PREFIX);
