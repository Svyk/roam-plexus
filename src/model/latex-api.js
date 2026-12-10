// The script API's door to Plexus Extras: RoamPlexus.latex.toSvg and scene.addLatex. A script never gets a permission
// prompt: when Extras is missing, too old, failed or not allowed, the call rejects with DEPENDENCY_UNAVAILABLE.
import { DEPENDENCY_HINT, checkExtras, extrasProblem, texGate } from "./extras-compat.js";
import { readTexForm, svgSize } from "./extras-tex.js";

export const DEPENDENCY_UNAVAILABLE = "DEPENDENCY_UNAVAILABLE";

const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);

function coded(code, message, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

// The Extras object when LaTeX can be used right now; throws a DEPENDENCY_UNAVAILABLE error otherwise. Never opens UI.
export function latexExtras(win) {
  const check = checkExtras(win);
  if (!check.ok) throw coded(DEPENDENCY_UNAVAILABLE, `${extrasProblem(check)} ${DEPENDENCY_HINT}`.trim(), { reason: check.reason });
  const gate = texGate(win);
  if (!gate.active) {
    throw coded(DEPENDENCY_UNAVAILABLE, gate.mode === "off"
      ? "LaTeX formulas are off. Turn them on in Roam Settings, Plexus Extras, LaTeX formulas"
      : "LaTeX formulas are not allowed yet. Allow them in Roam Settings, Plexus Extras, LaTeX formulas", { reason: gate.mode === "off" ? "off" : "not-allowed" });
  }
  return win.PlexusExtras;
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

// { svg, width, height } for a formula, or a coded error: DEPENDENCY_UNAVAILABLE, or the renderer's own TEX_ERROR,
// PREAMBLE_ERROR and RENDER_FAILED.
export async function latexToSvg(win, tex, opts) {
  const form = latexForm(tex, opts);
  const extras = latexExtras(win);
  const call = { display: form.display, color: form.color, fontSize: form.fontSize };
  if (opts && opts.preamble !== undefined) call.preamble = opts.preamble;
  let svg;
  try {
    svg = await extras.tex2svg(form.tex, call);
  } catch (error) {
    if (error?.code === "FEATURE_OFF" || error?.code === "RENDERER_FAILED") throw coded(DEPENDENCY_UNAVAILABLE, String(error.message || error), { reason: error.code });
    throw coded(error?.code || "RENDER_FAILED", String(error?.message || error || "Could not draw that formula"));
  }
  const size = svgSize(svg);
  if (!size) throw coded("RENDER_FAILED", "Could not draw that formula");
  return { svg, width: size.width, height: size.height, form };
}
