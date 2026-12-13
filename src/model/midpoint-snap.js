import { BINDING_GAP, isConnectable } from "./connector-tools.js";
import { rerouteElbow } from "./arrow-follow.js";
import { arrowLabelRect } from "./arrowlabel.js";
import { absPoints, bump, centerOf, rotatePoint, withAbsPoints } from "./elements.js";

// Midpoint snapping for bound arrows: an end that ends up bound to a shape is moved onto the middle of the face it
// approaches from, with focus 0 and a matching fixedPoint. Pure helpers first; setupMidpointSnap wires them to the
// editor's pointer-up and never writes the graph.
export const BINDING_ENABLED_KEY = "plexus-binding-enabled";
export const MIDPOINTS = { top: [0.5, 0], bottom: [0.5, 1], left: [0, 0.5], right: [1, 0.5] };
const NORMALS = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

const num = (v) => (Number.isFinite(v) ? v : 0);
const fin = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);
const TOL = 0.01;

// Which face of `box` ({x, y, width, height}) a point comes from, by the larger normalised offset from the centre.
export function approachSide(box, point) {
  const w = Math.abs(num(box.width)) / 2 || 1;
  const h = Math.abs(num(box.height)) / 2 || 1;
  const dx = (point[0] - (num(box.x) + w)) / w;
  const dy = (point[1] - (num(box.y) + h)) / h;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "right" : "left";
  return dy >= 0 ? "bottom" : "top";
}

export function snapBindingToMidpoint(binding, target, otherPoint) {
  const side = approachSide(target, otherPoint);
  return { ...binding, elementId: target?.id ?? binding?.elementId, focus: 0, gap: Number.isFinite(binding?.gap) ? binding.gap : BINDING_GAP, fixedPoint: [...MIDPOINTS[side]] };
}

// Scene point of a binding's fixedPoint on its shape, pushed `gap` out along the face normal.
function midpointPort(shape, binding) {
  const [fx, fy] = binding.fixedPoint;
  const side = fx === 0 ? "left" : fx === 1 ? "right" : fy === 0 ? "top" : "bottom";
  const n = NORMALS[side];
  const p = [num(shape.x) + fx * num(shape.width) + n[0] * binding.gap, num(shape.y) + fy * num(shape.height) + n[1] * binding.gap];
  return num(shape.angle) ? rotatePoint(p, centerOf(shape), num(shape.angle)) : p;
}

const sameBinding = (a, b) => !!a === !!b && (!a || (a.elementId === b.elementId && (a.focus ?? 0) === (b.focus ?? 0) && a.gap === b.gap
  && Array.isArray(a.fixedPoint) && Array.isArray(b.fixedPoint) && a.fixedPoint[0] === b.fixedPoint[0] && a.fixedPoint[1] === b.fixedPoint[1]));

// Patch moving the bound ends of an arrow onto exact face midpoints, or null when nothing would change. Elbowed
// arrows are re-routed between the new ports; straight and multi-point arrows only move their end points.
export function snapArrowMidpoints(arrow, byId) {
  if (!arrow || arrow.type !== "arrow" || arrow.isDeleted) return null;
  const abs = absPoints(arrow);
  if (abs.length < 2 || !abs.every(fin)) return null;
  const n = abs.length;
  const sShape = arrow.startBinding ? byId.get(arrow.startBinding.elementId) : null;
  const eShape = arrow.endBinding ? byId.get(arrow.endBinding.elementId) : null;
  const sOk = isConnectable(sShape);
  const eOk = isConnectable(eShape);
  if (!sOk && !eOk) return null;
  const sOther = eOk ? centerOf(eShape) : abs[n - 1];
  const eOther = sOk ? centerOf(sShape) : abs[0];
  const startBinding = sOk ? snapBindingToMidpoint(arrow.startBinding, sShape, sOther) : arrow.startBinding ?? null;
  const endBinding = eOk ? snapBindingToMidpoint(arrow.endBinding, eShape, eOther) : arrow.endBinding ?? null;
  const bindingsSame = sameBinding(startBinding, arrow.startBinding) && sameBinding(endBinding, arrow.endBinding);

  if (arrow.elbowed) {
    const routed = rerouteElbow({ ...arrow, startBinding, endBinding }, byId);
    if (!routed) return bindingsSame ? null : { startBinding, endBinding };
    return { ...routed, startBinding, endBinding };
  }
  const next = abs.map((p) => [p[0], p[1]]);
  if (sOk) next[0] = midpointPort(sShape, startBinding);
  if (eOk) next[n - 1] = midpointPort(eShape, endBinding);
  const moved = next.some((p, i) => Math.abs(p[0] - abs[i][0]) > TOL || Math.abs(p[1] - abs[i][1]) > TOL);
  if (!moved && bindingsSame) return null;
  return { ...(moved ? withAbsPoints(arrow, next) : {}), startBinding, endBinding };
}

// Every bound arrow in the scene snapped; bound arrow labels follow. Returns `elements` itself when nothing changed.
export const snapScene = (elements) => snapArrows(elements, () => true);

