// Pure helpers for the Compass pack: which Roam page or block an element stands for, how a Compass neighbourhood
// becomes a snapshot payload, the trail chain, the relation names and the arrow label. No DOM, no Roam.
import { parseEmbedRef } from "./embeds.js";
import { bump, newElement, boundTextOf, containerOf, isTextEl } from "./elements.js";
import { liveElements } from "./scene.js";

export const NEIGHBOUR_CAP = 24;
export const TRAIL_CAP = 20;
const TEXT_REF_RE = /^(?:\[\[[^\][]+\]\]|\(\([A-Za-z0-9_-]{9}\)\))$/;
const GAP = 60;
const PAD_X = 16;
const PAD_Y = 10;
const FONT = 20;
const LINE = 1.25;
const BIND_GAP = 4;

const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const usable = (ref) => (ref && (ref.kind === "block" || ref.kind === "page") ? ref : null);

// The page or block one element points at: an embed anchor, a Roam link, or a text that is only one reference.
export function refOfElement(el) {
  if (!el || el.isDeleted) return null;
  const embed = usable(parseEmbedRef(el.customData?.plexus?.embed));
  if (embed) return embed;
  if (typeof el.link === "string" && TEXT_REF_RE.test(el.link.trim())) {
    const ref = usable(parseEmbedRef(el.link));
    if (ref) return ref;
  }
  if (el.type === "text" && typeof el.text === "string" && TEXT_REF_RE.test(el.text.trim())) return usable(parseEmbedRef(el.text));
  return null;
}

// The element itself, else the text bound to it, else the shape that holds it.
export function resolveElementRef(el, elements) {
  const own = refOfElement(el);
  if (own) return own;
  if (!el || !Array.isArray(elements)) return null;
  if (isTextEl(el)) return refOfElement(containerOf(elements, el));
  return refOfElement(boundTextOf(elements, el));
}

export function refKey(ref) {
  return ref ? (ref.kind === "block" ? `b:${ref.uid}` : `p:${ref.title}`) : "";
}

// First selected element that stands for a page or block: { el, ref } or null.
export function firstRef(selected, elements) {
  for (const el of selected || []) {
    const ref = resolveElementRef(el, elements);
    if (ref) return { el, ref };
  }
  return null;
}

// A uid from a ref. `pageUid(title)` is the host lookup; a failed lookup is null.
export function uidOfRef(ref, pageUid) {
  if (!ref) return null;
  if (ref.kind === "block") return ref.uid || null;
  if (ref.kind !== "page" || typeof pageUid !== "function") return null;
  try { return pageUid(ref.title) || null; } catch { return null; }
}

export const FILTERS = Object.freeze([
  { id: "all", label: "All" },
  { id: "parent", label: "Parents" },
  { id: "child", label: "Children" },
  { id: "friend", label: "Friends" },
  { id: "challenger", label: "Challengers" },
  { id: "linked", label: "Linked" },
]);

const hasLooseEvidence = (node) => (node.evidence || []).some((e) => e?.kind === "link" || e?.kind === "mention");

export function nodeMatches(node, filter) {
  if (!node) return false;
  switch (filter) {
    case "all": return true;
    case "parent": return node.role === "parent";
    case "child": return node.role === "child";
    case "friend": return node.role === "friend" || node.role === "previous";
    case "challenger": return node.role === "challenger" || node.role === "next";
    case "linked": return node.role === "sibling" || node.zone === "siblings" || hasLooseEvidence(node);
    default: return false;
  }
}

// Valid neighbour rows only (uid and title), the centre never among them.
export function neighbourNodes(hood, filter = "all") {
  const centre = hood?.center?.uid;
  const seen = new Set();
  const out = [];
  for (const node of Array.isArray(hood?.nodes) ? hood.nodes : []) {
    if (!node || typeof node.uid !== "string" || !node.uid || node.uid === centre || seen.has(node.uid)) continue;
    if (typeof node.title !== "string" || !node.title.trim()) continue;
    if (!nodeMatches(node, filter)) continue;
    seen.add(node.uid);
    out.push(node);
  }
  return out;
}

// Payload for RoamPlexus.dropSubgraph, shaped like Compass's own "Send to drawing".
export function subgraphPayload(hood, filter = "all", cap = NEIGHBOUR_CAP) {
  const all = neighbourNodes(hood, filter);
  const picked = all.slice(0, Math.max(0, cap));
  const centre = hood?.center && typeof hood.center.uid === "string" && hood.center.uid
    ? { uid: hood.center.uid, title: String(hood.center.title || hood.center.uid), zone: "center" }
    : null;
  const nodes = [...(centre ? [centre] : []), ...picked.map((n) => ({ uid: n.uid, title: n.title, zone: n.zone }))];
  const edges = centre ? picked.map((n) => ({ source: centre.uid, target: n.uid })) : [];
  return { payload: { nodes, edges, mode: "plain" }, added: picked.length, left: all.length - picked.length };
}

