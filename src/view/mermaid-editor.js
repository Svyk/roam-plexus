// Mermaid editor (FORK-50): a split dialog with the Mermaid text on the left and a live SVG preview on the right, drawn
// by Plexus's own parsers and the element-to-SVG renderer (no Mermaid library, no network). Sequence and class diagrams,
// which the shared parser does not read, are parsed and drawn here.
// openLivePreviewDialog is the generic half: fields on the left, a preview on the right that redraws as you type. The
// Speech bubble dialog (SCR-131) uses it too. Typing in it never reaches Roam or Excalidraw.
import { newElement } from "../model/elements.js";
import { flowchartElements, parseFlowchart, skippedNote } from "../model/flowchart.js";
import { MermaidError, detectKind, parseMermaid, prepare } from "../model/mermaid-parse.js";
import { drawMermaid, frameElements, layered } from "../model/mermaid-draw.js";
import { shapeSvg } from "../model/shape-svg.js";

const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
export const DIALOG_MIN_Z_INDEX = 100003;
const INK = "#1e1e1e";
const LH = 1.25;

export const EDITOR_KINDS = ["flowchart", "sequenceDiagram", "classDiagram", "stateDiagram-v2", "erDiagram", "gantt", "timeline", "quadrantChart", "mindmap"];

export const SNIPPETS = Object.freeze([
  { id: "flowchart", label: "Flowchart", text: "flowchart LR\n  A[Idea] --> B{Worth it?}\n  B -->|Yes| C[Build]\n  B -->|No| D[Park it]\n  C --> E((Ship))" },
  { id: "sequence", label: "Sequence", text: "sequenceDiagram\n  participant U as User\n  participant A as App\n  participant S as Server\n  U->>A: Open drawing\n  A->>S: Load scene\n  S-->>A: Elements\n  Note right of A: Render\n  A-->>U: Show canvas" },
  { id: "state", label: "State", text: "stateDiagram-v2\n  [*] --> Draft\n  Draft --> Review: submit\n  Review --> Draft: changes\n  Review --> Published: approve\n  Published --> [*]" },
  { id: "class", label: "Class", text: "classDiagram\n  class Shape {\n    +String id\n    +move(dx, dy)\n  }\n  class Rectangle {\n    +Number width\n    +Number height\n  }\n  class Ellipse\n  Shape <|-- Rectangle\n  Shape <|-- Ellipse\n  Rectangle --> Ellipse : snaps to" },
  { id: "er", label: "ER", text: "erDiagram\n  CUSTOMER ||--o{ ORDER : places\n  ORDER ||--|{ LINE_ITEM : contains\n  PRODUCT ||--o{ LINE_ITEM : \"ordered in\"" },
  { id: "gantt", label: "Gantt", text: "gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section Build\n  Design :done, des, 2026-01-05, 7d\n  Develop :active, dev, after des, 14d" },
  { id: "mindmap", label: "Mind map", text: "mindmap\n  root((Plexus))\n    Draw\n      Shapes\n      Arrows\n    Link\n      Pages\n      Blocks" },
]);

// "sequenceDiagram" | "classDiagram" | any kind detectKind knows | null.
export function editorKind(text) {
  const first = prepare(text)[0];
  if (!first) return null;
  const word = first.text.split(/[\s;]/)[0].toLowerCase();
  if (word === "sequencediagram") return "sequenceDiagram";
  if (word === "classdiagram" || word === "classdiagram-v2") return "classDiagram";
  return detectKind(text);
}

// ---------- small drawing kit ----------

