// Per-drawing options (thumbnail frame, open mode, export defaults) stored as attribute blocks under the drawing's
// `roam/meta::` child, plus image export with those options and importing a scene back out of an exported image.
// Only an explicit command writes the graph. Opening or reading a drawing never does. The one exception is the
// `thumbRename: always` setting, which follows a frame the user renamed when the editor closes.
import { META_STRING, THUMB_ANCHORS, planMany, readDrawingOptions, rememberThumbnail, renameAction, resolveThumbnail, thumbMemory, thumbnailValue } from "../model/drawing-options.js";
import {
  EXPORT_DEFAULTS, clearExportChanges, exportAppState, exportFields, fixedSizeSvg, hasSavedExport, exportOptionChanges, mergeExport, normalizeBoxRect, parseExportDefaults, pngWithScene,
  readChoice, readSceneFromImage, serializeExportDefaults, svgWithScene,
} from "../model/export-tools.js";
import { exportBounds, sceneToViewport, viewportToScene } from "../model/scene.js";
import { importElements } from "../model/import-scene.js";
import { sceneDocument } from "../model/carry.js";
import { markerPoints, sceneMap, svgWithBacks, wrapPlain } from "../model/back-export.js";
import { exportBacks } from "../model/back-text.js";
import { flipBackOf } from "../model/flip-draw.js";
import { withoutMarkerIds } from "../model/marker-tools.js";
import { createExportDialog } from "../view/export-dialog.js";
import { downloadBlob, pickImageFile, svgToPngBlob } from "../view/export-render.js";
import { startSnipTool } from "../view/snip-tool.js";

export const id = "options";
export const group = "Drawing options";

const lastExport = { value: null };
// The last box drawn for "Export an area", per drawing, for this session only.
const exportBoxes = new Map();
const dialogs = new WeakMap();
const asked = new Set();

const MODE_LABELS = { edit: "Edit", view: "View only", zen: "Zen" };
const ANCHOR_LABELS = {
  center: "Center", "top-left": "Top left", top: "Top", "top-right": "Top right", left: "Left", right: "Right",
  "bottom-left": "Bottom left", bottom: "Bottom", "bottom-right": "Bottom right",
};

const framesOf = (env, ed) => env.live(ed.app).filter((el) => el.type === "frame");

function readState(env, uid) {
  try { return readDrawingOptions((u) => env.host.pullBlock(u), uid, { nested: true }); } catch (error) { console.warn("[plexus] options read failed", error); return null; }
}

// Runs the plan from planMany. "$meta" stands for the roam/meta:: block an earlier step made.
export async function execute(env, drawingUid, steps) {
  let metaUid = null;
  for (const step of steps) {
    if (step.action === "create-meta") {
      metaUid = await env.host.createBlock({ parentUid: drawingUid, order: "last", string: META_STRING, open: false });
      await env.host.createBlock({ parentUid: metaUid, order: "last", string: step.child });
    } else if (step.action === "create") {
      await env.host.createBlock({ parentUid: step.parentUid === "$meta" ? metaUid : step.parentUid, order: "last", string: step.string });
    } else if (step.action === "update") {
      await env.api.data.block.update({ block: { uid: step.uid, string: step.string } });
    } else if (step.action === "delete") {
      for (const uid of step.uids) await env.host.deleteBlock(uid);
    } else if (step.action === "delete-meta") {
      await env.host.deleteBlock(step.uid);
    }
  }
}

// Plans and writes changes ({ key: value | null }). Returns "saved", "same" or null (refused or failed, toasted).
async function save(env, ed, state, changes) {
  const { steps, refused } = planMany(state, changes);
  if (refused.length) { env.toast(refused[0].reason, refused[0].nested ? { kind: "error" } : undefined); return null; }
  if (!steps.length) return "same";
  try {
    await execute(env, ed.drawingUid, steps);
    return "saved";
  } catch (error) {
    console.warn("[plexus] options write failed", error);
    env.toast("Could not save the options", { kind: "error" });
    return null;
  }
}

export function wantedMode(env, state) {
  const own = state?.options?.mode;
  const setting = String(env.settings?.().openMode ?? "edit");
  const mode = own ?? (["view", "zen"].includes(setting) ? setting : "edit");
  return { own, mode, wanted: mode !== "edit" || own === "edit" };
}

