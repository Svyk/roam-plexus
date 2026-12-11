// Presenting commands: slide sorter, slide order from a path, timed slide shows, launch choices, presenting options,
// reveal step order with effects, and the laser's link click. Pure logic lives in src/model/slide-steps.js. The
// presenter reads the timer, launch choices, options, laser length, link boxes and build effects through the hook this
// pack sets in setup(). Slides are matched to frames by frame id.
import { replaceById } from "../model/elements.js";
import { unitIds } from "../model/frame-tools.js";
import { classifyLink } from "../model/link-tools.js";
import { frameMembers, orderFrames, presentFrames } from "../model/slides.js";
import { isMarker } from "../model/marker-tools.js";
import {
  EXIT_EFFECTS, MAX_SECONDS, MIN_SECONDS, STEP_DURATIONS, STEP_EFFECTS, TRANSITIONS, clearStepPatches, exitPatches, moveSlide, normaliseOptions,
  normaliseTimer, pathPatches, renameSlide, setSeconds, slideExtras, sorterRows, stepPatches, toggleSkip, withSlidePath,
} from "../model/slide-steps.js";
import { setPresentHook } from "../view/present.js";
import { openSlideSorter } from "../view/slide-sorter.js";
import { deckFrames } from "../model/slide-decks.js";
import { createSlidesTab } from "../view/slides-panel.js";
import { createPanelDeps } from "../view/slides-panel-glue.js";
import { closeAllSidePanels, openSidePanel, registerPanelTab, sidePanelHandle } from "../view/side-panel.js";

export const id = "slides";
export const group = "Present";

const last = new Map();
const controllers = new WeakMap();
// The Slides tab of the running pack, so the presenter hook can tell it which slide is on screen.
let panelTab = null;
// Where each drawing's presentation stopped, for this session only: drawing uid to { frameId, build }.
const left = new Map();
const PENDING_MS = 5000;
let pending = null;
let sorter = null;
let sorterFlush = null;

const EFFECT_LABELS = {
  appear: "Appear", fade: "Fade", "slide-left": "Slide in from the left", "slide-right": "Slide in from the right",
  "slide-up": "Slide in from above", "slide-down": "Slide in from below", zoom: "Zoom in",
};
const EXIT_LABELS = {
  disappear: "Disappear", "fade-out": "Fade out", "slide-out-left": "Slide out to the left", "slide-out-right": "Slide out to the right",
  "slide-out-up": "Slide out upward", "slide-out-down": "Slide out downward",
};
const DURATION_LABELS = { fast: "Fast", normal: "Normal", slow: "Slow" };
const TRANSITION_LABELS = { none: "None", fade: "Fade", slide: "Slide" };

// The Slides tab and what opens it. One per env; the commands and setup share it.
function controller(env) {
  const known = controllers.get(env);
  if (known) return known;
  const presentVia = async (via) => {
    const plexus = env.plexus?.();
    if (!plexus?.run) { env.toast("Presenting is not available"); return false; }
    try { return (await plexus.run(via))?.ok !== false; } catch (error) { console.warn("[plexus] present failed", error); return false; }
  };
  // from: a frame id to start at, or null for the start of the deck. deck: a deck name, or "" for every slide.
  const presentDeck = async ({ deck, from }) => {
    const ed = env.need();
    if (!ed) return;
    if (env.scripted?.()) return env.toast("Presenting needs a person");
    const scene = env.all(ed.app);
    if (!orderFrames(scene).length) return env.toast("No frames in this drawing");
    const named = deck ? (deps.decks().find((d) => d.name === deck) ?? null) : null;
    const shown = new Set(presentFrames(scene).map((f) => f.id));
    const frames = deckFrames(scene, named).frames.filter((f) => shown.has(f.id));
    if (!frames.length) return env.toast(named ? "This deck has no slides to show" : "Every slide is skipped");
    const start = from && frames.some((f) => f.id === from) ? from : null;
    pending = { deckPick: named ? { name: named.name, ids: frames.map((f) => f.id) } : null, from: start, at: Date.now() };
    try { await presentVia("present"); } finally { pending = null; }
  };
  const deps = createPanelDeps(env, { present: presentDeck });
  const tab = createSlidesTab(deps);
  let unregister = null;

  const dockOffset = () => {
    try {
      const w = env.doc.querySelector?.(".plexus-dock")?.getBoundingClientRect?.().width;
      return Number.isFinite(w) && w > 0 ? Math.round(w) : 0;
    } catch { return 0; }
  };
  const ensureTab = () => { if (!unregister) unregister = registerPanelTab(tab); panelTab = tab; };
  const open = () => {
    if (env.scripted?.()) { env.toast("The panel opens from the command list, not in a scripted run"); return null; }
    ensureTab();
    const existing = sidePanelHandle();
    if (existing?.isOpen() && existing.doc === env.doc && existing.activeTab() === "slides") {
      existing.collapse(false);
      return existing;
    }
    const ed = env.editor();
    const handle = openSidePanel({
      doc: env.doc, tab: "slides", host: ed?.outer ?? null, rightOffset: dockOffset(),
      focusCanvas: () => { const el = env.editor()?.el; if (!el?.focus) return false; el.focus(); return true; },
    });
    if (!handle) env.toast("Could not open the panel", { kind: "error" });
    return handle;
  };
  const onEditor = (ed) => {
    const handle = sidePanelHandle();
    if (!handle?.isOpen() || handle.doc !== env.doc) return;
    handle.setHost(ed?.outer ?? null, dockOffset());
    handle.refresh();
  };
  const dispose = () => {
    try { unregister?.(); } catch { /* already gone */ }
    unregister = null;
    if (panelTab === tab) panelTab = null;
    controllers.delete(env);
  };
  const made = { tab, open, ensureTab, onEditor, dispose };
  controllers.set(env, made);
  return made;
}

