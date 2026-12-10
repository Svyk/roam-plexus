// Pure helpers for the Compass pack: which Roam page or block an element stands for, how a Compass neighbourhood
// becomes a snapshot payload, the trail chain, the relation names and the arrow label. No DOM, no Roam.
import { parseEmbedRef } from "./embeds.js";
import { bump, newElement, boundTextOf, containerOf, isTextEl } from "./elements.js";
import { liveElements } from "./scene.js";
import { rawText } from "./raw-text.js";
import { FILLS, FONT_SIZE, LINE_HEIGHT, PAD_X as CARD_PAD_X, PAD_Y as CARD_PAD_Y, BIND_GAP as CARD_BIND_GAP, arrowGeometry, cardLink } from "./snapshot.js";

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
  if (el.type === "text" && typeof el.text === "string" && TEXT_REF_RE.test(rawText(el).trim())) return usable(parseEmbedRef(rawText(el)));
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
    ? { uid: hood.center.uid, kind: hood.center.kind, title: String(hood.center.title || hood.center.uid), zone: "center" }
    : null;
  const nodes = [...(centre ? [centre] : []), ...picked.map((n) => ({ uid: n.uid, kind: n.kind, title: n.title, zone: n.zone }))];
  const edges = centre ? picked.map((n) => ({ source: centre.uid, target: n.uid })) : [];
  return { payload: { nodes, edges, mode: "plain" }, added: picked.length, left: all.length - picked.length };
}

