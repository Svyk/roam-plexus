import { serializeRegion } from "./region.js";

// Lens Keep writes the kept view into the graph: a region block for the padding, and the embed block pointing at it.

const HEAD_RE = /^\s*(\{\{\[\[plexus-region\]\]:[^}]*\}\})/;
const CAPTION_PAD_RE = /\s*\(padding \d+\)$/;
const UID_RE = /^[A-Za-z0-9_-]+$/;
const OVERRIDE_FIELDS = ["mode", "caption", "size", "align", "bare", "pad", "show", "frame", "vpad", "w"];
const CARRY_FIELDS = ["mode", "caption", "size", "align", "bare", "pad", "w", "h"];

// The `{{[[plexus-region]]: ...}}` part of a region block, tokens separated by single spaces; null for any other string.
export function regionHead(string) {
  const m = HEAD_RE.exec(typeof string === "string" ? string : "");
  return m ? m[1].replace(/\s+/g, " ") : null;
}

// The caption of the kept region: the shown region's caption plus " (padding N)", or "Padding N" when it had none.
// A padding note from an earlier Keep is replaced, not stacked.
export function keepCaption(caption, vpad) {
  const base = String(caption ?? "").replace(/\s+/g, " ").trim().replace(CAPTION_PAD_RE, "").trim();
  const bare = /^Padding \d+$/.test(base) ? "" : base;
  return bare ? `${bare} (padding ${vpad})` : `Padding ${vpad}`;
}

// { string, head, caption } of the region block that keeps `shown` at padding vpad; null when it cannot be written.
export function keptRegion({ shown, vpad } = {}) {
  if (!shown || !Number.isInteger(vpad) || vpad < 0) return null;
  const caption = keepCaption(shown.caption, vpad);
  try {
    const string = serializeRegion({ ...shown, pad: vpad, caption });
    return { string, head: regionHead(string), caption };
  } catch {
    return null;
  }
}

// The child (of [{ uid, string }]) whose head is `head`, or null.
export function findByHead(children, head) {
  if (!head) return null;
  for (const child of Array.isArray(children) ? children : []) {
    if (regionHead(child?.string) === head) return child;
  }
  return null;
}

// Every ((from)) in the string becomes ((to)); null when the string holds no ((from)).
export function swapRef(string, from, to) {
  if (typeof string !== "string" || !UID_RE.test(String(from)) || !UID_RE.test(String(to))) return null;
  const needle = `((${from}))`;
  if (!string.includes(needle)) return null;
  return string.split(needle).join(`((${to}))`);
}

// The display choices that move with the embed to its new region (everything but show, frame and vpad), or null.
export function carryPatch(entry) {
  const patch = {};
  for (const field of CARRY_FIELDS) if (entry?.[field] != null) patch[field] = entry[field];
  return Object.keys(patch).length ? patch : null;
}

// A patch that sets every field the entry has and removes the rest; no entry removes the key.
export function fullPatch(entry) {
  const patch = {};
  for (const field of OVERRIDE_FIELDS) patch[field] = entry?.[field] ?? null;
  if (entry?.w != null || entry?.h != null) patch.h = entry?.h ?? null;
  return patch;
}
