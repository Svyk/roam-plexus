// Snip: cut a part of a drawing into a region block you can paste anywhere. One gesture: drag a box over the open
// drawing (Shift+Alt+S, the toolbar, the command list) or over a picture of it in the outline (the hover bar's scissors,
// or the button on a drawing block's own preview). On release the region block `k=box` is written, ((uid)) is on the
// clipboard (with the picture as text/html for apps outside Roam) and a toast offers Insert on today's page, Insert below
// and Undo. Pasting a region ref onto another drawing places its picture, linked to the region and redrawn when the
// source changes; a click on such a link opens the source drawing zoomed to the region.
// Graph writes: only on the user's snip, insert or undo, and in a scripted run.
import { bump, replaceById } from "../model/elements.js";
import { matchesSpec, parseCustomKeys, resolveKey } from "../model/keymap.js";
import { baseElement } from "../model/embeds.js";
import { fnv1a } from "../model/hash.js";
import { RESERVED_KINDS, geometryKey, normalizeBox, parseRegion } from "../model/region.js";
import { sceneToViewport, viewportToScene } from "../model/scene.js";
import {
  isSnipPicture, pastedSnipUid, pictureMapper, pictureSceneRect, pictureSize, refreshedPicture, snapTargets, snipMeta,
  snipPicture, stalePictures,
} from "../model/snip.js";
import { SNIP_EVENT, SNIP_ICON, resolveRegionTarget } from "../view/regionref.js";
import { startSnipTool } from "../view/snip-tool.js";
import { createSnipFlow } from "../view/snip-flow.js";
import { uiIconSvg } from "../model/ui-icons.js";

export const id = "snip";
export const group = "Regions";

export const SNIP_HOTKEY = "Shift+Alt+S";
const PREVIEW_SEL = "img.rm-inline-img--excalidraw";
const SKIP_SEL = ".plexus-offscreen, .plexus-dock, .excalidraw-outer-container.full-screen";
const PLAIN_WINDOW_MS = 100;
const THUMB_WIDTH = 1600;
const UID_REF_RE = /^\s*\(\(([A-Za-z0-9_-]{9})\)\)\s*$/;

const states = new WeakMap();

function stateOf(env) {
  let s = states.get(env);
  if (!s) {
    s = { tool: null, flow: null };
    states.set(env, s);
  }
  return s;
}

const thumbnailOf = (env) => (uid) => {
  try { return env.plexus()?.thumbnail?.(uid, { maxWidth: THUMB_WIDTH, render: true }) ?? null; } catch { return null; }
};

function flowOf(env) {
  const s = stateOf(env);
  if (!s.flow) s.flow = createSnipFlow({ host: env.host, api: env.api, doc: env.doc, win: env.win, toast: env.toast, thumbnail: thumbnailOf(env) });
  return s.flow;
}

const blobToDataUrl = (env, blob) => new Promise((resolve) => {
  try {
    const Reader = env.win?.FileReader ?? globalThis.FileReader;
    if (!Reader || !blob) { resolve(null); return; }
    const reader = new Reader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  } catch { resolve(null); }
});

