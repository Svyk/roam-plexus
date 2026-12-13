// Sketch pack: stroke to shape (and an auto mode), fill region, tidy handwriting, palm guard, quick text edit.
// Same contract as arrows.js. Geometry lives in model/sketch-tools.js; the rows only wire selection, one write and the toast.
// A recognised arrow or line whose ends touch shapes binds to them (FORK-21) in the same write.
// setup(env) installs two capture listeners on the document (pointerdown, pointerup); each returns at once unless Auto shape
// or Palm guard is on, or the pointer is a pen or finger (double-tap on a text opens the quick edit, SCR-70). A pointermove
// listener exists only while Palm guard is on, or while an Auto shape stroke is being drawn (it feeds the live preview
// badge and is removed when the pen lifts). No timers run unless a stroke or a tap just ended.
import { bump, replaceById } from "../model/elements.js";
import { elementsAtPoint } from "../model/hit-tools.js";
import { expandInPlace } from "../model/line-tools.js";
import { viewportToScene } from "../model/scene.js";
import {
  FILL_STYLES, bindConverted, convertStrokes, dropTouch, insertBehind, movePatch, newestStroke, planFill, previewKind,
  quickTextPatch, tidyHandwriting,
} from "../model/sketch-tools.js";

export const id = "sketch";
export const group = "Sketch";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const SETTLE_MS = 300;
const PEN_WINDOW_MS = 2000;
const BIND_PX = 16;
const PREVIEW_MS = 90;
const TAP_MS = 350;
const TAP_PX = 16;
const TAP_SETTLE_MS = 80;
const PICK_TOLERANCE_PX = 8;
const last = new Map();
const selectOpts = { groups: true, boundText: false };
const isStroke = (el) => el.type === "freedraw" && !el.locked && !el.isDeleted;

// commands() and setup() share one state object per env.
const states = new WeakMap();
const stateFor = (env) => {
  let st = states.get(env);
  if (!st) {
    st = {
      auto: null, palm: false, lastPen: -Infinity, blocked: new Set(), moveOff: null, armed: null, timer: null,
      previewOff: null, badge: null, previewAt: 0, lastTap: null, tapTimer: null,
    };
    states.set(env, st);
  }
  return st;
};

const autoOn = (env, st) => (st.auto === null ? !!env.settings?.().autoShape : st.auto);
const onCanvas = (target) => { try { return !!target?.matches?.(CANVAS); } catch { return false; } };
const toolOf = (app) => { try { return (app.getAppState?.() ?? app.state)?.activeTool?.type; } catch { return undefined; } };
const stamp = (e) => (Number.isFinite(e?.timeStamp) ? e.timeStamp : Date.now());
const zoomOf = (state) => (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;

// The arrow and line ends of a conversion plan bound to the shapes they touch, as one scene array.
export function convertedScene(cur, plan, zoom = 1) {
  const bound = bindConverted(cur, plan.map, { tolerance: BIND_PX / (zoom || 1) });
  return replaceById(expandInPlace(cur, bound.map), bound.targets);
}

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
  const zoom = zoomOf(editor.app.state);
  env.apply(editor, "Auto shape", (cur) => convertedScene(cur, plan, zoom));
}

// ---- live recognition preview (FORK-21) ----

function hideBadge(st) {
  try { st.badge?.remove?.(); } catch { /* already gone */ }
  st.badge = null;
}

function stopPreview(st) {
  st.previewOff?.();
  st.previewOff = null;
  hideBadge(st);
}

function showBadge(env, st, text, x, y) {
  const doc = env.doc;
  if (!doc?.createElement || !doc.body) return;
  if (!st.badge) {
    const node = doc.createElement("div");
    node.className = "plexus-portal plexus-sketch-preview";
    node.setAttribute?.("aria-hidden", "true");
    doc.body.appendChild(node);
    st.badge = node;
  }
  st.badge.textContent = text;
  st.badge.style.left = `${Math.round(x + 14)}px`;
  st.badge.style.top = `${Math.round(y + 14)}px`;
}

function startPreview(env, st) {
  stopPreview(st);
  st.previewAt = 0;
  st.previewOff = env.listen(env.doc, "pointermove", (e) => {
    const now = stamp(e);
    if (now - st.previewAt < PREVIEW_MS) return;
    st.previewAt = now;
    const editor = env.editor();
    const draft = editor?.app?.state?.newElement ?? editor?.app?.state?.draggingElement;
    if (!draft || draft.type !== "freedraw" || !Array.isArray(draft.points) || draft.points.length < 3) { hideBadge(st); return; }
    const pts = draft.points.map(([px, py]) => [(draft.x || 0) + px, (draft.y || 0) + py]);
    const hit = previewKind(pts);
    if (!hit) { hideBadge(st); return; }
    showBadge(env, st, `\u2192 ${hit.label}`, e.clientX, e.clientY);
  }, { capture: true, passive: true });
}

