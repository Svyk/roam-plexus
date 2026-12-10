// A panel docked to the right edge of the open drawing (not Roam's sidebar). One instance, tabs that render the
// first time they are shown, a title bar, a draggable width, collapse to a strip, and keys that never leave it.
// Other features add tabs with registerPanelTab; openSidePanel shows the panel and closeSidePanel removes it.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const MIN_WIDTH = 240;
const MAX_WIDTH = 640;
const STRIP_WIDTH = 28;
const DEFAULT_WIDTH = 320;
const CANVAS = "canvas.excalidraw__canvas.interactive";

const registry = new Map();
const registryListeners = new Set();
let current = null;
const memory = { width: DEFAULT_WIDTH, collapsed: false };

const warn = (what, error) => console.warn(`[plexus] side panel ${what} failed`, error);

const hasTab = (tab) => !!tab && typeof tab.id === "string" && tab.id && typeof tab.title === "string" && typeof tab.render === "function";

// Adds a tab to every future panel and to the open one. Returns a function that removes it again.
export function registerPanelTab(tab) {
  if (!hasTab(tab)) throw new Error("A panel tab needs an id, a title and a render function");
  registry.set(tab.id, tab);
  for (const cb of [...registryListeners]) {
    try { cb("add", tab); } catch (error) { warn("tab add", error); }
  }
  return () => {
    if (registry.get(tab.id) !== tab) return;
    registry.delete(tab.id);
    for (const cb of [...registryListeners]) {
      try { cb("remove", tab); } catch (error) { warn("tab remove", error); }
    }
  };
}

const openPanels = new Set();

export const closeSidePanel = () => { current?.close(); };
// Closes every open panel that belongs to this document. Safe to call with none open.
export const closeAllSidePanels = (doc) => {
  for (const handle of [...openPanels]) {
    if (doc === undefined || handle.doc === doc) handle.close();
  }
};
export const sidePanelHandle = () => current;
export const rememberedPanelWidth = () => memory.width;

export const clampWidth = (px, viewport = 1200) => {
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(viewport * 0.6)));
  const n = Number(px);
  return Number.isFinite(n) ? Math.round(Math.max(MIN_WIDTH, Math.min(max, n))) : DEFAULT_WIDTH;
};

const addClass = (el, c) => { try { el.classList?.add(c); } catch { /* detached */ } };
const removeClass = (el, c) => { try { el.classList?.remove(c); } catch { /* detached */ } };

