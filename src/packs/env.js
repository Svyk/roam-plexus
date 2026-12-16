import { inRightSidebar } from "../model/fs-sidebar.js";
import { openFormPrompt } from "../view/form-prompt.js";
import { expandSelection } from "../model/elements.js";
import { healRefs } from "../model/ref-heal.js";
import { followBound } from "../model/arrow-follow.js";
import { viewportToScene } from "../model/scene.js";
import { SETTING_IDS } from "../settings.js";
import { LIFT_CORE } from "../model/lift-sheet.js";
import { defaultSelectionActions } from "../model/selection-actions.js";

// A tiny hub the extension fires from its mount and unmount work; the env turns it into onEditorOpen and onEditorClose.
export function createEditorEvents() {
  const opens = new Set();
  const closes = new Set();
  const closings = new Set();
  const sub = (set, cb) => {
    if (typeof cb !== "function") return () => {};
    set.add(cb);
    return () => { set.delete(cb); };
  };
  const fire = (set, arg) => { for (const cb of [...set]) cb(arg); };
  return {
    onOpen: (cb) => sub(opens, cb),
    onClose: (cb) => sub(closes, cb),
    onClosing: (cb) => sub(closings, cb),
    fireOpen: (arg) => fire(opens, arg),
    fireClose: (arg) => fire(closes, arg),
    fireClosing: (arg) => fire(closings, arg),
    clear: () => { opens.clear(); closes.clear(); closings.clear(); },
  };
}

