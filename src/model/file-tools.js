// Pure helpers for the files pack: file kinds, upload results, link cards, annotate frames and mask crops. No DOM.
import { absPoints, bump, newElement, rotatePoint } from "./elements.js";
import { baseElement, mergePlexusData } from "./embeds.js";

export const MAX_ASK_BYTES = 25 * 1024 * 1024;
export const MAX_MASK_SIDE = 4096;
export const FALLBACK_SIZE = { width: 480, height: 360 };
export const ANNOTATE_PEN = Object.freeze({ color: "#e03131", strokeWidth: 3, opacity: 100 });

const num = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const positive = (v) => Number.isFinite(v) && v > 0;

// ---- kinds, sizes, upload results -----------------------------------------------------------------------------------

const EXT_KIND = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", svg: "image", bmp: "image", avif: "image",
  pdf: "pdf",
  mp3: "audio", wav: "audio", m4a: "audio", ogg: "audio", flac: "audio", aac: "audio",
  mp4: "video", mov: "video", webm: "video", m4v: "video", mkv: "video",
};

export const KIND_LABEL = Object.freeze({ image: "Image", pdf: "PDF", audio: "Audio", video: "Video", file: "File" });

// "image" | "pdf" | "audio" | "video" | "file" from a File-like ({ name, type }) or a bare name.
export function fileKindOf(file) {
  const type = String(file?.type ?? "").toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("audio/")) return "audio";
  if (type.startsWith("video/")) return "video";
  const name = typeof file === "string" ? file : String(file?.name ?? "");
  const ext = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(name)?.[1]?.toLowerCase();
  return EXT_KIND[ext] ?? "file";
}

export function formatSize(bytes) {
  const n = num(bytes, -1);
  if (n < 0) return "";
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  const mb = n / (1024 * 1024);
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

export const isHttpUrl = (text) => typeof text === "string" && /^https?:\/\/\S+$/i.test(text.trim());

const MD_IMAGE = /^!\[[^\]]*\]\(\s*(\S+?)\s*\)$/;
const MD_MEDIA = /^\{\{\[\[(pdf|audio|video)\]\]\s*:\s*(\S+?)\s*\}\}$/i;

// What roamAlphaAPI.file.upload resolves with: `![](url)`, `{{[[pdf]]: url}}` and friends, or the bare url.
export function parseUploadResult(res) {
  const raw = typeof res === "string" ? res : res?.url ?? "";
  const text = String(raw).trim();
  if (!text) return null;
  let m = MD_IMAGE.exec(text);
  if (m) return { url: m[1], kind: "image" };
  m = MD_MEDIA.exec(text);
  if (m) return { url: m[2], kind: m[1].toLowerCase() };
  return isHttpUrl(text) ? { url: text, kind: "file" } : null;
}

// Bytes and mime type of a base64 or percent-encoded data URL; null for anything else.
export function dataURLToBytes(dataURL) {
  const m = /^data:([^,;]*)((?:;[^,;]*)*),(.*)$/is.exec(String(dataURL ?? ""));
  if (!m) return null;
  try {
    const mime = m[1] || "application/octet-stream";
    if (/;base64/i.test(m[2])) return { mime, bytes: Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0)) };
    return { mime, bytes: new TextEncoder().encode(decodeURIComponent(m[3])) };
  } catch { return null; }
}

