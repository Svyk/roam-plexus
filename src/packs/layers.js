// Layers pack: a Layers tab in the side panel (tree of the drawing with select, hide, lock, rename, drag to reorder and
// a filter) plus commands to open it, name a layer, hide the selection and show everything hidden. Hidden means kept
// but not drawn: opacity 0 and locked, with the old values remembered in customData.plexus.hidden. The graph is never
// written. The tab is src/view/layers-panel.js; the pure logic is src/model/layer-tools.js.
import { applyChangedTo, hideIds, renameChanged, renameTarget, showAllChanged, storedName } from "../model/layer-tools.js";
import { createLayersTab } from "../view/layers-panel.js";
import { closeAllSidePanels, openSidePanel, registerPanelTab, sidePanelHandle } from "../view/side-panel.js";

export const id = "layers";
export const group = "Select and view";

const controllers = new WeakMap();
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function controller(env) {
  const known = controllers.get(env);
  if (known) return known;

  const edOf = () => env.editor();
  const tab = createLayersTab({
    doc: env.doc,
    editor: edOf,
    elements: (ed) => env.all(ed.app),
    selected: (ed) => env.selectedIds(ed.app) ?? [],
    onScene: (ed, cb) => {
      const off = ed?.app?.onChangeEmitter?.on?.(cb);
      return typeof off === "function" ? off : null;
    },
    write: (label, next, opts) => {
      const ed = edOf();
      return ed ? env.apply(ed, label, next, opts) : false;
    },
    select: (ids) => { const ed = edOf(); if (ed) env.select(ed, ids); },
    setView: (patch) => { const ed = edOf(); if (ed) env.setAppState(ed, patch); },
    state: (ed) => ed?.app?.state ?? {},
    focusCanvas: () => { const el = edOf()?.el; if (!el?.focus) return false; el.focus(); return true; },
    newId: env.newId,
    toast: (message) => env.toast(message),
  });
  let unregister = null;

  const dockOffset = () => {
    try {
      const w = env.doc.querySelector?.(".plexus-dock")?.getBoundingClientRect?.().width;
      return Number.isFinite(w) && w > 0 ? Math.round(w) : 0;
    } catch { return 0; }
  };

  const ensureTab = () => { if (!unregister) unregister = registerPanelTab(tab); };

  const open = () => {
    if (env.scripted?.()) { env.toast("The panel opens from the command list, not in a scripted run"); return null; }
    ensureTab();
    const existing = sidePanelHandle();
    if (existing?.isOpen() && existing.doc === env.doc && existing.activeTab() === "layers") {
      existing.collapse(false);
      tab.focusFilter();
      return existing;
    }
    const ed = env.editor();
    const handle = openSidePanel({
      doc: env.doc, tab: "layers", host: ed?.outer ?? null, rightOffset: dockOffset(),
      focusCanvas: () => { const el = env.editor()?.el; if (!el?.focus) return false; el.focus(); return true; },
    });
    if (!handle) env.toast("Could not open the panel", { kind: "error" });
    return handle;
  };

  const onEditor = (ed) => {
    const handle = sidePanelHandle();
    if (!handle?.isOpen() || handle.doc !== env.doc) return;
    handle.setHost(ed?.outer ?? null, dockOffset());
    handle.refresh();
  };

  const dispose = () => {
    try { unregister?.(); } catch { /* already gone */ }
    unregister = null;
    controllers.delete(env);
  };

  const made = { tab, open, ensureTab, onEditor, dispose };
  controllers.set(env, made);
  return made;
}

export function setup(env) {
  const c = controller(env);
  c.ensureTab();
  const offOpen = env.onEditorOpen?.((ed) => c.onEditor(ed));
  const offClose = env.onEditorClose?.(() => closeAllSidePanels(env.doc));
  return () => {
    try { offOpen?.(); } catch { /* already gone */ }
    try { offClose?.(); } catch { /* already gone */ }
    closeAllSidePanels(env.doc);
    c.dispose();
  };
}

const currentName = (target) => {
  if (target.kind === "frame") return target.el.name ?? "";
  if (target.kind === "group") return target.name === "Group" ? "" : target.name;
  return storedName(target.el);
};

async function nameLayer(env) {
  const ed = env.need();
  if (!ed) return;
  const els = env.needSelection(ed, { message: "Select an element or a group first" });
  if (!els) return;
  const target = renameTarget(env.all(ed.app), els.map((e) => e.id));
  if (!target) { env.toast("Select one element or one group to name"); return; }
  const values = await env.form({
    title: "Name layer", submitLabel: "Rename",
    fields: [{ key: "name", type: "text", label: "Name", value: currentName(target) }],
  });
  if (!values) return;
  const name = String(values.name ?? "");
  const current = env.all(ed.app);
  const probe = renameChanged(current, target, name);
  if (!probe.size) return;
  env.apply(ed, "Name layer", (cur) => {
    const changed = renameChanged(cur, target, name);
    return changed.size ? applyChangedTo(cur, changed) : cur;
  }, { select: target.selectIds });
}

function hideSelection(env) {
  const ed = env.need();
  if (!ed) return;
  const els = env.needSelection(ed, { message: "Select something to hide" });
  if (!els) return;
  const ids = els.map((e) => e.id);
  if (!hideIds(env.all(ed.app), ids).size) { env.toast("Already hidden"); return; }
  env.apply(ed, "Hide selection", (cur) => {
    const changed = hideIds(cur, ids);
    return changed.size ? applyChangedTo(cur, changed) : cur;
  }, { select: [] });
}

function showAll(env) {
  const ed = env.need();
  if (!ed) return;
  const shown = showAllChanged(env.all(ed.app));
  if (!shown.size) { env.toast("Nothing is hidden"); return; }
  const ids = [...shown.keys()];
  env.apply(ed, "Show all hidden", (cur) => {
    const changed = showAllChanged(cur);
    return changed.size ? applyChangedTo(cur, changed) : cur;
  }, { select: ids.filter((i) => { const el = shown.get(i); return !(el.type === "text" && el.containerId); }) });
  if (shown.size > 1) env.toast(`Showed ${plural(shown.size, "element")}`);
}

export function commands(env) {
  return [
    {
      id: "layers", label: "Layers", keywords: ["panel", "tree", "hide", "lock", "order", "frames", "groups", "side", "sidebar"], when: "any", interactive: true,
      hint: "Opens the layer list in the side panel",
      run: () => { controller(env).open(); },
    },
    {
      id: "name", label: "Name layer…", keywords: ["rename", "layer", "label", "group"], when: { min: 1 },
      hint: "Gives the selected element or group a name in the list",
      run: () => nameLayer(env),
    },
    {
      id: "hide", label: "Hide selection", keywords: ["layer", "invisible", "eye"], when: { min: 1 },
      hint: "Keeps the elements but stops drawing them",
      run: () => hideSelection(env),
    },
    {
      id: "show-all", label: "Show all hidden", keywords: ["layer", "unhide", "eye", "restore"], when: "any",
      hint: "Brings back every element hidden from the layer list",
      run: () => showAll(env),
    },
  ];
}
