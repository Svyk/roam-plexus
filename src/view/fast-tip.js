// Fast, themed tooltip shared across an editor's chrome (bottom toolbar, More menu, tools dock, Library edge tab).
// Two layers: createFastTipState (pure timing state machine with injected timers) + placeFastTip (pure viewport
// positioning) and createFastTip / acquireFastTip (DOM wrapper, one shared instance per document).

export const TIP_DELAY_MS = 250;
export const TIP_WARM_MS = 150;
const TIP_Z_INDEX = 100010;

let nextTipId = 0;

// Pure timing state machine:
// - pointer enter waits `delay` ms before showing; moving to another target while visible (or within `warm` ms of a
//   pointer leave across a small button gap) shows immediately.
// - keyboard focus shows immediately; blur hides.
// - leave, click, escape and scroll hide immediately. Click, escape and scroll also cool down the warm state.
export function createFastTipState({
  delay = TIP_DELAY_MS,
  warm = TIP_WARM_MS,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  onShow = () => {},
  onHide = () => {},
} = {}) {
  let visible = false;
  let current = null;
  let pending = null;
  let showTimer = null;
  let warmTimer = null;
  let isWarm = false;

  const cancelShow = () => {
    if (showTimer != null) {
      clearTimer(showTimer);
      showTimer = null;
    }
    pending = null;
  };

  const cancelWarm = () => {
    if (warmTimer != null) {
      clearTimer(warmTimer);
      warmTimer = null;
    }
    isWarm = false;
  };

  const showNow = (target) => {
    cancelShow();
    cancelWarm();
    const same = visible && current === target;
    visible = true;
    current = target;
    if (!same) onShow(target);
  };

  const hideNow = ({ keepWarm = false } = {}) => {
    cancelShow();
    if (!keepWarm) cancelWarm();
    if (!visible) return;
    visible = false;
    current = null;
    onHide();
    if (keepWarm && warm > 0) {
      cancelWarm();
      isWarm = true;
      warmTimer = setTimer(() => {
        warmTimer = null;
        isWarm = false;
      }, warm);
    }
  };

  return {
    enter(target) {
      if (target == null) return;
      if (visible || isWarm) {
        showNow(target);
        return;
      }
      if (pending === target && showTimer != null) return;
      cancelShow();
      pending = target;
      if (delay <= 0) {
        showNow(target);
        return;
      }
      showTimer = setTimer(() => {
        showTimer = null;
        const next = pending;
        pending = null;
        if (next != null) showNow(next);
      }, delay);
    },
    leave(target) {
      if (target != null && target !== current && target !== pending) return;
      if (target != null && target === pending && !visible) {
        cancelShow();
        return;
      }
      hideNow({ keepWarm: visible });
    },
    focus(target) {
      if (target == null) return;
      showNow(target);
    },
    blur(target) {
      if (target != null && target !== current && target !== pending) return;
      hideNow({ keepWarm: false });
    },
    click() {
      hideNow({ keepWarm: false });
    },
    escape() {
      hideNow({ keepWarm: false });
    },
    scroll() {
      hideNow({ keepWarm: false });
    },
    dispose() {
      hideNow({ keepWarm: false });
    },
    state() {
      return { visible, target: current, pending, warm: isWarm };
    },
  };
}

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Pure placement inside the viewport. Preferred side defaults to "top" (above a toolbar button), flipping below or
// sideways when there is no room, and clamping to stay inside `margin` of every edge.
export function placeFastTip({ anchor, tip, viewport, side = "top", gap = 8, margin = 8 } = {}) {
  const aLeft = Number(anchor?.left) || 0;
  const aTop = Number(anchor?.top) || 0;
  const aW = Math.max(0, Number(anchor?.width) || ((Number(anchor?.right) || aLeft) - aLeft));
  const aH = Math.max(0, Number(anchor?.height) || ((Number(anchor?.bottom) || aTop) - aTop));
  const aRight = Number.isFinite(Number(anchor?.right)) ? Number(anchor.right) : aLeft + aW;
  const aBottom = Number.isFinite(Number(anchor?.bottom)) ? Number(anchor.bottom) : aTop + aH;

  const tW = Math.max(0, Number(tip?.width) || 0);
  const tH = Math.max(0, Number(tip?.height) || 0);
  const vW = Number(viewport?.width) > 0 ? Number(viewport.width) : 1200;
  const vH = Number(viewport?.height) > 0 ? Number(viewport.height) : 800;

  const maxLeft = Math.max(margin, vW - margin - tW);
  const maxTop = Math.max(margin, vH - margin - tH);

  const centeredX = () => clamp(aLeft + aW / 2 - tW / 2, margin, maxLeft);
  const centeredY = () => clamp(aTop + aH / 2 - tH / 2, margin, maxTop);

  const candidates = {
    top: () => ({ fits: aTop - gap - tH >= margin, left: centeredX(), top: aTop - gap - tH, side: "top" }),
    bottom: () => ({ fits: aBottom + gap + tH <= vH - margin, left: centeredX(), top: aBottom + gap, side: "bottom" }),
    left: () => ({ fits: aLeft - gap - tW >= margin, left: aLeft - gap - tW, top: centeredY(), side: "left" }),
    right: () => ({ fits: aRight + gap + tW <= vW - margin, left: aRight + gap, top: centeredY(), side: "right" }),
  };

  const orders = {
    top: ["top", "bottom", "left", "right"],
    bottom: ["bottom", "top", "left", "right"],
    left: ["left", "right", "top", "bottom"],
    right: ["right", "left", "top", "bottom"],
  };
  const order = orders[side] ?? orders.top;

  let chosen = null;
  for (const name of order) {
    const attempt = candidates[name]();
    if (attempt.fits) {
      chosen = attempt;
      break;
    }
  }
  if (!chosen) chosen = candidates[order[0]]();

  return {
    left: Math.round(clamp(chosen.left, margin, maxLeft)),
    top: Math.round(clamp(chosen.top, margin, maxTop)),
    side: chosen.side,
  };
}

