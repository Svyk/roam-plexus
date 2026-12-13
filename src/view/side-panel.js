// A panel docked to the right edge of the open drawing (not Roam's sidebar). One instance, tabs that render the
// first time they are shown, a title bar, a draggable width, collapse to a strip, and keys that never leave it.
// Other features add tabs with registerPanelTab; openSidePanel shows the panel and closeSidePanel removes it.
// With place "main" the panel docks instead to the right edge of Roam's main window (left of the right sidebar),
// follows that window's size through one ResizeObserver, and shows only the tabs named in `only` (a tab with
// mainOnly: true shows only there). closeAllSidePanels leaves a main-window panel alone: its owner closes it.
// By a drawing the panel can also float (setFloating): a window of its own with a draggable title bar and a resize
// corner, kept inside the viewport. Docked or floating, its bounds, width and active tab are kept in localStorage under
// a per-graph key (panelStateKey) and come back when the panel next opens (API-77, SCR-12). Nothing goes to the graph.
import { mainPlacement } from "../model/browse-anywhere.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const MIN_WIDTH = 240;
const MAX_WIDTH = 640;
const STRIP_WIDTH = 28;
const DEFAULT_WIDTH = 320;
const CANVAS = "canvas.excalidraw__canvas.interactive";

const registry = new Map();
const registryListeners = new Set();
const panelChangeListeners = new Set();
let current = null;
const memory = { width: DEFAULT_WIDTH, collapsed: false, loaded: false };
const FLOAT_MIN_WIDTH = 240;
const FLOAT_MIN_HEIGHT = 180;
const FLOAT_DEFAULT = { width: 360, height: 480 };
const STATE_PREFIX = "plexus-ui:side-panel";
const isPlainObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const finiteNum = (v) => typeof v === "number" && Number.isFinite(v);

// ---- saved panel state (UI only: localStorage, never the graph) ----
let stateOverride = null;
// Tests and hosts may point the saved state elsewhere: { storage, key }. No argument goes back to localStorage.
export function configurePanelState(opts) {
  stateOverride = isPlainObj(opts) ? { ...opts } : null;
}
const storageOf = (doc) => {
  if (stateOverride && "storage" in stateOverride) return stateOverride.storage ?? null;
  try { return doc?.defaultView?.localStorage ?? null; } catch { return null; }
};
// The localStorage key for this graph: plexus-ui:side-panel:<graph name, letters digits _ - only>.
export function panelStateKey(doc) {
  if (stateOverride?.key) return String(stateOverride.key);
  let graph = "";
  try { graph = String(doc?.defaultView?.roamAlphaAPI?.graph?.name ?? ""); } catch { graph = ""; }
  const safe = graph.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80) || "default";
  return `${STATE_PREFIX}:${safe}`;
}
function cleanState(raw) {
  const out = {};
  if (!isPlainObj(raw)) return out;
  if (typeof raw.floating === "boolean") out.floating = raw.floating;
  if (typeof raw.open === "boolean") out.open = raw.open;
  if (typeof raw.collapsed === "boolean") out.collapsed = raw.collapsed;
  if (typeof raw.active === "string" && raw.active && raw.active.length <= 160) out.active = raw.active;
  if (finiteNum(raw.width)) out.width = raw.width;
  const b = raw.bounds;
  if (isPlainObj(b) && [b.x, b.y, b.width, b.height].every(finiteNum)) out.bounds = { x: b.x, y: b.y, width: b.width, height: b.height };
  return out;
}
// { floating, bounds, active, open, width, collapsed } as last saved; {} when nothing is saved or storage is off.
export function readPanelState(doc) {
  const store = storageOf(doc);
  if (typeof store?.getItem !== "function") return {};
  try { return cleanState(JSON.parse(store.getItem(panelStateKey(doc)) ?? "null")); } catch { return {}; }
}
// Merges a patch into the saved state; returns the new state ({} when storage is off).
export function writePanelState(doc, patch) {
  const store = storageOf(doc);
  if (typeof store?.setItem !== "function") return {};
  const next = cleanState({ ...readPanelState(doc), ...(isPlainObj(patch) ? patch : {}) });
  try { store.setItem(panelStateKey(doc), JSON.stringify(next)); } catch (error) { warn("state save", error); }
  return next;
}

