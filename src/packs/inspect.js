// Inspect pack: an Inspect tab in the side panel that follows the selection (x, y, width, height, angle, stroke width,
// opacity, corners, font size), edited in place with one undo step per change, plus the hidden tags and the links of
// the selection. The tab is src/view/inspector-panel.js; the maths is src/model/inspect-tools.js. The graph is never
// written. Cost while closed: none. Cost while open: one scene-change check per animation frame.
import { bump } from "../model/elements.js";
import { applyEdit, fieldOf, planEdit } from "../model/inspect-tools.js";
import { createInspectorTab } from "../view/inspector-panel.js";
import { openRoamLink } from "../view/open-link.js";
import { closeAllSidePanels, openSidePanel, registerPanelTab, sidePanelHandle } from "../view/side-panel.js";
import { selectByTag, tagShapes } from "./tags.js";

export const id = "inspect";
export const group = "Select and view";

const controllers = new WeakMap();

function controller(env) {
  const known = controllers.get(env);
  if (known) return known;

  const edOf = () => env.editor();
  const idsOf = (ed) => env.selectedIds(ed.app) ?? [];
  const measure = (text, size) => env.measure(text, size);

  let scrubSnapshot = null;

  // Puts the elements a preview changed back one version past every preview (they all sit one past the original), so
  // the host sees the revert and the next write is a change from the original.
  const restore = (ed, snap, plan) => {
    const changed = plan?.changed ?? new Map();
    env.apply(ed, "Inspect", () => snap.elements.map((el) => (changed.has(el.id) ? { ...bump(el), version: (el.version || 0) + 2 } : el)), { undo: false });
  };

  const commit = (key, text) => {
    const ed = edOf();
    if (!ed) return false;
    const ids = idsOf(ed);
    const probe = planEdit(env.all(ed.app), ids, key, text, { measure });
    if (probe.error) { env.toast(probe.error); return false; }
    if (probe.noop) return true;
    return env.apply(ed, `Set ${fieldOf(key)?.label.toLowerCase() ?? "value"}`, (current) => {
      const plan = planEdit(current, ids, key, text, { measure });
      return plan.error || plan.noop ? current : applyEdit(current, plan);
    });
  };

  const tab = createInspectorTab({
    doc: env.doc,
    editor: edOf,
    elements: (ed) => env.all(ed.app),
    selected: (ed) => idsOf(ed),
    onScene: (ed, cb) => {
      const off = ed?.app?.onChangeEmitter?.on?.(cb);
      return typeof off === "function" ? off : null;
    },
    edit: (key, text) => commit(key, text),
    // A drag on a label previews on the canvas without history, then puts the original back and writes once.
    scrubBegin: () => {
      const ed = edOf();
      scrubSnapshot = ed ? { elements: env.all(ed.app), ids: idsOf(ed) } : null;
      return scrubSnapshot;
    },
    scrubPreview: (key, text) => {
      const ed = edOf();
      const snap = scrubSnapshot;
      if (!ed || !snap) return;
      const plan = planEdit(snap.elements, snap.ids, key, text, { measure });
      if (plan.error || plan.noop) return;
      env.apply(ed, "Inspect", () => applyEdit(snap.elements, plan), { undo: false });
    },
    scrubEnd: (snap, key, text) => {
      scrubSnapshot = null;
      const ed = edOf();
      if (!ed || !snap) return;
      restore(ed, snap, planEdit(snap.elements, snap.ids, key, text, { measure }));
      commit(key, text);
    },
    scrubCancel: (snap) => {
      scrubSnapshot = null;
      const ed = edOf();
      if (ed && snap) env.apply(ed, "Inspect", () => snap.elements, { undo: false });
    },
    tagShapes: () => tagShapes(env),
    selectTag: (tag) => selectByTag(env, tag),
    open: (link, opts) => openRoamLink(env, link, opts),
    focusCanvas: () => { const el = edOf()?.el; if (!el?.focus) return false; el.focus(); return true; },
  });
  let unregister = null;
  const dockOffset = () => {
    try {
      const w = env.doc.querySelector?.(".plexus-dock")?.getBoundingClientRect?.().width;
      return Number.isFinite(w) && w > 0 ? Math.round(w) : 0;
    } catch { return 0; }
  };
  const ensureTab = () => { if (!unregister) unregister = registerPanelTab(tab); };

  const open = (field = null) => {
    if (env.scripted?.()) { env.toast("The panel opens from the command list, not in a scripted run"); return null; }
    ensureTab();
    const existing = sidePanelHandle();
    if (existing?.isOpen() && existing.doc === env.doc && existing.activeTab() === "inspect") {
      existing.collapse(false);
      if (field) tab.focusField(field);
      return existing;
    }
    const ed = env.editor();
    const handle = openSidePanel({
      doc: env.doc, tab: "inspect", host: ed?.outer ?? null, rightOffset: dockOffset(),
      focusCanvas: () => { const el = env.editor()?.el; if (!el?.focus) return false; el.focus(); return true; },
    });
    if (!handle) env.toast("Could not open the panel", { kind: "error" });
    else if (field) tab.focusField(field);
    return handle;
  };

  const dispose = () => {
    try { unregister?.(); } catch { /* already gone */ }
    unregister = null;
    controllers.delete(env);
  };

  const made = { tab, open, ensureTab, dispose };
  controllers.set(env, made);
  return made;
}

export function setup(env) {
  const c = controller(env);
  c.ensureTab();
  return () => {
    closeAllSidePanels(env.doc);
    c.dispose();
  };
}

export function commands(env) {
  return [
    {
      id: "inspect", label: "Inspector", keywords: ["properties", "size", "position", "angle", "stroke width", "opacity", "font size", "panel", "sidebar", "tags"], when: "any", interactive: true,
      hint: "Shows the size, position and style of the selection",
      run: () => { controller(env).open(); },
    },
  ];
}
