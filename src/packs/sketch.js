// Sketch pack: stroke to shape (and an auto mode), fill region, tidy handwriting, palm guard.
// Same contract as arrows.js. Geometry lives in model/sketch-tools.js; the rows only wire selection, one write and the toast.
// setup(env) installs two capture listeners on the document (pointerdown, pointerup); each returns at once unless Auto shape
// or Palm guard is on. A pointermove listener exists only while Palm guard is on. No timers run unless a stroke just ended.
import { bump, replaceById } from "../model/elements.js";
import { expandInPlace } from "../model/line-tools.js";
import {
  FILL_STYLES, convertStrokes, dropTouch, insertBehind, movePatch, newestStroke, planFill, tidyHandwriting,
} from "../model/sketch-tools.js";

export const id = "sketch";
export const group = "Sketch";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const SETTLE_MS = 300;
const PEN_WINDOW_MS = 2000;
const last = new Map();
const selectOpts = { groups: true, boundText: false };
const isStroke = (el) => el.type === "freedraw" && !el.locked && !el.isDeleted;

// commands() and setup() share one state object per env.
const states = new WeakMap();
const stateFor = (env) => {
  let st = states.get(env);
  if (!st) {
    st = { auto: null, palm: false, lastPen: -Infinity, blocked: new Set(), moveOff: null, armed: null, timer: null };
    states.set(env, st);
  }
  return st;
};

const autoOn = (env, st) => (st.auto === null ? !!env.settings?.().autoShape : st.auto);
const onCanvas = (target) => { try { return !!target?.matches?.(CANVAS); } catch { return false; } };
const toolOf = (app) => { try { return (app.getAppState?.() ?? app.state)?.activeTool?.type; } catch { return undefined; } };
const stamp = (e) => (Number.isFinite(e?.timeStamp) ? e.timeStamp : Date.now());

function stopEvent(e) {
  try { e.preventDefault?.(); } catch { /* not cancelable */ }
  try { e.stopPropagation?.(); } catch { /* already stopped */ }
  try { e.stopImmediatePropagation?.(); } catch { /* already stopped */ }
}

function palmMove(env, st) {
  return (e) => {
    if (e.pointerType === "pen") { st.lastPen = stamp(e); return; }
    if (st.blocked.size && st.blocked.has(e.pointerId)) stopEvent(e);
  };
}

function setPalm(env, st, on) {
  st.palm = on;
  if (on && !st.moveOff) st.moveOff = env.listen(env.doc, "pointermove", palmMove(env, st), { capture: true, passive: true });
  if (!on) {
    st.moveOff?.();
    st.moveOff = null;
    st.blocked.clear();
    st.lastPen = -Infinity;
  }
}

function convertNewest(env, st, armed) {
  const editor = env.editor();
  if (!editor?.app || editor.drawingUid !== armed.drawingUid || toolOf(editor.app) !== "freedraw") return;
  if (editor.app.state?.newElement) return;
  const stroke = newestStroke(env.all(editor.app));
  if (!stroke || stroke.id === armed.before || stroke.locked) return;
  const plan = convertStrokes([stroke], { newId: env.newId, minConfidence: 0.3 });
  if (!plan.map.size) return;
  env.apply(editor, "Auto shape", (cur) => expandInPlace(cur, plan.map));
}

export function setup(env) {
  const st = stateFor(env);
  const clear = (id) => (env.win?.clearTimeout ?? clearTimeout)(id);
  const cancel = () => { if (st.timer !== null) { clear(st.timer); st.timer = null; } };

  const onDown = (e) => {
    if (st.palm) {
      if (e.pointerType === "pen") st.lastPen = stamp(e);
      else if (e.pointerType === "touch" && dropTouch(st.lastPen, stamp(e), PEN_WINDOW_MS) && onCanvas(e.target)) {
        st.blocked.add(e.pointerId);
        stopEvent(e);
        return;
      }
    }
    cancel();
    st.armed = null;
    if (!autoOn(env, st) || !onCanvas(e.target)) return;
    const editor = env.editor();
    if (!editor?.app || toolOf(editor.app) !== "freedraw") return;
    st.armed = { drawingUid: editor.drawingUid, before: newestStroke(env.all(editor.app))?.id ?? null };
  };

  const onUp = (e) => {
    if (st.blocked.size && st.blocked.delete(e.pointerId)) { stopEvent(e); return; }
    const armed = st.armed;
    if (!armed) return;
    st.armed = null;
    if (!autoOn(env, st)) return;
    cancel();
    st.timer = (env.win?.setTimeout ?? setTimeout)(() => {
      st.timer = null;
      try { convertNewest(env, st, armed); } catch (error) { console.warn("[plexus] auto shape failed", error); }
    }, SETTLE_MS);
  };

  const removers = [
    env.listen(env.doc, "pointerdown", onDown, { capture: true }),
    env.listen(env.doc, "pointerup", onUp, { capture: true }),
    env.listen(env.doc, "pointercancel", onUp, { capture: true }),
  ];
  const offClose = env.onEditorClose?.(() => { cancel(); st.armed = null; });
  return () => {
    for (const r of removers) r();
    offClose?.();
    cancel();
    st.armed = null;
    setPalm(env, st, false);
  };
}

