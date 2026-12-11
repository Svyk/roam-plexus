// Pure helpers for presenting: the slide sorter (order, skip, seconds), slide order from a path, reveal steps,
// per-slide link boxes for the laser, and the auto-advance timer. No DOM, no Roam; inputs are never mutated.
import { absPoints, bump, newElement } from "./elements.js";
import { frameAt } from "./frames.js";
import { classifyLink, hasLink } from "./link-tools.js";
import { elementBounds, liveElements } from "./scene.js";
import { isMarker } from "./marker-tools.js";
import {
  EXIT_EFFECTS, STEP_DURATIONS, STEP_EFFECTS, exitFxOf, exitStepOf, frameMembers, fxOf, hiddenIds, orderFrames, patchPlexus, presentFrames,
  secondsOf, skipOf, stepOf, visibleAt,
} from "./slides.js";

export { EXIT_EFFECTS, STEP_DURATIONS, STEP_EFFECTS };

export const LASER_LENGTHS = Object.freeze({ short: 0.5, medium: 1, long: 2 });
export const SLIDE_PATH_COLOR = "#2d72d2";
export const MIN_SECONDS = 1;
export const MAX_SECONDS = 3600;
const LINK_BOX_CAP = 200;

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const patched = (el, patch) => ({ ...patchPlexus(el, patch), updated: Date.now() });
// orderFrames gives markers as frame-shaped copies; a patch must start from the scene element itself.
const sceneOf = (elements) => {
  const byId = new Map(liveElements(elements).map((el) => [el.id, el]));
  return (frame) => byId.get(frame.id) ?? frame;
};

// ----- sorter -----

// One row per frame in slide order: { id, name, index, skip, seconds, frame }.
export function deckRows(elements) {
  return orderFrames(elements).map((frame, index) => ({
    id: frame.id, name: String(frame.name ?? ""), index, skip: skipOf(frame), seconds: secondsOf(frame), frame,
  }));
}

export const slideLabel = (row) => row.name.trim() || `Slide ${row.index + 1}`;

// Patches that number the frames 1..n in the given id sequence. Only frames whose order changes are returned.
export function renumberPatches(elements, sequence) {
  const byId = new Map(orderFrames(elements).map((f) => [f.id, f]));
  const real = sceneOf(elements);
  const out = new Map();
  let n = 0;
  for (const id of sequence) {
    const frame = byId.get(id);
    if (!frame) continue;
    n += 1;
    if (frame.customData?.plexus?.order !== n) out.set(id, patched(real(frame), { order: n }));
  }
  return out;
}

// Move one slide so it sits at position `to` (0-based, clamped). Empty map when nothing changes.
export function moveSlide(elements, id, to) {
  const seq = orderFrames(elements).map((f) => f.id);
  const from = seq.indexOf(id);
  if (from < 0 || !Number.isFinite(Number(to))) return new Map();
  seq.splice(from, 1);
  seq.splice(Math.min(seq.length, Math.max(0, Math.round(Number(to)))), 0, id);
  return renumberPatches(elements, seq);
}

export const shiftSlide = (elements, id, delta) => {
  const from = orderFrames(elements).findIndex((f) => f.id === id);
  return from < 0 ? new Map() : moveSlide(elements, id, from + Math.sign(delta || 0));
};

// Toggle the skip flag. If every listed slide is already skipped they all come back in, otherwise they all go out.
export function toggleSkip(elements, ids) {
  const want = new Set(ids);
  const frames = orderFrames(elements).filter((f) => want.has(f.id));
  const out = new Map();
  if (!frames.length) return { patches: out, skipped: false };
  const skipped = !frames.every(skipOf);
  const real = sceneOf(elements);
  for (const f of frames) if (skipOf(f) !== skipped) out.set(f.id, patched(real(f), { skip: skipped ? true : null }));
  return { patches: out, skipped };
}

