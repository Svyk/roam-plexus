// Shapes pack: combine closed shapes (union, intersect, subtract, exclude) and speech bubbles.
// The maths lives in model/polygon-tools.js (clipper, true curve outlines: SCR-63) and model/callout-tools.js (bubble
// outlines and elements). "Speech bubble…" (SCR-131) is a comic callout dialog with a live preview: eight styles, a tail
// by side or by angle and length, and the text. Every command is one env.apply, so one undo step.
import { bump, boundTextOf, expandSelection, newElement, removeElement, replaceById } from "../model/elements.js";
import {
  LINE_HEIGHT, bodyRing, bodySize, bubbleElements, currentParams, pickStyle, rayExit, reaimBubble, tailFromSide, tipTowards, wrapText,
} from "../model/callout-tools.js";
import { mergePlexusData } from "../model/embeds.js";
import { combineRings, elementToRing, ringSelfIntersects, regionToOutlines, ringBounds, ringToLine } from "../model/polygon-tools.js";
import { shapeSvg } from "../model/shape-svg.js";
import { openLivePreviewDialog } from "../view/mermaid-editor.js";

export const id = "shapes";
export const group = "Shapes";

const memory = new Map();
const OPS = [
  { value: "union", label: "Union: merge into one outline" },
  { value: "intersect", label: "Intersect: keep the overlap" },
  { value: "subtract", label: "Subtract: cut the top shape out of the others" },
  { value: "exclude", label: "Exclude overlap: keep everything else" },
];
const OP_LABEL = { union: "Combine shapes (union)", intersect: "Combine shapes (intersect)", subtract: "Combine shapes (subtract)", exclude: "Combine shapes (exclude overlap)" };
const SIDE_OPTIONS = [
  { value: "bottom-left", label: "Bottom left" }, { value: "bottom", label: "Bottom" }, { value: "bottom-right", label: "Bottom right" },
  { value: "left", label: "Left" }, { value: "right", label: "Right" },
  { value: "top-left", label: "Top left" }, { value: "top", label: "Top" }, { value: "top-right", label: "Top right" },
  { value: "angle", label: "At an angle" }, { value: "none", label: "No tail" },
];
const KIND_OPTIONS = [
  { value: "rounded", label: "Rounded box" }, { value: "oval", label: "Oval" }, { value: "cloud", label: "Cloud" },
  { value: "shout", label: "Shout" }, { value: "thought", label: "Thought" }, { value: "starburst", label: "Starburst" },
  { value: "whisper", label: "Whisper (dashed)" }, { value: "caption", label: "Caption box" },
];
// Styles drawn on top of a base outline: starburst redraws a shout's outline with sharper spikes, whisper is a dashed
// oval, caption is a plain box with bound text and no tail.
const BASE_KIND = { rounded: "rounded", oval: "oval", cloud: "cloud", shout: "shout", thought: "thought", starburst: "shout", whisper: "oval", caption: "rounded" };
const NO_TAIL = new Set(["starburst", "caption"]);
const CAPTION_FILL = "#fff9db";

// A starburst outline: sharp spikes around the body box, repeatable from its seed.
export function starburstRing(x, y, w, h, seed = 1) {
  const rx = w / 2;
  const ry = h / 2;
  const cx = x + rx;
  const cy = y + ry;
  let a = (seed >>> 0) || 1;
  const rand = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; };
  const spikes = Math.max(12, Math.min(28, Math.round((w + h) / 18)));
  const out = [];
  for (let i = 0; i < spikes * 2; i += 1) {
    const t = (Math.PI * i) / spikes - Math.PI / 2;
    const k = i % 2 === 0 ? 1.12 + rand() * 0.14 : 0.7 + rand() * 0.06;
    out.push([cx + rx * k * Math.cos(t), cy + ry * k * Math.sin(t)]);
  }
  return out;
}

