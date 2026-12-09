// Selection and view helpers for the "view" command pack. Pure: no DOM, no Roam, nothing here mutates its input.
import { commonBounds, liveElements } from "./scene.js";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 30;

const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
export const clampZoom = (z) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, num(z, 1)));
const isFrame = (el) => el?.type === "frame" || el?.type === "magicframe";

// Unlocked, live elements a selection command may pick. Bound text is left out: it follows its container.
export const pickable = (elements) => liveElements(elements).filter((el) => !el.locked && !(el.type === "text" && el.containerId));

const PLURAL = {
  rectangle: "Rectangles", ellipse: "Ellipses", diamond: "Diamonds", arrow: "Arrows", line: "Lines", freedraw: "Drawings",
  text: "Text", image: "Images", frame: "Frames", magicframe: "Magic frames", embeddable: "Embeds", iframe: "Embeds",
};
export const typeLabel = (type) => PLURAL[type] ?? `${String(type)}s`;

// [{ type, count, label }] for the pickable elements, most common first. `scopeIds` limits the candidates.
export function typeCounts(elements, scopeIds = null) {
  const counts = new Map();
  for (const el of pickable(elements)) {
    if (scopeIds && !scopeIds.has(el.id)) continue;
    counts.set(el.type, (counts.get(el.type) ?? 0) + 1);
  }
  return [...counts].map(([type, count]) => ({ type, count, label: `${typeLabel(type)} (${count})` })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type));
}

export function idsOfType(elements, type, scopeIds = null) {
  return pickable(elements).filter((el) => el.type === type && (!scopeIds || scopeIds.has(el.id))).map((el) => el.id);
}

export const SIMILAR_PROPS = [
  { key: "type", label: "Same type" },
  { key: "stroke", label: "Same stroke colour" },
  { key: "background", label: "Same background colour" },
  { key: "strokeWidth", label: "Same stroke width" },
  { key: "strokeStyle", label: "Same stroke style" },
  { key: "fill", label: "Same fill pattern" },
  { key: "fontSize", label: "Same font size" },
  { key: "frame", label: "In the same frame" },
];
export const DEFAULT_SIMILAR = ["type", "stroke", "background"];

const colour = (v) => String(v ?? "").toLowerCase();
const SAME = {
  type: (a, b) => a.type === b.type,
  stroke: (a, b) => colour(a.strokeColor) === colour(b.strokeColor),
  background: (a, b) => colour(a.backgroundColor) === colour(b.backgroundColor),
  strokeWidth: (a, b) => a.strokeWidth === b.strokeWidth,
  strokeStyle: (a, b) => a.strokeStyle === b.strokeStyle,
  fill: (a, b) => a.fillStyle === b.fillStyle,
  fontSize: (a, b) => a.fontSize === b.fontSize,
  frame: (a, b) => (a.frameId ?? null) === (b.frameId ?? null),
};

// Ids of every pickable element that matches `ref` on all `props` (the reference itself included).
export function similarIds(elements, ref, props = DEFAULT_SIMILAR, scopeIds = null) {
  if (!ref) return [];
  const checks = (props ?? []).map((p) => SAME[p]).filter(Boolean);
  return pickable(elements).filter((el) => (!scopeIds || scopeIds.has(el.id)) && checks.every((fn) => fn(ref, el))).map((el) => el.id);
}

// Every pickable element that is not in `selected` (a Set or array of ids). Bound text follows its container.
export function invertIds(elements, selected) {
  const sel = new Set(selected ?? []);
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  for (const id of [...sel]) { const el = byId.get(id); if (el?.type === "text" && el.containerId) sel.add(el.containerId); }
  return pickable(elements).filter((el) => !sel.has(el.id)).map((el) => el.id);
}

const bindingIds = (el) => [el.startBinding?.elementId, el.endBinding?.elementId].filter(Boolean);

// The whole diagram reachable from `startIds` through arrow bindings, in both directions. Locked elements and bound
// text are not returned; a bound label stands for its container.
export function connectedIds(elements, startIds) {
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const arrows = live.filter((el) => el.type === "arrow" || el.type === "line");
  const seen = new Set();
  const queue = [];
  const visit = (id) => {
    const el = byId.get(id);
    if (!el || seen.has(id)) return;
    if (el.type === "text" && el.containerId) return visit(el.containerId);
    seen.add(id);
    queue.push(el);
  };
  for (const id of startIds ?? []) visit(id);
  while (queue.length) {
    const el = queue.shift();
    if (el.type === "arrow" || el.type === "line") bindingIds(el).forEach(visit);
    else for (const a of arrows) if (bindingIds(a).includes(el.id)) visit(a.id);
  }
  return [...seen].filter((id) => !byId.get(id).locked);
}

