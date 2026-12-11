// The drill list of the suggester: the frames and saved regions of one drawing, under a [[ or (( that picked it.
// createDrillData reads the graph (one query for the drawings, one for the backlink counts per drill, both cached);
// createDrillSession draws the list and owns its keys. link-suggest.js and native-drill.js host it.
import { createRoamHost } from "../host/roam.js";
import { createLru, miniShapes } from "../model/resource-tools.js";
import { matchSegments } from "../model/suggest.js";
import {
  DRAWING_ROWS_QUERY, DRILL_LABEL, USES_OF_Q, buildDrillRows, drawingIndex, drawingsOfRow, drillFilter, filterDrill, frameRegionText,
  refOf, sourceLabel, usesUids,
} from "../model/suggest-drill.js";
import { usesMap } from "../model/browse-anywhere.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const INDEX_MS = 10_000;
const DRILL_MS = 10_000;
const THUMB_W = 96;
const THUMB_EAGER = 24;
const THUMB_AHEAD = 6;
const warn = (what, error) => console.warn(`[plexus] drill ${what} failed`, error);

// `thumbnail(uid, { maxWidth, render })` is the plexus thumbnail call; with render false it reads the cache only.
export function createDrillData({ api, host = null, thumbnail = null, win = globalThis, now = () => Date.now() } = {}) {
  let index = null;
  let indexAt = 0;
  let owned = null;
  const drills = new Map();
  const thumbs = createLru(200);
  const urls = new Set();
  let dead = false;

  const theHost = () => host ?? (owned ??= createRoamHost({ api }));

  function drawings() {
    const t = now();
    if (index && t - indexAt < INDEX_MS) return index;
    let rows = [];
    try { rows = typeof api?.data?.q === "function" ? api.data.q(DRAWING_ROWS_QUERY) : []; } catch (error) { warn("index", error); }
    index = drawingIndex(rows);
    indexAt = t;
    return index;
  }

  // [{ uid, title }] for a suggester row, [] when it is not a drawing or a page that holds one.
  function targets(item) {
    try { return drawingsOfRow(drawings(), item); } catch (error) { warn("targets", error); return []; }
  }

  // Rows for the given drawings. One uses query per drill; the result is kept for a few seconds per set of drawings.
  function load(list) {
    const key = list.map((d) => d.uid).join(",");
    const t = now();
    const hit = drills.get(key);
    if (hit && t - hit.at < DRILL_MS) return hit.value;
    const h = theHost();
    const full = list.map((d) => {
      let drawing = null;
      let regions = [];
      let rev = "";
      try { drawing = h.drawing(d.uid); } catch (error) { warn("drawing", error); }
      try { regions = h.regionsOf(d.uid) ?? []; } catch (error) { warn("regions", error); }
      try { rev = String(h.pullBlock(d.uid)?.editTime ?? ""); } catch { rev = ""; }
      return { uid: d.uid, title: d.title, elements: drawing?.elements ?? [], regions, rev };
    });
    let uses = new Map();
    const uids = usesUids(full);
    if (uids.length && typeof api?.data?.q === "function") {
      try { uses = usesMap(api.data.q(USES_OF_Q, uids)); } catch (error) { warn("uses", error); }
    }
    const value = { rows: buildDrillRows(full, uses), label: sourceLabel(full) };
    drills.set(key, { at: t, value });
    while (drills.size > 12) drills.delete(drills.keys().next().value);
    return value;
  }

  // The block reference for a row. A frame with no region block yet gets one now (the "Frame region" text).
  async function refFor(row) {
    const have = refOf(row);
    if (have) return have;
    const text = frameRegionText(row);
    if (!text) return null;
    const uid = await theHost().createRegion(row.drawingUid, text);
    drills.clear();
    return uid ? `((${uid}))` : null;
  }

  // { url } | { shapes } | null. A saved region reads the cached crop only; a frame draws its contents as a miniature.
  async function thumb(row) {
    const key = `${row.key}|${row.rev}`;
    const hit = thumbs.get(key);
    if (hit !== undefined) return hit;
    let out = null;
    if (row.kind === "dframe") {
      const shapes = miniShapes([row.frame, ...(row.children ?? [])], { width: THUMB_W, height: 64 });
      out = shapes.empty ? null : { shapes };
    } else if (typeof thumbnail === "function") {
      try {
        const blob = await thumbnail(row.regionUid, { maxWidth: THUMB_W * 2, render: false });
        const U = win?.URL ?? globalThis.URL;
        if (blob && U?.createObjectURL && !dead) {
          const url = U.createObjectURL(blob);
          urls.add(url);
          out = { url };
        }
      } catch (error) { warn("thumbnail", error); }
    }
    if (!dead) thumbs.set(key, out);
    return out;
  }

  return {
    drawings, targets, load, refFor, thumb,
    canDrill: (item) => targets(item).length > 0,
    forget() { index = null; drills.clear(); },
    dispose() {
      dead = true;
      const U = win?.URL ?? globalThis.URL;
      for (const url of urls) { try { U?.revokeObjectURL?.(url); } catch { /* already gone */ } }
      urls.clear();
      thumbs.clear();
      drills.clear();
      index = null;
    },
  };
}

