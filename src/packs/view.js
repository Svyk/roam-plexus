// Selection and view commands. None of them writes the scene: they use env.select and env.setAppState, so there is
// no undo step. Pure logic lives in src/model/select-tools.js.
import {
  DEFAULT_SIMILAR, SIMILAR_PROPS, boundsOf, clampZoom, connectedIds, fitView, frameChildIds, gridPatch, idsOfType,
  invertIds, similarIds, stylePatch, textIds, typeCounts, zoomAboutCenter,
} from "../model/select-tools.js";

import { fitZoomFactor } from "../model/canvas-prefs-tools.js";

export const id = "view";
export const group = "Select and view";

const lockedViews = new Map();
const lastSimilar = new Map();

export function commands(env) {
  const stateOf = (ed) => {
    try { return ed.app?.getAppState?.() ?? ed.app?.state ?? {}; } catch { return {}; }
  };
  const idList = (app) => {
    const ids = env.selectedIds(app) ?? [];
    return Array.isArray(ids) ? ids : [...(ids instanceof Set ? ids : Object.keys(ids))];
  };
  // Selected elements in selection order, bound text mapped to its container.
  const picked = (ed) => {
    const live = env.live(ed.app);
    const byId = new Map(live.map((el) => [el.id, el]));
    const out = [];
    for (const sid of idList(ed.app)) {
      let el = byId.get(sid);
      if (el?.type === "text" && el.containerId) el = byId.get(el.containerId) ?? el;
      if (el && !out.includes(el)) out.push(el);
    }
    return out;
  };
  const choose = (ed, ids, none) => {
    if (!ids.length) return env.toast(none);
    env.select(ed, ids);
  };
  const zoomTo = (ed, percent) => {
    const p = Number(percent);
    if (!Number.isFinite(p) || p < 10 || p > 3000) return env.toast("Zoom must be between 10 and 3000 percent");
    env.setAppState(ed, zoomAboutCenter(stateOf(ed), p / 100));
  };
  const askZoom = async (ed) => {
    const current = clampZoom(stateOf(ed).zoom?.value);
    const values = await env.form({
      title: "Zoom to",
      submitLabel: "Zoom",
      fields: [{ key: "percent", label: "Zoom (percent)", type: "number", value: Math.round(current * 100), min: 10, max: 3000, step: 5 }],
    });
    if (values) zoomTo(ed, values.percent);
  };
  const fit = (ed, elements, none) => {
    const bounds = boundsOf(elements);
    if (!bounds) return env.toast(none);
    const view = fitView(bounds, stateOf(ed), 40, fitZoomFactor(env.settings?.().fitZoomMax));
    if (!view) return env.toast("The canvas has no size yet");
    env.setAppState(ed, { zoom: { value: view.zoom }, scrollX: view.scrollX, scrollY: view.scrollY });
  };
  const selectSimilar = async (ed, props, scopeIds) => {
    const [ref] = picked(ed);
    if (!ref) return env.toast("Select something first");
    choose(ed, similarIds(env.live(ed.app), ref, props, scopeIds), "Nothing similar found");
  };

  return [
    {
      id: "selectByType",
      label: "Select by type…",
      when: "any",
      hint: "Pick one kind of shape and select every one",
      keywords: ["select all", "rectangles", "text", "arrows", "kind"],
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const sel = picked(ed);
        const scope = sel.length >= 2 ? new Set(sel.map((el) => el.id)) : null;
        const live = env.live(ed.app);
        const counts = typeCounts(live, scope);
        if (!counts.length) return env.toast("No elements to select");
        let type = counts[0].type;
        if (counts.length > 1) {
          const item = await env.pick({ title: "Select by type", items: counts.map((c) => ({ id: c.type, label: c.label })) });
          if (!item) return;
          type = item.id;
        }
        choose(ed, idsOfType(live, type, scope), "No elements to select");
      },
    },
    {
      id: "selectSimilar",
      label: "Select similar",
      when: { min: 1 },
      hint: "Select every shape that matches the first one",
      keywords: ["same", "match", "type", "colour", "color"],
      run: () => {
        const ed = env.need();
        if (ed) return selectSimilar(ed, DEFAULT_SIMILAR, null);
      },
    },
    {
      id: "selectSimilarOptions",
      label: "Select similar…",
      when: { min: 1 },
      hint: "Choose which properties must match, then select",
      keywords: ["same", "match", "properties", "stroke", "fill", "font"],
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        if (!picked(ed).length) return env.toast("Select something first");
        const last = lastSimilar.get("props") ?? DEFAULT_SIMILAR;
        const fields = SIMILAR_PROPS.map((p) => ({ key: p.key, label: p.label, type: "checkbox", value: last.includes(p.key) }));
        fields.push({ key: "withinSelection", label: "Only inside the current selection", type: "checkbox", value: false });
        const values = await env.form({ title: "Select similar", submitLabel: "Select", fields });
        if (!values) return;
        const props = SIMILAR_PROPS.filter((p) => values[p.key]).map((p) => p.key);
        if (!props.length) return env.toast("Tick at least one property");
        lastSimilar.set("props", props);
        const scope = values.withinSelection ? new Set(idList(ed.app)) : null;
        await selectSimilar(ed, props, scope);
      },
    },
    {
      id: "invertSelection",
      label: "Invert selection",
      when: "any",
      hint: "Select everything that is not selected now",
      keywords: ["opposite", "everything else", "reverse selection"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        choose(ed, invertIds(env.live(ed.app), idList(ed.app)), "Nothing else to select");
      },
    },
    {
      id: "selectConnected",
      label: "Select connected",
      when: { min: 1 },
      hint: "Select every shape linked to this one by arrows",
      keywords: ["diagram", "flow", "linked shapes", "arrows"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const sel = picked(ed);
        if (!sel.length) return env.toast("Select a shape or an arrow first");
        choose(ed, connectedIds(env.live(ed.app), sel.map((el) => el.id)), "Nothing connected found");
      },
    },
    {
      id: "selectFrameContents",
      label: "Select frame contents",
      when: { types: ["frame", "magicframe"] },
      hint: "Select everything inside the chosen frame",
      keywords: ["children", "inside frame"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const frames = picked(ed).filter((el) => el.type === "frame" || el.type === "magicframe");
        if (!frames.length) return env.toast("Select a frame first");
        choose(ed, frameChildIds(env.live(ed.app), frames.map((f) => f.id)), "The frame is empty");
      },
    },
    {
      id: "selectAllText",
      label: "Select all text",
      when: "any",
      hint: "Select every text label in the drawing",
      keywords: ["labels", "words", "captions"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        choose(ed, textIds(env.live(ed.app)), "No text in this drawing");
      },
    },
    {
      id: "zoomTo",
      label: "Zoom to…",
      when: "any",
      hint: "Set the zoom to an exact percent",
      keywords: ["percent", "scale", "magnify"],
      run: async () => {
        const ed = env.need();
        if (ed) await askZoom(ed);
      },
    },
    {
      id: "zoomMenu",
      label: "Zoom…",
      when: "any",
      hint: "Fit the drawing or selection, or pick a zoom level",
      keywords: ["fit", "100%", "reset zoom", "fit selection"],
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const item = await env.pick({
          title: "Zoom",
          items: [
            { id: "fit", label: "Fit drawing" }, { id: "selection", label: "Fit selection" }, { id: "100", label: "100%" },
            { id: "50", label: "50%" }, { id: "200", label: "200%" }, { id: "custom", label: "Custom…" },
          ],
        });
        if (!item) return;
        if (item.id === "fit") return fit(ed, env.live(ed.app), "The drawing is empty");
        if (item.id === "selection") return fit(ed, picked(ed), "Select something first");
        if (item.id === "custom") return askZoom(ed);
        zoomTo(ed, Number(item.id));
      },
    },
    {
      id: "gridSize",
      label: "Grid size…",
      when: "any",
      hint: "Set the grid spacing and show or hide it",
      keywords: ["grid", "snap", "spacing", "lines"],
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const st = stateOf(ed);
        const values = await env.form({
          title: "Grid size",
          submitLabel: "Apply",
          fields: [
            { key: "size", label: "Size (px)", type: "number", value: st.gridSize || 20, min: 1, max: 1000, step: 1 },
            { key: "step", label: "Bold line every", type: "number", value: st.gridStep || 5, min: 1, max: 50, step: 1 },
            { key: "show", label: "Show grid", type: "checkbox", value: true },
          ],
        });
        if (!values) return;
        const patch = gridPatch(values);
        if (!patch) return env.toast("Grid size must be 1 to 1000 and the bold line 1 to 50");
        env.setAppState(ed, patch);
      },
    },
    {
      id: "useStyle",
      label: "Use style for new shapes",
      when: { min: 1 },
      hint: "New shapes start with the colours of this one",
      keywords: ["default style", "copy style", "current style"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const [ref] = picked(ed);
        const patch = stylePatch(ref);
        if (!patch) return env.toast("Select something first");
        env.setAppState(ed, patch);
        env.toast("New shapes will use this style");
      },
    },
    {
      id: "lockView",
      label: "Lock view",
      when: "any",
      hint: "Remember the current zoom and position",
      keywords: ["remember view", "bookmark view", "save view"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const st = stateOf(ed);
        lockedViews.set(ed.drawingUid, { zoom: clampZoom(st.zoom?.value), scrollX: Number(st.scrollX) || 0, scrollY: Number(st.scrollY) || 0 });
        env.toast("View remembered. Use Back to locked view to return");
      },
    },
    {
      id: "backToLockedView",
      label: "Back to locked view",
      when: "any",
      hint: "Return to the zoom and position you remembered",
      keywords: ["return view", "restore view"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const v = lockedViews.get(ed.drawingUid);
        if (!v) return env.toast("Lock a view first");
        env.setAppState(ed, { zoom: { value: v.zoom }, scrollX: v.scrollX, scrollY: v.scrollY });
      },
    },
  ];
}
