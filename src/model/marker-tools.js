// Marker frames: a dashed, sharp-cornered box that labels a region without owning it. Pure logic, no DOM, no editor.
//
// What a marker is. A marker is a plain rectangle (not an Excalidraw frame) tagged customData.plexus.marker = true, plus
// a text element for its title tagged customData.plexus.markerTitle = <the marker's id>. That is the whole point: an
// Excalidraw frame adopts what is dropped on it, drags it along and clips it, and a marker must never do any of that.
// Markers made by 0.37/0.38 carry customData.plexusMarker = true and a grouped title; they are read the same way.
// What a marker still does like a frame: its contents are the live elements whose centre lies inside it (markerMembers),
// it has a name (the title), and asFrameLike() gives code that only knows frames a frame-shaped copy.
// Exports leave markers and titles out (withoutMarkerIds); their contents stay.
import { bump, newElement } from "./elements.js";
import { commonBounds, elementBounds, liveElements } from "./scene.js";

export const MARKER_LOOK = Object.freeze({ color: "#868e96", width: 2, fontSize: 16, lineHeight: 1.25, gap: 6 });
export const SCREEN_RATIOS = Object.freeze({ "16:9": 16 / 9, "4:3": 4 / 3 });

const plexusOf = (el) => (el?.customData && typeof el.customData === "object" && el.customData.plexus && typeof el.customData.plexus === "object" ? el.customData.plexus : {});
const finite = (n) => typeof n === "number" && Number.isFinite(n);

export function isMarker(el) {
  if (!el || el.isDeleted || el.type !== "rectangle") return false;
  return plexusOf(el).marker === true || el.customData?.plexusMarker === true;
}

export const isMarkerTitle = (el) => !!el && !el.isDeleted && el.type === "text" && typeof plexusOf(el).markerTitle === "string";

export const markersOf = (elements) => (Array.isArray(elements) ? elements : []).filter(isMarker);

// The title text of a marker: tagged with the marker's id, or (0.37/0.38) the text that shares the marker's group.
export function titleOf(elements, marker) {
  if (!marker) return null;
  const live = liveElements(elements);
  const tagged = live.find((el) => el.type === "text" && plexusOf(el).markerTitle === marker.id);
  if (tagged) return tagged;
  const group = marker.groupIds?.[0];
  if (!group || marker.customData?.plexusMarker !== true) return null;
  return live.find((el) => el.type === "text" && !el.containerId && el.groupIds?.includes(group) && el.id !== marker.id) ?? null;
}

// First line of a title text as written (the raw text, so [[Page]] stays a page reference).
export const titleText = (title) => String(title?.originalText ?? title?.text ?? "").split("\n")[0].trim();

// Ids of the titles that belong to markers in `elements` (tagged ones and 0.37/0.38 grouped ones).
function titleIds(elements) {
  const out = new Set();
  const tagged = new Set();
  const live = liveElements(elements);
  for (const el of live) {
    if (!isMarkerTitle(el)) continue;
    out.add(el.id);
    tagged.add(plexusOf(el).markerTitle);
  }
  for (const m of live) {
    if (!isMarker(m) || m.customData?.plexusMarker !== true || tagged.has(m.id)) continue;
    const t = titleOf(live, m);
    if (t) out.add(t.id);
  }
  return out;
}

// The ids an export should draw: `ids` without markers and their titles. Contents stay. Input is not changed.
export function withoutMarkerIds(elements, ids) {
  const list = Array.isArray(ids) ? ids : [];
  const hide = new Set();
  for (const el of liveElements(elements)) if (isMarker(el)) hide.add(el.id);
  if (!hide.size) return [...list];
  for (const id of titleIds(elements)) hide.add(id);
  return list.filter((id) => !hide.has(id));
}