const inMode = (mode, st) => (mode === "view" ? !!st.viewModeEnabled : mode === "zen" ? !!st.zenModeEnabled : !st.viewModeEnabled && !st.zenModeEnabled);

// Excalidraw sets its state from the scene it finishes loading, which undoes a mode applied at open. This applies the
// mode again, never more than twice, in two checks (next frame and about 250 ms later) that start once loading is
// done (isLoading false). If the editor is still loading, it polls every 50 ms for up to 5 s first. Each check only
// acts when the app is not in the wanted mode at that moment, and everything stops when the editor closes or another
// drawing becomes the active one. Returns a cancel function; nothing stays scheduled after the checks.
// onLoaded, when given, runs once at the moment loading is done (and only while this editor is still the active one),
// so the same wait serves other work that needs the loaded scene.
export function keepOpenMode(env, ed, state, { onLoaded } = {}) {
  const { mode, wanted } = wantedMode(env, state);
  if ((!wanted && typeof onLoaded !== "function") || !ed?.app) return () => {};
  const win = env.win;
  const timer = (fn, ms) => {
    const set = win?.setTimeout ? win.setTimeout.bind(win) : setTimeout;
    const clear = win?.clearTimeout ? win.clearTimeout.bind(win) : clearTimeout;
    const id = set(fn, ms);
    return () => clear(id);
  };
  const frame = (fn) => {
    if (win?.requestAnimationFrame) {
      const id = win.requestAnimationFrame(fn);
      return () => win.cancelAnimationFrame?.(id);
    }
    return timer(fn, 16);
  };
  let cancelStep = () => {};
  let dead = false;
  let fixes = 0;
  const alive = () => {
    if (dead) return false;
    if (typeof env.editor === "function") {
      const cur = env.editor();
      if (!cur || cur.app !== ed.app) { dead = true; return false; }
    }
    return true;
  };
  const check = () => {
    if (!alive()) return;
    if (fixes < 2 && !inMode(mode, ed.app.state ?? {})) {
      fixes += 1;
      applyOpenMode(env, ed, state);
    }
  };
  const afterLoad = () => {
    if (typeof onLoaded === "function" && alive()) {
      try { onLoaded(); } catch (error) { console.warn("[plexus] options loaded step failed", error); }
    }
    if (!wanted) return;
    cancelStep = frame(() => {
      if (!alive()) return;
      check();
      cancelStep = timer(() => { cancelStep = () => {}; check(); }, 250);
    });
  };
  const waitLoad = (left) => {
    if (!alive()) return;
    if (ed.app.state?.isLoading !== true || left <= 0) return afterLoad();
    cancelStep = timer(() => waitLoad(left - 1), 50);
  };
  waitLoad(100);
  return () => { dead = true; cancelStep(); };
}

export function applyOpenMode(env, ed, state) {
  const { own, mode } = wantedMode(env, state);
  const now = ed.app?.state ?? {};
  if (mode === "view") return env.setAppState(ed, { viewModeEnabled: true, zenModeEnabled: false });
  if (mode === "zen") return env.setAppState(ed, { zenModeEnabled: true, viewModeEnabled: false });
  if (own === "edit" && (now.viewModeEnabled || now.zenModeEnabled)) return env.setAppState(ed, { viewModeEnabled: false, zenModeEnabled: false });
  return false;
}

const frameList = (app) => (app.getSceneElementsIncludingDeleted?.() ?? []).filter((el) => el && !el.isDeleted && el.type === "frame");

