// TODO and DONE macros as checkbox glyphs in canvas text. Display only: the block keeps its macro, and text that
// carries a glyph maps back to the macro (stripTaskGlyph) before anything is written to a block.
export const GLYPH_TODO = "☐";
export const GLYPH_DONE = "☑";

const MACRO_RE = /\{\{(?:\[\[)?(TODO|DONE)(?:\]\])?\}\}/g;
const CODE_RE = /```[\s\S]*?```|`[^`\n]*`/g;

const glyphOf = (state) => (state === "DONE" ? GLYPH_DONE : GLYPH_TODO);

// The text with {{[[TODO]]}} / {{[[DONE]]}} (and {{TODO}} / {{DONE}}) shown as a checkbox glyph. Code spans stay as
// written. Text without a macro is returned unchanged, so running it twice changes nothing.
export function taskGlyphs(text) {
  const s = typeof text === "string" ? text : "";
  if (!s.includes("{{")) return s;
  let out = "";
  let at = 0;
  const swap = (part) => part.replace(MACRO_RE, (_, state) => glyphOf(state));
  for (const m of s.matchAll(CODE_RE)) {
    out += swap(s.slice(at, m.index)) + m[0];
    at = m.index + m[0].length;
  }
  return out + swap(s.slice(at));
}

// Canvas text read back for a block write: one leading glyph (and the space after it) is dropped. The block's own
// macro is kept by the writer, so a glyph never reaches the graph.
export function stripTaskGlyph(text) {
  const s = typeof text === "string" ? text : "";
  return s.startsWith(GLYPH_TODO) || s.startsWith(GLYPH_DONE) ? s.slice(1).replace(/^ /, "") : s;
}
