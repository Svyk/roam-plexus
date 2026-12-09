import { openFormPrompt } from "../view/form-prompt.js";
import { expandSelection } from "../model/elements.js";
import { viewportToScene } from "../model/scene.js";

// The only door a pack command has to the host. Everything is injected, so tests run it with fakes.
export function createPackEnv({
  doc, native, guard, toaster, measure, host, api, getSettings,
  openForm = openFormPrompt, openList, zIndex = () => 100003, rnd = Math.random,
} = {}) {
  const toast = (message, opts) => {
    try {
      if (toaster?.show) toaster.show(message, opts);
      else console.warn("[plexus]", message);
    } catch (error) { console.warn("[plexus] pack toast failed", error); }
  };
  const editor = () => {
    try { return native?.activeEditor?.(doc) ?? null; } catch { return null; }
  };
  const need = () => {
    const ed = editor();
    if (!ed) { toast("Open a drawing full-screen first", { kind: "error" }); return null; }
    if (!ed.drawingUid) { toast("Could not identify this drawing", { kind: "error" }); return null; }
    return ed;
  };
  const all = (app) => app?.getSceneElementsIncludingDeleted?.() ?? [];
  const live = (app) => all(app).filter((el) => !el.isDeleted);
  const selectedIds = (app) => native.selectedElementIds(app);
  const selected = (app, opts) => {
    const ids = expandSelection(all(app), selectedIds(app), opts);
    return live(app).filter((el) => ids.has(el.id));
  };
  const needSelection = (ed, { min = 1, message = "Select something first", ...opts } = {}) => {
    const els = selected(ed.app, opts);
    if (els.length < min) { toast(message); return null; }
    return els;
  };
  const apply = (ed, label, next, { select, appState } = {}) => {
    try {
      const state = select ? { ...appState, selectedElementIds: Object.fromEntries(select.map((id) => [id, true])), selectedGroupIds: {} } : appState;
      return !!guard.guardedWrite(ed.app, { drawingUid: ed.drawingUid, label, captureUpdate: "IMMEDIATELY", next, ...(state ? { appState: state } : {}) });
    } catch (error) {
      console.warn("[plexus] pack write failed", error);
      toast("Could not change the drawing", { kind: "error" });
      return false;
    }
  };
  const insert = (ed, label, elements, { select = true } = {}) =>
    apply(ed, label, (current) => [...current, ...elements], select ? { select: elements.filter((el) => !el.containerId).map((el) => el.id) } : {});
  const form = (spec = {}) => new Promise((resolve) => {
    let result = null;
    const { onSubmit: _s, onClose: _c, ...rest } = spec;
    const handle = openForm({
      ...rest, doc, zIndex: zIndex(),
      onSubmit: (values) => { result = values; },
      onClose: () => resolve(result),
    });
    if (!handle) resolve(null);
  });
  const pick = ({ title, items = [] } = {}) => new Promise((resolve) => {
    let chosen = null;
    let settled = false;
    const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
    // The list closes before it runs the chosen row, so a close without a choice resolves null a moment later.
    const commands = items.map((item) => ({ id: item.id, label: item.label, run: () => { chosen = item; finish(item); } }));
    try {
      const handle = openList({ doc, commands, ctx: {}, zIndex: zIndex(), title, onClose: () => { setTimeout(() => finish(chosen), 20); } });
      if (!handle) finish(null);
    } catch (error) {
      console.warn("[plexus] pack list failed", error);
      finish(null);
    }
  });
  const measureText = (text, fontSize) => {
    try {
      const w = measure?.(text, fontSize);
      if (Number.isFinite(w)) return w;
    } catch { /* fall through to the estimate */ }
    return String(text).length * fontSize * 0.6;
  };
  let counter = 0;
  const part = () => Math.floor(rnd() * 36 ** 8).toString(36).padStart(8, "0");
  const newId = () => `plx${part()}${part()}${(++counter).toString(36)}`;
  const center = (app) => {
    const st = app?.state ?? {};
    return viewportToScene({ x: (st.offsetLeft || 0) + (st.width || 0) / 2, y: (st.offsetTop || 0) + (st.height || 0) / 2, appState: st });
  };

  return Object.freeze({
    doc, host, api,
    settings: () => getSettings?.() ?? {},
    editor, need, all, live, selectedIds, selected, needSelection, apply, insert, toast, form, pick,
    measure: measureText, newId, center,
  });
}
