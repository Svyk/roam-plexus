// Mermaid flowcharts without the mermaid library: shapes, link styles, chains, "A & B" groups, subgraphs and a layered
// layout for any directed graph (cycles included). A statement that cannot be read is skipped and reported, not fatal.
import { createBuilder } from "./build.js";
import { cardElement } from "./neighbours.js";
import { layoutNodes } from "./layout-tools.js";
import { rawText } from "./raw-text.js";

export const MERMAID_BLOCK = "{{[[mermaid]]}}";

const DIRECTIONS = { TD: "down", TB: "down", LR: "right", RL: "left", BT: "up" };
const HEADER = /^(?:flowchart|graph)(?:\s+(TD|TB|LR|RL|BT))?\s*;?$/i;
const IGNORED = /^(?:classDef|class|style|linkStyle|click|direction|accTitle|accDescr|callback|href)(?:\s|$)/i;
const ID_CHAR = /[A-Za-z0-9_À-￿]/;

// Opening text, closing texts and drawing of every node shape. "round" covers rounded and stadium shapes.
const SHAPES = [
  ["(((", [")))"], "circle"],
  ["[(", [")]"], "rect"],
  ["([", ["])"], "round"],
  ["((", ["))"], "circle"],
  ["{{", ["}}"], "diamond"],
  ["[[", ["]]"], "rect"],
  ["[/", ["/]", "\\]"], "rect"],
  ["[\\", ["\\]", "/]"], "rect"],
  ["{", ["}"], "diamond"],
  ["[", ["]"], "rect"],
  ["(", [")"], "round"],
  [">", ["]"], "rect"],
];

const cleanText = (text) => String(text).replace(/<br\s*\/?>/gi, "\n").replace(/\s*\n\s*/g, "\n").trim();
const unquote = (text) => String(text).trim().replace(/^"(.*)"$/s, "$1");

// Splits a line into statements on ";" outside quotes and brackets.
function splitStatements(line) {
  const out = [];
  let depth = 0;
  let quoted = false;
  let cur = "";
  for (const ch of line) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted) {
      if ("[({".includes(ch)) depth += 1;
      else if ("])}".includes(ch)) depth = Math.max(0, depth - 1);
      else if (ch === ";" && depth === 0) { out.push(cur); cur = ""; continue; }
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((t) => t.trim()).filter(Boolean);
}

// One node at s[start]: id, optional shape text, optional ":::class". Returns { node, i } or null.
function readNode(s, start) {
  let i = start;
  while (i < s.length && ID_CHAR.test(s[i])) i += 1;
  if (i === start) return null;
  const id = s.slice(start, i);
  if (id === "end") return null;
  const node = { id, label: null, shape: null };
  const shape = SHAPES.find(([open]) => s.startsWith(open, i));
  if (shape) {
    const [open, closers, kind] = shape;
    let j = i + open.length;
    let label;
    if (s[j] === '"') {
      const q = s.indexOf('"', j + 1);
      if (q < 0) return null;
      label = s.slice(j + 1, q);
      j = q + 1;
      const closer = closers.find((c) => s.startsWith(c, j));
      if (!closer) return null;
      j += closer.length;
    } else {
      let at = -1;
      let used = "";
      for (const c of closers) {
        const k = s.indexOf(c, j);
        if (k >= 0 && (at < 0 || k < at)) { at = k; used = c; }
      }
      if (at < 0) return null;
      label = s.slice(j, at);
      j = at + used.length;
    }
    node.label = cleanText(label) || null;
    node.shape = kind;
    i = j;
  }
  const cls = /^:::[A-Za-z0-9_-]+/.exec(s.slice(i));
  if (cls) i += cls[0].length;
  return { node, i };
}

const skipSpace = (s, i) => { let k = i; while (k < s.length && /\s/.test(s[k])) k += 1; return k; };

const HEADS = { ">": "arrow", o: "circle_outline", x: "bar" };

