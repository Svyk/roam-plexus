import { elementBounds, liveElements, regionSceneBBox } from "./scene.js";
import { asFrameLike, isMarker, isMarkerTitle, markerMembers, titleOf } from "./marker-tools.js";

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const orderOf = (el) => {
  const o = el?.customData?.plexus?.order;
  return typeof o === "number" && Number.isFinite(o) ? o : null;
};

// Slides: every frame, and every marker as a frame-shaped copy (asFrameLike: same id and box, name from its title).
// A copy is for reading only; code that writes a slide back patches the scene element by id (see slide-steps.js).
export function orderFrames(elements) {
  const live = liveElements(elements);
  const frames = [];
  const markers = [];
  const titles = new Map();
  for (const el of live) {
    if (el.type === "frame" || el.type === "magicframe") frames.push(el);
    else if (isMarker(el)) markers.push(el);
    else if (isMarkerTitle(el)) titles.set(el.customData.plexus.markerTitle, el);
  }
  for (const m of markers) frames.push(asFrameLike(m, titles.get(m.id) ?? titleOf(live, m)));
  return frames.sort((a, b) => {
    const oa = orderOf(a), ob = orderOf(b);
    if (oa !== null && ob !== null) {
      if (oa !== ob) return oa - ob;
    } else if (oa !== null) return -1;
    else if (ob !== null) return 1;
    const n = collator.compare(String(a.name ?? ""), String(b.name ?? ""));
    if (n) return n;
    return (Number(a.y) || 0) - (Number(b.y) || 0) || (Number(a.x) || 0) - (Number(b.x) || 0);
  });
}

// A frame left out of the slide show (the sorter's eye toggle).
export function skipOf(el) {
  return el?.customData?.plexus?.skip === true;
}

// Seconds this slide stays up when a timer runs; null means the deck default.
export function secondsOf(el) {
  const n = el?.customData?.plexus?.seconds;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}

// Seconds before ordinary presenting moves on by itself after this slide's last step; null means it waits for the presenter.
export function advanceOf(el) {
  const n = el?.customData?.plexus?.advance;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null;
}

// The frames that are actually presented: orderFrames without the skipped ones.
export function presentFrames(elements) {
  return orderFrames(elements).filter((f) => !skipOf(f));
}

