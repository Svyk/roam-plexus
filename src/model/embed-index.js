// Which drawings show which block or page. Built from the drawings' scenes (customData.plexus.embed on a card), cached
// per drawing by its hash, and read by the outline marks. Everything here is lazy: the caller decides when to refresh,
// and a refresh walks the drawings a few at a time so the page stays free.
import { parseEmbedRef } from "./embeds.js";
import { liveElements } from "./scene.js";
import { nameOfDrawing } from "./drawing-name.js";
import { backOf } from "./flip-card.js";
import { canCarry } from "./link-tools.js";
import { frontLabel } from "./card-order.js";
import { notesBlockOf } from "./card-tools.js";

export const NOTES_UID_CAP = 500;

const CHUNK = 8;
const TTL_MS = 60000;

// Cards in a scene that show a block, a page uid or a page title: [{ elementId, uid?, title? }].
export function embedsInScene(elements) {
  const out = [];
  for (const el of liveElements(elements)) {
    const raw = el?.customData?.plexus?.embed;
    if (typeof raw !== "string") continue;
    const ref = parseEmbedRef(raw);
    if (ref?.kind === "block") out.push({ elementId: el.id, uid: ref.uid });
    else if (ref?.kind === "page") out.push({ elementId: el.id, title: ref.title });
  }
  return out;
}

// Shapes whose back is a block: [{ elementId, uid, label }]. A shape counts once; bound text counts as its shape.
export function backsInScene(elements, { pull = null } = {}) {
  const all = Array.isArray(elements) ? elements : [];
  const out = [];
  for (const el of all) {
    if (!el || el.isDeleted || !canCarry(el) || (el.type === "text" && el.containerId)) continue;
    const back = backOf(all, el, { pull });
    if ((back?.kind === "note" || (back?.kind === "drawing" && !el.customData?.plexus?.embed)) && typeof back.uid === "string" && back.uid) {
      out.push({ elementId: el.id, uid: back.uid, label: frontLabel(all, el, undefined, { pull }) });
    }
  }
  return out;
}

// The uids under a drawing's Notes block (the block itself and every descendant), at most `cap`.
export function notesUidsOf(host, drawingUid, cap = NOTES_UID_CAP) {
  const out = [];
  let top = null;
  try { top = notesBlockOf(host.pullBlock(drawingUid)?.children ?? []); } catch { top = null; }
  if (!top?.uid) return out;
  const queue = [top.uid];
  for (let i = 0; i < queue.length && out.length < cap; i += 1) {
    const uid = queue[i];
    out.push(uid);
    let kids = [];
    try { kids = host.pullBlock(uid)?.children ?? []; } catch { kids = []; }
    for (const k of kids) if (k?.uid && queue.length < cap * 2) queue.push(k.uid);
  }
  return out;
}

const lower = (title) => String(title ?? "").trim().toLowerCase();

