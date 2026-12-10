// Marker frame commands: hide the markers or only their titles, turn frames into markers and back, retitle a marker,
// and resize a frame or marker to the screen's shape. A marker is a dashed rectangle with a title that never captures or
// clips anything and never exports; the model and its reasons are in src/model/marker-tools.js.
// Hiding writes opacity 0 into the markers (one undo step) because Excalidraw cannot hide single elements; the two
// settings markerOnlyHidden and markerTitlesHidden mirror the last switch.
import { isFrameLike, replaceById } from "../model/elements.js";
import {
  SCREEN_RATIOS, anyShown, fitPatchesToRatio, framesToMarkers, isMarker, markersToFrames, markersOf, titleOf, titleText, visibilityPatches,
} from "../model/marker-tools.js";

export const id = "markers";
export const group = "Frames";

const last = new Map();

export function commands(env) {
  const stateOf = (ed) => {
    try { return ed.app?.getAppState?.() ?? ed.app?.state ?? {}; } catch { return {}; }
  };
  const remember = (key, value) => {
    try { env.setSetting?.(key, value); } catch { /* the switch still works for this session */ }
  };

  const toggle = (scope, { key, label, none, hidden, shown }) => () => {
    const ed = env.need();
    if (!ed) return;
    const all = env.all(ed.app);
    const probe = visibilityPatches(all, scope, true);
    const hide = anyShown(all, scope);
    if (hide && !probe.size) return env.toast(none);
    if (!hide && !visibilityPatches(all, scope, false).size) return env.toast(scope === "titles" && markersOf(all).length ? "Marker frames are hidden" : none);
    env.apply(ed, label, (current) => replaceById(current, visibilityPatches(current, scope, hide)));
    remember(key, hide);
    env.toast(hide ? hidden : shown);
  };

  const picked = (ed, test) => env.selected(ed.app, { groups: true, boundText: false }).filter((el) => !el.isDeleted && test(el));

  const toMarker = () => {
    const ed = env.need();
    if (!ed) return;
    const frames = picked(ed, (el) => el.type === "frame");
    if (!frames.length) return env.toast("Select a frame first");
    const made = framesToMarkers(env.all(ed.app), frames, { newId: env.newId, measure: env.measure });
    if (!made) return env.toast("Those frames are locked");
    const ids = [...frames.map((f) => f.id).filter((fid) => made.patches.has(fid))];
    env.apply(ed, "Frame to marker", (current) => {
      const again = framesToMarkers(current, current.filter((el) => ids.includes(el.id)), { newId: env.newId, measure: env.measure });
      return again ? replaceById(current, again.patches, again.added) : current;
    }, { select: ids });
  };

  const toFrame = () => {
    const ed = env.need();
    if (!ed) return;
    const markers = picked(ed, isMarker);
    if (!markers.length) return env.toast("Select a marker first");
    const made = markersToFrames(env.all(ed.app), markers);
    if (!made) return env.toast("Those markers are locked");
    const ids = markers.map((m) => m.id).filter((mid) => made.patches.has(mid));
    env.apply(ed, "Marker to frame", (current) => {
      const again = markersToFrames(current, current.filter((el) => ids.includes(el.id)));
      return again ? replaceById(current, again.patches) : current;
    }, { select: ids });
  };

  const retitle = async () => {
    const ed = env.need();
    if (!ed) return;
    const markers = picked(ed, isMarker);
    if (markers.length !== 1) return env.toast("Select one marker first");
    const marker = markers[0];
    const all = env.all(ed.app);
    const title = titleOf(all, marker);
    const prev = last.get("title");
    const values = await env.form({
      title: "Marker title",
      submitLabel: "Set title",
      fields: [{ key: "text", label: "Title", type: "text", value: titleText(title) || prev || "", placeholder: "Words, [[Page]] or ((block))" }],
    });
    if (!values) return;
    const text = String(values.text ?? "").split("\n")[0].trim().slice(0, 200);
    if (!text) return env.toast("Type a title");
    last.set("title", text);
    if (!title) return env.toast("This marker has no title to change");
    const width = Number(env.measure?.(text, title.fontSize || 16));
    if (!Number.isFinite(width)) return env.toast("Could not measure the title");
    env.apply(ed, "Marker title", (current) => replaceById(current, new Map(current.filter((el) => el.id === title.id).map((el) => [el.id, {
      ...el, text, originalText: text, width, version: (el.version || 0) + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now(),
    }]))), { select: [marker.id] });
  };

  const fit = async () => {
    const ed = env.need();
    if (!ed) return;
    const targets = picked(ed, (el) => isFrameLike(el) || isMarker(el));
    if (!targets.length) return env.toast("Select a frame or marker first");
    const prev = last.get("fit") ?? { shape: "screen", mode: "grow" };
    const values = await env.form({
      title: "Fit frame to screen",
      submitLabel: "Fit",
      fields: [
        { key: "shape", label: "Shape", type: "select", value: prev.shape, options: [{ value: "screen", label: "This screen" }, { value: "16:9", label: "16:9" }, { value: "4:3", label: "4:3" }] },
        { key: "mode", label: "Resize", type: "select", value: prev.mode, options: [{ value: "grow", label: "Grow, keep everything inside" }, { value: "shrink", label: "Shrink, show only what is inside" }] },
      ],
    });
    if (!values) return;
    const shape = ["screen", "16:9", "4:3"].includes(values.shape) ? values.shape : "screen";
    const mode = values.mode === "shrink" ? "shrink" : "grow";
    let ratio = SCREEN_RATIOS[shape];
    if (shape === "screen") {
      const s = stateOf(ed);
      ratio = Number(s.width) / Number(s.height);
      if (!(Number.isFinite(ratio) && ratio > 0)) return env.toast("The canvas has no size yet");
    }
    last.set("fit", { shape, mode });
    const all = env.all(ed.app);
    if (!fitPatchesToRatio(all, targets, ratio, mode).size) return env.toast("Already that shape");
    const ids = targets.map((t) => t.id);
    env.apply(ed, "Fit frame to screen", (current) => replaceById(current, fitPatchesToRatio(current, current.filter((el) => ids.includes(el.id)), ratio, mode)), { select: ids });
  };

  return [
    {
      id: "hide-markers",
      label: "Hide marker frames",
      keywords: ["markers", "show", "dashed", "regions", "toggle"],
      when: "any",
      hint: "Hides or shows the dashed marker frames only",
      run: toggle("markers", { key: "markerOnlyHidden", label: "Hide marker frames", none: "No marker frames in this drawing", hidden: "Marker frames hidden", shown: "Marker frames shown" }),
    },
    {
      id: "hide-marker-titles",
      label: "Hide marker titles",
      keywords: ["markers", "names", "labels", "show", "toggle"],
      when: "any",
      hint: "Hides or shows the titles above marker frames",
      run: toggle("titles", { key: "markerTitlesHidden", label: "Hide marker titles", none: "No marker titles in this drawing", hidden: "Marker titles hidden", shown: "Marker titles shown" }),
    },
    { id: "frame-to-marker", label: "Frame to marker", keywords: ["convert", "dashed", "section", "frame"], when: { min: 1, types: ["frame"] }, hint: "Turns a frame into a dashed marker that holds nothing", run: toMarker },
    { id: "marker-to-frame", label: "Marker to frame", keywords: ["convert", "slide", "page", "frame"], when: "any", hint: "Turns a marker into a frame that holds what is inside", run: toFrame },
    { id: "marker-title", label: "Marker title…", keywords: ["marker", "name", "label", "link", "page"], when: "any", hint: "Sets the title; a page or block reference works as a link", run: retitle },
    { id: "fit-frame-screen", label: "Fit frame to screen…", keywords: ["aspect", "16:9", "4:3", "slide", "ratio", "marker"], when: "any", hint: "Matches a frame or marker to the screen's shape", run: fit },
  ];
}
