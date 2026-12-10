import { baseElement, embedLabel, makeEmbedAnchor, parseEmbedRef } from "./embeds.js";
import { outlinePoint, sidePoint } from "./connector-tools.js";
import { arrowLabelRect, arrowLabelWrapWidth } from "./arrowlabel.js";
import { layoutTree, wrapLines, MAX_TEXT_WIDTH, PAD_X, PAD_Y } from "./mindmap.js";
import { blobPoints } from "./geometry-api.js";
import { parseColor } from "./color-tools.js";
import { checkSafeFields } from "./agent-ops.js";

// Pure element builder (P12 API-1). Shapes follow Excalidraw 0.18.0: PointBinding {elementId, focus, gap}, no fixedPoint.
// Nothing here touches a scene; api.js commits the finished elements through the write guard.
export const DEFAULT_STYLE = Object.freeze({
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  roughness: 1,
  fontSize: 20,
  fontFamily: 5,
});
export const LAYOUT_KINDS = Object.freeze(["row", "column", "grid", "tree"]);

const STYLE_KEYS = Object.keys(DEFAULT_STYLE);
// Style that is only written to an element once a script sets it, so a plain builder gives the same elements as before.
const EXT_KEYS = ["strokeStyle", "sharpness", "opacity", "textAlign", "angle", "verticalAlign", "startArrowhead", "endArrowhead"];
export const ARROWHEADS = Object.freeze(["arrow", "bar", "dot", "circle", "circle_outline", "triangle", "triangle_outline", "diamond", "diamond_outline", "crowfoot_one", "crowfoot_many", "crowfoot_one_or_many"]);
export const SIDES = Object.freeze(["top", "bottom", "left", "right"]);
const SIDE_DIRS = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
const VALIGNS = ["top", "middle", "bottom"];
const BOX_KINDS = { box: "rectangle", rectangle: "rectangle", ellipse: "ellipse", diamond: "diamond", blob: "blob" };
const STICKY_FILL = "#fff3bf";
const TEXT_PAD = 5;
export const FILL_STYLES = Object.freeze(["hachure", "cross-hatch", "solid", "zigzag"]);
export const STROKE_STYLES = Object.freeze(["solid", "dashed", "dotted"]);
export const FONT_FAMILIES = Object.freeze({ virgil: 1, helvetica: 2, cascadia: 3, excalifont: 5, nunito: 6, "lilita one": 7, "comic shanns": 8, "liberation sans": 9 });
const FILL_BY_NUMBER = ["hachure", "cross-hatch", "solid"];
const STROKE_BY_NUMBER = ["solid", "dashed", "dotted"];
const ALIGNS = ["left", "center", "right"];
const THEMES = ["light", "dark"];
const GAP = 4;
const LAYOUT_GAP = 40;
const LABEL_FONT = 16;
const LABEL_FAMILY = 5;
const LINE_HEIGHT = 1.25;
const SEALED = "Already committed";
const BINDABLE = new Set(["rectangle", "ellipse", "diamond", "text"]);
const BOX_TYPES = new Set(["rectangle", "ellipse", "diamond"]);

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const need = (v, name) => { if (!isNum(v)) throw new Error(`${name} must be a finite number`); return v; };

function oneOf(value, list, byNumber, name) {
  if (typeof value === "string" && list.includes(value.trim().toLowerCase())) return value.trim().toLowerCase();
  if (byNumber && Number.isInteger(value) && byNumber[value]) return byNumber[value];
  throw new Error(`${name} must be one of ${list.join(", ")}`);
}

const NORMALISE = {
  fillStyle: (v) => oneOf(v, FILL_STYLES, FILL_BY_NUMBER, "fill"),
  strokeStyle: (v) => oneOf(v, STROKE_STYLES, STROKE_BY_NUMBER, "strokeStyle"),
  sharpness: (v) => (v === 0 ? "sharp" : v === 1 ? "round" : oneOf(v, ["sharp", "round"], null, "sharpness")),
  textAlign: (v) => oneOf(v, ALIGNS, null, "textAlign"),
  fontFamily: (v) => {
    if (typeof v === "string" && FONT_FAMILIES[v.trim().toLowerCase()]) return FONT_FAMILIES[v.trim().toLowerCase()];
    if (Number.isInteger(v) && Object.values(FONT_FAMILIES).includes(v)) return v;
    throw new Error("font must be a known family id or name");
  },
  fontSize: (v) => { if (!isNum(v) || v <= 0) throw new Error("fontSize must be a positive number"); return v; },
  strokeWidth: (v) => { if (!isNum(v) || v <= 0) throw new Error("strokeWidth must be a positive number"); return v; },
  roughness: (v) => { if (!isNum(v) || v < 0 || v > 2) throw new Error("roughness must be 0 to 2"); return v; },
  opacity: (v) => { if (!isNum(v) || v < 0 || v > 100) throw new Error("opacity must be 0 to 100"); return v; },
  angle: (v) => { if (!isNum(v)) throw new Error("angle must be a finite number of radians"); return v; },
  verticalAlign: (v) => oneOf(v, VALIGNS, null, "verticalAlign"),
  startArrowhead: (v) => head(v, "startArrowhead"),
  endArrowhead: (v) => head(v, "endArrowhead"),
};

