const SVG_NS = "http://www.w3.org/2000/svg";
const STEP_PX = 3;

// Transparent crosshair layer over `rect` (a viewport rect) with a dashed lasso path drawn in an SVG.
// promise resolves { points: [{x, y}] (client coords), shiftKey } on release, or null on Escape, a non-primary button,
// a wheel or resize, or cancel(). The overlay and every listener it added are gone before the promise resolves.
export function startLassoOverlay({ doc, rect, zIndex = 100003 } = {}) {
  let cancel = () => {};
  const promise = new Promise((resolve) => {
    const overlay = doc.createElement("div");
    overlay.className = "plexus-portal plexus-lasso-tool";
    overlay.style.left = `${rect?.left ?? 0}px`;
    overlay.style.top = `${rect?.top ?? 0}px`;
    overlay.style.width = `${rect?.width ?? 0}px`;
    overlay.style.height = `${rect?.height ?? 0}px`;
    overlay.style.zIndex = String(zIndex);
    let path = null;
    if (doc.createElementNS) {
      const svg = doc.createElementNS(SVG_NS, "svg");
      svg.setAttribute("class", "plexus-lasso");
      path = doc.createElementNS(SVG_NS, "path");
      svg.append(path);
      overlay.append(svg);
    }
    doc.body.append(overlay);

    let points = null;
    let finished = false;
    const win = doc.defaultView;

    const finish = (value) => {
      if (finished) return;
      finished = true;
      doc.removeEventListener("keydown", onKey, true);
      win?.removeEventListener?.("resize", onAbort);
      overlay.remove();
      resolve(value);
    };
    cancel = () => finish(null);
    const onAbort = () => finish(null);
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      finish(null);
    };
    const draw = () => path?.setAttribute("d", points ? `M${points.map((p) => `${p.x - (rect?.left ?? 0)},${p.y - (rect?.top ?? 0)}`).join(" L")}` : "");

    overlay.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (finished) return;
      if (e.button !== 0) return finish(null);
      points = [{ x: e.clientX, y: e.clientY }];
      overlay.setPointerCapture?.(e.pointerId);
      draw();
    });
    overlay.addEventListener("pointermove", (e) => {
      e.stopPropagation();
      if (!points || finished) return;
      const last = points[points.length - 1];
      if (Math.hypot(e.clientX - last.x, e.clientY - last.y) < STEP_PX) return;
      points.push({ x: e.clientX, y: e.clientY });
      draw();
    });
    overlay.addEventListener("pointerup", (e) => {
      e.stopPropagation();
      if (!points || finished || e.button !== 0) return;
      const last = points[points.length - 1];
      if (last.x !== e.clientX || last.y !== e.clientY) points.push({ x: e.clientX, y: e.clientY });
      finish({ points, shiftKey: !!e.shiftKey });
    });
    overlay.addEventListener("pointercancel", () => { points = null; draw(); });
    overlay.addEventListener("wheel", (e) => { e.stopPropagation(); finish(null); });
    overlay.addEventListener("contextmenu", (e) => { e.preventDefault(); e.stopPropagation(); });
    for (const type of ["click", "mousedown", "mouseup"]) overlay.addEventListener(type, (e) => e.stopPropagation());
    doc.addEventListener("keydown", onKey, true);
    win?.addEventListener?.("resize", onAbort);
  });
  return { promise, cancel: () => cancel() };
}
