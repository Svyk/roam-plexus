// Sending a region to a page: the block that goes on the page and the relation word in front of it.
import { formatRoamDate } from "./mm-task.js";

const MAX_VERB = 40;
const BAD_VERB = /\[\[|\]\]|\(\(|\)\)|#|[\r\n]/;

/** A relation word cleaned up: trimmed, no trailing `::`, single spaces, at most 40 characters. "" for none, null when refused. */
export function normaliseVerb(raw) {
  const text = String(raw ?? "");
  if (BAD_VERB.test(text)) return null;
  const clean = text.trim().replace(/(?:\s*::)+$/, "").replace(/\s+/g, " ").trim();
  if (clean.includes("::")) return null;
  return clean.slice(0, MAX_VERB).trim();
}

/** The one block string: `verb:: ((uid)) [[December 12th, 2026]]`, or without the verb. The date keeps it from being a bare ref. */
export function sendRegionString({ regionUid, verb = "", date = new Date() } = {}) {
  const day = formatRoamDate(date);
  if (!regionUid || !day) return null;
  const body = `((${regionUid})) [[${day}]]`;
  return verb ? `${verb}:: ${body}` : body;
}

/** True when a top-level child of the page already sends this region with this verb. */
export function alreadySent(children, regionUid, verb = "") {
  const ref = `((${regionUid}))`;
  const want = verb.toLowerCase();
  for (const child of Array.isArray(children) ? children : []) {
    const s = String(child?.string ?? "");
    if (!s.includes(ref)) continue;
    const m = /^\s*([^:\n]*?)::\s/.exec(s);
    const have = m ? (normaliseVerb(m[1]) ?? "").toLowerCase() : "";
    if (have === want) return true;
  }
  return false;
}
