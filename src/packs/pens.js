// Pens pack: pen presets that set the native current-item style and switch to the freehand tool.
// Same contract as arrows.js. Pure logic lives in model/pen-tools.js. Custom presets live in memory and in localStorage.
import { bump, replaceById } from "../model/elements.js";
import {
  STORAGE_KEY, allPens, appStatePatch, clashesBuiltin, findPen, mergeCustom, parseStored, presetFromState, removeCustom, serialize, strokePatch, takeStash, wantsPenOnOpen,
} from "../model/pen-tools.js";

export const id = "pens";
export const group = "Pens";

const lastName = new Map();

// commands() and setup() share one state object per env: the pre-pen values, the current and the previous pen.
const states = new WeakMap();
const stateFor = (env) => {
  let st = states.get(env);
  if (!st) { st = { stash: null, stashUid: null, current: null, previous: null }; states.set(env, st); }
  return st;
};

export function setup(env) {
  const st = stateFor(env);
  const timers = new Set();
  const later = (fn) => (env.win?.setTimeout ?? setTimeout)(fn, 0);
  const check = () => {
    if (!st.stash) return;
    let editor = null;
    try { editor = env.editor(); } catch { /* no editor */ }
    if (!editor?.app || editor.app.state?.activeTool?.type === "freedraw") return;
    if (!st.stashUid || editor.drawingUid === st.stashUid) env.setAppState(editor, st.stash);
    st.stash = null;
    st.stashUid = null;
    st.current = null;
  };
  const onEvent = () => {
    if (!st.stash) return;
    const t = later(() => { timers.delete(t); try { check(); } catch (error) { console.warn("[plexus] pens restore failed", error); } });
    timers.add(t);
  };
  // "Pen mode on open": once per open, through appState only. Nothing is written to the drawing.
  const onOpen = (ed) => {
    const mode = String(env.settings?.().penOnOpen ?? "never");
    if (mode === "never") return;
    const win = env.win;
    const media = (q) => { try { return !!win?.matchMedia?.(q)?.matches; } catch { return false; } };
    const coarse = media("(pointer: coarse)") || media("(any-pointer: coarse)");
    const pen = Number(win?.navigator?.maxTouchPoints) > 0;
    if (!wantsPenOnOpen(mode, { coarse, pen })) return;
    if (ed.app?.state?.penMode) return;
    env.setAppState(ed, { penMode: true });
  };
  const removers = [
    env.listen(env.doc, "pointerup", onEvent, { capture: true }),
    env.listen(env.doc, "keyup", onEvent, { capture: true }),
    env.onEditorOpen?.(onOpen),
  ].filter((r) => typeof r === "function");
  return () => {
    for (const r of removers) r();
    for (const t of timers) (env.win?.clearTimeout ?? clearTimeout)(t);
    timers.clear();
  };
}

// Applies a preset and switches to the freehand tool. Keeps the pre-pen values in the per-env state so the pen can be undone.
function usePen(env, editor, preset, { quiet = false } = {}) {
  const st = stateFor(env);
  const same = st.stash && (!st.stashUid || st.stashUid === editor.drawingUid);
  const stash = same ? st.stash : takeStash(editor.app?.state);
  if (!env.setAppState(editor, appStatePatch(preset, stash))) return env.toast("Could not change the pen");
  if (!same) st.stashUid = editor.drawingUid ?? null;
  st.stash = stash;
  try { editor.app?.setActiveTool?.({ type: "freedraw" }); } catch { /* the style is set; the tool stays */ }
  if (st.current && st.current !== preset.id) st.previous = st.current;
  st.current = preset.id;
  if (!quiet) env.toast(`Pen: ${preset.label}`);
  return undefined;
}

// Puts the style back to what it was before the first pen. The tool stays as it is.
function restorePen(env, editor) {
  const st = stateFor(env);
  if (!st.stash || (st.stashUid && st.stashUid !== editor?.drawingUid)) return false;
  if (!env.setAppState(editor, st.stash)) return false;
  if (st.current) st.previous = st.current;
  st.current = null;
  st.stash = null;
  st.stashUid = null;
  return true;
}

