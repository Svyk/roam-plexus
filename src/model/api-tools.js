import { liveElements, viewportToScene } from "./scene.js";
import { fitSize, placedImage } from "./image-insert.js";

// Pure helpers behind the apiVersion 10 scene methods. Nothing here reads the DOM; inputs are never changed.

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const nonce = () => Math.floor(Math.random() * 2 ** 31);
const bump = (el, extra) => ({ ...el, ...extra, version: (el.version || 0) + 1, versionNonce: nonce(), updated: Date.now() });

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const ICON_SIZE_MIN = 8;
export const ICON_SIZE_MAX = 2000;

// ---- grouping ----

// Gives the listed elements (and the bound text of each) one more outermost group id. Frames and locked elements are
// skipped. { next: Map id -> element, groupId, units } or { error }.
export function groupPlan(all, ids, groupId) {
  const wanted = new Set(Array.isArray(ids) ? ids : [ids]);
  const live = liveElements(all);
  const byId = new Map(live.map((el) => [el.id, el]));
  const units = new Set();
  for (const el of live) {
    if (!wanted.has(el.id)) continue;
    // A listed bound text stands for its container.
    const unit = el.type === "text" && el.containerId && byId.has(el.containerId) ? byId.get(el.containerId) : el;
    if (unit.locked || unit.type === "frame" || unit.type === "magicframe") continue;
    units.add(unit.id);
  }
  if (units.size < 2) return { error: "Group needs at least two elements" };
  const next = new Map();
  for (const el of live) {
    const inGroup = units.has(el.id) || (el.type === "text" && el.containerId && units.has(el.containerId));
    if (inGroup) next.set(el.id, bump(el, { groupIds: [...(el.groupIds || []), groupId] }));
  }
  return { next, groupId, units: units.size };
}

// Dissolves the outermost group of every listed element. { next: Map id -> element, removed } (removed = groups gone).
export function ungroupPlan(all, ids) {
  const wanted = new Set(Array.isArray(ids) ? ids : [ids]);
  const live = liveElements(all);
  const gone = new Set();
  for (const el of live) {
    if (wanted.has(el.id) && el.groupIds?.length) gone.add(el.groupIds[el.groupIds.length - 1]);
  }
  const next = new Map();
  if (!gone.size) return { next, removed: 0 };
  for (const el of live) {
    if (!el.groupIds?.some((g) => gone.has(g))) continue;
    next.set(el.id, bump(el, { groupIds: el.groupIds.filter((g) => !gone.has(g)) }));
  }
  return { next, removed: gone.size };
}

// ---- selection and view ----

// Selected live elements in scene order. A selected frame brings the elements inside it unless frameChildren is false.
export function selectedElements(all, selectedIds, { frameChildren = true } = {}) {
  const sel = selectedIds && typeof selectedIds === "object" ? selectedIds : {};
  const live = liveElements(all);
  const picked = new Set();
  const frames = new Set();
  for (const el of live) {
    if (!sel[el.id]) continue;
    picked.add(el.id);
    if (el.type === "frame" || el.type === "magicframe") frames.add(el.id);
  }
  if (frameChildren && frames.size) for (const el of live) if (el.frameId && frames.has(el.frameId)) picked.add(el.id);
  return live.filter((el) => picked.has(el.id));
}

// The visible part of the canvas in scene coordinates, or null while the size is unknown.
export function viewRect(appState) {
  const st = appState || {};
  if (!isNum(st.width) || !isNum(st.height) || st.width <= 0 || st.height <= 0) return null;
  const a = viewportToScene({ x: st.offsetLeft || 0, y: st.offsetTop || 0, appState: st });
  const b = viewportToScene({ x: (st.offsetLeft || 0) + st.width, y: (st.offsetTop || 0) + st.height, appState: st });
  if (![a.x, a.y, b.x, b.y].every(isNum)) return null;
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

export function growBounds(bounds, margin) {
  if (!bounds) return null;
  const m = isNum(margin) && margin > 0 ? margin : 0;
  return [bounds[0] - m, bounds[1] - m, bounds[2] + m, bounds[3] + m];
}

export function checkRect(rect) {
  if (!isPlain(rect) || ![rect.x, rect.y, rect.width, rect.height].every(isNum)) throw new Error("rect must be { x, y, width, height } with finite numbers");
  if (rect.width <= 0 || rect.height <= 0) throw new Error("rect needs a width and a height above 0");
  return rect;
}

// ---- scene watch (on("scene", handler, { keys, track })) ----

const sameValue = (a, b) => {
  if (a === b) return true;
  if (a && b && typeof a === "object" && typeof b === "object") {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
};

export function checkWatchOptions(options) {
  if (options === undefined || options === null) return { keys: null, track: null };
  if (!isPlain(options)) throw new Error("options must be an object");
  const list = (value, name) => {
    if (value === undefined || value === null) return null;
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v)) throw new Error(`${name} must be an array of strings`);
    return [...new Set(value)];
  };
  return { keys: list(options.keys, "keys"), track: list(options.track, "track") };
}

