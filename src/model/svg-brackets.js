import { displayText } from "./link-marks.js";
import { rawLines } from "./raw-text.js";

// An exported SVG with the brackets of page references dropped from its text, for scenes that still hold [[Page]] in
// their text (saved before brackets were hidden in the scene, or kept with "show"). Only the text inside <text>
// elements is touched; the drawing and its saved text are not. Anything but brackets "hide" returns the markup as is,
// byte for byte.
export function displaySvg(svg, { brackets = "show" } = {}) {
  if (brackets !== "hide" || typeof svg !== "string" || !svg.includes("[[")) return svg;
  return svg.replace(/(<text\b[^>]*>)([\s\S]*?)(<\/text>)/g, (all, open, inner, close) => {
    if (!inner.includes("[[")) return all;
    const shown = inner.replace(/(^|>)([^<>]+)(?=<|$)/g, (m, lead, text) => lead + displayText(text, { brackets }));
    return open + shown + close;
  });
}

const escapeXml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The other way round: an SVG exported from a scene whose text is shown without brackets, with the words as written
// put back line by line (brackets "show" asked of a drawing in "hide"). `elements` are the exported text elements;
// only lines of those that are hidden are touched, and the same markup comes back when none is.
export function shownSvg(svg, elements) {
  if (typeof svg !== "string" || !Array.isArray(elements)) return svg;
  const lines = new Map();
  for (const el of elements) {
    for (const line of rawLines(el) ?? []) {
      if (line.raw === line.shown) continue;
      const key = escapeXml(line.shown);
      if (!lines.has(key)) lines.set(key, escapeXml(line.raw));
    }
  }
  if (!lines.size) return svg;
  return svg.replace(/(<text\b[^>]*>)([\s\S]*?)(<\/text>)/g, (all, open, inner, close) => {
    const shown = inner.replace(/(^|>)([^<>]+)(?=<|$)/g, (m, lead, text) => lead + (lines.get(text) ?? text));
    return shown === inner ? all : open + shown + close;
  });
}
