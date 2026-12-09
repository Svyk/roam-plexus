// Mermaid text parsers for the Mermaid pack: gantt, timeline, quadrantChart, erDiagram, stateDiagram, mindmap.
// Pure: no DOM, no Roam, no dependency. Every parser throws MermaidError(line, expected) on the first problem,
// with the 1-based line number of the original text, so a toast can say where to look.
export class MermaidError extends Error {
  constructor(line, expected) {
    super(line ? `Line ${line}: expected ${expected}` : `Expected ${expected}`);
    this.name = "MermaidError";
    this.line = line || 0;
  }
}

export const KINDS = ["gantt", "timeline", "quadrantChart", "erDiagram", "stateDiagram-v2", "mindmap", "flowchart"];
export const MAX_ITEMS = 1000;

const indentOf = (line) => {
  let n = 0;
  for (const ch of line) {
    if (ch === " ") n += 1;
    else if (ch === "\t") n += 4;
    else break;
  }
  return n;
};

// Lines without blanks, front matter and %% comments. n is the 1-based line number in the original text.
export function prepare(text) {
  const raw = String(text ?? "").replace(/^﻿/, "").split(/\r\n|\r|\n/);
  const out = [];
  let i = 0;
  if (raw[0]?.trim() === "---") {
    let j = 1;
    while (j < raw.length && raw[j].trim() !== "---") j++;
    if (j < raw.length) i = j + 1;
  }
  for (; i < raw.length; i++) {
    const t = raw[i].trim();
    if (!t || t.startsWith("%%")) continue;
    out.push({ n: i + 1, text: t, indent: indentOf(raw[i]) });
  }
  return out;
}

// "gantt" | "timeline" | "quadrantChart" | "erDiagram" | "stateDiagram-v2" | "mindmap" | "flowchart" | null
export function detectKind(text) {
  const first = prepare(text)[0];
  if (!first) return null;
  const word = first.text.split(/[\s;]/)[0].toLowerCase();
  if (word === "gantt") return "gantt";
  if (word === "timeline") return "timeline";
  if (word === "quadrantchart") return "quadrantChart";
  if (word === "erdiagram") return "erDiagram";
  if (word === "statediagram" || word === "statediagram-v2") return "stateDiagram-v2";
  if (word === "mindmap") return "mindmap";
  if (word === "flowchart" || word === "graph") return "flowchart";
  return null;
}

const unquote = (s) => {
  const t = String(s ?? "").trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
};
const cleanText = (s) => unquote(s).replace(/<br\s*\/?>/gi, "\n").trim();

// Split on ":" except inside quotes and except between two digits (so 10:30 stays whole).
function splitColons(str) {
  const parts = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '"') quoted = !quoted;
    if (ch === ":" && !quoted && !(/\d/.test(str[i - 1] ?? "") && /\d/.test(str[i + 1] ?? ""))) {
      parts.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  parts.push(cur.trim());
  return parts;
}

// ---------- gantt ----------

const TOKENS = [
  ["YYYY", "(\\d{4})", "Y"], ["YY", "(\\d{2})", "y"], ["MM", "(\\d{1,2})", "M"], ["DD", "(\\d{1,2})", "D"],
  ["HH", "(\\d{1,2})", "h"], ["mm", "(\\d{1,2})", "m"], ["ss", "(\\d{1,2})", "s"], ["M", "(\\d{1,2})", "M"],
  ["D", "(\\d{1,2})", "D"], ["H", "(\\d{1,2})", "h"], ["m", "(\\d{1,2})", "m"], ["s", "(\\d{1,2})", "s"],
  ["X", "(\\d+)", "X"], ["x", "(\\d+)", "x"],
];

