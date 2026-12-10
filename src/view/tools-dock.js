// The tools dock DOM: a small island with a grip, one button per pinned command, and a strip of pens.
// It never takes focus from the canvas (mousedown is prevented on the whole island, buttons have tabindex -1; pointerdown
// is left alone because the grip drag needs it). The grip drags it with
// pointer capture and a double-click on the grip minimises it. The caller owns what to show and where.

export function createToolsDock({ doc, win, zIndex = 100002, onPin, onUnpin, onPen, onMorePens, onMove, onMinimise } = {}) {
  const root = doc.createElement("div");
  root.className = "plexus-portal plexus-dock-island";
  root.setAttribute?.("role", "toolbar");
  root.setAttribute?.("aria-label", "Pinned tools");
  root.setAttribute?.("aria-orientation", "vertical");
  root.style.zIndex = String(zIndex);
  root.addEventListener("mousedown", (e) => e.preventDefault?.());

  const listeners = [];
  const on = (node, type, fn) => { node.addEventListener(type, fn); listeners.push([node, type, fn]); };
  // The buttons render() makes; their listeners go when render() replaces them.
  const buttonListeners = [];
  const onButton = (node, type, fn) => { node.addEventListener(type, fn); buttonListeners.push([node, type, fn]); };
  const dropButtonListeners = () => {
    for (const [node, type, fn] of buttonListeners.splice(0)) { try { node.removeEventListener(type, fn); } catch { /* gone */ } }
  };
  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const button = (className, label, title, handlers = {}) => {
    const b = mk("button", `plexus-dock-button ${className}`, label);
    b.type = "button";
    b.setAttribute?.("tabindex", "-1");
    b.setAttribute?.("title", title);
    if (handlers.click) onButton(b, "click", (e) => { e.preventDefault?.(); e.stopPropagation?.(); handlers.click(e); });
    if (handlers.contextmenu) onButton(b, "contextmenu", (e) => { e.preventDefault?.(); e.stopPropagation?.(); handlers.contextmenu(e); });
    return b;
  };

  // The grip: drag to move, double-click to minimise.
  const grip = mk("div", "plexus-dock-grip", "⋮⋮");
  grip.setAttribute?.("title", "Drag to move. Double-click to shrink or grow.");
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

  let dead = false;
  return {
    root,
    // view: { minimised, count, pins: [{ id, glyph, title, dim }], pens: [{ id, title, swatch, pressed }], morePens }
    render(view) {
      if (dead) return;
      dropButtonListeners();
      for (const child of [...root.children]) { try { child.remove?.(); } catch { /* gone */ } }
      root.classList?.toggle?.("plexus-dock-min", !!view.minimised);
      root.append(grip);
      if (view.minimised) {
        root.append(mk("div", "plexus-dock-count", String(view.count ?? 0)));
        return;
      }
      for (const p of view.pins) {
        const b = button(`plexus-dock-pin${p.dim ? " plexus-dim" : ""}`, p.glyph, p.title, {
          click: (e) => (e.altKey ? onUnpin?.(p.id) : onPin?.(p.id)),
          contextmenu: () => onUnpin?.(p.id),
        });
        b.setAttribute?.("data-pin", p.id);
        if (p.dim) b.setAttribute?.("aria-disabled", "true");
        root.append(b);
      }
      if (view.pins.length && view.pens.length) root.append(mk("div", "plexus-dock-divider"));
      for (const pen of view.pens) {
        const b = button("plexus-dock-pen", "", pen.title, { click: () => onPen?.(pen.id) });
        b.setAttribute?.("aria-pressed", pen.pressed ? "true" : "false");
        b.setAttribute?.("data-pen", pen.id);
        const dot = mk("span", "plexus-dock-swatch");
        dot.style.height = `${pen.swatch.thickness}px`;
        dot.style.background = pen.swatch.color;
        dot.style.opacity = String(pen.swatch.opacity);
        b.append(dot);
        root.append(b);
      }
      if (view.morePens) root.append(button("plexus-dock-more", "⋯", "More pens", { click: () => onMorePens?.() }));
    },
    place(pos) {
      if (dead) return;
      root.style.left = `${pos.x}px`;
      root.style.top = `${pos.y}px`;
    },
    size: () => ({ width: Number(root.offsetWidth) || 0, height: Number(root.offsetHeight) || 0 }),
    setPressed(penId) {
      for (const b of root.children) {
        const id = b.getAttribute?.("data-pen");
        if (id) b.setAttribute?.("aria-pressed", id === penId ? "true" : "false");
      }
    },
    contains: (node) => { try { return !!node && (node === root || !!root.contains?.(node)); } catch { return false; } },
    remove() {
      if (dead) return;
      dead = true;
      dropButtonListeners();
      for (const [node, type, fn] of listeners.splice(0)) { try { node.removeEventListener(type, fn); } catch { /* gone */ } }
      try { root.remove?.(); } catch { /* gone */ }
    },
  };
}
