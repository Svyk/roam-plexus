// Shapes pack: combine closed shapes (union, intersect, subtract, exclude) and speech bubbles.
// The maths lives in model/polygon-tools.js (clipper) and model/callout-tools.js (bubble outlines and elements).
// Every command is one env.apply, so one undo step.
import { bump, boundTextOf, expandSelection, newElement, removeElement, replaceById } from "../model/elements.js";
import {
  BUBBLE_KINDS, LINE_HEIGHT, bodySize, bubbleElements, currentParams, pickStyle, reaimBubble, tailFromSide, tipTowards, wrapText,
} from "../model/callout-tools.js";
import { combineRings, elementToRing, ringSelfIntersects, regionToOutlines, ringBounds, ringToLine } from "../model/polygon-tools.js";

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
  { value: "none", label: "No tail" },
];
const KIND_OPTIONS = [
  { value: "rounded", label: "Rounded box" }, { value: "oval", label: "Oval" }, { value: "cloud", label: "Cloud" },
  { value: "shout", label: "Shout" }, { value: "thought", label: "Thought" },
];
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

  const bubble = async () => {
    const editor = env.need();
    if (!editor) return;
    const { scene, els } = picked(editor, { groups: false, boundText: false });
    const withText = els.find((el) => ["rectangle", "ellipse", "diamond"].includes(el.type) && boundTextOf(scene, el));
    const freeText = withText ? null : els.find((el) => el.type === "text" && !el.containerId);
    const subject = withText ?? freeText ?? null;
    const subjectText = withText ? boundTextOf(scene, withText) : freeText;
    const target = els.find((el) => el !== subject && el.id !== subjectText?.id && el.type !== "text" && !isBubbleDot(el)) ?? null;
    const prev = memory.get("bubble") ?? { kind: "rounded", side: "bottom-left", length: 40, text: "Hello!", fontSize: 20 };
    const values = await env.form({
      title: "Speech bubble",
      submitLabel: "Draw",
      fields: [
        { key: "kind", label: "Kind", type: "select", value: prev.kind, options: KIND_OPTIONS },
        { key: "side", label: target ? "Tail (ignored: it points at the other selection)" : "Tail side", type: "select", value: prev.side, options: SIDE_OPTIONS },
        { key: "length", label: "Tail length", type: "number", value: prev.length },
        { key: "text", label: "Text", type: "textarea", value: subjectText ? subjectText.text : prev.text },
        { key: "fontSize", label: "Text size", type: "number", value: subjectText ? subjectText.fontSize : prev.fontSize },
      ],
    });
    if (!values) return;
    const kind = BUBBLE_KINDS.includes(values.kind) ? values.kind : "rounded";
    const side = SIDE_OPTIONS.some((o) => o.value === values.side) ? values.side : "bottom-left";
    const length = clampNum(Number(values.length), 0, 600);
    const fontSize = clampNum(Number(values.fontSize), 8, 160);
    if (length === null || fontSize === null) return env.toast("Check the numbers");
    const text = String(values.text ?? "");
    if (!text.trim()) return env.toast("Type some text for the bubble");
    memory.set("bubble", { kind, side, length, text, fontSize: subjectText ? prev.fontSize : fontSize });

    const lines = wrapText(text, 24);
    const textWidth = Math.max(1, ...lines.map((line) => env.measure(line, fontSize)));
    const textHeight = lines.length * fontSize * LINE_HEIGHT;
    const fit = bodySize(kind, textWidth, textHeight, fontSize);
    let w = fit.w;
    let h = fit.h;
    let cx;
    let cy;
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
      cy = target.y - h / 2 - Math.max(length, 30) - 20;
    } else {
      const at = env.center(editor.app);
      cx = at.x;
      cy = at.y;
    }
    const params = { kind, x: cx - w / 2, y: cy - h / 2, w, h, seed: Math.floor(Math.random() * 1e6) + 1, side, length, tip: null };
    params.tip = target ? tipTowards(params, target) : side === "none" || length <= 0 ? null : tailFromSide(params, side, length);
    const made = bubbleElements({
      params, lines, textWidth, textHeight, fontSize, fontFamily: subjectText?.fontFamily, textColor: subjectText?.strokeColor,
      style: pickStyle(withText ?? null), frameId: subject?.frameId ?? null, newId: env.newId,
    });
    const gone = new Set([withText?.id, subjectText?.id].filter(Boolean));
    const added = [made.line, ...made.dots, made.text];
    env.apply(editor, "Speech bubble", (current) => {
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
    }, { select: added.map((el) => el.id) });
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
