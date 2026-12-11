import { arrowLabelRect } from "./arrowlabel.js";
import { computeBoundTextPosition, routeArrow } from "./arrange.js";
import { baseElement, parseEmbedRef } from "./embeds.js";
import { newElement } from "./elements.js";
import { followBound } from "./arrow-follow.js";
import { classifyLink } from "./link-tools.js";
import { commonBounds } from "./scene.js";
import { ANCHORS, checkImageMeta, imageElement, placedSize, withImageMeta } from "./agent-images.js";
import { CONNECT_HEADS, CONNECT_KINDS, SIDES, buildConnectArrow } from "./agent-connect.js";
import { isConnectable } from "./connector-tools.js";
import { stickyPair } from "./text-tools.js";
import { expandGroupUnits, gatherMembers } from "./api-tools.js";
import { rawText } from "./raw-text.js";
import { HAND_FONT } from "./starter/kit.js";

// Agent tools (CLI-06 to CLI-14, CLI-23, CLI-27): pure helpers. Nothing here touches a scene or the graph.
export const MAX_OPS = 500;
export const MAX_READ = 2000;
export const ADD_TYPES = Object.freeze(["rectangle", "ellipse", "diamond", "text", "line", "arrow", "frame", "sticky", "freedraw"]);
export const UPDATE_FIELDS = Object.freeze([
  "x", "y", "width", "height", "angle", "text", "strokeColor", "backgroundColor", "fillStyle", "strokeWidth",
  "strokeStyle", "roughness", "opacity", "link", "locked", "frameId", "groupIds", "points",
  "roundness", "startArrowhead", "endArrowhead", "fontFamily", "textAlign", "verticalAlign",
]);
export const ROUNDNESS_VALUES = Object.freeze(["round", "sharp"]);
export const ARROWHEAD_VALUES = Object.freeze(["arrow", "bar", "dot", "circle", "circle_outline", "triangle", "triangle_outline", "diamond", "diamond_outline"]);
export const FONT_FAMILY_NAMES = Object.freeze({ hand: HAND_FONT, normal: 6, code: 3 });
const FONT_FAMILY_NUMBERS = new Set([1, 2, 3, 5, 6, 7, 8, 9]);
export const TEXT_ALIGN_VALUES = Object.freeze(["left", "center", "right"]);
export const VERTICAL_ALIGN_VALUES = Object.freeze(["top", "middle", "bottom"]);
const ADD_FIELDS = new Set([
  "type", "id", "x", "y", "width", "height", "text", "label", "points", "strokeColor", "backgroundColor", "fillStyle",
  "strokeWidth", "strokeStyle", "roughness", "opacity", "link", "frameId", "groupIds", "start", "end", "ref", "fontSize", "angle",
  "roundness", "startArrowhead", "endArrowhead", "fontFamily", "textAlign", "verticalAlign", "pressures", "simulatePressure",
]);
const STYLE_DEFAULTS = Object.freeze({
  strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid", strokeStyle: "solid", strokeWidth: 2, roughness: 1, opacity: 100,
});
const FILL_STYLES = new Set(["hachure", "cross-hatch", "solid", "zigzag"]);
const STROKE_STYLES = new Set(["solid", "dashed", "dotted"]);
const CONTAINERS = new Set(["rectangle", "ellipse", "diamond"]);
const BINDABLE = new Set(["rectangle", "ellipse", "diamond", "text", "image", "embeddable"]);
const LINE_HEIGHT = 1.25;
const FONT_SIZE = 20;
const LABEL_FONT = 16;
const MAX_POINTS = 1000;
const MAX_TEXT = 10000;
const TAU = Math.PI * 2;

const fin = (v) => typeof v === "number" && Number.isFinite(v);
const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const nonce = () => Math.floor(Math.random() * 2 ** 31);

