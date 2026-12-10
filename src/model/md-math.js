// Formulas inside markdown images. The effective formula renderer (Roam's KaTeX or Plexus Extras, see tex-engine.js) draws
// each one (tex2svg) once; the result is cached by formula, size and paint, so a redraw is synchronous. The cache holds
// failures too, so a bad formula is not retried on every redraw.
// paint is a colour string, or { color, theme, ink }: the image's text colour, the canvas theme, and the base ink.
import { svgSize } from "./extras-tex.js";

export const MATH_CACHE_CAP = 500;

const paintOf = (paint) => (paint && typeof paint === "object" ? paint : { color: paint });
const paintKey = (paint) => {
  const p = paintOf(paint);
  return `${p.color ?? ""}${p.theme === "dark" ? "|dark" : ""}${p.ink ? `|${p.ink}` : ""}`;
};

export const mathKey = (tex, display, size, paint) => `${display ? 1 : 0}\u0000${size}\u0000${paintKey(paint)}\u0000${tex}`;

export function createMathCache({ cap = MATH_CACHE_CAP } = {}) {
  const map = new Map();
  return {
    get: (key) => map.get(key),
    has: (key) => map.has(key),
    set(key, value) {
      if (map.size >= cap && !map.has(key)) map.delete(map.keys().next().value);
      map.set(key, value);
    },
    clear: () => map.clear(),
    get size() { return map.size; },
  };
}

// The lookup renderBlockSvg takes: a cached drawing, or null so the formula stays text.
export const mathLookup = (cache, paint) => (tex, { display, size }) => {
  const hit = cache.get(mathKey(tex, display, size, paint));
  return hit && !hit.error ? hit : null;
};

export const pendingMath = (formulas, cache, paint) => (formulas ?? []).filter((f) => !cache.has(mathKey(f.tex, f.display, f.size, paint)));

// Draws every formula not cached yet. renderer: anything with tex2svg (window.PlexusExtras, Roam's renderer, or a
// tex-engine), already checked. Never throws.
export async function renderMath(renderer, formulas, cache, paint) {
  const todo = pendingMath(formulas, cache, paint);
  const p = paintOf(paint);
  await Promise.all(todo.map(async (f) => {
    const key = mathKey(f.tex, f.display, f.size, paint);
    try {
      const opts = { display: !!f.display, color: p.color, fontSize: f.size };
      if (p.theme === "dark") opts.theme = "dark";
      if (p.ink) opts.ink = p.ink;
      const svg = await renderer.tex2svg(f.tex, opts);
      const size = svgSize(svg);
      cache.set(key, size ? { svg: String(svg), width: size.width, height: size.height } : { error: "size" });
    } catch (error) {
      cache.set(key, { error: String(error?.message || error || "failed") });
    }
  }));
  return todo.length;
}

// A suffix for the change hash: "" with no formulas, "m" once every formula was tried with a renderer, "-" before that.
// An image drawn while no renderer could run therefore redraws once one can.
export function mathMark(formulas, cache, paint, available) {
  if (!formulas?.length) return "";
  return available && !pendingMath(formulas, cache, paint).length ? "m" : "-";
}