export function singleNodePayload(entry) {
  if (!entry || typeof entry.title !== "string" || !entry.title.trim()) return null;
  return { nodes: [{ uid: entry.uid, title: entry.title, zone: "center" }], edges: [], mode: "plain" };
}

// Trail rows, oldest first, consecutive repeats dropped, the newest `cap` kept.
export function trailEntries(trail, cap = TRAIL_CAP) {
  const out = [];
  for (const row of Array.isArray(trail) ? trail : []) {
    const uid = typeof row?.uid === "string" ? row.uid : "";
    const title = typeof row?.title === "string" && row.title.trim() ? row.title.trim() : uid;
    if (!uid || !title) continue;
    if (out.length && out[out.length - 1].uid === uid) continue;
    out.push({ uid, title, kind: typeof row.kind === "string" ? row.kind : "page" });
  }
  return out.slice(Math.max(0, out.length - Math.max(0, cap)));
}

const linkOf = (entry) => (entry.kind === "block" ? `((${entry.uid}))` : `[[${entry.title}]]`);

// Left-to-right chain: one box with bound text per entry, a bound arrow from each box to the next.
// `origin` is the scene point of the chain's centre. Returns elements ready for env.insert.
export function chainElements(entries, { origin = { x: 0, y: 0 }, measure, newId } = {}) {
  if (!Array.isArray(entries) || !entries.length) return [];
  const mk = (type, props) => newElement(type, props, newId ? { newId } : undefined);
  const width = (line) => {
    const w = measure ? measure(line, FONT) : line.length * FONT * 0.6;
    return Math.max(1, Math.ceil(num(w, line.length * FONT * 0.6)));
  };
  const rows = entries.map((entry) => {
    const lines = String(entry.title).split("\n");
    const tw = Math.max(1, ...lines.map(width));
    const th = Math.ceil(lines.length * FONT * LINE);
    return { entry, text: lines.join("\n"), tw, th, w: tw + PAD_X * 2, h: th + PAD_Y * 2 };
  });
  const total = rows.reduce((s, r) => s + r.w, 0) + GAP * (rows.length - 1);
  let x = num(origin.x) - total / 2;
  const cy = num(origin.y);
  const out = [];
  const boxes = [];
  for (const r of rows) {
    const y = cy - r.h / 2;
    const rect = mk("rectangle", { x, y, width: r.w, height: r.h, link: linkOf(r.entry), strokeWidth: 2, roughness: 1 });
    const text = mk("text", {
      x: x + PAD_X, y: y + PAD_Y, width: r.tw, height: r.th, text: r.text, originalText: r.text, fontSize: FONT,
      textAlign: "center", verticalAlign: "middle", containerId: rect.id,
    });
    rect.boundElements = [{ id: text.id, type: "text" }];
    boxes.push(rect);
    out.push(rect, text);
    x += r.w + GAP;
  }
  for (let i = 0; i + 1 < boxes.length; i++) {
    const a = boxes[i];
    const b = boxes[i + 1];
    const x0 = a.x + a.width + BIND_GAP;
    const x1 = b.x - BIND_GAP;
    const dx = Math.max(0, x1 - x0);
    const arrow = mk("arrow", {
      x: x0, y: cy, width: dx, height: 0, points: [[0, 0], [dx, 0]], strokeWidth: 2, roughness: 1,
      startBinding: { elementId: a.id, focus: 0, gap: BIND_GAP }, endBinding: { elementId: b.id, focus: 0, gap: BIND_GAP },
    });
    a.boundElements.push({ id: arrow.id, type: "arrow" });
    b.boundElements.push({ id: arrow.id, type: "arrow" });
    out.push(arrow);
  }
  return out;
}

// Relation names offered from Compass's ontology: every attribute name of every role, once, never BT_attr or
// anything that cannot be an attribute. { id: name, label: "name (role)" }.
export function isWritableRelation(name) {
  if (typeof name !== "string") return false;
  const clean = name.trim();
  return !!clean && !/^BT_attr/i.test(clean) && !clean.includes("::") && !/[[\]\n]/.test(clean);
}

