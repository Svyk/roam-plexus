// Pens pack: pen presets that set the native current-item style and switch to the freehand tool, toolbar pen slots,
// the "Edit pen…" dialog with live taper preview, automatic steadiness/pressure-curve/taper/smoothing post-processing for
// finished strokes, and a pointer-events-none stabilizer overlay while a steady pen draws.
// Pure logic lives in model/pen-tools.js; dialog UI in view/pen-dialog.js.
import { bump, replaceById } from "../model/elements.js";
import {
  BUILTIN_PENS, EASINGS, MAX_TOOLBAR_PENS, OVERRIDES_STORAGE_KEY, PENS_CHANGE_EVENT, SMOOTH_MODES, STORAGE_KEY, STROKE_STYLES, TAPER_PROFILES,
  addToolbarPen, allPens, appStatePatch, clashesBuiltin, clearOverride, easingOf, findPen, isBuiltinPen, mergeCustom, mergeOverride,
  needsPostProcess, parseOverrides, parseStored, parseToolbarPens, planToolbarPens, postProcessStroke, presetFromState,
  removeCustom, removeToolbarPen, replaceToolbarPen, serialize, serializeOverrides, serializeToolbarPens, smoothOf,
  strokePatch, strokeStyleOf, streamlineOf, streamlinePoints, takeStash, taperOf, wantsPenOnOpen,
} from "../model/pen-tools.js";
import { openPenDialog } from "../view/pen-dialog.js";

export const id = "pens";
export const group = "Pens";
export { PENS_CHANGE_EVENT };

const CANVAS = "canvas.excalidraw__canvas.interactive";
const lastName = new Map();

// commands() and setup() share one state object per env: the pre-pen values, the current and the previous pen.
const states = new WeakMap();
const stateFor = (env) => {
  let st = states.get(env);
  if (!st) {
    st = {
      stash: null, stashUid: null, current: null, previous: null,
      armed: null, downOff: null, dialog: null, postTimers: new Set(), stab: null,
    };
    states.set(env, st);
  }
  return st;
};

const onCanvas = (target) => { try { return !!target?.matches?.(CANVAS); } catch { return false; } };

function newestFreedraw(elements) {
  let best = null;
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted || el.locked || el.type !== "freedraw") continue;
    best = el;
  }
  return best;
}

function announce(env) {
  try {
    const doc = env?.doc;
    const Ev = env?.win?.CustomEvent ?? globalThis.CustomEvent;
    if (doc?.dispatchEvent && typeof Ev === "function") doc.dispatchEvent(new Ev(PENS_CHANGE_EVENT));
  } catch { /* no event target */ }
}

function readCustomFrom(st, storage) {
  if (typeof st.getCustom === "function") return st.getCustom();
  try { const raw = storage?.getItem(STORAGE_KEY); return raw ? parseStored(raw) : []; } catch { return []; }
}

function writeCustomTo(st, storage, next) {
  if (typeof st.setCustom === "function") { st.setCustom(next); return; }
  try { storage?.setItem(STORAGE_KEY, serialize(next)); } catch { /* memory only */ }
}

function readOverridesFrom(st, storage) {
  if (typeof st.getOverrides === "function") return st.getOverrides();
  try { const raw = storage?.getItem(OVERRIDES_STORAGE_KEY); return raw ? parseOverrides(raw) : {}; } catch { return {}; }
}

function writeOverridesTo(st, storage, next) {
  if (typeof st.setOverrides === "function") { st.setOverrides(next); return; }
  try { storage?.setItem(OVERRIDES_STORAGE_KEY, serializeOverrides(next)); } catch { /* memory only */ }
}

const SVG_NS = "http://www.w3.org/2000/svg";

// Live stabilizer: a passive, non-interfering overlay that draws the steadied path while a pen with streamline > 0 is
// drawing. The real stroke is still post-processed on lift.
function stopStabilizer(env, st) {
  const s = st.stab;
  if (!s) return;
  st.stab = null;
  for (const off of s.offs) { try { off(); } catch { /* already removed */ } }
  s.hideNow?.();
}

