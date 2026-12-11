// The tools panel DOM: a small island with a grip row (drag, collapse, close), sections of icon buttons and a strip of
// pens. It never takes focus from the canvas (mousedown is prevented on the whole island, buttons have tabindex -1;
// pointerdown is left alone because the grip drag needs it). The grip drags it with pointer capture and a double-click
// on the grip collapses it. The caller owns what to show and where.
import { iconMarkup } from "./icon-node.js";
import { acquireFastTip } from "./fast-tip.js";

// Fired on the document whenever the panel appears or goes away, so the toolbar's Tools button follows it.
export const TOOLS_DOCK_EVENT = "plexus-tools-dock";

export function createToolsDock({ doc, win, zIndex = 100002, onRun, onPinToggle, onPen, onPenEdit, onMorePens, onMove, onMinimise, onClose } = {}) {
  const root = doc.createElement("div");
  root.className = "plexus-portal plexus-dock-island";
  root.setAttribute?.("role", "toolbar");
  root.setAttribute?.("aria-label", "Tools");
  root.style.zIndex = String(zIndex);
  root.addEventListener("mousedown", (e) => e.preventDefault?.());

  const tipHandle = acquireFastTip(doc);
  const listeners = [];
  const on = (node, type, fn) => { node.addEventListener(type, fn); listeners.push([node, type, fn]); };
  const keepTipCleanups = [];
  // The buttons render() makes; their listeners go when render() replaces them.
  const buttonListeners = [];
  const buttonTipCleanups = [];
  const onButton = (node, type, fn) => { node.addEventListener(type, fn); buttonListeners.push([node, type, fn]); };
  const dropButtonListeners = () => {
    for (const off of buttonTipCleanups.splice(0)) { try { off(); } catch { /* gone */ } }
    for (const [node, type, fn] of buttonListeners.splice(0)) { try { node.removeEventListener(type, fn); } catch { /* gone */ } }
  };
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const icon = (name, className = "plexus-dock-icon") => {
    const span = mk("span", className);
    span.innerHTML = iconMarkup(name);
    span.setAttribute?.("aria-hidden", "true");
    return span;
  };
  const button = (className, title, handlers = {}, keep = false) => {
    const bind = keep ? on : onButton;
    const b = mk("button", `plexus-dock-button ${className}`);
    b.type = "button";
    b.setAttribute?.("tabindex", "-1");
    b.setAttribute?.("aria-label", title);
    const offTip = tipHandle.tip.attach(b, { name: title, side: "top" });
    (keep ? keepTipCleanups : buttonTipCleanups).push(offTip);
    if (handlers.click) bind(b, "click", (e) => { e.preventDefault?.(); e.stopPropagation?.(); handlers.click(e); });
    if (handlers.contextmenu) bind(b, "contextmenu", (e) => { e.preventDefault?.(); e.stopPropagation?.(); handlers.contextmenu(e); });
    return b;
  };

  // The head row: the grip (drag to move, double-click to collapse), a collapse button and a close button. The head
  // and the grip stay for the life of the panel; render() only swaps what follows them.
  const head = mk("div", "plexus-dock-head");
  const grip = mk("div", "plexus-dock-grip");
  grip.append(icon("grip-horizontal"));
  grip.setAttribute?.("title", "Drag to move. Double-click to collapse or expand.");
  const fold = button("plexus-dock-fold", "Collapse or expand", { click: () => onMinimise?.() }, true);
  const shut = button("plexus-dock-close", "Hide the tools panel", { click: () => onClose?.() }, true);
  fold.append(icon("chevrons-up-down"));
  shut.append(icon("x"));
  head.append(grip, fold, shut);

  let drag = null;
  on(grip, "pointerdown", (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    drag = { id: e.pointerId, dx: (e.clientX ?? 0) - (parseFloat(root.style.left) || 0), dy: (e.clientY ?? 0) - (parseFloat(root.style.top) || 0) };
    try { grip.setPointerCapture?.(e.pointerId); } catch { /* not capturable */ }
  });
  on(grip, "pointermove", (e) => {
    if (!drag) return;
    onMove?.({ x: (e.clientX ?? 0) - drag.dx, y: (e.clientY ?? 0) - drag.dy }, false);
  });
  const endDrag = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    try { grip.releasePointerCapture?.(d.id); } catch { /* already released */ }
    onMove?.({ x: (e.clientX ?? 0) - d.dx, y: (e.clientY ?? 0) - d.dy }, true);
  };
  on(grip, "pointerup", endDrag);
  on(grip, "pointercancel", endDrag);
  on(grip, "dblclick", (e) => { e.preventDefault?.(); onMinimise?.(); });

  const section = (s, heading) => {
    const box = mk("div", "plexus-dock-section");
    box.setAttribute?.("data-section", s.id);
    if (heading) box.append(mk("div", "plexus-dock-heading", s.title));
    const grid = mk("div", "plexus-dock-grid");
    for (const p of s.buttons) {
      const b = button(`plexus-dock-pin${p.dim ? " plexus-dim" : ""}`, p.title, {
        click: (e) => (e.altKey && p.pinned ? onPinToggle?.(p.id) : onRun?.(p.id)),
        contextmenu: () => onPinToggle?.(p.id),
      });
      b.setAttribute?.("data-pin", p.id);
      if (p.dim) b.setAttribute?.("aria-disabled", "true");
      if (p.icon) {
        const mark = icon(p.icon);
        if (p.transform) mark.style.transform = p.transform;
        b.append(mark);
      } else b.append(mk("span", "plexus-dock-glyph", p.glyph));
      grid.append(b);
    }
    box.append(grid);
    return box;
  };

  let dead = false;
  return {
    root,
    // view: { minimised, count, sections: [{ id, title, buttons }], pens: [{ id, title, swatch, pressed }], morePens }
    render(view) {
      if (dead) return;
      dropButtonListeners();
      for (const child of [...root.children]) { try { child.remove?.(); } catch { /* gone */ } }
      root.classList?.toggle?.("plexus-dock-min", !!view.minimised);
      fold.setAttribute?.("aria-expanded", view.minimised ? "false" : "true");
      root.append(head);
      if (view.minimised) {
        const pinned = view.sections.find((s) => s.id === "pinned");
        if (pinned) root.append(section(pinned, false));
        return;
      }
      for (const s of view.sections) root.append(section(s, true));
      if (view.pens.length) {
        const box = mk("div", "plexus-dock-section plexus-dock-pens");
        box.setAttribute?.("data-section", "pens");
        box.append(mk("div", "plexus-dock-heading", "Pens"));
        const grid = mk("div", "plexus-dock-grid");
        for (const pen of view.pens) {
          const b = button("plexus-dock-pen", pen.title, {
            click: () => onPen?.(pen.id),
            contextmenu: onPenEdit ? () => onPenEdit(pen.id) : undefined,
          });
          b.setAttribute?.("aria-pressed", pen.pressed ? "true" : "false");
          b.setAttribute?.("data-pen", pen.id);
          const dot = mk("span", "plexus-dock-swatch");
          const size = pen.swatch.thickness + 6;
          dot.style.height = `${size}px`;
          dot.style.width = `${size}px`;
          dot.style.background = pen.swatch.color;
          dot.style.opacity = String(pen.swatch.opacity);
          b.append(dot);
          grid.append(b);
        }
        if (view.morePens) {
          const more = button("plexus-dock-more", "More pens", { click: () => onMorePens?.() });
          more.append(icon("ellipsis"));
          grid.append(more);
        }
        box.append(grid);
        root.append(box);
      }
    },
    place(pos) {
      if (dead) return;
      root.style.left = `${pos.x}px`;
      root.style.top = `${pos.y}px`;
    },
    size: () => ({ width: Number(root.offsetWidth) || 0, height: Number(root.offsetHeight) || 0 }),
    setPressed(penId) {
      const walk = (node) => {
        const id = node.getAttribute?.("data-pen");
        if (id) node.setAttribute?.("aria-pressed", id === penId ? "true" : "false");
        for (const child of Array.from(node.children ?? [])) walk(child);
      };
      walk(root);
    },
    contains: (node) => { try { return !!node && (node === root || !!root.contains?.(node)); } catch { return false; } },
    remove() {
      if (dead) return;
      dead = true;
      dropButtonListeners();
      for (const off of keepTipCleanups.splice(0)) { try { off(); } catch { /* gone */ } }
      for (const [node, type, fn] of listeners.splice(0)) { try { node.removeEventListener(type, fn); } catch { /* gone */ } }
      tipHandle.release();
      try { root.remove?.(); } catch { /* gone */ }
    },
  };
}
