import { describeScene } from "./model/describe.js";
import { MAX_OPS, planOps, sceneRevision, selectionPacket, summarizeScene } from "./model/agent-ops.js";
import { ERROR_CODES, ERROR_CODE_LIST, codeForRun, coded, withCode } from "./model/agent-errors.js";
import { applyImagePolicy, imageInventory, MAX_IMAGE_BYTES, parseImageDataUrl } from "./model/agent-images.js";
import { checkLayout } from "./model/agent-layout.js";
import { EDGE_HEADS, EDGE_KINDS, EDGE_STYLES, GRAPH_COLORS, GRAPH_SHAPES, MAX_GRAPH_EDGES, MAX_GRAPH_NODES, checkGraphInput, checkGraphLayout, GRAPH_GAP, planGraph } from "./model/agent-graph.js";
import { LAYOUT_DIRECTIONS, LAYOUT_KINDS } from "./model/layout-tools.js";
import { inspectLibrary } from "./model/agent-library.js";
import { guideFor, TOPIC_NAMES } from "./model/agent-guide.js";
import { MAX_INPUT_BYTES, envelope, inputSize } from "./model/agent-envelope.js";
import { DEFAULT_PADDING, DEFAULT_SCALE, MAX_EXPORT_IDS, MAX_PADDING, checkArea, fitScale, idsInArea } from "./model/agent-export.js";
import { libraryPages } from "./host/library-pages.js";
import { sendRegionToPage } from "./host/send-region.js";
import { sharedWriteLimiter } from "./host/write-limiter.js";
import { ICONS, iconSvg, searchIcons } from "./model/icon-set.js";
import { compassApi } from "./model/compass.js";
import { publicWhen } from "./model/command-rank.js";
import { plainText } from "./model/mindmap.js";
import { elementBounds, liveElements } from "./model/scene.js";
import { renderSceneSvg } from "./model/scene-svg.js";
import { SHAPE_REQUESTS_PAGE, planRequestCompletion, prepareLibraryAdd } from "./model/shape-requests.js";
import { STARTERS, buildStarter, remapForInsert } from "./model/templates.js";

// Agent tools for drawings (CLI-01 to CLI-48; see the parity spec). Every tool answers in one envelope (CLI-26). Registered next to the region
// tools in extension-tools.js. Writes reach only the open drawing, through one guarded write per call.
const RECEIPT_CAP = 50;
const REQUEST_ID = /^[A-Za-z0-9_.-]{1,80}$/;
const LIST_CAP = 200;
const PNG_CHARS_CAP = 4_000_000;
const SVG_CHARS_CAP = 1_000_000;
const DRAWINGS_QUERY = `[:find ?u ?pu ?pt ?t :where [?b :block/string ?s] (or [(clojure.string/starts-with? ?s "{{[[excalidraw]]}}")] [(clojure.string/starts-with? ?s "{{excalidraw}}")]) [?b :block/uid ?u] [?b :block/page ?p] [?p :block/uid ?pu] [?p :node/title ?pt] [(get-else $ ?b :edit/time 0) ?t]]`;

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const clamp = (v, lo, hi, fallback) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback);

function toBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(bin);
}

const TEMPLATES_PAGE = "Plexus/Templates";
const DRAWING_BLOCK = /^\{\{(\[\[excalidraw\]\]|excalidraw)\}\}/;
const OPEN_MODES = ["edit", "view", "zen"];
const READ_DEFAULT = 50;
const READ_MAX = 200;
const CURSOR = /^([0-9a-f]{8})\.(\d{1,9})$/;
const ICON_DEFAULT_SIZE = 48;
const ICON_KEYS = new Set(["op", "name", "at", "x", "y", "size", "color", "anchor", "label", "tags", "id", "link"]);
const SAVE_WAIT_MS = 5000;
const PENDING_MESSAGE = "Roam usually stores the drawing within a few seconds and always when it closes; px_revision shows it later.";
const LOOK_PIXELS = 1_000_000;
const LOOK_PIXELS_MAX = 2_000_000;
const LOOK_BASE64_MAX = 1_200_000;
const REVEAL_ZOOM = { min: 0.3, max: 1.2 };
// Screen pixels on every side of the view that count as offscreen: the tools dock and the edges hide what sits there.
const REVEAL_INSET = 72;
const REVEALS = new Set(["fit", "ifOffscreen", "none"]);
const SAVE_STEP_MS = 100;
const NAME_MAX = 100;
const MAX_BYTES_CAP = 32 * 1024 * 1024;

// ---- CLI-22: picture thumbnails in an SVG export ----
export const THUMB_DEFAULT_PX = 256;
export const THUMB_MIN_PX = 16;
export const THUMB_MAX_PX = 2048;
export const IMAGE_MODES = Object.freeze(["original", "thumbnail", "placeholder", "none"]);
const RULE_KEYS = new Set(["ids", "fileIds", "mimeTypes", "minBytes", "tags", "mode"]);
const POLICY_KEYS = new Set(["mode", "maxThumbPx", "maxBytes", "rules"]);
const SYMBOL_RE = /<symbol\b[^>]*\bid="image-([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g;
const RASTER_HREF = /data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/]+={0,2})/;
const strList = (v, max = 500) => Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string" && x);

// An error sentence for a bad imagePolicy, or null. Rules: [{ ids?, fileIds?, mimeTypes?, minBytes?, tags?, mode }];
// the first rule whose every given test matches a picture sets its mode.
export function checkImagePolicy(policy) {
  if (policy === undefined) return null;
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) return "imagePolicy must be an object";
  for (const k of Object.keys(policy)) if (!POLICY_KEYS.has(k)) return `imagePolicy has an unknown key ${k}`;
  if (policy.mode !== undefined && !IMAGE_MODES.includes(policy.mode)) return `imagePolicy.mode must be one of ${IMAGE_MODES.join(", ")}`;
  if (policy.maxThumbPx !== undefined && !(Number.isInteger(policy.maxThumbPx) && policy.maxThumbPx >= THUMB_MIN_PX && policy.maxThumbPx <= THUMB_MAX_PX)) return `imagePolicy.maxThumbPx must be a whole number from ${THUMB_MIN_PX} to ${THUMB_MAX_PX}`;
  if (policy.maxBytes !== undefined && !(Number.isInteger(policy.maxBytes) && policy.maxBytes >= 1000 && policy.maxBytes <= MAX_BYTES_CAP)) return "imagePolicy.maxBytes must be a whole number from 1000 to 33554432";
  if (policy.rules !== undefined) {
    if (!Array.isArray(policy.rules) || policy.rules.length > 50) return "imagePolicy.rules must be a list of at most 50 rules";
    for (const [i, r] of policy.rules.entries()) {
      if (!r || typeof r !== "object" || Array.isArray(r)) return `imagePolicy.rules[${i}] must be an object`;
      for (const k of Object.keys(r)) if (!RULE_KEYS.has(k)) return `imagePolicy.rules[${i}] has an unknown key ${k}`;
      if (!IMAGE_MODES.includes(r.mode)) return `imagePolicy.rules[${i}].mode must be one of ${IMAGE_MODES.join(", ")}`;
      for (const k of ["ids", "fileIds", "mimeTypes", "tags"]) if (r[k] !== undefined && !strList(r[k])) return `imagePolicy.rules[${i}].${k} must be a list of strings`;
      if (r.minBytes !== undefined && !(Number.isInteger(r.minBytes) && r.minBytes >= 0)) return `imagePolicy.rules[${i}].minBytes must be a whole number`;
    }
  }
  return null;
}

// The mode for one picture row (from imageInventory): a kept id stays original, then the first matching rule, then mode.
export function imageModeFor(row, { mode = "original", rules = [], keep = new Set() } = {}) {
  if (keep.has(row.id)) return "original";
  for (const r of rules) {
    if (r.ids && !r.ids.includes(row.id)) continue;
    if (r.fileIds && !r.fileIds.includes(row.fileId)) continue;
    if (r.mimeTypes && !r.mimeTypes.includes(row.mimeType)) continue;
    if (r.minBytes !== undefined && !(Number(row.bytes) >= r.minBytes)) continue;
    if (r.tags && !(row.tags || []).some((t) => r.tags.includes(t))) continue;
    return r.mode;
  }
  return mode;
}

// Downscales the raster pictures of the named symbols with thumb(dataUrl, maxPx) -> smaller data URL or null.
// Returns { svg, done: Set(fileId), failed: Set(fileId), savedBytes }. A picture that does not get smaller stays.
export async function thumbnailSvgImages(svg, fileIds, { maxThumbPx = THUMB_DEFAULT_PX, thumb } = {}) {
  const done = new Set();
  const failed = new Set();
  let savedBytes = 0;
  let out = svg;
  for (const m of [...svg.matchAll(SYMBOL_RE)]) {
    const fileId = m[1];
    if (!fileIds.has(fileId)) continue;
    const href = RASTER_HREF.exec(m[2]);
    if (!href || typeof thumb !== "function") { failed.add(fileId); continue; }
    let small = null;
    try { small = await thumb(href[0], maxThumbPx); } catch { small = null; }
    if (typeof small !== "string" || !RASTER_HREF.test(small)) { failed.add(fileId); continue; }
    if (small.length >= href[0].length) { done.add(fileId); continue; }
    const whole = m[0].split(href[0]).join(small);
    out = out.split(m[0]).join(whole);
    savedBytes += href[0].length - small.length;
    done.add(fileId);
  }
  return { svg: out, done, failed, savedBytes };
}

