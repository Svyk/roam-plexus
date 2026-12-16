// Margin notes on a drawing: a note linked, with a label, to highlights that sit inside clippings. Pure: anchor rectangles
// over a clip's painted highlight parts, the follow pass that keeps them on their clip, margin arrows, and the panel plan.
// Graph reading and the link plans come from the shared core (src/vendor/margin/core); Roam calls live in the margin pack.
import { bump, centerOf, newElement, rotatePoint } from "./elements.js";
import { arrowLabelPosition, buildConnection, withBound } from "./connector-tools.js";
import { clipOf } from "./clip.js";
import { blockPlan, noteUidOf } from "./card-tools.js";
import { referenceOf } from "./link-tools.js";
import { parsePin } from "./pdf-pin.js";
import { DEFAULT_LABEL, applyOps, checkLabel, planLink, readLinks } from "../vendor/margin/core/index.js";

export const HL_KEY = "hl";
export const MARGIN_KEY = "margin";
export const ANCHOR_PAD = 3;
export const LABEL_FONT = 16;
export const LABEL_LINE = 1.25;
const TOL = 0.5;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const r6 = (n) => Math.round(n * 1e6) / 1e6;
const clamp01 = (n) => Math.min(1, Math.max(0, n));
const live = (list) => (Array.isArray(list) ? list.filter((el) => el && !el.isDeleted) : []);
const UID = /^[A-Za-z0-9_-]{9}$/;

// ---- anchors ----

// The highlight record of an anchor element: { uid, clip, r: [x, y, w, h] } (r in clip-local fractions), or null.
export function anchorOf(el) {
  const hl = el?.customData?.plexus?.[HL_KEY];
  if (!el || el.isDeleted || el.type !== "rectangle" || !isObject(hl)) return null;
  if (typeof hl.uid !== "string" || !hl.uid || typeof hl.clip !== "string" || !hl.clip) return null;
  const r = Array.isArray(hl.r) && hl.r.length === 4 && hl.r.every((v) => Number.isFinite(v)) ? hl.r : null;
  return r && r[2] > 0 && r[3] > 0 ? { uid: hl.uid, clip: hl.clip, r } : null;
}

export const isAnchor = (el) => !!anchorOf(el);
export const isClip = (el) => !!clipOf(el);

// The painted parts of one highlight on a clip (paintList output), unioned and padded by `pad` scene pixels on the clip as it
// is drawn now: [x, y, w, h] in clip-local fractions, kept inside the clip. Null when the highlight is not painted on it.
export function anchorFrac(paint, uid, clipEl, pad = ANCHOR_PAD) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const p of paint ?? []) {
    if (!p || p.kind || p.uid !== uid) continue;
    x1 = Math.min(x1, p.x);
    y1 = Math.min(y1, p.y);
    x2 = Math.max(x2, p.x + p.w);
    y2 = Math.max(y2, p.y + p.h);
  }
  if (!(x2 > x1) || !(y2 > y1)) return null;
  const w = Math.abs(num(clipEl?.width)) || 1;
  const h = Math.abs(num(clipEl?.height)) || 1;
  const px = Math.max(0, num(pad)) / w;
  const py = Math.max(0, num(pad)) / h;
  const a = clamp01(x1 - px);
  const b = clamp01(y1 - py);
  const c = clamp01(x2 + px);
  const d = clamp01(y2 + py);
  return [r6(a), r6(b), r6(c - a), r6(d - b)];
}

// Scene box of a clip-local rectangle on the clip as it is drawn now (a rotated clip turns the box with it).
export function anchorBox(clipEl, r) {
  const W = num(clipEl?.width);
  const H = num(clipEl?.height);
  const angle = num(clipEl?.angle);
  const width = r[2] * W;
  const height = r[3] * H;
  let c = [num(clipEl?.x) + (r[0] + r[2] / 2) * W, num(clipEl?.y) + (r[1] + r[3] / 2) * H];
  if (angle) c = rotatePoint(c, centerOf(clipEl), angle);
  return { x: c[0] - width / 2, y: c[1] - height / 2, width, height, angle };
}

