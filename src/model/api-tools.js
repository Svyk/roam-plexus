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

const isFrameEl = (el) => el.type === "frame" || el.type === "magicframe";

// The units a group call acts on. Every listed unit that already sits in a group brings the whole outermost group with
// it. A frame, a locked element that came in through a group, or members in different frames (null counts as a value)
// give { error }; otherwise { units: Set of ids, members: units plus the bound text of each }.
export function expandGroupUnits(live, unitIds) {
  const byId = new Map(live.map((el) => [el.id, el]));
  const listed = new Set(unitIds);
  const units = new Set(unitIds);
  const seen = new Set();
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of [...units]) {
      const gids = byId.get(id)?.groupIds;
      const outer = Array.isArray(gids) && gids.length ? gids[gids.length - 1] : null;
      if (!outer || seen.has(outer)) continue;
      seen.add(outer);
      for (const other of live) {
        if (units.has(other.id) || !other.groupIds?.includes(outer)) continue;
        if (other.type === "text" && other.containerId && byId.has(other.containerId)) continue;
        units.add(other.id);
        grew = true;
      }
    }
  }
  const frames = new Set();
  for (const id of units) {
    const el = byId.get(id);
    if (isFrameEl(el)) return { error: "A frame cannot be grouped" };
    if (!listed.has(id) && el.locked) return { error: `Element ${id} is locked and sits in a group with the listed elements` };
    frames.add(el.frameId ?? null);
  }
  if (frames.size > 1) return { error: "Elements in different frames cannot be grouped" };
  const members = new Set(units);
  for (const el of live) if (el.type === "text" && el.containerId && units.has(el.containerId)) members.add(el.id);
  return { units, members };
}

// The array with the members gathered into one block at the place of the topmost member, relative order kept; deleted
// slots stay put. shifted: ids of non-members whose place in the live order changed.
export function gatherMembers(arr, memberIds) {
  const liveSlots = [];
  arr.forEach((el, i) => { if (el && !el.isDeleted) liveSlots.push(i); });
  const live = liveSlots.map((i) => arr[i]);
  let last = -1;
  live.forEach((el, i) => { if (memberIds.has(el.id)) last = i; });
  const picked = live.filter((el) => memberIds.has(el.id));
  const order = [];
  live.forEach((el, i) => {
    if (!memberIds.has(el.id)) order.push(el);
    if (i === last) order.push(...picked);
  });
  const shifted = new Set();
  order.forEach((el, i) => { if (el !== live[i] && !memberIds.has(el.id)) shifted.add(el.id); });
  const elements = arr.slice();
  liveSlots.forEach((slot, k) => { elements[slot] = order[k]; });
  return { elements, shifted };
}

