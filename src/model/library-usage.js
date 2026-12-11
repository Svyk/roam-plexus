// Pure logic for tracking where graph-library shapes are used across drawings:
// - Stamping inserted elements with `customData.plexusShape = { uid }`
// - Extracting stamped shape uids from a scene for the "Refs in drawing" carrier
// - Mapping batched `:block/_refs` pull results to distinct drawing-page counts and drawing lists.

const UID_RE = /^[A-Za-z0-9_-]{9}$/;
const DRAWING_RE = /^\s*(\{\{\[\[excalidraw\]\]\}\}|\{\{excalidraw\}\})/;

// Pull pattern for one batched `pull_many` over visible graph-library shape blocks.
export const SHAPE_USAGE_PULL_PATTERN = "[:block/uid {:block/_refs [:block/uid :block/string {:block/page [:block/uid :node/title]}]}]";

// Stamps `customData.plexusShape = { uid }` onto cloned elements when inserting a graph-library shape.
// Never mutates the input elements; returns elements unchanged when shapeUid is empty.
export function stampShapeElements(elements, shapeUid) {
  const uid = typeof shapeUid === "string" ? shapeUid.trim() : "";
  if (!Array.isArray(elements)) return [];
  if (!uid) return elements;
  return elements.map((el) => {
    if (!el || typeof el !== "object") return el;
    const prev = el.customData && typeof el.customData === "object" && !Array.isArray(el.customData) ? el.customData : {};
    return {
      ...el,
      customData: {
        ...prev,
        plexusShape: { uid },
      },
    };
  });
}

// Strips `customData.plexusShape` from elements before saving them into a library so a re-saved shape carries no stale ref.
export function stripShapeStamp(elements) {
  if (!Array.isArray(elements)) return [];
  return elements.map((el) => {
    if (!el || typeof el !== "object" || !el.customData || !("plexusShape" in el.customData)) return el;
    const { plexusShape: _drop, ...rest } = el.customData;
    const copy = { ...el };
    if (Object.keys(rest).length) copy.customData = rest;
    else delete copy.customData;
    return copy;
  });
}

// Distinct stamped graph-library shape uids among live elements, in scene order.
// Deleted elements (`isDeleted: true`) are ignored, so deleting every element of a shape drops its ref on the next carrier sync.
export function stampedShapeUids(elements) {
  const out = [];
  const seen = new Set();
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted) continue;
    const uid = el?.customData?.plexusShape?.uid;
    if (typeof uid !== "string" || !UID_RE.test(uid) || seen.has(uid)) continue;
    seen.add(uid);
    out.push(uid);
  }
  return out;
}

// Maps a batched `:block/_refs` pull result array into Map<shapeUid, { count, drawings }>.
// Only drawing blocks (`{{[[excalidraw]]}}` / `{{excalidraw}}`) count; `count` is the number of distinct drawing pages.
export function mapShapeUsagePull(pulled) {
  const out = new Map();
  for (const entry of Array.isArray(pulled) ? pulled : []) {
    const shapeUid = entry?.[":block/uid"];
    if (typeof shapeUid !== "string" || !shapeUid) continue;
    const refs = Array.isArray(entry?.[":block/_refs"]) ? entry[":block/_refs"] : [];
    const seenDrawings = new Set();
    const distinctPages = new Set();
    const drawings = [];
    for (const ref of refs) {
      const drawingUid = ref?.[":block/uid"];
      const str = ref?.[":block/string"];
      if (typeof drawingUid !== "string" || !drawingUid || seenDrawings.has(drawingUid)) continue;
      if (!DRAWING_RE.test(String(str ?? ""))) continue;
      seenDrawings.add(drawingUid);
      const pageObj = ref?.[":block/page"] ?? null;
      const pageUid = typeof pageObj?.[":block/uid"] === "string" && pageObj[":block/uid"] ? pageObj[":block/uid"] : null;
      const pageTitle = typeof pageObj?.[":node/title"] === "string" ? pageObj[":node/title"] : "";
      distinctPages.add(pageUid || pageTitle || drawingUid);
      drawings.push({ drawingUid, pageUid, pageTitle });
    }
    drawings.sort((a, b) => a.pageTitle.localeCompare(b.pageTitle, undefined, { numeric: true, sensitivity: "base" }) || (a.drawingUid < b.drawingUid ? -1 : 1));
    out.set(shapeUid, { count: distinctPages.size, drawings });
  }
  return out;
}

export function shapeUsageLabel(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return "";
  return `Used in ${Math.round(n)}`;
}