function head(v, name) {
  if (v === null || v === false || (typeof v === "string" && ["none", ""].includes(v.trim().toLowerCase()))) return null;
  if (typeof v === "string" && ARROWHEADS.includes(v.trim().toLowerCase())) return v.trim().toLowerCase();
  throw new Error(`${name} must be none or one of ${ARROWHEADS.join(", ")}`);
}
// roundness is another way to say sharpness: null or "sharp" is sharp, "round" (or a { type } object) is round.
function roundnessAsSharpness(v) {
  if (v === null || v === false || v === 0 || v === "sharp") return "sharp";
  if (v === true || v === 1 || v === "round" || (v && typeof v === "object")) return "round";
  throw new Error("roundness must be sharp or round");
}

export function createBuilder({ style: initial, measure, newId } = {}) {
  const st = { ...DEFAULT_STYLE };
  const ext = {};
  const canvasState = { theme: null, background: null, gridSize: null };
  const setStyle = (patch) => {
    if (!patch || typeof patch !== "object") return;
    const next = {};
    for (const k of [...STYLE_KEYS, ...EXT_KEYS]) if (patch[k] !== undefined) next[k] = NORMALISE[k] ? NORMALISE[k](patch[k]) : patch[k];
    if (patch.roundness !== undefined && patch.sharpness === undefined) next.sharpness = roundnessAsSharpness(patch.roundness);
    for (const k of STYLE_KEYS) if (k in next) st[k] = next[k];
    for (const k of EXT_KEYS) if (k in next) ext[k] = next[k];
  };
  setStyle(initial);
  const setOne = (key, value) => {
    open();
    setStyle({ [key]: value });
    return key in ext ? ext[key] : st[key];
  };
  const genId = typeof newId === "function" ? newId : () => `b${Math.random().toString(36).slice(2, 12)}`;
  const list = [];
  const byId = new Map();
  const textOf = new Map(); // container or arrow id -> bound text id
  const arrows = [];
  const frames = [];
  let sealed = false;

  const open = () => { if (sealed) throw new Error(SEALED); };
  const uniqueId = () => {
    const id = String(genId());
    if (byId.has(id)) throw new Error(`Duplicate id ${id}`);
    return id;
  };
  const measurer = (fontSize, family) => (s) => (family === 5 && typeof measure === "function" ? measure(s, fontSize) : String(s).length * 0.6 * fontSize);
  function fit(text, fontSize, family, maxWidth) {
    const m = measurer(fontSize, family);
    const lines = maxWidth == null ? String(text).split("\n") : wrapLines(text, maxWidth, m);
    let w = 0;
    for (const l of lines) w = Math.max(w, m(l));
    return { text: lines.join("\n"), width: Math.ceil(w), height: lines.length * fontSize * LINE_HEIGHT };
  }

  function make(type, x, y, w, h, o = {}) {
    open();
    const unsafe = o.link === undefined || o.link === null ? null : checkSafeFields({ link: o.link });
    if (unsafe) throw new Error(unsafe);
    const el = baseElement(uniqueId(), type, need(x, "x"), need(y, "y"), need(w, "width"), need(h, "height"));
    const own = (key) => (o[key] !== undefined && o[key] !== null ? NORMALISE[key](o[key]) : undefined);
    el.strokeColor = o.strokeColor ?? st.strokeColor;
    el.backgroundColor = o.backgroundColor ?? st.backgroundColor;
    el.fillStyle = own("fillStyle") ?? st.fillStyle;
    el.strokeWidth = own("strokeWidth") ?? st.strokeWidth;
    el.roughness = own("roughness") ?? st.roughness;
    const strokeStyle = own("strokeStyle") ?? ext.strokeStyle;
    if (strokeStyle) el.strokeStyle = strokeStyle;
    const opacity = own("opacity") ?? ext.opacity;
    if (isNum(opacity)) el.opacity = opacity;
    if (Array.isArray(o.groupIds)) el.groupIds = [...o.groupIds];
    if (typeof o.link === "string") el.link = o.link;
    if (o.customData && typeof o.customData === "object") el.customData = structuredClone(o.customData);
    list.push(el);
    byId.set(el.id, el);
    return el;
  }

  function makeText(x, y, str, o, container) {
    const fontSize = o.fontSize ?? st.fontSize;
    const fontFamily = o.fontFamily ?? st.fontFamily;
    const f = fit(str, fontSize, fontFamily, o.maxWidth ?? null);
    const fixedW = isNum(o.fixedWidth) && o.fixedWidth > 0 ? o.fixedWidth : null;
    const fixedH = fixedW && isNum(o.fixedHeight) && o.fixedHeight > 0 ? o.fixedHeight : null;
    const el = make("text", x, y, fixedW ?? f.width, fixedH ?? f.height, { strokeColor: o.textColor ?? o.strokeColor, strokeWidth: 1, roughness: 0 });
    el.backgroundColor = "transparent";
    const align = o.textAlign !== undefined ? NORMALISE.textAlign(o.textAlign) : null;
    const valign = o.verticalAlign !== undefined ? NORMALISE.verticalAlign(o.verticalAlign) : null;
    Object.assign(el, {
      text: f.text, originalText: String(str), fontSize, fontFamily,
      textAlign: container ? align ?? "center" : align ?? ext.textAlign ?? "left",
      verticalAlign: container ? valign ?? "middle" : valign ?? ext.verticalAlign ?? "top",
      containerId: container ?? null, autoResize: !fixedW, lineHeight: LINE_HEIGHT,
    });
    if (o.customData && !container) el.customData = structuredClone(o.customData);
    return el;
  }

  const resolve = (id) => {
    const el = byId.get(id);
    if (!el) throw new Error(`Unknown element ${id}`);
    return el.type === "text" && el.containerId ? byId.get(el.containerId) : el;
  };
  const bindTo = (container, entry) => { container.boundElements = [...(container.boundElements || []), entry]; };

  const roundnessFor = (type) => {
    if (ext.sharpness === "sharp") return null;
    return type === "rectangle" ? { type: 3 } : type === "diamond" ? { type: 2 } : null;
  };
  const turn = (el, o) => {
    const angle = isNum(o.angle) ? o.angle : ext.angle;
    if (isNum(angle)) el.angle = angle;
  };

  function shape(type, x, y, w, h, o = {}) {
    const el = make(type, x, y, need(w, "width"), need(h, "height"), o);
    el.roundness = roundnessFor(type);
    turn(el, o);
    return el.id;
  }

  const hasPad = (o) => o.boxPadding !== undefined && o.boxPadding !== null || o.padding !== undefined && o.padding !== null;
  const padOf = (o) => {
    if (!hasPad(o)) return [PAD_X, PAD_Y];
    const p = o.boxPadding ?? o.padding;
    if (!isNum(p) || p < 0) throw new Error("boxPadding must be 0 or more");
    return [p, p];
  };
  const innerW = (width, o, padX) => Math.max(1, width - (hasPad(o) ? 2 * padX : 10));
  const newGroup = () => `plxg${Math.random().toString(36).slice(2, 12)}`;

  // Wrap and size options of free text: wrapAt (characters), width and height (pixels; width makes it fixed size).
  function textLayout(o) {
    let maxWidth = o.maxWidth ?? null;
    let fixedWidth = null;
    let fixedHeight = null;
    if (o.width !== undefined && o.width !== null) {
      fixedWidth = need(o.width, "width");
      if (fixedWidth <= 0) throw new Error("width must be more than 0");
      maxWidth = fixedWidth;
    }
    if (o.height !== undefined && o.height !== null) {
      fixedHeight = need(o.height, "height");
      if (fixedHeight <= 0) throw new Error("height must be more than 0");
    }
    if (o.wrapAt !== undefined && o.wrapAt !== null && fixedWidth === null) {
      if (!Number.isInteger(o.wrapAt) || o.wrapAt < 1) throw new Error("wrapAt must be a whole number of characters, 1 or more");
      maxWidth = Math.max(1, measurer(o.fontSize ?? st.fontSize, o.fontFamily ?? st.fontFamily)("0".repeat(o.wrapAt)));
    }
    return { ...o, maxWidth, fixedWidth, fixedHeight };
  }

  // A blob outline with the text loose in the middle (a line cannot hold bound text); both share one group.
  function blobBox(str, o) {
    const fontSize = o.fontSize ?? st.fontSize;
    const fontFamily = o.fontFamily ?? st.fontFamily;
    const [padX, padY] = padOf(o);
    const maxWidth = o.width != null ? innerW(o.width, o, padX) : MAX_TEXT_WIDTH;
    const f = fit(str, fontSize, fontFamily, maxWidth);
    const W = o.width ?? Math.max((f.width + 2 * padX) * 1.42, o.minWidth ?? 0, 1);
    const H = o.height ?? Math.max((f.height + 2 * padY) * 1.42, o.minHeight ?? 0, 1);
    const x = o.x ?? 0;
    const y = o.y ?? 0;
    const gid = newGroup();
    const blobId = api.blob(x, y, W, H, { ...o, groupIds: [...(o.groupIds || []), gid] });
    const t = makeText(x + W / 2 - f.width / 2, y + H / 2 - f.height / 2, str, { ...o, maxWidth, fixedWidth: null, textAlign: o.textAlign ?? "center", textColor: o.textColor ?? st.strokeColor, fontSize, fontFamily }, null);
    t.groupIds = [...(o.groupIds || []), gid];
    return blobId;
  }

  const arrowHeads = (o) => ({
    startArrowhead: o.startArrowhead !== undefined ? NORMALISE.startArrowhead(o.startArrowhead) : ext.startArrowhead ?? null,
    endArrowhead: o.endArrowhead !== undefined ? NORMALISE.endArrowhead(o.endArrowhead) : "endArrowhead" in ext ? ext.endArrowhead : "arrow",
  });
  const labels = [];
  // A label on an arrow (bound text) or on a line (loose text); placed at the middle of the path when elements() runs.
  function addLabel(el, text, o = {}) {
    const isArrow = el.type === "arrow";
    const t = makeText(0, 0, String(text), { fontSize: o.fontSize ?? LABEL_FONT, fontFamily: o.fontFamily ?? LABEL_FAMILY, textColor: o.textColor ?? st.strokeColor, textAlign: "center" }, isArrow ? el.id : null);
    t.groupIds = [...el.groupIds];
    if (isArrow) {
      textOf.set(el.id, t.id);
      el.boundElements = [...(el.boundElements || []), { id: t.id, type: "text" }];
    }
    if (!arrows.some((a) => a.id === el.id)) labels.push({ id: el.id, tid: t.id });
    return t.id;
  }
  const sideDir = (side, name) => {
    if (side === undefined || side === null) return null;
    if (!SIDES.includes(side)) throw new Error(`${name} must be one of ${SIDES.join(", ")}`);
    return SIDE_DIRS[side];
  };
  const headsOf = (heads) => {
    if (heads === undefined || heads === "end") return { startArrowhead: null, endArrowhead: "arrow" };
    if (heads === "start") return { startArrowhead: "arrow", endArrowhead: null };
    if (heads === "both") return { startArrowhead: "arrow", endArrowhead: "arrow" };
    if (heads === "none" || heads === null) return { startArrowhead: null, endArrowhead: null };
    if (heads && typeof heads === "object") return { startArrowhead: head(heads.start ?? null, "heads.start"), endArrowhead: head(heads.end ?? null, "heads.end") };
    throw new Error("heads must be start, end, both, none or { start, end }");
  };
  const checkPoints = (points, min) => {
    if (!Array.isArray(points) || points.length < min || points.some((p) => !Array.isArray(p) || !isNum(p[0]) || !isNum(p[1]))) throw new Error(`needs at least ${min} [x, y] points`);
  };

  const api = {
    style(patch) {
      open();
      setStyle(patch);
      return { ...st, ...ext };
    },
    fill: (v) => setOne("fillStyle", v),
    strokeStyle: (v) => setOne("strokeStyle", v),
    sharpness: (v) => setOne("sharpness", v),
    font: (v) => setOne("fontFamily", v),
    fontSize: (v) => setOne("fontSize", v),
    textAlign: (v) => setOne("textAlign", v),
    opacity: (v) => setOne("opacity", v),
    roughness: (v) => setOne("roughness", v),
    strokeWidth: (v) => setOne("strokeWidth", v),
    angle: (v) => setOne("angle", v),
    // Canvas look for exports of what this builder makes (scene.exportSvg(ids, builder.canvas())). Never written into the drawing.
    canvas(patch) {
      open();
      if (patch && typeof patch === "object") {
        if (patch.theme !== undefined) canvasState.theme = patch.theme === null ? null : oneOf(patch.theme, THEMES, null, "theme");
        if (patch.background !== undefined) {
          if (patch.background !== null && !parseColor(patch.background)) throw new Error("background must be a colour");
          canvasState.background = patch.background;
        }
        if (patch.gridSize !== undefined) {
          if (patch.gridSize !== null && (!isNum(patch.gridSize) || patch.gridSize < 0)) throw new Error("gridSize must be 0 or more");
          canvasState.gridSize = patch.gridSize;
        }
      }
      return { ...canvasState };
    },
    // A closed, slightly wobbly outline in the box (seeded, so the same input gives the same shape).
    blob(x, y, w, h, o = {}) {
      open();
      need(x, "x"); need(y, "y"); need(w, "width"); need(h, "height");
      const pts = blobPoints({ x, y, width: w, height: h, seed: o.seed, count: o.count, wobble: o.wobble });
      if (!pts.length) throw new Error("blob needs a box with a positive width and height");
      const [fx, fy] = pts[0];
      const local = pts.map((p) => [p[0] - fx, p[1] - fy]);
      const xs = local.map((p) => p[0]);
      const ys = local.map((p) => p[1]);
      const el = make("line", fx, fy, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), o);
      Object.assign(el, { points: local, lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, roundness: { type: 2 }, polygon: true });
      turn(el, o);
      return el.id;
    },
    rect: (x, y, w, h, o) => shape("rectangle", x, y, w, h, o),
    ellipse: (x, y, w, h, o) => shape("ellipse", x, y, w, h, o),
    diamond: (x, y, w, h, o) => shape("diamond", x, y, w, h, o),
    // Free text. wrapAt (characters) or width (pixels) wraps; width makes the text fixed-size (height too when given).
    // box: "box", "ellipse", "diamond" or "blob" puts the text in a container whose top-left is (x, y) and returns the
    // container id; boxPadding is the space between text and edge.
    text(x, y, str, o = {}) {
      open();
      const box = o.box;
      if (box !== undefined && box !== null && box !== false) {
        const kind = BOX_KINDS[String(box === true ? "box" : box).trim().toLowerCase()];
        if (!kind) throw new Error(`box must be one of ${Object.keys(BOX_KINDS).join(", ")}`);
        return api.box(String(str ?? ""), { ...o, type: kind, x, y, box: undefined });
      }
      const el = makeText(x, y, String(str ?? ""), textLayout(o), null);
      turn(el, o);
      return el.id;
    },
    box(str, o = {}) {
      open();
      const type = BOX_KINDS[String(o.type ?? "rectangle").toLowerCase()] ?? o.type;
      if (type === "blob") return blobBox(String(str ?? ""), o);
      if (!BOX_TYPES.has(type)) throw new Error(`Unknown box type ${type}`);
      const fontSize = o.fontSize ?? st.fontSize;
      const fontFamily = o.fontFamily ?? st.fontFamily;
      const scale = type === "diamond" ? 2 : type === "ellipse" ? 1.42 : 1;
      const [padX, padY] = padOf(o);
      let f;
      let W;
      let H;
      if (o.width != null) {
        f = fit(str, fontSize, fontFamily, innerW(o.width, o, padX));
        W = o.width;
        H = o.height ?? Math.max(f.height + 2 * padY, o.minHeight ?? 0);
      } else {
        f = fit(str, fontSize, fontFamily, MAX_TEXT_WIDTH);
        W = Math.max((f.width + 2 * padX) * scale, o.minWidth ?? 0);
        H = o.height ?? Math.max((f.height + 2 * padY) * scale, o.minHeight ?? 0);
      }
      const x = o.x ?? 0;
      const y = o.y ?? 0;
      const c = make(type, x, y, W, H, o);
      c.roundness = roundnessFor(type);
      turn(c, o);
      const t = makeText(x + W / 2 - f.width / 2, y + H / 2 - f.height / 2, str, { ...o, maxWidth: o.width != null ? innerW(o.width, o, padX) : MAX_TEXT_WIDTH, fixedWidth: null, textColor: o.textColor ?? st.strokeColor, fontSize, fontFamily }, c.id);
      t.groupIds = [...c.groupIds];
      t.angle = c.angle;
      textOf.set(c.id, t.id);
      c.boundElements = [{ id: t.id, type: "text" }];
      return c.id;
    },
    // A sticky note: a yellow box with a label that fits. Size defaults to 200 x 140; when both width and height are
    // given the label shrinks (down to 8) until it fits. Empty text gives an unlabelled note.
    sticky(str, o = {}) {
      open();
      const text = String(str ?? "");
      const width = o.width === undefined ? 200 : need(o.width, "width");
      const style = { backgroundColor: STICKY_FILL, fillStyle: "solid", roughness: 0, ...o, type: "rectangle", minWidth: o.minWidth ?? 200, minHeight: o.minHeight ?? 140 };
      delete style.text;
      const x = o.x ?? 0;
      const y = o.y ?? 0;
      if (!text.trim()) {
        const h = o.height === undefined ? 140 : need(o.height, "height");
        return shape("rectangle", x, y, width, h, { ...style, backgroundColor: o.backgroundColor ?? STICKY_FILL });
      }
      let fontSize = o.fontSize ?? st.fontSize;
      if (o.height !== undefined) {
        const family = o.fontFamily ?? st.fontFamily;
        const [padX, padY] = padOf(o);
        while (fontSize > 8 && fit(text, fontSize, family, innerW(width, o, padX)).height + 2 * padY > o.height) fontSize -= 1;
      }
      return api.box(text, { ...style, x, y, width, fontSize, height: o.height });
    },
    frame(x, y, w, h, o = {}) {
      const el = make("frame", x, y, need(w, "width"), need(h, "height"), { strokeColor: "#bbbbbb", strokeWidth: 2, roughness: 0, ...o });
      el.name = o.name ?? null;
      const children = [];
      for (const id of o.children || []) {
        const c = resolve(id);
        if (c.type === "frame") throw new Error("A frame cannot hold a frame");
        if (!children.includes(c.id)) children.push(c.id);
      }
      frames.push({ id: el.id, children });
      return el.id;
    },
    // label: loose text at the middle of the line (a plain line cannot hold bound text).
    line(x, y, points, o = {}) {
      open();
      if (!Array.isArray(points) || points.length < 2 || points.some((p) => !Array.isArray(p) || !isNum(p[0]) || !isNum(p[1]))) throw new Error("line needs at least two [x, y] points");
      const xs = points.map((p) => p[0]);
      const ys = points.map((p) => p[1]);
      const el = make("line", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), o);
      Object.assign(el, { points: points.map((p) => [p[0], p[1]]), lastCommittedPoint: null, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null });
      if (o.label !== undefined && o.label !== null && String(o.label) !== "") addLabel(el, o.label, o);
      return el.id;
    },
    // Adds a label to a line (loose text) or an arrow (bound text) made by this builder. Returns the text id.
    label(id, text, o = {}) {
      open();
      const el = byId.get(id);
      if (!el || (el.type !== "line" && el.type !== "arrow")) throw new Error("label needs the id of a line or an arrow");
      if (textOf.has(id) || labels.some((l) => l.id === id)) throw new Error("That line already has a label");
      if (text === undefined || text === null || String(text) === "") throw new Error("label text is empty");
      return addLabel(el, text, o);
    },
    // Gives the elements one new group id (a bound text follows its container). Returns the group id.
    group(ids) {
      open();
      if (!Array.isArray(ids) || ids.length < 2) throw new Error("group needs at least two ids");
      const members = new Set();
      for (const id of ids) {
        const el = resolve(id);
        if (el.type === "frame") throw new Error("A frame cannot be grouped");
        members.add(el.id);
        if (textOf.has(el.id)) members.add(textOf.get(el.id));
        for (const l of labels) if (l.id === el.id) members.add(l.tid);
      }
      const gid = newGroup();
      for (const el of list) if (members.has(el.id)) el.groupIds = [...el.groupIds, gid];
      return gid;
    },
    // A card for a page or block, the same element the "Embed page or block" command makes. target is ((uid)), a block
    // uid or [[Page title]].
    embed(target, o = {}) {
      open();
      const parsed = parseEmbedRef(typeof target === "string" ? target : "");
      if (!parsed) throw new Error("embed needs ((block uid)), a block uid or [[Page title]]");
      const x = o.x === undefined ? 0 : need(o.x, "x");
      const y = o.y === undefined ? 0 : need(o.y, "y");
      const width = o.width === undefined ? 360 : need(o.width, "width");
      const height = o.height === undefined ? 200 : need(o.height, "height");
      if (width <= 0 || height <= 0) throw new Error("width and height must be more than 0");
      const badLink = o.link === undefined || o.link === null ? null : checkSafeFields({ link: o.link });
      if (badLink) throw new Error(badLink);
      const [rect, text] = makeEmbedAnchor({ ref: parsed.ref, link: typeof o.link === "string" ? o.link : parsed.ref, label: embedLabel(o.label ?? parsed.title ?? parsed.ref), x, y, width, height, wrapAt: o.wrapAt ?? 0 });
      rect.id = uniqueId();
      text.id = uniqueId();
      rect.boundElements = [{ id: text.id, type: "text" }];
      text.containerId = rect.id;
      list.push(rect, text);
      byId.set(rect.id, rect);
      byId.set(text.id, text);
      textOf.set(rect.id, text.id);
      return rect.id;
    },
    // An arrow through free points (a bend at each inner point). from and to are optional ids the ends bind to.
    // Head kinds: see ARROWHEADS. Returns the arrow id.
    arrowThrough(points, o = {}) {
      open();
      try { checkPoints(points, 2); } catch (error) { throw new Error(`arrowThrough ${error.message}`); }
      const [x0, y0] = points[0];
      const rel = points.map((p) => [p[0] - x0, p[1] - y0]);
      const xs = rel.map((p) => p[0]);
      const ys = rel.map((p) => p[1]);
      const el = make("arrow", x0, y0, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), { ...o, backgroundColor: "transparent" });
      Object.assign(el, { points: rel, lastCommittedPoint: null, startBinding: null, endBinding: null, ...arrowHeads(o), elbowed: false, roundness: null });
      for (const [key, field] of [["from", "startBinding"], ["to", "endBinding"]]) {
        if (o[key] === undefined || o[key] === null) continue;
        const target = resolve(o[key]);
        if (!BINDABLE.has(target.type) || target.containerId) throw new Error(`Cannot bind an arrow to ${target.type}`);
        el[field] = { elementId: target.id, focus: 0, gap: GAP };
        bindTo(target, { id: el.id, type: "arrow" });
      }
      if (o.label !== undefined && o.label !== null && String(o.label) !== "") addLabel(el, o.label, o);
      return el.id;
    },
    // A bound arrow between two shapes. fromSide / toSide (top, bottom, left, right) fix where it leaves and enters;
    // without a side it leaves along the line to the next point. via: bend points [[x, y], ...]. padding: space between
    // the arrow end and the shape (default 10). heads: start, end (default), both, none or { start, end }.
    connect(a, b, o = {}) {
      open();
      const from = resolve(a);
      const to = resolve(b);
      for (const el of [from, to]) if (!BINDABLE.has(el.type) || el.containerId) throw new Error(`Cannot bind an arrow to ${el.type}`);
      if (from.id === to.id) throw new Error("Cannot bind an arrow to one element");
      sideDir(o.fromSide, "fromSide");
      sideDir(o.toSide, "toSide");
      const via = o.via === undefined || o.via === null ? [] : o.via;
      if (!Array.isArray(via)) throw new Error("via must be an array of [x, y] points");
      if (via.length) try { checkPoints(via, 1); } catch (error) { throw new Error(`via ${error.message}`); }
      const padding = o.padding === undefined ? 10 : o.padding;
      if (!isNum(padding) || padding < 0) throw new Error("padding must be 0 or more");
      const heads = headsOf(o.heads);
      const el = make("arrow", from.x, from.y, 0, 0, { ...o, backgroundColor: "transparent" });
      Object.assign(el, {
        points: [[0, 0], [0, 0]], lastCommittedPoint: null,
        startBinding: { elementId: from.id, focus: 0, gap: padding }, endBinding: { elementId: to.id, focus: 0, gap: padding },
        ...heads, elbowed: false, roundness: null,
      });
      bindTo(from, { id: el.id, type: "arrow" });
      bindTo(to, { id: el.id, type: "arrow" });
      arrows.push({ id: el.id, from: from.id, to: to.id, route: { fromSide: o.fromSide ?? null, toSide: o.toSide ?? null, via: via.map((p) => [p[0], p[1]]), padding } });
      if (o.label !== undefined && o.label !== null && String(o.label) !== "") {
        const t = makeText(0, 0, String(o.label), { fontSize: LABEL_FONT, fontFamily: LABEL_FAMILY, textColor: o.textColor ?? st.strokeColor }, el.id);
        textOf.set(el.id, t.id);
        el.boundElements = [...(el.boundElements || []), { id: t.id, type: "text" }];
      }
      return el.id;
    },
    arrow(a, b, o = {}) {
      open();
      if (Array.isArray(a)) return api.arrowThrough(a, b ?? {});
      const from = resolve(a);
      const to = resolve(b);
      for (const el of [from, to]) if (!BINDABLE.has(el.type) || el.containerId) throw new Error(`Cannot bind an arrow to ${el.type}`);
      if (from.id === to.id) throw new Error("Cannot bind an arrow to one element");
      const el = make("arrow", from.x, from.y, 0, 0, { ...o, backgroundColor: "transparent" });
      Object.assign(el, {
        points: [[0, 0], [0, 0]], lastCommittedPoint: null,
        startBinding: { elementId: from.id, focus: 0, gap: GAP }, endBinding: { elementId: to.id, focus: 0, gap: GAP },
        ...arrowHeads(o), elbowed: false, roundness: null,
      });
      bindTo(from, { id: el.id, type: "arrow" });
      bindTo(to, { id: el.id, type: "arrow" });
      if (o.label !== undefined && o.label !== null && String(o.label) !== "") {
        const t = makeText(0, 0, String(o.label), { fontSize: LABEL_FONT, fontFamily: LABEL_FAMILY, textColor: o.textColor ?? st.strokeColor }, el.id);
        textOf.set(el.id, t.id);
        el.boundElements = [{ id: t.id, type: "text" }];
      }
      arrows.push({ id: el.id, from: from.id, to: to.id });
      return el.id;
    },
    size(id) {
      const el = resolve(id);
      return { width: el.width, height: el.height };
    },
    place(id, x, y) {
      open();
      const el = resolve(id);
      el.x = need(x, "x");
      el.y = need(y, "y");
    },
    layout(ids, kind, o = {}) {
      open();
      if (!LAYOUT_KINDS.includes(kind)) throw new Error(`Unknown layout ${kind}`);
      if (!Array.isArray(ids)) throw new Error("layout needs an array of ids");
      const items = [];
      for (const id of ids) {
        const el = resolve(id);
        if (el.type === "arrow" || el.type === "frame") continue;
        if (!items.includes(el)) items.push(el);
      }
      if (!items.length) return;
      const gap = isNum(o.gap) ? o.gap : LAYOUT_GAP;
      const ox = Math.min(...items.map((e) => e.x));
      const oy = Math.min(...items.map((e) => e.y));
      const maxW = Math.max(...items.map((e) => e.width));
      const maxH = Math.max(...items.map((e) => e.height));
      if (kind === "row") {
        let x = ox;
        for (const e of items) { e.x = x; e.y = oy + (maxH - e.height) / 2; x += e.width + gap; }
      } else if (kind === "column") {
        let y = oy;
        for (const e of items) { e.y = y; e.x = ox + (maxW - e.width) / 2; y += e.height + gap; }
      } else if (kind === "grid") {
        const cols = Math.ceil(Math.sqrt(items.length));
        items.forEach((e, i) => {
          e.x = ox + (i % cols) * (maxW + gap) + (maxW - e.width) / 2;
          e.y = oy + Math.floor(i / cols) * (maxH + gap) + (maxH - e.height) / 2;
        });
      } else {
        const inSet = new Set(items.map((e) => e.id));
        const kids = new Map(items.map((e) => [e.id, []]));
        const hasIn = new Set();
        for (const a of arrows) {
          if (!inSet.has(a.from) || !inSet.has(a.to)) continue;
          kids.get(a.from).push(a.to);
          hasIn.add(a.to);
        }
        const seen = new Set();
        const grow = (id) => {
          seen.add(id);
          const node = { uid: id, children: [] };
          for (const k of kids.get(id)) if (!seen.has(k)) node.children.push(grow(k));
          return node;
        };
        const roots = [];
        for (const e of items) if (!hasIn.has(e.id) && !seen.has(e.id)) roots.push(grow(e.id));
        for (const e of items) if (!seen.has(e.id)) roots.push(grow(e.id));
        const sizes = Object.fromEntries(items.map((e) => [e.id, { width: e.width, height: e.height }]));
        let cursor = oy;
        for (const tree of roots) {
          const pos = layoutTree({ tree, sizes, layout: "right", root: { x: 0, y: 0 } });
          let minX = Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (const [uid, p] of Object.entries(pos)) {
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxY = Math.max(maxY, p.y + sizes[uid].height);
          }
          for (const [uid, p] of Object.entries(pos)) {
            const e = byId.get(uid);
            e.x = ox + (p.x - minX);
            e.y = cursor + (p.y - minY);
          }
          cursor += maxY - minY + gap;
        }
      }
    },
    // Finished elements: bound text centred, arrow ends clipped to the boxes, labels placed, frame children first.
    elements() {
      const out = new Map(list.map((e) => [e.id, structuredClone(e)]));
      for (const [cid, tid] of textOf) {
        const c = out.get(cid);
        const t = out.get(tid);
        if (c.type === "arrow") continue;
        t.x = t.textAlign === "left" ? c.x + TEXT_PAD : t.textAlign === "right" ? c.x + c.width - TEXT_PAD - t.width : c.x + c.width / 2 - t.width / 2;
        t.y = t.verticalAlign === "top" ? c.y + TEXT_PAD : t.verticalAlign === "bottom" ? c.y + c.height - TEXT_PAD - t.height : c.y + c.height / 2 - t.height / 2;
      }
      const placeLabel = (el, t) => {
        const f = fit(t.originalText, t.fontSize, t.fontFamily, arrowLabelWrapWidth(el.width, t.fontSize));
        Object.assign(t, { text: f.text, width: f.width, height: f.height });
        Object.assign(t, arrowLabelRect(el, f.width, f.height));
      };
      for (const a of arrows) {
        const el = out.get(a.id);
        const A = out.get(a.from);
        const B = out.get(a.to);
        const ca = { x: A.x + A.width / 2, y: A.y + A.height / 2 };
        const cb = { x: B.x + B.width / 2, y: B.y + B.height / 2 };
        if (a.route) {
          const { fromSide, toSide, via, padding } = a.route;
          const next = via.length ? via[0] : [cb.x, cb.y];
          const prev = via.length ? via[via.length - 1] : [ca.x, ca.y];
          const start = (fromSide ? sidePoint(A, SIDE_DIRS[fromSide], padding)?.point : outlinePoint(A, next, padding)) ?? [ca.x, ca.y];
          const end = (toSide ? sidePoint(B, SIDE_DIRS[toSide], padding)?.point : outlinePoint(B, prev, padding)) ?? [cb.x, cb.y];
          const abs = [start, ...via, end];
          const rel = abs.map((p) => [p[0] - start[0], p[1] - start[1]]);
          const xs = rel.map((p) => p[0]);
          const ys = rel.map((p) => p[1]);
          el.x = start[0];
          el.y = start[1];
          el.points = rel;
          el.width = Math.max(...xs) - Math.min(...xs);
          el.height = Math.max(...ys) - Math.min(...ys);
          const tid = textOf.get(a.id);
          if (tid) placeLabel(el, out.get(tid));
          continue;
        }
        const dist = Math.hypot(cb.x - ca.x, cb.y - ca.y);
        let p0 = ca;
        let p1 = cb;
        if (dist > 0) {
          const ux = (cb.x - ca.x) / dist;
          const uy = (cb.y - ca.y) / dist;
          const exit = (b) => Math.min(Math.abs(ux) > 1e-9 ? b.width / 2 / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-9 ? b.height / 2 / Math.abs(uy) : Infinity);
          const s0 = exit(A) + GAP;
          const s1 = exit(B) + GAP;
          if (s0 + s1 < dist) {
            p0 = { x: ca.x + ux * s0, y: ca.y + uy * s0 };
            p1 = { x: cb.x - ux * s1, y: cb.y - uy * s1 };
          }
        }
        el.x = p0.x;
        el.y = p0.y;
        el.points = [[0, 0], [p1.x - p0.x, p1.y - p0.y]];
        el.width = Math.abs(p1.x - p0.x);
        el.height = Math.abs(p1.y - p0.y);
        const tid = textOf.get(a.id);
        if (tid) placeLabel(el, out.get(tid));
      }
      for (const l of labels) placeLabel(out.get(l.id), out.get(l.tid));
      let order = [...out.values()].filter((e) => e.type !== "frame");
      const frameEls = new Map(frames.map((f) => [f.id, out.get(f.id)]));
      for (const f of frames) {
        const members = new Set();
        for (const c of f.children) { members.add(c); if (textOf.has(c)) members.add(textOf.get(c)); }
        for (const e of order) if (members.has(e.id)) e.frameId = f.id;
        let last = -1;
        order.forEach((e, i) => { if (members.has(e.id)) last = i; });
        order.splice(last + 1, 0, frameEls.get(f.id));
      }
      const placed = new Set(order.map((e) => e.id));
      for (const e of frameEls.values()) if (!placed.has(e.id)) order.push(e);
      return order;
    },
    ids: () => list.map((e) => e.id),
    has: (id) => byId.has(id),
    seal() { sealed = true; },
    get sealed() { return sealed; },
  };
  return Object.freeze(api);
}