// Date parser for a Mermaid dateFormat; returns ms since the epoch in UTC (no time zone shift) or null.
export function dateParser(format) {
  const keys = [];
  let re = "";
  const fmt = String(format || "YYYY-MM-DD");
  for (let i = 0; i < fmt.length;) {
    const tok = TOKENS.find(([t]) => fmt.startsWith(t, i));
    if (tok) { re += tok[1]; keys.push(tok[2]); i += tok[0].length; } else { re += fmt[i].replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"); i++; }
  }
  const rx = new RegExp(`^${re}$`);
  const hasTime = keys.some((k) => k === "h" || k === "m" || k === "s" || k === "X" || k === "x");
  const parse = (str) => {
    const m = rx.exec(String(str).trim());
    if (!m) return null;
    const v = { Y: 1970, M: 1, D: 1, h: 0, m: 0, s: 0 };
    keys.forEach((k, i) => {
      const n = Number(m[i + 1]);
      if (k === "y") v.Y = 2000 + n;
      else if (k === "X") v.X = n * 1000;
      else if (k === "x") v.X = n;
      else v[k] = n;
    });
    if (v.X !== undefined) return Number.isFinite(v.X) ? v.X : null;
    if (v.M < 1 || v.M > 12 || v.D < 1 || v.D > 31 || v.h > 23 || v.m > 59 || v.s > 59) return null;
    const d = new Date(0);
    d.setUTCFullYear(v.Y, v.M - 1, v.D);
    d.setUTCHours(v.h, v.m, v.s, 0);
    if (d.getUTCMonth() !== v.M - 1 || d.getUTCDate() !== v.D) return null;
    const ms = d.getTime();
    return Number.isFinite(ms) ? ms : null;
  };
  parse.hasTime = hasTime;
  return parse;
}

const UNITS = { ms: 1, s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5, M: 2592e6, y: 31536e6 };
const DURATION = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w|M|y)$/;
const GANTT_TAGS = new Set(["done", "active", "crit", "milestone"]);
const GANTT_IGNORED = /^(axisFormat|excludes|includes|todayMarker|tickInterval|weekday|weekend|inclusiveEndDates|accTitle|accDescr|topAxis|displayMode)\b/;

export function parseGantt(lines) {
  const head = lines[0];
  if (!/^gantt$/i.test(head.text)) throw new MermaidError(head.n, "`gantt` on the first line");
  let title = "";
  let dateFormat = "YYYY-MM-DD";
  let parse = dateParser(dateFormat);
  const sections = [];
  const raws = [];
  let cur = null;
  for (const { n, text } of lines.slice(1)) {
    let m;
    if ((m = /^title\s+(.+)$/i.exec(text))) { title = cleanText(m[1]); continue; }
    if ((m = /^dateFormat\s+(.+)$/.exec(text))) { dateFormat = m[1].trim(); parse = dateParser(dateFormat); continue; }
    if (GANTT_IGNORED.test(text)) continue;
    if ((m = /^section\s+(.*)$/i.exec(text))) { cur = { name: cleanText(m[1]), tasks: [] }; sections.push(cur); continue; }
    const at = text.indexOf(":");
    if (at < 0) throw new MermaidError(n, "a task like `Design : a1, 2024-01-01, 5d`");
    const name = cleanText(text.slice(0, at));
    if (!name) throw new MermaidError(n, "a task name before the colon");
    const items = text.slice(at + 1).split(",").map((s) => s.trim());
    const tags = new Set();
    while (items.length && GANTT_TAGS.has(items[0])) tags.add(items.shift());
    if (!items.length || items.every((s) => !s)) throw new MermaidError(n, "a start, an end or a duration after the colon");
    let id = null;
    let start = "";
    let end = "";
    const looksDate = (s) => /^\d[\d\-/.: ]*$/.test(s) && !DURATION.test(s);
    const isStart = (s) => looksDate(s) || /^after\s+\S/i.test(s);
    if (items.length >= 3) [id, start, end] = items;
    else if (items.length === 2) {
      if (isStart(items[0])) [start, end] = items;
      else [id, end] = items;
    } else [end] = items;
    if (start && !isStart(start)) throw new MermaidError(n, "a start date or `after <id>`");
    if (!(looksDate(end) || DURATION.test(end) || /^until\s+\S/i.test(end))) throw new MermaidError(n, "an end date or a duration such as 3d, 1w or 12h");
    if (!cur) { cur = { name: "", tasks: [] }; sections.push(cur); }
    if (raws.length >= MAX_ITEMS) throw new MermaidError(n, `at most ${MAX_ITEMS} tasks`);
    cur.tasks.push(raws.length);
    raws.push({ n, name, id: id || null, start, end, tags, section: sections.length - 1 });
  }
  if (!raws.length) throw new MermaidError(0, "at least one task, like `Design : 2024-01-01, 5d`");
  const bad = (n, s) => new MermaidError(n, `a date like ${dateFormat} (got "${s}")`);
  let earliest = Infinity;
  for (const r of raws) {
    for (const s of [r.start, r.end]) {
      if (s && looksDateStr(s)) {
        const t = parse(s);
        if (t === null) throw bad(r.n, s);
        earliest = Math.min(earliest, t);
      }
    }
  }
  if (!Number.isFinite(earliest)) earliest = Date.UTC(2000, 0, 1);
  const byId = new Map();
  const tasks = [];
  let prevEnd = earliest;
  for (const r of raws) {
    let s;
    if (!r.start) s = prevEnd;
    else if (/^after\s/i.test(r.start)) {
      const ids = r.start.slice(5).trim().split(/\s+/);
      s = -Infinity;
      for (const ref of ids) {
        const t = byId.get(ref);
        if (!t) throw new MermaidError(r.n, `a task id defined above (no task "${ref}" before this line)`);
        s = Math.max(s, t.end);
      }
    } else s = parse(r.start);
    let e;
    const dur = DURATION.exec(r.end);
    if (dur) e = s + Number(dur[1]) * UNITS[dur[2]];
    else if (/^until\s/i.test(r.end)) {
      const ref = r.end.slice(6).trim();
      const t = byId.get(ref);
      if (!t) throw new MermaidError(r.n, `a task id defined above (no task "${ref}" before this line)`);
      e = t.start;
    } else e = parse(r.end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) throw bad(r.n, r.start || r.end);
    if (e < s) e = s;
    const task = {
      id: r.id, title: r.name, section: r.section, start: s, end: e, line: r.n,
      done: r.tags.has("done"), active: r.tags.has("active"), crit: r.tags.has("crit"), milestone: r.tags.has("milestone"),
    };
    if (r.id) byId.set(r.id, task);
    tasks.push(task);
    prevEnd = e;
  }
  return { kind: "gantt", title, dateFormat, hasTime: parse.hasTime, sections: sections.map((s) => ({ name: s.name, tasks: s.tasks })), tasks };
}

