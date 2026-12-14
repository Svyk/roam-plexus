// Empty-drawing welcome overlay: displays a unique hand-sketched Plexus constellation/astrolabe emblem,
// the user's read-only graph drawing milestone rank, and 4 quiet Plexus workflow actions when a drawing opens empty.
// Never writes to the graph or drawing, passes pointer events through to the canvas, and vanishes on the first element.
import { DRAWINGS_COUNT_QUERY, plexusRank, shouldShowWelcome, welcomeShortcuts } from "../model/empty-welcome.js";
import { hotkeyFor } from "../settings.js";
import { createEmptyWelcome } from "../view/empty-welcome.js";

export const id = "welcome";
export const group = "View";

const COUNT_TTL_MS = 60_000;
const MIN_HOST_HEIGHT = 420;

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
  let view = null;
  let hostEl = null;
  let undo = [];
  let mountToken = 0;
  let cachedCount = { value: null, at: 0 };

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

  const remove = () => {
    mountToken += 1;
    for (const off of undo.splice(0)) { try { off(); } catch { /* gone */ } }
    if (view) { view.remove(); view = null; }
    if (hostEl) {
      try { hostEl.classList?.remove?.("plexus-welcome-active"); } catch { /* detached */ }
      hostEl = null;
    }
  };

  const dismiss = () => { dismissed = true; remove(); };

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

  const mount = (ed) => {
    remove();
    if (!ed?.app) return;
    const state = ed.app.state ?? {};
    const liveCount = env.live ? env.live(ed.app).length : 0;
    const enabled = env.settings?.()?.emptyWelcome !== false;
    if (!shouldShowWelcome({ enabled, dismissed, liveCount, state })) return;
    const host = ed.outer ?? ed.el;
    const doc = env.doc;
    if (!host || !doc?.createElement) return;
    const h = Number(host.clientHeight);
    if (Number.isFinite(h) && h > 0 && h < MIN_HOST_HEIGHT) return;

    let mac = false;
    try { mac = /mac|iphone|ipad/i.test(String(env.win?.navigator?.platform ?? "")); } catch { mac = false; }
    const customKeys = env.settings?.()?.customKeys;
    const flipKey = hotkeyFor("flip", { mac, customKeys }) || null;
    const initialRank = plexusRank(cachedCount.value ?? 0);
    const actions = welcomeShortcuts({ mac, flipKey });
    const dark = state.theme === "dark";

    const token = ++mountToken;
    view = createEmptyWelcome({ doc, rank: initialRank, actions, dark, onAction: runAction, onDismiss: dismiss });
    hostEl = host;
    try { host.classList?.add?.("plexus-welcome-active"); } catch { /* detached */ }
    host.append(view.root);

    loadDrawingCount((count) => {
      if (token !== mountToken || !view) return;
      view.setRank(plexusRank(count));
    });

    const recheck = () => {
      if (!view) return;
      const st = ed.app?.state ?? {};
      const count = env.live ? env.live(ed.app).length : 0;
      if (!shouldShowWelcome({ enabled: env.settings?.()?.emptyWelcome !== false, dismissed, liveCount: count, state: st })) {
        remove();
        return;
      }
      view.setDark(st.theme === "dark");
    };

    if (typeof env.listen === "function") {
      undo.push(env.listen(host, "pointerup", recheck, true));
      undo.push(env.listen(host, "keyup", recheck, true));
    }
    const emitter = ed.app.onChangeEmitter;
    if (typeof emitter?.on === "function") {
      try { const off = emitter.on(recheck); if (typeof off === "function") undo.push(off); } catch { /* fallback listeners active */ }
    }
  };

  const offOpen = env.onEditorOpen?.(mount);
  const offClose = env.onEditorClose?.(remove);
  const offSetting = env.onSettingChange?.((key) => {
    if (key && key !== "emptyWelcome") return;
    const ed = env.editor?.();
    if (!ed) return;
    if (env.settings?.()?.emptyWelcome === false) remove();
    else if (!view) mount(ed);
  });
  const cur = env.editor?.();
  if (cur) mount(cur);

  return () => {
    try { offOpen?.(); } catch { /* gone */ }
    try { offClose?.(); } catch { /* gone */ }
    try { offSetting?.(); } catch { /* gone */ }
    remove();
  };
}