// Live elements that sit inside a marker: centre inside the box. Other markers, titles and the marker itself are left
// out; text bound to a member goes with it. Linear in the number of elements.
export function markerMembers(elements, marker, titles = null) {
  if (!marker || ![marker.x, marker.y, marker.width, marker.height].every(finite)) return [];
  const live = liveElements(elements);
  if (!titles) titles = titleIds(live);
  const x1 = marker.x;
  const y1 = marker.y;
  const x2 = marker.x + marker.width;
  const y2 = marker.y + marker.height;
  const members = new Set();
  const out = [];
  for (const el of live) {
    if (el.id === marker.id || isMarker(el) || titles.has(el.id) || el.containerId) continue;
    const b = elementBounds(el);
    if (!b.every(finite)) continue;
    const cx = (b[0] + b[2]) / 2;
    const cy = (b[1] + b[3]) / 2;
    if (cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2) { members.add(el.id); out.push(el); }
  }
  for (const el of live) if (el.containerId && members.has(el.containerId) && !titles.has(el.id)) out.push(el);
  return out;
}

// A frame-shaped copy of a marker, for code that only reads frames (name from the title, same id and box).
export const asFrameLike = (marker, title) => ({ ...marker, type: "frame", name: titleText(title) });

// Markers in page order: customData.plexus.order when set, then top to bottom, left to right.
export function orderedMarkers(elements) {
  return markersOf(liveElements(elements)).sort((a, b) => {
    const oa = finite(plexusOf(a).order) ? plexusOf(a).order : null;
    const ob = finite(plexusOf(b).order) ? plexusOf(b).order : null;
    if (oa !== null && ob !== null && oa !== ob) return oa - ob;
    if (oa !== null && ob === null) return -1;
    if (oa === null && ob !== null) return 1;
    return (a.y || 0) - (b.y || 0) || (a.x || 0) - (b.x || 0);
  });
}

// Print items for "Markers only": one page per marker that holds something. The export carries the contents only
// (markers never export), so the page is the size of what is inside.
export function markerPrintItems(elements) {
  const live = liveElements(elements);
  const titles = titleIds(live);
  const items = [];
  let n = 0;
  for (const m of orderedMarkers(live)) {
    n += 1;
    const members = markerMembers(live, m, titles);
    const b = commonBounds(members);
    if (!b) continue;
    const w = b[2] - b[0];
    const h = b[3] - b[1];
    if (!(w > 0 && h > 0)) continue;
    items.push({ key: m.id, name: titleText(titleOf(live, m)) || `Marker ${n}`, w, h, ids: members.map((el) => el.id), pad: 0, frameId: m.id });
  }
  return items;
}

// ---- making and converting ----

// Marks the pair markerFrame() returns: [rect, text] to the 0.39 shape.
export function tagMarker([rect, text]) {
  const base = rect.customData && typeof rect.customData === "object" ? rect.customData : {};
  return [
    { ...rect, customData: { ...base, plexus: { ...plexusOf(rect), marker: true } } },
    { ...text, customData: { plexus: { markerTitle: rect.id } } },
  ];
}

function newTitle(marker, text, { newId, measure }) {
  const width = Number(measure?.(text, MARKER_LOOK.fontSize));
  const height = MARKER_LOOK.fontSize * MARKER_LOOK.lineHeight;
  if (!finite(width)) return null;
  return newElement("text", {
    x: marker.x, y: marker.y - height - MARKER_LOOK.gap, width, height, text, originalText: text, fontSize: MARKER_LOOK.fontSize,
    strokeColor: MARKER_LOOK.color, textAlign: "left", verticalAlign: "top", groupIds: marker.groupIds ?? [], lineHeight: MARKER_LOOK.lineHeight,
    customData: { plexus: { markerTitle: marker.id } },
  }, { newId });
}

