// Pure logic for the Inspect tab: which fields the selection shares, how typed text becomes a change, and the
// scrub and arrow-key steps. No DOM, no Roam. Every change goes through bump(); nothing from the scene is mutated.
import { bump, boundTextOf, repositionBoundText } from "./elements.js";
import { applyPlan, fontSizeSet } from "./text-tools.js";
import { liveElements } from "./scene.js";
import { isHiddenEl } from "./layer-tools.js";
import { classifyLink } from "./link-tools.js";
import { rawText } from "./raw-text.js";
import { findTokens } from "./tokens.js";
import { noteOf, pageOfTag, tagsOf } from "./tag-tools.js";

const RAD = Math.PI / 180;
const TAU = Math.PI * 2;

// Shown in a field whose shapes disagree.
export const MIXED = null;

const isLinearLike = (el) => el.type === "line" || el.type === "arrow" || el.type === "freedraw";
const isText = (el) => el.type === "text";
const round = (n, digits = 2) => { const k = 10 ** digits; return Math.round(n * k) / k; };
const fin = (n) => (Number.isFinite(n) ? n : 0);

// Field table. `applies(el)` says whether the field means anything for that shape; `min`/`max` bound a typed value;
// `step` is the arrow-key and scrub step (Shift multiplies by ten); `digits` is how many decimals a read value keeps.
export const FIELDS = Object.freeze([
  { key: "x", label: "X", unit: "", step: 1, digits: 2, applies: () => true },
  { key: "y", label: "Y", unit: "", step: 1, digits: 2, applies: () => true },
  { key: "width", label: "Width", unit: "", step: 1, digits: 2, min: 1, max: 100000, applies: (el) => !isText(el) },
  { key: "height", label: "Height", unit: "", step: 1, digits: 2, min: 1, max: 100000, applies: (el) => !isText(el) },
  { key: "angle", label: "Angle", unit: "°", step: 1, digits: 2, applies: () => true },
  { key: "strokeWidth", label: "Stroke width", unit: "", step: 0.5, digits: 2, min: 0.1, max: 100, applies: (el) => !isText(el) && el.type !== "image" },
  { key: "opacity", label: "Opacity", unit: "%", step: 5, digits: 0, min: 0, max: 100, applies: (el) => !isHiddenEl(el) },
  { key: "fontSize", label: "Font size", unit: "", step: 1, digits: 2, min: 1, max: 400, applies: (el, ctx) => isText(el) || !!ctx?.textOf?.(el) },
  { key: "roundness", label: "Corners", select: [{ value: "sharp", label: "Sharp" }, { value: "round", label: "Round" }], applies: (el) => el.type === "rectangle" || el.type === "diamond" || el.type === "line" || el.type === "arrow" },
]);

export const fieldOf = (key) => FIELDS.find((f) => f.key === key) ?? null;
export const NUMERIC = FIELDS.filter((f) => !f.select).map((f) => f.key);

// Live, unlocked shapes the inspector edits. Bound text stands for its container (its font size is read through it).
export function targetsOf(elements, ids) {
  const want = new Set(ids ?? []);
  const live = liveElements(elements ?? []);
  const out = [];
  for (const el of live) {
    if (!want.has(el.id) || el.locked) continue;
    if (isText(el) && el.containerId && want.has(el.containerId)) continue;
    out.push(el);
  }
  return out;
}

const textOfIn = (live) => {
  const byContainer = new Map();
  for (const el of live) if (isText(el) && el.containerId) byContainer.set(el.containerId, el);
  return (el) => byContainer.get(el.id) ?? null;
};

function rawValue(el, key, ctx) {
  switch (key) {
    case "angle": return round(((fin(el.angle) % TAU) + TAU) % TAU / RAD, 2);
    case "fontSize": return isText(el) ? el.fontSize : ctx.textOf(el)?.fontSize;
    case "roundness": return el.roundness ? "round" : "sharp";
    default: return el[key];
  }
}