const looksDateStr = (s) => /^\d[\d\-/.: ]*$/.test(s) && !DURATION.test(s);

// ---------- timeline ----------

export function parseTimeline(lines) {
  const head = lines[0];
  if (!/^timeline$/i.test(head.text)) throw new MermaidError(head.n, "`timeline` on the first line");
  let title = "";
  const sections = [];
  let section = null;
  let last = null;
  let count = 0;
  for (const { n, text } of lines.slice(1)) {
    let m;
    if ((m = /^title\s+(.+)$/i.exec(text))) { title = cleanText(m[1]); continue; }
    if ((m = /^section\s+(.*)$/i.exec(text))) { section = { name: cleanText(m[1]), periods: [] }; sections.push(section); last = null; continue; }
    const parts = splitColons(text);
    let events;
    if (text.startsWith(":")) {
      if (!last) throw new MermaidError(n, "a period before this `: event` line");
      events = parts.slice(1).map(cleanText).filter(Boolean);
      if (!events.length) throw new MermaidError(n, "an event after the colon");
      last.events.push(...events);
      continue;
    }
    const label = cleanText(parts[0]);
    if (!label) throw new MermaidError(n, "a period like `2004 : Facebook launched`");
    events = parts.slice(1).map(cleanText).filter(Boolean);
    if (!section) { section = { name: "", periods: [] }; sections.push(section); }
    if (++count > MAX_ITEMS) throw new MermaidError(n, `at most ${MAX_ITEMS} periods`);
    last = { label, events };
    section.periods.push(last);
  }
  if (!count) throw new MermaidError(0, "at least one period, like `2004 : Facebook launched`");
  return { kind: "timeline", title, sections };
}

// ---------- quadrant chart ----------

