import { viewPngCropRect } from "../model/scene.js";
import { backgroundOf } from "./image-source.js";

const ROAM_HOSTED = /firebasestorage|firebaseapp|roamresearch/i;
const MAX_CACHED = 24;
const MAX_BYTES = 12 * 1024 * 1024;

// The http(s) address of an image element whose picture Roam cannot draw by itself (not a Roam upload), or null.
export function webImageUrl(el) {
  if (!el || el.isDeleted || el.type !== "image") return null;
  const url = el.customData?.firebaseUrl;
  if (typeof url !== "string" || !/^https?:\/\/[^\s/]+/i.test(url) || ROAM_HOSTED.test(url)) return null;
  return url;
}

const LOCAL_LINK = /^(ftp|file):\/\//i;

// An image whose address is an ftp:// or file:// link, or null. Roam's page cannot fetch either, so cold pictures and the
// open drawing show a card with this label instead: { scheme, url, label, title }.
export function localImageLink(el) {
  if (!el || el.isDeleted || el.type !== "image") return null;
  const url = el.customData?.firebaseUrl;
  const m = typeof url === "string" ? LOCAL_LINK.exec(url.trim()) : null;
  if (!m) return null;
  const link = url.trim();
  const scheme = m[1].toLowerCase();
  let label;
  if (scheme === "ftp") {
    let host = "";
    try { host = new URL(link).host; } catch { host = ""; }
    label = `FTP link: ${host || link.slice(6, 46)}`;
  } else {
    const last = link.replace(/[?#].*$/, "").split("/").filter(Boolean).pop() ?? "";
    let name = last;
    try { name = decodeURIComponent(last); } catch { name = last; }
    label = `Local file: ${name || "image"}`;
  }
  return { scheme, url: link, label, title: `${label}\n${link}` };
}

export const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url).slice(0, 40); } };

const readBlobAsDataURL = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(r.error ?? new Error("read failed"));
  r.readAsDataURL(blob);
});

// Resolves images linked by web address for cold pictures: fetch (cors) once per address, keep the data URL for the
// session (small cap), and give a placeholder choice when the fetch fails. Nothing runs until something asks.
export function createWebImages({ fetchFn = (...a) => globalThis.fetch(...a), readDataURL = readBlobAsDataURL, cap = MAX_CACHED, warn = (...a) => console.warn(...a), loadImage = null } = {}) {
  const cache = new Map();
  const warned = new Set();

  function fetchOne(url) {
    const hit = cache.get(url);
    if (hit) { cache.delete(url); cache.set(url, hit); return hit; }
    const p = (async () => {
      try {
        const res = await fetchFn(url, { mode: "cors" });
        if (!res || res.ok === false) throw new Error(`status ${res?.status}`);
        const blob = await res.blob();
        if (!blob || !/^image\//i.test(blob.type || "") || blob.size > MAX_BYTES) throw new Error("not an image");
        return { dataURL: await readDataURL(blob), mimeType: blob.type };
      } catch (error) {
        if (!warned.has(url)) { warned.add(url); warn("[plexus] web image not loaded", hostOf(url), error?.message ?? error); }
        return null;
      }
    })();
    cache.set(url, p);
    while (cache.size > cap) cache.delete(cache.keys().next().value);
    return p;
  }

  // files plus what is missing: every image element with a web address and no file gets { id: fileId, dataURL, mimeType }.
  // Elements whose fetch failed come back in `failed` ({ id, host }). Files already there are left alone.
  async function resolveFiles(elements, files = {}) {
    const out = { ...files };
    const failed = [];
    for (const el of elements ?? []) {
      const url = webImageUrl(el);
      if (!url || !el.fileId || out[el.fileId]?.dataURL) continue;
      const got = await fetchOne(url);
      if (got) out[el.fileId] = { id: el.fileId, dataURL: got.dataURL, mimeType: got.mimeType, created: 0 };
      else failed.push({ id: el.id, host: hostOf(url) });
    }
    return { files: out, failed };
  }

  const defaultLoad = (doc, src) => new Promise((resolve, reject) => {
    const img = doc.createElement("img");
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("decode failed"));
    img.src = src;
  });

  // Draws the web images onto Roam's view PNG (canvas) where Roam left them blank.
  async function paint(canvas, drawing, { doc = globalThis.document } = {}) {
    const els = (drawing?.elements ?? []).filter((el) => webImageUrl(el) || localImageLink(el));
    if (!els.length) return 0;
    const { files, failed } = await resolveFiles(els, drawing.files ?? {});
    const bad = new Map(failed.map((f) => [f.id, f.host]));
    for (const el of els) { const local = localImageLink(el); if (local) bad.set(el.id, local.label); }
    const ctx = canvas.getContext("2d");
    const bg = backgroundOf(canvas);
    let drawn = 0;
    for (const el of els) {
      const crop = viewPngCropRect({ elements: drawing.elements, appState: drawing.appState, bbox: [el.x, el.y, el.x + el.width, el.y + el.height], naturalWidth: canvas.width, naturalHeight: canvas.height });
      if (crop.error) continue;
      const { sx: x, sy: y, sw: w, sh: h } = crop;
      ctx.save?.();
      if (el.angle) { ctx.translate(x + w / 2, y + h / 2); ctx.rotate(el.angle); ctx.translate(-(x + w / 2), -(y + h / 2)); }
      // Roam draws a grey missing-image box where it could not load the picture: clear it first (upright images only).
      if (!el.angle) { ctx.fillStyle = bg; ctx.fillRect(x, y, w, h); }
      if (bad.has(el.id)) {
        ctx.fillStyle = "#f1f3f5";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = "#ced4da";
        ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
        ctx.fillStyle = "#868e96";
        ctx.font = "14px Helvetica, Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(bad.get(el.id), x + w / 2, y + h / 2, Math.max(10, w - 8));
      } else {
        try {
          const img = await (loadImage ? loadImage(files[el.fileId].dataURL) : defaultLoad(doc, files[el.fileId].dataURL));
          ctx.drawImage(img, x, y, w, h);
          drawn += 1;
        } catch (error) { warn("[plexus] web image decode failed", error?.message ?? error); }
      }
      ctx.restore?.();
    }
    return drawn;
  }

  return { resolveFiles, paint, size: () => cache.size };
}
