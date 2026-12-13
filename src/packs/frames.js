// Frame commands: jump between frames, name and number them, fit them to their contents, lay them out in a grid, and the
// frame settings (CMD-046): Excalidraw's global frameRendering switches plus each frame's own in customData.plexusFrame.
// Pure logic lives in src/model/frame-tools.js.
// setup(env) applies the stored global frame rendering to the view when a drawing opens (appState only, never the graph).
import { replaceById } from "../model/elements.js";
import { fuzzyScore } from "../model/fuzzy.js";
import {
  effectiveRendering, emptyFrames, fitPatches, frameChoices, frameSettingsOf, frameSettingsPatch, frameTitle, liveFrames,
  navigableFrames, normalFrameRendering, numberedNames, readingOrder, renamePatches, renderingDiffers, stepFrame, stepStart,
  tidyPatches, zoomPatch,
} from "../model/frame-tools.js";

export const id = "frames";
export const group = "Frames";

const last = new Map();
const MAX_COLUMNS = 50;
const MAX_GAP = 5000;
const RENDERING_KEY = "frameRendering";
let sessionRendering = null; // the global switches chosen this session when the host could not store them

// The global frame rendering: this session's choice, else the stored setting (object or JSON text), else all on.
export function globalRendering(env) {
  if (sessionRendering) return sessionRendering;
  let raw = null;
  try { raw = env.settings?.()?.[RENDERING_KEY] ?? null; } catch { raw = null; }
  if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { raw = null; } }
  return normalFrameRendering(raw);
}

export function resetFrameRendering() { sessionRendering = null; }

// Sets appState.frameRendering when it differs; view only, no undo step.
function showRendering(env, ed, rendering) {
  let state = {};
  try { state = ed.app?.getAppState?.() ?? ed.app?.state ?? {}; } catch { state = {}; }
  if (renderingDiffers(state, rendering)) env.setAppState(ed, { frameRendering: { ...rendering } });
}

