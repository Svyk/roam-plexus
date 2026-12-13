// Behaviours pack: small canvas habits. Unlocked shapes win a click or a drag that a locked one covers, multi-line paste
// makes one text (the choice can be remembered), Alt+Arrow walks between shapes, a dropped web address becomes a link card, plus relation ends, newest/age
// selection, a link-text toggle and a blob.
// setup(env) installs capture listeners on the document (pointerdown, pointerup, keydown, paste, drop). Each one tests the
// event first and calls env.editor() last, so nothing costs anything while a drawing is closed. A pointermove listener
// exists only while an unlocked shape is dragged from under a locked one. Alt+Click cycling,
// Escape and Enter belong to the gestures pack and card Alt+Arrow to cardkeys: this pack stays out of their way.
import {
  RELATION_KINDS, RELATION_LABELS, blobElement, idsByAge, isExcalidrawPayload, isMultiline, linkedTextElement, multilineText,
  newestIds, nextShapeInDirection, planRelationEnds, scrollToReveal, toggleReadable, unlockedUnderPoint, urlFromTransfer,
} from "../model/behaviour-tools.js";
import { bump, expandSelection, moveUnit, replaceById } from "../model/elements.js";
import { reaimArrow } from "../model/connector-tools.js";
import { urlCardElements } from "../model/paste-tools.js";
import { elementBounds, viewportToScene } from "../model/scene.js";
import { applyPlan, joinTexts, splitTextLines } from "../model/text-tools.js";
import { transferFiles, vetoed } from "../host/script-hooks.js";

export const id = "behaviours";
export const group = "Canvas";

const CANVAS = "canvas.excalidraw__canvas.interactive";
const CLICK_SLOP_PX = 4;
const PICK_TOLERANCE_PX = 8;
const ARROWS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

const memory = new Map();
const recall = (key, defaults) => ({ ...defaults, ...(memory.get(key) ?? {}) });
let pasteChoice = null; // "lines" once Split was chosen from the paste toast; memory only
let pasteSession = null; // a remembered paste mode the host could not save; lives until Roam reloads

export function resetPasteMemory() { pasteChoice = null; pasteSession = null; }

// FORK-04: the scene after moving the unit (ids) by dx, dy. Bound text follows its container and straight arrows bound to a
// moved shape are re-aimed. Locked elements never move. Returns a Map of changed elements, empty when nothing moves.
export function dragPlan(elements, ids, dx, dy) {
  const live = (elements ?? []).filter((el) => el && !el.isDeleted);
  const movable = [...ids].filter((id) => live.some((el) => el.id === id && !el.locked));
  if (!movable.length || (!dx && !dy)) return new Map();
  const changed = moveUnit(live, { ids: movable }, dx, dy);
  for (const [id, el] of changed) if (el.locked) changed.delete(id);
  const byId = new Map(live.map((el) => [el.id, changed.get(el.id) ?? el]));
  for (const el of live) {
    if (el.type !== "arrow" || changed.has(el.id) || el.locked) continue;
    const s = el.startBinding?.elementId;
    const e = el.endBinding?.elementId;
    if (!(s && changed.has(s)) && !(e && changed.has(e))) continue;
    const patch = reaimArrow(el, byId);
    if (patch) changed.set(el.id, bump(el, patch));
  }
  return changed;
}

const zoomOf = (state) => (typeof state?.zoom === "number" ? state.zoom : state?.zoom?.value) || 1;
const onCanvas = (target) => { try { return !!target?.matches?.(CANVAS); } catch { return false; } };
const toolOf = (app) => { try { return (app.getAppState?.() ?? app.state)?.activeTool?.type; } catch { return undefined; } };

