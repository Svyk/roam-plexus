// The page builder behind "Printable layout…": page frames you add beside each other, turn, number and print as one PDF
// where every page keeps its own size and orientation. Pure: no DOM, no Roam, inputs are never changed.
// A page is a frame marked customData.plexus.printPage; the marker is how the builder knows which frames are its own.
import { baseElement, mergePlexusData } from "./embeds.js";
import { bump } from "./elements.js";
import { MM_PER_PX, nextPageNumber, paperDims } from "./print-tools.js";
import { elementBounds, liveElements } from "./scene.js";
import { isMarker, isMarkerTitle } from "./marker-tools.js";

export const PAGE_KEY = "printPage";
export const PAGE_PAPERS = Object.freeze(["a4", "a3", "letter", "legal", "tabloid"]);
export const NUMBERING = Object.freeze(["none", "number", "name"]);
const MAX_PAGES = 400;
const SLOT_TRIES = 200;
const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

export const isPageFrame = (el) => !!el && !el.isDeleted && el.type === "frame" && el.customData?.plexus?.[PAGE_KEY] === true;

// Tags frame props (or an existing element's customData) as a builder page.
export const pageData = (customData) => mergePlexusData(customData, { [PAGE_KEY]: true });

// Pages in reading order: rows from the top, left to right. A page joins a row when it overlaps the row's first page
// vertically by half or more.
export function readingPages(frames) {
  const list = (Array.isArray(frames) ? frames : []).filter(Boolean);
  const byPos = (a, b) => num(a.y) - num(b.y) || num(a.x) - num(b.x) || String(a.id).localeCompare(String(b.id));
  const rows = [];
  for (const f of [...list].sort(byPos)) {
    const top = num(f.y);
    const height = Math.max(0, num(f.height));
    const bottom = top + height;
    const row = rows.find((r) => {
      const overlap = Math.min(bottom, r.bottom) - Math.max(top, r.top);
      const smaller = Math.min(height, r.bottom - r.top);
      return overlap > 0 && (smaller <= 0 || overlap >= smaller / 2);
    });
    if (row) row.items.push(f);
    else rows.push({ top, bottom, items: [f] });
  }
  return rows.flatMap((r) => r.items.sort((a, b) => num(a.x) - num(b.x) || byPos(a, b)));
}

export const pageFrames = (elements) => readingPages(liveElements(elements).filter(isPageFrame));

const overlaps = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

// Where the next page goes beside `ref`: to its right or below it, the same size. A spot another page already holds is
// skipped (the next free spot further on). null when no free spot is found.
export function nextSlot(ref, dir, pages) {
  const w = Math.round(num(ref?.width));
  const h = Math.round(num(ref?.height));
  if (!(w > 0) || !(h > 0)) return null;
  const others = (Array.isArray(pages) ? pages : []).filter(Boolean);
  const right = dir !== "below";
  let box = { x: Math.round(num(ref.x)) + (right ? w : 0), y: Math.round(num(ref.y)) + (right ? 0 : h), width: w, height: h };
  for (let i = 0; i < SLOT_TRIES; i++) {
    const hit = others.find((p) => overlaps(box, p));
    if (!hit) return box;
    box = right ? { ...box, x: Math.round(num(hit.x) + num(hit.width)) } : { ...box, y: Math.round(num(hit.y) + num(hit.height)) };
  }
  return null;
}

// The box of a first page: the paper in pixels, its top left at the top left of everything drawn (or 0, 0).
export function firstPageBox(elements, { paper = "a4", orientation = "portrait" } = {}) {
  const [short, long] = paperDims(paper);
  const landscape = orientation === "landscape";
  const width = Math.round((landscape ? long : short) / MM_PER_PX);
  const height = Math.round((landscape ? short : long) / MM_PER_PX);
  const live = liveElements(elements).filter((el) => !isPageFrame(el) && !isMarker(el) && !isMarkerTitle(el));
  let x = 0;
  let y = 0;
  if (live.length) {
    const b = live.map(elementBounds);
    x = Math.round(Math.min(...b.map((v) => v[0])));
    y = Math.round(Math.min(...b.map((v) => v[1])));
  }
  return { x, y, width, height };
}

