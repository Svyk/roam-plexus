import { liveElements } from "./scene.js";
import { orderFrames } from "./slides.js";
import { parseEmbedRef } from "./embeds.js";
import { rawText } from "./raw-text.js";

const isFrame = (el) => el.type === "frame" || el.type === "magicframe";
const mmOf = (el) => el?.customData?.plexus?.mm;
const isProjection = (el) => typeof el?.id === "string" && el.id.startsWith("pmm-");

// today: the page title of today's date ("September 30th, 2026"), or a Date / ISO string as a fallback.
function todayTitle(today) {
  if (typeof today === "string" && today) return today;
  const d = today instanceof Date ? today : today != null ? new Date(today) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : "today";
}

const cleanText = (s) => String(s ?? "").replace(/\r\n?/g, "\n").replace(/^\n+|\n+$/g, "").trim();

// One item string per element, or null when the element contributes nothing. Pure.
function itemString(el, textOf, today) {
  const plexus = el.customData?.plexus;
  if (typeof plexus?.embed === "string") {
    const ref = parseEmbedRef(plexus.embed);
    if (!ref) return plexus.embed.trim() || null;
    return ref.kind === "today" ? `[[${todayTitle(today)}]]` : ref.ref;
  }
  if (el.type === "image") {
    const url = el.customData?.firebaseUrl;
    if (typeof url !== "string" || !url) return null;
    return appendLink(`![](${url})`, el.link, today);
  }
  const text = cleanText(textOf(el));
  if (!text) return null;
  return appendLink(text, el.link, today);
}

function appendLink(text, link, today) {
  if (typeof link !== "string" || !link.trim()) return text;
  const raw = link.trim();
  const ref = parseEmbedRef(raw);
  const add = ref ? (ref.kind === "today" ? `[[${todayTitle(today)}]]` : ref.ref) : raw;
  if (text.includes(add) || text.includes(raw)) return text;
  return `${text} ${add}`;
}