// Remembers the watched app-state keys and the versions of the tracked ids. check(state, elements) returns null when
// nothing watched changed, else { keys, ids }. Costs one array scan per changed scene and only when track is set.
export function createSceneWatch({ keys, track }) {
  const keyList = keys ?? [];
  const trackSet = track ? new Set(track) : null;
  let prevState = null;
  let prevVersions = null;
  let scanned = null;
  const versionsOf = (elements) => {
    const out = new Map();
    for (const el of elements || []) if (trackSet.has(el.id)) out.set(el.id, el.isDeleted ? -1 : (el.version || 0));
    return out;
  };
  return {
    prime(state, elements) {
      prevState = {};
      for (const k of keyList) prevState[k] = state?.[k];
      if (trackSet) { prevVersions = versionsOf(elements); scanned = elements; }
    },
    check(state, elements) {
      const changedKeys = [];
      for (const k of keyList) {
        const now = state?.[k];
        if (!sameValue(prevState?.[k], now)) changedKeys.push(k);
        prevState = { ...(prevState || {}), [k]: now };
      }
      const changedIds = [];
      if (trackSet && elements !== scanned) {
        const now = versionsOf(elements);
        for (const id of new Set([...now.keys(), ...(prevVersions?.keys() ?? [])])) if (now.get(id) !== prevVersions?.get(id)) changedIds.push(id);
        prevVersions = now;
        scanned = elements;
      }
      return changedKeys.length || changedIds.length ? { keys: changedKeys, ids: changedIds } : null;
    },
  };
}

// ---- images ----

const IMAGE_MIME = /^image\/(png|jpe?g|gif|webp|svg\+xml|bmp|avif|x-icon|vnd\.microsoft\.icon)$/i;
export const isImageMime = (mime) => IMAGE_MIME.test(String(mime ?? "").trim());

// { mime, bytes } of an image data URL (the size is worked out from the text, nothing is decoded), or { error }.
export function imageDataInfo(dataUrl) {
  const text = String(dataUrl ?? "");
  const m = /^data:([^,;]*)((?:;[^,;]*)*),/i.exec(text);
  if (!m) return { error: "dataUrl must be a data: URL" };
  const mime = m[1].trim().toLowerCase();
  if (!isImageMime(mime)) return { error: "dataUrl must hold an image (png, jpeg, gif, webp, svg, bmp or avif)" };
  const body = text.length - m[0].length;
  const bytes = /;base64/i.test(m[2]) ? Math.floor((body * 3) / 4) : body;
  return { mime, bytes };
}

export function checkImageBytes(bytes) {
  if (!isNum(bytes) || bytes <= 0) throw new Error("The image is empty");
  if (bytes > MAX_IMAGE_BYTES) throw new Error("That image is over 10 MB");
}

// Box of a new image: both sides when given, one side keeps the natural ratio, none fits inside 480 x 360.
export function imageBox(natural, { width, height } = {}) {
  const w = isNum(width) && width > 0 ? width : null;
  const h = isNum(height) && height > 0 ? height : null;
  if (w && h) return { width: w, height: h };
  const nat = natural && natural.width > 0 && natural.height > 0 ? natural : null;
  if (w) return { width: w, height: nat ? (w * nat.height) / nat.width : w * 0.75 };
  if (h) return { width: nat ? (h * nat.width) / nat.height : h / 0.75, height: h };
  return nat ? fitSize(nat.width, nat.height) : { width: 480, height: 360 };
}

export function newImageElement({ id, fileId, url = null, center, box }) {
  const el = placedImage({ elementId: id, fileId, url: url || "x", x: center.x - box.width / 2, y: center.y - box.height / 2, width: box.width, height: box.height });
  if (!url) delete el.customData;
  return el;
}

// ---- SVG source ----

// Longer side of the SVG's own size from its viewBox (or width and height), or null.
export function svgNaturalLongSide(text) {
  const open = /<svg\b[^>]*>/i.exec(String(text ?? ""))?.[0] ?? "";
  const vb = /viewBox\s*=\s*["']\s*([-\d.eE+]+)[\s,]+([-\d.eE+]+)[\s,]+([-\d.eE+]+)[\s,]+([-\d.eE+]+)\s*["']/i.exec(open);
  if (vb) {
    const w = Number(vb[3]);
    const h = Number(vb[4]);
    if (isNum(w) && isNum(h) && Math.max(w, h) > 0) return Math.max(w, h);
  }
  const num = (name) => {
    const m = new RegExp(`\\b${name}\\s*=\\s*["']\\s*([\\d.]+)\\s*(?:px)?\\s*["']`, "i").exec(open);
    return m ? Number(m[1]) : null;
  };
  const w = num("width");
  const h = num("height");
  const side = Math.max(isNum(w) ? w : 0, isNum(h) ? h : 0);
  return side > 0 ? side : null;
}

export function checkAt(at) {
  if (at === undefined || at === null) return null;
  if (!isPlain(at) || !isNum(at.x) || !isNum(at.y)) throw new Error("at must be { x, y } with finite numbers");
  return { x: at.x, y: at.y };
}

export function checkIconSize(size) {
  if (size === undefined || size === null) return 96;
  if (!isNum(size) || size < ICON_SIZE_MIN || size > ICON_SIZE_MAX) throw new Error(`size must be ${ICON_SIZE_MIN} to ${ICON_SIZE_MAX}`);
  return size;
}