export function commands(env) {
  const present = async (via) => {
    const plexus = env.plexus?.();
    if (!plexus?.run) { env.toast("Presenting is not available"); return false; }
    try { return (await plexus.run(via))?.ok !== false; } catch (error) { console.warn("[plexus] present failed", error); return false; }
  };
  const noFrames = () => env.toast("No frames in this drawing");
  const write = (ed, label, patches, opts) => env.apply(ed, label, (current) => replaceById(current, patches(current)), opts);

  const openSorter = () => {
    const ed = env.need();
    if (!ed) return;
    if (env.scripted?.()) return env.toast("The slide sorter needs a person");
    if (!orderFrames(env.all(ed.app)).length) return noFrames();
    const raw = env.selectedIds(ed.app) ?? [];
    const selected = new Set(Array.isArray(raw) ? raw : raw instanceof Set ? [...raw] : Object.keys(raw));
    // Edits go to a working copy and are written once, as one undo step, when the sorter closes.
    let work = env.all(ed.app);
    const ops = [];
    const edit = (op) => {
      const patches = op(work);
      if (!patches.size) return;
      ops.push(op);
      work = replaceById(work, patches);
    };
    const flush = () => {
      if (!ops.length) return;
      const todo = ops.splice(0);
      const ok = env.apply(ed, "Edit slides", (current) => todo.reduce((els, op) => replaceById(els, op(els)), current));
      if (ok === false) env.toast("Slide changes could not be saved", { kind: "error" });
    };
    const rows = () => sorterRows(work);
    const first = rows().find((r) => selected.has(r.id))?.id ?? null;
    const thumb = async (row) => {
      const scene = env.plexus?.()?.scene?.(ed.drawingUid);
      if (!scene?.exportSvg) return null;
      const frame = env.live(ed.app).find((el) => el.id === row.id);
      if (!frame) return null;
      // A marker never exports: its thumbnail is what lies inside it.
      const ids = isMarker(frame) ? frameMembers(env.all(ed.app), frame.id).map((el) => el.id) : [frame.id, ...unitIds(env.all(ed.app), frame)];
      if (!ids.length) return null;
      const svg = await scene.exportSvg(ids);
      return typeof svg === "string" && svg ? new env.win.Blob([svg], { type: "image/svg+xml" }) : null;
    };
    sorter?.close();
    let handle = null;
    handle = openSlideSorter({
      doc: env.doc, rows, thumb, focusId: first,
      onMove: (frameId, to) => edit((els) => moveSlide(els, frameId, to)),
      onSkip: (frameId) => edit((els) => toggleSkip(els, [frameId]).patches),
      onRename: (frameId, name) => edit((els) => renameSlide(els, frameId, name)),
      onSeconds: (frameId, seconds) => edit((els) => setSeconds(els, [frameId], seconds)),
      onPresent: (frameId) => {
        handle?.close();
        env.select(ed, [frameId]);
        present("presentHere");
      },
      onClose: () => { if (sorter === handle) { sorter = null; sorterFlush = null; } flush(); },
    });
    sorter = handle;
    sorterFlush = flush;
  };

  const orderFromPath = () => {
    const ed = env.need();
    if (!ed) return;
    const lines = env.selected(ed.app, { boundText: false }).filter((el) => (el.type === "arrow" || el.type === "line") && !el.isDeleted);
    if (!lines.length) return env.toast("Select an arrow or line that passes through frames");
    const found = pathPatches(env.all(ed.app), lines);
    if (!found) return env.toast("The path must pass through at least two frames");
    if (!found.patches.size) return env.toast("Slides are already in that order");
    write(ed, "Slide order from path", (current) => pathPatches(current, lines)?.patches ?? new Map(), { select: lines.map((l) => l.id) });
    env.toast(`Slide order set from ${found.count} frames`);
  };

  const showPath = () => {
    const ed = env.need();
    if (!ed) return;
    const lineId = env.newId();
    const preview = withSlidePath(env.all(ed.app), { newId: () => lineId });
    if (!preview) return env.toast("Needs at least two slides");
    env.apply(ed, "Show slide path", (current) => withSlidePath(current, { newId: () => lineId })?.elements ?? current, { select: [lineId] });
  };

  const withTimer = async () => {
    const ed = env.need();
    if (!ed) return;
    if (env.scripted?.()) return env.toast("Presenting needs a person");
    if (!orderFrames(env.all(ed.app)).length) return noFrames();
    const prev = last.get("timer") ?? { seconds: 30, loop: false, from: "start" };
    const values = await env.form({
      title: "Present with timer",
      submitLabel: "Present",
      fields: [
        { key: "seconds", label: "Seconds per slide", type: "number", value: prev.seconds, min: MIN_SECONDS, max: MAX_SECONDS, step: 1 },
        { key: "loop", label: "Start again after the last slide", type: "checkbox", value: prev.loop },
        { key: "from", label: "Start at", type: "select", value: prev.from, options: [{ value: "start", label: "The first slide" }, { value: "here", label: "The selected frame" }] },
      ],
    });
    if (!values) return;
    const timer = normaliseTimer(values);
    if (!timer) return env.toast(`Seconds must be between ${MIN_SECONDS} and ${MAX_SECONDS}`);
    const from = values.from === "here" ? "here" : "start";
    last.set("timer", { ...timer, from });
    pending = { timer, at: Date.now() };
    try { await present(from === "here" ? "presentHere" : "present"); } finally { pending = null; }
  };

  const optionsFromSettings = () => {
    const s = env.settings?.() ?? {};
    return { transition: s.presentTransition, transitionMs: s.presentTransitionMs, dim: s.presentDim, maxZoom: s.presentMaxZoom };
  };

  const launch = async () => {
    const ed = env.need();
    if (!ed) return;
    if (env.scripted?.()) return env.toast("Presenting needs a person");
    if (!orderFrames(env.all(ed.app)).length) return noFrames();
    if (!presentFrames(env.all(ed.app)).length) return env.toast("Every slide is skipped");
    const prev = last.get("launch") ?? { start: "first", window: "window", notes: "slides", source: "all" };
    const hasMarkers = env.all(ed.app).some((el) => !el.isDeleted && isMarker(el));
    const sourceField = { key: "source", label: "Slides from", type: "select", value: prev.source ?? "all", options: [
      { value: "all", label: "Frames and markers" },
      { value: "frames", label: "Frames only" },
      { value: "markers", label: "Markers only" },
    ] };
    const values = await env.form({
      title: "Present",
      submitLabel: "Present",
      fields: [
        { key: "start", label: "Start at", type: "select", value: prev.start, options: [
          { value: "first", label: "The first slide" },
          { value: "left", label: "Where I left off" },
          { value: "here", label: "The selected frame" },
        ] },
        { key: "window", label: "Show in", type: "select", value: prev.window, options: [
          { value: "window", label: "The Roam window" },
          { value: "full", label: "Full screen" },
        ] },
        { key: "notes", label: "Show", type: "select", value: prev.notes, options: [
          { value: "slides", label: "Slides only" },
          { value: "notes", label: "Slides with notes" },
        ] },
        ...(hasMarkers ? [sourceField] : []),
      ],
    });
    if (!values) return;
    const choice = {
      start: ["first", "left", "here"].includes(values.start) ? values.start : "first",
      window: values.window === "full" ? "full" : "window",
      notes: values.notes === "notes" ? "notes" : "slides",
      source: hasMarkers && ["frames", "markers"].includes(values.source) ? values.source : "all",
    };
    last.set("launch", choice);
    pending = { launch: choice, at: Date.now() };
    try { await present(choice.start === "here" ? "presentHere" : "present"); } finally { pending = null; }
  };

  const presentOptions = async () => {
    const prev = normaliseOptions({ ...optionsFromSettings(), ...(last.get("options") ?? {}) });
    const values = await env.form({
      title: "Presenting options",
      submitLabel: "Save",
      fields: [
        { key: "transition", label: "Between slides", type: "select", value: prev.transition, options: TRANSITIONS.map((v) => ({ value: v, label: TRANSITION_LABELS[v] })) },
        { key: "transitionMs", label: "Transition time (ms)", type: "number", value: prev.transitionMs, min: 0, max: 2000, step: 20 },
        { key: "dim", label: "Brightness around the slide (0 to 100)", type: "number", value: prev.dim, min: 0, max: 100, step: 5 },
        { key: "maxZoom", label: "Largest zoom (%, 0 for no limit)", type: "number", value: prev.maxZoom, min: 0, max: 800, step: 25 },
      ],
    });
    if (!values) return;
    last.set("options", normaliseOptions(values));
    env.toast("Presenting options saved for this session");
  };

  const stepOrder = async () => {
    const ed = env.need();
    if (!ed) return;
    const picked = env.selected(ed.app, { boundText: false }).filter((el) => el.frameId && el.type !== "frame" && el.type !== "magicframe");
    if (!picked.length) return env.toast("Select shapes inside a frame");
    const prev = last.get("steps") ?? { type: "enter", mode: "sequence", start: "", effect: "fade", exitEffect: "fade-out", duration: "normal" };
    const values = await env.form({
      title: "Step order",
      submitLabel: "Apply",
      fields: [
        { key: "type", label: "Step", type: "select", value: prev.type ?? "enter", options: [
          { value: "enter", label: "Comes in" },
          { value: "exit", label: "Goes away" },
        ] },
        { key: "mode", label: "Reveal", type: "select", value: prev.mode, options: [
          { value: "sequence", label: "One at a time, top to bottom" },
          { value: "together", label: "All at the same step" },
          { value: "clear", label: "Remove steps (both kinds)" },
        ] },
        { key: "start", label: "First step", type: "text", value: prev.start, placeholder: "Next free step" },
        { key: "effect", label: "Effect when it comes in", type: "select", value: prev.effect, options: STEP_EFFECTS.map((v) => ({ value: v, label: EFFECT_LABELS[v] })) },
        { key: "exitEffect", label: "Effect when it goes away", type: "select", value: prev.exitEffect ?? "fade-out", options: EXIT_EFFECTS.map((v) => ({ value: v, label: EXIT_LABELS[v] })) },
        { key: "duration", label: "Speed", type: "select", value: prev.duration, options: Object.keys(STEP_DURATIONS).map((v) => ({ value: v, label: `${DURATION_LABELS[v]} (${STEP_DURATIONS[v]} ms)` })) },
      ],
    });
    if (!values) return;
    const exit = values.type === "exit";
    const mode = ["sequence", "together", "clear"].includes(values.mode) ? values.mode : "sequence";
    const raw = String(values.start ?? "").trim();
    const start = raw === "" ? null : Number(raw);
    if (start !== null && (!Number.isInteger(start) || start < 1 || start > 999)) return env.toast("First step must be a whole number from 1 to 999");
    const effect = STEP_EFFECTS.includes(values.effect) ? values.effect : "fade";
    const exitEffect = EXIT_EFFECTS.includes(values.exitEffect) ? values.exitEffect : "fade-out";
    const duration = STEP_DURATIONS[values.duration] ? values.duration : "normal";
    last.set("steps", { type: exit ? "exit" : "enter", mode, start: raw, effect, exitEffect, duration });
    const ids = picked.map((el) => el.id);
    if (mode === "clear") {
      const patches = clearStepPatches(env.all(ed.app), ids);
      if (!patches.size) return env.toast("Those shapes have no steps");
      write(ed, "Remove steps", (current) => clearStepPatches(current, ids), { select: ids });
      return env.toast(`Removed steps from ${patches.size} shape${patches.size === 1 ? "" : "s"}`);
    }
    const make = exit ? exitPatches : stepPatches;
    const opts = { start, together: mode === "together", effect: exit ? exitEffect : effect, duration };
    const found = make(env.all(ed.app), ids, opts);
    if (!found.patches.size) return env.toast("Those shapes already have those steps");
    write(ed, "Step order", (current) => make(current, ids, opts).patches, { select: ids });
    env.toast(`${exit ? "Exit steps" : "Steps"} set on ${found.patches.size} shape${found.patches.size === 1 ? "" : "s"}`);
  };

  return [
    {
      id: "panel", label: "Slides", keywords: ["slides", "decks", "thumbnails", "notes", "order", "presentation", "side", "sidebar", "panel"],
      when: "any", hint: "Opens the slide list and your decks", interactive: true, run: () => { controller(env).open(); },
    },
    {
      id: "sorter", label: "Slide sorter…", keywords: ["slides", "order", "skip", "reorder", "presentation", "frames"],
      when: "any", hint: "Reorder, skip and rename slides", interactive: true, run: openSorter,
    },
    {
      id: "path-order", label: "Slide order from path", keywords: ["slides", "arrow", "line", "sequence", "presentation"],
      when: { min: 1, types: ["arrow", "line"] }, hint: "Orders the slides along the path", run: orderFromPath,
    },
    {
      id: "show-path", label: "Show slide path", keywords: ["slides", "line", "sequence", "presentation"],
      when: "any", hint: "Draws a dashed line through the slides", run: showPath,
    },
    {
      id: "timer", label: "Present with timer…", keywords: ["slides", "auto", "advance", "seconds", "presentation"],
      when: "any", hint: "Advances the slides on its own", interactive: true, run: withTimer,
    },
    {
      id: "present", label: "Present…", keywords: ["slides", "start", "resume", "full screen", "notes", "presentation", "left off"],
      when: "any", hint: "Choose where to start and how it shows", interactive: true, run: launch,
    },
    {
      id: "present-options", label: "Presenting options…", keywords: ["slides", "transition", "dim", "zoom", "presentation", "settings"],
      when: "any", hint: "Transition, brightness and largest zoom", run: presentOptions,
    },
    {
      id: "step-order", label: "Step order…", keywords: ["reveal", "build", "animation", "appear", "presentation"],
      when: { min: 1 }, hint: "Shows shapes one step at a time, with an effect", run: stepOrder,
    },
  ];
}