// 32-bit FNV-1a over the UTF-16 code units of str, as 8 hex chars.
function fnv(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// Short, stable scene signature over id:version:isDeleted of every element (deleted ones included), sorted by id.
export function sceneRevision(elements) {
  const parts = [];
  for (const el of elements || []) if (el && el.id != null) parts.push(`${el.id}:${el.version || 0}:${el.isDeleted ? 1 : 0}`);
  parts.sort();
  return fnv(parts.join("|"));
}

const boundTextIndex = (elements) => {
  const map = new Map();
  for (const el of elements || []) if (el && !el.isDeleted && el.type === "text" && el.containerId) map.set(el.containerId, el);
  return map;
};

// Compact, agent-friendly form of one element. labels: Map(containerId -> bound text) from boundTextIndex.
export function summarizeElement(el, { labels = new Map(), includeText = true } = {}) {
  const out = { id: el.id, type: el.type, x: r1(el.x), y: r1(el.y), width: r1(el.width), height: r1(el.height) };
  if (el.angle) out.angle = Math.round(el.angle * 10000) / 10000;
  if (includeText && el.type === "text") out.text = rawText(el);
  if (el.type === "text" && el.containerId) out.containerId = el.containerId;
  if (el.type === "frame" && el.name) out.name = String(el.name);
  const label = labels.get(el.id);
  if (label) {
    out.labelId = label.id;
    if (includeText) out.label = rawText(label);
  }
  if (el.link) out.link = el.link;
  const ref = el.customData?.plexus?.embed;
  if (typeof ref === "string") out.ref = ref;
  if (el.frameId) out.frameId = el.frameId;
  if (Array.isArray(el.groupIds) && el.groupIds.length) out.groupIds = [...el.groupIds];
  if (el.type === "arrow" || el.type === "line") {
    if (el.startBinding?.elementId) out.start = el.startBinding.elementId;
    if (el.endBinding?.elementId) out.end = el.endBinding.elementId;
    out.points = Array.isArray(el.points) ? el.points.length : 0;
  }
  const skip = el.type === "frame" ? new Set(Object.keys(STYLE_DEFAULTS)) : el.type === "text" ? new Set(["strokeWidth", "roughness", "fillStyle"]) : null;
  for (const [key, value] of Object.entries(STYLE_DEFAULTS)) {
    if (el[key] !== undefined && el[key] !== value && !skip?.has(key)) out[key] = el[key];
  }
  if (el.locked) out.locked = true;
  return out;
}

const boundsOf = (elements) => {
  const b = commonBounds(elements);
  return b ? { x: r1(b[0]), y: r1(b[1]), width: r1(b[2] - b[0]), height: r1(b[3] - b[1]) } : null;
};

// { elements, truncated, total, bounds } for the live elements (optionally only ids in `only`).
// offset skips that many live elements first (paging); truncated is true while more remain after the slice.
export function summarizeScene(elements, { only = null, includeText = true, max = MAX_READ, offset = 0 } = {}) {
  const labels = boundTextIndex(elements);
  const live = (elements || []).filter((el) => el && !el.isDeleted && (!only || only.has(el.id)));
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  const slice = live.slice(from, from + max);
  return {
    elements: slice.map((el) => summarizeElement(el, { labels, includeText })),
    total: live.length,
    offset: from,
    truncated: from + slice.length < live.length,
    bounds: boundsOf(live),
  };
}

// ---- planner ----

function textSize(text, fontSize, measure) {
  const lines = String(text).split("\n");
  let width = 0;
  for (const line of lines) {
    let w;
    try { w = measure?.(line, fontSize); } catch { w = undefined; }
    width = Math.max(width, fin(w) ? w : line.length * fontSize * 0.6);
  }
  return { width: Math.ceil(width), height: lines.length * fontSize * LINE_HEIGHT };
}

function normalizePoints(points) {
  const [x0, y0] = points[0];
  const rel = points.map(([px, py]) => [px - x0, py - y0]);
  const xs = rel.map((p) => p[0]);
  const ys = rel.map((p) => p[1]);
  return { dx: x0, dy: y0, points: rel, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

const fontFamilyOf = (value) => {
  if (typeof value === "string") return FONT_FAMILY_NAMES[value];
  return Number.isInteger(value) && FONT_FAMILY_NUMBERS.has(value) ? value : undefined;
};

// The Excalidraw roundness object for a friendly value on this element type (null = sharp).
function roundnessFor(type, value) {
  if (value === "round") return type === "rectangle" ? { type: 3 } : { type: 2 };
  if (isPlain(value)) return { type: value.type };
  return null;
}

// Field checks shared by add and update. Returns an error string or null.
function checkField(key, value) {
  switch (key) {
    case "x": case "y": case "angle":
      return fin(value) ? null : `${key} must be a finite number`;
    case "width": case "height":
      return fin(value) && value >= 0 ? null : `${key} must be a finite number >= 0`;
    case "strokeWidth":
      return fin(value) && value > 0 && value <= 100 ? null : "strokeWidth must be a finite number between 0 and 100";
    case "roughness":
      return fin(value) && value >= 0 && value <= 2 ? null : "roughness must be 0, 1 or 2";
    case "opacity":
      return fin(value) && value >= 0 && value <= 100 ? null : "opacity must be 0 to 100";
    case "fontSize":
      return fin(value) && value >= 4 && value <= 400 ? null : "fontSize must be 4 to 400";
    case "strokeColor": case "backgroundColor":
      return typeof value === "string" && value.length > 0 && value.length <= 64 ? null : `${key} must be a colour string`;
    case "fillStyle":
      return FILL_STYLES.has(value) ? null : `fillStyle must be one of ${[...FILL_STYLES].join(", ")}`;
    case "strokeStyle":
      return STROKE_STYLES.has(value) ? null : `strokeStyle must be one of ${[...STROKE_STYLES].join(", ")}`;
    case "text": case "label":
      return typeof value === "string" && value.length <= MAX_TEXT ? null : `${key} must be a string of at most ${MAX_TEXT} characters`;
    case "link":
      if (value === null) return null;
      if (typeof value !== "string" || value.length > 2000) return "link must be null, [[Page]], ((block uid)) or an http(s) address";
      return ["page", "block", "url"].includes(classifyLink(value)?.kind) ? null : "link must be null, [[Page]], ((block uid)) or an http(s) address";
    case "roundness":
      if (value === null || ROUNDNESS_VALUES.includes(value)) return null;
      if (isPlain(value) && (value.type === 2 || value.type === 3)) return null;
      return `roundness must be one of ${ROUNDNESS_VALUES.join(", ")}`;
    case "startArrowhead": case "endArrowhead":
      return value === null || ARROWHEAD_VALUES.includes(value) ? null : `${key} must be null or one of ${ARROWHEAD_VALUES.join(", ")}`;
    case "fontFamily":
      return fontFamilyOf(value) !== undefined ? null : `fontFamily must be one of ${Object.keys(FONT_FAMILY_NAMES).join(", ")} or a font number (${[...FONT_FAMILY_NUMBERS].join(", ")})`;
    case "textAlign":
      return TEXT_ALIGN_VALUES.includes(value) ? null : `textAlign must be one of ${TEXT_ALIGN_VALUES.join(", ")}`;
    case "verticalAlign":
      return VERTICAL_ALIGN_VALUES.includes(value) ? null : `verticalAlign must be one of ${VERTICAL_ALIGN_VALUES.join(", ")}`;
    case "simulatePressure":
      return typeof value === "boolean" ? null : "simulatePressure must be true or false";
    case "pressures":
      return Array.isArray(value) && value.length <= MAX_POINTS && value.every((v) => fin(v) && v >= 0 && v <= 1) ? null : "pressures must be a list of numbers from 0 to 1";
    case "locked":
      return typeof value === "boolean" ? null : "locked must be true or false";
    case "groupIds":
      return Array.isArray(value) && value.length <= 20 && value.every((g) => typeof g === "string" && g.length > 0 && g.length <= 80) ? null : "groupIds must be a list of strings";
    case "points":
      if (!Array.isArray(value) || value.length < 2 || value.length > MAX_POINTS) return `points must hold 2 to ${MAX_POINTS} [x, y] pairs`;
      return value.every((p) => Array.isArray(p) && p.length === 2 && fin(p[0]) && fin(p[1])) ? null : "points must be finite [x, y] pairs";
    default:
      return null;
  }
}

const SAFE_NUMBER_FIELDS = ["x", "y", "width", "height", "angle", "strokeWidth", "opacity", "fontSize", "roughness"];

// For the script API: a short message when the object holds an unsafe link or a non-finite number, else null.
export function checkSafeFields(obj) {
  if (!isPlain(obj)) return null;
  if (obj.link !== undefined) {
    const problem = checkField("link", obj.link);
    if (problem) return problem;
  }
  for (const key of SAFE_NUMBER_FIELDS) if (obj[key] !== undefined && !fin(obj[key])) return `${key} must be a finite number`;
  if (obj.points !== undefined && (!Array.isArray(obj.points) || !obj.points.every((p) => Array.isArray(p) && fin(p[0]) && fin(p[1])))) return "points must be finite [x, y] pairs";
  return null;
}

const ROUNDABLE = new Set(["rectangle", "diamond", "line", "arrow"]);
// fontFamily / textAlign / verticalAlign of a spec as element props (fontFamily friendly names become numbers).
const textStyleOf = (spec) => {
  const out = {};
  if (spec.fontFamily !== undefined) out.fontFamily = fontFamilyOf(spec.fontFamily);
  if (spec.textAlign !== undefined) out.textAlign = spec.textAlign;
  if (spec.verticalAlign !== undefined) out.verticalAlign = spec.verticalAlign;
  return out;
};

const describe = (op) => (isPlain(op) && typeof op.op === "string" ? op.op : "?");

// Plans a batch of agent ops against the scene. Never mutates `elements` or `ops`.
// Returns { next, created, updated, deleted, selection, errors }; when errors is non-empty, next is null and nothing
// must be written. Every op is checked in order against the state left by the ops before it.
export function planOps(elements, ops, { newId, measure } = {}) {
  const errors = [];
  if (!Array.isArray(ops) || !ops.length) return { next: null, created: [], updated: [], deleted: [], selection: null, errors: [{ index: -1, op: "?", error: "ops must be a non-empty list" }] };
  if (ops.length > MAX_OPS) return { next: null, created: [], updated: [], deleted: [], selection: null, errors: [{ index: -1, op: "?", error: `At most ${MAX_OPS} ops per call` }] };
  const makeId = typeof newId === "function" ? newId : () => `plx${Math.random().toString(36).slice(2, 12)}`;
  const source = Array.isArray(elements) ? elements : [];
  const work = new Map();
  const order = [];
  for (const el of source) if (el && el.id != null && !work.has(el.id)) { work.set(el.id, el); order.push(el.id); }
  const original = new Map(work);
  const touched = new Set();
  const createdIds = new Set();
  const deletedIds = new Set();
  const moved = new Set();
  const clientIds = new Map();
  const created = [];
  const groups = [];
  let selection = null;

  const get = (id) => { const el = work.get(id); return el && !el.isDeleted ? el : null; };
  const resolve = (ref) => (typeof ref === "string" ? (clientIds.get(ref) ?? ref) : null);
  const put = (el) => { work.set(el.id, el); touched.add(el.id); };
  const edit = (id, patch) => { const el = work.get(id); put({ ...el, ...patch }); return work.get(id); };
  const labelOf = (id) => { for (const el of work.values()) if (!el.isDeleted && el.type === "text" && el.containerId === id) return el; return null; };
  const addBound = (targetId, entry) => {
    const t = work.get(targetId);
    const list = (t.boundElements || []).filter((b) => b.id !== entry.id);
    edit(targetId, { boundElements: [...list, entry] });
  };
  const dropBound = (targetId, id) => {
    const t = work.get(targetId);
    if (!t || !Array.isArray(t.boundElements) || !t.boundElements.some((b) => b.id === id)) return;
    const list = t.boundElements.filter((b) => b.id !== id);
    edit(targetId, { boundElements: list.length ? list : null });
  };
  const placeLabel = (owner) => {
    const label = labelOf(owner.id);
    if (!label) return;
    const pos = owner.type === "arrow" ? arrowLabelRect(owner, label.width, label.height) : computeBoundTextPosition(owner, label);
    if (fin(pos.x) && fin(pos.y)) edit(label.id, { x: pos.x, y: pos.y });
  };
  const frameFor = (ref, fail) => {
    if (ref === null) return null;
    const id = resolve(ref);
    const f = id && get(id);
    if (!f || f.type !== "frame") { fail(`frameId ${ref} is not a frame in this drawing`); return undefined; }
    return f.id;
  };

  // Bound text for a new shape or arrow. Returns the label element, or null after fail().
  const addLabel = (ownerId, label, fail, textStyle = {}) => {
    const owner = work.get(ownerId);
    const size = textSize(label, LABEL_FONT, measure);
    const labelEl = newElement("text", {
      x: 0, y: 0, ...size, text: label, originalText: label, fontSize: LABEL_FONT, textAlign: "center", verticalAlign: "middle",
      containerId: owner.id, groupIds: [...owner.groupIds], frameId: owner.frameId, strokeColor: owner.strokeColor, ...textStyle,
    }, { newId: makeId });
    if (work.has(labelEl.id)) { fail(`Generated id ${labelEl.id} is already in use`); return null; }
    put(labelEl);
    order.push(labelEl.id);
    createdIds.add(labelEl.id);
    addBound(owner.id, { id: labelEl.id, type: "text" });
    placeLabel(work.get(owner.id));
    return labelEl;
  };

  // A sticky note: a filled rectangle with a bound label that wraps and sizes the note to fit.
  const addSticky = (spec, { style, frameId, common }, fail) => {
    if (spec.text !== undefined && spec.label !== undefined) return fail("give text or label for a sticky, not both");
    const text = spec.text ?? spec.label;
    if (typeof text !== "string" || !text.trim()) return fail("a sticky needs text");
    if (spec.width !== undefined || spec.height !== undefined || spec.points !== undefined) return fail("a sticky sizes itself to its text; leave out width and height");
    const [rect0, label0] = stickyPair({ text: text.trim(), x: spec.x, y: spec.y, fontSize: spec.fontSize ?? FONT_SIZE, newId: makeId, measure });
    const rect = { ...rect0, ...style, frameId, groupIds: common.groupIds, ...(common.link !== undefined ? { link: common.link } : {}), ...(common.angle !== undefined ? { angle: common.angle } : {}) };
    const label = { ...label0, strokeColor: rect.strokeColor, groupIds: [...rect.groupIds], frameId, ...(common.angle !== undefined ? { angle: common.angle } : {}) };
    if (work.has(rect.id) || work.has(label.id) || rect.id === label.id) return fail("Generated id is already in use");
    put(rect);
    order.push(rect.id);
    createdIds.add(rect.id);
    put(label);
    order.push(label.id);
    createdIds.add(label.id);
    placeLabel(work.get(rect.id));
    if (spec.id !== undefined) clientIds.set(spec.id, rect.id);
    created.push({ ...(spec.id !== undefined ? { clientId: spec.id } : {}), id: rect.id, labelId: label.id });
  };

  const doAdd = (spec, fail) => {
    if (!isPlain(spec)) return fail("add needs an element object");
    for (const key of Object.keys(spec)) if (!ADD_FIELDS.has(key)) return fail(`Unknown field ${key}`);
    const type = spec.type;
    if (!ADD_TYPES.includes(type)) return fail(`type must be one of ${ADD_TYPES.join(", ")}`);
    for (const [key, value] of Object.entries(spec)) {
      if (key === "type" || key === "id" || key === "start" || key === "end" || key === "ref" || key === "frameId") continue;
      const problem = checkField(key, value);
      if (problem) return fail(problem);
    }
    const linear = type === "arrow" || type === "line";
    const ended = linear && spec.start !== undefined && spec.end !== undefined;
    if (!ended && (!fin(spec.x) || !fin(spec.y))) return fail(linear && (spec.start !== undefined || spec.end !== undefined) ? "x and y are required unless both start and end are given" : "x and y are required finite numbers");
    if (ended && ((spec.x !== undefined && !fin(spec.x)) || (spec.y !== undefined && !fin(spec.y)))) return fail("x and y must be finite numbers");
    const ox = fin(spec.x) ? spec.x : 0;
    const oy = fin(spec.y) ? spec.y : 0;
    if (spec.id !== undefined && (typeof spec.id !== "string" || !spec.id || spec.id.length > 80)) return fail("id must be a short string");
    if (spec.id !== undefined && (clientIds.has(spec.id) || work.has(spec.id))) return fail(`id ${spec.id} is already used`);
    if ((spec.start !== undefined || spec.end !== undefined) && !linear) return fail("start and end are for arrows and lines only");
    if (spec.points !== undefined && type !== "line" && type !== "arrow" && type !== "freedraw") return fail("points are for lines, arrows and freedraw only");
    if (spec.text !== undefined && type !== "text" && type !== "sticky") return fail("text is for text elements; use label for a shape");
    if (spec.ref !== undefined && type !== "rectangle") return fail("ref is for rectangles only");
    if (spec.fontSize !== undefined && type !== "text" && type !== "sticky") return fail("fontSize is for text and sticky elements only");
    if (type === "frame" && spec.groupIds?.length) return fail("A frame cannot be in a group");
    if (spec.roundness !== undefined && !ROUNDABLE.has(type)) return fail("roundness is for rectangles, diamonds, lines and arrows");
    if ((spec.startArrowhead !== undefined || spec.endArrowhead !== undefined) && type !== "arrow") return fail("startArrowhead and endArrowhead are for arrows only");
    if ((spec.pressures !== undefined || spec.simulatePressure !== undefined) && type !== "freedraw") return fail("pressures and simulatePressure are for freedraw only");
    const textStyle = textStyleOf(spec);
    if (Object.keys(textStyle).length && !(type === "text" || type === "sticky" || (typeof spec.label === "string" && spec.label !== "" && type !== "frame" && type !== "line"))) {
      return fail("fontFamily, textAlign and verticalAlign are for text, or for a shape or arrow that has a label");
    }
    let frameId = null;
    if (spec.frameId !== undefined) {
      frameId = frameFor(spec.frameId, fail);
      if (frameId === undefined) return;
      if (type === "frame" && frameId) return fail("A frame cannot sit in a frame");
    }
    let embed = null;
    if (spec.ref !== undefined) {
      embed = parseEmbedRef(spec.ref);
      if (!embed) return fail("ref must be ((uid)), [[Page]] or a block uid");
    }
    const style = {};
    for (const key of ["strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity"]) {
      if (spec[key] !== undefined) style[key] = spec[key];
    }
    const common = { ...(type === "text" || type === "frame" ? {} : { strokeWidth: 2, roughness: 1 }), ...style, frameId, groupIds: spec.groupIds ? [...spec.groupIds] : [] };
    if (spec.link !== undefined) common.link = spec.link;
    if (spec.angle !== undefined) common.angle = ((spec.angle % TAU) + TAU) % TAU;
    const label = typeof spec.label === "string" && spec.label !== "" ? spec.label : null;
    if (type === "sticky") {
      const before = created.length;
      addSticky(spec, { style, frameId, common }, fail);
      const made = created.length > before ? created[created.length - 1] : null;
      if (made?.labelId && Object.keys(textStyle).length) edit(made.labelId, textStyle);
      return;
    }
    let el;
    let labelEl = null;
    if (type === "text") {
      if (typeof spec.text !== "string" || !spec.text.trim()) return fail("text elements need text");
      if (spec.width !== undefined || spec.height !== undefined) return fail("text sizes itself; leave out width and height");
      const fontSize = spec.fontSize ?? FONT_SIZE;
      const size = textSize(spec.text, fontSize, measure);
      el = newElement("text", { x: spec.x, y: spec.y, ...size, text: spec.text, originalText: spec.text, fontSize, ...common, ...textStyle }, { newId: makeId });
    } else if (type === "frame") {
      const w = spec.width ?? 400;
      const h = spec.height ?? 300;
      if (!(w > 0) || !(h > 0)) return fail("a frame needs a width and height above 0");
      el = { ...baseElement(String(makeId()), "frame", spec.x, spec.y, w, h), strokeColor: "#bbbbbb", strokeWidth: 2, roughness: 0, ...common, frameId: null, name: label };
    } else if (type === "freedraw") {
      if (spec.points === undefined) return fail("freedraw needs points");
      if (spec.width !== undefined || spec.height !== undefined) return fail("a freedraw sizes itself from its points; leave out width and height");
      if (label) return fail("freedraw cannot hold a label");
      if (spec.pressures !== undefined && spec.pressures.length !== spec.points.length) return fail("pressures must hold one value per point");
      const p = normalizePoints(spec.points);
      el = newElement("freedraw", {
        x: ox + p.dx, y: oy + p.dy, ...common, points: p.points, width: p.width, height: p.height,
        pressures: spec.pressures ? [...spec.pressures] : [], simulatePressure: spec.simulatePressure ?? true,
      }, { newId: makeId });
    } else if (type === "line" || type === "arrow") {
      if (spec.width !== undefined && spec.points !== undefined) return fail("give points or width and height, not both");
      const raw = spec.points ?? [[0, 0], [spec.width ?? 100, spec.height ?? 0]];
      if (spec.points === undefined && checkField("points", raw)) return fail("width and height must be finite");
      const p = normalizePoints(raw);
      el = newElement(type, { x: ox + p.dx, y: oy + p.dy, ...common }, { newId: makeId });
      Object.assign(el, { points: p.points, width: p.width, height: p.height });
      if (type === "line") el.endArrowhead = null;
      if (type === "arrow") {
        if (spec.startArrowhead !== undefined) el.startArrowhead = spec.startArrowhead;
        if (spec.endArrowhead !== undefined) el.endArrowhead = spec.endArrowhead;
      }
    } else {
      let w = spec.width;
      let h = spec.height;
      if (label && (w === undefined || h === undefined)) {
        const size = textSize(label, LABEL_FONT, measure);
        const scale = type === "diamond" ? 2 : type === "ellipse" ? 1.42 : 1;
        if (w === undefined) w = Math.max(80, (size.width + 40) * scale);
        if (h === undefined) h = Math.max(50, (size.height + 30) * scale);
      }
      el = newElement(type, { x: spec.x, y: spec.y, width: w ?? 160, height: h ?? 80, ...(embed ? { strokeStyle: "dashed" } : {}), ...common }, { newId: makeId });
      if (embed) {
        el.customData = { plexus: { embed: embed.ref } };
        if (spec.link === undefined) el.link = embed.ref;
      }
    }
    if (spec.roundness !== undefined) el.roundness = roundnessFor(type, spec.roundness);
    if (work.has(el.id)) return fail(`Generated id ${el.id} is already in use`);
    put(el);
    order.push(el.id);
    createdIds.add(el.id);
    if (spec.id !== undefined) clientIds.set(spec.id, el.id);
    if (type === "arrow") {
      for (const end of ["start", "end"]) {
        if (spec[end] === undefined) continue;
        const targetId = resolve(spec[end]);
        const target = targetId && get(targetId);
        if (!target) return fail(`${end} ${spec[end]} is not an element in this drawing`);
        if (!BINDABLE.has(target.type) || target.containerId) return fail(`Cannot bind an arrow to ${target.type === "text" ? "a label" : target.type}`);
        edit(el.id, { [`${end}Binding`]: { elementId: target.id, focus: 0, gap: 4 } });
        addBound(target.id, { id: el.id, type: "arrow" });
      }
      const cur = work.get(el.id);
      if (cur.startBinding && cur.endBinding) {
        if (cur.startBinding.elementId === cur.endBinding.elementId) return fail("start and end must be different elements");
        if (spec.points === undefined && cur.points.length === 2) {
          const patch = routeArrow(cur, get(cur.startBinding.elementId), get(cur.endBinding.elementId));
          if (patch) edit(el.id, patch);
          else if (!fin(spec.x) && !fin(spec.y)) return fail("start and end are too close to draw an arrow between them; give x, y and points");
        }
      }
    } else if (ended) {
      const ends = [];
      for (const end of ["start", "end"]) {
        const targetId = resolve(spec[end]);
        const target = targetId && get(targetId);
        if (!target) return fail(`${end} ${spec[end]} is not an element in this drawing`);
        if (!BINDABLE.has(target.type) || target.containerId) return fail(`Cannot attach a line to ${target.type === "text" ? "a label" : target.type}`);
        ends.push(target);
      }
      if (ends[0].id === ends[1].id) return fail("start and end must be different elements");
      if (spec.points === undefined) {
        const patch = routeArrow(work.get(el.id), ends[0], ends[1]);
        if (patch) edit(el.id, patch);
        else if (!fin(spec.x) && !fin(spec.y)) return fail("start and end are too close to draw a line between them; give x, y and points");
      }
    }
    if (label && type !== "text" && type !== "frame" && type !== "line") {
      labelEl = addLabel(el.id, label, fail, textStyle);
      if (!labelEl) return;
    } else if (label && type === "line") {
      return fail("lines cannot hold a label; use an arrow");
    }
    created.push({ ...(spec.id !== undefined ? { clientId: spec.id } : {}), id: el.id, ...(labelEl ? { labelId: labelEl.id } : {}) });
  };

  const doUpdate = (op, fail) => {
    const id = resolve(op.id);
    const el = id && get(id);
    if (!el) return fail(`No element ${op.id}`);
    if (!isPlain(op.set) || !Object.keys(op.set).length) return fail("set must be an object with at least one field");
    const set = op.set;
    for (const key of Object.keys(set)) if (!UPDATE_FIELDS.includes(key)) return fail(`Field ${key} cannot be updated`);
    for (const [key, value] of Object.entries(set)) {
      if (key === "frameId") continue;
      const problem = checkField(key, value);
      if (problem) return fail(problem);
    }
    if (el.locked && set.locked !== false) return fail(`Element ${op.id} is locked; set locked to false first`);
    const linear = el.type === "line" || el.type === "arrow";
    if (set.text !== undefined && el.type !== "text") return fail("text is for text elements; update the label by its labelId");
    const pointed = linear || el.type === "freedraw";
    if (set.points !== undefined && !pointed) return fail("points are for lines, arrows and freedraw only");
    if (pointed && (set.width !== undefined || set.height !== undefined)) return fail("resize a line, arrow or freedraw through points");
    if (set.roundness !== undefined && !ROUNDABLE.has(el.type)) return fail("roundness is for rectangles, diamonds, lines and arrows");
    if ((set.startArrowhead !== undefined || set.endArrowhead !== undefined) && el.type !== "arrow") return fail("startArrowhead and endArrowhead are for arrows only");
    const textStyle = textStyleOf(set);
    const styled = Object.keys(textStyle).length ? (el.type === "text" ? el : labelOf(el.id)) : null;
    if (Object.keys(textStyle).length && !styled) return fail("fontFamily, textAlign and verticalAlign are for text, or for a shape or arrow that has a label");
    if (el.type === "text" && (set.width !== undefined || set.height !== undefined)) return fail("text sizes itself; leave out width and height");
    if (el.type === "text" && el.containerId && (set.x !== undefined || set.y !== undefined)) return fail("a label follows its container; move the container");
    if (el.type === "frame" && set.frameId) return fail("A frame cannot sit in a frame");
    if ((el.type === "frame" || el.type === "magicframe") && set.groupIds?.length) return fail("A frame cannot be in a group");
    const patch = {};
    for (const key of ["x", "y", "width", "height", "strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity", "link", "locked"]) {
      if (set[key] !== undefined) patch[key] = set[key];
    }
    if (set.angle !== undefined) patch.angle = ((set.angle % TAU) + TAU) % TAU;
    if (set.roundness !== undefined) patch.roundness = roundnessFor(el.type, set.roundness);
    for (const key of ["startArrowhead", "endArrowhead"]) if (set[key] !== undefined) patch[key] = set[key];
    if (styled === el) Object.assign(patch, textStyle);
    if (set.groupIds !== undefined) patch.groupIds = [...set.groupIds];
    if (set.frameId !== undefined) {
      const frameId = frameFor(set.frameId, fail);
      if (frameId === undefined) return;
      patch.frameId = frameId;
    }
    if (set.points !== undefined) {
      const p = normalizePoints(set.points);
      Object.assign(patch, { x: (set.x ?? el.x) + p.dx, y: (set.y ?? el.y) + p.dy, points: p.points, width: p.width, height: p.height });
      if (el.type === "freedraw") Object.assign(patch, { pressures: [], simulatePressure: true });
    }
    if (set.text !== undefined) {
      if (!el.containerId && !set.text.trim()) return fail("text cannot be empty; delete the element instead");
      const size = textSize(set.text, el.fontSize || FONT_SIZE, measure);
      Object.assign(patch, { text: set.text, originalText: set.text, ...size });
    }
    const next = edit(el.id, patch);
    if (styled && styled !== el) edit(styled.id, textStyle);
    if (["x", "y", "width", "height", "angle"].some((k) => set[k] !== undefined)) moved.add(el.id);
    if ((el.type === "frame" || el.type === "magicframe") && (set.x !== undefined || set.y !== undefined)) {
      const dx = (set.x ?? el.x) - el.x;
      const dy = (set.y ?? el.y) - el.y;
      if (dx || dy) {
        const ids = new Set();
        for (const other of work.values()) if (!other.isDeleted && other.frameId === el.id) ids.add(other.id);
        for (const other of work.values()) if (!other.isDeleted && other.type === "text" && other.containerId && ids.has(other.containerId)) ids.add(other.id);
        for (const mid of ids) {
          const cur = work.get(mid);
          edit(mid, { x: cur.x + dx, y: cur.y + dy });
          moved.add(mid);
        }
      }
    }
    if (set.text !== undefined && el.containerId) {
      const owner = get(el.containerId);
      if (owner) placeLabel(owner);
    }
    if (next.type !== "text") {
      const label = labelOf(next.id);
      if (label) {
        const follow = {};
        if (set.frameId !== undefined) follow.frameId = next.frameId;
        if (set.groupIds !== undefined) follow.groupIds = [...next.groupIds];
        if (set.angle !== undefined) follow.angle = next.angle;
        if (set.locked !== undefined) follow.locked = next.locked;
        if (Object.keys(follow).length) edit(label.id, follow);
        placeLabel(work.get(next.id));
      }
    }
  };

  const doDelete = (op, fail) => {
    const id = resolve(op.id);
    const el = id && get(id);
    if (!el) return fail(`No element ${op.id}`);
    if (el.locked) return fail(`Element ${op.id} is locked; set locked to false first`);
    const doomed = [el.id];
    const label = el.type !== "text" ? labelOf(el.id) : null;
    if (label) doomed.push(label.id);
    for (const gone of doomed) {
      edit(gone, { isDeleted: true });
      deletedIds.add(gone);
    }
    if (el.type === "text" && el.containerId) dropBound(el.containerId, el.id);
    if (el.type === "arrow") {
      for (const b of [el.startBinding, el.endBinding]) if (b?.elementId) dropBound(b.elementId, el.id);
    }
    for (const other of [...work.values()]) {
      if (other.isDeleted) continue;
      if ((other.type === "arrow" || other.type === "line") && (other.startBinding?.elementId === el.id || other.endBinding?.elementId === el.id)) {
        edit(other.id, {
          startBinding: other.startBinding?.elementId === el.id ? null : other.startBinding,
          endBinding: other.endBinding?.elementId === el.id ? null : other.endBinding,
        });
      }
      if (el.type === "frame" && other.frameId === el.id) edit(other.id, { frameId: null });
    }
  };

  const doMove = (op, fail) => {
    const id = resolve(op.id);
    const el = id && get(id);
    if (!el) return fail(`No element ${op.id}`);
    if (!fin(op.dx) || !fin(op.dy)) return fail("dx and dy must be finite numbers");
    if (el.locked) return fail(`Element ${op.id} is locked; set locked to false first`);
    if (el.type === "text" && el.containerId) return fail("a label follows its container; move the container");
    const ids = new Set([el.id]);
    if (el.type === "frame") for (const other of work.values()) if (!other.isDeleted && other.frameId === el.id) ids.add(other.id);
    for (const other of work.values()) if (!other.isDeleted && other.type === "text" && other.containerId && ids.has(other.containerId)) ids.add(other.id);
    for (const mid of ids) {
      const cur = work.get(mid);
      edit(mid, { x: cur.x + op.dx, y: cur.y + op.dy });
      moved.add(mid);
    }
  };

  const doImage = (op, fail) => {
    if (typeof op.fileId !== "string" || !op.fileId || op.fileId.length > 120) return fail("image needs src (a data URL) or fileId");
    if (!fin(op.naturalWidth) || !fin(op.naturalHeight) || op.naturalWidth <= 0 || op.naturalHeight <= 0) return fail("The image size could not be read");
    if (!fin(op.x) || !fin(op.y)) return fail("x and y are required finite numbers");
    for (const key of ["width", "height"]) if (op[key] !== undefined && !(fin(op[key]) && op[key] > 0 && op[key] <= 20000)) return fail(`${key} must be a number above 0`);
    if (op.scale !== undefined && !(fin(op.scale) && op.scale > 0 && op.scale <= 20)) return fail("scale must be above 0 and at most 20");
    if (op.anchor !== undefined && !ANCHORS.includes(op.anchor)) return fail(`anchor must be one of ${ANCHORS.join(", ")}`);
    if (op.id !== undefined && (typeof op.id !== "string" || !op.id || op.id.length > 80)) return fail("id must be a short string");
    if (op.id !== undefined && (clientIds.has(op.id) || work.has(op.id))) return fail(`id ${op.id} is already used`);
    const metaProblem = checkImageMeta({ label: op.label, tags: op.tags });
    if (metaProblem) return fail(metaProblem);
    if (op.link !== undefined) { const problem = checkField("link", op.link); if (problem) return fail(problem); }
    const size = placedSize(op);
    if (!(size.width > 0 && size.height > 0 && size.width <= 20000 && size.height <= 20000)) return fail("The placed size is out of range");
    const el = imageElement({
      id: String(makeId()), fileId: op.fileId, x: op.x, y: op.y, width: size.width, height: size.height,
      anchor: op.anchor, link: op.link ?? null, customData: withImageMeta(null, { label: op.label, tags: op.tags }),
    });
    if (work.has(el.id)) return fail(`Generated id ${el.id} is already in use`);
    put(el);
    order.push(el.id);
    createdIds.add(el.id);
    if (op.id !== undefined) clientIds.set(op.id, el.id);
    created.push({ ...(op.id !== undefined ? { clientId: op.id } : {}), id: el.id });
  };

  const doImageMeta = (op, fail) => {
    const id = resolve(op.id);
    const el = id && get(id);
    if (!el) return fail(`No element ${op.id}`);
    if (el.type !== "image") return fail("imageMeta is for image elements");
    if (el.locked) return fail(`Element ${op.id} is locked; set locked to false first`);
    if (op.label === undefined && op.tags === undefined) return fail("imageMeta needs label or tags");
    const problem = checkImageMeta({ label: op.label, tags: op.tags });
    if (problem) return fail(problem);
    edit(el.id, { customData: withImageMeta(el.customData, { label: op.label, tags: op.tags }) });
  };

  const doConnect = (op, fail) => {
    const a = (() => { const id = resolve(op.from); return id && get(id); })();
    const b = (() => { const id = resolve(op.to); return id && get(id); })();
    if (!a) return fail(`No element ${op.from}`);
    if (!b) return fail(`No element ${op.to}`);
    if (a.id === b.id) return fail("from and to must be different elements");
    for (const el of [a, b]) if (!isConnectable(el)) return fail(`Cannot connect ${el.type === "text" ? "a label" : el.type}`);
    const fromSide = op.fromSide ?? "auto";
    const toSide = op.toSide ?? "auto";
    for (const [key, side] of [["fromSide", fromSide], ["toSide", toSide]]) if (!SIDES.includes(side)) return fail(`${key} must be one of ${SIDES.join(", ")}`);
    const kind = op.kind ?? (fromSide !== "auto" || toSide !== "auto" ? "elbow" : "straight");
    if (!CONNECT_KINDS.includes(kind)) return fail(`kind must be one of ${CONNECT_KINDS.join(", ")}`);
    const heads = op.heads ?? "end";
    if (!CONNECT_HEADS.includes(heads)) return fail(`heads must be one of ${CONNECT_HEADS.join(", ")}`);
    if (op.id !== undefined && (typeof op.id !== "string" || !op.id || op.id.length > 80)) return fail("id must be a short string");
    if (op.id !== undefined && (clientIds.has(op.id) || work.has(op.id))) return fail(`id ${op.id} is already used`);
    if (op.label !== undefined) { const problem = checkField("label", op.label); if (problem) return fail(problem); }
    const arrow = buildConnectArrow(a, b, { fromSide, toSide, kind, heads }, makeId);
    if (!arrow) return fail("from and to are too close to draw an arrow between them");
    if (work.has(arrow.id)) return fail(`Generated id ${arrow.id} is already in use`);
    put(arrow);
    order.push(arrow.id);
    createdIds.add(arrow.id);
    addBound(a.id, { id: arrow.id, type: "arrow" });
    addBound(b.id, { id: arrow.id, type: "arrow" });
    if (op.id !== undefined) clientIds.set(op.id, arrow.id);
    let labelEl = null;
    if (typeof op.label === "string" && op.label !== "") {
      labelEl = addLabel(arrow.id, op.label, fail);
      if (!labelEl) return;
    }
    created.push({ ...(op.id !== undefined ? { clientId: op.id } : {}), id: arrow.id, ...(labelEl ? { labelId: labelEl.id } : {}) });
  };

  const doGroup = (op, fail) => {
    if (!Array.isArray(op.ids) || op.ids.length < 2 || op.ids.length > MAX_READ) return fail("group needs a list of at least 2 ids");
    const members = new Set();
    for (const ref of op.ids) {
      const id = resolve(ref);
      const el = id && get(id);
      if (!el) return fail(`No element ${ref}`);
      if (el.type === "text" && el.containerId) return fail("a label follows its container; group the container");
      if (el.type === "frame" || el.type === "magicframe") return fail("A frame cannot be grouped");
      if (el.locked) return fail(`Element ${ref} is locked; set locked to false first`);
      members.add(el.id);
    }
    if (members.size < 2) return fail("group needs at least 2 different elements");
    const liveNow = order.map((id) => work.get(id)).filter((el) => el && !el.isDeleted);
    const grown = expandGroupUnits(liveNow, members);
    if (grown.error) return fail(grown.error);
    const groupId = String(makeId());
    for (const id of grown.members) edit(id, { groupIds: [...(work.get(id).groupIds || []), groupId] });
    const placed = gatherMembers(order.map((id) => work.get(id)), grown.members);
    order.splice(0, order.length, ...placed.elements.map((el) => el.id));
    for (const id of placed.shifted) edit(id, {});
    groups.push({ groupId, ids: [...grown.units] });
    selection = [...grown.units];
  };

  const doUngroup = (op, fail) => {
    const gids = new Set();
    if (op.groupId !== undefined) {
      if (typeof op.groupId !== "string" || !op.groupId || op.groupId.length > 80) return fail("groupId must be a group id string");
      gids.add(op.groupId);
    } else {
      if (!Array.isArray(op.ids) || !op.ids.length || op.ids.length > MAX_READ) return fail("ungroup needs ids or a groupId");
      for (const ref of op.ids) {
        const id = resolve(ref);
        const el = id && get(id);
        if (!el) return fail(`No element ${ref}`);
        if (!Array.isArray(el.groupIds) || !el.groupIds.length) return fail(`Element ${ref} is not in a group`);
        gids.add(el.groupIds[el.groupIds.length - 1]);
      }
    }
    const hit = [];
    for (const el of [...work.values()]) {
      if (el.isDeleted || !Array.isArray(el.groupIds) || !el.groupIds.some((g) => gids.has(g))) continue;
      if (el.locked) return fail(`Element ${el.id} is locked; set locked to false first`);
      hit.push(el.id);
    }
    if (!hit.length) return fail("No group with that id in this drawing");
    for (const id of hit) edit(id, { groupIds: work.get(id).groupIds.filter((g) => !gids.has(g)) });
    selection = hit.filter((id) => { const el = work.get(id); return !(el.type === "text" && el.containerId); });
  };

  const doSelect = (op, fail) => {
    if (!Array.isArray(op.ids) || op.ids.length > MAX_READ) return fail("ids must be a list");
    const out = [];
    for (const ref of op.ids) {
      const id = resolve(ref);
      if (!id || !get(id)) return fail(`No element ${ref}`);
      out.push(id);
    }
    selection = out;
  };

  ops.forEach((op, index) => {
    const before = errors.length;
    const fail = (error) => { errors.push({ index, op: describe(op), error }); };
    if (!isPlain(op)) return fail("each op must be an object");
    try {
      switch (op.op) {
        case "add": doAdd(op.element, fail); break;
        case "update": doUpdate(op, fail); break;
        case "delete": doDelete(op, fail); break;
        case "move": doMove(op, fail); break;
        case "select": doSelect(op, fail); break;
        case "image": doImage(op, fail); break;
        case "imageMeta": doImageMeta(op, fail); break;
        case "connect": doConnect(op, fail); break;
        case "group": doGroup(op, fail); break;
        case "ungroup": doUngroup(op, fail); break;
        case "icon": fail("an icon adds a picture file; send it to px_apply or px_create_drawing"); break;
        default: fail("op must be add, update, delete, move, select, image, imageMeta, connect, group, ungroup or icon");
      }
    } catch (error) {
      if (errors.length === before) fail(String(error?.message || error));
    }
  });
  if (errors.length) return { next: null, created: [], updated: [], deleted: [], selection: null, errors };

  const now = Date.now();
  const stamped = order.filter((id) => !(createdIds.has(id) && deletedIds.has(id))).map((id) => {
    const el = work.get(id);
    if (!touched.has(id) || createdIds.has(id)) return el;
    const old = original.get(id);
    return { ...el, version: (old.version || 0) + 1, versionNonce: nonce(), updated: now };
  });
  // Bound arrows the batch did not change follow the shapes it moved (the touched ones carry a new version and are skipped).
  const next = followBound(source, stamped);
  const followed = next === stamped ? [] : next.filter((el, i) => el !== stamped[i]).map((el) => el.id);
  const gone = (id) => createdIds.has(id) && deletedIds.has(id);
  const updated = [...new Set([...touched, ...followed])].filter((id) => !createdIds.has(id) && !deletedIds.has(id));
  const deleted = [...deletedIds].filter((id) => !createdIds.has(id));
  const made = created.filter((c) => !gone(c.id));
  const chosen = selection ? selection.filter((id) => !deletedIds.has(id)) : selection;
  return { next, created: made, updated, deleted, selection: chosen, groups, errors: [] };
}

export const MAX_SELECTION = 500;

// The handoff packet for "Copy selection for agent" and px_get_selection: selected live elements plus their labels.
export function selectionPacket({ elements, selectedIds, drawingUid = null, pageTitle = null, includeText = true } = {}) {
  const live = (elements || []).filter((el) => el && !el.isDeleted);
  const wanted = new Set(selectedIds || []);
  for (const el of live) if (el.type === "text" && el.containerId && wanted.has(el.containerId)) wanted.add(el.id);
  const summary = summarizeScene(elements, { only: wanted, includeText, max: MAX_SELECTION });
  return {
    drawingUid,
    pageTitle,
    revision: sceneRevision(elements),
    count: summary.total,
    truncated: summary.truncated,
    bounds: summary.bounds,
    selection: summary.elements,
  };
}
