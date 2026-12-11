// Opening a region: the view starts on the whole drawing and glides down to the region (ease-out, about 450 ms), then
// a ring pulses once around it. No glide under reduced motion: the view jumps and the ring still marks the region.
import { fitZoom } from "../model/scene.js";
import { wholeBBox } from "../model/snip.js";
import { animateView } from "./camera.js";
import { viewportRectOf } from "./native.js";
import { pulseRing } from "../view/pulse-ring.js";

export const ZOOM_IN_MS = 450;

const sceneOf = (app) => {
  try { return app?.getSceneElements?.() ?? app?.getSceneElementsIncludingDeleted?.() ?? []; } catch { return []; }
};

// The view that frames bbox at up to maxZoom (z=100 regions pass minZoom = maxZoom = 1).
export function regionView(app, bbox, { maxZoom = 1, minZoom } = {}) {
  const s = app?.state || {};
  const fit = fitZoom({ bbox, viewportWidth: s.width, viewportHeight: s.height, maxZoom, ...(minZoom != null ? { minZoom } : {}) });
  return { scrollX: fit.scrollX, scrollY: fit.scrollY, zoom: fit.zoom };
}

// Resolves { moved, aborted, rect } like camera.animateTo; rect is the region in viewport pixels after the move.
// fromWhole: start on the whole drawing (a click on a snip); false keeps the current view as the start.
export async function zoomIntoRegion(app, bbox, {
  doc = globalThis.document, maxZoom = 1, minZoom, animate = true, fromWhole = true, duration = ZOOM_IN_MS,
  pulse = true, raf, now, ring = pulseRing,
} = {}) {
  let result = { moved: false, aborted: false };
  try {
    const target = regionView(app, bbox, { maxZoom, minZoom });
    const whole = fromWhole && animate ? wholeBBox(sceneOf(app)) : null;
    if (whole) await animateView(app, regionView(app, whole, { maxZoom: Math.min(1, target.zoom) }), { animate: false, doc });
    const opts = { animate, doc, duration };
    if (raf) opts.raf = raf;
    if (now) opts.now = now;
    result = await animateView(app, target, opts);
  } catch (error) {
    console.warn("[plexus] zoom into region failed", error);
    return { moved: false, aborted: false, rect: null };
  }
  let rect = null;
  try { rect = viewportRectOf(app, bbox); } catch { rect = null; }
  if (pulse && rect && !result.aborted) {
    try { ring({ doc, rect }); } catch (error) { console.warn("[plexus] region pulse failed", error); }
  }
  return { ...result, rect };
}
