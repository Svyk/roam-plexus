export const DISPLAY_MODES = ["image", "thumbnail", "link"];
export const CAPTION_OVERRIDES = ["hide", "show"];
export const CAPTION_DISPLAYS = ["written", "always", "never"];
export const CARD_SIZES = ["s", "m", "l"];
export const CARD_ALIGNS = ["left", "center", "right"];
export const CARD_PAD_MAX = 48;
export const SHOW_MODES = ["whole", "frame"];
export const WIDTH_MIN = 40;
export const WIDTH_MAX = 4000;
export const VIEW_PAD_MAX = 200;
const FRAME_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_OVERRIDES = 500;

export function cardScale(size) {
  if (size === "s") return 0.6;
  if (size === "l") return 1.5;
  return 1;
}

export function overrideKey(blockUid, refUid) {
  return `${blockUid}|${refUid}`;
}

export function refContext(blockString, refUid) {
  return String(blockString ?? "").trim() === `((${refUid}))` ? "alone" : "inline";
}

export function resolveDisplay({ context, override, inlineDisplay } = {}) {
  if (context === "home") return "image";
  const mode = typeof override === "string" ? override : override?.mode;
  if (DISPLAY_MODES.includes(mode)) return mode;
  if (context === "alone") return "image";
  return inlineDisplay === "link" ? "link" : "thumbnail";
}

function cleanEntry(value) {
  if (typeof value === "string") return DISPLAY_MODES.includes(value) ? { mode: value } : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = {};
  if (DISPLAY_MODES.includes(value.mode)) entry.mode = value.mode;
  if (CAPTION_OVERRIDES.includes(value.caption)) entry.caption = value.caption;
  if (CARD_SIZES.includes(value.size)) entry.size = value.size;
  if (CARD_ALIGNS.includes(value.align)) entry.align = value.align;
  if (value.bare === true) entry.bare = true;
  const pad = Number(value.pad);
  if (value.pad != null && Number.isInteger(pad) && pad >= 0 && pad <= CARD_PAD_MAX) entry.pad = pad;
  if (SHOW_MODES.includes(value.show) && (value.show !== "frame" || FRAME_ID_RE.test(String(value.frame ?? "")))) {
    entry.show = value.show;
    if (value.show === "frame") entry.frame = String(value.frame);
  }
  const vpad = Number(value.vpad);
  if (value.vpad != null && Number.isInteger(vpad) && vpad >= 0 && vpad <= VIEW_PAD_MAX) entry.vpad = vpad;
  const w = Number(value.w);
  if (value.w != null && Number.isInteger(w) && w >= WIDTH_MIN && w <= WIDTH_MAX) {
    entry.w = w;
    const h = Number(value.h);
    if (value.h != null && Number.isInteger(h) && h >= WIDTH_MIN && h <= WIDTH_MAX) entry.h = h;
  }
  return entry.mode || entry.caption || entry.size || entry.align || entry.bare || entry.pad != null || entry.show || entry.vpad != null || entry.w != null ? entry : null;
}

// Accepts the 0.6.x form ({key: "link"}) and the object form ({mode?, caption?, size?, align?, bare?, pad?}); invalid entries are dropped.
export function parseOverrides(value) {
  let raw = value;
  if (typeof value === "string") {
    try { raw = JSON.parse(value); } catch { return {}; }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, entry] of Object.entries(raw)) {
    const clean = cleanEntry(entry);
    if (clean) out[key] = clean;
  }
  return out;
}

// Merge patch ({mode?, caption?, size?, align?, bare?, pad?}) into the entry; a null field removes it, an empty entry is deleted, null patch deletes it.
// A bare mode string is shorthand for {mode}. The touched key moves to the end (recency for the cap).
export function withOverride(map, blockUid, refUid, patch) {
  const out = {};
  for (const [key, entry] of Object.entries(map && typeof map === "object" ? map : {})) {
    const clean = cleanEntry(entry);
    if (clean) out[key] = clean;
  }
  const key = overrideKey(blockUid, refUid);
  const prev = out[key];
  delete out[key];
  if (patch == null) return out;
  const fields = typeof patch === "string" ? { mode: patch } : patch;
  if (typeof fields !== "object" || Array.isArray(fields)) return out;
  const next = { ...prev };
  for (const field of ["mode", "caption", "size", "align", "bare", "pad", "show", "frame", "vpad", "w", "h"]) {
    if (!(field in fields)) continue;
    if (fields[field] == null) delete next[field];
    else next[field] = fields[field];
  }
  if (next.show !== "frame") delete next.frame;
  const clean = cleanEntry(next);
  if (!clean) return out;
  out[key] = clean;
  const keys = Object.keys(out);
  for (let i = 0; i < keys.length - MAX_OVERRIDES; i++) delete out[keys[i]];
  return out;
}