export function setSeconds(elements, ids, seconds) {
  const want = new Set(ids);
  const n = Number(seconds);
  const value = Number.isFinite(n) && n > 0 ? Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(n))) : null;
  const out = new Map();
  const real = sceneOf(elements);
  for (const f of orderFrames(elements)) if (want.has(f.id) && secondsOf(f) !== value) out.set(f.id, patched(real(f), { seconds: value }));
  return out;
}

// The frame name is the slide title. A marker's title is a text element: "Marker title…" changes it, not this.
export function renameSlide(elements, id, name) {
  const frame = orderFrames(elements).find((f) => f.id === id);
  const next = String(name ?? "").trim();
  if (!frame || isMarker(sceneOf(elements)(frame)) || next === String(frame.name ?? "").trim()) return new Map();
  return new Map([[id, bump(frame, { name: next || null })]]);
}

// ----- path order -----

// Frame ids a line or arrow passes through, first visit only, in the order of its points.
export function pathOrder(elements, line) {
  const frames = orderFrames(elements);
  const seen = new Set();
  const out = [];
  for (const [x, y] of absPoints(line)) {
    const hit = frameAt(frames, { x, y });
    if (hit && !seen.has(hit.id)) { seen.add(hit.id); out.push(hit.id); }
  }
  return out;
}

// Slide order from the first points of the given lines: path frames first, every other frame after them in its old order.
export function pathPatches(elements, lines) {
  const seq = [];
  const seen = new Set();
  for (const line of lines ?? []) {
    for (const id of pathOrder(elements, line)) if (!seen.has(id)) { seen.add(id); seq.push(id); }
  }
  if (seq.length < 2) return null;
  const rest = orderFrames(elements).map((f) => f.id).filter((id) => !seen.has(id));
  return { patches: renumberPatches(elements, [...seq, ...rest]), count: seq.length };
}

export const isSlidePath = (el) => !!el && !el.isDeleted && el.customData?.plexus?.slidePath === true;

// Props for a locked dashed line through the centres of the presented slides; null with fewer than two.
export function slidePathProps(elements) {
  const frames = presentFrames(elements);
  if (frames.length < 2) return null;
  const centres = frames.map((f) => [num(f.x) + num(f.width) / 2, num(f.y) + num(f.height) / 2]);
  const [x0, y0] = centres[0];
  return {
    x: x0, y: y0,
    points: centres.map(([x, y]) => [x - x0, y - y0]),
    strokeStyle: "dashed", strokeColor: SLIDE_PATH_COLOR, strokeWidth: 2, locked: true,
    customData: { plexus: { slidePath: true } },
  };
}

// Replace any older slide path by a new one. { elements, id } or null.
export function withSlidePath(elements, { newId } = {}) {
  const props = slidePathProps(elements);
  if (!props) return null;
  const line = newElement("line", props, { newId });
  const next = elements.map((el) => (isSlidePath(el) ? bump(el, { isDeleted: true }) : el));
  return { elements: [...next, line], id: line.id };
}

// ----- reveal steps -----

const reading = (a, b) => {
  const [ax1, ay1] = elementBounds(a);
  const [bx1, by1] = elementBounds(b);
  return ay1 - by1 || ax1 - bx1 || String(a.id).localeCompare(String(b.id));
};

