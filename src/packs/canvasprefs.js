// Canvas preferences pack: double-click text switch, canvas right-click menu switch, reversed wheel zoom, zoom limits,
// refit on resize (off, only while the view is unchanged, or always), the input device (mouse wheel zoom, middle-button
// drag zoom; the gestures pack acts on them), a fit zoom limit, a canvas theme that follows Roam while a drawing is open, and a toolbar tint taken from the scene background. It writes no scene elements and makes no undo steps.
// setup(env) installs five capture listeners on the document (dblclick, contextmenu, wheel, pointerup, keydown). Each one
// returns after a single cheap test (event target, key or modifier) unless its setting is switched on. Settings are read
// through a 250 ms cache, so a busy wheel never rebuilds the whole settings object.
// While a drawing is open, one MutationObserver watches the class attribute of body and html (no subtree), and only the
// theme follow setting acts on it. It is disconnected when the drawing closes.
// The commands change a setting through env.setSetting when the host offers it. Without it the value lives until Roam reloads.
import { clampZoomPatch, fitZoomFactor, invertedWheelPatch, limitsAreNative, shouldRefit, themeFlip, tintModeOf, tintVars, viewOf, TINT_VARS } from "../model/canvas-prefs-tools.js";
import { elementsAtPoint } from "../model/hit-tools.js";
import { viewportToScene } from "../model/scene.js";
import { fitToContent } from "../host/canvas-prefs.js";
import { isHostDark, resetThemeMemo } from "../host/theme.js";
import { setupMidpointSnap, toggleBinding } from "../model/midpoint-snap.js";

export const id = "canvasprefs";
export const group = "Canvas";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const CACHE_MS = 250;
const RESIZE_MS = 150;
const CLAMP_MS = 60;
const BASE_MS = 200;
const PICK_TOLERANCE_PX = 8;
const ZOOM_CODES = new Set(["Equal", "Minus", "Digit0", "Digit1", "Digit2", "Digit3", "NumpadAdd", "NumpadSubtract", "Numpad0"]);

const SETTING_ID = {
  zoomMin: "zoom-min", zoomMax: "zoom-max", fitOnResize: "fit-on-resize", dynamicStyle: "dynamic-style",
  fitOnResizeMode: "fit-on-resize-mode", inputDevice: "input-device", middleDragZoom: "middle-drag-zoom",
  midpointSnap: "midpoint-snap",
};
export const FIT_MODES = Object.freeze(["off", "unchanged", "always"]);
export const INPUT_DEVICES = Object.freeze(["auto", "mouse", "trackpad"]);
const FIT_LABELS = { off: "off", unchanged: "while the view is unchanged", always: "always" };
const DEVICE_LABELS = { auto: "Detect each scroll", mouse: "Mouse: the wheel zooms", trackpad: "Trackpad: the wheel scrolls" };
const overrides = {};
const last = { zoom: { min: 10, max: 3000 } };
let invalidate = () => {};
let refreshNow = () => {};

const flag = (v, fallback) => (v === undefined || v === null ? fallback : v !== false && v !== "false");
const onCanvas = (target) => {
  try { return !!target?.matches?.(CANVAS); } catch { return false; }
};

// Fit on resize as one of FIT_MODES. A stored mode wins; without one the older on/off switch reads as "unchanged" or "off".
export function fitModeOf(mode, legacy) {
  return FIT_MODES.includes(mode) ? mode : flag(legacy, false) ? "unchanged" : "off";
}
export const inputDeviceOf = (v) => (INPUT_DEVICES.includes(v) ? v : "trackpad");

// Input device prefs for the gestures pack. Session overrides from "Input device…" win over the settings.
export function inputPrefs(env) {
  const s = (typeof env?.settings === "function" ? env.settings() : null) ?? {};
  const pick = (key, value) => (key in overrides ? overrides[key] : value);
  return { inputDevice: inputDeviceOf(pick("inputDevice", s.inputDevice)), middleDragZoom: flag(pick("middleDragZoom", s.middleDragZoom), false) };
}