// The clip an anchor belongs to: the clip in its own group (a duplicated clip's anchors point at the copy), else the clip
// its record names when that one is still live. Null when the clip is gone.
export function clipForAnchor(elements, anchor) {
  const hl = anchorOf(anchor);
  if (!hl) return null;
  const group = anchor.groupIds?.[0];
  let named = null;
  let grouped = null;
  for (const el of live(elements)) {
    if (!clipOf(el)) continue;
    if (el.id === hl.clip) named = el;
    if (group && el.groupIds?.includes(group) && (!grouped || el.id === hl.clip)) grouped = el;
  }
  return grouped ?? named;
}

// Live anchors of a clip: [{ el, hl }].
export function anchorsOfClip(elements, clipEl) {
  const out = [];
  for (const el of live(elements)) {
    const hl = anchorOf(el);
    if (hl && clipForAnchor(elements, el)?.id === clipEl.id) out.push({ el, hl });
  }
  return out;
}

// A new anchor element over highlight `uid` on the clip: a transparent rectangle in the clip's group that links to the
// highlight block. Not locked: Excalidraw leaves locked members of a group behind when the group is dragged.
export function makeAnchor(clipEl, uid, r, { groupIds, newId } = {}) {
  const box = anchorBox(clipEl, r);
  return newElement("rectangle", {
    ...box, strokeColor: "transparent", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, roughness: 0,
    roundness: null, opacity: 100, locked: false, groupIds: [...(groupIds ?? clipEl.groupIds ?? [])], frameId: clipEl.frameId ?? null,
    link: `((${uid}))`, customData: { plexus: { [HL_KEY]: { uid, clip: clipEl.id, r } } },
  }, newId ? { newId } : {});
}

const sameBox = (el, box) => ["x", "y", "width", "height", "angle"].every((k) => Math.abs(num(el[k]) - num(box[k])) <= (k === "angle" ? 1e-6 : TOL));

// Anchors for highlights `uids` on one clip: existing ones are reused, missing ones made (made only when a highlight is first
// linked). A clip with no group gets one, so the anchors move, copy and delete with it. paint: paintList(highlights, clip.f).
// Returns { added, patches: Map id -> element, byUid: Map uid -> anchor element, missing: [uid] (not painted on the clip) }.
export function planAnchors(elements, clipEl, paint, uids, newId) {
  const added = [];
  const patches = new Map();
  const byUid = new Map();
  const missing = [];
  const have = new Map(anchorsOfClip(elements, clipEl).map(({ el, hl }) => [hl.uid, el]));
  let groupIds = Array.isArray(clipEl.groupIds) && clipEl.groupIds.length ? clipEl.groupIds : null;
  for (const uid of uids ?? []) {
    if (byUid.has(uid)) continue;
    const old = have.get(uid);
    if (old) { byUid.set(uid, old); continue; }
    const r = anchorFrac(paint, uid, clipEl);
    if (!r) { missing.push(uid); continue; }
    if (!groupIds) {
      groupIds = [newId()];
      patches.set(clipEl.id, bump(clipEl, { groupIds }));
    }
    const made = makeAnchor(clipEl, uid, r, { groupIds, newId });
    added.push(made);
    byUid.set(uid, made);
  }
  return { added, patches, byUid, missing };
}

// After a clip refresh: every anchor of that clip is placed over its highlight's painted parts again (moved or resized
// highlight), and anchors whose highlight is no longer painted on the clip are deleted. Arrows stay bound to the anchors.
// Map id -> element.
export function refreshAnchors(elements, clipEl, paint) {
  const out = new Map();
  for (const { el, hl } of anchorsOfClip(elements, clipEl)) {
    const r = anchorFrac(paint, hl.uid, clipEl);
    if (!r) { out.set(el.id, bump(el, { isDeleted: true })); continue; }
    const box = anchorBox(clipEl, r);
    const same = hl.clip === clipEl.id && r.every((v, i) => Math.abs(v - hl.r[i]) < 1e-6) && sameBox(el, box);
    if (!same) out.set(el.id, bump(el, { ...box, customData: withHl(el, { uid: hl.uid, clip: clipEl.id, r }) }));
  }
  return out;
}

const withHl = (el, hl) => ({ ...(el.customData ?? {}), plexus: { ...(el.customData?.plexus ?? {}), [HL_KEY]: hl } });

