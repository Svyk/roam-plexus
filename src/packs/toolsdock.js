// Tools panel: a small draggable island inside the open drawing with the pinned commands, sections of icon buttons
// (Insert, Arrange, Export, View) and a strip of pens (SCR-05, CMD-132 to CMD-135). Pins come from the command list
// (Alt+Enter on a row) or a right-click on a button. Pen clicks follow the upstream rules: a click applies the pen and
// switches to freehand, a click on the active pen puts the style back, a second click within 500 ms opens the pen's
// settings. The panel never takes focus. Position and the collapsed flag stay on this device in localStorage. The
// toolbar's Tools button and the panel's close button choose shown or hidden for the rest of the session, whatever the
// toolsDock setting says. It shares one selection subscription with the selection bar and does nothing while idle.
import { selectionSummary } from "../model/command-rank.js";
import { PIN_CAP, parsePins } from "../model/selection-bar-tools.js";
import {
  DOCK_STORAGE_KEY, PEN_STRIP, buildPanelSections, buildQuickGridSections, buildRailGroups, clampPosition, defaultPosition, dockLayoutOf, dockModeOf, nextDockLayout, nextDockMode, panelVisible, parseStored, penClick,
  penStrip, penSwatch, penTitle, pinState, popoutPosition, railPosition, repin, serializeStored, unpin,
} from "../model/tools-dock-tools.js";
import { commandIcon, iconTransform } from "../model/command-icons.js";
import { BUILTIN_PENS, PENS_CHANGE_EVENT } from "../model/pen-tools.js";
import { TOOLS_DOCK_EVENT, createToolsDock, createToolsPopout } from "../view/tools-dock.js";
import { onSidePanelChange } from "../view/side-panel.js";
import { penControls } from "./pens.js";
import { refocusCanvas, selectionSignal } from "./selectionbar.js";

export const id = "toolsdock";
export const group = "Select and view";

// One entry per pack env: what the toggle command needs from the running panel.
const running = new WeakMap();

