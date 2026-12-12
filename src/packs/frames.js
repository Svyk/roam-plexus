// Frame commands: jump between frames, name and number them, fit them to their contents, lay them out in a grid.
// Pure logic lives in src/model/frame-tools.js.
import { replaceById } from "../model/elements.js";
import { fuzzyScore } from "../model/fuzzy.js";
import {
  emptyFrames, fitPatches, frameChoices, liveFrames, numberedNames, readingOrder, renamePatches, stepFrame, stepStart,
  tidyPatches, zoomPatch,
} from "../model/frame-tools.js";

export const id = "frames";
export const group = "Frames";

const last = new Map();
const MAX_COLUMNS = 50;
const MAX_GAP = 5000;

export function commands(env) {
  const stateOf = (ed) => {
    try { return ed.app?.getAppState?.() ?? ed.app?.state ?? {}; } catch { return {}; }
  };
  const idSet = (app) => {
    const ids = env.selectedIds(app) ?? [];
    return new Set(Array.isArray(ids) ? ids : ids instanceof Set ? [...ids] : Object.keys(ids));
  };
  const frames = (ed) => liveFrames(env.live(ed.app));
  const selectedFrames = (ed) => {
    const ids = idSet(ed.app);
    return readingOrder(frames(ed).filter((f) => ids.has(f.id)));
  };
  const show = (ed, frame) => {
    const patch = zoomPatch(frame, stateOf(ed));
    if (!patch) return env.toast("The canvas has no size yet");
    env.setAppState(ed, patch);
    env.select(ed, [frame.id]);
  };
  const noFrames = () => env.toast("No frames in this drawing");
  const step = (dir) => () => {
    const ed = env.need();
    if (!ed) return;
    const ordered = readingOrder(frames(ed));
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
        const choices = frameChoices(frames(ed));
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
          fields: [{ key: "name", label: "Name", type: "text", value: String(frame.name ?? "") }],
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