// The follow pass a margin command runs before it works: an anchor sits over its spot on its clip, names that clip, and goes
// when the clip is gone. Excalidraw moves, copies and deletes the grouped anchors with their clip; this catches the rest
// (an ungrouped clip moved on its own, a copy whose anchors still name the original). Map id -> element.
export function followPlan(elements) {
  const out = new Map();
  for (const el of live(elements)) {
    const hl = anchorOf(el);
    if (!hl) continue;
    const clip = clipForAnchor(elements, el);
    if (!clip) { out.set(el.id, bump(el, { isDeleted: true })); continue; }
    const box = anchorBox(clip, hl.r);
    if (hl.clip === clip.id && sameBox(el, box)) continue;
    out.set(el.id, bump(el, { ...box, customData: withHl(el, { ...hl, clip: clip.id }) }));
  }
  return out;
}

// ---- notes ----

// The pin blocks of the clippings on the drawing (a clipping links to its pin): Set of uids. A pin block is never a note.
export function pinsOf(elements) {
  const out = new Set();
  for (const el of live(elements)) {
    const clip = clipOf(el);
    if (clip?.pin) out.add(clip.pin);
  }
  return out;
}

// Is this note tree (or block string) a clipping's pin block?
export const isPinBlock = (tree) => !!parsePin(typeof tree === "string" ? tree : tree?.string);

// The note a selection names: exactly one element that is not a clip, an anchor, a line, an arrow, bound text or a pen stroke,
// and is either a free text or tied to a block. A text that already links elsewhere (a web address, a page) is not a note: the
// note's link would replace it. Returns { el, uid } (uid null for plain text), or { error: "none" | "many" | "elsewhere" }
// ("elsewhere": no note, but a text with such a link). A text that links to a clipping's pin (pins: pinsOf the drawing) is a
// plain text: { el, uid: null, pin }; any other shape tied to a pin is not a note.
export function noteOf(elements, selection, { pins = pinsOf(elements) } = {}) {
  const found = [];
  let elsewhere = 0;
  for (const el of live(selection)) {
    if (isClip(el) || isAnchor(el) || el.type === "arrow" || el.type === "line" || el.type === "freedraw") continue;
    if (el.type === "text" && el.containerId) continue;
    const ref = referenceOf(elements, el);
    const uid = ref?.kind === "block" ? ref.uid : null;
    if (uid && pins.has(uid)) {
      if (el.type === "text" && !el.locked) found.push({ el, uid: null, pin: uid });
      continue;
    }
    if (uid) { found.push({ el, uid }); continue; }
    if (el.type !== "text" || el.locked) continue;
    if (ref || String(el.link ?? "").trim()) elsewhere += 1;
    else found.push({ el, uid: null });
  }
  if (!found.length) return { error: elsewhere ? "elsewhere" : "none" };
  if (found.length > 1) return { error: "many" };
  return found[0];
}

// Elements on the canvas that stand for a block and could be notes (not clips, anchors, arrows, pen strokes or bound text, and
// not the clippings' pins): Map uid -> [element].
export function noteElements(elements, { pins = pinsOf(elements) } = {}) {
  const out = new Map();
  for (const el of live(elements)) {
    if (isClip(el) || isAnchor(el) || el.type === "arrow" || el.type === "line" || el.type === "freedraw") continue;
    if (el.type === "text" && el.containerId) continue;
    const uid = noteUidOf(elements, el);
    if (!uid || !UID.test(uid) || pins.has(uid)) continue;
    out.set(uid, [...(out.get(uid) ?? []), el]);
  }
  return out;
}

// ---- margin arrows ----

// The margin record of an arrow: { note, target, label, quote? }, or null. quote is there only for a span link's arrow; a
// whole-block link's arrow, and every arrow saved before quotes were recorded, has none.
export function marginOf(el) {
  const m = el?.customData?.plexus?.[MARGIN_KEY];
  if (!el || el.isDeleted || el.type !== "arrow" || !isObject(m)) return null;
  if (typeof m.note !== "string" || !m.note || typeof m.target !== "string" || !m.target) return null;
  const out = { note: m.note, target: m.target, label: typeof m.label === "string" ? m.label : DEFAULT_LABEL };
  if (typeof m.quote === "string") out.quote = m.quote;
  return out;
}

