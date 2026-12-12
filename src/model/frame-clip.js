// Clipped frame refs (k=cframe). The crop is exactly the frame's box; what the picture may show is the frame and
// the elements inside it. Pure: no scene writes, nothing here reads the graph.
import { elementBounds, liveElements } from "./scene.js";
import { coverBoxes } from "./slides.js";
import { isMarker, markerMembers } from "./marker-tools.js";

export const isFrameElement = (el) => !!el && (el.type === "frame" || el.type === "magicframe");

const touches = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

// Ids of the frame, everything inside it (a frame nested inside it counts, with its own contents) and the text bound
// to any of those. A marker holds what lies inside it (markerMembers). Empty set when the frame is missing, deleted or
// not a frame or marker.
export function frameMemberIds(elements, frameId) {
  const live = liveElements(elements);
  const frame = live.find((el) => el.id === frameId);
  if (isMarker(frame)) return new Set([frame.id, ...markerMembers(live, frame).map((el) => el.id)]);
  if (!isFrameElement(frame)) return new Set();
  const members = new Set([frame.id]);
  const parents = new Map();
  for (const el of live) {
    if (!el.frameId) continue;
    (parents.get(el.frameId) ?? parents.set(el.frameId, []).get(el.frameId)).push(el);
  }
  const queue = [frame.id];
  while (queue.length) {
    for (const child of parents.get(queue.pop()) ?? []) {
      if (members.has(child.id)) continue;
      members.add(child.id);
      if (isFrameElement(child)) queue.push(child.id);
    }
  }
  for (const el of live) if (el.containerId && members.has(el.containerId)) members.add(el.id);
  return members;
}

// Boxes (fractions of bbox, the shape paintCovers wants) that hide every element a clipped frame must not show:
// live elements outside the frame that reach into bbox. An outsider that a member covers (the member sits above it in
// z-order and the two overlap) is left alone, so the member is never painted over; that shows a sliver of the outsider
// rather than erasing part of the frame's own content.
export function clipCovers(elements, frameId, bbox) {
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return [];
  const members = frameMemberIds(elements, frameId);
  if (!members.size) return [];
  const live = liveElements(elements);
  const memberBoxes = [];
  const outsiders = [];
  live.forEach((el, index) => {
    const box = elementBounds(el);
    if (!box.every(Number.isFinite)) return;
    if (members.has(el.id)) memberBoxes.push({ index, box });
    else if (touches(box, bbox)) outsiders.push({ index, box, id: el.id });
  });
  const ids = outsiders.filter((o) => !memberBoxes.some((m) => m.index > o.index && touches(m.box, o.box))).map((o) => o.id);
  return ids.length ? coverBoxes(live, ids, bbox, { pad: false }) : [];
}

// Cover boxes for outsiders, grown by their stroke (a dashed border is half outside its box) but never into the frame's
// own box, which they do not overlap.
function bandCoverBoxes(live, ids, bbox, fb) {
  const bw = bbox[2] - bbox[0];
  const bh = bbox[3] - bbox[1];
  const out = [];
  for (const id of ids) {
    const el = live.find((e) => e.id === id);
    const [cover] = coverBoxes(live, [id], bbox, { pad: true });
    if (!cover) continue;
    if (Array.isArray(cover.poly)) { out.push(cover); continue; }
    const box = elementBounds(el);
    let { x, y } = cover;
    let x2 = x + cover.w;
    let y2 = y + cover.h;
    if (box[3] <= fb[1]) y2 = Math.min(y2, (fb[1] - bbox[1]) / bh);
    if (box[1] >= fb[3]) y = Math.max(y, (fb[3] - bbox[1]) / bh);
    if (box[2] <= fb[0]) x2 = Math.min(x2, (fb[0] - bbox[0]) / bw);
    if (box[0] >= fb[2]) x = Math.max(x, (fb[2] - bbox[0]) / bw);
    if (x2 > x && y2 > y) out.push({ x, y, w: x2 - x, h: y2 - y });
  }
  return out;
}

// k=frame (not cframe): the picture shows the frame, its contents and anything that overlaps the frame's own box.
// Elements wholly outside that box (the ones that only reach into the pad or the label band above) are hidden.
// Returns { covers, label } where label is { text, dx, dy } (frame's left and top, in scene units from bbox's corner)
// when the frame has a name, so the caller can draw it again over the covers.
export function frameBandCovers(elements, frameId, bbox) {
  const none = { covers: [], label: null };
  if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return none;
  const live = liveElements(elements);
  const frame = live.find((el) => el.id === frameId);
  if (!isFrameElement(frame)) return none;
  const members = frameMemberIds(elements, frameId);
  const fb = elementBounds(frame);
  const ids = [];
  for (const el of live) {
    if (members.has(el.id)) continue;
    const box = elementBounds(el);
    if (!box.every(Number.isFinite) || !touches(box, bbox) || touches(box, fb)) continue;
    ids.push(el.id);
  }
  if (!ids.length) return none;
  const name = typeof frame.name === "string" ? frame.name.trim() : "";
  return {
    covers: bandCoverBoxes(live, ids, bbox, fb),
    label: name ? { text: name, dx: fb[0] - bbox[0], dy: fb[1] - bbox[1], maxW: fb[2] - fb[0] } : null,
  };
}
