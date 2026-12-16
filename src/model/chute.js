// Drop chutes: a parked pill (rounded rectangle plus "→ <frame name>") that sends elements dropped on it into a frame.
// Pure: no DOM, no Roam. The rectangle carries customData.plexus.chute = { frame }, its text customData.plexus.chuteLabel.
import { followBound } from "./arrow-follow.js";
import { bump, isFrameLike, isLinear, newElement, replaceById, selectionUnits } from "./elements.js";
import { frameAt } from "./frames.js";
import { frameChoices, frameTitle, liveFrames } from "./frame-tools.js";
import { commonBounds, elementBounds, liveElements } from "./scene.js";

export const CHUTE_FONT = 16;
export const CHUTE_HEIGHT = 36;
export const CHUTE_PAD = 14;
export const COUNT_SPACE = 24; // room kept inside the pill, right of the text, for the sent count
const NAME_CAP = 40;
const BESIDE_GAP = 24;
const LINE_HEIGHT = 1.25;
const SPOT_PAD = 24;
const SPOT_GAP = 16;
const EPS = 1e-6;

export const chuteOf = (el) => {
  const chute = el?.type === "rectangle" ? el.customData?.plexus?.chute : null;
  return chute && typeof chute.frame === "string" ? chute : null;
};
export const isChuteLabel = (el) => el?.type === "text" && !!el.customData?.plexus?.chuteLabel;
export const isChutePart = (el) => !!chuteOf(el) || isChuteLabel(el);

export function chuteText(name) {
  const clean = String(name ?? "").replace(/\s+/g, " ").trim();
  return `→ ${clean.length > NAME_CAP ? `${clean.slice(0, NAME_CAP - 1)}…` : clean}`;
}

// The name the pill shows for a frame: its own title, else "Frame N" by reading order.
export function chuteFrameName(elements, frameId) {
  const choice = frameChoices(liveFrames(elements)).find((c) => c.id === frameId);
  return choice ? frameTitle(choice.frame) || choice.label : "";
}

export function chuteSize(text, measure, fontSize = CHUTE_FONT) {
  const scale = fontSize / CHUTE_FONT;
  const textWidth = Math.ceil(measure(text, fontSize));
  return {
    width: textWidth + Math.round((2 * CHUTE_PAD + COUNT_SPACE) * scale),
    height: Math.round(CHUTE_HEIGHT * scale),
    textWidth,
    textHeight: fontSize * LINE_HEIGHT,
  };
}

// Where a new chute goes: centred on the pointer when it is on the canvas and outside the frame, else beside the frame.
export function chuteSpot(frame, size, pointer = null) {
  if (pointer && Number.isFinite(pointer.x) && Number.isFinite(pointer.y)) {
    const inside = pointer.x >= frame.x && pointer.x <= frame.x + frame.width && pointer.y >= frame.y && pointer.y <= frame.y + frame.height;
    if (!inside) return { x: pointer.x - size.width / 2, y: pointer.y - size.height / 2 };
  }
  return { x: frame.x + frame.width + BESIDE_GAP, y: frame.y };
}

// [pill, text] for a new chute pointing at `frame`. A chute parked inside another frame joins that frame.
export function buildChute({ elements, frame, pointer = null, measure, newId }) {
  const text = chuteText(chuteFrameName(elements, frame.id));
  const size = chuteSize(text, measure);
  const { x, y } = chuteSpot(frame, size, pointer);
  const host = frameAt(liveFrames(elements).filter((f) => f.id !== frame.id), { x: x + size.width / 2, y: y + size.height / 2 });
  const shared = { groupIds: [newId()], frameId: host?.id ?? null };
  const pill = newElement("rectangle", {
    x, y, width: size.width, height: size.height, ...shared,
    backgroundColor: "#ffffff", strokeColor: "#868e96", customData: { plexus: { chute: { frame: frame.id } } },
  }, { newId });
  const label = newElement("text", {
    x: x + CHUTE_PAD, y: y + (size.height - size.textHeight) / 2, width: size.textWidth, height: size.textHeight, ...shared,
    text, fontSize: CHUTE_FONT, customData: { plexus: { chuteLabel: true } },
  }, { newId });
  return [pill, label];
}

const contains = (el, point) => {
  const [minX, minY, maxX, maxY] = elementBounds(el);
  return point.x >= minX && point.x <= maxX && point.y >= minY && point.y <= maxY;
};
const hidden = (el) => !!el.customData?.plexus?.hidden;

// The topmost chute pill under a scene point, leaving out `exclude` (what is being dragged).
export function chuteAt(elements, point, exclude = new Set()) {
  const live = liveElements(elements);
  for (let i = live.length - 1; i >= 0; i -= 1) {
    const el = live[i];
    if (chuteOf(el) && !exclude.has(el.id) && !hidden(el) && contains(el, point)) return el;
  }
  return null;
}