// The margin arrow a selection names: one arrow with a margin record, or the label text on one. { arrow, margin } or null.
export function selectedMarginArrow(elements, selection) {
  const byId = new Map(live(elements).map((el) => [el.id, el]));
  const hits = new Map();
  for (const el of live(selection)) {
    const arrow = el.type === "text" && el.containerId ? byId.get(el.containerId) : el;
    const margin = marginOf(arrow);
    if (margin) hits.set(arrow.id, { arrow, margin });
  }
  return hits.size === 1 ? [...hits.values()][0] : null;
}

// Attribute names are page titles, so labels compare as written (trimmed), case included.
const sameLabel = (a, b) => String(a ?? "").trim() === String(b ?? "").trim();

// The links of one note that an arrow with no quote in its record stands for: the whole-block links (no quote), the first in
// outline order for each target and label. A span link is never one of them. links: readLinks of the note. Set of links.
export function plainLinks(links) {
  const out = new Map();
  for (const link of links ?? []) {
    if (link.quote != null) continue;
    const key = `${link.target}|${String(link.label ?? "").trim()}`;
    if (!out.has(key)) out.set(key, link);
  }
  return new Set(out.values());
}

// Does a margin record (marginOf) stand for this link of its note? A record with a quote matches the link with that quote; one
// without matches only a link with no quote (never a span link), the one plainLinks picks. plain: the plainLinks set of the note, or a boolean for the link alone.
export function arrowMatches(m, link, plain) {
  if (!m || !link || m.target !== link.target || !sameLabel(m.label, link.label)) return false;
  if (typeof m.quote === "string") return m.quote === (link.quote ?? null);
  if (link.quote != null) return false;
  return typeof plain === "boolean" ? plain : !!plain?.has(link);
}

// The link of a note that a margin record stands for, or null. links: readLinks of the note.
export function linkForArrow(m, links) {
  const plain = plainLinks(links);
  return (links ?? []).find((link) => arrowMatches(m, link, plain)) ?? null;
}

// Is there already a margin arrow from this note element to this target element for this link? quote: the link's quote
// (null for a whole-block link); plain: an arrow with no quote in its record stands for this link (default: no quote).
export function hasMarginArrow(elements, { noteEl, targetEl, label, quote = null, plain = quote == null }) {
  return live(elements).some((el) => {
    if (el.startBinding?.elementId !== noteEl.id || el.endBinding?.elementId !== targetEl.id) return false;
    const m = marginOf(el);
    return !!m && arrowMatches(m, { target: m.target, label, quote }, plain);
  });
}

// A bound, labelled arrow from the note element to the target element (an anchor or a block's element), with the margin record
// on it. measure(text, fontSize) gives the label width. Returns { arrow, text } or null when the two overlap.
export function buildMarginArrow(noteEl, targetEl, { note, target, label = DEFAULT_LABEL, quote = null, newId, measure } = {}) {
  const arrow = buildConnection(noteEl, targetEl, { kind: "straight", heads: "end" }, newId);
  if (!arrow) return null;
  const text = newElement("text", {
    text: label, originalText: label, fontSize: LABEL_FONT, fontFamily: 5, lineHeight: LABEL_LINE, textAlign: "center", verticalAlign: "middle",
    containerId: arrow.id, strokeColor: arrow.strokeColor, width: Math.max(1, num(measure?.(label, LABEL_FONT)) || label.length * LABEL_FONT * 0.6),
    height: LABEL_FONT * LABEL_LINE, frameId: arrow.frameId ?? null,
  }, newId ? { newId } : {});
  const pos = arrowLabelPosition(arrow, text);
  if (pos) Object.assign(text, pos);
  arrow.boundElements = [{ id: text.id, type: "text" }];
  arrow.customData = { plexus: { [MARGIN_KEY]: { note, target, label, ...(typeof quote === "string" ? { quote } : {}) } } };
  return { arrow, text };
}

