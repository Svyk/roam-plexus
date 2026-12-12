import { directGuard } from "./host/guard.js";
import { closeSidePanel, openSidePanel, registerPanelTab, sidePanelHandle } from "./view/side-panel.js";
import { drawingTitleOf, imageAltAt, isImageKind, regionLabel } from "./model/label.js";
import { linksIn } from "./model/links.js";
import { rawText } from "./model/raw-text.js";
import { displaySvg, shownSvg } from "./model/svg-brackets.js";
import { framesIn } from "./model/frames.js";
import { createBuilder } from "./model/build.js";
import { chartToElements } from "./model/ce.js";
import { parseRegion } from "./model/region.js";
import { commonBounds, exportBounds, liveElements, normalizeSvgSize, sceneToViewport, viewportToScene } from "./model/scene.js";
import { cropSvgToRect } from "./model/export-tools.js";
import { cropPngBlob } from "./view/export-render.js";
import { snapshotElements } from "./model/snapshot.js";
import { withoutMarkerIds } from "./model/marker-tools.js";
import * as geometry from "./model/geometry-api.js";
import * as colorTools from "./model/color-tools.js";
import { boundTextFor, cloneElements, makeId, reorderElements } from "./model/clone-tools.js";
import { measureTextBlock, refreshTextSize, wrapTextTo } from "./model/text-api.js";
import { STARTERS } from "./model/templates.js";
import { plainText } from "./model/mindmap.js";
import { METHODS, listMethods as listApiMethods, validateCall } from "./model/api-docs.js";
import { defaultSelectionActions } from "./model/selection-actions.js";
import { publicWhen } from "./model/command-rank.js";
import {
  checkAt, checkIconSize, checkImageBytes, checkRect, checkWatchOptions, createSceneWatch, groupPlan, growBounds, imageBox, imageDataInfo,
  isImageMime, newImageElement, selectedElements, svgNaturalLongSide, ungroupPlan, viewRect,
} from "./model/api-tools.js";
import { checkSafeFields, sceneRevision } from "./model/agent-ops.js";
import { describeScene } from "./model/describe.js";
import { healRefs } from "./model/ref-heal.js";
import { ICONS, iconSvg, searchIcons } from "./model/icon-set.js";
import { svgToElements } from "./model/svg-to-elements.js";
import { flowchartElements, parseFlowchart } from "./model/flowchart.js";
import { naturalSizeOf, restoreRatioPatch, svgDataURLFromText } from "./model/image-tools.js";
import { latexToSvg } from "./model/latex-api.js";
import { texImageElement } from "./model/extras-tex.js";
import { roamTexOf } from "./host/roam-katex.js";
import { dataURLToBytes, parseUploadResult } from "./model/file-tools.js";
import { buildStarter, remapForInsert } from "./model/templates.js";

export const API_VERSION = 10;
export const API_HOOKS = Object.freeze(["viewmode", "linkhover", "canvascolor", "paste", "drop"]);
const TEMPLATES_PAGE = "Plexus/Templates";
const EXTENSION_TOOLS_KEY = "roam-plexus";
const TEMPLATE_LIST_CAP = 200;
const SCRIPT_TAB = "script:";
const OPEN_MODES = Object.freeze(["edit", "view", "zen"]);
const OPEN_MODE_STATE = { edit: { viewModeEnabled: false, zenModeEnabled: false }, view: { viewModeEnabled: true, zenModeEnabled: false }, zen: { viewModeEnabled: false, zenModeEnabled: true } };
function applyOpenMode(app, mode) {
  const patch = OPEN_MODE_STATE[mode];
  const st = app?.state ?? {};
  if (!patch || (!!st.viewModeEnabled === patch.viewModeEnabled && !!st.zenModeEnabled === patch.zenModeEnabled)) return;
  try { app.updateScene({ appState: { ...patch } }); } catch (error) { console.warn("[plexus] open mode failed", error); }
}
export const API_EVENTS = Object.freeze(["change", "editor-open", "editor-close", "scene", "paste", "drop", "link-click"]);
const EVENT_TYPES = new Set(API_EVENTS);

// Text elements of a copy get rawText: the words as written, with [[ ]] in place, even when the drawing shows them hidden.
export function withRawText(copies) {
  for (const el of copies) if (el && el.type === "text") el.rawText = rawText(el);
  return copies;
}

export function sceneSignature(elements) {
  const parts = [];
  for (const el of elements || []) {
    if (!el || el.isDeleted) continue;
    parts.push(`${el.id}:${el.version || 0}`);
  }
  parts.sort();
  return parts.join("|");
}

export function nextSceneDetail(previous, elements, uid) {
  const signature = sceneSignature(elements);
  if (signature === previous) return { signature, detail: null };
  let count = 0;
  for (const el of elements || []) if (el && !el.isDeleted) count += 1;
  return { signature, detail: { uid: uid ?? null, count } };
}

// The change handler behind the "scene" event. Does no work while nothing listens for "scene" (emitter.has, when the
// emitter has it) and skips events whose scene nonce did not move (app.scene.getSceneNonce, when it exists).
export function createSceneNotifier({ app, uid, emitter }) {
  const nonceOf = () => (typeof app.scene?.getSceneNonce === "function" ? app.scene.getSceneNonce() : undefined);
  let signature = sceneSignature(app.getSceneElementsIncludingDeleted?.() ?? []);
  let lastNonce = nonceOf();
  return () => {
    if (typeof emitter.has === "function" && !emitter.has("scene")) return;
    const nonce = nonceOf();
    if (nonce !== undefined && nonce === lastNonce) return;
    lastNonce = nonce;
    const step = nextSceneDetail(signature, app.getSceneElementsIncludingDeleted?.() ?? [], uid);
    signature = step.signature;
    if (!step.detail) return;
    try { emitter.emit("scene", step.detail); }
    catch (error) { console.warn("[plexus] scene emit failed", error); }
  };
}

// One line for every method added in apiVersion 9 (scene.*, builder.*, geometry.*, color.* and top-level).
const API9_DOCS = Object.freeze({
  "builder.fill": "Fill style for the next shapes: hachure, cross-hatch, solid or zigzag.",
  "builder.strokeStyle": "Line style for the next shapes: solid, dashed or dotted.",
  "builder.sharpness": "Corner style: sharp or round.",
  "builder.font": "Font family by id or name (excalifont, virgil, helvetica, cascadia, nunito).",
  "builder.fontSize": "Font size for the next text.",
  "builder.textAlign": "Text alignment: left, center or right.",
  "builder.opacity": "Opacity 0 to 100 for the next shapes.",
  "builder.roughness": "Roughness 0 to 2 for the next shapes.",
  "builder.strokeWidth": "Line width for the next shapes.",
  "builder.angle": "Rotation in radians for the next shapes and text.",
  "builder.canvas": "Canvas theme, background colour and grid size to use when exporting what the builder makes.",
  "builder.blob": "A closed, slightly wobbly outline in a box; the same seed gives the same shape.",
  "scene.exportSvg": "SVG of elements; options theme, background, padding apply to this export only.",
  "scene.exportPng": "PNG blob of elements; options scale, theme, background, padding.",
  "scene.moveToIndex": "Moves elements to a position in the stacking order.",
  "scene.bringToFront": "Moves elements to the top of the stack.",
  "scene.sendToBack": "Moves elements to the bottom of the stack.",
  "scene.forward": "Moves elements one step up the stack.",
  "scene.backward": "Moves elements one step down the stack.",
  "scene.bounds": "Bounding box of the elements (all when no ids).",
  "scene.largest": "The element with the largest bounding box.",
  "scene.maxGroups": "Top-level groups of the elements; a loose element is a group of one.",
  "scene.commonGroup": "The innermost group id all the given elements share, or null.",
  "scene.sameGroup": "The elements that share a top-level group with one element.",
  "scene.inFrame": "The elements inside a frame.",
  "scene.intersectLine": "Where a line segment crosses an element's outline.",
  "scene.inArea": "Elements inside or touching a rectangle; options margin, intersect, withBound.",
  "scene.pointer": "Last pointer position in scene coordinates, or null.",
  "scene.center": "Centre of the visible canvas in scene coordinates.",
  "scene.images": "Images of the drawing, or of one element id or file id.",
  "scene.refreshText": "Recomputes a text element's size from its text and re-centres bound text.",
  cloneElements: "Copies of elements with new ids and remapped bound text, containers, bindings, groups and frames.",
  boundText: "The bound text of a container or arrow, or null.",
  newId: "A new element id.",
  measureText: "Width, height and line count of a text with the current measurer.",
  wrapText: "Inserts line breaks so no line is wider than a pixel width.",
  refreshTextSize: "A copy of a text element with its size recomputed (optionally wrapped, optionally re-centred in its container).",
  templates: "Starter templates and the templates saved on the Plexus/Templates page.",
  readDrawing: "Saved elements of a drawing by block uid, whether or not it is open.",
  on: "Subscribe to viewmode, linkhover, paste or drop (return false to stop Plexus) or canvascolor; returns an unsubscribe function.",
  hook: "Runs the handlers of a hook and returns false when one vetoed it; called by the code that owns the event.",
  execute: "Runs an agent tool by name: execute({ tool, args }).",
  "geometry.bounds": "Bounding box { x, y, width, height } of elements.",
  "geometry.largest": "The element with the largest bounding box.",
  "geometry.maxGroups": "Top-level groups of elements.",
  "geometry.commonGroup": "The innermost group id shared by all elements, or null.",
  "geometry.sameGroup": "Elements sharing a top-level group with one element.",
  "geometry.inFrame": "Elements inside a frame.",
  "geometry.inArea": "Elements inside or touching a rectangle.",
  "geometry.intersectLine": "Points where a segment crosses an element's outline.",
  "geometry.blobPoints": "Closed wobbly outline points for a box and seed.",
  "color.parse": "Reads hex, rgb(), hsl(), a CSS colour name or transparent into { r, g, b, a }.",
  "color.hex": "A colour as #rrggbb (or #rrggbbaa).",
  "color.rgb": "A colour as an rgb() string.",
  "color.hsl": "A colour as an hsl() string.",
  "color.name": "A CSS colour name as hex.",
  "color.rgbToHsl": "RGB to { h, s, l }.",
  "color.hslToRgb": "HSL to { r, g, b }.",
  "color.lighten": "Adds lightness points (0 to 1) to a colour.",
  "color.darken": "Removes lightness points (0 to 1) from a colour.",
  "color.saturate": "Adds saturation points (0 to 1).",
  "color.desaturate": "Removes saturation points (0 to 1).",
  "color.mix": "Mixes two colours by a ratio (share of the second).",
  "color.alpha": "A colour with the given opacity (0 to 1).",
  "color.luminance": "WCAG relative luminance.",
  "color.contrast": "WCAG contrast ratio of two colours.",
  "color.readable": "Light or dark text colour that reads best on a background.",
  "color.palette": "The colours Excalidraw offers for canvas, fill or stroke.",
  "color.cm": "Chainable colour object: lighten, darken, mix, alphaTo, contrast, stringHEX.",
});