// The chute a click lands on: the topmost thing under the point is its pill or its text. Frames and lines are looked
// through (their boxes cover far more than they draw), as is anything hidden.
export function chuteClicked(elements, point) {
  const live = liveElements(elements);
  for (let i = live.length - 1; i >= 0; i -= 1) {
    const el = live[i];
    if (isFrameLike(el) || isLinear(el) || hidden(el) || el.opacity === 0 || !contains(el, point)) continue;
    if (chuteOf(el)) return el;
    return isChuteLabel(el) ? live.find((p) => chuteOf(p) && p.groupIds?.[0] === el.groupIds?.[0]) ?? null : null;
  }
  return null;
}

// Where a w by h block goes in a frame: the first free spot in reading order, else under what is there with the frame
// grown to hold it. `obstacles` are [minX, minY, maxX, maxY] boxes. Returns { x, y, width, height, grown } (frame size).
export function placeBlock(frame, obstacles, w, h, { pad = SPOT_PAD, gap = SPOT_GAP } = {}) {
  const left = frame.x + pad;
  const top = frame.y + pad;
  const right = frame.x + frame.width - pad;
  const bottom = frame.y + frame.height - pad;
  const rows = [...new Set([top, ...obstacles.map((b) => b[3] + gap)])].filter((y) => y >= top && y + h <= bottom + EPS).sort((a, b) => a - b);
  const byLeft = [...obstacles].sort((a, b) => a[0] - b[0]);
  for (const y of rows) {
    let x = left;
    for (const b of byLeft) {
      if (y >= b[3] + gap - EPS || y + h <= b[1] - gap + EPS) continue; // not in this row
      if (b[0] - gap + EPS >= x + w) break;
      x = Math.max(x, b[2] + gap);
    }
    if (x + w <= right + EPS) return { x, y, width: frame.width, height: frame.height, grown: false };
  }
  const y = Math.max(top, ...obstacles.map((b) => b[3] + gap));
  const width = Math.max(frame.width, w + 2 * pad);
  const height = Math.max(frame.height, y + h + pad - frame.y);
  return { x: left, y, width, height, grown: width !== frame.width || height !== frame.height };
}

const boundEnds = (arrow, byId) => [arrow.startBinding?.elementId, arrow.endBinding?.elementId].filter((id) => id && byId.has(id));
const ownerOnly = (el) => !(el.type === "text" && el.containerId);

// What dropping the elements `selected` on a chute for `frameId` does. Returns { reason } when nothing can go
// ("broken", "locked", "chute", "frame", "inside", "full", "nothing"), else { sent, next(current) }: `sent` holds one
// id per thing taken (a group or a shape with its label counts once), `next` is the new scene. `was` maps element id to
// the frame it was in before the drag: "already inside" is judged there, not on where the drop itself put it.
export function planSend(elements, { selected, frameId, was = new Map() }) {
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const frame = byId.get(frameId);
  if (!isFrameLike(frame)) return { reason: "broken" };
  const draggedFrames = new Set([...selected].filter((id) => isFrameLike(byId.get(id))));
  const refused = new Set();
  const units = selectionUnits(live, [...selected]).filter((unit) => {
    const owners = unit.elements.filter(ownerOnly);
    const why = unit.elements.some(isChutePart) ? "chute"
      : unit.elements.some(isFrameLike) ? "frame"
      : owners.every((el) => draggedFrames.has(el.frameId)) ? "nothing" // it travels with its frame
      : unit.elements.some((el) => el.locked) ? "locked"
      : owners.every((el) => (was.has(el.id) ? was.get(el.id) : el.frameId) === frameId) ? "inside"
      : null;
    if (why) refused.add(why);
    return !why;
  });
  const accepted = new Set(units.flatMap((u) => u.ids));
  // An arrow tied to something that stays behind stays too; it is re-aimed below.
  const staying = (u) => u.elements.filter(ownerOnly).every((el) => isLinear(el) && !el.groupIds?.length && boundEnds(el, byId).some((id) => !accepted.has(id)));
  const taken = units.filter((u) => !staying(u));
  for (const u of units) if (!taken.includes(u)) for (const id of u.ids) accepted.delete(id);
  if (!taken.length) return { reason: ["inside", "frame", "locked", "chute"].find((r) => refused.has(r)) ?? "nothing" };

  // Arrows whose every bound end goes travel with them, as does the label of anything that moves.
  const moved = new Set(accepted);
  for (const el of live) {
    if (!isLinear(el) || moved.has(el.id) || el.locked || isChutePart(el) || draggedFrames.has(el.frameId)) continue;
    const ends = boundEnds(el, byId);
    if (ends.length && ends.every((id) => accepted.has(id))) moved.add(el.id);
  }
  for (const el of live) if (el.type === "text" && el.containerId && moved.has(el.containerId)) moved.add(el.id);

  const box = commonBounds(live.filter((el) => moved.has(el.id)));
  const [fx1, fy1, fx2, fy2] = elementBounds(frame);
  const obstacles = live.filter((el) => !moved.has(el.id) && !isFrameLike(el) && ownerOnly(el)).map((el) => ({ el, b: elementBounds(el) }))
    .filter(({ el, b }) => el.frameId === frameId || (b[0] >= fx1 && b[1] >= fy1 && b[2] <= fx2 && b[3] <= fy2))
    .map(({ b }) => b);
  const spot = placeBlock(frame, obstacles, box[2] - box[0], box[3] - box[1]);
  if (spot.grown && frame.locked) return { reason: "full" };
  const dx = spot.x - box[0];
  const dy = spot.y - box[1];

  const next = (current) => {
    const changed = new Map();
    for (const el of current) {
      if (moved.has(el.id) && !el.isDeleted) changed.set(el.id, bump(el, { x: el.x + dx, y: el.y + dy, frameId }));
      else if (el.id === frameId && spot.grown) changed.set(el.id, bump(el, { width: spot.width, height: spot.height }));
    }
    const aimed = followBound(current, replaceById(current, changed));
    // An arrow that now leaves its own frame would be clipped by it: it is released from the frame.
    const crossing = new Set(aimed.filter((el) => !el.isDeleted && isLinear(el) && !moved.has(el.id) && !el.locked && el.frameId && el.frameId !== frameId
      && [el.startBinding?.elementId, el.endBinding?.elementId].some((id) => moved.has(id))).map((el) => el.id));
    if (!crossing.size) return aimed;
    return aimed.map((el) => (crossing.has(el.id) || (el.type === "text" && crossing.has(el.containerId)) ? bump(el, { frameId: null }) : el));
  };
  return { sent: taken.map((u) => u.ids[0]), next };
}