// Frames to markers. Same id, box and order, so a region block that names the frame keeps working. What was inside
// stops belonging to a frame (frameId cleared); position and style of the contents stay. Returns { patches, added }
// or null when nothing can change. Locked and deleted frames are skipped.
export function framesToMarkers(elements, frames, { newId, measure } = {}) {
  const live = liveElements(elements);
  const patches = new Map();
  const added = [];
  for (const frame of Array.isArray(frames) ? frames : []) {
    if (!frame || frame.isDeleted || frame.locked || frame.type !== "frame") continue;
    if (![frame.x, frame.y, frame.width, frame.height].every(finite)) continue;
    const name = String(frame.name ?? "").trim() || "Marker";
    const group = String(newId());
    const { name: _name, ...rest } = frame;
    const base = frame.customData && typeof frame.customData === "object" ? frame.customData : {};
    const rect = bump(rest, {
      type: "rectangle", strokeColor: MARKER_LOOK.color, strokeWidth: MARKER_LOOK.width, strokeStyle: "dashed", backgroundColor: "transparent",
      roughness: 0, roundness: null, groupIds: [group], customData: { ...base, plexus: { ...plexusOf(frame), marker: true } },
    });
    const title = newTitle(rect, name, { newId, measure });
    if (!title) continue;
    patches.set(frame.id, rect);
    added.push(title);
    for (const el of live) if (el.frameId === frame.id) patches.set(el.id, bump(el, { frameId: null }));
  }
  return patches.size ? { patches, added } : null;
}

// Markers to frames. Same id, box and order. The title becomes the frame's name and is removed. Elements wholly inside
// the box that belong to no frame become its children (a group moves in or stays out as a whole); nothing else about
// them changes. Returns { patches } or null.
export function markersToFrames(elements, markers) {
  const live = liveElements(elements);
  const patches = new Map();
  const taken = new Set();
  for (const marker of Array.isArray(markers) ? markers : []) {
    if (!isMarker(marker) || marker.locked) continue;
    if (![marker.x, marker.y, marker.width, marker.height].every(finite)) continue;
    const title = titleOf(live, marker);
    const name = titleText(title);
    const { plexus: _p, plexusMarker: _l, ...restData } = marker.customData ?? {};
    const keep = { ...plexusOf(marker) };
    delete keep.marker;
    const wasHidden = !!keep.hiddenFor;
    const shownOpacity = keep.shownOpacity;
    delete keep.hiddenFor;
    delete keep.shownOpacity;
    const customData = { ...restData, ...(Object.keys(keep).length ? { plexus: keep } : {}) };
    patches.set(marker.id, bump(marker, {
      type: "frame", name: name || null, strokeColor: "#bbb", strokeWidth: 2, strokeStyle: "solid", backgroundColor: "transparent",
      roughness: 0, roundness: null, groupIds: [], customData,
      opacity: wasHidden ? (finite(shownOpacity) && shownOpacity > 0 ? shownOpacity : 100) : (marker.opacity ?? 100),
    }));
    if (title) patches.set(title.id, bump(title, { isDeleted: true }));
    for (const el of wholeInside(live, marker, taken)) patches.set(el.id, bump(el, { frameId: marker.id }));
  }
  return patches.size ? { patches } : null;
}

// Elements wholly inside the box with no frame yet, keeping groups whole. Bound text follows its container.
function wholeInside(live, box, taken) {
  const x1 = box.x;
  const y1 = box.y;
  const x2 = box.x + box.width;
  const y2 = box.y + box.height;
  const titles = titleIds(live);
  const inside = new Map();
  for (const el of live) {
    if (el.id === box.id || el.frameId || el.containerId || isMarker(el) || titles.has(el.id) || el.type === "frame" || el.type === "magicframe" || taken.has(el.id)) continue;
    const b = elementBounds(el);
    if (b.every(finite) && b[0] >= x1 && b[1] >= y1 && b[2] <= x2 && b[3] <= y2) inside.set(el.id, el);
  }
  const groups = new Map();
  for (const el of live) {
    if (el.id === box.id || el.containerId) continue;
    const g = el.groupIds?.[el.groupIds.length - 1];
    if (!g) continue;
    if (!groups.has(g)) groups.set(g, { all: 0, in: 0 });
    groups.get(g).all += 1;
    if (inside.has(el.id)) groups.get(g).in += 1;
  }
  const out = [];
  for (const el of inside.values()) {
    const g = el.groupIds?.[el.groupIds.length - 1];
    if (g && groups.get(g).in !== groups.get(g).all) continue;
    out.push(el);
    taken.add(el.id);
  }
  for (const el of live) if (el.containerId && taken.has(el.containerId) && !el.frameId) out.push(el);
  return out;
}