function kitFor({ newId, measure }) {
  const widthOf = (line, fs) => {
    let w = NaN;
    try { w = measure ? measure(line, fs) : NaN; } catch { /* estimate below */ }
    return Number.isFinite(w) ? w : String(line).length * fs * 0.6;
  };
  const textW = (s, fs) => Math.ceil(Math.max(0, ...String(s).split("\n").map((l) => widthOf(l, fs))));
  const textH = (s, fs) => String(s).split("\n").length * fs * LH;
  const base = { strokeWidth: 1, roughness: 0, fillStyle: "solid", backgroundColor: "transparent", strokeColor: INK };
  const mk = (type, props) => newElement(type, { ...base, ...props }, { newId });
  const text = (x, y, s, { fs = 14, anchor = "left", g = [], ...extra } = {}) => {
    const w = textW(s, fs);
    const h = textH(s, fs);
    const px = anchor === "center" ? x - w / 2 : anchor === "right" ? x - w : x;
    return mk("text", { x: px, y, width: w, height: h, text: String(s), originalText: String(s), fontSize: fs, textAlign: anchor, groupIds: g, ...extra });
  };
  const box = (x, y, w, h, label, { type = "rectangle", fs = 14, fill = "transparent", dashed = false, g = [] } = {}) => {
    const shape = mk(type, { x, y, width: w, height: h, groupIds: g, backgroundColor: fill, strokeStyle: dashed ? "dashed" : "solid", ...(type === "rectangle" ? { roundness: { type: 3 } } : {}) });
    const tw = textW(label, fs);
    const th = textH(label, fs);
    const t = mk("text", {
      x: x + (w - tw) / 2, y: y + (h - th) / 2, width: tw, height: th, text: label, originalText: label, fontSize: fs,
      textAlign: "center", verticalAlign: "middle", containerId: shape.id, groupIds: g,
    });
    shape.boundElements = [{ id: t.id, type: "text" }];
    return { shape, text: t, list: [shape, t] };
  };
  const poly = (type, abs, { g = [], dashed = false, startArrowhead = null, endArrowhead = null, ...extra } = {}) => {
    const [x0, y0] = abs[0];
    const pts = abs.map(([px, py]) => [px - x0, py - y0]);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return mk(type, {
      x: x0, y: y0, points: pts, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
      strokeStyle: dashed ? "dashed" : "solid", groupIds: g, ...(type === "arrow" ? { startArrowhead, endArrowhead } : {}), ...extra,
    });
  };
  return { mk, text, box, poly, textW, textH };
}

const fail = (n, message) => { throw new MermaidError(n ? `Line ${n}: ${message}` : message); };
const cleanLabel = (s) => String(s ?? "").trim().replace(/^"(.*)"$/, "$1").replace(/<br\s*\/?>/gi, "\n");

// ---------- sequence diagrams ----------

const SEQ_ARROW = /^(.+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)(.+?)\s*:\s*(.*)$/;
const SEQ_ARROW_NOLABEL = /^(.+?)\s*(-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)(.+?)\s*$/;
const BLOCK_OPEN = /^(loop|alt|opt|par|critical|break|rect)\b\s*(.*)$/i;

// { kind: "sequenceDiagram", participants: [{ id, label, actor }], items: [...], warnings }. Items are
// { type: "msg", from, to, label, dashed, head } | { type: "note", side, ids, label } | { type: "block", kind, label, from, to, splits }.
export function parseSequence(text) {
  const lines = prepare(text);
  if (!lines.length || !/^sequencediagram\b/i.test(lines[0].text)) fail(0, "Start with sequenceDiagram");
  const participants = [];
  const byId = new Map();
  const items = [];
  const warnings = [];
  const stack = [];
  let auto = 0;
  const ensure = (raw, actor = false, label = null) => {
    const id = String(raw).trim();
    if (!id) return null;
    let p = byId.get(id);
    if (!p) {
      p = { id, label: label ?? id, actor };
      byId.set(id, p);
      participants.push(p);
    } else if (label) p.label = label;
    return p;
  };
  for (const { n, text: line } of lines.slice(1)) {
    let m;
    if ((m = /^(participant|actor)\s+(\S+?)(?:\s+as\s+(.+))?$/i.exec(line))) { ensure(m[2], m[1].toLowerCase() === "actor", m[3] ? cleanLabel(m[3]) : null); continue; }
    if (/^autonumber\b/i.test(line)) { auto = 1; continue; }
    if (/^(activate|deactivate|title|box|create|destroy|links?)\b/i.test(line)) continue;
    if ((m = /^note\s+(left of|right of|over)\s+([^:]+):\s*(.*)$/i.exec(line))) {
      const ids = m[2].split(",").map((s) => ensure(s)?.id).filter(Boolean);
      if (!ids.length) fail(n, "A note needs a participant");
      items.push({ type: "note", side: m[1].toLowerCase(), ids, label: cleanLabel(m[3]) });
      continue;
    }
    if ((m = BLOCK_OPEN.exec(line))) { stack.push({ type: "block", kind: m[1].toLowerCase(), label: cleanLabel(m[2]), from: items.length, splits: [] }); continue; }
    if ((m = /^(else|and|option)\b\s*(.*)$/i.exec(line))) {
      if (!stack.length) fail(n, `"${m[1]}" outside a block`);
      stack[stack.length - 1].splits.push({ at: items.length, label: cleanLabel(m[2]) });
      continue;
    }
    if (/^end$/i.test(line)) {
      const block = stack.pop();
      if (!block) fail(n, '"end" without a block');
      items.push({ ...block, to: items.length });
      continue;
    }
    if ((m = SEQ_ARROW.exec(line) ?? SEQ_ARROW_NOLABEL.exec(line))) {
      const from = ensure(m[1]);
      const to = ensure(m[4]);
      const op = m[2];
      const label = cleanLabel(m[5] ?? "");
      items.push({
        type: "msg", from: from.id, to: to.id, label: auto ? `${auto++}. ${label}`.trim() : label,
        dashed: op.startsWith("--"), head: op.endsWith(">>") ? "arrow" : op.endsWith("x") ? "bar" : op.endsWith(")") ? "triangle_outline" : null,
      });
      continue;
    }
    warnings.push(`Line ${n} skipped: ${line.slice(0, 40)}`);
  }
  if (stack.length) warnings.push(`${stack.length} block${stack.length === 1 ? "" : "s"} never closed with "end"`);
  if (!participants.length) fail(0, "No participants or messages");
  return { kind: "sequenceDiagram", participants, items, warnings };
}