// The only door a pack command has to the host. Everything is injected, so tests run it with fakes.
export function createPackEnv({
  doc, native, guard, toaster, measure, host, api, getSettings, getPublicApi,
  openForm = openFormPrompt, openList, editorEvents, zIndex = () => 100003, rnd = Math.random,
  setSetting, getCommands, openCommands, selectionActions = defaultSelectionActions, getFlip, saveVersion: saveVersionTo,
  choiceStore = null, lift = LIFT_CORE,
} = {}) {
  // Core commands toast through the same toaster, so an error shown during a scripted run is caught here, whoever shows it.
  if (toaster && typeof toaster.show === "function" && !toaster.show.plexusScriptCapture) {
    const show = toaster.show.bind(toaster);
    const capture = (message, opts) => {
      if (script && opts?.kind === "error") script.errors.push(String(message));
      return show(message, opts);
    };
    capture.plexusScriptCapture = true;
    toaster.show = capture;
  }
  const toast = (message, opts) => {
    if (script && opts?.kind === "error" && !toaster?.show?.plexusScriptCapture) script.errors.push(String(message));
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
  const plexus = () => {
    try {
      const got = getPublicApi?.();
      if (got && typeof got === "object") return got;
    } catch { /* fall through to the window */ }
    try { return doc?.defaultView?.RoamPlexus ?? null; } catch { return null; }
  };
  // { flipSelection(), layer } for turning cards over (the flip layer of the open drawing), or null.
  const flip = () => {
    try { return getFlip?.() ?? null; } catch { return null; }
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
  const healed = (ed, next) => {
    if (typeof next === "function") return (current) => healRefs(followBound(current, next(current)));
    let before = null;
    try { before = all(ed.app); } catch { /* no before scene: skip the follow pass */ }
    return healRefs(before ? followBound(before, next) : next);
  };
  // `undo: false` writes without an undo step (automatic work the user did not ask for, like a refresh on open).
  // `captureUpdate` overrides how Excalidraw records the write (a pack that records it itself passes "EVENTUALLY").
  const apply = (ed, label, next, { select, appState, undo = true, captureUpdate } = {}) => {
    try {
      const state = select ? { ...appState, selectedElementIds: Object.fromEntries(select.map((id) => [id, true])), selectedGroupIds: {} } : appState;
      return !!guard.guardedWrite(ed.app, { drawingUid: ed.drawingUid, label, captureUpdate: captureUpdate ?? (undo === false ? "NEVER" : "IMMEDIATELY"), next: healed(ed, next), ...(state ? { appState: state } : {}) });
    } catch (error) {
      console.warn("[plexus] pack write failed", error);
      toast("Could not change the drawing", { kind: "error" });
      return false;
    }
  };
  // A restore point for a drawing that is not open: the Restore dialog lists it under `label` when the drawing is opened.
  const remember = (drawingUid, spec) => {
    try { return !!guard?.remember?.(drawingUid, spec); } catch (error) { console.warn("[plexus] pack restore point failed", error); return false; }
  };
  // A named restore point kept on this device (survives a reload). Resolves true when stored, false when it could not be.
  const saveVersion = async (drawingUid, elements, label) => {
    try { return !!(await saveVersionTo?.(drawingUid, elements, label)); } catch (error) { console.warn("[plexus] saved version failed", error); return false; }
  };
  const insert = (ed, label, elements, { select = true } = {}) =>
    apply(ed, label, (current) => [...current, ...elements], select ? { select: elements.filter((el) => !el.containerId).map((el) => el.id) } : {});
  let script = null;
  const runScripted = async (fn, answers, { timeoutMs = 20000 } = {}) => {
    if (script) throw new Error("A scripted run is already active");
    const mine = { queue: Array.isArray(answers) ? [...answers] : [], errors: [] };
    script = mine;
    let timer;
    try {
      const limit = new Promise((_, reject) => {
        timer = setTimeout(() => { if (script === mine) script = null; reject(new Error("Timed out")); }, timeoutMs);
      });
      const result = await Promise.race([Promise.resolve().then(fn), limit]);
      // A command that told the person about a failure (an error toast) did not succeed: say so to the caller.
      if (mine.errors.length) throw new Error(mine.errors[0]);
      return result;
    } finally {
      clearTimeout(timer);
      if (script === mine) script = null;
    }
  };
  const scripted = () => !!script;
  const scriptedForm = (spec) => {
    const answer = script.queue.shift();
    if (answer == null || typeof answer !== "object" || Array.isArray(answer)) return null;
    const values = {};
    for (const f of spec.fields ?? []) {
      if (f.type === "checkbox") values[f.key] = !!f.value;
      else if (f.type === "number") values[f.key] = Number(f.value ?? 0);
      else if (f.type === "color") values[f.key] = String(f.value ?? "#000000");
      else if (f.type === "select") values[f.key] = String(f.value ?? f.options?.[0]?.value ?? "");
      else values[f.key] = String(f.value ?? "");
    }
    return { ...values, ...answer };
  };
  // Page titles for a "page" form field.
  const searchPages = async (query) => {
    const found = await api?.data?.async?.search?.({ "search-str": query, "search-pages": true, "search-blocks": false, limit: 8 });
    return (found || []).map((r) => r[":node/title"] ?? r.title).filter((t) => typeof t === "string" && t);
  };
  // VIEWB-35: remembered answers of forms that name a rememberKey. Stored by the injected choiceStore, else in the
  // `remembered-choices` setting (read from getSettings().rememberedChoices or ["remembered-choices"]).
  const choices = choiceStore ?? defaultChoiceStore({ getSettings, setSetting });
  const forgetChoice = async (key) => {
    const all = { ...choices.read() };
    if (key == null) {
      if (!Object.keys(all).length) return false;
      return (await choices.write({})) !== false;
    }
    if (!Object.hasOwn(all, key)) return false;
    delete all[key];
    return (await choices.write(all)) !== false;
  };
  const rememberedChoices = () => ({ ...choices.read() });
  const form = (spec = {}) => {
    if (script) return Promise.resolve(scriptedForm(spec));
    const key = typeof spec.rememberKey === "string" && spec.rememberKey ? spec.rememberKey : null;
    if (key) {
      const saved = recallChoice(spec, choices.read()[key]);
      if (saved) {
        toast(`Used your saved choice for ${spec.title ?? "this"}`, { action: { label: "Ask again", run: () => { void forgetChoice(key); } } });
        return Promise.resolve(saved);
      }
    }
    return new Promise((resolve) => {
      let result = null;
      const { onSubmit: _s, onClose: _c, rememberKey: _k, ...rest } = spec;
      const handle = openForm({
        ...rest, doc, zIndex: zIndex(), searchPages, ...(key ? { rememberKey: key } : {}),
        onSubmit: (values, meta) => {
          result = values;
          if (key && meta?.remember) {
            const kept = keptChoice(spec, values);
            if (kept) void Promise.resolve(choices.write({ ...choices.read(), [key]: kept })).catch((error) => console.warn("[plexus] remember choice failed", error));
          }
        },
        onClose: () => resolve(result),
      });
      if (!handle) resolve(null);
    });
  };
  const pick = ({ title, items = [], match } = {}) => {
    if (script) {
      const answer = script.queue.shift();
      if (typeof answer === "number") return Promise.resolve(Number.isInteger(answer) ? (items[answer] ?? null) : null);
      return Promise.resolve(items.find((item) => item.id === answer) ?? null);
    }
    return new Promise((resolve) => {
      let chosen = null;
      let settled = false;
      const finish = (value) => { if (!settled) { settled = true; resolve(value); } };
      // The list closes before it runs the chosen row, so a close without a choice resolves null a moment later.
      const commands = items.map((item) => ({ id: item.id, label: item.label, detail: item.detail, group: item.group, run: () => { chosen = item; finish(item); } }));
      try {
        const handle = openList({ doc, commands, ctx: {}, zIndex: zIndex(), title, recents: false, ...(typeof match === "function" ? { match } : {}), onClose: () => { setTimeout(() => finish(chosen), 20); } });
        if (!handle) finish(null);
      } catch (error) {
        console.warn("[plexus] pack list failed", error);
        finish(null);
      }
    });
  };
  const select = (ed, ids) => {
    try {
      const app = ed?.app;
      if (!app || typeof app.updateScene !== "function") return false;
      app.updateScene({ appState: { selectedElementIds: Object.fromEntries([...(ids ?? [])].map((id) => [id, true])), selectedGroupIds: {} }, captureUpdate: "NEVER" });
      return true;
    } catch (error) { console.warn("[plexus] pack select failed", error); return false; }
  };
  const setAppState = (ed, patch) => {
    try {
      const app = ed?.app;
      if (!app || typeof app.updateScene !== "function" || !patch || typeof patch !== "object") return false;
      app.updateScene({ appState: { ...patch }, captureUpdate: "NEVER" });
      return true;
    } catch (error) { console.warn("[plexus] pack appState failed", error); return false; }
  };
  const addFiles = (ed, files) => {
    try {
      const app = ed?.app;
      const list = Array.isArray(files) ? files : [];
      if (!app || typeof app.addFiles !== "function" || !list.length) return false;
      app.addFiles(list);
      return true;
    } catch (error) { console.warn("[plexus] pack addFiles failed", error); return false; }
  };
  const listen = (target, type, rawHandler, options) => {
    const handler = type === "keydown" || type === "keyup" ? (event) => { if (!inRightSidebar(event?.target)) return rawHandler(event); } : rawHandler;
    try { target.addEventListener(type, handler, options); } catch (error) { console.warn("[plexus] pack listen failed", error); return () => {}; }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      try { target.removeEventListener(type, handler, options); } catch (error) { console.warn("[plexus] pack unlisten failed", error); }
    };
  };
  const measureText = (text, fontSize) => {
    try {
      const w = measure?.(text, fontSize);
      if (Number.isFinite(w)) return w;
    } catch { /* fall through to the estimate */ }
    return String(text).length * fontSize * 0.6;
  };
  const safeHandler = (handler, what) => (arg) => {
    try { handler(arg); } catch (error) { console.warn(`[plexus] pack ${what} handler failed`, error); }
  };
  const onEditorOpen = (handler) => {
    if (typeof handler !== "function" || !editorEvents?.onOpen) return () => {};
    const safe = safeHandler(handler, "editor-open");
    let off = false;
    const unsub = editorEvents.onOpen(() => {
      const ed = editor();
      if (ed) safe(ed);
    });
    if (editor()) {
      setTimeout(() => {
        if (off) return;
        const ed = editor();
        if (ed) safe(ed);
      }, 0);
    }
    return () => { off = true; try { unsub?.(); } catch { /* already gone */ } };
  };
  const onEditorClose = (handler) => {
    if (typeof handler !== "function" || !editorEvents?.onClose) return () => {};
    const safe = safeHandler(handler, "editor-close");
    const unsub = editorEvents.onClose((detail) => safe({ drawingUid: detail?.drawingUid ?? null }));
    return () => { try { unsub?.(); } catch { /* already gone */ } };
  };
  // Runs when the user minimizes the drawing, while the editor is still live and writable (onEditorClose runs after Roam emptied it).
  const onEditorClosing = (handler) => {
    if (typeof handler !== "function" || !editorEvents?.onClosing) return () => {};
    const safe = safeHandler(handler, "editor-closing");
    const unsub = editorEvents.onClosing(() => {
      const ed = editor();
      if (ed) safe(ed);
    });
    return () => { try { unsub?.(); } catch { /* already gone */ } };
  };
  // `id` is the key env.settings() uses (toolbarPins); the stored id (toolbar-pins) is accepted too.
  const storedIds = new Set(Object.values(SETTING_IDS));
  const settingListeners = new Set();
  // Returns false at once when the host injected no writer or the id is unknown, else a promise that resolves true once
  // stored (false when the write failed). Callers that need the answer await it.
  const writeSetting = (id, value) => {
    if (typeof setSetting !== "function") return false;
    const stored = Object.hasOwn(SETTING_IDS, id) ? SETTING_IDS[id] : storedIds.has(id) ? id : null;
    if (!stored) return false;
    return (async () => {
      try { await setSetting(stored, value); } catch (error) { console.warn("[plexus] pack setting write failed", error); return false; }
      for (const cb of [...settingListeners]) {
        try { cb(id, value); } catch (error) { console.warn("[plexus] pack setting listener failed", error); }
      }
      return true;
    })();
  };
  const onSettingChange = (cb) => {
    if (typeof cb !== "function") return () => {};
    settingListeners.add(cb);
    return () => { settingListeners.delete(cb); };
  };
  const commands = () => {
    try {
      const rows = getCommands?.();
      return Array.isArray(rows) ? rows : [];
    } catch { return []; }
  };
  let counter = 0;
  const part = () => Math.floor(rnd() * 36 ** 8).toString(36).padStart(8, "0");
  const newId = () => `plx${part()}${part()}${(++counter).toString(36)}`;
  const center = (app) => {
    const st = app?.state ?? {};
    return viewportToScene({ x: (st.offsetLeft || 0) + (st.width || 0) / 2, y: (st.offsetTop || 0) + (st.height || 0) / 2, appState: st });
  };

  return Object.freeze({
    doc, host, api, win: doc?.defaultView ?? null,
    plexus,
    settings: () => getSettings?.() ?? {},
    editor, need, flip, all, live, selectedIds, selected, needSelection, apply, remember, saveVersion, insert, toast, form, pick,
    forgetChoice, rememberedChoices, lift,
    runScripted, scripted, select, setAppState, addFiles, listen, onEditorOpen, onEditorClose, onEditorClosing,
    setSetting: writeSetting, onSettingChange, commands, selectionActions,
    ...(typeof openCommands === "function" ? { openCommands: () => { try { openCommands(); } catch (error) { console.warn("[plexus] open commands failed", error); } } } : {}),
    measure: measureText, newId, center,
  });
}

export const REMEMBERED_CHOICES_ID = "remembered-choices";
const REMEMBERED_CAP = 100;
const KEPT_TYPES = new Set(["select", "radio", "checkbox", "number"]);

// The answers of a form worth keeping: choice fields only (select, radio, checkbox, number), or the keys listed in
// spec.rememberFields. Null when nothing qualifies.
export function keptChoice(spec, values) {
  const only = Array.isArray(spec?.rememberFields) ? new Set(spec.rememberFields) : null;
  const out = {};
  for (const f of spec?.fields ?? []) {
    if (!f?.key || !(f.key in (values ?? {}))) continue;
    if (only ? !only.has(f.key) : !KEPT_TYPES.has(f.type ?? "text")) continue;
    out[f.key] = values[f.key];
  }
  return Object.keys(out).length ? out : null;
}

// A full answer from a kept choice: every field's own value, then the kept ones that are still valid (a select or
// radio answer must still be one of its options). Null when nothing kept is usable.
export function recallChoice(spec, kept) {
  if (!kept || typeof kept !== "object" || Array.isArray(kept)) return null;
  const values = {};
  let used = 0;
  for (const f of spec?.fields ?? []) {
    if (!f?.key) continue;
    const type = f.type ?? "text";
    let v = type === "checkbox" ? !!f.value : type === "number" ? Number(f.value ?? 0) : String(f.value ?? (f.options?.[0]?.value ?? ""));
    if (Object.hasOwn(kept, f.key)) {
      const k = kept[f.key];
      if ((type === "select" || type === "radio") && !(f.options ?? []).some((o) => String(o.value) === String(k))) return null;
      if (type === "checkbox") v = !!k;
      else if (type === "number") { if (!Number.isFinite(Number(k))) return null; v = Number(k); }
      else v = String(k ?? "");
      used++;
    }
    values[f.key] = v;
  }
  return used ? values : null;
}

// Map of form key -> kept answers, from a JSON string or an object. Bad input reads as empty.
export function parseRememberedChoices(raw) {
  let value = raw;
  if (typeof raw === "string") {
    try { value = JSON.parse(raw); } catch { return {}; }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const out = {};
  for (const [k, v] of Object.entries(value).slice(-REMEMBERED_CAP)) {
    if (v && typeof v === "object" && !Array.isArray(v)) out[k] = v;
  }
  return out;
}

// The store env.form uses when the host injects none: reads the setting, keeps a copy for this session, writes the
// whole map back as JSON through the raw setting writer. write() resolves false when it could not store it.
export function defaultChoiceStore({ getSettings, setSetting } = {}) {
  let local = null;
  const fromSettings = () => {
    try {
      const s = getSettings?.() ?? {};
      return parseRememberedChoices(s.rememberedChoices ?? s[REMEMBERED_CHOICES_ID]);
    } catch { return {}; }
  };
  return {
    read: () => local ?? fromSettings(),
    write: async (map) => {
      local = parseRememberedChoices(map);
      if (typeof setSetting !== "function") return false;
      try { await setSetting(REMEMBERED_CHOICES_ID, JSON.stringify(local)); return true; } catch (error) {
        console.warn("[plexus] remembered choices write failed", error);
        return false;
      }
    },
  };
}