export function setup(env) {
  const doc = env.doc;
  const win = env.win;
  if (!doc?.createElement || !doc.body || typeof env.onEditorOpen !== "function") return () => {};
  const signal = selectionSignal(env);
  const pens = penControls(env);

  let view = null;
  let popout = null;
  let snap = null; // the last { editor, state, sig }
  let placed = null; // the position in use
  let railSpot = null; // last computed rail coordinates (used to anchor the popout beside it)
  let userPlaced = false; // a stored or dragged position: never recomputed
  let minimised = false;
  let loaded = false;
  let lastClick = null;
  let lastRender = "";
  let lastPopoutRender = "";
  let popoutOpen = false;
  let popoutPlaced = null;
  let popoutUserPlaced = false;
  let popoutDismissOffs = [];
  let override = null; // true or false once the Tools button or the close button chose; kept for the session
  let layoutOverride = null; // fallback when setSetting is unavailable (e.g. read-only test env)

  const layoutNow = () => layoutOverride ?? dockLayoutOf(env.settings?.()?.toolsDockLayout);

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
  // A full-screen drawing that leaves room for Roam's right sidebar ends at its own right edge, not the window's.
  const viewport = () => {
    const width = win?.innerWidth ?? 0;
    let right = null;
    try {
      const r = snap?.editor?.el?.closest?.(".excalidraw-outer-container.full-screen[data-plexus-fs-room]")?.getBoundingClientRect?.();
      if (r && r.width > 0) right = r.right;
    } catch { /* detached */ }
    return { width: right !== null ? Math.min(width, right) : width, height: win?.innerHeight ?? 0 };
  };
  const readPins = () => parsePins(env.settings?.()?.toolbarPins);
  const now = () => { try { return win?.performance?.now?.() ?? Date.now(); } catch { return Date.now(); } };
  const editorNow = () => snap?.editor ?? null;

  // The selection summary costs a pass over the scene, so it is read once for as long as the selection signal gives the
  // same snapshot (it emits a new one when the selection key changes) and is dropped after a command has run. With
  // nothing selected it does not walk the scene at all.
  let cached = null; // { snap, value }
  const summary = () => {
    const ed = editorNow();
    if (!ed) return { open: false, count: 0, byType: {} };
    if (cached && cached.snap === snap) return cached.value;
    const ids = new Set();
    for (const k in ed.app?.state?.selectedElementIds ?? {}) if (ed.app.state.selectedElementIds[k]) ids.add(k);
    const value = selectionSummary(ids.size ? env.live(ed.app).filter((el) => ids.has(el.id)) : [], ids);
    cached = { snap, value };
    return value;
  };

  const refocus = (editor) => refocusCanvas(env, editor, (n) => !!view?.contains(n) || !!popout?.contains(n));
  const afterRun = (editor, out) => { Promise.resolve(out).catch((error) => console.warn("[plexus] dock action failed", error)).then(() => refocus(editor)); };
  const runRow = (row) => {
    const editor = editorNow();
    let out;
    try { out = row.run({}); } catch (error) { console.warn("[plexus] pinned command failed", error); cached = null; refocus(editor); return; }
    Promise.resolve(out).catch((error) => console.warn("[plexus] pinned command failed", error)).then(() => {
      cached = null;
      if (layoutNow() === "rail") reflow();
      refocus(editor);
    });
  };

  const writePins = (list) => Promise.resolve(env.setSetting?.("toolbarPins", JSON.stringify(list.slice(-PIN_CAP)))).then(() => evaluate());

  const onRun = (pinId) => {
    const row = env.commands?.().find((c) => c.id === pinId);
    if (!row) return;
    const state = pinState(row, summary());
    if (state.dim) { env.toast(`${String(row.label).replace(/[….]+$/u, "")}: ${state.why}`); return; }
    runRow(row);
  };
  // A right-click on a button: unpin it when it is pinned, pin it (at the end) when it is not. Both can be undone.
  const onPinToggle = (pinId) => {
    const pins = readPins();
    const row = env.commands?.().find((c) => c.id === pinId);
    const label = String(row?.label ?? pinId).replace(/[….]+$/u, "");
    const { next, index } = unpin(pins, pinId);
    if (index !== -1) {
      writePins(next).then(() => env.toast(`Unpinned ${label}`, { action: { label: "Undo", run: () => writePins(repin(readPins(), pinId, index)) } }));
      return;
    }
    if (!row) return;
    writePins([...pins, pinId]).then(() => env.toast(`Pinned ${label}`, { action: { label: "Undo", run: () => writePins(readPins().filter((x) => x !== pinId)) } }));
  };

  const onPen = (penId) => {
    const ed = editorNow();
    if (!ed) return;
    const { action, last } = penClick({ penId, activeId: pens.active(ed), last: lastClick, now: now() });
    lastClick = last;
    if (action === "settings") { afterRun(ed, Promise.resolve(pens.settings(ed, penId)).catch((error) => console.warn("[plexus] pen settings failed", error))); return; }
    if (action === "restore") { if (pens.restore(ed)) view?.setPressed(null); refocus(ed); return; }
    if (pens.apply(ed, penId)) view?.setPressed(penId);
    refocus(ed);
  };
  const onPenEdit = (penId) => {
    const ed = editorNow();
    if (ed) afterRun(ed, Promise.resolve(pens.editPen(ed, penId)).catch((error) => console.warn("[plexus] pen edit failed", error)));
  };
  const onMorePens = () => {
    const ed = editorNow();
    if (ed) afterRun(ed, Promise.resolve(pens.openPicker(ed, pens.active(ed))).catch((error) => console.warn("[plexus] pen list failed", error)));
  };

  const place = (pos, persist) => {
    if (!view) return;
    const next = clampPosition(pos, view.size(), viewport());
    placed = next;
    view.place(next);
    if (persist) save();
  };
  const placePopout = () => {
    if (!popout || !view) return;
    const vp = viewport();
    if (popoutUserPlaced && popoutPlaced) {
      popoutPlaced = clampPosition(popoutPlaced, popout.size(), vp);
      popout.place(popoutPlaced);
      return;
    }
    const spot = popoutPosition(popout.size(), railSpot, view.size(), vp);
    popout.place(spot);
  };
  const placeRail = () => {
    if (!view) return;
    railSpot = railPosition(view.size(), viewport(), rightObstacleLeft());
    view.place(railSpot);
    if (popout) placePopout();
  };
  const onMove = (pos, final) => { if (layoutNow() === "rail") return; userPlaced = true; place(pos, final); };
  const onPopoutMove = (pos) => {
    if (!popout) return;
    popoutUserPlaced = true;
    popoutPlaced = clampPosition(pos, popout.size(), viewport());
    popout.place(popoutPlaced);
  };
  const onPopoutReset = () => {
    popoutUserPlaced = false;
    popoutPlaced = null;
    placePopout();
  };
  const dropPopoutDismiss = () => {
    for (const off of popoutDismissOffs.splice(0)) { try { off(); } catch { /* gone */ } }
  };
  const removePopout = ({ keepOpenFlag = false } = {}) => {
    dropPopoutDismiss();
    if (popout) { popout.remove(); popout = null; }
    lastPopoutRender = "";
    if (!keepOpenFlag) {
      popoutOpen = false;
      view?.setPopoutOpen?.(false);
    }
  };
  const setPopoutOpen = (open) => {
    const next = !!open && layoutNow() === "rail" && !!snap?.editor && shownNow();
    if (popoutOpen === next && (next ? !!popout : !popout)) return popoutOpen;
    popoutOpen = next;
    if (!next) {
      removePopout();
      return popoutOpen;
    }
    evaluate();
    return popoutOpen;
  };
  const installPopoutDismiss = () => {
    dropPopoutDismiss();
    const onOutsideDown = (e) => {
      if (!popoutOpen || !popout) return;
      const t = e.target;
      if (popout.contains(t) || view?.isPopoutToggle?.(t)) return;
      setPopoutOpen(false);
    };
    const onEscape = (e) => {
      if (!popoutOpen || !popout || e.key !== "Escape" || e.isComposing) return;
      // While flipped to Drawing Notes, the popout is hidden via body.plexus-flipped; never steal Escape from Notes.
      if (doc.body?.classList?.contains?.("plexus-flipped")) return;
      let modalOpen = false;
      try { modalOpen = !!doc.querySelector?.("dialog[open], .plexus-picker, .plexus-form, .bp3-menu, .bp3-popover:not(.bp3-tooltip), .rm-autocomplete__results"); } catch { modalOpen = false; }
      if (modalOpen) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      setPopoutOpen(false);
    };
    const addDoc = (type, fn) => {
      if (typeof env.listen === "function") popoutDismissOffs.push(env.listen(doc, type, fn, true));
      else if (doc.addEventListener) {
        doc.addEventListener(type, fn, true);
        popoutDismissOffs.push(() => doc.removeEventListener(type, fn, true));
      }
    };
    addDoc("pointerdown", onOutsideDown);
    addDoc("keydown", onEscape);
  };
  const ensurePopout = () => {
    if (popout) return;
    popout = createToolsPopout({
      doc,
      onRun,
      onPinToggle,
      onMove: onPopoutMove,
      onReset: onPopoutReset,
      onClose: () => setPopoutOpen(false),
    });
    popout.root.addEventListener("pointerenter", () => evaluate());
    doc.body.append(popout.root);
    installPopoutDismiss();
  };
  const onTogglePopout = () => setPopoutOpen(!popoutOpen);
  const onMinimise = () => { minimised = !minimised; save(); lastRender = ""; evaluate(); };
  const onToggleLayout = () => {
    const next = nextDockLayout(layoutNow());
    if (next !== "rail") removePopout();
    if (typeof env.setSetting === "function") {
      layoutOverride = null;
      Promise.resolve(env.setSetting("toolsDockLayout", next)).then(() => { lastRender = ""; evaluate(); });
    } else {
      layoutOverride = next;
      lastRender = "";
      evaluate();
    }
    return next;
  };
  const onClose = () => { removePopout(); override = false; evaluate(); };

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

  // Tells the toolbar the panel appeared or went away (on open, by its own close button, by a setting).
  const announce = (shown) => {
    try {
      const Ev = win?.CustomEvent ?? globalThis.CustomEvent;
      if (typeof Ev === "function") doc.dispatchEvent?.(new Ev(TOOLS_DOCK_EVENT, { detail: { shown } }));
    } catch (error) { console.warn("[plexus] tools panel event failed", error); }
  };
  const remove = () => {
    unwatchBox();
    removePopout();
    const had = !!view;
    if (view) { view.remove(); view = null; }
    railSpot = null;
    lastRender = "";
    cached = null;
    if (had) announce(false);
  };
  const ensure = () => {
    if (view) return;
    view = createToolsDock({ doc, win, onRun, onPinToggle, onPen, onPenEdit, onMorePens, onMove, onMinimise, onToggleLayout, onTogglePopout, onClose });
    view.root.addEventListener("pointerenter", () => evaluate());
    doc.body.append(view.root);
    announce(true);
  };

  const shownNow = () => {
    const pinCount = readPins().length;
    return panelVisible({ mode: dockModeOf(env.settings?.()?.toolsDock), pinCount, state: snap?.editor?.app?.state ?? null, override });
  };
  function evaluate() {
    if (!snap?.editor) { remove(); return; }
    load();
    const pins = readPins();
    if (!shownNow()) { remove(); return; }
    const layout = layoutNow();
    if (layout !== "rail") removePopout();
    const cmds = env.commands?.() ?? [];
    const sel = summary();
    const sections = layout === "grid"
      ? buildQuickGridSections({ pins, commands: cmds, selection: sel, iconOf: commandIcon, transformOf: iconTransform })
      : buildPanelSections({ pins, commands: cmds, selection: sel, iconOf: commandIcon, transformOf: iconTransform });
    const railGroups = layout === "rail" ? buildRailGroups({ pins, commands: cmds, selection: sel, iconOf: commandIcon, transformOf: iconTransform }) : null;
    const active = pens.active(snap.editor);
    const model = {
      layout,
      minimised,
      sections,
      railGroups,
      pens: penStrip(pens.pens(), BUILTIN_PENS.map((p) => p.id), PEN_STRIP).map((pen) => ({ id: pen.id, title: penTitle(pen), swatch: penSwatch(pen), pressed: pen.id === active })),
      morePens: true,
    };
    const text = JSON.stringify(model);
    const fresh = !view;
    ensure();
    watchBox();
    const changed = text !== lastRender;
    if (changed) { lastRender = text; view.render(model); }
    view.setPopoutOpen(layout === "rail" && popoutOpen);
    if (layout === "rail") {
      placeRail();
      if (popoutOpen) {
        const popoutSections = buildQuickGridSections({
          pins, commands: cmds, selection: sel, iconOf: commandIcon, transformOf: iconTransform, separatePinned: false,
        });
        const popoutModel = { sections: popoutSections };
        const popoutText = JSON.stringify(popoutModel);
        const freshPopout = !popout;
        ensurePopout();
        if (freshPopout || popoutText !== lastPopoutRender) {
          lastPopoutRender = popoutText;
          popout.render(popoutModel);
        }
        placePopout();
      } else {
        removePopout({ keepOpenFlag: true });
      }
      return;
    }
    if (userPlaced) {
      if (fresh || changed) place(placed, false);
      return;
    }
    const spot = defaultPosition(view.size(), viewport(), rightObstacleLeft());
    if (fresh || changed || !placed || spot.x !== placed.x || spot.y !== placed.y) place(spot, false);
  }
  // The left edge of the leftmost right-side panel on screen: Excalidraw's sidebar, the Plexus panel or the Library edge
  // tab. Null when none.
  const rightObstacleLeft = () => {
    let best = null;
    const vw = win?.innerWidth ?? 0;
    for (const [scope, selector] of [[snap?.editor?.el, ".sidebar"], [doc, ".plexus-sp"], [doc, ".plexus-lib-tab"]]) {
      try {
        for (const node of scope?.querySelectorAll?.(selector) ?? []) {
          const r = node.getBoundingClientRect?.();
          if (r && r.width > 0 && r.height > 0 && r.left > vw / 2 && (best === null || r.left < best)) best = r.left;
        }
      } catch { /* detached */ }
    }
    return best;
  };

  // What the toggle commands call: flips shown/hidden or island/rail for the session.
  running.set(env, {
    toggle() {
      override = !shownNow();
      evaluate();
      return { wanted: override, shown: !!view };
    },
    layoutNow,
    async setLayout(targetLayout) {
      const next = dockLayoutOf(targetLayout);
      let persisted = true;
      if (typeof env.setSetting === "function") {
        layoutOverride = null;
        const ok = await Promise.resolve(env.setSetting("toolsDockLayout", next)).catch(() => false);
        if (ok === false) { layoutOverride = next; persisted = false; }
      } else {
        layoutOverride = next;
        persisted = false;
      }
      lastRender = "";
      if (!shownNow()) override = true;
      evaluate();
      return { layout: next, shown: !!view, persisted };
    },
    toggleRail() {
      const next = onToggleLayout();
      if (next !== "island" && !shownNow()) { override = true; evaluate(); }
      return { layout: next, shown: !!view };
    },
    togglePopout() {
      return { open: setPopoutOpen(!popoutOpen), layout: layoutNow() };
    },
    isPopoutOpen: () => popoutOpen,
  });

  const offState = signal.onState((next) => {
    if (next.closed) { snap = null; lastClick = null; remove(); return; }
    snap = next;
    evaluate();
  });
  const offSetting = env.onSettingChange?.(() => { layoutOverride = null; evaluate(); });
  function reflow() {
    if (!view) return;
    if (layoutNow() === "rail") { placeRail(); return; }
    if (userPlaced) { if (placed) place(placed, false); } else evaluate();
  }
  let disposed = false;
  const offResize = env.listen?.(win, "resize", reflow);
  const offPens = env.listen?.(doc, PENS_CHANGE_EVENT, () => evaluate());
  const offSidePanel = onSidePanelChange(() => {
    reflow();
    // Other onSidePanelChange subscribers (such as the Library edge tab) may adjust their right offset after us.
    queueMicrotask(() => { if (!disposed) reflow(); });
  });

  return () => {
    disposed = true;
    running.delete(env);
    try { offState(); } catch { /* gone */ }
    try { offSetting?.(); } catch { /* gone */ }
    try { offResize?.(); } catch { /* gone */ }
    try { offPens?.(); } catch { /* gone */ }
    try { offSidePanel?.(); } catch { /* gone */ }
    remove();
    snap = null;
  };
}