// A link at s[start]: { i, label, dashed, thick, head, tail }. Returns null when there is none.
function readLink(s, start) {
  const rest = s.slice(start);
  // "-- text -->", "== text ==>", "-. text .->"
  const withText = /^(<?)(--|==|-\.)\s+(.+?)\s+(-->|--->|---|--[ox]|==>|===|==[ox]|\.->|\.-)(?=\s|$)/.exec(rest);
  if (withText) {
    const [whole, back, open, text, close] = withText;
    const last = close[close.length - 1];
    return {
      i: start + whole.length, label: cleanText(unquote(text)), dashed: open === "-.", thick: open === "==",
      head: HEADS[last] ?? null, tail: back ? "arrow" : null,
    };
  }
  const plain = /^(<?)(-\.+-|-{2,}|={2,})([>ox])?/.exec(rest);
  if (!plain) return null;
  let [whole, back, body, end] = plain;
  if ((end === "o" || end === "x") && rest[whole.length] !== undefined && !/[\s|]/.test(rest[whole.length])) {
    whole = whole.slice(0, -1);
    end = undefined;
  }
  let i = start + whole.length;
  let label = "";
  const piped = /^\s*\|([^|]*)\|/.exec(s.slice(i));
  if (piped) { label = cleanText(unquote(piped[1])); i += piped[0].length; }
  return { i, label, dashed: body.startsWith("-."), thick: body.startsWith("="), head: HEADS[end] ?? null, tail: back ? "arrow" : null };
}

// "A & B" group at s[start]. Returns { nodes, i } or null.
function readGroup(s, start) {
  const nodes = [];
  let i = skipSpace(s, start);
  for (;;) {
    const got = readNode(s, i);
    if (!got) return null;
    nodes.push(got.node);
    i = skipSpace(s, got.i);
    if (s[i] === "&") { i = skipSpace(s, i + 1); continue; }
    return { nodes, i };
  }
}

// One statement: { nodes, edges: [{ from, to, link }] } or null.
function readStatement(s) {
  const first = readGroup(s, 0);
  if (!first) return null;
  const nodes = [...first.nodes];
  const edges = [];
  let prev = first.nodes;
  let i = first.i;
  while (i < s.length) {
    const link = readLink(s, i);
    if (!link) return null;
    const next = readGroup(s, link.i);
    if (!next) return null;
    nodes.push(...next.nodes);
    for (const a of prev) for (const b of next.nodes) edges.push({ from: a.id, to: b.id, link });
    prev = next.nodes;
    i = next.i;
  }
  return { nodes, edges };
}

// Lines without blanks, front matter and %% comments, with their 1-based line number.
function sourceLines(text) {
  const raw = String(text ?? "").replace(/^﻿/, "").split(/\r\n|\r|\n/);
  let i = 0;
  if (raw[0]?.trim() === "---") {
    let j = 1;
    while (j < raw.length && raw[j].trim() !== "---") j += 1;
    if (j < raw.length) i = j + 1;
  }
  const out = [];
  for (; i < raw.length; i += 1) {
    const t = raw[i].trim();
    if (t && !t.startsWith("%%")) out.push({ n: i + 1, text: t });
  }
  return out;
}

// Text after "subgraph": `id [Title]`, `id["Title"]`, `Title` or `id`. Returns { id, title }.
function readSubgraph(rest) {
  const m = /^([A-Za-z0-9_À-￿]+)\s*\[\s*(.*?)\s*\]$/.exec(rest);
  if (m) return { id: m[1], title: cleanText(unquote(m[2])) || m[1] };
  const plain = unquote(rest);
  return { id: plain.replace(/\s+/g, "_"), title: cleanText(plain) };
}

