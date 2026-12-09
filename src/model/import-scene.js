// Turns the scene read back from an exported image into elements ready to add to the open drawing. Pure.
import { cloneElements } from "./library-tools.js";
import { bump } from "./elements.js";
import { commonBounds, liveElements } from "./scene.js";
import { parseSceneDocument } from "./carry.js";

export const IMPORT_LIMIT = 5000;

// { elements, files, skipped } with fresh ids, frame membership kept, centred on `center` ({ x, y }).
// Null when the text is not an Excalidraw scene or holds nothing to add.
export function importElements(json, { newId, center = { x: 0, y: 0 }, now = Date.now() } = {}) {
  const doc = parseSceneDocument(json);
  if (!doc) return null;
  const source = liveElements(doc.elements).slice(0, IMPORT_LIMIT);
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
  for (const id of wanted) {
    const f = given[id];
    if (f && typeof f.dataURL === "string") files.push({ id, dataURL: f.dataURL, mimeType: f.mimeType, created: f.created ?? now });
  }
  const noFile = elements.filter((el) => el.type === "image" && !files.some((f) => f.id === el.fileId));
  const keep = elements.filter((el) => !noFile.includes(el));
  return { elements: keep, files, skipped: noFile.length };
}
