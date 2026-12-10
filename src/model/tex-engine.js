// Which renderer draws a formula: Roam's own KaTeX (host/roam-katex.js, the default) or Plexus Extras (MathJax with the
// preamble page). A renderer is { id, available(), tex2svg(tex, { display, color, fontSize, theme, ink, preamble }) }.
// color is the user's colour; theme "dark" puts every colour of the picture through the canvas filter (inkFor); ink, when
// given, is the base colour as drawn. Pure apart from the renderers it is handed.
import { checkExtras, texGate } from "./extras-compat.js";
import { inkFor } from "./tex-ink.js";

export const TEX_CHOICES = Object.freeze(["roam", "extras"]);
// Errors that come from the TeX itself: shown as they are, never retried with the other renderer.
const TEX_CODES = new Set(["TEX_ERROR", "PREAMBLE_ERROR"]);

export const isTexError = (error) => TEX_CODES.has(error?.code);
export const texChoiceOf = (value) => (value === "extras" ? "extras" : "roam");

// The formula renderer setting as the host last reported it. The extras pack points this at env.settings(), so the
// script API (which has no settings of its own) follows the same choice.
let choiceSource = null;
export function setTexChoiceSource(fn) {
  choiceSource = typeof fn === "function" ? fn : null;
  return () => { if (choiceSource === fn) choiceSource = null; };
}
export function texChoice() {
  try { return texChoiceOf(choiceSource?.()); } catch { return "roam"; }
}

// Plexus Extras as a renderer. ask: true counts an Extras whose gate is "ask" (not yet allowed) as usable, because the
// LaTeX dialog can allow it; background work (scripts, markdown images, theme redraws) never asks.
export function extrasRenderer(win, { ask = false } = {}) {
  const state = () => {
    const check = checkExtras(win);
    if (!check.ok) return { ok: false, check, gate: null };
    const gate = texGate(win);
    return { ok: gate.active || (ask && gate.mode !== "off"), check, gate };
  };
  return {
    id: "extras",
    available: () => state().ok,
    state,
    // Extras paints with one colour; it gets the final ink.
    tex2svg: (tex, { display, color, fontSize, theme, ink, preamble } = {}) => {
      const call = { display, color: ink || inkFor(color, theme), fontSize };
      if (preamble !== undefined) call.preamble = preamble;
      return win.PlexusExtras.tex2svg(tex, call);
    },
  };
}

const usable = (r) => {
  try { return !!r && typeof r.tex2svg === "function" && r.available() === true; } catch { return false; }
};

// { id, order, available(), render(tex, opts) -> { svg, renderer }, tex2svg(tex, opts) -> svg }.
// The chosen renderer when it can run, else the other one. A non-TeX failure of the first tries the second.
// prefer: a renderer id to try first when usable (a formula's stored renderer), overriding the choice.
export function texEngine({ choice = "roam", roam = null, extras = null, prefer = null } = {}) {
  const byId = { roam, extras };
  const first = prefer && usable(byId[prefer]) ? prefer : texChoiceOf(choice);
  const ids = first === "extras" ? ["extras", "roam"] : ["roam", "extras"];
  const order = ids.filter((id) => usable(byId[id]));
  const render = async (tex, opts = {}) => {
    let failure = null;
    for (const id of order) {
      try {
        const svg = await byId[id].tex2svg(tex, opts);
        return { svg: String(svg ?? ""), renderer: id };
      } catch (error) {
        if (isTexError(error)) throw error;
        failure = failure ?? error;
      }
    }
    if (failure) throw failure;
    const none = new Error("No formula renderer is available");
    none.code = "DEPENDENCY_UNAVAILABLE";
    throw none;
  };
  return {
    id: order[0] ?? null,
    order,
    available: () => order.length > 0,
    render,
    tex2svg: async (tex, opts) => (await render(tex, opts)).svg,
  };
}
