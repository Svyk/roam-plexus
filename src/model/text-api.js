import { wrapLines } from "./mindmap.js";
import { computeBoundTextPosition } from "./arrange.js";

// Text sizing for the script API. Pure. `measure(text, fontSize)` is the host's Excalifont measurer; other families
// are estimated, as the builder does.
const LINE_HEIGHT = 1.25;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const positive = (v, fallback) => (isNum(v) && v > 0 ? v : fallback);

const measurer = (measure, fontSize, family) => (s) => (family === 5 && typeof measure === "function" ? measure(s, fontSize) : String(s).length * 0.6 * fontSize);

// { width, height, lines } of the text as it stands (line breaks kept). Width is the widest line, rounded up.
export function measureTextBlock(text, { fontSize = 20, fontFamily = 5, lineHeight = LINE_HEIGHT } = {}, measure = null) {
  const size = positive(fontSize, 20);
  const lh = positive(lineHeight, LINE_HEIGHT);
  const m = measurer(measure, size, fontFamily);
  const lines = String(text ?? "").split("\n");
  let w = 0;
  for (const line of lines) w = Math.max(w, m(line));
  const width = Math.ceil(w);
  return { width: isNum(width) ? width : 0, height: lines.length * size * lh, lines };
}

// The text with line breaks inserted so no line is wider than maxWidth (a word longer than that is split).
export function wrapTextTo(text, maxWidth, { fontSize = 20, fontFamily = 5 } = {}, measure = null) {
  const size = positive(fontSize, 20);
  if (!isNum(maxWidth) || maxWidth <= 0) return String(text ?? "");
  return wrapLines(String(text ?? ""), maxWidth, measurer(measure, size, fontFamily)).join("\n");
}

// A copy of a text element with width and height recomputed from its text (and wrapped to maxWidth when given). With
// its container, the copy is also moved to its place inside it. The version grows so Excalidraw notices the change.
export function refreshTextSize(element, { measure = null, maxWidth = null, container = null, now = Date.now() } = {}) {
  if (!element || element.type !== "text") return null;
  const raw = typeof element.originalText === "string" ? element.originalText : String(element.text ?? "");
  const text = isNum(maxWidth) && maxWidth > 0 ? wrapTextTo(raw, maxWidth, element, measure) : raw;
  const size = measureTextBlock(text, element, measure);
  const out = { ...element, text, originalText: raw, width: size.width, height: size.height, version: (element.version || 0) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: now };
  if (container) {
    const spot = computeBoundTextPosition(container, out);
    if (spot && isNum(spot.x) && isNum(spot.y)) Object.assign(out, { x: spot.x, y: spot.y });
  }
  return out;
}