// Gives the listed elements (and the bound text of each) one more outermost group id. A frame in the list is an error;
// a listed element that is in a group brings that whole group. Locked listed elements are skipped.
// { next: Map id -> element, elements: the whole array in its new order, groupId, units } or { error }.
export function groupPlan(all, ids, groupId) {
  const wanted = new Set(Array.isArray(ids) ? ids : [ids]);
  const live = liveElements(all);
  const byId = new Map(live.map((el) => [el.id, el]));
  const units = new Set();
  for (const el of live) {
    if (!wanted.has(el.id)) continue;
    // A listed bound text stands for its container.
    const unit = el.type === "text" && el.containerId && byId.has(el.containerId) ? byId.get(el.containerId) : el;
    if (isFrameEl(unit)) return { error: "A frame cannot be grouped" };
    if (unit.locked) continue;
    units.add(unit.id);
  }
  if (units.size < 2) return { error: "Group needs at least two elements" };
  const grown = expandGroupUnits(live, units);
  if (grown.error) return { error: grown.error };
  const next = new Map();
  for (const el of live) {
    if (grown.members.has(el.id)) next.set(el.id, bump(el, { groupIds: [...(el.groupIds || []), groupId] }));
  }
  const placed = gatherMembers(all.map((el) => next.get(el.id) ?? el), grown.members);
  const elements = placed.elements.map((el) => (placed.shifted.has(el.id) ? bump(el) : el));
  return { next, elements, groupId, units: grown.units.size };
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

// ---- export grid (API-03) ----

export const GRID_COLORS = Object.freeze({ light: { minor: "#e9ecef", major: "#ced4da" }, dark: { minor: "#2b2f33", major: "#3d4248" } });
const GRID_LINE_CAP = 4000;

// The grid for an export: size from opts.gridSize, else the drawing's gridSize, else 20; a bold line every gridStep
// (opts, the drawing's, else 5; 1 or 0 turns them off). Throws on a bad value.
export function gridSpec(appState = {}, opts = {}) {
  const pick = (v) => (isNum(v) && v > 0 ? v : null);
  if (opts.gridSize !== undefined && opts.gridSize !== null && !(isNum(opts.gridSize) && opts.gridSize > 0)) throw new Error("gridSize must be more than 0 when exportWithGrid is on");
  if (opts.gridStep !== undefined && !(Number.isInteger(opts.gridStep) && opts.gridStep >= 0 && opts.gridStep <= 100)) throw new Error("gridStep must be a whole number from 0 to 100");
  const size = pick(opts.gridSize) ?? pick(appState?.gridSize) ?? 20;
  const step = opts.gridStep ?? (Number.isInteger(appState?.gridStep) && appState.gridStep >= 0 ? appState.gridStep : 5);
  return { size, step };
}

// SVG text for grid lines over a width x height area whose top-left sits at scene point (originX, originY), so the
// lines land where the drawing's own grid does. Bold lines every `step` cells. Too many lines widen the spacing.
export function gridLinesSvg({ width, height, originX = 0, originY = 0, size = 20, step = 5, dark = false, color = null, majorColor = null }) {
  if (![width, height, originX, originY, size].every(isNum) || !(width > 0 && height > 0 && size > 0)) return "";
  let g = size;
  while ((width + height) / g > GRID_LINE_CAP) g *= 2;
  const palette = dark ? GRID_COLORS.dark : GRID_COLORS.light;
  const minor = [];
  const major = [];
  const f = (n) => String(Math.round(n * 100) / 100);
  const lines = (origin, extent, along, horizontal) => {
    const first = Math.ceil(origin / g);
    for (let k = first; k * g - origin <= extent + 1e-9; k += 1) {
      const at = k * g - origin;
      const d = horizontal ? `M0 ${f(at)}H${f(along)}` : `M${f(at)} 0V${f(along)}`;
      (step > 1 && g === size && k % step === 0 ? major : minor).push(d);
    }
  };
  lines(originX, width, height, false);
  lines(originY, height, width, true);
  const path = (d, stroke) => (d.length ? `<path d="${d.join("")}" fill="none" stroke="${stroke}" stroke-width="1" shape-rendering="crispEdges"/>` : "");
  return `<g class="plexus-export-grid">${path(minor, color || palette.minor)}${path(major, majorColor || color || palette.major)}</g>`;
}

const VIEWBOX_RE = /\sviewBox\s*=\s*["']\s*(-?[\d.eE+-]+)[\s,]+(-?[\d.eE+-]+)[\s,]+([\d.eE+-]+)[\s,]+([\d.eE+-]+)\s*["']/;

// Puts the grid under every drawn element of an exported SVG: after the background rectangle when there is one,
// else at the start of the drawing. spec: { originX, originY, size, step, dark, color, majorColor } in scene units.
export function injectSvgGrid(svg, spec) {
  if (typeof svg !== "string") return svg;
  const open = /<svg\b[^>]*>/.exec(svg);
  if (!open) return svg;
  const vb = VIEWBOX_RE.exec(open[0]);
  const width = vb ? Number(vb[3]) : Number(/\swidth\s*=\s*["']([\d.]+)/.exec(open[0])?.[1]);
  const height = vb ? Number(vb[4]) : Number(/\sheight\s*=\s*["']([\d.]+)/.exec(open[0])?.[1]);
  const grid = gridLinesSvg({ ...spec, width, height });
  if (!grid) return svg;
  let at = open.index + open[0].length;
  const tail = svg.slice(at);
  const skip = /^(?:\s+|<!--[\s\S]*?-->|<metadata\b[\s\S]*?<\/metadata>|<defs\b[\s\S]*?<\/defs>|<defs\b[^>]*\/>|<style\b[\s\S]*?<\/style>)*/.exec(tail);
  at += skip ? skip[0].length : 0;
  const bg = /^<rect\b([^>]*?)(?:\/>|>\s*<\/rect>)/.exec(svg.slice(at));
  if (bg && /\bx\s*=\s*["']0["']/.test(bg[1]) && /\by\s*=\s*["']0["']/.test(bg[1])) at += bg[0].length;
  return svg.slice(0, at) + grid + svg.slice(at);
}

// ---- clipboard (API-48) ----

// The excalidraw/clipboard payload of some elements: the chosen ones (all live ones when ids is empty), their bound
// text, a chosen frame's children, and the files of the pictures among them. Copies, never the inputs.
export function clipboardPayload(all, files = {}, ids = null) {
  const live = liveElements(all);
  const want = Array.isArray(ids) && ids.length ? new Set(ids) : new Set(live.map((e) => e.id));
  const frames = new Set(live.filter((e) => want.has(e.id) && isFrameEl(e)).map((e) => e.id));
  for (const el of live) if (frames.has(el.frameId)) want.add(el.id);
  for (const el of live) if (el.containerId && want.has(el.containerId)) want.add(el.id);
  for (const el of live) {
    if (!want.has(el.id)) continue;
    for (const b of el.boundElements || []) if (b?.type === "text") want.add(b.id);
  }
  const elements = structuredClone(live.filter((e) => want.has(e.id)));
  const outFiles = {};
  for (const el of elements) {
    if (el.type !== "image" || !el.fileId) continue;
    const f = files?.[el.fileId];
    if (f?.dataURL) outFiles[el.fileId] = { id: f.id ?? el.fileId, mimeType: f.mimeType ?? null, dataURL: f.dataURL, created: f.created ?? Date.now() };
  }
  return { type: "excalidraw/clipboard", elements, files: outFiles };
}

// ---- mind maps for scripts (API-95, SCR-43) ----

const mmMarker = (el) => el?.customData?.plexus?.mm;

// The mind maps drawn in a scene: [{ root, elementId, layout, options, nodes: [{ uid, elementId, x, y, width, height }] }].
export function mindmapsIn(elements) {
  const maps = new Map();
  for (const el of liveElements(elements)) {
    const mm = mmMarker(el);
    if (!mm || typeof mm.map !== "string" || typeof mm.uid !== "string") continue;
    if (el.id !== `pmm-${mm.map}-${mm.uid}`) continue;
    if (!maps.has(mm.map)) maps.set(mm.map, { root: mm.map, elementId: null, layout: "right", options: {}, nodes: [] });
    const map = maps.get(mm.map);
    map.nodes.push({ uid: mm.uid, elementId: el.id, x: el.x, y: el.y, width: el.width, height: el.height, ...(mm.pinned === true ? { pinned: true } : {}) });
    if (mm.uid === mm.map) {
      map.elementId = el.id;
      const { map: _m, uid: _u, ...rest } = mm;
      map.options = structuredClone(rest);
      map.layout = typeof mm.layout === "string" ? mm.layout : "right";
    }
  }
  return [...maps.values()].filter((m) => m.elementId);
}

const ORDER = (a, b) => (a?.[":block/order"] ?? 0) - (b?.[":block/order"] ?? 0);

// A Roam pull tree (":block/string", ":node/title", ":block/children", ":block/order") as a markdown bullet list,
// two spaces per level. includeRoot false lists only the children. At most `cap` lines.
export function outlineToMarkdown(pull, { includeRoot = true, cap = 2000 } = {}) {
  const lines = [];
  const walk = (node, depth) => {
    if (!node || lines.length >= cap) return;
    const text = String(node[":block/string"] ?? node[":node/title"] ?? "").replace(/\r?\n/g, " ");
    lines.push(`${"  ".repeat(depth)}- ${text}`);
    for (const c of (node[":block/children"] || []).slice().sort(ORDER)) walk(c, depth + 1);
  };
  if (!pull) return "";
  if (includeRoot) walk(pull, 0);
  else for (const c of (pull[":block/children"] || []).slice().sort(ORDER)) walk(c, 0);
  return lines.join("\n");
}

// Markdown bullets (-, *, + or 1.), headings (#) and plain lines as a forest [{ string, children }]. Indentation sets
// the depth (a tab counts as two spaces); a heading nests by its # count. At most `cap` nodes.
export function markdownToOutline(text, { cap = 500 } = {}) {
  if (typeof text !== "string") throw new Error("markdown must be text");
  const roots = [];
  const stack = [];
  let count = 0;
  let headingDepth = -1;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (!raw.trim()) continue;
    if (count >= cap) throw new Error(`The outline has more than ${cap} lines`);
    const line = raw.replace(/\t/g, "  ");
    const indent = line.length - line.trimStart().length;
    let body = line.trim();
    let depth;
    const heading = /^(#{1,6})\s+(.*)$/.exec(body);
    if (heading) {
      depth = heading[1].length - 1;
      body = heading[2];
      headingDepth = depth;
    } else {
      const bullet = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(body);
      if (bullet) body = bullet[1];
      depth = Math.floor(indent / 2) + (headingDepth >= 0 ? headingDepth + 1 : 0);
    }
    const node = { string: body.trim(), children: [] };
    while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
    if (stack.length) stack[stack.length - 1].node.children.push(node);
    else roots.push(node);
    stack.push({ depth, node });
    count += 1;
  }
  return roots;
}
