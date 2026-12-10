// Pure parts of "Capture note…": the target rows of the form, the frame a visual capture adds to the target page's
// drawing and where it goes, the blocks a capture writes, the relation chips, and the checks "Undo last capture" runs
// before it removes anything. No DOM, no Roam.
import { baseElement } from "./embeds.js";
import { bump } from "./elements.js";
import { pageItem } from "./page-search.js";
import { elementBounds } from "./scene.js";

export const KINDS = Object.freeze(["visual", "outline"]);
export const ROW_CAP = 8;
export const RELATION_CAP = 8;
export const FRAME_W = 480;
export const FRAME_H = 320;
export const CAPTURE_GAP = 80;
export const FIT_PAD = 24;
export const TEXT_MAX = 200;

const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const two = (n) => String(n).padStart(2, "0");

// 24-hour HH:MM of `date`, local time. "" for a bad date.
export function clockText(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

// One line of plain text: line breaks become spaces, runs of white space collapse, at most `max` characters.
export function cleanLine(text, max = TEXT_MAX) {
  return str(text).replace(/\s+/g, " ").trim().slice(0, max).trim();
}

// A relation goes in as an inline tail; "::" would start another attribute, so it is dropped.
export function cleanRelation(text) {
  return cleanLine(str(text).replace(/::/g, " "), 60);
}

const LONE_REF = /^(?:\[\[[^[\]]+\]\]|#\[\[[^[\]]+\]\]|#[^\s#[\]]+|\(\([A-Za-z0-9_-]{9}\)\))$/;

// True when the text is exactly one page or block ref: such a block stands for the page it names.
export const isLoneRef = (text) => LONE_REF.test(cleanLine(text));

// The title the captured block carries: prose, never a lone ref (one gets the time after it), "Note" when empty.
export function captureTitle(title, time = "") {
  const t = cleanLine(title) || "Note";
  return isLoneRef(t) ? `${t} ${time || "note"}`.trim() : t;
}

export const frameName = (title, time) => cleanLine(`${captureTitle(title, time)} ${str(time)}`);

// The relation chips: `rel` first, the rest in their order, no repeats (case aside), at most RELATION_CAP.
export function pushRelation(list, rel, cap = RELATION_CAP) {
  const r = cleanRelation(rel);
  const out = r ? [r] : [];
  for (const x of Array.isArray(list) ? list : []) {
    const c = cleanRelation(x);
    if (!c || out.some((o) => o.toLowerCase() === c.toLowerCase())) continue;
    out.push(c);
    if (out.length >= cap) break;
  }
  return out.slice(0, cap);
}

// A row that makes a new page with the typed title.
export function newPageRow(query) {
  const title = cleanLine(query);
  if (!title || title.startsWith("roam/")) return null;
  return { kind: "page", id: `new:${title.toLowerCase()}`, key: `new:${title.toLowerCase()}`, name: `New page "${title}"`, meta: "Page", title, uid: "", daily: false, create: true, icon: "file-plus" };
}

const lowerTitle = (item) => str(item?.title).toLowerCase();

// Rows for the Target box. Empty query: the last target, today, then recent pages. Typed query: the date row (a word
// like "tomorrow"), then the found pages, then "New page" when no row has exactly that title. Page rows only.
export function targetRows({ query = "", found = [], date = null, last = null, today = null, recent = [], cap = ROW_CAP } = {}) {
  const q = cleanLine(query);
  const out = [];
  const seen = new Set();
  const push = (item) => {
    if (!item || item.kind !== "page" || !item.title || out.length >= cap) return;
    const k = lowerTitle(item);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(item);
  };
  if (!q) {
    push(last);
    if (today?.title) push(pageItem({ uid: today.uid, title: today.title, daily: true }));
    for (const r of Array.isArray(recent) ? recent : []) push(r);
    return out;
  }
  if (date?.title) push(pageItem({ uid: date.uid ?? "", title: date.title, daily: true }));
  if (last && lowerTitle(last).includes(q.toLowerCase())) push(last);
  for (const r of Array.isArray(found) ? found : []) push(r);
  if (!date?.title && !seen.has(q.toLowerCase())) {
    const row = newPageRow(q);
    if (row) {
      if (out.length >= cap) out.pop();
      out.push(row);
    }
  }
  return out;
}

const box = (el) => {
  const b = elementBounds(el);
  return b.every(Number.isFinite) ? b : null;
};
const overlaps = (a, b, gap) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;

export const isCaptureFrame = (el) => el?.type === "frame" && !el.isDeleted && !!el.customData?.plexus?.capture;

// Top-left corner for a new capture frame. Below the lowest earlier capture frame when that spot is free; else to the
// right of everything, top-aligned with the content; (0, 0) on an empty canvas. Linear in the number of elements.
export function captureSlot(elements, { width = FRAME_W, height = FRAME_H, gap = CAPTURE_GAP } = {}) {
  const live = (Array.isArray(elements) ? elements : []).filter((el) => el && !el.isDeleted);
  let all = null;
  let lastCapture = null;
  for (const el of live) {
    const b = box(el);
    if (!b) continue;
    all = all ? [Math.min(all[0], b[0]), Math.min(all[1], b[1]), Math.max(all[2], b[2]), Math.max(all[3], b[3])] : b;
    if (isCaptureFrame(el) && (!lastCapture || b[3] > lastCapture[3])) lastCapture = b;
  }
  if (!all) return { x: 0, y: 0 };
  if (lastCapture) {
    const x = lastCapture[0];
    const y = lastCapture[3] + gap;
    const want = [x, y, x + width, y + height];
    let free = true;
    for (const el of live) {
      const b = box(el);
      if (b && overlaps(want, b, gap / 2)) { free = false; break; }
    }
    if (free) return { x, y };
  }
  return { x: all[2] + gap, y: all[1] };
}

// The named frame of a visual capture, its top-left at `at`.
export function captureFrame({ title, time, at = { x: 0, y: 0 }, relation = "", newId, width = FRAME_W, height = FRAME_H } = {}) {
  if (typeof newId !== "function") return null;
  const x = finite(at?.x) ? at.x : 0;
  const y = finite(at?.y) ? at.y : 0;
  return {
    ...baseElement(String(newId()), "frame", x, y, width, height),
    name: frameName(title, time),
    customData: { plexus: { order: null, capture: { time: str(time), relation: cleanRelation(relation) } } },
  };
}

// The blocks a capture writes, as { string, children } trees.
//   visual: captured = the region block's children (the region string is made by the host); daily = "<Title> ((region))".
//   outline: captured = "<Title>" with Relation:: and Captured:: children; daily = "HH:MM ((block))" with Page::.
export function capturePlan({ kind, title, relation, targetTitle, todayTitle, time }) {
  const name = captureTitle(title, time);
  const rel = cleanRelation(relation);
  const relLine = rel ? [`Relation:: ${rel}`] : [];
  const captured = [...relLine, `Captured:: [[${todayTitle}]]`];
  if (kind === "visual") {
    return {
      title: name,
      capturedChildren: captured,
      daily: (regionUid) => ({ string: `${name} ((${regionUid}))`, children: [...relLine, `Page:: [[${targetTitle}]]`] }),
    };
  }
  return {
    title: name,
    capturedChildren: captured,
    daily: (blockUid) => ({ string: `${time} ((${blockUid}))`, children: [`Page:: [[${targetTitle}]]`] }),
  };
}

// A pulled block (host.pullBlock shape) against what the capture wrote: "gone", "same" or "changed".
export function blockState(pulled, expect) {
  if (!pulled) return "gone";
  if (str(pulled.string) !== str(expect?.string)) return "changed";
  const kids = (Array.isArray(pulled.children) ? pulled.children : []).map((c) => str(c?.string));
  const want = Array.isArray(expect?.children) ? expect.children.map(str) : [];
  if (kids.length !== want.length || kids.some((k, i) => k !== want[i])) return "changed";
  return "same";
}

// What "Undo last capture" compares a frame by: place, size and name (the version can move when Roam saves).
export const frameSig = (frame) => ({ x: frame?.x, y: frame?.y, width: frame?.width, height: frame?.height, name: frame?.name ?? null });

// The capture frame in `elements`: "gone", "same" (same place, size and name, nothing inside it) or "changed".
export function frameState(elements, frameId, sig = null) {
  const list = Array.isArray(elements) ? elements : [];
  const frame = list.find((el) => el?.id === frameId && !el.isDeleted);
  if (!frame) return "gone";
  if (sig) {
    const now = frameSig(frame);
    for (const k of ["x", "y", "width", "height", "name"]) if (now[k] !== sig[k]) return "changed";
  }
  if (list.some((el) => el && !el.isDeleted && el.frameId === frameId)) return "changed";
  return "same";
}

// True when the drawing holds nothing but the capture frame (or nothing at all).
export function onlyFrame(elements, frameId) {
  return (Array.isArray(elements) ? elements : []).every((el) => !el || el.isDeleted || el.id === frameId);
}

// The scene without the frame (bumped to deleted, never mutated).
export function withoutFrame(current, frameId) {
  return (Array.isArray(current) ? current : []).map((el) => (el?.id === frameId && !el.isDeleted ? bump(el, { isDeleted: true }) : el));
}

// What the undo toast says about the pieces it left: ["the daily line", "the frame"] -> "Left the daily line and the frame (edited since)".
export function leftMessage(left) {
  const parts = (Array.isArray(left) ? left : []).filter(Boolean);
  if (!parts.length) return "";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `Left ${list} (edited since)`;
}
