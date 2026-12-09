// View toggles that flip one appState flag on the open drawing. No scene write, so no undo step.
// "Marker frames" (CMD-050) hides or shows every frame: Excalidraw draws all frames or none, and the frames Plexus uses
// as print pages and slides are the ones with a numeric customData.plexus.order. The markerFrames setting is read each
// time a drawing opens; a toggle in this session wins over it.
import { countFrames, markersShownBySetting } from "../model/marker-frames.js";

export const id = "modes";
export const group = "Select and view";

let markersOverride = null;

export function setup(env) {
  const hideAtOpen = (ed) => {
    const want = markersOverride ?? markersShownBySetting(env.settings?.().markerFrames);
    if (want) return;
    let current;
    try { current = ed.app?.state?.frameRendering; } catch { return; }
    if (!current || typeof current !== "object" || current.enabled === false) return;
    env.setAppState(ed, { frameRendering: { ...current, enabled: false } });
  };
  return env.onEditorOpen?.(hideAtOpen) ?? (() => {});
}

export function commands(env) {
  const stateOf = (ed) => {
    try { return ed.app?.state ?? {}; } catch { return {}; }
  };
  const flag = (key, on, off) => () => {
    const ed = env.need();
    if (!ed) return;
    const next = !stateOf(ed)[key];
    if (env.setAppState(ed, { [key]: next })) env.toast(next ? on : off);
  };

  const frameFlag = (key, label) => () => {
    const ed = env.need();
    if (!ed) return;
    const current = stateOf(ed).frameRendering;
    if (!current || typeof current !== "object") return env.toast("Not available here");
    const next = !current[key];
    if (env.setAppState(ed, { frameRendering: { ...current, [key]: next } })) env.toast(`${label} ${next ? "on" : "off"}`);
  };

  const markerFrames = () => {
    const ed = env.need();
    if (!ed) return;
    const current = stateOf(ed).frameRendering;
    if (!current || typeof current !== "object") return env.toast("Not available here");
    const found = countFrames(env.all?.(ed.app) ?? []);
    if (!found.markers && !found.others) return env.toast("No frames in this drawing");
    const next = current.enabled === false;
    if (!env.setAppState(ed, { frameRendering: { ...current, enabled: next } })) return;
    markersOverride = next;
    env.toast(next ? "Frames shown" : "Frames hidden");
  };

  return [
    {
      id: "marker-frames",
      label: "Marker frames",
      keywords: ["frames", "slides", "print", "pages", "show", "hide", "markers"],
      when: "any",
      hint: "Shows or hides the frames; this session only",
      run: markerFrames,
    },
    { id: "view-mode", label: "View mode", keywords: ["read only", "present", "lock editing"], when: "any", hint: "Locks the drawing so it cannot be edited", run: flag("viewModeEnabled", "View mode on", "View mode off") },
    { id: "zen-mode", label: "Zen mode", keywords: ["focus", "hide toolbar", "distraction"], when: "any", hint: "Hides the toolbars", run: flag("zenModeEnabled", "Zen mode on", "Zen mode off") },
    { id: "grid-snap", label: "Snap to objects", keywords: ["snapping", "align", "guides"], when: "any", hint: "Turns snapping to nearby shapes on or off", run: flag("objectsSnapModeEnabled", "Snap to objects on", "Snap to objects off") },
    {
      id: "stats",
      label: "Canvas stats",
      keywords: ["statistics", "element count", "properties panel"],
      when: "any",
      hint: "Shows or hides the statistics panel",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const stats = stateOf(ed).stats;
        if (!stats || typeof stats !== "object") return env.toast("Not available here");
        env.setAppState(ed, { stats: { ...stats, open: !stats.open } });
      },
    },
    { id: "frame-names", label: "Frame names", keywords: ["frame", "titles", "show", "hide"], when: "any", hint: "Shows or hides the names above frames", run: frameFlag("name", "Frame names") },
    { id: "frame-outlines", label: "Frame outlines", keywords: ["frame", "border", "show", "hide"], when: "any", hint: "Shows or hides the borders around frames", run: frameFlag("outline", "Frame outlines") },
    { id: "frame-clip", label: "Clip frame contents", keywords: ["frame", "clipping", "crop", "overflow"], when: "any", hint: "Cuts off shapes at the edge of their frame, or not", run: frameFlag("clip", "Clip frame contents") },
  ];
}