// Reading order: by top y; items whose vertical centres lie within half the smaller height of the row's first item
// share a row, and a row sorts by x. Returns a new array.
function readingOrder(items) {
  const byTop = [...items].sort((a, b) => (a.y - b.y) || (a.x - b.x) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = [];
  let row = [];
  let anchor = null;
  const flush = () => {
    row.sort((a, b) => (a.x - b.x) || (a.y - b.y) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    out.push(...row);
    row = [];
  };
  for (const it of byTop) {
    if (anchor && Math.abs(it.cy - anchor.cy) <= 0.5 * Math.min(it.h, anchor.h)) {
      row.push(it);
      continue;
    }
    flush();
    anchor = it;
    row.push(it);
  }
  flush();
  return out;
}

// ---- Writing Machine options (SCR-75, REL-10) ----

export const OUTLINE_HEADINGS = Object.freeze(["off", "roam", "markdown"]);
export const OUTLINE_EDGE_LABELS = Object.freeze(["off", "inline", "nest"]);
export const OUTLINE_ORDERS = Object.freeze(["reading", "spatial"]);
export const OUTLINE_TEMPLATE = "{{text}}";
const TEMPLATE_MAX = 400;

/** Clean outline options; anything unknown falls back to the output the command always gave. */
export function sanitizeOutlineOptions(raw = {}) {
  const o = raw && typeof raw === "object" ? raw : {};
  const depth = Number.parseInt(o.headingDepth, 10);
  const template = typeof o.template === "string" && o.template.trim() ? o.template.slice(0, TEMPLATE_MAX) : OUTLINE_TEMPLATE;
  return {
    headings: OUTLINE_HEADINGS.includes(o.headings) ? o.headings : "off",
    headingDepth: Number.isFinite(depth) ? Math.max(1, Math.min(3, depth)) : 2,
    template,
    edgeLabels: OUTLINE_EDGE_LABELS.includes(o.edgeLabels) ? o.edgeLabels : "off",
    order: OUTLINE_ORDERS.includes(o.order) ? o.order : "reading",
    embeds: o.embeds === true,
  };
}

const SEP = "[\\s:;,\\-–—·|→]*";
const GAP = "\u0000";
/**
 * Fill a template: {{text}} the element's words, {{title}} its frame's name, {{edge}} the label of the arrow it
 * nests under, {{ref}} its link or embed ref, {{depth}} its depth (1 at the top). A token with no value takes the
 * separator next to it and any brackets round it with it; the element's own words are never trimmed. Unknown tokens
 * stay as written.
 */
export function fillTemplate(template, values) {
  const tpl = typeof template === "string" && template ? template : OUTLINE_TEMPLATE;
  if (tpl === OUTLINE_TEMPLATE) return String(values.text ?? "");
  const filled = [];
  let out = tpl.replace(/\{\{\s*(text|title|edge|ref|depth)\s*\}\}/g, (_, k) => {
    const v = String(values[k] ?? "");
    if (!v) return GAP;
    filled.push(v);
    return `\u0001${filled.length - 1}\u0001`;
  });
  out = out.replace(new RegExp(`[(\\[{]\\s*${GAP}\\s*[)\\]}]`, "g"), GAP);
  out = out.replace(new RegExp(`^${SEP}${GAP}${SEP}`, "gm"), "").replace(new RegExp(`${SEP}${GAP}${SEP}$`, "gm"), "").replace(new RegExp(`${GAP}${SEP}`, "g"), "");
  out = out.replace(/\u0001(\d+)\u0001/g, (_, i) => filled[Number(i)]);
  return out.replace(/[ \t]{2,}/g, " ").trim();
}

// Kahn per bucket over the arrows whose two ends are both items of the bucket. Returns nested nodes.
function buildBucket(items, edges, opts = null) {
  if (!items.length) return [];
  const ordered = readingOrder(items);
  const ids = new Set(items.map((i) => i.id));
  const byId = new Map(items.map((i) => [i.id, i]));
  // incoming[v] = Set of sources; deduped, self loops dropped.
  const incoming = new Map(items.map((i) => [i.id, new Set()]));
  for (const [from, to] of edges) {
    if (from === to || !ids.has(from) || !ids.has(to)) continue;
    incoming.get(to).add(from);
  }
  const emitted = new Set();
  const topo = [];
  const kept = new Map(items.map((i) => [i.id, new Set()]));
  const remaining = new Set(ids);
  while (remaining.size) {
    let pick = null;
    for (const it of ordered) {
      if (!remaining.has(it.id)) continue;
      let open = false;
      for (const src of incoming.get(it.id)) if (!emitted.has(src)) { open = true; break; }
      if (!open) { pick = it; break; }
    }
    if (!pick) {
      pick = ordered.find((it) => remaining.has(it.id));
      // A cycle: drop this item's incoming edges from items not yet emitted.
      for (const src of [...incoming.get(pick.id)]) if (!emitted.has(src)) incoming.get(pick.id).delete(src);
    }
    for (const src of incoming.get(pick.id)) kept.get(pick.id).add(src);
    remaining.delete(pick.id);
    emitted.add(pick.id);
    topo.push(pick.id);
  }
  if (!opts) {
    const nodes = new Map(topo.map((id) => [id, { string: byId.get(id).string, heading: 0, children: byId.get(id).back ? [{ string: `((${byId.get(id).back}))`, heading: 0, children: [] }] : [] }]));
    const roots = [];
    for (const id of topo) {
      const srcs = kept.get(id);
      if (srcs.size === 1) nodes.get([...srcs][0]).children.push(nodes.get(id));
      else roots.push(nodes.get(id));
    }
    return roots;
  }
  return shapeBucket(topo, kept, byId, opts);
}

// Options path: parent of each item (one kept source), arrow labels, spatial fork order, template, visuals.
function shapeBucket(topo, kept, byId, opts) {
  const { options, labels, visuals, title, aux } = opts;
  const parentOf = new Map();
  for (const id of topo) {
    const srcs = kept.get(id);
    parentOf.set(id, srcs.size === 1 ? [...srcs][0] : null);
  }
  const kidsOf = new Map(topo.map((id) => [id, []]));
  const roots = [];
  for (const id of topo) {
    const p = parentOf.get(id);
    if (p) kidsOf.get(p).push(id); else roots.push(id);
  }
  if (options.order === "spatial") {
    // A fork's branches read across the way they leave it: side by side when they go down, top to bottom otherwise.
    for (const [pid, kids] of kidsOf) {
      if (kids.length < 2) continue;
      const p = byId.get(pid);
      const px = p.x + p.w / 2;
      const py = p.cy;
      let dx = 0;
      let dy = 0;
      for (const k of kids) { const it = byId.get(k); dx += it.x + it.w / 2 - px; dy += it.cy - py; }
      const across = Math.abs(dy) > Math.abs(dx);
      kids.sort((a, b) => {
        const A = byId.get(a);
        const B = byId.get(b);
        const ka = across ? A.x + A.w / 2 : A.cy;
        const kb = across ? B.x + B.w / 2 : B.cy;
        return (ka - kb) || (a < b ? -1 : a > b ? 1 : 0);
      });
    }
  }
  const edgeOf = (id) => {
    const p = parentOf.get(id);
    return p && labels instanceof Map ? labels.get(`${p}\n${id}`) ?? "" : "";
  };
  const make = (id, depth) => {
    const it = byId.get(id);
    const edge = edgeOf(id);
    const inline = options.edgeLabels === "inline" && edge && !/\{\{\s*edge\s*\}\}/.test(options.template);
    const text = fillTemplate(options.template, { text: it.string, title: title ?? "", edge: options.edgeLabels === "off" ? "" : edge, ref: it.ref ?? "", depth: depth + 1 });
    const node = { string: inline ? `${edge}: ${text}` : text || it.string, heading: 0, children: [] };
    const extra = [];
    if (it.back) extra.push(`((${it.back}))`);
    for (const uid of (visuals instanceof Map ? visuals.get(id) : null) || []) if (!extra.includes(`((${uid}))`)) extra.push(`((${uid}))`);
    for (const e of extra) { const a = { string: e, heading: 0, children: [] }; aux.add(a); node.children.push(a); }
    const groups = new Map();
    for (const k of kidsOf.get(id)) {
      const child = make(k, depth + 1);
      const label = options.edgeLabels === "nest" ? edgeOf(k) : "";
      if (!label) { node.children.push(child); continue; }
      if (!groups.has(label)) {
        const g = { string: `**${label.replace(/\*\*/g, "")}**`, heading: 0, children: [] };
        aux.add(g);
        groups.set(label, g);
        node.children.push(g);
      }
      groups.get(label).children.push(child);
    }
    return node;
  };
  return roots.map((id) => make(id, 0));
}

// Heading levels on forks: a node with drawn children at depth d (0 at the top) gets level base + d, while d is
// below `depth` and the level is at most 3. Roam headings go on the block; Markdown headings go into the text.
function applyHeadings(nodes, { mode, depth, base, aux }) {
  if (mode === "off") return;
  const walk = (list, d) => {
    for (const node of list) {
      if (aux.has(node)) { walk(node.children, d); continue; }
      const forks = node.children.some((c) => !aux.has(c) || c.children.length);
      const level = base + d;
      if (forks && d < depth && level <= 3) {
        if (mode === "roam") node.heading = level;
        else node.string = `${"#".repeat(level)} ${node.string}`;
      }
      walk(node.children, d + 1);
    }
  };
  walk(nodes, 0);
}

const countNodes = (nodes) => nodes.reduce((n, node) => n + 1 + countNodes(node.children), 0);

// elements: the drawing's elements (deleted ones are ignored). selection: an array/Set of element ids limits the
// outline to those elements (a bound text maps to its container, a frame brings its children); null means all.
// Returns { nodes: [{ string, heading, children }], count }; count includes headings.
// notes: a Map of frame id to outline nodes; they are written as the last children of that frame's heading.
// backs: a Map of element id to the uid of its back block; that card's block gets a child ((uid)), a live ref.
// Frames are written in slide order (orderFrames).
// options (SCR-75): {headings, headingDepth, template, edgeLabels, order, embeds} (sanitizeOutlineOptions); null keeps
// the original output. visuals: a Map of element or frame id to block uids of regions or fronts, written as ((uid))
// children when options.embeds is on.
export function elementsToOutline(elements, { selection = null, today, notes = null, backs = null, options = null, visuals = null } = {}) {
  const live = liveElements(elements);
  const frames = orderFrames(live);
  const frameIds = new Set(frames.map((f) => f.id));
  const frameName = new Map(frames.map((f, i) => [f.id, String(f.name ?? "").trim() || `Frame ${i + 1}`]));
  const byId = new Map(live.map((el) => [el.id, el]));

  const boundText = new Map(); // container id -> bound text element
  for (const el of live) {
    if (el.type === "text" && el.containerId && byId.has(el.containerId)) boundText.set(el.containerId, el);
  }
  // element id -> item id (a bound text maps to its container)
  const itemIdOf = (id) => {
    const el = byId.get(id);
    if (!el) return null;
    if (el.type === "text" && el.containerId && byId.has(el.containerId)) return el.containerId;
    return el.id;
  };

  let allowed = null;
  let selectedFrames = new Set();
  if (selection != null) {
    allowed = new Set();
    const ids = [...selection];
    for (const id of ids) {
      const el = byId.get(id);
      if (!el) continue;
      if (isFrame(el)) {
        selectedFrames.add(el.id);
        for (const child of live) if (child.frameId === el.id) allowed.add(itemIdOf(child.id));
      } else {
        allowed.add(itemIdOf(id));
      }
    }
  }

  const items = [];
  const mapSeen = new Set();
  for (const el of live) {
    if (isFrame(el) || el.type === "arrow" || el.type === "line") continue;
    if (el.type === "text" && el.containerId && byId.has(el.containerId)) continue;
    if (isProjection(el)) {
      const mm = mmOf(el);
      if (!mm?.root || typeof mm.uid !== "string" || mapSeen.has(mm.uid)) continue;
      if (allowed && !allowed.has(el.id)) continue;
      mapSeen.add(mm.uid);
      items.push(makeItem(el, `((${mm.uid}))`));
      continue;
    }
    if (allowed && !allowed.has(el.id)) continue;
    const textOf = (e) => (boundText.get(e.id) ? rawText(boundText.get(e.id)) : e.type === "text" ? rawText(e) : "");
    const string = itemString(el, textOf, today);
    if (string) items.push(makeItem(el, string, backs instanceof Map ? backs.get(el.id) : null, refOf(el, today)));
  }

  const frameOf = (item) => (frameIds.has(item.frameId) ? item.frameId : null);
  const buckets = new Map(); // frame id | null -> items
  for (const it of items) {
    const key = frameOf(it);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(it);
  }

  // Arrows between two items of the same bucket.
  const itemById = new Map(items.map((i) => [i.id, i]));
  const edgesByBucket = new Map();
  for (const el of live) {
    if (el.type !== "arrow") continue;
    const s = el.startBinding?.elementId, e = el.endBinding?.elementId;
    if (!s || !e) continue;
    const from = itemIdOf(s), to = itemIdOf(e);
    if (!itemById.has(from) || !itemById.has(to)) continue;
    const bf = frameOf(itemById.get(from)), bt = frameOf(itemById.get(to));
    if (bf !== bt) continue;
    if (!edgesByBucket.has(bf)) edgesByBucket.set(bf, []);
    edgesByBucket.get(bf).push([from, to]);
  }

  const opt = options ? sanitizeOutlineOptions(options) : null;
  const labels = opt ? edgeLabelsOf(live, itemIdOf, itemById) : null;
  const vis = opt && opt.embeds && visuals instanceof Map ? visuals : null;
  const aux = new Set();
  const shape = (title) => (opt ? { options: opt, labels, visuals: vis, title, aux } : null);
  const nodes = [];
  const frameNodes = new Set();
  for (const f of frames) {
    const bucket = buckets.get(f.id) || [];
    if (allowed && !bucket.length && !selectedFrames.has(f.id)) continue;
    const slideNotes = notes instanceof Map ? notes.get(f.id) : null;
    const body = buildBucket(bucket, edgesByBucket.get(f.id) || [], shape(frameName.get(f.id)));
    if (opt) applyHeadings(body, { mode: opt.headings, depth: opt.headingDepth, base: 3, aux });
    const front = [];
    for (const uid of (vis ? vis.get(f.id) : null) || []) { const a = { string: `((${uid}))`, heading: 0, children: [] }; aux.add(a); front.push(a); }
    const fnode = { string: frameName.get(f.id), heading: 2, children: [...front, ...body, ...(Array.isArray(slideNotes) ? slideNotes : [])] };
    frameNodes.add(fnode);
    nodes.push(fnode);
  }
  const free = buildBucket(buckets.get(null) || [], edgesByBucket.get(null) || [], shape(""));
  if (opt) applyHeadings(free, { mode: opt.headings, depth: opt.headingDepth, base: 1, aux });
  nodes.push(...free);
  if (opt && opt.headings === "markdown") {
    for (const n of frameNodes) { n.string = `## ${n.string}`; n.heading = 0; }
  }
  return { nodes, count: countNodes(nodes) };
}

function makeItem(el, string, back = null, ref = "") {
  const x = Number(el.x) || 0, y = Number(el.y) || 0;
  const w = Number(el.width) || 0, h = Number(el.height) || 0;
  return { id: el.id, frameId: el.frameId ?? null, string, x, y, w, h, cy: y + h / 2, back: typeof back === "string" && back ? back : null, ref };
}

// The ref an element carries: its embed, else its link when that is a Roam ref; "" otherwise.
function refOf(el, today) {
  const embed = el.customData?.plexus?.embed;
  const raw = typeof embed === "string" && embed.trim() ? embed.trim() : typeof el.link === "string" ? el.link.trim() : "";
  if (!raw) return "";
  const ref = parseEmbedRef(raw);
  if (!ref) return typeof embed === "string" ? raw : "";
  return ref.kind === "today" ? `[[${todayTitle(today)}]]` : ref.ref;
}

// "from\nto" -> the label text of the first labelled arrow between two items.
function edgeLabelsOf(live, itemIdOf, itemById) {
  const textOf = new Map();
  for (const el of live) if (el.type === "text" && el.containerId) textOf.set(el.containerId, cleanText(rawText(el)).replace(/\s+/g, " "));
  const out = new Map();
  for (const el of live) {
    if (el.type !== "arrow") continue;
    const s = el.startBinding?.elementId, e = el.endBinding?.elementId;
    if (!s || !e) continue;
    const from = itemIdOf(s), to = itemIdOf(e);
    if (!itemById.has(from) || !itemById.has(to)) continue;
    const label = textOf.get(el.id) || "";
    const key = `${from}\n${to}`;
    if (label && !out.get(key)) out.set(key, label);
  }
  return out;
}

// Roam markdown: "- " bullets, two spaces per level, "- ## Name" for frame headings. A multi-line item continues on
// lines indented under its bullet; with multiline: false its lines are joined with spaces.
export function outlineToMarkdown(tree, { multiline = true } = {}) {
  const nodes = Array.isArray(tree) ? tree : tree?.nodes || [];
  const lines = [];
  const walk = (list, depth) => {
    const pad = "  ".repeat(depth);
    for (const node of list) {
      const prefix = node.heading > 0 ? `${"#".repeat(Math.min(3, node.heading))} ` : "";
      const parts = String(node.string ?? "").split("\n");
      if (multiline) {
        lines.push(`${pad}- ${prefix}${parts[0]}`);
        for (const rest of parts.slice(1)) lines.push(`${pad}  ${rest}`);
      } else {
        lines.push(`${pad}- ${prefix}${parts.map((p) => p.trim()).filter(Boolean).join(" ")}`);
      }
      walk(node.children || [], depth + 1);
    }
  };
  walk(nodes, 0);
  return lines.join("\n");
}