// Elements for a parsed sequence diagram, top-left at 0, 0: participant boxes, dashed lifelines, message arrows with
// their labels, notes and block outlines.
export function drawSequence(parsed, { newId, measure } = {}) {
  const k = kitFor({ newId, measure });
  const FS = 14;
  const headH = 40;
  const step = 46;
  const ps = parsed.participants;
  const widths = ps.map((p) => Math.max(110, k.textW(p.label, FS) + 32));
  const gaps = ps.map((_, i) => {
    let need = 160;
    for (const it of parsed.items) {
      if (it.type !== "msg") continue;
      const a = ps.findIndex((p) => p.id === it.from);
      const b = ps.findIndex((p) => p.id === it.to);
      if (Math.min(a, b) === i && Math.abs(a - b) === 1) need = Math.max(need, k.textW(it.label, 13) + 40);
    }
    return need;
  });
  const cx = [];
  let x = widths[0] / 2;
  ps.forEach((_, i) => { cx.push(x); x += Math.max(gaps[i], (widths[i] + (widths[i + 1] ?? 0)) / 2 + 30); });
  const col = new Map(ps.map((p, i) => [p.id, i]));
  const out = [];
  const g = () => [String(newId())];
  ps.forEach((p, i) => out.push(...k.box(cx[i] - widths[i] / 2, 0, widths[i], headH, p.label, { type: p.actor ? "ellipse" : "rectangle", fs: FS, fill: "#e7f5ff" }).list));
  let y = headH + 36;
  const rows = [];
  parsed.items.forEach((it, idx) => {
    rows[idx] = y;
    if (it.type === "msg") {
      const a = cx[col.get(it.from)];
      const b = cx[col.get(it.to)];
      const gid = g();
      if (it.label) out.push(k.text((a + b) / 2 + (a === b ? 30 : 0), y - 19, it.label, { fs: 13, anchor: a === b ? "left" : "center", g: gid }));
      const pts = a === b ? [[a, y], [a + 36, y], [a + 36, y + 18], [a, y + 18]] : [[a, y], [b, y]];
      out.push(k.poly("arrow", pts, { dashed: it.dashed, endArrowhead: it.head, g: gid }));
      y += a === b ? step + 18 : step;
    } else if (it.type === "note") {
      const idxs = it.ids.map((id) => col.get(id));
      const lo = Math.min(...idxs);
      const hi = Math.max(...idxs);
      const w = Math.max(100, k.textW(it.label, 13) + 24);
      const h = k.textH(it.label, 13) + 16;
      let nx;
      if (it.side === "left of") nx = cx[lo] - w - 12;
      else if (it.side === "right of") nx = cx[hi] + 12;
      else nx = (cx[lo] + cx[hi]) / 2 - Math.max(w, cx[hi] - cx[lo] + 60) / 2;
      const nw = it.side === "over" ? Math.max(w, cx[hi] - cx[lo] + 60) : w;
      out.push(...k.box(nx, y - 14, nw, h, it.label, { fs: 13, fill: "#fff3bf" }).list);
      y += h + 18;
    }
  });
  const bottom = y + 6;
  ps.forEach((_, i) => out.unshift(k.poly("line", [[cx[i], headH], [cx[i], bottom]], { dashed: true, strokeColor: "#868e96" })));
  for (const [idx, it] of parsed.items.entries()) {
    if (it.type !== "block") continue;
    const top = (rows[it.from] ?? y) - 34;
    const end = (rows[it.to] ?? y) - 20;
    const left = Math.min(...cx) - 70;
    const right = Math.max(...cx) + 70;
    const gid = g();
    out.push(k.mk("rectangle", { x: left, y: top, width: right - left, height: Math.max(24, end - top), strokeStyle: "dashed", strokeColor: "#868e96", groupIds: gid }));
    out.push(k.text(left + 6, top + 2, `${it.kind}${it.label ? ` [${it.label}]` : ""}`, { fs: 12, g: gid, strokeColor: "#495057" }));
    for (const split of it.splits) {
      const sy = (rows[split.at] ?? end) - 30;
      out.push(k.poly("line", [[left, sy], [right, sy]], { dashed: true, strokeColor: "#868e96", groupIds: gid }));
      if (split.label) out.push(k.text(left + 6, sy + 2, `[${split.label}]`, { fs: 12, g: gid, strokeColor: "#495057" }));
    }
    rows[idx] = rows[idx] ?? y;
  }
  return out;
}

