// Annotate an image that sits in a Roam block. Pure: no DOM, no Roam calls.
//
// Layout (Roam's attribute model): the image block stays untouched. Its annotation is a child drawing block
// `{{[[excalidraw]]}}`, and that drawing carries ONE collapsed `roam/meta::` child (Roam's pass-through container, blank
// tail) holding one flat attribute block `Annotated image:: 2` (the 1-based position of the image in the block, a
// plain number, so it makes no reference and no tag). Nothing is nested under the attribute block.
import { parseImageRefs } from "./image.js";
import { isMetaString, META_STRING } from "./drawing-options.js";
import { baseElement } from "./embeds.js";
import { isDrawingString } from "./nesting.js";

export const ANNOTATED_ATTR = "Annotated image";
export const IMAGE_CAP = 99;
const ATTR_RE = /^\s*Annotated image::\s*([1-9]\d?)\s*$/i;
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const positive = (v) => Number.isFinite(v) && v > 0;

// The block text of one attribute child for the image at `index` (0-based in, 1-based out).
export const annotateAttrString = (index) => `${ANNOTATED_ATTR}:: ${Math.max(0, Math.floor(num(index))) + 1}`;
export const annotateMetaStrings = (index) => ({ meta: META_STRING, attr: annotateAttrString(index) });

// 0-based image index an attribute child names, or null.
export function annotatedIndexOf(string) {
  const match = ATTR_RE.exec(String(string ?? ""));
  return match ? Number(match[1]) - 1 : null;
}

// The image at `index` in a block string: { url, alt, index } or null. Images inside code do not count.
export function imageAt(blockString, index) {
  const list = parseImageRefs(blockString).slice(0, IMAGE_CAP);
  const hit = list[Math.max(0, Math.floor(num(index)))];
  return hit ? { url: hit.url, alt: hit.alt, index: hit.index } : null;
}

export const imagesIn = (blockString) => parseImageRefs(blockString).slice(0, IMAGE_CAP);

// The annotation drawings under an image block. children: the block's children [{ uid, string }]. metaChildrenOf(uid)
// returns the children of that drawing's roam/meta:: child (an array, [] when it has none). Returns
// [{ uid, index }] sorted by image index; a drawing without a valid attribute is ignored.
export function annotationsOf(children, metaChildrenOf) {
  const out = [];
  for (const child of Array.isArray(children) ? children : []) {
    if (!child?.uid || !isDrawingString(child.string)) continue;
    let metas = [];
    try { metas = metaChildrenOf(child.uid) ?? []; } catch { metas = []; }
    for (const row of metas) {
      const index = annotatedIndexOf(row?.string);
      if (index != null) { out.push({ uid: child.uid, index }); break; }
    }
  }
  return out.sort((a, b) => a.index - b.index || (a.uid < b.uid ? -1 : 1));
}

export const annotationFor = (list, index) => (Array.isArray(list) ? list.find((a) => a.index === index) ?? null : null);

// Direct children of a drawing, read through pullBlock, that hold its roam/meta:: attributes.
export function readMetaChildren(pullBlock, drawingUid) {
  const block = pullBlock(drawingUid);
  const meta = (block?.children ?? []).find((c) => isMetaString(c.string));
  return meta ? (pullBlock(meta.uid)?.children ?? []) : [];
}

// The image element for the child drawing: natural size, at the origin, locked so a pen stroke never drags it, first in
// z-order (the caller puts it into an empty scene). The upload url rides in customData so Roam reloads the file.
export function annotateImageElement({ url, fileId, width, height, id, source = null }) {
  const w = Math.round(num(width));
  const h = Math.round(num(height));
  if (!id || !fileId || !url || !positive(w) || !positive(h)) return null;
  return {
    ...baseElement(String(id), "image", 0, 0, w, h),
    strokeColor: "transparent",
    locked: true,
    status: "saved",
    scale: [1, 1],
    crop: null,
    fileId,
    customData: { firebaseUrl: url, plexus: { annotateSource: source } },
  };
}

// A file id that is stable for one block and image, so reopening reuses the staged file.
export function annotateFileId(blockUid, index) {
  const clean = String(blockUid ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 16);
  return clean ? `plxa${clean}${Math.max(0, Math.floor(num(index)))}` : null;
}

// What the badge on an image block shows: the first annotation of that image, or null.
export function badgeFor(list, index) {
  const hit = annotationFor(list, index);
  return hit ? { uid: hit.uid, index: hit.index, label: "Annotated" } : null;
}

// Which image of a block an element is: the 0-based position among the block's images.
export function imageIndexIn(images, node) {
  const list = Array.isArray(images) ? images : Array.from(images ?? []);
  const at = list.indexOf(node);
  return at < 0 ? null : at;
}
