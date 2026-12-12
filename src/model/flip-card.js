// Pure model for flipping a shape or an embedded card in place: which selected things flip, what the back of each
// one is, the size of the back, and when a back has anything on it. No DOM, no Roam, nothing here mutates its input.
import { canCarry, classifyLink } from "./link-tools.js";
import { readBind } from "./bind-tools.js";
import { parseEmbedRef } from "./embeds.js";
import { containerOf } from "./elements.js";
import { liveElements } from "./scene.js";

export const FLIP_CHILD_CAP = 30;
export const FLIP_REF_CAP = 30;
export const BACK_MIN_WIDTH = 220;
export const BACK_SCREEN_CAP = 480;
export const BADGE_TTL_MS = 30000;

const outerGroup = (el) => (el.groupIds?.length ? el.groupIds[el.groupIds.length - 1] : null);
const area = (el) => Math.abs(Number(el.width) || 0) * Math.abs(Number(el.height) || 0);

// The back of one element:
// { kind: "note", uid }     a block (the note behind a shape, or the block a shape is bound to): shown with its children
// { kind: "children", uid } a block card: the children of the block it shows
// { kind: "refs", title }   a page card: the page's linked references, read only
// { kind: "none" }          a card that has no back (today, query)
// { kind: "blocked" }       a shape whose link points at a page or an address: a note would replace it
// null                      nothing yet
export function backOf(elements, el) {
  if (!el) return null;
  const embed = typeof el.customData?.plexus?.embed === "string" ? parseEmbedRef(el.customData.plexus.embed) : null;
  if (embed) {
    if (embed.kind === "block") return { kind: "children", uid: embed.uid };
    if (embed.kind === "page") return { kind: "refs", title: embed.title };
    return { kind: "none" };
  }
  const own = classifyLink(el.link);
  if (own?.kind === "block") return { kind: "note", uid: own.uid };
  const bind = readBind(el);
  if (bind) return { kind: "note", uid: bind.uid };
  if (own) return { kind: "blocked" };
  if (el.type === "text") return null;
  const text = (Array.isArray(elements) ? elements : []).find((t) => t && !t.isDeleted && t.type === "text" && t.containerId === el.id);
  const inner = text ? classifyLink(text.link) : null;
  if (inner?.kind === "block") return { kind: "note", uid: inner.uid };
  return null;
}

// The things a flip acts on, from the selected ids: bound text counts as its container, a group counts once through
// its main shape (the member that already has a back, else the largest). Selection order is kept.
export function flipUnits(elements, selectedIds) {
  const all = Array.isArray(elements) ? elements : [];
  const live = liveElements(all);
  const byId = new Map(live.map((el) => [el.id, el]));
  const units = [];
  const seen = new Set();
  for (const id of selectedIds ?? []) {
    let el = byId.get(id);
    if (!el) continue;
    if (el.type === "text" && el.containerId) el = containerOf(live, el) ?? null;
    if (!el || !canCarry(el)) continue;
    const group = outerGroup(el);
    let main = el;
    if (group) {
      const members = live.filter((m) => m.groupIds?.includes(group) && canCarry(m) && !(m.type === "text" && m.containerId));
      main = members.find((m) => {
        const back = backOf(all, m);
        return back && back.kind !== "blocked";
      }) ?? members.reduce((best, m) => (area(m) > area(best) ? m : best), members[0] ?? el);
    }
    const key = group ? `g:${group}` : main.id;
    if (seen.has(key)) continue;
    seen.add(key);
    units.push({ id: main.id, el: main, group, back: backOf(all, main) });
  }
  return units;
}

// Size of a back in screen px: as wide as the shape (never narrower than a readable column, never wider than the
// canvas), at least as tall, growing to twice the shape or BACK_SCREEN_CAP, whichever is smaller, then scrolling.
export function backBox(el, zoom, containerWidth = Infinity) {
  const z = Number(zoom) > 0 ? Number(zoom) : 1;
  const w = Math.abs(Number(el?.width) || 0) * z;
  const h = Math.abs(Number(el?.height) || 0) * z;
  const width = Math.min(Math.max(w, BACK_MIN_WIDTH), containerWidth > 0 ? containerWidth : Infinity);
  const minHeight = h;
  const maxHeight = Math.max(minHeight, Math.min(2 * h, BACK_SCREEN_CAP));
  return { width, minHeight, maxHeight };
}

// Elements whose back is a block, for the dog-ear: [{ id, uid, kind }]. Page cards have no cheap check and get none.
export function badgeCandidates(elements) {
  const all = Array.isArray(elements) ? elements : [];
  const out = [];
  for (const el of all) {
    if (!el || el.isDeleted || !canCarry(el) || (el.type === "text" && el.containerId)) continue;
    const back = backOf(all, el);
    if (back && (back.kind === "note" || back.kind === "children")) out.push({ id: el.id, uid: back.uid, kind: back.kind });
  }
  return out;
}

// True when a pulled block has something on its back: its own text (a note) or children (a card).
export function hasBackContent(block, kind) {
  if (!block) return false;
  const kids = Array.isArray(block.children) ? block.children.length : 0;
  if (kind === "children") return kids > 0;
  return String(block.string ?? "").trim() !== "" || kids > 0;
}
