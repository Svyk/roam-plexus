// The fronts that have a back, in reading order: cards inside frames first (frames in their own reading order), then
// the rest, each group in rows top to bottom, left to right. Used by "Include backs" exports and by the study and
// "backs to outline" commands, so all of them number cards the same way. Pure.
import { boundTextOf } from "./elements.js";
import { badgeCandidates, backOf } from "./flip-card.js";
import { readingOrder as frameOrder } from "./frame-tools.js";
import { parseEmbedRef } from "./embeds.js";
import { liveElements } from "./scene.js";
import { cleanBackString } from "./back-text.js";
import { attrPlain } from "./back-attrs.js";
import { drawingNameOf, isDrawingString } from "./nesting.js";

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// Rows: an item joins the row when its vertical centre lies within half the smaller height of the row's first item.
function rows(items) {
  const byTop = [...items].sort((a, b) => num(a.el.y) - num(b.el.y) || num(a.el.x) - num(b.el.x) || String(a.id).localeCompare(String(b.id)));
  const out = [];
  let row = [];
  let anchor = null;
  const cy = (el) => num(el.y) + Math.abs(num(el.height)) / 2;
  const h = (el) => Math.abs(num(el.height));
  const flush = () => {
    row.sort((a, b) => num(a.el.x) - num(b.el.x) || num(a.el.y) - num(b.el.y));
    out.push(...row);
    row = [];
  };
  for (const it of byTop) {
    if (anchor && Math.abs(cy(it.el) - cy(anchor.el)) <= 0.5 * Math.min(h(it.el), h(anchor.el))) { row.push(it); continue; }
    flush();
    anchor = it;
    row.push(it);
  }
  flush();
  return out;
}

// A short label for a front: its own or bound text, an embed card's block text (or its ref), else the element type.
// pull(uid) -> { string } reads the block of an embedded block card; without it the label is the ref.
export function frontLabel(elements, el, max = 60, { pull = null } = {}) {
  if (!el) return "";
  const embed = typeof el.customData?.plexus?.embed === "string" ? parseEmbedRef(el.customData.plexus.embed) : null;
  const text = el.type === "text" ? el.text : boundTextOf(Array.isArray(elements) ? elements : [], el)?.text;
  let label = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!label && embed) {
    label = embed.kind === "page" ? embed.title : embed.ref ?? "";
    if (embed.kind === "block" && typeof pull === "function") {
      let got = "";
      try {
        const block = pull(embed.uid);
        if (isDrawingString(block?.string)) got = drawingNameOf(block?.children) || "Drawing";
        else got = cleanBackString(attrPlain(block?.string), pull).replace(/\s+/g, " ").trim();
      } catch { got = ""; }
      if (got) label = got;
    }
  }
  // A shape with no words of its own that links to a nested drawing reads as that drawing's name.
  if (!label && !embed && typeof pull === "function") {
    try {
      const back = backOf(elements, el, { pull });
      if (back?.kind === "drawing") label = drawingNameOf(pull(back.uid)?.children) || "Drawing";
    } catch { /* keep the type label */ }
  }
  if (!label) label = el.type === "image" ? "Image" : el.type === "frame" ? String(el.name ?? "Frame") : "Shape";
  return label.length > max ? `${label.slice(0, max - 1)}…` : label;
}

// [{ id, el, back, label, n }] with n from 1. Page cards (back kind "refs") are included when withRefs is true.
export function cardOrder(elements, { withRefs = false, pull = null } = {}) {
  const all = Array.isArray(elements) ? elements : [];
  const live = liveElements(all);
  const byId = new Map(live.map((el) => [el.id, el]));
  const picked = new Map();
  for (const c of badgeCandidates(all, { pull })) {
    const el = byId.get(c.id);
    if (el) picked.set(el.id, { id: el.id, el, back: backOf(all, el, { pull }) });
  }
  if (withRefs) {
    for (const el of live) {
      if (picked.has(el.id)) continue;
      const back = backOf(all, el, { pull });
      if (back?.kind === "refs") picked.set(el.id, { id: el.id, el, back });
    }
  }
  const items = [...picked.values()];
  const frames = frameOrder(live.filter((el) => el.type === "frame" || el.type === "magicframe"));
  const out = [];
  const used = new Set();
  for (const frame of frames) {
    const inside = items.filter((it) => it.el.frameId === frame.id && !used.has(it.id));
    for (const it of rows(inside)) { used.add(it.id); out.push(it); }
  }
  out.push(...rows(items.filter((it) => !used.has(it.id))));
  return out.map((it, i) => ({ ...it, label: frontLabel(all, it.el, 60, { pull }), n: i + 1 }));
}