// A canvas thumbnailer for the browser: draws the picture at most maxPx on its long side, as JPEG when it has no
// transparency to lose (JPEG and WebP sources), else PNG. null where there is no canvas.
function canvasThumbnailer(win) {
  const doc = win?.document;
  const Img = win?.Image;
  if (!doc?.createElement || typeof Img !== "function") return null;
  return (dataUrl, maxPx) => new Promise((resolve) => {
    const img = new Img();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) return resolve(null);
        const k = Math.min(1, maxPx / Math.max(w, h));
        if (k >= 1) return resolve(dataUrl);
        const canvas = doc.createElement("canvas");
        canvas.width = Math.max(1, Math.round(w * k));
        canvas.height = Math.max(1, Math.round(h * k));
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const opaque = /^data:image\/(jpeg|webp)/.test(dataUrl);
        resolve(canvas.toDataURL(opaque ? "image/jpeg" : "image/png", 0.85));
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

// ---- CLI-45: more px_guide topics, kept here so the base guide stays under its budget ----
const GT = (title, lines) => ({ title, text: lines.join("\n") });
export const EXTRA_GUIDE_TOPICS = Object.freeze({
  contours: GT("Contours", [
    "A contour is one closed outline made from several shapes. Select 2 or more closed shapes (op select), then px_run_command pack.shapes.combine with answers [{\"op\":\"union\",\"keep\":false}]. op: union, intersect, subtract (top shape cuts the others) or exclude.",
    "The result is a closed line you can fill (backgroundColor) and edit point by point. Boxes, ellipses and diamonds become lines with pack.lines.shape-to-line.",
    "Check it with px_look: a self-crossing outline fills oddly; redraw it with fewer points.",
  ]),
  polygons: GT("Polygons", [
    "A polygon is a line whose last point equals its first. Points are relative to x, y and start at [0, 0]:",
    '{"op":"add","element":{"type":"line","x":0,"y":0,"points":[[0,0],[120,0],[60,90],[0,0]],"backgroundColor":"#a5d8ff","fillStyle":"solid"}}',
    "roundness 'sharp' keeps corners; 'round' smooths them. Close an open line with pack.lines.close-line, open it with pack.lines.open-line.",
    "Regular shapes: compute the points (n corners on a circle) and send one line; do not build them from separate segments.",
  ]),
  joins: GT("Joins", [
    "Join two lines or arrows into one: select both, px_run_command pack.lines.join-lines. The nearest ends meet.",
    "Joined lines keep the first line's style. Join, then close (pack.lines.close-line) to make a fillable polygon.",
    "For boxes joined by arrows use op connect, not joined lines: bound arrows follow the shapes when they move.",
  ]),
  strokes: GT("Strokes", [
    "strokeWidth 1 (detail), 2 (default outline) or 4 (emphasis). strokeStyle solid, dashed or dotted. roughness 0 (clean), 1 (hand-drawn), 2 (sketchy).",
    "Freehand: {op:add, element:{type:freedraw, x, y, points:[[0,0],[4,2],...], pressures?, simulatePressure?}}. Leave out width and height; it sizes itself.",
    "Give pressures (0 to 1, one per point) with simulatePressure false for a drawn taper; pack.lines.taper-stroke and pack.lines.even-stroke restyle a selected stroke.",
    "pack.lines.freehand-to-line turns a stroke into an editable line; pack.lines.line-to-freehand goes back.",
  ]),
});
const IMAGES_EXTRA = [
  "Thumbnails: px_export_image svg with images 'thumbnail' shrinks every raster picture to imagePolicy.maxThumbPx (default 256) on its long side.",
  'imagePolicy {mode, maxThumbPx, maxBytes, rules:[{ids|fileIds|mimeTypes|tags|minBytes, mode}]}: the first matching rule wins, e.g. {"mode":"placeholder","rules":[{"ids":["<id>"],"mode":"thumbnail"}]}.',
  "The reply's imageReceipt counts total, original, thumbnail, placeholder and removed pictures and the bytes saved.",
].join("\n");
export const GUIDE_TOPIC_NAMES = Object.freeze([...TOPIC_NAMES, ...Object.keys(EXTRA_GUIDE_TOPICS)]);
export function extendedGuide(topic) {
  const name = typeof topic === "string" ? topic.trim().toLowerCase() : "";
  if (!name) {
    const base = guideFor();
    return { ...base, topics: [...base.topics, ...Object.entries(EXTRA_GUIDE_TOPICS).map(([t, v]) => ({ topic: t, title: v.title }))] };
  }
  if (Object.hasOwn(EXTRA_GUIDE_TOPICS, name)) return { ok: true, topic: name, title: EXTRA_GUIDE_TOPICS[name].title, text: EXTRA_GUIDE_TOPICS[name].text };
  const out = guideFor(name);
  if (out.ok && name === "images") return { ...out, text: `${out.text}\n${IMAGES_EXTRA}` };
  return out.ok ? out : { ok: false, topics: [...GUIDE_TOPIC_NAMES] };
}

// ---- CLI-34: one category, retry hint and older names for every error code ----
export const ERROR_META = Object.freeze({
  BAD_INPUT: { category: "input", retryable: false, aliases: ["INVALID_ARGUMENT", "VALIDATION_ERROR"] },
  NOT_OPEN: { category: "state", retryable: true, aliases: ["NO_EDITOR", "DRAWING_CLOSED"] },
  STALE_REVISION: { category: "conflict", retryable: true, aliases: ["CONFLICT", "REVISION_MISMATCH"] },
  BUSY: { category: "conflict", retryable: true, aliases: ["LOCKED", "IN_PROGRESS"] },
  NOT_FOUND: { category: "input", retryable: false, aliases: ["UNKNOWN_ID", "MISSING"] },
  NEEDS_PERSON: { category: "permission", retryable: false, aliases: ["NEEDS_USER", "INTERACTIVE_ONLY"] },
  TOO_LARGE: { category: "limit", retryable: false, aliases: ["PAYLOAD_TOO_LARGE", "LIMIT_EXCEEDED"] },
  REFUSED_LINK: { category: "input", retryable: false, aliases: ["BAD_LINK", "UNSAFE_LINK"] },
  ALREADY_EXISTS: { category: "conflict", retryable: false, aliases: ["DUPLICATE", "EXISTS"] },
  WRITE_REFUSED: { category: "permission", retryable: false, aliases: ["REFUSED", "GUARDED"] },
  WRITE_FAILED: { category: "io", retryable: true, aliases: ["SAVE_FAILED", "IO_ERROR"] },
  EXPORT_FAILED: { category: "io", retryable: true, aliases: ["RENDER_FAILED"] },
  UNAVAILABLE: { category: "state", retryable: true, aliases: ["NOT_READY", "SERVICE_UNAVAILABLE"] },
  INTERNAL: { category: "internal", retryable: true, aliases: ["ERROR", "UNKNOWN"] },
});
// Adds category, retryable and aliases to a failure, and recover when it is missing. Successes pass through.
export function withErrorMeta(result) {
  if (!result || typeof result !== "object" || result.ok !== false) return result;
  const code = Object.hasOwn(ERROR_META, result.code) ? result.code : "INTERNAL";
  const meta = ERROR_META[code];
  return {
    ...result,
    code: result.code ?? code,
    recover: typeof result.recover === "string" && result.recover ? result.recover : ERROR_CODES[code],
    category: meta.category,
    retryable: meta.retryable,
    aliases: [...meta.aliases],
  };
}
const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const liveSignature = (els) => (els || []).filter((el) => el && !el.isDeleted).map((el) => `${el.id}:${el.version || 0}`).sort().join("|");

export function createAgentTools({
  host, publicApi, api, scenes, guard, native, now = () => Date.now(), rnd = Math.random,
  win = globalThis, version = "development", extraToolCount = 0,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), saveWaitMs = SAVE_WAIT_MS, loadImageSize = null,
  isScripted = null, mindMap = null, closeEditor = null, session = `ses${Math.floor(rnd() * 36 ** 8).toString(36).padStart(8, "0")}`,
  thumbnailer = null,
} = {}) {
  const receipts = new Map();
  const locks = new Set();
  const lastAdded = new Map();
  let counter = 0;
  const part = () => Math.floor(rnd() * 36 ** 8).toString(36).padStart(8, "0");
  const newId = () => `plx${part()}${(++counter).toString(36)}`;

  const openEditor = () => {
    try {
      const app = scenes?.activeApp?.();
      const uid = scenes?.activeUid?.();
      return app && uid ? { app, uid } : null;
    } catch { return null; }
  };
  // Closes the open drawing (other than exceptUid) so a new one can open; null when the screen is free, else the refusal.
  const freeScreen = async (exceptUid = "") => {
    const open = openEditor();
    if (!open || open.uid === exceptUid) return null;
    if (locks.has(open.uid)) return coded("BUSY", "busy", { message: "A write to the open drawing is still running; retry after the first call returns." });
    if (typeof closeEditor !== "function") return coded("BUSY", "another-drawing-open", { message: "Another drawing is open full-screen and cannot be closed from here." });
    let closed = false;
    try { closed = !!(await closeEditor()); } catch { closed = false; }
    if (!closed) return coded("BUSY", "another-drawing-open", { message: "The open drawing could not be closed." });
    return { closed: open.uid };
  };
  const all = (app) => app?.getSceneElementsIncludingDeleted?.() ?? [];
  const selectedOf = (app) => {
    try { return native?.selectedElementIds?.(app) ?? []; } catch { return []; }
  };
  const pageTitleOf = (uid) => {
    try { return host?.blockInfo?.(uid)?.pageTitle ?? null; } catch { return null; }
  };
  // The open drawing when uid is empty or names it; { error } otherwise.
  const liveTarget = (uid) => {
    const ed = openEditor();
    const want = clean(uid);
    if (!ed) return { code: "NOT_OPEN", error: want ? `Drawing ${want} is not open; open it full-screen first` : "No drawing is open; pass uid or open one full-screen" };
    if (want && want !== ed.uid) return { code: "NOT_OPEN", error: `Drawing ${want} is not open (${ed.uid} is); open it full-screen first` };
    return ed;
  };
  // Elements of uid: live when it is the open drawing, else from its saved block props.
  const sceneOf = (uid) => {
    const ed = openEditor();
    const want = clean(uid) || ed?.uid;
    if (!want) return { code: "NOT_OPEN", error: "No drawing is open; pass uid" };
    if (ed && ed.uid === want) return { uid: want, open: true, app: ed.app, elements: all(ed.app) };
    let drawing = null;
    try { drawing = host?.drawing?.(want) ?? null; } catch { drawing = null; }
    if (!drawing || !Array.isArray(drawing.elements)) return { code: "NOT_FOUND", error: `Block ${want} is not a drawing with a saved scene` };
    return { uid: want, open: false, app: null, elements: drawing.elements };
  };

  const filesOf = (app) => app?.files ?? app?.getFiles?.() ?? {};
  const measureImage = (dataURL) => {
    if (loadImageSize) return Promise.resolve(loadImageSize(dataURL));
    return new Promise((resolve, reject) => {
      const Img = win?.Image;
      if (!Img) { reject(new Error("no image loader")); return; }
      const img = new Img();
      img.onload = () => (img.naturalWidth > 0 && img.naturalHeight > 0 ? resolve({ width: img.naturalWidth, height: img.naturalHeight }) : reject(new Error("empty image")));
      img.onerror = () => reject(new Error("image failed to load"));
      img.src = dataURL;
    });
  };

  // Turns image ops that carry src or a file id into planner ops with a file id and natural size.
  // Returns { ops, files, errors, tooLarge }; the new files are added to the drawing only when the plan succeeds.
  async function prepareImageOps(ops, ed) {
    if (!Array.isArray(ops) || !ops.some((o) => isPlain(o) && (o.op === "image" || o.op === "icon"))) return { ops, files: [], errors: [], tooLarge: false };
    const files = [];
    const out = [];
    const errors = [];
    let tooLarge = false;
    const known = filesOf(ed.app);
    const placed = all(ed.app).filter((el) => el && !el.isDeleted && el.type === "image");
    const iconFiles = new Map();
    for (let index = 0; index < ops.length; index++) {
      const op = ops[index];
      if (isPlain(op) && op.op === "icon") {
        const failIcon = (error) => { errors.push({ index, op: "icon", error }); };
        const unknown = Object.keys(op).find((key) => !ICON_KEYS.has(key));
        if (unknown) { failIcon(`Unknown field ${unknown}`); continue; }
        const icon = typeof op.name === "string" ? ICONS.find((i) => i.n === op.name.trim().toLowerCase()) : null;
        if (!icon) { failIcon("No icon with that name; search with px_find_icons"); continue; }
        const at = isPlain(op.at) ? op.at : { x: op.x, y: op.y };
        if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) { failIcon("icon needs at {x, y} as finite numbers"); continue; }
        const size = op.size === undefined ? ICON_DEFAULT_SIZE : op.size;
        if (!(Number.isFinite(size) && size >= 8 && size <= 2000)) { failIcon("size must be 8 to 2000"); continue; }
        const color = op.color === undefined ? "#1e1e1e" : op.color;
        if (typeof color !== "string" || !color || color.length > 64) { failIcon("color must be a colour string"); continue; }
        const key = `${icon.n}|${color}|${size}`;
        let fileId = iconFiles.get(key);
        if (!fileId) {
          fileId = newId();
          iconFiles.set(key, fileId);
          const svg = iconSvg(icon, { color, size });
          files.push({ id: fileId, dataURL: `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(svg))}`, mimeType: "image/svg+xml", created: now() });
        }
        const { name: _n, at: _a, x: _x, y: _y, size: _s, color: _c, ...passed } = op;
        out.push({ ...passed, op: "image", fileId, naturalWidth: size, naturalHeight: size, width: size, height: size, x: at.x, y: at.y });
        continue;
      }
      if (!isPlain(op) || op.op !== "image") { out.push(op); continue; }
      const { src, fileId: wanted, naturalWidth: _w, naturalHeight: _h, ...rest } = op;
      const fail = (error) => { errors.push({ index, op: "image", error }); };
      if (src !== undefined && wanted !== undefined) { fail("give src or fileId, not both"); continue; }
      if (src !== undefined) {
        const parsed = parseImageDataUrl(src);
        if (!parsed) { fail("src must be a base64 PNG, JPEG, GIF, WebP or SVG data URL"); continue; }
        if (parsed.bytes > MAX_IMAGE_BYTES) { tooLarge = true; fail("The image is over the 4 MB limit"); continue; }
        let size = null;
        try { size = await measureImage(src); } catch { size = null; }
        if (!size) { fail("The image could not be read"); continue; }
        const fileId = newId();
        files.push({ id: fileId, dataURL: src, mimeType: parsed.mimeType, created: now() });
        out.push({ ...rest, op: "image", fileId, naturalWidth: size.width, naturalHeight: size.height });
      } else if (typeof wanted === "string" && wanted) {
        const el = placed.find((p) => p.fileId === wanted);
        const file = known[wanted];
        if (!el && !file) { fail("No picture with that fileId in this drawing"); continue; }
        let size = null;
        const crop = el?.crop;
        if (crop && crop.width > 0 && crop.height > 0) size = { width: crop.width, height: crop.height };
        if (!size && file?.dataURL) { try { size = await measureImage(file.dataURL); } catch { size = null; } }
        if (!size && el && el.width > 0 && el.height > 0) size = { width: el.width, height: el.height };
        if (!size) { fail("The picture size could not be read"); continue; }
        out.push({ ...rest, op: "image", fileId: wanted, naturalWidth: size.width, naturalHeight: size.height });
      } else {
        fail("image needs src (a data URL) or fileId");
      }
    }
    return { ops: out, files, errors, tooLarge };
  }

  // Reads the drawing block's stored props back until they match the live scene, or the bounded wait ends.
  async function savedState(uid, elements) {
    const want = liveSignature(elements);
    const steps = Math.max(0, Math.ceil(saveWaitMs / SAVE_STEP_MS));
    let readable = false;
    for (let i = 0; i <= steps; i++) {
      let saved = null;
      try { saved = host?.drawing?.(uid) ?? null; } catch { saved = null; }
      if (Array.isArray(saved?.elements)) {
        readable = true;
        if (liveSignature(saved.elements) === want) return "saved";
      }
      if (i < steps) await sleep(SAVE_STEP_MS);
    }
    return readable ? "pending" : "unknown";
  }

  // A command placed new elements over what was already there: move them, as one block, right of the old content.
  // Returns { dx, dy } when moved, else null. Best effort.
  async function moveOffExisting(ed, live, before) {
    const union = (els) => {
      let box = null;
      for (const el of els) {
        const b = elementBounds(el);
        if (!b || !b.every(Number.isFinite)) continue;
        box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
      }
      return box;
    };
    const fresh = live.filter((el) => !before.has(el.id));
    const old = live.filter((el) => before.has(el.id));
    const a = union(fresh);
    const o = union(old);
    if (!a || !o) return null;
    const overlaps = old.some((el) => {
      const b = elementBounds(el);
      return b && fresh.some((n) => { const c = elementBounds(n); return c && c[0] < b[2] && c[2] > b[0] && c[1] < b[3] && c[3] > b[1]; });
    });
    if (!overlaps) return null;
    const dx = Math.round(o[2] + GRAPH_GAP - a[0]);
    const dy = Math.round(o[1] - a[1]);
    const freshFrames = new Set(fresh.filter((el) => el.type === "frame").map((el) => el.id));
    const ops = fresh.filter((el) => !el.containerId && !(el.frameId && freshFrames.has(el.frameId))).map((el) => ({ op: "move", id: el.id, dx, dy }));
    if (!ops.length) return null;
    try {
      const res = await writeOps(ed, { ops, label: "Agent place", requestId: null });
      return res?.ok === false ? null : { dx, dy };
    } catch { return null; }
  }

  // Moves the view after a live write. "fit": nothing selected, everything in view (zoom 0.3 to 1.2).
  // "ifOffscreen": only when an added element is outside the view; zooms out, never in. Best effort.
  function revealAfter(app, reveal, addedIds) {
    if (reveal !== "fit" && reveal !== "ifOffscreen") return;
    try {
      if (typeof app?.scrollToContent !== "function") return;
      const live = all(app).filter((el) => el && !el.isDeleted);
      if (reveal === "fit") {
        if (!live.length) return;
        if (typeof app.updateScene === "function") app.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {} }, captureUpdate: "NEVER" });
        app.scrollToContent(undefined, { fitToContent: true, animate: false, minZoom: REVEAL_ZOOM.min, maxZoom: REVEAL_ZOOM.max });
        return;
      }
      const ids = new Set(addedIds);
      const added = live.filter((el) => ids.has(el.id) && !el.containerId);
      const st = app.state;
      const zoom = typeof st?.zoom === "object" ? st.zoom?.value : st?.zoom;
      if (!added.length || !(st?.width > 0) || !(st?.height > 0) || !(zoom > 0)) return;
      const inset = REVEAL_INSET / zoom;
      const view = { x0: -st.scrollX + inset, y0: -st.scrollY + inset, x1: -st.scrollX + st.width / zoom - inset, y1: -st.scrollY + st.height / zoom - inset };
      const inside = added.every((el) => {
        const b = elementBounds(el);
        return b && b[0] >= view.x0 && b[1] >= view.y0 && b[2] <= view.x1 && b[3] <= view.y1;
      });
      if (inside) return;
      app.scrollToContent(added, { fitToContent: true, animate: false, minZoom: REVEAL_ZOOM.min, maxZoom: Math.min(zoom, REVEAL_ZOOM.max) });
    } catch { /* the view is cosmetic */ }
  }

  // The one write path. base: extra elements added in the same write (a template). expectedRevision: checked when given.
  async function writeOps(ed, { ops, base = null, expectedRevision, label, requestId, dryRun = false, reveal = "none" }) {
    const prep = await prepareImageOps(ops, ed);
    if (prep.errors.length) {
      return coded(prep.tooLarge ? "TOO_LARGE" : "BAD_INPUT", "invalid", { errors: prep.errors, revision: sceneRevision(all(ed.app)), message: "Nothing was written." });
    }
    const current = all(ed.app);
    const rev = sceneRevision(current);
    if (expectedRevision !== undefined && (typeof expectedRevision !== "string" || expectedRevision !== rev)) {
      return coded("STALE_REVISION", "stale", { revision: rev, message: "The drawing changed; read it again and resend with the new revision." });
    }
    const start = base ? [...current, ...base] : current;
    const hasOps = Array.isArray(prep.ops) && prep.ops.length > 0;
    const plan = hasOps || !base
      ? planOps(start, prep.ops, { newId, measure: scenes?.measure })
      : { next: start, created: [], updated: [], deleted: [], selection: null, errors: [] };
    if (plan.errors.length) {
      const link = plan.errors.some((e) => /^link must/.test(e.error));
      return coded(link ? "REFUSED_LINK" : "BAD_INPUT", "invalid", { errors: plan.errors, revision: rev, message: "Nothing was written." });
    }
    const made = plan.created.length ? plan.created.map((c) => c.id) : base ? base.filter((el) => !el.containerId).map((el) => el.id) : null;
    const select = plan.selection ?? made;
    const groups = plan.groups?.length ? { groups: plan.groups } : {};
    const counts = { created: plan.created.length, updated: plan.updated.length, deleted: plan.deleted.length };
    if (dryRun) {
      return {
        ok: true, uid: ed.uid, revision: rev, dryRun: true, applied: false, created: plan.created, updated: plan.updated, deleted: plan.deleted, ...groups,
        receipt: { requestId, at: now(), applied: false, dryRun: true, counts },
      };
    }
    if (prep.files.length) {
      if (typeof ed.app.addFiles !== "function") return coded("UNAVAILABLE", "no-files", { message: "This drawing cannot take new pictures right now.", revision: rev });
      try { ed.app.addFiles(prep.files); } catch (error) { return coded("WRITE_FAILED", "write-failed", { message: String(error?.message || error), revision: rev }); }
    }
    try { scenes?.beforeBulk?.(ed.app, ed.uid, `before ${label}`); } catch { /* the snapshot is best effort */ }
    let written = false;
    try {
      written = !!guard?.guardedWrite?.(ed.app, {
        drawingUid: ed.uid,
        label,
        captureUpdate: "IMMEDIATELY",
        next: plan.next,
        ...(select ? { appState: { selectedElementIds: Object.fromEntries(select.map((id) => [id, true])), selectedGroupIds: {} } } : {}),
      });
    } catch (error) {
      return coded("WRITE_FAILED", "write-failed", { message: String(error?.message || error), revision: rev });
    }
    if (!written) return coded("WRITE_REFUSED", "refused", { revision: rev, message: "The write guard refused a change that would remove most of the drawing. Nothing was written." });
    const after = all(ed.app);
    const addedIds = plan.created.map((c) => c.id);
    lastAdded.set(ed.uid, addedIds);
    const placed = (prep.ops ?? []).filter((o) => o && typeof o.id === "string" && (o.op === "move" || (o.op === "update" && (o.set?.x !== undefined || o.set?.y !== undefined)))).map((o) => o.id);
    revealAfter(ed.app, REVEALS.has(reveal) ? reveal : "none", [...(made ?? addedIds), ...placed]);
    const saved = await savedState(ed.uid, after);
    return {
      ok: true,
      uid: ed.uid,
      revision: sceneRevision(after),
      created: plan.created,
      updated: plan.updated,
      deleted: plan.deleted,
      ...groups,
      applied: true,
      saved,
      ...(saved === "pending" ? { message: PENDING_MESSAGE } : {}),
      receipt: { requestId, at: now(), applied: true, saved, counts },
    };
  }

  const listDrawings = {
    name: "px_list_drawings",
    readOnly: true,
    description: "List Excalidraw drawing blocks in the graph (newest edit first) or on one page, with page title and edit time.",
    parameters: {
      type: "object",
      properties: {
        page: { type: "string", description: "Optional page title or page uid to scope the list (element counts are given then)." },
        limit: { type: "integer", minimum: 1, maximum: LIST_CAP, description: "Max drawings (default 50, max 200)." },
      },
      additionalProperties: false,
    },
    execute({ page, limit } = {}) {
      const cap = clamp(limit, 1, LIST_CAP, 50);
      const want = clean(page);
      if (want) {
        let pageUid = null;
        try { pageUid = host?.pageUidByTitle?.(want) ?? null; } catch { pageUid = null; }
        let title = pageUid ? want : null;
        if (!pageUid) {
          try { title = host?.pageTitleOf?.(want) ?? null; } catch { title = null; }
          if (title) pageUid = want;
        }
        if (!pageUid) return coded("NOT_FOUND", `No page ${want}`);
        let uids = [];
        try { uids = host?.drawingsOn?.(pageUid) ?? []; } catch { uids = []; }
        const drawings = uids.slice(0, cap).map((uid) => {
          let count;
          let updated;
          try {
            const d = host?.drawing?.(uid);
            if (Array.isArray(d?.elements)) count = d.elements.filter((el) => el && !el.isDeleted).length;
            updated = d?.editTime || undefined;
          } catch { /* counts are best effort */ }
          return { uid, pageTitle: title, pageUid, ...(count !== undefined ? { elementCount: count } : {}), ...(updated ? { updated } : {}) };
        });
        return { ok: true, drawings, count: drawings.length, truncated: uids.length > drawings.length };
      }
      let rows = [];
      try { rows = api?.data?.q?.(DRAWINGS_QUERY) ?? []; } catch (error) { return coded("INTERNAL", `Query failed: ${String(error?.message || error)}`); }
      const sorted = [...rows].sort((a, b) => (Number(b[3]) || 0) - (Number(a[3]) || 0) || String(a[0]).localeCompare(String(b[0])));
      const drawings = sorted.slice(0, cap).map((r) => ({ uid: r[0], pageTitle: r[2] ?? null, pageUid: r[1] ?? null, ...(Number(r[3]) ? { updated: Number(r[3]) } : {}) }));
      return { ok: true, drawings, count: drawings.length, totalCount: sorted.length, truncated: sorted.length > drawings.length };
    },
  };

  const readScene = {
    name: "px_read_scene",
    readOnly: true,
    description: "Read a drawing's elements in compact pages (limit, cursor) plus its revision. detail 'images' lists the pictures without pixels. ids and selectedOnly narrow it; revision pins the read.",
    parameters: {
      type: "object",
      properties: {
        uid: { type: "string", description: "Drawing block uid; default the drawing open full-screen (the reply says so in target). A closed drawing is read from its saved scene." },
        selectedOnly: { type: "boolean", description: "Only the selected elements and their labels (open drawing only). selectionOnly means the same." },
        selectionOnly: { type: "boolean", description: "Same as selectedOnly." },
        ids: { type: "array", maxItems: 500, items: { type: "string" }, description: "Only these element ids (unknown ids come back as missingIds)." },
        limit: { type: "integer", minimum: 1, maximum: READ_MAX, description: "Elements per page (default 50, max 200)." },
        cursor: { type: "string", description: "nextCursor from the previous page. It is tied to the revision it came from." },
        revision: { type: "string", description: "Pin the read: if the drawing is no longer at this revision the call fails with STALE_REVISION." },
        includeText: { type: "boolean", description: "Include text and labels (default true)." },
        detail: { type: "string", enum: ["scene", "images"], description: "scene (default) or images. A closed drawing gives no load state or byte size." },
      },
      additionalProperties: false,
    },
    execute({ uid, selectedOnly = false, selectionOnly = false, ids, limit, cursor, revision, includeText = true, detail = "scene" } = {}) {
      const s = sceneOf(uid);
      if (s.error) return coded(s.code, s.error);
      if (detail !== "scene" && detail !== "images") return coded("BAD_INPUT", "detail must be scene or images");
      if (ids !== undefined && !(Array.isArray(ids) && ids.length <= 500 && ids.every((id) => typeof id === "string" && id))) return coded("BAD_INPUT", "ids must be a list of at most 500 element ids");
      if (revision !== undefined && typeof revision !== "string") return coded("BAD_INPUT", "revision must be a string from a previous read");
      if (cursor !== undefined && (typeof cursor !== "string" || !CURSOR.test(cursor))) return coded("BAD_INPUT", "cursor must be a nextCursor from a previous page");
      const wantSelected = selectedOnly === true || selectionOnly === true;
      if (wantSelected && !s.open) return coded("NOT_OPEN", "selectedOnly needs the drawing open full-screen");
      const rev = sceneRevision(s.elements);
      if (revision !== undefined && revision !== rev) return coded("STALE_REVISION", "stale", { revision: rev, message: "The drawing changed since that revision; read it again." });
      let offset = 0;
      if (cursor !== undefined) {
        const m = CURSOR.exec(cursor);
        if (m[1] !== rev) return coded("STALE_REVISION", "stale", { revision: rev, message: "The drawing changed since that page; start again without a cursor." });
        offset = Number(m[2]);
      }
      if (detail === "images") {
        const images = imageInventory(s.elements, s.open ? filesOf(s.app) : null);
        return { ok: true, uid: s.uid, revision: rev, open: s.open, images: images.slice(0, 500), count: images.length, truncated: images.length > 500 };
      }
      const text = includeText !== false;
      let only = null;
      if (wantSelected) {
        only = new Set(selectedOf(s.app));
        for (const el of s.elements) if (el && !el.isDeleted && el.type === "text" && el.containerId && only.has(el.containerId)) only.add(el.id);
      }
      let missingIds;
      if (ids !== undefined) {
        const live = new Set();
        for (const el of s.elements) if (el && !el.isDeleted) live.add(el.id);
        const wanted = new Set(ids.filter((id) => live.has(id)));
        for (const el of s.elements) if (el && !el.isDeleted && el.type === "text" && el.containerId && wanted.has(el.containerId)) wanted.add(el.id);
        const missing = ids.filter((id) => !live.has(id));
        if (missing.length) missingIds = missing.slice(0, 50);
        only = only ? new Set([...wanted].filter((id) => only.has(id))) : wanted;
      }
      const cap = clamp(limit, 1, READ_MAX, READ_DEFAULT);
      const summary = summarizeScene(s.elements, { includeText: text, max: cap, offset, ...(only ? { only } : {}) });
      const next = summary.truncated ? `${rev}.${offset + summary.elements.length}` : null;
      return {
        ok: true, uid: s.uid, revision: rev, open: s.open, elements: summary.elements, count: summary.total, offset, returned: summary.elements.length, limit: cap,
        truncated: summary.truncated, nextCursor: next, bounds: summary.bounds, ...(missingIds ? { missingIds } : {}),
      };
    },
  };

  const describeTool = {
    name: "px_describe",
    readOnly: true,
    description: "Cheap first look at a drawing: frames, labelled shapes, arrows, embed cards and regions, with ((uid)) citations. format text gives a short outline.",
    parameters: {
      type: "object",
      properties: {
        uid: { type: "string", description: "Drawing block uid; default the drawing open full-screen. A closed drawing is read from its saved scene." },
        format: { type: "string", enum: ["json", "text"], description: "json (default) or text, an outline an LLM can read." },
      },
      additionalProperties: false,
    },
    execute({ uid, format = "json" } = {}) {
      if (format !== "json" && format !== "text") return coded("BAD_INPUT", "format must be json or text");
      const s = sceneOf(uid);
      if (s.error) return coded(s.code, s.error);
      let regions = [];
      try { regions = host?.regionsOf?.(s.uid) ?? []; } catch { regions = []; }
      const out = describeScene(s.elements, { regions, resolveBlock: (u) => host?.pullBlock?.(u)?.string, pull: (u) => host?.pullBlock?.(u) });
      const head = { ok: true, uid: s.uid, revision: sceneRevision(s.elements), open: s.open };
      return format === "text" ? { ...head, text: out.text } : { ...head, ...out };
    },
  };

  const revision = {
    name: "px_revision",
    readOnly: true,
    description: "Current revision (short hash) of a drawing, to check whether it changed since px_read_scene.",
    parameters: {
      type: "object",
      properties: { uid: { type: "string", description: "Drawing block uid; default the open drawing." } },
      additionalProperties: false,
    },
    execute({ uid } = {}) {
      const s = sceneOf(uid);
      if (s.error) return coded(s.code, s.error);
      return { ok: true, uid: s.uid, open: s.open, revision: sceneRevision(s.elements), count: s.elements.filter((el) => el && !el.isDeleted).length };
    },
  };

  const NEEDS_UID = "Pass uid: the drawing's block uid. px_status shows which drawing is open, px_list_drawings lists them all.";

  const apply = {
    name: "px_apply",
    readOnly: false,
    description: "Change the open drawing in one undo step: add, update, delete, move, connect, group, place pictures or icons. Needs uid, expectedRevision and a unique requestId. dryRun plans only. See px_guide.",
    parameters: {
      type: "object",
      required: ["uid", "expectedRevision", "requestId", "ops"],
      properties: {
        uid: { type: "string", description: "Drawing block uid; must be the drawing open full-screen. Never guessed: px_status shows the open one." },
        expectedRevision: { type: "string", description: "Revision from px_read_scene or px_revision; a mismatch writes nothing." },
        requestId: { type: "string", description: "1-80 chars [A-Za-z0-9_.-]; a repeat returns the first receipt without writing again." },
        dryRun: { type: "boolean", description: "true: check the ops and return the receipt they would produce. Nothing is written and requestId is not used up." },
        ops: {
          type: "array",
          maxItems: MAX_OPS,
          description: "{op:'add',element:{type (rectangle, ellipse, diamond, text, line, arrow, frame, sticky),x,y,width?,height?,text?,label?,points?,start?,end?,id?,...}}, {op:'update',id,set:{...}}, {op:'delete',id}, {op:'move',id,dx,dy}, {op:'select',ids}, {op:'connect',from,to,fromSide?,toSide?,kind?,heads?,label?}, {op:'group',ids}, {op:'ungroup',ids|groupId}, {op:'icon',name,at:{x,y},size?,color?}, {op:'image',src|fileId,x,y,scale?,anchor?,label?,tags?}, {op:'imageMeta',id,label?,tags?}. Element fields also: roundness ('round'), startArrowhead/endArrowhead, fontFamily (hand|normal|code), textAlign, verticalAlign, points for type freedraw.",
          items: { type: "object" },
        },
      },
      additionalProperties: false,
    },
    async execute({ uid, expectedRevision, requestId, ops, dryRun } = {}) {
      if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return coded("BAD_INPUT", "requestId must be 1-80 characters of letters, digits, _ . -");
      if (!clean(uid)) return coded("BAD_INPUT", "uid is required; a write never guesses the open drawing", { recover: NEEDS_UID });
      if (dryRun !== undefined && typeof dryRun !== "boolean") return coded("BAD_INPUT", "dryRun must be true or false");
      const fingerprint = JSON.stringify({ uid: clean(uid), ops: ops ?? null });
      const rev = typeof expectedRevision === "string" ? expectedRevision : null;
      if (dryRun) {
        const target = liveTarget(uid);
        if (target.error) return coded("NOT_OPEN", "not-open", { message: `${target.error}. px_apply never writes a closed drawing.` });
        return writeOps(target, { ops, expectedRevision: rev, label: "Agent apply", requestId, dryRun: true });
      }
      const prior = receipts.get(requestId);
      if (prior) {
        if (prior.fingerprint !== fingerprint) return coded("BAD_INPUT", "requestId was already used for different ops; use a new requestId");
        return { ...structuredClone(prior.result), replayed: true };
      }
      const ed = liveTarget(uid);
      if (ed.error) return coded("NOT_OPEN", "not-open", { message: `${ed.error}. px_apply never writes a closed drawing.` });
      if (locks.has(ed.uid)) return coded("BUSY", "busy", { message: "A write to this drawing is still running; retry after the first call returns." });
      locks.add(ed.uid);
      try {
        const result = await writeOps(ed, { ops, expectedRevision: rev, label: "Agent apply", requestId, reveal: "ifOffscreen" });
        if (!result.ok) return result;
        receipts.set(requestId, { fingerprint, result: structuredClone(result) });
        while (receipts.size > RECEIPT_CAP) receipts.delete(receipts.keys().next().value);
        return result;
      } finally {
        locks.delete(ed.uid);
      }
    },
  };

  const resultTool = {
    name: "px_result",
    readOnly: true,
    description: "The stored receipt of an earlier px_apply by requestId (the last 50 of this session). Use it when a reply was lost; nothing is written.",
    parameters: {
      type: "object",
      required: ["requestId"],
      properties: { requestId: { type: "string", description: "The requestId you sent to px_apply." } },
      additionalProperties: false,
    },
    execute({ requestId } = {}) {
      if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return coded("BAD_INPUT", "requestId must be 1-80 characters of letters, digits, _ . -");
      const prior = receipts.get(requestId);
      if (!prior) return coded("NOT_FOUND", "No receipt for that requestId in this session", { recover: "The apply was not made, or this session is newer than it. Read the drawing with px_read_scene to see its state." });
      const { ok: _ok, ...stored } = structuredClone(prior.result);
      return { ok: true, requestId, ...stored, stored: true };
    },
  };

  const getSelection = {
    name: "px_get_selection",
    readOnly: true,
    description: "The selected elements of the open drawing (with their labels) in px_read_scene form, their bounds and the revision.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute() {
      const ed = liveTarget("");
      if (ed.error) return coded("NOT_OPEN", ed.error);
      const packet = selectionPacket({ elements: all(ed.app), selectedIds: selectedOf(ed.app), drawingUid: ed.uid, pageTitle: pageTitleOf(ed.uid) });
      return { ok: true, ...packet };
    },
  };

  const listCommands = {
    name: "px_list_commands",
    readOnly: true,
    description: "List Plexus commands (id, label, group, and when and hint where known). Rows with interactive: true need a person; px_run_command refuses them. Pass query to filter, e.g. 'align'.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Case-insensitive; every word must appear in the label, id or group." },
        group: { type: "string", description: "Exact group name, case-insensitive." },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Max commands to return (default 500)." },
      },
      additionalProperties: false,
    },
    execute({ query, group, limit } = {}) {
      let commands = [];
      try { commands = publicApi?.commands?.() ?? []; } catch { commands = []; }
      if (!Array.isArray(commands)) commands = [];
      const words = clean(query).toLowerCase().split(/\s+/).filter(Boolean);
      const wantGroup = clean(group).toLowerCase();
      const matches = commands.filter((c) => {
        if (wantGroup && String(c?.group ?? "").toLowerCase() !== wantGroup) return false;
        const hay = `${c?.label ?? ""} ${c?.id ?? ""} ${c?.group ?? ""}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
      const slice = matches.slice(0, clamp(limit, 1, 500, 500)).map((c) => ({
        ...c,
        ...(c?.when !== undefined ? { when: publicWhen(c.when) } : {}),
        ...(typeof c?.hint === "string" && c.hint ? { hint: c.hint } : {}),
      }));
      return { ok: true, commands: slice, count: slice.length, total: matches.length, truncated: matches.length > slice.length };
    },
  };

  const runCommand = {
    name: "px_run_command",
    readOnly: false,
    description: "Run one Plexus command on the open drawing by id. Needs uid. A command that needs input takes it from answers (an object per form, an id or index per pick); nothing opens.",
    parameters: {
      type: "object",
      required: ["uid", "id"],
      properties: {
        uid: { type: "string", description: "The drawing open full-screen. Never guessed: px_status shows the open one." },
        id: { type: "string", minLength: 1, description: "Command id from px_list_commands." },
        answers: { type: "array", description: "Optional answers for the command's prompts, in order.", items: {} },
      },
      additionalProperties: false,
    },
    async execute({ uid, id, answers } = {}) {
      if (!clean(uid)) return coded("BAD_INPUT", "uid is required; a write never guesses the open drawing", { recover: NEEDS_UID });
      const want = clean(id);
      if (!want) return coded("BAD_INPUT", "id is required");
      if (!publicApi?.run) return coded("UNAVAILABLE", "Commands are unavailable");
      const ed = liveTarget(uid);
      if (ed.error) return coded("NOT_OPEN", "not-open", { message: ed.error });
      const liveIds = (app) => all(app).filter((el) => el && !el.isDeleted).map((el) => el.id);
      const before = new Set(liveIds(ed.app));
      const result = await publicApi.run(want, { answers: Array.isArray(answers) ? answers : [] });
      const out = result && result.ok === false ? withCode(result, codeForRun(result)) : result;
      if (!isPlain(out)) return out;
      let revealed = "none";
      let moved = null;
      if (out.ok !== false) {
        const live = all(ed.app).filter((el) => el && !el.isDeleted);
        const added = live.filter((el) => !el.containerId && !before.has(el.id)).map((el) => el.id);
        if (added.length && before.size) moved = await moveOffExisting(ed, live, before);
        if (added.length) {
          revealed = before.size ? "ifOffscreen" : "fit";
          revealAfter(ed.app, revealed, added);
        }
      }
      return { uid: ed.uid, ...out, revealed, ...(moved ? { moved } : {}) };
    },
  };

  // CLI-22: per picture original, thumbnail, placeholder or none, then shrink to maxBytes (thumbnails first).
  async function applyThumbPolicy(svg, ed, { images, originalIds, maxBytes, imagePolicy }) {
    const policy = imagePolicy ?? {};
    const mode = policy.mode ?? images;
    const maxThumbPx = policy.maxThumbPx ?? THUMB_DEFAULT_PX;
    const cap = policy.maxBytes ?? maxBytes ?? null;
    const thumb = thumbnailer ?? canvasThumbnailer(win);
    const before = svg.length;
    const rows = imageInventory(all(ed.app), filesOf(ed.app)).filter((r) => r.fileId);
    const keep = new Set(originalIds ?? []);
    const labels = new Map();
    const modeOf = new Map();
    for (const row of rows) {
      const text = row.label || (row.tags && row.tags.join(", ")) || "";
      if (text) labels.set(row.fileId, text);
      const m = imageModeFor(row, { mode, rules: policy.rules ?? [], keep });
      const prev = modeOf.get(row.fileId);
      // One file can back several pictures: the most visible choice wins.
      if (!prev || IMAGE_MODES.indexOf(m) < IMAGE_MODES.indexOf(prev)) modeOf.set(row.fileId, m);
    }
    const present = new Set([...svg.matchAll(SYMBOL_RE)].map((m) => m[1]));
    for (const fileId of present) if (!modeOf.has(fileId)) modeOf.set(fileId, mode);
    const pick = (m) => new Set([...modeOf].filter(([, v]) => v === m).map(([k]) => k));
    let out = svg;
    const thumbs = await thumbnailSvgImages(out, pick("thumbnail"), { maxThumbPx, thumb });
    out = thumbs.svg;
    for (const f of thumbs.failed) modeOf.set(f, "placeholder");
    const stay = (...modes) => new Set([...modeOf].filter(([, v]) => !modes.includes(v)).map(([k]) => k));
    out = applyImagePolicy(out, { mode: "none", keep: stay("none") }).svg;
    out = applyImagePolicy(out, { mode: "placeholder", keep: stay("placeholder", "none"), labels }).svg;
    if (Number.isFinite(cap) && out.length > cap) {
      const originals = new Set([...pick("original")].filter((f) => !rows.some((r) => r.fileId === f && keep.has(r.id))));
      const more = await thumbnailSvgImages(out, originals, { maxThumbPx, thumb });
      out = more.svg;
      for (const f of more.done) modeOf.set(f, "thumbnail");
      if (out.length > cap) {
        const fixed = new Set([...modeOf].filter(([f, v]) => v === "placeholder" || rows.some((r) => r.fileId === f && keep.has(r.id))).map(([k]) => k));
        const shrunk = applyImagePolicy(out, { mode: "original", keep: fixed, labels, maxBytes: cap });
        out = shrunk.svg;
        for (const item of shrunk.receipt.items) if (item.shown === "placeholder" && !fixed.has(item.fileId)) modeOf.set(item.fileId, "placeholder");
      }
    }
    const shown = [...present];
    const count = (m) => shown.filter((f) => modeOf.get(f) === m).length;
    return {
      svg: out,
      receipt: {
        total: shown.length,
        original: count("original"),
        thumbnail: count("thumbnail"),
        placeholder: count("placeholder"),
        removed: count("none"),
        savedBytes: Math.max(0, before - out.length),
        maxThumbPx,
        fits: !Number.isFinite(cap) || out.length <= cap,
        ...(thumbs.failed.size ? { thumbnailFailed: thumbs.failed.size } : {}),
      },
    };
  }

  const exportImage = {
    name: "px_export_image",
    readOnly: true,
    description: "Export a drawing as PNG or SVG. theme, padding, area, selection and (PNG) maxPixels apply to the open drawing. images and maxBytes keep an SVG small; see px_guide images.",
    parameters: {
      type: "object",
      required: ["format"],
      properties: {
        uid: { type: "string", description: "Drawing block uid; default the open drawing." },
        format: { type: "string", enum: ["png", "svg"] },
        selectionOnly: { type: "boolean", description: "Only the shapes selected in the open drawing." },
        selection: { type: "array", maxItems: MAX_EXPORT_IDS, items: { type: "string" }, description: "Only these element ids (open drawing)." },
        area: { type: "object", description: "{x, y, w, h} in scene coordinates: the elements that touch this box (open drawing).", properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } }, additionalProperties: false },
        theme: { type: "string", enum: ["light", "dark"], description: "Colour theme for this export only (open drawing)." },
        padding: { type: "integer", minimum: 0, maximum: MAX_PADDING, description: "Pixels of space around the shapes (default 10; open drawing)." },
        maxPixels: { type: "integer", minimum: 1000, maximum: 400_000_000, description: "PNG only: total pixel budget. The scale is lowered to fit, down to 1; the reply says so." },
        maxWidth: { type: "integer", minimum: 64, maximum: 2000, description: "PNG width cap in pixels (default 800 for a saved drawing)." },
        images: { type: "string", enum: ["original", "thumbnail", "placeholder", "none"], description: "SVG only: how pictures appear. Default original. thumbnail shrinks raster pictures (see imagePolicy)." },
        imagePolicy: {
          type: "object",
          description: "SVG only: {mode, maxThumbPx, maxBytes, rules:[{ids|fileIds|mimeTypes|tags|minBytes, mode}]}. The first matching rule sets a picture's mode. See px_guide images.",
          properties: {
            mode: { type: "string", enum: [...IMAGE_MODES] },
            maxThumbPx: { type: "integer", minimum: THUMB_MIN_PX, maximum: THUMB_MAX_PX },
            maxBytes: { type: "integer", minimum: 1000, maximum: MAX_BYTES_CAP },
            rules: { type: "array", maxItems: 50, items: { type: "object" } },
          },
          additionalProperties: false,
        },
        originalIds: { type: "array", items: { type: "string" }, description: "With images placeholder or none: picture element ids that stay original." },
        maxBytes: { type: "integer", minimum: 1000, maximum: MAX_BYTES_CAP, description: "Result size cap. SVG: the largest pictures become placeholders until it fits." },
      },
      additionalProperties: false,
    },
    async execute({ uid, format, selectionOnly = false, selection, area, theme, padding, maxPixels, maxWidth, images = "original", originalIds, maxBytes, imagePolicy } = {}) {
      if (format !== "png" && format !== "svg") return coded("BAD_INPUT", "format must be png or svg");
      if (!IMAGE_MODES.includes(images)) return coded("BAD_INPUT", "images must be original, thumbnail, placeholder or none");
      const policyProblem = checkImagePolicy(imagePolicy);
      if (policyProblem) return coded("BAD_INPUT", policyProblem);
      if (imagePolicy !== undefined && format !== "svg") return coded("BAD_INPUT", "imagePolicy needs format svg");
      if (maxBytes !== undefined && !(Number.isInteger(maxBytes) && maxBytes >= 1000 && maxBytes <= MAX_BYTES_CAP)) return coded("BAD_INPUT", "maxBytes must be a whole number from 1000 to 33554432");
      if (originalIds !== undefined && !(Array.isArray(originalIds) && originalIds.length <= 500 && originalIds.every((id) => typeof id === "string"))) return coded("BAD_INPUT", "originalIds must be a list of element ids");
      if (theme !== undefined && theme !== "light" && theme !== "dark") return coded("BAD_INPUT", "theme must be light or dark");
      if (padding !== undefined && !(Number.isInteger(padding) && padding >= 0 && padding <= MAX_PADDING)) return coded("BAD_INPUT", `padding must be a whole number from 0 to ${MAX_PADDING}`);
      if (maxPixels !== undefined && !(Number.isInteger(maxPixels) && maxPixels >= 1000 && maxPixels <= 400_000_000)) return coded("BAD_INPUT", "maxPixels must be a whole number from 1000 to 400000000");
      if (maxPixels !== undefined && format !== "png") return coded("BAD_INPUT", "maxPixels needs format png");
      if (selection !== undefined && !(Array.isArray(selection) && selection.length > 0 && selection.length <= MAX_EXPORT_IDS && selection.every((id) => typeof id === "string" && id))) return coded("BAD_INPUT", `selection must be a list of 1 to ${MAX_EXPORT_IDS} element ids`);
      if (area !== undefined && !checkArea(area)) return coded("BAD_INPUT", "area must be {x, y, w, h} with finite numbers and w, h above 0");
      if ((selectionOnly === true ? 1 : 0) + (selection !== undefined ? 1 : 0) + (area !== undefined ? 1 : 0) > 1) return coded("BAD_INPUT", "give only one of selectionOnly, selection and area");
      const live = theme !== undefined || padding !== undefined || selection !== undefined || area !== undefined || maxPixels !== undefined || selectionOnly === true;
      // Which elements to export: undefined = the whole drawing. Resolved against the open drawing only.
      const pickIds = (ed) => {
        if (selectionOnly === true) {
          const ids = selectedOf(ed.app);
          return ids.length ? ids : coded("BAD_INPUT", "Nothing is selected");
        }
        if (selection !== undefined) {
          const have = new Set(all(ed.app).filter((el) => el && !el.isDeleted).map((el) => el.id));
          return selection.every((id) => have.has(id)) ? selection : coded("NOT_FOUND", "selection names an element that is not in the drawing");
        }
        if (area !== undefined) {
          const ids = idsInArea(all(ed.app), area);
          return ids.length ? ids : coded("BAD_INPUT", "No element touches that area");
        }
        return undefined;
      };
      if (format === "png") {
        if (images !== "original") return coded("BAD_INPUT", "images thumbnail, placeholder and none need format svg");
        if (!live) {
          const target = clean(uid) || openEditor()?.uid;
          if (!target) return coded("NOT_OPEN", "No drawing is open; pass uid");
          const width = clamp(maxWidth, 64, 2000, 800);
          let blob = null;
          try { blob = await publicApi?.thumbnail?.(target, { maxWidth: width, render: true }); } catch { blob = null; }
          if (!blob || typeof blob.arrayBuffer !== "function") return coded("EXPORT_FAILED", `Could not render drawing ${target}`);
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const dataUrl = `data:image/png;base64,${toBase64(bytes)}`;
          if (dataUrl.length > PNG_CHARS_CAP || (maxBytes !== undefined && bytes.length > maxBytes)) return coded("TOO_LARGE", "The image is too large; lower maxWidth or use svg with images placeholder");
          return { ok: true, uid: target, format: "png", mimeType: "image/png", bytes: bytes.length, maxWidth: width, dataUrl, source: "saved" };
        }
        const ed = liveTarget(uid);
        if (ed.error) return coded("NOT_OPEN", `${ed.error}. A PNG with theme, padding, area, selection or maxPixels needs the open drawing.`);
        const scene = publicApi?.scene?.(ed.uid);
        if (!scene?.exportPng) return coded("UNAVAILABLE", "The drawing is not ready");
        const ids = pickIds(ed);
        if (ids && ids.ok === false) return ids;
        const elements = all(ed.app).filter((el) => el && !el.isDeleted);
        const chosen = ids ? new Set(ids) : null;
        const subset = chosen ? elements.filter((el) => chosen.has(el.id) || (el.type === "text" && el.containerId && chosen.has(el.containerId))) : elements;
        const pad = padding ?? DEFAULT_PADDING;
        const fit = fitScale(subset, { scale: DEFAULT_SCALE, padding: pad, maxPixels: maxPixels ?? null, maxWidth: maxWidth ?? null });
        if (!fit.ok && fit.empty) return coded("BAD_INPUT", "There is nothing to export");
        if (!fit.ok) return coded("TOO_LARGE", "Even at scale 1 the picture is over the pixel budget", { pixels: fit.pixels, recover: "Export a smaller selection or area, or raise maxPixels." });
        let blob = null;
        try { blob = await scene.exportPng(ids, { scale: fit.scale, padding: pad, ...(theme ? { theme } : {}) }); } catch (error) { return coded("EXPORT_FAILED", `Export failed: ${String(error?.message || error)}`); }
        if (!blob || typeof blob.arrayBuffer !== "function") return coded("EXPORT_FAILED", "Export returned nothing");
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const dataUrl = `data:image/png;base64,${toBase64(bytes)}`;
        if (dataUrl.length > PNG_CHARS_CAP || (maxBytes !== undefined && bytes.length > maxBytes)) return coded("TOO_LARGE", "The image is too large; lower maxPixels or export less");
        const size = { width: fit.width, height: fit.height, pixels: fit.pixels };
        return {
          ok: true, uid: ed.uid, format: "png", mimeType: "image/png", bytes: bytes.length, dataUrl, source: "live", revision: sceneRevision(all(ed.app)),
          scale: fit.scale, size, theme: theme ?? "light", padding: pad,
          ...(fit.lowered ? { scaleLowered: true, warnings: [`The scale was lowered from ${DEFAULT_SCALE} to ${fit.scale} to fit the pixel budget.`] } : {}),
        };
      }
      const ed = liveTarget(uid);
      if (ed.error) {
        if (selectionOnly === true) return coded("NOT_OPEN", `${ed.error}. selectionOnly needs the open drawing.`);
        const targetUid = clean(uid);
        const drawing = targetUid ? host?.drawing?.(targetUid) : null;
        const rawEls = drawing?.elements ? liveElements(drawing.elements) : [];
        if (!targetUid || !drawing || !rawEls.length) return coded("NOT_OPEN", `${ed.error}. SVG export needs the open drawing or a saved drawing uid.`);
        let pickIdsClosed;
        if (selection !== undefined) {
          const have = new Set(rawEls.map((el) => el.id));
          if (!selection.every((id) => have.has(id))) return coded("NOT_FOUND", "selection names an element that is not in the drawing");
          pickIdsClosed = selection;
        } else if (area !== undefined) {
          const hit = idsInArea(rawEls, area);
          if (!hit.length) return coded("BAD_INPUT", "No element touches that area");
          pickIdsClosed = hit;
        }
        let svg;
        let renderOut;
        try {
          renderOut = renderSceneSvg(drawing.elements, drawing.appState ?? {}, {
            ...(pickIdsClosed ? { ids: pickIdsClosed } : {}),
            ...(theme ? { theme } : {}),
            ...(padding !== undefined ? { padding } : {}),
            files: drawing.files ?? {},
          });
          if (renderOut?.ok === false) {
            return renderOut.code === "NOT_FOUND" ? coded("NOT_FOUND", renderOut.error || "Nothing to export") : coded("EXPORT_FAILED", renderOut.error || "Export failed");
          }
          svg = renderOut?.svg ?? "";
        } catch (error) {
          return coded("EXPORT_FAILED", `Export failed: ${String(error?.message || error)}`);
        }
        if (!svg) return coded("EXPORT_FAILED", "Export returned nothing");
        const closedPool = pickIdsClosed ? rawEls.filter((el) => pickIdsClosed.includes(el.id)) : rawEls;
        const missingImgCount = closedPool.filter((el) => el.type === "image" && !(el.fileId && drawing.files?.[el.fileId]?.dataURL)).length;
        let imageReceipt;
        if (images !== "original" || maxBytes !== undefined || imagePolicy !== undefined) {
          const mode = imagePolicy?.mode ?? (images === "thumbnail" ? "placeholder" : images);
          const labels = new Map();
          const keep = new Set();
          const wanted = new Set(originalIds ?? []);
          for (const row of imageInventory(drawing.elements, drawing.files ?? {})) {
            if (!row.fileId) continue;
            const text = row.label || (row.tags && row.tags.join(", ")) || "";
            if (text) labels.set(row.fileId, text);
            if (wanted.has(row.id)) keep.add(row.fileId);
          }
          const res = applyImagePolicy(svg, { mode, keep, labels, maxBytes: (imagePolicy?.maxBytes ?? maxBytes) ?? null });
          svg = res.svg;
          imageReceipt = res.receipt;
        } else if (missingImgCount > 0) {
          imageReceipt = { total: missingImgCount, original: 0, placeholder: missingImgCount, removed: 0 };
        }
        const cap = imagePolicy?.maxBytes ?? maxBytes;
        if (svg.length > SVG_CHARS_CAP || (cap !== undefined && svg.length > cap)) {
          return coded("TOO_LARGE", cap !== undefined ? "The SVG is still over maxBytes; export a selection or raise maxBytes" : "The SVG is too large; export a selection or set images to placeholder", { ...(imageReceipt ? { images: imageReceipt } : {}) });
        }
        const warnings = missingImgCount > 0 ? [`Closed drawing SVG drew ${missingImgCount} image${missingImgCount === 1 ? "" : "s"} as placeholders; open the drawing for embedded images.`] : undefined;
        return { ok: true, uid: targetUid, format: "svg", mimeType: "image/svg+xml", bytes: svg.length, svg, revision: sceneRevision(drawing.elements), source: "saved", vector: true, ...(theme ? { theme } : {}), ...(imageReceipt ? { images: imageReceipt } : {}), ...(warnings ? { warnings } : {}) };
      }
      const scene = publicApi?.scene?.(ed.uid);
      if (!scene?.exportSvg) return coded("UNAVAILABLE", "The drawing is not ready");
      const ids = pickIds(ed);
      if (ids && ids.ok === false) return ids;
      const opts = { ...(theme ? { theme } : {}), ...(padding !== undefined ? { padding } : {}) };
      let svg;
      try { svg = await scene.exportSvg(ids, Object.keys(opts).length ? opts : undefined); } catch (error) { return coded("EXPORT_FAILED", `Export failed: ${String(error?.message || error)}`); }
      if (typeof svg !== "string" || !svg) return coded("EXPORT_FAILED", "Export returned nothing");
      let imageReceipt;
      let thumbReceipt;
      if (images === "thumbnail" || imagePolicy !== undefined) {
        const out = await applyThumbPolicy(svg, ed, { images, originalIds, maxBytes, imagePolicy });
        svg = out.svg;
        thumbReceipt = out.receipt;
      } else if (images !== "original" || maxBytes !== undefined) {
        const elements = all(ed.app);
        const labels = new Map();
        const keep = new Set();
        const wanted = new Set(originalIds ?? []);
        for (const row of imageInventory(elements, filesOf(ed.app))) {
          if (!row.fileId) continue;
          const text = row.label || (row.tags && row.tags.join(", ")) || "";
          if (text) labels.set(row.fileId, text);
          if (wanted.has(row.id)) keep.add(row.fileId);
        }
        const out = applyImagePolicy(svg, { mode: images, keep, labels, maxBytes: maxBytes ?? null });
        svg = out.svg;
        imageReceipt = out.receipt;
      }
      const cap = imagePolicy?.maxBytes ?? maxBytes;
      if (svg.length > SVG_CHARS_CAP || (cap !== undefined && svg.length > cap)) {
        return coded("TOO_LARGE", cap !== undefined ? "The SVG is still over maxBytes; export a selection or raise maxBytes" : "The SVG is too large; export a selection or set images to placeholder", { ...(imageReceipt ? { images: imageReceipt } : {}), ...(thumbReceipt ? { imageReceipt: thumbReceipt } : {}) });
      }
      return { ok: true, uid: ed.uid, format: "svg", mimeType: "image/svg+xml", bytes: svg.length, svg, revision: sceneRevision(all(ed.app)), source: "live", ...(theme ? { theme } : {}), ...(imageReceipt ? { images: imageReceipt } : {}), ...(thumbReceipt ? { imageReceipt: thumbReceipt } : {}) };
    },
  };

  const status = {
    name: "px_status",
    readOnly: true,
    description: "Readiness report: Plexus and API version, the open drawing, whether Compass and Plexus Diagram are present, command and tool counts, the error codes, and a list of problems.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
    execute() {
      const problems = [];
      let graph = null;
      try { graph = host?.graphName?.() ?? null; } catch { graph = null; }
      if (!graph) problems.push("Roam graph is not available");
      let commandCount = null;
      try { commandCount = publicApi?.commands?.().length ?? null; } catch { commandCount = null; }
      if (!publicApi) problems.push("The Plexus API is not available");
      else if (!commandCount) problems.push("No commands are registered yet");
      const open = openEditor();
      let compass = false;
      try { compass = !!compassApi(win); } catch { compass = false; }
      let diagram = false;
      try {
        diagram = !!win?.RoamPlexusDiagram || Object.keys(win?.RoamExtensionTools ?? {}).some((k) => /diagram/i.test(k));
      } catch { diagram = false; }
      return {
        ok: true,
        ready: problems.length === 0,
        version: String(version),
        apiVersion: publicApi?.apiVersion ?? null,
        open: open ? { uid: open.uid, pageTitle: pageTitleOf(open.uid) } : null,
        compass,
        plexusDiagram: diagram,
        commands: commandCount,
        tools: list.length + extraToolCount,
        errorCodes: [...ERROR_CODE_LIST],
        errorCatalog: ERROR_CODE_LIST.map((code) => ({ code, ...ERROR_META[code], aliases: [...ERROR_META[code].aliases], recover: ERROR_CODES[code] })),
        problems,
      };
    },
  };

  const createDrawing = {
    name: "px_create_drawing",
    readOnly: false,
    description: "Create a drawing block on a page, under a block, or on a new page Drawings/<name>. With ops or a template it opens the drawing on screen to fill it; do that only when the person expects it.",
    parameters: {
      type: "object",
      properties: {
        page: { type: "string", description: "Title of an existing page to add the drawing to." },
        parentUid: { type: "string", description: "Block or page uid to add the drawing under." },
        name: { type: "string", description: "Name for a new page Drawings/<name>. Refused when it exists." },
        template: { type: "string", description: "A starter name or a template from the Plexus/Templates page." },
        ops: { type: "array", maxItems: MAX_OPS, items: { type: "object" }, description: "First batch, the same ops px_apply takes." },
      },
      additionalProperties: false,
    },
    async execute({ page, parentUid, name, template, ops } = {}) {
      const given = [page, parentUid, name].filter((v) => v !== undefined && v !== null && v !== "");
      if (given.length !== 1 || given.some((v) => typeof v !== "string")) return coded("BAD_INPUT", "Give exactly one of page, parentUid or name");
      if (template !== undefined && typeof template !== "string") return coded("BAD_INPUT", "template must be a name");
      if (ops !== undefined && !Array.isArray(ops)) return coded("BAD_INPUT", "ops must be a list");
      if (ops !== undefined && ops.length > MAX_OPS) return coded("BAD_INPUT", `At most ${MAX_OPS} ops per call`);
      const wantsContent = (Array.isArray(ops) && ops.length > 0) || !!clean(template);
      let args;
      if (clean(page)) {
        let pageUid = null;
        try { pageUid = host?.pageUidByTitle?.(clean(page)) ?? null; } catch { pageUid = null; }
        if (!pageUid) return coded("NOT_FOUND", "That page does not exist");
        args = { pageUid, order: "last" };
      } else if (clean(parentUid)) {
        const want = clean(parentUid);
        let known = false;
        try { known = !!host?.blockInfo?.(want) || host?.pageTitleOf?.(want) != null; } catch { known = false; }
        if (!known) return coded("NOT_FOUND", "That block or page does not exist");
        args = { parentUid: want, order: "last" };
      } else {
        const title = String(name).replace(/\[\[|\]\]|#/g, "").replace(/\s+/g, " ").trim();
        if (!title || title.length > NAME_MAX) return coded("BAD_INPUT", `name must be 1 to ${NAME_MAX} characters`);
        let exists = null;
        try { exists = host?.pageUidByTitle?.(`Drawings/${title}`) ?? null; } catch { exists = null; }
        if (exists) return coded("ALREADY_EXISTS", "A drawing page with that name exists");
        args = { title };
      }
      let base = null;
      if (clean(template)) {
        const found = templateElements(clean(template));
        if (!found) return coded("NOT_FOUND", "No starter or template with that name", { templates: templateNames() });
        base = found;
      }
      if (Array.isArray(ops) && ops.length && !ops.some((o) => isPlain(o) && (o.op === "image" || o.op === "icon"))) {
        const dry = planOps(base ?? [], ops, { newId, measure: scenes?.measure });
        if (dry.errors.length) return coded("BAD_INPUT", "invalid", { errors: dry.errors, message: "Nothing was created." });
      }
      if (locks.has("create")) return coded("BUSY", "busy", { message: "A drawing is still being created; retry after the first call returns." });
      locks.add("create");
      try {
        let closed = null;
        if (wantsContent) {
          const freed = await freeScreen();
          if (freed?.ok === false) return freed;
          closed = freed?.closed ?? null;
        }
        let made;
        try { made = await publicApi?.create?.(args); } catch (error) { return coded("WRITE_FAILED", "create-failed", { message: String(error?.message || error) }); }
        if (!made?.uid) return coded("UNAVAILABLE", "The drawing could not be created");
        const where = { uid: made.uid, pageUid: made.pageUid ?? null };
        if (!wantsContent) return { ok: true, ...where, opened: false, created: [], revision: sceneRevision([]) };
        if (closed) where.closed = closed;
        try { await publicApi.whenOpen(made.uid); } catch (error) { return coded("NOT_OPEN", "open-failed", { ...where, message: `The drawing was created but could not be opened to fill it: ${String(error?.message || error)}` }); }
        const ed = openEditor();
        if (!ed || ed.uid !== made.uid) return coded("NOT_OPEN", "open-failed", { ...where, message: "The drawing was created but is not open to fill." });
        const result = await writeOps(ed, { ops, base, label: "Agent create", requestId: null, reveal: "fit" });
        if (!result.ok) return { ...result, ...where, message: `${result.message ?? ""} The empty drawing was created.`.trim() };
        const { receipt: _receipt, ...rest } = result;
        return { ...rest, ...where, opened: true };
      } finally {
        locks.delete("create");
      }
    },
  };

  const MINDMAP_LAYOUTS = ["right", "left", "both", "down", "up", "org", "radial", "fishbone", "cause", "flow"];

  const drawGraph = {
    name: "px_draw_graph",
    readOnly: false,
    description: "Draw nodes and links and let Plexus place them (layered, tree, radial or grid). No coordinates needed. One undo step.",
    parameters: {
      type: "object",
      required: ["nodes", "requestId"],
      properties: {
        uid: { type: "string", description: "Drawing block uid, open full-screen; then expectedRevision is required. Give uid or create." },
        expectedRevision: { type: "string", description: "Revision from px_read_scene or px_revision (with uid)." },
        create: {
          type: "object",
          description: "Create the drawing and open it: exactly one of page (existing title), parentUid, or name (new page Drawings/<name>).",
          properties: { page: { type: "string" }, parentUid: { type: "string" }, name: { type: "string" } },
          additionalProperties: false,
        },
        requestId: { type: "string", description: "1-80 chars [A-Za-z0-9_.-]; a repeat returns the first receipt without writing again." },
        dryRun: { type: "boolean", description: "true: plan only; nothing is written or created." },
        nodes: {
          type: "array", minItems: 1, maxItems: MAX_GRAPH_NODES,
          description: "{id (local, 1-40 chars [A-Za-z0-9_.-]), label (may contain \\n), shape? (box, round, ellipse, diamond, sticky, text; default round), color? (yellow, blue, green, coral, sand, paper, red, teal, grey or #hex), width?}.",
          items: { type: "object", required: ["id", "label"], properties: { id: { type: "string" }, label: { type: "string" }, shape: { type: "string", enum: [...GRAPH_SHAPES] }, color: { type: "string", description: `${Object.keys(GRAPH_COLORS).join(", ")} or #hex` }, width: { type: "number" } }, additionalProperties: false },
        },
        edges: {
          type: "array", maxItems: MAX_GRAPH_EDGES,
          description: "{from, to (node ids), label?, style? (solid, dashed, dotted), heads? (end, both, none), kind? (elbow, straight, curved; default elbow for layered, straight otherwise)}. A loop back to an earlier node is fine.",
          items: { type: "object", required: ["from", "to"], properties: { from: { type: "string" }, to: { type: "string" }, label: { type: "string" }, style: { type: "string", enum: [...EDGE_STYLES] }, heads: { type: "string", enum: [...EDGE_HEADS] }, kind: { type: "string", enum: [...EDGE_KINDS] } }, additionalProperties: false },
        },
        layout: {
          type: "object",
          description: "{kind? layered|tree|radial|grid (default layered), direction? right|down|left|up (default down), layerGap?, nodeGap?}",
          properties: { kind: { type: "string", enum: LAYOUT_KINDS.map((k) => k.value) }, direction: { type: "string", enum: [...LAYOUT_DIRECTIONS] }, layerGap: { type: "number" }, nodeGap: { type: "number" } },
          additionalProperties: false,
        },
        frame: { type: "string", description: "Wrap everything in a frame with this name." },
        at: { type: "object", description: "{x, y}: top-left of the result. Default: (0, 0) in an empty drawing, else 160 px right of the existing content.", properties: { x: { type: "number" }, y: { type: "number" } }, additionalProperties: false },
      },
      additionalProperties: false,
    },
    async execute(args = {}) {
      const { uid, expectedRevision, create, requestId, dryRun, nodes, edges, layout, frame, at } = isPlain(args) ? args : {};
      if (typeof requestId !== "string" || !REQUEST_ID.test(requestId)) return coded("BAD_INPUT", "requestId must be 1-80 characters of letters, digits, _ . -");
      if (dryRun !== undefined && typeof dryRun !== "boolean") return coded("BAD_INPUT", "dryRun must be true or false");
      const hasUid = clean(uid) !== "";
      if (hasUid === (create !== undefined)) return coded("BAD_INPUT", "Give exactly one of uid (an open drawing) or create (a new one)", { recover: NEEDS_UID });
      if (hasUid && typeof expectedRevision !== "string") return coded("BAD_INPUT", "expectedRevision is required with uid", { recover: "Read the drawing with px_read_scene or px_revision and pass its revision." });
      let createArgs = null;
      if (!hasUid) {
        if (!isPlain(create)) return coded("BAD_INPUT", "create must be an object with page, parentUid or name");
        const given = ["page", "parentUid", "name"].filter((k) => create[k] !== undefined && create[k] !== "");
        if (given.length !== 1 || typeof create[given[0]] !== "string" || Object.keys(create).some((k) => !["page", "parentUid", "name"].includes(k))) return coded("BAD_INPUT", "create takes exactly one of page, parentUid or name");
        createArgs = { [given[0]]: create[given[0]] };
      }
      const input = checkGraphInput({ nodes, edges, layout, at, frame });
      if (input.errors.length) return coded("BAD_INPUT", "invalid", { errors: input.errors.slice(0, 20), message: "Nothing was drawn.", recover: "Fix the fields the errors name (node ids are local names; every edge from and to must match one) and call again." });
      const fingerprint = JSON.stringify({ uid: clean(uid), create: createArgs, nodes, edges: edges ?? null, layout: layout ?? null, frame: frame ?? null, at: at ?? null });
      const build = (scene) => {
        const bounds = scene ? checkLayout(scene).bounds : null;
        return planGraph(input, { at: isPlain(at) ? { x: at.x, y: at.y } : null, frame: clean(frame) || null, sceneBounds: bounds, newId, measure: scenes?.measure });
      };
      const report = (els) => {
        const r = checkGraphLayout(els);
        return { bounds: r.bounds, problems: { total: r.total, counts: r.counts, findings: r.findings.slice(0, 10) } };
      };
      const finish = (made, written, extra) => {
        const { ids, edgeIds, elements, warnings } = made;
        const out = { ok: true, ...extra, ids, edgeIds, ...report(elements), ...(warnings?.length ? { warnings } : {}) };
        if (written) Object.assign(out, { revision: written.revision, saved: written.saved, receipt: written.receipt });
        return out;
      };
      const replay = () => {
        const prior = receipts.get(requestId);
        if (!prior) return null;
        if (prior.fingerprint !== fingerprint) return coded("BAD_INPUT", "requestId was already used for a different graph; use a new requestId");
        return { ...structuredClone(prior.result), replayed: true };
      };
      const remember = (out) => {
        receipts.set(requestId, { fingerprint, result: structuredClone(out) });
        while (receipts.size > RECEIPT_CAP) receipts.delete(receipts.keys().next().value);
      };
      if (hasUid) {
        if (dryRun) {
          const target = liveTarget(uid);
          if (target.error) return coded("NOT_OPEN", "not-open", { message: `${target.error}. px_draw_graph never writes a closed drawing.` });
          const made = build(all(target.app));
          if (!made.ok) return coded("BAD_INPUT", "invalid", { errors: made.errors, message: "Nothing was drawn." });
          return { ...finish(made, null, { uid: target.uid, created: false, dryRun: true, applied: false }), revision: sceneRevision(all(target.app)) };
        }
        const prior = replay();
        if (prior) return prior;
        const ed = liveTarget(uid);
        if (ed.error) return coded("NOT_OPEN", "not-open", { message: `${ed.error}. px_draw_graph never writes a closed drawing.` });
        if (locks.has(ed.uid)) return coded("BUSY", "busy", { message: "A write to this drawing is still running; retry after the first call returns." });
        locks.add(ed.uid);
        try {
          const made = build(all(ed.app));
          if (!made.ok) return coded("BAD_INPUT", "invalid", { errors: made.errors, message: "Nothing was drawn." });
          const written = await writeOps(ed, { ops: [], base: made.elements, expectedRevision, label: "Agent graph", requestId, reveal: "ifOffscreen" });
          if (!written.ok) return written;
          const out = finish(made, written, { uid: ed.uid, created: false, applied: true });
          remember(out);
          return out;
        } finally {
          locks.delete(ed.uid);
        }
      }
      const made = build(null);
      if (!made.ok) return coded("BAD_INPUT", "invalid", { errors: made.errors, message: "Nothing was drawn." });
      if (dryRun) return finish(made, null, { uid: null, created: false, dryRun: true, applied: false });
      const prior = replay();
      if (prior) return prior;
      let makeArgs;
      if (createArgs.page !== undefined) {
        let pageUid = null;
        try { pageUid = host?.pageUidByTitle?.(clean(createArgs.page)) ?? null; } catch { pageUid = null; }
        if (!pageUid) return coded("NOT_FOUND", "That page does not exist");
        makeArgs = { pageUid, order: "last" };
      } else if (createArgs.parentUid !== undefined) {
        const want = clean(createArgs.parentUid);
        let known = false;
        try { known = !!host?.blockInfo?.(want) || host?.pageTitleOf?.(want) != null; } catch { known = false; }
        if (!known) return coded("NOT_FOUND", "That block or page does not exist");
        makeArgs = { parentUid: want, order: "last" };
      } else {
        const title = String(createArgs.name).replace(/\[\[|\]\]|#/g, "").replace(/\s+/g, " ").trim();
        if (!title || title.length > NAME_MAX) return coded("BAD_INPUT", `name must be 1 to ${NAME_MAX} characters`);
        let exists = null;
        try { exists = host?.pageUidByTitle?.(`Drawings/${title}`) ?? null; } catch { exists = null; }
        if (exists) return coded("ALREADY_EXISTS", "A drawing page with that name exists");
        makeArgs = { title };
      }
      if (locks.has("create")) return coded("BUSY", "busy", { message: "A drawing is still being created; retry after the first call returns." });
      locks.add("create");
      try {
        const freed = await freeScreen();
        if (freed?.ok === false) return freed;
        let row;
        try { row = await publicApi?.create?.(makeArgs); } catch (error) { return coded("WRITE_FAILED", "create-failed", { message: String(error?.message || error) }); }
        if (!row?.uid) return coded("UNAVAILABLE", "The drawing could not be created");
        const where = { uid: row.uid, pageUid: row.pageUid ?? null, ...(freed?.closed ? { closed: freed.closed } : {}) };
        try { await publicApi.whenOpen(row.uid); } catch (error) { return coded("NOT_OPEN", "open-failed", { ...where, message: `The drawing was created but could not be opened to fill it: ${String(error?.message || error)}` }); }
        const ed = openEditor();
        if (!ed || ed.uid !== row.uid) return coded("NOT_OPEN", "open-failed", { ...where, message: "The drawing was created but is not open to fill." });
        const written = await writeOps(ed, { ops: [], base: made.elements, label: "Agent graph", requestId, reveal: "fit" });
        if (!written.ok) return { ...written, ...where, message: `${written.message ?? ""} The empty drawing was created.`.trim() };
        const out = finish(made, written, { ...where, created: true, applied: true });
        remember(out);
        return out;
      } finally {
        locks.delete("create");
      }
    },
  };

  const mindMapTool = {
    name: "px_mindmap",
    readOnly: false,
    description: "Build a live Plexus mind map from a Roam outline: a block and its children, or a whole page. Opens it on screen. Returns nodes shown, total blocks and hidden.",
    parameters: {
      type: "object",
      properties: {
        blockUid: { type: "string", description: "Root block uid; its children become the branches." },
        page: { type: "string", description: "Page title; the title is the root and its top-level blocks the branches." },
        pageUid: { type: "string", description: "Page uid, same as page." },
        layout: { type: "string", enum: MINDMAP_LAYOUTS, description: "Map layout (default right; both for an outline over 45 blocks)." },
        place: {
          type: "object",
          description: "Where the drawing block goes: {page} (title) or {parentUid}. Default: next to the root block, or last on the page.",
          properties: { page: { type: "string" }, parentUid: { type: "string" } },
          additionalProperties: false,
        },
      },
      additionalProperties: false,
    },
    async execute(args = {}) {
      const { blockUid, page, pageUid, layout, place } = isPlain(args) ? args : {};
      const given = [blockUid, page, pageUid].filter((v) => v !== undefined && v !== null && v !== "");
      if (given.length !== 1 || given.some((v) => typeof v !== "string")) return coded("BAD_INPUT", "Give exactly one of blockUid, page or pageUid", { recover: "Pass blockUid for a block, or page (title) or pageUid for a whole page." });
      if (layout !== undefined && !MINDMAP_LAYOUTS.includes(layout)) return coded("BAD_INPUT", `layout must be one of ${MINDMAP_LAYOUTS.join(", ")}`);
      let target = null;
      if (place !== undefined) {
        const keys = isPlain(place) ? Object.keys(place).filter((k) => place[k] !== undefined && place[k] !== "") : [];
        if (keys.length !== 1 || !["page", "parentUid"].includes(keys[0]) || typeof place[keys[0]] !== "string") return coded("BAD_INPUT", "place takes exactly one of page or parentUid");
        if (keys[0] === "page") {
          let found = null;
          try { found = host?.pageUidByTitle?.(clean(place.page)) ?? null; } catch { found = null; }
          if (!found) return coded("NOT_FOUND", "That page does not exist");
          target = found;
        } else {
          const want = clean(place.parentUid);
          let known = false;
          try { known = !!host?.blockInfo?.(want) || host?.pageTitleOf?.(want) != null; } catch { known = false; }
          if (!known) return coded("NOT_FOUND", "That block or page does not exist");
          target = want;
        }
      }
      let rootUid = clean(blockUid);
      if (clean(page)) {
        try { rootUid = host?.pageUidByTitle?.(clean(page)) ?? ""; } catch { rootUid = ""; }
        if (!rootUid) return coded("NOT_FOUND", "That page does not exist");
      } else if (clean(pageUid)) {
        rootUid = clean(pageUid);
      }
      if (typeof mindMap !== "function") return coded("UNAVAILABLE", "The mind map is not ready", { recover: "Wait a moment and retry, or ask the person." });
      if (locks.has("create")) return coded("BUSY", "busy", { message: "A drawing is still being created; retry after the first call returns." });
      locks.add("create");
      try {
        const freed = await freeScreen();
        if (freed?.ok === false) return freed;
        let out;
        try { out = await mindMap({ rootUid, ...(target ? { parentUid: target } : {}), ...(layout ? { layout } : {}) }); } catch (error) { return coded("WRITE_FAILED", "create-failed", { message: String(error?.message || error) }); }
        if (!out?.ok) return coded(out?.code ?? "UNAVAILABLE", out?.error ?? "The mind map could not be built", { ...(out?.message ? { message: out.message } : {}), ...(out?.recover ? { recover: out.recover } : {}) });
        return { ok: true, drawingUid: out.drawingUid, uid: out.drawingUid, rootUid: out.rootUid, nodes: out.nodes, ...(Number.isFinite(out.total) ? { total: out.total, hidden: out.hidden } : {}), layout: out.layout, ...(freed?.closed ? { closed: freed.closed } : {}) };
      } finally {
        locks.delete("create");
      }
    },
  };

  function templateNames() {
    const out = STARTERS.map((s) => s.name);
    for (const row of userTemplateRows()) out.push(row.name);
    return out.slice(0, 50);
  }

  function userTemplateRows() {
    let pageUid = null;
    try { pageUid = host?.pageUidByTitle?.(TEMPLATES_PAGE) ?? null; } catch { pageUid = null; }
    if (!pageUid) return [];
    let children = [];
    try { children = host?.pullBlock?.(pageUid)?.children ?? []; } catch { children = []; }
    return children.map((c) => ({ uid: c.uid, name: plainText(c.string) })).filter((r) => r.name);
  }

  // Fresh-id elements of a starter or user template, centred at the origin, or null when the name is unknown.
  function templateElements(want) {
    const lower = want.toLowerCase();
    const starter = STARTERS.find((s) => s.id === lower || s.name.toLowerCase() === lower);
    let source = null;
    if (starter) {
      source = buildStarter(starter, { measure: scenes?.measure });
    } else {
      const row = userTemplateRows().find((r) => r.name.toLowerCase() === lower);
      if (!row) return null;
      let drawingUid = null;
      try { drawingUid = host?.pullBlock?.(row.uid)?.children.find((k) => DRAWING_BLOCK.test(k.string))?.uid ?? null; } catch { drawingUid = null; }
      const saved = drawingUid ? host?.drawing?.(drawingUid) : null;
      source = liveElements(saved?.elements);
    }
    if (!source?.length) return null;
    return remapForInsert(source, { newId });
  }

  const checkLayoutTool = {
    name: "px_check_layout",
    readOnly: true,
    description: "Check a drawing for duplicate ids, bad numbers, overflowing labels, overlaps, broken arrow ends and stray elements. Also gives its bounds and free space for new shapes.",
    parameters: {
      type: "object",
      properties: { uid: { type: "string", description: "Drawing block uid; default the open drawing. A closed drawing is read from its saved scene." } },
      additionalProperties: false,
    },
    execute({ uid } = {}) {
      const s = sceneOf(uid);
      if (s.error) return coded(s.code, s.error);
      const report = checkLayout(s.elements);
      return { ok: true, uid: s.uid, open: s.open, revision: sceneRevision(s.elements), ...report };
    },
  };

  const inspectLibraryTool = {
    name: "px_inspect_library",
    readOnly: true,
    description: "Describe the text of a library file: item count, each item's size, groups, bound text, missing pictures, and a content hash. Changes nothing.",
    parameters: {
      type: "object",
      required: ["text"],
      properties: { text: { type: "string", description: "The library file's contents (JSON), at most 5 MB." } },
      additionalProperties: false,
    },
    execute({ text } = {}) {
      const out = inspectLibrary(text);
      if (!out.ok) return coded(out.reason === "too-large" ? "TOO_LARGE" : "BAD_INPUT", out.error);
      return out;
    },
  };

  const guideTool = {
    name: "px_guide",
    readOnly: true,
    description: `Short how-to with examples, by topic. Start with first-drawing or rules. Call without a topic for the list of ${GUIDE_TOPIC_NAMES.length} topics.`,
    parameters: {
      type: "object",
      properties: { topic: { type: "string", enum: [...GUIDE_TOPIC_NAMES], description: "One topic; leave out for the list." } },
      additionalProperties: false,
    },
    execute({ topic } = {}) {
      const out = extendedGuide(topic);
      return out.ok ? out : coded("NOT_FOUND", "Unknown topic", { topics: out.topics });
    },
  };

  const openDrawing = {
    name: "px_open_drawing",
    readOnly: false,
    description: "Open a drawing full-screen and return when its scene is ready, with its revision. Closes the open drawing first (result closed: its uid). Needs a person where opening a screen is not allowed.",
    parameters: {
      type: "object",
      required: ["uid"],
      properties: {
        uid: { type: "string", description: "Drawing block uid from px_list_drawings." },
        mode: { type: "string", enum: OPEN_MODES, description: "edit (default), view or zen." },
      },
      additionalProperties: false,
    },
    async execute({ uid, mode } = {}) {
      const want = clean(uid);
      if (!want) return coded("BAD_INPUT", "uid is required", { recover: "Pass the drawing's block uid; px_list_drawings lists them." });
      if (mode !== undefined && !OPEN_MODES.includes(mode)) return coded("BAD_INPUT", `mode must be one of ${OPEN_MODES.join(", ")}`);
      let scripted = false;
      try { scripted = !!(isScripted?.() || publicApi?.scripted?.()); } catch { scripted = false; }
      if (scripted) return coded("NEEDS_PERSON", "Opening a drawing puts a screen up, and this is a scripted run");
      if (!publicApi?.whenOpen) return coded("UNAVAILABLE", "Opening drawings is unavailable");
      const already = openEditor();
      if (already && already.uid === want) {
        return { ok: true, uid: want, opened: false, mode: mode ?? "edit", revision: sceneRevision(all(already.app)) };
      }
      const freed = await freeScreen(want);
      if (freed?.ok === false) return freed;
      try {
        await publicApi.whenOpen(want, mode ? { mode } : {});
      } catch (error) {
        const text = String(error?.message || error);
        if (/not a drawing/i.test(text)) return coded("NOT_FOUND", "That block is not a drawing");
        if (/another drawing is open|busy opening/i.test(text)) return coded("BUSY", "another-drawing-open", { message: "Another drawing is open or opening.", recover: "Wait a moment and call again, or ask the person." });
        return coded("UNAVAILABLE", "The drawing could not be opened in time");
      }
      const ed = openEditor();
      if (!ed || ed.uid !== want) return coded("NOT_OPEN", "open-failed", { message: "The drawing did not finish opening." });
      return { ok: true, uid: want, opened: true, mode: mode ?? "edit", revision: sceneRevision(all(ed.app)), ...(freed?.closed ? { closed: freed.closed } : {}) };
    },
  };

  const findIcons = {
    name: "px_find_icons",
    readOnly: true,
    description: "Search the icon set by word. Returns icon names for the px_apply icon op. An empty query lists a starter set.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to find in an icon's name or tags, for example 'flask' or 'truck delivery'." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Max icons (default 20, max 100)." },
      },
      additionalProperties: false,
    },
    execute({ query, limit } = {}) {
      if (query !== undefined && typeof query !== "string") return coded("BAD_INPUT", "query must be a string");
      const cap = clamp(limit, 1, 100, 20);
      const found = searchIcons(query ?? "", { limit: ICONS.length });
      const icons = found.slice(0, cap).map((i) => ({ name: i.n, tags: String(i.t ?? "") }));
      return { ok: true, icons, count: icons.length, total: found.length, truncated: found.length > icons.length };
    },
  };

  // One store for these tools; its writes share the graph-wide Roam write limiter with the Library tab.
  let libStoreMade = null;
  const libStore = () => {
    if (!host || !api) return null;
    if (!libStoreMade) libStoreMade = libraryPages({ host, api, newId }, { fresh: true, now, sleep, limiter: sharedWriteLimiter(api, { now, sleep }) });
    return libStoreMade;
  };

  const shapeRequestsTool = {
    name: "px_shape_requests",
    readOnly: true,
    description: "List open shape requests on Plexus/Shape requests (uid, description, category, library). See px_guide shapes.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: LIST_CAP, description: "Max requests to return (default 50, max 200)." },
      },
      additionalProperties: false,
    },
    execute({ limit } = {}) {
      const cap = clamp(limit, 1, LIST_CAP, 50);
      const store = libStore();
      let allReqs = [];
      if (store) {
        try { allReqs = store.listShapeRequests(); } catch (error) { return coded("INTERNAL", `Could not read shape requests: ${String(error?.message || error)}`); }
      }
      const slice = allReqs.slice(0, cap);
      return {
        ok: true,
        page: SHAPE_REQUESTS_PAGE,
        requests: slice,
        count: slice.length,
        total: allReqs.length,
        truncated: allReqs.length > slice.length,
      };
    },
  };

  const libraryAddTool = {
    name: "px_library_add",
    readOnly: false,
    description: "Validate a shape, restyle it unless keepStyle, and save it to a Plexus shape library. Optional requestUid marks the request DONE. See px_guide shapes.",
    parameters: {
      type: "object",
      required: ["library", "name", "elements"],
      properties: {
        library: { type: "string", description: "Target library name (Plexus/Libraries/<library>)." },
        name: { type: "string", description: "Shape display name." },
        category: { type: "string", description: "Taxonomy category id or name (e.g. 'thinking' or 'Ideas and thinking')." },
        keywords: { type: "array", maxItems: 12, items: { type: "string" }, description: "3 to 8 lowercase search keywords." },
        elements: { type: "array", maxItems: MAX_OPS, items: { type: "object" }, description: "Native Excalidraw elements (rectangle, ellipse, diamond, line, arrow, freedraw, text)." },
        keepStyle: { type: "boolean", description: "Skip house-style normalisation when true." },
        requestUid: { type: "string", description: "Optional open request block uid to mark DONE and link Shape:: ((uid))." },
        requestId: { type: "string", description: "Optional 1-80 chars [A-Za-z0-9_.-] for idempotent replay." },
        dryRun: { type: "boolean", description: "true: validate and normalise without writing to the graph." },
      },
      additionalProperties: false,
    },
    async execute({ library, name, category, keywords, elements, keepStyle, requestUid, requestId, dryRun } = {}) {
      if (requestId !== undefined && (typeof requestId !== "string" || !REQUEST_ID.test(requestId))) {
        return coded("BAD_INPUT", "requestId must be 1-80 characters of letters, digits, _ . -");
      }
      if (dryRun !== undefined && typeof dryRun !== "boolean") return coded("BAD_INPUT", "dryRun must be true or false");
      if (keepStyle !== undefined && typeof keepStyle !== "boolean") return coded("BAD_INPUT", "keepStyle must be true or false");
      if (requestUid !== undefined && (typeof requestUid !== "string" || !clean(requestUid))) {
        return coded("BAD_INPUT", "requestUid must be a non-empty block uid");
      }
      const reqUid = clean(requestUid) || null;
      const prep = prepareLibraryAdd({ library, name, category, keywords, elements, keepStyle: !!keepStyle, newId, now: now() });
      if (!prep.ok) return coded("BAD_INPUT", prep.error, prep.errors ? { errors: prep.errors } : {});

      const fingerprint = requestId
        ? JSON.stringify({ tool: "px_library_add", library: prep.library, name: prep.name, category: prep.category, keywords: prep.keywords, elements: elements ?? null, keepStyle: prep.keepStyle, requestUid: reqUid })
        : null;
      if (!dryRun && requestId) {
        const prior = receipts.get(requestId);
        if (prior) {
          if (prior.fingerprint !== fingerprint) return coded("BAD_INPUT", "requestId was already used for different inputs; use a new requestId");
          return { ...structuredClone(prior.result), replayed: true };
        }
      }

      let reqBlock = null;
      if (reqUid) {
        try { reqBlock = host?.pullBlock?.(reqUid) ?? null; } catch { reqBlock = null; }
        if (!reqBlock) return coded("NOT_FOUND", `Request block "${reqUid}" was not found`);
      }

      if (dryRun) {
        return {
          ok: true,
          dryRun: true,
          applied: false,
          library: prep.library,
          name: prep.name,
          category: prep.category,
          keywords: prep.keywords,
          elementCount: prep.elements.length,
          bounds: prep.bounds,
          normalized: !prep.keepStyle,
          elements: prep.elements,
          ...(reqUid ? { requestUid: reqUid, requestPlan: planRequestCompletion(reqBlock.string, "<new-shape-uid>") } : {}),
          ...(requestId ? { receipt: { requestId, at: now(), applied: false, dryRun: true } } : {}),
        };
      }

      const store = libStore();
      if (!store) return coded("UNAVAILABLE", "Roam graph is not available");
      if (locks.has("library")) return coded("BUSY", "busy", { message: "A library write is still running; retry after it returns." });
      locks.add("library");
      try {
        const written = await store.addAgentShape({
          library: prep.library,
          name: prep.name,
          category: prep.category,
          keywords: prep.keywords,
          elements: prep.elements,
          requestUid: reqUid,
        });
        if (!written?.ok) {
          return coded(written?.notFound ? "NOT_FOUND" : "WRITE_FAILED", written?.error || "Could not write the shape to the library");
        }
        const out = {
          ok: true,
          uid: written.uid,
          library: prep.library,
          name: prep.name,
          category: prep.category,
          keywords: prep.keywords,
          elementCount: prep.elements.length,
          bounds: prep.bounds,
          normalized: !prep.keepStyle,
          applied: true,
          ...(reqUid ? { requestUid: reqUid, requestDone: !!written.requestCompleted } : {}),
          ...(requestId ? { receipt: { requestId, at: now(), applied: true, uid: written.uid } } : {}),
        };
        if (requestId) {
          receipts.set(requestId, { fingerprint, result: structuredClone(out) });
          while (receipts.size > RECEIPT_CAP) receipts.delete(receipts.keys().next().value);
        }
        return out;
      } finally {
        locks.delete("library");
      }
    },
  };

  const lookTool = {
    name: "px_look",
    readOnly: true,
    description: "Look at the drawing: returns a picture you can see plus the layout problems. Use it after drawing to check the result.",
    parameters: {
      type: "object",
      properties: {
        uid: { type: "string", description: "Drawing block uid; default the open drawing." },
        area: { type: "string", enum: ["all", "selection", "new"], description: "all (default); selection: the selected shapes; new: what the last px_apply added." },
        theme: { type: "string", enum: ["light", "dark"], description: "Default light." },
        maxPixels: { type: "integer", minimum: 1000, maximum: LOOK_PIXELS_MAX, description: `Picture size budget (default ${LOOK_PIXELS}, max ${LOOK_PIXELS_MAX}).` },
      },
      additionalProperties: false,
    },
    async execute({ uid, area = "all", theme = "light", maxPixels = LOOK_PIXELS } = {}) {
      if (area !== "all" && area !== "selection" && area !== "new") return coded("BAD_INPUT", "area must be all, selection or new");
      if (theme !== "light" && theme !== "dark") return coded("BAD_INPUT", "theme must be light or dark");
      if (!(Number.isInteger(maxPixels) && maxPixels >= 1000 && maxPixels <= LOOK_PIXELS_MAX)) return coded("BAD_INPUT", `maxPixels must be a whole number from 1000 to ${LOOK_PIXELS_MAX}`);
      const ed = liveTarget(uid);
      if (ed.error) return coded("NOT_OPEN", `${ed.error}. px_look needs the open drawing.`);
      const live = all(ed.app).filter((el) => el && !el.isDeleted);
      const args = { uid: ed.uid, format: "png", theme };
      if (area === "selection") args.selectionOnly = true;
      if (area === "new") {
        const have = new Set(live.map((el) => el.id));
        const ids = (lastAdded.get(ed.uid) ?? []).filter((id) => have.has(id));
        if (!ids.length) return coded("BAD_INPUT", "Nothing was added by an earlier px_apply in this session; use area all");
        args.selection = ids;
      }
      let budget = maxPixels;
      let shot = null;
      for (let i = 0; i < 6; i++) {
        shot = await exportImage.execute({ ...args, maxPixels: budget });
        if (!shot.ok) return shot;
        const base64 = shot.dataUrl.slice(shot.dataUrl.indexOf(",") + 1);
        if (base64.length <= LOOK_BASE64_MAX) {
          const report = checkLayout(live);
          return {
            ok: true, uid: ed.uid, width: shot.size.width, height: shot.size.height, elements: live.length,
            problems: Object.entries(report.counts).map(([code, count]) => ({ code, count })),
            modelImages: [{ data: base64, mimeType: "image/png" }],
          };
        }
        budget = Math.floor(budget * 0.6);
        if (budget < 1000) break;
      }
      return coded("TOO_LARGE", "The picture is too large to show", { recover: "Look at a selection or the new shapes (area), or lower maxPixels." });
    },
  };

  const sendRegionTool = {
    name: "px_send_region",
    readOnly: false,
    description: "Send a region to a page: adds a block at the bottom of the page that shows the crop. Makes the page if new. Optional verb is a relation word in front.",
    parameters: {
      type: "object",
      required: ["regionUid", "page"],
      properties: {
        regionUid: { type: "string", description: "Block uid of a region." },
        page: { type: "string", description: "Title of the page to send it to." },
        verb: { type: "string", description: "Optional relation word, up to 40 characters, for example supports." },
      },
      additionalProperties: false,
    },
    async execute({ regionUid, page, verb } = {}) {
      const uid = clean(regionUid);
      if (!uid) return coded("BAD_INPUT", "regionUid is required", { recover: "Pass the region's block uid." });
      if (!clean(page)) return coded("BAD_INPUT", "page is required");
      if (verb !== undefined && typeof verb !== "string") return coded("BAD_INPUT", "verb must be text");
      const out = await sendRegionToPage(host, { regionUid: uid, page, verb });
      if (out.ok) return { ok: true, page: out.page, pageUid: out.pageUid, blockUid: out.blockUid };
      if (out.code === "NOT_FOUND") return coded("NOT_FOUND", "That block is not a region");
      if (out.code === "BAD_INPUT") return coded("BAD_INPUT", out.message);
      if (out.code === "EXISTS") return coded("ALREADY_EXISTS", out.message, { recover: "Nothing to do; the region is already on that page." });
      return coded("WRITE_FAILED", out.message);
    },
  };

  const renderRefTool = {
    name: "px_render_ref",
    readOnly: true,
    description: "Render a region, frame or drawing as PNG or vector SVG (open or closed). ref is a uid, {drawing, frame} or {drawing, ids}. Pass raster: true for a PNG-wrapped SVG.",
    parameters: {
      type: "object",
      required: ["ref"],
      properties: {
        ref: { description: "A region or drawing block uid (or ((uid))), {drawing, frame} or {drawing, ids}.", anyOf: [{ type: "string" }, { type: "object", properties: { drawing: { type: "string" }, frame: { type: "string" }, ids: { type: "array", maxItems: MAX_EXPORT_IDS, items: { type: "string" } } }, required: ["drawing"], additionalProperties: false }] },
        format: { type: "string", enum: ["png", "svg"], description: "Default png." },
        scale: { type: "number", minimum: 1, maximum: 4, description: "PNG scale of an open drawing (default 2)." },
        padding: { type: "integer", minimum: 0, maximum: MAX_PADDING },
        theme: { type: "string", enum: ["light", "dark"], description: "Colour theme for open or closed vector SVG." },
        raster: { type: "boolean", description: "SVG only: wrap the saved PNG instead of vector SVG on a closed drawing." },
      },
      additionalProperties: false,
    },
    async execute({ ref, format = "png", scale, padding, theme, raster } = {}) {
      if (format !== "png" && format !== "svg") return coded("BAD_INPUT", "format must be png or svg");
      if (theme !== undefined && theme !== "light" && theme !== "dark") return coded("BAD_INPUT", "theme must be light or dark");
      if (raster !== undefined && typeof raster !== "boolean") return coded("BAD_INPUT", "raster must be true or false");
      if (padding !== undefined && !(Number.isInteger(padding) && padding >= 0 && padding <= MAX_PADDING)) return coded("BAD_INPUT", `padding must be a whole number from 0 to ${MAX_PADDING}`);
      if (scale !== undefined && !(typeof scale === "number" && scale >= 1 && scale <= 4)) return coded("BAD_INPUT", "scale must be 1 to 4");
      if (typeof publicApi?.renderRef !== "function") return coded("UNAVAILABLE", "Rendering is not available");
      let out;
      try { out = await publicApi.renderRef(ref, { format, scale, padding, theme, ...(raster !== undefined ? { raster } : {}) }); } catch (error) { return coded("EXPORT_FAILED", String(error?.message || error)); }
      if (!out?.ok) {
        const code = { BAD_REF: "BAD_INPUT", BAD_INPUT: "BAD_INPUT", NOT_FOUND: "NOT_FOUND", NEEDS_OPEN: "NOT_OPEN" }[out?.code] ?? "EXPORT_FAILED";
        return coded(code, out?.error || "Could not render that");
      }
      const size = { width: out.width, height: out.height };
      if (out.format === "svg") {
        if (out.svg.length > SVG_CHARS_CAP) return coded("TOO_LARGE", "The SVG is too large; render a smaller region");
        return { ok: true, uid: out.uid, kind: out.kind, format: "svg", mimeType: out.mime, bytes: out.svg.length, size, svg: out.svg, open: out.open, ...(out.vector ? { vector: true } : {}), ...(out.raster ? { raster: true } : {}) };
      }
      if (!out.blob || typeof out.blob.arrayBuffer !== "function") return coded("EXPORT_FAILED", "Render returned nothing");
      const bytes = new Uint8Array(await out.blob.arrayBuffer());
      const dataUrl = `data:image/png;base64,${toBase64(bytes)}`;
      if (dataUrl.length > PNG_CHARS_CAP) return coded("TOO_LARGE", "The image is too large; render a smaller region or lower the scale");
      return { ok: true, uid: out.uid, kind: out.kind, format: "png", mimeType: out.mime, bytes: bytes.length, size, dataUrl, open: out.open };
    },
  };

  const list = [listDrawings, readScene, describeTool, revision, apply, getSelection, listCommands, runCommand, exportImage, status, createDrawing, drawGraph, mindMapTool, checkLayoutTool, inspectLibraryTool, guideTool, openDrawing, findIcons, resultTool, shapeRequestsTool, libraryAddTool, lookTool, sendRegionTool, renderRefTool];

  // One runnable example and one side-effects line per tool (CLI-03). The uids are placeholders.
  const DEMO = "AbC123xyZ";
  const META = {
    px_list_drawings: ["none", { limit: 20 }],
    px_read_scene: ["none", { uid: DEMO, limit: 50 }],
    px_describe: ["none", { uid: DEMO, format: "text" }],
    px_revision: ["none", { uid: DEMO }],
    px_apply: ["writes drawing", { uid: DEMO, expectedRevision: "1a2b3c4d", requestId: "add-mixer-1", ops: [{ op: "add", element: { type: "rectangle", x: 0, y: 0, label: "Mixer" } }] }],
    px_get_selection: ["none", {}],
    px_list_commands: ["none", { query: "align", limit: 10 }],
    px_run_command: ["writes drawing", { uid: DEMO, id: "pack.arrows.reverse", answers: [] }],
    px_export_image: ["none", { uid: DEMO, format: "svg", padding: 20 }],
    px_look: ["none", { uid: DEMO, area: "all" }],
    px_status: ["none", {}],
    px_create_drawing: ["writes graph", { name: "Line 2 layout" }],
    px_draw_graph: ["writes drawing", { create: { name: "Triage" }, requestId: "triage-1", nodes: [{ id: "a", label: "Start" }, { id: "b", label: "Check", shape: "diamond" }], edges: [{ from: "a", to: "b" }], layout: { kind: "layered", direction: "down" } }],
    px_mindmap: ["writes graph", { page: "Project notes", layout: "both" }],
    px_check_layout: ["none", { uid: DEMO }],
    px_inspect_library: ["none", { text: '{"type":"excalidrawlib","version":2,"libraryItems":[]}' }],
    px_guide: ["none", { topic: "workflow" }],
    px_open_drawing: ["opens UI", { uid: DEMO, mode: "edit" }],
    px_find_icons: ["none", { query: "flask", limit: 5 }],
    px_result: ["none", { requestId: "add-mixer-1" }],
    px_shape_requests: ["none", { limit: 20 }],
    px_render_ref: ["none", { ref: DEMO, format: "png" }],
    px_send_region: ["writes graph", { regionUid: DEMO, page: "Findings", verb: "supports" }],
    px_library_add: ["writes graph", { library: "Visual notes", name: "Idea card", category: "thinking", keywords: ["idea", "card", "note"], elements: [{ type: "rectangle", x: 0, y: 0, width: 120, height: 80 }] }],
  };
  return wrapTools(list, { publicApi, session, meta: META });
}