// ---- hiding ----

// Hiding writes opacity 0 and remembers the old value (customData.plexus.shownOpacity) and why (hiddenFor). Excalidraw
// has no per-element "hidden" and draws every frame or none, so a marker-only switch has to live in the elements.
const hiddenFor = (el) => plexusOf(el).hiddenFor ?? null;

// Are there markers (or, for scope "titles", titles) that are drawn right now?
export function anyShown(elements, scope) {
  const titles = scope === "titles" ? titleIds(elements) : null;
  for (const el of liveElements(elements)) {
    const mine = scope === "titles" ? titles.has(el.id) : isMarker(el);
    if (mine && !hiddenFor(el) && (el.opacity ?? 100) > 0) return true;
  }
  return false;
}

// Patches (Map id to element) that hide scope "markers" (boxes and their titles) or "titles", or show what that scope hid.
export function visibilityPatches(elements, scope, hide) {
  const live = liveElements(elements);
  const titles = titleIds(live);
  const out = new Map();
  for (const el of live) {
    const isBox = isMarker(el);
    const isTitle = titles.has(el.id);
    if (!isBox && !isTitle) continue;
    if (scope === "titles" && !isTitle) continue;
    const data = plexusOf(el);
    if (hide) {
      if (data.hiddenFor || (el.opacity ?? 100) <= 0) continue;
      out.set(el.id, bump(el, { opacity: 0, customData: { ...el.customData, plexus: { ...data, shownOpacity: el.opacity ?? 100, hiddenFor: scope } } }));
    } else {
      if (data.hiddenFor !== scope) continue;
      const { shownOpacity, hiddenFor: _h, ...rest } = data;
      out.set(el.id, bump(el, { opacity: finite(shownOpacity) && shownOpacity > 0 ? shownOpacity : 100, customData: { ...el.customData, plexus: rest } }));
    }
  }
  return out;
}

// ---- fitting to a screen ratio ----

// New box with width / height = ratio around the same centre. "grow" keeps everything that was inside (the box gets
// larger on one side pair); "shrink" never goes beyond the old box. Null when the numbers are not usable.
export function fitToRatio(box, ratio, mode = "grow") {
  if (!box || ![box.x, box.y, box.width, box.height].every(finite) || !(box.width > 0) || !(box.height > 0)) return null;
  if (!finite(ratio) || !(ratio > 0)) return null;
  const wider = box.width / box.height > ratio;
  let width = box.width;
  let height = box.height;
  if (mode === "shrink" ? wider : !wider) width = box.height * ratio;
  else height = box.width / ratio;
  if (!(width > 0 && height > 0 && finite(width) && finite(height))) return null;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
}

// Patches that resize frames and markers (not rotated) to the ratio, and move a marker's title to its new corner.
export function fitPatchesToRatio(elements, targets, ratio, mode) {
  const live = liveElements(elements);
  const patches = new Map();
  for (const el of Array.isArray(targets) ? targets : []) {
    if (!el || el.isDeleted || el.locked) continue;
    if (!(el.type === "frame" || el.type === "magicframe" || isMarker(el))) continue;
    const next = fitToRatio(el, ratio, mode);
    if (!next) continue;
    if (Math.abs(next.width - el.width) < 0.01 && Math.abs(next.height - el.height) < 0.01) continue;
    patches.set(el.id, bump(el, next));
    if (isMarker(el)) {
      const title = titleOf(live, el);
      if (title) patches.set(title.id, bump(title, { x: title.x + (next.x - el.x), y: title.y + (next.y - el.y) }));
    }
  }
  return patches;
}