// Everything new or changed in apiVersion 10. The lines come from the one method table in model/api-docs.js.
const API10_NAMES = Object.freeze([
  "create", "on", "icons", "listMethods",
  "scene.group", "scene.ungroup", "scene.addMermaid", "scene.addIcon", "scene.importSvg", "scene.addImage", "scene.imageOriginalSize",
  "scene.resetImageRatio", "scene.selected", "scene.inView", "scene.zoomTo", "scene.zoomToFit", "scene.exportSvg", "scene.exportPng",
  "builder.sticky", "builder.arrowThrough", "builder.connect", "builder.label", "builder.group", "builder.embed", "builder.text", "builder.box",
  "builder.arrow", "builder.line", "builder.style", "scene.addLatex", "latex.toSvg",
]);
const API10_DOCS = Object.freeze(Object.fromEntries(API10_NAMES.map((name) => [name, METHODS[name].description])));

const GONE = "Scene is no longer open";
const NOT_OPEN = "Drawing is not open; call RoamPlexus.whenOpen(uid) first";
const FORBIDDEN_PATCH_KEYS = ["id", "type", "version", "versionNonce", "isDeleted", "index"];
const DRAWING_RE = /^\s*\{\{(\[\[excalidraw\]\]|excalidraw)\}\}/;
const isPlain = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const nonce = () => Math.floor(Math.random() * 2 ** 31);
const bump = (el, extra = {}) => ({ ...el, ...extra, version: (el.version || 0) + 1, versionNonce: nonce(), updated: Date.now() });

// Elements that Excalidraw's restore would keep as isDeleted (phase 5 item 15 rule).
function invisible(el) {
  if (el.isDeleted) return true;
  if (["line", "arrow", "draw", "freedraw"].includes(el.type)) return !Array.isArray(el.points) || el.points.length < 2;
  if (el.type === "text") return !el.text;
  return el.width === 0 && el.height === 0;
}

// Browser helpers for scene.addImage and the image size methods. Each can be replaced through createSceneRegistry({ imageTools }).
function defaultImageTools(win) {
  return {
    loadSize: (dataURL) => new Promise((resolve, reject) => {
      const Img = win?.Image;
      if (!Img) { reject(new Error("No image loader")); return; }
      const img = new Img();
      img.onload = () => (img.naturalWidth > 0 && img.naturalHeight > 0 ? resolve({ width: img.naturalWidth, height: img.naturalHeight }) : reject(new Error("Empty image")));
      img.onerror = () => reject(new Error("Image failed to load"));
      img.src = dataURL;
    }),
    readDataURL: (file) => new Promise((resolve, reject) => {
      const Reader = win?.FileReader;
      if (!Reader) { reject(new Error("No file reader")); return; }
      const reader = new Reader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Could not read the file"));
      reader.readAsDataURL(file);
    }),
    fetchBlob: async (url) => {
      if (typeof win?.fetch !== "function") throw new Error("No fetch");
      const res = await win.fetch(url);
      if (!res.ok) throw new Error(`Could not fetch the image (${res.status})`);
      return res.blob();
    },
    makeFile: (bytes, name, type) => new (win?.File ?? globalThis.File)([bytes], name, { type }),
    // Roam's own upload, so the picture persists with the graph. Resolves { url } or null when it is not available.
    upload: async (file) => {
      const files = win?.roamAlphaAPI?.file;
      if (typeof files?.upload !== "function") return null;
      return parseUploadResult(await files.upload.call(files, { file, toast: { hide: true } }));
    },
  };
}

