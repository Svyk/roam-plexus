// Mind-map decorations: an icon from the icon set, or an emoji, drawn at the left of a node. The choice sits in the node's
// marker (`deco`), so it moves, folds and copies with the node. Pure: no DOM, no Roam calls.
import { ICONS } from "./icon-set.js";
import { fnv1a } from "./hash.js";

export const DECO_SIZE = 20;
export const DECO_INSET = 4;
// Extra node width that keeps room for the decoration on the left; the text stays centred, so the right gets as much.
export const DECO_EXTRA = 28;
export const EMOJI_MAX = 8;

const byName = new Map(ICONS.map((i) => [i.n, i]));
export const iconByName = (name) => byName.get(name) ?? null;

/** `{k: "icon", v: name}` or `{k: "emoji", v: text}` from stored data, or null. */
export function sanitizeDeco(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.k === "icon" && typeof raw.v === "string" && byName.has(raw.v)) return { k: "icon", v: raw.v };
  if (raw.k === "emoji" && typeof raw.v === "string") {
    const text = raw.v.trim();
    const n = Array.from(text).length;
    if (n >= 1 && n <= EMOJI_MAX && !/[\s<>&"]/.test(text)) return { k: "emoji", v: text };
  }
  return null;
}

/** File id of an icon image. Same name, same id, so a drawing holds each icon file once. */
export const decoFileId = (name) => `pmmico${fnv1a(String(name))}`;

/** Where the decoration sits for a node rect: a DECO_SIZE square at the left, centred top to bottom. */
export function decoRect(rect) {
  return { x: rect.x + DECO_INSET, y: rect.y + (rect.height - DECO_SIZE) / 2, width: DECO_SIZE, height: DECO_SIZE };
}

export const BORDERS = Object.freeze({
  default: Object.freeze({ strokeWidth: 2, strokeColor: "#1e1e1e" }),
  none: Object.freeze({ strokeColor: "transparent" }),
  thin: Object.freeze({ strokeWidth: 1, strokeColor: "#1e1e1e" }),
  thick: Object.freeze({ strokeWidth: 4, strokeColor: "#1e1e1e" }),
});

/** Carried marker fields of a node: what a copy of the node keeps. */
const CARRY = ["textColor", "border", "unboxed", "boxFill", "boxStroke", "deco", "embed"];

export function carryFields(mm) {
  const out = {};
  if (!mm || typeof mm !== "object") return out;
  for (const k of CARRY) if (mm[k] !== undefined) out[k] = mm[k];
  if (out.deco !== undefined) {
    const d = sanitizeDeco(out.deco);
    if (d) out.deco = d; else delete out.deco;
  }
  return out;
}