// Assign step numbers to the selected elements that sit inside a frame. Bound text follows its container.
// start: first step (blank or invalid continues after the highest step the frame already uses outside the selection).
// together: every element gets the same step, otherwise one step each in reading order.
// effect and duration (STEP_EFFECTS id, STEP_DURATIONS id or milliseconds) are stored beside the step; left out, they stay as they were.
export function stepPatches(elements, ids, { start = null, together = false, effect = null, duration = null } = {}) {
  const fx = STEP_EFFECTS.includes(effect) ? effect : null;
  const dur = STEP_DURATIONS[duration] ?? (Number.isFinite(Number(duration)) && duration !== null && duration !== "" ? Math.min(2000, Math.max(0, Math.round(Number(duration)))) : STEP_DURATIONS.normal);
  const live = liveElements(elements);
  const want = new Set(ids);
  const picked = live.filter((el) => want.has(el.id) && el.frameId && el.type !== "frame" && el.type !== "magicframe"
    && !(el.containerId && want.has(el.containerId)));
  const groups = new Map();
  for (const el of picked) {
    if (!groups.has(el.frameId)) groups.set(el.frameId, []);
    groups.get(el.frameId).push(el);
  }
  const out = new Map();
  const first = Number.isInteger(Number(start)) && start !== "" && start != null && Number(start) >= 1 ? Number(start) : null;
  for (const [frameId, list] of groups) {
    let base = first;
    if (base === null) {
      base = 1;
      for (const el of frameMembers(elements, frameId)) {
        const s = stepOf(el);
        if (s !== null && !want.has(el.id) && s >= base) base = s + 1;
      }
    }
    list.sort(reading).forEach((el, i) => {
      const step = together ? base : base + i;
      const own = el.customData?.plexus;
      const fxChanged = fx !== null && (own?.stepFx !== fx || own?.stepMs !== dur);
      if (stepOf(el) !== step || fxChanged) out.set(el.id, patched(el, fx ? { step, stepFx: fx, stepMs: dur } : { step }));
    });
  }
  return { patches: out, frames: groups.size, count: picked.length };
}

// Exit steps share the step list with entrance steps: a shape may enter at one step and leave at a later one.
// Same options as stepPatches; effect is an EXIT_EFFECTS id. An exit never comes before the shape's own entrance step
// plus one, so a shape always shows for at least one build.
export function exitPatches(elements, ids, { start = null, together = false, effect = null, duration = null } = {}) {
  const fx = EXIT_EFFECTS.includes(effect) ? effect : null;
  const dur = STEP_DURATIONS[duration] ?? (Number.isFinite(Number(duration)) && duration !== null && duration !== "" ? Math.min(2000, Math.max(0, Math.round(Number(duration)))) : STEP_DURATIONS.normal);
  const live = liveElements(elements);
  const want = new Set(ids);
  const picked = live.filter((el) => want.has(el.id) && el.frameId && el.type !== "frame" && el.type !== "magicframe"
    && !(el.containerId && want.has(el.containerId)));
  const groups = new Map();
  for (const el of picked) {
    if (!groups.has(el.frameId)) groups.set(el.frameId, []);
    groups.get(el.frameId).push(el);
  }
  const out = new Map();
  const first = Number.isInteger(Number(start)) && start !== "" && start != null && Number(start) >= 1 ? Number(start) : null;
  for (const [frameId, list] of groups) {
    let base = first;
    if (base === null) {
      base = 1;
      for (const el of frameMembers(elements, frameId)) {
        if (want.has(el.id)) continue;
        for (const s of [stepOf(el), exitStepOf(el)]) if (s !== null && s >= base) base = s + 1;
      }
    }
    list.sort(reading).forEach((el, i) => {
      const own = stepOf(el) ?? 0;
      const step = Math.max(own + 1, together ? base : base + i);
      const cur = el.customData?.plexus;
      const fxChanged = fx !== null && (cur?.exitFx !== fx || cur?.exitMs !== dur);
      if (exitStepOf(el) !== step || fxChanged) out.set(el.id, patched(el, fx ? { exitStep: step, exitFx: fx, exitMs: dur } : { exitStep: step }));
    });
  }
  return { patches: out, frames: groups.size, count: picked.length };
}

// Removes entrance and exit steps from the given shapes.
export function clearStepPatches(elements, ids) {
  const want = new Set(ids);
  const out = new Map();
  for (const el of liveElements(elements)) {
    if (!want.has(el.id) || (stepOf(el) === null && exitStepOf(el) === null)) continue;
    out.set(el.id, patched(el, { step: null, stepFx: null, stepMs: null, exitStep: null, exitFx: null, exitMs: null }));
  }
  return out;
}

// ----- links per presented slide (one slide per reveal step, as the presenter builds them) -----