// A readable file name: the last path piece of a url, decoded, or the fallback.
export function nameFromSource(source, fallback = "file") {
  const text = String(source ?? "").trim();
  if (!text || text.startsWith("data:")) return fallback;
  const path = text.split(/[?#]/)[0];
  const last = path.split("/").filter(Boolean).pop() ?? "";
  try { return decodeURIComponent(last) || fallback; } catch { return last || fallback; }
}

// ---- placing an image -------------------------------------------------------------------------------------------------

// Natural size, or scaled down to fit a third of the visible width and two thirds of the visible height (scene units).
// Never scales up. `full` keeps the natural size.
export function imagePlacement(natural, state, full = false) {
  const w = positive(natural?.width) ? natural.width : FALLBACK_SIZE.width;
  const h = positive(natural?.height) ? natural.height : FALLBACK_SIZE.height;
  if (full) return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) };
  const zoom = positive(state?.zoom?.value) ? state.zoom.value : 1;
  const vw = positive(state?.width) ? state.width / zoom : FALLBACK_SIZE.width * 3;
  const vh = positive(state?.height) ? state.height / zoom : FALLBACK_SIZE.height * 1.5;
  const scale = Math.min(1, vw / 3 / w, (vh * 2) / 3 / h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

// ---- link cards --------------------------------------------------------------------------------------------------------

const CARD_FONT = 16;
const CARD_PAD = 16;
const MIN_CARD_WIDTH = 200;
const NAME_MAX = 40;

export const shortName = (name, max = NAME_MAX) => {
  const text = String(name ?? "").trim() || "file";
  if (text.length <= max) return text;
  const dot = text.lastIndexOf(".");
  const ext = dot > 0 && text.length - dot <= 6 ? text.slice(dot) : "";
  return `${text.slice(0, Math.max(1, max - ext.length - 1))}…${ext}`;
};

// A rectangle with bound text that opens `url` when clicked, centred on `center`. With `frame` the card sits inside a
// frame named after the file. Returns { elements, select } where select is what the user acts on next.
export function buildFileCard({ name, kind = "file", size = null, url, center = [0, 0], frame = false, newId, measure }) {
  const measureLine = typeof measure === "function" ? measure : (t, s) => String(t).length * s * 0.6;
  const title = shortName(name);
  const detail = [KIND_LABEL[kind] ?? KIND_LABEL.file, size == null ? "" : formatSize(size)].filter(Boolean).join(" · ");
  const lines = [title, detail];
  const textW = Math.max(...lines.map((l) => num(measureLine(l, CARD_FONT), l.length * CARD_FONT * 0.6)));
  const textH = lines.length * CARD_FONT * 1.25;
  const width = Math.max(MIN_CARD_WIDTH, Math.ceil(textW + CARD_PAD * 2));
  const height = Math.ceil(textH + CARD_PAD * 2);
  const cx = num(center[0]);
  const cy = num(center[1]);
  const x = cx - width / 2;
  const y = cy - height / 2;
  const rectId = String(newId());
  const textId = String(newId());
  const rect = newElement("rectangle", {
    id: rectId, x, y, width, height, link: url, backgroundColor: "#f1f3f5", fillStyle: "solid", roundness: { type: 3 },
    boundElements: [{ type: "text", id: textId }],
  }, { newId: () => rectId });
  const text = newElement("text", {
    x: x + (width - textW) / 2, y: y + (height - textH) / 2, width: textW, height: textH,
    text: lines.join("\n"), originalText: lines.join("\n"), fontSize: CARD_FONT, textAlign: "center", verticalAlign: "middle",
    containerId: rectId, strokeColor: "#1e1e1e",
  }, { newId: () => textId });
  if (!frame) return { elements: [rect, text], select: [rectId] };
  const margin = 24;
  const frameEl = {
    ...baseElement(String(newId()), "frame", x - margin, y - margin - 8, width + margin * 2, height + margin * 2 + 8),
    name: title,
    customData: { plexus: { order: null } },
  };
  const inFrame = { ...rect, frameId: frameEl.id };
  const textInFrame = { ...text, frameId: frameEl.id };
  return { elements: [inFrame, textInFrame, frameEl], select: [frameEl.id] };
}

// ---- web image source --------------------------------------------------------------------------------------------------

const ROAM_HOST = /(?:^|\.)(?:firebasestorage\.googleapis\.com|roamresearch\.com)$/i;

export function isRoamStored(url) {
  try { return ROAM_HOST.test(new URL(url).hostname); } catch { return false; }
}

// The web address an image element came from, or null: a plexus source note, a customData url, else its link.
export function webSourceOf(el) {
  const data = el?.customData ?? {};
  const candidates = [data.plexus?.src, data.src, data.url, data.firebaseUrl, el?.link];
  for (const c of candidates) if (isHttpUrl(c) && !isRoamStored(c)) return c.trim();
  return null;
}

// Element patch that points an image at the copy Roam now stores. A link that was the source follows it.
export function repointPatch(el, { url, fileId, source }) {
  const patch = {
    fileId,
    customData: { ...mergePlexusData(el?.customData, { copiedFrom: source }), firebaseUrl: url },
  };
  if (el?.link && el.link === source) patch.link = url;
  return patch;
}

// ---- annotate ------------------------------------------------------------------------------------------------------------

const boundsOfPoints = (pts) => {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x1) x1 = x;
    if (y < y1) y1 = y;
    if (x > x2) x2 = x;
    if (y > y2) y2 = y;
  }
  return pts.length ? { x: x1, y: y1, width: x2 - x1, height: y2 - y1 } : null;
};