const isText = (t) => {
  const tag = String(t?.tagName ?? "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || t?.isContentEditable === true;
};

// The region a block uid holds, when it is one Plexus draws: { region } or null.
function regionAt(env, uid) {
  let block = null;
  try { block = env.host?.pullBlock?.(uid) ?? null; } catch { block = null; }
  const region = block ? parseRegion(block.string) : null;
  if (!region?.supported || RESERVED_KINDS.includes(region.kind)) return null;
  return region;
}

// The hash of the picture a region shows now (the key the thumbnail cache uses), or null.
function regionHash(env, uid, region = regionAt(env, uid)) {
  if (!region) return null;
  try {
    const target = resolveRegionTarget(env.host, region);
    if (target.error) return null;
    return fnv1a(`${geometryKey(region)}|${target.hash}`);
  } catch { return null; }
}

// Scene size of a region's picture: its box for drawing regions, else the decoded picture's own size.
async function regionSize(env, region, blob) {
  try {
    const target = resolveRegionTarget(env.host, region);
    const b = target?.sceneBox?.bbox;
    if (b) return { w: b[2] - b[0], h: b[3] - b[1] };
  } catch { /* fall through to the picture */ }
  try {
    const make = env.win?.createImageBitmap ?? globalThis.createImageBitmap;
    if (typeof make !== "function") return null;
    const bitmap = await make(blob);
    const out = { w: bitmap.width, h: bitmap.height };
    bitmap.close?.();
    return out;
  } catch { return null; }
}

// The open drawing: drag a box, then write the snip. Scripted runs take the box as x, y, w, h answers.
export async function snipInEditor(env) {
  const ed = env.need();
  if (!ed) return null;
  const s = stateOf(env);
  if (env.scripted()) {
    const values = await env.form({
      title: "Snip part of drawing",
      submitLabel: "Snip",
      fields: ["x", "y", "w", "h"].map((key) => ({ key, label: key, type: "number", value: key === "w" || key === "h" ? 200 : 0 })),
    });
    if (!values) return null;
    const box = normalizeBox([values.x, values.y, values.w, values.h]);
    if (!box) { env.toast("A snip is at least 8 by 8"); return null; }
    const out = await flowOf(env).snip({
      drawingUid: ed.drawingUid, rect: { x1: box[0], y1: box[1], x2: box[0] + box[2], y2: box[1] + box[3] }, elements: env.live(ed.app), quiet: true,
    });
    return out?.uid ?? null;
  }
  if (s.tool) { s.tool.cancel(); s.tool = null; return null; }
  const app = ed.app;
  const st = app.state ?? {};
  const zoom = (typeof st.zoom === "number" ? st.zoom : st.zoom?.value) || 1;
  const area = { left: st.offsetLeft || 0, top: st.offsetTop || 0, width: st.width || 0, height: st.height || 0 };
  const handle = startSnipTool({
    doc: env.doc, area,
    toScene: (x, y) => viewportToScene({ x, y, appState: app.state }),
    toScreen: (x, y) => sceneToViewport({ x, y, appState: app.state }),
    targets: snapTargets(env.live(app)),
    unitsPerPx: 1 / zoom,
  });
  s.tool = handle;
  const rect = await handle.promise;
  if (s.tool === handle) s.tool = null;
  if (!rect || env.editor()?.app !== app) return null;
  const out = await flowOf(env).snip({ drawingUid: ed.drawingUid, rect, elements: env.live(app) });
  return out?.uid ?? null;
}

// A picture of a drawing in a block: drag a box over it. sceneRect is the scene rectangle the picture shows.
export async function snipPictureOf(env, { img, drawingUid, sceneRect, blockUid = null } = {}) {
  if (!img || !drawingUid || env.scripted()) return null;
  const s = stateOf(env);
  if (s.tool) { s.tool.cancel(); s.tool = null; }
  const r = img.getBoundingClientRect?.();
  const map = r ? pictureMapper({ left: r.left, top: r.top, width: r.width, height: r.height }, sceneRect) : null;
  if (!map) { env.toast("That picture is not ready yet"); return null; }
  let elements = [];
  try { elements = env.host?.drawing?.(drawingUid)?.elements ?? []; } catch { elements = []; }
  const handle = startSnipTool({
    doc: env.doc, area: { left: r.left, top: r.top, width: r.width, height: r.height },
    toScene: map.toScene, toScreen: map.toScreen, targets: snapTargets(elements), unitsPerPx: map.unitsPerPx,
  });
  s.tool = handle;
  const rect = await handle.promise;
  if (s.tool === handle) s.tool = null;
  if (!rect) return null;
  const out = await flowOf(env).snip({ drawingUid, rect, elements, belowOf: blockUid });
  return out?.uid ?? null;
}

// The picture of a region on the open drawing, linked to it. at: scene point for its centre.
export async function placeRegionPicture(env, ed, uid, at) {
  const region = regionAt(env, uid);
  if (!region) return null;
  let blob = null;
  try { blob = await thumbnailOf(env)(uid); } catch { blob = null; }
  if (!blob) { env.toast("Could not draw that region"); return null; }
  if (env.editor()?.app !== ed.app) return null;
  const [dataURL, dims] = await Promise.all([blobToDataUrl(env, blob), regionSize(env, region, blob)]);
  const size = dims ? pictureSize(dims.w, dims.h) : null;
  if (!dataURL || !size) { env.toast("Could not draw that region"); return null; }
  if (env.editor()?.app !== ed.app) return null;
  const fileId = env.newId();
  if (!env.addFiles(ed, [{ id: fileId, dataURL, mimeType: blob.type || "image/png", created: Date.now() }])) { env.toast("Could not add the image file"); return null; }
  const el = snipPicture(baseElement(env.newId(), "image", 0, 0, 0, 0), { fileId, uid, hash: regionHash(env, uid, region), at, size });
  env.insert(ed, "Paste region", [el]);
  return el.id;
}

// Redraws the region pictures on the open drawing whose source changed. No undo step: nobody asked for it.
export async function refreshPictures(env, ed) {
  const own = ed.drawingUid;
  const hashOf = (uid) => {
    const region = regionAt(env, uid);
    // A picture of the drawing it sits on would chase its own changes.
    if (!region || region.drawingUid === own) return null;
    return regionHash(env, uid, region);
  };
  const stale = stalePictures(env.live(ed.app), hashOf);
  if (!stale.length) return 0;
  const changed = new Map();
  for (const el of stale) {
    const uid = snipMeta(el).uid;
    const region = regionAt(env, uid);
    let blob = null;
    try { blob = await thumbnailOf(env)(uid); } catch { blob = null; }
    if (!blob || env.editor()?.app !== ed.app) continue;
    const [dataURL, dims] = await Promise.all([blobToDataUrl(env, blob), regionSize(env, region, blob)]);
    if (!dataURL || !dims) continue;
    const fileId = env.newId();
    if (!env.addFiles(ed, [{ id: fileId, dataURL, mimeType: blob.type || "image/png", created: Date.now() }])) continue;
    changed.set(el.id, refreshedPicture(el, { fileId, hash: hashOf(uid), w: dims.w, h: dims.h }));
  }
  if (!changed.size || env.editor()?.app !== ed.app) return 0;
  env.apply(ed, "Refresh region pictures", (current) => replaceById(current, new Map(current.filter((e) => changed.has(e.id) && isSnipPicture(e)).map((e) => [e.id, bump(e, changed.get(e.id))]))), { undo: false });
  return changed.size;
}

export function commands(env) {
  return [
    {
      id: "snip",
      label: "Snip part of drawing",
      keywords: ["cut", "crop", "region", "screenshot", "box", "reference", "clipboard"],
      when: "any",
      interactive: true,
      icon: SNIP_ICON,
      short: "Snip",
      hotkey: SNIP_HOTKEY,
      hint: "Drag a box to copy a ref to that part",
      run: () => snipInEditor(env),
    },
  ];
}

export function setup(env) {
  const doc = env.doc;
  if (!doc?.addEventListener) return () => {};
  const win = env.win;
  const offs = [];
  const listen = (target, type, fn, opts) => { offs.push(env.listen(target, type, fn, opts)); };

  // Shift+Alt+S (or user override) on the open drawing.
  listen(doc, "keydown", (e) => {
    const snipSpec = resolveKey("snip", parseCustomKeys(env.settings?.()?.customKeys));
    if (!snipSpec || e.isComposing || e.repeat || !matchesSpec(e, snipSpec)) return;
    if (isText(e.target)) return;
    const ed = env.editor();
    if (!ed?.app || ed.app.state?.editingTextElement) return;
    const t = e.target;
    const inside = t === doc.body || t === doc.documentElement || ed.outer?.contains?.(t) || ed.el?.contains?.(t);
    if (!inside) return;
    e.preventDefault?.();
    e.stopImmediatePropagation?.();
    e.stopPropagation?.();
    Promise.resolve(snipInEditor(env)).catch((error) => console.warn("[plexus] snip failed", error));
  }, { capture: true });

  // The Snip button of a region embed's hover bar.
  listen(doc, SNIP_EVENT, (e) => {
    const d = e?.detail;
    if (!d?.img || !d.drawingUid || !Array.isArray(d.sceneRect)) return;
    Promise.resolve(snipPictureOf(env, d)).catch((error) => console.warn("[plexus] snip failed", error));
  });

  // A drawing block's own preview: a scissors button in its top-right corner while the pointer is on it.
  let hoverBtn = null;
  let hoverImg = null;
  const hideHover = () => {
    hoverBtn?.remove?.();
    hoverImg = null;
  };
  const ensureBtn = () => {
    if (hoverBtn) return hoverBtn;
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "plexus-portal plexus-snip-preview";
    b.title = `Snip part of drawing (${SNIP_HOTKEY} in the drawing)`;
    b.setAttribute("aria-label", "Snip part of drawing");
    b.innerHTML = uiIconSvg(SNIP_ICON, { size: 16 });
    b.addEventListener("mousedown", (ev) => { ev.preventDefault?.(); ev.stopPropagation?.(); });
    b.addEventListener("pointerdown", (ev) => { ev.stopPropagation?.(); });
    b.addEventListener("click", (ev) => {
      ev.preventDefault?.();
      ev.stopPropagation?.();
      const img = hoverImg;
      hideHover();
      if (!img) return;
      const uid = env.host?.blockUidFromNode?.(img);
      let drawing = null;
      try { drawing = uid ? env.host?.drawing?.(uid) : null; } catch { drawing = null; }
      if (!drawing) { env.toast("Could not read this drawing"); return; }
      const sceneRect = pictureSceneRect({ elements: drawing.elements, appState: drawing.appState });
      Promise.resolve(snipPictureOf(env, { img, drawingUid: uid, sceneRect, blockUid: uid })).catch((error) => console.warn("[plexus] snip failed", error));
    });
    b.addEventListener("pointerleave", (ev) => { if (ev.relatedTarget !== hoverImg) hideHover(); });
    hoverBtn = b;
    return b;
  };
  listen(doc, "pointerover", (e) => {
    const t = e.target;
    if (t === hoverImg || t === hoverBtn) return;
    if (!t?.matches?.(PREVIEW_SEL) || t.closest?.(SKIP_SEL)) return;
    const r = t.getBoundingClientRect?.();
    if (!r || r.width < 48 || r.height < 32) return;
    const b = ensureBtn();
    hoverImg = t;
    b.style.left = `${Math.round(r.right - 64)}px`;
    b.style.top = `${Math.round(r.top + 4)}px`;
    if (b.parentNode !== doc.body) doc.body.append(b);
    const fs = t.closest?.(".rm-inline-img__resize")?.querySelector?.("a.bp3-icon-fullscreen")?.getBoundingClientRect?.();
    if (fs && fs.width > 0 && fs.height > 0) {
      b.style.left = `${Math.round(fs.left - (b.offsetWidth || 28) - 6)}px`;
      b.style.top = `${Math.round(fs.top)}px`;
    }
  });
  listen(doc, "pointerout", (e) => {
    if (!hoverImg || e.target !== hoverImg) return;
    if (e.relatedTarget && (e.relatedTarget === hoverBtn || hoverBtn?.contains?.(e.relatedTarget))) return;
    hideHover();
  });
  listen(doc, "scroll", () => { if (hoverImg) hideHover(); }, { capture: true, passive: true });

  // Pasting one of our snips into a Roam block: the plain ((uid)), never the picture Roam would make of the html.
  listen(doc, "paste", (e) => {
    const t = e.target;
    if (String(t?.tagName ?? "").toUpperCase() !== "TEXTAREA" || t.closest?.(".excalidraw")) return;
    const cd = e.clipboardData;
    const uid = pastedSnipUid(cd?.getData?.("text/plain"), cd?.getData?.("text/html"));
    if (!uid) return;
    e.preventDefault?.();
    e.stopImmediatePropagation?.();
    try { doc.execCommand?.("insertText", false, `((${uid}))`); } catch (error) { console.warn("[plexus] snip paste failed", error); }
  }, { capture: true });

  // Pasting a region ref onto the open drawing places the region's picture, linked to it. Shift paste stays plain text;
  // "Paste refs as: link" keeps its link node.
  let pointer = null;
  let plainAt = -Infinity;
  let offMove = null;
  const trackPointer = (ed) => {
    offMove?.();
    offMove = ed?.el ? env.listen(ed.el, "pointermove", (e) => { pointer = { x: e.clientX, y: e.clientY }; }, { passive: true }) : null;
  };
  listen(doc, "keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.code === "KeyV" || String(e.key).toLowerCase() === "v")) plainAt = Date.now();
  }, { capture: true });
  listen(doc, "paste", (e) => {
    if (e.defaultPrevented) return;
    const ed = env.editor();
    if (!ed?.app || isText(e.target) || ed.app.state?.editingTextElement || ed.app.state?.viewModeEnabled) return;
    if (Date.now() - plainAt <= PLAIN_WINDOW_MS) return;
    if (env.settings()?.pasteRefs === "link") return;
    const cd = e.clipboardData;
    if (!cd || cd.files?.length) return;
    const m = UID_REF_RE.exec(String(cd.getData?.("text/plain") ?? ""));
    if (!m || !regionAt(env, m[1])) return;
    let under = null;
    try { under = pointer ? doc.elementFromPoint?.(pointer.x, pointer.y) : null; } catch { under = null; }
    const onCanvas = !!under && String(under.tagName ?? "").toUpperCase() === "CANVAS" && !!ed.el?.contains?.(under);
    if (!onCanvas) return;
    e.preventDefault?.();
    e.stopImmediatePropagation?.();
    e.stopPropagation?.();
    const at = viewportToScene({ x: pointer.x, y: pointer.y, appState: ed.app.state });
    Promise.resolve(placeRegionPicture(env, ed, m[1], at)).catch((error) => console.warn("[plexus] region paste failed", error));
  }, { capture: true });

  // A link to a region opens its drawing zoomed to it, not the bare block.
  let linkApi = null;
  const onLinkClick = (detail) => {
    const uid = detail?.uid;
    if (!uid || detail.cancelled || !regionAt(env, uid)) return undefined;
    detail.preventDefault?.();
    Promise.resolve(env.plexus()?.open?.(uid, { region: true, sidebar: !!detail.sidebar })).catch((error) => console.warn("[plexus] open region failed", error));
    return false;
  };
  const hookLinks = () => {
    if (linkApi) return;
    const api = env.plexus();
    if (typeof api?.addEventListener !== "function") return;
    api.addEventListener("link-click", onLinkClick);
    linkApi = api;
  };
  hookLinks();

  const timers = new Set();
  let stopped = false;
  const later = (fn, ms) => {
    const set = win?.setTimeout ? win.setTimeout.bind(win) : setTimeout;
    const t = set(() => { timers.delete(t); if (!stopped) fn(); }, ms);
    timers.add(t);
  };
  offs.push(env.onEditorOpen((ed) => {
    hookLinks();
    trackPointer(ed);
    let tries = 100;
    const go = () => {
      if (stopped || env.editor()?.app !== ed.app) return;
      if (ed.app?.state?.isLoading === true) { if (tries-- > 0) later(go, 50); return; }
      if (ed.app?.state?.viewModeEnabled === true) return;
      if (!env.live(ed.app).some(isSnipPicture)) return;
      Promise.resolve(refreshPictures(env, ed)).catch((error) => console.warn("[plexus] region picture refresh failed", error));
    };
    go();
  }));
  offs.push(env.onEditorClose(() => {
    offMove?.();
    offMove = null;
    pointer = null;
    const s = stateOf(env);
    s.tool?.cancel?.();
    s.tool = null;
  }));

  return () => {
    stopped = true;
    for (const t of timers) { try { (win?.clearTimeout ?? clearTimeout)(t); } catch { /* gone */ } }
    timers.clear();
    for (const off of offs.splice(0)) { try { off?.(); } catch { /* gone */ } }
    offMove?.();
    offMove = null;
    hideHover();
    hoverBtn = null;
    if (linkApi) { try { linkApi.removeEventListener("link-click", onLinkClick); } catch { /* gone */ } linkApi = null; }
    const s = stateOf(env);
    s.tool?.cancel?.();
    s.tool = null;
    s.flow?.dispose?.();
    s.flow = null;
  };
}
