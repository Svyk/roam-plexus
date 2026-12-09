// Pure helpers for the images pack. No DOM: canvas work is injected by the pack.
export const COPY_OFFSET = 24;
export const FRAME_PADDING = 16;
export const MAX_REPLACE_BYTES = 4 * 1024 * 1024;

const num = (v, fallback = 0) => (Number.isFinite(v) ? v : fallback);
const positive = (v) => Number.isFinite(v) && v > 0;

export const isEditableImage = (el) => el?.type === "image" && !el.locked && !el.isDeleted;

// Pixel size the picture has on its own: the cropped size when a crop is set, else the loaded size.
export function naturalSizeOf(el, loaded) {
  const c = el?.crop;
  if (c && positive(c.width) && positive(c.height)) return { width: c.width, height: c.height };
  if (loaded && positive(loaded.width) && positive(loaded.height)) return { width: loaded.width, height: loaded.height };
  return null;
}

// Same centre and angle, new box. Rotating around the centre leaves the unrotated box centred on the same point.
function resizedAroundCentre(el, width, height) {
  const cx = num(el.x) + num(el.width) / 2;
  const cy = num(el.y) + num(el.height) / 2;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

export function originalSizePatch(el, loaded) {
  const nat = naturalSizeOf(el, loaded);
  if (!nat) return null;
  return resizedAroundCentre(el, nat.width, nat.height);
}

export function restoreRatioPatch(el, loaded) {
  const nat = naturalSizeOf(el, loaded);
  const width = num(el?.width);
  if (!nat || !positive(width)) return null;
  return resizedAroundCentre(el, width, (width * nat.height) / nat.width);
}

export function duplicateImage(el, { id, fileId, now = Date.now(), seed = Math.floor(Math.random() * 2 ** 31), nonce = Math.floor(Math.random() * 2 ** 31) }) {
  return {
    ...el,
    id, fileId,
    x: num(el.x) + COPY_OFFSET,
    y: num(el.y) + COPY_OFFSET,
    boundElements: null,
    isDeleted: false,
    version: 1, versionNonce: nonce, seed, updated: now,
    index: null,
  };
}

// Size and position of an image scaled to sit inside a frame with padding, ratio kept, centred.
export function fitIntoFramePatch(el, frame, padding = FRAME_PADDING) {
  const w = num(el?.width);
  const h = num(el?.height);
  const availW = num(frame?.width) - padding * 2;
  const availH = num(frame?.height) - padding * 2;
  if (!positive(w) || !positive(h) || !positive(availW) || !positive(availH)) return null;
  const cos = Math.abs(Math.cos(num(el.angle)));
  const sin = Math.abs(Math.sin(num(el.angle)));
  const boxW = w * cos + h * sin;
  const boxH = w * sin + h * cos;
  if (!positive(boxW) || !positive(boxH)) return null;
  const scale = Math.min(availW / boxW, availH / boxH);
  const width = w * scale;
  const height = h * scale;
  const cx = num(frame.x) + num(frame.width) / 2;
  const cy = num(frame.y) + num(frame.height) / 2;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

// Keeps centre and width; the height follows the new picture's ratio; the crop belongs to the old picture.
export function replacePatch(el, { fileId, width, height }) {
  if (!positive(width) || !positive(height) || !positive(el?.width)) return null;
  return { ...resizedAroundCentre(el, el.width, (el.width * height) / width), fileId, crop: null };
}

// Colour inversion of raw RGBA pixels. Alpha is kept. Returns a new array.
export function invertPixels(data) {
  const out = Uint8ClampedArray.from(data ?? []);
  for (let i = 0; i + 3 < out.length; i += 4) {
    out[i] = 255 - out[i];
    out[i + 1] = 255 - out[i + 1];
    out[i + 2] = 255 - out[i + 2];
  }
  return out;
}

const INVERT_MATRIX = "-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0";
const INVERT_DEFS = `<defs><filter id="plexus-invert" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${INVERT_MATRIX}"/></filter></defs>`;
const INVERT_OPEN = '<g id="plexus-invert-wrap" filter="url(#plexus-invert)">';
const INVERT_CLOSE = "</g>";

export const isInvertedSvg = (text) => typeof text === "string" && text.includes(INVERT_OPEN);

// Adds the invert filter around the SVG content, or removes it again when it is there. null when the text is not an
// SVG this can handle. Running it twice returns the original text.
export function toggleSvgInvert(text) {
  if (typeof text !== "string") return null;
  const end = text.lastIndexOf("</svg>");
  const open = /<svg\b[^>]*[^/>]>|<svg>/i.exec(text);
  if (end < 0 || !open || open.index + open[0].length > end) return null;
  if (!isInvertedSvg(text)) {
    const at = open.index + open[0].length;
    return `${text.slice(0, at)}${INVERT_DEFS}${INVERT_OPEN}${text.slice(at, end)}${INVERT_CLOSE}${text.slice(end)}`;
  }
  const head = text.indexOf(INVERT_DEFS + INVERT_OPEN);
  const before = text.slice(0, end);
  if (head < 0 || !before.endsWith(INVERT_CLOSE)) return null;
  const inner = before.slice(0, before.length - INVERT_CLOSE.length);
  return `${inner.slice(0, head)}${inner.slice(head + INVERT_DEFS.length + INVERT_OPEN.length)}${text.slice(end)}`;
}

const SVG_URL = /^data:image\/svg\+xml((?:;[^,;]*)*),(.*)$/is;

export const isSvgDataURL = (dataURL) => typeof dataURL === "string" && /^data:image\/svg\+xml[;,]/i.test(dataURL);

export function svgTextFromDataURL(dataURL) {
  const m = typeof dataURL === "string" ? SVG_URL.exec(dataURL) : null;
  if (!m) return null;
  try {
    if (/;base64/i.test(m[1])) {
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      return new TextDecoder("utf-8").decode(bytes);
    }
    return decodeURIComponent(m[2]);
  } catch { return null; }
}

export function svgDataURLFromText(text) {
  const bytes = new TextEncoder().encode(String(text));
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

const MIME_BY_EXT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };
const IMAGE_MIMES = new Set(Object.values(MIME_BY_EXT));

export function imageMimeOf(file) {
  const type = String(file?.type ?? "").toLowerCase();
  if (IMAGE_MIMES.has(type)) return type;
  const ext = /\.([a-z0-9]+)$/i.exec(String(file?.name ?? ""))?.[1]?.toLowerCase();
  return MIME_BY_EXT[ext] ?? null;
}

// ---- invert in dark mode (customData.plexus.invertDark = { base, inv }: the original and the inverted file id) ----------

export function invertDarkOf(el) {
  const flag = el?.customData?.plexus?.invertDark;
  return flag && typeof flag.base === "string" && typeof flag.inv === "string" ? flag : null;
}

// customData with the flag set, or removed when `flag` is null. Other keys stay.
export function withInvertDark(el, flag) {
  const data = el?.customData && typeof el.customData === "object" ? el.customData : {};
  const plexus = { ...(data.plexus ?? {}) };
  if (flag) plexus.invertDark = { base: flag.base, inv: flag.inv };
  else delete plexus.invertDark;
  return { ...data, plexus };
}

// Which file each flagged image should show for the theme. `haveFile(fileId)` says whether the drawing holds that file.
// Returns { patches: Map(id -> { fileId }), missing: ids of flagged images whose file is not there }.
// Call it from a theme change with the live scene; apply the patches with bump().
export function invertDarkPlan(elements, dark, haveFile = () => true) {
  const patches = new Map();
  const missing = [];
  for (const el of elements ?? []) {
    if (!isEditableImage(el)) continue;
    const flag = invertDarkOf(el);
    if (!flag) continue;
    const want = dark ? flag.inv : flag.base;
    if (el.fileId === want) continue;
    if (haveFile(want)) patches.set(el.id, { fileId: want });
    else missing.push(el.id);
  }
  return { patches, missing };
}

// The elements of `current` that a write may still change: found, unlocked, not deleted, still images.
export function liveTargets(current, ids) {
  const want = new Set(ids);
  return current.filter((el) => want.has(el.id) && isEditableImage(el));
}