const choicesOf = (elements) => new Map(frameChoices(liveFrames(elements)).map((c) => [c.id, frameTitle(c.frame) || c.label]));

export const labelOf = (elements, pill) => liveElements(elements).find((el) => isChuteLabel(el) && el.groupIds?.[0] === pill.groupIds?.[0]) ?? null;

// The centre of the room a pill keeps for its count, in scene coordinates, and the pill's scale.
export function countSpot(pill, label) {
  const scale = (label?.fontSize || CHUTE_FONT) / CHUTE_FONT;
  return { x: pill.x + pill.width - (CHUTE_PAD + COUNT_SPACE / 2) * scale, y: pill.y + pill.height / 2, scale };
}

const GONE = " (deleted)";
const withChute = (pill, chute) => ({ ...pill.customData, plexus: { ...pill.customData.plexus, chute } });

// A pill whose frame is gone: dashed, red text, the last name kept. `was` holds the two looks it changes, so bringing
// the frame back (undo) restores them.
function breakChute(changed, pill, label, measure) {
  if (chuteOf(pill).broken) return;
  const was = { strokeStyle: pill.strokeStyle, color: label.strokeColor };
  const text = `${label.originalText ?? label.text}${GONE}`;
  const size = chuteSize(text, measure, label.fontSize || CHUTE_FONT);
  changed.set(pill.id, bump(pill, { width: size.width, strokeStyle: "dashed", customData: withChute(pill, { ...chuteOf(pill), broken: was }) }));
  changed.set(label.id, bump(label, { text, originalText: text, width: size.textWidth, height: size.textHeight, strokeColor: "#c92a2a" }));
}

// Map(id -> bumped element) bringing every pill up to date with its frame: its name, or the broken look when the frame
// is gone. Empty when all are current.
export function syncChutes(elements, measure) {
  const changed = new Map();
  const pills = liveElements(elements).filter(chuteOf);
  if (!pills.length) return changed;
  const names = choicesOf(elements);
  for (const pill of pills) {
    const label = labelOf(elements, pill);
    const name = names.get(chuteOf(pill).frame);
    if (!label) continue;
    if (!name) { breakChute(changed, pill, label, measure); continue; }
    const text = chuteText(name);
    const { broken, ...chute } = chuteOf(pill);
    if (!broken && (label.originalText ?? label.text) === text) continue;
    const size = chuteSize(text, measure, label.fontSize || CHUTE_FONT);
    changed.set(pill.id, bump(pill, { width: size.width, ...(broken ? { strokeStyle: broken.strokeStyle, customData: withChute(pill, chute) } : {}) }));
    changed.set(label.id, bump(label, { text, originalText: text, width: size.textWidth, height: size.textHeight, ...(broken ? { strokeColor: broken.color } : {}) }));
  }
  return changed;
}