function readPrefs(env) {
  const s = (typeof env.settings === "function" ? env.settings() : null) ?? {};
  const pick = (key, value) => (key in overrides ? overrides[key] : value);
  const fitOnResizeMode = fitModeOf(pick("fitOnResizeMode", s.fitOnResizeMode), pick("fitOnResize", flag(s.fitOnResize, false)));
  return {
    fitOnResizeMode,
    dblclickText: flag(s.dblclickText, true),
    canvasMenu: flag(s.canvasMenu, true),
    wheelInvert: flag(s.wheelInvert, false),
    fitOnResize: fitOnResizeMode !== "off",
    zoomMin: Number(pick("zoomMin", s.zoomMin ?? 10)),
    zoomMax: Number(pick("zoomMax", s.zoomMax ?? 3000)),
    dynamicStyle: tintModeOf(pick("dynamicStyle", s.dynamicStyle ?? "none")),
    themeFollow: flag(s.themeFollow, true),
    fitOnOpen: s.fitOnOpen === true || s.fitOnOpen === "true",
    fitZoomMax: fitZoomFactor(s.fitZoomMax ?? 100),
  };
}

// Changes a setting for good when the host can, else for this session. Returns true when it was saved.
async function persist(env, key, value) {
  let saved = false;
  if (typeof env.setSetting === "function") {
    try { saved = (await env.setSetting(SETTING_ID[key], typeof value === "number" ? String(value) : value)) !== false; } catch { saved = false; }
  }
  if (saved) delete overrides[key];
  else overrides[key] = value;
  invalidate();
  return saved;
}

export function resetSessionOverrides() {
  for (const key of Object.keys(overrides)) delete overrides[key];
}

const sessionNote =(saved) => (saved ? "" : " until Roam reloads");

export function commands(env) {
  return [
    {
      id: "zoom-limits",
      label: "Zoom limits…",
      keywords: ["zoom", "minimum", "maximum", "smallest", "largest", "clamp"],
      when: "any",
      hint: "Sets the smallest and largest zoom",
      run: async () => {
        const p = readPrefs(env);
        const values = await env.form({
          title: "Zoom limits",
          submitLabel: "Apply",
          fields: [
            { key: "min", label: "Smallest zoom (%)", type: "number", value: Number.isFinite(p.zoomMin) ? p.zoomMin : last.zoom.min, min: 10, max: 100 },
            { key: "max", label: "Largest zoom (%)", type: "number", value: Number.isFinite(p.zoomMax) ? p.zoomMax : last.zoom.max, min: 100, max: 3000 },
          ],
        });
        if (!values) return;
        const min = Math.round(Number(values.min));
        const max = Math.round(Number(values.max));
        if (!Number.isFinite(min) || !Number.isFinite(max) || min < 10 || min > 100 || max < 100 || max > 3000) {
          env.toast("Smallest is 10 to 100, largest is 100 to 3000");
          return;
        }
        last.zoom = { min, max };
        const savedMin = await persist(env, "zoomMin", min);
        const savedMax = await persist(env, "zoomMax", max);
        const ed = env.editor();
        const patch = ed ? clampZoomPatch(ed.app.state, min, max) : null;
        if (patch) env.setAppState(ed, patch);
        env.toast(`Zoom limits: ${min}% to ${max}%${sessionNote(savedMin && savedMax)}`);
      },
    },
    {
      id: "fit-on-resize",
      label: "Toggle fit on resize",
      keywords: ["fit", "refit", "window", "sidebar", "resize"],
      when: "any",
      hint: "Refits the drawing when its window changes size",
      run: async () => {
        const next = !readPrefs(env).fitOnResize;
        const stored = env.settings?.()?.fitOnResizeMode;
        delete overrides.fitOnResizeMode;
        const saved = await persist(env, "fitOnResize", next);
        if (FIT_MODES.includes(stored)) await persist(env, "fitOnResizeMode", next ? "unchanged" : "off");
        env.toast(`Fit on resize: ${next ? "on" : "off"}${sessionNote(saved)}`);
      },
    },
    {
      id: "canvas-tint",
      label: "Canvas tint…",
      keywords: ["colour", "color", "toolbar", "background", "theme", "grey", "gray"],
      when: "any",
      hint: "Tints the toolbar from the canvas colour",
      run: async () => {
        const p = readPrefs(env);
        const values = await env.form({
          title: "Canvas tint",
          submitLabel: "Apply",
          fields: [
            {
              key: "mode", label: "Tint the toolbar", type: "select", value: p.dynamicStyle,
              options: [{ value: "none", label: "Off" }, { value: "colourful", label: "Colourful" }, { value: "grey", label: "Grey" }],
            },
          ],
        });
        if (!values) return;
        const mode = tintModeOf(values.mode);
        const saved = await persist(env, "dynamicStyle", mode);
        refreshNow();
        env.toast(`Canvas tint: ${mode === "none" ? "off" : mode}${sessionNote(saved)}`);
      },
    },
    {
      id: "fit-on-resize-mode",
      label: "Fit on resize…",
      keywords: ["fit", "refit", "window", "sidebar", "resize", "always", "unchanged"],
      when: "any",
      hint: "Choose when the drawing refits after a resize",
      run: async () => {
        const p = readPrefs(env);
        const values = await env.form({
          title: "Fit on resize",
          submitLabel: "Apply",
          fields: [{
            key: "mode", label: "Refit the drawing", type: "select", value: p.fitOnResizeMode,
            options: [{ value: "off", label: "Never" }, { value: "unchanged", label: "Only if I have not panned or zoomed" }, { value: "always", label: "Always" }],
          }],
        });
        if (!values) return;
        const mode = fitModeOf(values.mode, false);
        const saved = await persist(env, "fitOnResizeMode", mode);
        env.toast(`Fit on resize: ${FIT_LABELS[mode]}${sessionNote(saved)}`);
      },
    },
    {
      id: "input-device",
      label: "Input device…",
      keywords: ["mouse", "trackpad", "touchpad", "wheel", "scroll", "middle", "button", "zoom", "pan"],
      when: "any",
      hint: "Mouse or trackpad wheel, and middle-button zoom",
      run: async () => {
        const p = inputPrefs(env);
        const values = await env.form({
          title: "Input device",
          submitLabel: "Apply",
          fields: [
            {
              key: "device", label: "Plain wheel", type: "select", value: p.inputDevice,
              options: INPUT_DEVICES.map((v) => ({ value: v, label: DEVICE_LABELS[v] })),
            },
            { key: "middle", label: "Middle button drag zooms (up zooms in)", type: "checkbox", value: p.middleDragZoom },
          ],
        });
        if (!values) return;
        const device = inputDeviceOf(values.device);
        const middle = !!values.middle;
        const savedDevice = await persist(env, "inputDevice", device);
        const savedMiddle = await persist(env, "middleDragZoom", middle);
        env.toast(`Input: ${device}${middle ? ", middle drag zooms" : ""}${sessionNote(savedDevice && savedMiddle)}`);
      },
    },
    {
      id: "arrow-binding",
      label: "Toggle arrow binding",
      keywords: ["arrow", "bind", "binding", "snap", "connect"],
      when: "any",
      hint: "Turns arrow binding on or off and remembers it",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const storage = env.doc?.defaultView?.localStorage;
        const next = toggleBinding(ed.app, storage);
        if (next === null) return env.toast("Could not change arrow binding", { kind: "error" });
        env.toast(`Arrow binding: ${next ? "on" : "off"}`);
      },
    },
    {
      id: "midpoint-snap",
      label: "Snap arrows to midpoints",
      keywords: ["arrow", "midpoint", "snap", "binding", "center", "edge"],
      when: "any",
      hint: "Snaps bound arrow ends to the middle of the shape face",
      run: async () => {
        const s = (typeof env.settings === "function" ? env.settings() : null) ?? {};
        const cur = "midpointSnap" in overrides ? !!overrides.midpointSnap : flag(s.midpointSnap, false);
        const next = !cur;
        const saved = await persist(env, "midpointSnap", next);
        env.toast(`Midpoint snapping: ${next ? "on" : "off"}${sessionNote(saved)}`);
      },
    },
  ];
}

