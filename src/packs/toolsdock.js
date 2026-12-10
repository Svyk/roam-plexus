// Tools dock: a small draggable island inside the open drawing with the pinned commands and a strip of pens (SCR-05,
// CMD-132 to CMD-135). Pins come from the command list (Alt+Enter on a row). Pen clicks follow the upstream rules:
// a click applies the pen and switches to freehand, a click on the active pen puts the style back, a second click
// within 500 ms opens the pen's settings. The dock never takes focus. Position and the minimised flag stay on this
// device in localStorage. It shares one selection subscription with the selection bar and does nothing while idle.
import { selectionSummary } from "../model/command-rank.js";
import { PIN_CAP, parsePins } from "../model/selection-bar-tools.js";
import {
  DOCK_STORAGE_KEY, PEN_STRIP, assignGlyphs, clampPosition, defaultPosition, dockModeOf, dockVisible, nextDockMode, parseStored, penClick,
  penStrip, penSwatch, penTitle, pinRows, pinState, pinTitle, repin, serializeStored, unpin,
} from "../model/tools-dock-tools.js";
import { BUILTIN_PENS } from "../model/pen-tools.js";
import { createToolsDock } from "../view/tools-dock.js";
import { penControls } from "./pens.js";
import { refocusCanvas, selectionSignal } from "./selectionbar.js";

export const id = "toolsdock";
export const group = "Select and view";

