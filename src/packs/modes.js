// View toggles that flip one appState flag on the open drawing. No scene write, so no undo step.
export const id = "modes";
export const group = "Select and view";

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

  return [
    { id: "view-mode", label: "View mode", keywords: ["read only", "present", "lock editing"], run: flag("viewModeEnabled", "View mode on", "View mode off") },
    { id: "zen-mode", label: "Zen mode", keywords: ["focus", "hide toolbar", "distraction"], run: flag("zenModeEnabled", "Zen mode on", "Zen mode off") },
    { id: "grid-snap", label: "Snap to objects", keywords: ["snapping", "align", "guides"], run: flag("objectsSnapModeEnabled", "Snap to objects on", "Snap to objects off") },
    {
      id: "stats",
      label: "Canvas stats",
      keywords: ["statistics", "element count", "properties panel"],
      run: () => {
        const ed = env.need();
        if (!ed) return;
        const stats = stateOf(ed).stats;
        if (!stats || typeof stats !== "object") return env.toast("Not available here");
        env.setAppState(ed, { stats: { ...stats, open: !stats.open } });
      },
    },
  ];
}
