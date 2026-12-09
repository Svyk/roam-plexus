import { actualView, fitView, panBy, pinchState, viewerKey, wantsSharp, wheelFactor, zoomAt, zoomFloor } from "../model/viewer-tools.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];

// Read-only quick look at one picture: wheel and pinch zoom around the pointer, drag or arrow keys to pan, + - 0 F keys,
// Escape closes, a button opens the editable drawing. One viewer at a time. Everything it adds is removed on close.
export function createLightbox({ doc, zIndex = 100002 } = {}) {
  let current = null;

  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  };

  function close() {
    const c = current;
    if (!c) return;
    current = null;
    for (const [target, type, fn, opts] of c.listeners.splice(0)) {
      try { target.removeEventListener(type, fn, opts); } catch { /* already gone */ }
    }
    c.root.remove();
    try { c.back?.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ }
    try { c.onClose?.(); } catch (error) { console.warn("[plexus] lightbox close callback failed", error); }
  }

  // img: { url, w, h } natural size of the cached picture. loadSharp() may resolve { url, w, h } of a sharper picture.
  function open({ url, w, h, title = "", invert = false, onEdit, loadSharp, onClose } = {}) {
    if (!url || typeof doc?.createElement !== "function" || !doc.body) return null;
    close();
    const img = { w: Math.max(1, Number(w) || 1), h: Math.max(1, Number(h) || 1) };
    const root = mk("div", "plexus-portal plexus-lightbox");
    root.style.zIndex = String(zIndex);
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", title ? `Quick look: ${title}` : "Quick look");
    root.setAttribute("tabindex", "-1");
    const stage = mk("div", "plexus-lightbox-stage");
    const pic = mk("img", invert ? "plexus-lightbox-img plexus-crop--invertible plexus-crop--invert" : "plexus-lightbox-img");
    pic.draggable = false;
    pic.alt = title || "";
    pic.style.width = `${img.w}px`;
    pic.style.height = `${img.h}px`;
    pic.src = url;
    stage.append(pic);
    const bar = mk("div", "plexus-lightbox-bar");
    const label = mk("span", "plexus-lightbox-zoom", "100%");
    const button = (text, aria, fn) => {
      const b = mk("button", "plexus-lightbox-btn", text);
      b.type = "button";
      b.setAttribute("aria-label", aria);
      b.addEventListener("click", (e) => { e.stopPropagation(); fn(); });
      return b;
    };
    const state = {
      root, listeners: [], back: doc.activeElement ?? null, onClose,
      view: { scale: 1, tx: 0, ty: 0 }, dirty: false, sharp: false, sharpBusy: false,
    };
    current = state;

    const boxOf = () => {
      const r = stage.getBoundingClientRect?.() ?? { width: 0, height: 0 };
      return { w: r.width || doc.defaultView?.innerWidth || 800, h: r.height || doc.defaultView?.innerHeight || 600 };
    };
    const floor = () => zoomFloor(fitView(boxOf(), img).scale);
    const paint = () => {
      const v = state.view;
      pic.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.scale})`;
      label.textContent = `${Math.round(v.scale * 100)}%`;
    };
    const maybeSharp = () => {
      if (typeof loadSharp !== "function" || state.sharpBusy || !wantsSharp(state.view.scale, state.sharp)) return;
      state.sharpBusy = true;
      Promise.resolve()
        .then(() => loadSharp())
        .then((entry) => {
          if (current !== state || !entry?.url) return;
          const next = new doc.defaultView.Image();
          next.onload = () => {
            if (current !== state) return;
            pic.src = entry.url;
            state.sharp = true;
          };
          next.src = entry.url;
        })
        .catch((error) => console.warn("[plexus] sharper picture failed", error))
        .finally(() => { state.sharpBusy = false; });
    };
    const set = (view, user = true) => {
      state.view = view;
      if (user) state.dirty = true;
      paint();
      maybeSharp();
    };
    const refit = () => set(fitView(boxOf(), img), false);
    const pointOf = (e) => {
      const r = stage.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const act = (action) => {
      if (!action) return;
      if (action.type === "close") return close();
      const box = boxOf();
      if (action.type === "fit") return set(fitView(box, img));
      if (action.type === "actual") return set(actualView(box, img));
      if (action.type === "pan") return set(panBy(state.view, action.dx, action.dy));
      if (action.type === "zoom") return set(zoomAt(state.view, action.factor, box.w / 2, box.h / 2, floor()));
    };

    const on = (target, type, fn, opts) => {
      target.addEventListener(type, fn, opts);
      state.listeners.push([target, type, fn, opts]);
    };

    on(root, "keydown", (e) => {
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const action = viewerKey(e.key, { shift: e.shiftKey });
      if (!action) return;
      e.preventDefault();
      act(action);
    });
    on(doc, "keydown", (e) => {
      if (current !== state) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (!root.contains?.(e.target)) { e.stopPropagation(); try { root.focus({ preventScroll: true }); } catch { /* best effort */ } }
    }, true);
    for (const type of ISOLATED) on(root, type, (e) => e.stopPropagation());
    on(root, "pointerdown", (e) => e.stopPropagation());
    on(root, "mousedown", (e) => e.stopPropagation());
    on(root, "click", (e) => { e.stopPropagation(); });
    on(stage, "click", (e) => { if (e.target === stage && !state.moved) close(); });
    on(stage, "wheel", (e) => {
      e.preventDefault();
      const p = pointOf(e);
      set(zoomAt(state.view, wheelFactor(e.deltaY, e.deltaMode, e.ctrlKey), p.x, p.y, floor()));
    }, { passive: false });
    on(stage, "dblclick", (e) => {
      e.preventDefault();
      const box = boxOf();
      set(Math.abs(state.view.scale - 1) < 0.01 ? fitView(box, img) : actualView(box, img));
    });

    const pointers = new Map();
    let pinch = null;
    let drag = null;
    on(stage, "pointerdown", (e) => {
      if (e.button != null && e.button !== 0 && e.pointerType === "mouse") return;
      pointers.set(e.pointerId, pointOf(e));
      state.moved = false;
      try { stage.setPointerCapture?.(e.pointerId); } catch { /* capture is best effort */ }
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = pinchState(a, b);
        drag = null;
      } else if (pointers.size === 1) {
        drag = { x: pointOf(e).x, y: pointOf(e).y };
      }
    });
    on(stage, "pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      const p = pointOf(e);
      pointers.set(e.pointerId, p);
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()];
        const now = pinchState(a, b);
        if (pinch.dist > 0 && now.dist > 0) {
          const moved = panBy(zoomAt(state.view, now.dist / pinch.dist, now.cx, now.cy, floor()), now.cx - pinch.cx, now.cy - pinch.cy);
          set(moved);
        }
        pinch = now;
        state.moved = true;
      } else if (drag) {
        const dx = p.x - drag.x;
        const dy = p.y - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) state.moved = true;
        drag = { x: p.x, y: p.y };
        set(panBy(state.view, dx, dy));
      }
    });
    const lift = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 1) { const [only] = [...pointers.values()]; drag = { ...only }; } else if (!pointers.size) drag = null;
      setTimeout(() => { state.moved = false; }, 0);
    };
    on(stage, "pointerup", lift);
    on(stage, "pointercancel", lift);
    const win = doc.defaultView;
    if (win?.addEventListener) on(win, "resize", () => { if (!state.dirty) refit(); });

    bar.append(
      label,
      button("Fit", "Fit to window", () => act({ type: "fit" })),
      ...(typeof onEdit === "function" ? [button("Open drawing", "Open the editable drawing", () => { close(); onEdit(); })] : []),
      button("×", "Close quick look", close),
    );
    root.append(stage, bar);
    doc.body.append(root);
    refit();
    try { root.focus({ preventScroll: true }); } catch { /* focus is best effort */ }
    return { close, get view() { return state.view; } };
  }

  return {
    open,
    close,
    isOpen: () => !!current,
    dispose: close,
  };
}

