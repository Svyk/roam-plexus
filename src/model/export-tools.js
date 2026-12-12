// Export helpers: option merging, persistence, area/size/crop maths, pair naming, the form spec, and carrying the
// scene inside a PNG (tEXt chunk) or an SVG (metadata element). Pure: no DOM, no Roam. Bytes are Uint8Array.
import { exportBounds, liveElements, normalizeSvgSize } from "./scene.js";

export const EXPORT_AREAS = Object.freeze(["all", "selection", "frame", "box"]);
export const AUTO_EXPORT_MODES = Object.freeze(["single", "pair"]);
export const EXPORT_DEFAULTS = Object.freeze({
  area: "all",
  scope: "all",
  format: "png",
  background: "solid",
  theme: "light",
  padding: 10,
  scale: 2,
  scene: false,
});
export const SCENE_KEYWORD = "plexus-scene";
const EXCALIDRAW_KEYWORD = "application/vnd.excalidraw+json";
const EXPORT_KEYS = ["background", "theme", "padding", "scale", "scene", "format", "area"];
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round2 = (n) => Math.round(n * 100) / 100;
const fmt = (n) => String(Math.round(n * 1000) / 1000);

export function displayScale(dpr) {
  const n = Number(dpr);
  if (!Number.isFinite(n) || !(n > 0)) return 1;
  return round2(clamp(n, 0.5, 5));
}

export function effectiveScale(value, dpr = 1) {
  if (value === "screen" || value === "match") return displayScale(dpr);
  const n = Number(value);
  return Number.isFinite(n) ? round2(clamp(n, 0.5, 5)) : EXPORT_DEFAULTS.scale;
}

export function normalizeBoxRect(rect) {
  if (!rect || typeof rect !== "object") return null;
  const x = Number(rect.x);
  const y = Number(rect.y);
  const width = Number(rect.width);
  const height = Number(rect.height);
  if (![x, y, width, height].every(Number.isFinite) || !(width > 0) || !(height > 0)) return null;
  return { x, y, width, height };
}

