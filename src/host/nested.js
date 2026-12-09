// The drawings a saved drawing shows inside itself (its block-embed cards that point at a drawing block).
// host.drawing(uid) reads the saved scene; host.pullBlock(uid) tells whether a block is a drawing.
import { embedAnchors, parseEmbedRef } from "../model/embeds.js";
import { isDrawingString } from "../model/nesting.js";

export function nestedDrawingUids(host, uid) {
  const out = [];
  const seen = new Set();
  let elements = [];
  try { elements = host.drawing?.(uid)?.elements ?? []; } catch { return out; }
  for (const el of embedAnchors(elements)) {
    const target = parseEmbedRef(el.customData.plexus.embed);
    if (target?.kind !== "block" || !target.uid || seen.has(target.uid)) continue;
    seen.add(target.uid);
    let string = "";
    try { string = host.pullBlock?.(target.uid)?.string ?? ""; } catch { string = ""; }
    if (isDrawingString(string)) out.push(target.uid);
  }
  return out;
}
