// Screen rects of the controls an embed card must not cover: Excalidraw's own panels and Plexus's floating panels.

const EXCALIDRAW_HOLES = [
  ".App-menu_top > *",
  ".App-toolbar",
  ".layer-ui__wrapper__footer-left",
  ".layer-ui__wrapper__footer-right",
  ".App-menu__left",
  ".layer-ui__wrapper .Island",
];
const PLEXUS_HOLES = [".plexus-toolbar", ".plexus-minimap", ".plexus-crumbs-nav", ".plexus-crumbs", ".plexus-flip-toggle"];

function visibleRect(win, el) {
  let r;
  try { r = el.getBoundingClientRect(); } catch { return null; }
  if (!r) return null;
  const w = r.right - r.left;
  const h = r.bottom - r.top;
  if (!(w > 0) || !(h > 0)) return null;
  try {
    const cs = win?.getComputedStyle?.(el);
    if (cs && (cs.display === "none" || cs.visibility === "hidden")) return null;
  } catch { /* style unreadable: keep the rect */ }
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

function collect(root, selectors, win, out, seen) {
  if (!root?.querySelectorAll) return;
  for (const sel of selectors) {
    let list;
    try { list = root.querySelectorAll(sel); } catch { continue; }
    for (const el of list || []) {
      if (seen.has(el)) continue;
      seen.add(el);
      const r = visibleRect(win, el);
      if (r) out.push(r);
    }
  }
}

// Read once per placement pass. `outer` holds the Excalidraw UI; Plexus portals hang off the document.
export function uiHoles(doc, outer) {
  const out = [];
  const seen = new Set();
  const win = doc?.defaultView;
  collect(outer, EXCALIDRAW_HOLES, win, out, seen);
  collect(doc, PLEXUS_HOLES, win, out, seen);
  return out;
}

const num = (v) => Math.round(v * 100) / 100;

// Card screen rect {left, top, width, height} (unscaled card size times zoom) -> a clip-path that cuts every hole out.
// `inset` is the canvas clip as local [top, right, bottom, left]. Coordinates are card-local (divided by zoom).
// Returns null when no hole meets the visible part of the card.
export function holeClip(rect, holes, zoom = 1, inset = [0, 0, 0, 0]) {
  if (!rect || !holes?.length) return null;
  const z = zoom > 0 ? zoom : 1;
  const w = rect.width / z;
  const h = rect.height / z;
  const [it, ir, ib, il] = inset;
  const vis = { l: il, t: it, r: w - ir, b: h - ib };
  if (!(vis.r > vis.l) || !(vis.b > vis.t)) return null;
  const cuts = [];
  for (const hole of holes) {
    const l = Math.max(vis.l, (hole.left - rect.left) / z);
    const t = Math.max(vis.t, (hole.top - rect.top) / z);
    const r = Math.min(vis.r, (hole.right - rect.left) / z);
    const b = Math.min(vis.b, (hole.bottom - rect.top) / z);
    if (r > l && b > t) cuts.push({ l, t, r, b });
  }
  if (!cuts.length) return null;
  const sub = (c) => `M${num(c.l)} ${num(c.t)}H${num(c.r)}V${num(c.b)}H${num(c.l)}Z`;
  return `path(evenodd, "${sub(vis)}${cuts.map(sub).join("")}")`;
}