export function commands(env) {
  return [
    {
      id: "toggle",
      label: "Tools panel",
      keywords: ["pinned", "pins", "pens", "island", "toolbar", "hide", "show", "dock", "tools"],
      when: "any",
      hint: "Shows or hides the panel of tools, pinned commands and pens",
      run: async () => {
        const panel = env && typeof env === "object" ? running.get(env) : null;
        if (panel) {
          const { wanted, shown } = panel.toggle();
          if (wanted !== shown) env.toast(wanted ? "Tools panel on" : "Tools panel off");
          return undefined;
        }
        const settings = env.settings?.() ?? {};
        const pins = parsePins(settings.toolbarPins);
        const next = nextDockMode(dockModeOf(settings.toolsDock), pins.length);
        const saved = typeof env.setSetting === "function" ? await env.setSetting("toolsDock", next) : false;
        if (saved === false) return env.toast("Could not change that setting", { kind: "error" });
        env.toast(next === "always" ? "Tools panel on" : "Tools panel off");
        return undefined;
      },
    },
    {
      id: "rail",
      label: "Tools panel: compact rail",
      keywords: ["rail", "strip", "sidebar", "dock", "right", "edge", "compact", "pens", "tools"],
      when: "any",
      hint: "Cycles Tools: floating panel, right rail or 5-column grid",
      run: async () => {
        const panel = env && typeof env === "object" ? running.get(env) : null;
        if (panel) {
          const { layout } = panel.toggleRail();
          env.toast(layout === "rail" ? "Tools docked as right rail" : layout === "grid" ? "Tools as 5-column quick grid" : "Tools as floating panel");
          return undefined;
        }
        const settings = env.settings?.() ?? {};
        const next = nextDockLayout(dockLayoutOf(settings.toolsDockLayout));
        const saved = typeof env.setSetting === "function" ? await env.setSetting("toolsDockLayout", next) : false;
        if (saved === false) return env.toast("Could not change that setting", { kind: "error" });
        env.toast(next === "rail" ? "Tools docked as right rail" : next === "grid" ? "Tools as 5-column quick grid" : "Tools as floating panel");
        return undefined;
      },
    },
    {
      id: "grid",
      label: "Tools panel: compact grid",
      keywords: ["grid", "quick", "utility", "export", "insert", "icons", "popup", "dock", "tools"],
      when: "any",
      hint: "Opens Tools as a 5-column Utility / Export / Insert grid",
      run: async () => {
        const panel = env && typeof env === "object" ? running.get(env) : null;
        if (panel) {
          const next = panel.layoutNow() === "grid" ? "island" : "grid";
          await panel.setLayout(next);
          env.toast(next === "grid" ? "Tools as 5-column quick grid" : "Tools as floating panel");
          return undefined;
        }
        const settings = env.settings?.() ?? {};
        const next = dockLayoutOf(settings.toolsDockLayout) === "grid" ? "island" : "grid";
        const saved = typeof env.setSetting === "function" ? await env.setSetting("toolsDockLayout", next) : false;
        if (saved === false) return env.toast("Could not change that setting", { kind: "error" });
        env.toast(next === "grid" ? "Tools as 5-column quick grid" : "Tools as floating panel");
        return undefined;
      },
    },
  ];
}