function startStabilizer(env, st, streamline) {
  if (st.stab || typeof env.listen !== "function" || !env.doc?.createElement) return;
  const win = env.win;
  const s = { streamline, offs: [], svg: null, path: null, pts: [], frame: null, hideNow: null };
  const raf = (fn) => (win?.requestAnimationFrame ? win.requestAnimationFrame(fn) : (win?.setTimeout ?? setTimeout)(fn, 16));
  const caf = (h) => (win?.cancelAnimationFrame ? win.cancelAnimationFrame(h) : (win?.clearTimeout ?? clearTimeout)(h));
  const hide = () => {
    if (s.frame !== null) { caf(s.frame); s.frame = null; }
    s.pts = [];
    s.origin = null;
    try { s.svg?.remove?.(); } catch { /* detached */ }
    s.svg = null;
    s.path = null;
  };
  s.hideNow = hide;
  const render = () => {
    s.frame = null;
    if (!s.path || s.pts.length < 2) return;
    const sm = streamlinePoints(s.pts, s.streamline);
    s.path.setAttribute("d", sm.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" "));
  };
  const onDown = (e) => {
    hide();
    if (e?.target && !onCanvas(e.target)) return;
    if (env.settings?.()?.penStabilizerPreview === false) return;
    let editor = null;
    try { editor = env.editor?.(); } catch { editor = null; }
    if (!editor?.app || editor.app.state?.activeTool?.type !== "freedraw") return;
    const host = editor.el ?? e?.target?.parentElement ?? env.doc.body;
    if (!host?.appendChild) return;
    const rect = host.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    s.origin = [rect.left || 0, rect.top || 0];
    const svg = env.doc.createElementNS ? env.doc.createElementNS(SVG_NS, "svg") : env.doc.createElement("svg");
    svg.setAttribute("class", "plexus-pen-stabilizer");
    svg.setAttribute("aria-hidden", "true");
    svg.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:5;";
    const path = env.doc.createElementNS ? env.doc.createElementNS(SVG_NS, "path") : env.doc.createElement("path");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", editor.app.state?.currentItemStrokeColor ?? "currentColor");
    path.setAttribute("stroke-width", String(Math.max(1, Number(editor.app.state?.currentItemStrokeWidth) || 2)));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("opacity", "0.55");
    svg.appendChild(path);
    host.appendChild(svg);
    s.svg = svg;
    s.path = path;
    s.pts = [[e.clientX - s.origin[0], e.clientY - s.origin[1]]];
  };
  const onMove = (e) => {
    if (!s.svg || !s.origin) return;
    if (e.buttons === 0 && e.pointerType === "mouse") { hide(); return; }
    s.pts.push([e.clientX - s.origin[0], e.clientY - s.origin[1]]);
    if (s.frame === null) s.frame = raf(render);
  };
  // Passive capture listeners: they only observe, so a handler that stops propagation cannot leave the overlay behind.
  const opts = { capture: true, passive: true };
  s.offs.push(env.listen(env.doc, "pointerdown", onDown, opts));
  s.offs.push(env.listen(env.doc, "pointermove", onMove, opts));
  s.offs.push(env.listen(env.doc, "pointerup", hide, opts));
  s.offs.push(env.listen(env.doc, "pointercancel", hide, opts));
  s.offs = s.offs.filter((o) => typeof o === "function");
  st.stab = s;
}

function syncStabilizer(env, st, preset) {
  const k = streamlineOf(preset?.streamline);
  if (k <= 0 || env.settings?.()?.penStabilizerPreview === false) {
    stopStabilizer(env, st);
    return;
  }
  if (st.stab) st.stab.streamline = k;
  else startStabilizer(env, st, k);
}

