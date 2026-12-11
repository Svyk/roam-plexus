// Canvas habits pack (Unit C, 0.45):
// - FORK-19: sticky notes with auto-fit font (12-36 px), flat look, 6 colours ("Sticky colour…"),
//   creation-date footer ("Sticky note date: on/off"), and conversion ("Make sticky note").
// - FORK-16: duplicate (Ctrl/Cmd+D or Alt-drag) continues list markers in reading order, never on paste.
// - FORK-41: double-click within 10 px of a selected arrow's start or end toggles its arrowhead without opening the label editor.
// - FORK-44: Alt+Arrow / Alt+Shift+Arrow selects/extends to the next flowchart shape (connected first, then 45 deg cone),
//   leaving Excalidraw 0.18's native handler untouched when no target qualifies.
// - FORK-20: stamps customData.plexusCreated (ms) on newly created elements without dirtying a drawing on open.
import { bump, expandSelection, replaceById, selectionUnits } from "../model/elements.js";
import { scrollToReveal } from "../model/behaviour-tools.js";
import { elementBounds, viewportToScene } from "../model/scene.js";
import {
  ARROW_END_HIT_PX, STICKY_COLORS, extendSelectionIds, fitStickyFontSize, getStickyPrefs, hitArrowEnd,
  isStickyBox, isStickyFooter, nextFlowTarget, planCreationStamps, planDuplicateNumbering, planMakeSticky,
  planStickyAutoFit, planStickyColour, planStickyDateToggle, selectedStickyBoxes, setStickyPrefs,
  stickyColorChoices, toggleArrowEndHead,
} from "../model/habits-tools.js";

export const id = "habits";
export const group = "Canvas";

export const STICKY_DEBOUNCE_MS = 80;
export const SETTLE_DEBOUNCE_MS = 40;
export const PASTE_GUARD_MS = 800;

const CANVAS = "canvas.excalidraw__canvas.interactive";
const EDITOR_TEXTAREA = "textarea.excalidraw-wysiwyg";
const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

const zoomOf = (state) => (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;
const onCanvas = (target) => { try { return !!target?.matches?.(CANVAS); } catch { return false; } };
const toolOf = (app) => { try { return (app.getAppState?.() ?? app.state)?.activeTool?.type; } catch { return undefined; } };
const isCard = (el) => el?.type === "rectangle" && typeof el.customData?.plexus?.embed === "string";

function editable(doc, target) {
  const hit = (el) => {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable || !!el.classList?.contains?.("excalidraw-wysiwyg");
  };
  return hit(target) || hit(doc?.activeElement);
}

function primaryOfUnit(unit) {
  if (!unit?.elements?.length) return null;
  return unit.elements.find((el) => !el.containerId && !isStickyFooter(el) && el.type !== "arrow" && el.type !== "line" && el.type !== "freedraw")
    ?? unit.elements.find((el) => !el.containerId)
    ?? unit.elements[0];
}

export function commands(env) {
  return [
    {
      id: "sticky-colour",
      label: "Sticky colour…",
      keywords: ["sticky", "note", "color", "colour", "fill", "cycle", "palette", "yellow", "pink", "blue", "green", "lavender", "peach"],
      when: "any",
      hint: "Cycles or picks the sticky note colour",
      run: async () => {
        const ed = env.editor?.();
        const boxes = ed ? selectedStickyBoxes(env.all(ed.app), env.selectedIds(ed.app)) : [];
        const currentFill = boxes[0]?.backgroundColor ?? getStickyPrefs().fill;
        const items = stickyColorChoices(currentFill);
        const picked = await env.pick({ title: "Sticky colour", items });
        if (!picked) return;
        const match = STICKY_COLORS.find((c) => c.id === picked.id) ?? null;
        const fill = picked.fill ?? match?.fill;
        if (!fill) return;
        setStickyPrefs({ fill });
        if (ed && boxes.length) {
          const plan = planStickyColour(env.all(ed.app), env.selectedIds(ed.app), fill);
          if (plan) {
            env.apply(ed, "Sticky colour", (current) => replaceById(current, plan.changed), { select: plan.select });
            return;
          }
        }
        env.toast(`Sticky colour: ${match?.name ?? picked.label}`);
      },
    },
    {
      id: "sticky-date-toggle",
      label: "Sticky note date: on/off",
      keywords: ["sticky", "note", "date", "footer", "created", "timestamp", "toggle"],
      when: "any",
      hint: "Shows or hides the creation date on sticky notes",
      run: () => {
        const next = !getStickyPrefs().showDate;
        setStickyPrefs({ showDate: next });
        const ed = env.editor?.();
        if (ed) {
          const plan = planStickyDateToggle(env.all(ed.app), env.selectedIds(ed.app), next, {
            newId: env.newId,
            measure: env.measure,
          });
          if (plan) {
            env.apply(
              ed,
              next ? "Show sticky note date" : "Hide sticky note date",
              (current) => replaceById(current, plan.changed, plan.added),
              { select: plan.select },
            );
          }
        }
        env.toast(`Sticky note date: ${next ? "on" : "off"}`);
      },
    },
    {
      id: "make-sticky",
      label: "Make sticky note",
      keywords: ["sticky", "note", "convert", "post-it", "card", "auto-fit"],
      when: { min: 1, types: ["rectangle"] },
      hint: "Turns a rectangle with text into a sticky note",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const prefs = getStickyPrefs();
        const plan = planMakeSticky(env.all(ed.app), env.selectedIds(ed.app), {
          newId: env.newId,
          measure: env.measure,
          fill: prefs.fill,
          showDate: prefs.showDate,
        });
        if (!plan) return env.toast("Select a rectangle with text first");
        env.apply(ed, "Make sticky note", (current) => replaceById(current, plan.changed, plan.added), { select: plan.select });
      },
    },
  ];
}