// listDrawings() -> [{ uid, pageTitle? }]. host reads one drawing (drawing(uid) with elements and hash), the name and
// a page title's uid. wait() yields between chunks (the caller passes an idle callback); tests pass a resolved promise.
export function createEmbedIndex({
  host, listDrawings, parseScene = embedsInScene, parseBacks = backsInScene, readNotes = (h, uid) => notesUidsOf(h, uid), now = () => Date.now(), wait = () => Promise.resolve(), ttlMs = TTL_MS, chunk = CHUNK,
} = {}) {
  const cache = new Map();
  let byUid = new Map();
  let byTitle = new Map();
  let byBack = new Map();
  let byNotes = new Map();
  let lastAt = -Infinity;
  let running = null;
  let again = false;
  let disposed = false;
  const listeners = new Set();

  const nameOf = (uid, fallback) => {
    try { return nameOfDrawing((u) => host.pullBlock(u), uid) || fallback || "Drawing"; } catch { return fallback || "Drawing"; }
  };
  const pageUidOf = (title) => {
    try { return host?.pageUidByTitle?.(title) ?? null; } catch { return null; }
  };

  const rebuild = () => {
    const uids = new Map();
    const titles = new Map();
    const add = (map, key, row) => {
      const list = map.get(key);
      if (list) list.push(row); else map.set(key, [row]);
    };
    const backs = new Map();
    const notes = new Map();
    const resolved = new Map();
    for (const [drawingUid, item] of cache) {
      for (const b of item.backs ?? []) add(backs, b.uid, { drawingUid, elementId: b.elementId, drawingName: item.name, role: "back", label: b.label ?? "" });
      for (const uid of item.notes ?? []) add(notes, uid, { drawingUid, elementId: null, drawingName: item.name, role: "notes", label: "" });
      for (const e of item.entries) {
        const row = { drawingUid, elementId: e.elementId, drawingName: item.name, role: "card", label: e.label ?? "" };
        if (e.uid) { add(uids, e.uid, row); continue; }
        const key = lower(e.title);
        if (!resolved.has(key)) resolved.set(key, pageUidOf(e.title));
        const pageUid = resolved.get(key);
        if (pageUid) add(uids, pageUid, row);
        add(titles, key, row);
      }
    }
    byUid = uids;
    byTitle = titles;
    byBack = backs;
    byNotes = notes;
  };

  const pass = async () => {
    let list = [];
    try { list = listDrawings?.() ?? []; } catch { list = []; }
    const seen = new Set();
    for (let i = 0; i < list.length; i += 1) {
      if (disposed) return;
      if (i > 0 && i % chunk === 0) await wait();
      const row = list[i];
      seen.add(row.uid);
      let d = null;
      try { d = host.drawing(row.uid); } catch { d = null; }
      const hash = d?.hash ?? null;
      const prior = cache.get(row.uid);
      const name = nameOf(row.uid, row.pageTitle);
      if (prior && hash != null && prior.hash === hash) { prior.name = name; continue; }
      let entries = [];
      let backs = [];
      let notes = [];
      if (d && Array.isArray(d.elements)) {
        try { entries = parseScene(d.elements); } catch { entries = []; }
        try { backs = parseBacks(d.elements, { pull: (uid) => host.pullBlock(uid) }); } catch { backs = []; }
        if (entries.length) {
          try {
            const byId = new Map(d.elements.map((el) => [el?.id, el]));
            entries = entries.map((e) => ({ ...e, label: frontLabel(d.elements, byId.get(e.elementId), undefined, { pull: (uid) => host.pullBlock(uid) }) }));
          } catch { /* labels are optional */ }
        }
      }
      try { notes = d ? readNotes(host, row.uid) : []; } catch { notes = []; }
      cache.set(row.uid, { hash, name, entries, backs, notes });
    }
    for (const uid of [...cache.keys()]) if (!seen.has(uid)) cache.delete(uid);
    rebuild();
    lastAt = now();
    for (const cb of [...listeners]) {
      try { cb(); } catch (error) { console.warn("[plexus] embed index listener failed", error); }
    }
  };

  // One refresh at a time; a call that arrives during one asks for a second pass after it.
  const refresh = () => {
    if (disposed) return Promise.resolve();
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        do { again = false; await pass(); } while (again && !disposed);
      } catch (error) {
        console.warn("[plexus] embed index failed", error);
      } finally { running = null; }
    })();
    return running;
  };

  return {
    refresh,
    // True when the last refresh is older than the time limit (or there was none).
    stale: () => now() - lastAt >= ttlMs,
    // A drawing changed: forget its hash so the next refresh reads it again.
    invalidate(uid) { cache.delete(uid); },
    lookup: (uid) => byUid.get(uid) ?? [],
    lookupTitle: (title) => byTitle.get(lower(title)) ?? [],
    // The shapes whose back is this block, and the drawing whose Notes tree holds it.
    lookupBack: (uid) => byBack.get(uid) ?? [],
    lookupNotes: (uid) => byNotes.get(uid) ?? [],
    // Every place a block shows up: cards, backs, notes. What the flip layer's "Used in" list reads.
    lookupAll: (uid) => [...(byUid.get(uid) ?? []), ...(byBack.get(uid) ?? []), ...(byNotes.get(uid) ?? [])],
    size: () => byUid.size + byTitle.size + byBack.size + byNotes.size,
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    dispose() { disposed = true; listeners.clear(); cache.clear(); byUid = new Map(); byTitle = new Map(); byBack = new Map(); byNotes = new Map(); },
  };
}

// One row per drawing, first card first: [{ drawingUid, drawingName, elementId }].
export function byDrawing(rows) {
  const seen = new Map();
  for (const row of rows ?? []) if (!seen.has(row.drawingUid)) seen.set(row.drawingUid, row);
  return [...seen.values()];
}

const DRAWINGS_QUERY = `[:find ?u ?pt :where [?b :block/string ?s] (or [(clojure.string/starts-with? ?s "{{[[excalidraw]]}}")] [(clojure.string/starts-with? ?s "{{excalidraw}}")]) [?b :block/uid ?u] [?b :block/page ?p] [?p :node/title ?pt]]`;

// A listDrawings for createEmbedIndex: every drawing block in the graph.
export function drawingLister(api) {
  return () => {
    const rows = api?.data?.q?.(DRAWINGS_QUERY) ?? [];
    return rows.map((r) => ({ uid: r[0], pageTitle: r[1] ?? "" }));
  };
}
