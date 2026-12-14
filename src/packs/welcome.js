// Empty-drawing welcome overlay: displays a unique hand-sketched Plexus constellation/astrolabe emblem,
// the user's read-only graph drawing milestone rank, and 4 quiet Plexus workflow actions when a drawing opens empty.
// Never writes to the graph or drawing, passes pointer events through to the canvas, and vanishes on the first element.
import { DRAWINGS_COUNT_QUERY, plexusRank, shouldShowWelcome, welcomeShortcuts } from "../model/empty-welcome.js";
import { hotkeyFor } from "../settings.js";
import { createEmptyWelcome } from "../view/empty-welcome.js";

export const id = "welcome";
export const group = "View";

const COUNT_TTL_MS = 60_000;
const MIN_HOST_HEIGHT = 360;
const LOADING_POLL_MS = 50;
const LOADING_MAX_TICKS = 40; // up to 2s waiting for Excalidraw's initial isLoading -> false transition

export function commands() {
  return [];
}

function parseCountResult(res) {
  if (typeof res === "number" && Number.isFinite(res)) return Math.max(0, Math.floor(res));
  if (Array.isArray(res) && res.length) {
    const first = Array.isArray(res[0]) ? res[0][0] : res[0];
    if (typeof first === "number" && Number.isFinite(first)) return Math.max(0, Math.floor(first));
    return res.length;
  }
  return 0;
}

export function setup(env) {
  let dismissed = false;
  let activeEd = null;
  let view = null;
  let hostEl = null;
  let undo = [];
  let loadTimer = null;
  let mountToken = 0;
  let cachedCount = { value: null, at: 0 };

  const stopLoadTimer = () => {
    if (loadTimer != null) {
      try { (env.win?.clearTimeout ?? clearTimeout).call(env.win ?? globalThis, loadTimer); } catch { /* gone */ }
      loadTimer = null;
    }
  };

  const loadDrawingCount = (onReady) => {
    const now = Date.now();
    if (cachedCount.value !== null && now - cachedCount.at < COUNT_TTL_MS) {
      onReady(cachedCount.value);
      return;
    }
    const asyncQ = env.api?.data?.async?.q;
    if (typeof asyncQ === "function") {
      Promise.resolve(asyncQ(DRAWINGS_COUNT_QUERY)).then((res) => {
        const count = parseCountResult(res);
        cachedCount = { value: count, at: Date.now() };
        onReady(count);
      }).catch(() => {});
      return;
    }
    let count = 0;
    try { count = parseCountResult(env.api?.data?.q?.(DRAWINGS_COUNT_QUERY)); } catch { count = 0; }
    cachedCount = { value: count, at: now };
    onReady(count);
  };

  const unmountView = () => {
    mountToken += 1;
    if (view) { view.remove(); view = null; }
    if (hostEl) {
      try { hostEl.classList?.remove?.("plexus-welcome-active"); } catch { /* detached */ }
      hostEl = null;
    }
  };

  const detach = () => {
    stopLoadTimer();
    for (const off of undo.splice(0)) { try { off(); } catch { /* gone */ } }
    unmountView();
    activeEd = null;
  };

  const dismiss = () => { dismissed = true; unmountView(); };

  const runAction = (act) => {
    const cmds = env.commands?.() ?? [];
    const row = cmds.find((c) => c.id === act.commandId);
    if (!row) return;
    try {
      const out = row.run({});
      if (out && typeof out.catch === "function") out.catch((err) => console.warn("[plexus] welcome action failed", err));
    } catch (err) {
      console.warn("[plexus] welcome action failed", err);
    }
  };

  const hostHeightOk = (host) => {
    const h = Number(host?.clientHeight);
    return !Number.isFinite(h) || h <= 0 || h >= MIN_HOST_HEIGHT;
  };

  const sync = (ed = activeEd) => {
    if (!ed?.app) { unmountView(); return; }
    const state = ed.app.state ?? {};
    const liveCount = env.live ? env.live(ed.app).length : 0;
    const enabled = env.settings?.()?.emptyWelcome !== false;
    const host = ed.outer ?? ed.el;
    const show = !!host && !!env.doc?.createElement && hostHeightOk(host)
      && shouldShowWelcome({ enabled, dismissed, liveCount, state });

    if (!show) {
      unmountView();
      return;
    }
    if (view) {
      view.setDark(state.theme === "dark");
      return;
    }

    let mac = false;
    try { mac = /mac|iphone|ipad/i.test(String(env.win?.navigator?.platform ?? "")); } catch { mac = false; }
    const customKeys = env.settings?.()?.customKeys;
    const flipKey = hotkeyFor("flip", { mac, customKeys }) || null;
    const initialRank = plexusRank(cachedCount.value ?? 0);
    const actions = welcomeShortcuts({ mac, flipKey });
    const dark = state.theme === "dark";

    const token = ++mountToken;
    view = createEmptyWelcome({ doc: env.doc, rank: initialRank, actions, dark, onAction: runAction, onDismiss: dismiss });
    hostEl = host;
    try { host.classList?.add?.("plexus-welcome-active"); } catch { /* detached */ }
    host.append(view.root);

    loadDrawingCount((count) => {
      if (token !== mountToken || !view) return;
      view.setRank(plexusRank(count));
    });
  };

  const attach = (ed) => {
    detach();
    if (!ed?.app) return;
    activeEd = ed;
    const host = ed.outer ?? ed.el;
    const onCheck = () => sync(ed);

    if (host && typeof env.listen === "function") {
      undo.push(env.listen(host, "pointerup", onCheck, true));
      undo.push(env.listen(host, "keyup", onCheck, true));
    }
    const emitter = ed.app.onChangeEmitter;
    if (typeof emitter?.on === "function") {
      try { const off = emitter.on(onCheck); if (typeof off === "function") undo.push(off); } catch { /* fallback listeners active */ }
    }
    const RO = env.win?.ResizeObserver;
    if (host && typeof RO === "function") {
      try {
        const ro = new RO(onCheck);
        ro.observe(host);
        undo.push(() => { try { ro.disconnect(); } catch { /* gone */ } });
      } catch { /* ignore */ }
    }

    sync(ed);

    // Excalidraw frequently opens with state.isLoading = true before deserializing the scene;
    // poll briefly until loading clears so the welcome appears reliably once the blank canvas is ready.
    if (ed.app.state?.isLoading) {
      let ticks = 0;
      const setT = env.win?.setTimeout ?? setTimeout;
      const waitLoad = () => {
        loadTimer = null;
        if (activeEd !== ed) return;
        ticks += 1;
        if (!ed.app.state?.isLoading) { sync(ed); return; }
        if (ticks < LOADING_MAX_TICKS) loadTimer = setT.call(env.win ?? globalThis, waitLoad, LOADING_POLL_MS);
      };
      loadTimer = setT.call(env.win ?? globalThis, waitLoad, LOADING_POLL_MS);
    }
  };

  const offOpen = env.onEditorOpen?.(attach);
  const offClose = env.onEditorClose?.(detach);
  const offSetting = env.onSettingChange?.((key) => {
    if (key && key !== "emptyWelcome") return;
    if (activeEd) sync(activeEd);
  });
  const cur = env.editor?.();
  if (cur) attach(cur);

  return () => {
    try { offOpen?.(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    try { offSetting?.(); } catch { /* gone */ }
    detach();
  };
}