function stopPostWatch(env, st) {
  stopStabilizer(env, st);
  if (st.downOff) {
    try { st.downOff(); } catch { /* already removed */ }
    st.downOff = null;
  }
  st.armed = null;
  const clear = (t) => (env.win?.clearTimeout ?? clearTimeout)(t);
  for (const t of st.postTimers) clear(t);
  st.postTimers.clear();
}

function syncPostWatch(env, st, preset) {
  syncStabilizer(env, st, preset);
  if (!needsPostProcess(preset)) {
    stopPostWatch(env, st);
    return;
  }
  if (st.downOff || typeof env.listen !== "function" || !env.doc) return;
  st.downOff = env.listen(env.doc, "pointerdown", (e) => {
    st.armed = null;
    if (!st.current) return;
    if (e?.target && !onCanvas(e.target)) return;
    let editor = null;
    try { editor = env.editor?.(); } catch { editor = null; }
    if (!editor?.app || editor.app.state?.activeTool?.type !== "freedraw") return;
    const before = newestFreedraw(env.all?.(editor.app) ?? editor.app.getSceneElementsIncludingDeleted?.() ?? [])?.id ?? null;
    st.armed = { drawingUid: editor.drawingUid ?? null, penId: st.current, before };
  }, { capture: true });
}

function finishStroke(env, st, armed, storageFn, attempt = 0) {
  let editor = null;
  try { editor = env.editor?.(); } catch { editor = null; }
  if (!editor?.app || (armed.drawingUid && editor.drawingUid !== armed.drawingUid)) return;
  if (editor.app.state?.activeTool?.type !== "freedraw") return;
  if (editor.app.state?.newElement) {
    if (attempt < 1) {
      const t = (env.win?.setTimeout ?? setTimeout)(() => {
        st.postTimers.delete(t);
        try { finishStroke(env, st, armed, storageFn, attempt + 1); } catch (error) { console.warn("[plexus] pen stroke pass failed", error); }
      }, 30);
      st.postTimers.add(t);
    }
    return;
  }
  const elements = env.all?.(editor.app) ?? editor.app.getSceneElementsIncludingDeleted?.() ?? [];
  const stroke = newestFreedraw(elements);
  if (!stroke || stroke.id === armed.before) return;
  const storage = storageFn();
  const pen = findPen(armed.penId, readCustomFrom(st, storage), readOverridesFrom(st, storage));
  if (!pen) return;
  const patch = postProcessStroke(stroke, pen);
  if (!patch || typeof env.apply !== "function") return;
  // captureUpdate: "NEVER" (undo: false) avoids pushing a second undo step on top of the stroke Excalidraw just drew.
  env.apply(editor, "Pen stroke", (cur) => replaceById(cur, new Map([[stroke.id, bump(stroke, patch)]])), { undo: false });
}

