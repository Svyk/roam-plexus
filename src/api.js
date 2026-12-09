import { directGuard } from "./host/guard.js";
import { drawingTitleOf, imageAltAt, isImageKind, regionLabel } from "./model/label.js";
import { linksIn } from "./model/links.js";
import { framesIn } from "./model/frames.js";
import { createBuilder } from "./model/build.js";
import { chartToElements } from "./model/ce.js";
import { parseRegion } from "./model/region.js";
import { commonBounds, liveElements, normalizeSvgSize, sceneToViewport, viewportToScene } from "./model/scene.js";
import { snapshotElements } from "./model/snapshot.js";
import * as geometry from "./model/geometry-api.js";
import * as colorTools from "./model/color-tools.js";
import { boundTextFor, cloneElements, makeId, reorderElements } from "./model/clone-tools.js";
import { measureTextBlock, refreshTextSize, wrapTextTo } from "./model/text-api.js";
import { STARTERS } from "./model/templates.js";
import { plainText } from "./model/mindmap.js";

export const API_VERSION = 9;
export const API_HOOKS = Object.freeze(["viewmode", "linkhover", "canvascolor"]);
const TEMPLATES_PAGE = "Plexus/Templates";
const EXTENSION_TOOLS_KEY = "roam-plexus";
const TEMPLATE_LIST_CAP = 200;
export const API_EVENTS = Object.freeze(["change", "editor-open", "editor-close", "scene", "paste", "drop", "link-click"]);
const EVENT_TYPES = new Set(API_EVENTS);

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
  on: "Subscribe to viewmode, linkhover (return false to stop the hover preview) or canvascolor; returns an unsubscribe function.",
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