function editable(doc, target) {
  const hit = (el) => {
    if (!el) return false;
    const tag = String(el.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!el.isContentEditable || !!el.classList?.contains?.("excalidraw-wysiwyg");
  };
  return hit(target) || hit(doc?.activeElement);
}

const isCard = (el) => el?.type === "rectangle" && typeof el.customData?.plexus?.embed === "string";

export function commands(env) {
  const gen = () => ({ newId: env.newId, measure: env.measure });
  const kindOptions = (withKeep) => [
    ...(withKeep ? [{ value: "keep", label: "Leave as it is" }] : []),
    { value: "none", label: "None" },
    ...RELATION_KINDS.map((k) => ({ value: k, label: RELATION_LABELS[k] })),
  ];

  return [
    {
      id: "relation-ends",
      label: "Relation ends…",
      keywords: ["crow", "foot", "cardinality", "erd", "entity", "one", "many", "arrowhead"],
      when: { min: 1, types: ["arrow", "line"] },
      hint: "Crow's foot and bar ends for entity diagrams",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const arrows = env.selected(editor.app, { groups: true, boundText: false }).filter((el) => (el.type === "arrow" || el.type === "line") && !el.locked);
        if (!arrows.length) return env.toast("Select an arrow first");
        const d = recall("ends", { start: "one", end: "many" });
        const v = await env.form({
          title: "Relation ends",
          submitLabel: "Apply",
          fields: [
            { key: "start", label: "Start", type: "select", value: d.start, options: kindOptions(true) },
            { key: "end", label: "End", type: "select", value: d.end, options: kindOptions(true) },
          ],
        });
        if (!v) return;
        const choices = { start: String(v.start ?? "keep"), end: String(v.end ?? "keep") };
        memory.set("ends", choices);
        const plan = planRelationEnds(env.all(editor.app), arrows, choices, { newId: env.newId });
        if (!plan) return env.toast("Choose a start or an end");
        env.apply(editor, "Relation ends", (current) => replaceById(current, plan.changed, plan.added), { select: plan.select });
      },
    },
    {
      id: "select-newest",
      label: "Select newest",
      keywords: ["latest", "recent", "last", "changed"],
      when: "any",
      hint: "Selects what was changed last",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const ids = newestIds(env.live(editor.app));
        if (!ids.length) return env.toast("Nothing to select");
        env.select(editor, ids);
      },
    },
    {
      id: "select-by-age",
      label: "Select by age…",
      keywords: ["recent", "minutes", "changed", "time", "old"],
      when: "any",
      hint: "Selects what changed in the last few minutes",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const d = recall("age", { minutes: 10 });
        const v = await env.form({
          title: "Select by age",
          submitLabel: "Select",
          fields: [{ key: "minutes", label: "Changed in the last (minutes)", type: "number", min: 1, max: 100000, step: 1, value: d.minutes }],
        });
        if (!v) return;
        const minutes = Number(v.minutes);
        if (!Number.isFinite(minutes) || minutes <= 0) return env.toast("Enter a number of minutes");
        memory.set("age", { minutes });
        const ids = idsByAge(env.live(editor.app), Date.now(), minutes);
        if (!ids.length) return env.toast("Nothing changed in that time");
        env.select(editor, ids);
      },
    },
    {
      id: "toggle-link-text",
      label: "Toggle link text",
      keywords: ["raw", "readable", "links", "refs", "brackets", "show"],
      when: { min: 1, types: ["text"] },
      hint: "Shows [[links]] and ((refs)) as plain words, and back",
      run: () => {
        const editor = env.need();
        if (!editor) return;
        const all = env.all(editor.app);
        const byId = new Map(all.map((el) => [el.id, el]));
        const texts = env.selected(editor.app, { groups: true, boundText: true }).filter((el) => el.type === "text" && !el.locked);
        if (!texts.length) return env.toast("Select a text first");
        const blockText = (uid) => env.host?.blockInfo?.(uid)?.string ?? null;
        const changed = new Map();
        for (const t of texts) {
          const container = t.containerId ? byId.get(t.containerId) ?? null : null;
          if (container?.locked) continue;
          const part = toggleReadable(t, container, { blockText, measure: env.measure });
          if (part) for (const [k, el] of part) changed.set(k, el);
        }
        if (!changed.size) return env.toast("No links in that text");
        env.apply(editor, "Toggle link text", (current) => replaceById(current, changed));
      },
    },
    {
      id: "blob",
      label: "Blob",
      keywords: ["shape", "organic", "freeform", "cloud", "wobble"],
      when: "any",
      hint: "Adds a rounded freeform shape",
      run: async () => {
        const editor = env.need();
        if (!editor) return;
        const d = recall("blob", { size: 160, wobble: 15 });
        const v = await env.form({
          title: "Blob",
          submitLabel: "Add",
          fields: [
            { key: "size", label: "Size (px)", type: "number", min: 20, max: 2000, step: 10, value: d.size },
            { key: "wobble", label: "Wobble (%)", type: "number", min: 0, max: 50, step: 1, value: d.wobble },
            { key: "seed", label: "Seed", type: "number", min: 1, max: 999999, step: 1, value: d.seed ?? 1 + Math.floor(Math.random() * 999998) },
          ],
        });
        if (!v) return;
        const size = Math.min(2000, Math.max(20, Number(v.size ?? d.size)));
        const wobble = Math.min(50, Math.max(0, Number(v.wobble ?? d.wobble)));
        const seed = Math.floor(Number(v.seed ?? 1 + Math.floor(Math.random() * 999998)));
        if (![size, wobble, seed].every(Number.isFinite)) return env.toast("Enter numbers for size, wobble and seed");
        memory.set("blob", { size, wobble });
        const c = env.center(editor.app);
        const el = blobElement({ center: { x: Number.isFinite(c?.x) ? c.x : 0, y: Number.isFinite(c?.y) ? c.y : 0 }, size, wobble: wobble / 100, seed, newId: env.newId });
        env.insert(editor, "Blob", [el]);
      },
    },
  ];
}