export function setup(env) {
  const st = stateFor(env);
  const timers = new Set();
  const later = (fn) => (env.win?.setTimeout ?? setTimeout)(fn, 0);
  const storage = () => { try { return env.win?.localStorage ?? null; } catch { return null; } };
  const check = () => {
    if (!st.stash) return;
    let editor = null;
    try { editor = env.editor(); } catch { /* no editor */ }
    if (!editor?.app || editor.app.state?.activeTool?.type === "freedraw") return;
    if (!st.stashUid || editor.drawingUid === st.stashUid) env.setAppState(editor, st.stash);
    st.stash = null;
    st.stashUid = null;
    st.current = null;
    stopPostWatch(env, st);
    announce(env);
  };
  const onPointerUp = () => {
    const armed = st.armed;
    if (armed) {
      st.armed = null;
      const t = later(() => {
        st.postTimers.delete(t);
        try { finishStroke(env, st, armed, storage); } catch (error) { console.warn("[plexus] pen stroke pass failed", error); }
      });
      st.postTimers.add(t);
    }
    if (!st.stash) return;
    const t = later(() => { timers.delete(t); try { check(); } catch (error) { console.warn("[plexus] pens restore failed", error); } });
    timers.add(t);
  };
  const onKeyUp = () => {
    if (!st.stash) return;
    const t = later(() => { timers.delete(t); try { check(); } catch (error) { console.warn("[plexus] pens restore failed", error); } });
    timers.add(t);
  };
  // "Pen mode on open": once per open, through appState only. Nothing is written to the drawing.
  const onOpen = (ed) => {
    const mode = String(env.settings?.().penOnOpen ?? "never");
    if (mode === "never") return;
    const win = env.win;
    const media = (q) => { try { return !!win?.matchMedia?.(q)?.matches; } catch { return false; } };
    const coarse = media("(pointer: coarse)") || media("(any-pointer: coarse)");
    const pen = Number(win?.navigator?.maxTouchPoints) > 0;
    if (!wantsPenOnOpen(mode, { coarse, pen })) return;
    if (ed.app?.state?.penMode) return;
    env.setAppState(ed, { penMode: true });
  };
  const onClose = () => {
    stopPostWatch(env, st);
    st.dialog?.close?.();
    st.dialog = null;
  };
  const removers = [
    env.listen(env.doc, "pointerup", onPointerUp, { capture: true }),
    env.listen(env.doc, "keyup", onKeyUp, { capture: true }),
    env.onEditorOpen?.(onOpen),
    env.onEditorClose?.(onClose),
  ].filter((r) => typeof r === "function");
  return () => {
    for (const r of removers) r();
    for (const t of timers) (env.win?.clearTimeout ?? clearTimeout)(t);
    timers.clear();
    stopPostWatch(env, st);
    st.dialog?.close?.();
    st.dialog = null;
  };
}

// Applies a preset and switches to the freehand tool. Keeps the pre-pen values in the per-env state so the pen can be undone.
function usePen(env, editor, preset, { quiet = false } = {}) {
  const st = stateFor(env);
  const same = st.stash && (!st.stashUid || st.stashUid === editor.drawingUid);
  const stash = same ? st.stash : takeStash(editor.app?.state);
  if (!env.setAppState(editor, appStatePatch(preset, stash))) return env.toast("Could not change the pen");
  if (!same) st.stashUid = editor.drawingUid ?? null;
  st.stash = stash;
  try { editor.app?.setActiveTool?.({ type: "freedraw" }); } catch { /* the style is set; the tool stays */ }
  if (st.current && st.current !== preset.id) st.previous = st.current;
  st.current = preset.id;
  syncPostWatch(env, st, preset);
  announce(env);
  if (!quiet) env.toast(`Pen: ${preset.label}`);
  return undefined;
}

// Puts the style back to what it was before the first pen. The tool stays as it is.
function restorePen(env, editor) {
  const st = stateFor(env);
  if (!st.stash || (st.stashUid && st.stashUid !== editor?.drawingUid)) return false;
  if (!env.setAppState(editor, st.stash)) return false;
  if (st.current) st.previous = st.current;
  st.current = null;
  st.stash = null;
  st.stashUid = null;
  stopPostWatch(env, st);
  announce(env);
  return true;
}

