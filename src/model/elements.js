import { baseElement } from "./embeds.js";
import { computeBoundTextPosition } from "./arrange.js";
import { commonBounds, liveElements } from "./scene.js";

// Element helpers for command packs. Pure: no DOM, no Roam. Excalidraw only notices a change when the element object
// is new and its version grew, so every change goes through bump().
export const nonce = () => Math.floor(Math.random() * 2 ** 31);

export function bump(el, patch = {}, now = Date.now()) {
  return { ...el, ...patch, version: (el.version || 0) + 1, versionNonce: nonce(), updated: now };
}

export const removeElement = (el) => bump(el, { isDeleted: true });

export const isLinear = (el) => el?.type === "line" || el?.type === "arrow";
export const isFreedraw = (el) => el?.type === "freedraw";
export const isTextEl = (el) => el?.type === "text";
export const isContainer = (el) => el?.type === "rectangle" || el?.type === "ellipse" || el?.type === "diamond";
export const isFrameLike = (el) => el?.type === "frame" || el?.type === "magicframe";
export const isImage = (el) => el?.type === "image";

export function boundTextOf(elements, container) {
  if (!container) return null;
  return liveElements(elements).find((el) => el.type === "text" && el.containerId === container.id) ?? null;
}

export function containerOf(elements, text) {
  if (!text?.containerId) return null;
  return liveElements(elements).find((el) => el.id === text.containerId) ?? null;
}

const outerGroup = (el) => (el.groupIds?.length ? el.groupIds[el.groupIds.length - 1] : null);

// Ids grown to whole groups (the outermost group of each selected element) and to the bound text of selected
// containers and arrows. Deleted elements are never included.
export function expandSelection(elements, ids, { groups = true, boundText = true } = {}) {
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const out = new Set();
  for (const id of ids || []) if (byId.has(id)) out.add(id);
  if (groups) {
    const wanted = new Set();
    for (const id of [...out]) {
      const g = outerGroup(byId.get(id));
      if (g) wanted.add(g);
    }
    if (wanted.size) for (const el of live) if (el.groupIds?.some((g) => wanted.has(g))) out.add(el.id);
  }
  if (boundText) {
    for (const el of live) if (el.type === "text" && el.containerId && out.has(el.containerId)) out.add(el.id);
  }
  return out;
}

const boundsRect = (elements) => {
  const b = commonBounds(elements);
  if (!b) return null;
  const [minX, minY, maxX, maxY] = b;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
};

// The selection as movable units: a group is one unit, a container with its bound text is one unit, anything else
// stands alone. Units come in scene order of their first element.
export function selectionUnits(elements, ids) {
  const live = liveElements(elements);
  const picked = expandSelection(live, ids, { groups: true, boundText: true });
  const order = new Map(live.map((el, i) => [el.id, i]));
  const byId = new Map(live.map((el) => [el.id, el]));
  const merged = new Map();
  for (const el of live) {
    if (!picked.has(el.id)) continue;
    const owner = el.type === "text" && el.containerId && picked.has(el.containerId) ? byId.get(el.containerId) : el;
    const key = outerGroup(owner) ? `g:${outerGroup(owner)}` : `c:${owner.id}`;
    if (!merged.has(key)) merged.set(key, []);
    merged.get(key).push(el);
  }
  const units = [];
  for (const list of merged.values()) {
    list.sort((a, b) => order.get(a.id) - order.get(b.id));
    units.push({ ids: list.map((el) => el.id), elements: list, bounds: boundsRect(list) });
  }
  units.sort((a, b) => order.get(a.ids[0]) - order.get(b.ids[0]));
  return units.filter((u) => u.bounds);
}

export const absPoints = (el) => (Array.isArray(el?.points) ? el.points.map(([px, py]) => [(el.x || 0) + px, (el.y || 0) + py]) : []);

// Patch for the absolute scene points: x and y move to the first point so points[0] is [0, 0].
export function withAbsPoints(el, pts) {
  const [x, y] = pts[0];
  const points = pts.map(([px, py]) => [px - x, py - y]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { x, y, points, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

export function rotatePoint([x, y], [cx, cy], angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [(x - cx) * cos - (y - cy) * sin + cx, (x - cx) * sin + (y - cy) * cos + cy];
}

export const centerOf = (el) => [(el.x || 0) + (el.width || 0) / 2, (el.y || 0) + (el.height || 0) / 2];

export const translate = (el, dx, dy) => bump(el, { x: (el.x || 0) + dx, y: (el.y || 0) + dy });

// Patch ({ x, y }) for a bound text after its container moved or resized.
export const repositionBoundText = (container, text) => computeBoundTextPosition(container, text);

// Map(id -> bumped element) for every element of the unit, bound text included.
export function moveUnit(elements, unit, dx, dy) {
  const byId = new Map(liveElements(elements).map((el) => [el.id, el]));
  const ids = new Set(unit.ids);
  for (const el of byId.values()) if (el.type === "text" && el.containerId && ids.has(el.containerId)) ids.add(el.id);
  const out = new Map();
  for (const id of ids) {
    const el = byId.get(id);
    if (el) out.set(id, translate(el, dx, dy));
  }
  return out;
}

// Next scene array: same order, changed elements swapped in, added ones appended. Added elements keep index null
// when they have none: Excalidraw assigns fractional indices itself.
export function replaceById(current, changedMap, added = []) {
  const next = current.map((el) => changedMap.get(el.id) ?? el);
  for (const el of added) next.push(el.index === undefined ? { ...el, index: null } : el);
  return next;
}

const randomId = () => `plx${Math.random().toString(36).slice(2, 12)}`;
const LINE_HEIGHT = 1.25;

// A complete 0.18.0 element. Defaults match createBuilder (build.js); props override them.
export function newElement(type, props = {}, { newId = randomId } = {}) {
  const { x = 0, y = 0, width, height, ...rest } = props;
  let w = width ?? 0;
  let h = height ?? 0;
  if ((type === "line" || type === "arrow" || type === "freedraw") && Array.isArray(rest.points) && rest.points.length) {
    const xs = rest.points.map((p) => p[0]);
    const ys = rest.points.map((p) => p[1]);
    if (width === undefined) w = Math.max(...xs) - Math.min(...xs);
    if (height === undefined) h = Math.max(...ys) - Math.min(...ys);
  }
  const el = baseElement(String(newId()), type, x, y, w, h);
  switch (type) {
    case "rectangle":
    case "ellipse":
    case "diamond":
      el.roundness = type === "rectangle" ? { type: 3 } : type === "diamond" ? { type: 2 } : null;
      break;
    case "line":
    case "arrow":
      Object.assign(el, {
        points: [[0, 0], [w, h]], lastCommittedPoint: null, startBinding: null, endBinding: null,
        startArrowhead: null, endArrowhead: type === "arrow" ? "arrow" : null, elbowed: false,
      });
      break;
    case "freedraw":
      Object.assign(el, { points: [], pressures: [], simulatePressure: true, lastCommittedPoint: null });
      break;
    case "text":
      Object.assign(el, {
        strokeWidth: 1, text: "", originalText: "", fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top",
        containerId: null, autoResize: true, lineHeight: LINE_HEIGHT,
      });
      break;
    default:
      throw new Error(`Unsupported element type ${type}`);
  }
  Object.assign(el, rest);
  if (type === "text" && props.originalText === undefined) el.originalText = el.text;
  return el;
}
