// Named slide decks on one drawing. Pure: no DOM, no Roam calls.
//
// Layout (Roam's attribute model, the same as src/model/drawing-options.js): the drawing block is the entity. A deck is
// one flat attribute block `Slide deck:: Name | 16:9 | id id id` (value as an inline tail, nothing nested under it) held
// under the drawing's one `roam/meta::` child, or directly under the drawing. The tail is plain words: the deck name, its
// screen shape, then the frame ids in order. Reading walks the outline: direct children first, then the children of the
// first `roam/meta::` child. "All slides" is not stored: it is every frame in slide order (orderFrames).
import { META_STRING, isMetaString } from "./drawing-options.js";
import { liveElements } from "./scene.js";
import { exitStepOf, frameMembers, orderFrames, stepOf } from "./slides.js";
import { isMarker } from "./marker-tools.js";

export const DECK_ATTR = "Slide deck";
export const ALL_DECK = "";
export const ASPECTS = Object.freeze({ "16:9": 16 / 9, "16:10": 16 / 10, "4:3": 4 / 3, "1:1": 1 });
export const DEFAULT_ASPECT = "16:9";
export const NAME_LIMIT = 60;
export const IDS_LIMIT = 300;

const LINE_RE = /^\s*Slide deck\s*::\s*([\s\S]*?)\s*$/i;
const ID_RE = /^[\w-]{1,64}$/;
const BAD_NAME = /[^\p{L}\p{N} _.,'&+/-]/gu;

// A deck name that is safe in an attribute tail: letters, digits, spaces and a few marks. "" when nothing is left.
export function cleanName(text) {
  return String(text ?? "").replace(BAD_NAME, "").replace(/\s+/g, " ").trim().slice(0, NAME_LIMIT).trim();
}

export const aspectOf = (key) => ASPECTS[key] ?? ASPECTS[DEFAULT_ASPECT];

// { name, aspect, ids } from the text of a deck block, or null.
export function parseDeck(string) {
  const m = LINE_RE.exec(String(string ?? ""));
  if (!m) return null;
  const parts = m[1].split("|").map((p) => p.trim());
  if (parts.length < 2) return null;
  const name = cleanName(parts[0]);
  if (!name) return null;
  const hasAspect = parts.length >= 3 && Object.hasOwn(ASPECTS, parts[1]);
  const aspect = hasAspect ? parts[1] : DEFAULT_ASPECT;
  const idText = hasAspect ? parts.slice(2).join(" ") : parts.slice(1).join(" ");
  const ids = [];
  for (const id of idText.split(/\s+/)) if (id && ID_RE.test(id) && !ids.includes(id)) ids.push(id);
  return { name, aspect, ids: ids.slice(0, IDS_LIMIT) };
}

// The block text for a deck; null when the name is unusable.
export function formatDeck(deck) {
  const name = cleanName(deck?.name);
  if (!name) return null;
  const aspect = Object.hasOwn(ASPECTS, deck?.aspect) ? deck.aspect : DEFAULT_ASPECT;
  const ids = [];
  for (const id of Array.isArray(deck?.ids) ? deck.ids : []) if (typeof id === "string" && ID_RE.test(id) && !ids.includes(id)) ids.push(id);
  return `${DECK_ATTR}:: ${name} | ${aspect} | ${ids.slice(0, IDS_LIMIT).join(" ")}`.trimEnd();
}

// [{ uid, name, aspect, ids, where }] from the drawing's child blocks. The first block of a name wins.
export function readDecks(children, metaChildren) {
  const out = [];
  const seen = new Set();
  const walk = (list, where) => {
    for (const child of Array.isArray(list) ? list : []) {
      const deck = parseDeck(child?.string);
      if (!deck || seen.has(deck.name.toLowerCase())) continue;
      seen.add(deck.name.toLowerCase());
      out.push({ uid: child.uid, ...deck, where });
    }
  };
  walk(children, "direct");
  walk(metaChildren, "meta");
  return out;
}

// Reads the drawing block's decks. pullBlock(uid) returns { children: [{ uid, string }] } (src/host/roam.js).
export function readDrawingDecks(pullBlock, drawingUid) {
  const block = pullBlock(drawingUid);
  const children = block?.children ?? [];
  const meta = children.find((c) => isMetaString(c.string)) ?? null;
  const metaChildren = meta ? (pullBlock(meta.uid)?.children ?? []) : null;
  return { children, metaChildren, metaUid: meta?.uid ?? null, decks: readDecks(children, metaChildren) };
}

// One write step for a deck. state: { children, metaChildren, metaUid } as readDrawingDecks gives them. deck null with
// `name` removes the deck of that name. The steps are the ones src/packs/options.js `execute` runs:
// create-meta (then its child), create, update, delete (+ delete-meta when that empties the container).
export function planDeck(state, deck, name = deck?.name) {
  const decks = readDecks(state?.children, state?.metaChildren);
  const key = String(name ?? "").trim().toLowerCase();
  const found = decks.find((d) => d.name.toLowerCase() === key) ?? null;
  if (deck === null) {
    if (!found) return { action: "none" };
    const meta = state?.metaUid && Array.isArray(state?.metaChildren) ? state.metaChildren : null;
    const emptied = !!meta && meta.length > 0 && meta.every((c) => c.uid === found.uid);
    return { action: "delete", uids: [found.uid], ...(emptied ? { deleteMeta: state.metaUid } : {}) };
  }
  const string = formatDeck(deck);
  if (!string) return { action: "refuse", reason: "Give the deck a name with letters or digits" };
  if (found) {
    const wanted = cleanName(deck.name).toLowerCase();
    if (wanted !== found.name.toLowerCase() && decks.some((d) => d.name.toLowerCase() === wanted)) return { action: "refuse", reason: "A deck with that name exists" };
    const same = parseDeck(string);
    if (same && same.name === found.name && same.aspect === found.aspect && same.ids.join(" ") === found.ids.join(" ")) return { action: "none" };
    return { action: "update", uid: found.uid, string };
  }
  if (decks.some((d) => d.name.toLowerCase() === cleanName(deck.name).toLowerCase())) return { action: "refuse", reason: "A deck with that name exists" };
  if (state?.metaUid) return { action: "create", parentUid: state.metaUid, string };
  return { action: "create-meta", string: META_STRING, child: string };
}

// The steps for one planDeck result, in the shape execute() takes.
export function stepsOf(plan) {
  if (!plan || plan.action === "none" || plan.action === "refuse") return [];
  if (plan.action === "delete") return [{ action: "delete", uids: plan.uids }, ...(plan.deleteMeta ? [{ action: "delete-meta", uid: plan.deleteMeta }] : [])];
  return [plan];
}

// ----- frames of a deck -----

// The frames of a deck in its order. A deck of null is every frame in slide order. Ids with no live frame are
// left out and counted in `missing`. { frames, missing }.
export function deckFrames(elements, deck) {
  const all = orderFrames(elements);
  if (!deck) return { frames: all, missing: 0 };
  const byId = new Map(all.map((f) => [f.id, f]));
  const frames = [];
  let missing = 0;
  for (const id of deck.ids ?? []) {
    const f = byId.get(id);
    if (f) frames.push(f); else missing += 1;
  }
  return { frames, missing };
}

const clampIndex = (to, max) => Math.min(max, Math.max(0, Math.round(Number(to))));

// The id list with one id moved to position `to` (0-based, clamped). The same array when nothing moves.
export function moveInList(ids, id, to) {
  const list = Array.isArray(ids) ? ids : [];
  const from = list.indexOf(id);
  if (from < 0 || !Number.isFinite(Number(to))) return list;
  const next = list.filter((x) => x !== id);
  next.splice(clampIndex(to, next.length), 0, id);
  return next.every((x, i) => x === list[i]) ? list : next;
}

export const addToList = (ids, id, at = Infinity) => {
  const list = Array.isArray(ids) ? ids : [];
  if (!id || list.includes(id)) return list;
  const next = [...list];
  next.splice(Number.isFinite(at) ? clampIndex(at, next.length) : next.length, 0, id);
  return next.slice(0, IDS_LIMIT);
};

export const removeFromList = (ids, id) => {
  const list = Array.isArray(ids) ? ids : [];
  return list.includes(id) ? list.filter((x) => x !== id) : list;
};

// Frames in the drawing that a deck does not hold yet, in slide order.
export function frameChoices(elements, deck) {
  const held = new Set(deck?.ids ?? []);
  return orderFrames(elements).filter((f) => !held.has(f.id));
}

// ----- build counts -----

// Frame id -> how many reveal builds it has (entrance and exit steps), in one pass over the scene.
export function stepCounts(elements) {
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const out = new Map();
  const note = (frameId, n) => { if (n > (out.get(frameId) ?? 0)) out.set(frameId, n); };
  const stepsOfEl = (el) => {
    const parent = el.containerId ? byId.get(el.containerId) : null;
    return [stepOf(el) ?? (parent ? stepOf(parent) : null), exitStepOf(el) ?? (parent ? exitStepOf(parent) : null)];
  };
  for (const el of live) {
    if (!el.frameId || el.id === el.frameId) continue;
    for (const n of stepsOfEl(el)) if (n !== null) note(el.frameId, n);
  }
  for (const el of live) {
    if (!isMarker(el)) continue;
    for (const m of frameMembers(live, el.id)) for (const n of stepsOfEl(m)) if (n !== null) note(el.id, n);
  }
  return out;
}
