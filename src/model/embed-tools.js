// Embed actions. Pure: element patches and view maths for web embeds (embeddable, iframe) and Plexus page/block cards.
// Nothing here touches the scene or the graph; the pack turns a patch into one write.
import { bump } from "./elements.js";
import { embedLabel, layoutAnchorLabel, parseEmbedRef } from "./embeds.js";
import { boundsOf, fitView } from "./select-tools.js";

export const WEB_TYPES = new Set(["embeddable", "iframe"]);
export const SIZE_MIN = 20;
export const SIZE_MAX = 20000;
export const SCALE_MIN = 10;
export const SCALE_MAX = 1000;
export const ROW_CAP = 200;
export const TREE_DEPTH = 3;

const num = (v, d = 0) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : d);
const round2 = (n) => Math.round(n * 100) / 100;
const plexusOf = (el) => (el?.customData?.plexus && typeof el.customData.plexus === "object" ? el.customData.plexus : {});
const withPlexus = (el, patch) => ({ ...(el.customData && typeof el.customData === "object" ? el.customData : {}), plexus: { ...plexusOf(el), ...patch } });

export const isWebEmbed = (el) => !!el && !el.isDeleted && WEB_TYPES.has(el.type);

// A rectangle anchor that shows a Roam page or block. Today and query anchors are not narrowable.
export function isRoamCard(el) {
  if (!el || el.isDeleted || el.type !== "rectangle") return false;
  const ref = parseEmbedRef(plexusOf(el).embed);
  return ref?.kind === "block" || ref?.kind === "page";
}

export const isEmbed = (el) => isWebEmbed(el) || (!!el && !el.isDeleted && el.type === "rectangle" && typeof plexusOf(el).embed === "string");

export const embedsOf = (elements) => (Array.isArray(elements) ? elements.filter(isEmbed) : []);

export const isHttpUrl = (url) => /^https?:\/\/[^\s/]+/i.test(String(url ?? "").trim());
export const isDataHtml = (url) => /^data:text\/html/i.test(String(url ?? "").trim());

// The zoom value of an Excalidraw appState, or 1.
export function zoomOf(state) {
  const z = typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value;
  return Number.isFinite(z) && z > 0 ? z : 1;
}

// Size the embed so its content shows at natural scale on screen: scene size = natural size / zoom, about the centre.
// The natural size is remembered in customData so that running the command again, at another zoom, still starts from it.
// It is forgotten when the user resized the embed in between (the element no longer has the size we wrote).
export function natural100(el, zoom) {
  if (!el || el.locked || !(num(el.width) > 0) || !(num(el.height) > 0)) return null;
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const p = plexusOf(el);
  const n = p.natural;
  const fresh = n && num(n.forW) === el.width && num(n.forH) === el.height && num(n.w) > 0 && num(n.h) > 0;
  const nw = fresh ? Number(n.w) : el.width;
  const nh = fresh ? Number(n.h) : el.height;
  const width = round2(Math.min(SIZE_MAX, Math.max(1, nw / z)));
  const height = round2(Math.min(SIZE_MAX, Math.max(1, nh / z)));
  const x = round2(el.x + el.width / 2 - width / 2);
  const y = round2(el.y + el.height / 2 - height / 2);
  return { x, y, width, height, customData: withPlexus(el, { natural: { w: nw, h: nh, forW: width, forH: height }, embedScale: round2(1 / z) }) };
}

// zoom and scroll that fill the viewport with the embeds, `padding` px around them. Null when there is no canvas size.
export function fitEmbedView(embeds, state, padding = 48) {
  const bounds = boundsOf(embeds);
  if (!bounds) return null;
  return fitView(bounds, state, padding);
}

