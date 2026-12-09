import { baseElement } from "./embeds.js";
import { fitSize } from "./image-insert.js";

// Images for the agent tools (CLI-08, CLI-17, CLI-18, CLI-22). Pure: no DOM, no Roam.
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const LABEL_MAX = 80;
export const TAGS_MAX = 12;
export const TAG_MAX = 24;
export const ANCHORS = Object.freeze(["top-left", "top", "top-right", "left", "center", "right", "bottom-left", "bottom", "bottom-right"]);
const DATA_URL = /^data:(image\/(?:png|jpeg|gif|webp|svg\+xml));base64,([A-Za-z0-9+/]+={0,2})$/;
const fin = (v) => typeof v === "number" && Number.isFinite(v);

// { mimeType, bytes } of a base64 image data URL, or null when it is not one we accept.
export function parseImageDataUrl(text) {
  const m = typeof text === "string" ? DATA_URL.exec(text) : null;
  if (!m) return null;
  const b64 = m[2];
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return { mimeType: m[1], bytes: Math.floor((b64.length * 3) / 4) - pad };
}

// Decoded size of a stored data URL (any mime), or null when it is not a base64 data URL.
export function dataUrlBytes(dataURL) {
  if (typeof dataURL !== "string") return null;
  const i = dataURL.indexOf(";base64,");
  if (i < 0) return null;
  const b64 = dataURL.slice(i + 8);
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

// Label: null clears it, else 1 to 80 characters. Tags: null clears them, else up to 12 unique short strings.
export function checkImageMeta({ label, tags }) {
  if (label !== undefined && label !== null && (typeof label !== "string" || !label.trim() || label.length > LABEL_MAX)) return `label must be null or 1 to ${LABEL_MAX} characters`;
  if (tags !== undefined && tags !== null) {
    if (!Array.isArray(tags) || tags.length > TAGS_MAX) return `tags must be null or at most ${TAGS_MAX} strings`;
    const seen = new Set();
    for (const t of tags) {
      if (typeof t !== "string" || !t.trim() || t.length > TAG_MAX) return `each tag must be 1 to ${TAG_MAX} characters`;
      if (seen.has(t)) return "tags must be unique";
      seen.add(t);
    }
  }
  return null;
}

// customData with the Plexus label and tags merged in (null removes a key). Other keys are kept.
export function withImageMeta(customData, { label, tags }) {
  const base = customData && typeof customData === "object" ? structuredClone(customData) : {};
  const plexus = base.plexus && typeof base.plexus === "object" ? { ...base.plexus } : {};
  if (label !== undefined) { if (label === null) delete plexus.label; else plexus.label = label.trim(); }
  if (tags !== undefined) { if (tags === null) delete plexus.tags; else plexus.tags = [...tags]; }
  if (Object.keys(plexus).length) base.plexus = plexus; else delete base.plexus;
  return Object.keys(base).length ? base : null;
}

// Top-left corner of a box of width w and height h whose `anchor` point sits at (x, y).
export function anchoredOrigin(x, y, w, h, anchor = "top-left") {
  const col = anchor.endsWith("left") || anchor === "left" ? 0 : anchor.endsWith("right") || anchor === "right" ? 1 : 0.5;
  const row = anchor.startsWith("top") ? 0 : anchor.startsWith("bottom") ? 1 : 0.5;
  return { x: x - w * col, y: y - h * row };
}

// Final placed size: explicit width/height, else natural size times scale, else fitted into 480 by 360 (never upscaled).
export function placedSize({ naturalWidth, naturalHeight, width, height, scale }) {
  const nw = Math.max(1, naturalWidth);
  const nh = Math.max(1, naturalHeight);
  if (fin(width) && fin(height)) return { width, height };
  if (fin(width)) return { width, height: (width * nh) / nw };
  if (fin(height)) return { width: (height * nw) / nh, height };
  if (fin(scale)) return { width: nw * scale, height: nh * scale };
  return fitSize(nw, nh);
}

// A new image element at the anchor point. Caller supplies the id.
export function imageElement({ id, fileId, x, y, width, height, anchor = "top-left", link = null, customData = null }) {
  const o = anchoredOrigin(x, y, width, height, anchor);
  return {
    ...baseElement(id, "image", o.x, o.y, width, height),
    strokeColor: "transparent", fileId, status: "saved", scale: [1, 1], crop: null, link, customData,
  };
}

// ---- inventory (read) ----

// Per image: element id, file id, MIME, placed and natural size, bytes, load state, label and tags. `files` is the
// open drawing's file map (or null for a closed drawing, where load state and sizes are unknown).
export function imageInventory(elements, files) {
  const out = [];
  for (const el of elements || []) {
    if (!el || el.isDeleted || el.type !== "image") continue;
    const file = files && el.fileId ? files[el.fileId] : null;
    const c = el.crop;
    const natural = c && fin(c.width) && fin(c.height) && c.width > 0 && c.height > 0 ? { width: c.width, height: c.height } : null;
    const meta = el.customData?.plexus;
    let state = "unknown";
    if (el.status === "error") state = "error";
    else if (files) state = file?.dataURL ? "loaded" : "pending";
    out.push({
      id: el.id,
      fileId: el.fileId ?? null,
      mimeType: file?.mimeType ?? null,
      state,
      width: Math.round(el.width || 0),
      height: Math.round(el.height || 0),
      natural,
      bytes: file ? dataUrlBytes(file.dataURL) : null,
      ...(typeof meta?.label === "string" ? { label: meta.label } : {}),
      ...(Array.isArray(meta?.tags) && meta.tags.length ? { tags: meta.tags.slice(0, TAGS_MAX) } : {}),
    });
  }
  return out;
}

// ---- export policy (SVG text) ----

const xml = (s) => String(s).replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]);
const SYMBOL = /<symbol\b[^>]*\bid="image-([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g;

