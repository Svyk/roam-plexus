// Presenting commands: slide sorter, slide order from a path, timed slide shows, reveal step order, and the laser's
// link click. Pure logic lives in src/model/slide-steps.js. The presenter reads the timer, the laser length and the
// link boxes through the hook this pack sets in setup().
import { replaceById } from "../model/elements.js";
import { unitIds } from "../model/frame-tools.js";
import { classifyLink } from "../model/link-tools.js";
import { orderFrames } from "../model/slides.js";
import {
  MAX_SECONDS, MIN_SECONDS, clearStepPatches, moveSlide, normaliseTimer, pathPatches, renameSlide, setSeconds,
  slideExtras, sorterRows, stepPatches, toggleSkip, withSlidePath,
} from "../model/slide-steps.js";
import { setPresentHook } from "../view/present.js";
import { openSlideSorter } from "../view/slide-sorter.js";

export const id = "slides";
export const group = "Present";

const last = new Map();
const PENDING_MS = 5000;
let pending = null;
let sorter = null;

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
    const rows = () => sorterRows(env.all(ed.app));
    const first = rows().find((r) => selected.has(r.id))?.id ?? null;
    const thumb = async (row) => {
      const scene = env.plexus?.()?.scene?.(ed.drawingUid);
      if (!scene?.exportSvg) return null;
      const frame = env.live(ed.app).find((el) => el.id === row.id);
      if (!frame) return null;
      const svg = await scene.exportSvg([frame.id, ...unitIds(env.all(ed.app), frame)]);
      return typeof svg === "string" && svg ? new env.win.Blob([svg], { type: "image/svg+xml" }) : null;
    };
    sorter?.close();
    const handle = openSlideSorter({
      doc: env.doc, rows, thumb, focusId: first,
      onMove: (frameId, to) => write(ed, "Reorder slides", (current) => moveSlide(current, frameId, to)),
      onSkip: (frameId) => write(ed, "Skip slide", (current) => toggleSkip(current, [frameId]).patches),
      onRename: (frameId, name) => write(ed, "Rename slide", (current) => renameSlide(current, frameId, name)),
      onSeconds: (frameId, seconds) => write(ed, "Set slide seconds", (current) => setSeconds(current, [frameId], seconds)),
      onPresent: (frameId) => {
        handle?.close();
        env.select(ed, [frameId]);
        present("presentHere");
      },
      onClose: () => { if (sorter === handle) sorter = null; },
    });
    sorter = handle;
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

  const stepOrder = async () => {
    const ed = env.need();
    if (!ed) return;
    const picked = env.selected(ed.app, { boundText: false }).filter((el) => el.frameId && el.type !== "frame" && el.type !== "magicframe");
    if (!picked.length) return env.toast("Select shapes inside a frame");
    const prev = last.get("steps") ?? { mode: "sequence", start: "" };
    const values = await env.form({
      title: "Step order",
      submitLabel: "Apply",
      fields: [
        { key: "mode", label: "Reveal", type: "select", value: prev.mode, options: [
          { value: "sequence", label: "One at a time, top to bottom" },
          { value: "together", label: "All at the same step" },
          { value: "clear", label: "Remove steps" },
        ] },
        { key: "start", label: "First step", type: "text", value: prev.start, placeholder: "Next free step" },
      ],
    });
    if (!values) return;
    const mode = ["sequence", "together", "clear"].includes(values.mode) ? values.mode : "sequence";
    const raw = String(values.start ?? "").trim();
    const start = raw === "" ? null : Number(raw);
    if (start !== null && (!Number.isInteger(start) || start < 1 || start > 999)) return env.toast("First step must be a whole number from 1 to 999");
    last.set("steps", { mode, start: raw });
    const ids = picked.map((el) => el.id);
    if (mode === "clear") {
      const patches = clearStepPatches(env.all(ed.app), ids);
      if (!patches.size) return env.toast("Those shapes have no steps");
      write(ed, "Remove steps", (current) => clearStepPatches(current, ids), { select: ids });
      return env.toast(`Removed steps from ${patches.size} shape${patches.size === 1 ? "" : "s"}`);
    }
    const opts = { start, together: mode === "together" };
    const found = stepPatches(env.all(ed.app), ids, opts);
    if (!found.patches.size) return env.toast("Those shapes already have those steps");
    write(ed, "Step order", (current) => stepPatches(current, ids, opts).patches, { select: ids });
    env.toast(`Steps set on ${found.patches.size} shape${found.patches.size === 1 ? "" : "s"}`);
  };

  return [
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
      id: "step-order", label: "Step order…", keywords: ["reveal", "build", "animation", "appear", "presentation"],
      when: { min: 1 }, hint: "Shows shapes one step at a time", run: stepOrder,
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
  const off = setPresentHook((args) => {
    const out = { ...args, laser: { ...args.laser, length: env.settings?.().laserLength ?? "medium" } };
    if (pending && Date.now() - pending.at < PENDING_MS && !out.timer) out.timer = pending.timer;
    pending = null;
    if (typeof out.onLink !== "function") out.onLink = link;
    const ed = env.editor?.();
    const extras = ed && Array.isArray(args.slides) ? slideExtras(env.all(ed.app), args.slides.length) : null;
    if (extras) out.slides = args.slides.map((s, i) => ({ ...s, ...extras[i] }));
    return out;
  });
  const offClose = env.onEditorClose?.(() => { sorter?.close(); });
  return () => { off(); offClose?.(); sorter?.close(); sorter = null; pending = null; };
}