function hasExtra(entry) {
  return entry.caption != null || entry.size != null || entry.align != null || entry.bare === true || entry.pad != null
    || entry.show != null || entry.vpad != null || entry.w != null || entry.h != null;
}

// Persisted shape: a mode-only entry stays a bare string so a 0.6.x rollback keeps it.
export function serializeOverrides(map) {
  const out = {};
  for (const [key, entry] of Object.entries(parseOverrides(map))) {
    out[key] = hasExtra(entry) ? entry : entry.mode;
  }
  return out;
}

// "hide" | "show" | "written". Home context never changes the region's own bullet.
export function resolveCaption({ captionDisplay, override, context } = {}) {
  if (context === "home") return "written";
  const caption = override && typeof override === "object" ? override.caption : null;
  if (CAPTION_OVERRIDES.includes(caption)) return caption;
  if (captionDisplay === "never") return "hide";
  if (captionDisplay === "always") return "show";
  return "written";
}

// Whole-number width in pixels inside the allowed range, or null when the value is not a number.
export function clampWidth(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return null;
  return Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, n));
}

// "400" or "400x300" (x, X or the multiplication sign) to { w, h? }; "" clears both; null when the text is not a size.
export function parseSizeToken(text) {
  const raw = String(text ?? "").trim().replace(/\s*px$/i, "");
  if (!raw) return { w: null, h: null };
  const m = /^(\d{1,5})(?:\s*[xX\u00d7]\s*(\d{1,5}))?$/.exec(raw);
  if (!m) return null;
  const w = clampWidth(m[1]);
  if (w == null || Number(m[1]) < WIDTH_MIN || Number(m[1]) > WIDTH_MAX) return null;
  if (m[2] == null) return { w, h: null };
  const h = Number(m[2]);
  if (h < WIDTH_MIN || h > WIDTH_MAX) return null;
  return { w, h };
}

// The text for a stored size: "400", "400x300", or "" when none.
export function sizeToken(entry) {
  const w = clampWidth(entry?.w);
  if (w == null || entry?.w == null) return "";
  const h = Number(entry?.h);
  return Number.isInteger(h) && h >= WIDTH_MIN && h <= WIDTH_MAX ? `${w}x${h}` : String(w);
}

// The image box for a ref: pixel size wins over s/m/l. Width alone keeps the aspect; width and height contain the picture.
export function pixelBox(entry) {
  const w = entry?.w != null ? clampWidth(entry.w) : null;
  if (w == null) return null;
  const h = Number(entry?.h);
  const both = Number.isInteger(h) && h >= WIDTH_MIN && h <= WIDTH_MAX;
  return both ? { width: `${w}px`, height: `${h}px`, objectFit: "contain" } : { width: `${w}px`, height: "auto", objectFit: "" };
}

// The patch a "Show" choice writes: show is "region" (clears the choice), "whole" or "frame" with the frame id.
export function showPatch({ show, frame, vpad } = {}) {
  const patch = { vpad: Number.isInteger(vpad) && vpad >= 0 && vpad <= VIEW_PAD_MAX && vpad > 0 ? vpad : null };
  if (show === "whole") return { ...patch, show: "whole", frame: null };
  if (show === "frame" && FRAME_ID_RE.test(String(frame ?? ""))) return { ...patch, show: "frame", frame: String(frame) };
  return { ...patch, show: null, frame: null };
}

// The write for the "Embed display options" form values { show, vpad }: show is "region", "whole" or "frame:<id>".
// vpad equal to base (the region's own padding) or not a number is not stored. The same patch drives the live preview.
export function optionsPatch(values, base = 10) {
  const raw = String(values?.show ?? "region");
  const show = raw.startsWith("frame:") ? "frame" : raw === "whole" ? "whole" : "region";
  const n = Math.round(Number(values?.vpad));
  return showPatch({ show, frame: show === "frame" ? raw.slice(6) : null, vpad: Number.isFinite(n) && n !== base ? n : null });
}
