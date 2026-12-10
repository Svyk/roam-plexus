// Plexus Extras: a Roam Depot extension that holds the heavy pieces Plexus keeps out of its own bundle (LaTeX for now).
// It does nothing alone: Plexus finds window.PlexusExtras and calls it on an explicit command.
import { createCompanion } from "./companion.js";
import { createGate, GATE_ITEMS, itemFromMode, modeFromItem } from "./gate.js";
import { createNotice } from "./notice.js";
import { createPreamble } from "./preamble.js";
import { EXTRAS_API, EXTRAS_VERSION, TEX_VERSION } from "./version.js";

export const SETTING_LATEX = "latex-formulas";
export const SETTING_LATEX_UNTIL = "latex-formulas-until";
const READY = "plexus-extras-ready";
const GONE = "plexus-extras-gone";

const emit = (win, type) => {
  try {
    const Ctor = win.CustomEvent ?? win.Event;
    win.dispatchEvent(new Ctor(type, { detail: { versions: win.PlexusExtras?.versions ?? null } }));
  } catch (error) { console.warn("[plexus extras] event failed", type, error); }
};

// Sets window.PlexusExtras and the settings panel. Returns the teardown. Everything is injected so tests run it.
export async function installExtras({ win, doc, extensionAPI, loadRenderer = () => import("./tex-render.js"), timers } = {}) {
  const settings = extensionAPI?.settings;
  // Roam shows an unset select as blank; seed the default so the panel says "Ask each time".
  try {
    const stored = settings?.get?.(SETTING_LATEX);
    if (stored == null || stored === "") settings?.set?.(SETTING_LATEX, GATE_ITEMS[1]);
  } catch (error) { console.warn("[plexus extras] could not seed the setting", error); }
  const notice = createNotice(doc);
  const preamble = createPreamble({ roam: win.roamAlphaAPI });
  let gate = null;
  gate = createGate({
    read: () => ({ mode: modeFromItem(settings?.get?.(SETTING_LATEX)), until: Number(settings?.get?.(SETTING_LATEX_UNTIL)) || 0 }),
    write: ({ mode, until }) => {
      settings?.set?.(SETTING_LATEX, itemFromMode(mode));
      settings?.set?.(SETTING_LATEX_UNTIL, until || 0);
    },
    onChange: () => { if (!gate?.isActive()) preamble.stop(); },
    onExpire: () => notice.show("LaTeX formulas in Plexus are off again: the 30 minutes are up."),
    ...(timers ?? {}),
  }).init();
  const api = createCompanion({
    versions: { api: EXTRAS_API, extras: EXTRAS_VERSION, tex: TEX_VERSION },
    gate,
    loadRenderer,
    notice: (message) => notice.show(message),
    preamble,
  });
  try {
    await settings?.panel?.create?.({
      tabTitle: "Plexus Extras",
      settings: [{
        id: SETTING_LATEX,
        name: "LaTeX formulas",
        description: "Lets Plexus turn TeX into formula images on a drawing. Ask each time: Plexus asks the first time you insert a formula. Allow for 30 minutes: on now, then back to asking.",
        action: { type: "select", items: [...GATE_ITEMS], onChange: (item) => { api.features.tex.setMode(modeFromItem(item)); } },
      }],
    });
  } catch (error) { console.warn("[plexus extras] settings panel failed", error); }
  win.PlexusExtras = api;
  emit(win, READY);
  return () => {
    gate.dispose();
    preamble.stop();
    notice.hide();
    if (win.PlexusExtras === api) delete win.PlexusExtras;
    emit(win, GONE);
  };
}

let teardown = null;

async function onload({ extensionAPI }) {
  teardown?.();
  teardown = await installExtras({ win: window, doc: document, extensionAPI });
}

function onunload() {
  const done = teardown;
  teardown = null;
  done?.();
}

export default { onload, onunload };
