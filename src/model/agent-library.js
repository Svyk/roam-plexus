import { fnv1a } from "./hash.js";
import { MAX_BYTES, MAX_ITEMS } from "./library-tools.js";
import { elementBounds } from "./scene.js";

// px_inspect_library (CLI-43): facts about a library file's text. Pure; reads nothing else and writes nothing.
const fin = (v) => typeof v === "number" && Number.isFinite(v);
const r1 = (v) => Math.round(v * 10) / 10;

// { ok:true, itemCount, items, missingImages, hash, bytes } or { ok:false, reason: "too-large" | "bad-input", error }.
export function inspectLibrary(text) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, reason: "bad-input", error: "text must be the library file's contents" };
  if (text.length > MAX_BYTES) return { ok: false, reason: "too-large", error: "The library text is over the 5 MB limit" };
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, reason: "bad-input", error: "The text is not valid JSON" }; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, reason: "bad-input", error: "This is not a library file" };
  if (data.type !== undefined && data.type !== "excalidrawlib") return { ok: false, reason: "bad-input", error: "This is not a library file" };
  const raw = Array.isArray(data.libraryItems) ? data.libraryItems : Array.isArray(data.library) ? data.library : null;
  if (!raw) return { ok: false, reason: "bad-input", error: "This is not a library file" };
  if (raw.length > MAX_ITEMS) return { ok: false, reason: "too-large", error: `The library has more than ${MAX_ITEMS} items` };
  const files = data.files && typeof data.files === "object" ? data.files : {};
  const missing = new Set();
  const items = [];
  raw.forEach((entry, index) => {
    const list = Array.isArray(entry) ? entry : Array.isArray(entry?.elements) ? entry.elements : null;
    if (!list) return;
    const els = list.filter((el) => el && typeof el === "object" && typeof el.type === "string");
    const groups = new Set();
    let boundText = 0;
    let arrows = 0;
    const images = [];
    for (const el of els) {
      for (const g of Array.isArray(el.groupIds) ? el.groupIds : []) groups.add(g);
      if (el.type === "text" && el.containerId) boundText += 1;
      if (el.type === "arrow" && (el.startBinding || el.endBinding)) arrows += 1;
      if (el.type === "image") images.push(el.fileId ?? null);
    }
    const lost = images.filter((f) => !f || !files[f]);
    for (const f of lost) missing.add(f ?? "(none)");
    let box = null;
    try {
      const bs = els.filter((el) => fin(el.x) && fin(el.y)).map((el) => elementBounds({ width: 0, height: 0, ...el }));
      if (bs.length) {
        const minX = Math.min(...bs.map((b) => b[0]));
        const minY = Math.min(...bs.map((b) => b[1]));
        const maxX = Math.max(...bs.map((b) => b[2]));
        const maxY = Math.max(...bs.map((b) => b[3]));
        if ([minX, minY, maxX, maxY].every(fin)) box = { width: r1(maxX - minX), height: r1(maxY - minY) };
      }
    } catch { box = null; }
    items.push({
      index,
      ...(!Array.isArray(entry) && typeof entry.id === "string" ? { id: entry.id.slice(0, 80) } : {}),
      ...(!Array.isArray(entry) && typeof entry.name === "string" && entry.name ? { name: entry.name.slice(0, 60) } : {}),
      elements: els.length,
      bounds: box,
      groups: groups.size,
      boundText,
      boundArrows: arrows,
      images: images.length,
      missingImages: lost.length,
    });
  });
  return { ok: true, itemCount: items.length, items: items.slice(0, 200), truncated: items.length > 200, missingImages: [...missing].slice(0, 50), hash: fnv1a(text), bytes: text.length };
}
