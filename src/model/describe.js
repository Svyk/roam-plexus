// A compact, read-only description of one drawing for AI extensions and agents: frames, labelled shapes, region
// captions, embed cards and arrows, each with a ((uid)) citation where a Roam block backs it. Pure: no DOM, no Roam.
import { liveElements } from "./scene.js";
import { rawText } from "./raw-text.js";
import { embedAnchors, parseEmbedRef } from "./embeds.js";
import { backOf } from "./flip-card.js";
import { orderFrames } from "./slides.js";
import { isMarker, isMarkerTitle, markerMembers } from "./marker-tools.js";
import { parseRegion } from "./region.js";
import { plainCaption } from "./label.js";

export const DESCRIBE_MAX_LINES = 400;
export const DESCRIBE_MAX_CHARS = 20000;
const LABEL_CUT = 120;

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const cut = (s) => (s.length > LABEL_CUT ? `${s.slice(0, LABEL_CUT - 1).trimEnd()}…` : s);
const quote = (s) => `"${cut(oneLine(s))}"`;

export function describeScene(elements, { regions = [], resolveBlock, pull = null, maxLines = DESCRIBE_MAX_LINES, maxChars = DESCRIBE_MAX_CHARS } = {}) {
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const bound = new Map();
  for (const el of live) if (el.type === "text" && el.containerId) bound.set(el.containerId, el);
  const labelOf = (el) => {
    if (!el) return "";
    if (el.type === "frame" || el.type === "magicframe") return oneLine(el.name);
    if (el.type === "text") return oneLine(rawText(el));
    const t = bound.get(el.id);
    return t ? oneLine(rawText(t)) : "";
  };

  const frameEls = orderFrames(live);
  const frameIds = new Set(frameEls.map((f) => f.id));
  const titleIds = new Set(live.filter(isMarkerTitle).map((el) => el.id));
  const frameOf = new Map();
  const frames = frameEls.map((f) => {
    const members = isMarker(byId.get(f.id)) ? markerMembers(live, byId.get(f.id)) : live.filter((el) => el.frameId === f.id);
    const contains = members.filter((el) => !(el.type === "text" && el.containerId) && !frameIds.has(el.id) && !titleIds.has(el.id)).map((el) => el.id);
    for (const id of contains) if (!frameOf.has(id)) frameOf.set(id, f.id);
    return { id: f.id, name: oneLine(f.name), contains };
  });

  const embedIds = new Set();
  const embeds = embedAnchors(live).map((el) => {
    embedIds.add(el.id);
    const parsed = parseEmbedRef(el.customData.plexus.embed);
    return { id: el.id, ref: parsed?.ref ?? el.customData.plexus.embed, label: labelOf(el) };
  });

  const shapes = [];
  for (const el of live) {
    if (el.type === "arrow" || el.type === "line" || frameIds.has(el.id) || embedIds.has(el.id) || titleIds.has(el.id) || isMarker(el)) continue;
    if (el.type === "text" && el.containerId) continue;
    const label = labelOf(el);
    if (!label) continue;
    const shape = { id: el.id, type: el.type, label };
    const frameId = frameOf.get(el.id) ?? el.frameId;
    if (frameId) shape.frameId = frameId;
    const back = backOf(live, el, { pull });
    if (back?.kind === "note" || back?.kind === "children") shape.back = `((${back.uid}))`;
    else if (back?.kind === "refs") shape.back = `[[${back.title}]]`;
    if (typeof el.link === "string" && el.link.trim()) shape.link = el.link.trim();
    shapes.push(shape);
  }

  const end = (binding) => {
    const target = binding?.elementId ? byId.get(binding.elementId) : null;
    if (!target) return undefined;
    return { id: target.id, label: labelOf(target) };
  };
  const arrows = [];
  for (const el of live) {
    if (el.type !== "arrow") continue;
    const arrow = { id: el.id };
    const label = labelOf(el);
    if (label) arrow.label = label;
    const from = end(el.startBinding);
    const to = end(el.endBinding);
    if (from) arrow.from = from;
    if (to) arrow.to = to;
    arrows.push(arrow);
  }

  const regionRows = [];
  for (const entry of Array.isArray(regions) ? regions : []) {
    const region = entry?.region ?? parseRegion(entry?.string);
    if (!entry?.uid || !region) continue;
    const row = { uid: entry.uid, kind: region.kind, caption: plainCaption(region.caption ?? "", resolveBlock), cite: `((${entry.uid}))` };
    if (region.frameId) row.frameId = region.frameId;
    if (Array.isArray(region.ids)) row.ids = [...region.ids];
    regionRows.push(row);
  }

  const lines = [];
  const shapeLine = (s) => `${quote(s.label)} (${s.type})${s.back ? ` back ${s.back}` : ""}${s.link ? ` link ${s.link}` : ""}`;
  const cardLine = (e) => `Card ${quote(e.label)} ${e.ref}`;
  const name = (e) => (e ? (e.label ? quote(e.label) : `[${byId.get(e.id)?.type ?? "?"}]`) : "?");
  for (const f of frames) {
    lines.push(`Frame ${quote(f.name || "Untitled")}`);
    for (const s of shapes) if (s.frameId === f.id) lines.push(`  ${shapeLine(s)}`);
    for (const e of embeds) if (frameOf.get(e.id) === f.id || byId.get(e.id)?.frameId === f.id) lines.push(`  ${cardLine(e)}`);
  }
  const inFrame = (id) => frameIds.has(frameOf.get(id) ?? byId.get(id)?.frameId);
  for (const s of shapes) if (!inFrame(s.id)) lines.push(shapeLine(s));
  for (const e of embeds) if (!inFrame(e.id)) lines.push(cardLine(e));
  for (const a of arrows) lines.push(`${name(a.from)} -> ${name(a.to)}${a.label ? ` (${cut(a.label)})` : ""}`);
  for (const r of regionRows) lines.push(`Region ${quote(r.caption || r.kind)} ${r.cite}`);

  let kept = lines;
  if (lines.length > maxLines || lines.join("\n").length > maxChars) {
    kept = [];
    let chars = 0;
    for (const line of lines) {
      if (kept.length >= maxLines - 1 || chars + line.length + 1 > maxChars) break;
      kept.push(line);
      chars += line.length + 1;
    }
    kept = [...kept, `… ${lines.length - kept.length} more`];
  }
  return { frames, shapes, regions: regionRows, embeds, arrows, text: kept.join("\n") };
}
