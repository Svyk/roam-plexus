// Screen rects of the controls an embed card must not cover: Excalidraw's own panels and Plexus's floating panels.

// Visible controls only. Layout wrappers that span empty space (.App-menu_top, the footer rows) are never listed.
const EXCALIDRAW_HOLES = [
  ".App-toolbar",
  ".App-menu_top__left",
  ".layer-ui__wrapper__top-right",
  ".App-menu_top > .Island",
  ".App-menu_top > button",
  ".zoom-actions",
  ".undo-redo-buttons",
  ".help-icon",
  ".App-menu__left",
  ".layer-ui__wrapper .Island",
];
const PLEXUS_HOLES = [".plexus-toolbar", ".plexus-minimap", ".plexus-crumbs-nav", ".plexus-crumbs", ".plexus-flip-toggle", ".plexus-study-bar"];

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

// True when the mark's screen rect {left, top, right, bottom} overlaps any hole.
export function inHole(rect, holes) {
  if (!rect || !holes?.length) return false;
  for (const h of holes) {
    if (rect.right > h.left && rect.left < h.right && rect.bottom > h.top && rect.top < h.bottom) return true;
  }
  return false;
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
  const xs = [...new Set([vis.l, vis.r, ...cuts.flatMap((c) => [c.l, c.r])])].sort((a, b) => a - b);
  const ys = [...new Set([vis.t, vis.b, ...cuts.flatMap((c) => [c.t, c.b])])].sort((a, b) => a - b);
  // Cells of the split grid that no hole covers, merged along each row, then down identical neighbouring rows.
  const covered = (x0, x1, y0, y1) => cuts.some((c) => c.l <= x0 && c.r >= x1 && c.t <= y0 && c.b >= y1);
  const strips = [];
  for (let i = 0; i < ys.length - 1; i += 1) {
    const runs = [];
    for (let k = 0; k < xs.length - 1; k += 1) {
      if (covered(xs[k], xs[k + 1], ys[i], ys[i + 1])) continue;
      const last = runs[runs.length - 1];
      if (last && last[1] === xs[k]) last[1] = xs[k + 1];
      else runs.push([xs[k], xs[k + 1]]);
    }
    for (const [l, r] of runs) {
      const above = strips.find((s) => s.b === ys[i] && s.l === l && s.r === r);
      if (above) above.b = ys[i + 1];
      else strips.push({ l, r, t: ys[i], b: ys[i + 1] });
    }
  }
  if (!strips.length) return 'path("M0 0H0V0Z")';
  const sub = (c) => `M${num(c.l)} ${num(c.t)}H${num(c.r)}V${num(c.b)}H${num(c.l)}Z`;
  return `path("${strips.map(sub).join("")}")`;
}