const boxCorners = (el) => {
  const x = num(el?.x);
  const y = num(el?.y);
  const w = num(el?.width);
  const h = num(el?.height);
  const c = [x + w / 2, y + h / 2];
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map((p) => rotatePoint(p, c, num(el?.angle)));
};

export const imageBounds = (el) => (el ? boundsOfPoints(boxCorners(el)) : null);

export const isAnnotateFrame = (el) => el?.type === "frame" && !el.isDeleted && !!el.customData?.plexus?.annotate?.imageId;

// A frame the size of the image (its turned box) plus the patch that locks the image inside it. null for a bad image.
export function annotatePlan(image, { newId }) {
  const box = imageBounds(image);
  if (!box || !positive(box.width) || !positive(box.height)) return null;
  const frame = {
    ...baseElement(String(newId()), "frame", box.x, box.y, box.width, box.height),
    name: "Annotation",
    customData: { plexus: { order: null, annotate: { imageId: image.id } } },
  };
  return { frame, imagePatch: { locked: true, frameId: frame.id } };
}

// For annotating frames (all of them, or only those in `onlyIds`): the changes that group the image with the strokes drawn
// in the frame and unlock the image. Returns { changed: Map(id -> element), groups: number, select: ids }.
export function finishAnnotatePlan(elements, { newId, onlyIds = null } = {}) {
  const live = elements.filter((el) => !el.isDeleted);
  const changed = new Map();
  const select = [];
  let groups = 0;
  for (const frame of live.filter(isAnnotateFrame)) {
    if (onlyIds && !onlyIds.has(frame.id)) continue;
    const image = live.find((el) => el.id === frame.customData.plexus.annotate.imageId && el.type === "image");
    const members = live.filter((el) => el.frameId === frame.id && el.id !== frame.id);
    if (image && !members.some((m) => m.id === image.id)) members.push(image);
    if (!members.length) continue;
    if (members.some((m) => (m.frameId ?? null) !== frame.id)) continue;
    const gid = String(newId());
    for (const m of members) {
      const patch = { groupIds: [...(m.groupIds ?? []), gid] };
      if (m.id === image?.id) patch.locked = false;
      changed.set(m.id, bump(m, patch));
      select.push(m.id);
    }
    changed.set(frame.id, bump(frame, { customData: { ...frame.customData, plexus: { ...frame.customData.plexus, annotate: null } } }));
    groups += 1;
  }
  return { changed, groups, select };
}

// ---- mask crop -----------------------------------------------------------------------------------------------------------

const ELLIPSE_STEPS = 64;
const CLOSE_TOLERANCE = 0.1;

const turn = (pts, el) => {
  const angle = num(el.angle);
  if (!angle) return pts;
  const c = [num(el.x) + num(el.width) / 2, num(el.y) + num(el.height) / 2];
  return pts.map((p) => rotatePoint(p, c, angle));
};

