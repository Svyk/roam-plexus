const OPEN_TITLE = "Close the right sidebar";
const CLOSED_TITLE = "Open the right sidebar (drag blocks onto the drawing)";

// Full-screen corner button that opens or closes Roam's right sidebar. Returns { refresh, dispose }.
export function mountFsCorner({ doc, outer, isOpen = () => false, open = () => {}, close = () => {}, onChange = () => {} } = {}) {
  if (!doc?.createElement || typeof outer?.appendChild !== "function") return { refresh() {}, dispose() {} };
  const wrap = doc.createElement("div");
  wrap.className = "plexus-fs-corner";
  const btn = doc.createElement("button");
  btn.type = "button";
  wrap.appendChild(btn);
  outer.appendChild(wrap);

  const sidebarOpen = () => { try { return !!isOpen(); } catch { return false; } };
  const refresh = () => {
    const on = sidebarOpen();
    const title = on ? OPEN_TITLE : CLOSED_TITLE;
    btn.className = `plexus-fs-sidebar-btn bp3-icon-standard ${on ? "bp3-icon-remove-column-right" : "bp3-icon-add-column-right"}`;
    btn.setAttribute("aria-label", title);
    btn.setAttribute("title", title);
  };
  const stop = (event) => event.stopPropagation();
  const onClick = (event) => {
    event.stopPropagation?.();
    try {
      if (sidebarOpen()) close(); else open();
    } catch (error) { console.warn("[plexus] sidebar toggle failed", error); }
    refresh();
    try { onChange(sidebarOpen()); } catch (error) { console.warn("[plexus] sidebar toggle onChange failed", error); }
  };
  btn.addEventListener("pointerdown", stop);
  btn.addEventListener("mousedown", stop);
  btn.addEventListener("click", onClick);
  refresh();

  return {
    refresh,
    dispose() {
      btn.removeEventListener("pointerdown", stop);
      btn.removeEventListener("mousedown", stop);
      btn.removeEventListener("click", onClick);
      try { wrap.remove(); } catch { /* detached */ }
    },
  };
}

// Remembers whether Plexus opened the right sidebar, so leaving full screen closes it again. Never touches the sidebar's windows.
export function createSidebarRestore({ isOpen = () => false, open = () => {}, close = () => {} } = {}) {
  let opened = false;
  const openNow = () => { try { return !!isOpen(); } catch { return false; } };
  return {
    open() {
      const was = openNow();
      open();
      if (!was) opened = true;
    },
    close() {
      opened = false;
      close();
    },
    restore() {
      if (!opened) return false;
      opened = false;
      if (!openNow()) return false;
      close();
      return true;
    },
  };
}
