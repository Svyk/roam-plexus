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

export function commands(env, deps = {}) {
  const storage = () => { try { return deps.storage ?? env.win?.localStorage ?? null; } catch { return null; } };
  let custom = [];
  try { const raw = storage()?.getItem(STORAGE_KEY); if (raw) custom = parseStored(raw); } catch { /* memory only */ }
  const st = stateFor(env);

  const persist = () => { try { storage()?.setItem(STORAGE_KEY, serialize(custom)); } catch { /* memory only */ } };
  const items = () => allPens(custom).map((p) => ({ id: p.id, label: p.label }));

  const use = (editor, preset) => {
    const same = st.stash && (!st.stashUid || st.stashUid === editor.drawingUid);
    const stash = same ? st.stash : takeStash(editor.app?.state);
    if (!env.setAppState(editor, appStatePatch(preset, stash))) return env.toast("Could not change the pen");
    if (!same) st.stashUid = editor.drawingUid ?? null;
    st.stash = stash;
    try { editor.app?.setActiveTool?.({ type: "freedraw" }); } catch { /* the style is set; the tool stays */ }
    if (st.current && st.current !== preset.id) st.previous = st.current;
    st.current = preset.id;
    env.toast(`Pen: ${preset.label}`);
    return undefined;
  };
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
