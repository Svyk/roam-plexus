// Tells a pack the theme of the open drawing: once when the drawing has loaded, then whenever appState.theme changes.
// The change listener is one string compare per editor change. cb(editor, theme, previous) gets previous null the first
// time for a drawing. Returns the cleanup.
import { themeOf } from "../model/tex-ink.js";

export function watchEditorTheme(env, cb, { retryMs = 50, tries = 100 } = {}) {
  if (typeof cb !== "function") return () => {};
  const win = env.win;
  const setT = (fn, ms) => (win?.setTimeout ? win.setTimeout(fn, ms) : setTimeout(fn, ms));
  const clearT = (t) => (win?.clearTimeout ? win.clearTimeout(t) : clearTimeout(t));
  let stopped = false;
  let ed = null;
  let last = null;
  let off = null;
  let timer = null;

  const detach = () => {
    try { off?.(); } catch { /* gone */ }
    off = null;
    if (timer != null) { clearT(timer); timer = null; }
  };
  const check = () => {
    if (stopped || !ed?.app) return false;
    const state = ed.app.state;
    if (!state || state.isLoading === true) return false;
    const theme = themeOf(state.theme);
    if (theme === last) return true;
    const prev = last;
    last = theme;
    try { cb(ed, theme, prev); } catch (error) { console.warn("[plexus] theme handler failed", error); }
    return true;
  };
  const offOpen = env.onEditorOpen?.((next) => {
    if (next?.app === ed?.app && off) { check(); return; }
    detach();
    ed = next;
    last = null;
    try { off = ed?.app?.onChangeEmitter?.on?.(() => { check(); }) ?? null; } catch { off = null; }
    let left = tries;
    const first = () => {
      timer = null;
      if (check() || stopped || left-- <= 0) return;
      timer = setT(first, retryMs);
    };
    first();
  }) ?? (() => {});
  const offClose = env.onEditorClose?.(() => { detach(); ed = null; last = null; }) ?? (() => {});
  return () => {
    stopped = true;
    detach();
    ed = null;
    try { offOpen(); } catch { /* gone */ }
    try { offClose(); } catch { /* gone */ }
  };
}