// Parses flowchart or graph text. Returns { dir, layout, nodes, edges, subgraphs, skipped }, or null when the text is not a
// flowchart or holds no node. nodes: { id, label, shape ("rect" | "round" | "circle" | "diamond"), group? }. edges: { from,
// to, label } plus dashed / thick / head / tail only when they differ from a plain arrow. A node inside nested subgraphs
// belongs to the innermost one. skipped: [{ n, text }], every statement that could not be read (n is the line number).
export function parseFlowchart(text) {
  const lines = sourceLines(text);
  if (!lines.length) return null;
  const head = HEADER.exec(lines[0].text);
  if (!head) return null;
  const raw = (head[1] || "TD").toUpperCase();
  const dir = raw === "TB" ? "TD" : raw;
  const body = [];
  for (const { n, text: t } of lines.slice(1)) for (const part of splitStatements(t)) body.push({ n, text: part });
  const groupIds = new Set();
  for (const { text: t } of body) {
    const m = /^subgraph\s+(.+)$/i.exec(t);
    if (m) groupIds.add(readSubgraph(m[1]).id);
  }
  const nodes = new Map();
  const edges = [];
  const subgraphs = [];
  const skipped = [];
  const stack = [];
  const addNode = (node) => {
    let known = nodes.get(node.id);
    if (!known) {
      known = { id: node.id, label: node.label || node.id, shape: node.shape || "rect", named: !!node.label, shaped: !!node.shape };
      if (stack.length) known.group = stack[stack.length - 1].id;
      nodes.set(node.id, known);
      return;
    }
    if (node.label && !known.named) { known.label = node.label; known.named = true; }
    if (node.shape && !known.shaped) { known.shape = node.shape; known.shaped = true; }
    if (!known.group && stack.length) known.group = stack[stack.length - 1].id;
  };
  for (const { n, text: t } of body) {
    const sub = /^subgraph\s+(.+)$/i.exec(t);
    if (sub) {
      const made = readSubgraph(sub[1]);
      subgraphs.push(made);
      stack.push(made);
      continue;
    }
    if (/^end$/i.test(t)) { stack.pop(); continue; }
    if (IGNORED.test(t)) continue;
    const st = readStatement(t);
    if (!st || st.nodes.some((node) => groupIds.has(node.id))) { skipped.push({ n, text: t }); continue; }
    for (const node of st.nodes) addNode(node);
    for (const { from, to, link } of st.edges) {
      if (from === to) continue;
      const edge = { from, to, label: link.label };
      if (link.dashed) edge.dashed = true;
      if (link.thick) edge.thick = true;
      if (link.head !== "arrow") edge.head = link.head;
      if (link.tail) edge.tail = link.tail;
      edges.push(edge);
    }
  }
  if (!nodes.size) return null;
  const list = [...nodes.values()].map(({ named: _n, shaped: _s, ...node }) => node);
  const used = new Set(list.map((node) => node.group).filter(Boolean));
  return { dir, layout: DIRECTIONS[dir], nodes: list, edges, subgraphs: subgraphs.filter((g) => used.has(g.id)), skipped };
}

// "Skipped 2 lines: ..." for a toast, or "" when nothing was skipped.
export function skippedNote(parsed, max = 3) {
  const list = parsed?.skipped ?? [];
  if (!list.length) return "";
  const shown = list.slice(0, max).map((s) => (s.text.length > 40 ? `${s.text.slice(0, 37)}...` : s.text));
  return `Skipped ${list.length} ${list.length === 1 ? "line" : "lines"}: ${shown.join("; ")}${list.length > max ? "; ..." : ""}`;
}

const FRAME_PAD = 24;

export function flowchartElements(parsed, { measure, newId, origin = { x: 0, y: 0 } } = {}) {
  if (!parsed?.nodes?.length) return [];
  const builder = createBuilder({ measure, newId });
  const ids = new Map();
  for (const node of parsed.nodes) {
    const shape = node.shape || "rect";
    builder.sharpness(shape === "rect" ? "sharp" : "round");
    const type = shape === "diamond" ? "diamond" : shape === "circle" ? "ellipse" : "rectangle";
    ids.set(node.id, builder.box(node.label || node.id, { type }));
  }
  const arrows = [];
  const drawn = [];
  for (const edge of parsed.edges) {
    const from = ids.get(edge.from);
    const to = ids.get(edge.to);
    if (!from || !to || edge.from === edge.to) continue;
    const opts = {};
    if (edge.label) opts.label = edge.label;
    if (edge.dashed) opts.strokeStyle = "dashed";
    if (edge.thick) opts.strokeWidth = 4;
    if ("head" in edge) opts.endArrowhead = edge.head;
    if (edge.tail) opts.startArrowhead = edge.tail;
    arrows.push({ id: builder.arrow(from, to, opts), from: edge.from, to: edge.to });
    drawn.push(edge);
  }
  const index = new Map(parsed.nodes.map((node, i) => [node.id, i]));
  const sizes = parsed.nodes.map((node) => builder.size(ids.get(node.id)));
  const labelled = drawn.filter((e) => e.label);
  const labelW = labelled.length ? Math.max(...labelled.map((e) => Math.ceil(typeof measure === "function" ? measure(e.label, 16) : e.label.length * 9))) : 0;
  const graph = drawn.map((e) => [index.get(e.from), index.get(e.to)]);
  const spots = layoutNodes(sizes.map((s) => ({ x: 0, y: 0, w: s.width, h: s.height })), graph, {
    kind: "layered", direction: parsed.layout || "down", layerGap: Math.max(80, labelW + 56), nodeGap: 40,
  });
  const minX = Math.min(...spots.map((p) => p.x));
  const minY = Math.min(...spots.map((p) => p.y));
  const boxes = parsed.nodes.map((_, i) => ({ x: origin.x + spots[i].x - minX, y: origin.y + spots[i].y - minY, w: sizes[i].width, h: sizes[i].height }));
  parsed.nodes.forEach((node, i) => builder.place(ids.get(node.id), boxes[i].x, boxes[i].y));
  for (const group of parsed.subgraphs ?? []) {
    const members = parsed.nodes.filter((node) => node.group === group.id);
    if (!members.length) continue;
    const mine = members.map((node) => boxes[index.get(node.id)]);
    const x1 = Math.min(...mine.map((b) => b.x)) - FRAME_PAD;
    const y1 = Math.min(...mine.map((b) => b.y)) - FRAME_PAD - 8;
    const x2 = Math.max(...mine.map((b) => b.x + b.w)) + FRAME_PAD;
    const y2 = Math.max(...mine.map((b) => b.y + b.h)) + FRAME_PAD;
    builder.frame(x1, y1, x2 - x1, y2 - y1, { name: group.title, children: members.map((node) => ids.get(node.id)) });
  }
  const out = builder.elements();
  bendMutualArrows(out, arrows, new Map(parsed.nodes.map((node, i) => [node.id, boxes[i]])), parsed.layout || "down");
  return out;
}

