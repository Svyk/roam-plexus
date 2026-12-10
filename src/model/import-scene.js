// Turns the scene read back from an exported image into elements ready to add to the open drawing. Pure.
import { cloneElements } from "./library-tools.js";
import { bump } from "./elements.js";
import { commonBounds, liveElements } from "./scene.js";
import { parseSceneDocument } from "./carry.js";
import { parseImageDataUrl } from "./agent-images.js";
import { MAX_IMAGE_BYTES } from "./api-tools.js";
import { classifyLink } from "./link-tools.js";

export const IMPORT_LIMIT = 5000;

// The same checks the library file parser applies to its elements.
const finite = (n) => typeof n === "number" && Number.isFinite(n);
const validElement = (el) => !!el && typeof el === "object" && typeof el.type === "string" && finite(el.x) && finite(el.y)
  && (el.width === undefined || finite(el.width)) && (el.height === undefined || finite(el.height));
const SAFE_LINK = new Set(["page", "block", "url"]);
const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function sanitizeElement(el) {
  const out = {};
  for (const key of Object.keys(el)) if (!UNSAFE_KEYS.has(key)) out[key] = el[key];
  if (out.link != null && !SAFE_LINK.has(classifyLink(out.link)?.kind)) out.link = null;
  return out;
}

// { elements, files, skipped } with fresh ids, frame membership kept, centred on `center` ({ x, y }).
// Null when the text is not an Excalidraw scene or holds nothing to add.
export function importElements(json, { newId, center = { x: 0, y: 0 }, now = Date.now() } = {}) {
  const doc = parseSceneDocument(json);
  if (!doc) return null;
  const present = liveElements(doc.elements);
  const valid = present.filter(validElement);
  const dropped = present.length - valid.length;
  const source = valid.slice(0, IMPORT_LIMIT).map(sanitizeElement);
  if (!source.length) return null;
  const copies = cloneElements(source, { newId, now });
  const idOf = new Map(source.map((el, i) => [el.id, copies[i].id]));
  const bounds = commonBounds(source);
  const cx = Number.isFinite(center?.x) ? center.x : 0;
  const cy = Number.isFinite(center?.y) ? center.y : 0;
  const dx = bounds ? cx - (bounds[0] + bounds[2]) / 2 : 0;
  const dy = bounds ? cy - (bounds[1] + bounds[3]) / 2 : 0;
  const elements = copies.map((copy, i) => {
    const frameId = idOf.get(source[i].frameId) ?? null;
    return bump({ ...copy, x: (Number(copy.x) || 0) + dx, y: (Number(copy.y) || 0) + dy, frameId }, {});
  });
  const wanted = new Set(elements.filter((el) => el.type === "image" && el.fileId).map((el) => el.fileId));
  const files = [];
  const given = doc.files && typeof doc.files === "object" ? doc.files : {};
  const refused = new Set();
  for (const id of wanted) {
    const f = !UNSAFE_KEYS.has(id) && Object.hasOwn(given, id) ? given[id] : null;
    if (!f || typeof f.dataURL !== "string") continue;
    const parsed = parseImageDataUrl(f.dataURL);
    // A file that is not a small image data URL is refused; its image elements stay and show Excalidraw's placeholder.
    if (!parsed || parsed.bytes > MAX_IMAGE_BYTES) { refused.add(id); continue; }
    files.push({ id, dataURL: f.dataURL, mimeType: parsed.mimeType, created: f.created ?? now });
  }
  const noFile = elements.filter((el) => el.type === "image" && !files.some((f) => f.id === el.fileId) && !refused.has(el.fileId));
  const keep = elements.filter((el) => !noFile.includes(el));
  return { elements: keep, files, skipped: noFile.length, dropped };
}