// openSidePanel({ doc, tab, tabs, host, rightOffset, zIndex, focusCanvas, onClose, onTab }) -> handle.
// host is the full-screen editor container the panel narrows; tabs are extra tabs for this panel only.
export function openSidePanel({ doc, tab = null, tabs = [], host = null, rightOffset = 0, zIndex = 100003, focusCanvas = null, onClose = null, onTab = null } = {}) {
  if (!doc?.createElement || !doc.body) return null;
  if (current && current.doc === doc) {
    current.setHost(host, rightOffset);
    if (focusCanvas) current.setFocusCanvas(focusCanvas);
    if (tab) current.show(tab);
    current.focus();
    return current;
  }
  current?.close();

  const view = doc.defaultView ?? null;
  const own = new Map();
  for (const t of tabs) if (hasTab(t)) own.set(t.id, t);
  const tabList = () => [...registry.values(), ...[...own.values()].filter((t) => !registry.has(t.id))];
  const panes = new Map();
  const buttons = new Map();
  const listeners = [];
  const dragListeners = [];
  let hostEl = host ?? null;
  let offset = Math.max(0, Number(rightOffset) || 0);
  let active = null;
  let dead = false;
  let armed = false;
  let canvasFocus = focusCanvas;
  let width = memory.width;
  let collapsed = memory.collapsed;

  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); listeners.push([node, type, fn, opts]); };

  const root = mk("div", "plexus-portal plexus-sp");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "complementary");
  root.setAttribute?.("aria-label", "Plexus panel");
  const grip = mk("div", "plexus-sp-grip");
  grip.setAttribute?.("role", "separator");
  grip.setAttribute?.("aria-orientation", "vertical");
  grip.setAttribute?.("aria-label", "Panel width");
  grip.setAttribute?.("tabindex", "0");
  const head = mk("div", "plexus-sp-head");
  const title = mk("div", "plexus-sp-title", "Plexus");
  const collapseBtn = mk("button", "plexus-sp-icon plexus-sp-collapse");
  collapseBtn.type = "button";
  const closeBtn = mk("button", "plexus-sp-icon plexus-sp-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute?.("aria-label", "Close panel");
  closeBtn.title = "Close panel";
  head.append(title, collapseBtn, closeBtn);
  const tabBar = mk("div", "plexus-sp-tabs");
  tabBar.setAttribute?.("role", "tablist");
  const body = mk("div", "plexus-sp-body");
  const strip = mk("button", "plexus-sp-strip", "Panel");
  strip.type = "button";
  strip.setAttribute?.("aria-label", "Open panel");
  strip.title = "Open panel";
  root.append(grip, head, tabBar, body, strip);

  const viewportWidth = () => Number(view?.innerWidth) || 1200;

  const layout = () => {
    const w = collapsed ? STRIP_WIDTH : width;
    root.style.width = `${w}px`;
    root.style.right = `${offset}px`;
    if (collapsed) addClass(root, "plexus-sp--collapsed"); else removeClass(root, "plexus-sp--collapsed");
    collapseBtn.textContent = collapsed ? "‹" : "›";
    collapseBtn.title = collapsed ? "Open panel" : "Collapse panel";
    collapseBtn.setAttribute?.("aria-label", collapsed ? "Open panel" : "Collapse panel");
    grip.setAttribute?.("aria-valuenow", String(width));
    if (hostEl) {
      try { hostEl.style.setProperty("--plexus-sp-w", `${offset + w}px`); } catch { /* detached */ }
      addClass(hostEl, "plexus-sp-narrowed");
    }
  };

  const unNarrow = () => {
    if (!hostEl) return;
    removeClass(hostEl, "plexus-sp-narrowed");
    try { hostEl.style.removeProperty("--plexus-sp-w"); } catch { /* detached */ }
  };

  const setHost = (el, right = 0) => {
    if (el !== hostEl) unNarrow();
    hostEl = el ?? null;
    offset = Math.max(0, Number(right) || 0);
    layout();
  };

  const focusOnCanvas = () => {
    try {
      if (typeof canvasFocus === "function" && canvasFocus() !== false) return true;
    } catch (error) { warn("canvas focus", error); }
    try {
      const target = hostEl?.querySelector?.(CANVAS) ?? hostEl?.querySelector?.(".excalidraw");
      if (target?.focus) { target.focus(); return true; }
    } catch (error) { warn("canvas focus", error); }
    try { doc.activeElement?.blur?.(); } catch { /* nothing focused */ }
    return false;
  };

  const renderTab = (t) => {
    let pane = panes.get(t.id);
    if (pane) return pane;
    pane = mk("div", "plexus-sp-pane");
    pane.setAttribute?.("role", "tabpanel");
    panes.set(t.id, pane);
    body.append(pane);
    try {
      t.render(pane, { doc, panel: handle, close: () => handle.close(), isActive: () => active === t.id });
    } catch (error) {
      warn(`tab ${t.id} render`, error);
      pane.textContent = "This tab could not load.";
    }
    return pane;
  };

  const show = (id) => {
    const t = tabList().find((x) => x.id === id);
    if (!t || dead) return false;
    active = id;
    const pane = renderTab(t);
    for (const [pid, p] of panes) {
      const on_ = pid === id;
      if (on_) { p.removeAttribute?.("hidden"); removeClass(p, "plexus-sp-pane--off"); }
      else { p.setAttribute?.("hidden", ""); addClass(p, "plexus-sp-pane--off"); }
    }
    for (const [bid, b] of buttons) {
      const sel = bid === id;
      b.setAttribute?.("aria-selected", sel ? "true" : "false");
      b.setAttribute?.("tabindex", sel ? "0" : "-1");
      if (sel) addClass(b, "is-active"); else removeClass(b, "is-active");
    }
    try { t.onShow?.(pane); } catch (error) { warn(`tab ${id} show`, error); }
    try { onTab?.(id); } catch (error) { warn("tab callback", error); }
    return true;
  };

  const addTabButton = (t) => {
    if (buttons.has(t.id)) return;
    const b = mk("button", "plexus-sp-tab", t.title);
    b.type = "button";
    b.setAttribute?.("role", "tab");
    b.setAttribute?.("aria-selected", "false");
    b.setAttribute?.("tabindex", "-1");
    on(b, "click", (e) => { e.stopPropagation?.(); show(t.id); });
    on(b, "keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const ids = tabList().map((x) => x.id);
      const at = ids.indexOf(t.id);
      const next = ids[(at + (e.key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
      e.preventDefault?.();
      if (next && show(next)) buttons.get(next)?.focus?.();
    });
    buttons.set(t.id, b);
    tabBar.append(b);
  };

  const dropTab = (t) => {
    const pane = panes.get(t.id);
    try { t.dispose?.(pane); } catch (error) { warn(`tab ${t.id} dispose`, error); }
    pane?.remove?.();
    panes.delete(t.id);
    const b = buttons.get(t.id);
    b?.remove?.();
    buttons.delete(t.id);
    if (active === t.id) {
      active = null;
      const first = tabList()[0];
      if (first) show(first.id);
    }
  };

  const onRegistry = (what, t) => {
    if (dead) return;
    if (what === "add") { addTabButton(t); if (!active) show(t.id); }
    else dropTab(t);
  };
  registryListeners.add(onRegistry);

  // ---- width drag and keys on the grip
  const endDrag = () => {
    for (const [node, type, fn] of dragListeners.splice(0)) node.removeEventListener?.(type, fn, true);
    removeClass(root, "plexus-sp--dragging");
  };
  on(grip, "pointerdown", (e) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    if (collapsed) return;
    addClass(root, "plexus-sp--dragging");
    const move = (ev) => {
      const next = clampWidth(viewportWidth() - (Number(ev.clientX) || 0) - offset, viewportWidth());
      if (next === width) return;
      width = memory.width = next;
      layout();
    };
    const up = () => endDrag();
    for (const [type, fn] of [["pointermove", move], ["pointerup", up], ["pointercancel", up]]) {
      doc.addEventListener(type, fn, true);
      dragListeners.push([doc, type, fn]);
    }
  });
  on(grip, "keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault?.();
    width = memory.width = clampWidth(width + (e.key === "ArrowLeft" ? 16 : -16), viewportWidth());
    layout();
  });

  const setCollapsed = (value) => {
    collapsed = memory.collapsed = !!value;
    layout();
    if (!collapsed) focus();
  };
  on(collapseBtn, "click", (e) => { e.stopPropagation?.(); setCollapsed(!collapsed); });
  on(strip, "click", (e) => { e.stopPropagation?.(); setCollapsed(false); });
  on(closeBtn, "click", (e) => { e.stopPropagation?.(); handle.close(); });

  // ---- keys: nothing typed here reaches Roam or Excalidraw; Escape goes to the canvas first, then closes
  const inside = (node) => { try { return !!node && root.contains(node); } catch { return false; } };
  for (const type of ISOLATED) on(root, type, (e) => e.stopPropagation?.());
  on(root, "keydown", (e) => {
    e.stopPropagation?.();
    if (e.key !== "Escape") armed = false;
  });
  on(doc, "keydown", (e) => {
    if (e.key !== "Escape") { if (armed && !inside(e.target)) armed = false; return; }
    if (e.isComposing) return;
    if (inside(e.target) || inside(doc.activeElement)) {
      // A text box with something in it takes Escape itself (it clears); an empty one lets the panel act.
      const tag = String(e.target?.tagName ?? e.target?.tag ?? "").toLowerCase();
      if ((tag === "input" || tag === "textarea") && String(e.target.value ?? "") !== "") return;
      e.preventDefault?.();
      e.stopPropagation?.();
      focusOnCanvas();
      armed = true;
      return;
    }
    if (armed) { armed = false; handle.close(); }
  }, true);
  on(doc, "pointerdown", () => { armed = false; }, true);
  on(root, "pointerdown", (e) => e.stopPropagation?.());
  on(root, "mousedown", (e) => e.stopPropagation?.());
  on(root, "click", (e) => e.stopPropagation?.());

  function focus() {
    const b = buttons.get(active);
    try { (b ?? root).focus?.(); } catch { /* detached */ }
  }

  const handle = {
    doc,
    el: root,
    isOpen: () => !dead,
    activeTab: () => active,
    tabIds: () => tabList().map((t) => t.id),
    isCollapsed: () => collapsed,
    width: () => width,
    show,
    focus,
    setHost,
    setFocusCanvas: (fn) => { canvasFocus = fn; },
    collapse: setCollapsed,
    setWidth: (px) => { width = memory.width = clampWidth(px, viewportWidth()); layout(); },
    // Tells every rendered tab that the drawing behind the panel changed.
    refresh() {
      for (const t of tabList()) {
        if (!panes.has(t.id)) continue;
        try { t.refresh?.(panes.get(t.id)); } catch (error) { warn(`tab ${t.id} refresh`, error); }
      }
    },
    close() {
      if (dead) return;
      dead = true;
      registryListeners.delete(onRegistry);
      endDrag();
      for (const [node, type, fn, opts] of listeners.splice(0)) node.removeEventListener?.(type, fn, opts);
      for (const t of tabList()) {
        if (!panes.has(t.id)) continue;
        try { t.dispose?.(panes.get(t.id)); } catch (error) { warn(`tab ${t.id} dispose`, error); }
      }
      panes.clear();
      buttons.clear();
      unNarrow();
      try { root.remove?.(); } catch (error) { warn("remove", error); }
      if (current === handle) current = null;
      openPanels.delete(handle);
      try { onClose?.(); } catch (error) { warn("close callback", error); }
    },
  };

  for (const t of tabList()) addTabButton(t);
  layout();
  try {
    doc.body.append(root);
  } catch (error) {
    warn("open", error);
    handle.close();
    return null;
  }
  current = handle;
  openPanels.add(handle);
  const first = tab && tabList().some((t) => t.id === tab) ? tab : tabList()[0]?.id;
  if (first) show(first);
  focus();
  return handle;
}