// Values of the details form -> { patch } or { error }. `values`: link, width, height, lockAspect, scalePct.
export function detailsPatch(el, values = {}) {
  if (!el || el.locked) return { error: "That embed is locked" };
  const patch = {};
  const plexus = {};
  const link = typeof values.link === "string" ? values.link.trim() : null;
  if (link !== null && link !== String(el.link ?? plexusOf(el).embed ?? "")) {
    if (isWebEmbed(el)) {
      if (!isHttpUrl(link) && !isDataHtml(link)) return { error: "The link must start with http:// or https://" };
      patch.link = link;
      if (!plexusOf(el).originalLink) plexus.originalLink = el.link ?? "";
    } else {
      const ref = parseEmbedRef(link);
      if (ref?.kind !== "block" && ref?.kind !== "page") return { error: "Use ((block uid)) or [[Page title]]" };
      patch.link = ref.ref;
      plexus.embed = ref.ref;
      if (!plexusOf(el).narrowedFrom && ref.ref !== plexusOf(el).embed) plexus.narrowedFrom = plexusOf(el).embed;
    }
  }
  const w = num(values.width, el.width);
  const h = num(values.height, el.height);
  if (!(w >= SIZE_MIN && w <= SIZE_MAX && h >= SIZE_MIN && h <= SIZE_MAX)) return { error: `Size must be between ${SIZE_MIN} and ${SIZE_MAX}` };
  let nw = w;
  let nh = h;
  if (values.lockAspect && el.width > 0 && el.height > 0) {
    const ratio = el.width / el.height;
    const wChanged = Math.abs(w - el.width) > 0.001;
    const hChanged = Math.abs(h - el.height) > 0.001;
    if (wChanged && !hChanged) nh = w / ratio;
    else if (hChanged && !wChanged) nw = h * ratio;
  }
  nw = round2(nw);
  nh = round2(nh);
  if (!(nw >= SIZE_MIN && nw <= SIZE_MAX && nh >= SIZE_MIN && nh <= SIZE_MAX)) return { error: `Size must be between ${SIZE_MIN} and ${SIZE_MAX}` };
  if (nw !== el.width || nh !== el.height) {
    patch.width = nw;
    patch.height = nh;
    patch.x = round2(el.x + el.width / 2 - nw / 2);
    patch.y = round2(el.y + el.height / 2 - nh / 2);
    plexus.natural = undefined;
  }
  if (values.scalePct !== undefined && values.scalePct !== "" && values.scalePct !== null) {
    const pct = num(values.scalePct, NaN);
    if (!(pct >= SCALE_MIN && pct <= SCALE_MAX)) return { error: `Content zoom must be between ${SCALE_MIN} and ${SCALE_MAX} percent` };
    if (round2(pct / 100) !== round2(num(plexusOf(el).embedScale, 1))) plexus.embedScale = round2(pct / 100);
  }
  const keys = Object.keys(plexus);
  if (!Object.keys(patch).length && !keys.length) return { patch: null };
  if (keys.length) {
    const merged = withPlexus(el, plexus);
    if ("natural" in plexus && plexus.natural === undefined) delete merged.plexus.natural;
    patch.customData = merged;
  }
  return { patch };
}

// Back to the link the embed started with. A link nobody changed is rewritten as it is, which makes the embed mount again.
// A page or block card has no link to restore: its reload counter goes up, and the overlay reads the page or block again.
export function reloadPatch(el) {
  if (isRoamCard(el)) {
    if (el.locked) return null;
    return { customData: withPlexus(el, { reloads: num(plexusOf(el).reloads, 0) + 1 }), changed: true };
  }
  if (!isWebEmbed(el) || el.locked) return null;
  const p = plexusOf(el);
  const link = typeof p.originalLink === "string" && p.originalLink ? p.originalLink : String(el.link ?? "");
  if (!link) return null;
  return { link, customData: withPlexus(el, { reloads: num(p.reloads, 0) + 1 }), changed: link !== el.link };
}

