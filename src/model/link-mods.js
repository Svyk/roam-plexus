// Modifier keys for link clicks and drops. Defaults are the fixed maps Plexus always had.

export const LINK_MOD_ACTIONS = Object.freeze(["main", "sidebar", "compass", "region", "none"]);
export const DROP_MOD_ACTIONS = Object.freeze(["embed", "link", "label"]);
export const DEFAULT_LINK_MODS = Object.freeze({ shift: "sidebar", alt: "compass", meta: "none" });
export const DEFAULT_DROP_MODS = Object.freeze({ plain: "embed", shift: "label", alt: "link" });

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

export function normaliseLinkMods(map) {
  const m = map && typeof map === "object" ? map : {};
  return {
    shift: pick(m.shift, LINK_MOD_ACTIONS, DEFAULT_LINK_MODS.shift),
    alt: pick(m.alt, LINK_MOD_ACTIONS, DEFAULT_LINK_MODS.alt),
    meta: pick(m.meta, LINK_MOD_ACTIONS, DEFAULT_LINK_MODS.meta),
  };
}

export function normaliseDropMods(map) {
  const m = map && typeof map === "object" ? map : {};
  return {
    plain: pick(m.plain, DROP_MOD_ACTIONS, DEFAULT_DROP_MODS.plain),
    shift: pick(m.shift, DROP_MOD_ACTIONS, DEFAULT_DROP_MODS.shift),
    alt: pick(m.alt, DROP_MOD_ACTIONS, DEFAULT_DROP_MODS.alt),
  };
}

// The maps as the settings object holds them.
export const linkModsOf = (settings) => normaliseLinkMods({ shift: settings?.linkModShift, alt: settings?.linkModAlt, meta: settings?.linkModMeta });
export const dropModsOf = (settings) => normaliseDropMods({ plain: settings?.dropModPlain, shift: settings?.dropModShift, alt: settings?.dropModAlt });

// What a link click does: "default" (no modifier means anything), "main", "sidebar", "compass" or "region".
// Alt wins over Shift, Shift over Ctrl/Cmd. An action that cannot apply here (Compass is off, the link is no region)
// is skipped, so the next held key or the plain click decides.
export function resolveLinkClick({ shift = false, alt = false, meta = false } = {}, map, { compass = false, region = false } = {}) {
  const mods = normaliseLinkMods(map);
  for (const key of ["alt", "shift", "meta"]) {
    if (!{ shift, alt, meta }[key]) continue;
    const action = mods[key];
    if (action === "none") continue;
    if (action === "compass" && !compass) continue;
    if (action === "region" && !region) continue;
    return action;
  }
  return "default";
}

// What a drop makes: "embed", "link" or "label". Shift wins over Alt.
export function resolveDrop({ shift = false, alt = false } = {}, map) {
  const mods = normaliseDropMods(map);
  return shift ? mods.shift : alt ? mods.alt : mods.plain;
}

const VERBS = { main: "opens in the main window", sidebar: "opens in the sidebar", compass: "opens in Compass", region: "opens the region" };
const KEY_NAMES = { shift: "Shift", alt: "Alt", meta: "Ctrl/Cmd" };

// One sentence for "Link details…".
export function modifierNote(map) {
  const mods = normaliseLinkMods(map);
  const parts = ["shift", "alt", "meta"].filter((k) => mods[k] !== "none").map((k) => `${KEY_NAMES[k]} ${VERBS[mods[k]]}`);
  return parts.length ? `${parts.join(", ")}.` : "No modifier key changes where a link opens.";
}
