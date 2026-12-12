// Full-screen slide deck for query-driven region lists (B11): one high-resolution region crop per slide, region label
// as title, "3 / 12" counter, keyboard & click stepping, Esc to close, and O to open the current region in its drawing.
// Styled on the same modal <dialog> look as src/view/present.js. Read only: writes nothing to the graph.

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", "PageDown", " ", "Spacebar", "Enter"]);
const PREV_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp", "Backspace"]);

const within = (node, root) => {
  for (let n = node; n; n = n.parentNode) if (n === root) return true;
  return false;
};

// "3 / 12" counter for 0-based index and total slide count.
export function deckCounter(index, total) {
  const n = Math.max(0, Number(total) || 0);
  if (!n) return "0 / 0";
  const clamped = Math.min(n - 1, Math.max(0, Number(index) || 0));
  return `${clamped + 1} / ${n}`;
}

// Prefill value for the "Present regions…" filter prompt: [[<current page>]] when known, else blank.
export function prefillPageFilter(pageTitle) {
  const title = String(pageTitle ?? "").trim();
  return title ? `[[${title}]]` : "";
}

// Pure keyboard action mapping for the region deck. Returns { action: "step", to } | { action: "close" } | { action: "open" } | null.
export function deckKeyAction(e, { index = 0, total = 0 } = {}) {
  if (!e || total <= 0) return null;
  const key = typeof e.key === "string" ? e.key : "";
  if (key === "Escape") return { action: "close" };
  const onButton = e.target?.tagName === "BUTTON" && (key === "Enter" || key === " " || key === "Spacebar");
  if (onButton) return null;
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return null;
  const at = Math.min(total - 1, Math.max(0, Number(index) || 0));
  if (NEXT_KEYS.has(key)) return { action: "step", to: Math.min(total - 1, at + 1) };
  if (PREV_KEYS.has(key)) return { action: "step", to: Math.max(0, at - 1) };
  if (key === "Home") return { action: "step", to: 0 };
  if (key === "End") return { action: "step", to: total - 1 };
  if (key.toLowerCase() === "o") return { action: "open" };
  return null;
}

export const DECK_MAX_SCALE = 3;

// Displayed size for a crop in a stage: contain-fit, but never above DECK_MAX_SCALE x natural size so small
// 1x previews are not stretched to the whole screen. Returns { width, height, capped }.
export function deckFitSize(natW, natH, stageW, stageH, maxScale = DECK_MAX_SCALE) {
  const w = Number(natW), h = Number(natH), sw = Number(stageW), sh = Number(stageH);
  if (!(w > 0 && h > 0 && sw > 0 && sh > 0)) return null;
  const fit = Math.min(sw / w, sh / h);
  const scale = Math.min(fit, maxScale);
  return { width: w * scale, height: h * scale, capped: fit > maxScale };
}