// Where a tail at `deg` degrees (0 to the right, clockwise) of `length` ends, measured out from the body outline.
export function tailFromAngle(params, deg, length) {
  if (!(length > 0) || !Number.isFinite(deg)) return null;
  const rad = (deg * Math.PI) / 180;
  const dir = [Math.cos(rad), Math.sin(rad)];
  const c = [params.x + params.w / 2, params.y + params.h / 2];
  const root = rayExit(bodyRing(params.kind, params.x, params.y, params.w, params.h, params.seed), c, dir);
  return root ? [root[0] + dir[0] * length, root[1] + dir[1] * length] : null;
}
const isBubbleLine = (el) => el?.type === "line" && !!el.customData?.plexus?.bubble;
const isBubbleDot = (el) => !!el?.customData?.plexus?.bubbleDot;
const clampNum = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);

export function commands(env) {
  const picked = (editor, opts = { groups: true, boundText: false }) => {
    const scene = env.all(editor.app);
    const ids = expandSelection(scene, env.selectedIds(editor.app), opts);
    return { scene, els: scene.filter((el) => ids.has(el.id) && !el.isDeleted && !el.locked) };
  };

  const combine = (editor, op, keep) => {
    const { scene, els } = picked(editor);
    const shapes = els.map((el) => ({ el, ring: elementToRing(el) })).filter((s) => s.ring);
    if (shapes.length < 2) return env.toast("Select two or more closed shapes");
    if (shapes.some((s) => (s.el.type === "line" || s.el.type === "freedraw") && ringSelfIntersects(s.ring))) {
      return env.toast("An outline crosses itself. Redraw it first");
    }
    const region = combineRings(shapes.map((s) => s.ring), op, { minArea: 1 });
    const outlines = regionToOutlines(region).filter((ring) => ring.length >= 3 && ring.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
    if (!outlines.length) return env.toast("Nothing is left after combining");
    const bottom = shapes[0].el;
    const gid = outlines.length > 1 ? String(env.newId()) : null;
    const made = outlines.map((ring) => newElement("line", {
      ...ringToLine(ring), strokeColor: bottom.strokeColor, backgroundColor: bottom.backgroundColor, fillStyle: bottom.fillStyle,
      strokeWidth: bottom.strokeWidth, strokeStyle: bottom.strokeStyle, roughness: bottom.roughness, opacity: bottom.opacity,
      roundness: null, frameId: bottom.frameId ?? null, groupIds: gid ? [gid] : [],
    }, { newId: env.newId }));
    const biggest = outlines.reduce((best, ring) => {
      const b = ringBounds(ring);
      const area = (b.maxX - b.minX) * (b.maxY - b.minY);
      return area > best.area ? { area, b } : best;
    }, { area: -1, b: null }).b;
    const keptText = keep ? null : boundTextOf(scene, bottom);
    const gone = new Set(keep ? [] : shapes.map((s) => s.el.id));
    env.apply(editor, OP_LABEL[op] ?? "Combine shapes", (current) => {
      const changed = new Map();
      if (!keep) {
        for (const el of current) {
          if (el.isDeleted) continue;
          if (gone.has(el.id)) changed.set(el.id, removeElement(el));
          else if (el.type === "text" && gone.has(el.containerId) && el.id !== keptText?.id) changed.set(el.id, removeElement(el));
        }
        for (const el of current) {
          if (el.type !== "arrow" || el.isDeleted) continue;
          const startHit = el.startBinding && gone.has(el.startBinding.elementId);
          const endHit = el.endBinding && gone.has(el.endBinding.elementId);
          if (startHit || endHit) changed.set(el.id, bump(el, { ...(startHit ? { startBinding: null } : {}), ...(endHit ? { endBinding: null } : {}) }));
        }
        const text = keptText && current.find((el) => el.id === keptText.id);
        if (text && biggest) {
          changed.set(text.id, bump(text, {
            containerId: null, textAlign: "center", verticalAlign: "middle",
            x: (biggest.minX + biggest.maxX) / 2 - text.width / 2, y: (biggest.minY + biggest.maxY) / 2 - text.height / 2,
          }));
        }
      }
      return replaceById(current, changed, made);
    }, { select: [...made.map((el) => el.id), ...(keptText ? [keptText.id] : [])] });
  };

  const comboRow = (rowId, label, op, keywords, hint) => ({
    id: rowId, label, keywords, when: { min: 2 }, hint,
    run: () => {
      const editor = env.need();
      if (!editor) return;
      combine(editor, op, false);
    },
  });

  // Everything a bubble needs from the selection: the text to wrap (shape with bound text or free text), the target
  // the tail points at, and the remembered values.
  const bubbleContext = (editor) => {
    const { scene, els } = picked(editor, { groups: false, boundText: false });
    const withText = els.find((el) => ["rectangle", "ellipse", "diamond"].includes(el.type) && boundTextOf(scene, el));
    const freeText = withText ? null : els.find((el) => el.type === "text" && !el.containerId);
    const subject = withText ?? freeText ?? null;
    const subjectText = withText ? boundTextOf(scene, withText) : freeText;
    const target = els.find((el) => el !== subject && el.id !== subjectText?.id && el.type !== "text" && !isBubbleDot(el)) ?? null;
    const prev = memory.get("bubble") ?? { kind: "rounded", side: "bottom-left", length: 40, text: "Hello!", fontSize: 20, angle: 120 };
    return { editor, withText, freeText, subject, subjectText, target, prev, seed: Math.floor(Math.random() * 1e6) + 1 };
  };

  // Cleaned values, or { error }.
  const bubbleValues = (values, ctx) => {
    const kind = KIND_OPTIONS.some((o) => o.value === values.kind) ? values.kind : "rounded";
    const side = SIDE_OPTIONS.some((o) => o.value === values.side) ? values.side : "bottom-left";
    const length = clampNum(Number(values.length), 0, 600);
    const fontSize = clampNum(Number(values.fontSize), 8, 160);
    const angle = Number.isFinite(Number(values.angle)) ? ((Number(values.angle) % 360) + 360) % 360 : 120;
    if (length === null || fontSize === null) return { error: "Check the numbers" };
    const text = String(values.text ?? "");
    if (!text.trim()) return { error: "Type some text for the bubble" };
    return { kind, side, length, fontSize, angle, text, prevFontSize: ctx.subjectText ? ctx.prev.fontSize : fontSize };
  };

  // The new elements for cleaned values: { added, remove: Set of ids the bubble replaces }.
  const bubbleParts = (v, ctx, { newId = env.newId, center = null } = {}) => {
    const { withText, freeText, subject, subjectText, target } = ctx;
    const base = BASE_KIND[v.kind] ?? "rounded";
    const lines = wrapText(v.text, 24);
    const textWidth = Math.max(1, ...lines.map((line) => env.measure(line, v.fontSize)));
    const textHeight = lines.length * v.fontSize * LINE_HEIGHT;
    const fit = bodySize(v.kind === "caption" ? "rounded" : base, textWidth, textHeight, v.fontSize);
    let w = fit.w;
    let h = v.kind === "caption" ? Math.max(v.fontSize * 2, textHeight + v.fontSize) : fit.h;
    let cx;
    let cy;
    const tailLen = NO_TAIL.has(v.kind) ? 0 : v.length;
    if (withText) {
      w = Math.max(w, withText.width);
      h = Math.max(h, withText.height);
      cx = withText.x + withText.width / 2;
      cy = withText.y + withText.height / 2;
    } else if (freeText) {
      cx = freeText.x + freeText.width / 2;
      cy = freeText.y + freeText.height / 2;
    } else if (target) {
      cx = target.x + target.width / 2;
      cy = target.y - h / 2 - Math.max(tailLen, 30) - 20;
    } else {
      const at = center ?? env.center(ctx.editor.app);
      cx = at.x;
      cy = at.y;
    }
    const frameId = subject?.frameId ?? null;
    const style = pickStyle(withText ?? null);
    const remove = new Set([withText?.id, subjectText?.id].filter(Boolean));
    if (v.kind === "caption") {
      const box = newElement("rectangle", {
        ...style, backgroundColor: withText ? style.backgroundColor : CAPTION_FILL, x: cx - w / 2, y: cy - h / 2, width: w, height: h,
        roundness: null, frameId, customData: mergePlexusData(null, { caption: { v: 1 } }),
      }, { newId });
      const t = newElement("text", {
        x: cx - textWidth / 2, y: cy - textHeight / 2, width: textWidth, height: textHeight, text: lines.join("\n"), originalText: v.text,
        fontSize: v.fontSize, ...(subjectText?.fontFamily !== undefined ? { fontFamily: subjectText.fontFamily } : {}),
        textAlign: "center", verticalAlign: "middle", containerId: box.id, frameId,
        ...(subjectText?.strokeColor ? { strokeColor: subjectText.strokeColor } : {}),
      }, { newId });
      box.boundElements = [{ id: t.id, type: "text" }];
      return { added: [box, t], remove };
    }
    const params = { kind: base, x: cx - w / 2, y: cy - h / 2, w, h, seed: ctx.seed, side: v.side === "angle" ? "angle" : v.side, length: tailLen, tip: null };
    if (target && !NO_TAIL.has(v.kind)) params.tip = tipTowards(params, target);
    else if (tailLen <= 0 || v.side === "none") params.tip = null;
    else if (v.side === "angle") params.tip = tailFromAngle(params, v.angle, tailLen);
    else params.tip = tailFromSide(params, v.side, tailLen);
    const made = bubbleElements({
      params, lines, textWidth, textHeight, fontSize: v.fontSize, fontFamily: subjectText?.fontFamily, textColor: subjectText?.strokeColor,
      style, frameId, newId,
    });
    let line = made.line;
    if (v.kind === "starburst") {
      const shape = ringToLine(starburstRing(params.x, params.y, w, h, ctx.seed));
      line = { ...line, ...shape, customData: mergePlexusData(line.customData, { bubble: { ...line.customData.plexus.bubble, variant: "starburst", anchor: [shape.x, shape.y] } }) };
    } else if (v.kind === "whisper") {
      line = { ...line, strokeStyle: "dashed", customData: mergePlexusData(line.customData, { bubble: { ...line.customData.plexus.bubble, variant: "whisper" } }) };
    }
    if (v.side === "angle" && params.tip) line = { ...line, customData: mergePlexusData(line.customData, { bubble: { ...line.customData.plexus.bubble, angle: v.angle } }) };
    return { added: [line, ...made.dots, made.text], remove };
  };

  const bubbleFields = (ctx) => [
    { key: "kind", label: "Style", type: "select", value: ctx.prev.kind, options: KIND_OPTIONS },
    { key: "text", label: "Text", type: "textarea", value: ctx.subjectText ? ctx.subjectText.text : ctx.prev.text },
    { key: "fontSize", label: "Text size", type: "number", value: ctx.subjectText ? ctx.subjectText.fontSize : ctx.prev.fontSize, min: 8, max: 160 },
    { key: "side", label: ctx.target ? "Tail (ignored: it points at the other selection)" : "Tail", type: "select", value: ctx.prev.side, options: SIDE_OPTIONS },
    { key: "angle", label: "Tail angle (degrees, 0 is right)", type: "range", value: ctx.prev.angle ?? 120, min: 0, max: 359, step: 1 },
    { key: "length", label: "Tail length", type: "number", value: ctx.prev.length, min: 0, max: 600 },
  ];

  const commitBubble = (ctx, v, parts) => {
    memory.set("bubble", { kind: v.kind, side: v.side, length: v.length, text: v.text, fontSize: v.prevFontSize, angle: v.angle });
    const { added, remove: gone } = parts;
    env.apply(ctx.editor, "Speech bubble", (current) => {
      const changed = new Map();
      for (const el of current) {
        if (el.isDeleted) continue;
        if (gone.has(el.id)) changed.set(el.id, removeElement(el));
        else if (el.type === "arrow" && (gone.has(el.startBinding?.elementId) || gone.has(el.endBinding?.elementId))) {
          changed.set(el.id, bump(el, {
            ...(gone.has(el.startBinding?.elementId) ? { startBinding: null } : {}), ...(gone.has(el.endBinding?.elementId) ? { endBinding: null } : {}),
          }));
        }
      }
      return replaceById(current, changed, added);
    }, { select: added.filter((el) => !el.containerId).map((el) => el.id) });
  };

  const bubble = async () => {
    const editor = env.need();
    if (!editor) return;
    const ctx = bubbleContext(editor);
    const live = !env.scripted?.() && typeof env.doc?.createElement === "function" && !!env.doc?.body;
    if (!live) {
      const values = await env.form({ title: "Speech bubble", submitLabel: "Draw", fields: bubbleFields(ctx) });
      if (!values) return;
      const v = bubbleValues(values, ctx);
      if (v.error) return env.toast(v.error);
      commitBubble(ctx, v, bubbleParts(v, ctx));
      return;
    }
    const centre = env.center(editor.app);
    let n = 0;
    const previewId = () => `bubble-preview-${(n += 1)}`;
    await new Promise((resolve) => {
      const handle = openLivePreviewDialog({
        doc: env.doc, title: "Speech bubble", className: "plexus-bubble-editor", fields: bubbleFields(ctx),
        buttons: [{ id: "draw", label: "Draw", primary: true }],
        render: (values) => {
          const v = bubbleValues(values, ctx);
          if (v.error) return { error: true, message: v.error };
          n = 0;
          const parts = bubbleParts(v, ctx, { newId: previewId, center: centre });
          const out = shapeSvg(parts.added, { width: 360, height: 260, pad: 10 });
          return { svg: out.empty ? "" : out.svg, message: KIND_OPTIONS.find((o) => o.value === v.kind)?.label ?? "" };
        },
        onSubmit: (values) => {
          const v = bubbleValues(values, ctx);
          if (v.error) throw new Error(v.error);
          commitBubble(ctx, v, bubbleParts(v, ctx));
        },
        onClose: () => resolve(),
      });
      if (!handle) resolve();
    });
  };

  const aim = () => {
    const editor = env.need();
    if (!editor) return;
    const { scene, els } = picked(editor, { groups: false, boundText: false });
    const line = els.find(isBubbleLine);
    if (!line) return env.toast("Select a speech bubble and the element it should point at");
    const dotsOf = (el) => scene.filter((d) => !d.isDeleted && d.customData?.plexus?.bubbleDot === el.id);
    const target = els.find((el) => el !== line && el.type !== "text" && !isBubbleDot(el) && !(el.groupIds?.length && el.groupIds.some((g) => line.groupIds?.includes(g))));
    if (!target) return env.toast("Select the element the tail should point at");
    const params = currentParams(line);
    const tip = params ? tipTowards(params, target) : null;
    const next = tip ? reaimBubble(line, dotsOf(line), tip, { newId: env.newId }) : null;
    if (!next) return env.toast("The tail needs room to reach that element");
    env.apply(editor, "Aim bubble tail", (current) => {
      const changed = new Map([[line.id, next.line]]);
      for (const d of next.removed) changed.set(d.id, d);
      return replaceById(current, changed, next.added);
    }, { select: [line.id, target.id] });
  };

  return [
    {
      id: "combine", label: "Combine…", when: { min: 2 }, hint: "Joins, cuts or overlaps closed shapes as one outline",
      keywords: ["boolean", "union", "intersect", "subtract", "merge", "shapes", "cut", "xor"],
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const { els } = picked(editor);
        if (els.filter((el) => elementToRing(el)).length < 2) return env.toast("Select two or more closed shapes");
        const prev = memory.get("combine") ?? { op: "union", keep: false };
        const values = await env.form({
          title: "Combine shapes",
          submitLabel: "Combine",
          fields: [
            { key: "op", label: "Operation", type: "select", value: prev.op, options: OPS },
            { key: "keep", label: "Keep the original shapes", type: "checkbox", value: prev.keep },
          ],
        });
        if (!values) return;
        const op = OPS.some((o) => o.value === values.op) ? values.op : "union";
        const keep = !!values.keep;
        memory.set("combine", { op, keep });
        combine(editor, op, keep);
      },
    },
    comboRow("union", "Combine: union", "union", ["merge", "join", "boolean"], "Merges the shapes into one outline"),
    comboRow("intersect", "Combine: intersect", "intersect", ["overlap", "boolean"], "Keeps only where the shapes overlap"),
    comboRow("subtract", "Combine: subtract", "subtract", ["cut", "difference", "boolean"], "Cuts the top shape out of the others"),
    comboRow("exclude", "Combine: exclude overlap", "exclude", ["xor", "boolean"], "Keeps everything except where shapes overlap"),
    {
      id: "bubble", label: "Speech bubble…", when: "any", hint: "Draws a speech or thought bubble around text",
      keywords: ["callout", "comic", "thought", "cloud", "shout", "balloon", "tail"],
      run: bubble,
    },
    { id: "aim-tail", label: "Aim bubble tail", when: { min: 2 }, hint: "Points a bubble's tail at the other selected element", keywords: ["callout", "point", "tail"], run: aim },
  ];
}
