// RoamPlexus.renderRef(ref, opts): one picture of a region, a frame or a whole drawing, as SVG or PNG.
// An open drawing renders from its live scene (SVG is vector, PNG honours scale and theme). A closed drawing renders
// PNG from Roam's own picture of it. Its SVG is true vector, drawn from the saved elements by model/scene-svg.js
// (vector: true, raster: false); it wraps that picture instead ({ raster: true }) only when the caller passes
// raster: true or the saved elements cannot be drawn. Reads only; nothing is written to the graph.
import { DEFAULT_PAD, isId, parseRegion } from "./model/region.js";
import { liveElements, naturalToScene, regionSceneBBox } from "./model/scene.js";
import { renderSceneSvg } from "./model/scene-svg.js";
import { withoutMarkerIds } from "./model/marker-tools.js";
import { IMAGE_SETTLE_MS, PLAIN_SETTLE_MS, isImageKind, renderRegionCrop, resolveRegionTarget } from "./view/regionref.js";
import { cropCanvasToBlob } from "./host/cold-render.js";

const DRAWING_RE = /^\s*\{\{(\[\[excalidraw\]\]|excalidraw)\}\}/;
const BARE_UID = /^[A-Za-z0-9_-]{9}$/;
const WRAPPED_UID = /^\(\(([A-Za-z0-9_-]+)\)\)$/;
const DEFAULT_SCALE = 2;

const fail = (code, error) => ({ ok: false, code, error });
const finite = (n) => typeof n === "number" && Number.isFinite(n);

// "((uid))" or a bare 9-character uid -> { block }; { drawing, frame } and { drawing, ids } -> as given; else null.
export function parseRenderRef(ref) {
  if (typeof ref === "string") {
    const text = ref.trim();
    const wrapped = WRAPPED_UID.exec(text);
    if (wrapped && isId(wrapped[1])) return { block: wrapped[1] };
    return BARE_UID.test(text) ? { block: text } : null;
  }
  if (!ref || typeof ref !== "object" || Array.isArray(ref) || !isId(ref.drawing)) return null;
  const hasFrame = ref.frame !== undefined;
  const hasIds = ref.ids !== undefined;
  if (hasFrame === hasIds) return null;
  if (hasFrame) return isId(ref.frame) ? { drawing: ref.drawing, frame: ref.frame } : null;
  if (!Array.isArray(ref.ids) || !ref.ids.length || !ref.ids.every(isId)) return null;
  return { drawing: ref.drawing, ids: [...ref.ids] };
}

const cleanScale = (scale) => (finite(scale) ? Math.min(4, Math.max(1, scale)) : DEFAULT_SCALE);

function svgSize(svg) {
  const w = /<svg\b[^>]*?\swidth="([\d.]+)/.exec(svg);
  const h = /<svg\b[^>]*?\sheight="([\d.]+)/.exec(svg);
  if (w && h) return { width: Math.round(Number(w[1])), height: Math.round(Number(h[1])) };
  const box = /<svg\b[^>]*?\sviewBox="[-\d.]+[ ,]+[-\d.]+[ ,]+([\d.]+)[ ,]+([\d.]+)/.exec(svg);
  return box ? { width: Math.round(Number(box[1])), height: Math.round(Number(box[2])) } : { width: 0, height: 0 };
}

function wrapPngAsSvg(dataUrl, width, height) {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image width="${width}" height="${height}" href="${dataUrl}" xlink:href="${dataUrl}"/></svg>`;
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || "image/png"};base64,${globalThis.btoa(binary)}`;
}

async function blobSize(blob, win) {
  try {
    if (typeof win?.createImageBitmap === "function") {
      const bitmap = await win.createImageBitmap(blob);
      const out = { width: bitmap.width, height: bitmap.height };
      bitmap.close?.();
      return out;
    }
  } catch { /* size stays unknown */ }
  return { width: 0, height: 0 };
}