// ---- quick text edit (SCR-70) ----

async function quickEdit(env, editor, text) {
  if (!text || text.locked) { env.toast("That text is locked"); return false; }
  const all = env.all(editor.app);
  const container = text.containerId ? all.find((el) => el.id === text.containerId && !el.isDeleted) ?? null : null;
  const values = await env.form({
    title: "Quick edit text",
    submitLabel: "Save",
    fields: [{ key: "text", label: "Text", type: "textarea", value: String(text.originalText ?? text.text ?? "") }],
  });
  if (!values) return false;
  const value = String(values.text ?? "");
  if (!value.trim()) { env.toast("Type some text, or delete the element instead"); return false; }
  const preview = quickTextPatch(text, value, env.measure, { container });
  if (!preview) return false;
  return env.apply(editor, "Quick edit text", (cur) => {
    const now = cur.find((el) => el.id === text.id);
    const box = now?.containerId ? cur.find((el) => el.id === now.containerId && !el.isDeleted) ?? null : null;
    const next = now ? quickTextPatch(now, value, env.measure, { container: box }) : null;
    return next ? replaceById(cur, new Map([[next.id, next]])) : cur;
  }, { select: [text.containerId ?? text.id] });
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
    stopPreview(st);
    if (!autoOn(env, st) || !onCanvas(e.target)) return;
    const editor = env.editor();
    if (!editor?.app || toolOf(editor.app) !== "freedraw") return;
    st.armed = { drawingUid: editor.drawingUid, before: newestStroke(env.all(editor.app))?.id ?? null };
    startPreview(env, st);
  };

  const clearTap = () => { if (st.tapTimer !== null) { clear(st.tapTimer); st.tapTimer = null; } };
  // A pen or finger double-tap on a text opens the quick edit, unless the editor already opened its own text editing.
  const onTap = (e) => {
    if (e.pointerType !== "pen" && e.pointerType !== "touch") return;
    if (!onCanvas(e.target)) { st.lastTap = null; return; }
    const t = stamp(e);
    const prev = st.lastTap;
    st.lastTap = { t, x: e.clientX, y: e.clientY };
    if (!prev || t - prev.t > TAP_MS || Math.hypot(e.clientX - prev.x, e.clientY - prev.y) > TAP_PX) return;
    st.lastTap = null;
    const editor = env.editor();
    if (!editor?.app || toolOf(editor.app) !== "selection") return;
    const { clientX, clientY } = e;
    clearTap();
    st.tapTimer = (env.win?.setTimeout ?? setTimeout)(() => {
      st.tapTimer = null;
      const cur = env.editor();
      if (!cur || cur.app !== editor.app) return;
      const state = cur.app.state ?? {};
      if (state.editingTextElement) return;
      const rect = cur.el?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      const p = viewportToScene({ x: clientX, y: clientY, appState: { ...state, offsetLeft: rect.left, offsetTop: rect.top } });
      const hits = elementsAtPoint(env.live(cur.app), [p.x, p.y], PICK_TOLERANCE_PX / zoomOf(state));
      const text = hits.find((el) => el.type === "text");
      if (text) quickEdit(env, cur, text).catch((error) => console.warn("[plexus] quick edit failed", error));
    }, TAP_SETTLE_MS);
  };

  const onUp = (e) => {
    if (st.blocked.size && st.blocked.delete(e.pointerId)) { stopEvent(e); return; }
    if (e.type === "pointerup") onTap(e);
    const armed = st.armed;
    if (!armed) return;
    st.armed = null;
    stopPreview(st);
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
  const offClose = env.onEditorClose?.(() => { cancel(); clearTap(); st.armed = null; st.lastTap = null; stopPreview(st); });
  return () => {
    for (const r of removers) r();
    offClose?.();
    cancel();
    clearTap();
    st.armed = null;
    st.lastTap = null;
    stopPreview(st);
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
        const zoom = zoomOf(editor.app?.state);
        const done = env.apply(editor, "Stroke to shape", (cur) => convertedScene(cur, plan, zoom), { select: plan.ids });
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
      id: "quick-edit-text",
      label: "Quick edit text…",
      keywords: ["scribble", "handwriting", "pen", "edit", "text", "popup", "double tap", "correct"],
      when: { min: 1, max: 1, types: ["text"] },
      hint: "Edits the selected text in a small box",
      run: async () => {
        const editor = env.need();
        if (!editor) return undefined;
        const texts = env.selected(editor.app, { groups: false, boundText: true }).filter((el) => el.type === "text");
        if (texts.length !== 1) return env.toast("Select one text first");
        await quickEdit(env, editor, texts[0]);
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