// `closingFrames` are the frames read while the editor was still live (env.onEditorClosing); without them the scene is read now.
export async function handleClose(env, drawingUid, app, closingFrames) {
  const entry = thumbMemory.get(drawingUid);
  if (!app || !entry) return null;
  let frames = [];
  if (Array.isArray(closingFrames)) frames = closingFrames;
  else { try { frames = frameList(app); } catch { return null; } }
  const state = readState(env, drawingUid);
  const value = state?.options?.thumbnail;
  if (!value || value !== entry.value) return null;
  const act = renameAction(resolveThumbnail(value, frames, entry), frames, String(env.settings?.().thumbRename ?? "always"));
  if (!act || act.policy === "never") return null;
  if (act.policy === "ask") {
    if (asked.has(drawingUid) || env.scripted?.()) return null;
    asked.add(drawingUid);
    const name = String(act.frame.name ?? "").trim() || "the renamed frame";
    const got = await env.form({ title: "Thumbnail frame renamed", fields: [{ key: "follow", type: "checkbox", label: `Use "${name}" as the thumbnail name`, value: true }], submitLabel: "Update" });
    if (!got?.follow) return null;
  }
  const fresh = readState(env, drawingUid);
  if (!fresh || fresh.options.thumbnail !== value) return null;
  const result = await save(env, { drawingUid }, fresh, { thumbnail: act.value });
  if (result === "saved") rememberThumbnail(drawingUid, act.value, act.frame.id);
  return result;
}

export function setup(env) {
  const opened = new Map();
  const keeping = new Map();
  const closingFrames = new Map();
  const offOpen = env.onEditorOpen?.((ed) => {
    try {
      const uid = ed?.drawingUid;
      if (!uid) return;
      const state = readState(env, uid);
      if (!state) return;
      opened.set(uid, ed.app);
      closingFrames.delete(uid);
      const value = state.options.thumbnail;
      keeping.get(uid)?.();
      applyOpenMode(env, ed, state);
      keeping.set(uid, keepOpenMode(env, ed, state, {
        onLoaded: value ? () => {
          const found = resolveThumbnail(value, framesOf(env, ed), thumbMemory.get(uid));
          if (found && !found.renamed) rememberThumbnail(uid, value, found.frame.id);
        } : undefined,
      }));
    } catch (error) { console.warn("[plexus] options open failed", error); }
  });
  const offClosing = env.onEditorClosing?.((ed) => {
    try {
      const uid = ed?.drawingUid;
      if (uid && opened.has(uid) && thumbMemory.has(uid)) closingFrames.set(uid, frameList(ed.app));
    } catch (error) { console.warn("[plexus] options closing failed", error); }
  });
  const offClose = env.onEditorClose?.((info) => {
    const uid = info?.drawingUid;
    const app = opened.get(uid);
    const frames = closingFrames.get(uid);
    opened.delete(uid);
    closingFrames.delete(uid);
    keeping.get(uid)?.();
    keeping.delete(uid);
    Promise.resolve(handleClose(env, uid, app, frames)).catch((error) => console.warn("[plexus] thumbnail rename failed", error));
  });
  return () => {
    try { offOpen?.(); } catch { /* already gone */ }
    try { offClosing?.(); } catch { /* already gone */ }
    try { offClose?.(); } catch { /* already gone */ }
    closingFrames.clear();
    opened.clear();
    for (const stop of keeping.values()) stop();
    keeping.clear();
  };
}

// The exported svg with numbered markers on the cards that have a back and a Notes panel below. Any failure leaves the svg as it was.
export function withBacks(env, ed, svg, choice, { ids, rect = null, live }) {
  try {
    const idSet = new Set(ids);
    const elements = live.filter((el) => idSet.has(el.id));
    const st = ed.app.state ?? {};
    const backs = exportBacks({
      elements, drawingUid: ed.drawingUid, mode: flipBackOf(env.settings?.()?.flipBack),
      pull: (uid) => env.host?.pullBlock?.(uid) ?? null,
    });
    if (!backs.any) return svg;
    const pad = Number.isFinite(choice.padding) ? choice.padding : 10;
    let map = null;
    if (rect) map = sceneMap(svg, { x: rect.x - pad, y: rect.y - pad }, rect.width + 2 * pad);
    else {
      const b = exportBounds(elements, st);
      if (b) map = sceneMap(svg, { x: b[0] - pad, y: b[1] - pad }, b[2] - b[0] + 2 * pad);
    }
    const api = env.plexus?.();
    const wrap = typeof api?.wrapText === "function"
      ? (text, w, size) => {
        try { return String(api.wrapText(text, Math.max(40, w * 0.92), { fontSize: size, fontFamily: 2 })).split("\n"); } catch { return wrapPlain(text, Math.max(8, Math.floor(w / (size * 0.55)))); }
      }
      : null;
    const dark = choice.theme === "dark" || (choice.theme === "follow" && st.theme === "dark");
    return svgWithBacks(svg, backs, { markers: markerPoints(backs.cards, elements, ids), map, dark, wrap });
  } catch (error) {
    console.warn("[plexus] export backs failed", error);
    return svg;
  }
}