export function setup(env) {
  const doc = env.doc;
  const win = env.win ?? globalThis;
  const gen = () => ({ newId: env.newId, measure: env.measure });
  let down = null;
  let pending = null;

  const sceneAt = (ed, clientX, clientY) => {
    const rect = ed.el?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    return viewportToScene({ x: clientX, y: clientY, appState: { ...(ed.app?.state ?? {}), offsetLeft: rect.left, offsetTop: rect.top } });
  };

  // FORK-04: a click that lands on a locked shape above an unlocked one selects the unlocked one, and a drag from there
  // moves it. The drag shows each frame without an undo step and ends in one undo step from where it started.
  let drag = null;
  let frame = null;
  const raf = (fn) => (typeof win.requestAnimationFrame === "function" ? win.requestAnimationFrame(fn) : (fn(), null));
  const unraf = (h) => { if (h != null && typeof win.cancelAnimationFrame === "function") win.cancelAnimationFrame(h); };
  const endDrag = () => {
    if (!drag) return;
    drag.offMove?.();
    unraf(frame);
    frame = null;
    drag = null;
  };
  // Writes `wanted` (id -> element) over the current scene, each one a version above what is there now.
  const writeOver = (d, wanted, opts) => env.apply(d.ed, "Move", (current) => {
    const byId = new Map(current.map((el) => [el.id, el]));
    const map = new Map();
    for (const [id, el] of wanted) if (byId.has(id)) map.set(id, { ...el, version: (byId.get(id).version || 0) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) });
    return replaceById(current, map);
  }, opts);
  const showDrag = (d) => {
    frame = null;
    if (drag !== d || env.editor()?.app !== d.ed.app) return;
    const changed = dragPlan(d.origin, d.ids, d.dx, d.dy);
    const wanted = new Map(d.origin.filter((el) => d.touched.has(el.id) && !changed.has(el.id)).map((el) => [el.id, el]));
    for (const [id, el] of changed) wanted.set(id, el);
    if (!wanted.size) return;
    writeOver(d, wanted, { undo: false });
    for (const id of changed.keys()) d.touched.add(id);
  };
  const onMove = (e) => {
    const d = drag;
    if (!d) return;
    if (!d.moving && Math.hypot(e.clientX - d.x, e.clientY - d.y) < CLICK_SLOP_PX) return;
    d.moving = true;
    const zoom = zoomOf(d.ed.app?.state);
    d.dx = (e.clientX - d.x) / zoom;
    d.dy = (e.clientY - d.y) / zoom;
    e.preventDefault?.();
    e.stopPropagation?.();
    if (frame == null) frame = raf(() => showDrag(d));
  };
  const startDrag = (e) => {
    const ed = env.editor();
    if (!ed || toolOf(ed.app) !== "selection" || ed.app?.state?.viewModeEnabled) return false;
    const all = env.all(ed.app);
    if (!all.some((el) => el.locked && !el.isDeleted)) return false;
    const p = sceneAt(ed, e.clientX, e.clientY);
    const hit = unlockedUnderPoint(all, [p.x, p.y], PICK_TOLERANCE_PX / zoomOf(ed.app?.state));
    if (!hit) return false;
    const ids = [...expandSelection(all, [hit.id])];
    const origin = env.live(ed.app);
    const d = { ed, ids, origin, x: e.clientX, y: e.clientY, dx: 0, dy: 0, moving: false, touched: new Set(), offMove: null };
    const offs = [env.listen(doc, "pointermove", onMove, { capture: true }), env.listen(doc, "pointercancel", () => cancelDrag(), { capture: true })];
    d.offMove = () => { for (const off of offs) off?.(); };
    drag = d;
    e.preventDefault?.();
    e.stopPropagation?.();
    return true;
  };
  const restoreDrag = (d) => {
    const before = new Map(d.origin.filter((el) => d.touched.has(el.id)).map((el) => [el.id, el]));
    if (before.size) writeOver(d, before, { undo: false });
  };
  // Ends a drag: back to the start without an undo step, then the move as one undo step.
  const commitDrag = () => {
    const d = drag;
    endDrag();
    if (!d?.moving || env.editor()?.app !== d.ed.app) return false;
    const changed = dragPlan(d.origin, d.ids, d.dx, d.dy);
    restoreDrag(d);
    if (changed.size) writeOver(d, changed, { select: d.ids });
    return true;
  };
  const cancelDrag = () => {
    const d = drag;
    endDrag();
    if (d && env.editor()?.app === d.ed.app) restoreDrag(d);
  };

  const onDown = (e) => {
    if (drag) cancelDrag();
    if (e.button !== 0 || e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || !onCanvas(e.target)) { down = null; return; }
    down = { x: e.clientX, y: e.clientY };
    startDrag(e);
  };
  const onUp = (e) => {
    if (drag && commitDrag()) { down = null; return; }
    if (!down) return;
    const start = down;
    down = null;
    if (e.button !== 0 || !onCanvas(e.target) || Math.hypot(e.clientX - start.x, e.clientY - start.y) >= CLICK_SLOP_PX) return;
    const ed = env.editor();
    if (!ed || toolOf(ed.app) !== "selection") return;
    const { clientX, clientY } = e;
    if (pending != null) win.clearTimeout?.(pending);
    pending = win.setTimeout?.(() => {
      pending = null;
      const cur = env.editor();
      if (!cur || cur.app !== ed.app) return;
      const state = ed.app.state ?? {};
      const p = sceneAt(ed, clientX, clientY);
      const hit = unlockedUnderPoint(env.all(ed.app), [p.x, p.y], PICK_TOLERANCE_PX / zoomOf(state));
      if (hit) env.select(ed, [...expandSelection(env.all(ed.app), [hit.id])]);
    }, 0);
  };

  // NEW-39: Alt+Arrow moves the selection to the next shape in that direction.
  const onKey = (e) => {
    if (!e.altKey || e.shiftKey || e.ctrlKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
    const dir = ARROWS[e.key];
    if (!dir) return;
    const ed = env.editor();
    if (!ed) return;
    const t = e.target;
    const inside = t === doc.body || t === doc.documentElement || (t && typeof ed.el?.contains === "function" && ed.el.contains(t));
    if (!inside || editable(doc, t)) return;
    const st = ed.app?.state ?? {};
    if (st.editingTextElement || st.editingLinearElement || st.openDialog || st.openMenu || st.openPopup || st.contextMenu) return;
    const sel = env.selectedIds(ed.app) ?? [];
    if (sel.length !== 1) return;
    const elements = env.live(ed.app);
    const from = elements.find((el) => el.id === sel[0]);
    if (!from) return;
    if (isCard(from) && env.settings().cardAltArrows !== false) return;
    const next = nextShapeInDirection(elements, from.id, dir);
    if (!next) return;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    env.select(ed, [...expandSelection(elements, [next.id])]);
    const patch = scrollToReveal(st, elementBounds(next));
    if (patch) env.setAppState(ed, patch);
  };

  // FORK-15: pasting several lines of plain text makes one text element.
  const pieceIds = (ids) => {
    const ed = env.editor();
    return ed ? env.live(ed.app).filter((el) => ids.has(el.id)) : [];
  };
  // "Remember" stores the paste choice in the "Paste several lines" setting, or for this session when the host cannot.
  const remember = async (mode) => {
    let saved = false;
    if (typeof env.setSetting === "function") {
      try { saved = (await env.setSetting("pasteMultiline", mode)) !== false; } catch { saved = false; }
    }
    pasteSession = saved ? null : mode;
    pasteChoice = null;
    const what = mode === "lines" ? "Several lines paste as separate texts" : "Several lines paste as one text";
    env.toast(saved ? what : `${what} until Roam reloads`);
  };
  const splitPasted = (ed, ids) => {
    if (env.editor()?.app !== ed.app) return;
    const plan = splitTextLines(pieceIds(ids), gen());
    if (!plan) return;
    pasteChoice = "lines";
    if (env.apply(ed, "Split into lines", (current) => applyPlan(current, plan), { select: plan.select }) === false) return;
    env.toast("Split into lines", { action: { label: "Remember", run: () => remember("lines") } });
  };
  const joinPasted = (ed, ids) => {
    if (env.editor()?.app !== ed.app) return;
    const plan = joinTexts(pieceIds(ids), gen());
    if (!plan) return;
    pasteChoice = null;
    if (env.apply(ed, "Paste as one text", (current) => applyPlan(current, plan), { select: plan.select }) === false) return;
    env.toast("Pasted as one text", { action: { label: "Remember", run: () => remember("one") } });
  };
  const onPaste = (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    let types;
    try { types = Array.from(cd.types ?? []); } catch { return; }
    if (!types.includes("text/plain") || types.includes("Files") || types.some((t) => /excalidraw/i.test(t))) return;
    const mode = pasteSession ?? env.settings().pasteMultiline ?? "ask";
    if (mode === "lines") return;
    const t = e.target;
    if (editable(doc, t)) return;
    let text = "";
    try { text = cd.getData("text/plain") || ""; } catch { return; }
    if (!isMultiline(text) || isExcalidrawPayload(text)) return;
    const ed = env.editor();
    if (!ed) return;
    const inside = t === doc.body || t === doc.documentElement || (t && typeof ed.el?.contains === "function" && ed.el.contains(t));
    if (!inside || ed.app?.state?.editingTextElement) return;
    if (vetoed(env.plexus, "paste", { uid: ed.drawingUid, text, types })) return;
    const last = ed.app.lastViewportPosition;
    const c = Number.isFinite(last?.x) && Number.isFinite(last?.y) ? sceneAt(ed, last.x, last.y) : env.center(ed.app);
    const el = multilineText({ text, center: { x: Number.isFinite(c?.x) ? c.x : 0, y: Number.isFinite(c?.y) ? c.y : 0 }, measure: env.measure, newId: env.newId });
    if (!el) return;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    if (mode === "ask" && pasteChoice === "lines") {
      const plan = splitTextLines([el], gen());
      if (plan) {
        const ids = new Set(plan.select);
        env.apply(ed, "Paste text", (current) => applyPlan([...current, el], plan), { select: plan.select });
        env.toast("Pasted as separate lines", { action: { label: "Paste as one", run: () => joinPasted(ed, ids) } });
        return;
      }
    }
    env.insert(ed, "Paste text", [el]);
    if (mode === "ask") env.toast("Pasted as one text", { action: { label: "Split into lines", run: () => splitPasted(ed, new Set([el.id])) } });
  };

  // VIEW-14: a web address dropped on the canvas becomes a link card (Shift: plain linked text).
  const onDrop = (e) => {
    const dt = e.dataTransfer;
    if (!dt) return;
    let types;
    try { types = Array.from(dt.types ?? []); } catch { return; }
    if (types.includes("Files") || (!types.includes("text/uri-list") && !types.includes("text/plain"))) return;
    if (types.some((x) => x.startsWith("roam/") || x === "application/x-plexus-ref")) return;
    const ed = env.editor();
    if (!ed || typeof ed.el?.contains !== "function" || !ed.el.contains(e.target)) return;
    const url = urlFromTransfer(dt);
    if (!url) return;
    if (vetoed(env.plexus, "drop", { uid: ed.drawingUid, types, files: transferFiles(dt), text: url })) return;
    e.preventDefault();
    e.stopImmediatePropagation?.();
    const p = sceneAt(ed, e.clientX, e.clientY);
    const center = { x: Number.isFinite(p?.x) ? p.x : 0, y: Number.isFinite(p?.y) ? p.y : 0 };
    try {
      const elements = e.shiftKey ? [linkedTextElement({ url, center, measure: env.measure, newId: env.newId })] : urlCardElements({ url, center, measure: env.measure, newId: env.newId }).elements;
      if (elements.some((x) => !x)) return;
      env.insert(ed, "Drop link", elements);
    } catch (error) {
      console.warn("[plexus] url drop failed", error);
      env.toast("Could not add that link");
    }
  };

  const offs = [
    env.listen(doc, "pointerdown", onDown, { capture: true }),
    env.listen(doc, "pointerup", onUp, { capture: true }),
    env.listen(doc, "keydown", onKey, { capture: true }),
    env.listen(doc, "paste", onPaste, { capture: true }),
    env.listen(doc, "drop", onDrop, { capture: true }),
  ];
  return () => {
    for (const off of offs) off();
    if (pending != null) { win.clearTimeout?.(pending); pending = null; }
    cancelDrag();
    down = null;
  };
}