// ---------- class diagrams ----------

const REL = /^(\S+?)\s*(?:"([^"]*)"\s*)?(<\|--|<\|\.\.|\*--|o--|<--|<\.\.|--\|>|\.\.\|>|--\*|--o|-->|\.\.>|--|\.\.)\s*(?:"([^"]*)"\s*)?(\S+?)\s*(?::\s*(.*))?$/;
const HEADS = {
  "<|--": [false, "triangle_outline", null], "<|..": [true, "triangle_outline", null], "*--": [false, "diamond", null], "o--": [false, "diamond_outline", null],
  "<--": [false, "arrow", null], "<..": [true, "arrow", null], "--|>": [false, null, "triangle_outline"], "..|>": [true, null, "triangle_outline"],
  "--*": [false, null, "diamond"], "--o": [false, null, "diamond_outline"], "-->": [false, null, "arrow"], "..>": [true, null, "arrow"],
  "--": [false, null, null], "..": [true, null, null],
};

// { kind: "classDiagram", direction, classes: [{ id, label, members, note }], relations: [{ from, to, dashed, start, end, label }], warnings }
export function parseClassDiagram(text) {
  const lines = prepare(text);
  if (!lines.length || !/^classdiagram(-v2)?\b/i.test(lines[0].text)) fail(0, "Start with classDiagram");
  const classes = [];
  const byId = new Map();
  const relations = [];
  const warnings = [];
  let direction = "TB";
  let open = null;
  const ensure = (raw) => {
    const id = String(raw).replace(/~[^~]*~/g, "").trim();
    if (!id) return null;
    let c = byId.get(id);
    if (!c) {
      const generic = /~([^~]*)~/.exec(String(raw));
      c = { id, label: generic ? `${id}<${generic[1]}>` : id, members: [], note: null };
      byId.set(id, c);
      classes.push(c);
    }
    return c;
  };
  for (const { n, text: line } of lines.slice(1)) {
    let m;
    if (open) {
      if (line === "}") { open = null; continue; }
      if ((m = /^<<(.+)>>$/.exec(line))) open.note = m[1].trim();
      else open.members.push(line);
      continue;
    }
    if ((m = /^direction\s+(TB|TD|BT|LR|RL)$/i.exec(line))) { direction = m[1].toUpperCase() === "TD" ? "TB" : m[1].toUpperCase(); continue; }
    if ((m = /^class\s+(\S+?)(?:\["([^"]*)"\])?\s*(\{)?\s*$/.exec(line))) {
      const c = ensure(m[1]);
      if (m[2]) c.label = m[2];
      if (m[3]) open = c;
      continue;
    }
    if ((m = /^<<(.+)>>\s+(\S+)$/.exec(line))) { ensure(m[2]).note = m[1].trim(); continue; }
    if ((m = REL.exec(line)) && HEADS[m[3]]) {
      const a = ensure(m[1]);
      const b = ensure(m[5]);
      const [dashed, start, end] = HEADS[m[3]];
      relations.push({ from: a.id, to: b.id, dashed, start, end, label: cleanLabel(m[6] ?? ""), fromCard: m[2] ?? "", toCard: m[4] ?? "" });
      continue;
    }
    if ((m = /^(\S+)\s*:\s*(.+)$/.exec(line))) { ensure(m[1]).members.push(m[2].trim()); continue; }
    if (/^(note|style|classDef|cssClass|click|link|callback)\b/i.test(line)) continue;
    warnings.push(`Line ${n} skipped: ${line.slice(0, 40)}`);
  }
  if (open) fail(0, `Class ${open.id} has no closing }`);
  if (!classes.length) fail(0, "No classes");
  return { kind: "classDiagram", direction, classes, relations, warnings };
}

const clip = (b, tx, ty) => {
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const dx = tx - cx;
  const dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  const s = Math.min(dx ? b.w / 2 / Math.abs(dx) : Infinity, dy ? b.h / 2 / Math.abs(dy) : Infinity);
  return [cx + dx * s, cy + dy * s];
};

// Elements for a parsed class diagram: a box per class (name, divider, members) laid out in layers, arrows bound to them.
export function drawClassDiagram(parsed, { newId, measure } = {}) {
  const k = kitFor({ newId, measure });
  const sizes = new Map(parsed.classes.map((c) => {
    const head = c.note ? `«${c.note}»\n${c.label}` : c.label;
    const body = c.members.join("\n");
    const w = Math.max(120, k.textW(head, 15) + 28, body ? k.textW(body, 13) + 24 : 0);
    const hh = k.textH(head, 15) + 14;
    const bh = body ? k.textH(body, 13) + 14 : 10;
    return [c.id, { head, body, w, hh, h: hh + bh }];
  }));
  const dir = parsed.direction === "LR" || parsed.direction === "RL" ? "LR" : "TB";
  const lay = layered(parsed.classes.map((c) => ({ id: c.id, w: sizes.get(c.id).w, h: sizes.get(c.id).h })), parsed.relations.map((r) => ({ from: r.from, to: r.to })), { dir, gapNode: 50, gapRank: 80 });
  const out = [];
  const shapes = new Map();
  for (const c of parsed.classes) {
    const s = sizes.get(c.id);
    const p = lay.pos.get(c.id) ?? { x: 0, y: 0 };
    const g = [String(newId())];
    const rect = k.mk("rectangle", { x: p.x, y: p.y, width: s.w, height: s.h, backgroundColor: "#f8f9fa", groupIds: g, boundElements: [] });
    shapes.set(c.id, { el: rect, box: { x: p.x, y: p.y, w: s.w, h: s.h } });
    out.push(rect);
    out.push(k.text(p.x + s.w / 2, p.y + 7, s.head, { fs: 15, anchor: "center", g }));
    out.push(k.poly("line", [[p.x, p.y + s.hh], [p.x + s.w, p.y + s.hh]], { groupIds: g }));
    if (s.body) out.push(k.text(p.x + 12, p.y + s.hh + 7, s.body, { fs: 13, g }));
  }
  for (const r of parsed.relations) {
    const a = shapes.get(r.from);
    const b = shapes.get(r.to);
    if (!a || !b || a === b) continue;
    const ca = [a.box.x + a.box.w / 2, a.box.y + a.box.h / 2];
    const cb = [b.box.x + b.box.w / 2, b.box.y + b.box.h / 2];
    const p0 = clip(a.box, cb[0], cb[1]);
    const p1 = clip(b.box, ca[0], ca[1]);
    if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 2) continue;
    const arrow = k.poly("arrow", [p0, p1], {
      dashed: r.dashed, startArrowhead: r.start, endArrowhead: r.end,
      startBinding: { elementId: a.el.id, focus: 0, gap: 1 }, endBinding: { elementId: b.el.id, focus: 0, gap: 1 },
    });
    a.el.boundElements.push({ id: arrow.id, type: "arrow" });
    b.el.boundElements.push({ id: arrow.id, type: "arrow" });
    out.push(arrow);
    if (r.label) out.push(k.text((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2 - 18, r.label, { fs: 12, anchor: "center" }));
    if (r.fromCard) out.push(k.text(p0[0] + 6, p0[1] + 4, r.fromCard, { fs: 11 }));
    if (r.toCard) out.push(k.text(p1[0] + 6, p1[1] + 4, r.toCard, { fs: 11 }));
  }
  return out;
}

// ---------- one entry point for every kind ----------

const KIND_NAMES = { sequenceDiagram: "Sequence diagram", classDiagram: "Class diagram" };

// { elements, frameId, name, kind, warnings } for any Mermaid text the editor reads. Throws MermaidError with a message
// fit for the person (unknown kind, a bad line).
export function buildMermaid(text, { newId, measure, center = [0, 0] } = {}) {
  const kind = editorKind(text);
  if (!kind) throw new MermaidError(`Start with one of: ${EDITOR_KINDS.join(", ")}`);
  const warnings = [];
  let built;
  if (kind === "sequenceDiagram" || kind === "classDiagram") {
    const parsed = kind === "sequenceDiagram" ? parseSequence(text) : parseClassDiagram(text);
    warnings.push(...parsed.warnings);
    const els = kind === "sequenceDiagram" ? drawSequence(parsed, { newId, measure }) : drawClassDiagram(parsed, { newId, measure });
    built = frameElements(els, KIND_NAMES[kind], { newId, center });
  } else if (kind === "flowchart") {
    const parsed = parseFlowchart(text);
    const els = parsed ? flowchartElements(parsed, { measure, newId, origin: { x: 0, y: 0 } }) : [];
    if (!els.length) throw new MermaidError("Could not read that flowchart: start with flowchart TD or flowchart LR, then lines like A[Plan] --> B{OK?}");
    const note = skippedNote(parsed);
    if (note) warnings.push(note);
    built = frameElements(els, "Flowchart", { newId, center, wrap: !els.some((el) => el.type === "frame") });
  } else {
    built = drawMermaid(parseMermaid(text), { newId, measure, center });
  }
  return { ...built, kind, warnings };
}

// { svg, message, error, kind, count } for the preview pane. Never throws.
export function previewMermaid(text, { measure, width = 460, height = 360 } = {}) {
  let n = 0;
  const newId = () => `pv${(n += 1)}`;
  try {
    const built = buildMermaid(text, { newId, measure, center: [0, 0] });
    const out = shapeSvg(built.elements, { width, height, pad: 8, limit: 2000 });
    const count = built.elements.filter((el) => el.type !== "frame" && !el.containerId).length;
    return { svg: out.empty ? "" : out.svg, message: built.warnings.join("; "), error: false, kind: built.kind, count };
  } catch (error) {
    const message = error instanceof MermaidError || error?.name === "GenError" ? error.message : `Could not draw that: ${error?.message ?? error}`;
    return { svg: "", message, error: true, kind: editorKind(text), count: 0 };
  }
}

// ---------- the dialog ----------

// fields: [{ key, label, type: "text" | "textarea" | "select" | "number" | "range" | "checkbox", value, options, min, max,
// step, hint, code, rows, onChange(value, api) }]. render(values) returns { svg, message, error } for the preview.
// buttons: [{ id, label, primary }] in order; a click calls onSubmit(values, id), which may throw to show its message.
// Returns { el, close, set(key, value), values(), refresh() } or null when the page has no body.
export function openLivePreviewDialog({
  doc, zIndex = DIALOG_MIN_Z_INDEX, title = "Preview", className = "", fields = [], buttons = [{ id: "ok", label: "OK", primary: true }],
  render = () => ({}), onSubmit = () => {}, onClose = () => {}, debounceMs = 120,
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id),
} = {}) {
  if (!doc?.createElement || !doc.body) return null;
  const listeners = [];
  const on = (node, type, fn) => { node.addEventListener(type, fn); listeners.push([node, type, fn]); };
  const mk = (tag, cls, text) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const root = mk("div", `plexus-portal plexus-live-dialog ${className}`.trim());
  root.style.zIndex = String(Math.max(Number(zIndex) || 0, DIALOG_MIN_Z_INDEX));
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", title);
  const head = mk("div", "plexus-live-title", title);
  const body = mk("div", "plexus-live-body");
  const left = mk("div", "plexus-live-fields");
  const right = mk("div", "plexus-live-preview");
  const canvas = mk("div", "plexus-live-canvas");
  const status = mk("div", "plexus-live-status");
  status.setAttribute?.("aria-live", "polite");
  right.append(canvas, status);
  body.append(left, right);
  const error = mk("div", "plexus-form-error", "");
  const actions = mk("div", "plexus-form-actions");
  const controls = new Map();
  let done = false;
  let timer = null;

  const read = () => {
    const out = {};
    for (const [key, { input, field }] of controls) {
      if (field.type === "checkbox") out[key] = !!input.checked;
      else if (field.type === "number" || field.type === "range") out[key] = Number(input.value);
      else out[key] = String(input.value ?? "");
    }
    return out;
  };
  const refresh = () => {
    timer = null;
    if (done) return;
    let res = {};
    try { res = render(read()) ?? {}; } catch (e) { res = { message: String(e?.message ?? e), error: true }; }
    canvas.innerHTML = typeof res.svg === "string" ? res.svg : "";
    if (!res.svg) canvas.append(mk("div", "plexus-live-empty", res.error ? "Nothing to show" : "Preview appears here"));
    status.textContent = res.message ?? "";
    status.classList?.toggle?.("plexus-live-error", !!res.error);
  };
  const later = () => {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(refresh, debounceMs);
  };
  const api = {
    set: (key, value) => {
      const c = controls.get(key);
      if (!c) return;
      if (c.field.type === "checkbox") c.input.checked = !!value;
      else c.input.value = String(value ?? "");
      later();
    },
    values: read,
    refresh,
  };

  for (const f of fields) {
    const row = mk("label", `plexus-form-row plexus-live-row${f.type === "textarea" ? " plexus-live-grow" : ""}`);
    const label = mk("span", "plexus-form-label", f.label ?? f.key);
    let input;
    if (f.type === "textarea") {
      input = mk("textarea", `plexus-form-input${f.code ? " plexus-live-code" : ""}`);
      input.rows = f.rows ?? 8;
      input.spellcheck = !f.code;
      input.value = String(f.value ?? "");
    } else if (f.type === "select") {
      input = mk("select", "plexus-form-input");
      for (const o of f.options ?? []) {
        const opt = mk("option", null, o.label ?? o.value);
        opt.value = String(o.value);
        input.append(opt);
      }
      input.value = String(f.value ?? f.options?.[0]?.value ?? "");
    } else {
      input = mk("input", "plexus-form-input");
      input.type = f.type === "checkbox" ? "checkbox" : f.type === "number" ? "number" : f.type === "range" ? "range" : "text";
      if (f.type === "checkbox") input.checked = !!f.value;
      else input.value = String(f.value ?? "");
      for (const k of ["min", "max", "step"]) if (f[k] !== undefined) input[k] = String(f[k]);
    }
    if (f.type === "checkbox") row.append(input, label);
    else row.append(label, input);
    if (f.hint) row.append(mk("span", "plexus-form-hint", f.hint));
    left.append(row);
    controls.set(f.key, { input, field: f });
    const changed = () => {
      if (typeof f.onChange === "function") { try { f.onChange(f.type === "checkbox" ? !!input.checked : input.value, api); } catch (e) { console.warn("[plexus] dialog field failed", e); } }
      later();
    };
    on(input, "input", changed);
    on(input, "change", changed);
    if (f.type === "textarea" && f.code) {
      on(input, "keydown", (e) => {
        if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault?.();
        const at = input.selectionStart ?? input.value.length;
        const end = input.selectionEnd ?? at;
        input.value = `${input.value.slice(0, at)}  ${input.value.slice(end)}`;
        input.selectionStart = input.selectionEnd = at + 2;
        later();
      });
    }
  }

  const close = () => {
    if (done) return;
    done = true;
    if (timer !== null) clearTimer(timer);
    timer = null;
    for (const [node, type, fn] of listeners.splice(0)) { try { node.removeEventListener(type, fn); } catch { /* gone */ } }
    try { root.remove?.(); } catch { /* gone */ }
    try { onClose(); } catch (e) { console.warn("[plexus] dialog onClose failed", e); }
  };
  let busy = false;
  const submit = async (id) => {
    if (done || busy) return;
    busy = true;
    error.textContent = "";
    try {
      await onSubmit(read(), id);
      busy = false;
      close();
    } catch (e) {
      busy = false;
      if (!done) error.textContent = String(e?.message || e);
    }
  };
  for (const b of buttons) {
    const node = mk("button", `plexus-toolbar-button${b.primary ? " plexus-live-primary" : ""}`, b.label);
    node.type = "button";
    on(node, "click", (e) => { e.stopPropagation?.(); submit(b.id); });
    actions.append(node);
  }
  const cancel = mk("button", "plexus-toolbar-button", "Cancel");
  cancel.type = "button";
  on(cancel, "click", (e) => { e.stopPropagation?.(); close(); });
  actions.append(cancel);
  root.append(head, body, error, actions);

  const primary = buttons.find((b) => b.primary) ?? buttons[0];
  on(root, "keydown", (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault?.(); close(); return; }
    const tag = String(e.target?.tagName ?? "").toLowerCase();
    if (e.key === "Enter" && ((e.metaKey || e.ctrlKey) || (tag !== "textarea" && tag !== "button")) && primary) {
      e.preventDefault?.();
      submit(primary.id);
    }
  });
  for (const type of ISOLATED) on(root, type, (e) => e.stopPropagation?.());

  try {
    doc.body.append(root);
    const first = controls.values().next().value?.input;
    first?.focus?.();
  } catch (e) {
    console.warn("[plexus] live dialog failed", e);
    close();
    return null;
  }
  refresh();
  return { el: root, close, set: api.set, values: read, refresh, isOpen: () => !done };
}