export function commands(env) {
  const stateOf = (ed) => {
    try { return ed.app?.getAppState?.() ?? ed.app?.state ?? {}; } catch { return {}; }
  };
  const idSet = (app) => {
    const ids = env.selectedIds(app) ?? [];
    return new Set(Array.isArray(ids) ? ids : ids instanceof Set ? [...ids] : Object.keys(ids));
  };
  const frames = (ed) => liveFrames(env.live(ed.app));
  const navFrames = (ed) => navigableFrames(frames(ed));
  const selectedFrames = (ed) => {
    const ids = idSet(ed.app);
    return readingOrder(frames(ed).filter((f) => ids.has(f.id)));
  };
  const show = (ed, frame) => {
    const patch = zoomPatch(frame, stateOf(ed));
    if (!patch) return env.toast("The canvas has no size yet");
    env.setAppState(ed, patch);
    env.select(ed, [frame.id]);
    showRendering(env, ed, effectiveRendering(globalRendering(env), frame));
  };
  const noFrames = () => env.toast("No frames in this drawing");
  const step = (dir) => () => {
    const ed = env.need();
    if (!ed) return;
    const ordered = readingOrder(navFrames(ed));
    if (!ordered.length) return noFrames();
    const next = stepFrame(ordered, stepStart(ordered, idSet(ed.app), stateOf(ed), dir), dir);
    if (next) show(ed, next);
  };
  const ranged = (value, min, max, what) => {
    const n = Number(value);
    if (value === "" || value == null || !Number.isFinite(n) || n < min || n > max) { env.toast(`${what} must be between ${min} and ${max}`); return null; }
    return n;
  };

  return [
    {
      id: "go",
      label: "Go to frame…",
      keywords: ["jump", "navigate", "slide", "scroll"],
      when: "any",
      hint: "Scrolls and zooms to the frame you pick",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const choices = frameChoices(navFrames(ed));
        if (!choices.length) return noFrames();
        const item = await env.pick({ title: "Go to frame", items: choices.map((c) => ({ id: c.id, label: c.label })), match: fuzzyScore });
        const hit = item && choices.find((c) => c.id === item.id);
        if (hit) show(ed, hit.frame);
      },
    },
    { id: "next", label: "Next frame", keywords: ["forward", "following", "slide"], when: "any", hint: "Moves to the next frame in reading order", run: step(1) },
    { id: "prev", label: "Previous frame", keywords: ["back", "before", "slide"], when: "any", hint: "Moves to the frame before this one", run: step(-1) },
    {
      id: "rename",
      label: "Rename frame…",
      keywords: ["name", "title", "label"],
      when: { min: 1, max: 1, types: ["frame"] },
      hint: "Changes the name shown on the frame",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const picked = selectedFrames(ed);
        if (picked.length !== 1) return env.toast("Select one frame first");
        const [frame] = picked;
        if (frame.locked) return env.toast("That frame is locked");
        const values = await env.form({
          title: "Rename frame",
          submitLabel: "Rename",
          fields: [{ key: "name", label: "Name", type: "text", value: frameTitle(frame) }],
        });
        if (!values) return;
        const name = String(values.name ?? "").trim().slice(0, 200) || null;
        env.apply(ed, "Rename frame", (current) => replaceById(current, renamePatches(current, new Map([[frame.id, name]]))), { select: [frame.id] });
      },
    },
    {
      id: "number",
      label: "Number frames…",
      keywords: ["order", "renumber", "sequence", "slides"],
      when: "any",
      hint: "Numbers frames in reading order, with a prefix if you like",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const all = readingOrder(frames(ed));
        if (!all.length) return noFrames();
        const chosen = selectedFrames(ed);
        const target = chosen.length >= 2 ? chosen : all;
        const prev = last.get("number") ?? {};
        const values = await env.form({
          title: "Number frames",
          submitLabel: "Number",
          fields: [
            { key: "prefix", label: "Prefix (optional)", type: "text", value: prev.prefix ?? "" },
            { key: "start", label: "Start at", type: "number", value: prev.start ?? 1, min: -100000, max: 100000, step: 1 },
          ],
        });
        if (!values) return;
        const start = ranged(values.start, -100000, 100000, "Start");
        if (start === null) return;
        const prefix = String(values.prefix ?? "").slice(0, 100);
        last.set("number", { prefix, start });
        const names = numberedNames(target, prefix, start);
        env.apply(ed, "Number frames", (current) => replaceById(current, renamePatches(current, names)), { select: target.map((f) => f.id) });
      },
    },
    {
      id: "fit",
      label: "Fit frame to contents…",
      keywords: ["wrap", "resize", "shrink", "padding"],
      when: { min: 1, types: ["frame"] },
      hint: "Resizes frames to wrap what is inside them",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const picked = selectedFrames(ed);
        if (!picked.length) return env.toast("Select a frame first");
        const prev = last.get("fit") ?? {};
        const values = await env.form({
          title: "Fit frame to contents",
          submitLabel: "Fit",
          fields: [{ key: "padding", label: "Padding (px)", type: "number", value: prev.padding ?? 24, min: 0, max: 1000, step: 1 }],
        });
        if (!values) return;
        const padding = ranged(values.padding, 0, 1000, "Padding");
        if (padding === null) return;
        last.set("fit", { padding });
        const preview = fitPatches(env.all(ed.app), picked, padding);
        if (!preview.changed.size) return env.toast(preview.skipped ? "Those frames have no contents" : "Nothing to fit");
        env.apply(ed, "Fit frame to contents", (current) => replaceById(current, fitPatches(current, picked, padding).changed), { select: [...preview.changed.keys()] });
        if (preview.skipped) env.toast(`${preview.skipped} empty ${preview.skipped === 1 ? "frame" : "frames"} skipped`);
      },
    },
    {
      id: "tidy",
      label: "Frames in a grid…",
      keywords: ["arrange", "layout", "tidy", "columns", "slides"],
      when: "any",
      hint: "Lays the frames out in rows and columns",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const all = readingOrder(frames(ed));
        if (!all.length) return noFrames();
        const chosen = selectedFrames(ed);
        const target = chosen.length >= 2 ? chosen : all;
        const prev = last.get("tidy") ?? {};
        const values = await env.form({
          title: "Frames in a grid",
          submitLabel: "Arrange",
          fields: [
            { key: "columns", label: "Columns", type: "number", value: prev.columns ?? 3, min: 1, max: MAX_COLUMNS, step: 1 },
            { key: "gap", label: "Gap (px)", type: "number", value: prev.gap ?? 80, min: 0, max: MAX_GAP, step: 5 },
          ],
        });
        if (!values) return;
        const columns = ranged(values.columns, 1, MAX_COLUMNS, "Columns");
        if (columns === null) return;
        const gap = ranged(values.gap, 0, MAX_GAP, "Gap");
        if (gap === null) return;
        last.set("tidy", { columns: Math.trunc(columns), gap });
        if (!tidyPatches(env.all(ed.app), target, columns, gap).size) return env.toast("The frames are already in place");
        const ids = new Set(target.map((f) => f.id));
        env.apply(ed, "Frames in a grid", (current) =>
          replaceById(current, tidyPatches(current, readingOrder(liveFrames(current).filter((f) => ids.has(f.id))), columns, gap)), { select: [...ids] });
      },
    },
    {
      id: "settings",
      label: "Frame settings…",
      keywords: ["frame", "render", "outline", "clip", "label", "name", "hide", "show", "visibility"],
      when: "any",
      hint: "Names, outlines and clipping for frames, one or all",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        const picked = selectedFrames(ed).filter((f) => !f.locked);
        const g = globalRendering(env);
        const one = picked.length === 1 ? picked[0] : null;
        const s = picked.length ? frameSettingsOf(picked[0]) : null;
        const fields = [];
        if (one) fields.push({ key: "name", label: "Name", type: "text", value: frameTitle(one) });
        if (s) {
          const what = picked.length === 1 ? "This frame" : `These ${picked.length} frames`;
          fields.push(
            { key: "enabled", label: `${what}: act as a frame`, type: "checkbox", value: s.enabled, hint: "Off leaves it out of frame navigation and drawing" },
            { key: "showName", label: `${what}: show the name`, type: "checkbox", value: s.showName },
            { key: "showOutline", label: `${what}: show the outline`, type: "checkbox", value: s.showOutline },
            { key: "clip", label: `${what}: clip what sticks out`, type: "checkbox", value: s.clip },
          );
        }
        fields.push(
          { key: "gEnabled", label: "All frames: draw frames", type: "checkbox", value: g.enabled },
          { key: "gName", label: "All frames: show names", type: "checkbox", value: g.name },
          { key: "gOutline", label: "All frames: show outlines", type: "checkbox", value: g.outline },
          { key: "gClip", label: "All frames: clip contents", type: "checkbox", value: g.clip },
        );
        const values = await env.form({ title: "Frame settings", submitLabel: "Apply", fields });
        if (!values) return;
        const nextGlobal = normalFrameRendering({ enabled: !!values.gEnabled, name: !!values.gName, outline: !!values.gOutline, clip: !!values.gClip });
        let saved = true;
        if (renderingDiffers({ frameRendering: g }, nextGlobal)) {
          saved = false;
          try { saved = (await env.setSetting?.(RENDERING_KEY, { ...nextGlobal })) === true; } catch { saved = false; }
          sessionRendering = saved ? null : nextGlobal;
        }
        if (picked.length) {
          const ids = new Set(picked.map((f) => f.id));
          const spec = {
            enabled: !!values.enabled, showName: !!values.showName, showOutline: !!values.showOutline, clip: !!values.clip,
            ...(one ? { name: String(values.name ?? "") } : {}),
          };
          const preview = picked.map((f) => frameSettingsPatch(f, spec)).filter(Boolean);
          if (preview.length) {
            env.apply(ed, "Frame settings", (current) => replaceById(current, new Map(liveFrames(current)
              .filter((f) => ids.has(f.id)).map((f) => [f.id, frameSettingsPatch(f, spec)]).filter(([, el]) => el))), { select: [...ids] });
          }
        }
        const focus = one ? { ...one, customData: { ...(one.customData ?? {}), plexusFrame: { enabled: !!values.enabled, showName: !!values.showName, showOutline: !!values.showOutline, clip: !!values.clip } } } : null;
        showRendering(env, ed, effectiveRendering(nextGlobal, focus));
        if (!saved) env.toast("Frame drawing changed until Roam reloads");
      },
    },
    {
      id: "select-empty",
      label: "Select empty frames",
      keywords: ["unused", "blank", "no contents"],
      when: "any",
      hint: "Selects every frame that has nothing in it",
      run: () => {
        const ed = env.need();
        if (!ed) return;
        if (!frames(ed).length) return noFrames();
        const empty = emptyFrames(env.live(ed.app));
        if (!empty.length) return env.toast("Every frame has contents");
        env.select(ed, empty.map((f) => f.id));
      },
    },
  ];
}

export function setup(env) {
  const off = env.onEditorOpen?.((ed) => {
    const g = globalRendering(env);
    if (g.enabled && g.name && g.outline && g.clip && !sessionRendering) return;
    showRendering(env, ed, g);
  });
  return () => { if (typeof off === "function") off(); };
}