// The outline of a closed shape as scene points, rotation applied; null when the element is not a closed shape.
// Curves are cut into short straight pieces.
export function shapeOutline(el) {
  if (!el || el.isDeleted) return null;
  const x = num(el.x);
  const y = num(el.y);
  const w = num(el.width);
  const h = num(el.height);
  switch (el.type) {
    case "rectangle":
      return positive(w) && positive(h) ? turn([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], el) : null;
    case "diamond":
      return positive(w) && positive(h) ? turn([[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]], el) : null;
    case "ellipse": {
      if (!positive(w) || !positive(h)) return null;
      const pts = [];
      for (let i = 0; i < ELLIPSE_STEPS; i += 1) {
        const t = (i / ELLIPSE_STEPS) * Math.PI * 2;
        pts.push([x + w / 2 + (Math.cos(t) * w) / 2, y + h / 2 + (Math.sin(t) * h) / 2]);
      }
      return turn(pts, el);
    }
    case "line":
    case "freedraw": {
      let pts = absPoints(el).filter(([px, py]) => Number.isFinite(px) && Number.isFinite(py));
      if (pts.length < 3) return null;
      const box = boundsOfPoints(pts);
      const diag = Math.hypot(box.width, box.height);
      if (!positive(diag)) return null;
      const first = pts[0];
      const last = pts[pts.length - 1];
      const gap = Math.hypot(first[0] - last[0], first[1] - last[1]);
      const closed = el.type === "line" ? el.polygon === true || gap <= Math.max(1e-6, diag * 0.02) : gap <= diag * CLOSE_TOLERANCE;
      if (!closed) return null;
      if (gap <= 1e-6) pts = pts.slice(0, -1);
      if (pts.length < 3) return null;
      const c = [box.x + box.width / 2, box.y + box.height / 2];
      const angle = num(el.angle);
      return angle ? pts.map((p) => rotatePoint(p, c, angle)) : pts;
    }
    default:
      return null;
  }
}

const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const move = (x, y) => [1, 0, 0, 1, x, y];
const scaleBy = (sx, sy) => [sx, 0, 0, sy, 0, 0];
const spin = (a) => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];

// How to cut `polygon` (scene points) out of `image`: the new element box, the canvas size, the clip path in canvas pixels
// and the transform that draws the image's source rectangle onto the canvas. null with `error` when it cannot be done.
export function maskPlan(image, polygon, natural, { maxSide = MAX_MASK_SIDE } = {}) {
  if (!image || image.type !== "image") return { error: "Select an image" };
  if (!Array.isArray(polygon) || polygon.length < 3) return { error: "Select a closed shape over the image" };
  const box = boundsOfPoints(polygon);
  const iw = num(image.width);
  const ih = num(image.height);
  const c = image.crop;
  const src = c && positive(c.width) && positive(c.height)
    ? { x: num(c.x), y: num(c.y), width: c.width, height: c.height }
    : positive(natural?.width) && positive(natural?.height) ? { x: 0, y: 0, width: natural.width, height: natural.height } : null;
  if (!box || !positive(box.width) || !positive(box.height) || !positive(iw) || !positive(ih)) return { error: "Select a closed shape over the image" };
  if (!src) return { error: "Could not read that image" };
  const img = imageBounds(image);
  const overlaps = box.x < img.x + img.width && box.x + box.width > img.x && box.y < img.y + img.height && box.y + box.height > img.y;
  if (!overlaps) return { error: "The shape is not over the image" };
  let k = src.width / iw;
  const longest = Math.max(box.width, box.height) * k;
  if (longest > maxSide) k *= maxSide / longest;
  const width = Math.max(1, Math.round(box.width * k));
  const height = Math.max(1, Math.round(box.height * k));
  const [sx, sy] = Array.isArray(image.scale) ? [image.scale[0] === -1 ? -1 : 1, image.scale[1] === -1 ? -1 : 1] : [1, 1];
  const cx = num(image.x) + iw / 2;
  const cy = num(image.y) + ih / 2;
  let matrix = scaleBy(k, k);
  matrix = mul(matrix, move(-box.x, -box.y));
  matrix = mul(matrix, move(cx, cy));
  matrix = mul(matrix, spin(num(image.angle)));
  matrix = mul(matrix, scaleBy(sx, sy));
  matrix = mul(matrix, move(-iw / 2, -ih / 2));
  return {
    bounds: { x: box.x, y: box.y, width: box.width, height: box.height },
    canvas: { width, height },
    clip: polygon.map(([px, py]) => [(px - box.x) * k, (py - box.y) * k]),
    draw: { matrix, source: src, width: iw, height: ih },
  };
}

// The element patch for the finished mask crop: the cut-out sits where the shape's bounds were, upright and uncropped.
export function maskPatch(plan, fileId) {
  return { fileId, x: plan.bounds.x, y: plan.bounds.y, width: plan.bounds.width, height: plan.bounds.height, angle: 0, crop: null, scale: [1, 1] };
}

// The shape and its bound text, to delete after a crop; what is tied to them is detached by the caller.
export const shapeUnit = (elements, shape) => elements.filter((el) => !el.isDeleted && (el.id === shape.id || el.containerId === shape.id));