export function setup(env) {
  const win = env.win ?? env.doc?.defaultView ?? globalThis;
  const clock = () => (typeof env.now === "function" ? env.now() : Date.now());
  let cache = null;
  const prefs = () => {
    const t = clock();
    if (cache && t - cache.at < CACHE_MS) return cache.value;
    cache = { at: t, value: readPrefs(env) };
    return cache.value;
  };
  invalidate = () => { cache = null; };

  let clampTimer = null;
  let tint = null;
  let tintTimer = null;
  let session = null;
  let themeWatch = null;
  const timers = new Set();
  const later = (fn, ms) => {
    const set = typeof win.setTimeout === "function" ? win.setTimeout.bind(win) : globalThis.setTimeout;
    const handle = set(() => { timers.delete(handle); fn(); }, ms);
    timers.add(handle);
    return handle;
  };
  const clear = (handle) => (typeof win.clearTimeout === "function" ? win.clearTimeout(handle) : globalThis.clearTimeout(handle));
  const cancel = (handle) => {
    if (handle == null) return;
    clear(handle);
    timers.delete(handle);
  };

  const runClamp = () => {
    clampTimer = null;
    const p = prefs();
    if (limitsAreNative(p.zoomMin, p.zoomMax)) return;
    const ed = env.editor();
    if (!ed) return;
    const patch = clampZoomPatch(ed.app.state, p.zoomMin, p.zoomMax);
    if (patch) env.setAppState(ed, patch);
  };
  const scheduleClamp = () => {
    cancel(clampTimer);
    clampTimer = later(runClamp, CLAMP_MS);
  };

  const clearTint = () => {
    if (!tint) return;
    for (const name of tint.names) {
      try { tint.el.style.removeProperty(name); } catch { /* node already gone */ }
    }
    tint = null;
  };
  const applyTint = () => {
    tintTimer = null;
    const mode = prefs().dynamicStyle;
    const ed = env.editor();
    if (mode === "none" || !ed) { clearTint(); return; }
    const st = ed.app?.state ?? {};
    const key = `${mode}|${st.viewBackgroundColor}|${st.theme}`;
    if (tint && tint.key === key) return;
    const vars = tintVars(st.viewBackgroundColor, mode, { dark: st.theme === "dark" });
    clearTint();
    if (!vars) return;
    const el = ed.el?.querySelector?.(".excalidraw") ?? ed.el?.closest?.(".excalidraw") ?? ed.el;
    if (!el?.style?.setProperty) return;
    for (const name of TINT_VARS) el.style.setProperty(name, vars[name]);
    tint = { el, key, names: [...TINT_VARS] };
  };
  const scheduleTint = () => {
    cancel(tintTimer);
    tintTimer = later(applyTint, CLAMP_MS);
  };
  refreshNow = () => { invalidate(); applyTint(); };

  const onDblClick = (e) => {
    if (!onCanvas(e.target)) return;
    if (prefs().dblclickText) return;
    const ed = env.editor();
    if (!ed) return;
    const state = ed.app.state ?? {};
    const zoom = (typeof state.zoom === "number" ? state.zoom : state.zoom?.value) || 1;
    const p = viewportToScene({ x: e.clientX, y: e.clientY, appState: state });
    if (elementsAtPoint(env.live(ed.app), [p.x, p.y], PICK_TOLERANCE_PX / zoom).length) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onContextMenu = (e) => {
    if (!onCanvas(e.target)) return;
    if (prefs().canvasMenu) return;
    if (!env.editor()) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onWheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    if (!onCanvas(e.target)) return;
    const p = prefs();
    const clampOn = !limitsAreNative(p.zoomMin, p.zoomMax);
    if (!p.wheelInvert && !clampOn) return;
    const ed = env.editor();
    if (!ed) return;
    if (!p.wheelInvert) { scheduleClamp(); return; }
    const dy = (Number(e.deltaY) || 0) * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1);
    if (!dy) return;
    const patch = invertedWheelPatch(ed.app.state, e.clientX, e.clientY, dy, { minPct: p.zoomMin, maxPct: p.zoomMax });
    if (patch) env.setAppState(ed, patch);
    e.preventDefault();
    e.stopPropagation();
  };

  const onPointerUp = (e) => {
    const t = e.target;
    const p = prefs();
    const clampOn = !limitsAreNative(p.zoomMin, p.zoomMax);
    const tintOn = p.dynamicStyle !== "none" || !!tint;
    if (!clampOn && !tintOn) return;
    let inside = false;
    try { inside = !!t?.closest?.(".excalidraw"); } catch { inside = false; }
    if (!inside) return;
    if (clampOn) scheduleClamp();
    if (tintOn) scheduleTint();
  };

  const onKey = (e) => {
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey) return;
    if (!ZOOM_CODES.has(e.code)) return;
    const p = prefs();
    if (limitsAreNative(p.zoomMin, p.zoomMax)) return;
    if (!env.editor()) return;
    scheduleClamp();
  };

  const closeSession = () => {
    if (!session) return;
    try { session.ro?.disconnect?.(); } catch { /* already gone */ }
    try { session.stopMidpoint?.(); } catch { /* already gone */ }
    cancel(session.resizeTimer);
    cancel(session.baseTimer);
    session = null;
  };

  const closeThemeWatch = () => {
    if (!themeWatch) return;
    try { themeWatch.mo?.disconnect?.(); } catch { /* already gone */ }
    cancel(themeWatch.timer);
    themeWatch = null;
  };
  const classSig = () => `${env.doc?.documentElement?.className ?? ""}|${env.doc?.body?.className ?? ""}`;
  const onHostClass = (mine) => {
    if (themeWatch !== mine) return;
    const sig = classSig();
    if (sig === mine.sig) return;
    mine.sig = sig;
    cancel(mine.timer);
    mine.timer = later(() => {
      mine.timer = null;
      if (themeWatch !== mine) return;
      resetThemeMemo();
      const nowDark = isHostDark(env.doc);
      const lastDark = mine.dark;
      mine.dark = nowDark;
      const cur = env.editor();
      if (!cur || cur.app !== mine.ed.app) return;
      const want = themeFlip({ enabled: prefs().themeFollow, lastDark, nowDark, appTheme: cur.app.state?.theme });
      if (want) env.setAppState(cur, { theme: want });
    }, CLAMP_MS);
  };
  const openThemeWatch = (ed) => {
    closeThemeWatch();
    const MO = win.MutationObserver;
    if (typeof MO !== "function") return;
    const mine = { ed, mo: null, sig: classSig(), dark: isHostDark(env.doc), timer: null };
    try {
      mine.mo = new MO(() => onHostClass(mine));
      for (const node of [env.doc?.documentElement, env.doc?.body]) if (node) mine.mo.observe(node, { attributes: true, attributeFilter: ["class"] });
    } catch (error) { console.warn("[plexus] theme observer failed", error); mine.mo = null; }
    themeWatch = mine;
  };

  const onResize = (mine) => {
    if (session !== mine) return;
    if (mine.first) { mine.first = false; return; }
    if (prefs().fitOnResizeMode === "off") return;
    cancel(mine.resizeTimer);
    mine.resizeTimer = later(() => {
      mine.resizeTimer = null;
      if (session !== mine) return;
      const cur = env.editor();
      if (!cur || cur.app !== mine.ed.app) return;
      const mode = prefs().fitOnResizeMode;
      if (mode === "off" || (mode !== "always" && !shouldRefit({ enabled: true, base: mine.base, state: cur.app.state }))) return;
      if (!fitToContent(cur.app, { maxZoom: prefs().fitZoomMax })) return;
      mine.base = null;
      cancel(mine.baseTimer);
      mine.baseTimer = later(() => {
        const again = env.editor();
        if (session !== mine || !again || again.app !== mine.ed.app) return;
        mine.base = viewOf(again.app.state);
        runClamp();
      }, CLAMP_MS);
    }, RESIZE_MS);
  };

  const onOpen = (ed) => {
    closeSession();
    const mine = { ed, base: null, first: true, ro: null, stopMidpoint: null, resizeTimer: null, baseTimer: null };
    session = mine;
    mine.baseTimer = later(() => { if (session === mine) mine.base = viewOf(ed.app?.state); }, BASE_MS);
    const RO = win.ResizeObserver;
    if (typeof RO === "function" && ed.el && typeof ed.el === "object") {
      try {
        mine.ro = new RO(() => onResize(mine));
        mine.ro.observe(ed.el);
      } catch (error) { console.warn("[plexus] resize observer failed", error); mine.ro = null; }
    }
    const store = (() => { try { return win?.localStorage ?? null; } catch { return null; } })();
    mine.stopMidpoint = setupMidpointSnap(env, {
      getApi: () => ed?.app ?? null,
      enabled: () => {
        const s = (typeof env.settings === "function" ? env.settings() : null) ?? {};
        return "midpointSnap" in overrides ? !!overrides.midpointSnap : flag(s.midpointSnap, false);
      },
      storage: store,
    });
    const p = prefs();
    if (p.fitOnOpen && env.live(ed.app).length) fitToContent(ed.app, { maxZoom: p.fitZoomMax });
    if (!limitsAreNative(p.zoomMin, p.zoomMax)) scheduleClamp();
    if (p.dynamicStyle !== "none") scheduleTint();
    openThemeWatch(ed);
  };
  const onClose = () => { closeSession(); closeThemeWatch(); clearTint(); cancel(clampTimer); cancel(tintTimer); };

  const offs = [
    env.listen(env.doc, "dblclick", onDblClick, { capture: true }),
    env.listen(env.doc, "contextmenu", onContextMenu, { capture: true }),
    env.listen(env.doc, "wheel", onWheel, { capture: true, passive: false }),
    env.listen(env.doc, "pointerup", onPointerUp, { capture: true }),
    env.listen(env.doc, "keydown", onKey, { capture: true }),
    env.onEditorOpen?.(onOpen),
    env.onEditorClose?.(onClose),
  ].filter((off) => typeof off === "function");

  return () => {
    for (const off of offs) off();
    closeSession();
    closeThemeWatch();
    clearTint();
    for (const handle of [...timers]) clear(handle);
    timers.clear();
    clampTimer = null;
    tintTimer = null;
    invalidate = () => {};
    refreshNow = () => {};
  };
}