// The "Frames and regions" hint that goes on a drillable row and on the row Roam's own list gets.
export function hintLabel(doc, { text = DRILL_LABEL } = {}) {
  const span = doc.createElement("span");
  span.className = "plexus-drill-hint";
  span.setAttribute("aria-hidden", "true");
  span.textContent = `${text} ▸`;
  return span;
}

function drawThumb(doc, box, thumb) {
  if (!thumb) { box.setAttribute("data-state", "none"); return; }
  box.setAttribute("data-state", "ready");
  if (thumb.url) {
    const img = doc.createElement("img");
    img.className = "plexus-drill-img";
    img.alt = "";
    img.decoding = "async";
    img.src = thumb.url;
    box.append(img);
    return;
  }
  const s = thumb.shapes;
  const make = (tag) => (doc.createElementNS ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag));
  const svg = make("svg");
  svg.setAttribute("viewBox", `0 0 ${s.width} ${s.height}`);
  svg.setAttribute("class", "plexus-drill-svg");
  svg.setAttribute("aria-hidden", "true");
  for (const shape of s.shapes) {
    const el = make(shape.tag);
    for (const [k, v] of Object.entries(shape.attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  box.append(svg);
}

// A popup list of drill rows. `place(root)` positions it. `onPick(ref, row)` gets the block reference text,
// `onBack()` is Left or Backspace with an empty filter, `onClose()` is Escape, and `onGone()` is the typed text leaving the base.
export function createDrillSession({ doc, view = doc?.defaultView, data, targets, base = "", zIndex = 1010, place, onPick, onBack, onClose, onGone, toast = null }) {
  const { rows: all, label } = data.load(targets);
  let filtered = all.slice();
  let filter = "";
  let active = 0;
  let busy = false;
  let dead = false;
  let lastMouse = null;
  const shown = [];

  const root = doc.createElement("div");
  root.className = "rm-autocomplete__results bp3-elevation-3 plexus-portal plexus-suggest plexus-drill";
  root.setAttribute("role", "listbox");
  root.setAttribute("aria-label", `${label}, frames and regions`);
  root.style.zIndex = String(zIndex);
  root.addEventListener("pointerdown", (e) => e.stopPropagation());
  root.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
  root.addEventListener("click", (e) => e.stopPropagation());
  const main = doc.createElement("div");
  main.className = "rm-autocomplete__results-main";
  const head = doc.createElement("div");
  head.className = "plexus-picker-header plexus-drill-head";
  const back = doc.createElement("span");
  back.className = "plexus-drill-back";
  back.textContent = "◂ Back";
  back.setAttribute("title", "Left arrow or Backspace");
  back.addEventListener("click", (e) => { e.stopPropagation(); if (!dead) onBack?.(); });
  const headText = doc.createElement("span");
  headText.className = "plexus-drill-title";
  headText.textContent = `${label} · ${DRILL_LABEL.toLowerCase()}`;
  head.append(back, headText);
  const scroll = doc.createElement("div");
  scroll.className = "rm-autocomplete__results-scroll";
  main.append(head, scroll);
  root.append(main);
  doc.body.append(root);

  const loadThumbAt = (i) => {
    const rec = shown[i];
    if (!rec || rec.state) return;
    rec.state = "loading";
    Promise.resolve(data.thumb(rec.row)).then((t) => {
      if (dead) return;
      rec.state = "done";
      drawThumb(doc, rec.box, t);
    }, () => { rec.state = "done"; rec.box.setAttribute("data-state", "none"); });
  };
  const loadAround = (i) => {
    for (let k = Math.max(0, i - THUMB_AHEAD); k <= Math.min(shown.length - 1, i + THUMB_AHEAD); k++) loadThumbAt(k);
  };

  const setActive = (i, scrollTo) => {
    active = i;
    shown.forEach((rec, k) => {
      rec.node.setAttribute("aria-selected", k === i ? "true" : "false");
      rec.node.className = k === i ? "dont-unfocus-block plexus-drill-row is-active" : "dont-unfocus-block plexus-drill-row";
    });
    if (scrollTo) shown[i]?.node.scrollIntoView?.({ block: "nearest" });
    loadAround(i);
  };

  const segs = (parent, text) => {
    for (const s of matchSegments(text, filter)) {
      const span = doc.createElement("span");
      if (s.match) span.className = "rm-search-match";
      span.textContent = s.text;
      parent.append(span);
    }
  };

  async function pick(row) {
    if (busy || dead || !row) return;
    busy = true;
    try {
      const ref = await data.refFor(row);
      if (dead) return;
      if (!ref) { toast?.("Could not make a region for that frame"); busy = false; return; }
      onPick?.(ref, row);
    } catch (error) {
      warn("pick", error);
      busy = false;
      toast?.("Could not make a region for that frame");
    }
  }

  function render() {
    scroll.replaceChildren?.();
    shown.length = 0;
    if (!filtered.length) {
      const row = doc.createElement("div");
      row.className = "plexus-drill-empty";
      row.textContent = all.length ? "No frames or regions match." : "No frames or saved regions in this drawing.";
      scroll.append(row);
    }
    filtered.forEach((row, k) => {
      const node = doc.createElement("div");
      node.className = "dont-unfocus-block plexus-drill-row";
      node.setAttribute("role", "option");
      node.setAttribute("aria-selected", "false");
      node.setAttribute("aria-label", row.aria);
      node.setAttribute("title", row.aria);
      const inner = doc.createElement("div");
      inner.className = "rm-autocomplete-result plexus-drill-main";
      const box = doc.createElement("span");
      box.className = "plexus-drill-thumb";
      box.setAttribute("data-state", "loading");
      box.setAttribute("aria-hidden", "true");
      const text = doc.createElement("span");
      text.className = "plexus-drill-text";
      const name = doc.createElement("span");
      name.className = "plexus-drill-name";
      segs(name, row.name);
      const badge = doc.createElement("span");
      badge.className = `plexus-drill-badge plexus-drill-badge--${row.kind}`;
      badge.textContent = row.badge;
      text.append(name, badge);
      inner.append(box, text);
      node.append(inner);
      const sub = [row.where, row.note].filter(Boolean).join(" · ");
      if (sub) {
        const line = doc.createElement("div");
        line.className = "plexus-drill-note";
        line.textContent = sub;
        text.append(line);
      }
      node.addEventListener("mousemove", (e) => {
        if (lastMouse && lastMouse[0] === e.clientX && lastMouse[1] === e.clientY) return;
        lastMouse = [e.clientX, e.clientY];
        setActive(k, false);
      });
      node.addEventListener("click", (e) => { e.stopPropagation(); pick(row); });
      scroll.append(node);
      shown.push({ node, box, row, state: "" });
    });
    for (let k = 0; k < Math.min(shown.length, THUMB_EAGER); k++) loadThumbAt(k);
    setActive(Math.min(active, Math.max(shown.length - 1, 0)), false);
    place?.(root);
  }

  const onWinResize = () => { if (!dead) place?.(root); };
  const onWinScroll = (e) => { if (!dead && !(e?.target && root.contains?.(e.target))) place?.(root); };
  const onWinWheel = (e) => { if (!dead && !(e?.target && root.contains?.(e.target))) onClose?.(); };
  view?.addEventListener?.("resize", onWinResize);
  view?.addEventListener?.("scroll", onWinScroll, true);
  view?.addEventListener?.("wheel", onWinWheel, { capture: true, passive: true });
  render();

  return {
    root,
    count: () => filtered.length,
    // The typed text is the base the drill opened on plus the filter. Returns false when the base was edited away.
    setQuery(query) {
      if (dead) return false;
      const next = drillFilter(base, query);
      if (next == null) { onGone?.(); return false; }
      if (next === filter) return true;
      filter = next;
      filtered = filterDrill(all, filter);
      active = 0;
      render();
      return true;
    },
    // true when the key was ours: the caller stops it. Left and Backspace go back only on an empty filter.
    key(e, { empty = filter === "" } = {}) {
      if (dead || busy) return !!busy && (e.key === "Enter" || e.key === "Tab" || e.key === "Escape");
      const bare = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
      const ctrl = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
      if ((bare && e.key === "ArrowDown") || (ctrl && e.key === "n")) { if (shown.length) setActive((active + 1) % shown.length, true); return true; }
      if ((bare && e.key === "ArrowUp") || (ctrl && e.key === "p")) { if (shown.length) setActive((active - 1 + shown.length) % shown.length, true); return true; }
      if (bare && (e.key === "Enter" || e.key === "Tab")) { pick(filtered[active]); return true; }
      if (bare && e.key === "Escape") { onClose?.(); return true; }
      if (bare && empty && (e.key === "ArrowLeft" || e.key === "Backspace")) { onBack?.(); return true; }
      return false;
    },
    destroy() {
      if (dead) return;
      dead = true;
      view?.removeEventListener?.("resize", onWinResize);
      view?.removeEventListener?.("scroll", onWinScroll, true);
      view?.removeEventListener?.("wheel", onWinWheel, true);
      root.remove();
      shown.length = 0;
    },
  };
}
