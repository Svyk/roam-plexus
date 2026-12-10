import { uiIconSvg } from "../model/ui-icons.js";
import { LENS_STEP, clampT, lensPlacement, lensView, mapLayout, mapPointToCenter, marksInView } from "../model/embed-lens.js";

export const LENS_SEL = ".plexus-lens-ui, .plexus-lens-map, .plexus-lens-mark";
const SLIDER_MAX = 100;

// The zoom lens inside one embed. It shows the cached full-drawing render through the embed's own box and only moves
// that picture: no new render per step. image is { url, w, h }; geometry comes from lensGeometry. marks come from
// linkMarks. onSettle({ t, center }) runs when a change is released (slider release, wheel, map jump); onKeep() runs
// on Keep; onLink(mark, { sidebar }) on a click on a link mark; onClose() when the lens is closed from inside.
export function createLens({
  doc, root, image, geometry, boxW, boxH, marks = [], t = 0, center = null, invert = "",
  canKeep = false, keepTitle = "Keep this view", onSettle = () => {}, onKeep = () => {}, onLink = () => {}, onClose = () => {},
}) {
  const state = { t: clampT(t), center: Array.isArray(center) ? center : null };
  let view = null;
  let scale = 1;
  let markEls = [];

  const stage = doc.createElement("span");
  stage.className = "plexus-lens-stage";
  stage.setAttribute("aria-hidden", "true");
  const img = doc.createElement("img");
  img.className = `plexus-lens-img${invert ? ` ${invert}` : ""}`;
  img.draggable = false;
  img.alt = "";
  img.src = image.url;
  img.style.width = `${image.w}px`;
  img.style.height = `${image.h}px`;
  stage.append(img);
  const markLayer = doc.createElement("span");
  markLayer.className = "plexus-lens-marks";
  stage.append(markLayer);

  const ui = doc.createElement("span");
  ui.className = "plexus-lens-ui";
  const slider = doc.createElement("input");
  slider.type = "range";
  slider.className = "plexus-lens-slider";
  slider.min = "0";
  slider.max = String(SLIDER_MAX);
  slider.step = "1";
  slider.setAttribute("aria-label", "Lens: zoom out around the region");
  slider.title = "Zoom out around the region (Alt+scroll)";
  ui.append(slider);
  const keep = doc.createElement("button");
  keep.type = "button";
  keep.className = "plexus-lens-keep";
  keep.textContent = "Keep";
  keep.title = keepTitle;
  keep.setAttribute("aria-label", keepTitle);
  if (!canKeep) { keep.disabled = true; keep.setAttribute("aria-disabled", "true"); }
  ui.append(keep);
  const close = doc.createElement("button");
  close.type = "button";
  close.className = "plexus-lens-close";
  close.innerHTML = uiIconSvg("shrink", { size: 14 });
  close.title = "Close the lens (Escape)";
  close.setAttribute("aria-label", "Close the lens");
  ui.append(close);

  const map = doc.createElement("span");
  map.className = "plexus-lens-map";
  map.title = "Whole drawing: click to move the view";
  const mapImg = doc.createElement("img");
  mapImg.className = `plexus-lens-map-img${invert ? ` ${invert}` : ""}`;
  mapImg.draggable = false;
  mapImg.alt = "";
  mapImg.src = image.url;
  map.append(mapImg);
  const mapBox = doc.createElement("span");
  mapBox.className = "plexus-lens-map-box";
  map.append(mapBox);
  let layout = null;

  const placeMarks = () => {
    const shown = marksInView(marks, view, scale);
    for (const el of markEls.splice(0)) el.remove?.();
    for (const m of shown) {
      const el = doc.createElement("span");
      el.className = "plexus-lens-mark";
      el.style.left = `${m.left}px`;
      el.style.top = `${m.top}px`;
      el.style.width = `${m.width}px`;
      el.style.height = `${m.height}px`;
      el.title = `${m.label ?? m.link} (Shift+click: sidebar)`;
      el.setAttribute("role", "link");
      el.setAttribute("aria-label", m.label ?? m.link);
      el.addEventListener("click", (ev) => {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        try { onLink(m, { sidebar: !!ev.shiftKey }); } catch (error) { console.warn("[plexus] lens link failed", error); }
      });
      markLayer.append(el);
      markEls.push(el);
    }
  };

  function apply() {
    view = lensView({ region: geometry.region, whole: geometry.whole, t: state.t, boxW, boxH, center: state.center });
    const p = lensPlacement({ view, boxW, boxH });
    scale = p.scale;
    img.style.transform = `translate(${p.left}px, ${p.top}px) scale(${p.scale})`;
    slider.value = String(Math.round(state.t * SLIDER_MAX));
    slider.setAttribute("aria-valuetext", `${Math.round(state.t * 100)}% of the way to the whole drawing`);
    layout = mapLayout({ whole: geometry.whole, view, maxW: Math.min(96, Math.max(32, boxW / 3)), maxH: Math.min(72, Math.max(24, boxH / 3)) });
    if (layout) {
      mapImg.style.width = `${layout.w}px`;
      mapImg.style.height = `${layout.h}px`;
      map.style.width = `${layout.w}px`;
      map.style.height = `${layout.h}px`;
      const b = layout.box;
      mapBox.style.left = `${Math.max(0, b.x)}px`;
      mapBox.style.top = `${Math.max(0, b.y)}px`;
      mapBox.style.width = `${Math.min(layout.w, b.w)}px`;
      mapBox.style.height = `${Math.min(layout.h, b.h)}px`;
    }
    placeMarks();
  }

  const settle = () => {
    try { onSettle({ t: state.t, center: state.center }); } catch (error) { console.warn("[plexus] lens settle failed", error); }
  };

  const stopKeys = (e) => {
    e.stopPropagation?.();
    if (e.key === "Escape") { e.preventDefault?.(); onClose(); }
  };
  const stopPress = (e) => { e.stopPropagation?.(); };
  slider.addEventListener("input", () => {
    state.t = clampT(Number(slider.value) / SLIDER_MAX);
    state.center = null;
    apply();
  });
  slider.addEventListener("change", settle);
  keep.addEventListener("click", (ev) => { ev.preventDefault?.(); ev.stopPropagation?.(); if (canKeep) onKeep({ t: state.t, center: state.center }); });
  close.addEventListener("click", (ev) => { ev.preventDefault?.(); ev.stopPropagation?.(); onClose(); });
  for (const el of [ui, map]) {
    el.addEventListener("keydown", stopKeys);
    el.addEventListener("mousedown", stopPress);
    el.addEventListener("pointerdown", stopPress);
  }
  map.addEventListener("click", (ev) => {
    ev.preventDefault?.();
    ev.stopPropagation?.();
    if (!layout) return;
    const r = map.getBoundingClientRect?.() || { left: 0, top: 0 };
    const c = mapPointToCenter({ whole: geometry.whole, k: layout.k, mx: ev.clientX - r.left, my: ev.clientY - r.top });
    if (!c) return;
    state.center = c;
    apply();
    settle();
  });

  root.classList.add("plexus-lens-on");
  root.append(stage, ui, map);
  apply();

  return {
    state: () => ({ t: state.t, center: state.center }),
    view: () => view,
    setT(next, { settle: done = false } = {}) {
      state.t = clampT(next);
      state.center = null;
      apply();
      if (done) settle();
    },
    step(sign) {
      this.setT(state.t + Math.sign(sign) * LENS_STEP, { settle: true });
    },
    focus() {
      try { slider.focus?.({ preventScroll: true }); } catch { /* best effort */ }
    },
    marks: () => markEls.length,
    dispose() {
      for (const el of markEls.splice(0)) el.remove?.();
      stage.remove?.();
      ui.remove?.();
      map.remove?.();
      root.classList.remove("plexus-lens-on");
    },
  };
}