export function setup(env) {
  const doc = env.doc;
  const win = env.win;
  if (!doc?.createElement || !doc.body || typeof env.onEditorOpen !== "function") return () => {};
  const signal = selectionSignal(env);
  const controls = penControls(env);

  let view = null;
  let snap = null; // the last { editor, state, sig }
  let placed = null; // the position in use
  let userPlaced = false; // a stored or dragged position: never recomputed
  let minimised = false;
  let loaded = false;
  let lastClick = null;
  let lastRender = "";

  const store = () => { try { return win?.localStorage ?? null; } catch { return null; } };
  const load = () => {
    if (loaded) return;
    loaded = true;
    let raw = null;
    try { raw = store()?.getItem(DOCK_STORAGE_KEY) ?? null; } catch { raw = null; }
    const got = raw ? parseStored(raw) : null;
    minimised = !!got?.min;
    placed = got && got.x !== null ? { x: got.x, y: got.y } : null;
    userPlaced = placed !== null;
  };
  const save = () => {
    try { store()?.setItem(DOCK_STORAGE_KEY, serializeStored({ x: placed?.x, y: placed?.y, min: minimised })); } catch { /* this device only */ }
  };
  const viewport = () => ({ width: win?.innerWidth ?? 0, height: win?.innerHeight ?? 0 });
  const readPins = () => parsePins(env.settings?.()?.toolbarPins);
  const now = () => { try { return win?.performance?.now?.() ?? Date.now(); } catch { return Date.now(); } };
  const editorNow = () => snap?.editor ?? null;

  // The selection summary costs a pass over the scene, so it is read only when a pinned row cares about the selection.
  // It is kept for as long as the selection signal gives the same snapshot (it emits a new one when the selection key
  // changes) and is dropped after a pinned command has run, so a pointer move alone never walks the scene.
  let cached = null; // { snap, value }
  const summary = (rows) => {
    const ed = editorNow();
    if (!ed || !rows.some((r) => r.when && typeof r.when === "object")) return { open: !!ed, count: snap?.sig?.count ?? 0, byType: {}, lazy: true };
    if (cached && cached.snap === snap) return cached.value;
    const ids = new Set();
    for (const k in ed.app?.state?.selectedElementIds ?? {}) if (ed.app.state.selectedElementIds[k]) ids.add(k);
    const value = selectionSummary(env.live(ed.app).filter((el) => ids.has(el.id)), ids);
    cached = { snap, value };
    return value;
  };

  const refocus = (editor) => refocusCanvas(env, editor, (n) => !!view?.contains(n));
  const afterRun = (editor, out) => { Promise.resolve(out).catch((error) => console.warn("[plexus] dock action failed", error)).then(() => refocus(editor)); };
  const runRow = (row) => {
    const editor = editorNow();
    let out;
    try { out = row.run({}); } catch (error) { console.warn("[plexus] pinned command failed", error); cached = null; refocus(editor); return; }
    Promise.resolve(out).catch((error) => console.warn("[plexus] pinned command failed", error)).then(() => { cached = null; refocus(editor); });
  };

  const writePins = (list) => Promise.resolve(env.setSetting?.("toolbarPins", JSON.stringify(list.slice(-PIN_CAP)))).then(() => evaluate());

  const onPin = (pinId) => {
    const row = env.commands?.().find((c) => c.id === pinId);
    if (!row) return;
    const state = pinState(row, summary([row]));
    if (state.dim) { env.toast(`${String(row.label).replace(/[….]+$/u, "")}: ${state.why}`); return; }
    runRow(row);
  };
  const onUnpin = (pinId) => {
    const pins = readPins();
    const { next, index } = unpin(pins, pinId);
    if (index === -1) return;
    const row = env.commands?.().find((c) => c.id === pinId);
    const label = String(row?.label ?? pinId).replace(/[….]+$/u, "");
    writePins(next).then(() => env.toast(`Unpinned ${label}`, { action: { label: "Undo", run: () => writePins(repin(readPins(), pinId, index)) } }));
  };

  const onPen = (penId) => {
    const ed = editorNow();
    if (!ed) return;
    const { action, last } = penClick({ penId, activeId: controls.active(ed), last: lastClick, now: now() });
    lastClick = last;
    if (action === "settings") { afterRun(ed, Promise.resolve(controls.settings(ed, penId)).catch((error) => console.warn("[plexus] pen settings failed", error))); return; }
    if (action === "restore") { if (controls.restore(ed)) view?.setPressed(null); refocus(ed); return; }
    if (controls.apply(ed, penId)) view?.setPressed(penId);
    refocus(ed);
  };
  const onMorePens = () => {
    const ed = editorNow();
    if (ed) afterRun(ed, Promise.resolve(controls.openPicker(ed, controls.active(ed))).catch((error) => console.warn("[plexus] pen list failed", error)));
  };

  const place = (pos, persist) => {
    if (!view) return;
    const next = clampPosition(pos, view.size(), viewport());
    placed = next;
    view.place(next);
    if (persist) save();
  };
  const onMove = (pos, final) => { userPlaced = true; place(pos, final); };
  const onMinimise = () => { minimised = !minimised; save(); lastRender = ""; evaluate(); };

  // The element the Plexus side panel narrows; its size changes when the panel opens or closes.
  let box = null;
  let boxWatch = null;
  const unwatchBox = () => {
    try { boxWatch?.disconnect(); } catch { /* gone */ }
    boxWatch = null;
    box = null;
  };
  const watchBox = () => {
    const ed = snap?.editor;
    const target = ed ? (ed.el?.closest?.(".excalidraw-outer-container") ?? ed.el ?? null) : null;
    if (!target) { unwatchBox(); return; }
    if (target === box && boxWatch) return;
    unwatchBox();
    const Watch = win?.ResizeObserver;
    if (typeof Watch !== "function") return;
    try {
      boxWatch = new Watch(() => reflow());
      boxWatch.observe(target);
      box = target;
    } catch { boxWatch = null; }
  };

  const remove = () => {
    unwatchBox();
    if (view) { view.remove(); view = null; }
    lastRender = "";
    cached = null;
  };
  const ensure = () => {
    if (view) return;
    view = createToolsDock({ doc, win, onPin, onUnpin, onPen, onMorePens, onMove, onMinimise });
    view.root.addEventListener("pointerenter", () => evaluate());
    doc.body.append(view.root);
  };

  function evaluate() {
    if (!snap?.editor) { remove(); return; }
    load();
    const pins = readPins();
    const mode = dockModeOf(env.settings?.()?.toolsDock);
    if (!dockVisible(mode, pins.length, snap.editor.app?.state)) { remove(); return; }
    const commands = env.commands?.() ?? [];
    const rows = pinRows(pins, commands);
    const sel = summary(rows);
    const glyphs = assignGlyphs(rows);
    const active = controls.active(snap.editor);
    const model = {
      minimised,
      count: rows.length,
      pins: rows.map((row, i) => {
        const st = sel.lazy ? { dim: false, why: "" } : pinState(row, sel);
        return { id: row.id, glyph: glyphs[i], title: pinTitle(row, st), dim: st.dim };
      }),
      pens: penStrip(controls.pens(), BUILTIN_PENS.map((p) => p.id), PEN_STRIP).map((pen) => ({ id: pen.id, title: penTitle(pen), swatch: penSwatch(pen), pressed: pen.id === active })),
      morePens: true,
    };
    const text = JSON.stringify(model);
    const fresh = !view;
    ensure();
    watchBox();
    const changed = text !== lastRender;
    if (changed) { lastRender = text; view.render(model); }
    if (userPlaced) {
      if (fresh || changed) place(placed, false);
      return;
    }
    const spot = defaultPosition(view.size(), viewport(), rightObstacleLeft());
    if (fresh || changed || !placed || spot.x !== placed.x || spot.y !== placed.y) place(spot, false);
  }
  // The left edge of the leftmost right-side panel on screen: Excalidraw's sidebar or the Plexus panel. Null when none.
  const rightObstacleLeft = () => {
    let best = null;
    const vw = win?.innerWidth ?? 0;
    for (const [scope, selector] of [[snap?.editor?.el, ".sidebar"], [doc, ".plexus-sp"]]) {
      try {
        for (const node of scope?.querySelectorAll?.(selector) ?? []) {
          const r = node.getBoundingClientRect?.();
          if (r && r.width > 0 && r.height > 0 && r.left > vw / 2 && (best === null || r.left < best)) best = r.left;
        }
      } catch { /* detached */ }
    }
    return best;
  };

  const offState = signal.onState((next) => {
    if (next.closed) { snap = null; lastClick = null; remove(); return; }
    snap = next;
    evaluate();
  });
  const offSetting = env.onSettingChange?.(() => evaluate());
  function reflow() {
    if (!view) return;
    if (userPlaced) { if (placed) place(placed, false); } else evaluate();
  }
  const offResize = env.listen?.(win, "resize", reflow);

  return () => {
    try { offState(); } catch { /* gone */ }
    try { offSetting?.(); } catch { /* gone */ }
    try { offResize?.(); } catch { /* gone */ }
    remove();
    snap = null;
  };
}

export function commands(env) {
  return [
    {
      id: "toggle",
      label: "Tools dock",
      keywords: ["pinned", "pins", "pens", "island", "toolbar", "hide", "show"],
      when: "any",
      hint: "Shows or hides the island of pinned commands and pens",
      run: async () => {
        const settings = env.settings?.() ?? {};
        const pins = parsePins(settings.toolbarPins);
        const next = nextDockMode(dockModeOf(settings.toolsDock), pins.length);
        const saved = typeof env.setSetting === "function" ? await env.setSetting("toolsDock", next) : false;
        if (saved === false) return env.toast("Could not change that setting", { kind: "error" });
        env.toast(next === "always" ? "Tools dock on" : "Tools dock off");
        return undefined;
      },
    },
  ];
}
