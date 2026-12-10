import { displayText } from "./link-marks.js";

// An exported SVG with the brackets of page references dropped from its text, for the exports that cannot take
// altered elements (Excalidraw draws them from the live scene). Only the text inside <text> elements is touched; the
// drawing and its saved text are not. Anything but brackets "hide" returns the markup as is, byte for byte.
export function displaySvg(svg, { brackets = "show" } = {}) {
  if (brackets !== "hide" || typeof svg !== "string" || !svg.includes("[[")) return svg;
  return svg.replace(/(<text\b[^>]*>)([\s\S]*?)(<\/text>)/g, (all, open, inner, close) => {
    if (!inner.includes("[[")) return all;
    const shown = inner.replace(/(^|>)([^<>]+)(?=<|$)/g, (m, lead, text) => lead + displayText(text, { brackets }));
    return open + shown + close;
  });
}