export function parseQuadrant(lines) {
  const head = lines[0];
  if (!/^quadrantChart$/i.test(head.text)) throw new MermaidError(head.n, "`quadrantChart` on the first line");
  const out = { kind: "quadrantChart", title: "", xAxis: ["", ""], yAxis: ["", ""], quadrants: ["", "", "", ""], points: [] };
  for (const { n, text } of lines.slice(1)) {
    let m;
    if ((m = /^title\s+(.+)$/i.exec(text))) { out.title = cleanText(m[1]); continue; }
    if ((m = /^(x|y)-axis\s*(.*)$/i.exec(text))) {
      const [a, b = ""] = m[2].split("-->").map(cleanText);
      out[m[1].toLowerCase() === "x" ? "xAxis" : "yAxis"] = [a, b];
      continue;
    }
    if ((m = /^quadrant-([1-4])\s*(.*)$/i.exec(text))) { out.quadrants[Number(m[1]) - 1] = cleanText(m[2]); continue; }
    const open = text.indexOf("[");
    const close = text.indexOf("]", open + 1);
    if (open > 0 && close > open) {
      const before = text.slice(0, open).trim();
      if (!before.endsWith(":")) throw new MermaidError(n, "a point like `Campaign A: [0.3, 0.6]`");
      const name = cleanText(before.slice(0, -1).replace(/:::\w+\s*$/, ""));
      const nums = text.slice(open + 1, close).split(",").map((s) => Number(s.trim()));
      if (nums.length !== 2 || !nums.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)) throw new MermaidError(n, "two numbers from 0 to 1 in brackets, like [0.3, 0.6]");
      if (!name) throw new MermaidError(n, "a point name before the colon");
      if (out.points.length >= MAX_ITEMS) throw new MermaidError(n, `at most ${MAX_ITEMS} points`);
      out.points.push({ name, x: nums[0], y: nums[1] });
      continue;
    }
    if (/^(classDef|accTitle|accDescr)\b/.test(text)) continue;
    throw new MermaidError(n, "`title`, `x-axis`, `y-axis`, `quadrant-1` to `quadrant-4`, or a point like `A: [0.3, 0.6]`");
  }
  return out;
}

// ---------- ER diagram ----------

const LEFT = { "||": "one", "|o": "zeroOne", "}o": "zeroMany", "}|": "oneMany", "o|": "zeroOne", "o{": "zeroMany", "|{": "oneMany" };
const REL = /^("[^"]+"|[^\s|}{]+)\s*(\|\||\|o|\}o|\}\||o\||o\{|\|\{)(--|\.\.)(\|\||\|o|\}o|\}\||o\||o\{|\|\{)\s*("[^"]+"|[^\s:]+)(?:\s*:\s*(.*))?$/;

function parseAttribute(n, text) {
  const tokens = [];
  const rx = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = rx.exec(text))) tokens.push({ quoted: m[1] !== undefined, value: m[1] ?? m[2] });
  const comment = tokens.length > 2 && tokens[tokens.length - 1].quoted ? tokens.pop().value : "";
  if (tokens.length < 2 || tokens.slice(0, 2).some((t) => t.quoted)) throw new MermaidError(n, "an attribute like `string name PK \"comment\"`");
  const keys = tokens.slice(2).map((t) => t.value).join(" ").split(/[\s,]+/).filter(Boolean);
  if (keys.some((k) => !/^(PK|FK|UK)$/i.test(k))) throw new MermaidError(n, "keys PK, FK or UK after the attribute name");
  return { type: tokens[0].value, name: tokens[1].value, keys: keys.map((k) => k.toUpperCase()), comment };
}