// What the selection shares. Returns { count, fields: { key: { applies, mixed, value } } }. A field applies when it
// means something for at least one selected shape; value is the shared value, or null when the shapes disagree.
export function readFields(elements, ids) {
  const live = liveElements(elements ?? []);
  const targets = targetsOf(live, ids);
  const ctx = { textOf: textOfIn(live) };
  const fields = {};
  for (const f of FIELDS) {
    const subjects = targets.filter((el) => f.applies(el, ctx));
    if (!subjects.length) { fields[f.key] = { applies: false, mixed: false, value: null }; continue; }
    const first = rawValue(subjects[0], f.key, ctx);
    let same = true;
    for (let i = 1; i < subjects.length && same; i += 1) {
      const v = rawValue(subjects[i], f.key, ctx);
      same = f.select ? v === first : Math.abs(fin(v) - fin(first)) < 1e-9;
    }
    const value = typeof first === "number" ? round(first, f.digits ?? 2) : first;
    fields[f.key] = { applies: true, mixed: !same, value: same && value !== undefined ? value : null };
  }
  return { count: targets.length, fields };
}

// Stable text of a read, to compare reads without a deep compare.
export const readSignature = (read) => `${read.count}|${FIELDS.map((f) => { const r = read.fields[f.key]; return r.applies ? (r.mixed ? "~" : String(r.value)) : "-"; }).join("|")}`;

// Typed text -> { mode: "set" | "add", value } or null when it is not a number. A leading + is always relative. A
// leading - is relative too, except for X and Y of a single shape, where it is a negative position.
export function parseInput(raw, key, { count = 1 } = {}) {
  const field = fieldOf(key);
  if (!field || field.select) return null;
  const text = String(raw ?? "").trim().replace(/,/g, ".").replace(/[°%]$/, "").trim();
  if (!text) return null;
  const sign = text[0];
  const body = sign === "+" || sign === "-" ? text.slice(1).trim() : text;
  if (!/^\d*\.?\d+$/.test(body) && !/^\d+\.$/.test(body)) return null;
  const n = Number(body);
  if (!Number.isFinite(n)) return null;
  if (sign === "+") return { mode: "add", value: n };
  if (sign === "-") {
    const absolute = count === 1 && (key === "x" || key === "y");
    return absolute ? { mode: "set", value: -n } : { mode: "add", value: -n };
  }
  return { mode: "set", value: n };
}

const clampTo = (field, n) => {
  let v = n;
  if (Number.isFinite(field.min)) v = Math.max(field.min, v);
  if (Number.isFinite(field.max)) v = Math.min(field.max, v);
  return v;
};

// Steps for the arrow keys: Up and Right add, Down and Left subtract; Shift is ten times as much.
export const stepOf = (key, { shift = false } = {}) => (fieldOf(key)?.step ?? 1) * (shift ? 10 : 1);

// Value after dragging a label by `dx` pixels from `start`: one step per two pixels, Shift ten times as fast.
export function scrubValue(start, dx, key, { shift = false } = {}) {
  const field = fieldOf(key);
  if (!field || field.select || !Number.isFinite(start) || !Number.isFinite(dx)) return null;
  const raw = start + Math.round(dx / 2) * stepOf(key, { shift });
  return round(clampTo(field, raw), field.digits ?? 2);
}

function setAngle(el, radians) {
  return bump(el, { angle: radians });
}

function resize(el, patch) {
  const next = { ...patch };
  if (isLinearLike(el) && Array.isArray(el.points) && el.points.length) {
    const sx = patch.width !== undefined && fin(el.width) > 0 ? patch.width / el.width : 1;
    const sy = patch.height !== undefined && fin(el.height) > 0 ? patch.height / el.height : 1;
    if (sx !== 1 || sy !== 1) next.points = el.points.map(([px, py]) => [px * sx, py * sy]);
  }
  return bump(el, next);
}