export function setup(env) {
  const link = (text, { close } = {}) => {
    const ref = classifyLink(text);
    if (!ref || ref.kind === "other") { env.toast("That link cannot be opened"); return; }
    try {
      if (ref.kind === "url") {
        env.win?.open?.(ref.url, "_blank", "noopener");
        return;
      }
      const uid = ref.kind === "page" ? env.host?.pageUidByTitle?.(ref.title) ?? null : ref.uid;
      if (!uid) { env.toast("That page was not found"); return; }
      close?.();
      env.api?.ui?.rightSidebar?.addWindow?.({ window: { type: ref.kind === "page" ? "outline" : "block", "block-uid": uid } });
    } catch (error) {
      console.warn("[plexus] open link failed", error);
      env.toast("Could not open that link", { kind: "error" });
    }
  };
  const optionValues = () => {
    const s = env.settings?.() ?? {};
    const mine = last.get("options") ?? {};
    return normaliseOptions({
      transition: mine.transition ?? s.presentTransition,
      transitionMs: mine.transitionMs ?? s.presentTransitionMs,
      dim: mine.dim ?? s.presentDim,
      maxZoom: mine.maxZoom ?? s.presentMaxZoom,
    });
  };
  const sceneFor = (uid) => {
    const ed = env.editor?.();
    if (ed && ed.drawingUid === uid) return env.all(ed.app);
    try { return env.host?.drawing?.(uid)?.elements ?? null; } catch { return null; }
  };
  const off = setPresentHook((args) => {
    const out = { ...args, laser: { ...args.laser, length: env.settings?.().laserLength ?? "medium" }, options: optionValues() };
    const fresh = pending && Date.now() - pending.at < PENDING_MS ? pending : null;
    if (fresh?.timer && !out.timer) out.timer = fresh.timer;
    pending = null;
    if (typeof out.onLink !== "function") out.onLink = link;
    const list = Array.isArray(args.slides) ? args.slides : [];
    // Slides carry the drawing and frame they came from; anything else (an outline deck) is left as it is.
    const uid = list.find((sl) => typeof sl?.drawingUid === "string")?.drawingUid ?? null;
    const scene = uid ? sceneFor(uid) : null;
    if (scene) {
      const mine = list.map((sl) => (sl?.drawingUid === uid ? sl : { ...sl, frameId: null }));
      const extras = slideExtras(scene, mine);
      out.slides = list.map((sl, i) => ({ ...sl, ...(extras[i] ?? {}) }));
    }
    const userClose = args.onClose;
    out.onClose = (info) => {
      if (uid && info?.frameId) left.set(uid, { frameId: info.frameId, build: info.build ?? 0 });
      try { panelTab?.setPresenting(null); } catch (error) { console.warn("[plexus] slides panel update failed", error); }
      userClose?.(info);
    };
    const userSlide = args.onSlide;
    out.onSlide = (info) => {
      try { panelTab?.setPresenting(info?.frameId ?? null); } catch (error) { console.warn("[plexus] slides panel update failed", error); }
      userSlide?.(info);
    };
    // A deck chosen in the Slides tab: only its slides, in its order. A frame id starts there instead of at the first slide.
    if (scene && fresh?.deckPick) {
      const pos = new Map(fresh.deckPick.ids.map((id, i) => [id, i]));
      const slidesIn = Array.isArray(out.slides) ? out.slides : list;
      const kept = slidesIn.map((sl, i) => ({ sl, i })).filter(({ sl }) => sl?.drawingUid !== uid || pos.has(sl?.frameId));
      if (kept.some(({ sl }) => sl?.drawingUid === uid)) {
        kept.sort((a, b) => (a.sl?.drawingUid === uid && b.sl?.drawingUid === uid ? (pos.get(a.sl.frameId) - pos.get(b.sl.frameId)) || a.i - b.i : a.i - b.i));
        out.slides = kept.map((k) => k.sl);
        out.index = 0;
      }
    }
    if (scene && fresh?.from) {
      const slidesIn = Array.isArray(out.slides) ? out.slides : list;
      const at = slidesIn.findIndex((sl) => sl?.frameId === fresh.from && sl?.drawingUid === uid);
      if (at >= 0) out.index = at;
    }
    const choice = fresh?.launch;
    if (choice) {
      if (choice.window === "full") out.fullscreen = true;
      if (choice.notes === "notes") out.notes = true;
      const mark = uid ? left.get(uid) : null;
      if (choice.start === "left" && mark) {
        const at = list.findIndex((sl) => sl?.frameId === mark.frameId && sl.build === mark.build);
        const same = at >= 0 ? at : list.findIndex((sl) => sl?.frameId === mark.frameId);
        if (same >= 0) out.index = same;
      }
      if (scene && choice.source && choice.source !== "all") {
        const markerIds = new Set(scene.filter((el) => !el.isDeleted && isMarker(el)).map((el) => el.id));
        const wantMarkers = choice.source === "markers";
        const slidesIn = Array.isArray(out.slides) ? out.slides : list;
        const keep = slidesIn.map((sl) => sl?.drawingUid !== uid || markerIds.has(sl?.frameId) === wantMarkers);
        if (!keep.some((k, i) => k && slidesIn[i]?.drawingUid === uid)) {
          env.toast(wantMarkers ? "No marker slides; showing every slide" : "No frame slides; showing every slide");
        } else {
          const from = Number.isInteger(out.index) ? out.index : 0;
          let next = keep.findIndex((k, i) => k && i >= from);
          if (next < 0) next = keep.indexOf(true);
          out.index = keep.slice(0, next).filter(Boolean).length;
          out.slides = slidesIn.filter((_, i) => keep[i]);
        }
      }
    }
    return out;
  });
  const c = controller(env);
  c.ensureTab();
  const offOpen = env.onEditorOpen?.((ed) => c.onEditor(ed));
  const offClosing = env.onEditorClosing?.(() => { sorterFlush?.(); });
  const offClose = env.onEditorClose?.(() => { sorter?.close(); closeAllSidePanels(env.doc); });
  return () => {
    off(); offClosing?.(); offClose?.();
    try { offOpen?.(); } catch { /* already gone */ }
    sorter?.close(); sorter = null; sorterFlush = null; pending = null; left.clear(); last.clear();
    closeAllSidePanels(env.doc);
    c.dispose();
  };
}
