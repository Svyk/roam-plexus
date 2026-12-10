// Pure helpers for the "linkcopy" pack: copy-link variants (region text), open text as link, link details, the chooser
// for shapes that hold several links, and the pages a link's target refers to. No DOM, no Roam, nothing mutates its input.
import { boundTextOf, isFrameLike } from "./elements.js";
import { liveElements } from "./scene.js";
import { DEFAULT_PAD, isId, serializeRegion } from "./region.js";
import { findTokens } from "./tokens.js";
import { parseRoamLink } from "./links.js";
import { classifyLink, normalisePage, normaliseUrl, referenceOf, textOfShape } from "./link-tools.js";
import { rawText } from "./raw-text.js";
import { asFrameLike, isMarker, titleOf } from "./marker-tools.js";
import { orderFrames } from "./slides.js";

export const AREA_CAP = 200;
export const HOP_CAP = 10;
const URL_IN_TEXT = /https?:\/\/[^\s)\]>"']+/g;

// The outermost group of the first selected shape that sits in a group, else null.
export function outerGroupId(selection) {
  for (const el of liveElements(selection)) {
    const ids = Array.isArray(el.groupIds) ? el.groupIds : [];
    if (ids.length && isId(ids[ids.length - 1])) return ids[ids.length - 1];
  }
  return null;
}

// A frame or marker by name (trimmed, case-insensitive): an exact match first, else a unique "starts with". Null when
// none or ambiguous. A marker is named by its title.
export function frameByName(elements, name) {
  const want = String(name ?? "").trim().toLowerCase();
  if (!want) return null;
  const frames = orderFrames(elements);
  const exact = frames.find((f) => String(f.name ?? "").trim().toLowerCase() === want);
  if (exact) return exact;
  const starts = frames.filter((f) => String(f.name ?? "").trim().toLowerCase().startsWith(want));
  return starts.length === 1 ? starts[0] : null;
}

// The frame a selection points at: a selected frame or marker, else the frame of the first selected shape that sits in one.
export function frameOfSelection(elements, selection) {
  const live = liveElements(selection);
  const direct = live.find(isFrameLike);
  if (direct) return direct;
  const marker = live.find(isMarker);
  if (marker) return asFrameLike(marker, titleOf(elements, marker));
  const all = liveElements(elements);
  for (const el of live) {
    if (!el.frameId) continue;
    const found = all.find((f) => f.id === el.frameId && isFrameLike(f));
    if (found) return found;
  }
  return null;
}

// Ids for an area link: live shapes (bound text stands for its container), capped.
export function areaIds(selection) {
  const out = [];
  const seen = new Set();
  for (const el of liveElements(selection)) {
    if (el.type === "text" && el.containerId) continue;
    if (!isId(el.id) || seen.has(el.id)) continue;
    seen.add(el.id);
    out.push(el.id);
    if (out.length >= AREA_CAP) break;
  }
  return out;
}

// The variant the selection suits best: frame, else group, else area; null for an empty selection.
export function defaultCopyKind(elements, selection) {
  if (frameOfSelection(elements, selection)) return "frame";
  if (outerGroupId(selection)) return "group";
  return areaIds(selection).length ? "area" : null;
}

const COPY_HINT = {
  group: "Select a grouped shape first",
  frame: "Select a frame, or something inside one",
  cframe: "Select a frame, or something inside one",
  area: "Select some shapes first",
};

// The Roam text of a region link for one variant: { text, kind, alias }, or { hint } when the selection cannot make it.
// `frameName` picks a frame by name instead of by selection. `at100` adds the `z=100` token (open at 100%).
export function regionLink(kind, { drawingUid, elements, selection, alias = "", pad = DEFAULT_PAD, frameName = "", at100 = false } = {}) {
  if (!isId(drawingUid)) return { hint: "Could not identify this drawing" };
  const region = { kind, drawingUid, extra: at100 ? [["z", "100"]] : [] };
  let caption = String(alias ?? "").replace(/\s+/g, " ").trim();
  const n = Number(pad);
  const padding = Number.isInteger(n) && n >= 0 && n <= 200 ? n : DEFAULT_PAD;
  if (kind === "group") {
    const groupId = outerGroupId(selection);
    if (!groupId) return { hint: COPY_HINT.group };
    Object.assign(region, { groupId, pad: padding });
  } else if (kind === "frame" || kind === "cframe") {
    const named = String(frameName ?? "").trim();
    const frame = named ? frameByName(elements, named) : frameOfSelection(elements, selection);
    if (!frame || !isId(frame.id)) return { hint: named ? `No frame named ${named}` : COPY_HINT.frame };
    region.frameId = frame.id;
    if (kind === "frame") region.pad = padding;
    if (!caption) caption = String(frame.name ?? "").replace(/\s+/g, " ").trim();
  } else if (kind === "area") {
    const ids = areaIds(selection);
    if (!ids.length) return { hint: COPY_HINT.area };
    Object.assign(region, { ids, pad: padding });
  } else {
    return { hint: "Unknown link kind" };
  }
  region.caption = caption;
  try { return { text: serializeRegion(region), kind, alias: caption }; } catch { return { hint: "Could not build that link" }; }
}

