// Full-screen slide presenter on a modal <dialog>. Keys are handled on the dialog only.
import { MASK_FADE_MS, createMaskRevealState } from "../model/occlusion-tools.js";
import {
  createSlideTimer, dimColour, effectFrames, exitFrames, laserScale, nextStepWaitMs, normaliseOptions, normaliseTimer, pathPosition,
  transitionFrames,
} from "../model/slide-steps.js";
import { normaliseEditZoom, normaliseFade } from "./live-present.js";

/** The leaving slide's keyframes with a fade level (0..100) folded in: it fades to 1 - level/100 as it goes. */
export function fadedExit(exit, level) {
  const f = normaliseFade(level);
  if (!f) return exit;
  const end = 1 - f / 100;
  if (!Array.isArray(exit) || !exit.length) return [{ opacity: 1 }, { opacity: end }];
  return exit.map((k, i) => ({ ...k, opacity: i === exit.length - 1 ? end : (k.opacity ?? 1) }));
}
const NEXT_KEYS = new Set(["ArrowRight", "PageDown", " ", "Spacebar", "Enter"]);
const PREV_KEYS = new Set(["ArrowLeft", "PageUp", "Backspace"]);
const NOTES_CHILD_CAP = 30;
const NOTES_DEPTH = 2;
const NOTICE_MS = 4000;
const DEFAULT_COLOR = "#e03131";
const DEFAULT_DECAY_MS = 1000;
const PEN_WIDTH = 3;
const LASER_WIDTH = 5;
// Roam renders links, refs and checkboxes as live controls; in the pane they must do nothing.
const INERT_SELECTOR = "a, .rm-page-ref, .rm-block-ref, .rm-alias, [data-link-title], [data-link-uid], input, label, .check-container";

const REVEAL_CLASS = "plexus-present-reveal";
const LINK_SLOP = 0.002;
const TAP_MS = 250;
const BUILD_NAME = /^(.*) \d+\/\d+$/;

// A pack may set one hook. It gets the open() arguments and returns them, changed: timer, laser length, links per slide.
let openHook = null;
export function setPresentHook(fn) {
  const mine = typeof fn === "function" ? fn : null;
  openHook = mine;
  return () => { if (openHook === mine) openHook = null; };
}

const warn = (msg, error) => console.warn(`[plexus] ${msg}`, error);
const safe = (fn) => { try { return fn(); } catch (error) { warn("present read failed", error); return null; } };
const within = (node, root) => {
  for (let n = node; n; n = n.parentNode) if (n === root) return true;
  return false;
};
const hasText = (children) => (children || []).some((c) => String(c?.string ?? "").trim() || hasText(c?.children));

