// A Roam-native PDF highlight block, written by a lifted photo. Ported from Plexus Diagram src/model/pdf-annotate.js
// (annotColor, scaledRect, highlightPositionFor, highlightString, hashProps, highlightProps, validHighlightProps,
// notesAnchorPlan; keep in step), plus planHighlightWrites, which strings them together. Pure: no Roam calls, no DOM.
//
// The block is what Roam's own reader writes: on the PDF's home page under "Notes by [[User]]" -> "[[Date]]", string
// `<text> #h/<colour>`, props `:pdf-highlight {:type "text" :content {:text} :position {...} :id "<uid>"}` plus the hash
// keys the page's other highlights carry. A rect is in page pixels at scale 1 (x1..x2) with the page size as width and height.
import { ANNOT_COLORS } from "./pdf-annotations.js";
import { plainKeys } from "./clip.js";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const finite = (v) => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const round = (v, places) => {
  const f = 10 ** places;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

export const HIGHLIGHT_LABEL = "Highlight";

export function annotColor(name) {
  return ANNOT_COLORS.includes(name) ? name : "yellow";
}

// Plexus highlight colours (yellow green blue pink purple orange red) to the five Roam's reader writes.
const ROAM_COLOUR = { yellow: "yellow", green: "green", blue: "blue", purple: "purple", red: "red", pink: "red", orange: "yellow" };
export const roamColour = (name) => annotColor(ROAM_COLOUR[name] ?? name);

function pageOf(page) {
  const pageNumber = Number(page?.pageNumber);
  const width = Number(page?.width);
  const height = Number(page?.height);
  if (!Number.isInteger(pageNumber) || pageNumber < 1) return null;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { pageNumber, width: round(width, 2), height: round(height, 2) };
}

// Fractions {x1,y1,x2,y2} -> Roam's scaled rect on that page.
export function scaledRect(box, page) {
  const p = pageOf(page);
  if (!p || !isObject(box)) return null;
  const xs = [Number(box.x1), Number(box.x2)].map(clamp01);
  const ys = [Number(box.y1), Number(box.y2)].map(clamp01);
  if (![...xs, ...ys].every(Number.isFinite)) return null;
  const x1 = Math.min(...xs);
  const x2 = Math.max(...xs);
  const y1 = Math.min(...ys);
  const y2 = Math.max(...ys);
  if (x2 - x1 <= 0 || y2 - y1 <= 0) return null;
  return {
    x1: round(x1 * p.width, 2),
    y1: round(y1 * p.height, 2),
    x2: round(x2 * p.width, 2),
    y2: round(y2 * p.height, 2),
    width: p.width,
    height: p.height,
    pageNumber: p.pageNumber,
  };
}

export function highlightPositionFor(box, page) {
  const rect = scaledRect(box, page);
  if (!rect) return null;
  return { boundingRect: rect, rects: [{ ...rect }], pageNumber: rect.pageNumber };
}

export function highlightString(label, color) {
  const text = String(label ?? "").replace(/\s+/g, " ").replace(/#h\/[A-Za-z]+/g, "").trim() || HIGHLIGHT_LABEL;
  return `${text} #h/${annotColor(color)}`;
}

function recordOf(props) {
  if (!isObject(props)) return null;
  const raw = plainKeys(props)["pdf-highlight"];
  return isObject(raw) ? raw : null;
}

function walk(nodes, visit, depth = 0) {
  if (!Array.isArray(nodes) || depth > 6) return;
  for (const node of nodes) {
    if (!isObject(node)) continue;
    if (visit(node) === false) continue;
    walk(node.children, visit, depth + 1);
  }
}

// The hash keys Roam put on this PDF's other highlights, else the page's own :pdf/content-hash. Never invented.
export function hashProps(tree, pageAttrs = {}) {
  let found = null;
  walk(tree, (node) => {
    if (found) return false;
    if (!recordOf(node.props)) return true;
    const flat = plainKeys(node.props);
    const out = {};
    if (typeof flat["pdf-content-hash"] === "string" && flat["pdf-content-hash"]) out["pdf-content-hash"] = flat["pdf-content-hash"];
    if (Array.isArray(flat["pdf-fingerprints"])) out["pdf-fingerprints"] = flat["pdf-fingerprints"].map((v) => (typeof v === "string" ? v : null));
    if (Object.keys(out).length) found = out;
    return false;
  });
  if (found) return found;
  const out = {};
  if (typeof pageAttrs?.contentHash === "string" && pageAttrs.contentHash) out["pdf-content-hash"] = pageAttrs.contentHash;
  if (Array.isArray(pageAttrs?.fingerprints) && pageAttrs.fingerprints.length) {
    out["pdf-fingerprints"] = pageAttrs.fingerprints.map((v) => (typeof v === "string" ? v : null));
  }
  return out;
}

export function highlightProps({ uid, text, position, hash = {} }) {
  return {
    "pdf-highlight": { type: "text", content: { text: String(text ?? "") }, position, id: uid },
    ...hash,
  };
}

const RECT_KEYS = ["x1", "y1", "x2", "y2", "width", "height", "pageNumber"];
function rectOk(rect) {
  if (!isObject(rect)) return false;
  if (!RECT_KEYS.every((k) => finite(rect[k]))) return false;
  if (!(rect.width > 0 && rect.height > 0 && rect.x2 > rect.x1 && rect.y2 > rect.y1)) return false;
  if (rect.x1 < 0 || rect.y1 < 0 || rect.x2 > rect.width || rect.y2 > rect.height) return false;
  return Number.isInteger(rect.pageNumber) && rect.pageNumber >= 1;
}

// The guard every planned highlight passes before it is written: exactly Roam's keys, every number finite.
export function validHighlightProps(props, uid) {
  if (!isObject(props)) return false;
  const allowed = new Set(["pdf-highlight", "pdf-content-hash", "pdf-fingerprints"]);
  if (!Object.keys(props).every((k) => allowed.has(k))) return false;
  const rec = props["pdf-highlight"];
  if (!isObject(rec) || rec.type !== "text" || rec.id !== uid || typeof uid !== "string" || !uid) return false;
  if (!isObject(rec.content) || typeof rec.content.text !== "string" || !rec.content.text) return false;
  const pos = rec.position;
  if (!isObject(pos) || !rectOk(pos.boundingRect) || !Array.isArray(pos.rects) || !pos.rects.length) return false;
  if (!pos.rects.every((r) => rectOk(r) && r.pageNumber === pos.boundingRect.pageNumber)) return false;
  if (pos.pageNumber !== pos.boundingRect.pageNumber) return false;
  if ("pdf-content-hash" in props && (typeof props["pdf-content-hash"] !== "string" || !props["pdf-content-hash"])) return false;
  if ("pdf-fingerprints" in props && !Array.isArray(props["pdf-fingerprints"])) return false;
  return true;
}

const NOTES_RE = /^Notes by \[\[(.+)\]\]$/;

// Where the highlight goes: the PDF page -> "Notes by [[author]]" -> "[[date]]". Creates only the missing levels.
// Without an author title, a page with exactly one "Notes by" block uses it.
export function notesAnchorPlan(tree, { pageUid, authorTitle, dateTitle, generateUid } = {}) {
  if (!pageUid) return { error: "no-page" };
  if (!dateTitle) return { error: "no-date" };
  if (typeof generateUid !== "function") return { error: "no-uid" };
  const top = (Array.isArray(tree) ? tree : []).filter(isObject);
  const notesBlocks = top.filter((n) => NOTES_RE.test(String(n.string ?? "")));
  let author = typeof authorTitle === "string" ? authorTitle.trim() : "";
  if (!author && notesBlocks.length === 1) author = NOTES_RE.exec(notesBlocks[0].string)[1];
  if (!author) return { error: "no-author" };
  const ops = [];
  const notesString = `Notes by [[${author}]]`;
  const notes = notesBlocks.find((n) => n.string === notesString) || null;
  let notesUid = notes?.uid || "";
  if (!notesUid) {
    notesUid = generateUid();
    ops.push({ type: "create", parentUid: pageUid, uid: notesUid, string: notesString, order: "last" });
  }
  const dateString = `[[${dateTitle}]]`;
  const day = (notes?.children || []).find((n) => isObject(n) && n.string === dateString);
  let dateUid = day?.uid || "";
  if (!dateUid) {
    dateUid = generateUid();
    ops.push({ type: "create", parentUid: notesUid, uid: dateUid, string: dateString, order: "last" });
  }
  return { ops, notesUid, dateUid, author };
}

// The block creates for a lift's highlights on ONE PDF home page. highlights: [{ page: { pageNumber, width, height },
// box: { x1, y1, x2, y2 } page fractions, text, colour }]. tree: the home page's top-level blocks with children and props.
// Returns { ok, ops, uids, written: [{ index, uid }] (index into `highlights`), skipped } (skipped: highlights whose rect or props were not valid) or { ok: false, reason }.
export function planHighlightWrites({ tree, pageUid, authorTitle, dateTitle, pageAttrs, highlights, generateUid } = {}) {
  const anchor = notesAnchorPlan(tree, { pageUid, authorTitle, dateTitle, generateUid });
  if (anchor.error) return { ok: false, reason: anchor.error };
  const hash = hashProps(tree, pageAttrs);
  const ops = [...anchor.ops];
  const uids = [];
  const written = [];
  let skipped = 0;
  for (const [index, h] of (Array.isArray(highlights) ? highlights : []).entries()) {
    const position = highlightPositionFor(h?.box, h?.page);
    const uid = position ? generateUid() : "";
    const text = String(h?.text ?? "").replace(/\s+/g, " ").trim() || HIGHLIGHT_LABEL;
    const props = position ? highlightProps({ uid, text, position, hash }) : null;
    if (!props || !validHighlightProps(props, uid)) { skipped += 1; continue; }
    ops.push({ type: "create", parentUid: anchor.dateUid, uid, string: highlightString(text, roamColour(h.colour)), order: "last", props });
    uids.push(uid);
    written.push({ index, uid });
  }
  if (!uids.length) return { ok: false, reason: "no-highlights", skipped };
  return { ok: true, ops, uids, written, skipped };
}