// Per-editor scene objects for window.RoamPlexus.scene(uid). native supplies activeEditor, addViaPaste,
// waitNotLoading, captureSelectionSvg and zoomTo. guard supplies guardedWrite (the shrink guard; default: a direct write).
// beforeBulk(app, uid, label) runs before every bulk write (builder commit, addChart); setBeforeBulk rebinds it later.
// measure(text, fontSize) sizes text for builders and charts (Excalifont only; other families are estimated).
export function createSceneRegistry({ native, doc = globalThis.document, raf = globalThis.requestAnimationFrame, guard: writeGuard = directGuard, beforeBulk: initialBeforeBulk, measure, imageTools, brackets: bracketMode } = {}) {
  let disposed = false;
  const tools = { ...defaultImageTools(doc?.defaultView ?? globalThis), ...(imageTools || {}) };
  const latexWin = () => doc?.defaultView ?? globalThis;
  let beforeBulk = typeof initialBeforeBulk === "function" ? initialBeforeBulk : null;
  const runBeforeBulk = (app, uid, label) => {
    try { beforeBulk?.(app, uid, label); } catch (error) { console.warn("[plexus] beforeBulk failed", error); }
  };
  // One guarded, single-undo-step append of new elements (a builder commit or a chart). Never goes through paste.
  function commitNew(app, uid, elements, label) {
    const existing = new Set((app.getSceneElementsIncludingDeleted?.() || []).map((e) => e.id));
    for (const el of elements) if (existing.has(el.id)) throw new Error(`Element ${el.id} already exists`);
    runBeforeBulk(app, uid, `before ${label}`);
    const selectedElementIds = {};
    for (const el of elements) if (!el.containerId) selectedElementIds[el.id] = true;
    const ok = writeGuard.guardedWrite(app, {
      drawingUid: uid,
      label,
      captureUpdate: "IMMEDIATELY",
      next: (current) => [...current, ...elements],
      appState: { selectedElementIds, selectedGroupIds: {} },
    });
    if (!ok) throw new Error(`Not applied: ${label} was refused`);
  }
  let describeSource = null;
  const scenes = new WeakMap();
  const subs = new Map();
  const disposeHooks = new Set();
  const frame = typeof raf === "function" ? (fn) => raf(fn) : (fn) => setTimeout(fn, 16);

  function build(app, uid) {
    let released = false;
    const live = () => !released && !disposed && native.activeEditor(doc)?.app === app && native.activeEditor(doc)?.drawingUid === uid;
    const guard = () => { if (!live()) throw new Error(GONE); };
    const all = () => app.getSceneElementsIncludingDeleted?.() || [];
    const write = (next, label, { force = false } = {}) => writeGuard.guardedWrite(app, { drawingUid: uid, next, label, captureUpdate: "IMMEDIATELY", force });
    const pick = (ids) => {
      const live = liveElements(all());
      if (ids === undefined || ids === null) return live;
      const set = new Set(Array.isArray(ids) ? ids : [ids]);
      return live.filter((e) => set.has(e.id));
    };
    function reorder(ids, how, label) {
      guard();
      const { elements, moved } = reorderElements(all(), ids, how);
      if (!moved) return 0;
      if (!write(elements, label)) throw new Error(`Not applied: ${label.toLowerCase()} was refused`);
      return moved;
    }
    // The ids to export: the given ones (all when none), narrowed to what touches opts.rect when that is set. Marker
    // frames and their titles never export; what is inside them does.
    function exportIds(ids, opts) {
      const given = ids?.length ? ids : liveElements(all()).map((e) => e.id);
      const list = withoutMarkerIds(all(), given);
      if (given.length && !list.length) throw new Error("Nothing to export: marker frames do not export");
      const o = isPlain(opts) ? opts : {};
      if (o.rect === undefined) return list;
      checkRect(o.rect);
      if (o.margin !== undefined && !(Number.isFinite(o.margin) && o.margin >= 0)) throw new Error("margin must be 0 or more");
      const inside = new Set(geometry.inArea(liveElements(all()), o.rect, { margin: o.margin ?? 0 }).map((e) => e.id));
      const kept = list.filter((id) => inside.has(id));
      if (!kept.length) throw new Error("Nothing in that area");
      return kept;
    }
    const centreOf = (at) => {
      const given = checkAt(at);
      if (given) return given;
      const st = app.state || {};
      const out = viewportToScene({ x: (st.offsetLeft || 0) + (st.width || 0) / 2, y: (st.offsetTop || 0) + (st.height || 0) / 2, appState: st });
      return Number.isFinite(out.x) && Number.isFinite(out.y) ? out : { x: 0, y: 0 };
    };
    const filesOf = () => app.files ?? app.getFiles?.() ?? {};
    async function loadedSizeOf(el) {
      const dataURL = filesOf()[el.fileId]?.dataURL;
      if (!dataURL) return null;
      try { return await tools.loadSize(dataURL); } catch { return null; }
    }
    // Export keys set for one capture and put back after, even when the capture fails.
    async function withExportState(opts, run) {
      const o = isPlain(opts) ? opts : {};
      if (o.theme !== undefined && o.theme !== "light" && o.theme !== "dark") throw new Error("theme must be light or dark");
      if (o.padding !== undefined && !(Number.isFinite(o.padding) && o.padding >= 0)) throw new Error("padding must be 0 or more");
      if (o.gridSize !== undefined && o.gridSize !== null && !(Number.isFinite(o.gridSize) && o.gridSize >= 0)) throw new Error("gridSize must be 0 or more");
      const patch = {};
      if (o.theme) patch.exportWithDarkMode = o.theme === "dark";
      if (o.background !== undefined) {
        if (o.background === null || o.background === "transparent") patch.exportBackground = false;
        else {
          const hex = colorTools.toHex(o.background);
          if (!hex) throw new Error("background must be a colour");
          patch.exportBackground = true;
          patch.viewBackgroundColor = hex;
        }
      }
      if (o.padding !== undefined) patch.exportPadding = o.padding;
      const keys = Object.keys(patch);
      if (!keys.length) return run();
      const prev = {};
      for (const k of keys) prev[k] = app.state?.[k];
      app.updateScene({ appState: patch });
      try {
        return await run();
      } finally {
        try { if (live()) app.updateScene({ appState: prev }); } catch (error) { console.warn("[plexus] export state restore failed", error); }
      }
    }

    const scene = {
      uid,
      elements() { guard(); return withRawText(structuredClone(liveElements(all()))); },
      appState() {
        guard();
        const s = app.state || {};
        return { scrollX: s.scrollX, scrollY: s.scrollY, zoom: s.zoom?.value ?? s.zoom, selectedElementIds: { ...(s.selectedElementIds || {}) }, theme: s.theme, width: s.width, height: s.height };
      },
      add(elements, { select = true, at = "keep" } = {}) {
        guard();
        if (!Array.isArray(elements) || !elements.length) throw new Error("add needs a non-empty array");
        if (elements.some((e) => e?.type === "image")) throw new Error("image elements are not supported");
        for (const e of elements) { const problem = checkSafeFields(e); if (problem) throw new Error(problem); }
        const inputs = elements.map((e) => { const c = structuredClone(e); delete c.rawText; return c; });
        const kept = [];
        const copies = [];
        inputs.forEach((el, i) => {
          if (invisible(el)) return;
          const cd = isPlain(el.customData) ? el.customData : {};
          copies.push({ ...el, customData: { ...cd, plexus: { ...(isPlain(cd.plexus) ? cd.plexus : {}), addKey: i } } });
          kept.push(i);
        });
        const ids = inputs.map(() => null);
        if (!copies.length) return ids;
        const prevSel = { ...(app.state?.selectedElementIds || {}) };
        const prevGroups = { ...(app.state?.selectedGroupIds || {}) };
        let position = "center";
        if (at === "keep") {
          const bounds = commonBounds(copies);
          if (bounds) {
            const [x1, y1, x2, y2] = bounds;
            const p = sceneToViewport({ x: (x1 + x2) / 2, y: (y1 + y2) / 2, appState: app.state });
            position = { clientX: p.x, clientY: p.y };
          }
        }
        native.addViaPaste(app, copies, { position });
        const byKey = new Map();
        for (const el of all()) {
          const k = el.customData?.plexus?.addKey;
          if (!el.isDeleted && Number.isInteger(k) && kept.includes(k) && !byKey.has(k)) byKey.set(k, el.id);
        }
        const keyOf = new Map([...byKey].map(([k, id]) => [id, k]));
        const next = all().map((el) => {
          const k = keyOf.get(el.id);
          if (k === undefined) return el;
          const orig = elements[k];
          const out = { ...el };
          if (orig.customData === undefined) delete out.customData; else out.customData = structuredClone(orig.customData);
          if (orig.frameId == null) out.frameId = null;
          return bump(out);
        });
        let selection = prevSel;
        let groups = prevGroups;
        if (select) {
          selection = {};
          groups = {};
          for (const el of next) if (keyOf.has(el.id) && !el.containerId) selection[el.id] = true;
        }
        writeGuard.guardedWrite(app, { drawingUid: uid, next, label: "Add", appState: { selectedElementIds: selection, selectedGroupIds: groups } });
        for (const [k, id] of byKey) ids[k] = id;
        return ids;
      },
      update(id, patch) {
        guard();
        if (!isPlain(patch)) throw new Error("patch must be an object");
        for (const key of FORBIDDEN_PATCH_KEYS) if (key in patch) throw new Error(`Cannot patch ${key}`);
        const el = all().find((e) => e.id === id);
        if (!el) throw new Error(`No element ${id}`);
        const unsafe = checkSafeFields(patch);
        if (unsafe) throw new Error(unsafe);
        const extra = { ...patch };
        if (patch.customData !== undefined) {
          const merged = { ...(el.customData || {}), ...patch.customData };
          if (isPlain(patch.customData.plexus) && isPlain(el.customData?.plexus)) merged.plexus = { ...el.customData.plexus, ...patch.customData.plexus };
          extra.customData = merged;
        }
        if (typeof patch.text === "string" && patch.originalText === undefined) extra.originalText = patch.text;
        const updated = bump(el, extra);
        if (!write(all().map((e) => (e.id === id ? updated : e)), "Update")) throw new Error("Not applied: update was refused");
        return structuredClone(updated);
      },
      remove(ids, { force = false } = {}) {
        guard();
        const set = new Set(Array.isArray(ids) ? ids : [ids]);
        const els = all();
        const hit = new Set(els.filter((e) => set.has(e.id)).map((e) => e.id));
        const doomed = new Set([...hit, ...els.filter((e) => e.containerId && hit.has(e.containerId)).map((e) => e.id)]);
        if (!doomed.size) return 0;
        const n = els.filter((e) => doomed.has(e.id) && !e.isDeleted).length;
        const marked = els.map((e) => (doomed.has(e.id) && !e.isDeleted ? bump(e, { isDeleted: true }) : e));
        const healed = healRefs(marked);
        const frames = new Set(healed.filter((e) => e && e.isDeleted && (e.type === "frame" || e.type === "magicframe")).map((e) => e.id));
        const cleaned = frames.size ? healed.map((e) => (e && !e.isDeleted && frames.has(e.frameId) ? bump(e, { frameId: null }) : e)) : healed;
        const applied = write(cleaned, "Remove", { force: force === true });
        if (!applied) throw new Error(`Not applied: would remove ${n} of ${els.filter((e) => !e.isDeleted).length}`);
        return hit.size;
      },
      addChart(json, { layout = "tree", at } = {}) {
        guard();
        const st = app.state || {};
        const centre = at && Number.isFinite(at.x) && Number.isFinite(at.y)
          ? { x: at.x, y: at.y }
          : viewportToScene({ x: (st.offsetLeft || 0) + (st.width || 0) / 2, y: (st.offsetTop || 0) + (st.height || 0) / 2, appState: st });
        const chart = chartToElements(json, { layout, origin: centre, measure });
        commitNew(app, uid, chart.elements, "Chart");
        return { chart: chart.chart, ids: chart.ids, skipped: chart.skipped };
      },
      // What the drawing holds, as frames, labelled shapes, regions, embed cards and arrows with ((uid)) citations.
      describe() {
        guard();
        const els = all();
        let extra = {};
        try { extra = describeSource?.(uid) ?? {}; } catch (error) { console.warn("[plexus] describe source failed", error); }
        return { ...describeScene(els, extra), revision: sceneRevision(els) };
      },
      select(ids) {
        guard();
        const selection = {};
        for (const id of ids || []) selection[id] = true;
        app.updateScene({ appState: { selectedElementIds: selection, selectedGroupIds: {} } });
      },
      // Fits the view to the elements (the whole drawing when ids is empty). margin is extra room in scene units; select
      // selects the elements afterwards.
      zoomTo(ids, options) {
        guard();
        const o = isPlain(options) ? options : {};
        if (o.margin !== undefined && !(Number.isFinite(o.margin) && o.margin >= 0)) throw new Error("margin must be 0 or more");
        if (ids !== undefined && ids !== null && !Array.isArray(ids)) throw new Error("ids must be an array");
        const wanted = Array.isArray(ids) && ids.length ? new Set(ids) : null;
        let els = liveElements(all());
        if (wanted) els = els.filter((e) => wanted.has(e.id));
        if (!els.length) throw new Error("No elements to zoom to");
        native.zoomTo(app, growBounds(commonBounds(els), o.margin));
        if (o.select && wanted) {
          const selection = {};
          for (const el of els) if (!el.containerId) selection[el.id] = true;
          app.updateScene({ appState: { selectedElementIds: selection, selectedGroupIds: {} } });
        }
      },
      // Fits the view to the whole drawing, never zooming in past 100%.
      zoomToFit(options) {
        guard();
        const o = isPlain(options) ? options : {};
        if (o.margin !== undefined && !(Number.isFinite(o.margin) && o.margin >= 0)) throw new Error("margin must be 0 or more");
        const els = liveElements(all());
        if (!els.length) throw new Error("Nothing to zoom to");
        native.zoomTo(app, growBounds(commonBounds(els), o.margin), { maxZoom: 1 });
      },
      // opts { theme: "light" | "dark", background: colour | "transparent" | null, padding, gridSize, rect, margin }: set for
      // the capture only and put back after. The grid is never part of an export, so gridSize is checked and otherwise
      // ignored. rect { x, y, width, height } exports what touches that area (margin grows the area) and crops the output
      // to that rectangle plus margin, clipping shapes that cross the edge. brackets "hide" shows [[Page]] as Page in the text,
      // "show" puts the brackets back into text the drawing shows without them (the linkBrackets setting by default).
      async exportSvg(ids, opts) {
        guard();
        const list = exportIds(ids, opts);
        const svg = await withExportState(opts, () => native.captureSelectionSvg(app, list));
        guard();
        const o = isPlain(opts) ? opts : {};
        let mode = o.brackets;
        if (mode === undefined) { try { mode = typeof bracketMode === "function" ? bracketMode() : bracketMode; } catch { mode = "show"; } }
        let out = normalizeSvgSize(svg);
        const picked = new Set(list);
        const pickedEls = liveElements(all()).filter((e) => picked.has(e.id));
        if (o.rect !== undefined) {
          const eb = exportBounds(pickedEls, app.state);
          const pad = Number.isFinite(o.padding) ? o.padding : (Number.isFinite(app.state?.exportPadding) ? app.state.exportPadding : 10);
          if (eb) out = cropSvgToRect(out, { elementsBounds: eb, rect: o.rect, margin: o.margin ?? 0, exportPadding: pad });
        }
        if (mode === "hide") return displaySvg(out, { brackets: mode });
        return shownSvg(out, liveElements(all()).filter((e) => e.type === "text" && (picked.has(e.id) || picked.has(e.containerId))));
      },
      // PNG of the elements as a Blob (null when the capture failed). opts as exportSvg, plus scale 1 to 4.
      async exportPng(ids, opts) {
        guard();
        if (typeof native.captureSelectionPng !== "function") throw new Error("PNG export is not available");
        const list = exportIds(ids, opts);
        const o = isPlain(opts) ? opts : {};
        if (o.scale !== undefined && !(Number.isFinite(o.scale) && o.scale >= 1 && o.scale <= 4)) throw new Error("scale must be 1 to 4");
        const blob = await withExportState(o, () => native.captureSelectionPng(app, list, { scale: o.scale ?? 2, dark: o.theme === "dark", padding: Number.isFinite(o.padding) ? o.padding : null }));
        guard();
        if (blob && o.rect !== undefined) {
          const picked = new Set(list);
          const eb = exportBounds(liveElements(all()).filter((e) => picked.has(e.id)), app.state);
          const pad = Number.isFinite(o.padding) ? o.padding : (Number.isFinite(app.state?.exportPadding) ? app.state.exportPadding : 10);
          const bg = o.background === null || o.background === "transparent"
            ? "transparent"
            : (o.background ? colorTools.toHex(o.background) : (app.state?.exportBackground === false ? "transparent" : (o.theme === "dark" ? "#121212" : (app.state?.viewBackgroundColor || "#ffffff"))));
          if (eb) {
            const cropper = typeof tools.cropPng === "function" ? tools.cropPng : (b, spec) => cropPngBlob(doc?.defaultView, b, spec);
            const cropped = await cropper(blob, { elementsBounds: eb, rect: o.rect, margin: o.margin ?? 0, exportPadding: pad, background: bg });
            if (cropped) return cropped;
          }
        }
        return blob;
      },
      // ---- z-order: the array is reordered through the write guard; no index is ever written by hand ----
      moveToIndex(ids, index) {
        if (!Number.isFinite(index)) throw new Error("index must be a finite number");
        return reorder(ids, index, "Move to position");
      },
      bringToFront: (ids) => reorder(ids, "front", "Bring to front"),
      sendToBack: (ids) => reorder(ids, "back", "Send to back"),
      forward: (ids) => reorder(ids, "forward", "Bring forward"),
      backward: (ids) => reorder(ids, "backward", "Send backward"),
      // ---- geometry (live elements; results are copies) ----
      bounds(ids) { guard(); return geometry.bounds(pick(ids)); },
      largest(ids) { guard(); const el = geometry.largest(pick(ids)); return el ? structuredClone(el) : null; },
      maxGroups(ids) { guard(); return geometry.maxGroups(pick(ids)).map((g) => g.map((e) => structuredClone(e))); },
      commonGroup(ids) { guard(); return geometry.commonGroup(pick(ids)); },
      sameGroup(id, { includeFrame = false } = {}) {
        guard();
        const el = liveElements(all()).find((e) => e.id === id);
        return el ? geometry.sameGroup(el, liveElements(all()), { includeFrame }).map((e) => structuredClone(e)) : [];
      },
      inFrame(frameId, { includeFrame = false } = {}) {
        guard();
        const frame = liveElements(all()).find((e) => e.id === frameId && (e.type === "frame" || e.type === "magicframe"));
        return frame ? geometry.inFrame(frame, liveElements(all()), { includeFrame }).map((e) => structuredClone(e)) : [];
      },
      intersectLine(id, a, b, opts) {
        guard();
        const el = liveElements(all()).find((e) => e.id === id);
        return el ? geometry.intersectLine(el, a, b, opts) : [];
      },
      inArea(rect, opts) { guard(); return geometry.inArea(liveElements(all()), rect, opts).map((e) => structuredClone(e)); },
      // Last pointer position and viewport centre, in scene coordinates (null when unknown).
      pointer() {
        guard();
        const p = app.lastViewportPosition;
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
        const out = viewportToScene({ x: p.x, y: p.y, appState: app.state || {} });
        return Number.isFinite(out.x) && Number.isFinite(out.y) ? out : null;
      },
      center() {
        guard();
        const st = app.state || {};
        const out = viewportToScene({ x: (st.offsetLeft || 0) + (st.width || 0) / 2, y: (st.offsetTop || 0) + (st.height || 0) / 2, appState: st });
        return Number.isFinite(out.x) && Number.isFinite(out.y) ? out : null;
      },
      // Images of the drawing: all, or only those of an element id or a file id. hasFile says whether the picture is loaded.
      images(target) {
        guard();
        const files = app.files ?? app.getFiles?.() ?? {};
        const out = [];
        for (const el of liveElements(all())) {
          if (el.type !== "image") continue;
          if (target !== undefined && target !== el.id && target !== el.fileId) continue;
          out.push({ id: el.id, fileId: el.fileId ?? null, x: el.x, y: el.y, width: el.width, height: el.height, hasFile: !!(el.fileId && files[el.fileId]), mimeType: files[el.fileId]?.mimeType ?? null });
        }
        return out;
      },
      // Recomputes the size of a text element from its text (wrapped to maxWidth when given); bound text is re-centred.
      refreshText(id, { maxWidth } = {}) {
        guard();
        const els = all();
        const el = els.find((e) => e.id === id && !e.isDeleted && e.type === "text");
        if (!el) throw new Error(`No text element ${id}`);
        const container = el.containerId ? els.find((e) => e.id === el.containerId && !e.isDeleted) ?? null : null;
        const next = refreshTextSize(el, { measure, maxWidth: container ? undefined : maxWidth, container });
        if (!next) throw new Error(`No text element ${id}`);
        if (!write(els.map((e) => (e.id === id ? next : e)), "Refresh text")) throw new Error("Not applied: refresh was refused");
        return structuredClone(next);
      },
      // Puts the elements (and the bound text of each) in one new group. Returns the group id.
      group(ids) {
        guard();
        if (!Array.isArray(ids)) throw new Error("group needs an array of ids");
        const plan = groupPlan(all(), ids, `g${makeId()}`);
        if (plan.error) throw new Error(plan.error);
        if (!write(plan.elements, "Group")) throw new Error("Not applied: group was refused");
        return plan.groupId;
      },
      // Dissolves the outermost group of each listed element. Returns how many groups went.
      ungroup(ids) {
        guard();
        if (!Array.isArray(ids)) throw new Error("ungroup needs an array of ids");
        const plan = ungroupPlan(all(), ids);
        if (!plan.removed) return 0;
        if (!write(all().map((e) => plan.next.get(e.id) ?? e), "Ungroup")) throw new Error("Not applied: ungroup was refused");
        return plan.removed;
      },
      // A mermaid flowchart as shapes and arrows centred on at (the view centre by default). Returns the new ids.
      addMermaid(text, options) {
        guard();
        const o = isPlain(options) ? options : {};
        if (typeof text !== "string" || !text.trim()) throw new Error("addMermaid needs the mermaid text");
        const parsed = parseFlowchart(text);
        if (!parsed) throw new Error("Only a flowchart (flowchart TD or LR) can be added");
        const elements = flowchartElements(parsed, { measure, newId: makeId, origin: centreOf(o.at) });
        if (!elements.length) throw new Error("Only a flowchart (flowchart TD or LR) can be added");
        commitNew(app, uid, elements, "Mermaid");
        return elements.map((e) => e.id);
      },
      // A built-in icon as one group of lines, size on its longer side (default 96), centred on at.
      addIcon(name, options) {
        guard();
        const o = isPlain(options) ? options : {};
        if (typeof name !== "string" || !name.trim()) throw new Error("addIcon needs an icon name");
        const icon = ICONS.find((i) => i.n === name.trim().toLowerCase());
        if (!icon) throw new Error(`Unknown icon "${name.trim()}"; icons(query) lists the names`);
        const size = checkIconSize(o.size);
        const at = centreOf(o.at);
        let color = "#1e1e1e";
        if (o.color !== undefined && o.color !== null) {
          color = colorTools.toHex(o.color);
          if (!color) throw new Error("color must be a colour");
        }
        const made = svgToElements(iconSvg(icon, { color }), { size, center: [at.x, at.y], newId: makeId, currentColor: color });
        if (made.error) throw new Error(made.error);
        commitNew(app, uid, made.elements, "Icon");
        return { icon: icon.n, groupId: made.groupId, ids: made.elements.map((e) => e.id), skipped: made.skipped };
      },
      // SVG source as editable lines and shapes. scale 1 keeps the SVG's own size; at is the centre.
      importSvg(text, options) {
        guard();
        const o = isPlain(options) ? options : {};
        if (typeof text !== "string" || !text.trim()) throw new Error("importSvg needs the SVG text");
        if (o.scale !== undefined && !(Number.isFinite(o.scale) && o.scale > 0 && o.scale <= 100)) throw new Error("scale must be more than 0 and at most 100");
        const size = (svgNaturalLongSide(text) ?? 400) * (o.scale ?? 1);
        if (!(size > 0 && size <= 20000)) throw new Error("The imported SVG would be larger than 20,000 units");
        const at = centreOf(o.at);
        const made = svgToElements(text, { size, center: [at.x, at.y], newId: makeId });
        if (made.error) throw new Error(made.error);
        commitNew(app, uid, made.elements, "Import SVG");
        return { groupId: made.groupId, ids: made.elements.map((e) => e.id), skipped: made.skipped, title: made.title };
      },
      // An image from { dataUrl | url | file }. A data URL or file is registered with the editor (and uploaded to the
      // graph when Roam's upload is there). A url is used as given, with no fetch, unless fetch is true.
      async addImage(options) {
        guard();
        if (!isPlain(options)) throw new Error("addImage needs { dataUrl | url | file }");
        const given = ["dataUrl", "url", "file"].filter((k) => options[k] !== undefined && options[k] !== null);
        if (given.length !== 1) throw new Error("addImage needs exactly one of dataUrl, url or file");
        for (const k of ["width", "height"]) if (options[k] !== undefined && !(Number.isFinite(options[k]) && options[k] > 0)) throw new Error(`${k} must be more than 0`);
        const at = checkAt(options.at);
        let dataURL = null;
        let mime = null;
        let url = null;
        if (given[0] === "dataUrl") {
          const info = imageDataInfo(options.dataUrl);
          if (info.error) throw new Error(info.error);
          checkImageBytes(info.bytes);
          dataURL = String(options.dataUrl);
          mime = info.mime;
        } else if (given[0] === "file") {
          const file = options.file;
          if (!file || typeof file.size !== "number" || typeof file.type !== "string") throw new Error("file must be a File or Blob");
          if (!isImageMime(file.type)) throw new Error("file must be an image (png, jpeg, gif, webp, svg, bmp or avif)");
          checkImageBytes(file.size);
          dataURL = await tools.readDataURL(file);
          mime = file.type.toLowerCase();
        } else {
          url = String(options.url).trim();
          if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new Error("url must start with http:// or https://");
          if (options.fetch === true) {
            const blob = await tools.fetchBlob(url);
            if (!blob || !isImageMime(blob.type)) throw new Error("The url did not return an image");
            checkImageBytes(blob.size);
            dataURL = await tools.readDataURL(blob);
            mime = blob.type.toLowerCase();
          }
        }
        guard();
        const natural = dataURL ? await Promise.resolve().then(() => tools.loadSize(dataURL)).catch(() => null) : null;
        guard();
        const box = imageBox(natural, options);
        const fileId = `plximg${makeId()}`;
        let remote = url;
        if (dataURL) {
          const decoded = dataURLToBytes(dataURL);
          if (decoded && typeof tools.upload === "function") {
            const ext = (mime.split("/")[1] || "png").replace("svg+xml", "svg").replace("jpeg", "jpg");
            try { remote = (await tools.upload(tools.makeFile(decoded.bytes, `image.${ext}`, mime)))?.url ?? remote; } catch (error) { console.warn("[plexus] image upload failed", error); }
            guard();
          }
          if (typeof app.addFiles !== "function") throw new Error("This editor cannot take image files");
          app.addFiles([{ id: fileId, dataURL, mimeType: mime, created: Date.now() }]);
        }
        const el = newImageElement({ id: `plximg${makeId()}`, fileId, url: remote, center: centreOf(at), box });
        commitNew(app, uid, [el], "Image");
        return { id: el.id, fileId, width: box.width, height: box.height };
      },
      // A LaTeX formula as an image, the same element "LaTeX formula" inserts (it keeps its TeX, so "Edit LaTeX formula" opens
      // it). Drawn by Roam's KaTeX, or Plexus Extras when chosen and allowed; rejects with DEPENDENCY_UNAVAILABLE when
      // neither can run and asks nothing.
      async addLatex(tex, options) {
        guard();
        if (options !== undefined && options !== null && !isPlain(options)) throw new Error("options must be an object");
        const o = options ?? {};
        if ((o.x === undefined) !== (o.y === undefined)) throw new Error("x and y go together");
        const at = o.x === undefined ? null : checkAt({ x: o.x, y: o.y });
        const out = await latexToSvg(latexWin(), tex, o, { roam: roamTexOf(latexWin()) });
        guard();
        const dataURL = svgDataURLFromText(out.svg);
        const fileId = `plxtex${makeId()}`;
        let remote = null;
        const decoded = dataURLToBytes(dataURL);
        if (decoded && typeof tools.upload === "function") {
          try { remote = (await tools.upload(tools.makeFile(decoded.bytes, "formula.svg", "image/svg+xml")))?.url ?? null; } catch (error) { console.warn("[plexus] formula upload failed", error); }
          guard();
        }
        if (typeof app.addFiles !== "function") throw new Error("This editor cannot take image files");
        app.addFiles([{ id: fileId, dataURL, mimeType: "image/svg+xml", created: Date.now() }]);
        const el = texImageElement({ id: `plxtex${makeId()}`, fileId, center: centreOf(at), size: { width: out.width, height: out.height }, form: out.form, url: remote, renderer: out.renderer });
        if (!el) throw new Error("Could not draw that formula");
        commitNew(app, uid, [el], "LaTeX formula");
        return { id: el.id };
      },
      // Natural pixel size of an image element (its crop when it has one), read from the loaded file.
      async imageOriginalSize(id) {
        guard();
        const el = liveElements(all()).find((e) => e.id === id && e.type === "image");
        if (!el) throw new Error(`No image ${id}`);
        const size = naturalSizeOf(el, el.crop ? null : await loadedSizeOf(el));
        guard();
        if (!size) throw new Error("The image file is not loaded");
        return { width: size.width, height: size.height };
      },
      // Gives an image its natural proportions: same width and centre, height from the picture.
      async resetImageRatio(id) {
        guard();
        const els = all();
        const el = els.find((e) => e.id === id && !e.isDeleted && e.type === "image");
        if (!el) throw new Error(`No image ${id}`);
        if (el.locked) throw new Error("The image is locked");
        const patch = restoreRatioPatch(el, el.crop ? null : await loadedSizeOf(el));
        guard();
        if (!patch) throw new Error("The image file is not loaded");
        const updated = bump(el, patch);
        if (!write(all().map((e) => (e.id === id ? updated : e)), "Reset image ratio")) throw new Error("Not applied: reset was refused");
        return structuredClone(updated);
      },
      // The selected elements; a selected frame brings its children unless frameChildren is false.
      selected(options) {
        guard();
        const o = isPlain(options) ? options : {};
        return structuredClone(selectedElements(all(), app.state?.selectedElementIds, { frameChildren: o.frameChildren !== false }));
      },
      // The elements that touch the visible part of the canvas.
      inView() {
        guard();
        const rect = viewRect(app.state);
        return rect ? geometry.inArea(liveElements(all()), rect, { includeFrames: true }).map((e) => structuredClone(e)) : [];
      },
      onChange(cb) {
        guard();
        if (typeof cb !== "function") throw new Error("callback required");
        const emitter = app.onChangeEmitter;
        let pending = false;
        let off = null;
        let closed = false;
        const close = () => {
          if (closed) return;
          closed = true;
          try { off?.(); } catch (error) { console.warn("[plexus] unsubscribe failed", error); }
          subs.get(app)?.delete(close);
        };
        off = emitter?.on?.(() => {
          if (pending || closed) return;
          pending = true;
          frame(() => {
            pending = false;
            if (closed || !live()) return;
            try { cb({ uid }); } catch (error) { console.error("[plexus] onChange failed", error); }
          });
        });
        if (!subs.has(app)) subs.set(app, new Set());
        subs.get(app).add(close);
        return close;
      },
    };
    const frozen = Object.freeze(scene);
    return { scene: frozen, release() { released = true; } };
  }

  const registry = {
    sceneFor(app, uid) {
      if (disposed || !app || !uid) return null;
      const cur = scenes.get(app);
      if (cur && cur.uid === uid && !cur.released) return cur.scene;
      cur?.release();
      const made = build(app, uid);
      const entry = { uid, scene: made.scene, release: made.release, released: false };
      const rel = made.release;
      entry.release = () => { entry.released = true; rel(); };
      scenes.set(app, entry);
      return entry.scene;
    },
    sceneOf(uid) {
      if (disposed) return null;
      const ed = native.activeEditor(doc);
      return ed?.app && ed.drawingUid === uid ? registry.sceneFor(ed.app, uid) : null;
    },
    measure,
    setBeforeBulk(fn) { beforeBulk = typeof fn === "function" ? fn : null; },
    setDescribeSource(fn) { describeSource = typeof fn === "function" ? fn : null; },
    beforeBulk(app, uid, label) { runBeforeBulk(app, uid, label); },
    // Appends builder elements to the open drawing (of uid, when given). Refuses when it is not open; never opens one.
    commit(elements, { uid, label = "Build" } = {}) {
      if (disposed) throw new Error(GONE);
      const ed = native.activeEditor(doc);
      if (!ed?.app || (uid && ed.drawingUid !== uid)) throw new Error(NOT_OPEN);
      commitNew(ed.app, ed.drawingUid, elements, label);
    },
    activeApp() { return native.activeEditor(doc)?.app ?? null; },
    activeUid() { return native.activeEditor(doc)?.drawingUid ?? null; },
    activeOuter() { return native.activeEditor(doc)?.outer ?? null; },
    ready(app, timeoutMs) { return native.waitNotLoading(app, timeoutMs, { doc }); },
    release(app) {
      scenes.get(app)?.release();
      scenes.delete(app);
      for (const close of [...(subs.get(app) || [])]) close();
      subs.delete(app);
    },
    onDispose(cb) { disposeHooks.add(cb); return () => disposeHooks.delete(cb); },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const set of subs.values()) for (const close of [...set]) close();
      subs.clear();
      for (const cb of [...disposeHooks]) { try { cb(); } catch (error) { console.warn("[plexus] dispose hook failed", error); } }
      disposeHooks.clear();
    },
  };
  return registry;
}