// Arrows for a list of jobs [{ noteEl, targetEl, note, target, label, quote?, plain? }] against the scene: new arrows and label texts, the
// boundElements patches of both ends, and the jobs skipped (already drawn, or no room). Returns { added, patches, drawn, skipped }.
export function planMarginArrows(elements, jobs, { newId, measure } = {}) {
  const added = [];
  const ends = new Map();
  let drawn = 0;
  const skipped = { present: 0, room: 0 };
  const scene = [...live(elements)];
  for (const job of jobs ?? []) {
    if (hasMarginArrow([...scene, ...added], job)) { skipped.present += 1; continue; }
    const made = buildMarginArrow(job.noteEl, job.targetEl, { note: job.note, target: job.target, label: job.label, quote: job.quote ?? null, newId, measure });
    if (!made) { skipped.room += 1; continue; }
    added.push(made.arrow, made.text);
    for (const end of [job.noteEl, job.targetEl]) ends.set(end.id, withBound({ ...end, boundElements: ends.get(end.id) ?? end.boundElements }, made.arrow.id));
    drawn += 1;
  }
  return { added, ends, drawn, skipped };
}

// Patches for a relabelled margin arrow: the record and the label text (re-measured, re-centred). quote: the link's quote,
// written into the record so the arrow names its link exactly (undefined keeps the record's own). Map id -> element.
export function relabelPatches(elements, arrow, label, measure, { quote } = {}) {
  const out = new Map();
  const m = marginOf(arrow);
  if (!m) return out;
  const record = { ...m, label };
  if (quote !== undefined) {
    delete record.quote;
    if (typeof quote === "string") record.quote = quote;
  }
  out.set(arrow.id, bump(arrow, { customData: { ...(arrow.customData ?? {}), plexus: { ...(arrow.customData?.plexus ?? {}), [MARGIN_KEY]: record } } }));
  for (const el of live(elements)) {
    if (el.type !== "text" || el.containerId !== arrow.id) continue;
    const width = Math.max(1, num(measure?.(label, num(el.fontSize) || LABEL_FONT)) || label.length * (num(el.fontSize) || LABEL_FONT) * 0.6);
    const next = { ...el, text: label, originalText: label, width };
    const pos = arrowLabelPosition(arrow, next);
    out.set(el.id, bump(el, { text: label, originalText: label, width, ...(pos ?? {}) }));
  }
  return out;
}

// Deletes for a margin arrow: the arrow, its label, and the arrow's entry in its ends' boundElements. Map id -> element.
export function removeArrowPatches(elements, arrow) {
  const out = new Map();
  out.set(arrow.id, bump(arrow, { isDeleted: true }));
  for (const el of live(elements)) {
    if (el.type === "text" && el.containerId === arrow.id) out.set(el.id, bump(el, { isDeleted: true }));
    else if ((el.id === arrow.startBinding?.elementId || el.id === arrow.endBinding?.elementId) && Array.isArray(el.boundElements)) {
      const kept = el.boundElements.filter((b) => b?.id !== arrow.id);
      out.set(el.id, bump(el, { boundElements: kept.length ? kept : null }));
    }
  }
  return out;
}

// ---- panel ----

