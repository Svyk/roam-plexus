import { baseElement } from "./embeds.js";
import { bump, isContainer, isFrameLike, removeElement } from "./elements.js";
import { commonBounds, liveElements } from "./scene.js";
import { fitTextWidth, isFreeText, unwrapBoxes, wrapInBoxes } from "./text-tools.js";

// Pure parts of the gestures pack: wheel zoom step, key switches, the W wrap key and the Alt+W text wrapping key.
// Plans use the text-tools shape ({ changed, added, before, select }); applyPlan() from text-tools turns one into a scene.

export const STEP_NATIVE = 10;
export const STEP_MIN = 5;
export const STEP_MAX = 50;
export const FRAME_PAD = 16;
export const KEY_IDS = Object.freeze(["find", "wrap", "autoresize"]);

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const zoomOf = (state) => (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;

// A step in percent, 5 to 50; anything else (blank, text, out of range) is null.
export function parseStep(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(String(value).replace("%", "").trim());
  if (!Number.isFinite(n) || n < STEP_MIN || n > STEP_MAX) return null;
  return Math.round(n * 10) / 10;
}

// Ctrl/Cmd wheel zoom with a chosen step. The native step is 10%: the wheel delta is capped at 10 and divided by 100,
// so a full notch moves zoom by `stepPct` percent and a small trackpad delta moves it by a part of that.
// deltaY must already be in pixels. invert flips the direction. The point under the cursor stays put.
export function stepZoomPatch(state, clientX, clientY, deltaY, stepPct, { invert = false, minPct = 10, maxPct = 3000 } = {}) {
  const dy = clamp(num(deltaY), -10, 10);
  if (!dy || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const step = parseStep(stepPct);
  if (step === null) return null;
  const lo = Math.max(0.1, clamp(num(minPct, 10), 10, 100) / 100);
  const hi = Math.min(30, clamp(num(maxPct, 3000), 100, 3000) / 100);
  const zoom = zoomOf(state);
  const next = clamp(zoom - (invert ? -dy : dy) / 10 * (step / 100), lo, hi);
  if (!Number.isFinite(next) || Math.abs(next - zoom) < 1e-9) return null;
  const px = clientX - num(state?.offsetLeft);
  const py = clientY - num(state?.offsetTop);
  const sceneX = px / zoom - num(state?.scrollX);
  const sceneY = py / zoom - num(state?.scrollY);
  return { zoom: { value: next }, scrollX: px / next - sceneX, scrollY: py / next - sceneY };
}

// The "gestureKeys" setting: a JSON object (or the object itself) such as {"wrap": false}. Only booleans count.
export function parseGestureKeys(value) {
  let raw = value;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch { return {}; }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const id of KEY_IDS) {
    const v = raw[id];
    if (v === true || v === false) out[id] = v;
    else if (v === "true" || v === "false") out[id] = v === "true";
  }
  return out;
}

// Setting first, then this session's choice, then on.
export const keyOn = (fromSettings, fromSession, id) => fromSettings?.[id] ?? fromSession?.[id] ?? true;

const labelOf = (scene, c) => scene.find((t) => t.type === "text" && !t.isDeleted && t.containerId === c.id);
const emptyPlan = () => ({ changed: new Map(), added: [], before: new Map(), select: [] });

// What W does with a selection (groups and bound text expanded). Returns { kind, plan } or { error }.
// kind: "box" (free texts get a box), "unbox" (labelled boxes release their text), "frame" (two or more shapes get a frame),
// "unframe" (one frame releases its children and goes).
export function planWrap(selection, scene, { newId } = {}) {
  const live = liveElements(scene);
  const picked = (Array.isArray(selection) ? selection : []).filter((el) => el && !el.isDeleted && !el.locked);
  if (!picked.length) return { error: "Select something to wrap" };

  if (picked.length === 1 && isFrameLike(picked[0])) {
    const frame = picked[0];
    const plan = emptyPlan();
    for (const el of live) if (el.frameId === frame.id) plan.changed.set(el.id, bump(el, { frameId: null }));
    plan.select = live.filter((el) => el.frameId === frame.id && !el.locked).map((el) => el.id);
    plan.changed.set(frame.id, removeElement(frame));
    return { kind: "unframe", plan };
  }

  const texts = picked.filter(isFreeText);
  if (texts.length === picked.length) {
    const plan = wrapInBoxes(texts, { newId });
    return plan ? { kind: "box", plan } : { error: "Select a text first" };
  }

  const boxed = (el) => (isContainer(el) && !!labelOf(live, el)) || (el.type === "text" && !!el.containerId);
  if (!texts.length && picked.every(boxed)) {
    const plan = unwrapBoxes(picked, live);
    return plan ? { kind: "unbox", plan } : { error: "Select a box with a label" };
  }

  if (picked.some(isFrameLike)) return { error: "A frame cannot go inside a frame" };
  const shapes = picked.filter((el) => !(el.type === "text" && el.containerId));
  if (shapes.length < 2 || shapes.every((el) => el.type === "text")) return { error: "Select a text, a labelled box or two shapes" };
  if (picked.some((el) => el.frameId)) return { error: "Take the shapes out of their frame first" };

  const members = new Map(picked.map((el) => [el.id, el]));
  // Arrows between two members, and the text on them, go in too.
  for (const a of live) {
    if (a.locked || a.frameId || (a.type !== "arrow" && a.type !== "line") || members.has(a.id)) continue;
    if (members.has(a.startBinding?.elementId) && members.has(a.endBinding?.elementId)) members.set(a.id, a);
  }
  for (const t of live) if (t.type === "text" && t.containerId && members.has(t.containerId) && !members.has(t.id) && !t.locked) members.set(t.id, t);
  const b = commonBounds([...members.values()]);
  if (!b) return { error: "Select a text, a labelled box or two shapes" };
  const id = String(typeof newId === "function" ? newId() : `plx${Math.random().toString(36).slice(2, 12)}`);
  const frame = {
    ...baseElement(id, "frame", b[0] - FRAME_PAD, b[1] - FRAME_PAD, b[2] - b[0] + FRAME_PAD * 2, b[3] - b[1] + FRAME_PAD * 2),
    strokeColor: "#bbbbbb", strokeWidth: 2, roughness: 0, name: null,
  };
  const plan = emptyPlan();
  for (const el of members.values()) plan.changed.set(el.id, bump(el, { frameId: id }));
  plan.added.push(frame);
  plan.select = [id];
  return { kind: "frame", plan };
}

// Alt+W over free texts. When any is auto-sized they all become fixed-width at the width they have now;
// when all are fixed they all go back to auto-sized. Returns { mode: "wrap" | "auto", plan } or null.
export function toggleAutoResize(texts, { measure }) {
  const list = (Array.isArray(texts) ? texts : []).filter(isFreeText);
  if (!list.length) return null;
  const wrap = list.some((el) => el.autoResize !== false);
  const plan = emptyPlan();
  for (const el of list) {
    const spec = wrap ? { width: clamp(Math.ceil(num(el.width, 20)), 20, 5000) } : { auto: true };
    const one = fitTextWidth([el], spec, { measure });
    if (one) for (const [id, next] of one.changed) plan.changed.set(id, next);
  }
  return plan.changed.size ? { mode: wrap ? "wrap" : "auto", plan } : null;
}