// Parses persisted global export defaults (JSON string or object). Unknown/bad keys are dropped.
export function parseExportDefaults(raw) {
  let data = raw;
  if (typeof raw === "string") {
    try { data = JSON.parse(raw); } catch { return {}; }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out = {};
  if (data.format === "png" || data.format === "svg") out.format = data.format;
  if (data.background === "solid" || data.background === "transparent") out.background = data.background;
  if (data.theme === "light" || data.theme === "dark" || data.theme === "follow") out.theme = data.theme;
  if (EXPORT_AREAS.includes(data.area)) out.area = data.area;
  else if (data.scope === "all" || data.scope === "selection") out.area = data.scope;
  const pad = Number(data.padding);
  if (Number.isFinite(pad)) out.padding = Math.round(clamp(pad, 0, 500));
  const scale = Number(data.scale);
  if (Number.isFinite(scale)) out.scale = round2(clamp(scale, 0.5, 5));
  if (typeof data.scene === "boolean") out.scene = data.scene;
  return out;
}

export function serializeExportDefaults(choice) {
  return JSON.stringify(parseExportDefaults(choice));
}

// drawing options first, then global/last values, then the defaults.
export function mergeExport(drawing, last, defaults = EXPORT_DEFAULTS) {
  const out = { ...defaults };
  const areaOf = (src) => {
    if (!src || typeof src !== "object") return undefined;
    if (EXPORT_AREAS.includes(src.area)) return src.area;
    if (src.scope === "selection" || src.scope === "all") return src.scope;
    return undefined;
  };
  for (const key of EXPORT_KEYS) {
    if (key === "area") {
      const la = areaOf(last);
      const da = areaOf(drawing);
      if (la !== undefined) out.area = la;
      if (da !== undefined) out.area = da;
      continue;
    }
    if (last && last[key] !== undefined) out[key] = last[key];
    if (drawing && drawing[key] !== undefined) out[key] = drawing[key];
  }
  out.scope = out.area === "selection" ? "selection" : "all";
  return out;
}

const opt = (value, label) => ({ value, label });

function initialArea(v, { hasSelection, hasFrames }) {
  // A legacy scope "selection" wins over the default area "all".
  const raw = v.scope === "selection" && (v.area === undefined || v.area === "all") ? "selection" : (EXPORT_AREAS.includes(v.area) ? v.area : "all");
  if (raw === "selection" && !hasSelection) return "all";
  if (raw === "frame" && !hasFrames) return "all";
  return raw;
}

// The one form spec behind both the export dialog and the scripted env.form.
export function exportFields(initial, { hasSelection = false, frames = [], box = null, withOutput = false, dpr = 1, saved = false } = {}) {
  const v = { ...EXPORT_DEFAULTS, ...initial };
  const frameList = Array.isArray(frames) ? frames : [];
  const hasFrames = frameList.length > 0;
  const area = initialArea(v, { hasSelection, hasFrames });
  const areaOptions = [opt("all", "Whole drawing")];
  if (hasSelection) areaOptions.push(opt("selection", "Selection only"));
  if (hasFrames) areaOptions.push(opt("frame", "A frame"));
  const cleanBox = normalizeBoxRect(box);
  areaOptions.push(opt("box", cleanBox ? `Box (${Math.round(cleanBox.width)} × ${Math.round(cleanBox.height)})` : "Draw a box…"));

  const fields = [
    { key: "area", type: "select", label: "Area", value: area, options: areaOptions },
  ];
  if (hasFrames) {
    const frameOpts = frameList.map((f, i) => opt(f.id, String(f.name ?? "").trim() || `Frame ${i + 1}`));
    const chosenFrame = frameOpts.some((o) => o.value === v.frameId) ? v.frameId : frameOpts[0].value;
    fields.push({ key: "frameId", type: "select", label: "Frame", value: chosenFrame, options: frameOpts, whenArea: "frame" });
  }
  fields.push({ key: "format", type: "select", label: "Format", value: v.format === "svg" ? "svg" : "png", options: [opt("png", "PNG"), opt("svg", "SVG")] });
  if (withOutput) fields.push({ key: "output", type: "select", label: "Then", value: "download", options: [opt("download", "Download"), opt("copy", "Copy"), opt("insert", "Insert as a block")] });
  fields.push(
    { key: "background", type: "select", label: "Background", value: v.background, options: [opt("solid", "Solid"), opt("transparent", "Transparent")] },
    { key: "theme", type: "select", label: "Theme", value: v.theme, options: [opt("light", "Light"), opt("dark", "Dark"), opt("follow", "Same as the drawing")] },
    { key: "padding", type: "number", label: "Padding (px)", value: v.padding, min: 0, max: 500, step: 1 },
    { key: "scale", type: "number", label: "PNG scale", value: v.scale, min: 0.5, max: 5, step: 0.5, screenScale: displayScale(dpr) },
    { key: "fixedW", type: "number", label: "Fixed width (px)", value: v.fixedW ?? "", min: FIXED_MIN, max: FIXED_MAX, step: 1 },
    { key: "fixedH", type: "number", label: "Fixed height (px)", value: v.fixedH ?? "", min: FIXED_MIN, max: FIXED_MAX, step: 1 },
    { key: "fixedFit", type: "select", label: "Fit", value: v.fixedFit === "fill" ? "fill" : "inside", options: [opt("inside", "Fit inside"), opt("fill", "Fill")] },
    { key: "scene", type: "checkbox", label: "Embed the scene so the image can be imported again", value: !!v.scene },
    { key: "backs", type: "checkbox", label: "Include backs", value: !!v.backs },
    { key: "remember", type: "checkbox", label: "Remember these for this drawing", value: !!saved },
  );
  return fields;
}

// Clean choice from raw form values. { choice } or { error }.
export function readChoice(values, { hasSelection = false, frames = [], box = null, dpr = 1 } = {}) {
  const raw = values ?? {};
  const num = (v) => (v === "" || v == null ? NaN : Number(v));
  const pad = num(raw.padding);
  const scaleIsScreen = raw.scale === "screen" || raw.scale === "match";
  const scale = scaleIsScreen ? displayScale(dpr) : num(raw.scale);
  if (!Number.isFinite(pad)) return { error: "Padding must be a number" };
  if (!Number.isFinite(scale)) return { error: "Scale must be a number" };
  const pick = (value, list, fallback) => (list.includes(String(value)) ? String(value) : fallback);
  const frameList = Array.isArray(frames) ? frames : [];
  const requestedArea = raw.area !== undefined ? String(raw.area) : String(raw.scope ?? "all");
  let area = EXPORT_AREAS.includes(requestedArea) ? requestedArea : "all";
  if (area === "selection" && !hasSelection) area = "all";
  if (area === "frame" && !frameList.length) area = "all";
  const scope = area === "selection" ? "selection" : "all";
  const choice = {
    area,
    scope,
    format: pick(raw.format, ["png", "svg"], "png"),
    output: pick(raw.output, ["download", "copy", "insert"], "download"),
    background: pick(raw.background, ["solid", "transparent"], "solid"),
    theme: pick(raw.theme, ["light", "dark", "follow"], "light"),
    padding: Math.round(clamp(pad, 0, 500)),
    scale: round2(clamp(scale, 0.5, 5)),
    scene: raw.scene === true || raw.scene === "yes",
    remember: raw.remember === true || raw.remember === "yes",
  };
  if (raw.backs === true || raw.backs === "yes") choice.backs = true;
  const fw = raw.fixedW === "" || raw.fixedW == null ? NaN : Number(raw.fixedW);
  const fh = raw.fixedH === "" || raw.fixedH == null ? NaN : Number(raw.fixedH);
  if (Number.isFinite(fw) || Number.isFinite(fh)) {
    if (!Number.isFinite(fw) || !Number.isFinite(fh)) return { error: "Give both a width and a height, or neither" };
    if (fw < FIXED_MIN || fh < FIXED_MIN || fw > FIXED_MAX || fh > FIXED_MAX) return { error: `Size must be ${FIXED_MIN} to ${FIXED_MAX} px` };
    choice.fixed = { w: Math.round(fw), h: Math.round(fh), fit: raw.fixedFit === "fill" ? "fill" : "inside" };
  }
  if (area === "frame") {
    const id = String(raw.frameId ?? "");
    choice.frameId = frameList.some((f) => f.id === id) ? id : frameList[0].id;
  }
  if (area === "box") {
    const b = normalizeBoxRect(raw.box ?? raw.rect ?? box);
    if (b) choice.box = b;
  }
  return { choice };
}

// True when the drawing already has any saved Export option.
export const hasSavedExport = (options) => EXPORT_OPTION_KEYS.some((k) => options && options[k] !== undefined);
const EXPORT_OPTION_KEYS = ["format", "area", "background", "theme", "padding", "scale", "scene"];

// Clears every saved Export option of the drawing (planMany treats null as clear).
export const clearExportChanges = () => Object.fromEntries(EXPORT_OPTION_KEYS.map((k) => [k, null]));

// The attribute changes "remember for this drawing" writes.
export const exportOptionChanges = (choice) => ({
  format: choice.format === "svg" ? "svg" : "png",
  area: EXPORT_AREAS.includes(choice.area) ? choice.area : (choice.scope === "selection" ? "selection" : "all"),
  background: choice.background,
  theme: choice.theme,
  padding: choice.padding,
  scale: choice.scale,
  scene: !!choice.scene,
});

// Excalidraw appState keys for one export. dark is the drawing's own theme, used when the choice follows it.
export function exportAppState(choice, { dark = false } = {}) {
  return {
    exportBackground: choice.background !== "transparent",
    exportWithDarkMode: choice.theme === "dark" || (choice.theme === "follow" && !!dark),
    exportEmbedScene: false,
    exportPadding: choice.padding,
  };
}

// Output dimensions in pixels for the dialog readout. sceneSize is { w, h } in scene units (without padding).
export function exportOutputSize({ sceneSize, padding = 10, scale = 2, format = "png", dpr = 1 } = {}) {
  if (!sceneSize || !(sceneSize.w > 0) || !(sceneSize.h > 0) || !Number.isFinite(sceneSize.w) || !Number.isFinite(sceneSize.h)) return null;
  const pad = Math.max(0, Number.isFinite(Number(padding)) ? Number(padding) : 0);
  const baseW = Math.max(1, Math.round(sceneSize.w + 2 * pad));
  const baseH = Math.max(1, Math.round(sceneSize.h + 2 * pad));
  if (format === "svg") return { w: baseW, h: baseH, baseW, baseH, scale: 1, capped: false };
  const wanted = effectiveScale(scale, dpr);
  const k = pngScale({ w: baseW, h: baseH }, wanted);
  return {
    w: Math.max(1, Math.round(baseW * k)),
    h: Math.max(1, Math.round(baseH * k)),
    baseW,
    baseH,
    scale: round2(k),
    capped: k < wanted - 1e-6,
  };
}

// ---- Area crop maths (SVG + PNG, also used by API-54) ---------------------------------------------------------------

// Computes the SVG viewBox rectangle { x, y, width, height } that crops an exported SVG of `elementsBounds` (exported
// with `exportPadding`) to `rect` expanded by `margin`. Shapes crossing the edge stay in the SVG and are clipped.
export function cropRectGeometry({ elementsBounds, rect, margin = 0, exportPadding = 10, svgViewBox } = {}) {
  const r = normalizeBoxRect(rect);
  if (!r || !Array.isArray(elementsBounds) || elementsBounds.length < 4 || !Array.isArray(svgViewBox) || svgViewBox.length < 4) return null;
  const [bx1, by1, bx2, by2] = elementsBounds.map(Number);
  const [minX, minY, vw, vh] = svgViewBox.map(Number);
  const m = Number.isFinite(Number(margin)) && Number(margin) >= 0 ? Number(margin) : 0;
  const p = Number.isFinite(Number(exportPadding)) && Number(exportPadding) >= 0 ? Number(exportPadding) : 0;
  if (![bx1, by1, bx2, by2, minX, minY, vw, vh].every(Number.isFinite) || !(vw > 0) || !(vh > 0)) return null;
  const sw = bx2 - bx1 + 2 * p;
  const sh = by2 - by1 + 2 * p;
  if (!(sw > 0) || !(sh > 0)) return null;
  const sx1 = bx1 - p;
  const sy1 = by1 - p;
  const tx1 = r.x - m;
  const ty1 = r.y - m;
  const tw = r.width + 2 * m;
  const th = r.height + 2 * m;
  const kx = vw / sw;
  const ky = vh / sh;
  return {
    x: minX + (tx1 - sx1) * kx,
    y: minY + (ty1 - sy1) * ky,
    width: tw * kx,
    height: th * ky,
  };
}

function setSvgAttr(tag, name, value) {
  const re = new RegExp(`(\\s${name}\\s*=\\s*)(["'])[^"']*\\2`);
  if (re.test(tag)) return tag.replace(re, `$1"${value}"`);
  return tag.replace(/\s*(\/?)>$/, ` ${name}="${value}"$1>`);
}

// Crops an exported SVG to scene rectangle `rect` + `margin`. Adjusts Excalidraw's root background <rect> when present
// so empty margins inside the crop keep the chosen background colour.
export function cropSvgToRect(svgString, { elementsBounds, rect, margin = 0, exportPadding = 10 } = {}) {
  const src = String(svgString ?? "");
  const m = /<svg\b[^>]*>/.exec(src);
  if (!m) return src;
  const tag = m[0];
  const vb = /\sviewBox\s*=\s*["']\s*(-?[\d.eE+-]+)[\s,]+(-?[\d.eE+-]+)[\s,]+([\d.eE+-]+)[\s,]+([\d.eE+-]+)\s*["']/.exec(tag);
  if (!vb) return src;
  const svgViewBox = vb.slice(1).map(Number);
  const crop = cropRectGeometry({ elementsBounds, rect, margin, exportPadding, svgViewBox });
  if (!crop || !(crop.width > 0) || !(crop.height > 0)) return src;

  const wAttr = /\swidth\s*=\s*["']([\d.]+)(?:px)?["']/.exec(tag);
  const hAttr = /\sheight\s*=\s*["']([\d.]+)(?:px)?["']/.exec(tag);
  const sx = wAttr && svgViewBox[2] > 0 ? Number(wAttr[1]) / svgViewBox[2] : 1;
  const sy = hAttr && svgViewBox[3] > 0 ? Number(hAttr[1]) / svgViewBox[3] : 1;

  let nextTag = setSvgAttr(tag, "viewBox", `${fmt(crop.x)} ${fmt(crop.y)} ${fmt(crop.width)} ${fmt(crop.height)}`);
  nextTag = setSvgAttr(nextTag, "width", fmt(crop.width * sx));
  nextTag = setSvgAttr(nextTag, "height", fmt(crop.height * sy));

  let rest = src.slice(m.index + tag.length);
  // Excalidraw puts a full-canvas background <rect x="0" y="0" width="..." height="..." fill="..."> right after <defs>.
  // Expand it to the cropped viewBox so solid backgrounds cover any margin that extends past elementsBounds.
  const bgRe = /(<rect\b[^>]*\bx\s*=\s*["']0["'][^>]*\by\s*=\s*["']0["'][^>]*\bfill\s*=\s*["'][^"']+["'][^>]*\/?>)/;
  const bg = bgRe.exec(rest);
  if (bg && bg.index < 8000) {
    let rTag = bg[1];
    rTag = setSvgAttr(rTag, "x", fmt(crop.x));
    rTag = setSvgAttr(rTag, "y", fmt(crop.y));
    rTag = setSvgAttr(rTag, "width", fmt(crop.width));
    rTag = setSvgAttr(rTag, "height", fmt(crop.height));
    rest = rest.slice(0, bg.index) + rTag + rest.slice(bg.index + bg[1].length);
  }
  return src.slice(0, m.index) + nextTag + rest;
}

// Destination canvas size and drawImage(img, dx, dy, dw, dh) transform to crop a rendered PNG of `elementsBounds` to
// `rect` + `margin`. Never needs out-of-bounds source rectangles.
export function pngCropTransform({ elementsBounds, rect, margin = 0, exportPadding = 10, pngWidth, pngHeight } = {}) {
  const r = normalizeBoxRect(rect);
  if (!r || !Array.isArray(elementsBounds) || elementsBounds.length < 4) return null;
  const [bx1, by1, bx2, by2] = elementsBounds.map(Number);
  const pw = Number(pngWidth);
  const ph = Number(pngHeight);
  const m = Number.isFinite(Number(margin)) && Number(margin) >= 0 ? Number(margin) : 0;
  const p = Number.isFinite(Number(exportPadding)) && Number(exportPadding) >= 0 ? Number(exportPadding) : 0;
  if (![bx1, by1, bx2, by2, pw, ph].every(Number.isFinite) || !(pw > 0) || !(ph > 0)) return null;
  const sw = bx2 - bx1 + 2 * p;
  const sh = by2 - by1 + 2 * p;
  if (!(sw > 0) || !(sh > 0)) return null;
  const px = pw / sw;
  const py = ph / sh;
  const sx1 = bx1 - p;
  const sy1 = by1 - p;
  const tx1 = r.x - m;
  const ty1 = r.y - m;
  const tw = r.width + 2 * m;
  const th = r.height + 2 * m;
  return {
    outWidth: Math.max(1, Math.round(tw * px)),
    outHeight: Math.max(1, Math.round(th * py)),
    dx: Math.round((sx1 - tx1) * px),
    dy: Math.round((sy1 - ty1) * py),
    dw: pw,
    dh: ph,
  };
}

// ---- Auto-export light/dark pair naming -----------------------------------------------------------------------------

export function exportPairNames(base = "drawing", ext = "png") {
  const cleanExt = String(ext ?? "png").replace(/^\.+/, "").toLowerCase() || "png";
  const raw = String(base ?? "").trim() || "drawing";
  const noExt = raw.replace(/\.(png|svg)$/i, "");
  const stem = noExt.replace(/-(light|dark)$/i, "") || "drawing";
  return {
    lightAlt: `${stem}-light`,
    darkAlt: `${stem}-dark`,
    lightFile: `${stem}-light.${cleanExt}`,
    darkFile: `${stem}-dark.${cleanExt}`,
  };
}

// Pixel size of an SVG from its width/height or viewBox; null when neither is usable.
export function svgSize(svg) {
  const tag = /<svg\b[^>]*>/.exec(String(svg ?? ""))?.[0];
  if (!tag) return null;
  const num = (name) => {
    const m = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`).exec(tag);
    return m ? Number(m[1]) : NaN;
  };
  let w = num("width");
  let h = num("height");
  if (!(w > 0) || !(h > 0)) {
    const vb = /\sviewBox\s*=\s*["']\s*-?[\d.eE+-]+[\s,]+-?[\d.eE+-]+[\s,]+([\d.eE+-]+)[\s,]+([\d.eE+-]+)\s*["']/.exec(tag);
    if (!vb) return null;
    w = Number(vb[1]);
    h = Number(vb[2]);
  }
  return w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h) ? { w, h } : null;
}

// Fixed output size: the export is scaled to W x H px. "inside" keeps the ratio and pads with the background;
// "fill" covers W x H and crops what spills over, centred.
export const FIXED_MIN = 1;
export const FIXED_MAX = 8192;
export function fixedSizePlan(size, fixed) {
  if (!size || !(size.w > 0) || !(size.h > 0) || !fixed) return null;
  const W = Math.round(Number(fixed.w));
  const H = Math.round(Number(fixed.h));
  if (!(W >= FIXED_MIN) || !(H >= FIXED_MIN) || W > FIXED_MAX || H > FIXED_MAX) return null;
  const k = fixed.fit === "fill" ? Math.max(W / size.w, H / size.h) : Math.min(W / size.w, H / size.h);
  const w = size.w * k;
  const h = size.h * k;
  return { W, H, k, x: (W - w) / 2, y: (H - h) / 2, w, h };
}

// The SVG placed in a W x H canvas by fixedSizePlan. background: a CSS colour for the padding, or null for none.
export function fixedSizeSvg(svg, fixed, background = null) {
  const text = String(svg ?? "");
  const size = svgSize(text);
  const plan = fixedSizePlan(size, fixed);
  const at = text.search(/<svg\b/);
  if (!plan || at < 0) return text;
  const body = text.slice(at);
  const tag = /^<svg\b[^>]*>/.exec(body)[0];
  const strip = (name, t) => t.replace(new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`, "g"), "");
  let inner = ["width", "height", "x", "y"].reduce((t, n) => strip(n, t), tag);
  if (!/\sviewBox\s*=/.test(inner)) inner = inner.replace(/^<svg\b/, `<svg viewBox="0 0 ${fmt(size.w)} ${fmt(size.h)}"`);
  inner = inner.replace(/^<svg\b/, `<svg x="${fmt(plan.x)}" y="${fmt(plan.y)}" width="${fmt(plan.w)}" height="${fmt(plan.h)}"`);
  const bg = background && background !== "transparent" ? `<rect width="${plan.W}" height="${plan.H}" fill="${String(background).replace(/"/g, "")}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${plan.W}" height="${plan.H}" viewBox="0 0 ${plan.W} ${plan.H}">${bg}${inner}${body.slice(tag.length)}</svg>`;
}

// Longest side the PNG may have, so a big scale on a big drawing cannot ask the canvas for too much.
export const PNG_MAX_SIDE = 8192;
export function pngScale(size, scale) {
  if (!size) return scale;
  return Math.max(0.1, Math.min(scale, PNG_MAX_SIDE / Math.max(size.w, size.h)));
}

let crcTable = null;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export const isPng = (bytes) => !!bytes && bytes.length >= 8 && PNG_MAGIC.every((b, i) => bytes[i] === b);

const latin1 = (text) => Uint8Array.from(String(text), (ch) => ch.charCodeAt(0) & 0xff);

export function utf8ToBase64(text) {
  const bytes = new TextEncoder().encode(String(text));
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

export function base64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ""));
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// A copy of the PNG with one tEXt chunk (keyword + text) before IEND. Null when the bytes are not a PNG.
export function pngInsertText(bytes, keyword, text) {
  if (!isPng(bytes)) return null;
  const key = latin1(keyword);
  const body = latin1(text);
  const data = new Uint8Array(key.length + 1 + body.length);
  data.set(key, 0);
  data.set(body, key.length + 1);
  const type = latin1("tEXt");
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(type, 4);
  chunk.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(type, 0);
  crcInput.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcInput));
  let at = 8;
  let iend = -1;
  while (at + 12 <= bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0);
    if (String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]) === "IEND") { iend = at; break; }
    at += 12 + len;
  }
  if (iend < 0) return null;
  const out = new Uint8Array(bytes.length + chunk.length);
  out.set(bytes.subarray(0, iend), 0);
  out.set(chunk, iend);
  out.set(bytes.subarray(iend), iend + chunk.length);
  return out;
}

