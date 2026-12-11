// Selection bar: a small bar of the few actions that fit the current selection, above the selection (SCR-13).
// Actions come from providers (env.selectionActions), from pinned commands, and from a default list for the kind of
// selection. "More" opens the command list. The bar never takes focus. Pure logic is in model/selection-bar-tools.js.
// The change listener costs a constant: it compares a selection signature and the tool and returns when nothing changed.
// This module also holds the shared selection signal that the tools dock listens to, so there is one editor subscription.
import { boundsOf } from "../model/select-tools.js";
import { barPlace } from "../model/embed-tools.js";
import { selectionSummary } from "../model/command-rank.js";
import { SETTLE_MS, barBlock, chooseActions, chooseSpot, createSignature, parsePins, stateKey } from "../model/selection-bar-tools.js";
import { createSelectionBar, measureObstacles } from "../view/selection-bar.js";

export const id = "selectionbar";
export const group = "Select and view";

const DIALOG = '.plexus-portal[role="dialog"], .plexus-portal.plexus-picker, .plexus-portal.plexus-form-prompt';

const OVERLAYS = `${DIALOG}, .plexus-portal.plexus-picker-input, .plexus-portal.plexus-export, .plexus-portal.plexus-mm-input`;

// Roam mounts Excalidraw without global key handling, so canvas keys only work while its container has focus. After an
// action from the bar or the dock has finished, this puts focus back there when the editor is still the active one, no
// Plexus dialog, form, picker or command list is open, and focus sits on nothing (body, null) or inside the bar or dock.
export function refocusCanvas(env, editor, inside) {
  try {
    const doc = env.doc;
    if (!editor?.app) return false;
    const cur = env.editor?.();
    if (!cur || cur.app !== editor.app) return false;
    if (doc?.querySelector?.(OVERLAYS)) return false;
    const held = doc?.activeElement ?? null;
    if (held && held !== doc.body && !inside?.(held)) return false;
    if (typeof editor.app.focusContainer === "function") { editor.app.focusContainer(); return true; }
    const root = editor.el ?? null;
    const box = root?.matches?.(".excalidraw-container") ? root : root?.querySelector?.(".excalidraw-container") ?? root?.closest?.(".excalidraw-container") ?? null;
    if (!box?.focus) return false;
    box.focus({ preventScroll: true });
    return true;
  } catch { return false; }
}

// ---- shared selection signal ---------------------------------------------------------------------------------------

const signals = new WeakMap();