export function createRegionDeck({ doc, cropOf, onOpen, initialLabel = null } = {}) {
  let current = null;

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  const close = () => {
    const state = current;
    if (!state) return;
    current = null;
    state.dialog.removeEventListener?.("keydown", state.onKey);
    state.dialog.removeEventListener?.("click", state.onClick);
    state.dialog.removeEventListener?.("cancel", state.onCancel);
    state.dialog.removeEventListener?.("close", state.onClosed);
    doc.defaultView?.removeEventListener?.("resize", state.onResize);
    try { if (state.dialog.open) state.dialog.close?.(); } catch (error) { console.warn("[plexus] region deck close failed", error); }
    state.dialog.remove?.();
    try { state.onClose?.({ index: state.at(), uid: state.uid() }); } catch (error) { console.warn("[plexus] region deck close hook failed", error); }
  };

  return {
    isOpen: () => !!current,
    close,
    dispose: close,
    open({ uids = [], index = 0, onClose = null } = {}) {
      const cleanUids = (Array.isArray(uids) ? uids : []).filter((u) => typeof u === "string" && u);
      if (!cleanUids.length) return null;
      close();

      const slides = cleanUids.map((uid) => {
        let label = "";
        try { label = String(initialLabel?.(uid) ?? "").trim(); } catch { label = ""; }
        return { uid, label, url: null, error: null, state: "idle", invertible: false, invert: false };
      });
      let at = Math.min(slides.length - 1, Math.max(0, Number(index) || 0));

      const dialog = el("dialog", "plexus-portal plexus-present plexus-region-deck");
      dialog.setAttribute("aria-label", "Region deck");
      dialog.tabIndex = -1;

      const img = el("img", "plexus-present-slide plexus-deck-slide");
      img.draggable = false;
      img.alt = "";
      img.hidden = true;

      const wait = el("div", "plexus-present-wait plexus-deck-wait", "Rendering...");

      const hud = el("div", "plexus-present-hud plexus-deck-hud");
      const counter = el("span", "plexus-deck-counter", deckCounter(at, slides.length));
      const title = el("span", "plexus-deck-title", slides[at].label);
      hud.append(counter, title);

      const bar = el("div", "plexus-present-progress");
      bar.setAttribute("role", "progressbar");
      bar.setAttribute("aria-label", "Slide progress");
      bar.setAttribute("aria-valuemin", "1");
      bar.setAttribute("aria-valuemax", String(slides.length));
      const fill = el("div", "plexus-present-progress-fill");
      bar.append(fill);

      const controls = el("div", "plexus-present-controls plexus-deck-controls");
      const openBtn = el("button", "plexus-present-tool plexus-deck-open", "Open (O)");
      openBtn.type = "button";
      openBtn.title = "Open this region in its drawing (O)";
      const closeBtn = el("button", "plexus-present-tool plexus-deck-close", "Close");
      closeBtn.type = "button";
      closeBtn.title = "Close (Esc)";
      controls.append(openBtn, closeBtn);

      dialog.append(img, wait, hud, bar, controls);

      const state = {
        dialog,
        onKey: null,
        onClick: null,
        onCancel: null,
        onClosed: null,
        onResize: null,
        onClose,
        at: () => at,
        uid: () => slides[at]?.uid ?? null,
      };
      const live = () => current === state;

      const sizeImg = () => {
        const slide = slides[at];
        const view = doc.defaultView;
        const rect = dialog.getBoundingClientRect?.();
        const sw = rect?.width || view?.innerWidth || 0;
        const sh = rect?.height || view?.innerHeight || 0;
        const nw = slide?.w || img.naturalWidth || 0;
        const nh = slide?.h || img.naturalHeight || 0;
        const fit = slide?.url ? deckFitSize(nw, nh, sw, sh) : null;
        if (fit?.capped) {
          Object.assign(img.style, {
            position: "absolute", inset: "0", margin: "auto",
            width: `${fit.width}px`, height: `${fit.height}px`,
          });
        } else {
          for (const k of ["position", "inset", "margin", "width", "height"]) img.style[k] = "";
        }
      };

      const paint = () => {
        const slide = slides[at];
        counter.textContent = deckCounter(at, slides.length);
        title.textContent = slide.label || "Region";
        title.hidden = !title.textContent;
        bar.setAttribute("aria-valuenow", String(at + 1));
        fill.style.width = `${((at + 1) / slides.length) * 100}%`;
        if (slide.url) {
          img.className = `plexus-present-slide plexus-deck-slide${slide.invertible ? " plexus-crop--invertible" : ""}${slide.invert ? " plexus-crop--invert" : ""}`;
          img.alt = slide.label || "Region";
          img.src = slide.url;
          img.hidden = false;
          wait.hidden = true;
          sizeImg();
        } else {
          wait.textContent = slide.error || "Rendering...";
          img.removeAttribute?.("src");
          img.hidden = true;
          wait.hidden = false;
        }
      };

      const ensureLoaded = (i) => {
        const slide = slides[i];
        if (!slide || slide.state !== "idle") return;
        slide.state = "loading";
        Promise.resolve()
          .then(() => cropOf(slide.uid, { alive: live }))
          .then((res) => {
            if (!live() || res?.gone) return;
            slide.state = "ready";
            if (res?.label) slide.label = res.label;
            if (res?.url) {
              slide.url = res.url;
              slide.w = Number(res.w) || 0;
              slide.h = Number(res.h) || 0;
              slide.invertible = !!res.invertible;
              slide.invert = !!res.invert;
              slide.error = null;
            } else {
              slide.error = res?.error || "Could not draw";
            }
            if (i === at) paint();
          })
          .catch((error) => {
            console.warn("[plexus] region deck slide failed", slide.uid, error);
            if (!live()) return;
            slide.state = "ready";
            slide.error = "Could not draw";
            if (i === at) paint();
          });
      };

      const show = () => {
        paint();
        ensureLoaded(at);
        if (at + 1 < slides.length) ensureLoaded(at + 1);
      };

      const go = (to) => {
        const clamped = Math.min(slides.length - 1, Math.max(0, to));
        if (clamped === at) return;
        at = clamped;
        show();
      };

      const openCurrent = (e) => {
        const uid = slides[at]?.uid;
        if (!uid) return;
        close();
        try { onOpen?.(uid, e); } catch (error) { console.warn("[plexus] region deck open failed", error); }
      };

      state.onKey = (e) => {
        const act = deckKeyAction(e, { index: at, total: slides.length });
        if (act) {
          e.preventDefault?.();
          if (act.action === "step") go(act.to);
          else if (act.action === "close") close();
          else if (act.action === "open") openCurrent(e);
        }
        if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation?.();
      };

      state.onClick = (e) => {
        e.stopPropagation?.();
        if (within(e.target, controls)) return;
        const rect = dialog.getBoundingClientRect?.();
        const width = rect?.width || doc.defaultView?.innerWidth || 0;
        const left = rect?.left || 0;
        if (width > 0 && typeof e.clientX === "number" && e.clientX - left < width / 2) go(at - 1);
        else go(at + 1);
      };

      state.onCancel = (e) => {
        e.preventDefault?.();
        close();
      };
      state.onClosed = () => close();
      state.onResize = () => { if (live()) sizeImg(); };
      img.addEventListener("load", () => { if (live()) sizeImg(); });

      openBtn.addEventListener("click", (e) => { e.stopPropagation?.(); e.preventDefault?.(); openCurrent(e); });
      closeBtn.addEventListener("click", (e) => { e.stopPropagation?.(); e.preventDefault?.(); close(); });
      dialog.addEventListener("keydown", state.onKey);
      dialog.addEventListener("click", state.onClick);
      dialog.addEventListener("cancel", state.onCancel);
      dialog.addEventListener("close", state.onClosed);
      doc.defaultView?.addEventListener?.("resize", state.onResize);

      current = state;
      doc.body.append(dialog);
      show();
      dialog.showModal?.();
      dialog.focus?.();

      return {
        isOpen: live,
        index: () => at,
        currentUid: () => slides[at]?.uid ?? null,
        go,
        close: () => { if (live()) close(); },
        dialog,
      };
    },
  };
}
