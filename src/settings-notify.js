import { SETTING_IDS } from "./settings.js";

// Roam Depot's settings panel reports "something changed" without saying what. This keeps the last settings it saw and
// calls notify(key, value) for each setting of Plexus whose value differs now, so the packs hear a change made there the
// way they hear one made through Plexus's own dialog.
export function createSettingsNotifier({ read, notify }) {
  const keys = Object.keys(SETTING_IDS);
  const snap = (state) => {
    const out = new Map();
    for (const key of keys) {
      try { out.set(key, JSON.stringify(state?.[key]) ?? "undefined"); } catch { out.set(key, "unreadable"); }
    }
    return out;
  };
  let last = snap(read());
  return function changed() {
    const state = read();
    const next = snap(state);
    const out = [];
    for (const key of keys) {
      if (next.get(key) === last.get(key)) continue;
      out.push(key);
      try { notify(key, state[key]); } catch (error) { console.warn("[plexus] settings notify failed", key, error); }
    }
    last = next;
    return out;
  };
}

// Stored id ("link-brackets") -> the key the packs listen for ("linkBrackets"); other ids pass through.
const KEY_OF = new Map(Object.entries(SETTING_IDS).map(([key, id]) => [id, key]));
export const settingKey = (id) => KEY_OF.get(id) ?? id;