export function stepOf(el) {
  const n = el?.customData?.plexus?.step;
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export const STEP_EFFECTS = Object.freeze(["appear", "fade", "slide-left", "slide-right", "slide-up", "slide-down", "zoom"]);
export const MOTION_EFFECT = "move-path";
export const STEP_DURATIONS = Object.freeze({ fast: 120, normal: 240, slow: 480 });
const MAX_FX_MS = 2000;

// The build effect of a stepped element: { effect, ms }, or null when none was chosen (the presenter then fades quickly).
export function fxOf(el) {
  const p = el?.customData?.plexus;
  if (!STEP_EFFECTS.includes(p?.stepFx)) return null;
  const ms = Number(p.stepMs);
  return { effect: p.stepFx, ms: Number.isFinite(ms) && ms >= 0 && ms <= MAX_FX_MS ? ms : STEP_DURATIONS.normal };
}

// Exit steps: the build at which a shape leaves (hidden from that build on), beside its entrance step.
export const EXIT_EFFECTS = Object.freeze(["disappear", "fade-out", "slide-out-left", "slide-out-right", "slide-out-up", "slide-out-down"]);

export function exitStepOf(el) {
  const n = el?.customData?.plexus?.exitStep;
  return Number.isInteger(n) && n >= 1 ? n : null;
}

// The exit effect of a shape: { effect, ms }, or null when none was chosen (the shape then just disappears).
export function exitFxOf(el) {
  const p = el?.customData?.plexus;
  if (!EXIT_EFFECTS.includes(p?.exitFx)) return null;
  const ms = Number(p.exitMs);
  return { effect: p.exitFx, ms: Number.isFinite(ms) && ms >= 0 && ms <= MAX_FX_MS ? ms : STEP_DURATIONS.normal };
}

// Motion path steps: a shape moves along a line/arrow's points at motionStep and stays at the end.
export function motionStepOf(el) {
  const n = el?.customData?.plexus?.motionStep;
  return Number.isInteger(n) && n >= 1 ? n : null;
}

export function motionOf(el) {
  const step = motionStepOf(el);
  const p = el?.customData?.plexus;
  if (step === null || typeof p?.motionPathId !== "string" || !p.motionPathId) return null;
  const ms = Number(p.motionMs);
  return {
    step,
    pathId: p.motionPathId,
    ms: Number.isFinite(ms) && ms >= 0 && ms <= MAX_FX_MS ? ms : STEP_DURATIONS.normal,
    hidePath: p.motionHidePath !== false,
  };
}

export function isHiddenMotionPath(el) {
  return el?.customData?.plexus?.motionPathHidden === true;
}

export function occludeOf(el) {
  const v = el?.customData?.plexus?.occlude;
  return typeof v === "string" && v.length > 0 ? v : null;
}

const idMap = (elements) => new Map(liveElements(elements).map((el) => [el.id, el]));

function effectiveStep(el, byId) {
  const own = stepOf(el);
  if (own !== null) return own;
  const parent = el?.containerId ? byId.get(el.containerId) : null;
  return parent ? stepOf(parent) : null;
}

function effectiveExit(el, byId) {
  const own = exitStepOf(el);
  if (own !== null) return own;
  const parent = el?.containerId ? byId.get(el.containerId) : null;
  return parent ? exitStepOf(parent) : null;
}

function effectiveMotion(el, byId) {
  const own = motionOf(el);
  if (own) return own;
  const parent = el?.containerId ? byId.get(el.containerId) : null;
  return parent ? motionOf(parent) : null;
}

// Whether a shape is drawn in the static slide image at a build: not a hidden motion path, its entrance step has come,
// its exit step has not, and it has not yet started moving along a motion path (moved shapes are drawn by the presenter).
export function visibleAt(el, byId, build) {
  if (isHiddenMotionPath(el)) return false;
  const s = effectiveStep(el, byId);
  if (s !== null && s > build) return false;
  const x = effectiveExit(el, byId);
  if (x !== null && build >= x) return false;
  const m = effectiveMotion(el, byId);
  if (m && build >= m.step) return false;
  return true;
}

// What a slide holds: a frame's children, or the elements inside a marker (markerMembers).
export function frameMembers(elements, frameId) {
  if (!frameId) return [];
  const live = liveElements(elements);
  const marker = live.find((el) => el.id === frameId && isMarker(el));
  if (marker) return markerMembers(live, marker);
  return live.filter((el) => el.frameId === frameId && el.id !== frameId);
}

export function maxBuild(elements, frame) {
  const byId = idMap(elements);
  let max = 0;
  for (const el of frameMembers(elements, frame?.id)) {
    const s = effectiveStep(el, byId);
    if (s !== null && s > max) max = s;
    const x = effectiveExit(el, byId);
    if (x !== null && x > max) max = x;
    const m = effectiveMotion(el, byId);
    if (m && m.step > max) max = m.step;
  }
  return max;
}

export function nextStep(elements, frameId) {
  let max = 0;
  for (const el of frameMembers(elements, frameId)) {
    const s = stepOf(el);
    if (s !== null && s > max) max = s;
    const x = exitStepOf(el);
    if (x !== null && x > max) max = x;
    const m = motionStepOf(el);
    if (m !== null && m > max) max = m;
  }
  return max + 1;
}

export function idsForBuild(elements, frame, build) {
  if (!frame?.id) return [];
  const live = liveElements(elements);
  const byId = idMap(elements);
  const b = Number.isInteger(build) && build >= 0 ? build : 0;
  const members = frameMembers(elements, frame.id);
  const anyHidden = members.some((el) => !visibleAt(el, byId, b));
  const ids = [];
  if (!anyHidden && live.some((el) => el.id === frame.id)) ids.push(frame.id);
  for (const el of members) if (visibleAt(el, byId, b)) ids.push(el.id);
  return ids;
}

export function hiddenIds(elements, frame, build) {
  const byId = idMap(elements);
  const b = Number.isInteger(build) && build >= 0 ? build : 0;
  return frameMembers(elements, frame?.id).filter((el) => !visibleAt(el, byId, b)).map((el) => el.id);
}

export function buildTier(build, stepped, kind = "svg") {
  if (!stepped) return kind;
  const b = Number.isInteger(build) && build >= 0 ? build : 0;
  return `${kind}-b${b}`;
}

export function occluderIds(elements, regionUid) {
  if (!regionUid) return [];
  return liveElements(elements).filter((el) => occludeOf(el) === regionUid).map((el) => el.id);
}

export function idsWithoutOccluders(ids, elements, regionUid) {
  const drop = new Set(occluderIds(elements, regionUid));
  for (const el of liveElements(elements)) if (el.containerId && drop.has(el.containerId)) drop.add(el.id);
  return (ids || []).filter((id) => !drop.has(id));
}

export function coverBoxes(elements, ids, bbox, { pad = true } = {}) {
  if (!bbox) return [];
  const [bx, by, bx2, by2] = bbox;
  const bw = bx2 - bx;
  const bh = by2 - by;
  if (!(bw > 0) || !(bh > 0)) return [];
  const set = new Set(ids || []);
  const out = [];
  for (const el of liveElements(elements)) {
    if (!set.has(el.id)) continue;
    const strokeW = Number.isFinite(el.strokeWidth) ? el.strokeWidth : 1;
    if ((el.type === "line" || el.type === "arrow" || el.type === "freedraw") && Array.isArray(el.points) && el.points.length > 1) {
      const a = Number.isFinite(el.angle) ? el.angle : 0;
      const cx = el.x + (Number(el.width) || 0) / 2;
      const cy = el.y + (Number(el.height) || 0) / 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const poly = el.points.map((p) => {
        const dx = el.x + p[0] - cx;
        const dy = el.y + p[1] - cy;
        return [(cx + dx * cos - dy * sin - bx) / bw, (cy + dx * sin + dy * cos - by) / bh];
      });
      if (poly.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
        out.push({ poly, width: (strokeW + 6) / bw });
        continue;
      }
    }
    const [x1, y1, x2, y2] = elementBounds(el);
    const padX = pad ? (strokeW + 2) / bw : 0;
    const padY = pad ? (strokeW + 2) / bh : 0;
    const left = (x1 - bx) / bw - padX;
    const top = (y1 - by) / bh - padY;
    const right = (x2 - bx) / bw + padX;
    const bottom = (y2 - by) / bh + padY;
    const x = Math.max(0, left);
    const y = Math.max(0, top);
    const w = Math.min(1, right) - x;
    const h = Math.min(1, bottom) - y;
    if (w > 0 && h > 0) out.push({ x, y, w, h });
  }
  return out;
}

export function containingRegion(entries, elements, appState, box) {
  if (!box) return null;
  let best = null;
  let area = Infinity;
  for (const entry of entries || []) {
    if (!entry?.region?.supported) continue;
    const hit = regionSceneBBox(entry.region, elements, appState);
    if (!hit?.bbox) continue;
    const [x1, y1, x2, y2] = hit.bbox;
    if (box[0] < x1 || box[1] < y1 || box[2] > x2 || box[3] > y2) continue;
    const a = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    if (a < area) { area = a; best = entry; }
  }
  return best;
}

export function patchPlexus(el, patch) {
  const base = el?.customData && typeof el.customData === "object" ? el.customData : {};
  const plexus = { ...(base.plexus && typeof base.plexus === "object" ? base.plexus : {}) };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value == null) delete plexus[key];
    else plexus[key] = value;
  }
  const customData = { ...base };
  if (Object.keys(plexus).length) customData.plexus = plexus;
  else delete customData.plexus;
  return {
    ...el,
    customData,
    version: (Number(el?.version) || 0) + 1,
    versionNonce: (Number(el?.versionNonce) || 0) + 1,
  };
}
