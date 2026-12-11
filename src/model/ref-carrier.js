// The "Refs in drawing" component on a drawing block. Roam writes the words of the drawing's text elements into the
// block as {{-: Text elements in drawing: ...}}, and the [[links]] and ((refs)) in it become the drawing block's
// :block/refs, which is what gives a page or block its Linked Reference. A text that shows a block's words (or a page
// with its brackets hidden) no longer holds the ref in its words, so Plexus adds one more component after Roam's:
// {{-: Refs in drawing: ((uid)) [[Page]]}}. Roam rewrites only the component right after {{[[excalidraw]]}}, so this
// one stays. The pages named by hidden tags (#page or [[Page]], never drawn) ride in the same component. Pure.
import { stampedShapeUids } from "./library-usage.js";
import { hiddenRefs } from "./raw-text.js";
import { tagPages } from "./tag-tools.js";
import { findTokens } from "./tokens.js";

export const CARRIER_LABEL = "Refs in drawing:";
const CARRIER_RE = /[ \t]*\{\{-: Refs in drawing:[^{}]*\}\}/g;
const DRAWING_RE = /^\s*(\{\{\[\[excalidraw\]\]\}\}|\{\{excalidraw\}\})/;
const REF_RE = /^(\(\([A-Za-z0-9_-]{9}\)\)|\[\[[^{}\n]+\]\])$/;

export const isDrawingBlock = (string) => DRAWING_RE.test(String(string ?? ""));

// The refs the carrier of `string` holds, in order.
export function carrierRefs(string) {
  const out = [];
  for (const m of String(string ?? "").matchAll(CARRIER_RE)) {
    const body = m[0].replace(/^[ \t]*\{\{-: Refs in drawing:/, "").replace(/\}\}$/, "");
    for (const t of findTokens(body)) {
      const part = t.kind === "block" ? `((${t.uid}))` : `[[${t.title}]]`;
      if (!out.includes(part)) out.push(part);
    }
  }
  return out;
}

// The refs a drawing's carrier holds: refs its texts show as words, pages its hidden tags name, graph-library shape blocks placed in it, and bound shape blocks.
export function drawingCarrierRefs(elements) {
  const out = hiddenRefs(elements);
  for (const page of tagPages(elements)) {
    const ref = `[[${page}]]`;
    if (!out.includes(ref)) out.push(ref);
  }
  for (const uid of stampedShapeUids(elements)) {
    const ref = `((${uid}))`;
    if (!out.includes(ref)) out.push(ref);
  }
  for (const el of Array.isArray(elements) ? elements : []) {
    if (!el || el.isDeleted) continue;
    const uid = el.customData?.plexusBind?.uid;
    if (typeof uid !== "string") continue;
    const ref = `((${uid}))`;
    if (REF_RE.test(ref) && !out.includes(ref)) out.push(ref);
  }
  return out;
}

// The component for `refs`, or "" when there is none to carry.
export function carrierText(refs) {
  const list = [];
  for (const r of refs ?? []) if (typeof r === "string" && REF_RE.test(r) && !list.includes(r)) list.push(r);
  return list.length ? `{{-: ${CARRIER_LABEL} ${list.join(" ")}}}` : "";
}

// The drawing block string with exactly one carrier for `refs` at its end (none when `refs` is empty). The same string
// back when it already carries those refs in that order, and null when `string` is not a drawing block.
export function withRefCarrier(string, refs) {
  const s = String(string ?? "");
  if (!isDrawingBlock(s)) return null;
  const tail = carrierText(refs);
  const base = s.replace(CARRIER_RE, "").replace(/[ \t]+$/, "");
  const next = tail ? `${base} ${tail}` : base;
  return next === s ? s : next;
}