const ok = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const HEX = /^#[0-9a-fA-F]{6}$/;

export function commands(env) {
  const st = stateFor(env);
  return [
    {
      id: "stroke-to-shape",
      label: "Stroke to shape",
      keywords: ["recognise", "recognize", "freehand", "freedraw", "rectangle", "circle", "ellipse", "diamond", "triangle", "line", "arrow", "straighten", "clean up"],
      when: { min: 1, types: ["freedraw"] },
      hint: "Turns a hand-drawn stroke into a clean shape",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const strokes = env.selected(editor.app, selectOpts).filter(isStroke);
        if (!strokes.length) return env.toast("Select a freehand stroke first");
        const plan = convertStrokes(strokes, { newId: env.newId });
        if (!plan.map.size) return env.toast(strokes.length === 1 ? "That stroke does not look like a shape" : "None of those strokes look like a shape");
        const done = env.apply(editor, "Stroke to shape", (cur) => expandInPlace(cur, plan.map), { select: plan.ids });
        if (done !== false && plan.skipped) env.toast(`${ok(plan.skipped, "stroke", "strokes")} left as drawn`);
        return undefined;
      },
    },
    {
      id: "auto-shape",
      label: "Auto shape: on/off",
      keywords: ["freehand", "draw", "recognise", "recognize", "automatic", "shape", "toggle"],
      when: "any",
      hint: "Strokes you finish turn into shapes",
      run: () => {
        const on = !autoOn(env, st);
        st.auto = on;
        st.armed = null;
        env.toast(on ? "Auto shape on: finished strokes become shapes" : "Auto shape off");
      },
    },
    {
      id: "fill-region",
      label: "Fill region…",
      keywords: ["bucket", "paint", "colour", "color", "enclosed", "area", "background", "closed"],
      when: "any",
      hint: "Fills a closed outline or the area lines enclose",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const els = env.selected(editor.app, selectOpts);
        const state = editor.app?.state ?? {};
        const early = planFill(els, { newId: env.newId });
        if (early.error) return env.toast(early.error);
        const own = HEX.test(String(state.currentItemBackgroundColor)) ? String(state.currentItemBackgroundColor) : "#a5d8ff";
        const values = await env.form({
          title: "Fill region",
          submitLabel: "Fill",
          fields: [
            { key: "color", label: "Fill colour", type: "color", value: last.get("color") ?? own },
            { key: "fillStyle", label: "Fill style", type: "select", value: last.get("fillStyle") ?? "solid", options: FILL_STYLES },
          ],
        });
        if (!values) return undefined;
        const color = HEX.test(String(values.color)) ? String(values.color) : own;
        const fillStyle = FILL_STYLES.some((f) => f.value === String(values.fillStyle)) ? String(values.fillStyle) : "solid";
        last.set("color", color);
        last.set("fillStyle", fillStyle);
        const plan = planFill(els, { color, fillStyle, newId: env.newId });
        if (plan.error) return env.toast(plan.error);
        if (plan.direct) {
          const ids = [...plan.direct.keys()];
          env.apply(editor, "Fill region", (cur) => replaceById(cur, plan.direct), { select: ids });
          return undefined;
        }
        const ids = new Set(plan.changed.keys());
        env.apply(editor, "Fill region", (cur) => insertBehind(cur, ids, plan.added, new Map(cur.filter((el) => ids.has(el.id)).map((el) => [el.id, plan.changed.get(el.id)]))), { select: plan.ids });
        return undefined;
      },
    },
    {
      id: "tidy-handwriting",
      label: "Tidy handwriting",
      keywords: ["scribble", "baseline", "align", "spacing", "pen", "writing", "notes", "straighten"],
      when: { min: 2, types: ["freedraw"] },
      hint: "Levels lines of writing and evens the gaps",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const strokes = env.selected(editor.app, selectOpts).filter(isStroke);
        if (strokes.length < 2) return env.toast("Select the pen strokes of your writing");
        const { moves, lines, moved } = tidyHandwriting(strokes);
        if (!moved) return env.toast("The writing is already tidy");
        env.apply(editor, "Tidy handwriting", (cur) =>
          replaceById(cur, new Map(cur.filter((el) => moves.has(el.id) && isStroke(el)).map((el) => [el.id, bump(el, movePatch(el, moves.get(el.id)))]))),
        { select: strokes.map((el) => el.id) });
        if (lines > 1) env.toast(`Tidied ${ok(lines, "line", "lines")} of writing`);
        return undefined;
      },
    },
    {
      id: "palm-guard",
      label: "Palm guard: on/off",
      keywords: ["palm", "rejection", "pen", "stylus", "touch", "tablet", "toggle", "ipad"],
      when: "any",
      hint: "Ignores touch while the pen is in use",
      run: () => {
        const on = !st.palm;
        setPalm(env, st, on);
        env.toast(on ? "Palm guard on: touch is ignored while the pen is in use" : "Palm guard off");
      },
    },
  ];
}