// The text of the first tEXt chunk with this keyword, or null.
export function pngReadText(bytes, keyword) {
  if (!isPng(bytes)) return null;
  let at = 8;
  while (at + 12 <= bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + at, 4).getUint32(0);
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (at + 12 + len > bytes.length) return null;
    if (type === "tEXt") {
      const data = bytes.subarray(at + 8, at + 8 + len);
      const zero = data.indexOf(0);
      if (zero > 0 && String.fromCharCode(...data.subarray(0, zero)) === keyword) {
        let out = "";
        for (let i = zero + 1; i < data.length; i += 0x8000) out += String.fromCharCode(...data.subarray(i, Math.min(data.length, i + 0x8000)));
        return out;
      }
    }
    if (type === "IEND") return null;
    at += 12 + len;
  }
  return null;
}

export const pngWithScene = (bytes, json) => pngInsertText(bytes, SCENE_KEYWORD, utf8ToBase64(json));

const META_ID = "plexus-scene";

// The SVG with the scene in a metadata element right after the opening tag. Unchanged when it is not an SVG.
export function svgWithScene(svg, json) {
  const text = String(svg ?? "");
  const tag = /<svg\b[^>]*>/.exec(text);
  if (!tag) return text;
  const cleaned = text.replace(new RegExp(`<metadata id="${META_ID}">[\\s\\S]*?</metadata>`, "g"), "");
  const at = cleaned.indexOf(tag[0]) + tag[0].length;
  return `${cleaned.slice(0, at)}<metadata id="${META_ID}">${utf8ToBase64(json)}</metadata>${cleaned.slice(at)}`;
}