const isDarkAnchor = (el) => {
  for (let n = el; n; n = n.parentNode) {
    const cls = String(n.className ?? "");
    if (cls.split(/\s+/).includes("plexus-dark")) return true;
  }
  return false;
};

const clearDescribedBy = (el, tipId) => {
  if (!el) return;
  try {
    const cur = el.getAttribute?.("aria-describedby");
    if (cur !== tipId) return;
    if (typeof el.removeAttribute === "function") el.removeAttribute("aria-describedby");
    else el.setAttribute?.("aria-describedby", "");
  } catch { /* detached */ }
};

export function createFastTip({
  doc,
  delay = TIP_DELAY_MS,
  warm = TIP_WARM_MS,
  setTimer,
  clearTimer,
  zIndex = TIP_Z_INDEX,
} = {}) {
  const view = doc?.defaultView ?? null;
  const tipId = `plexus-fast-tip-${++nextTipId}`;
  const attached = new Map();
  let tipEl = null;
  let describedEl = null;
  let docListening = false;
  let disposed = false;

  const ensureEl = () => {
    if (tipEl || !doc?.createElement) return tipEl;
    const node = doc.createElement("div");
    node.className = "plexus-portal plexus-fast-tip";
    node.setAttribute?.("role", "tooltip");
    node.setAttribute?.("id", tipId);
    node.id = tipId;
    node.hidden = true;
    node.setAttribute?.("hidden", "");
    tipEl = node;
    return tipEl;
  };

  const onDocKeyDown = (e) => {
    if (e?.key === "Escape") sm.escape();
  };
  const onDocScroll = () => {
    sm.scroll();
  };

  const listenGlobal = () => {
    if (docListening) return;
    docListening = true;
    try { doc?.addEventListener?.("keydown", onDocKeyDown, true); } catch { /* fake doc */ }
    try { doc?.addEventListener?.("scroll", onDocScroll, true); } catch { /* fake doc */ }
    try { view?.addEventListener?.("scroll", onDocScroll, true); } catch { /* fake win */ }
  };

  const unlistenGlobal = () => {
    if (!docListening) return;
    docListening = false;
    try { doc?.removeEventListener?.("keydown", onDocKeyDown, true); } catch { /* fake doc */ }
    try { doc?.removeEventListener?.("scroll", onDocScroll, true); } catch { /* fake doc */ }
    try { view?.removeEventListener?.("scroll", onDocScroll, true); } catch { /* fake win */ }
  };

  const renderSpec = (node, spec) => {
    for (const child of [...(node.children ?? [])]) {
      try { child.remove?.(); } catch { /* gone */ }
    }
    const head = doc.createElement("div");
    head.className = "plexus-fast-tip-head";
    const nameEl = doc.createElement("span");
    nameEl.className = "plexus-fast-tip-name";
    nameEl.textContent = String(spec.name ?? "");
    head.append(nameEl);
    if (spec.shortcut) {
      const kbd = doc.createElement("kbd");
      kbd.className = "plexus-fast-tip-kbd";
      kbd.textContent = String(spec.shortcut);
      head.append(kbd);
    }
    node.append(head);
    if (spec.hint) {
      const desc = doc.createElement("div");
      desc.className = "plexus-fast-tip-desc";
      desc.textContent = String(spec.hint);
      node.append(desc);
    }
  };

  const hideDom = () => {
    unlistenGlobal();
    clearDescribedBy(describedEl, tipId);
    describedEl = null;
    if (tipEl) {
      tipEl.hidden = true;
      tipEl.setAttribute?.("hidden", "");
    }
  };

  const showDom = (el) => {
    if (disposed || !el) return;
    const entry = attached.get(el);
    if (!entry) return;
    let spec = null;
    try { spec = typeof entry.spec === "function" ? entry.spec() : entry.spec; } catch { spec = null; }
    if (!spec || !spec.name) {
      hideDom();
      return;
    }
    const node = ensureEl();
    if (!node) return;
    if (describedEl && describedEl !== el) clearDescribedBy(describedEl, tipId);
    renderSpec(node, spec);
    if (isDarkAnchor(el)) node.classList?.add?.("plexus-dark");
    else node.classList?.remove?.("plexus-dark");
    if (doc.body && node.parentNode !== doc.body) {
      try { doc.body.append(node); } catch { /* detached */ }
    }
    node.hidden = false;
    node.removeAttribute?.("hidden");
    node.style.zIndex = String(zIndex);
    try {
      const anchor = el.getBoundingClientRect?.();
      const tipRect = node.getBoundingClientRect?.();
      if (anchor) {
        const pos = placeFastTip({
          anchor,
          tip: tipRect ?? { width: 160, height: 32 },
          viewport: { width: Number(view?.innerWidth) || 1200, height: Number(view?.innerHeight) || 800 },
          side: spec.side ?? "top",
        });
        node.style.left = `${pos.left}px`;
        node.style.top = `${pos.top}px`;
      }
    } catch { /* positioned when measurable */ }
    try { el.setAttribute?.("aria-describedby", tipId); } catch { /* detached */ }
    describedEl = el;
    listenGlobal();
  };

  const sm = createFastTipState({
    delay,
    warm,
    setTimer: setTimer ?? ((fn, ms) => (view?.setTimeout ?? setTimeout)(fn, ms)),
    clearTimer: clearTimer ?? ((id) => (view?.clearTimeout ?? clearTimeout)(id)),
    onShow: showDom,
    onHide: hideDom,
  });

  const detach = (el) => {
    const entry = attached.get(el);
    if (!entry) return;
    attached.delete(el);
    if (describedEl === el || sm.state().target === el || sm.state().pending === el) {
      sm.blur(el);
    }
    for (const [type, fn] of entry.listeners) {
      try { el.removeEventListener?.(type, fn); } catch { /* gone */ }
    }
  };

  const attach = (el, spec) => {
    if (disposed || !el) return () => {};
    if (attached.has(el)) detach(el);
    // Never leave a native title on an element with a fast tip so two tooltips cannot appear together.
    try {
      el.title = "";
      el.removeAttribute?.("title");
    } catch { /* read-only */ }
    let ignoreFocus = false;
    const onEnter = () => { ignoreFocus = false; sm.enter(el); };
    const onLeave = () => { sm.leave(el); };
    const onPointerDown = () => { ignoreFocus = true; sm.click(); };
    const onClick = () => { sm.click(); };
    const onFocus = () => {
      if (ignoreFocus) { ignoreFocus = false; return; }
      sm.focus(el);
    };
    const onBlur = () => { ignoreFocus = false; sm.blur(el); };
    const listeners = [
      ["pointerenter", onEnter],
      ["pointerleave", onLeave],
      ["pointerdown", onPointerDown],
      ["click", onClick],
      ["focus", onFocus],
      ["blur", onBlur],
    ];
    for (const [type, fn] of listeners) {
      try { el.addEventListener?.(type, fn); } catch { /* fake el */ }
    }
    attached.set(el, { spec, listeners });
    return () => detach(el);
  };

  return {
    id: tipId,
    get el() { return tipEl; },
    attach,
    detach,
    hide: () => sm.click(),
    current: () => sm.state(),
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const el of [...attached.keys()]) detach(el);
      sm.dispose();
      unlistenGlobal();
      try { tipEl?.remove?.(); } catch { /* gone */ }
      tipEl = null;
    },
  };
}

// One shared fast-tip instance per document (i.e. per open editor), reference-counted so toolbar, tools dock and
// Library edge tab share a single tooltip element and clean up completely on unmount / extension unload.
const sharedByDoc = new WeakMap();

export function acquireFastTip(doc) {
  if (!doc || typeof doc !== "object") {
    const tip = createFastTip({ doc });
    return { tip, release: () => tip.dispose() };
  }
  let slot = sharedByDoc.get(doc);
  if (!slot) {
    slot = { tip: createFastTip({ doc }), refs: 0 };
    sharedByDoc.set(doc, slot);
  }
  slot.refs += 1;
  let released = false;
  return {
    tip: slot.tip,
    release() {
      if (released) return;
      released = true;
      slot.refs -= 1;
      if (slot.refs <= 0) {
        if (sharedByDoc.get(doc) === slot) sharedByDoc.delete(doc);
        slot.tip.dispose();
      }
    },
  };
}
