// A ring drawn over a screen rectangle for a moment, to point at something already on the canvas. It takes no input
// and removes itself; the returned function removes it at once.
export const PULSE_MS = 900;

export function pulseRing({ doc, rect, ms = PULSE_MS, zIndex = 100004, setTimeout: setT = globalThis.setTimeout, clearTimeout: clearT = globalThis.clearTimeout } = {}) {
  if (!doc?.createElement || !doc.body || !rect) return () => {};
  const n = (v) => (Number.isFinite(v) ? v : 0);
  const pad = 6;
  const ring = doc.createElement("div");
  ring.className = "plexus-portal plexus-pg-pulse";
  ring.setAttribute?.("aria-hidden", "true");
  ring.style.left = `${Math.round(n(rect.left) - pad)}px`;
  ring.style.top = `${Math.round(n(rect.top) - pad)}px`;
  ring.style.width = `${Math.max(0, Math.round(n(rect.width) + pad * 2))}px`;
  ring.style.height = `${Math.max(0, Math.round(n(rect.height) + pad * 2))}px`;
  ring.style.zIndex = String(zIndex);
  let done = false;
  let timer = null;
  const remove = () => {
    if (done) return;
    done = true;
    if (timer != null) clearT(timer);
    timer = null;
    try { ring.remove(); } catch { /* already gone */ }
  };
  try { doc.body.append(ring); } catch { return () => {}; }
  timer = setT(remove, ms);
  return remove;
}
