// Gestures pack: Alt-click cycles stacked elements, lasso select, pen key back to selection, wheel zooms.
// This pack changes selection and view only (env.select / env.setAppState); it writes no scene elements and makes no undo steps.
// Escape clears the selection and Enter opens point editing on one selected line, both only while the drawing is idle.
// Keys that do write the drawing (one undo step each): W wraps or unwraps the selection, Alt+W toggles text wrapping.
// Cmd/Ctrl+F opens the search on the canvas. Each key has an off switch in the "gestureKeys" setting or in "Gesture keys…".
// setup(env) installs four capture listeners on the document (pointerdown, pointerup, keydown, wheel); each returns at once
// unless a drawing is open full-screen. The plain-wheel listener exists only while "Wheel zooms" is on.
// "Input device…" (canvasprefs) can make a mouse wheel zoom (mode "mouse", or "auto" for wheels that move in notches) and
// a middle-button drag zoom. Both ride on the existing wheel and pointerdown listeners; a pointermove listener exists
// only during a middle-button drag.
import { cycleTarget, elementsAtPoint, lassoPick, zoomAtPoint } from "../model/hit-tools.js";
import { keyOn, parseGestureKeys, parseStep, planWrap, stepZoomPatch, STEP_MAX, STEP_MIN, STEP_NATIVE, toggleAutoResize } from "../model/gesture-keys.js";
import { matchesSpec, parseCustomKeys, resolveKey } from "../model/keymap.js";
import { applyPlan, isFreeText } from "../model/text-tools.js";
import { viewportToScene } from "../model/scene.js";
import { startLassoOverlay } from "../view/lasso-overlay.js";
import { hasAnyTags } from "../model/tag-tools.js";
import { openTagFindFor } from "./tags.js";
import { inputPrefs } from "./canvasprefs.js";

export const id = "gestures";
export const group = "Select and view";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const CLICK_SLOP_PX = 4;
const PICK_TOLERANCE_PX = 8;

let lassoMode = "overlap";
let wheelRemove = null;
let activeLasso = null;
let stepSession = null;
const keySession = {};
let dropCache = () => {};
const CACHE_MS = 250;
const FREE = { groups: true, boundText: false };
const ALL = { groups: true, boundText: true };
const flag = (v, fallback) => (v === undefined || v === null ? fallback : v !== false && v !== "false");

