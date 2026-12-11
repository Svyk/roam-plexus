import { pngCropTransform, pngScale, svgSize } from "../model/export-tools.js";

// SVG text to a PNG Blob through a canvas. Resolves null on any failure. win supplies Image, document, URL.
export async function svgToPngBlob(win, svg, scale = 2) {
  try {
    const size = svgSize(svg);
    if (!size) return null;
    const k = pngScale(size, scale);
    const img = new win.Image();
    const loaded = new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error("[plexus] svg did not load")); });
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await loaded;
    const canvas = win.document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(size.w * k));
    canvas.height = Math.max(1, Math.round(size.h * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob || null), "image/png"));
  } catch (error) {
    console.warn("[plexus] png render failed", error);
    return null;
  }
}

// Crops a PNG Blob to scene rectangle `rect` + `margin` using pngCropTransform. Returns null if canvas/image decoding fails.
export async function cropPngBlob(win, blob, { elementsBounds, rect, margin = 0, exportPadding = 10, background = null } = {}) {
  if (!win?.document?.createElement || !win?.Image || !win?.URL?.createObjectURL || !blob) return null;
  let url = null;
  try {
    url = win.URL.createObjectURL(blob);
    const img = new win.Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error("[plexus] png decode failed"));
      img.src = url;
    });
    const pw = img.naturalWidth || img.width;
    const ph = img.naturalHeight || img.height;
    const plan = pngCropTransform({ elementsBounds, rect, margin, exportPadding, pngWidth: pw, pngHeight: ph });
    if (!plan) return null;
    const canvas = win.document.createElement("canvas");
    canvas.width = plan.outWidth;
    canvas.height = plan.outHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    if (background && background !== "transparent") {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, plan.dx, plan.dy, plan.dw, plan.dh);
    return await new Promise((resolve) => canvas.toBlob((out) => resolve(out || null), "image/png"));
  } catch (error) {
    console.warn("[plexus] png crop failed", error);
    return null;
  } finally {
    if (url) { try { win.URL.revokeObjectURL?.(url); } catch { /* ignore */ } }
  }
}

// Saves a Blob as a download. Returns false when the page blocked it.
export function downloadBlob(win, blob, name) {
  try {
    const url = win.URL.createObjectURL(blob);
    const a = win.document.createElement("a");
    a.href = url;
    a.download = name;
    win.document.body?.append?.(a);
    a.click?.();
    a.remove?.();
    win.setTimeout(() => win.URL.revokeObjectURL?.(url), 30000);
    return true;
  } catch (error) {
    console.warn("[plexus] download failed", error);
    return false;
  }
}

// Lets the user pick a PNG or SVG. Resolves { bytes } or { text }, or null when they cancel.
export function pickImageFile(win) {
  return new Promise((resolve) => {
    const input = win.document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/svg+xml,.png,.svg";
    input.style.display = "none";
    let done = false;
    const finish = (value) => { if (done) return; done = true; input.remove?.(); resolve(value); };
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return finish(null);
      try {
        if (/svg/i.test(file.type) || /\.svg$/i.test(file.name)) finish({ text: await file.text() });
        else finish({ bytes: new Uint8Array(await file.arrayBuffer()) });
      } catch { finish(null); }
    });
    input.addEventListener("cancel", () => finish(null));
    win.document.body?.append?.(input);
    input.click?.();
  });
}