export function singleNodePayload(entry) {
  if (!entry || typeof entry.title !== "string" || !entry.title.trim()) return null;
  return { nodes: [{ uid: entry.uid, kind: entry.kind, title: entry.title, zone: "center" }], edges: [], mode: "plain" };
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

// ---- Cards and neighbours ---------------------------------------------------------------------------------------

const CENTRE_GAP = 80;
const CARD_GAP = 24;
const PUSH_STEP = 40;
const PUSH_MAX = 40;
const ZONES = ["north", "south", "west", "east", "siblings"];

// The first `cap` neighbour rows for a filter, and how many were left out.
export function capNodes(hood, filter = "all", cap = NEIGHBOUR_CAP) {
  const all = neighbourNodes(hood, filter);
  const nodes = all.slice(0, Math.max(0, cap));
  return { nodes, left: all.length - nodes.length };
}

// The ref a node stands for, or null when it has no usable link.
export function nodeRef(node) {
  const link = cardLink(node);
  return link ? usable(parseEmbedRef(link)) : null;
}

// A bound text stands for its container.
const holderOf = (el, byId) => (isTextEl(el) && el.containerId && byId.get(el.containerId) ? byId.get(el.containerId) : el);

// refKey -> the card on the canvas that stands for it (the shape, not its bound text). Arrows never count.
export function cardIndex(elements) {
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const out = new Map();
  for (const el of live) {
    if (el.type === "arrow" || el.type === "line" || (isTextEl(el) && el.containerId && byId.has(el.containerId))) continue;
    const key = refKey(resolveElementRef(el, live));
    if (key && !out.has(key)) out.set(key, el);
  }
  return out;
}

// True when a live arrow already joins the two cards, in either direction.
export function areConnected(elements, aId, bId) {
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const idOf = (id) => (byId.has(id) ? holderOf(byId.get(id), byId).id : id);
  for (const el of live) {
    if (el.type !== "arrow" || !el.startBinding?.elementId || !el.endBinding?.elementId) continue;
    const s = idOf(el.startBinding.elementId);
    const e = idOf(el.endBinding.elementId);
    if ((s === aId && e === bId) || (s === bId && e === aId)) return true;
  }
  return false;
}

function cardSize(title, measure) {
  const lines = String(title ?? "").split("\n");
  const widest = Math.max(1, ...lines.map((line) => {
    const fallback = line.length * FONT_SIZE * 0.6;
    return Math.max(1, Math.ceil(num(measure ? measure(line, FONT_SIZE) : fallback, fallback)));
  }));
  const textHeight = Math.max(1, Math.ceil(lines.length * FONT_SIZE * LINE_HEIGHT));
  return { lines, textWidth: widest, textHeight, width: widest + CARD_PAD_X * 2, height: textHeight + CARD_PAD_Y * 2 };
}

// One linked card (shape plus bound text), top-left corner at (x, y). Returns { rect, text }.
export function cardElements({ node, zone = "center", x = 0, y = 0, measure, newId } = {}) {
  const size = cardSize(node?.title, measure);
  const opts = newId ? { newId } : undefined;
  const rect = newElement("rectangle", {
    x: num(x), y: num(y), width: size.width, height: size.height, strokeWidth: 2, roughness: 1, fillStyle: "solid", roundness: null,
    backgroundColor: FILLS[Object.hasOwn(FILLS, zone) ? zone : "siblings"], link: cardLink(node),
  }, opts);
  const body = size.lines.join("\n");
  const text = newElement("text", {
    x: num(x) + (size.width - size.textWidth) / 2, y: num(y) + (size.height - size.textHeight) / 2,
    width: size.textWidth, height: size.textHeight, text: body, originalText: body, fontSize: FONT_SIZE,
    textAlign: "center", verticalAlign: "middle", containerId: rect.id, lineHeight: LINE_HEIGHT,
  }, opts);
  rect.boundElements = [{ id: text.id, type: "text" }];
  return { rect, text };
}

// One card centred on `at`, as a list ready for env.insert.
export function singleCard(node, at, { measure, newId } = {}) {
  const size = cardSize(node?.title, measure);
  const { rect, text } = cardElements({ node, zone: "center", x: num(at?.x) - size.width / 2, y: num(at?.y) - size.height / 2, measure, newId });
  return [rect, text];
}

const boxOf = (el) => ({ x: num(el.x), y: num(el.y), width: Math.max(0, num(el.width)), height: Math.max(0, num(el.height)) });
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// Boxes for one zone's group, `push` further out than the base gap. East and siblings start from `right`.
function layoutZone(items, zone, centre, push, right) {
  const total = (key) => items.reduce((sum, item) => sum + item[key], 0) + CARD_GAP * Math.max(0, items.length - 1);
  const out = [];
  if (zone === "north" || zone === "south") {
    let x = centre.x + centre.width / 2 - total("width") / 2;
    for (const item of items) {
      const y = zone === "north" ? centre.y - CENTRE_GAP - push - item.height : centre.y + centre.height + CENTRE_GAP + push;
      out.push({ x, y, width: item.width, height: item.height });
      x += item.width + CARD_GAP;
    }
    return out;
  }
  let y = centre.y + centre.height / 2 - total("height") / 2;
  for (const item of items) {
    const x = zone === "west" ? centre.x - CENTRE_GAP - push - item.width : right + CENTRE_GAP + push;
    out.push({ x, y, width: item.width, height: item.height });
    y += item.height + CARD_GAP;
  }
  return out;
}

// Neighbour cards and arrows around a centre card.
//   centre: { node, el }  `el` is the card already on the canvas, or null to make one at `viewportCentre`.
//   nodes:  neighbour rows { uid, kind, title, zone, label }, already capped.
// Returns { changed: Map, added: [], select: [ids], counts: { cards, existing, arrows } }. Nothing to do: `added` is empty.
export function neighbourElements({ centre, nodes = [], elements = [], viewportCentre = { x: 0, y: 0 }, measure, newId } = {}) {
  const none = { changed: new Map(), added: [], select: [], counts: { cards: 0, existing: 0, arrows: 0 } };
  if (!centre?.node) return none;
  const opts = newId ? { newId } : undefined;
  const live = liveElements(elements);
  const byId = new Map(live.map((el) => [el.id, el]));
  const index = cardIndex(live);

  const centreKey = refKey(nodeRef(centre.node));
  const centreFound = centre.el ? holderOf(centre.el, byId) : (centreKey ? index.get(centreKey) ?? null : null);
  const madeCentre = centreFound ? null : singleCard(centre.node, viewportCentre, { measure, newId });
  const centreCard = centreFound ?? madeCentre[0];
  const centreBox = boxOf(centreCard);
  const centreText = centreFound ? boundTextOf(live, centreFound) : null;

  const entries = new Map(); // card id -> boundElements entries to append
  const arrows = [];
  const connect = (other, label) => {
    const geom = arrowGeometry(centreBox, boxOf(other));
    const arrow = newElement("arrow", {
      x: geom.x, y: geom.y, width: geom.width, height: geom.height, points: geom.points, strokeWidth: 2, roughness: 1,
      startBinding: { elementId: centreCard.id, focus: 0, gap: CARD_BIND_GAP },
      endBinding: { elementId: other.id, focus: 0, gap: CARD_BIND_GAP },
    }, opts);
    const labelled = typeof label === "string" && label.trim() ? arrowLabelChange([], arrow, label, { measure, newId }) : null;
    arrows.push(labelled?.changed.get(arrow.id) ?? arrow, ...(labelled?.added ?? []));
    for (const id of [centreCard.id, other.id]) entries.set(id, [...(entries.get(id) ?? []), { id: arrow.id, type: "arrow" }]);
  };

  const planned = Object.fromEntries(ZONES.map((zone) => [zone, []]));
  let existing = 0;
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node.title !== "string" || !node.title.trim()) continue;
    const key = refKey(nodeRef(node));
    if (key && key === centreKey) continue;
    const found = key ? index.get(key) : null;
    if (found && found.id !== centreCard.id) {
      existing += 1;
      if (!found.locked && !areConnected(live, centreCard.id, found.id)) connect(found, node.label);
      continue;
    }
    planned[ZONES.includes(node.zone) ? node.zone : "siblings"].push({ node, ...cardSize(node.title, measure) });
  }

  const obstacles = live.filter((el) => el.type !== "arrow" && el.id !== centreCard.id && el.id !== centreText?.id).map(boxOf);
  const cards = [];
  let right = centreBox.x + centreBox.width;
  for (const zone of ZONES) {
    const items = planned[zone];
    if (!items.length) continue;
    let boxes = [];
    for (let step = 0; step <= PUSH_MAX; step++) {
      boxes = layoutZone(items, zone, centreBox, step * PUSH_STEP, zone === "siblings" ? right : centreBox.x + centreBox.width);
      if (!boxes.some((box) => obstacles.some((o) => overlaps(box, o)))) break;
    }
    if (zone === "east") right = Math.max(right, ...boxes.map((box) => box.x + box.width));
    obstacles.push(...boxes);
    items.forEach((item, i) => cards.push({ ...cardElements({ node: item.node, zone, x: boxes[i].x, y: boxes[i].y, measure, newId }), node: item.node }));
  }
  for (const card of cards) connect(card.rect, card.node.label);

  const arrowCount = arrows.filter((el) => el.type === "arrow").length;
  if (!cards.length && !arrowCount) return none;

  const fresh = new Set([...(madeCentre ?? []), ...cards.flatMap((card) => [card.rect, card.text])].map((el) => el.id));
  const changed = new Map();
  for (const [id, list] of entries) {
    if (fresh.has(id)) continue;
    const el = id === centreCard.id ? centreCard : byId.get(id);
    if (el) changed.set(id, bump(el, { boundElements: [...(el.boundElements || []), ...list] }));
  }
  for (const el of [...(madeCentre ?? []), ...cards.map((card) => card.rect)]) {
    if (el.type === "rectangle") el.boundElements = [...(el.boundElements || []), ...(entries.get(el.id) ?? [])];
  }
  const added = [...(madeCentre ?? []), ...cards.flatMap((card) => [card.rect, card.text]), ...arrows];
  return {
    changed,
    added,
    select: cards.length ? cards.map((card) => card.rect.id) : [centreCard.id],
    counts: { cards: cards.length, existing, arrows: arrowCount },
  };
}