const fileName = (choice) => `drawing.${choice.format === "svg" ? "svg" : "png"}`;

// One export, start to finish. choice comes from readChoice (or the quick commands).
export async function runExport(env, ed, choice) {
  const win = env.win;
  const live = env.live(ed.app);
  const selected = env.selectedIds(ed.app);
  // Marker frames and their titles never export; what is inside them does.
  let rect = null;
  if (choice.area === "frame") {
    const f = live.find((el) => el.id === choice.frameId && (el.type === "frame" || el.type === "magicframe"));
    if (!f) { env.toast("That frame is gone"); return null; }
    rect = { x: f.x, y: f.y, width: f.width, height: f.height };
  } else if (choice.area === "box") {
    rect = normalizeBoxRect(choice.box);
    if (!rect) { env.toast("Draw a box first"); return null; }
  }
  const ids = withoutMarkerIds(live, !rect && choice.scope === "selection" && selected.length ? selected : live.map((el) => el.id));
  if (!ids.length) { env.toast("Nothing to export"); return null; }
  const scene = env.plexus()?.scene?.(ed.drawingUid);
  if (!scene?.exportSvg) { env.toast("Export is not available here", { kind: "error" }); return null; }
  const st = ed.app.state ?? {};
  const prev = {
    exportBackground: st.exportBackground ?? true,
    exportWithDarkMode: st.exportWithDarkMode ?? false,
    exportEmbedScene: st.exportEmbedScene ?? false,
    exportPadding: st.exportPadding ?? 10,
  };
  let svg = null;
  env.setAppState(ed, exportAppState(choice, { dark: st.theme === "dark" }));
  let failure = null;
  try { svg = await (rect ? scene.exportSvg(ids, { rect, margin: choice.padding }) : scene.exportSvg(ids)); }
  catch (error) { failure = error; console.warn("[plexus] export failed", error); }
  finally { env.setAppState(ed, prev); }
  if (!svg && /^Nothing in that area/.test(String(failure?.message ?? ""))) { env.toast("Nothing in that area"); return null; }
  if (!svg) { env.toast("Could not export", { kind: "error" }); return null; }
  if (choice.backs) svg = withBacks(env, ed, svg, choice, { ids, rect, live });
  if (choice.fixed) svg = fixedSizeSvg(svg, choice.fixed, choice.background === "transparent" ? null : (exportAppState(choice, { dark: st.theme === "dark" }).exportWithDarkMode ? "#121212" : "#ffffff"));
  const json = choice.scene ? JSON.stringify(sceneDocument({ elements: live, appState: ed.app.state, files: ed.app.files ?? ed.app.getFiles?.() ?? {} })) : null;
  let blob;
  const name = fileName(choice);
  if (choice.format === "svg") {
    blob = new win.Blob([json ? svgWithScene(svg, json) : svg], { type: "image/svg+xml" });
  } else {
    const png = await svgToPngBlob(win, svg, choice.fixed ? 1 : choice.scale);
    if (!png) { env.toast("Could not export", { kind: "error" }); return null; }
    blob = png;
    if (json) {
      const bytes = pngWithScene(new Uint8Array(await png.arrayBuffer()), json);
      if (bytes) blob = new win.Blob([bytes], { type: "image/png" });
    }
  }
  if (choice.output === "download") {
    if (env.scripted()) { env.toast(`Would download ${name}`); return "download"; }
    if (!downloadBlob(win, blob, name)) { env.toast("The download was blocked", { kind: "error" }); return null; }
    env.toast(`Downloaded ${name}`);
    return "download";
  }
  if (choice.output === "copy") {
    if (env.scripted()) { env.toast(`Would copy the ${choice.format.toUpperCase()}`); return "copy"; }
    try {
      const clip = win.navigator.clipboard;
      if (choice.format === "svg") await clip.writeText(await blob.text());
      else await clip.write([new win.ClipboardItem({ "image/png": blob })]);
    } catch (error) {
      console.warn("[plexus] export copy failed", error);
      env.toast("Clipboard access was blocked", { kind: "error" });
      return null;
    }
    env.toast(`Copied the ${choice.format.toUpperCase()}`);
    return "copy";
  }
  try {
    const file = new win.File([blob], name, { type: blob.type });
    const res = await env.api.file.upload({ file });
    const raw = typeof res === "string" ? res : res?.url ?? "";
    const md = /^!\[[^\]]*\]\(([^)]+)\)$/.exec(String(raw).trim());
    const href = md ? md[1] : String(raw).trim();
    if (!href) throw new Error("[plexus] upload returned nothing");
    await env.host.createBlock({ parentUid: ed.drawingUid, order: "last", string: `![drawing](${href})` });
  } catch (error) {
    console.warn("[plexus] export insert failed", error);
    env.toast("Could not insert the file", { kind: "error" });
    return null;
  }
  env.toast(choice.format === "svg" ? "SVG inserted as a block" : "Image inserted as a block");
  return "insert";
}