// Per-editor scene objects for window.RoamPlexus.scene(uid). native supplies activeEditor, addViaPaste,
// waitNotLoading, captureSelectionSvg and zoomTo. guard supplies guardedWrite (the shrink guard; default: a direct write).
// beforeBulk(app, uid, label) runs before every bulk write (builder commit, addChart); setBeforeBulk rebinds it later.
// measure(text, fontSize) sizes text for builders and charts (Excalifont only; other families are estimated).
export function createSceneRegistry({ native, doc = globalThis.document, raf = globalThis.requestAnimationFrame, guard: writeGuard = directGuard, beforeBulk: initialBeforeBulk, measure } = {}) {
  let disposed = false;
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
      elements() { guard(); return structuredClone(liveElements(all())); },
      appState() {
        guard();
        const s = app.state || {};
        return { scrollX: s.scrollX, scrollY: s.scrollY, zoom: s.zoom?.value ?? s.zoom, selectedElementIds: { ...(s.selectedElementIds || {}) }, theme: s.theme, width: s.width, height: s.height };
      },
      add(elements, { select = true, at = "keep" } = {}) {
        guard();
        if (!Array.isArray(elements) || !elements.length) throw new Error("add needs a non-empty array");
        if (elements.some((e) => e?.type === "image")) throw new Error("image elements are not supported");
        const inputs = elements.map((e) => structuredClone(e));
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
        const applied = write(els.map((e) => (doomed.has(e.id) && !e.isDeleted ? bump(e, { isDeleted: true }) : e)), "Remove", { force: force === true });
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
      select(ids) {
        guard();
        const selection = {};
        for (const id of ids || []) selection[id] = true;
        app.updateScene({ appState: { selectedElementIds: selection, selectedGroupIds: {} } });
      },
      zoomTo(ids) {
        guard();
        const set = new Set(ids || []);
        const els = liveElements(all()).filter((e) => set.has(e.id));
        if (!els.length) throw new Error("No elements to zoom to");
        native.zoomTo(app, commonBounds(els));
      },
      // opts { theme: "light" | "dark", background: colour | "transparent" | null, padding, gridSize }: set for the capture
      // only and put back after. The grid is never part of an export, so gridSize is checked and otherwise ignored.
      async exportSvg(ids, opts) {
        guard();
        const list = ids?.length ? ids : liveElements(all()).map((e) => e.id);
        const svg = await withExportState(opts, () => native.captureSelectionSvg(app, list));
        guard();
        return normalizeSvgSize(svg);
      },
      // PNG of the elements as a Blob (null when the capture failed). opts as exportSvg, plus scale 1 to 4.
      async exportPng(ids, opts) {
        guard();
        if (typeof native.captureSelectionPng !== "function") throw new Error("PNG export is not available");
        const list = ids?.length ? ids : liveElements(all()).map((e) => e.id);
        const o = isPlain(opts) ? opts : {};
        if (o.scale !== undefined && !(Number.isFinite(o.scale) && o.scale >= 1 && o.scale <= 4)) throw new Error("scale must be 1 to 4");
        const blob = await withExportState(o, () => native.captureSelectionPng(app, list, { scale: o.scale ?? 2, dark: o.theme === "dark", padding: Number.isFinite(o.padding) ? o.padding : null }));
        guard();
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
export function createPublicApi({ host, actions, emitter, version, scenes, openDrawing, measure, getCommands, runScripted, win = globalThis.window ?? globalThis } = {}) {
  const buckets = new Map();
  const opening = new Map();
  const measureFn = () => measure ?? scenes?.measure;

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

  const api = {
    apiVersion: API_VERSION,
    version: String(version ?? ""),
    isAvailable() {
      try { return !!host?.graphName?.(); } catch { return false; }
    },
    async create(args) {
      const result = await host.createDrawing(args || {});
      try { emitter?.emit?.({ uid: result?.uid, kind: "drawing" }); } catch (error) { console.warn("[plexus] change emit failed", error); }
      return result;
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
    whenOpen(uid, { timeoutMs = 10000, sidebar = false } = {}) {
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
          return scene;
        })().then(resolve, reject);
      });
      const entry = { promise };
      opening.set(uid, entry);
      const done = () => { clearTimeout(timer); offDispose?.(); if (opening.get(uid) === entry) opening.delete(uid); };
      promise.then(done, done);
      return promise;
    },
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
        return { uid, hash: drawing.hash ?? null, elements: structuredClone(liveElements(drawing.elements)), open: !!scenes?.sceneOf?.(uid) };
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
    on(name, handler) {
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
        if (c.when !== undefined) row.when = c.when;
        if (c.hint !== undefined) row.hint = c.hint;
        return row;
      });
    },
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
        // Every addition of apiVersion 9 with one line on what it does. Dotted names live on a namespace, a scene or a builder.
        described: { ...API9_DOCS },
      };
    },
    help() {
      return "RoamPlexus apiVersion 9. Listeners: change, editor-open, editor-close, scene, paste, drop, link-click. Hooks: on(viewmode | linkhover | canvascolor, handler). commands() lists the command list, run(id, { answers }) runs one, execute({ tool, args }) runs an agent tool. spec() lists methods and describes the new ones. validate(name, value) checks apiVersion, event, or method.";
    },
    validate(name, value) {
      // 6, 7 and 8 stay valid so a caller pinned to an earlier apiVersion still passes. The object itself is at 9.
      if (name === "apiVersion") return value === 6 || value === 7 || value === 8 || value === API_VERSION ? { ok: true, data: value } : { ok: false, error: "apiVersion must be 9" };
      if (name === "event") return EVENT_TYPES.has(value) ? { ok: true, data: value } : { ok: false, error: "Unknown event" };
      if (name === "method") return typeof api[value] === "function" || (typeof value === "string" && Object.hasOwn(API9_DOCS, value)) ? { ok: true, data: value } : { ok: false, error: "Unknown method" };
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
  fire(win, "roam-plexus:unload", { apiVersion: API_VERSION }, CustomEventCtor);
  return ours;
}