// Two arrows between the same pair of shapes (A to B and B to A) would lie on one line. The one that runs with the
// layout stays straight; the other goes round the outside, at least BEND_GAP from the straight one's line, with its
// label on the bend and clear of the straight one's label.
const BEND_GAP = 48;
const HEAD_SHIFT = 28;
const HEAD_GAP = 24;
function bendMutualArrows(elements, arrows, boxes, layout) {
  const forward = { down: (a, b) => b.y - a.y, up: (a, b) => a.y - b.y, right: (a, b) => b.x - a.x, left: (a, b) => a.x - b.x }[layout] ?? ((a, b) => b.y - a.y);
  const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
  const firstOf = new Map();
  arrows.forEach((a, i) => { if (!firstOf.has(`${a.from}>${a.to}`)) firstOf.set(`${a.from}>${a.to}`, i); });
  const byId = new Map(elements.map((el) => [el.id, el]));
  const labelOf = (id) => elements.find((child) => child.type === "text" && child.containerId === id);
  arrows.forEach((a, i) => {
    const back = firstOf.get(`${a.to}>${a.from}`);
    if (back === undefined) return;
    const f = boxes.get(a.from);
    const t = boxes.get(a.to);
    if (!f || !t) return;
    const run = forward(centre(f), centre(t));
    if (!(run < 0 || (run === 0 && i > back))) return;
    const el = byId.get(a.id);
    if (!el || !Array.isArray(el.points) || el.points.length !== 2) return;
    const [dx, dy] = el.points[1];
    const len = Math.hypot(dx, dy);
    if (!(len > 1)) return;
    const nx = -dy / len;
    const ny = dx / len;
    const half = (child) => (child ? (child.width * Math.abs(nx) + child.height * Math.abs(ny)) / 2 : 0);
    const mine = labelOf(el.id);
    const other = labelOf(arrows[back].id);
    const bow = Math.max(BEND_GAP, half(mine) + half(other) + 14);
    const apex = [el.x + dx / 2 + nx * bow, el.y + dy / 2 + ny * bow];
    // Both ends slide sideways onto the bend's side, so the two arrowheads at a shape are apart, not side by side.
    const room = (b) => (b.w * Math.abs(nx) + b.h * Math.abs(ny)) / 2 - 3;
    const shift = Math.max(HEAD_GAP, Math.min(HEAD_SHIFT, room(f), room(t)));
    const ux = dx / len;
    const uy = dy / len;
    const exit = (b, sx, sy) => {
      const relx = nx * shift;
      const rely = ny * shift;
      const tx = Math.abs(sx) > 1e-9 ? (Math.sign(sx) * b.w / 2 - relx) / sx : Infinity;
      const ty = Math.abs(sy) > 1e-9 ? (Math.sign(sy) * b.h / 2 - rely) / sy : Infinity;
      return Math.max(0, Math.min(tx, ty));
    };
    const cf = centre(f);
    const ct = centre(t);
    const gap = 4;
    const start = [cf.x + nx * shift + ux * (exit(f, ux, uy) + gap), cf.y + ny * shift + uy * (exit(f, ux, uy) + gap)];
    const end = [ct.x + nx * shift - ux * (exit(t, -ux, -uy) + gap), ct.y + ny * shift - uy * (exit(t, -ux, -uy) + gap)];
    const mid = [apex[0] - start[0], apex[1] - start[1]];
    const last = [end[0] - start[0], end[1] - start[1]];
    el.x = start[0];
    el.y = start[1];
    el.points = [[0, 0], mid, last];
    el.roundness = { type: 2 };
    el.width = Math.max(0, last[0], mid[0]) - Math.min(0, last[0], mid[0]);
    el.height = Math.max(0, last[1], mid[1]) - Math.min(0, last[1], mid[1]);
    if (mine) {
      mine.x = apex[0] - mine.width / 2;
      mine.y = apex[1] - mine.height / 2;
    }
  });
}