export function svgReadScene(svg) {
  const m = new RegExp(`<metadata id="${META_ID}">([\\s\\S]*?)</metadata>`).exec(String(svg ?? ""));
  if (!m) return null;
  try { return base64ToUtf8(m[1]); } catch { return null; }
}

const dataUrl = (text) => /^data:([^;,]*)((?:;[^;,=]+=[^;,]*)*)(;base64)?,([\s\S]*)$/i.exec(String(text).trim());

// The scene JSON text carried by an image. input: PNG bytes, SVG text, or a data URL of either. Null when none.
export function readSceneFromImage(input) {
  if (input && typeof input !== "string") {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const own = pngReadText(bytes, SCENE_KEYWORD);
    if (own != null) { try { return base64ToUtf8(own); } catch { return null; } }
    const plain = pngReadText(bytes, EXCALIDRAW_KEYWORD);
    return plain != null && plain.trim().startsWith("{") ? plain : null;
  }
  const text = String(input ?? "");
  const m = dataUrl(text);
  if (m) {
    try {
      if (m[3]) {
        const bin = atob(m[4].replace(/\s+/g, ""));
        const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
        if (isPng(bytes)) return readSceneFromImage(bytes);
        return svgReadScene(new TextDecoder().decode(bytes));
      }
      return svgReadScene(decodeURIComponent(m[4]));
    } catch { return null; }
  }
  return svgReadScene(text);
}

