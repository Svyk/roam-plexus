// Gestures pack: Alt-click cycles stacked elements, lasso select, pen key back to selection, wheel zooms.
// This pack changes selection and view only (env.select / env.setAppState); it writes no scene elements and makes no undo steps.
// Escape clears the selection and Enter opens point editing on one selected line, both only while the drawing is idle.
// setup(env) installs three capture listeners on the document (pointerdown, pointerup, keydown); each returns at once
// unless a drawing is open full-screen. The wheel listener exists only while "Wheel zooms" is on.
import { cycleTarget, elementsAtPoint, lassoPick, zoomAtPoint } from "../model/hit-tools.js";
import { viewportToScene } from "../model/scene.js";
import { startLassoOverlay } from "../view/lasso-overlay.js";

export const id = "gestures";
export const group = "Select and view";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const CLICK_SLOP_PX = 4;
const PICK_TOLERANCE_PX = 8;

let lassoMode = "overlap";
let wheelRemove = null;
let activeLasso = null;

const toolOf = (app) => {
  try { return (app.getAppState?.() ?? app.state)?.activeTool?.type; } catch { return undefined; }
};
const zoomOf = (state) => (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;

const onCanvas = (target) => {
  try { return !!target?.matches?.(CANVAS); } catch { return false; }
};

function textFocused(doc, target) {
  const hit = (el) => {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable
      || !!el.classList?.contains?.("excalidraw-wysiwyg");
  };
  return hit(target) || hit(doc?.activeElement);
}

function makeWheelHandler(env) {
  return (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (!onCanvas(e.target)) return;
    const ed = env.editor();
    if (!ed) return;
    const dy = (Number(e.deltaY) || 0) * (e.deltaMode === 1 ? 16 : 1);
    if (!dy) return;
    const st = ed.app.state ?? {};
    const next = zoomAtPoint(st, e.clientX, e.clientY, dy);
    if (!env.setAppState(ed, { zoom: { value: next.zoom }, scrollX: next.scrollX, scrollY: next.scrollY })) return;
    e.preventDefault();
    e.stopPropagation();
  };
}

function toggleWheel(env) {
  if (wheelRemove) {
    wheelRemove();
    wheelRemove = null;
    env.toast("Wheel zooms: off");
    return;
  }
  wheelRemove = env.listen(env.doc, "wheel", makeWheelHandler(env), { capture: true, passive: false });
  env.toast("Wheel zooms: on");
}

async function runLasso(env, repeat) {
  if (env.scripted()) { env.toast("Lasso needs the pointer"); return; }
  const ed = env.need();
  if (!ed) return;
  activeLasso?.cancel();
  for (;;) {
    const session = startLassoOverlay({ doc: env.doc, rect: ed.el.getBoundingClientRect(), zIndex: 100003 });
    activeLasso = session;
    const result = await session.promise;
    if (activeLasso === session) activeLasso = null;
    if (!result || !env.editor()) return;
    if (result.points.length >= 3) {
      const state = ed.app.state ?? {};
      const polygon = result.points.map((p) => { const s = viewportToScene({ x: p.x, y: p.y, appState: state }); return [s.x, s.y]; });
      const ids = lassoPick(env.live(ed.app), polygon, lassoMode);
      if (!ids.length) env.toast("Nothing in the lasso");
      else env.select(ed, result.shiftKey ? new Set([...env.selectedIds(ed.app), ...ids]) : ids);
    }
    if (!repeat) return;
  }
}

const overlayOpen = (doc) => {
  try { return !!doc?.querySelector?.(".plexus-form-prompt, .plexus-lasso-tool, .plexus-picker, .plexus-picker-input, .plexus-mm-input, .plexus-crop-popover, .plexus-frames-popover, .plexus-template-picker, .plexus-focus-veil, .plexus-portal[role=\"dialog\"]"); } catch { return false; }
};

export function commands(env) {
  return [
    {
      id: "lasso",
      label: "Lasso select",
      keywords: ["select", "freehand", "draw around"],
      run: () => runLasso(env, false),
    },
    {
      id: "lasso-repeat",
      label: "Lasso select (repeat)",
      keywords: ["select", "freehand", "keep"],
      run: () => runLasso(env, true),
    },
    {
      id: "lasso-mode",
      label: "Lasso mode…",
      keywords: ["select", "contain", "touching", "overlap"],
      run: async () => {
        const picked = await env.pick({
          title: "Lasso picks",
          items: [{ id: "contain", label: "Fully inside" }, { id: "overlap", label: "Touching" }],
        });
        if (!picked) return;
        lassoMode = picked.id === "contain" ? "contain" : "overlap";
        env.toast(lassoMode === "contain" ? "Lasso picks what is fully inside" : "Lasso picks what it touches");
      },
    },
    {
      id: "wheel-zoom",
      label: "Wheel zooms",
      keywords: ["mouse", "scroll", "pan", "zoom"],
      run: () => toggleWheel(env),
    },
    {
      id: "find",
      label: "Find on canvas",
      keywords: ["search", "text", "locate"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const manager = ed.app?.actionManager;
        const action = manager?.actions?.searchMenu;
        if (!action || typeof manager.executeAction !== "function") return env.toast("Not available here");
        try { manager.executeAction(action, "api"); } catch (error) { console.warn("[plexus] find failed", error); env.toast("Not available here"); }
      },
    },
  ];
}

export function setup(env) {
  const doc = env.doc;
  let down = null;
  let pending = null;
  let swallowP = false;
  const win = env.win ?? globalThis;

  // A lasso overlay outlives a closed drawing otherwise; the next pointer or key event drops it.
  const dropOrphanLasso = () => {
    if (activeLasso && !env.editor()) { activeLasso.cancel(); activeLasso = null; }
  };

  const onDown = (e) => {
    dropOrphanLasso();
    if (!onCanvas(e.target) || !e.altKey) { down = null; return; }
    const ed = env.editor();
    if (!ed) return;
    // The editor reselects the top element on this same click, so the stack is walked from what was selected before it.
    down = { x: e.clientX, y: e.clientY, selected: [...(env.selectedIds(ed.app) ?? [])] };
  };

  const onUp = (e) => {
    if (!down || !e.altKey || e.button !== 0 || !onCanvas(e.target)) { down = null; return; }
    const start = down;
    down = null;
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) >= CLICK_SLOP_PX) return;
    const ed = env.editor();
    if (!ed || toolOf(ed.app) !== "selection") return;
    const { clientX, clientY } = e;
    if (pending != null) win.clearTimeout(pending);
    pending = win.setTimeout(() => {
      pending = null;
      const cur = env.editor();
      if (!cur || cur.app !== ed.app) return;
      const state = ed.app.state ?? {};
      const p = viewportToScene({ x: clientX, y: clientY, appState: state });
      const elements = env.live(ed.app);
      const hits = elementsAtPoint(elements, [p.x, p.y], PICK_TOLERANCE_PX / zoomOf(state));
      const ids = cycleTarget(elements, hits, start.selected);
      if (ids) env.select(ed, ids);
    }, 0);
  };

  const onKey = (e) => {
    if (e.key !== "p" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return;
    const ed = env.editor();
    if (!ed) return;
    if (textFocused(doc, e.target)) return;
    if (e.repeat && swallowP) { e.preventDefault(); e.stopPropagation(); return; }
    if (!e.repeat) swallowP = false;
    if (toolOf(ed.app) !== "freedraw") return;
    try { ed.app.setActiveTool({ type: "selection" }); } catch (error) { console.warn("[plexus] pen toggle failed", error); return; }
    swallowP = true;
    e.preventDefault();
    e.stopPropagation();
  };

  // Escape and Enter act only when the drawing is idle: selection tool, nothing being edited, no menu, dialog or Plexus overlay.
  const idleEditor = (e) => {
    if (e.isComposing) return null;
    const ed = env.editor();
    if (!ed) return null;
    const t = e.target;
    const inside = t === doc.body || (t && typeof ed.el?.contains === "function" && ed.el.contains(t));
    if (!inside) return null;
    if (textFocused(doc, t)) return null;
    try { if (t?.closest?.("button, a, [role='button']")) return null; } catch { /* no closest on this target */ }
    const st = ed.app?.state ?? {};
    if (st.editingTextElement || st.editingLinearElement) return null;
    if (st.openDialog || st.openMenu || st.openPopup || st.contextMenu) return null;
    if (toolOf(ed.app) !== "selection") return null;
    if (overlayOpen(doc)) return null;
    return ed;
  };

  const onEscape = (e) => {
    if (e.key !== "Escape") return;
    const ed = idleEditor(e);
    if (!ed) return;
    if (!(env.selectedIds(ed.app) ?? []).length) return;
    env.setAppState(ed, { selectedElementIds: {}, selectedGroupIds: {} });
  };

  const onEnter = (e) => {
    if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const ed = idleEditor(e);
    if (!ed) return;
    const ids = env.selectedIds(ed.app) ?? [];
    if (ids.length !== 1) return;
    const el = env.live(ed.app).find((x) => x.id === ids[0]);
    if (!el || el.type !== "line" || el.locked) return;
    const manager = ed.app.actionManager;
    const action = manager?.actions?.toggleLinearEditor;
    if (!action || typeof manager.executeAction !== "function") return;
    try { manager.executeAction(action, "api"); } catch (error) { console.warn("[plexus] point editing failed", error); return; }
    e.preventDefault();
  };

  const onKeyAll = (e) => { dropOrphanLasso(); onKey(e); onEscape(e); onEnter(e); };

  const offs = [
    env.listen(doc, "pointerdown", onDown, { capture: true }),
    env.listen(doc, "pointerup", onUp, { capture: true }),
    env.listen(doc, "keydown", onKeyAll, { capture: true }),
  ];
  return () => {
    for (const off of offs) off();
    if (pending != null) { win.clearTimeout(pending); pending = null; }
    down = null;
    if (wheelRemove) { wheelRemove(); wheelRemove = null; }
    activeLasso?.cancel();
    activeLasso = null;
  };
}
