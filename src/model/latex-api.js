// The script API's door to formulas: RoamPlexus.latex.toSvg and scene.addLatex. Formulas draw through the effective
// renderer (Roam's own KaTeX by default, Plexus Extras when chosen and allowed; see tex-engine.js). A script never gets a
// permission prompt: when neither renderer can run, the call rejects with DEPENDENCY_UNAVAILABLE.
import { DEPENDENCY_HINT, checkExtras, extrasProblem, texGate } from "./extras-compat.js";
import { readTexForm, svgSize } from "./extras-tex.js";
import { extrasRenderer, isTexError, texChoice, texEngine } from "./tex-engine.js";

export const DEPENDENCY_UNAVAILABLE = "DEPENDENCY_UNAVAILABLE";

const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);

function coded(code, message, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

// Why Plexus Extras cannot draw right now (DEPENDENCY_UNAVAILABLE), or null when it can. Never opens UI.
function extrasBlocker(win) {
  const check = checkExtras(win);
  if (!check.ok) return coded(DEPENDENCY_UNAVAILABLE, `${extrasProblem(check)} ${DEPENDENCY_HINT}`.trim(), { reason: check.reason });
  const gate = texGate(win);
  if (!gate.active) {
    return coded(DEPENDENCY_UNAVAILABLE, gate.mode === "off"
      ? "LaTeX formulas are off. Turn them on in Roam Settings, Plexus Extras, LaTeX formulas"
      : "LaTeX formulas are not allowed yet. Allow them in Roam Settings, Plexus Extras, LaTeX formulas", { reason: gate.mode === "off" ? "off" : "not-allowed" });
  }
  return null;
}

// The Extras object when LaTeX can be used through it right now; throws a DEPENDENCY_UNAVAILABLE error otherwise.
export function latexExtras(win) {
  const blocked = extrasBlocker(win);
  if (blocked) throw blocked;
  return win.PlexusExtras;
}

// The renderer a script, a markdown image or a theme redraw uses (never asks). roam: Roam's renderer object
// (host/roam-katex.js); choice: the Formula renderer setting; prefer: a formula's stored renderer.
export function latexEngine(win, { roam = null, choice = texChoice(), prefer = null } = {}) {
  return texEngine({ choice, roam, extras: extrasRenderer(win), prefer });
}

// The DEPENDENCY_UNAVAILABLE error when neither renderer can run.
export function noRenderer(win) {
  const extras = extrasBlocker(win);
  const reason = extras?.reason ?? "missing";
  return coded(DEPENDENCY_UNAVAILABLE, `Roam's formula renderer is not available here. ${extras ? extras.message : ""}`.trim(), { reason });
}

// opts: { display = true, size, color, preamble } (preamble: a string, false for none, left out for the page).
// Returns the form (validated, clamped) the formula is drawn with.
export function latexForm(tex, opts) {
  if (typeof tex !== "string") throw new Error("tex must be a string");
  const o = opts === undefined || opts === null ? {} : opts;
  if (!isPlain(o)) throw new Error("options must be an object");
  if (o.display !== undefined && typeof o.display !== "boolean") throw new Error("display must be true or false");
  if (o.size !== undefined && !(typeof o.size === "number" && Number.isFinite(o.size))) throw new Error("size must be a number");
  if (o.color !== undefined && typeof o.color !== "string") throw new Error("color must be a colour string");
  if (o.preamble !== undefined && typeof o.preamble !== "string" && o.preamble !== false) throw new Error("preamble must be a string or false");
  const form = readTexForm({ tex, display: o.display ?? true, fontSize: o.size ?? 20, color: o.color });
  if (form.error) throw new Error(form.error);
  return form;
}

// { svg, width, height, form, renderer } for a formula, or a coded error: DEPENDENCY_UNAVAILABLE, or the renderer's own
// TEX_ERROR, PREAMBLE_ERROR and RENDER_FAILED. deps: { roam, choice, theme } (theme: the canvas theme to draw for).
export async function latexToSvg(win, tex, opts, { roam = null, choice = texChoice(), theme = "light" } = {}) {
  const form = latexForm(tex, opts);
  const engine = latexEngine(win, { roam, choice });
  if (!engine.available()) throw noRenderer(win);
  const call = { display: form.display, color: form.color, fontSize: form.fontSize, theme };
  if (opts && opts.preamble !== undefined) call.preamble = opts.preamble;
  let got;
  try {
    got = await engine.render(form.tex, call);
  } catch (error) {
    if (isTexError(error)) throw coded(error.code, String(error.message || error));
    if (["FEATURE_OFF", "RENDERER_FAILED", DEPENDENCY_UNAVAILABLE].includes(error?.code)) throw coded(DEPENDENCY_UNAVAILABLE, String(error.message || error), { reason: error.code });
    throw coded(error?.code || "RENDER_FAILED", String(error?.message || error || "Could not draw that formula"));
  }
  const size = svgSize(got.svg);
  if (!size) throw coded("RENDER_FAILED", "Could not draw that formula");
  return { svg: got.svg, width: size.width, height: size.height, form, renderer: got.renderer };
}