export function relationNames(ontology) {
  const roles = ontology && typeof ontology.roles === "object" && ontology.roles ? ontology.roles : {};
  const seen = new Set();
  const out = [];
  const add = (name, role) => {
    if (!isWritableRelation(name)) return;
    const clean = name.trim();
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ id: clean, label: role ? `${clean} (${role})` : clean });
  };
  for (const [role, list] of Object.entries(roles)) for (const name of Array.isArray(list) ? list : []) add(name, role);
  for (const pair of Array.isArray(ontology?.pairs) ? ontology.pairs : []) for (const name of Array.isArray(pair) ? pair : []) add(name, "");
  return out;
}

// The two ends of a relation: one arrow bound at both ends, else exactly two other referring elements, left to right.
// Returns { arrow, from: { el, ref }, to: { el, ref } } or null.
export function relationEnds(selected, elements) {
  const sel = (selected || []).filter((el) => el && !el.isDeleted);
  const live = liveElements(elements || []);
  const byId = new Map(live.map((el) => [el.id, el]));
  const arrow = sel.find((el) => el.type === "arrow" && el.startBinding?.elementId && el.endBinding?.elementId);
  if (arrow) {
    const a = byId.get(arrow.startBinding.elementId);
    const b = byId.get(arrow.endBinding.elementId);
    const ra = a && resolveElementRef(a, live);
    const rb = b && resolveElementRef(b, live);
    if (!ra || !rb || refKey(ra) === refKey(rb)) return null;
    return { arrow, from: { el: a, ref: ra }, to: { el: b, ref: rb } };
  }
  const found = [];
  const keys = new Set();
  for (const el of sel) {
    if (el.type === "arrow") continue;
    const ref = resolveElementRef(el, live);
    if (!ref) continue;
    const key = refKey(ref);
    if (keys.has(key)) continue;
    keys.add(key);
    const holder = isTextEl(el) && el.containerId && byId.get(el.containerId) ? byId.get(el.containerId) : el;
    found.push({ el: holder, ref });
  }
  if (found.length !== 2) return null;
  const [p, q] = found;
  const left = num(p.el.x) + num(p.el.width) / 2 <= num(q.el.x) + num(q.el.width) / 2;
  return left ? { arrow: null, from: p, to: q } : { arrow: null, from: q, to: p };
}

// Strings that decide "already linked": the source's own text, plus children of its `name::` blocks.
export function relationStringsFor(block, name) {
  const strings = [];
  if (typeof block?.string === "string") strings.push(block.string);
  const want = `${name}::`.toLowerCase();
  for (const child of Array.isArray(block?.children) ? block.children : []) {
    if (typeof child?.string === "string") strings.push(child.string);
    if (typeof child?.string === "string" && child.string.trim().toLowerCase() === want) {
      for (const grand of Array.isArray(child.children) ? child.children : []) if (typeof grand?.string === "string") strings.push(grand.string);
    }
  }
  return strings;
}

// The existing bare `name::` child of a pulled block, or null.
export function attributeChild(block, name) {
  const want = `${name}::`.toLowerCase();
  return (Array.isArray(block?.children) ? block.children : []).find((c) => typeof c?.string === "string" && c.uid && c.string.trim().toLowerCase() === want) || null;
}

// Set the arrow's label to `name`. Returns { changed: Map, added: [] }; an existing bound text is updated, else one is made.
export function arrowLabelChange(elements, arrow, name, { measure, newId } = {}) {
  const label = String(name ?? "").trim();
  if (!arrow || arrow.type !== "arrow" || !label) return null;
  const w = Math.max(1, Math.ceil(num(measure ? measure(label, FONT) : label.length * FONT * 0.6, label.length * FONT * 0.6)));
  const h = Math.ceil(FONT * LINE);
  const live = liveElements(elements || []);
  const current = live.find((el) => el.id === arrow.id) || arrow;
  const pts = Array.isArray(current.points) && current.points.length ? current.points : [[0, 0]];
  const mid = pts.length === 2
    ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2]
    : pts[Math.floor(pts.length / 2)];
  const cx = num(current.x) + num(mid[0]);
  const cy = num(current.y) + num(mid[1]);
  const place = { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
  const existing = boundTextOf(live, current);
  if (existing) {
    return { changed: new Map([[existing.id, bump(existing, { ...place, text: label, originalText: label })]]), added: [] };
  }
  const text = newElement("text", {
    ...place, text: label, originalText: label, fontSize: FONT, textAlign: "center", verticalAlign: "middle", containerId: current.id,
  }, newId ? { newId } : undefined);
  const arrowNext = bump(current, { boundElements: [...(current.boundElements || []), { id: text.id, type: "text" }] });
  return { changed: new Map([[current.id, arrowNext]]), added: [text] };
}