function placeholderBody(inner, label) {
  const w = /<image\b[^>]*\bwidth="([\d.]+)"/.exec(inner)?.[1];
  const h = /<image\b[^>]*\bheight="([\d.]+)"/.exec(inner)?.[1];
  const W = w ?? "100%";
  const H = h ?? "100%";
  const cx = w ? Number(w) / 2 : "50%";
  const cy = h ? Number(h) / 2 : "50%";
  const size = w ? Math.max(10, Math.min(36, Number(w) / 8)) : 16;
  return `<rect x="0" y="0" width="${W}" height="${H}" fill="#d9d9d9" stroke="#8a8a8a" stroke-width="2"/><text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="middle" font-size="${size}" fill="#444444">${xml(label)}</text>`;
}

// Applies the image policy to exported SVG text.
// mode: "original" | "placeholder" | "none"; keep: file ids that stay original; labels: Map(fileId -> text).
// With maxBytes and mode original, the largest images become placeholders until the SVG fits.
// Returns { svg, receipt: { mode, original, placeholder, removed, fits, items } }.
export function applyImagePolicy(svg, { mode = "original", keep = new Set(), labels = new Map(), maxBytes = null } = {}) {
  const symbols = [];
  for (const m of svg.matchAll(SYMBOL)) symbols.push({ fileId: m[1], whole: m[0], inner: m[2], bytes: m[2].length });
  const choice = new Map();
  for (const s of symbols) choice.set(s.fileId, keep.has(s.fileId) ? "original" : mode);
  const label = (s) => labels.get(s.fileId) || `Image ${s.fileId.slice(0, 6)}`;
  const render = () => {
    let text = svg;
    for (const s of symbols) {
      const c = choice.get(s.fileId);
      if (c === "original") continue;
      if (c === "none") {
        text = text.split(s.whole).join("");
        const use = new RegExp(`<use\\b[^>]*href="#image-${s.fileId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*?(?:/>|>[\\s\\S]*?</use>)`, "g");
        text = text.replace(use, "");
      } else {
        text = text.split(s.whole).join(s.whole.replace(s.inner, () => placeholderBody(s.inner, label(s))));
      }
    }
    return text;
  };
  let out = render();
  let reduced = false;
  if (mode === "original" && Number.isFinite(maxBytes) && out.length > maxBytes) {
    for (const s of [...symbols].filter((x) => choice.get(x.fileId) === "original" && !keep.has(x.fileId)).sort((a, b) => b.bytes - a.bytes)) {
      if (out.length <= maxBytes) break;
      choice.set(s.fileId, "placeholder");
      out = render();
      reduced = true;
    }
  }
  const count = (m) => symbols.filter((s) => choice.get(s.fileId) === m).length;
  return {
    svg: out,
    receipt: {
      mode,
      original: count("original"),
      placeholder: count("placeholder"),
      removed: count("none"),
      reducedToFit: reduced,
      fits: !Number.isFinite(maxBytes) || out.length <= maxBytes,
      items: symbols.slice(0, 50).map((s) => ({ fileId: s.fileId, shown: choice.get(s.fileId), bytes: s.bytes, label: labels.get(s.fileId) ?? null })),
    },
  };
}