const globalDefaults = (env) => {
  try { return parseExportDefaults(env.settings?.()?.exportDefaults); } catch { return {}; }
};

async function finishExport(env, ed, choice, { hadSaved = false } = {}) {
  lastExport.value = { area: choice.area, scope: choice.scope, format: choice.format, background: choice.background, theme: choice.theme, padding: choice.padding, scale: choice.scale, scene: choice.scene };
  if (choice.area === "box" && choice.box) exportBoxes.set(ed.drawingUid, choice.box);
  const result = await runExport(env, ed, choice);
  // The last values used become the default for drawings that have none of their own (a setting, not the graph).
  if (result && typeof env.setSetting === "function") {
    try { await env.setSetting("exportDefaults", serializeExportDefaults(lastExport.value)); } catch (error) { console.warn("[plexus] export defaults not saved", error); }
  }
  if (result && choice.remember) {
    const state = readState(env, ed.drawingUid);
    if (state && (await save(env, ed, state, exportOptionChanges(choice))) === "saved") env.toast("Export options saved for this drawing");
  } else if (result && hadSaved && !choice.remember) {
    const state = readState(env, ed.drawingUid);
    if (state && (await save(env, ed, state, clearExportChanges())) === "saved") env.toast("Export options cleared for this drawing");
  }
  return result;
}

const quickChoice = (env, ed, state, format, output) => ({
  ...mergeExport(state?.options, lastExport.value, { ...EXPORT_DEFAULTS, ...globalDefaults(env) }),
  area: env.selectedIds(ed.app).length ? "selection" : "all",
  scope: env.selectedIds(ed.app).length ? "selection" : "all",
  format,
  output,
  remember: false,
  ...(env.settings?.()?.exportBacks === true ? { backs: true } : {}),
});

const needDrawing = (env) => {
  const ed = env.need();
  if (!ed) return null;
  const state = readState(env, ed.drawingUid);
  if (!state) { env.toast("Could not read the drawing", { kind: "error" }); return null; }
  return { ed, state };
};

// The scene size of an export area, without padding: { w, h } or null.
function areaSize(env, ed, { area, frameId, box }) {
  const live = env.live(ed.app);
  if (area === "box") { const b = normalizeBoxRect(box); return b ? { w: b.width, h: b.height } : null; }
  if (area === "frame") {
    const f = live.find((el) => el.id === frameId);
    return f ? { w: Math.abs(f.width), h: Math.abs(f.height) } : null;
  }
  const picked = area === "selection" ? new Set(env.selectedIds(ed.app)) : null;
  const ids = new Set(withoutMarkerIds(live, live.filter((el) => !picked || picked.has(el.id)).map((el) => el.id)));
  const b = exportBounds(live.filter((el) => ids.has(el.id)), ed.app.state);
  return b ? { w: b[2] - b[0], h: b[3] - b[1] } : null;
}

