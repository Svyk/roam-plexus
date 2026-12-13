import { elementBounds, fitZoom } from "../model/scene.js";
import { maxBuild, skipOf } from "../model/slides.js";

export function viewPatch(view) {
  return {
    appState: {
      scrollX: view.scrollX,
      scrollY: view.scrollY,
      zoom: { value: view.zoom },
    },
    captureUpdate: "NEVER",
  };
}

export function rememberIndex(store, uid, count) {
  const n = store?.get?.(uid);
  return Number.isInteger(n) && n >= 0 && n < count ? n : 0;
}

export function saveIndex(store, uid, index) {
  if (!store || !uid || !Number.isInteger(index) || index < 0) return;
  store.set(uid, index);
}

const ease = (p) => (p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2);

// ---- edit zoom and fade level (SCR-55) ----

export const EDIT_ZOOMS = Object.freeze(["keep", "fit", "50", "75", "100", "125", "150", "200"]);

/** "keep" (centre at the current zoom), "fit" (fit the slide), or a percentage 50..200 as a string. */
export function normaliseEditZoom(v) {
  const s = String(v ?? "").trim().toLowerCase().replace(/%$/, "");
  if (s === "fit" || s === "keep") return s;
  const n = Number(s);
  if (s !== "" && Number.isFinite(n) && n > 0) return String(Math.max(50, Math.min(200, Math.round(n))));
  return "keep";
}

/** Fade level 0..100 (0, the default, fades nothing). */
export function normaliseFade(v) {
  const n = Number(v);
  return v === "" || v === null || v === undefined || !Number.isFinite(n) ? 0 : Math.max(0, Math.min(100, Math.round(n)));
}

/** The view that shows `bbox` ([x1, y1, x2, y2]) for editing, or null for "keep". viewport: {width, height}. */
export function editViewFor(bbox, viewport, editZoom) {
  const mode = normaliseEditZoom(editZoom);
  if (mode === "keep" || !Array.isArray(bbox)) return null;
  const vw = Math.max(1, Number(viewport?.width) || 1);
  const vh = Math.max(1, Number(viewport?.height) || 1);
  if (mode === "fit") return fitZoom({ bbox, viewportWidth: vw, viewportHeight: vh });
  const zoom = Number(mode) / 100;
  const cx = (bbox[0] + bbox[2]) / 2;
  const cy = (bbox[1] + bbox[3]) / 2;
  return { zoom, scrollX: vw / (2 * zoom) - cx, scrollY: vh / (2 * zoom) - cy };
}

/** Screen rectangle of a scene box under a view: {left, top, width, height}; offset: the canvas's page offset. */
export function screenRect(bbox, view, offset = {}) {
  const z = Number(view?.zoom) || 1;
  const ox = Number(offset.left) || 0;
  const oy = Number(offset.top) || 0;
  return {
    left: (bbox[0] + (Number(view?.scrollX) || 0)) * z + ox,
    top: (bbox[1] + (Number(view?.scrollY) || 0)) * z + oy,
    width: (bbox[2] - bbox[0]) * z,
    height: (bbox[3] - bbox[1]) * z,
  };
}

// Live slides read their fade level and dim painter from here when the caller passes none (set by the slides pack).
let liveOptions = { fade: 0, onDim: null };
/** Set the default fade level (a number, or a function read when a show starts) and dim painter for live slides;
 * returns the function that puts back the previous ones. */
export function setLiveOptions(next = {}) {
  const prev = liveOptions;
  const mine = { fade: typeof next.fade === "function" ? next.fade : normaliseFade(next.fade), onDim: typeof next.onDim === "function" ? next.onDim : null };
  liveOptions = mine;
  return () => { if (liveOptions === mine) liveOptions = prev; };
}
const fadeNow = () => {
  if (typeof liveOptions.fade !== "function") return liveOptions.fade;
  try { return normaliseFade(liveOptions.fade()); } catch { return 0; }
};
export const liveOptionsNow = () => ({ fade: fadeNow(), onDim: liveOptions.onDim });

export function createLiveShow({
  frames, elements, viewport, readView, writeView: rawWrite, onChrome, onStatus,
  now, raf, caf, duration = 400, fade, onDim,
} = {}) {
  const list = (Array.isArray(frames) ? frames : []).filter((f) => !skipOf(f));
  const els = Array.isArray(elements) ? elements : [];
  const vw = Math.max(1, Number(viewport?.width) || 1);
  const vh = Math.max(1, Number(viewport?.height) || 1);
  const clock = now || (() => 0);
  const request = raf || ((fn) => { fn(clock()); return 0; });
  const cancel = caf || (() => {});
  const ms = duration > 0 ? duration : 0;
  let saved = null;
  let index = 0;
  let build = 0;
  let timer = null;
  let token = 0;
  let dead = false;
  // Fade level: the canvas around the current slide is dimmed by this share while presenting (0 paints nothing).
  const fadeLevel = normaliseFade(fade ?? fadeNow());
  const dim = typeof onDim === "function" ? onDim : liveOptions.onDim;
  const paintDim = (view) => {
    if (!fadeLevel || !dim) return;
    const frame = list[index];
    try { dim(frame && view ? { bbox: elementBounds(frame), view, alpha: fadeLevel / 100 } : null); } catch { /* the dim is optional */ }
  };
  const writeView = (view) => { rawWrite?.(view); paintDim(view); };

  const targetOf = (frame) => fitZoom({ bbox: elementBounds(frame), viewportWidth: vw, viewportHeight: vh });
  const status = () => { try { onStatus?.(index, build, list.length); } catch { /* status is optional */ } };
  const stop = () => {
    token += 1;
    if (timer != null) cancel(timer);
    timer = null;
  };
  const place = (i, b, animate) => {
    if (!list.length || dead) return;
    const to = targetOf(list[i]);
    index = i;
    build = b;
    status();
    if (!animate || ms === 0) {
      stop();
      writeView?.(to);
      return;
    }
    stop();
    const mine = token;
    const from = readView?.() || to;
    const t0 = clock();
    const frame = (t) => {
      if (dead || mine !== token) return;
      const same = t === t0;
      const p = same ? 1 : Math.min(1, (t - t0) / ms);
      const e = ease(p);
      writeView?.({
        scrollX: from.scrollX + (to.scrollX - from.scrollX) * e,
        scrollY: from.scrollY + (to.scrollY - from.scrollY) * e,
        zoom: from.zoom + (to.zoom - from.zoom) * e,
      });
      if (p < 1) timer = request(frame);
      else timer = null;
    };
    timer = request(frame);
  };

  return {
    start(i = 0) {
      if (!list.length || dead) return;
      saved = readView?.() || { scrollX: 0, scrollY: 0, zoom: 1 };
      try { onChrome?.(true); } catch { /* chrome is optional */ }
      place(Math.min(Math.max(0, i), list.length - 1), 0, false);
    },
    next() {
      if (dead || !list.length) return;
      const top = maxBuild(els, list[index]);
      if (build < top) { build += 1; status(); return; }
      if (index < list.length - 1) place(index + 1, 0, true);
    },
    prev() {
      if (dead || !list.length) return;
      if (build > 0) { build -= 1; status(); return; }
      if (index > 0) place(index - 1, maxBuild(els, list[index - 1]), true);
    },
    exit() {
      if (dead) return;
      dead = true;
      stop();
      if (saved) rawWrite?.(saved);
      if (fadeLevel && dim) { try { dim(null); } catch { /* the dim is optional */ } }
      try { onChrome?.(false); } catch { /* chrome is optional */ }
    },
    index: () => index,
    build: () => build,
  };
}
