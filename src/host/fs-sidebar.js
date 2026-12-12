import { SIDEBAR_SELECTOR, sidebarInset } from "../model/fs-sidebar.js";

export const FS_RIGHT_VAR = "--plexus-fs-right";
export const FS_ATTR = "data-plexus-fs-room";

// Keeps a full-screen drawing clear of Roam's right sidebar while it is open. Returns { refresh, stop }.
export function startFsSidebar({ doc, win = globalThis, outer, getEnabled = () => true, onChange = () => {} } = {}) {
  if (typeof outer?.style?.setProperty !== "function" || typeof outer.style.removeProperty !== "function") return { refresh() {}, stop() {} };
  let applied = 0;
  let stopped = false;
  let sidebar = null;
  let ro = null;
  let mo = null;

  // The Plexus side panel lives on <body>, so the room is mirrored there for it.
  const body = doc?.body ?? null;
  const clear = () => {
    outer.style.removeProperty(FS_RIGHT_VAR);
    outer.removeAttribute?.(FS_ATTR);
    try { body?.style?.removeProperty?.(FS_RIGHT_VAR); body?.removeAttribute?.(FS_ATTR); } catch { /* detached */ }
  };

  const watch = (el) => {
    if (el === sidebar) return;
    try { ro?.disconnect?.(); } catch { /* already gone */ }
    sidebar = el;
    if (el && typeof win.ResizeObserver === "function") {
      try {
        ro = new win.ResizeObserver(() => refresh());
        ro.observe(el);
      } catch (error) { console.warn("[plexus] sidebar resize observer failed", error); ro = null; }
    } else ro = null;
  };

  function refresh() {
    if (stopped) return;
    const el = doc?.querySelector?.(SIDEBAR_SELECTOR) ?? null;
    watch(el);
    let rect = null;
    try { rect = el?.getBoundingClientRect?.() ?? null; } catch { rect = null; }
    const inset = sidebarInset({ enabled: !!getEnabled(), rect, viewportWidth: win.innerWidth });
    if (inset === applied) { notify(); return; }
    applied = inset;
    if (inset > 0) {
      outer.style.setProperty(FS_RIGHT_VAR, `${inset}px`);
      outer.setAttribute?.(FS_ATTR, "");
      try { body?.style?.setProperty?.(FS_RIGHT_VAR, `${inset}px`); body?.setAttribute?.(FS_ATTR, ""); } catch { /* detached */ }
    } else clear();
    try { win.dispatchEvent?.(new win.Event("resize")); } catch { /* no Event constructor */ }
    notify();
  }

  function notify() {
    try { onChange(); } catch (error) { console.warn("[plexus] sidebar onChange failed", error); }
  }

  if (typeof win.MutationObserver === "function" && doc?.body) {
    try {
      mo = new win.MutationObserver(() => {
        const el = doc.querySelector?.(SIDEBAR_SELECTOR) ?? null;
        if (el !== sidebar) refresh();
      });
      mo.observe(doc.body, { childList: true, subtree: true });
    } catch (error) { console.warn("[plexus] sidebar observer failed", error); mo = null; }
  }
  win.addEventListener?.("resize", refresh);
  refresh();

  return {
    refresh,
    stop() {
      if (stopped) return;
      stopped = true;
      try { ro?.disconnect?.(); } catch { /* already gone */ }
      try { mo?.disconnect?.(); } catch { /* already gone */ }
      win.removeEventListener?.("resize", refresh);
      clear();
      sidebar = null;
    },
  };
}