export function setup(env) {
  const doc = env.doc;
  const win = env.win ?? globalThis;
  const clock = () => (typeof env.now === "function" ? env.now() : Date.now());
  const setTimer = (fn, ms) => (typeof win.setTimeout === "function" ? win.setTimeout(fn, ms) : setTimeout(fn, ms));
  const clearTimer = (handle) => (typeof win.clearTimeout === "function" ? win.clearTimeout(handle) : clearTimeout(handle));

  let ed = null;
  let offChange = null;
  let knownIds = new Set();
  let prevElements = [];
  let prevCreatedStamps = new Set();
  let hasSticky = false;
  let lastHead = "arrow";
  let seenStateHead = null;
  let lastPasteAt = -Infinity;
  let stickyTimer = null;
  let settleTimer = null;
  let deferredSettle = false;
  let applying = false;
  let shiftAnchorId = null;

  const cancelSticky = () => { if (stickyTimer != null) { clearTimer(stickyTimer); stickyTimer = null; } };
  const cancelSettle = () => { if (settleTimer != null) { clearTimer(settleTimer); settleTimer = null; } };

  const sceneAt = (editor, clientX, clientY) => {
    const rect = editor.el?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    return viewportToScene({
      x: clientX,
      y: clientY,
      appState: { ...(editor.app?.state ?? {}), offsetLeft: rect.left, offsetTop: rect.top },
    });
  };

  const syncBaseline = (app) => {
    const all = env.all(app);
    const live = all.filter((el) => el && !el.isDeleted);
    for (const el of all) if (el?.id) knownIds.add(el.id);
    prevElements = live;
    prevCreatedStamps = new Set(
      live.map((el) => el.customData?.plexusCreated).filter((v) => Number.isFinite(v) && v > 0),
    );
    hasSticky = live.some(isStickyBox);
  };

  const trackStateArrowhead = (app) => {
    const h = app?.state?.currentItemEndArrowhead;
    if (typeof h === "string" && h && h !== "none" && h !== seenStateHead) {
      seenStateHead = h;
      lastHead = h;
    }
  };

  const syncLiveTextareaFont = (editor, all) => {
    const editingId = editor.app?.state?.editingTextElement?.id;
    if (!editingId) return;
    const textEl = all.find((el) => el && !el.isDeleted && el.id === editingId);
    if (!textEl?.containerId) return;
    const rect = all.find((el) => isStickyBox(el) && el.id === textEl.containerId);
    if (!rect || rect.locked) return;
    let box = null;
    try { box = editor.el?.querySelector?.(EDITOR_TEXTAREA) ?? doc?.querySelector?.(EDITOR_TEXTAREA) ?? null; } catch { box = null; }
    if (!box || typeof box.value !== "string") return;
    const hasFooter = all.some((el) => isStickyFooter(el) && el.customData.plexusStickyFooter === rect.id);
    const fit = fitStickyFontSize(box.value, rect.width, rect.height, {
      measure: env.measure,
      hasFooter,
      lineHeight: textEl.lineHeight,
    });
    const zoom = zoomOf(editor.app?.state);
    if (box.style) box.style.fontSize = `${fit.fontSize * zoom}px`;
  };

  const runStickyFit = () => {
    stickyTimer = null;
    const cur = ed;
    if (!cur?.app) return;
    const active = env.editor?.();
    if (active && active.app !== cur.app) return;
    const all = env.all(cur.app);
    syncLiveTextareaFont(cur, all);
    const patches = planStickyAutoFit(all, { measure: env.measure });
    if (!patches.size) return;
    applying = true;
    try {
      env.apply(cur, "Fit sticky text", (current) => replaceById(current, planStickyAutoFit(current, { measure: env.measure })), { undo: false });
    } finally {
      applying = false;
    }
    syncBaseline(cur.app);
  };

  const scheduleStickyFit = () => {
    cancelSticky();
    stickyTimer = setTimer(runStickyFit, STICKY_DEBOUNCE_MS);
  };

  const runSettle = () => {
    settleTimer = null;
    const cur = ed;
    if (!cur?.app) return;
    const active = env.editor?.();
    if (active && active.app !== cur.app) return;
    const st = cur.app.state ?? {};
    if (st.newElement || st.selectionElement || st.resizingElement || st.selectedElementsAreBeingDragged || st.isResizing || st.isRotating) {
      deferredSettle = true;
      return;
    }
    deferredSettle = false;
    const all = env.all(cur.app);
    const live = all.filter((el) => el && !el.isDeleted);
    hasSticky = live.some(isStickyBox);

    let hasNew = false;
    for (const el of live) {
      if (!knownIds.has(el.id)) { hasNew = true; break; }
    }
    if (!hasNew) {
      prevElements = live;
      return;
    }

    const now = clock();
    const dupEnabled = env.settings?.()?.duplicateNumbering !== false;
    const dupPatches = dupEnabled && (now - lastPasteAt > PASTE_GUARD_MS)
      ? planDuplicateNumbering(prevElements, live, { measure: env.measure })
      : new Map();
    const stampPlan = planCreationStamps(live, knownIds, now, { prevCreatedStamps });
    for (const seen of stampPlan.seenIds) knownIds.add(seen);

    const merged = new Map(stampPlan.changed);
    for (const [elId, dupEl] of dupPatches) {
      const stamped = merged.get(elId);
      if (stamped?.customData?.plexusCreated) {
        merged.set(elId, {
          ...dupEl,
          customData: { ...(dupEl.customData ?? {}), plexusCreated: stamped.customData.plexusCreated },
        });
      } else {
        merged.set(elId, dupEl);
      }
    }

    if (merged.size) {
      applying = true;
      try {
        env.apply(cur, "Canvas habits", (current) => replaceById(current, merged), { undo: false });
      } finally {
        applying = false;
      }
    }
    syncBaseline(cur.app);
  };

  const scheduleSettle = () => {
    cancelSettle();
    settleTimer = setTimer(runSettle, SETTLE_DEBOUNCE_MS);
  };

  const onSceneChange = () => {
    if (applying || !ed?.app) return;
    trackStateArrowhead(ed.app);
    if (hasSticky) scheduleStickyFit();
    scheduleSettle();
  };

  const detach = () => {
    cancelSticky();
    cancelSettle();
    deferredSettle = false;
    try { offChange?.(); } catch { /* editor already gone */ }
    offChange = null;
    ed = null;
    knownIds = new Set();
    prevElements = [];
    prevCreatedStamps = new Set();
    hasSticky = false;
    shiftAnchorId = null;
  };

  const onOpen = (editor) => {
    detach();
    if (!editor?.app) return;
    ed = editor;
    // Snapshot existing ids without touching or bumping any element: opening a drawing never marks it dirty.
    syncBaseline(editor.app);
    trackStateArrowhead(editor.app);
    try { offChange = editor.app.onChangeEmitter?.on?.(onSceneChange) ?? null; } catch { offChange = null; }
  };

  const onClose = () => { detach(); };

  const onPaste = () => { lastPasteAt = clock(); };

  const onInput = (e) => {
    if (!hasSticky || !ed?.app) return;
    if (!e?.target?.classList?.contains?.("excalidraw-wysiwyg")) return;
    scheduleStickyFit();
  };

  const onPointerUp = () => {
    if (deferredSettle && ed?.app) scheduleSettle();
  };

  // FORK-41: double-click within 10 px of a selected arrow's start or end toggles its arrowhead.
  const onDblClick = (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
    if (!onCanvas(e.target)) return;
    const editor = env.editor?.();
    if (!editor?.app || toolOf(editor.app) !== "selection") return;
    const st = editor.app.state ?? {};
    if (st.viewModeEnabled || st.editingTextElement || st.editingLinearElement) return;
    if (st.openDialog || st.openMenu || st.openPopup || st.contextMenu) return;
    const sel = env.selectedIds(editor.app) ?? [];
    if (!sel.length) return;
    const p = sceneAt(editor, e.clientX, e.clientY);
    const tol = ARROW_END_HIT_PX / zoomOf(st);
    const hit = hitArrowEnd(env.live(editor.app), sel, [p.x, p.y], tol);
    if (!hit) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    e.stopImmediatePropagation?.();
    trackStateArrowhead(editor.app);
    const toggled = toggleArrowEndHead(hit.arrow, hit.end, lastHead);
    if (!toggled) return;
    lastHead = toggled.remembered;
    env.apply(editor, "Toggle arrowhead", (current) => replaceById(current, new Map([[hit.arrow.id, bump(hit.arrow, toggled.patch)]])));
  };

  // FORK-44: Alt+Arrow / Alt+Shift+Arrow moves/extends selection to the visually next flowchart shape.
  // Leaves the event completely untouched when no target qualifies (or on Ctrl/Cmd+Arrow), so Excalidraw 0.18's
  // native flowchart keys keep working.
  const onKeyDown = (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
    const dir = ARROWS[e.key];
    if (!dir) return;
    const editor = env.editor?.();
    if (!editor?.app) return;
    const t = e.target;
    const inside = t === doc?.body || t === doc?.documentElement || (t && typeof editor.el?.contains === "function" && editor.el.contains(t));
    if (!inside || editable(doc, t)) return;
    const st = editor.app.state ?? {};
    if (st.editingTextElement || st.editingLinearElement || st.openDialog || st.openMenu || st.openPopup || st.contextMenu) return;
    const sel = env.selectedIds(editor.app) ?? [];
    if (!sel.length) return;
    const elements = env.live(editor.app);
    const units = selectionUnits(elements, sel);
    let from = null;
    if (units.length === 1) {
      from = primaryOfUnit(units[0]);
    } else if (e.shiftKey && shiftAnchorId && sel.includes(shiftAnchorId)) {
      from = elements.find((el) => el.id === shiftAnchorId) ?? null;
    }
    if (!from) return;
    if (!e.shiftKey && isCard(from) && env.settings?.()?.cardAltArrows !== false) return;
    const next = nextFlowTarget(elements, from.id, dir, { excludeIds: e.shiftKey ? new Set(sel) : null });
    if (!next) return;
    e.preventDefault?.();
    e.stopPropagation?.();
    e.stopImmediatePropagation?.();
    if (e.shiftKey) {
      shiftAnchorId = next.id;
      env.select(editor, extendSelectionIds(elements, sel, next));
    } else {
      shiftAnchorId = null;
      env.select(editor, [...expandSelection(elements, [next.id])]);
    }
    const patch = scrollToReveal(st, elementBounds(next));
    if (patch) env.setAppState(editor, patch);
  };

  const offs = [
    env.listen(doc, "paste", onPaste, { capture: true }),
    env.listen(doc, "input", onInput, { capture: true }),
    env.listen(doc, "pointerup", onPointerUp, { capture: true }),
    env.listen(doc, "dblclick", onDblClick, { capture: true }),
    env.listen(doc, "keydown", onKeyDown, { capture: true }),
    env.onEditorOpen?.(onOpen),
    env.onEditorClose?.(onClose),
  ].filter((off) => typeof off === "function");

  return () => {
    for (const off of offs) off();
    detach();
    lastHead = "arrow";
    seenStateHead = null;
    lastPasteAt = -Infinity;
  };
}
