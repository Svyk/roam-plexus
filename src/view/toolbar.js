import { formatHotkey, hotkeyFor } from "../settings.js";
import { matchesSpec, parseCustomKeys, resolveKey } from "../model/keymap.js";
import { placeToolbar, splitSides } from "../model/toolbar-place.js";
import { MINIMAP_MOVE_EVENT } from "./minimap.js";
import { BTN_W, GROUP_GAP, ITEMS, labelMode, planOverflow } from "../model/toolbar-groups.js";
import { uiIconSvg } from "../model/ui-icons.js";
import { PENS_CHANGE_EVENT } from "../model/pen-tools.js";
import { acquireFastTip } from "./fast-tip.js";
import { TOOLS_DOCK_EVENT } from "./tools-dock.js";

export function baseZIndex(doc, outerEl) {
  const view = doc.defaultView;
  for (let el = outerEl; el && el !== doc.body; el = el.parentElement) {
    const z = Number.parseInt(view.getComputedStyle(el).zIndex, 10);
    if (Number.isFinite(z)) return z;
  }
  return 1000;
}

export const FRAME_PRESETS = Object.freeze([
  Object.freeze({ id: "a4", label: "A4" }),
  Object.freeze({ id: "letter", label: "Letter" }),
  Object.freeze({ id: "16:9", label: "16:9" }),
  Object.freeze({ id: "4:3", label: "4:3" }),
  Object.freeze({ id: "1:1", label: "1:1" }),
  Object.freeze({ id: "mobile", label: "Mobile" }),
]);
const DEFAULT_PRESET = "16:9";
const presetLabel = (id) => (FRAME_PRESETS.find((p) => p.id === id) ?? FRAME_PRESETS[2]).label;
const POPOVER_STOP = ["keydown", "keyup", "keypress", "pointerdown", "pointerup", "mousedown", "click", "wheel"];
export const EXCAL_POPOVER_CLASS = "plexus-excal-popover";
const ITEM_BY_KEY = new Map(ITEMS.map((item) => [item.key, item]));
const BROWSE_COMMAND = ITEM_BY_KEY.get("browse").command;
const PAGES_COMMAND = ITEM_BY_KEY.get("pages").command;
const TOOLS_COMMAND = ITEM_BY_KEY.get("tools").command;
const TOOLS_REFRESH_MS = 150;

// body:has() is checked on every Roam keystroke. A class set only while the editor is mounted is not.
export function syncExcalPopoverClass(outerEl, body) {
  const open = !!outerEl?.querySelector?.(".popover");
  body?.classList?.toggle?.(EXCAL_POPOVER_CLASS, open);
  return open;
}