// Link hit boxes of the given frame members as fractions of the frame, frontmost first.
function boxesOf(frame, members, hidden) {
  const [bx, by, bx2, by2] = elementBounds(frame);
  const bw = bx2 - bx;
  const bh = by2 - by;
  if (!(bw > 0) || !(bh > 0)) return [];
  const out = [];
  for (let i = members.length - 1; i >= 0 && out.length < LINK_BOX_CAP; i--) {
    const el = members[i];
    if (hidden.has(el.id) || el.containerId || !hasLink(el)) continue;
    const ref = classifyLink(el.link);
    if (!ref || ref.kind === "other") continue;
    const [x1, y1, x2, y2] = elementBounds(el);
    const x = Math.max(0, (x1 - bx) / bw);
    const y = Math.max(0, (y1 - by) / bh);
    const w = Math.min(1, (x2 - bx) / bw) - x;
    const h = Math.min(1, (y2 - by) / bh) - y;
    if (w > 0 && h > 0) out.push({ x, y, w, h, link: el.link.trim() });
  }
  return out;
}

// Link boxes of one slide. Elements still hidden at this step are left out.
export function linkBoxes(elements, frame, build = 0) {
  return boxesOf(frame, frameMembers(elements, frame.id), new Set(hiddenIds(elements, frame, build)));
}

// The shapes that leave at this build: { effect, ms, box } where box is the area they covered as fractions of the frame
// (null when it cannot be measured). The effect is the one on the first leaving shape in reading order that has one.
// null when nothing leaves at this build.
function exitingAt(frame, members, byId, build) {
  if (build < 1) return null;
  const leaving = members.filter((el) => {
    const own = exitStepOf(el);
    const x = own !== null ? own : (el.containerId && byId.get(el.containerId) ? exitStepOf(byId.get(el.containerId)) : null);
    return x === build && !el.containerId;
  });
  if (!leaving.length) return null;
  const withFx = leaving.filter((el) => exitFxOf(el)).sort(reading)[0];
  const fx = withFx ? exitFxOf(withFx) : null;
  const [fx1, fy1, fx2, fy2] = elementBounds(frame);
  const fw = fx2 - fx1;
  const fh = fy2 - fy1;
  let box = null;
  if (fw > 0 && fh > 0) {
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const el of leaving) {
      const [a, b, c, d] = elementBounds(el);
      x1 = Math.min(x1, a); y1 = Math.min(y1, b); x2 = Math.max(x2, c); y2 = Math.max(y2, d);
    }
    const x = Math.max(0, (x1 - fx1) / fw);
    const y = Math.max(0, (y1 - fy1) / fh);
    const w = Math.min(1, (x2 - fx1) / fw) - x;
    const h = Math.min(1, (y2 - fy1) / fh) - y;
    if (w > 0 && h > 0 && [x, y, w, h].every(Number.isFinite)) box = { x, y, w, h };
  }
  return { effect: fx?.effect ?? "disappear", ms: fx?.ms ?? STEP_DURATIONS.normal, box };
}