// "data:text/html[;charset=x][;base64],payload" -> the HTML text, or null.
export function decodeDataHtml(url) {
  const m = /^data:text\/html([^,]*),([\s\S]*)$/i.exec(String(url ?? "").trim());
  if (!m) return null;
  const payload = m[2];
  try {
    if (/;base64/i.test(m[1])) {
      const bin = globalThis.atob(payload.replace(/\s+/g, ""));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder("utf-8").decode(bytes);
    }
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

// What "Copy embed source" puts on the clipboard: the decoded HTML of an inline page, else the link. Null without either.
export function embedSource(el) {
  if (!isWebEmbed(el)) return null;
  const link = String(el.link ?? "").trim();
  if (!link) return null;
  if (isDataHtml(link)) {
    const html = decodeDataHtml(link);
    return html === null ? null : { kind: "html", text: html };
  }
  return { kind: "link", text: link };
}

// The address "Open embed in browser" opens: http(s) only.
export const openableUrl = (el) => (isWebEmbed(el) && isHttpUrl(el.link) ? String(el.link).trim() : null);

// ---- Roam cards -------------------------------------------------------------------------------------------------

export const isHeadingBlock = (b) => num(b?.heading) > 0 || /^#{1,3}\s/.test(String(b?.string ?? ""));

// Pull pattern for a block with `depth` levels of children, headings included.
export function treePattern(depth = TREE_DEPTH) {
  const base = ":block/uid :block/string :block/heading :block/order";
  if (depth <= 0) return `[${base}]`;
  return `[${base} {:block/children ${treePattern(depth - 1)}}]`;
}

// Raw roamAlphaAPI pull -> { uid, string, heading, children } with children in order. Null without a uid.
export function readTree(raw) {
  if (!raw || typeof raw !== "object" || !raw[":block/uid"]) return null;
  const kids = Array.isArray(raw[":block/children"]) ? raw[":block/children"] : [];
  return {
    uid: raw[":block/uid"],
    string: raw[":block/string"] ?? "",
    heading: num(raw[":block/heading"], 0),
    order: num(raw[":block/order"], 0),
    children: kids.map(readTree).filter(Boolean).sort((a, b) => a.order - b.order),
  };
}

// Depth-first rows under the root (the root itself is not a row), at most `cap`. { rows, truncated }.
export function flattenBlocks(root, { maxDepth = TREE_DEPTH, cap = ROW_CAP, headingsOnly = false } = {}) {
  const rows = [];
  let truncated = false;
  const walk = (node, depth) => {
    for (const child of node?.children ?? []) {
      if (rows.length >= cap) { truncated = true; return; }
      if (!headingsOnly || isHeadingBlock(child)) rows.push({ uid: child.uid, string: child.string, depth, heading: isHeadingBlock(child) });
      if (depth + 1 < maxDepth) walk(child, depth + 1);
      if (truncated) return;
    }
  };
  walk(root, 0);
  return { rows, truncated };
}

export function rowLabel(row) {
  const text = embedLabel(String(row?.string ?? "").replace(/^#{1,3}\s+/, ""), 60) || "(empty block)";
  return `${"  ".repeat(Math.max(0, num(row?.depth, 0)))}${text}`;
}

// Point a card at another block: new ref, link, and the label inside it. `text` is the bound text element, if any.
// The ref the card had first is kept as `narrowedFrom`, so "whole page" can bring it back.
export function narrowPatch(card, target, text = null, shape = {}) {
  if (!isRoamCard(card) || card.locked || !target?.uid) return null;
  const ref = `((${target.uid}))`;
  const p = plexusOf(card);
  const rect = { link: ref, customData: withPlexus(card, { embed: ref, narrowedFrom: p.narrowedFrom || p.embed }) };
  return { rect, text: labelPatch(card, text, target.string, shape) };
}

// Back to the ref the card had before the first narrowing.
export function widenPatch(card, label, text = null, shape = {}) {
  const from = plexusOf(card).narrowedFrom;
  if (!isRoamCard(card) || card.locked || !from) return null;
  const custom = withPlexus(card, { embed: from });
  delete custom.plexus.narrowedFrom;
  return { rect: { link: from, customData: custom }, text: labelPatch(card, text, label, shape) };
}

// shape: { wrapAt, maxChars } from embedCardLabel, so the label follows the embed text settings.
function labelPatch(card, text, label, shape = {}) {
  if (!text || text.type !== "text") return null;
  const maxChars = Number.isInteger(shape.maxChars) && shape.maxChars > 0 ? shape.maxChars : undefined;
  const clean = embedLabel(label, maxChars) || embedLabel(plexusOf(card).embed);
  const laid = layoutAnchorLabel({
    label: clean, x: card.x, y: card.y, width: card.width, height: card.height,
    fontSize: num(text.fontSize, 16), lineHeight: num(text.lineHeight, 1.25), wrapAt: shape.wrapAt, maxChars,
  });
  return { text: laid.text, originalText: laid.originalText, x: laid.x, y: laid.y, width: laid.width, height: laid.height };
}

// Whole scene array with the card (and its label) replaced. Elements are never mutated.
export function applyNarrow(elements, card, narrowed) {
  if (!narrowed) return elements;
  return elements.map((el) => {
    if (el.id === card.id) return bump(el, narrowed.rect);
    if (narrowed.text && el.type === "text" && el.containerId === card.id) return bump(el, narrowed.text);
    return el;
  });
}

// ---- floating bar -----------------------------------------------------------------------------------------------

// Where the action bar sits: viewport pixels above the embed's top centre, or below it when there is no room above.
export function barPlace(bounds, state, win = {}) {
  if (!bounds) return null;
  const z = zoomOf(state);
  const left = num(state?.offsetLeft);
  const top = num(state?.offsetTop);
  const sx = num(state?.scrollX);
  const sy = num(state?.scrollY);
  const x1 = (bounds.minX + sx) * z + left;
  const x2 = (bounds.maxX + sx) * z + left;
  const y1 = (bounds.minY + sy) * z + top;
  const y2 = (bounds.maxY + sy) * z + top;
  const vw = num(state?.width, num(win.width));
  const vh = num(state?.height, num(win.height));
  if (!Number.isFinite(x1 + x2 + y1 + y2)) return null;
  if (x2 < left || y2 < top || (vw > 0 && x1 > left + vw) || (vh > 0 && y1 > top + vh)) return null;
  const cx = Math.min(Math.max((x1 + x2) / 2, left + 96), Math.max(left + 96, (win.width || left + vw) - 96));
  const above = y1 - top > 44;
  return { x: Math.round(cx), y: Math.round(above ? y1 - 8 : y2 + 8), above };
}
