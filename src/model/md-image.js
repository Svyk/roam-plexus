// Pure helpers for markdown images: the Roam pull, the tree read, the change hash and the element patches.
import { fnv1a } from "./hash.js";
import { MD_STYLES, MD_WIDTH } from "./md-render.js";

export const MD_TREE_DEPTH = 8;
export const MD_REF_CAP = 50;
export const MD_MIN_WIDTH = 200;
export const MD_MAX_WIDTH = 2000;

const REF_G = /\(\(([A-Za-z0-9_-]{1,64})\)\)/g;
const UID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function mdTreePattern(depth = MD_TREE_DEPTH) {
  const base = ":block/uid :block/string :block/heading :block/order :node/title";
  if (depth <= 0) return `[${base}]`;
  return `[${base} {:block/children ${mdTreePattern(depth - 1)}}]`;
}

// Raw pull -> { uid, string, heading, page, children }. A page becomes a level 1 heading with its title.
export function readMdTree(raw) {
  if (!raw || typeof raw !== "object" || typeof raw[":block/uid"] !== "string") return null;
  const title = raw[":node/title"];
  const page = typeof title === "string";
  const kids = Array.isArray(raw[":block/children"]) ? raw[":block/children"] : [];
  const order = Number(raw[":block/order"]);
  return {
    uid: raw[":block/uid"],
    string: page ? title : String(raw[":block/string"] ?? ""),
    heading: page ? 1 : Number(raw[":block/heading"]) || 0,
    page,
    order: Number.isFinite(order) ? order : 0,
    children: kids.map(readMdTree).filter(Boolean).sort((a, b) => a.order - b.order),
  };
}

// Distinct ((uid)) refs in the tree's text, in order, at most `cap`.
export function refUids(tree, cap = MD_REF_CAP) {
  const out = [];
  const seen = new Set();
  const walk = (node) => {
    if (!node || out.length >= cap) return;
    for (const m of String(node.string ?? "").matchAll(REF_G)) {
      if (seen.has(m[1])) continue;
      seen.add(m[1]);
      out.push(m[1]);
      if (out.length >= cap) return;
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
  return out;
}

// Cheap hash of everything the picture shows: block text, headings, order and the text of referenced blocks.
export function treeHash(tree, refs = new Map()) {
  const parts = [];
  const walk = (node, depth) => {
    if (!node) return;
    parts.push(`${depth}|${node.heading || 0}|${node.string ?? ""}`);
    for (const child of node.children ?? []) walk(child, depth + 1);
  };
  walk(tree, 0);
  for (const [uid, text] of refs) parts.push(`r|${uid}|${text ?? ""}`);
  return fnv1a(parts.join("\n"));
}

export function mdMeta(el) {
  const md = el?.customData?.plexusMd;
  if (!md || typeof md !== "object" || typeof md.uid !== "string" || !UID_RE.test(md.uid)) return null;
  return md;
}

export const isMdImage = (el) => !!el && !el.isDeleted && el.type === "image" && !!mdMeta(el);

export function mdImagesIn(elements) {
  const out = [];
  if (!Array.isArray(elements)) return out;
  for (const el of elements) if (isMdImage(el)) out.push(el);
  return out;
}

// Width from a form: an integer in range, else null.
export function readWidth(value) {
  if (value === "" || value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < MD_MIN_WIDTH || n > MD_MAX_WIDTH) return null;
  return Math.round(n);
}

export const readStyle = (value) => (MD_STYLES.includes(value) ? value : "plain");

// The old upload url is dropped: it points at the old picture, and without one Roam uploads the new render.
// `look` (font, colours, border and so on) is stored only when given, so 0.38 data reads back unchanged.
export function mdCustomData(el, { uid, hash, width, style, look }) {
  const prev = el?.customData && typeof el.customData === "object" ? el.customData : {};
  const { firebaseUrl: _old, ...rest } = prev;
  return { ...rest, plexusMd: look ? { uid, hash, width, style, look } : { uid, hash, width, style } };
}

// The patch after a new render: same id and top-left. Width stays (the user may have resized) unless `oneToOne`;
// height follows the new picture's proportions.
export function refreshPatch(el, { fileId, render, uid, hash, style, look, oneToOne = false }) {
  const w = oneToOne || !(Number(el.width) > 0) ? render.width : Number(el.width);
  const h = Math.max(1, Math.round((w * render.height) / Math.max(1, render.width) * 100) / 100);
  return {
    fileId,
    width: w,
    height: h,
    scale: [1, 1],
    customData: mdCustomData(el, { uid, hash, width: render.width, style, look }),
  };
}

export function clampedWidth(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return MD_WIDTH;
  return Math.min(MD_MAX_WIDTH, Math.max(MD_MIN_WIDTH, n));
}