// Floating bounds kept inside a viewport of vw x vh: at least the minimum size, at most the viewport, never off-screen.
export function clampBounds(b, vw = 1200, vh = 800) {
  const W = Math.max(FLOAT_MIN_WIDTH, finiteNum(vw) ? vw : 1200);
  const H = Math.max(FLOAT_MIN_HEIGHT, finiteNum(vh) ? vh : 800);
  const src = isPlainObj(b) ? b : {};
  const width = Math.round(Math.max(FLOAT_MIN_WIDTH, Math.min(W, finiteNum(src.width) ? src.width : FLOAT_DEFAULT.width)));
  const height = Math.round(Math.max(FLOAT_MIN_HEIGHT, Math.min(H, finiteNum(src.height) ? src.height : FLOAT_DEFAULT.height)));
  const x = Math.round(Math.max(0, Math.min(W - width, finiteNum(src.x) ? src.x : W - width - 24)));
  const y = Math.round(Math.max(0, Math.min(H - height, finiteNum(src.y) ? src.y : 72)));
  return { x, y, width, height };
}

const emitPanelChange = () => {
  for (const cb of [...panelChangeListeners]) {
    try { cb(current); } catch (error) { warn("panel change", error); }
  }
};

export function onSidePanelChange(cb) {
  if (typeof cb !== "function") return () => {};
  panelChangeListeners.add(cb);
  return () => { panelChangeListeners.delete(cb); };
}

const warn = (what, error) => console.warn(`[plexus] side panel ${what} failed`, error);

const TEXT_INPUTS = new Set(["", "text", "search", "url", "email", "tel", "password", "number"]);
const writable = (node) => {
  const tag = String(node?.tagName ?? "").toLowerCase();
  if (tag === "textarea") return true;
  if (tag === "input") return TEXT_INPUTS.has(String(node.type ?? "").toLowerCase());
  return node?.isContentEditable === true;
};
const marked = (node) => {
  try { return (node?.getAttribute?.("data-plexus-passkeys") ?? null) !== null; } catch { return false; }
};

// True when a key on `target` should go on to Roam: a text box inside a data-plexus-passkeys subtree of `root`.
export function passKeys(root, target) {
  if (!root || !writable(target)) return false;
  for (let node = target; node && node !== root; node = node.parentNode) if (marked(node)) return true;
  return false;
}

const hasTab = (tab) => !!tab && typeof tab.id === "string" && tab.id && typeof tab.title === "string" && typeof tab.render === "function";
// Tabs with a finite `order` come first, lowest first; the rest keep the order they were added in.
const byOrder = (list) => list
  .map((t, i) => ({ t, i, o: finiteNum(t.order) ? t.order : Infinity }))
  .sort((a, b) => (a.o === b.o ? a.i - b.i : a.o - b.o))
  .map((x) => x.t);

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

// A person (or a script for them) closing the panel: it stays closed after a reload. keepState leaves the saved state.
export const closeSidePanel = (opts) => { current?.close(opts); };
// Closes every open drawing panel that belongs to this document (the drawing closed). The saved state is kept, so the
// panel comes back the way it was. Safe to call with none open.
export const closeAllSidePanels = (doc) => {
  for (const handle of [...openPanels]) {
    if ((doc === undefined || handle.doc === doc) && handle.place() !== "main") handle.close({ keepState: true });
  }
};
// The tabs every panel offers (registered ones), in panel order: [{ id, title, persist, icon, order }].
export const registeredPanelTabs = () => byOrder([...registry.values()]).map((t) => ({ id: t.id, title: t.title, persist: t.persist === true, ...(t.icon != null ? { icon: String(t.icon) } : {}), ...(finiteNum(t.order) ? { order: t.order } : {}) }));
export const sidePanelHandle = () => current;
export const rememberedPanelWidth = () => memory.width;