// The bottom bar: one row of icon buttons in three groups (create, view, panels) that never wraps. Buttons that do not
// fit move into a "More" menu from the right. The three actions that need a selection (frame with margin, region from
// crop, edit embed) are not here; they are offered by the selection bar.
// Frame flyout callbacks: onAddFrame(presetId), onReformatFrame(presetId), canReformat(), onMakeSlide(),
// onLayout(kind, presetId) with kind "2x2" or "strip". Preset ids are FRAME_PRESETS ids.
// Panel buttons: runCommand(id) runs a registry command, hasCommand(id) says whether it exists (a button whose command is
// missing is left out), onCommands() opens the command list, toolsOpen() says whether the tools panel shows.
// settings() returns the Plexus settings; toolbarLabels is "under" (default), "icons" or "names".
export function createEditorToolbar({ onAddFrame, onReformatFrame, canReformat, onMakeSlide, onLayout, doc, onAreaRegion, onImageRegion, onEmbed, onEmbedPicker, onNote, onPresent, canPresent, onMindMap, onToggleRegions, regionsVisible, onToggleDock, dockOpen, dockInset, onBack, canBack, runCommand, hasCommand, onCommands, toolsOpen, settings, penSlots, activePen, onPenClick, onPenChange, onPenEdit, onPenRemove, MutationObserverImpl = globalThis.MutationObserver }) {
  const view = doc.defaultView;
  const mac = /mac|iphone|ipad/i.test(String(view?.navigator?.platform ?? ""));
  let bar = null;
  let outer = null;
  let built = [];
  let groupEls = [];
  let moreButton = null;
  let overflowed = [];
  let gated = [];
  let pressed = [];
  let refreshTimer = null;
  let laterTimer = null;
  let popover = null;
  let popoverButton = null;
  let popoverWatch = null;
  let sizeWatch = null;
  let lastPreset = DEFAULT_PRESET;
  let tipHandle = null;
  let penSig = "";
  const tipCleanups = [];
  const popoverTipCleanups = [];
  const drainCleanups = (list) => {
    for (const off of list.splice(0)) { try { off(); } catch { /* already gone */ } }
  };
  const stopPopoverWatch = () => {
    try { popoverWatch?.disconnect?.(); } catch { /* already gone */ }
    popoverWatch = null;
    doc.body?.classList?.remove?.(EXCAL_POPOVER_CLASS);
  };
  const inside = (root, t) => !!root && !!t && (root === t || !!root.contains?.(t));
  const refocusCanvas = () => {
    try { outer?.querySelector?.(".excalidraw-container")?.focus?.({ preventScroll: true }); } catch { /* gone */ }
  };
  const menuRows = () => Array.from(popover?.querySelectorAll?.("button") ?? popover?.children ?? []).filter((n) => n && n.type === "button" && !n.disabled);
  const onDocPointerDown = (e) => {
    if (inside(popover, e?.target) || inside(popoverButton, e?.target)) return;
    closePopover();
  };
  const onDocKeyDown = (e) => {
    if (e?.key === "Escape") {
      e.preventDefault?.();
      e.stopPropagation?.();
      closePopover({ refocus: true });
      return;
    }
    if (e?.key !== "ArrowDown" && e?.key !== "ArrowUp") return;
    const rows = menuRows();
    if (!rows.length) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    const at = rows.indexOf(doc.activeElement);
    const next = e.key === "ArrowDown" ? (at + 1) % rows.length : (at <= 0 ? rows.length - 1 : at - 1);
    rows[next]?.focus?.();
  };
  function closePopover({ refocus = false } = {}) {
    if (!popover) return;
    drainCleanups(popoverTipCleanups);
    const held = inside(popover, doc.activeElement);
    doc.removeEventListener?.("pointerdown", onDocPointerDown, true);
    doc.removeEventListener?.("keydown", onDocKeyDown, true);
    popover.remove?.();
    popover = null;
    popoverButton?.setAttribute?.("aria-expanded", "false");
    if (refocus || held) refocusCanvas();
  }

  const KEYMAP_FOR_ITEM = { snip: "snip", fill: "fill", pick: "pick", back: "back", browse: "browse" };
  const shortcutFor = (def) => {
    const overrides = parseCustomKeys(settings?.()?.customKeys);
    const kmId = def.hotkey ?? KEYMAP_FOR_ITEM[def.key] ?? null;
    if (kmId && Object.hasOwn(overrides, kmId)) return overrides[kmId] ? formatHotkey(overrides[kmId], { mac }) : "";
    if (def.command && Object.hasOwn(overrides, def.command)) return overrides[def.command] ? formatHotkey(overrides[def.command], { mac }) : "";
    if (def.keys) return def.keys;
    if (def.hotkey) return hotkeyFor(def.hotkey, { mac });
    return "";
  };

  const refresh = () => {
    refreshTimer = null;
    for (const it of built) {
      const nextShortcut = shortcutFor(it.def);
      if (nextShortcut !== it.shortcut) {
        it.shortcut = nextShortcut;
        it.title = nextShortcut ? `${it.label} (${nextShortcut})` : it.label;
        it.el.setAttribute?.("aria-label", it.title);
      }
    }
    for (const [b, visible] of pressed) {
      let on = false;
      try { on = !!visible?.(); } catch { on = false; }
      b.setAttribute?.("aria-pressed", String(on));
    }
    for (const [b, can] of gated) {
      let ok = false;
      try { ok = !!can?.(); } catch { ok = false; }
      b.disabled = !ok;
      b.setAttribute?.("aria-disabled", String(!ok));
    }
  };
  // Selection changes land after the pointer/key event, so read it on the next tick. Scoped to the editor only.
  const scheduleRefresh = () => {
    if (refreshTimer != null) return;
    refreshTimer = setTimeout(refresh, 0);
  };
  // A command that opens a panel finishes after its click, so read the pressed state once more shortly after.
  const refreshSoon = () => {
    refresh();
    if (laterTimer != null) clearTimeout(laterTimer);
    laterTimer = setTimeout(() => { laterTimer = null; refresh(); }, TOOLS_REFRESH_MS);
  };

  const fit = (available) => {
    if (!built.length) return;
    if (popover && popoverButton === moreButton) closePopover();
    for (const it of built) it.el.hidden = false;
    for (const g of groupEls) g.hidden = false;
    if (moreButton) moreButton.hidden = false;
    const sizes = built.map((it) => {
      let width = 0;
      try { width = it.el.getBoundingClientRect?.()?.width ?? 0; } catch { width = 0; }
      return { group: it.def.group, width };
    });
    let moreWidth = 0;
    if (moreButton) {
      try { moreWidth = moreButton.getBoundingClientRect?.()?.width ?? 0; } catch { moreWidth = 0; }
      moreButton.hidden = true;
    }
    const more = (Number.isFinite(moreWidth) && moreWidth > 0 ? moreWidth : BTN_W) + GROUP_GAP;
    const plan = planOverflow({ items: sizes, available, more });
    built.forEach((it, i) => { it.el.hidden = i >= plan.keep; });
    for (const g of groupEls) g.hidden = !built.some((it, i) => i < plan.keep && it.groupEl === g);
    if (moreButton) moreButton.hidden = !plan.overflow;
    overflowed = built.slice(plan.keep);
  };

  const place = () => {
    if (!bar || !outer) return;
    const rect = outer.getBoundingClientRect();
    let inset = 0;
    try { inset = Math.max(0, Number(dockInset?.()) || 0); } catch { inset = 0; }
    const boxes = (sels) => {
      const out = [];
      for (const sel of sels) {
        let nodes = [];
        try { nodes = Array.from(outer.querySelectorAll?.(sel) ?? []); } catch { nodes = []; }
        for (const n of nodes) {
          const r = n.getBoundingClientRect?.();
          if (r) out.push({ left: r.left, right: r.right ?? r.left + r.width, top: r.top, bottom: r.bottom ?? r.top + r.height });
        }
      }
      return out;
    };
    const corner = boxes([".zoom-actions", ".undo-redo-buttons", ".layer-ui__wrapper__footer-left", ".help-icon", ".layer-ui__wrapper__footer-right"]);
    try {
      const map = doc.querySelector?.(".plexus-portal.plexus-minimap");
      const r = map && !map.hidden ? map.getBoundingClientRect?.() : null;
      if (r) corner.push({ left: r.left, right: r.right ?? r.left + r.width, top: r.top, bottom: r.bottom ?? r.top + r.height });
    } catch { /* no minimap */ }
    const { leftBoxes, rightBoxes } = splitSides(corner, rect);
    const first = placeToolbar({ rect, inset, leftBoxes, rightBoxes, barHeight: 40 });
    bar.style.width = "max-content";
    bar.style.maxWidth = `${first.maxWidth}px`;
    bar.style.left = `${first.left}px`;
    fit(first.maxWidth - 2);
    const height = bar.getBoundingClientRect().height || 40;
    const final = placeToolbar({ rect, inset, leftBoxes, rightBoxes, barHeight: height });
    bar.style.top = `${final.top}px`;
  };

  const settle = (b) => {
    b.addEventListener("pointerdown", (e) => e.stopPropagation());
    b.addEventListener("mousedown", (e) => e.preventDefault());
  };

  const penDot = (slot, small = false) => {
    const dot = doc.createElement("span");
    dot.className = "plexus-tb-pen-dot";
    const sw = Number(slot?.strokeWidth);
    const base = small ? 10 : Math.round(Math.min(14, Math.max(8, 7 + (Number.isFinite(sw) ? sw : 2) * 0.7)));
    dot.style.width = `${base}px`;
    dot.style.height = `${base}px`;
    dot.style.background = slot?.color || "currentColor";
    const op = Number(slot?.opacity);
    dot.style.opacity = String(Number.isFinite(op) ? Math.max(0.25, Math.min(1, op / 100)) : 1);
    return dot;
  };

  const penButton = ({ slot, ariaLabel, text = "", tipSpec = null }) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "plexus-tb-btn plexus-tb-pen";
    const ico = doc.createElement("span");
    ico.className = "plexus-tb-pen-ico";
    ico.setAttribute?.("aria-hidden", "true");
    ico.append?.(penDot(slot));
    b.append?.(ico);
    if (text) {
      const name = doc.createElement("span");
      name.className = "plexus-tb-name";
      name.textContent = text;
      b.append?.(name);
    }
    b.setAttribute?.("aria-label", ariaLabel);
    b.setAttribute?.("data-pen", slot.id);
    if (tipSpec && tipHandle) tipCleanups.push(tipHandle.tip.attach(b, tipSpec));
    else b.title = ariaLabel;
    settle(b);
    return b;
  };

  const openPenMenu = (anchor, slot) => {
    const rows = [
      menuRow("Change pen…", () => onPenChange?.(slot.id)),
      menuRow("Edit pen…", () => onPenEdit?.(slot.id)),
      menuRow("Remove from toolbar", () => onPenRemove?.(slot.id)),
    ];
    showPopover(anchor, rows);
  };

  const iconButton = ({ icon, ariaLabel, extraClass = "", chevron = false, text = "", tipSpec = null }) => {
    const b = doc.createElement("button");
    b.type = "button";
    const chevClass = chevron ? " plexus-tb-has-chev" : "";
    b.className = `plexus-tb-btn${chevClass}${extraClass ? ` ${extraClass}` : ""}`;
    b.innerHTML = uiIconSvg(icon, { size: 16 }) + (chevron ? `<span class="plexus-tb-chev">${uiIconSvg("chevron-down", { size: 10 })}</span>` : "");
    if (text) {
      const name = doc.createElement("span");
      name.className = "plexus-tb-name";
      name.textContent = text;
      b.append?.(name);
    }
    b.setAttribute?.("aria-label", ariaLabel);
    if (tipSpec && tipHandle) tipCleanups.push(tipHandle.tip.attach(b, tipSpec));
    else b.title = ariaLabel;
    settle(b);
    return b;
  };

  const run = (handler, what) => {
    Promise.resolve()
      .then(handler)
      .catch((error) => console.warn(`[plexus] toolbar ${what} failed`, error));
  };

  const showPopover = (anchor, rows) => {
    const pop = doc.createElement("div");
    pop.className = "plexus-portal plexus-frames-popover";
    pop.setAttribute?.("role", "menu");
    pop.style.zIndex = String((Number.parseInt(bar?.style?.zIndex, 10) || 1000) + 1);
    for (const type of POPOVER_STOP) pop.addEventListener(type, (e) => e?.stopPropagation?.());
    pop.addEventListener("mousedown", (e) => e?.preventDefault?.());
    pop.append(...rows);
    doc.body.append(pop);
    popover = pop;
    popoverButton = anchor;
    anchor.setAttribute?.("aria-expanded", "true");
    try {
      const r = anchor.getBoundingClientRect();
      const h = pop.getBoundingClientRect().height || 0;
      const vw = view?.innerWidth ?? 0;
      pop.style.left = `${Math.max(8, vw ? Math.min(r.left, vw - 220) : r.left)}px`;
      pop.style.top = `${Math.max(8, r.top - h - 6)}px`;
    } catch { /* placed by CSS */ }
    doc.addEventListener?.("pointerdown", onDocPointerDown, true);
    doc.addEventListener?.("keydown", onDocKeyDown, true);
  };

  const menuRow = (label, runRow, { disabled = false, title, icon = null, pen = null, on = false, tipSpec = null } = {}) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "plexus-toolbar-button plexus-frames-row";
    b.setAttribute?.("role", "menuitem");
    if (pen) {
      const ic = doc.createElement("span");
      ic.className = "plexus-tb-ico";
      ic.append?.(penDot(pen, true));
      const name = doc.createElement("span");
      name.textContent = label;
      b.append?.(ic, name);
      b.setAttribute?.("aria-label", title ?? label);
    } else if (icon) {
      const ic = doc.createElement("span");
      ic.className = "plexus-tb-ico";
      ic.innerHTML = uiIconSvg(icon, { size: 16 });
      const name = doc.createElement("span");
      name.textContent = label;
      b.append?.(ic, name);
      b.setAttribute?.("aria-label", title ?? label);
    } else {
      b.textContent = label;
    }
    if (tipSpec && tipHandle) popoverTipCleanups.push(tipHandle.tip.attach(b, tipSpec));
    else if (title) b.title = title;
    if (on) b.setAttribute?.("aria-pressed", "true");
    b.disabled = disabled;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (b.disabled) return;
      closePopover({ refocus: true });
      Promise.resolve()
        .then(runRow)
        .catch((error) => console.warn("[plexus] toolbar menu action failed", error));
    });
    return b;
  };

  const heading = (text) => {
    const h = doc.createElement("div");
    h.className = "plexus-frames-heading";
    h.textContent = text;
    return h;
  };

  const openFrames = (anchor) => {
    const row = (label, runRow, opts) => menuRow(label, runRow, opts);
    const rows = [heading("Add frame")];
    for (const p of FRAME_PRESETS) rows.push(row(p.label, () => { lastPreset = p.id; return onAddFrame?.(p.id); }));
    if (onReformatFrame) {
      let can = false;
      try { can = !!canReformat?.(); } catch { can = false; }
      rows.push(heading("Reformat selected frame"));
      for (const p of FRAME_PRESETS) rows.push(row(p.label, () => { lastPreset = p.id; return onReformatFrame(p.id); }, { disabled: !can }));
    }
    if (onMakeSlide || onLayout) rows.push(heading("Slides"));
    if (onMakeSlide) rows.push(row("Slide", () => onMakeSlide()));
    if (onLayout) {
      const name = presetLabel(lastPreset);
      const preset = lastPreset;
      rows.push(row(`2x2 · ${name}`, () => onLayout("2x2", preset)));
      rows.push(row(`Strip · ${name}`, () => onLayout("strip", preset)));
    }
    showPopover(anchor, rows);
  };

  const openMore = () => {
    const rows = overflowed.map((it) => {
      let can = true;
      if (it.can) { try { can = !!it.can(); } catch { can = false; } }
      let on = false;
      if (it.pressed) { try { on = !!it.pressed(); } catch { on = false; } }
      const runRow = it.menu ? () => openFrames(moreButton) : it.run;
      const sc = shortcutFor(it.def);
      return menuRow(it.label, runRow, {
        disabled: !can,
        title: sc ? `${it.label} (${sc})` : it.label,
        icon: it.def.icon,
        pen: it.pen ?? null,
        on,
        tipSpec: () => ({ name: it.label, shortcut: shortcutFor(it.def), side: "right" }),
      });
    });
    showPopover(moreButton, rows);
  };

  const entries = () => {
    const out = [];
    const add = (key, extra) => out.push({ def: ITEM_BY_KEY.get(key), ...extra });
    const exists = (id) => {
      if (typeof runCommand !== "function") return false;
      try { return typeof hasCommand === "function" ? !!hasCommand(id) : true; } catch { return false; }
    };
    add("region", { run: onAreaRegion });
    add("image", { run: onImageRegion });
    if (onAddFrame) add("frames", { menu: true });
    add("embed", onEmbedPicker ? { run: onEmbedPicker } : { run: onEmbed, label: "Embed block", short: "Embed" });
    if (exists(PAGES_COMMAND)) add("pages", { run: () => runCommand(PAGES_COMMAND) });
    if (onNote) add("note", { run: onNote });
    if (onMindMap) add("mindmap", { run: onMindMap });
    for (const key of ["snip", "fill", "pick"]) {
      const id = ITEM_BY_KEY.get(key).command;
      if (exists(id)) add(key, { run: () => runCommand(id) });
    }
    if (typeof penSlots === "function") {
      let slots = [];
      try { slots = penSlots() ?? []; } catch { slots = []; }
      for (const slot of slots) {
        out.push({
          def: { key: slot.key, group: "pens", name: slot.label, short: slot.short, hint: slot.hint ?? "" },
          pen: slot,
          run: async () => { await onPenClick?.(slot.id); refresh(); },
          pressed: () => { try { return activePen?.() === slot.id; } catch { return false; } },
        });
      }
    }
    add("present", { run: onPresent, can: canPresent ?? (() => false) });
    if (onToggleRegions) add("regions", { run: async () => { await onToggleRegions(); refresh(); }, pressed: regionsVisible });
    if (onToggleDock) add("outline", { run: async () => { await onToggleDock(); refresh(); }, pressed: dockOpen });
    if (onBack) add("back", { run: async () => { await onBack(); refresh(); }, can: canBack ?? (() => false) });
    if (exists(BROWSE_COMMAND)) add("browse", { run: () => runCommand(BROWSE_COMMAND) });
    if (exists(TOOLS_COMMAND)) {
      add("tools", {
        run: async () => { await runCommand(TOOLS_COMMAND); refreshSoon(); },
        pressed: typeof toolsOpen === "function" ? toolsOpen : () => {
          const island = doc.querySelector?.(".plexus-portal.plexus-dock-island");
          return !!island && !island.hidden && island.style?.display !== "none";
        },
      });
    }
    if (typeof onCommands === "function") add("commands", { run: onCommands });
    return out;
  };

  const onPensChange = () => {
    if (!bar || !outer) return;
    if (typeof penSlots === "function") {
      let nextSig = "";
      try {
        nextSig = JSON.stringify((penSlots() ?? []).map((s) => [s.id, s.label, s.short, s.color, s.strokeWidth, s.opacity, s.hint]));
      } catch { nextSig = ""; }
      if (nextSig !== penSig) {
        const curOuter = outer;
        show(curOuter);
        return;
      }
    }
    refresh();
  };

  const hide = () => {
    closePopover();
    drainCleanups(tipCleanups);
    tipHandle?.release();
    tipHandle = null;
    stopPopoverWatch();
    popoverButton = null;
    view?.removeEventListener("resize", place);
    doc.removeEventListener?.(MINIMAP_MOVE_EVENT, place);
    try { sizeWatch?.disconnect?.(); } catch { /* already gone */ }
    sizeWatch = null;
    if (refreshTimer != null) { clearTimeout(refreshTimer); refreshTimer = null; }
    if (laterTimer != null) { clearTimeout(laterTimer); laterTimer = null; }
    outer?.removeEventListener?.("pointerup", scheduleRefresh, true);
    outer?.removeEventListener?.("keyup", scheduleRefresh, true);
    doc.removeEventListener?.(TOOLS_DOCK_EVENT, refresh);
    doc.removeEventListener?.(PENS_CHANGE_EVENT, onPensChange);
    // A second mount can leave the previous bar attached if this closure no longer points at it.
    for (const el of doc.body?.querySelectorAll?.(".plexus-portal.plexus-toolbar") || []) el.remove?.();
    bar?.remove();
    bar = null;
    outer = null;
    built = [];
    groupEls = [];
    moreButton = null;
    overflowed = [];
    gated = [];
    pressed = [];
  };

  function show(outerEl) {
      hide();
      outer = outerEl;
      tipHandle = acquireFastTip(doc);
      if (typeof MutationObserverImpl === "function") {
        try {
          popoverWatch = new MutationObserverImpl(() => syncExcalPopoverClass(outer, doc.body));
          popoverWatch.observe(outerEl, { childList: true, subtree: true });
        } catch { popoverWatch = null; }
      }
      syncExcalPopoverClass(outerEl, doc.body);
      const mode = labelMode(settings?.()?.toolbarLabels);
      const under = mode === "under";
      const names = mode === "names";
      const modeClass = under ? " plexus-toolbar-under" : names ? " plexus-toolbar-names" : "";
      bar = doc.createElement("div");
      bar.className = `plexus-portal plexus-toolbar${modeClass}`;
      bar.setAttribute?.("role", "toolbar");
      bar.setAttribute?.("aria-label", "Plexus");
      bar.style.zIndex = String(baseZIndex(doc, outerEl) + 1);
      gated = [];
      pressed = [];
      built = [];
      groupEls = [];
      const groupOf = new Map();
      const list = entries();
      penSig = JSON.stringify(list.filter((e) => e.pen).map((e) => [e.pen.id, e.pen.label, e.pen.short, e.pen.color, e.pen.strokeWidth, e.pen.opacity, e.pen.hint]));
      for (const entry of list) {
        const { def } = entry;
        const label = entry.label ?? def.name;
        const shortcut = shortcutFor(def);
        const ariaLabel = shortcut ? `${label} (${shortcut})` : label;
        const el = entry.pen
          ? penButton({
            slot: entry.pen,
            ariaLabel,
            text: (under || names) ? (entry.short ?? def.short) : "",
            tipSpec: { name: label, shortcut: "", hint: def.hint ?? "", side: "top" },
          })
          : iconButton({
            icon: def.icon,
            ariaLabel,
            chevron: !!def.menu,
            text: (under || names) ? (entry.short ?? def.short) : "",
            tipSpec: () => ({ name: label, shortcut: shortcutFor(def), hint: def.hint ?? "", side: "top" }),
          });
        el.setAttribute?.("data-key", def.key);
        if (entry.pen) {
          el.addEventListener("click", (e) => {
            e.stopPropagation();
            run(entry.run, def.key);
          });
          el.addEventListener("contextmenu", (e) => {
            e.preventDefault?.();
            e.stopPropagation?.();
            if (popover) closePopover();
            openPenMenu(el, entry.pen);
          });
        } else if (def.menu) {
          el.setAttribute?.("aria-haspopup", "menu");
          el.setAttribute?.("aria-expanded", "false");
          el.addEventListener("click", (e) => {
            e.stopPropagation();
            if (popover) closePopover();
            else openFrames(el);
          });
        } else {
          el.addEventListener("click", (e) => {
            e.stopPropagation();
            run(entry.run, def.key);
          });
        }
        if (entry.can) gated.push([el, entry.can]);
        if (entry.pressed) pressed.push([el, entry.pressed]);
        let groupEl = groupOf.get(def.group);
        if (!groupEl) {
          groupEl = doc.createElement("div");
          groupEl.className = "plexus-tb-group";
          groupEl.setAttribute?.("role", "group");
          groupOf.set(def.group, groupEl);
          groupEls.push(groupEl);
        }
        groupEl.append(el);
        built.push({ ...entry, el, groupEl, label, shortcut, title: ariaLabel });
      }
      moreButton = iconButton({
        icon: "ellipsis",
        ariaLabel: "More",
        extraClass: "plexus-tb-more",
        text: under ? "More" : "",
        tipSpec: { name: "More", side: "top" },
      });
      moreButton.setAttribute?.("aria-haspopup", "menu");
      moreButton.setAttribute?.("aria-expanded", "false");
      moreButton.hidden = true;
      moreButton.addEventListener("click", (e) => {
        e.stopPropagation();
        if (popover) closePopover();
        else openMore();
      });
      bar.append(...groupEls, moreButton);
      doc.body.append(bar);
      refresh();
      outerEl.addEventListener?.("pointerup", scheduleRefresh, true);
      outerEl.addEventListener?.("keyup", scheduleRefresh, true);
      doc.addEventListener?.(TOOLS_DOCK_EVENT, refresh);
      doc.addEventListener?.(PENS_CHANGE_EVENT, onPensChange);
      place();
      view?.addEventListener("resize", place);
      doc.addEventListener?.(MINIMAP_MOVE_EVENT, place);
      const RO = view?.ResizeObserver;
      if (typeof RO === "function") {
        try {
          sizeWatch = new RO(() => place());
          sizeWatch.observe(outerEl);
        } catch { sizeWatch = null; }
      }
    }

  return {
    show,
    refresh: scheduleRefresh,
    place,
    hide,
    dispose: hide,
  };
}