// Extra fields for the presenter's slides: one entry per slide, { links, seconds, group, effect, ms }, or null for a slide
// that is not a build of a frame in this scene. Slides are matched by frame id (slide.frameId, slide.build), never by
// position, so a different drawing with the same number of slides gets nothing. One pass over the scene.
export function slideExtras(elements, slides) {
  const list = Array.isArray(slides) ? slides : [];
  if (!list.some((s) => typeof s?.frameId === "string")) return list.map(() => null);
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const members = new Map();
  for (const el of live) {
    if (!el.frameId || el.id === el.frameId) continue;
    if (!members.has(el.frameId)) members.set(el.frameId, []);
    members.get(el.frameId).push(el);
  }
  const stepFor = (el) => {
    const own = stepOf(el);
    if (own !== null) return own;
    const parent = el.containerId ? byId.get(el.containerId) : null;
    return parent ? stepOf(parent) : null;
  };
  const frames = new Map(orderFrames(elements).map((f) => [f.id, f]));
  // A marker holds what lies inside it, not what names it as frameId. Only the markers a slide shows are measured.
  const wanted = new Set(list.map((sl) => sl?.frameId));
  for (const el of live) if (isMarker(el) && wanted.has(el.id)) members.set(el.id, frameMembers(live, el.id));
  // The effect of a build is the one set on its first element in reading order.
  const fxByBuild = new Map();
  const fxOfFrame = (frameId) => {
    if (fxByBuild.has(frameId)) return fxByBuild.get(frameId);
    const best = new Map();
    for (const el of members.get(frameId) ?? []) {
      const step = stepFor(el);
      const fx = step === null ? null : fxOf(el) ?? (el.containerId ? fxOf(byId.get(el.containerId)) : null);
      if (!fx) continue;
      const cur = best.get(step);
      if (!cur || reading(el, cur.el) < 0) best.set(step, { el, fx });
    }
    fxByBuild.set(frameId, best);
    return best;
  };
  return list.map((slide) => {
    const frame = typeof slide?.frameId === "string" ? frames.get(slide.frameId) : null;
    if (!frame) return null;
    const build = Number.isInteger(slide.build) && slide.build >= 0 ? slide.build : 0;
    const mine = members.get(frame.id) ?? [];
    const hidden = new Set(mine.filter((el) => !visibleAt(el, byId, build)).map((el) => el.id));
    const fx = fxOfFrame(frame.id).get(build)?.fx ?? null;
    const out = { links: boxesOf(frame, mine, hidden), seconds: secondsOf(frame), group: frame.id, effect: fx?.effect ?? null, ms: fx?.ms ?? null };
    const leaving = exitingAt(frame, mine, byId, build);
    if (leaving) out.exit = leaving;
    return out;
  });
}

// ----- laser and timer -----

export const laserScale = (length) => LASER_LENGTHS[String(length ?? "medium")] ?? 1;

export function normaliseTimer(input, fallback = null) {
  if (!input || typeof input !== "object") return fallback;
  const n = Number(input.seconds);
  if (!Number.isFinite(n) || n < MIN_SECONDS) return fallback;
  return { seconds: Math.min(MAX_SECONDS, Math.round(n)), loop: input.loop === true };
}

// Clock for auto-advance. All times are passed in, so a test can drive it by hand.
export function createSlideTimer() {
  let duration = 0;
  let elapsed = 0;
  let last = 0;
  let paused = false;
  const advance = (now) => {
    if (!paused) elapsed += Math.max(0, now - last);
    last = now;
  };
  return {
    start(ms, now) { duration = ms > 0 ? ms : 0; elapsed = 0; last = now; paused = false; },
    pause(now) { if (!paused) { advance(now); paused = true; } },
    resume(now) { if (paused) { paused = false; last = now; } },
    tick(now) {
      advance(now);
      return { progress: duration > 0 ? Math.min(1, elapsed / duration) : 0, done: duration > 0 && elapsed >= duration };
    },
    isPaused: () => paused,
  };
}

// ----- effects, transitions and presenting options -----

const SLIDE_OFFSET = "6%";
const FADE = [{ opacity: 0 }, { opacity: 1 }];
const FROM = {
  "slide-left": `translateX(-${SLIDE_OFFSET})`,
  "slide-right": `translateX(${SLIDE_OFFSET})`,
  "slide-up": `translateY(-${SLIDE_OFFSET})`,
  "slide-down": `translateY(${SLIDE_OFFSET})`,
  zoom: "scale(0.92)",
};

// Keyframes for the new image of a build step. Null means "just appear": no effect chosen, Appear, or reduced motion.
export function effectFrames(effect, reduced = false) {
  if (reduced || !effect || effect === "appear" || !STEP_EFFECTS.includes(effect)) return null;
  if (effect === "fade") return FADE;
  return [{ opacity: 0, transform: FROM[effect] }, { opacity: 1, transform: "none" }];
}