export const clampWidth = (px, viewport = 1200) => {
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor(viewport * 0.6)));
  const n = Number(px);
  return Number.isFinite(n) ? Math.round(Math.max(MIN_WIDTH, Math.min(max, n))) : DEFAULT_WIDTH;
};

const addClass = (el, c) => { try { el.classList?.add(c); } catch { /* detached */ } };
const removeClass = (el, c) => { try { el.classList?.remove(c); } catch { /* detached */ } };

// openSidePanel({ doc, tab, tabs, host, rightOffset, zIndex, focusCanvas, onClose, onTab, place, anchor, only }) -> handle.
// host is the full-screen editor container the panel narrows; tabs are extra tabs for this panel only.
// place "main" docks to `anchor` (Roam's main window) instead; `only` lists the tab ids to show, in that order.
export function openSidePanel({ doc, tab = null, tabs = [], host = null, rightOffset = 0, zIndex = 100003, focusCanvas = null, onClose = null, onTab = null, place, anchor = null, only, restore = true, floating: floatingIn } = {}) {
  if (!doc?.createElement || !doc.body) return null;
  if (current && current.doc === doc) {
    if (place !== undefined) current.setPlace(place, { anchor, zIndex });
    if (only !== undefined) current.setOnly(only);
    current.setHost(host, rightOffset);
    if (focusCanvas) current.setFocusCanvas(focusCanvas);
    if (floatingIn !== undefined) current.setFloating(floatingIn);
    if (tab) current.show(tab);
    current.focus();
    return current;
  }
  current?.close({ keepState: true });

  const view = doc.defaultView ?? null;
  const own = new Map();
  for (const t of tabs) if (hasTab(t)) own.set(t.id, t);
  let where = place === "main" ? "main" : "editor";
  let anchorEl = anchor ?? null;
  let onlyIds = Array.isArray(only) ? [...only] : null;
  let placeOff = [];
  const everyTab = () => byOrder([...registry.values(), ...[...own.values()].filter((t) => !registry.has(t.id))]);
  const tabList = () => {
    const list = everyTab().filter((t) => where === "main" || !t.mainOnly);
    if (!onlyIds) return list;
    return onlyIds.map((id) => list.find((t) => t.id === id)).filter(Boolean);
  };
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
  const saved = restore ? readPanelState(doc) : {};
  if (!memory.loaded) {
    memory.loaded = true;
    if (finiteNum(saved.width)) memory.width = clampWidth(saved.width, Number(view?.innerWidth) || 1200);
    if (typeof saved.collapsed === "boolean") memory.collapsed = saved.collapsed;
  }
  let width = memory.width;
  let collapsed = memory.collapsed;
  let floating = false;
  let bounds = null;
  const persist = (patch) => { if (!dead) writePanelState(doc, patch); };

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
  const floatBtn = mk("button", "plexus-sp-icon plexus-sp-float", "\u29c9");
  floatBtn.type = "button";
  const collapseBtn = mk("button", "plexus-sp-icon plexus-sp-collapse");
  collapseBtn.type = "button";
  const closeBtn = mk("button", "plexus-sp-icon plexus-sp-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute?.("aria-label", "Close panel");
  closeBtn.title = "Close panel";
  head.append(title, floatBtn, collapseBtn, closeBtn);
  const tabBar = mk("div", "plexus-sp-tabs");
  tabBar.setAttribute?.("role", "tablist");
  const body = mk("div", "plexus-sp-body");
  const strip = mk("button", "plexus-sp-strip", "Panel");
  strip.type = "button";
  strip.setAttribute?.("aria-label", "Open panel");
  strip.title = "Open panel";
  const resizer = mk("div", "plexus-sp-resize");
  resizer.setAttribute?.("aria-hidden", "true");
  root.append(grip, head, tabBar, body, strip, resizer);

  const viewportWidth = () => Number(view?.innerWidth) || 1200;
  const spot = () => {
    let rect = null;
    try { rect = anchorEl?.getBoundingClientRect?.() ?? null; } catch { rect = null; }
    return mainPlacement(rect, { width: viewportWidth(), height: Number(view?.innerHeight) || 800 });
  };
  // The width the panel may use: 60% of the viewport by a drawing, 60% of the main window in it.
  const room = () => (where === "main" ? spot().room : viewportWidth());

  const viewportHeight = () => Number(view?.innerHeight) || 800;
  const layout = () => {
    const w = collapsed ? STRIP_WIDTH : width;
    root.style.width = `${w}px`;
    floatBtn.title = floating ? "Dock panel" : "Undock panel";
    floatBtn.setAttribute?.("aria-label", floating ? "Dock panel" : "Undock panel");
    floatBtn.setAttribute?.("aria-pressed", floating ? "true" : "false");
    if (where === "main") addClass(floatBtn, "plexus-sp-float--off"); else removeClass(floatBtn, "plexus-sp-float--off");
    if (floating && where !== "main") {
      bounds = clampBounds(bounds, viewportWidth(), viewportHeight());
      root.style.left = `${bounds.x}px`;
      root.style.top = `${bounds.y}px`;
      root.style.width = `${bounds.width}px`;
      root.style.height = `${bounds.height}px`;
      root.style.right = "";
      root.style.bottom = "";
      addClass(root, "plexus-sp--floating");
      removeClass(root, "plexus-sp--main");
      removeClass(root, "plexus-sp--collapsed");
      unNarrow();
      if (current === handle) emitPanelChange();
      return;
    }
    removeClass(root, "plexus-sp--floating");
    if (root.style.left) root.style.left = "";
    if (root.style.height) root.style.height = "";
    if (where === "main") {
      const at = spot();
      root.style.right = `${at.right}px`;
      root.style.top = `${at.top}px`;
      root.style.bottom = `${at.bottom}px`;
      addClass(root, "plexus-sp--main");
    } else {
      root.style.right = `${offset}px`;
      try { root.style.setProperty?.("--plexus-sp-offset", `${offset}px`); } catch { /* fake style */ }
      root.style.top = "";
      root.style.bottom = "";
      removeClass(root, "plexus-sp--main");
    }
    if (collapsed) addClass(root, "plexus-sp--collapsed"); else removeClass(root, "plexus-sp--collapsed");
    collapseBtn.textContent = collapsed ? "‹" : "›";
    collapseBtn.title = collapsed ? "Open panel" : "Collapse panel";
    collapseBtn.setAttribute?.("aria-label", collapsed ? "Open panel" : "Collapse panel");
    grip.setAttribute?.("aria-valuenow", String(width));
    if (hostEl && where !== "main") {
      try { hostEl.style.setProperty("--plexus-sp-w", `${offset + w}px`); } catch { /* detached */ }
      addClass(hostEl, "plexus-sp-narrowed");
    }
    if (current === handle) emitPanelChange();
  };

  function unNarrow() {
    if (!hostEl) return;
    removeClass(hostEl, "plexus-sp-narrowed");
    try { hostEl.style.removeProperty("--plexus-sp-w"); } catch { /* detached */ }
  }

  const setHost = (el, right = 0) => {
    if (el !== hostEl) unNarrow();
    hostEl = el ?? null;
    offset = Math.max(0, Number(right) || 0);
    layout();
  };

  // ---- docking to the main window: one ResizeObserver on the anchor and the window's resize, only while docked there
  const unwatchPlace = () => {
    for (const off of placeOff.splice(0)) { try { off(); } catch { /* already gone */ } }
  };
  const watchPlace = () => {
    unwatchPlace();
    if (where !== "main") return;
    const relayout = () => { if (!dead) layout(); };
    const RO = view?.ResizeObserver;
    if (anchorEl && typeof RO === "function") {
      try {
        const ro = new RO(relayout);
        ro.observe(anchorEl);
        placeOff.push(() => ro.disconnect());
      } catch (error) { warn("resize watch", error); }
    }
    if (typeof view?.addEventListener === "function") {
      view.addEventListener("resize", relayout);
      placeOff.push(() => view.removeEventListener?.("resize", relayout));
    }
  };

  const setPlace = (next, { anchor: a = null, zIndex: z } = {}) => {
    const to = next === "main" ? "main" : "editor";
    if (to === "main") { unNarrow(); hostEl = null; floating = false; watchFloat(); }
    where = to;
    anchorEl = to === "main" ? a ?? anchorEl : null;
    if (z != null) root.style.zIndex = String(z);
    width = memory.width = clampWidth(width, room());
    syncTabs();
    layout();
    watchPlace();
  };

  const setOnly = (ids) => {
    onlyIds = Array.isArray(ids) ? [...ids] : null;
    syncTabs();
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
    if (where !== "main") persist({ active: id });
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
    if (current === handle) emitPanelChange();
    return true;
  };

  const addTabButton = (t) => {
    if (buttons.has(t.id)) return;
    const b = mk("button", "plexus-sp-tab", t.icon == null ? t.title : null);
    if (t.icon != null) {
      const icon = mk("span", "plexus-sp-tab-icon", String(t.icon));
      icon.setAttribute?.("aria-hidden", "true");
      b.append(icon, mk("span", "plexus-sp-tab-label", t.title));
    }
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

  // Tab buttons for exactly the tabs this place shows, in their order; a hidden tab keeps its pane, out of sight.
  function syncTabs() {
    const list = tabList();
    const ids = new Set(list.map((t) => t.id));
    for (const [bid, b] of [...buttons]) {
      if (ids.has(bid)) continue;
      b.remove?.();
      buttons.delete(bid);
      const pane = panes.get(bid);
      if (pane) { pane.setAttribute?.("hidden", ""); addClass(pane, "plexus-sp-pane--off"); }
    }
    for (const t of list) {
      if (!buttons.has(t.id)) addTabButton(t);
      tabBar.append(buttons.get(t.id));
    }
    if (dead) return;
    if (!active || !ids.has(active)) {
      active = null;
      if (list[0]) show(list[0].id);
    }
  }

  const onRegistry = (what, t) => {
    if (dead) return;
    if (what === "add") {
      syncTabs();
      // A tab that comes back after a reload takes its place again when it was the one showing.
      if (t.persist === true && t.id !== active && readPanelState(doc).active === t.id && tabList().some((x) => x.id === t.id)) show(t.id);
    } else { dropTab(t); syncTabs(); }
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
      const right = where === "main" ? spot().right : offset;
      const next = clampWidth(viewportWidth() - (Number(ev.clientX) || 0) - right, room());
      if (next === width) return;
      width = memory.width = next;
      layout();
    };
    const up = () => { endDrag(); persist({ width }); };
    for (const [type, fn] of [["pointermove", move], ["pointerup", up], ["pointercancel", up]]) {
      doc.addEventListener(type, fn, true);
      dragListeners.push([doc, type, fn]);
    }
  });
  on(grip, "keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault?.();
    width = memory.width = clampWidth(width + (e.key === "ArrowLeft" ? 16 : -16), room());
    layout();
    persist({ width });
  });

  // ---- floating: move by the title bar, resize by the corner, both kept inside the viewport
  const track = (onMove, onEnd) => {
    const up = () => { endDrag(); onEnd(); };
    for (const [type, fn] of [["pointermove", onMove], ["pointerup", up], ["pointercancel", up]]) {
      doc.addEventListener(type, fn, true);
      dragListeners.push([doc, type, fn]);
    }
  };
  on(head, "pointerdown", (e) => {
    if (!floating || (e.button != null && e.button !== 0)) return;
    const tag = String(e.target?.tagName ?? "").toLowerCase();
    if (tag === "button" || tag === "input") return;
    e.preventDefault?.();
    const start = { x: Number(e.clientX) || 0, y: Number(e.clientY) || 0, b: { ...bounds } };
    addClass(root, "plexus-sp--dragging");
    track((ev) => {
      bounds = clampBounds({ ...start.b, x: start.b.x + (Number(ev.clientX) || 0) - start.x, y: start.b.y + (Number(ev.clientY) || 0) - start.y }, viewportWidth(), viewportHeight());
      layout();
    }, () => persist({ bounds: { ...bounds } }));
  });
  on(resizer, "pointerdown", (e) => {
    if (!floating || (e.button != null && e.button !== 0)) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    const start = { x: Number(e.clientX) || 0, y: Number(e.clientY) || 0, b: { ...bounds } };
    addClass(root, "plexus-sp--dragging");
    track((ev) => {
      const vw = viewportWidth();
      const vh = viewportHeight();
      const w = Math.min(vw - start.b.x, start.b.width + (Number(ev.clientX) || 0) - start.x);
      const h = Math.min(vh - start.b.y, start.b.height + (Number(ev.clientY) || 0) - start.y);
      bounds = clampBounds({ ...start.b, width: w, height: h }, vw, vh);
      layout();
    }, () => persist({ bounds: { ...bounds } }));
  });
  // Floating moves the panel into a window of its own (the drawing is no longer narrowed); docking puts it back.
  const setFloating = (value) => {
    const next = !!value;
    if (dead || where === "main") return false;
    if (next === floating) return true;
    floating = next;
    if (floating) {
      collapsed = memory.collapsed = false;
      bounds = clampBounds(bounds ?? readPanelState(doc).bounds ?? null, viewportWidth(), viewportHeight());
    }
    layout();
    watchFloat();
    persist({ floating, ...(bounds ? { bounds: { ...bounds } } : {}), collapsed });
    return true;
  };
  on(floatBtn, "click", (e) => { e.stopPropagation?.(); setFloating(!floating); });
  // The window's resize keeps a floating panel on screen; listened to only while floating.
  let floatWatch = null;
  const onViewportResize = () => { if (floating && !dead) layout(); };
  function watchFloat() {
    if (floating && !dead && !floatWatch && typeof view?.addEventListener === "function") {
      view.addEventListener("resize", onViewportResize);
      floatWatch = () => view.removeEventListener?.("resize", onViewportResize);
    } else if ((!floating || dead) && floatWatch) {
      floatWatch();
      floatWatch = null;
    }
  }

  const setCollapsed = (value) => {
    if (floating) return;
    collapsed = memory.collapsed = !!value;
    layout();
    persist({ collapsed });
    if (!collapsed) focus();
  };
  on(collapseBtn, "click", (e) => { e.stopPropagation?.(); setCollapsed(!collapsed); });
  on(strip, "click", (e) => { e.stopPropagation?.(); setCollapsed(false); });
  on(closeBtn, "click", (e) => { e.stopPropagation?.(); handle.close(); });

  // ---- keys: nothing typed here reaches Roam or Excalidraw; Escape goes to the canvas first, then closes
  // A tab can mark a subtree with data-plexus-passkeys (a Roam block editor): keys typed into a text box there go on
  // to Roam's document handlers. The panel sits on <body>, outside Excalidraw's container, so only Excalidraw's
  // document keydown could see them, and it ignores keys whose target is a text box (all but Escape, kept here).
  const inside = (node) => { try { return !!node && root.contains(node); } catch { return false; } };
  const passes = (e) => passKeys(root, e.target) && e.key !== "Escape";
  for (const type of ISOLATED) on(root, type, (e) => { if (!passes(e)) e.stopPropagation?.(); });
  on(root, "keydown", (e) => {
    if (!passes(e)) e.stopPropagation?.();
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
      // By Roam's main window there is no canvas to go back to: Escape closes and hands focus back to the page.
      if (where === "main") { handle.close(); focusOnCanvas(); return; }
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
    place: () => where,
    setPlace,
    setOnly,
    activeTab: () => active,
    tabIds: () => tabList().map((t) => t.id),
    tabs: () => tabList().map((t) => ({ id: t.id, title: t.title, active: t.id === active, persist: t.persist === true })),
    isCollapsed: () => collapsed,
    isFloating: () => floating,
    setFloating,
    bounds: () => (floating && bounds ? { ...bounds } : null),
    setBounds(b) {
      if (!floating || !isPlainObj(b)) return null;
      bounds = clampBounds({ ...bounds, ...b }, viewportWidth(), viewportHeight());
      layout();
      persist({ bounds: { ...bounds } });
      return { ...bounds };
    },
    width: () => width,
    edgeOffset: () => (where === "main" ? 0 : offset + (collapsed ? STRIP_WIDTH : width)),
    show,
    focus,
    setHost,
    setFocusCanvas: (fn) => { canvasFocus = fn; },
    collapse: setCollapsed,
    setWidth: (px) => { width = memory.width = clampWidth(px, room()); layout(); persist({ width }); },
    // Tells every rendered tab that the drawing behind the panel changed.
    refresh() {
      for (const t of tabList()) {
        if (!panes.has(t.id)) continue;
        try { t.refresh?.(panes.get(t.id)); } catch (error) { warn(`tab ${t.id} refresh`, error); }
      }
    },
    // close() is a person closing it: saved as closed. close({ keepState: true }) leaves the saved state as it is.
    close(opts) {
      if (dead) return;
      if (where !== "main" && !(isPlainObj(opts) && opts.keepState === true)) writePanelState(doc, { open: false });
      dead = true;
      watchFloat();
      registryListeners.delete(onRegistry);
      endDrag();
      unwatchPlace();
      for (const [node, type, fn, opts] of listeners.splice(0)) node.removeEventListener?.(type, fn, opts);
      for (const t of everyTab()) {
        if (!panes.has(t.id)) continue;
        try { t.dispose?.(panes.get(t.id)); } catch (error) { warn(`tab ${t.id} dispose`, error); }
      }
      panes.clear();
      buttons.clear();
      unNarrow();
      try { root.remove?.(); } catch (error) { warn("remove", error); }
      if (current === handle) current = null;
      openPanels.delete(handle);
      emitPanelChange();
      try { onClose?.(); } catch (error) { warn("close callback", error); }
    },
  };

  for (const t of tabList()) addTabButton(t);
  if (where === "main") width = memory.width = clampWidth(width, room());
  const wantFloat = floatingIn !== undefined ? !!floatingIn : saved.floating === true;
  if (wantFloat && where !== "main") {
    floating = true;
    collapsed = false;
    bounds = clampBounds(saved.bounds ?? null, viewportWidth(), viewportHeight());
  }
  layout();
  watchFloat();
  watchPlace();
  try {
    doc.body.append(root);
  } catch (error) {
    warn("open", error);
    handle.close();
    return null;
  }
  current = handle;
  openPanels.add(handle);
  if (where !== "main") writePanelState(doc, { open: true, floating });
  const remembered = saved.active && tabList().some((t) => t.id === saved.active) ? saved.active : null;
  const first = tab && tabList().some((t) => t.id === tab) ? tab : remembered ?? tabList()[0]?.id;
  if (first) show(first);
  else emitPanelChange();
  focus();
  return handle;
}
