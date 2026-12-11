// Vertical Library edge tab mounted on the middle of the right edge of a Plexus-managed editor container.
// Shown only when "Library button opens" is "Plexus library"; moves to sit against the Plexus side panel's left edge
// while the panel is open; shrinks to icon-only when the editor is shorter than COMPACT_HEIGHT_PX (220 px).
import { uiIconSvg } from "../model/ui-icons.js";
import { acquireFastTip } from "./fast-tip.js";

export const LIBRARY_EDGE_TAB_CLASS = "plexus-lib-tab";
export const LIBRARY_MANAGED_CLASS = "plexus-lib-managed";
export const COMPACT_HEIGHT_PX = 220;
export const LIBRARY_TAB_HINT = "Browse and add shapes from your libraries";

const hasClass = (node, cls) => {
  if (!node) return false;
  if (typeof node.classList?.contains === "function") return node.classList.contains(cls);
  return String(node.className ?? "").split(/\s+/).includes(cls);
};

const addClass = (node, cls) => {
  if (!node) return;
  try {
    if (typeof node.classList?.add === "function") node.classList.add(cls);
    else if (!hasClass(node, cls)) node.className = `${node.className ?? ""} ${cls}`.trim();
  } catch { /* detached */ }
};

const removeClass = (node, cls) => {
  if (!node) return;
  try {
    if (typeof node.classList?.remove === "function") node.classList.remove(cls);
    else node.className = String(node.className ?? "").split(/\s+/).filter((c) => c && c !== cls).join(" ");
  } catch { /* detached */ }
};

const existingTabs = (container) => {
  if (!container) return [];
  if (typeof container.querySelectorAll === "function") {
    try { return Array.from(container.querySelectorAll(`.${LIBRARY_EDGE_TAB_CLASS}`)); } catch { /* fallback */ }
  }
  return Array.from(container.children ?? []).filter((n) => hasClass(n, LIBRARY_EDGE_TAB_CLASS));
};

export function isCompactHeight(height) {
  const n = Number(height);
  return Number.isFinite(n) && n > 0 && n < COMPACT_HEIGHT_PX;
}

const containerHeight = (container) => {
  try {
    const h = Number(container?.getBoundingClientRect?.()?.height);
    if (Number.isFinite(h) && h > 0) return h;
  } catch { /* fallback */ }
  const client = Number(container?.clientHeight);
  if (Number.isFinite(client) && client > 0) return client;
  const offset = Number(container?.offsetHeight);
  return Number.isFinite(offset) && offset > 0 ? offset : 0;
};

export function mountLibraryEdgeTab({
  doc,
  container,
  onToggle,
  dark = false,
  panelState = null,
  ResizeObserverImpl = null,
} = {}) {
  if (!doc?.createElement || !container?.append) {
    return { el: null, syncPanel() {}, syncTheme() {}, syncHeight() {}, dispose() {} };
  }

  // Hot-reload / double-mount guard: remove any existing edge tab on this container before adding ours.
  for (const stale of existingTabs(container)) {
    try { stale.remove?.(); } catch { /* already gone */ }
  }

  addClass(container, LIBRARY_MANAGED_CLASS);

  const tab = doc.createElement("button");
  tab.type = "button";
  tab.className = `plexus-portal ${LIBRARY_EDGE_TAB_CLASS}`;
  tab.setAttribute?.("aria-label", "Library");
  tab.setAttribute?.("aria-pressed", "false");

  const ico = doc.createElement("span");
  ico.className = "plexus-lib-tab-ico";
  ico.setAttribute?.("aria-hidden", "true");
  ico.innerHTML = uiIconSvg("book-open", { size: 15 });

  const label = doc.createElement("span");
  label.className = "plexus-lib-tab-label";
  label.textContent = "Library";

  tab.append(ico, label);

  const tipHandle = acquireFastTip(doc);
  const detachTip = tipHandle.tip.attach(tab, {
    name: "Library",
    hint: LIBRARY_TAB_HINT,
    side: "left",
  });

  const onPointerDown = (e) => {
    e?.stopPropagation?.();
  };
  const onClick = (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    try { onToggle?.(); } catch (error) { console.warn("[plexus] library edge tab toggle failed", error); }
  };
  tab.addEventListener?.("pointerdown", onPointerDown);
  tab.addEventListener?.("click", onClick);

  container.append(tab);

  let disposed = false;

  const syncTheme = (isDark) => {
    if (disposed) return;
    if (isDark) addClass(tab, "plexus-dark");
    else removeClass(tab, "plexus-dark");
  };

  const syncHeight = (explicitHeight = null) => {
    if (disposed) return;
    const h = explicitHeight != null ? explicitHeight : containerHeight(container);
    const compact = isCompactHeight(h);
    if (compact) addClass(tab, "plexus-lib-tab--compact");
    else removeClass(tab, "plexus-lib-tab--compact");
    label.hidden = compact;
  };

  const syncPanel = ({ open = false, offset = 0, libraryActive = false } = {}) => {
    if (disposed) return;
    const rightPx = open ? Math.max(0, Math.round(Number(offset) || 0)) : 0;
    try { tab.style.setProperty?.("--plexus-lib-tab-right", `${rightPx}px`); } catch { /* fake style */ }
    if (hasClass(container, "full-screen")) tab.style.right = `${rightPx}px`;
    else tab.style.right = "0px";
    if (open) addClass(tab, "plexus-lib-tab--panel-open");
    else removeClass(tab, "plexus-lib-tab--panel-open");
    tab.setAttribute?.("aria-pressed", libraryActive ? "true" : "false");
  };

  syncTheme(dark);
  syncHeight();
  syncPanel(panelState ?? {});

  const view = doc.defaultView ?? null;
  let sizeWatch = null;
  const RO = ResizeObserverImpl ?? view?.ResizeObserver;
  if (typeof RO === "function") {
    try {
      sizeWatch = new RO(() => syncHeight());
      sizeWatch.observe(container);
    } catch { sizeWatch = null; }
  }

  return {
    el: tab,
    syncPanel,
    syncTheme,
    syncHeight,
    dispose() {
      if (disposed) return;
      disposed = true;
      try { sizeWatch?.disconnect?.(); } catch { /* already gone */ }
      sizeWatch = null;
      try { tab.removeEventListener?.("pointerdown", onPointerDown); } catch { /* gone */ }
      try { tab.removeEventListener?.("click", onClick); } catch { /* gone */ }
      try { detachTip(); } catch { /* gone */ }
      tipHandle.release();
      try { tab.remove?.(); } catch { /* gone */ }
      // Only clear the managed class when no newer mount has replaced our tab on this container.
      if (existingTabs(container).length === 0) removeClass(container, LIBRARY_MANAGED_CLASS);
    },
  };
}