const toolOf = (app) => {
  try { return (app.getAppState?.() ?? app.state)?.activeTool?.type; } catch { return undefined; }
};
const zoomOf = (state) => (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;

const onCanvas = (target) => {
  try { return !!target?.matches?.(CANVAS); } catch { return false; }
};

function textFocused(doc, target) {
  const hit = (el) => {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable
      || !!el.classList?.contains?.("excalidraw-wysiwyg");
  };
  return hit(target) || hit(doc?.activeElement);
}

// "mouse" when the wheel event looks like a notched mouse wheel: line units, or whole 120-step notches with no sideways part.
export function wheelDevice(e) {
  if (e?.deltaMode === 1) return "mouse";
  const w = Number(e?.wheelDeltaY);
  if (Number.isFinite(w) && w !== 0 && Math.abs(w) % 120 === 0 && !Number(e?.deltaX)) return "mouse";
  return "trackpad";
}

// True when a plain wheel event should zoom for the chosen input device.
export function wheelZooms(mode, e) {
  if (mode === "mouse") return true;
  if (mode === "auto") return wheelDevice(e) === "mouse";
  return false;
}

export const MIDDLE_DRAG_RATE = 4; // zoomAtPoint delta per pixel dragged

function makeWheelHandler(env) {
  return (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (!onCanvas(e.target)) return;
    const ed = env.editor();
    if (!ed) return;
    const dy = (Number(e.deltaY) || 0) * (e.deltaMode === 1 ? 16 : 1);
    if (!dy) return;
    const st = ed.app.state ?? {};
    const next = zoomAtPoint(st, e.clientX, e.clientY, dy);
    if (!env.setAppState(ed, { zoom: { value: next.zoom }, scrollX: next.scrollX, scrollY: next.scrollY })) return;
    e.preventDefault();
    e.stopPropagation();
  };
}

function toggleWheel(env) {
  if (wheelRemove) {
    wheelRemove();
    wheelRemove = null;
    env.toast("Wheel zooms: off");
    return;
  }
  wheelRemove = env.listen(env.doc, "wheel", makeWheelHandler(env), { capture: true, passive: false });
  env.toast("Wheel zooms: on");
}

async function runLasso(env, repeat) {
  if (env.scripted()) { env.toast("Lasso needs the pointer"); return; }
  const ed = env.need();
  if (!ed) return;
  activeLasso?.cancel();
  for (;;) {
    const session = startLassoOverlay({ doc: env.doc, rect: ed.el.getBoundingClientRect(), zIndex: 100003 });
    activeLasso = session;
    const result = await session.promise;
    if (activeLasso === session) activeLasso = null;
    if (!result || !env.editor()) return;
    if (result.points.length >= 3) {
      const state = ed.app.state ?? {};
      const polygon = result.points.map((p) => { const s = viewportToScene({ x: p.x, y: p.y, appState: state }); return [s.x, s.y]; });
      const ids = lassoPick(env.live(ed.app), polygon, lassoMode);
      if (!ids.length) env.toast("Nothing in the lasso");
      else env.select(ed, result.shiftKey ? new Set([...env.selectedIds(ed.app), ...ids]) : ids);
    }
    if (!repeat) return;
  }
}

const overlayOpen = (doc) => {
  try { return !!doc?.querySelector?.(".plexus-form-prompt, .plexus-lasso-tool, .plexus-picker, .plexus-picker-input, .plexus-mm-input, .plexus-crop-popover, .plexus-frames-popover, .plexus-template-picker, .plexus-focus-veil, .plexus-portal[role=\"dialog\"]"); } catch { return false; }
};

// A drawing with hidden tags or notes gets Plexus's own box (text, tags and notes together); any other drawing keeps
// the native search.
function openFind(env, ed) {
  try { if (hasAnyTags(env.all(ed.app)) && openTagFindFor(env, ed)) return true; } catch (error) { console.warn("[plexus] tag find failed", error); }
  const manager = ed.app?.actionManager;
  const action = manager?.actions?.searchMenu;
  if (!action || typeof manager.executeAction !== "function") return false;
  try { manager.executeAction(action, "api"); return true; } catch (error) { console.warn("[plexus] find failed", error); return false; }
}

// One write, one undo step. Returns true when something was written.
function wrapSelection(env, ed) {
  const picked = env.selected(ed.app, ALL);
  const scene = env.live(ed.app);
  const result = planWrap(picked, scene, { newId: env.newId });
  if (result.error) { env.toast(result.error); return false; }
  const labels = { box: "Wrap in boxes", unbox: "Unwrap boxes", frame: "Wrap in a frame", unframe: "Release frame" };
  return env.apply(ed, labels[result.kind], (current) => applyPlan(current, result.plan), result.plan.select?.length ? { select: result.plan.select } : undefined);
}

function toggleWrapping(env, ed) {
  const texts = env.selected(ed.app, FREE).filter(isFreeText);
  if (!texts.length) { env.toast("Select a text first"); return false; }
  const result = toggleAutoResize(texts, { measure: env.measure });
  if (!result) { env.toast("Nothing to change"); return false; }
  return env.apply(ed, result.mode === "wrap" ? "Wrap text" : "Auto-size text", (current) => applyPlan(current, result.plan));
}

// Stores a setting for good when the host can. Returns true when it was saved; false keeps the session value.
async function persistSetting(env, key, value) {
  if (typeof env.setSetting !== "function") return false;
  try { return (await env.setSetting(key, value)) !== false; } catch { return false; }
}

export function commands(env) {
  return [
    {
      id: "lasso",
      label: "Lasso select",
      keywords: ["select", "freehand", "draw around"],
      when: "any",
      hint: "Draw a loop around shapes to select them",
      run: () => runLasso(env, false),
    },
    {
      id: "lasso-repeat",
      label: "Lasso select (repeat)",
      keywords: ["select", "freehand", "keep"],
      when: "any",
      hint: "Keep drawing loops one after another",
      run: () => runLasso(env, true),
    },
    {
      id: "lasso-mode",
      label: "Lasso mode…",
      keywords: ["select", "contain", "touching", "overlap"],
      when: "any",
      hint: "Choose whether a loop picks touched or enclosed shapes",
      run: async () => {
        const picked = await env.pick({
          title: "Lasso picks",
          items: [{ id: "contain", label: "Fully inside" }, { id: "overlap", label: "Touching" }],
        });
        if (!picked) return;
        lassoMode = picked.id === "contain" ? "contain" : "overlap";
        env.toast(lassoMode === "contain" ? "Lasso picks what is fully inside" : "Lasso picks what it touches");
      },
    },
    {
      id: "wheel-zoom",
      label: "Wheel zooms",
      keywords: ["mouse", "scroll", "pan", "zoom"],
      when: "any",
      hint: "Turn the plain mouse wheel into zoom, or back",
      run: () => toggleWheel(env),
    },
    {
      id: "find",
      label: "Find on canvas",
      keywords: ["search", "text", "locate"],
      when: "any",
      hint: "Opens the search for text, tags and notes in this drawing",
      hotkey: "Cmd/Ctrl+F",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        if (!openFind(env, ed)) env.toast("Not available here");
      },
    },
    {
      id: "wrap-selection",
      label: "Wrap or unwrap selection",
      keywords: ["box", "frame", "container", "label", "text", "release"],
      when: { min: 1 },
      hint: "Boxes text, frames shapes, or undoes either",
      hotkey: "W",
      run: () => {
        const ed = env.need();
        if (ed) wrapSelection(env, ed);
      },
    },
    {
      id: "toggle-wrapping",
      label: "Toggle text wrapping",
      keywords: ["auto resize", "fixed width", "wrap", "text width"],
      when: { min: 1, types: ["text"] },
      hint: "Keeps the text width fixed, or lets it grow again",
      hotkey: "Alt+W",
      run: () => {
        const ed = env.need();
        if (ed) toggleWrapping(env, ed);
      },
    },
    {
      id: "wheel-step",
      label: "Wheel zoom step…",
      keywords: ["zoom", "scroll", "mouse", "speed", "step", "ctrl wheel"],
      when: "any",
      hint: "Sets how far each Ctrl or Cmd wheel notch zooms",
      run: async () => {
        const fromSettings = parseStep(env.settings?.()?.zoomStep);
        const values = await env.form({
          title: "Wheel zoom step",
          submitLabel: "Apply",
          fields: [{ key: "step", label: "Zoom per notch (%)", type: "number", value: fromSettings ?? stepSession ?? STEP_NATIVE, min: STEP_MIN, max: STEP_MAX, hint: `${STEP_NATIVE} is the usual step` }],
        });
        if (!values) return;
        const step = parseStep(values.step);
        if (step === null) { env.toast(`Zoom step is ${STEP_MIN} to ${STEP_MAX} percent`); return; }
        stepSession = step;
        const saved = await persistSetting(env, "zoomStep", String(step));
        if (saved) stepSession = null;
        dropCache();
        env.toast(!saved && fromSettings !== null && fromSettings !== step ? `Zoom step stays ${fromSettings}% while the setting is set` : `Zoom step: ${step}%`);
      },
    },
    {
      id: "gesture-keys",
      label: "Gesture keys…",
      keywords: ["keys", "shortcuts", "hotkeys", "turn off", "find", "wrap"],
      when: "any",
      hint: "Turns the F, W and Alt+W keys on or off",
      run: async () => {
        const fromSettings = parseGestureKeys(env.settings?.()?.gestureKeys);
        const values = await env.form({
          title: "Gesture keys",
          submitLabel: "Apply",
          fields: [
            { key: "find", label: "Cmd/Ctrl+F searches the drawing", type: "checkbox", value: keyOn(fromSettings, keySession, "find") },
            { key: "wrap", label: "W wraps or unwraps the selection", type: "checkbox", value: keyOn(fromSettings, keySession, "wrap") },
            { key: "autoresize", label: "Alt+W toggles text wrapping", type: "checkbox", value: keyOn(fromSettings, keySession, "autoresize") },
          ],
        });
        if (!values) return;
        for (const k of ["find", "wrap", "autoresize"]) keySession[k] = !!values[k];
        const chosen = { find: !!values.find, wrap: !!values.wrap, autoresize: !!values.autoresize };
        const saved = await persistSetting(env, "gestureKeys", JSON.stringify(chosen));
        if (saved) for (const k of Object.keys(keySession)) delete keySession[k];
        dropCache();
        const held = saved ? [] : Object.keys(fromSettings).filter((k) => fromSettings[k] !== keySession[k]);
        env.toast(held.length ? "Some keys stay as the setting has them" : "Gesture keys updated");
      },
    },
  ];
}