// What the tools dock needs from this pack: the pen list, the active pen, apply, undo and the settings of one pen.
export function penControls(env, deps = {}) {
  const st = stateFor(env);
  const storage = () => { try { return deps.storage ?? env.win?.localStorage ?? null; } catch { return null; } };
  const customList = () => {
    if (typeof st.getCustom === "function") return st.getCustom();
    try { const raw = storage()?.getItem(STORAGE_KEY); return raw ? parseStored(raw) : []; } catch { return []; }
  };
  const saveCustom = (next) => {
    if (typeof st.setCustom === "function") { st.setCustom(next); return; }
    try { storage()?.setItem(STORAGE_KEY, serialize(next)); } catch { /* memory only */ }
  };
  const pickItems = (first) => {
    const all = allPens(customList()).map((p) => ({ id: p.id, label: p.label }));
    const at = all.findIndex((p) => p.id === first);
    return at > 0 ? [all[at], ...all.slice(0, at), ...all.slice(at + 1)] : all;
  };
  const active = (editor) => {
    if (!st.stash || !st.current) return null;
    if (editor?.app?.state?.activeTool?.type !== "freedraw") return null;
    if (st.stashUid && editor.drawingUid && st.stashUid !== editor.drawingUid) return null;
    return st.current;
  };
  const openPicker = async (editor, preselect) => {
    const chosen = await env.pick({ title: "Pen preset", items: pickItems(preselect) });
    const preset = chosen ? findPen(chosen.id, customList()) : null;
    if (preset && editor) usePen(env, editor, preset);
  };
  return {
    pens: () => allPens(customList()),
    active,
    openPicker,
    apply(editor, penId, opts) {
      const preset = findPen(penId, customList());
      if (!preset || !editor) return false;
      usePen(env, editor, preset, { quiet: true, ...opts });
      return true;
    },
    restore: (editor) => restorePen(env, editor),
    // A custom pen opens its own form; a built-in pen opens the pen list with that pen first.
    async settings(editor, penId) {
      const custom = customList();
      const mine = custom.find((p) => p.id === penId);
      if (!mine) return openPicker(editor, penId);
      const values = await env.form({
        title: "Pen settings",
        submitLabel: "Save",
        fields: [
          { key: "name", label: "Name", type: "text", value: mine.label },
          { key: "width", label: "Stroke width", type: "number", value: mine.strokeWidth, min: 0.5, max: 40, step: 0.5 },
          { key: "opacity", label: "Opacity (percent)", type: "number", value: mine.opacity, min: 0, max: 100, step: 5 },
          { key: "colour", label: "Colour", type: "text", value: mine.color ?? "", hint: "Blank keeps the current ink, or a colour like #e03131" },
        ],
      });
      if (!values) return;
      const name = String(values.name ?? "").trim();
      if (!name) return env.toast("Give the pen a name");
      if (name.toLowerCase() !== mine.label.toLowerCase() && clashesBuiltin(name)) return env.toast("That name belongs to a built-in pen");
      const colourText = String(values.colour ?? "").trim();
      if (colourText && !/^#[0-9a-fA-F]{3,8}$/.test(colourText)) return env.toast("Use a colour like #e03131, or leave it blank");
      const next = { ...mine, label: name, strokeWidth: Number(values.width), opacity: Number(values.opacity), color: colourText || null };
      saveCustom(mergeCustom(custom, next));
      const fresh = findPen(penId, customList());
      if (fresh && editor && active(editor) === penId) usePen(env, editor, fresh, { quiet: true });
      env.toast(`Saved pen ${name}`);
    },
  };
}

export function commands(env, deps = {}) {
  const storage = () => { try { return deps.storage ?? env.win?.localStorage ?? null; } catch { return null; } };
  let custom = [];
  try { const raw = storage()?.getItem(STORAGE_KEY); if (raw) custom = parseStored(raw); } catch { /* memory only */ }
  const st = stateFor(env);

  const persist = () => { try { storage()?.setItem(STORAGE_KEY, serialize(custom)); } catch { /* memory only */ } };
  const items = () => allPens(custom).map((p) => ({ id: p.id, label: p.label }));

  const use = (editor, preset) => usePen(env, editor, preset);
  st.getCustom = () => custom;
  st.setCustom = (next) => { custom = next; persist(); };
  const direct = (rowId, label, presetId, keywords, hint) => ({
    id: rowId, label, keywords, when: "any", hint,
    run: () => {
      const editor = env.need();
      if (!editor) return;
      const preset = findPen(presetId, custom);
      if (preset) use(editor, preset);
    },
  });

  return [
    {
      id: "preset",
      label: "Pen preset…",
      keywords: ["pen", "brush", "pencil", "freedraw", "draw", "marker", "style"],
      when: "any",
      hint: "Picks a pen style and switches to freehand",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const chosen = await env.pick({ title: "Pen preset", items: items() });
        const preset = chosen ? findPen(chosen.id, custom) : null;
        if (preset) use(editor, preset);
      },
    },
    direct("highlighter", "Highlighter pen", "highlighter", ["yellow", "translucent", "freedraw", "draw"], "Wide translucent pen for marking text"),
    direct("fine", "Fine liner pen", "fine", ["thin", "freedraw", "draw", "line"], "Thin pen for detail"),
    direct("marker", "Marker pen", "marker", ["thick", "freedraw", "draw", "bold"], "Thick pen for bold strokes"),
    {
      id: "last",
      label: "Previous pen",
      keywords: ["back", "switch", "last pen", "freedraw"],
      when: "any",
      hint: "Switches back to the pen you used before",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const preset = st.previous ? findPen(st.previous, custom) : null;
        if (!preset) return env.toast("No earlier pen yet");
        use(editor, preset);
        return undefined;
      },
    },
    {
      id: "pen-mode",
      label: "Pen mode",
      keywords: ["stylus", "touch", "palm", "tablet", "toggle"],
      when: "any",
      hint: "Stops touch from drawing while you use a stylus",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const on = !editor.app?.state?.penMode;
        if (!env.setAppState(editor, { penMode: on })) return env.toast("Could not change pen mode");
        env.toast(on ? "Pen mode on" : "Pen mode off");
        return undefined;
      },
    },
    {
      id: "restyle",
      label: "Pen preset to selection…",
      keywords: ["apply", "freedraw", "stroke", "restyle", "width", "opacity"],
      when: { min: 1, types: ["freedraw"] },
      hint: "Applies a pen style to the selected strokes",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const strokes = env.selected(editor.app, { groups: true, boundText: false }).filter((el) => el.type === "freedraw" && !el.locked);
        if (!strokes.length) return env.toast("Select a freehand stroke first");
        const chosen = await env.pick({ title: "Apply pen preset", items: items() });
        const preset = chosen ? findPen(chosen.id, custom) : null;
        if (!preset) return;
        const ids = new Set(strokes.map((s) => s.id));
        const ok = env.apply(editor, "Pen preset to selection", (cur) =>
          replaceById(cur, new Map(cur.filter((el) => ids.has(el.id)).map((el) => [el.id, bump(el, strokePatch(el, preset) ?? {})]))), { select: [...ids] });
        if (ok !== false) env.toast(`Restyled ${ids.size} ${ids.size === 1 ? "stroke" : "strokes"}`);
      },
    },
    {
      id: "save",
      label: "Pen from current style…",
      keywords: ["custom", "save", "new pen", "preset", "store"],
      when: "any",
      hint: "Saves the current stroke style as a named pen",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const values = await env.form({
          title: "Save pen",
          submitLabel: "Save",
          fields: [{ key: "name", label: "Name", type: "text", value: lastName.get("name") ?? `Pen ${custom.length + 1}`, hint: "Uses the current stroke width, opacity and colour" }],
        });
        if (!values) return;
        const name = String(values.name ?? "").trim();
        if (!name) return env.toast("Give the pen a name");
        if (clashesBuiltin(name)) return env.toast("That name belongs to a built-in pen");
        const preset = presetFromState(editor.app?.state, name);
        if (!preset) return env.toast("Give the pen a name");
        lastName.set("name", name);
        custom = mergeCustom(custom, preset);
        persist();
        env.toast(`Saved pen ${preset.label}`);
        return undefined;
      },
    },
    {
      id: "forget",
      label: "Remove custom pen…",
      keywords: ["delete", "forget", "custom", "preset"],
      when: "any",
      hint: "Deletes one of your saved pens",
      run: async () => {
        if (!custom.length) return env.toast("No custom pens saved");
        const chosen = await env.pick({ title: "Remove pen", items: custom.map((p) => ({ id: p.id, label: p.label })) });
        if (!chosen) return;
        custom = removeCustom(custom, chosen.id);
        persist();
        env.toast(`Removed pen ${chosen.label}`);
        return undefined;
      },
    },
  ];
}