// deps: host (pullBlock, drawing), scenes (sceneOf), cold (renderDrawing), doc and api for the cold crops.
// The rest are seams for tests.
export function createRenderRef({
  host, scenes, cold, doc = globalThis.document, api = globalThis.roamAlphaAPI, win = globalThis.window ?? globalThis,
  cropRegion = renderRegionCrop, resolveTarget = resolveRegionTarget, canvasToBlob = cropCanvasToBlob, measureBlob = (blob) => blobSize(blob, win), toDataUrl = blobToDataUrl,
} = {}) {
  const openScene = (uid) => { try { return scenes?.sceneOf?.(uid) ?? null; } catch { return null; } };

  // What to draw: { region, drawingUid, uid, kind } for a region, or { whole: true, drawingUid }.
  function resolve(ref) {
    if (ref.block) {
      const string = host.pullBlock?.(ref.block)?.string;
      if (typeof string !== "string") return fail("NOT_FOUND", `No block ${ref.block}`);
      if (DRAWING_RE.test(string)) return { whole: true, drawingUid: ref.block, uid: ref.block, kind: "drawing" };
      const region = parseRegion(string);
      if (!region || !region.supported) return fail("BAD_REF", "That block is not a drawing or a region");
      return { region, drawingUid: region.drawingUid, uid: ref.block, kind: region.kind };
    }
    if (ref.frame) return { region: { kind: "frame", drawingUid: ref.drawing, frameId: ref.frame, pad: DEFAULT_PAD }, drawingUid: ref.drawing, uid: ref.drawing, kind: "frame" };
    return { region: { kind: "area", drawingUid: ref.drawing, ids: ref.ids, pad: DEFAULT_PAD }, drawingUid: ref.drawing, uid: ref.drawing, kind: "area" };
  }

  async function renderOpen(job, scene, { format, scale, padding, theme, background }) {
    const elements = scene.elements();
    const allIds = withoutMarkerIds(elements, liveElements(elements).map((el) => el.id));
    const live = new Map(liveElements(elements).map((el) => [el.id, el]));
    const opts = {};
    if (theme === "light" || theme === "dark") opts.theme = theme;
    if (background !== undefined) opts.background = background;
    if (format === "png") opts.scale = cleanScale(scale);
    let ids = allIds;
    const region = job.region;
    if (region) {
      const pad = finite(padding) ? padding : (region.pad ?? DEFAULT_PAD);
      if (region.kind === "area" || region.kind === "group") {
        const wanted = region.kind === "area" ? region.ids : liveElements(elements).filter((el) => el.groupIds?.includes(region.groupId ?? region.g)).map((el) => el.id);
        ids = withoutMarkerIds(elements, wanted.filter((id) => live.has(id)));
        if (!ids.length) return fail("NOT_FOUND", "Nothing from that region is in the drawing");
        opts.padding = pad;
      } else if (region.kind === "frame" || region.kind === "cframe") {
        const frame = live.get(region.frameId ?? region.fr);
        if (!frame || (frame.type !== "frame" && frame.type !== "magicframe")) return fail("NOT_FOUND", "The frame is gone");
        opts.rect = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
        opts.margin = finite(padding) ? padding : (region.kind === "cframe" ? 0 : pad);
      } else {
        const box = regionSceneBBox(region, elements);
        if (box.error || !box.bbox) return fail("NOT_FOUND", "That region is not in the drawing");
        const [x1, y1, x2, y2] = box.bbox;
        opts.rect = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
        opts.margin = finite(padding) ? padding : 0;
      }
    } else {
      if (!ids.length) return fail("NOT_FOUND", "The drawing is empty");
      if (finite(padding)) opts.padding = padding;
    }
    try {
      if (format === "svg") {
        const svg = await scene.exportSvg(ids, opts);
        if (typeof svg !== "string" || !svg) return fail("EXPORT_FAILED", "Export returned nothing");
        return { ok: true, format, mime: "image/svg+xml", ...svgSize(svg), svg, uid: job.uid, kind: job.kind, open: true };
      }
      const blob = await scene.exportPng(ids, opts);
      if (!blob) return fail("EXPORT_FAILED", "Export returned nothing");
      return { ok: true, format, mime: "image/png", ...(await measureBlob(blob)), blob, uid: job.uid, kind: job.kind, open: true };
    } catch (error) {
      const message = String(error?.message ?? error);
      if (/^Nothing in that area/.test(message)) return fail("NOT_FOUND", "Nothing in that area");
      return fail("EXPORT_FAILED", message);
    }
  }

  // Vector SVG of a closed drawing or region from its saved elements; null when they cannot be drawn (caller falls back to raster).
  function renderClosedVector(job, { padding, theme, background }) {
    const drawing = host.drawing?.(job.drawingUid);
    const elements = drawing?.elements;
    if (!Array.isArray(elements)) return null;
    const opts = {};
    if (theme === "light" || theme === "dark") opts.theme = theme;
    if (background !== undefined) opts.background = background;
    const files = drawing.files && typeof drawing.files === "object" ? drawing.files : null;
    if (files) opts.files = files;
    const missingImage = (list) => list.some((el) => el?.type === "image" && !el.isDeleted && !(el.fileId && files?.[el.fileId]?.dataURL));
    const region = job.region;
    if (region) {
      const pad = finite(padding) ? padding : (region.pad ?? DEFAULT_PAD);
      const live = new Map(liveElements(elements).map((el) => [el.id, el]));
      if (region.kind === "area" || region.kind === "group") {
        const wanted = region.kind === "area" ? region.ids : liveElements(elements).filter((el) => el.groupIds?.includes(region.groupId ?? region.g)).map((el) => el.id);
        const ids = withoutMarkerIds(elements, wanted.filter((id) => live.has(id)));
        if (!ids.length) return fail("NOT_FOUND", "Nothing from that region is in the drawing");
        if (missingImage(ids.map((id) => live.get(id)))) return null;
        opts.ids = ids;
        opts.padding = pad;
      } else if (region.kind === "frame" || region.kind === "cframe") {
        const frame = live.get(region.frameId ?? region.fr);
        if (!frame || (frame.type !== "frame" && frame.type !== "magicframe")) return fail("NOT_FOUND", "The frame is gone");
        if (missingImage(liveElements(elements).filter((el) => el.frameId === frame.id))) return null;
        opts.frame = frame.id;
        opts.margin = finite(padding) ? padding : (region.kind === "cframe" ? 0 : pad);
        if (region.kind === "cframe") opts.clipFrame = true;
      } else if (region.kind === "rect" || region.kind === "poly") {
        const box = regionSceneBBox(region, elements, drawing.appState);
        if (box.error || !box.bbox) return fail("NOT_FOUND", "That region is not in the drawing");
        const image = live.get(region.el);
        if (image && missingImage([image])) return null;
        const [x1, y1, x2, y2] = box.bbox;
        if (region.kind === "poly" && image) {
          const angle = Number(image.angle) || 0;
          const cx = image.x + image.width / 2;
          const cy = image.y + image.height / 2;
          const poly = [];
          for (let i = 0; i + 1 < region.p.length; i += 2) {
            const [sx, sy] = naturalToScene(image, [region.p[i], region.p[i + 1]]);
            const dx = sx - cx;
            const dy = sy - cy;
            poly.push([cx + dx * Math.cos(angle) - dy * Math.sin(angle), cy + dx * Math.sin(angle) + dy * Math.cos(angle)]);
          }
          opts.poly = poly;
          opts.padding = finite(padding) ? padding : 0;
        } else {
          opts.rect = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
          opts.margin = finite(padding) ? padding : 0;
        }
      } else {
        return null;
      }
    } else {
      const allLive = liveElements(elements);
      if (!allLive.length) return fail("NOT_FOUND", "The drawing is empty");
      if (missingImage(allLive)) return null;
      if (finite(padding)) opts.padding = padding;
    }
    const out = renderSceneSvg(elements, drawing.appState ?? {}, opts);
    if (out.ok === false) return out.code === "NOT_FOUND" ? fail("NOT_FOUND", out.error) : null;
    return { ok: true, format: "svg", mime: "image/svg+xml", width: Math.round(out.width), height: Math.round(out.height), svg: out.svg, vector: true, raster: false, uid: job.uid, kind: job.kind, open: false };
  }

  async function renderClosed(job, args) {
    if (args.format !== "svg") return renderClosedPng(job, args);
    if (job.region && isImageKind(job.region.kind)) return fail("UNSUPPORTED", "SVG is only available for drawing regions");
    if (args.raster !== true) {
      let vector = null;
      try { vector = renderClosedVector(job, args); } catch { vector = null; }
      if (vector) return vector;
    }
    const png = await renderClosedPng(job, args);
    if (!png.ok) return png;
    let width = png.width;
    let height = png.height;
    if (!width || !height) ({ width, height } = await measureBlob(png.blob));
    let dataUrl;
    try { dataUrl = await toDataUrl(png.blob); } catch (error) { return fail("EXPORT_FAILED", String(error?.message ?? error)); }
    return { ok: true, format: "svg", mime: "image/svg+xml", width, height, svg: wrapPngAsSvg(dataUrl, width, height), raster: true, uid: png.uid, kind: png.kind, open: false };
  }

  async function renderClosedPng(job, { padding }) {
    const format = "png";
    if (job.region) {
      let region = job.region;
      if (finite(padding) && (region.kind === "area" || region.kind === "frame" || region.kind === "group")) region = { ...region, pad: padding };
      const target = resolveTarget(host, region);
      if (target.error) return fail("NOT_FOUND", target.error);
      let rendered;
      try { rendered = await cropRegion({ region, target, cold, doc, api }); } catch (error) { return fail("EXPORT_FAILED", String(error?.message ?? error)); }
      if (rendered.error) return fail("EXPORT_FAILED", `Could not render that region (${rendered.error})`);
      return { ok: true, format, mime: "image/png", width: rendered.w, height: rendered.h, blob: rendered.blob, uid: job.uid, kind: job.kind, open: false };
    }
    const drawing = host.drawing?.(job.drawingUid);
    if (!drawing) return fail("NOT_FOUND", "Drawing not found");
    const elements = drawing.elements ?? [];
    if (!liveElements(elements).length) return fail("NOT_FOUND", "The drawing is empty");
    const hasImage = elements.some((el) => !el.isDeleted && (el.type === "image" || el.fileId));
    let rendered;
    try { rendered = await cold.renderDrawing(job.drawingUid, { settleMs: hasImage ? IMAGE_SETTLE_MS : PLAIN_SETTLE_MS }); } catch (error) { return fail("EXPORT_FAILED", String(error?.message ?? error)); }
    if (!rendered) return fail("EXPORT_FAILED", "Could not render the drawing");
    let blob;
    try { blob = await canvasToBlob(rendered.canvas, { sx: 0, sy: 0, sw: rendered.naturalWidth, sh: rendered.naturalHeight }, { doc }); } catch (error) { return fail("EXPORT_FAILED", String(error?.message ?? error)); }
    return { ok: true, format, mime: "image/png", width: rendered.naturalWidth, height: rendered.naturalHeight, blob, uid: job.uid, kind: job.kind, open: false };
  }

  return async function renderRef(ref, opts) {
    const o = opts && typeof opts === "object" && !Array.isArray(opts) ? opts : {};
    const format = o.format === undefined ? "png" : o.format;
    if (format !== "png" && format !== "svg") return fail("BAD_INPUT", "format must be png or svg");
    const parsed = parseRenderRef(ref);
    if (!parsed) return fail("BAD_REF", 'ref must be "((uid))", a 9-character uid, { drawing, frame } or { drawing, ids }');
    const job = resolve(parsed);
    if (job.ok === false) return job;
    const scene = job.region && isImageKind(job.region.kind) ? null : openScene(job.drawingUid);
    const args = { format, scale: o.scale, padding: o.padding, theme: o.theme, background: o.background, raster: o.raster };
    try {
      return scene ? await renderOpen(job, scene, args) : await renderClosed(job, args);
    } catch (error) {
      return fail("EXPORT_FAILED", String(error?.message ?? error));
    }
  };
}