// Text of a text shape, whole, whitespace folded.
export const fullText = (el) => rawText(el).replace(/\s+/g, " ").trim();

// What a piece of text points at. `[[Page]]`, `#tag`, `((uid))` and web addresses are read as written; one line of plain
// words is a page title (`plain: true`; the caller checks it exists). Null otherwise.
export function textTarget(text) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const parsed = parseRoamLink(t);
  if (parsed?.type === "page" && parsed.title) return { kind: "page", title: parsed.title, ref: `[[${parsed.title}]]`, plain: false };
  if (parsed?.type === "block" && parsed.uid) return { kind: "block", uid: parsed.uid, ref: `((${parsed.uid}))`, plain: false };
  const own = classifyLink(t);
  if (own && own.kind !== "other") return { ...own, plain: false };
  const page = normalisePage(t);
  return page ? { kind: "page", title: page.title, ref: page.link, plain: true } : null;
}

// Link text typed into a form: a reference as written, or a plain title wrapped in brackets. Null when unusable.
export function parseLinkInput(text) {
  const target = textTarget(text);
  return target ? target.ref : null;
}

const KIND_LABEL = { page: "Page", block: "Block", url: "Web address", other: "Other" };

// What the "Link details" form shows for one shape: { link, kind, kindLabel, target, alias }. Null when it has no link.
export function linkDetails(elements, el) {
  const ref = classifyLink(el?.link);
  if (!ref) return null;
  const target = ref.kind === "page" ? ref.title : ref.kind === "block" ? ref.uid : ref.kind === "url" ? ref.url : ref.ref;
  return { link: String(el.link).trim(), kind: ref.kind, kindLabel: KIND_LABEL[ref.kind] ?? "Other", target, alias: textOfShape(elements, el) };
}

// Every distinct link a shape holds: its own `link` (or the page its card stands for), then `[[pages]]`, `((blocks))`,
// `#tags` and web addresses in its text. [{ kind, title?, uid?, url?, ref, source: "link" | "text" }], in reading order.
export function linksOfShape(elements, el) {
  const out = [];
  if (!el) return out;
  const seen = new Set();
  const add = (item, source) => {
    if (!item || item.kind === "other" || seen.has(item.ref)) return;
    seen.add(item.ref);
    out.push({ ...item, source });
  };
  add(referenceOf(elements, el), "link");
  const own = el.type === "text" ? el : boundTextOf(Array.isArray(elements) ? elements : [], el);
  const source = rawText(own);
  if (!source) return out;
  const found = [];
  for (const tok of findTokens(source)) {
    if (tok.kind === "block" && tok.uid) found.push({ at: tok.start, item: { kind: "block", uid: tok.uid, ref: `((${tok.uid}))` } });
    else if (tok.title) found.push({ at: tok.start, item: { kind: "page", title: tok.title, ref: `[[${tok.title}]]` } });
  }
  for (const m of source.matchAll(URL_IN_TEXT)) {
    const url = normaliseUrl(m[0].replace(/[.,;:!?]+$/, ""));
    if (url) found.push({ at: m.index, item: { kind: "url", url: url.url, ref: url.url } });
  }
  found.sort((a, b) => a.at - b.at);
  for (const f of found) add(f.item, "text");
  return out;
}

// Datalog for the pages a link's target refers to (the second hop). Null for web addresses.
export function hopQuery(item) {
  if (item?.kind === "page" && item.title) {
    return { query: "[:find ?t :in $ ?title :where [?p :node/title ?title] [?b :block/page ?p] [?b :block/refs ?r] [?r :node/title ?t]]", args: [item.title] };
  }
  if (item?.kind === "block" && item.uid) {
    return { query: "[:find ?t :in $ ?uid :where [?b :block/uid ?uid] [?b :block/refs ?r] [?r :node/title ?t]]", args: [item.uid] };
  }
  return null;
}

// Rows of the chooser: the shape's own links, then up to HOP_CAP pages the targets link to (never one already listed).
// `hops` is a list of page titles. Ids are `l<n>` and `h<n>`; `lookup` maps an id back to its link.
export function chooserItems(links, hops = []) {
  const items = [];
  const lookup = new Map();
  const listed = new Set();
  (Array.isArray(links) ? links : []).forEach((item, i) => {
    const id = `l${i}`;
    lookup.set(id, item);
    if (item.title) listed.add(item.title.toLowerCase());
    items.push({ id, label: item.kind === "url" ? item.url : item.ref });
  });
  let n = 0;
  for (const raw of Array.isArray(hops) ? hops : []) {
    const title = String(raw ?? "").trim();
    if (!title || listed.has(title.toLowerCase())) continue;
    listed.add(title.toLowerCase());
    const id = `h${n++}`;
    lookup.set(id, { kind: "page", title, ref: `[[${title}]]`, source: "hop" });
    items.push({ id, label: `Linked from there: [[${title}]]` });
    if (n >= HOP_CAP) break;
  }
  return { items, lookup };
}

// The shape under a scene point that may carry links: the topmost hit only (the caller passes elementsAtPoint order).
export function topLinked(hits, elements) {
  const top = (Array.isArray(hits) ? hits : [])[0];
  if (!top) return null;
  const links = linksOfShape(elements, top);
  return links.length ? { el: top, links } : null;
}