// The Mermaid editor itself. canUpdate adds an "Update selected" button. Resolves { text, mode: "insert" | "update" }
// or null when closed. onCheck(text) may throw to keep the dialog open with a message (the pack builds there).
export function openMermaidEditor({ doc, zIndex, text = "", canUpdate = false, measure, onCheck = () => {} } = {}) {
  return new Promise((resolve) => {
    let result = null;
    const handle = openLivePreviewDialog({
      doc, zIndex, title: "Mermaid editor", className: "plexus-mermaid-editor",
      fields: [
        {
          key: "snippet", label: "Start from", type: "select", value: "",
          options: [{ value: "", label: "Keep my text" }, ...SNIPPETS.map((s) => ({ value: s.id, label: s.label }))],
          onChange: (value, api) => {
            const s = SNIPPETS.find((x) => x.id === value);
            if (s) api.set("text", s.text);
          },
        },
        { key: "text", label: "Mermaid", type: "textarea", value: text || SNIPPETS[0].text, code: true, rows: 16, hint: "Ctrl/Cmd+Enter inserts. Tab indents." },
      ],
      buttons: [
        ...(canUpdate ? [{ id: "update", label: "Update selected", primary: true }] : []),
        { id: "insert", label: "Insert", primary: !canUpdate },
      ],
      render: (values) => {
        const out = previewMermaid(values.text, { measure });
        const what = out.kind ? `${out.kind}: ${out.count} ${out.count === 1 ? "item" : "items"}` : "";
        return { svg: out.svg, error: out.error, message: out.error ? out.message : [what, out.message].filter(Boolean).join(" · ") };
      },
      onSubmit: async (values, id) => {
        const body = String(values.text ?? "").trim();
        if (!body) throw new Error("Type some Mermaid first");
        await onCheck(body);
        result = { text: body, mode: id === "update" ? "update" : "insert" };
      },
      onClose: () => resolve(result),
    });
    if (!handle) resolve(null);
  });
}