export function createPresenter({ doc, api, host, raf, caf, now, dpr, setTimer, clearTimer }) {
  let current = null;
  const view = doc.defaultView;
  const requestFrame = raf ?? ((cb) => (typeof view?.requestAnimationFrame === "function" ? view.requestAnimationFrame(cb) : setTimeout(cb, 16)));
  const cancelFrame = caf ?? ((id) => (typeof view?.cancelAnimationFrame === "function" ? view.cancelAnimationFrame(id) : clearTimeout(id)));
  const clock = now ?? (() => globalThis.performance?.now?.() ?? Date.now());
  const ratio = dpr ?? (() => Number(view?.devicePixelRatio) || 1);
  const later = setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const unlater = clearTimer ?? ((id) => clearTimeout(id));

  const close = () => {
    const state = current;
    if (!state) return;
    current = null;
    state.teardown();
    state.dialog.removeEventListener?.("keydown", state.onKey);
    state.dialog.removeEventListener?.("keyup", state.onKeyUp);
    state.dialog.removeEventListener?.("click", state.onClick);
    state.dialog.removeEventListener?.("cancel", state.onCancel);
    state.dialog.removeEventListener?.("close", state.onClosed);
    const info = safe(() => state.info?.()) ?? {};
    try { if (doc.fullscreenElement === state.dialog) Promise.resolve(doc.exitFullscreen?.()).catch(() => {}); } catch { /* leaving full screen is best effort */ }
    try { if (state.dialog.open) state.dialog.close?.(); } catch (error) { console.warn("[plexus] dialog close failed", error); }
    state.preload.src = "";
    state.dialog.remove();
    try { state.onClose?.(info); } catch (error) { console.warn("[plexus] present close hook failed", error); }
  };

  return {
    isOpen: () => !!current,
    close,
    dispose: close,
    // slides: [{ name, url|null, notes?: { rootUid, onAdd? }, links?: [{ x, y, w, h, link }], seconds?, group? }].
    // laser: { color, decay, length }. timer: { seconds, loop }. onLink(link, { close }) runs when the laser clicks a link box.
    // Slides may carry frameId, build, effect ("fade", "zoom", ...) and ms for the build effect of that step.
    // fullscreen: ask for full screen on open. notes: open with the notes pane. options: { transition, transitionMs, dim, maxZoom }.
    // onEdit({ frameId, index, build, editZoom }) runs after the presenter closed because the user pressed E. onClose({ index, frameId, build, name }).
    // Returns a handle; setSlide fills a slide that was not ready yet.
    open(input = {}) {
      close();
      let args = input;
      if (openHook) {
        try { args = openHook({ ...input }) ?? input; } catch (error) { warn("present hook failed", error); args = input; }
      }
      const { slides, index = 0, onClose, laser, onLink, onEdit } = args;
      const opts = normaliseOptions(args.options);
      // SCR-55: edit zoom goes to onEdit; the fade level deepens how the leaving slide fades between slides.
      const editZoom = normaliseEditZoom(args.options?.editZoom);
      const fadeLevel = normaliseFade(args.options?.fade);
      const timerCfg = normaliseTimer(args.timer);
      const list = slides.map((s) => ({
        name: s.name ?? "", url: s.url ?? null, baseUrl: typeof s.baseUrl === "string" ? s.baseUrl : null, notes: s.notes,
        links: Array.isArray(s.links) ? s.links : null,
        seconds: Number(s.seconds) > 0 ? Number(s.seconds) : null,
        advance: Number(s.advance) > 0 ? Number(s.advance) : null,
        group: s.group ?? BUILD_NAME.exec(String(s.name ?? ""))?.[1] ?? null,
        frameId: typeof s.frameId === "string" ? s.frameId : null,
        build: Number.isInteger(s.build) ? s.build : 0,
        effect: typeof s.effect === "string" ? s.effect : null,
        ms: Number(s.ms) >= 0 && s.ms != null ? Number(s.ms) : null,
        exit: s.exit && typeof s.exit === "object" && typeof s.exit.effect === "string" ? s.exit : null,
        trigger: typeof s.trigger === "string" ? s.trigger : "click",
        delayMs: Number(s.delayMs) > 0 ? Number(s.delayMs) : 0,
        masks: Array.isArray(s.masks) && s.masks.length ? s.masks : null,
        motions: Array.isArray(s.motions) && s.motions.length ? s.motions : null,
      }));
      const color = /^#[0-9a-f]{6}$/i.test(laser?.color ?? "") ? laser.color : DEFAULT_COLOR;
      const decay = (Number(laser?.decay) > 0 ? Number(laser.decay) : DEFAULT_DECAY_MS) * laserScale(laser?.length);

      const dialog = doc.createElement("dialog");
      dialog.className = "plexus-portal plexus-present";
      dialog.setAttribute("aria-label", "Presentation");
      dialog.tabIndex = -1;
      const img = doc.createElement("img");
      img.className = "plexus-present-slide";
      img.draggable = false;
      img.alt = "";
      const under = doc.createElement("img");
      under.className = "plexus-present-slide plexus-present-under";
      under.draggable = false;
      under.alt = "";
      under.hidden = true;
      const motionLayer = doc.createElement("div");
      motionLayer.className = "plexus-present-motions";
      motionLayer.hidden = true;
      const maskLayer = doc.createElement("div");
      maskLayer.className = "plexus-present-masks";
      maskLayer.hidden = true;
      const wait = doc.createElement("div");
      wait.className = "plexus-present-wait";
      wait.textContent = "Rendering...";
      const hud = doc.createElement("div");
      hud.className = "plexus-present-hud";
      const canvas = doc.createElement("canvas");
      canvas.className = "plexus-present-canvas";
      const bar = doc.createElement("div");
      bar.className = "plexus-present-progress";
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", "Slide progress");
      bar.setAttribute("aria-valuemin", "1");
      bar.setAttribute("aria-valuemax", String(list.length));
      const fill = doc.createElement("div");
      fill.className = "plexus-present-progress-fill";
      bar.append(fill);
      const timerBar = doc.createElement("div");
      timerBar.className = "plexus-present-timer";
      timerBar.setAttribute("aria-hidden", "true");
      timerBar.hidden = !timerCfg;
      const timerFill = doc.createElement("div");
      timerFill.className = "plexus-present-timer-fill";
      timerBar.append(timerFill);
      // A small ring with the seconds left on this slide; it empties as the time runs out and dims while the timer is held.
      const ring = doc.createElement("div");
      ring.className = "plexus-present-ring";
      ring.setAttribute("aria-hidden", "true");
      ring.title = "Time left on this slide. Hold Space to pause";
      ring.hidden = !timerCfg;
      const controls = doc.createElement("div");
      controls.className = "plexus-present-controls";
      const pane = doc.createElement("div");
      pane.className = "plexus-present-notes";
      pane.tabIndex = 0;
      pane.hidden = true;
      pane.setAttribute("aria-label", "Speaker notes");
      const status = doc.createElement("div");
      status.className = "plexus-present-status";
      status.setAttribute("role", "status");
      status.hidden = true;
      const button = (label, name, title) => {
        const b = doc.createElement("button");
        b.type = "button";
        b.className = `plexus-present-tool plexus-present-tool-${name}`;
        b.textContent = label;
        b.title = title;
        b.setAttribute("aria-pressed", "false");
        controls.append(b);
        return b;
      };
      const notesBtn = button("Notes", "notes", "Notes (N)");
      const laserBtn = button("Laser", "laser", "Laser (L)");
      const penBtn = button("Pen", "pen", "Pen (D)");
      const pauseBtn = button("Pause", "pause", "Pause the timer (P)");
      pauseBtn.hidden = !timerCfg;
      // Loading text shows only while the current slide has no image; a loaded image always clears it.
      img.addEventListener?.("load", () => { if (slideSrc(list[at])) wait.hidden = true; capZoom(); placeOverlays(); });
      dialog.append(under, img, motionLayer, maskLayer, wait, canvas, hud, bar, timerBar, ring, controls, pane, status);
      if (opts.dim !== 100) dialog.style.background = dimColour(opts.dim);
      const preload = doc.createElement("img");
      let at = Math.min(Math.max(0, index), list.length - 1);
      let notesOpen = false;
      let tool = null;
      let gen = 0;
      let watchOff = null;
      const noteHosts = new Set();
      let noticeTimer = null;
      let frame = null;
      let trail = [];
      let strokes = [];
      let stroke = null;
      let auto = !!timerCfg;
      let timerFrame = null;
      let stepTimer = null;
      let motionFrame = null;
      const clockTimer = createSlideTimer();
      const anims = [];
      const maskStates = new Map();
      const maskNodes = new Map();
      const motionNodes = new Map();
      let cssW = 0;
      let cssH = 0;
      const ctx = safe(() => canvas.getContext?.("2d")) ?? null;
      const live = () => current?.dialog === dialog;

      const slideSrc = (slide) => {
        if (!slide) return null;
        if (opts.maskReveal && slide.masks?.length && slide.baseUrl) return slide.baseUrl;
        return slide.url;
      };

      // Letterboxed rectangle of the slide image relative to the dialog.
      const slideBox = () => {
        const r = safe(() => img.getBoundingClientRect?.()) ?? {};
        const dr = safe(() => dialog.getBoundingClientRect?.()) ?? {};
        const width = Number(r.width) || 0;
        const height = Number(r.height) || 0;
        const nw = Number(img.naturalWidth);
        const nh = Number(img.naturalHeight);
        const k = nw > 0 && nh > 0 && width > 0 && height > 0 ? Math.min(width / nw, height / nh) : 0;
        const cw = k > 0 ? nw * k : width;
        const ch = k > 0 ? nh * k : height;
        const ox = (Number(r.left) || 0) - (Number(dr.left) || 0) + (width - cw) / 2;
        const oy = (Number(r.top) || 0) - (Number(dr.top) || 0) + (height - ch) / 2;
        return { ox, oy, cw, ch };
      };
      const placeLayer = (layer) => {
        const b = slideBox();
        if (b.cw > 0 && b.ch > 0) {
          layer.style.left = `${b.ox}px`;
          layer.style.top = `${b.oy}px`;
          layer.style.width = `${b.cw}px`;
          layer.style.height = `${b.ch}px`;
        } else {
          layer.style.left = "0";
          layer.style.top = "0";
          layer.style.width = "100%";
          layer.style.height = "100%";
        }
      };
      const placeOverlays = () => {
        if (!maskLayer.hidden) placeLayer(maskLayer);
        if (!motionLayer.hidden) placeLayer(motionLayer);
      };

      // ----- motion: build effects and slide transitions, on the new image over the old one -----
      const reduced = () => safe(() => view?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) === true;
      const stopMotion = () => {
        for (const a of anims.splice(0)) { try { a.cancel?.(); } catch { /* already finished */ } }
        under.hidden = true;
        under.style.clipPath = "";
        under.removeAttribute?.("data-top");
      };
      // A clip that shows only the area (fractions of the slide) where shapes leave. The slide image sits letter-boxed in its box.
      const clipFor = (box) => {
        if (!box) return "";
        const r = safe(() => img.getBoundingClientRect?.()) ?? {};
        const { width = 0, height = 0 } = r;
        if (!(width > 0) || !(height > 0)) return "";
        const nw = Number(img.naturalWidth);
        const nh = Number(img.naturalHeight);
        const k = nw > 0 && nh > 0 ? Math.min(width / nw, height / nh) : 0;
        const cw = k > 0 ? nw * k : width;
        const ch = k > 0 ? nh * k : height;
        const ox = (width - cw) / 2;
        const oy = (height - ch) / 2;
        const pad = 4;
        const left = Math.max(0, ox + box.x * cw - pad);
        const top = Math.max(0, oy + box.y * ch - pad);
        const right = Math.max(0, width - (ox + (box.x + box.w) * cw) - pad);
        const bottom = Math.max(0, height - (oy + (box.y + box.h) * ch) - pad);
        return `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px)`;
      };
      const play = (node, frames, ms) => {
        if (!frames || !(ms > 0) || typeof node.animate !== "function") return;
        try {
          const a = node.animate(frames, { duration: ms, easing: "ease-out" });
          anims.push(a);
          const done = () => { const i = anims.indexOf(a); if (i >= 0) anims.splice(i, 1); if (!anims.length) under.hidden = true; };
          a.onfinish = done;
          a.oncancel = done;
        } catch (error) { warn("slide animation failed", error); }
      };
      const motion = (prev, forward, same) => {
        const slide = list[at];
        if (!prev?.url || !slide.url || typeof img.animate !== "function") return;
        const isReduced = reduced();
        let enter = null;
        let exit = null;
        let ms = 0;
        if (same) {
          if (!forward) return;
          enter = slide.effect ? effectFrames(slide.effect, isReduced) : null;
          ms = slide.ms ?? 240;
          // Shapes that leave at this build: the old image is drawn over the new one, clipped to them, and fades or slides away.
          const leave = slide.exit ? exitFrames(slide.exit.effect, isReduced) : null;
          const leaveMs = slide.exit?.ms ?? 240;
          const entering = !!enter && ms > 0;
          const leaving = !!leave && leaveMs > 0;
          if (!entering && !leaving) return;
          under.src = prev.url;
          under.hidden = false;
          if (leaving) {
            under.setAttribute("data-top", "1");
            under.style.clipPath = clipFor(slide.exit.box);
            play(under, leave, leaveMs);
          }
          if (entering) play(img, enter, ms);
          if (!anims.length) stopMotion();
          return;
        } else {
          const t = transitionFrames(opts.transition, forward ? 1 : -1, isReduced);
          enter = t?.enter ?? null;
          exit = t ? fadedExit(t.exit ?? null, fadeLevel) : null;
          ms = opts.transitionMs;
        }
        if (!enter || !(ms > 0)) return;
        under.src = prev.url;
        under.hidden = false;
        play(img, enter, ms);
        play(under, exit, ms);
        if (!anims.length) under.hidden = true;
      };
      // Largest size a slide may be drawn at, as a share of its own size. Applied through CSS variables on load.
      function capZoom() {
        if (!opts.maxZoom) return;
        const nw = Number(img.naturalWidth);
        const nh = Number(img.naturalHeight);
        if (!(nw > 0) || !(nh > 0)) return;
        dialog.style.setProperty?.("--plexus-cap-w", `${Math.round((nw * opts.maxZoom) / 100)}px`);
        dialog.style.setProperty?.("--plexus-cap-h", `${Math.round((nh * opts.maxZoom) / 100)}px`);
        dialog.setAttribute("data-cap", "1");
      }
      const toggleFull = async () => {
        try {
          if (doc.fullscreenElement) await doc.exitFullscreen?.();
          else if (typeof dialog.requestFullscreen === "function") await dialog.requestFullscreen();
          else notice("Full screen is not available here");
        } catch (error) {
          warn("full screen failed", error);
          notice("Full screen was blocked. Press F to try again");
        }
      };
      const editSlide = () => {
        const slide = list[at];
        if (typeof onEdit !== "function" || !slide?.frameId) { notice("This slide has no frame to edit"); return; }
        const info = { frameId: slide.frameId, index: at, build: slide.build, ...(editZoom !== "keep" ? { editZoom } : {}) };
        close();
        try { onEdit(info); } catch (error) { warn("present edit failed", error); }
      };

      // ----- notes pane -----
      const unmountNotes = () => {
        for (const el of noteHosts) {
          try { api?.ui?.components?.unmountNode?.({ el }); } catch (error) { warn("unmount failed", error); }
          el.remove?.();
        }
        noteHosts.clear();
      };
      const stopNotes = () => {
        gen += 1;
        const off = watchOff;
        watchOff = null;
        if (off) { try { off(); } catch (error) { warn("notes watch dispose failed", error); } }
        unmountNotes();
      };
      const notice = (text) => {
        if (!live()) return;
        status.textContent = String(text ?? "");
        status.hidden = !status.textContent;
        if (noticeTimer != null) unlater(noticeTimer);
        noticeTimer = later(() => { noticeTimer = null; status.textContent = ""; status.hidden = true; }, NOTICE_MS);
      };
      const paintNotes = (slide) => {
        unmountNotes();
        pane.textContent = "";
        const rootUid = slide.notes?.rootUid;
        const content = rootUid && host?.pullEmbedContent ? safe(() => host.pullEmbedContent(`((${rootUid}))`)) : null;
        const children = content?.children ?? [];
        if (!hasText(children)) {
          const empty = doc.createElement("div");
          empty.className = "plexus-present-notes-empty";
          empty.textContent = "No notes";
          pane.append(empty);
          if (slide.notes?.onAdd) {
            const add = doc.createElement("button");
            add.type = "button";
            add.className = "plexus-present-notes-add";
            add.textContent = "Add notes";
            add.addEventListener("click", async (e) => {
              e?.stopPropagation?.();
              add.disabled = true;
              try {
                const out = await slide.notes.onAdd();
                if (out?.regionUid) {
                  slide.notes = { rootUid: out.regionUid };
                  notice("Notes added. Write them after the presentation");
                } else notice("Could not add notes");
              } catch (error) {
                warn("add notes failed", error);
                notice("Could not add notes");
              }
              if (live() && notesOpen && list[at] === slide) renderNotes();
            });
            pane.append(add);
          }
          return;
        }
        let budget = NOTES_CHILD_CAP;
        const walk = (nodes, depth) => {
          for (const child of nodes || []) {
            if (budget <= 0) return;
            budget -= 1;
            const el = doc.createElement("div");
            el.className = `plexus-present-note plexus-present-note-d${depth}`;
            pane.append(el);
            noteHosts.add(el);
            try {
              api.ui.components.renderString({ el, string: child.string ?? "" });
            } catch (error) {
              warn("notes render failed", error);
              el.textContent = child.string ?? "";
            }
            if (depth < NOTES_DEPTH) walk(child.children, depth + 1);
          }
        };
        walk(children, 1);
      };
      function renderNotes() {
        stopNotes();
        if (!notesOpen) return;
        const myGen = gen;
        const slide = list[at];
        paintNotes(slide);
        const rootUid = slide.notes?.rootUid;
        if (rootUid && host?.watchEmbed) {
          watchOff = host.watchEmbed(rootUid, () => {
            if (gen !== myGen || !live() || list[at] !== slide) return;
            paintNotes(slide);
          });
        }
      }
      // Capture phase on the pane: a ref or link click must never reach Roam, which would navigate and destroy the editor.
      const onPaneClick = (e) => {
        const t = e.target;
        if (t?.closest?.(INERT_SELECTOR)) {
          e.preventDefault?.();
          e.stopPropagation?.();
        }
      };
      pane.addEventListener("click", onPaneClick, true);

      // ----- laser and pen canvas -----
      const clearCanvas = () => { ctx?.clearRect?.(0, 0, cssW, cssH); };
      const draw = (t) => {
        if (!ctx) return;
        clearCanvas();
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = PEN_WIDTH;
        ctx.globalAlpha = 1;
        for (const s of strokes) {
          if (!s.length) continue;
          ctx.beginPath();
          ctx.moveTo(s[0].x, s[0].y);
          if (s.length === 1) ctx.lineTo(s[0].x + 0.01, s[0].y);
          for (let i = 1; i < s.length; i++) ctx.lineTo(s[i].x, s[i].y);
          ctx.stroke();
        }
        ctx.lineWidth = LASER_WIDTH;
        for (let i = 1; i < trail.length; i++) {
          ctx.globalAlpha = Math.max(0, 1 - (t - trail[i].t) / decay);
          ctx.beginPath();
          ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
          ctx.lineTo(trail[i].x, trail[i].y);
          ctx.stroke();
        }
        const last = trail[trail.length - 1];
        if (last) {
          ctx.globalAlpha = Math.max(0, 1 - (t - last.t) / decay);
          ctx.beginPath();
          ctx.arc(last.x, last.y, LASER_WIDTH * 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      };
      const stopFrame = () => {
        if (frame != null) { cancelFrame(frame); frame = null; }
      };
      const tickFrame = () => {
        frame = null;
        if (!live()) return;
        const t = clock();
        while (trail.length && t - trail[0].t >= decay) trail.shift();
        draw(t);
        if (trail.length) frame = requestFrame(tickFrame);
      };
      const wipe = () => {
        stopFrame();
        trail = [];
        strokes = [];
        stroke = null;
        clearCanvas();
      };
      const sizeCanvas = () => {
        const rect = safe(() => canvas.getBoundingClientRect?.()) ?? {};
        cssW = rect.width || 0;
        cssH = rect.height || 0;
        const d = ratio();
        canvas.width = Math.round(cssW * d);
        canvas.height = Math.round(cssH * d);
        ctx?.setTransform?.(d, 0, 0, d, 0, 0);
        // A resize wipes the backing store, so the pen is gone with it.
        wipe();
      };
      const setTool = (name) => {
        tool = tool === name ? null : name;
        wipe();
        canvas.style.pointerEvents = tool ? "auto" : "none";
        canvas.style.touchAction = tool ? "none" : "";
        laserBtn.setAttribute("aria-pressed", String(tool === "laser"));
        penBtn.setAttribute("aria-pressed", String(tool === "pen"));
        dialog.setAttribute("data-tool", tool ?? "");
      };
      const point = (e) => {
        const rect = safe(() => canvas.getBoundingClientRect?.()) ?? {};
        return { x: (e.clientX ?? 0) - (rect.left || 0), y: (e.clientY ?? 0) - (rect.top || 0) };
      };
      // Where a pointer sits on the slide as a fraction of the slide image (the image is letter-boxed inside its box).
      const slideFraction = (e) => {
        const r = safe(() => img.getBoundingClientRect?.()) ?? {};
        let { left = 0, top = 0, width = 0, height = 0 } = r;
        const nw = Number(img.naturalWidth);
        const nh = Number(img.naturalHeight);
        if (nw > 0 && nh > 0 && width > 0 && height > 0) {
          const k = Math.min(width / nw, height / nh);
          left += (width - nw * k) / 2;
          top += (height - nh * k) / 2;
          width = nw * k;
          height = nh * k;
        }
        if (!(width > 0) || !(height > 0)) return null;
        return { x: ((e.clientX ?? 0) - left) / width, y: ((e.clientY ?? 0) - top) / height };
      };
      const linkAt = (e) => {
        const boxes = list[at]?.links;
        if (!boxes?.length || typeof onLink !== "function") return null;
        const p = slideFraction(e);
        if (!p) return null;
        return boxes.find((b) => p.x >= b.x - LINK_SLOP && p.x <= b.x + b.w + LINK_SLOP && p.y >= b.y - LINK_SLOP && p.y <= b.y + b.h + LINK_SLOP) ?? null;
      };
      const onPointerMove = (e) => {
        if (tool === "laser") {
          if (list[at]?.links?.length) canvas.style.cursor = linkAt(e) ? "pointer" : "";
          trail.push({ ...point(e), t: clock() });
          if (frame == null) frame = requestFrame(tickFrame);
        } else if (tool === "pen" && stroke) {
          stroke.push(point(e));
          draw(clock());
        }
      };
      const onPointerDown = (e) => {
        if (tool !== "pen") return;
        try { canvas.setPointerCapture?.(e.pointerId); } catch (error) { warn("pointer capture failed", error); }
        stroke = [point(e)];
        strokes.push(stroke);
        draw(clock());
      };
      const onPointerUp = () => { stroke = null; };
      // With the laser on, a click on a linked shape opens the link. Roam pages and blocks open in the sidebar after the presenter closes.
      const onCanvasClick = (e) => {
        if (tool !== "laser") return;
        const hit = linkAt(e);
        if (!hit) return;
        e.stopPropagation?.();
        try { onLink(hit.link, { close: () => { if (live()) close(); } }); } catch (error) { warn("open link failed", error); notice("Could not open that link"); }
      };
      canvas.style.pointerEvents = "none";
      canvas.addEventListener("pointermove", onPointerMove);
      canvas.addEventListener("pointerdown", onPointerDown);
      canvas.addEventListener("pointerup", onPointerUp);
      canvas.addEventListener("pointercancel", onPointerUp);
      canvas.addEventListener("click", onCanvasClick);
      const onResize = () => { if (live()) { sizeCanvas(); placeOverlays(); } };
      view?.addEventListener?.("resize", onResize);

      const setNotes = (open) => {
        notesOpen = open;
        pane.hidden = !open;
        notesBtn.setAttribute("aria-pressed", String(open));
        if (open) dialog.setAttribute("data-notes", "1");
        else dialog.removeAttribute("data-notes");
        sizeCanvas();
        placeOverlays();
        renderNotes();
      };

      // ----- interactive mask reveal (REL-01, view state only) -----
      const maskStateFor = (idx) => {
        if (!opts.maskReveal) return null;
        // Masks are drawn into the slide picture; they become clickable once the picture without masks is ready.
        const masks = list[idx]?.baseUrl ? list[idx]?.masks : null;
        if (!masks?.length) return null;
        let st = maskStates.get(idx);
        if (!st) {
          st = createMaskRevealState(masks.map((m) => m.id));
          maskStates.set(idx, st);
        }
        return st;
      };
      const paintMaskNode = (id, revealed, animate = true) => {
        const entry = maskNodes.get(id);
        if (!entry) return;
        const { node, mask } = entry;
        const targetOpacity = revealed ? 0 : (Number(mask.opacity) > 0 ? Number(mask.opacity) : 1);
        const prevOpacity = Number(node.style.opacity);
        node.setAttribute("aria-pressed", String(revealed));
        if (revealed) node.setAttribute("data-revealed", "1");
        else node.removeAttribute("data-revealed");
        if (animate && !reduced() && typeof node.animate === "function" && Number.isFinite(prevOpacity) && prevOpacity !== targetOpacity) {
          try { node.animate([{ opacity: prevOpacity }, { opacity: targetOpacity }], { duration: MASK_FADE_MS, easing: "ease" }); } catch { /* ignore */ }
        }
        node.style.opacity = String(targetOpacity);
      };
      const toggleMask = (id) => {
        const st = maskStateFor(at);
        if (!st) return false;
        const res = st.toggle(id);
        if (res.changed) paintMaskNode(id, res.revealed, true);
        return res.changed;
      };
      const renderMasks = () => {
        maskLayer.textContent = "";
        maskNodes.clear();
        const st = maskStateFor(at);
        const masks = list[at]?.masks;
        if (!st || !masks?.length) {
          maskLayer.hidden = true;
          return;
        }
        maskLayer.hidden = false;
        placeLayer(maskLayer);
        const noMotion = reduced();
        for (const mask of masks) {
          const btn = doc.createElement("button");
          btn.type = "button";
          btn.className = "plexus-present-mask";
          btn.setAttribute("data-mask-id", mask.id);
          btn.setAttribute("aria-label", "Reveal or hide mask");
          const revealed = st.isRevealed(mask.id);
          btn.setAttribute("aria-pressed", String(revealed));
          if (revealed) btn.setAttribute("data-revealed", "1");
          btn.style.left = `${mask.x * 100}%`;
          btn.style.top = `${mask.y * 100}%`;
          btn.style.width = `${mask.w * 100}%`;
          btn.style.height = `${mask.h * 100}%`;
          btn.style.backgroundColor = mask.fill;
          btn.style.borderRadius = mask.type === "ellipse" ? "50%" : "2px";
          btn.style.opacity = String(revealed ? 0 : (Number(mask.opacity) > 0 ? Number(mask.opacity) : 1));
          btn.style.transition = noMotion ? "none" : `opacity ${MASK_FADE_MS}ms ease`;
          if (mask.angle) btn.style.transform = `rotate(${((mask.angle * 180) / Math.PI).toFixed(2)}deg)`;
          btn.addEventListener("click", (e) => {
            e.preventDefault?.();
            e.stopPropagation?.();
            toggleMask(mask.id);
          });
          maskLayer.append(btn);
          maskNodes.set(mask.id, { node: btn, mask });
        }
      };

      // ----- motion path overlays (NEW-44) -----
      const stopMotionPaths = () => {
        if (motionFrame != null) { cancelFrame(motionFrame); motionFrame = null; }
      };
      const placeMotionNode = (node, item, pos) => {
        if (!pos) return;
        node.style.left = `${(pos.x - item.w / 2) * 100}%`;
        node.style.top = `${(pos.y - item.h / 2) * 100}%`;
        if (item.angle) node.style.transform = `rotate(${((item.angle * 180) / Math.PI).toFixed(2)}deg)`;
      };
      const makeMotionNode = (item) => {
        let node;
        if (item.url) {
          node = doc.createElement("img");
          node.className = "plexus-present-motion";
          node.draggable = false;
          node.alt = "";
          node.src = item.url;
        } else {
          node = doc.createElement("div");
          node.className = "plexus-present-motion plexus-present-motion-box";
          if (item.style?.backgroundColor) node.style.backgroundColor = item.style.backgroundColor;
          if (item.style?.strokeColor) node.style.borderColor = item.style.strokeColor;
          if (item.style?.type === "ellipse") node.style.borderRadius = "50%";
        }
        node.setAttribute("data-motion-id", item.id);
        node.style.width = `${item.w * 100}%`;
        node.style.height = `${item.h * 100}%`;
        return node;
      };
      const renderMotions = (forward = true) => {
        stopMotionPaths();
        motionLayer.textContent = "";
        motionNodes.clear();
        const items = list[at]?.motions;
        if (!items?.length) {
          motionLayer.hidden = true;
          return;
        }
        motionLayer.hidden = false;
        placeLayer(motionLayer);
        const noMotion = reduced();
        const active = [];
        const started = clock();
        for (const item of items) {
          const node = makeMotionNode(item);
          motionLayer.append(node);
          motionNodes.set(item.id, { node, item });
          if (forward && item.state === "moving" && !noMotion && item.ms > 0) {
            placeMotionNode(node, item, pathPosition(item.points, 0));
            active.push({ node, item, start: started, ms: item.ms });
          } else {
            placeMotionNode(node, item, pathPosition(item.points, 1));
          }
        }
        if (!active.length) return;
        const tickMotions = () => {
          motionFrame = null;
          if (!live()) return;
          const t = clock();
          let pending = false;
          for (const a of active) {
            const frac = a.ms > 0 ? Math.min(1, Math.max(0, (t - a.start) / a.ms)) : 1;
            placeMotionNode(a.node, a.item, pathPosition(a.item.points, frac));
            if (frac < 1) pending = true;
          }
          if (pending) motionFrame = requestFrame(tickMotions);
        };
        motionFrame = requestFrame(tickMotions);
      };

      // ----- slides -----
      const reveal = () => {
        const cls = img.classList;
        if (!cls) return;
        cls.remove(REVEAL_CLASS);
        void img.offsetWidth;
        cls.add(REVEAL_CLASS);
      };
      const show = (fade = false) => {
        const slide = list[at];
        if (fade) reveal();
        hud.textContent = `${at + 1} / ${list.length} · ${slide.name}`;
        bar.setAttribute("aria-valuenow", String(at + 1));
        fill.style.width = `${((at + 1) / list.length) * 100}%`;
        const src = slideSrc(slide);
        if (src) {
          img.src = src;
          img.hidden = false;
          wait.hidden = true;
        } else {
          wait.textContent = slide.error ? "Could not render this slide" : "Rendering...";
          img.removeAttribute?.("src");
          img.hidden = true;
          wait.hidden = false;
        }
        const next = list[at + 1];
        const nextSrc = slideSrc(next);
        if (nextSrc) preload.src = nextSrc;
      };
      // ----- timer: one animation-frame loop for Present with timer, plus timed step triggers / per-slide auto-advance -----
      const stopStepTimer = () => {
        if (stepTimer != null) { unlater(stepTimer); stepTimer = null; }
      };
      const scheduleStepAuto = (forward = true) => {
        stopStepTimer();
        if (!forward || !live()) return;
        const transitionMs = opts.transition !== "none" ? opts.transitionMs : 0;
        const plan = nextStepWaitMs(list, at, { transitionMs, reduced: reduced(), globalTimer: auto });
        if (!plan) return;
        stepTimer = later(() => {
          stepTimer = null;
          if (!live()) return;
          go(plan.to, auto, true);
        }, plan.waitMs);
      };
      const stopTimerFrame = () => {
        if (timerFrame != null) { cancelFrame(timerFrame); timerFrame = null; }
      };
      let slideSecs = 0;
      let ringLeft = -1;
      // Holding Space pauses the timer; letting go resumes it. A quick tap still moves to the next slide.
      let hold = null;
      const paintRing = (progress) => {
        const left = Math.max(0, Math.ceil(slideSecs * (1 - progress) - 1e-9));
        ring.style.setProperty?.("--plexus-ring", `${Math.round(Math.max(0, 1 - progress) * 360)}deg`);
        if (left !== ringLeft) { ringLeft = left; ring.textContent = String(left); }
      };
      const stopAuto = () => {
        if (!auto) return;
        auto = false;
        hold = null;
        stopTimerFrame();
        timerBar.hidden = true;
        ring.hidden = true;
        pauseBtn.hidden = true;
      };
      const setPaused = (on) => {
        if (!auto || clockTimer.isPaused() === on) return;
        if (on) { clockTimer.pause(clock()); stopTimerFrame(); stopStepTimer(); }
        else { clockTimer.resume(clock()); timerFrame = requestFrame(tickTimer); scheduleStepAuto(true); }
        pauseBtn.textContent = on ? "Resume" : "Pause";
        pauseBtn.setAttribute("aria-pressed", String(on));
        if (on) ring.setAttribute("data-paused", "1"); else ring.removeAttribute?.("data-paused");
      };
      const releaseHold = (resume = true) => {
        const h = hold;
        hold = null;
        if (h && resume && !h.wasPaused) setPaused(false);
        return h;
      };
      function startTimer() {
        stopTimerFrame();
        if (!auto) return;
        const secs = list[at]?.seconds ?? timerCfg.seconds;
        slideSecs = secs;
        clockTimer.start(secs * 1000, clock());
        timerFill.style.width = "0%";
        ringLeft = -1;
        paintRing(0);
        ring.removeAttribute?.("data-paused");
        pauseBtn.textContent = "Pause";
        pauseBtn.setAttribute("aria-pressed", "false");
        timerFrame = requestFrame(tickTimer);
      }
      function tickTimer() {
        timerFrame = null;
        if (!live() || !auto) return;
        const r = clockTimer.tick(clock());
        timerFill.style.width = `${r.progress * 100}%`;
        paintRing(r.progress);
        if (!r.done) { timerFrame = requestFrame(tickTimer); return; }
        if (at < list.length - 1) go(at + 1, true);
        else if (timerCfg.loop && list.length > 1) go(0, true);
        else stopAuto();
      }
      function advance() {
        const st = maskStateFor(at);
        if (st) {
          const res = st.revealNext();
          if (res.changed) {
            paintMaskNode(res.id, true, true);
            return;
          }
        }
        go(at + 1);
      }
      function go(to, fromTimer = false, fromTrigger = false) {
        if (!fromTimer && !fromTrigger) stopAuto();
        stopStepTimer();
        const clamped = Math.min(list.length - 1, Math.max(0, to));
        if (clamped === at) return;
        const prev = list[at];
        const forward = clamped > at;
        at = clamped;
        wipe();
        stopMotion();
        stopMotionPaths();
        const same = !!prev?.group && prev.group === list[at].group;
        // A step with its own effect animates itself; one without keeps the quick fade.
        show(same && !(forward && (list[at].effect || list[at].motions?.some((m) => m.state === "moving"))));
        motion(prev, forward, same);
        renderMasks();
        renderMotions(forward);
        renderNotes();
        announce();
        if (fromTimer) startTimer();
        scheduleStepAuto(forward);
      }
      // Tells the opener which slide is showing, so a panel can highlight it.
      function announce() {
        if (typeof args.onSlide !== "function") return;
        try { args.onSlide(info()); } catch (error) { warn("present slide hook failed", error); }
      }
      const onKey = (e) => {
        const inPane = within(e.target, pane);
        let handled = false;
        if (!inPane) {
          const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && !e.isComposing;
          const onButton = e.target?.tagName === "BUTTON" && !e.target?.className?.includes("plexus-present-mask") && (e.key === "Enter" || e.key === " " || e.key === "Spacebar");
          const k = typeof e.key === "string" ? e.key.toLowerCase() : "";
          handled = true;
          const space = e.key === " " || e.key === "Spacebar";
          const st = maskStateFor(at);
          if (onButton) handled = false;
          else if (space && auto && !e.metaKey && !e.ctrlKey && !e.altKey) {
            if (!e.repeat && !hold) {
              hold = { at: clock(), wasPaused: clockTimer.isPaused() };
              setPaused(true);
            }
          } else if ((space || e.key === "ArrowRight") && st) {
            advance();
          } else if (plain && st && (k === "r" || k === "h")) {
            const act = st.handleKey(k, { enabled: true });
            if (act.action === "reveal-all") for (const id of act.changed) paintMaskNode(id, true, true);
            else if (act.action === "hide-all") for (const id of act.changed) paintMaskNode(id, false, true);
          } else if (NEXT_KEYS.has(e.key)) go(at + 1);
          else if (PREV_KEYS.has(e.key)) go(at - 1);
          else if (e.key === "Home") go(0);
          else if (e.key === "End") go(list.length - 1);
          else if (plain && k === "e") editSlide();
          else if (plain && k === "f") toggleFull();
          else if (plain && k === "n") setNotes(!notesOpen);
          else if (plain && k === "l") setTool("laser");
          else if (plain && k === "p" && auto) setPaused(!clockTimer.isPaused());
          else if (plain && (k === "p" || k === "d")) setTool("pen");
          else handled = false;
        }
        if (handled) e.preventDefault?.();
        // Nothing typed in the dialog may reach Roam or Excalidraw document handlers; Esc/Tab stay native.
        if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation?.();
      };
      const onKeyUp = (e) => {
        e.stopPropagation?.();
        if ((e.key === " " || e.key === "Spacebar") && hold) {
          const h = releaseHold();
          if (h && clock() - h.at < TAP_MS) advance();
        }
      };
      const onWindowBlur = () => { releaseHold(); };
      const onClick = (e) => {
        e.stopPropagation?.();
        const t = e.target;
        if (tool || within(t, pane) || within(t, controls) || within(t, canvas) || within(t, maskLayer)) return;
        const width = dialog.getBoundingClientRect?.().width || doc.defaultView?.innerWidth || 0;
        const left = dialog.getBoundingClientRect?.().left || 0;
        go(e.clientX - left < width / 2 ? at - 1 : at + 1);
      };
      const onCancel = (e) => {
        e.preventDefault?.();
        close();
      };
      const onClosed = () => close();
      notesBtn.addEventListener("click", () => setNotes(!notesOpen));
      laserBtn.addEventListener("click", () => setTool("laser"));
      penBtn.addEventListener("click", () => setTool("pen"));
      pauseBtn.addEventListener("click", () => setPaused(!clockTimer.isPaused()));
      dialog.addEventListener("keydown", onKey);
      dialog.addEventListener("keyup", onKeyUp);
      view?.addEventListener?.("blur", onWindowBlur);
      dialog.addEventListener("click", onClick);
      dialog.addEventListener("cancel", onCancel);
      dialog.addEventListener("close", onClosed);
      const teardown = () => {
        stopMotion();
        stopMotionPaths();
        stopStepTimer();
        stopNotes();
        stopFrame();
        stopTimerFrame();
        maskStates.clear();
        maskNodes.clear();
        motionNodes.clear();
        if (noticeTimer != null) { unlater(noticeTimer); noticeTimer = null; }
        view?.removeEventListener?.("resize", onResize);
        view?.removeEventListener?.("blur", onWindowBlur);
      };
      const info = () => ({ index: at, frameId: list[at]?.frameId ?? null, build: list[at]?.build ?? 0, name: list[at]?.name ?? "" });
      current = { dialog, preload, onKey, onKeyUp, onClick, onCancel, onClosed, onClose, teardown, info };
      doc.body.append(dialog);
      show();
      dialog.showModal();
      sizeCanvas();
      renderMasks();
      renderMotions(true);
      dialog.focus?.();
      if (args.notes === true) setNotes(true);
      if (args.fullscreen === true) {
        if (typeof dialog.requestFullscreen === "function") {
          Promise.resolve().then(() => dialog.requestFullscreen()).catch(() => { notice("Press F for full screen"); });
        } else notice("Full screen is not available here");
      }
      startTimer();
      scheduleStepAuto(true);
      announce();
      const state = current;
      const handle = {
        setSlide(i, patch) {
          if (current !== state || !list[i]) return;
          Object.assign(list[i], patch);
          if (i === at || i === at + 1) show();
          if (i === at && patch && ("masks" in patch || "baseUrl" in patch)) renderMasks();
          if (i === at && patch && "motions" in patch) renderMotions(false);
          if (i === at && patch && "notes" in patch) renderNotes();
        },
        setMotionUrl(shapeId, url) {
          if (current !== state || !shapeId || !url) return;
          for (const sl of list) {
            if (!sl.motions) continue;
            for (const m of sl.motions) if (m.id === shapeId) m.url = url;
          }
          const liveEntry = motionNodes.get(shapeId);
          if (liveEntry) {
            const replacement = makeMotionNode(liveEntry.item);
            replacement.style.left = liveEntry.node.style.left;
            replacement.style.top = liveEntry.node.style.top;
            replacement.style.transform = liveEntry.node.style.transform;
            liveEntry.node.parentNode?.replaceChild?.(replacement, liveEntry.node) ?? (liveEntry.node.remove?.(), motionLayer.append(replacement));
            liveEntry.node = replacement;
          }
        },
        isOpen: () => current === state,
        close: () => { if (current === state) close(); },
        notice: (text) => { if (current === state) notice(text); },
      };
      if (typeof args.onOpen === "function") {
        try { args.onOpen(handle); } catch (error) { warn("present open hook failed", error); }
      }
      return handle;
    },
  };
}
