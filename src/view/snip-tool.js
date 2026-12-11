// The snip crosshair: drag a rectangle over the canvas or over a picture of a drawing. Outside the box is dimmed and the
// size shows in scene units. Shift keeps it square, holding Space moves it, Alt turns edge snapping off, Escape cancels.
// Every key is kept from Roam and Excalidraw while the tool is up; nothing stays behind when it closes.
import { MIN_BOX } from "../model/region.js";
import { SNAP_PX, dragRect, moveRect, snapMove, snapRect } from "../model/snip.js";

const LINGER_MS = 50;
const HINT = "Drag to snip · Shift square · Space move · Alt no snap · Esc cancel";

const px = (n) => `${Math.round(n)}px`;

// area: the viewport rect the tool covers. toScene(clientX, clientY) -> { x, y } and toScreen(x, y) -> { x, y } map
// between the viewport and scene units. targets: snapTargets(...) or null. unitsPerPx: scene units per screen pixel.
// Resolves { x1, y1, x2, y2 } in scene units, or null when cancelled.
export function startSnipTool({
  doc, area, toScene, toScreen, targets = null, unitsPerPx = 1, zIndex = 100005, hint = HINT,
  setTimeout: setT = (...a) => globalThis.setTimeout(...a), clearTimeout: clearT = (...a) => globalThis.clearTimeout(...a),
} = {}) {
  let cancel = () => {};
  const promise = new Promise((resolve) => {
    if (!doc?.createElement || !doc.body || !area || !(area.width > 0) || !(area.height > 0)) { resolve(null); return; }
    const overlay = doc.createElement("div");
    overlay.className = "plexus-portal plexus-snip-tool";
    overlay.setAttribute("role", "application");
    overlay.setAttribute("aria-label", "Snip part of drawing");
    overlay.setAttribute("tabindex", "-1");
    Object.assign(overlay.style, { left: px(area.left), top: px(area.top), width: px(area.width), height: px(area.height), zIndex: String(zIndex) });
    const shades = ["top", "right", "bottom", "left"].map((side) => {
      const s = doc.createElement("div");
      s.className = `plexus-snip-shade plexus-snip-shade--${side}`;
      overlay.append(s);
      return s;
    });
    const box = doc.createElement("div");
    box.className = "plexus-snip-box";
    box.hidden = true;
    const size = doc.createElement("div");
    size.className = "plexus-snip-size";
    size.hidden = true;
    const tip = doc.createElement("div");
    tip.className = "plexus-snip-hint";
    tip.textContent = hint;
    overlay.append(box, size, tip);
    doc.body.append(overlay);

    let start = null;
    let rect = null;
    let moving = null;
    let last = null;
    let finished = false;
    let lingerTimer = null;
    const tol = SNAP_PX * (Number(unitsPerPx) > 0 ? Number(unitsPerPx) : 1);

    const shade = (l, t, w, h) => {
      const W = area.width;
      const H = area.height;
      const set = (s, x, y, sw, sh) => Object.assign(s.style, { left: px(x), top: px(y), width: px(Math.max(0, sw)), height: px(Math.max(0, sh)) });
      set(shades[0], 0, 0, W, t);
      set(shades[1], l + w, t, W - l - w, h);
      set(shades[2], 0, t + h, W, H - t - h);
      set(shades[3], 0, t, l, h);
    };
    shade(0, 0, area.width, 0);

    const paint = () => {
      if (!rect) return;
      const a = toScreen(rect.x1, rect.y1);
      const b = toScreen(rect.x2, rect.y2);
      const l = Math.min(a.x, b.x) - area.left;
      const t = Math.min(a.y, b.y) - area.top;
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      box.hidden = false;
      Object.assign(box.style, { left: px(l), top: px(t), width: px(w), height: px(h) });
      shade(l, t, w, h);
      size.hidden = false;
      size.textContent = `${Math.round(rect.x2 - rect.x1)} × ${Math.round(rect.y2 - rect.y1)}`;
      const below = t + h + 24 <= area.height;
      Object.assign(size.style, { left: px(Math.max(0, Math.min(area.width - 96, l + w - 96))), top: px(below ? t + h + 4 : Math.max(0, t - 24)) });
      tip.hidden = true;
    };

    const update = (e) => {
      if (!start || !last) return;
      const p = toScene(last.x, last.y);
      const snap = !e?.altKey && targets;
      if (moving) {
        const moved = moveRect(moving.rect, p.x - moving.from.x, p.y - moving.from.y);
        rect = snap ? snapMove(moved, targets, tol) : moved;
        return paint();
      }
      const raw = dragRect(start, p, { square: !!e?.shiftKey });
      const which = { x1: p.x < start.x, x2: p.x >= start.x, y1: p.y < start.y, y2: p.y >= start.y };
      rect = snap && !e?.shiftKey ? snapRect(raw, targets, tol, which) : raw;
      paint();
    };

    const removeOverlay = () => {
      if (lingerTimer != null) { clearT(lingerTimer); lingerTimer = null; }
      overlay.removeEventListener("click", swallow, true);
      overlay.remove();
    };
    const offDoc = () => {
      doc.removeEventListener("keydown", onKey, true);
      doc.removeEventListener("keyup", onKeyUp, true);
      doc.removeEventListener("keypress", stopKey, true);
      doc.removeEventListener("pointerdown", onOutside, true);
      doc.removeEventListener("pointermove", onMove, true);
      doc.removeEventListener("pointerup", onUp, true);
      doc.removeEventListener("wheel", cancelOnMove, true);
      doc.removeEventListener("scroll", cancelOnMove, true);
      doc.defaultView?.removeEventListener?.("resize", cancelOnMove);
    };
    // After a drag the overlay swallows the trailing click a moment, so it cannot open the embed under it.
    function swallow(e) { e.stopPropagation?.(); e.preventDefault?.(); }
    const finish = (value) => {
      if (finished) return;
      finished = true;
      offDoc();
      if (value) {
        overlay.addEventListener("click", swallow, true);
        lingerTimer = setT(removeOverlay, LINGER_MS);
      } else removeOverlay();
      resolve(value);
    };
    cancel = () => { finish(null); removeOverlay(); };

    function stopKey(e) { e.stopPropagation?.(); e.stopImmediatePropagation?.(); }
    function onKey(e) {
      stopKey(e);
      if (e.isComposing) return;
      if (e.key === "Escape") { e.preventDefault?.(); finish(null); return; }
      if (e.key === " " || e.code === "Space") {
        e.preventDefault?.();
        if (start && rect && !moving && last) moving = { from: toScene(last.x, last.y), rect: { ...rect } };
        return;
      }
      if (e.key === "Shift" || e.key === "Alt") { update(e); return; }
      if (!e.metaKey && !e.ctrlKey) e.preventDefault?.();
    }
    function onKeyUp(e) {
      stopKey(e);
      if (e.key === " " || e.code === "Space") {
        if (moving && rect) {
          // Resizing again starts from the moved box: its far corner from the pointer stays put.
          const p = last ? toScene(last.x, last.y) : { x: rect.x2, y: rect.y2 };
          start = { x: Math.abs(p.x - rect.x1) < Math.abs(p.x - rect.x2) ? rect.x2 : rect.x1, y: Math.abs(p.y - rect.y1) < Math.abs(p.y - rect.y2) ? rect.y2 : rect.y1 };
        }
        moving = null;
        return;
      }
      if (e.key === "Shift" || e.key === "Alt") update(e);
    }
    function onOutside(e) {
      if (!overlay.contains(e.target)) finish(null);
    }
    function cancelOnMove() { if (!finished) finish(null); }
    function onMove(e) {
      if (!start || finished) return;
      e.stopPropagation?.();
      last = { x: e.clientX, y: e.clientY };
      update(e);
    }
    function onUp(e) {
      if (!start || finished) return;
      e.stopPropagation?.();
      if ((e.button ?? 0) !== 0) return;
      last = { x: e.clientX, y: e.clientY };
      update(e);
      const r = rect;
      start = null;
      moving = null;
      if (!r || r.x2 - r.x1 < MIN_BOX || r.y2 - r.y1 < MIN_BOX) {
        rect = null;
        box.hidden = true;
        size.hidden = true;
        tip.hidden = false;
        shade(0, 0, area.width, 0);
        return;
      }
      finish({ ...r });
    }

    overlay.addEventListener("pointerdown", (e) => {
      e.stopPropagation?.();
      e.preventDefault?.();
      if (finished) return;
      if ((e.button ?? 0) !== 0) { finish(null); return; }
      start = toScene(e.clientX, e.clientY);
      last = { x: e.clientX, y: e.clientY };
      rect = null;
      moving = null;
      try { overlay.setPointerCapture?.(e.pointerId); } catch { /* capture is best effort */ }
    });
    overlay.addEventListener("contextmenu", (e) => { e.preventDefault?.(); e.stopPropagation?.(); });

    doc.addEventListener("keydown", onKey, true);
    doc.addEventListener("keyup", onKeyUp, true);
    doc.addEventListener("keypress", stopKey, true);
    doc.addEventListener("pointerdown", onOutside, true);
    doc.addEventListener("pointermove", onMove, true);
    doc.addEventListener("pointerup", onUp, true);
    doc.addEventListener("wheel", cancelOnMove, true);
    doc.addEventListener("scroll", cancelOnMove, true);
    doc.defaultView?.addEventListener?.("resize", cancelOnMove);
    try { overlay.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ }
  });
  return { promise, cancel: () => cancel() };
}