export function parseEr(lines) {
  const head = lines[0];
  if (!/^erDiagram$/i.test(head.text)) throw new MermaidError(head.n, "`erDiagram` on the first line");
  const entities = new Map();
  const rels = [];
  const ensure = (name) => {
    if (!entities.has(name)) {
      if (entities.size >= MAX_ITEMS) throw new MermaidError(0, `at most ${MAX_ITEMS} entities`);
      entities.set(name, { name, alias: "", attrs: [] });
    }
    return entities.get(name);
  };
  let open = null;
  for (const { n, text } of lines.slice(1)) {
    if (open) {
      if (text === "}") { open = null; continue; }
      open.attrs.push(parseAttribute(n, text));
      continue;
    }
    let m;
    if ((m = /^("[^"]+"|[^\s{[]+)\s*(?:\[\s*"([^"]*)"\s*\])?\s*\{\s*(\})?$/.exec(text))) {
      const e = ensure(unquote(m[1]));
      if (m[2]) e.alias = m[2];
      if (!m[3]) open = e;
      continue;
    }
    if ((m = REL.exec(text))) {
      const a = unquote(m[1]);
      const b = unquote(m[5]);
      ensure(a);
      ensure(b);
      rels.push({ a, b, left: LEFT[m[2]], right: LEFT[m[4]], dashed: m[3] === "..", label: cleanText(m[6] ?? ""), line: n });
      continue;
    }
    if (/^("[^"]+"|[^\s{}|:]+)$/.test(text)) { ensure(unquote(text)); continue; }
    if (/^(title|accTitle|accDescr|direction)\b/i.test(text)) continue;
    throw new MermaidError(n, "an entity like `CUSTOMER {` or a relationship like `A ||--o{ B : places`");
  }
  if (open) throw new MermaidError(lines[lines.length - 1].n, `\`}\` to close entity ${open.name}`);
  if (!entities.size) throw new MermaidError(0, "at least one entity or relationship");
  return { kind: "erDiagram", entities: [...entities.values()], rels };
}

// ---------- state diagram ----------

const STATE_IGNORED = /^(classDef|class|style|click|accTitle|accDescr|hide|scale|title)\b/;
const STATE_DIRS = { TB: "TB", TD: "TB", BT: "TB", LR: "LR", RL: "LR" };

export function parseState(lines) {
  const head = lines[0];
  if (!/^stateDiagram(-v2)?$/i.test(head.text)) throw new MermaidError(head.n, "`stateDiagram-v2` on the first line");
  const nodes = new Map();
  const trans = [];
  const notes = [];
  const stack = [];
  let rootDir = "TB";
  const scope = () => (stack.length ? stack[stack.length - 1] : "");
  const ensure = (id, init = {}) => {
    let node = nodes.get(id);
    if (!node) {
      if (nodes.size >= MAX_ITEMS) throw new MermaidError(0, `at most ${MAX_ITEMS} states`);
      node = { id, label: id, desc: [], kind: "state", parent: scope(), composite: false, dir: "TB" };
      nodes.set(id, node);
    }
    Object.assign(node, init);
    return node;
  };
  const endpoint = (raw, role) => {
    if (raw === "[*]") {
      const id = `[*]:${role}:${scope()}`;
      ensure(id, { kind: role, label: "" });
      return id;
    }
    const id = raw.replace(/:::\w+$/, "");
    ensure(id);
    return id;
  };
  let pendingNote = null;
  for (const { n, text } of lines.slice(1)) {
    if (pendingNote) {
      if (/^end\s+note$/i.test(text)) { notes.push({ ...pendingNote, text: pendingNote.lines.join("\n") }); pendingNote = null; } else pendingNote.lines.push(text);
      continue;
    }
    let m;
    if ((m = /^direction\s+(TB|TD|BT|LR|RL)$/i.exec(text))) {
      const d = STATE_DIRS[m[1].toUpperCase()];
      if (stack.length) nodes.get(scope()).dir = d; else rootDir = d;
      continue;
    }
    if (STATE_IGNORED.test(text)) continue;
    if (/^--+$/.test(text)) { if (stack.length) nodes.get(scope()).concurrent = true; continue; }
    if (text === "}") {
      if (!stack.length) throw new MermaidError(n, "a matching `state X {` before this `}`");
      stack.pop();
      continue;
    }
    if ((m = /^note\s+(left|right)\s+of\s+(\S+?)\s*:\s*(.+)$/i.exec(text))) {
      ensure(m[2]);
      notes.push({ side: m[1].toLowerCase(), target: m[2], text: cleanText(m[3]) });
      continue;
    }
    if ((m = /^note\s+(left|right)\s+of\s+(\S+)$/i.exec(text))) {
      ensure(m[2]);
      pendingNote = { side: m[1].toLowerCase(), target: m[2], lines: [], line: n };
      continue;
    }
    if (/^state\b/.test(text)) {
      if ((m = /^state\s+"([^"]+)"\s+as\s+(\S+?)\s*(\{)?$/.exec(text))) {
        ensure(m[2], { label: m[1] });
        if (m[3]) { nodes.get(m[2]).composite = true; stack.push(m[2]); }
        continue;
      }
      if ((m = /^state\s+(\S+?)\s*<<\s*(choice|fork|join)\s*>>$/i.exec(text))) {
        ensure(m[1], { kind: m[2].toLowerCase() === "choice" ? "choice" : "fork", label: "" });
        continue;
      }
      if ((m = /^state\s+(\S+?)\s*\{$/.exec(text))) {
        ensure(m[1]).composite = true;
        stack.push(m[1]);
        continue;
      }
      if ((m = /^state\s+(\S+)$/.exec(text))) { ensure(m[1]); continue; }
      throw new MermaidError(n, "`state X`, `state \"Label\" as X` or `state X {`");
    }
    if ((m = /^(\[\*\]|[^\s:][^\s:]*?)\s*-->\s*(\[\*\]|[^\s:]+?)(?:\s*:\s*(.*))?$/.exec(text))) {
      const from = endpoint(m[1], "start");
      const to = endpoint(m[2], "end");
      trans.push({ from, to, label: cleanText(m[3] ?? ""), line: n });
      continue;
    }
    if ((m = /^([^\s:]+)\s*:\s*(.+)$/.exec(text))) {
      ensure(m[1].replace(/:::\w+$/, "")).desc.push(cleanText(m[2]));
      continue;
    }
    if (/^[^\s:{}"]+$/.test(text)) { ensure(text.replace(/:::\w+$/, "")); continue; }
    throw new MermaidError(n, "a state, a transition like `A --> B : label`, or `state X {`");
  }
  if (pendingNote) throw new MermaidError(pendingNote.line, "`end note` to close the note");
  if (stack.length) throw new MermaidError(lines[lines.length - 1].n, `\`}\` to close state ${scope()}`);
  if (!nodes.size) throw new MermaidError(0, "at least one state or transition");
  return { kind: "stateDiagram-v2", dir: rootDir, nodes: [...nodes.values()], trans, notes };
}

// ---------- mindmap ----------

const MIND_SHAPES = [
  [/^(\S*?)\(\((.*)\)\)$/, "ellipse"],
  [/^(\S*?)\)\)(.*)\(\($/, "round"],
  [/^(\S*?)\{\{(.*)\}\}$/, "diamond"],
  [/^(\S*?)\{(.*)\}$/, "diamond"],
  [/^(\S*?)\)(.*)\($/, "ellipse"],
  [/^(\S*?)\((.*)\)$/, "ellipse"],
  [/^(\S*?)\[(.*)\]$/, "rectangle"],
];

export function parseMindNode(text) {
  for (const [rx, shape] of MIND_SHAPES) {
    const m = rx.exec(text);
    if (m) return { shape, text: cleanText(m[2]) };
  }
  return { shape: "round", text: cleanText(text) };
}

export function parseMindmap(lines) {
  const head = lines[0];
  if (!/^mindmap$/i.test(head.text)) throw new MermaidError(head.n, "`mindmap` on the first line");
  let root = null;
  let count = 0;
  const stack = [];
  for (const { n, text, indent } of lines.slice(1)) {
    if (/^::icon\(/i.test(text) || /^:::/.test(text)) continue;
    const node = parseMindNode(text);
    if (!node.text) throw new MermaidError(n, "text for this node");
    if (++count > MAX_ITEMS) throw new MermaidError(n, `at most ${MAX_ITEMS} nodes`);
    const entry = { ...node, children: [], indent };
    if (!root) { root = entry; stack.push(entry); continue; }
    if (indent <= root.indent) throw new MermaidError(n, "this node indented under the root (a mindmap has one root)");
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    stack[stack.length - 1].children.push(entry);
    stack.push(entry);
  }
  if (!root) throw new MermaidError(0, "a root node under `mindmap`");
  const strip = (e) => ({ text: e.text, shape: e.shape, children: e.children.map(strip) });
  return { kind: "mindmap", root: strip(root) };
}

// { shape, text, children } tree to Mermaid mindmap text, two spaces per level.
export function mindmapToMermaid(root) {
  const out = ["mindmap"];
  let n = 0;
  const label = (t) => {
    const flat = String(t ?? "").replace(/\s*\n\s*/g, " ").trim() || "Node";
    return /[()[\]{}"]/.test(flat) ? `"${flat.replace(/"/g, "'")}"` : flat;
  };
  const visit = (node, depth) => {
    const t = label(node.text);
    const id = `n${n++}`;
    const body = node.shape === "ellipse" ? `${id}((${t}))` : node.shape === "diamond" ? `${id}{{${t}}}` : `${id}[${t}]`;
    out.push(`${"  ".repeat(depth + 1)}${body}`);
    for (const c of node.children) visit(c, depth + 1);
  };
  visit(root, 0);
  return out.join("\n");
}

const PARSERS = {
  gantt: parseGantt, timeline: parseTimeline, quadrantChart: parseQuadrant, erDiagram: parseEr, "stateDiagram-v2": parseState, mindmap: parseMindmap,
};

// Parsed diagram for any kind except flowchart (the flowchart parser lives in flowchart.js). Throws MermaidError.
export function parseMermaid(text) {
  const kind = detectKind(text);
  if (!kind || kind === "flowchart") throw new MermaidError(0, `one of ${KINDS.join(", ")}`);
  return PARSERS[kind](prepare(text));
}