// A new page frame element named "Page N" (the next number after the highest in the drawing).
export function makePage(elements, box, newId) {
  const names = liveElements(elements).filter((el) => el.type === "frame").map((el) => el.name);
  const el = baseElement(String(newId()), "frame", box.x, box.y, box.width, box.height);
  el.name = `Page ${nextPageNumber(names, "Page")}`;
  el.customData = pageData(undefined);
  return el;
}

// The page turned a quarter: portrait becomes landscape and back. Its top left stays where it is.
export function rotatePage(page) {
  const w = num(page?.width);
  const h = num(page?.height);
  if (!(w > 0) || !(h > 0)) return null;
  return bump(page, { width: h, height: w });
}

// Every id a page prints, per page: the frame, what is in it by frame id, and what lies completely inside it without
// belonging to any frame (content drawn first and covered with pages later). Bound text follows its shape.
// pages: frames in print order. Returns Map(pageId -> ids[]) with the frame first. One pass over the scene per page set.
export function pageContents(elements, pages) {
  const live = liveElements(elements);
  const list = Array.isArray(pages) ? pages : [];
  const out = new Map(list.map((p) => [p.id, [p.id]]));
  const sets = new Map(list.map((p) => [p.id, new Set([p.id])]));
  const boxes = list.map((p) => ({ id: p.id, b: elementBounds(p) }));
  const skip = (el) => el.type === "frame" || el.type === "magicframe" || isMarker(el) || isMarkerTitle(el);
  const texts = [];
  for (const el of live) {
    if (skip(el)) continue;
    if (el.type === "text" && el.containerId) { texts.push(el); continue; }
    if (el.frameId && sets.has(el.frameId)) { sets.get(el.frameId).add(el.id); continue; }
    if (el.frameId) continue;
    const [x1, y1, x2, y2] = elementBounds(el);
    for (const { id, b } of boxes) {
      if (x1 >= b[0] - 0.5 && y1 >= b[1] - 0.5 && x2 <= b[2] + 0.5 && y2 <= b[3] + 0.5) { sets.get(id).add(el.id); break; }
    }
  }
  for (const t of texts) for (const s of sets.values()) if (s.has(t.containerId)) s.add(t.id);
  for (const [id, set] of sets) out.set(id, [...set]);
  return out;
}

// True when a page holds nothing besides its own frame.
export const isEmptyPage = (contents, page) => (contents.get(page?.id)?.length ?? 0) <= 1;

// The print order and the label under each page. none: position order, no label. number: position order, 1..n.
// name: alphabetical by frame name (numbers read as numbers), labelled with the name. Labels are keyed by frame id.
export function orderPages(pages, mode = "none") {
  const list = readingPages(pages);
  if (mode === "name") {
    const named = [...list].sort((a, b) => collator.compare(String(a.name ?? ""), String(b.name ?? "")) || list.indexOf(a) - list.indexOf(b));
    return { pages: named, labels: new Map(named.map((p, i) => [p.id, String(p.name ?? "").trim() || `Page ${i + 1}`])) };
  }
  return { pages: list, labels: mode === "number" ? new Map(list.map((p, i) => [p.id, String(i + 1)])) : new Map() };
}

// What the strip shows: the pages, how many print, how many are empty. printEmpty keeps empty pages in the print.
export function summarize(elements, { printEmpty = false } = {}) {
  const pages = pageFrames(elements).slice(0, MAX_PAGES);
  if (!pages.length) return { pages, printable: [], empty: 0, contents: new Map() };
  const contents = pageContents(elements, pages);
  const emptyPages = pages.filter((p) => isEmptyPage(contents, p));
  return { pages, printable: printEmpty ? pages : pages.filter((p) => !isEmptyPage(contents, p)), empty: emptyPages.length, contents };
}

// "3 pages", "2 of 3 pages", "No pages yet".
export function pageCountText(summary) {
  const total = summary?.pages?.length ?? 0;
  const shown = summary?.printable?.length ?? 0;
  if (!total) return "No pages yet";
  const word = (n) => `${n} page${n === 1 ? "" : "s"}`;
  return shown === total ? word(total) : `${shown} of ${word(total)}`;
}