const EXIT_TO = {
  "slide-out-left": "translateX(-100%)",
  "slide-out-right": "translateX(100%)",
  "slide-out-up": "translateY(-100%)",
  "slide-out-down": "translateY(100%)",
};

// Keyframes for the old image of a build step where shapes leave (drawn over the new image, clipped to the leaving shapes).
// Null means "just disappear": no effect chosen, Disappear, or reduced motion.
export function exitFrames(effect, reduced = false) {
  if (reduced || !EXIT_EFFECTS.includes(effect) || effect === "disappear") return null;
  if (effect === "fade-out") return [{ opacity: 1 }, { opacity: 0 }];
  return [{ opacity: 1, transform: "none" }, { opacity: 0, transform: EXIT_TO[effect] }];
}

export const TRANSITIONS = Object.freeze(["none", "fade", "slide"]);
export const DEFAULT_OPTIONS = Object.freeze({ transition: "none", transitionMs: 240, dim: 100, maxZoom: 0 });

const clampNum = (v, lo, hi, d) => {
  if (v === "" || v == null) return d;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
};

// Presenting options from a form or from settings (strings are fine). Anything unusable falls back to the default.
export function normaliseOptions(input) {
  const o = input && typeof input === "object" ? input : {};
  return {
    transition: TRANSITIONS.includes(o.transition) ? o.transition : DEFAULT_OPTIONS.transition,
    transitionMs: clampNum(o.transitionMs, 0, 2000, DEFAULT_OPTIONS.transitionMs),
    dim: clampNum(o.dim, 0, 100, DEFAULT_OPTIONS.dim),
    maxZoom: (() => { const n = clampNum(o.maxZoom, 0, 800, 0); return n >= 25 ? n : 0; })(),
  };
}

// { enter, exit } keyframes for moving between two slides (dir 1 forward, -1 back), or null for no transition.
export function transitionFrames(kind, dir = 1, reduced = false) {
  if (reduced || kind === "none" || !TRANSITIONS.includes(kind)) return null;
  if (kind === "fade") return { enter: FADE, exit: null };
  const d = dir < 0 ? -1 : 1;
  return {
    enter: [{ transform: `translateX(${d * 100}%)` }, { transform: "none" }],
    exit: [{ transform: "none" }, { transform: `translateX(${-d * 100}%)` }],
  };
}

// The colour behind the slide for a dim level: 100 is the deep default, lower levels lift toward a soft grey.
export function dimColour(dim) {
  const t = 1 - clampNum(dim, 0, 100, 100) / 100;
  const mix = (a, b) => Math.round(a + (b - a) * t).toString(16).padStart(2, "0");
  return `#${mix(0x0b, 0x4a)}${mix(0x0d, 0x50)}${mix(0x0f, 0x5a)}`;
}

// ----- sorter rows -----

// Rows for the sorter: deckRows plus the frame's aspect ratio and a thumbnail key. The key follows the frame's size and
// contents only, so reordering, skipping and renaming do not redraw any thumbnail.
export function sorterRows(elements) {
  const sums = new Map();
  const live = liveElements(elements);
  const add = (key, el) => {
    const s = sums.get(key) ?? { n: 0, v: 0 };
    s.n += 1;
    s.v += num(el.version);
    sums.set(key, s);
  };
  for (const el of live) {
    if (el.frameId) add(el.frameId, el);
    if (isMarker(el)) for (const m of frameMembers(live, el.id)) add(el.id, m);
  }
  return deckRows(elements).map((row) => {
    const w = num(row.frame.width);
    const h = num(row.frame.height);
    const s = sums.get(row.id) ?? { n: 0, v: 0 };
    return {
      id: row.id, name: row.name, index: row.index, skip: row.skip, seconds: row.seconds,
      aspect: w > 0 && h > 0 ? w / h : 16 / 9,
      key: `${row.id}:${w}x${h}:${s.n}:${s.v}`,
    };
  });
}