export function frameChildIds(elements, frameIds) {
  const wanted = new Set(frameIds ?? []);
  return pickable(elements).filter((el) => wanted.has(el.frameId)).map((el) => el.id);
}

// Free text plus the containers (and arrows) that carry a label, so the selection holds what Excalidraw can select.
export function textIds(elements) {
  const live = liveElements(elements);
  const out = new Set();
  for (const el of live) {
    if (el.type !== "text" || el.locked) continue;
    const container = el.containerId ? live.find((c) => c.id === el.containerId) : null;
    if (container) { if (!container.locked) out.add(container.id); } else out.add(el.id);
  }
  return [...out];
}

// zoom + scroll that fit `bounds` ({ minX, minY, maxX, maxY }) into the canvas with `padding` px around it.
export function fitView(bounds, canvas, padding = 40, maxZoom = Infinity) {
  const w = num(canvas?.width, 0);
  const h = num(canvas?.height, 0);
  if (!bounds || ![bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  const pad = Math.max(0, num(padding, 0));
  const bw = Math.max(0, bounds.maxX - bounds.minX);
  const bh = Math.max(0, bounds.maxY - bounds.minY);
  const fits = [];
  if (bw > 0) fits.push(Math.max(1, w - 2 * pad) / bw);
  if (bh > 0) fits.push(Math.max(1, h - 2 * pad) / bh);
  const zoom = clampZoom(Math.min(fits.length ? Math.min(...fits) : 1, Number.isFinite(maxZoom) && maxZoom > 0 ? maxZoom : Infinity));
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return { zoom, scrollX: w / 2 / zoom - cx, scrollY: h / 2 / zoom - cy };
}

export function boundsOf(elements) {
  const b = commonBounds(elements);
  return b ? { minX: b[0], minY: b[1], maxX: b[2], maxY: b[3] } : null;
}

// New zoom with the scene point at the canvas centre kept where it is. State: { zoom: { value }, scrollX, scrollY, width, height }.
export function zoomAboutCenter(state, newZoom) {
  const old = clampZoom(state?.zoom?.value);
  const zoom = clampZoom(newZoom);
  const w = num(state?.width, 0);
  const h = num(state?.height, 0);
  const sx = num(state?.scrollX, 0);
  const sy = num(state?.scrollY, 0);
  const cx = w / 2 / old - sx;
  const cy = h / 2 / old - sy;
  return { zoom: { value: zoom }, scrollX: w / 2 / zoom - cx, scrollY: h / 2 / zoom - cy };
}

export function gridPatch({ size, step, show }) {
  const s = Math.round(num(size, 20));
  const t = Math.round(num(step, 5));
  if (s < 1 || s > 1000 || t < 1 || t > 50) return null;
  return { gridSize: s, gridStep: t, gridModeEnabled: !!show };
}

// The currentItem* defaults that match one element.
export function stylePatch(el) {
  if (!el) return null;
  const out = {
    currentItemStrokeColor: el.strokeColor, currentItemBackgroundColor: el.backgroundColor, currentItemFillStyle: el.fillStyle,
    currentItemStrokeWidth: el.strokeWidth, currentItemStrokeStyle: el.strokeStyle, currentItemRoughness: el.roughness,
    currentItemOpacity: el.opacity,
  };
  if (el.type === "text") {
    out.currentItemFontFamily = el.fontFamily;
    out.currentItemFontSize = el.fontSize;
    out.currentItemTextAlign = el.textAlign;
  } else if (el.type === "rectangle" || el.type === "diamond" || el.type === "ellipse" || el.type === "line" || el.type === "arrow") {
    out.currentItemRoundness = el.roundness ? "round" : "sharp";
  }
  if (el.type === "arrow") {
    out.currentItemStartArrowhead = el.startArrowhead ?? null;
    out.currentItemEndArrowhead = el.endArrowhead ?? null;
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

export { isFrame };