function cleanLabel(value, fallback) {
  const text = String(value ?? "").replace(/[\r\n|[\]]/g, " ").replace(/\s+/g, " ").trim();
  return text || fallback;
}

function cardLabel(el, byId) {
  for (const child of byId.values()) {
    if (!child || child.isDeleted || child.type !== "text" || child.containerId !== el.id) continue;
    const text = rawText(child) || child.text;
    if (text && String(text).trim()) return String(text);
  }
  const embed = el.customData?.plexus?.embed;
  if (typeof embed === "string" && embed.trim()) return embed;
  if (typeof el.link === "string" && el.link.trim()) return el.link;
  return "card";
}

function pickCards(elements, selectedIds) {
  const live = (elements || []).filter((el) => el && !el.isDeleted);
  const byId = new Map(live.map((el) => [el.id, el]));
  const selected = new Set(selectedIds || []);
  const take = (ids) => {
    const out = [];
    const seen = new Set();
    for (const el of live) {
      if (ids && !ids.has(el.id)) continue;
      const card = cardElement(el, byId);
      if (!card || seen.has(card.id)) continue;
      seen.add(card.id);
      out.push(card);
    }
    return out;
  };
  const picked = selected.size ? take(selected) : [];
  const cards = picked.length ? picked : take(null);
  cards.sort((a, b) => a.y - b.y || a.x - b.x || String(a.id).localeCompare(String(b.id)));
  return { cards, byId };
}

function boundEnds(arrow, byId, index) {
  const endOf = (binding) => {
    const el = binding?.elementId ? byId.get(binding.elementId) : null;
    const card = cardElement(el, byId);
    return card ? index.get(card.id) || null : null;
  };
  return { from: endOf(arrow.startBinding), to: endOf(arrow.endBinding) };
}

export function flowchartFromCards(elements, selectedIds) {
  const { cards, byId } = pickCards(elements, selectedIds);
  if (!cards.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const card of cards) {
    minX = Math.min(minX, card.x);
    minY = Math.min(minY, card.y);
    maxX = Math.max(maxX, card.x + (card.width || 0));
    maxY = Math.max(maxY, card.y + (card.height || 0));
  }
  const dir = maxX - minX > maxY - minY ? "LR" : "TD";
  const index = new Map();
  const lines = [`flowchart ${dir}`];
  cards.forEach((card, i) => {
    const nodeId = `n${i + 1}`;
    index.set(card.id, nodeId);
    lines.push(`${nodeId}[${cleanLabel(cardLabel(card, byId), "card")}]`);
  });
  const seen = new Set();
  for (const el of byId.values()) {
    if (el.type !== "arrow") continue;
    const ends = boundEnds(el, byId, index);
    if (!ends.from || !ends.to || ends.from === ends.to) continue;
    const key = `${ends.from}>${ends.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let label = "";
    for (const child of byId.values()) {
      if (child.type === "text" && child.containerId === el.id && !child.isDeleted) {
        label = cleanLabel(rawText(child) || child.text, "");
        if (label) break;
      }
    }
    lines.push(label ? `${ends.from} -->|${label}| ${ends.to}` : `${ends.from}-->${ends.to}`);
  }
  return lines.join("\n");
}