// What the tools dock and bottom toolbar need from this pack: the pen list, slots, active pen, apply, restore, edit and slot actions.
export function penControls(env, deps = {}) {
  const st = stateFor(env);
  const storage = () => { try { return deps.storage ?? env.win?.localStorage ?? null; } catch { return null; } };
  const customList = () => readCustomFrom(st, storage());
  const saveCustom = (next) => writeCustomTo(st, storage(), next);
  const overridesMap = () => readOverridesFrom(st, storage());
  const saveOverrides = (next) => writeOverridesTo(st, storage(), next);
  const listAll = () => allPens(customList(), overridesMap());

  const pickItems = (first) => {
    const all = listAll().map((p) => ({ id: p.id, label: p.label }));
    const at = all.findIndex((p) => p.id === first);
    return at > 0 ? [all[at], ...all.slice(0, at), ...all.slice(at + 1)] : all;
  };
  const active = (editor) => {
    if (!st.stash || !st.current) return null;
    if (editor?.app?.state?.activeTool?.type !== "freedraw") return null;
    if (st.stashUid && editor.drawingUid && st.stashUid !== editor.drawingUid) return null;
    return st.current;
  };
  const openPicker = async (editor, preselect) => {
    const chosen = await env.pick({ title: "Pen preset", items: pickItems(preselect) });
    const preset = chosen ? findPen(chosen.id, customList(), overridesMap()) : null;
    if (preset && editor) usePen(env, editor, preset);
  };
  const saveEdited = (editor, draft) => {
    if (isBuiltinPen(draft.id)) {
      saveOverrides(mergeOverride(overridesMap(), draft));
    } else {
      saveCustom(mergeCustom(customList(), draft));
    }
    const fresh = findPen(draft.id, customList(), overridesMap());
    if (fresh && editor && active(editor) === draft.id) usePen(env, editor, fresh, { quiet: true });
    else announce(env);
    env.toast(`Saved pen ${draft.label}`);
  };
  const resetBuiltin = (editor, penId) => {
    if (!isBuiltinPen(penId)) return;
    saveOverrides(clearOverride(overridesMap(), penId));
    const fresh = findPen(penId, customList(), overridesMap());
    if (fresh && editor && active(editor) === penId) usePen(env, editor, fresh, { quiet: true });
    else announce(env);
    env.toast(`Reset pen ${fresh?.label ?? penId}`);
  };
  const editPen = async (editor, penId) => {
    let targetId = penId;
    if (!targetId) {
      const chosen = await env.pick({ title: "Edit pen", items: pickItems(active(editor)) });
      if (!chosen) return;
      targetId = chosen.id;
    }
    const pen = findPen(targetId, customList(), overridesMap());
    if (!pen) return env.toast("Pen not found");
    const builtin = isBuiltinPen(pen.id);
    if (env.scripted?.() || !env.doc?.createElement || !env.doc?.body) {
      const values = await env.form({
        title: "Edit pen",
        submitLabel: "Save",
        fields: [
          { key: "name", label: "Name", type: "text", value: pen.label },
          { key: "colour", label: "Colour", type: "text", value: pen.color ?? "", hint: "Blank keeps the current ink, or a colour like #e03131" },
          { key: "width", label: "Stroke width", type: "number", value: pen.strokeWidth, min: 0.5, max: 40, step: 0.5 },
          { key: "opacity", label: "Opacity (%)", type: "number", value: pen.opacity, min: 0, max: 100, step: 5 },
          { key: "strokeStyle", label: "Stroke style", type: "select", value: strokeStyleOf(pen.strokeStyle), options: STROKE_STYLES.map((v) => ({ value: v, label: v })) },
          { key: "taper", label: "Taper", type: "select", value: taperOf(pen.taper), options: TAPER_PROFILES.map((v) => ({ value: v, label: v })) },
          { key: "smooth", label: "Smooth strokes", type: "select", value: smoothOf(pen.smooth), options: SMOOTH_MODES.map((v) => ({ value: v, label: v })) },
          { key: "streamline", label: "Steadiness", type: "number", value: streamlineOf(pen.streamline), min: 0, max: 1, step: 0.05, hint: "0 off, 1 steadiest" },
          { key: "easing", label: "Pressure curve", type: "select", value: easingOf(pen.easing), options: EASINGS.map((v) => ({ value: v, label: v })) },
        ],
      });
      if (!values) return;
      const name = String(values.name ?? "").trim();
      if (!name) return env.toast("Give the pen a name");
      if (clashesBuiltin(name, builtin ? pen.id : null)) return env.toast("That name belongs to a built-in pen");
      const colourText = String(values.colour ?? "").trim();
      if (colourText && !/^#[0-9a-fA-F]{3,8}$/.test(colourText)) return env.toast("Use a colour like #e03131, or leave it blank");
      saveEdited(editor, {
        id: pen.id,
        label: name,
        strokeWidth: Number(values.width),
        opacity: Number(values.opacity),
        color: colourText || null,
        strokeStyle: strokeStyleOf(values.strokeStyle),
        taper: taperOf(values.taper),
        smooth: smoothOf(values.smooth),
        streamline: streamlineOf(values.streamline),
        easing: easingOf(values.easing),
      });
      return;
    }
    return new Promise((resolve) => {
      st.dialog = openPenDialog({
        doc: env.doc,
        pen,
        isBuiltin: builtin,
        onSave: (draft) => saveEdited(editor, { streamline: pen.streamline, easing: pen.easing, ...draft }),
        onReset: builtin ? (idToReset) => resetBuiltin(editor, idToReset) : undefined,
        onClose: () => { st.dialog = null; resolve(); },
      });
      if (!st.dialog) resolve();
    });
  };

  const currentSlotIds = () => parseToolbarPens(env.settings?.()?.toolbarPens, MAX_TOOLBAR_PENS);
  const saveSlotIds = async (ids) => {
    const serialized = serializeToolbarPens(ids, MAX_TOOLBAR_PENS);
    if (typeof env.setSetting === "function") await env.setSetting("toolbarPens", serialized);
    announce(env);
    return serialized;
  };
  const changeSlot = async (_editor, oldPenId) => {
    const chosen = await env.pick({ title: "Change toolbar pen", items: pickItems(oldPenId) });
    if (!chosen || chosen.id === oldPenId) return;
    await saveSlotIds(replaceToolbarPen(currentSlotIds(), oldPenId, chosen.id, MAX_TOOLBAR_PENS));
    env.toast(`Toolbar slot set to ${chosen.label}`);
  };
  const removeSlot = async (penId) => {
    const before = currentSlotIds();
    const next = removeToolbarPen(before, penId);
    if (next.length === before.length) return;
    await saveSlotIds(next);
    env.toast("Removed pen from toolbar");
  };
  const addSlot = async () => {
    const cur = currentSlotIds();
    if (cur.length >= MAX_TOOLBAR_PENS) return env.toast(`Toolbar already has ${MAX_TOOLBAR_PENS} pens`);
    const available = listAll().filter((p) => !cur.includes(p.id)).map((p) => ({ id: p.id, label: p.label }));
    if (!available.length) return env.toast("Every pen is already on the toolbar");
    const chosen = await env.pick({ title: "Add pen to toolbar", items: available });
    if (!chosen) return;
    const res = addToolbarPen(cur, chosen.id, MAX_TOOLBAR_PENS);
    if (!res.added) return;
    await saveSlotIds(res.ids);
    env.toast(`Added ${chosen.label} to toolbar`);
  };

  return {
    pens: listAll,
    active,
    openPicker,
    apply(editor, penId, opts) {
      const preset = findPen(penId, customList(), overridesMap());
      if (!preset || !editor) return false;
      usePen(env, editor, preset, { quiet: true, ...opts });
      return true;
    },
    restore: (editor) => restorePen(env, editor),
    toolbarSlots: () => planToolbarPens(env.settings?.()?.toolbarPens, listAll(), { max: MAX_TOOLBAR_PENS }),
    editPen,
    changeSlot,
    removeSlot,
    addSlot,
    // A custom pen opens its quick settings form; a built-in pen opens the pen list with that pen first.
    async settings(editor, penId) {
      const custom = customList();
      const mine = custom.find((p) => p.id === penId);
      if (!mine) return openPicker(editor, penId);
      const values = await env.form({
        title: "Pen settings",
        submitLabel: "Save",
        fields: [
          { key: "name", label: "Name", type: "text", value: mine.label },
          { key: "width", label: "Stroke width", type: "number", value: mine.strokeWidth, min: 0.5, max: 40, step: 0.5 },
          { key: "opacity", label: "Opacity (percent)", type: "number", value: mine.opacity, min: 0, max: 100, step: 5 },
          { key: "colour", label: "Colour", type: "text", value: mine.color ?? "", hint: "Blank keeps the current ink, or a colour like #e03131" },
        ],
      });
      if (!values) return;
      const name = String(values.name ?? "").trim();
      if (!name) return env.toast("Give the pen a name");
      if (name.toLowerCase() !== mine.label.toLowerCase() && clashesBuiltin(name)) return env.toast("That name belongs to a built-in pen");
      const colourText = String(values.colour ?? "").trim();
      if (colourText && !/^#[0-9a-fA-F]{3,8}$/.test(colourText)) return env.toast("Use a colour like #e03131, or leave it blank");
      const next = { ...mine, label: name, strokeWidth: Number(values.width), opacity: Number(values.opacity), color: colourText || null };
      saveCustom(mergeCustom(custom, next));
      const fresh = findPen(penId, customList(), overridesMap());
      if (fresh && editor && active(editor) === penId) usePen(env, editor, fresh, { quiet: true });
      else announce(env);
      env.toast(`Saved pen ${name}`);
    },
  };
}

export function commands(env, deps = {}) {
  const storage = () => { try { return deps.storage ?? env.win?.localStorage ?? null; } catch { return null; } };
  let custom = [];
  let overrides = {};
  try { const raw = storage()?.getItem(STORAGE_KEY); if (raw) custom = parseStored(raw); } catch { /* memory only */ }
  try { const raw = storage()?.getItem(OVERRIDES_STORAGE_KEY); if (raw) overrides = parseOverrides(raw); } catch { /* memory only */ }
  const st = stateFor(env);

  const persist = () => { try { storage()?.setItem(STORAGE_KEY, serialize(custom)); } catch { /* memory only */ } };
  const persistOverrides = () => { try { storage()?.setItem(OVERRIDES_STORAGE_KEY, serializeOverrides(overrides)); } catch { /* memory only */ } };
  const items = () => allPens(custom, overrides).map((p) => ({ id: p.id, label: p.label }));

  const use = (editor, preset) => usePen(env, editor, preset);
  st.getCustom = () => custom;
  st.setCustom = (next) => { custom = next; persist(); };
  st.getOverrides = () => overrides;
  st.setOverrides = (next) => { overrides = next; persistOverrides(); };

  const controls = penControls(env, deps);

  const direct = (rowId, label, presetId, keywords, hint) => ({
    id: rowId, label, keywords, when: "any", hint,
    run: () => {
      const editor = env.need();
      if (!editor) return;
      const preset = findPen(presetId, custom, overrides);
      if (preset) use(editor, preset);
    },
  });

  return [
    {
      id: "preset",
      label: "Pen preset…",
      keywords: ["pen", "brush", "pencil", "freedraw", "draw", "marker", "style"],
      when: "any",
      hint: "Picks a pen style and switches to freehand",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const chosen = await env.pick({ title: "Pen preset", items: items() });
        const preset = chosen ? findPen(chosen.id, custom, overrides) : null;
        if (preset) use(editor, preset);
      },
    },
    direct("highlighter", "Highlighter pen", "highlighter", ["yellow", "translucent", "freedraw", "draw"], "Wide translucent pen for marking text"),
    direct("fine", "Fine liner pen", "fine", ["thin", "freedraw", "draw", "line"], "Thin pen for detail"),
    direct("marker", "Marker pen", "marker", ["thick", "freedraw", "draw", "bold"], "Thick pen for bold strokes"),
    {
      id: "last",
      label: "Previous pen",
      keywords: ["back", "switch", "last pen", "freedraw"],
      when: "any",
      hint: "Switches back to the pen you used before",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const preset = st.previous ? findPen(st.previous, custom, overrides) : null;
        if (!preset) return env.toast("No earlier pen yet");
        use(editor, preset);
        return undefined;
      },
    },
    {
      id: "pen-mode",
      label: "Pen mode",
      keywords: ["stylus", "touch", "palm", "tablet", "toggle"],
      when: "any",
      hint: "Stops touch from drawing while you use a stylus",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const on = !editor.app?.state?.penMode;
        if (!env.setAppState(editor, { penMode: on })) return env.toast("Could not change pen mode");
        env.toast(on ? "Pen mode on" : "Pen mode off");
        return undefined;
      },
    },
    {
      id: "restyle",
      label: "Pen preset to selection…",
      keywords: ["apply", "freedraw", "stroke", "restyle", "width", "opacity"],
      when: { min: 1, types: ["freedraw"] },
      hint: "Applies a pen style to the selected strokes",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const strokes = env.selected(editor.app, { groups: true, boundText: false }).filter((el) => el.type === "freedraw" && !el.locked);
        if (!strokes.length) return env.toast("Select a freehand stroke first");
        const chosen = await env.pick({ title: "Apply pen preset", items: items() });
        const preset = chosen ? findPen(chosen.id, custom, overrides) : null;
        if (!preset) return;
        const ids = new Set(strokes.map((s) => s.id));
        const ok = env.apply(editor, "Pen preset to selection", (cur) =>
          replaceById(cur, new Map(cur.filter((el) => ids.has(el.id)).map((el) => [el.id, bump(el, strokePatch(el, preset) ?? {})]))), { select: [...ids] });
        if (ok !== false) env.toast(`Restyled ${ids.size} ${ids.size === 1 ? "stroke" : "strokes"}`);
      },
    },
    {
      id: "save",
      label: "Pen from current style…",
      keywords: ["custom", "save", "new pen", "preset", "store"],
      when: "any",
      hint: "Saves the current stroke style as a named pen",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const values = await env.form({
          title: "Save pen",
          submitLabel: "Save",
          fields: [{ key: "name", label: "Name", type: "text", value: lastName.get("name") ?? `Pen ${custom.length + 1}`, hint: "Uses the current stroke width, opacity and colour" }],
        });
        if (!values) return;
        const name = String(values.name ?? "").trim();
        if (!name) return env.toast("Give the pen a name");
        if (clashesBuiltin(name)) return env.toast("That name belongs to a built-in pen");
        const preset = presetFromState(editor.app?.state, name);
        if (!preset) return env.toast("Give the pen a name");
        lastName.set("name", name);
        custom = mergeCustom(custom, preset);
        persist();
        announce(env);
        env.toast(`Saved pen ${preset.label}`);
        return undefined;
      },
    },
    {
      id: "forget",
      label: "Remove custom pen…",
      keywords: ["delete", "forget", "custom", "preset"],
      when: "any",
      hint: "Deletes one of your saved pens",
      run: async () => {
        if (!custom.length) return env.toast("No custom pens saved");
        const chosen = await env.pick({ title: "Remove pen", items: custom.map((p) => ({ id: p.id, label: p.label })) });
        if (!chosen) return;
        custom = removeCustom(custom, chosen.id);
        persist();
        // Drop the deleted pen from toolbar-pens if it was pinned there.
        const curSlots = parseToolbarPens(env.settings?.()?.toolbarPens, MAX_TOOLBAR_PENS);
        if (curSlots.includes(chosen.id) && typeof env.setSetting === "function") {
          await env.setSetting("toolbarPens", serializeToolbarPens(removeToolbarPen(curSlots, chosen.id), MAX_TOOLBAR_PENS));
        }
        announce(env);
        env.toast(`Removed pen ${chosen.label}`);
        return undefined;
      },
    },
    {
      id: "edit",
      label: "Edit pen…",
      keywords: ["pen", "configure", "taper", "smooth", "colour", "color", "width", "style", "dialog"],
      when: "any",
      hint: "Edits a pen's colour, width, taper, smoothing and steadiness",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        await controls.editPen(editor);
      },
    },
    {
      id: "toolbar-add",
      label: "Add pen to toolbar…",
      keywords: ["pen", "toolbar", "slot", "bar", "pin"],
      when: "any",
      hint: "Adds a pen slot to the bottom toolbar",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        await controls.addSlot(editor);
      },
    },
  ];
}