// The change for one field of the selection. `input` is typed text (or, for a select, the chosen value).
// Returns { changed: Map(id -> element), error, noop }. `measure(text, fontSize)` is needed for font size.
export function planEdit(elements, ids, key, input, { measure } = {}) {
  const field = fieldOf(key);
  if (!field) return { changed: new Map(), error: "Unknown field" };
  const live = liveElements(elements ?? []);
  const targets = targetsOf(live, ids);
  const ctx = { textOf: textOfIn(live) };
  const subjects = targets.filter((el) => field.applies(el, ctx));
  if (!subjects.length) return { changed: new Map(), error: "Nothing selected has that" };
  const changed = new Map();
  const put = (el) => changed.set(el.id, el);
  const followText = (container) => {
    const text = boundTextOf(live, container);
    if (!text) return;
    const at = repositionBoundText(container, text);
    put(bump(text, { x: at.x, y: at.y, angle: container.angle }));
  };

  if (field.select) {
    const round_ = String(input) === "round";
    for (const el of subjects) {
      if ((!!el.roundness) === round_) continue;
      put(bump(el, { roundness: round_ ? { type: el.type === "line" || el.type === "arrow" ? 2 : 3 } : null }));
    }
    return { changed, noop: !changed.size };
  }

  const parsed = parseInput(input, key, { count: subjects.length });
  if (!parsed) return { changed, error: "Type a number", noop: true };

  if (key === "fontSize") {
    const targetFor = (el) => (isText(el) ? el : ctx.textOf(el));
    const texts = subjects.map(targetFor).filter(Boolean);
    const plan = fontSizeSet(texts, live, (t) => clampTo(field, parsed.mode === "add" ? fin(t.fontSize) + parsed.value : parsed.value), { measure });
    if (!plan) return { changed, noop: true };
    return { changed: plan.changed, noop: false };
  }

  for (const el of subjects) {
    const current = rawValue(el, key, ctx);
    const wanted = parsed.mode === "add" ? fin(current) + parsed.value : parsed.value;
    if (key === "angle") {
      const radians = ((wanted * RAD) % TAU + TAU) % TAU;
      if (Math.abs(radians - fin(el.angle)) < 1e-9) continue;
      const next = setAngle(el, radians);
      put(next);
      const text = boundTextOf(live, el);
      if (text) put(bump(text, { angle: radians }));
      continue;
    }
    const value = clampTo(field, wanted);
    if (!Number.isFinite(value) || Math.abs(value - fin(current)) < 1e-9) continue;
    if (key === "x" || key === "y") {
      const d = value - fin(current);
      const next = bump(el, { [key]: value });
      put(next);
      const text = boundTextOf(live, el);
      if (text) put(bump(text, { x: fin(text.x) + (key === "x" ? d : 0), y: fin(text.y) + (key === "y" ? d : 0) }));
    } else if (key === "width" || key === "height") {
      const next = resize(el, { [key]: value });
      put(next);
      followText(next);
    } else {
      put(bump(el, { [key]: value }));
    }
  }
  return { changed, noop: !changed.size };
}

// The next scene with a plan applied (same order, changed elements swapped in).
export const applyEdit = (current, plan) => (plan.changed.size ? applyPlan(current, { changed: plan.changed }) : current);

// ---------------------------------------------------------------- tags and links of the selection

// Hidden tags and notes of the selected shapes: { tags: [{ tag, page, count }], notes: [text] }.
export function tagsOfSelection(elements, ids) {
  const counts = new Map();
  const notes = [];
  for (const el of targetsOf(elements, ids)) {
    for (const t of tagsOf(el)) {
      const key = t.toLowerCase();
      const row = counts.get(key) ?? { tag: t, page: pageOfTag(t), count: 0 };
      row.count += 1;
      counts.set(key, row);
    }
    const note = noteOf(el).trim();
    if (note && !notes.includes(note)) notes.push(note);
  }
  return { tags: [...counts.values()], notes };
}

// Pages, blocks and web addresses the selected shapes point at, each once: from the shape's link, from references in
// its text (and its bound label), and from its hidden tags that name pages. [{ kind, title|uid|url, label, from }].
export function linksOfSelection(elements, ids, { limit = 30 } = {}) {
  const live = liveElements(elements ?? []);
  const textOf = textOfIn(live);
  const seen = new Set();
  const out = [];
  const add = (row) => {
    const key = row.kind === "page" ? `p:${row.title.toLowerCase()}` : row.kind === "block" ? `b:${row.uid}` : `u:${row.url}`;
    if (seen.has(key) || out.length >= limit) return;
    seen.add(key);
    out.push(row);
  };
  for (const el of targetsOf(live, ids)) {
    const own = classifyLink(el.link);
    if (own?.kind === "page") add({ kind: "page", title: own.title, label: own.title, from: "link" });
    else if (own?.kind === "block") add({ kind: "block", uid: own.uid, label: `((${own.uid}))`, from: "link" });
    else if (own?.kind === "url") add({ kind: "url", url: own.url, label: own.url, from: "link" });
    const words = [isText(el) ? rawText(el) : "", textOf(el) ? rawText(textOf(el)) : ""].join("\n");
    for (const t of findTokens(words)) {
      if (t.kind === "block") add({ kind: "block", uid: t.uid, label: `((${t.uid}))`, from: "text" });
      else if (t.title) add({ kind: "page", title: t.title, label: t.title, from: "text" });
    }
    for (const tag of tagsOf(el)) {
      const page = pageOfTag(tag);
      if (page) add({ kind: "page", title: page, label: page, from: "tag" });
    }
  }
  return out;
}