const hasSelection = (app) => {
  const sel = app?.state?.selectedElementIds;
  return !!sel && Object.keys(sel).some((id) => sel[id]);
};

// Alt+Left goes back one view. The mind map uses Alt+arrows on a selected node and Excalidraw uses them for flowchart
// navigation on a selected element, so this acts only with nothing selected and something to go back to.
export function installBackKey({ containerEl, app, canBack, onBack, getOverrides } = {}) {
  if (!containerEl?.addEventListener) return () => {};
  const onKeyDown = (e) => {
    try {
      const spec = resolveKey("back", typeof getOverrides === "function" ? getOverrides() : null);
      if (!spec || !matchesSpec(e, spec)) return;
      if (e.isComposing || e.keyCode === 229 || e.target !== containerEl) return;
      const st = app?.state || {};
      if (st.editingTextElement || st.openDialog || st.openMenu || st.contextMenu) return;
      if (hasSelection(app)) return;
      if (!canBack?.()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      Promise.resolve(onBack()).catch((error) => console.warn("[plexus] back failed", error));
    } catch (error) {
      console.warn("[plexus] back key failed", error);
    }
  };
  containerEl.addEventListener("keydown", onKeyDown, true);
  return function dispose() {
    containerEl.removeEventListener?.("keydown", onKeyDown, true);
  };
}
