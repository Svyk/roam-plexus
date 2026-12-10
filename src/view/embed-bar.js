import { uiIconSvg } from "../model/ui-icons.js";
import { rovingIndex } from "../model/embed-lens.js";

export const BAR_DELAY_MS = 250;
export const BAR_SEL = ".plexus-embedbar";

// One hover bar shared by every drawing embed on the page. It is built on the first hover, moved into whichever
// embed is hovered or focused, and removed by dispose(). getCtx() is read each time the bar shows and returns
// { actions: [{ id, icon, label, shortcut?, run, pressed?, disabled?, menu? }] }; a row with `menu` opens a list of
// { value, label, current } rows and calls menu.pick(value).
export function createEmbedBar({ doc, delayMs = BAR_DELAY_MS, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id) } = {}) {
  let bar = null;
  let owner = null;
  let getCtx = null;
  let timer = null;
  let timerFor = null;
  let menu = null;
  let buttons = [];

  const cancel = () => {
    if (timer != null) clearTimer(timer);
    timer = null;
    timerFor = null;
  };

  const closeMenu = ({ focus = false } = {}) => {
    const current = menu;
    menu = null;
    if (!current) return;
    current.el.remove?.();
    current.btn.setAttribute?.("aria-expanded", "false");
    if (focus) { try { current.btn.focus?.({ preventScroll: true }); } catch { /* best effort */ } }
  };

  const focusAt = (i) => {
    const b = buttons[i];
    if (!b) return;
    try { b.focus?.({ preventScroll: true }); } catch { /* best effort */ }
  };

  const onKey = (e) => {
    e.stopPropagation?.();
    if (e.isComposing) return;
    if (e.key === "Escape") {
      e.preventDefault?.();
      if (menu) { closeMenu({ focus: true }); return; }
      const root = owner;
      hide();
      try { root?.focus?.({ preventScroll: true }); } catch { /* best effort */ }
      return;
    }
    if (menu) return;
    const i = buttons.indexOf(e.target);
    if (i < 0) return;
    const next = rovingIndex(i, buttons.length, e.key);
    if (next == null) return;
    e.preventDefault?.();
    focusAt(next);
  };
  const stop = (e) => { e.stopPropagation?.(); };

  function ensure() {
    if (bar) return bar;
    bar = doc.createElement("span");
    bar.className = "plexus-embedbar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", "Embed tools");
    bar.addEventListener("keydown", onKey);
    bar.addEventListener("mousedown", stop);
    bar.addEventListener("pointerdown", stop);
    return bar;
  }

  function openMenu(btn, spec) {
    closeMenu();
    const el = doc.createElement("span");
    el.className = "plexus-embedbar-menu";
    el.setAttribute("role", "menu");
    el.setAttribute("aria-label", spec.label);
    const rows = [];
    const items = (typeof spec.items === "function" ? spec.items() : spec.items) || [];
    let active = Math.max(0, items.findIndex((it) => it.current));
    const paint = () => rows.forEach((row, k) => {
      if (k === active) row.classList.add("plexus-embedbar-item--active");
      else row.classList.remove("plexus-embedbar-item--active");
    });
    const choose = (item) => {
      closeMenu({ focus: true });
      try { spec.pick(item.value); } catch (error) { console.warn("[plexus] view pick failed", error); }
    };
    items.forEach((item, k) => {
      const row = doc.createElement("button");
      row.type = "button";
      row.className = `plexus-embedbar-item${item.current ? " plexus-embedbar-item--current" : ""}`;
      row.setAttribute("role", "menuitemradio");
      row.setAttribute("aria-checked", item.current ? "true" : "false");
      row.textContent = item.label;
      row.title = item.label;
      row.addEventListener("click", (ev) => { ev.preventDefault?.(); ev.stopPropagation?.(); choose(item); });
      row.addEventListener("mousemove", () => { active = k; paint(); });
      el.append(row);
      rows.push(row);
    });
    el.addEventListener("keydown", (ev) => {
      ev.stopPropagation?.();
      if (ev.key === "Escape") { ev.preventDefault?.(); closeMenu({ focus: true }); return; }
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault?.(); if (items[active]) choose(items[active]); return; }
      const next = rovingIndex(active, rows.length, ev.key);
      if (next == null || ev.key === "ArrowLeft" || ev.key === "ArrowRight") return;
      ev.preventDefault?.();
      active = next;
      paint();
      try { rows[active]?.focus?.({ preventScroll: true }); } catch { /* best effort */ }
    });
    bar.append(el);
    btn.setAttribute?.("aria-expanded", "true");
    menu = { el, btn, rows };
    paint();
    try { rows[active]?.focus?.({ preventScroll: true }); } catch { /* best effort */ }
  }

  function render() {
    closeMenu();
    for (const child of Array.from(bar.children ?? [])) child.remove?.();
    buttons = [];
    let ctx = null;
    try { ctx = getCtx?.(); } catch (error) { console.warn("[plexus] embed bar failed", error); }
    for (const action of ctx?.actions ?? []) {
      const b = doc.createElement("button");
      b.type = "button";
      b.className = `plexus-embedbar-btn plexus-embedbar-btn--${action.id}`;
      b.innerHTML = uiIconSvg(action.icon, { size: 16 });
      b.setAttribute("aria-label", action.label);
      b.title = action.shortcut ? `${action.label} (${action.shortcut})` : action.label;
      b.setAttribute("tabindex", buttons.length === 0 ? "0" : "-1");
      if (action.pressed != null) b.setAttribute("aria-pressed", action.pressed ? "true" : "false");
      if (action.menu) b.setAttribute("aria-haspopup", "menu");
      if (action.disabled) { b.disabled = true; b.setAttribute("aria-disabled", "true"); }
      b.addEventListener("click", (ev) => {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        if (action.disabled) return;
        if (action.menu) {
          if (menu?.btn === b) closeMenu({ focus: true });
          else openMenu(b, action.menu);
          return;
        }
        try { action.run?.(); } catch (error) { console.warn("[plexus] embed action failed", error); }
      });
      b.addEventListener("focus", () => {
        for (const other of buttons) other.setAttribute("tabindex", other === b ? "0" : "-1");
      });
      bar.append(b);
      buttons.push(b);
    }
  }

  function show(root, ctxOf) {
    cancel();
    if (!root || root.isConnected === false) return;
    ensure();
    getCtx = ctxOf;
    if (owner !== root) {
      bar.remove?.();
      owner = root;
    }
    render();
    if (bar.parentNode !== root) root.append(bar);
  }

  function hide() {
    cancel();
    closeMenu();
    if (bar) bar.remove?.();
    owner = null;
    getCtx = null;
    buttons = [];
  }

  return {
    // Arm the bar for a hovered embed: it shows after delayMs unless the pointer leaves first.
    hover(root, ctxOf) {
      if (owner === root && bar?.parentNode === root) return;
      if (timerFor === root) return;
      cancel();
      timerFor = root;
      timer = setTimer(() => {
        timer = null;
        timerFor = null;
        show(root, ctxOf);
      }, delayMs);
    },
    // Keyboard focus shows it at once.
    focus(root, ctxOf) {
      if (owner === root && bar?.parentNode === root) return;
      show(root, ctxOf);
    },
    leave(root) {
      if (timerFor === root) cancel();
      if (owner !== root) return;
      const active = doc.activeElement;
      if (active && root.contains?.(active)) return;
      hide();
    },
    // Focus left the embed and its bar.
    blur(root, next) {
      if (owner !== root) return;
      if (next && root.contains?.(next)) return;
      hide();
    },
    refresh() {
      if (owner && bar) render();
    },
    hide,
    owner: () => owner,
    element: () => bar,
    pending: () => timer != null,
    dispose() {
      hide();
      if (bar) {
        bar.removeEventListener?.("keydown", onKey);
        bar.removeEventListener?.("mousedown", stop);
        bar.removeEventListener?.("pointerdown", stop);
      }
      bar = null;
    },
  };
}