// Drag a box on the canvas (the Snip tool), then reopen the export dialog with that box. Resolves the box or null.
async function drawExportBox(env, ed) {
  const app = ed.app;
  const st = app.state ?? {};
  const zoom = (typeof st.zoom === "number" ? st.zoom : st.zoom?.value) || 1;
  const area = { left: st.offsetLeft || 0, top: st.offsetTop || 0, width: st.width || 0, height: st.height || 0 };
  const handle = startSnipTool({
    doc: env.doc, area,
    toScene: (x, y) => viewportToScene({ x, y, appState: app.state }),
    toScreen: (x, y) => sceneToViewport({ x, y, appState: app.state }),
    unitsPerPx: 1 / zoom,
    hint: "Drag the area to export · Shift square · Space move · Esc cancel",
  });
  const r = await handle.promise;
  if (!r || env.editor?.()?.app !== app) return null;
  return normalizeBoxRect({ x: Math.min(r.x1, r.x2), y: Math.min(r.y1, r.y2), width: Math.abs(r.x2 - r.x1), height: Math.abs(r.y2 - r.y1) });
}

// "Export drawing…": the form (or full dialog) starts from this drawing's saved export options, then the last values
// used, then the remembered defaults. The core command of that name runs this, so there is one export path.
export async function exportWithOptions(env, { draft = null, box = null } = {}) {
  const got = needDrawing(env);
  if (!got) return;
  const { ed, state } = got;
  const hasSelection = env.selectedIds(ed.app).length > 0;
  const frames = framesOf(env, ed).map((f) => ({ id: f.id, name: f.name }));
  const activeBox = normalizeBoxRect(box) ?? normalizeBoxRect(exportBoxes.get(ed.drawingUid));
  const merged = mergeExport(state.options, lastExport.value, { ...EXPORT_DEFAULTS, ...globalDefaults(env) });
  let area = merged.area;
  if (hasSelection && area !== "frame" && area !== "box") area = "selection";
  const initial = draft ? { ...merged, ...draft } : { ...merged, area, scope: area === "selection" ? "selection" : "all" };
  if (initial.backs === undefined) initial.backs = env.settings?.()?.exportBacks === true;
  const dpr = Number(env.win?.devicePixelRatio) || 1;
  const hadSaved = hasSavedExport(state.options);
  if (env.scripted()) {
    const form = await env.form({ title: "Export", fields: exportFields(initial, { hasSelection, frames, box: activeBox, withOutput: true, dpr, saved: hadSaved }), submitLabel: "Export" });
    if (!form) return;
    const parsed = readChoice(form, { hasSelection, frames, box: activeBox, dpr });
    if (parsed.error) return env.toast(parsed.error);
    return finishExport(env, ed, parsed.choice, { hadSaved });
  }
  let dialog = dialogs.get(env.doc);
  if (!dialog) { dialog = createExportDialog({ doc: env.doc }); dialogs.set(env.doc, dialog); }
  dialog.open({
    hasSelection,
    frames,
    box: activeBox,
    dpr,
    sceneSizeFor: (spec) => { try { return areaSize(env, ed, spec); } catch { return null; } },
    onDrawBox: (values) => {
      Promise.resolve(drawExportBox(env, ed)).then((drawn) => {
        if (drawn) exportBoxes.set(ed.drawingUid, drawn);
        return exportWithOptions(env, { draft: { ...values, area: drawn || activeBox ? "box" : "all" }, box: drawn ?? activeBox });
      }).catch((error) => console.warn("[plexus] export box failed", error));
    },
    fields: exportFields(initial, { hasSelection, frames, box: activeBox, dpr, saved: hadSaved }),
    onSubmit: (choice) => { Promise.resolve(finishExport(env, ed, choice, { hadSaved })).catch((error) => console.warn("[plexus] export failed", error)); },
  });
}