function subscribe(emitter, type, cb) {
  if (typeof emitter?.on === "function") return emitter.on(type, cb);
  if (typeof emitter?.addEventListener === "function") return emitter.addEventListener(type, cb);
  return undefined;
}

function unsubscribe(emitter, type, cb) {
  if (typeof emitter?.off === "function") return emitter.off(type, cb);
  if (typeof emitter?.removeEventListener === "function") return emitter.removeEventListener(type, cb);
  return undefined;
}

// Wraps host + actions into the frozen window.RoamPlexus object. Nothing here throws into a caller's event loop
// for listener errors; API calls themselves reject/throw normally.
export function createPublicApi({ host, actions, emitter, version, scenes, openDrawing, measure, getCommands, runScripted, renderRef, win = globalThis.window ?? globalThis } = {}) {
  const buckets = new Map();
  const opening = new Map();
  const measureFn = () => measure ?? scenes?.measure;
  const describeSourceOf = (uid) => {
    let regions = [];
    try { regions = host.regionsOf?.(uid) ?? []; } catch (error) { console.warn("[plexus] regions for describe failed", error); }
    return { regions, resolveBlock: (u) => host.pullBlock?.(u)?.string, pull: (u) => host.pullBlock?.(u) };
  };
  scenes?.setDescribeSource?.(describeSourceOf);

  // ---- hooks: viewmode, linkhover, canvascolor ----
  // viewmode and canvascolor are read from the open editor's change stream, and only while someone listens.
  // linkhover is fired by whatever shows the hover preview: it calls RoamPlexus.hook("linkhover", detail) and skips the
  // preview when that returns false.
  const hookBags = new Map(API_HOOKS.map((name) => [name, new Set()]));
  const emitterOffs = [];
  let watcher = null;
  const stopWatch = () => {
    try { watcher?.off?.(); } catch (error) { console.warn("[plexus] hook unwatch failed", error); }
    watcher = null;
  };
  const runHook = (name, detail) => {
    let allowed = true;
    for (const handler of [...(hookBags.get(name) || [])]) {
      try { if (handler(detail) === false) allowed = false; } catch (error) { console.error("[plexus] hook handler failed", error); }
    }
    return allowed;
  };
  function syncWatch() {
    if (!hookBags.get("viewmode").size && !hookBags.get("canvascolor").size) {
      stopWatch();
      while (emitterOffs.length) emitterOffs.pop()();
      return;
    }
    if (!emitterOffs.length && emitter) {
      for (const type of ["editor-open", "editor-close", "scene"]) {
        const cb = () => syncWatch();
        subscribe(emitter, type, cb);
        emitterOffs.push(() => unsubscribe(emitter, type, cb));
      }
    }
    const app = scenes?.activeApp?.() ?? null;
    if (!app) { stopWatch(); return; }
    if (watcher?.app === app) return;
    stopWatch();
    const st = app.state || {};
    const w = { app, uid: scenes.activeUid?.() ?? null, mode: !!st.viewModeEnabled, color: st.viewBackgroundColor ?? null, off: null };
    const check = () => {
      if (scenes?.activeApp?.() !== app) return;
      const now = app.state || {};
      const mode = !!now.viewModeEnabled;
      if (mode !== w.mode) { w.mode = mode; runHook("viewmode", { uid: w.uid, enabled: mode }); }
      const color = now.viewBackgroundColor ?? null;
      if (color !== w.color) { const previous = w.color; w.color = color; runHook("canvascolor", { uid: w.uid, color, previous }); }
    };
    w.off = app.onChangeEmitter?.on?.(check);
    watcher = w;
  }
  scenes?.onDispose?.(() => { stopWatch(); while (emitterOffs.length) emitterOffs.pop()(); for (const bag of hookBags.values()) bag.clear(); });

  // ---- on("create", handler): fires when Plexus creates a drawing, through the API or a command ----
  // Commands reach the host's createDrawing directly, so it is wrapped here (and put back on dispose).
  const createBag = new Set();
  const fireCreate = (detail) => {
    for (const handler of [...createBag]) {
      try { handler(detail); } catch (error) { console.error("[plexus] create handler failed", error); }
    }
  };
  let hostWrapped = false;
  let restoreHost = () => {};
  if (typeof host?.createDrawing === "function") {
    const original = host.createDrawing;
    const wrapper = async function createDrawing(...args) {
      const result = await original.apply(this, args);
      if (result?.uid) fireCreate({ uid: result.uid, pageUid: result.pageUid ?? null });
      return result;
    };
    try {
      host.createDrawing = wrapper;
      hostWrapped = host.createDrawing === wrapper;
      restoreHost = () => { try { if (host.createDrawing === wrapper) host.createDrawing = original; } catch { /* frozen host */ } };
    } catch { hostWrapped = false; }
  }
  scenes?.onDispose?.(() => { createBag.clear(); restoreHost(); });

  // ---- on("scene", handler, { keys, track }) ----
  // keys: app-state keys to watch; track: element ids to watch. Handlers get { uid, keys, ids } (what changed).
  const sceneWatchers = new Set();
  const sceneOffs = [];
  let sceneApp = null;
  let sceneAppOff = null;
  const detachScene = () => {
    try { sceneAppOff?.(); } catch (error) { console.warn("[plexus] scene unwatch failed", error); }
    sceneApp = null;
    sceneAppOff = null;
  };
  function syncSceneWatch() {
    if (!sceneWatchers.size) {
      detachScene();
      while (sceneOffs.length) sceneOffs.pop()();
      return;
    }
    if (!sceneOffs.length && emitter) {
      for (const type of ["editor-open", "editor-close"]) {
        const cb = () => syncSceneWatch();
        subscribe(emitter, type, cb);
        sceneOffs.push(() => unsubscribe(emitter, type, cb));
      }
    }
    const app = scenes?.activeApp?.() ?? null;
    if (!app) { detachScene(); return; }
    if (sceneApp === app) return;
    detachScene();
    sceneApp = app;
    const uid = scenes.activeUid?.() ?? null;
    const elementsOf = () => app.getSceneElementsIncludingDeleted?.() ?? [];
    for (const w of sceneWatchers) w.watch.prime(app.state, elementsOf());
    sceneAppOff = app.onChangeEmitter?.on?.(() => {
      if (scenes?.activeApp?.() !== app) return;
      const elements = elementsOf();
      for (const w of [...sceneWatchers]) {
        const changed = w.watch.check(app.state, elements);
        if (!changed) continue;
        try { w.handler({ uid, keys: changed.keys, ids: changed.ids }); } catch (error) { console.error("[plexus] scene handler failed", error); }
      }
    });
  }
  scenes?.onDispose?.(() => { sceneWatchers.clear(); detachScene(); while (sceneOffs.length) sceneOffs.pop()(); });

  const panelTabs = new Map();
  scenes?.onDispose?.(() => { for (const remove of [...panelTabs.values()]) remove(); panelTabs.clear(); });

  // Elements of a template by name: a starter first, then a saved one on the Plexus/Templates page.
  function templateElements(name) {
    const want = name.trim().toLowerCase();
    const row = api.templates().find((t) => t.id.toLowerCase() === want || String(t.name).toLowerCase() === want);
    if (!row) throw new Error(`Unknown template "${name}"; templates() lists them`);
    if (row.kind === "starter") {
      const starter = STARTERS.find((s) => s.id === row.id);
      return buildStarter(starter, { measure: measureFn(), origin: { x: 0, y: 0 } });
    }
    const drawingUid = host.firstDrawingChild?.(row.id);
    const saved = drawingUid ? host.drawing?.(drawingUid) : null;
    const elements = saved ? liveElements(saved.elements) : [];
    if (!elements.length) throw new Error(`The template "${name}" has no drawing`);
    return remapForInsert(elements, { newId: makeId });
  }

  const api = {
    apiVersion: API_VERSION,
    version: String(version ?? ""),
    isAvailable() {
      try { return !!host?.graphName?.(); } catch { return false; }
    },
    // create({ uid | pageUid | parentUid, name | title, where, template, elements }): the drawing goes under uid (a page or
    // block; by default under the page Drawings/<name>) at where ("last" default, "first" or a position). template is a
    // starter or saved template by name; elements are copied in. Either one opens the new drawing to fill it.
    async create(args) {
      const o = args === undefined || args === null ? {} : args;
      if (!isPlain(o)) throw new Error("create needs an options object");
      for (const key of ["uid", "pageUid", "parentUid", "name", "title", "template"]) if (o[key] !== undefined && o[key] !== null && typeof o[key] !== "string") throw new Error(`${key} must be a string`);
      if (o.where !== undefined && o.where !== "last" && o.where !== "first" && !(Number.isInteger(o.where) && o.where >= 0)) throw new Error("where must be last, first or a position");
      if (o.elements !== undefined && (!Array.isArray(o.elements) || o.elements.some((e) => !isPlain(e)))) throw new Error("elements must be an array of elements");
      if (o.template && o.elements) throw new Error("Use template or elements, not both");
      let initial = null;
      if (o.template) initial = templateElements(String(o.template));
      else if (Array.isArray(o.elements) && o.elements.length) initial = cloneElements(o.elements);
      if (initial && !scenes?.commit) throw new Error("Scenes unavailable");
      const hostArgs = {};
      const parent = o.uid ?? o.parentUid;
      if (o.pageUid) hostArgs.pageUid = o.pageUid;
      if (parent) hostArgs.parentUid = parent;
      const title = o.name ?? o.title;
      if (title) hostArgs.title = title;
      const order = o.where === "first" ? 0 : o.where === "last" ? "last" : o.where ?? o.order;
      if (order !== undefined) hostArgs.order = order;
      const result = await host.createDrawing(hostArgs);
      if (!hostWrapped && result?.uid) fireCreate({ uid: result.uid, pageUid: result.pageUid ?? null });
      try { emitter?.emit?.({ uid: result?.uid, kind: "drawing" }); } catch (error) { console.warn("[plexus] change emit failed", error); }
      if (!initial?.length) return result;
      try {
        await api.whenOpen(result.uid);
        scenes.commit(initial, { uid: result.uid, label: o.template ? "Template" : "Elements" });
      } catch (error) {
        throw new Error(`Created the drawing ${result.uid} but could not fill it: ${error?.message || error}`);
      }
      return { ...result, ids: initial.filter((e) => !e.containerId).map((e) => e.id) };
    },
    dropSubgraph(payload) {
      const elements = snapshotElements(payload || {});
      if (!elements.length) throw new Error("Nothing to commit");
      if (!scenes?.commit) throw new Error("Scenes unavailable");
      scenes.commit(elements, { label: "Snapshot" });
      return elements.length;
    },
    open(uid, { region, frame, sidebar = false } = {}) {
      const frameId = typeof frame === "string" ? frame.trim() : "";
      if (frameId) {
        return Promise.resolve(api.whenOpen(uid, { sidebar })).then((scene) => {
          try {
            scene?.zoomTo?.([frameId]);
          } catch (error) {
            console.warn("[plexus] frame zoom failed", error);
          }
          return scene;
        });
      }
      let isRegion = region;
      if (isRegion == null) isRegion = !!parseRegion(host.pullBlock?.(uid)?.string);
      return isRegion ? actions.openRegion(uid, { sidebar }) : host.openBlock(uid, { sidebar });
    },
    thumbnail(uid, opts) { return actions.thumbnail(uid, opts || {}); },
    async renderRef(ref, opts) { return renderRef ? renderRef(ref, opts) : { ok: false, code: "UNAVAILABLE", error: "Rendering is not available" }; },
    regionsOf(uid) {
      const entries = host.regionsOf(uid);
      let src = { string: "", pageTitle: null };
      try { src = host.labelSource?.(uid) ?? src; } catch (error) { console.warn("[plexus] labelSource failed", error); }
      return entries.map(({ uid: regionUid, region }) => {
        let label = "Drawing · region";
        try {
          label = regionLabel({
            kind: region.kind,
            caption: region.caption ?? "",
            drawingTitle: drawingTitleOf(src.string, src.pageTitle),
            imageAlt: isImageKind(region.kind) ? imageAltAt(src.string, region.i) : null,
            resolveBlock: (u) => host.pullBlock?.(u)?.string,
          });
        } catch (error) { console.warn("[plexus] region label failed", error); }
        if (label == null || String(label).trim() === "Region") label = "Drawing · region";
        if (region.kind === "img" || region.kind === "view") label = "Plexus Diagram · region";
        return { uid: regionUid, kind: region.kind, caption: region.caption ?? "", label };
      });
    },
    linksOf(uid) {
      try {
        const drawing = host.drawing(uid);
        if (drawing == null) return [];
        return linksIn(drawing.elements);
      } catch {
        return [];
      }
    },
    framesOf(uid) {
      try {
        const drawing = host.drawing(uid);
        if (drawing == null) return [];
        return framesIn(drawing.elements);
      } catch {
        return [];
      }
    },
    drawingsOn(pageUid) { return host.drawingsOn(pageUid); },
    scene(uid) { return scenes?.sceneOf?.(uid) ?? null; },
    // A compact description of a drawing, open or closed (its saved scene): { uid, open, revision, frames, shapes, regions, embeds, arrows, text }.
    describe(uid) {
      const open = scenes?.sceneOf?.(uid);
      if (open) return { uid, open: true, ...open.describe() };
      const drawing = (() => { try { return host.drawing(uid) ?? null; } catch { return null; } })();
      if (!drawing || !Array.isArray(drawing.elements)) throw new Error(`Block ${uid} is not a drawing with a saved scene`);
      return { uid, open: false, ...describeScene(drawing.elements, describeSourceOf(uid)), revision: sceneRevision(drawing.elements) };
    },
    build({ style, canvas } = {}) {
      const builder = createBuilder({ style, measure: measure ?? scenes?.measure });
      if (canvas) builder.canvas(canvas);
      let committed = false;
      const pub = {};
      for (const [key, desc] of Object.entries(Object.getOwnPropertyDescriptors(builder))) {
        if (key !== "seal") Object.defineProperty(pub, key, { ...desc, enumerable: true });
      }
      pub.commit = (uid) => {
        if (committed) throw new Error("Already committed");
        if (!scenes?.commit) throw new Error("Scenes unavailable");
        const elements = builder.elements();
        if (!elements.length) throw new Error("Nothing to commit");
        scenes.commit(elements, { uid, label: "Build" });
        committed = true;
        builder.seal();
        return builder.ids();
      };
      return Object.freeze(pub);
    },
    whenOpen(uid, { timeoutMs = 10000, sidebar = false, mode } = {}) {
      if (mode !== undefined && mode !== null && !OPEN_MODES.includes(mode)) return Promise.reject(new Error(`mode must be one of ${OPEN_MODES.join(", ")}`));
      if (opening.has(uid)) return opening.get(uid).promise;
      if (opening.size) return Promise.reject(new Error(`Busy opening ${[...opening.keys()][0]}`));
      let timer = null;
      let offDispose = null;
      const promise = new Promise((resolve, reject) => {
        const fail = (message) => reject(new Error(message));
        timer = setTimeout(() => fail("Timed out"), timeoutMs);
        offDispose = scenes?.onDispose?.(() => fail("Plexus unloaded"));
        (async () => {
          if (!scenes) throw new Error("Scenes unavailable");
          if (!DRAWING_RE.test(String(host.pullBlock?.(uid)?.string ?? ""))) throw new Error("Not a drawing");
          let app = scenes.sceneOf(uid) ? scenes.activeApp() : null;
          if (!app) {
            const active = scenes.activeUid?.();
            if (active && active !== uid) throw new Error("Another drawing is open");
            const opened = await openDrawing?.(uid, { sidebar });
            if (!opened?.app) throw new Error("Could not open drawing");
            app = opened.app;
          }
          if (!(await scenes.ready(app, timeoutMs))) throw new Error("Timed out");
          const scene = scenes.sceneFor(app, uid);
          if (!scene) throw new Error("Plexus unloaded");
          if (mode) {
            // The drawing's own "Drawing mode" option runs when the editor opens and may land after this, so the choice is put back once.
            applyOpenMode(app, mode);
            await new Promise((done) => setTimeout(done, 0));
            if (scenes.activeApp?.() === app) applyOpenMode(app, mode);
          }
          return scene;
        })().then(resolve, reject);
      });
      const entry = { promise };
      opening.set(uid, entry);
      const done = () => { clearTimeout(timer); offDispose?.(); if (opening.get(uid) === entry) opening.delete(uid); };
      promise.then(done, done);
      return promise;
    },
    // LaTeX without a drawing: { svg, width, height } through Roam's KaTeX, or Plexus Extras when chosen and allowed.
    // Rejects with DEPENDENCY_UNAVAILABLE when neither can run; it never asks the person.
    latex: Object.freeze({
      async toSvg(tex, options) {
        const { svg, width, height } = await latexToSvg(win, tex, options, { roam: roamTexOf(win) });
        return { svg, width, height };
      },
    }),
    // The panel docked to the right edge of the open drawing. Tabs a script registers live until its remove function
    // runs or Plexus unloads; render(pane, ctx) may return a cleanup function.
    panel: Object.freeze({
      open(tabId) {
        if (tabId !== undefined && tabId !== null && (typeof tabId !== "string" || !tabId)) throw new Error("tabId must be a tab id");
        const inner = tabId == null ? null : (panelTabs.has(tabId) ? SCRIPT_TAB + tabId : tabId);
        const panelDoc = win?.document;
        if (!panelDoc) throw new Error("The panel needs a page");
        let offset = 0;
        try {
          const w = panelDoc.querySelector?.(".plexus-dock")?.getBoundingClientRect?.().width;
          offset = Number.isFinite(w) && w > 0 ? Math.round(w) : 0;
        } catch { offset = 0; }
        const handle = openSidePanel({ doc: panelDoc, tab: inner, host: scenes?.activeOuter?.() ?? null, rightOffset: offset });
        if (!handle) throw new Error("Could not open the panel");
        if (inner && !handle.show(inner)) throw new Error(`Unknown tab ${tabId}`);
        return true;
      },
      close() { closeSidePanel(); },
      isOpen() { return !!sidePanelHandle()?.isOpen?.(); },
      registerTab(tab) {
        if (!isPlain(tab) || typeof tab.id !== "string" || !tab.id || tab.id.length > 64) throw new Error("tab needs an id of 1 to 64 characters");
        if (typeof tab.title !== "string" || !tab.title) throw new Error("tab needs a title");
        if (typeof tab.render !== "function") throw new Error("tab needs a render function");
        panelTabs.get(tab.id)?.();
        let cleanup = null;
        const inner = {
          id: SCRIPT_TAB + tab.id,
          title: tab.title,
          render(pane, ctx) {
            try {
              const out = tab.render(pane, ctx);
              if (typeof out === "function") cleanup = out;
            } catch (error) {
              pane.textContent = `${tab.title} could not load: ${String(error?.message || error).split("\n")[0]}`;
            }
          },
          dispose() {
            const run = cleanup;
            cleanup = null;
            try { run?.(); } catch (error) { console.warn("[plexus] panel tab cleanup failed", error); }
          },
        };
        const off = registerPanelTab(inner);
        const remove = () => {
          if (panelTabs.get(tab.id) !== remove) return;
          panelTabs.delete(tab.id);
          off();
        };
        panelTabs.set(tab.id, remove);
        return remove;
      },
    }),
    // Copies with new ids and every internal pointer remapped (bound text, containers, arrow bindings, groups, frames).
    cloneElements(input, opts) { return cloneElements(input, opts); },
    boundText(elements, target) { const el = boundTextFor(elements, target); return el ? structuredClone(el) : null; },
    newId() { return makeId(); },
    measureText(text, opts) {
      const { width, height, lines } = measureTextBlock(text, opts || {}, measureFn());
      return { width, height, lines: lines.length };
    },
    wrapText(text, maxWidth, opts) { return wrapTextTo(text, maxWidth, opts || {}, measureFn()); },
    refreshTextSize(element, opts) { return refreshTextSize(element, { ...(opts || {}), measure: measureFn() }); },
    // Starter templates and the templates saved on the Plexus/Templates page.
    templates() {
      const rows = STARTERS.map((s) => ({ id: s.id, name: s.name, kind: "starter" }));
      try {
        const pageUid = host.pageUidByTitle?.(TEMPLATES_PAGE);
        if (pageUid) for (const c of host.pullBlock?.(pageUid)?.children || []) if (rows.length < TEMPLATE_LIST_CAP) rows.push({ id: c.uid, name: plainText(c.string), kind: "saved" });
      } catch (error) { console.warn("[plexus] template list failed", error); }
      return rows;
    },
    // The saved elements of a drawing by block uid (it need not be open). null when the block is not a drawing.
    readDrawing(uid) {
      try {
        const drawing = host.drawing(uid);
        if (drawing == null) return null;
        return { uid, hash: drawing.hash ?? null, elements: withRawText(structuredClone(liveElements(drawing.elements))), open: !!scenes?.sceneOf?.(uid) };
      } catch {
        return null;
      }
    },
    geometry: Object.freeze({
      bounds: (elements) => geometry.bounds(elements),
      largest: (elements) => geometry.largest(elements),
      maxGroups: (elements) => geometry.maxGroups(elements),
      commonGroup: (elements) => geometry.commonGroup(elements),
      sameGroup: (element, elements, opts) => geometry.sameGroup(element, elements, opts),
      inFrame: (frame, elements, opts) => geometry.inFrame(frame, elements, opts),
      inArea: (elements, rect, opts) => geometry.inArea(elements, rect, opts),
      intersectLine: (element, a, b, opts) => geometry.intersectLine(element, a, b, opts),
      blobPoints: (opts) => geometry.blobPoints(opts),
    }),
    color: Object.freeze({
      parse: colorTools.parseColor,
      hex: colorTools.toHex,
      rgb: colorTools.toRgbString,
      hsl: colorTools.toHslString,
      name: colorTools.nameToHex,
      rgbToHsl: colorTools.rgbToHsl,
      hslToRgb: colorTools.hslToRgb,
      lighten: colorTools.lighten,
      darken: colorTools.darken,
      saturate: colorTools.saturate,
      desaturate: colorTools.desaturate,
      mix: colorTools.mix,
      alpha: colorTools.alpha,
      luminance: colorTools.luminance,
      contrast: colorTools.contrast,
      readable: colorTools.readable,
      palette: colorTools.palette,
      cm: colorTools.cm,
    }),
    // Subscribe to "viewmode" ({ uid, enabled }), "linkhover" ({ uid, element, link }; return false to stop the Plexus
    // hover preview) or "canvascolor" ({ uid, color, previous }). Returns the unsubscribe function.
    // "scene" calls back after the open drawing changed: { uid, count } as the scene event does; with options { keys, track }
    // it calls only when one of those app-state keys or tracked element ids changed, with { uid, keys, ids }.
    // "create" calls back with { uid, pageUid } when Plexus creates a drawing, through the API or a command.
    on(name, handler, options) {
      if (name === "scene" || name === "create") {
        if (typeof handler !== "function") throw new Error("handler required");
        if (name === "create") {
          createBag.add(handler);
          return () => { createBag.delete(handler); };
        }
        const { keys, track } = checkWatchOptions(options);
        if (!keys && !track) {
          api.addEventListener("scene", handler);
          return () => api.removeEventListener("scene", handler);
        }
        const w = { handler, watch: createSceneWatch({ keys, track }) };
        sceneWatchers.add(w);
        syncSceneWatch();
        const app = scenes?.activeApp?.() ?? null;
        if (app && sceneApp === app) w.watch.prime(app.state, app.getSceneElementsIncludingDeleted?.() ?? []);
        return () => { sceneWatchers.delete(w); syncSceneWatch(); };
      }
      if (!API_HOOKS.includes(name)) throw new Error(`Unknown hook ${name}`);
      if (typeof handler !== "function") throw new Error("handler required");
      hookBags.get(name).add(handler);
      syncWatch();
      return () => { hookBags.get(name).delete(handler); syncWatch(); };
    },
    // Runs the handlers of a hook. Returns false when one of them vetoed it. Called by the code that owns the event.
    hook(name, detail) {
      if (!API_HOOKS.includes(name)) return true;
      return runHook(name, detail);
    },
    // Runs an agent tool by name, the same one window.RoamExtensionTools["roam-plexus"].tools lists.
    async execute(request) {
      const name = request?.tool;
      if (typeof name !== "string" || !name) return { ok: false, error: "tool is required" };
      const tools = win?.RoamExtensionTools?.[EXTENSION_TOOLS_KEY]?.tools;
      const tool = Array.isArray(tools) ? tools.find((t) => t?.name === name) : null;
      if (!tool || typeof tool.execute !== "function") return { ok: false, error: `Unknown tool ${name}` };
      const args = isPlain(request.args) ? structuredClone(request.args) : {};
      try {
        return await tool.execute(args);
      } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      }
    },
    commands() {
      let list = [];
      try { list = getCommands?.() ?? []; } catch { list = []; }
      return list.map((c) => {
        const row = c.interactive ? { id: c.id, label: c.label, group: c.group ?? "", interactive: true } : { id: c.id, label: c.label, group: c.group ?? "" };
        if (c.when !== undefined) row.when = publicWhen(c.when);
        if (c.hint !== undefined) row.hint = c.hint;
        return row;
      });
    },
    // Extra actions for the selection bar: add(provider) where provider({ selection, elements, editor }) returns
    // [{ id, label, title, run }] or nothing. Returns a function that removes the provider.
    selectionActions: Object.freeze({
      add(provider) {
        if (typeof provider !== "function") throw new Error("provider must be a function");
        return defaultSelectionActions.add(provider);
      },
    }),
    async run(id, { answers, timeoutMs } = {}) {
      let list = [];
      try { list = getCommands?.() ?? []; } catch { list = []; }
      const row = list.find((c) => c.id === id);
      if (!row) return { ok: false, error: "Unknown command" };
      if (Array.isArray(answers) && row.interactive) return { ok: false, error: "This command needs a person" };
      try {
        const call = () => row.run({ focusedUid: null, via: "api" });
        if (Array.isArray(answers) && runScripted) await runScripted(call, answers, { timeoutMs: Math.min(120000, Math.max(1000, Number.isFinite(Number(timeoutMs)) && timeoutMs != null ? Number(timeoutMs) : 20000)) });
        else await call();
        return { ok: true };
      } catch (error) {
        return { ok: false, error: String(error?.message || error) };
      }
    },
    spec() {
      return {
        apiVersion: API_VERSION,
        events: [...API_EVENTS],
        methods: Object.keys(api).filter((key) => typeof api[key] === "function").sort(),
        hooks: [...API_HOOKS],
        // Every addition of apiVersion 9 and 10 with one line on what it does. Dotted names live on a namespace, a scene or a
        // builder. listMethods() has every method, not only the new ones.
        described: { ...API9_DOCS, ...API10_DOCS },
      };
    },
    // Every method by group (api, scene, builder, geometry, color, selectionActions) with its one-line description.
    listMethods() { return listApiMethods(); },
    // The names of the built-in icons that match the query (a starter set when it is empty).
    icons(query, options) {
      const o = isPlain(options) ? options : {};
      if (query !== undefined && query !== null && typeof query !== "string") throw new Error("query must be a string");
      if (o.limit !== undefined && !(Number.isInteger(o.limit) && o.limit >= 1 && o.limit <= 500)) throw new Error("limit must be 1 to 500");
      return searchIcons(query ?? "", { limit: o.limit ?? 60 }).map((icon) => icon.n);
    },
    help() {
      return "RoamPlexus apiVersion 10. Listeners: change, editor-open, editor-close, scene, paste, drop, link-click. on(viewmode | linkhover | canvascolor | paste | drop | scene | create, handler, options). commands() lists the command list, run(id, { answers }) runs one, execute({ tool, args }) runs an agent tool. spec() lists methods and describes the new ones; listMethods() lists all of them. validate(name, value) checks apiVersion, event, method, or a call: validate(\"call\", { method, args }).";
    },
    validate(name, value) {
      // 6 to 9 stay valid so a caller pinned to an earlier apiVersion still passes. The object itself is at 10.
      if (name === "apiVersion") return value === 6 || value === 7 || value === 8 || value === 9 || value === API_VERSION ? { ok: true, data: value } : { ok: false, error: "apiVersion must be 10" };
      if (name === "event") return EVENT_TYPES.has(value) ? { ok: true, data: value } : { ok: false, error: "Unknown event" };
      if (name === "method") return typeof api[value] === "function" || (typeof value === "string" && (Object.hasOwn(API9_DOCS, value) || Object.hasOwn(METHODS, value))) ? { ok: true, data: value } : { ok: false, error: "Unknown method" };
      if (name === "call") return validateCall(value);
      return { ok: false, error: "Unknown name" };
    },
    addEventListener(type, cb) {
      if (!EVENT_TYPES.has(type) || typeof cb !== "function") return;
      if (!buckets.has(type)) buckets.set(type, new Map());
      const bag = buckets.get(type);
      if (bag.has(cb)) return;
      const wrapped = (detail) => {
        try { return cb(detail); } catch (error) { console.error("[plexus] listener failed", error); }
      };
      bag.set(cb, wrapped);
      subscribe(emitter, type, wrapped);
    },
    removeEventListener(type, cb) {
      const bag = buckets.get(type);
      const wrapped = bag?.get(cb);
      if (!wrapped) return;
      bag.delete(cb);
      unsubscribe(emitter, type, wrapped);
    },
  };
  return Object.freeze(api);
}

const fire = (win, type, detail, Ctor) => {
  try {
    const C = Ctor ?? win.CustomEvent ?? globalThis.CustomEvent;
    if (C) win.dispatchEvent(new C(type, { detail }));
  } catch (error) {
    console.warn("[plexus] event dispatch failed", error);
  }
};

export function installPublicApi(api, { win = globalThis.window ?? globalThis, CustomEventCtor } = {}) {
  win.RoamPlexus = api;
  fire(win, "roam-plexus:ready", { apiVersion: API_VERSION }, CustomEventCtor);
}

// Deletes window.RoamPlexus only if it is still ours; always announces unload.
export function uninstallPublicApi(api, { win = globalThis.window ?? globalThis, CustomEventCtor } = {}) {
  const ours = win.RoamPlexus === api;
  if (ours) delete win.RoamPlexus;
  defaultSelectionActions.clear();
  fire(win, "roam-plexus:unload", { apiVersion: API_VERSION }, CustomEventCtor);
  return ours;
}
