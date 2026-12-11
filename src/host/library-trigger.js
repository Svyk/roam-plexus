// Intercepts Excalidraw 0.18's native Library button (label.sidebar-trigger__label-element) in capture phase
// and closes Excalidraw's native library sidebar if it opens via keyboard shortcut or restored state.
// Verified in Excalidraw v0.18.0:
//   - SidebarTrigger.tsx renders <label title="Library" class="sidebar-trigger__label-element">
//   - DEFAULT_SIDEBAR = { name: "default", defaultTab: "library" } (constants.ts:404)
//   - App.toggleSidebar({ name, tab, force }) sets openSidebar state (App.tsx:3966-3996, also exposed on excalidrawAPI at App.tsx:742)
//   - App.onChangeEmitter triggers (elements, appState, files) on state changes (App.tsx:2884)

const hasClass = (node, cls) => {
  if (!node) return false;
  if (typeof node.classList?.contains === "function") return node.classList.contains(cls);
  return String(node.className ?? "").split(/\s+/).includes(cls);
};

// Finds Excalidraw's Library trigger <label> at or above `target` within `container`.
export function findLibraryTrigger(target, container) {
  for (let n = target; n && n !== container; n = n.parentNode) {
    if (String(n.tagName ?? "").toLowerCase() !== "label") continue;
    if (!hasClass(n, "sidebar-trigger__label-element")) continue;
    const title = String(n.getAttribute?.("title") ?? n.title ?? "").trim().toLowerCase();
    if (title === "library") return n;
    if (!title && n.querySelector?.(".default-sidebar-trigger")) return n;
  }
  return null;
}

// True when Excalidraw's openSidebar state represents the built-in Library sidebar (not e.g. canvas search).
export function isNativeLibrarySidebar(openSidebar) {
  if (!openSidebar || typeof openSidebar !== "object") return false;
  if (openSidebar.name !== "default") return false;
  return !openSidebar.tab || openSidebar.tab === "library";
}

// Closes Excalidraw's native default sidebar via App.toggleSidebar (v0.18.0), with api/setState fallbacks.
export function closeNativeSidebar(app) {
  if (!app) return false;
  try {
    if (typeof app.toggleSidebar === "function") {
      app.toggleSidebar({ name: "default", force: false });
      return true;
    }
    if (typeof app.api?.toggleSidebar === "function") {
      app.api.toggleSidebar({ name: "default", force: false });
      return true;
    }
    if (typeof app.setState === "function") {
      app.setState({ openSidebar: null });
      return true;
    }
  } catch (error) {
    console.warn("[plexus] closing native library sidebar failed", error);
  }
  return false;
}

// Installs capture-phase pointerdown/click interception on `container` and watches `app` for native sidebar opens.
// Returns a cleanup function that removes every listener and subscription.
export function installLibraryTrigger({ container, app, enabled = () => true, onToggle, onNativeOpened } = {}) {
  let stopped = false;
  let suppressing = false;
  const offs = [];

  const isOn = () => {
    try { return !stopped && !!enabled(); } catch { return false; }
  };

  const onPointerDown = (e) => {
    if (!isOn() || !findLibraryTrigger(e?.target, container)) return;
    e.preventDefault?.();
    e.stopPropagation?.();
  };

  const onClick = (e) => {
    if (!isOn() || !findLibraryTrigger(e?.target, container)) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    try { onToggle?.(); } catch (error) { console.warn("[plexus] library trigger toggle failed", error); }
  };

  if (typeof container?.addEventListener === "function") {
    container.addEventListener("pointerdown", onPointerDown, true);
    container.addEventListener("click", onClick, true);
    offs.push(() => {
      try { container.removeEventListener("pointerdown", onPointerDown, true); } catch { /* already gone */ }
      try { container.removeEventListener("click", onClick, true); } catch { /* already gone */ }
    });
  }

  const checkSidebar = (openSidebar) => {
    if (suppressing || !isOn() || !isNativeLibrarySidebar(openSidebar)) return;
    suppressing = true;
    try {
      closeNativeSidebar(app);
      onNativeOpened?.();
    } catch (error) {
      console.warn("[plexus] native library sidebar suppression failed", error);
    } finally {
      suppressing = false;
    }
  };

  if (typeof app?.onChangeEmitter?.on === "function") {
    try {
      const off = app.onChangeEmitter.on((_els, appState) => {
        checkSidebar(appState?.openSidebar ?? app?.state?.openSidebar);
      });
      if (typeof off === "function") offs.push(() => { try { off(); } catch { /* already gone */ } });
    } catch (error) {
      console.warn("[plexus] library sidebar watch failed", error);
    }
  }

  // Catch a native library sidebar already restored when the editor opens.
  checkSidebar(app?.state?.openSidebar);

  return () => {
    if (stopped) return;
    stopped = true;
    for (const off of offs.splice(0)) off();
  };
}