// What "Keep export image" writes under its mark on close. pair: false keeps one `![drawing](…)`; true keeps
// `![drawing-light](…)` and `![drawing-dark](…)`. Existing image blocks are reused (the first one when switching modes)
// and any image left over is removed. The stored hash carries the mode, so switching modes rewrites the images.
// { action: "skip" } or { action: "update", hash, hashUid, slots: [{ alt, file, dark, uid, oldUrl, order }], remove: [{ uid, url }] }.
export const EXPORT_FORMATS = ["png", "svg", "both"];
export const cleanExportFormat = (value) => (EXPORT_FORMATS.includes(String(value)) ? String(value) : "png");

// format "png" (default), "svg" or "both" picks the kinds of picture kept. Each slot also carries ext ("png" or "svg").
// PNG slots keep the names they always had; SVG slots are named drawing-svg, drawing-svg-light and drawing-svg-dark.
export function exportImagesPlan({ markChildren, hash, pair = false, format = "png" } = {}) {
  const nested = Array.isArray(markChildren) ? markChildren : [];
  const kind = cleanExportFormat(format);
  const images = [];
  for (const child of nested) {
    const m = /^!\[([^\]]*)\]\(([^)]+)\)/.exec(String(child?.string ?? "").trim());
    if (m && child?.uid) images.push({ uid: child.uid, alt: m[1], url: m[2] });
  }
  const hashChild = nested.find((child) => child?.uid && typeof child.string === "string" && child.string.startsWith("`")) || null;
  const want = `${hash ?? ""}${pair ? ":pair" : ""}${kind === "png" ? "" : `:${kind}`}`;
  const stored = hashChild ? hashChild.string.replace(/`/g, "").trim() : "";
  const wanted = [];
  for (const ext of kind === "both" ? ["png", "svg"] : [kind]) {
    const names = exportPairNames(ext === "svg" ? "drawing-svg" : "drawing", ext);
    if (pair) {
      wanted.push({ alt: names.lightAlt, file: names.lightFile, dark: false, ext }, { alt: names.darkAlt, file: names.darkFile, dark: true, ext });
    } else {
      wanted.push({ alt: ext === "svg" ? "drawing-svg" : "drawing", file: `drawing.${ext}`, dark: null, ext });
    }
  }
  const used = new Set();
  const slots = wanted.map((w, order) => {
    let hit = images.find((img) => !used.has(img) && img.alt === w.alt);
    if (!hit && order === 0) hit = images.find((img) => !used.has(img) && !wanted.some((x) => x.alt === img.alt));
    if (hit) used.add(hit);
    return { ...w, uid: hit?.uid ?? null, oldUrl: hit?.url ?? "", order };
  });
  const remove = images.filter((img) => !used.has(img)).map((img) => ({ uid: img.uid, url: img.url }));
  if (stored && stored === want && slots.every((s) => s.uid) && !remove.length) return { action: "skip" };
  return { action: "update", hash: want, hashUid: hashChild?.uid ?? null, slots, remove };
}

// A live capture of a stepped build leaves the frame out, so it comes back cropped to the visible shapes. This crops
// it back to the frame's rectangle, the way exportSvg does for a rect.
export function fitSvgToFrame(svg, { elements, ids, frame, appState } = {}) {
  if (!svg) return svg;
  const picked = new Set(ids ?? []);
  const eb = exportBounds(liveElements(elements ?? []).filter((e) => picked.has(e.id)), appState);
  if (!eb || !frame) return svg;
  const pad = Number.isFinite(appState?.exportPadding) ? appState.exportPadding : 10;
  return cropSvgToRect(normalizeSvgSize(svg), { elementsBounds: eb, rect: { x: frame.x, y: frame.y, width: frame.width, height: frame.height }, margin: 0, exportPadding: pad });
}

export function blankFrameSvg(frame, background) {
  const w = round2(frame.width);
  const h = round2(frame.height);
  const bg = typeof background === "string" && /^[#a-zA-Z0-9(),.\s%-]+$/.test(background) ? background : "#ffffff";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect x="0" y="0" width="${w}" height="${h}" fill="${bg}"/></svg>`;
}