// One subscription to the open editor's change and scroll emitters for every listener of this env.
// onState(fn): fn({ editor, state, sig, closed }) runs when the selection, the tool or a gesture flag changed.
// onView(fn): fn({ editor, state }) runs on every scroll or zoom change.
export function selectionSignal(env) {
  const known = signals.get(env);
  if (known) return known;
  const stateSubs = new Set();
  const viewSubs = new Set();
  const sigOf = createSignature();
  let editor = null;
  let lastKey = null;
  let unsubChange = null;
  let unsubScroll = null;
  let offOpen = null;
  let offClose = null;

  const stateOf = () => editor?.app?.state ?? null;
  const emit = (set, arg) => {
    for (const fn of [...set]) {
      try { fn(arg); } catch (error) { console.warn("[plexus] selection listener failed", error); }
    }
  };
  const onChange = () => {
    if (!editor) return;
    const state = stateOf();
    const sig = sigOf(state?.selectedElementIds);
    const key = stateKey(state, sig);
    if (key === lastKey) return;
    lastKey = key;
    emit(stateSubs, { editor, state, sig, closed: false });
  };
  const detach = () => {
    try { unsubChange?.(); } catch { /* gone */ }
    try { unsubScroll?.(); } catch { /* gone */ }
    unsubChange = null;
    unsubScroll = null;
  };
  const closeEditor = () => {
    detach();
    const had = editor;
    editor = null;
    lastKey = null;
    if (had) emit(stateSubs, { editor: null, state: null, sig: sigOf(null), closed: true });
  };
  const start = () => {
    offOpen = env.onEditorOpen?.((ed) => {
      detach();
      editor = ed;
      lastKey = null;
      try { unsubChange = ed?.app?.onChangeEmitter?.on?.(onChange) ?? null; } catch { unsubChange = null; }
      try { unsubScroll = ed?.app?.onScrollChangeEmitter?.on?.(() => { if (viewSubs.size) emit(viewSubs, { editor, state: stateOf() }); }) ?? null; } catch { unsubScroll = null; }
      onChange();
    }) ?? null;
    offClose = env.onEditorClose?.(() => closeEditor()) ?? null;
  };
  const stop = () => {
    try { offOpen?.(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    offOpen = null;
    offClose = null;
    detach();
    editor = null;
    lastKey = null;
  };
  const sub = (set) => (fn) => {
    if (typeof fn !== "function") return () => {};
    const first = !stateSubs.size && !viewSubs.size;
    set.add(fn);
    if (first) start();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      set.delete(fn);
      if (!stateSubs.size && !viewSubs.size) { stop(); signals.delete(env); }
    };
  };
  const api = {
    onState: sub(stateSubs),
    onView: sub(viewSubs),
    editor: () => editor,
    // Forces the next change check to emit even when nothing looks different (after a setting change, for instance).
    poke: () => { lastKey = null; onChange(); },
  };
  signals.set(env, api);
  return api;
}

// ---- the bar ---------------------------------------------------------------------------------------------------------

export function setup(env) {
  const doc = env.doc;
  const win = env.win;
  if (!doc?.createElement || !doc.body || typeof env.onEditorOpen !== "function") return () => {};
  const signal = selectionSignal(env);

  let view = null;
  let timer = null;
  let raf = null;
  let snap = null; // the last { editor, state, sig }
  let shown = null; // { key, bounds, ids }
  let suppressed = false;
  let obstacles = [];

  const stopTimer = () => { if (timer != null) { try { win?.clearTimeout?.(timer); } catch { /* gone */ } timer = null; } };
  const hide = () => {
    stopTimer();
    if (raf != null) { try { win?.cancelAnimationFrame?.(raf); } catch { /* gone */ } raf = null; }
    if (view) { view.remove(); view = null; }
    shown = null;
  };

  const refocus = (editor) => refocusCanvas(env, editor, (n) => !!view?.contains(n));
  const runAction = (action) => {
    const editor = snap?.editor ?? null;
    let out;
    try { out = action.run(); } catch (error) { console.warn("[plexus] selection action failed", error); refocus(editor); return; }
    Promise.resolve(out).catch((error) => console.warn("[plexus] selection action failed", error)).then(() => { refresh(); refocus(editor); });
  };
  const runRow = (row) => {
    let out;
    try { out = row.run({}); } catch (error) { console.warn("[plexus] selection action failed", error); return undefined; }
    return Promise.resolve(out);
  };
  const openMore = async () => {
    if (typeof env.openCommands === "function") { env.openCommands(); return; }
    const editor = snap?.editor ?? null;
    const rows = env.commands?.() ?? [];
    const chosen = await env.pick?.({ title: "Commands", items: rows.map((r) => ({ id: r.id, label: r.label })) });
    const row = chosen ? rows.find((r) => r.id === chosen.id) : null;
    if (row) { try { await runRow(row); } catch (error) { console.warn("[plexus] selection action failed", error); } }
    refocus(editor);
  };

  // Everything the bar needs from the scene, read once per show and once per click, never per change event.
  const gather = (editor, sig) => {
    const app = editor.app;
    const state = app?.state ?? {};
    const ids = new Set();
    for (const k in state.selectedElementIds ?? {}) if (state.selectedElementIds[k]) ids.add(k);
    const els = env.live(app).filter((el) => ids.has(el.id));
    const selection = selectionSummary(els, ids);
    const commands = env.commands?.() ?? [];
    const pinned = parsePins(env.settings?.()?.toolbarPins);
    const provided = env.selectionActions?.list?.({ selection, elements: els, editor }) ?? [];
    const actions = chooseActions({ provided, pinned, commands, selection, run: runRow });
    return { els, actions, bounds: boundsOf(els), key: sig.key };
  };

  const place = () => {
    if (!view || !shown || !snap?.editor) return;
    const state = snap.editor.app?.state ?? {};
    // A full-screen drawing that leaves room for Roam's right sidebar ends at its own right edge, not the window's.
    let right = null;
    try {
      const r = snap.editor.el?.closest?.(".excalidraw-outer-container.full-screen[data-plexus-fs-room]")?.getBoundingClientRect?.();
      if (r && r.width > 0) right = r.right;
    } catch { /* detached */ }
    const size = { width: right !== null && win?.innerWidth ? Math.min(win.innerWidth, right) : win?.innerWidth, height: win?.innerHeight };
    const spot = chooseSpot({ spot: barPlace(shown.bounds, state, size), bounds: shown.bounds, state, size: { width: view.width(), height: view.height() }, win: size, obstacles });
    view.place(spot);
  };
  const schedulePlace = () => {
    if (!view || raf != null) return;
    if (typeof win?.requestAnimationFrame === "function") raf = win.requestAnimationFrame(() => { raf = null; place(); });
    else place();
  };

  function refresh() {
    if (!view || !shown || !snap?.editor) return;
    const sig = snap.sig;
    const got = gather(snap.editor, sig);
    if (!got.actions.length && !got.els.length) { hide(); return; }
    shown = { key: sig.key, bounds: got.bounds };
    view.update(got.actions);
    obstacles = measureObstacles({ doc, root: snap.editor.el ?? null });
    place();
  }

  const dialogOpen = () => {
    try { return !!doc.querySelector?.(DIALOG); } catch { return false; }
  };
  const show = () => {
    timer = null;
    if (!snap?.editor || suppressed) return;
    const state = snap.editor.app?.state ?? {};
    const sig = snap.sig;
    if (barBlock(state, sig)) return;
    if (env.settings?.()?.selectionBar === false) return;
    if (dialogOpen()) return;
    const got = gather(snap.editor, sig);
    if (!got.els.length) return;
    shown = { key: sig.key, bounds: got.bounds };
    view = createSelectionBar({ doc, actions: got.actions, onRun: runAction, onMore: openMore, win });
    doc.body.append(view.root);
    obstacles = measureObstacles({ doc, root: snap.editor.el ?? null });
    place();
  };

  const evaluate = () => {
    if (!snap?.editor) { hide(); return; }
    const block = barBlock(snap.editor.app?.state, snap.sig);
    if (block) { hide(); return; }
    if (view && shown?.key === snap.sig.key) { schedulePlace(); return; }
    hide();
    if (suppressed) return;
    timer = (win?.setTimeout ?? setTimeout).call(win ?? globalThis, show, SETTLE_MS);
  };

  const offState = signal.onState((next) => {
    if (next.closed) { snap = null; suppressed = false; hide(); return; }
    snap = next;
    evaluate();
  });
  const offView = signal.onView(() => schedulePlace());

  // Pointer down on the canvas takes the bar away at once. It comes back on pointer up through the same settle delay.
  const onDown = (e) => {
    if (!view && timer == null) return;
    if (view?.contains(e?.target)) return;
    suppressed = true;
    hide();
  };
  const onUp = () => {
    if (!suppressed) return;
    suppressed = false;
    evaluate();
  };
  const offDown = env.listen?.(doc, "pointerdown", onDown, { capture: true });
  const offUp = env.listen?.(doc, "pointerup", onUp, { capture: true });

  return () => {
    try { offState(); } catch { /* gone */ }
    try { offView(); } catch { /* gone */ }
    try { offDown?.(); } catch { /* gone */ }
    try { offUp?.(); } catch { /* gone */ }
    hide();
    snap = null;
  };
}

export function commands(env) {
  return [
    {
      id: "toggle",
      label: "Selection bar",
      keywords: ["quick actions", "toolbar", "floating", "mini toolbar", "hide", "show"],
      when: "any",
      hint: "Turns the bar of actions above a selection on or off",
      run: async () => {
        const next = env.settings?.()?.selectionBar === false;
        const saved = typeof env.setSetting === "function" ? await env.setSetting("selectionBar", next) : false;
        if (saved === false) return env.toast("Could not change that setting", { kind: "error" });
        env.toast(next ? "Selection bar on" : "Selection bar off");
        return undefined;
      },
    },
  ];
}