export function setup(env) {
  const doc = env.doc;
  let down = null;
  let pending = null;
  let swallowP = false;
  const win = env.win ?? globalThis;

  let cache = null;
  const prefs = () => {
    const t = Date.now();
    if (cache && t - cache.at < CACHE_MS) return cache.value;
    const s = (typeof env.settings === "function" ? env.settings() : null) ?? {};
    const value = {
      canvasFind: flag(s.canvasFind, true),
      zoomStep: parseStep(s.zoomStep),
      wheelInvert: flag(s.wheelInvert, false),
      zoomMin: Number(s.zoomMin ?? 10),
      zoomMax: Number(s.zoomMax ?? 3000),
      keys: parseGestureKeys(s.gestureKeys),
    };
    cache = { at: t, value };
    return value;
  };
  dropCache = () => { cache = null; };
  const keyEnabled = (id) => keyOn(prefs().keys, keySession, id);

  // A lasso overlay outlives a closed drawing otherwise; the next pointer or key event drops it.
  const dropOrphanLasso = () => {
    if (activeLasso && !env.editor()) { activeLasso.cancel(); activeLasso = null; }
  };

  const onDown = (e) => {
    dropOrphanLasso();
    if (!onCanvas(e.target) || !e.altKey) { down = null; return; }
    const ed = env.editor();
    if (!ed) return;
    // The editor reselects the top element on this same click, so the stack is walked from what was selected before it.
    down = { x: e.clientX, y: e.clientY, selected: [...(env.selectedIds(ed.app) ?? [])] };
  };

  const onUp = (e) => {
    if (!down || !e.altKey || e.button !== 0 || !onCanvas(e.target)) { down = null; return; }
    const start = down;
    down = null;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= CLICK_SLOP_PX) return;
    const ed = env.editor();
    if (!ed || toolOf(ed.app) !== "selection") return;
    const { clientX, clientY } = e;
    if (pending != null) win.clearTimeout(pending);
    pending = win.setTimeout(() => {
      pending = null;
      const cur = env.editor();
      if (!cur || cur.app !== ed.app) return;
      const state = ed.app.state ?? {};
      const p = viewportToScene({ x: clientX, y: clientY, appState: state });
      const elements = env.live(ed.app);
      const hits = elementsAtPoint(elements, [p.x, p.y], PICK_TOLERANCE_PX / zoomOf(state));
      const ids = cycleTarget(elements, hits, start.selected);
      if (ids) env.select(ed, ids);
    }, 0);
  };

  const onKey = (e) => {
    if (e.key !== "p" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
    const ed = env.editor();
    if (!ed) return;
    if (textFocused(doc, e.target)) return;
    if (e.repeat && swallowP) { e.preventDefault(); e.stopPropagation(); return; }
    if (!e.repeat) swallowP = false;
    if (toolOf(ed.app) !== "freedraw") return;
    try { ed.app.setActiveTool({ type: "selection" }); } catch (error) { console.warn("[plexus] pen toggle failed", error); return; }
    swallowP = true;
    e.preventDefault();
    e.stopPropagation();
  };

  // Escape and Enter act only when the drawing is idle: selection tool, nothing being edited, no menu, dialog or Plexus overlay.
  const idleEditor = (e) => {
    if (e.isComposing) return null;
    const ed = env.editor();
    if (!ed) return null;
    const t = e.target;
    const inside = t === doc.body || (t && typeof ed.el?.contains === "function" && ed.el.contains(t));
    if (!inside) return null;
    if (textFocused(doc, t)) return null;
    try { if (t?.closest?.("button, a, [role='button']")) return null; } catch { /* no closest on this target */ }
    const st = ed.app?.state ?? {};
    if (st.editingTextElement || st.editingLinearElement) return null;
    if (st.openDialog || st.openMenu || st.openPopup || st.contextMenu) return null;
    if (toolOf(ed.app) !== "selection") return null;
    if (overlayOpen(doc)) return null;
    return ed;
  };

  const onEscape = (e) => {
    if (e.key !== "Escape") return;
    const ed = idleEditor(e);
    if (!ed) return;
    if (!(env.selectedIds(ed.app) ?? []).length) return;
    env.setAppState(ed, { selectedElementIds: {}, selectedGroupIds: {} });
  };

  const onEnter = (e) => {
    if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const ed = idleEditor(e);
    if (!ed) return;
    const ids = env.selectedIds(ed.app) ?? [];
    if (ids.length !== 1) return;
    const el = env.live(ed.app).find((x) => x.id === ids[0]);
    if (!el || el.type !== "line" || el.locked) return;
    const manager = ed.app.actionManager;
    const action = manager?.actions?.toggleLinearEditor;
    if (!action || typeof manager.executeAction !== "function") return;
    try { manager.executeAction(action, "api"); } catch (error) { console.warn("[plexus] point editing failed", error); return; }
    e.preventDefault();
  };

  // Cmd/Ctrl+F (or user override): the drawing's own search, only when focus is on the canvas side of the page.
  const onFind = (e) => {
    const custom = parseCustomKeys(env.settings?.()?.customKeys);
    const findSpec = resolveKey("find", custom);
    if (!findSpec || e.isComposing || !matchesSpec(e, findSpec)) return;
    const ed = env.editor();
    if (!ed) return;
    if (!Object.hasOwn(custom, "find") && (!prefs().canvasFind || !keyEnabled("find"))) return;
    const t = e.target;
    const inside = t === doc.body || (t && typeof ed.el?.contains === "function" && ed.el.contains(t));
    if (!inside || textFocused(doc, t) || overlayOpen(doc)) return;
    const st = ed.app?.state ?? {};
    if (st.editingTextElement || st.editingLinearElement || st.openDialog) return;
    if (!openFind(env, ed)) return;
    e.preventDefault();
    e.stopPropagation();
  };

  // W and Alt+W (or user overrides) write the drawing, so they wait for an idle selection tool and a drawing that is not read-only.
  const onWrapKey = (e) => {
    if (e.isComposing || e.repeat) return;
    const custom = parseCustomKeys(env.settings?.()?.customKeys);
    const wrapSpec = resolveKey("wrap", custom);
    const autoSpec = resolveKey("autoresize", custom);
    const isWrap = !!wrapSpec && matchesSpec(e, wrapSpec);
    const isAuto = !!autoSpec && matchesSpec(e, autoSpec);
    if (!isWrap && !isAuto) return;
    const ed = idleEditor(e);
    if (!ed) return;
    if (ed.app?.state?.viewModeEnabled) return;
    const which = isAuto ? "autoresize" : "wrap";
    if (!Object.hasOwn(custom, which) && !keyEnabled(which)) return;
    if (!(env.selectedIds(ed.app) ?? []).length) return;
    e.preventDefault();
    e.stopPropagation();
    if (isAuto) toggleWrapping(env, ed);
    else wrapSelection(env, ed);
  };

  // Ctrl/Cmd wheel with a chosen step. Another handler (reversed wheel) that already took the event wins.
  const onStepWheel = (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.defaultPrevented) return;
    if (!onCanvas(e.target)) return;
    const p = prefs();
    const step = p.zoomStep ?? stepSession;
    if (step == null || step === STEP_NATIVE) return;
    const ed = env.editor();
    if (!ed) return;
    const dy = (Number(e.deltaY) || 0) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
    if (!dy) return;
    const patch = stepZoomPatch(ed.app.state ?? {}, e.clientX, e.clientY, dy, step, { invert: p.wheelInvert, minPct: p.zoomMin, maxPct: p.zoomMax });
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation?.();
    if (patch) env.setAppState(ed, patch);
  };

  // Input device: a plain wheel zooms for a mouse. "Wheel zooms" (its own listener) and taken events win.
  let devCache = null;
  const devPrefs = () => {
    const t = Date.now();
    if (devCache && t - devCache.at < CACHE_MS) return devCache.value;
    devCache = { at: t, value: inputPrefs(env) };
    return devCache.value;
  };
  const onDeviceWheel = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.defaultPrevented || wheelRemove) return;
    if (!onCanvas(e.target)) return;
    if (!wheelZooms(devPrefs().inputDevice, e)) return;
    const ed = env.editor();
    if (!ed) return;
    const dy = (Number(e.deltaY) || 0) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
    if (!dy) return;
    const next = zoomAtPoint(ed.app.state ?? {}, e.clientX, e.clientY, dy);
    if (!env.setAppState(ed, { zoom: { value: next.zoom }, scrollX: next.scrollX, scrollY: next.scrollY })) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onWheel = (e) => { onStepWheel(e); onDeviceWheel(e); };

  // Middle-button drag zoom: up zooms in, down zooms out, around the point where the drag started.
  let middle = null;
  const endMiddle = () => {
    if (!middle) return;
    for (const off of middle.offs) off?.();
    middle = null;
  };
  const onMiddleMove = (e) => {
    const m = middle;
    if (!m) return;
    const cur = env.editor();
    if (!cur || cur.app !== m.ed.app) { endMiddle(); return; }
    const dy = e.clientY - m.y;
    m.y = e.clientY;
    e.preventDefault?.();
    e.stopPropagation?.();
    if (!dy) return;
    const next = zoomAtPoint(cur.app.state ?? {}, m.x0, m.y0, dy * MIDDLE_DRAG_RATE);
    env.setAppState(cur, { zoom: { value: next.zoom }, scrollX: next.scrollX, scrollY: next.scrollY });
  };
  const onMiddleUp = (e) => {
    if (!middle || e.button !== 1) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    endMiddle();
  };
  const onMiddleDown = (e) => {
    if (e.button !== 1) return;
    if (middle) endMiddle();
    if (!onCanvas(e.target) || !devPrefs().middleDragZoom) return;
    const ed = env.editor();
    if (!ed) return;
    middle = {
      ed, x0: e.clientX, y0: e.clientY, y: e.clientY,
      offs: [
        env.listen(doc, "pointermove", onMiddleMove, { capture: true }),
        env.listen(doc, "pointercancel", endMiddle, { capture: true }),
      ],
    };
    e.preventDefault?.();
    e.stopPropagation?.();
  };
  const onDownAll = (e) => { onDown(e); onMiddleDown(e); };
  const onUpAll = (e) => { onMiddleUp(e); onUp(e); };

  const onKeyAll = (e) => { dropOrphanLasso(); onKey(e); onEscape(e); onEnter(e); onFind(e); onWrapKey(e); };

  const offs = [
    env.listen(doc, "pointerdown", onDownAll, { capture: true }),
    env.listen(doc, "pointerup", onUpAll, { capture: true }),
    env.listen(doc, "keydown", onKeyAll, { capture: true }),
    env.listen(doc, "wheel", onWheel, { capture: true, passive: false }),
  ];
  return () => {
    for (const off of offs) off();
    endMiddle();
    devCache = null;
    if (pending != null) { win.clearTimeout(pending); pending = null; }
    down = null;
    if (wheelRemove) { wheelRemove(); wheelRemove = null; }
    activeLasso?.cancel();
    activeLasso = null;
    dropCache = () => {};
    stepSession = null;
    for (const k of Object.keys(keySession)) delete keySession[k];
  };
}