const TOOL_INPUT_CAPS = { px_inspect_library: 5 * 1024 * 1024 + 4096 };

// Gives every tool its example and sideEffects line, and answers in the one envelope (CLI-03, CLI-26, CLI-32).
// meta: name -> [sideEffects, example]. Sync tools stay sync.
export function wrapTools(tools, { publicApi = null, session = "", meta = {} } = {}) {
  const apiVersion = () => { try { return publicApi?.apiVersion ?? null; } catch { return null; } };
  const targetFor = (tool, args, result) => {
    const uid = result?.uid ?? result?.drawingUid;
    if (typeof uid !== "string" || !uid) return null;
    const asked = isPlain(args) && typeof args.uid === "string" && args.uid.trim();
    const defaults = !asked && (tool.name === "px_get_selection" || !!tool.parameters?.properties?.uid);
    return { uid, ...(typeof result.open === "boolean" ? { open: result.open } : {}), ...(defaults ? { defaulted: true } : {}) };
  };
  return tools.map((tool) => {
    const [sideEffects, example] = meta[tool.name] ?? ["none", {}];
    const inner = tool.execute;
    const cap = TOOL_INPUT_CAPS[tool.name] ?? MAX_INPUT_BYTES;
    const wrapped = { ...tool, parameters: { ...tool.parameters, examples: [example] }, example, sideEffects };
    // CLI-34: every failure also carries category, retryable and aliases; errorDetail keeps its three fields.
    const finish = (args, result) => {
      const out = envelope(result, { apiVersion: apiVersion(), session, sideEffects, target: targetFor(wrapped, args, result) });
      return out.ok === false ? withErrorMeta(out) : out;
    };
    wrapped.execute = (args) => {
      if (inputSize(args) > cap) return finish(args, coded("TOO_LARGE", "The input is over 2 MiB", { recover: "Send less per call: split the ops into several calls, or place pictures one at a time." }));
      let out;
      try { out = inner(args); } catch (error) { return finish(args, coded("INTERNAL", String(error?.message || error))); }
      if (out && typeof out.then === "function") return out.then((r) => finish(args, r), (error) => finish(args, coded("INTERNAL", String(error?.message || error))));
      return finish(args, out);
    };
    return wrapped;
  });
}