function snapArrows(elements, wanted) {
  if (!Array.isArray(elements)) return elements;
  const byId = new Map();
  for (const el of elements) if (el) byId.set(el.id, el);
  const patches = new Map();
  for (const el of elements) {
    if (!el || el.type !== "arrow" || (!el.startBinding && !el.endBinding) || !wanted(el)) continue;
    const patch = snapArrowMidpoints(el, byId);
    if (!patch) continue;
    const arrow = bump(el, patch);
    patches.set(el.id, arrow);
    for (const t of elements) {
      if (!t || t.isDeleted || t.type !== "text" || t.containerId !== el.id) continue;
      const pos = arrowLabelRect({ x: arrow.x, y: arrow.y, points: arrow.points }, num(t.width), num(t.height));
      if (fin([pos.x, pos.y])) patches.set(t.id, bump(t, pos));
    }
  }
  if (!patches.size) return elements;
  return elements.map((el) => (el && patches.has(el.id) ? patches.get(el.id) : el));
}

export function bindingEnabled(api) {
  try {
    const st = api?.getAppState?.() ?? api?.state;
    return st?.isBindingEnabled !== false;
  } catch { return true; }
}

const readStored = (storage) => {
  try {
    const raw = storage?.getItem?.(BINDING_ENABLED_KEY);
    return raw === "1" ? true : raw === "0" ? false : null;
  } catch { return null; }
};

const writeStored = (storage, value) => {
  try { storage?.setItem?.(BINDING_ENABLED_KEY, value ? "1" : "0"); } catch { /* memory only */ }
};

// Flip arrow binding for this editor and remember the choice. Returns the new value.
export function toggleBinding(api, storage) {
  const next = !bindingEnabled(api);
  api.updateScene({ appState: { isBindingEnabled: next }, captureUpdate: "NEVER" });
  writeStored(storage, next);
  return next;
}

const bindSig = (el) => `${el.startBinding?.elementId ?? ""}|${el.endBinding?.elementId ?? ""}`;

// Wire snapping to one open editor. `env` is the pack env (env.win.localStorage or env.storage holds the saved
// binding preference), `getApi()` returns the Excalidraw api, `enabled()` says whether snapping is on right now.
// An arrow whose binding changed is snapped after the pointer-up that ended its drag or creation, as one scene
// update. Returns a disposer.
export function setupMidpointSnap(env, { getApi, enabled = () => false, storage } = {}) {
  let api = null;
  try { api = getApi?.() ?? null; } catch { api = null; }
  if (!api || typeof api.updateScene !== "function") return () => {};
  const store = (() => { try { return storage ?? env?.storage ?? env?.win?.localStorage ?? null; } catch { return null; } })();

  const remembered = bindingEnabled(api);
  const saved = readStored(store);
  let applied = null;
  if (saved != null && saved !== remembered) {
    applied = saved;
    try { api.updateScene({ appState: { isBindingEnabled: saved }, captureUpdate: "NEVER" }); } catch { applied = null; }
  }

  const sigs = new Map();
  const pending = new Set();
  let busy = false;
  let live = true;
  const elementsOf = () => { try { return api.getSceneElementsIncludingDeleted?.() ?? api.getSceneElements?.() ?? []; } catch { return []; } };
  const track = (elements) => {
    for (const el of elements ?? []) {
      if (!el || el.type !== "arrow" || el.isDeleted) continue;
      const sig = bindSig(el);
      if (sigs.get(el.id) !== sig) {
        sigs.set(el.id, sig);
        if (sig !== "|") pending.add(el.id);
      }
    }
  };
  track(elementsOf());
  pending.clear();

  const flush = () => {
    if (!live || busy || !pending.size) return;
    const ids = new Set(pending);
    pending.clear();
    let on = false;
    try { on = !!enabled(); } catch { on = false; }
    if (!on || !bindingEnabled(api)) return;
    const current = elementsOf();
    const patched = snapArrows(current, (el) => ids.has(el.id));
    if (patched === current) return;
    busy = true;
    try {
      api.updateScene({ elements: patched, captureUpdate: "IMMEDIATELY" });
    } catch (error) {
      console.warn("[plexus] midpoint snap failed", error);
    } finally {
      busy = false;
    }
    track(elementsOf());
    pending.clear();
  };

  const offs = [];
  const onChange = (elements, appState) => {
    if (!live || busy) return;
    track(elements);
    if (typeof api.onPointerUp !== "function" && appState?.cursorButton !== "down" && !appState?.newElement) flush();
  };
  try {
    const off = typeof api.onChange === "function" ? api.onChange(onChange) : api.onChangeEmitter?.on?.(onChange);
    if (typeof off === "function") offs.push(off);
  } catch { /* no change feed */ }
  if (typeof api.onPointerUp === "function") {
    try {
      const off = api.onPointerUp(() => { track(elementsOf()); flush(); });
      if (typeof off === "function") offs.push(off);
    } catch { /* no pointer feed */ }
  }

  return () => {
    live = false;
    for (const off of offs.splice(0)) { try { off(); } catch { /* already gone */ } }
    sigs.clear();
    pending.clear();
    if (applied != null && bindingEnabled(api) === applied) {
      try { api.updateScene({ appState: { isBindingEnabled: remembered }, captureUpdate: "NEVER" }); } catch { /* editor closed */ }
    }
  };
}
