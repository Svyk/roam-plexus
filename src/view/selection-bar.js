// The selection bar DOM: a small toolbar of at most six buttons above the selection. It never takes focus.
// mousedown is prevented on the bar (the focus change is its default action) and the buttons have tabindex -1, so a
// click leaves the selection and the canvas focus alone. pointerdown is left alone. The caller owns the timing (when to show, where to place); this file builds, places and removes.
import { FADE_MS } from "../model/selection-bar-tools.js";

const EDITOR_PANELS = [".App-menu__left .Island", ".App-toolbar-container", ".App-menu_top .Island", ".App-menu_top .HintViewer", ".Island.App-menu__left", ".layer-ui__wrapper__top-right"];
const PLEXUS_PANELS = [".plexus-drawing-name", ".plexus-toolbar", ".plexus-dock-island", ".plexus-minimap", ".plexus-crumbs"];

// The boxes of the visible panels the bar must not cover. Reads layout once per call; the caller runs it on selection
// settle, never per frame.
export function measureObstacles({ doc, root = null } = {}) {
  const out = [];
  const take = (scope, selector) => {
    let nodes = [];
    try { nodes = [...(scope?.querySelectorAll?.(selector) ?? [])]; } catch { return; }
    for (const node of nodes) {
      try {
        const r = node.getBoundingClientRect?.();
        if (r && r.width > 0 && r.height > 0) out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
      } catch { /* detached */ }
    }
  };
  for (const s of EDITOR_PANELS) take(root ?? doc, s);
  for (const s of PLEXUS_PANELS) take(doc, s);
  return out;
}

export function createSelectionBar({ doc, actions = [], onRun, onMore, win, zIndex = 100002 } = {}) {
  const set = win?.setTimeout ?? globalThis.setTimeout;
  const clear = win?.clearTimeout ?? globalThis.clearTimeout;
  const root = doc.createElement("div");
  root.className = "plexus-portal plexus-sbar";
  root.setAttribute?.("role", "toolbar");
  root.setAttribute?.("aria-label", "Selection actions");
  root.style.zIndex = String(zIndex);
  let fadeTimer = null;
  let dead = false;

  const stopFade = () => { if (fadeTimer != null) { try { clear.call(win ?? globalThis, fadeTimer); } catch { /* gone */ } fadeTimer = null; } };
  const startFade = () => {
    stopFade();
    fadeTimer = set.call(win ?? globalThis, () => { fadeTimer = null; root.classList?.add("plexus-faded"); }, FADE_MS);
  };
  const button = (label, title, handler, extra = "") => {
    const b = doc.createElement("button");
    b.className = `plexus-sbar-button${extra}`;
    b.type = "button";
    b.textContent = label;
    b.setAttribute?.("tabindex", "-1");
    b.setAttribute?.("title", title);
    b.addEventListener("click", (e) => { e.preventDefault?.(); e.stopPropagation?.(); handler(); });
    return b;
  };

  const fill = (list) => {
    for (const child of [...root.children]) { try { child.remove?.(); } catch { /* gone */ } }
    for (const a of list) root.append(button(a.label, a.title, () => onRun?.(a)));
    root.append(button("⋯", "More commands for this selection", () => onMore?.(), " plexus-sbar-more"));
  };
  fill(actions);

  root.addEventListener("mousedown", (e) => e.preventDefault?.());
  root.addEventListener("pointerenter", () => { stopFade(); root.classList?.remove("plexus-faded"); });
  root.addEventListener("pointerleave", startFade);
  startFade();

  return {
    root,
    update(list) { if (!dead) fill(list); },
    width: () => Number(root.offsetWidth) || 0,
    height: () => Number(root.offsetHeight) || 0,
    place(spot) {
      if (dead) return;
      if (!spot) { root.style.display = "none"; return; }
      root.style.display = "";
      root.style.left = `${spot.x}px`;
      root.style.top = `${spot.y}px`;
      root.style.transform = spot.above ? "translate(-50%, -100%)" : "translate(-50%, 0)";
    },
    contains: (node) => { try { return !!node && (node === root || !!root.contains?.(node)); } catch { return false; } },
    remove() {
      if (dead) return;
      dead = true;
      stopFade();
      try { root.remove?.(); } catch { /* gone */ }
    },
  };
}