const firstWords = (text, n = 8) => {
  const words = String(text ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  return words.length > n ? `${words.slice(0, n).join(" ")}…` : words.join(" ");
};

// Panel rows: the highlights painted on the selected clips, once each, in clip then reading order. clips: [{ el, highlights,
// paint }]. ticked: uids to tick first (anchors in the selection; a lone highlight is ticked too).
// [{ uid, clipId, color, fill, text, ticked }].
export function panelRows(clips, ticked = []) {
  const rows = [];
  const seen = new Set();
  for (const c of clips ?? []) {
    const painted = new Set((c.paint ?? []).filter((p) => !p.kind).map((p) => p.uid));
    for (const hl of c.highlights ?? []) {
      if (!hl?.uid || seen.has(hl.uid) || !painted.has(hl.uid)) continue;
      seen.add(hl.uid);
      const part = (c.paint ?? []).find((p) => !p.kind && p.uid === hl.uid);
      rows.push({ uid: hl.uid, clipId: c.el.id, color: part?.color ?? hl.color ?? "gray", fill: part?.fill ?? "#9aa0a6", text: firstWords(hl.text) || "(highlight)", ticked: ticked.includes(hl.uid) });
    }
  }
  if (rows.length === 1) rows[0].ticked = true;
  return rows;
}

// The form fields of the panel: per row a tick (pick_i) and a label (label_i, default `about`).
export function panelFields(rows, recent = []) {
  const fields = [];
  rows.forEach((row, i) => {
    fields.push({ key: `pick_${i}`, label: row.text, type: "checkbox", value: !!row.ticked, color: row.fill });
    fields.push({ key: `label_${i}`, label: "Label", type: "text", value: DEFAULT_LABEL, suggestions: [...recent] });
  });
  return fields;
}

const LABEL_REASONS = {
  empty: "is empty", "too-long": "is longer than 60 characters", "has-colons": "has a colon", "line-break": "has a line break",
  reserved: "is a reserved name", "pass-through": "is a pass-through attribute", invalid: "would not read back as a label",
};

// What the panel answer asks for: { ok: true, picks: [{ uid, clipId, label }] } or { ok: false, message }. Every ticked
// label is checked with the core's checkLabel; one bad label refuses the whole answer.
export function panelPlan(rows, values, { passThrough = [] } = {}) {
  const picks = [];
  for (let i = 0; i < rows.length; i += 1) {
    if (!values?.[`pick_${i}`]) continue;
    const raw = values[`label_${i}`];
    const check = checkLabel(String(raw ?? "").trim() === "" ? DEFAULT_LABEL : String(raw), { passThrough });
    if (!check.ok) return { ok: false, message: `Label “${String(raw ?? "").trim().slice(0, 40)}” ${LABEL_REASONS[check.reason] ?? "is not allowed"}` };
    picks.push({ uid: rows[i].uid, clipId: rows[i].clipId, label: check.label });
  }
  if (!picks.length) return { ok: false, message: "Tick a highlight first" };
  return { ok: true, picks };
}

export const labelMessage = (label, reason) => `Label “${String(label ?? "").trim().slice(0, 40)}” ${LABEL_REASONS[reason] ?? "is not allowed"}`;

// ---- graph plans ----

// A plain text note's new block (it goes under the drawing's Notes, where Text to block puts canvas text): { uid, string },
// or null when the text is empty.
export function noteBlockPlan(text, uid) {
  const string = blockPlan(text, false).string;
  return string ? { uid, string } : null;
}

export const SUB_CONTENT = "This attribute has other content; edit it in the outline";
const LABEL_FAILS = new Set(["empty", "too-long", "has-colons", "line-break", "reserved", "pass-through", "invalid"]);
const PLAN_REASONS = {
  "bad-target": "that highlight cannot be a link target", self: "a note cannot link to itself", "no-note": "the note block is gone",
  "not-found": "the link is no longer in the graph", "sub-content": SUB_CONTENT, "no-uid": "no new block id",
};
export const isLabelFail = (reason) => LABEL_FAILS.has(reason);
export const planReason = (reason) => PLAN_REASONS[reason] ?? reason;

// Plans every pick [{ uid, label }] against the note as it is, without writing, with the core's planLink: one attribute per
// label. { ok: true, ops, present } (present: picks already in the graph) or { ok: false, message }.
export function planPicks(tree, picks, { newUid, passThrough }) {
  let at = tree;
  const ops = [];
  let present = 0;
  for (const pick of picks) {
    const plan = planLink(at, { target: pick.uid, label: pick.label, newUid, passThrough });
    if (!plan.ok) return { ok: false, message: LABEL_FAILS.has(plan.reason) ? labelMessage(pick.label, plan.reason) : `Not linked: ${planReason(plan.reason)}` };
    if (!plan.ops.length) present += 1;
    ops.push(...plan.ops);
    at = applyOps(at, plan.ops);
  }
  return { ok: true, ops, present };
}

// ---- read only: links of the notes on a drawing ----

// [{ note, target, label, quote, onCanvas }] for every note block on the drawing (trees: Map uid -> note tree as the core
// reads it; a clipping's pin block is not a note and is left out). onCanvas: a margin arrow for that link is on the drawing (arrowMatches: note, target, label and quote).
export function marginLinksIn(elements, trees, { passThrough = [] } = {}) {
  const arrows = live(elements).map(marginOf).filter(Boolean);
  const out = [];
  for (const [uid, tree] of trees ?? []) {
    if (!tree || isPinBlock(tree)) continue;
    const links = readLinks(tree, { passThrough });
    const plain = plainLinks(links);
    for (const link of links) {
      const onCanvas = arrows.some((m) => m.note === uid && arrowMatches(m, link, plain));
      out.push({ note: uid, target: link.target, label: link.label, quote: link.quote ?? null, onCanvas });
    }
  }
  return out;
}
