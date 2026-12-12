// Display modes of page and block embeds: title only, snippet, full, and "fit to content".
// The mode is stored on the anchor (customData.plexus.embedMode). Pure logic lives in src/model/embed-modes.js.
import { bump, replaceById } from "../model/elements.js";
import { embedCards, fitHeightPatch, modePatches } from "../model/embed-modes.js";
import { activeEmbedOverlay } from "../view/embeds.js";

export const id = "embedview";
export const group = "Embeds";

const WHEN_CARD = { min: 1, types: ["rectangle"], match: (el) => embedCards([el]).length === 1 };

function makeRunners(env) {
  const need = () => {
    const ed = env.need();
    if (!ed) return null;
    const list = embedCards(env.selected(ed.app, { groups: false, boundText: false }));
    if (!list.length) { env.toast("Select a page or block embed first"); return null; }
    const free = list.filter((el) => !el.locked);
    if (!free.length) { env.toast("That embed is locked"); return null; }
    return { ed, list: free };
  };

  const runMode = (mode) => () => {
    const got = need();
    if (!got) return;
    const patches = modePatches(got.list, mode);
    if (!patches.size) return env.toast("Already showing that");
    env.apply(got.ed, "Embed display", (current) => replaceById(current, new Map(current.filter((el) => patches.has(el.id)).map((el) => [el.id, bump(el, patches.get(el.id))]))), { select: got.list.map((el) => el.id) });
  };

  // One measurement per card after it painted, then one write for all of them.
  const runFit = () => {
    const got = need();
    if (!got) return;
    const overlay = env.embedOverlay?.() ?? activeEmbedOverlay();
    const patches = new Map();
    let waiting = 0;
    for (const el of got.list) {
      const measured = overlay?.measure?.(el.id) ?? null;
      if (measured == null) { waiting += 1; continue; }
      const patch = fitHeightPatch(el, measured);
      if (patch) patches.set(el.id, patch);
    }
    if (!patches.size) return env.toast(waiting ? "The embed is still loading" : "Already fits");
    env.apply(got.ed, "Fit embed to content", (current) => replaceById(current, new Map(current.filter((el) => patches.has(el.id)).map((el) => [el.id, bump(el, patches.get(el.id))]))), { select: got.list.map((el) => el.id) });
  };

  return { title: runMode("title"), snippet: runMode("snippet"), full: runMode("full"), fit: runFit };
}

export function commands(env) {
  const r = makeRunners(env);
  return [
    { id: "show-title", label: "Embed: show title only", keywords: ["embed", "one line", "collapse", "page", "block"], when: WHEN_CARD, hint: "Shows one line of the page or block", run: r.title },
    { id: "show-snippet", label: "Embed: show snippet", keywords: ["embed", "preview", "short", "page", "block"], when: WHEN_CARD, hint: "Shows the title and the first lines of text", run: r.snippet },
    { id: "show-full", label: "Embed: show full", keywords: ["embed", "expand", "children", "page", "block"], when: WHEN_CARD, hint: "Shows the whole embed with its child blocks", run: r.full },
    { id: "fit-content", label: "Embed: fit to content", keywords: ["embed", "height", "resize", "shrink", "grow"], when: WHEN_CARD, hint: "Sets the embed height to what its content needs", run: r.fit },
  ];
}