export function commands(env) {
  const need = () => needDrawing(env);

  const setThumbnail = async (ed, state, frame, frames) => {
    const value = thumbnailValue(frame, frames);
    const result = await save(env, ed, state, { thumbnail: value });
    if (!result) return;
    rememberThumbnail(ed.drawingUid, value, frame.id);
    env.select(ed, [frame.id]);
    env.toast(result === "same" ? "Already the thumbnail" : `Thumbnail set to ${String(frame.name ?? "").trim() || "the frame"}`);
  };

  return [
    {
      id: "options",
      label: "Drawing options…",
      keywords: ["thumbnail", "open mode", "export defaults", "attributes", "settings for this drawing"],
      when: "any",
      hint: "Thumbnail, open mode and export defaults for this drawing",
      run: async () => {
        const got = need();
        if (!got) return;
        const { ed, state } = got;
        const frames = framesOf(env, ed);
        const o = state.options;
        const frameOptions = [{ value: "", label: "None (whole drawing)" }, ...frames.map((f) => ({ value: thumbnailValue(f, frames), label: String(f.name ?? "").trim() || "Unnamed frame" }))];
        if (o.thumbnail && !frameOptions.some((x) => x.value === o.thumbnail)) frameOptions.push({ value: o.thumbnail, label: o.thumbnail });
        const text = (v) => (v === undefined ? "" : String(v));
        const yesNo = (v) => (v === undefined ? "" : v ? "yes" : "no");
        const choice = (label, ...values) => [{ value: "", label }, ...values.map((v) => ({ value: v[0], label: v[1] }))];
        const form = await env.form({
          title: "Drawing options",
          submitLabel: "Save",
          fields: [
            { key: "thumbnail", type: "select", label: "Thumbnail frame", value: text(o.thumbnail), options: frameOptions },
            { key: "anchor", type: "select", label: "Thumbnail anchor", value: text(o.anchor), options: choice("Center (default)", ...THUMB_ANCHORS.filter((a) => a !== "center").map((a) => [a, ANCHOR_LABELS[a]]), ["center", "Center"]), hint: "Which part stays in view when the thumbnail box crops the drawing" },
            { key: "mode", type: "select", label: "Opens in", value: text(o.mode), options: choice("Same as setting", ["edit", "Edit"], ["view", "View only"], ["zen", "Zen"]) },
            { key: "background", type: "select", label: "Export background", value: text(o.background), options: choice("Default", ["solid", "Solid"], ["transparent", "Transparent"]) },
            { key: "theme", type: "select", label: "Export theme", value: text(o.theme), options: choice("Default", ["follow", "Follow Roam"], ["light", "Light"], ["dark", "Dark"]) },
            { key: "padding", type: "text", label: "Export padding (0 to 500)", value: text(o.padding), placeholder: "Default" },
            { key: "scale", type: "text", label: "PNG scale (0.5 to 5)", value: text(o.scale), placeholder: "Default" },
            { key: "scene", type: "select", label: "Embed the scene in exports", value: yesNo(o.scene), options: choice("Default", ["yes", "Yes"], ["no", "No"]) },
          ],
        });
        if (!form) return;
        const now = { thumbnail: text(o.thumbnail), anchor: text(o.anchor), mode: text(o.mode), background: text(o.background), theme: text(o.theme), padding: text(o.padding), scale: text(o.scale), scene: yesNo(o.scene) };
        const changes = {};
        for (const key of Object.keys(now)) {
          const next = String(form[key] ?? "").trim();
          if (next !== now[key]) changes[key] = next === "" ? null : next;
        }
        let found = null;
        if (changes.thumbnail) {
          found = resolveThumbnail(changes.thumbnail, frames);
          if (!found) { env.toast("There is no frame with that name"); return; }
          changes.thumbnail = thumbnailValue(found.frame, frames);
        }
        const result = await save(env, ed, state, changes);
        if (!result) return;
        if (found) rememberThumbnail(ed.drawingUid, changes.thumbnail, found.frame.id);
        else if (changes.thumbnail === null) thumbMemory.delete(ed.drawingUid);
        env.toast(result === "same" ? "Nothing changed" : "Drawing options saved");
      },
    },
    {
      id: "thumb-set",
      label: "Use frame as thumbnail",
      keywords: ["cover", "preview", "gallery", "frame"],
      when: { min: 1, types: ["frame"] },
      hint: "Shows this frame as the drawing's thumbnail",
      run: async () => {
        const got = need();
        if (!got) return;
        const { ed, state } = got;
        const frames = framesOf(env, ed);
        if (!frames.length) return env.toast("Add a frame first");
        const chosen = env.selected(ed.app, { groups: false }).filter((el) => el.type === "frame");
        let frame = chosen[0] ?? null;
        if (!frame) {
          const items = frames.map((f, i) => ({ id: f.id, label: String(f.name ?? "").trim() || `Frame ${i + 1}` }));
          const pick = await env.pick({ title: "Thumbnail frame", items });
          if (!pick) return;
          frame = frames.find((f) => f.id === pick.id) ?? null;
        }
        if (frame) await setThumbnail(ed, state, frame, frames);
      },
    },
    {
      id: "thumb-clear",
      label: "Clear drawing thumbnail",
      keywords: ["cover", "preview", "gallery", "remove"],
      when: "any",
      hint: "Goes back to showing the whole drawing",
      run: async () => {
        const got = need();
        if (!got) return;
        if (got.state.options.thumbnail === undefined && !got.state.found.thumbnail) return env.toast("No thumbnail frame is set");
        const result = await save(env, got.ed, got.state, { thumbnail: null });
        if (!result) return;
        thumbMemory.delete(got.ed.drawingUid);
        env.toast("Thumbnail cleared");
      },
    },
    {
      id: "open-mode",
      label: "Open mode for this drawing…",
      keywords: ["view only", "zen", "read only", "edit"],
      when: "any",
      hint: "Edit, view only or zen when this drawing opens",
      run: async () => {
        const got = need();
        if (!got) return;
        const own = got.state.options.mode;
        const items = [{ id: "same", label: "Same as setting" }, ...Object.entries(MODE_LABELS).map(([k, label]) => ({ id: k, label: own === k ? `${label} (current)` : label }))];
        const pick = await env.pick({ title: "Open this drawing in", items });
        if (!pick) return;
        const result = await save(env, got.ed, got.state, { mode: pick.id === "same" ? null : pick.id });
        if (result) env.toast(pick.id === "same" ? "Opens as the setting says" : `Opens in ${MODE_LABELS[pick.id].toLowerCase()} mode`);
      },
    },
    {
      id: "export-svg",
      label: "Download as SVG",
      keywords: ["export", "vector", "file"],
      when: "any",
      hint: "Saves the drawing or selection as an SVG file",
      run: async () => {
        const got = need();
        if (!got) return;
        return finishExport(env, got.ed, quickChoice(env, got.ed, got.state, "svg", "download"));
      },
    },
    {
      id: "export-svg-block",
      label: "Insert SVG as a block",
      keywords: ["export", "vector", "upload", "child block"],
      when: "any",
      hint: "Uploads an SVG and adds it under the drawing block",
      run: async () => {
        const got = need();
        if (!got) return;
        return finishExport(env, got.ed, quickChoice(env, got.ed, got.state, "svg", "insert"));
      },
    },
    {
      id: "reset-remembered",
      label: "Reset remembered choices",
      keywords: ["remember my choice", "forget", "ask again", "prompt", "saved answers"],
      when: "any",
      hint: "Forms with Remember my choice ask again",
      run: async () => {
        if (typeof env.forgetChoice !== "function") return env.toast("Nothing is remembered");
        const n = Object.keys(env.rememberedChoices?.() ?? {}).length;
        if (!n) return env.toast("Nothing is remembered");
        const done = await env.forgetChoice();
        env.toast(done ? `Forgot ${n} remembered ${n === 1 ? "choice" : "choices"}` : "Could not reset the remembered choices", done ? undefined : { kind: "error" });
      },
    },
    {
      id: "import-image",
      label: "Import scene from image…",
      keywords: ["png", "svg", "embedded scene", "open exported", "restore"],
      when: "any",
      hint: "Adds the scene saved inside an exported PNG or SVG",
      run: async () => {
        const ed = env.need();
        if (!ed) return;
        let source;
        if (env.scripted()) {
          const form = await env.form({ title: "Import scene from image", fields: [{ key: "data", type: "textarea", label: "SVG text or data URL", value: "" }], submitLabel: "Import" });
          if (!form) return;
          source = String(form.data ?? "").trim();
          if (!source) return env.toast("Give the SVG text or a data URL");
        } else {
          const picked = await pickImageFile(env.win);
          if (!picked) return;
          source = picked.bytes ?? picked.text;
        }
        const json = readSceneFromImage(source);
        if (!json) return env.toast("No scene is saved in that image");
        const made = importElements(json, { newId: env.newId, center: env.center(ed.app) });
        if (!made) return env.toast("That scene has nothing to add");
        if (made.files.length) env.addFiles(ed, made.files);
        env.insert(ed, "Import scene from image", made.elements);
        if (made.skipped) env.toast(`Added the scene, ${made.skipped} image${made.skipped === 1 ? "" : "s"} could not be restored`);
      },
    },
  ];
}
