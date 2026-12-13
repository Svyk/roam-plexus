import { parseRegion, geometryKey, isContainerString, RESERVED_KINDS } from "../model/region.js";
import { coverBoxes, occluderIds } from "../model/slides.js";
import { exportBounds, naturalToScene, sceneToNatural, viewPngCropRect } from "../model/scene.js";
import { pictureSceneRect, regionBBox } from "../model/snip.js";
import { clipPolyToUnit, imageCropRect, parseImageRefs, polyBBox, polyToLocal } from "../model/image.js";
import { fnv1a } from "../model/hash.js";
import { cropKey, png2xKey, thumbKey } from "../host/cache.js";
import { cropCanvasToBlob } from "../host/cold-render.js";
import { backgroundOf, cropToBlob, loadImageBitmap } from "../host/image-source.js";
import { hostDarkMarker, isHostDark } from "../host/theme.js";
import { REF_ANCHORS, anchorPosition, cardScale, clampWidth, copyablePatch, figureWidthPx, optionsPatch, parseSizeToken, pixelBox, sizeToken, overrideKey, parseOverrides, refContext, resolveCaption, resolveDisplay, withOverride } from "../model/refdisplay.js";
import { frameChoices, viewKey, viewRegion } from "../model/embeds.js";
import { clipCovers, frameBandCovers } from "../model/frame-clip.js";
import { createLongPress, dragWidth, keyWidth } from "../model/viewer-tools.js";
import { createLightbox } from "./lightbox.js";
import { openFormPrompt } from "./form-prompt.js";
import { KIND_WORDS, drawingTitleOf, imageAltAt, regionContext, regionLabel } from "../model/label.js";
import { createCropPopover } from "./crop-popover.js";
import { captionLinks, parseRoamLink } from "../model/links.js";
import { navigateToTarget } from "../host/links.js";
import { createEmbedBar, BAR_DELAY_MS } from "./embed-bar.js";
import { createLens } from "./embed-lens.js";
import { LENS_STEP, PAD_KINDS, keepPadding, lensGeometry, linkMarks, viewChoices } from "../model/embed-lens.js";
import { carryPatch, findByHead, fullPatch, keptRegion, swapRef } from "../model/keep-region.js";

const CLAIMED = "data-plexus-claimed";
const ALIAS_CLAIMED = "data-plexus-alias";
const FAIL_TTL_MS = 60000;
const PRUNE_FLOOR = 64;
export const IMAGE_SETTLE_MS = 1200;
export const PLAIN_SETTLE_MS = 150;

export const IMAGE_KINDS = new Set(["imgrect", "imgpoly"]);
export const isImageKind = (kind) => IMAGE_KINDS.has(kind);

const ATTR_RE = /^\s*([^:\n]+)::(.*)$/;

function childText(child) {
  if (typeof child === "string") return child;
  if (child && typeof child.string === "string") return child.string;
  return "";
}

function attrName(text) {
  if (typeof text !== "string") return null;
  const m = ATTR_RE.exec(text);
  if (!m) return null;
  const name = m[1].trim();
  if (!name || !m[2].trim() || name.startsWith("BT_attr")) return null;
  return name;
}

export function regionMeta(children) {
  const list = Array.isArray(children) ? children : [];
  const hover = [];
  const attrs = [];
  for (let i = 0; i < list.length; i += 1) {
    const text = childText(list[i]);
    if (hover.length < 5) hover.push(text);
    if (attrName(text)) attrs.push(list[i]);
  }
  return { count: list.length, hover, attrs };
}

export function regionMatchesTag(strings, tag) {
  if (tag == null || tag === "") return true;
  const list = Array.isArray(strings) ? strings : [];
  const hash = `#${tag}`;
  const wiki = `[[${tag}]]`;
  const hashWiki = `#[[${tag}]]`;
  return list.some((item) => {
    const text = typeof item === "string" ? item : childText(item);
    return text.includes(hashWiki) || text.includes(wiki) || text.includes(hash);
  });
}

const pt = (v) => (Array.isArray(v) ? v : [v.x, v.y]);

// Natural-image fraction rect -> fractions of the displayed element box, clipped to what the crop shows.
// Null when nothing is visible. With no crop the fraction is returned unchanged.
export function displayedRect(el, f) {
  if (!el?.crop) return f;
  const [ax, ay] = pt(naturalToScene(el, [f[0], f[1]]));
  const [bx, by] = pt(naturalToScene(el, [f[0] + f[2], f[1] + f[3]]));
  const x1 = Math.max(el.x, Math.min(ax, bx));
  const y1 = Math.max(el.y, Math.min(ay, by));
  const x2 = Math.min(el.x + el.width, Math.max(ax, bx));
  const y2 = Math.min(el.y + el.height, Math.max(ay, by));
  if (!(x2 > x1) || !(y2 > y1)) return null;
  return [(x1 - el.x) / el.width, (y1 - el.y) / el.height, (x2 - x1) / el.width, (y2 - y1) / el.height];
}

// Natural-image polygon (flat fractions) -> displayed-box fractions, clipped to the box. Null when nothing is visible.
export function displayedPoly(el, p) {
  if (!el?.crop) return p;
  const out = [];
  for (let i = 0; i + 1 < p.length; i += 2) {
    const [sx, sy] = pt(naturalToScene(el, [p[i], p[i + 1]]));
    out.push((sx - el.x) / el.width, (sy - el.y) / el.height);
  }
  return clipPolyToUnit(out);
}

// Image-tool output (fractions of the displayed box) -> natural-image fractions, the stored form.
export function displayedToNatural(el, picked) {
  if (!el?.crop) return picked;
  const toNat = (fx, fy) => pt(sceneToNatural(el, [el.x + fx * el.width, el.y + fy * el.height]));
  if (Array.isArray(picked)) {
    const [x1, y1] = toNat(picked[0], picked[1]);
    const [x2, y2] = toNat(picked[0] + picked[2], picked[1] + picked[3]);
    return [x1, y1, x2 - x1, y2 - y1];
  }
  const p = [];
  for (let i = 0; i + 1 < picked.p.length; i += 2) p.push(...toNat(picked.p[i], picked.p[i + 1]));
  return { p };
}

// The event the hover bar's Snip button sends from an embed: detail { drawingUid, img, sceneRect, blockUid, regionUid }.
export const SNIP_EVENT = "plexus:snip";
export const SNIP_ICON = "scissors";

// The scene rectangle [x1, y1, x2, y2] a region's cold picture shows (the region cut to the drawing's view picture).
export function embedSceneRect(target) {
  if (!target?.drawing || !target.sceneBox?.bbox) return null;
  return pictureSceneRect({ elements: target.drawing.elements, appState: target.drawing.appState, bbox: target.sceneBox.bbox });
}

export const OUTSIDE_CROP_TEXT = "Region is outside the image's crop";
export const FRAME_GONE_TEXT = "The frame is gone";

// Where a region's pixels come from. Drawing kinds read the drawing block; image kinds read a plain block's image.
export function resolveRegionTarget(host, region) {
  if (isImageKind(region.kind)) {
    const block = host.pullBlock(region.drawingUid);
    const ref = block ? parseImageRefs(block.string).find((r) => r.index === region.i) : null;
    if (!ref) return { error: "Image not found" };
    return { url: ref.url, hash: fnv1a(ref.url) };
  }
  const drawing = host.drawing(region.drawingUid);
  if (!drawing) return { error: "Drawing not found" };
  const sceneBox = regionBBox(region, drawing.elements, drawing.appState);
  if (sceneBox.error === "outside-crop") return { error: OUTSIDE_CROP_TEXT };
  if ((region.kind === "frame" || region.kind === "cframe") && (sceneBox.error === "no-elements" || sceneBox.error === "not-frame")) return { error: FRAME_GONE_TEXT };
  if (sceneBox.error) return { error: `Region unavailable (${sceneBox.error})` };
  return { drawing, sceneBox, hash: drawing.hash };
}

// Cold pixels for one region: the view PNG (drawings) or the decoded image (plain blocks), cropped and,
// for polygon kinds, clipped. Resolves { blob, w, h, settled } or { error }.
export async function renderRegionCrop({ region, target, cold, doc, api, settleMs, loadBitmap = loadImageBitmap, covers } = {}) {
  if (isImageKind(region.kind)) {
    const bitmap = await loadBitmap(target.url, { api });
    const f = region.kind === "imgrect" ? region.f : polyBBox(region.p);
    const crop = imageCropRect({ naturalWidth: bitmap.width, naturalHeight: bitmap.height, f });
    if (!crop) return { error: "bad-crop" };
    const poly = region.kind === "imgpoly" ? polyToLocal(region.p, f) : undefined;
    const blob = await cropToBlob(bitmap, crop, { doc, poly, covers });
    return { blob, w: crop.sw, h: crop.sh, settled: true };
  }
  const { drawing, sceneBox } = target;
  // A clipped frame shows the frame and what is inside it: whatever else lies under its box is hidden.
  if (region.kind === "cframe") {
    const clip = clipCovers(drawing.elements, region.frameId ?? region.fr, sceneBox.bbox);
    if (clip.length) covers = [...(covers ?? []), ...clip];
  }
  let labels;
  let band = null;
  // A plain frame keeps only what overlaps the frame itself: things that just reach into the pad or the label band go.
  if (region.kind === "frame") {
    band = frameBandCovers(drawing.elements, region.frameId ?? region.fr, sceneBox.bbox);
    if (band.covers.length) {
      covers = [...(covers ?? []), ...band.covers];
    }
  }
  const hasImage = drawing.elements.some((el) => !el.isDeleted && (el.type === "image" || el.fileId));
  const rendered = await cold.renderDrawing(region.drawingUid, { settleMs: settleMs ?? (hasImage ? IMAGE_SETTLE_MS : PLAIN_SETTLE_MS) });
  if (!rendered) return { error: "no-render" };
  const crop = viewPngCropRect({
    elements: drawing.elements,
    appState: drawing.appState,
    bbox: sceneBox.bbox,
    naturalWidth: rendered.naturalWidth,
    naturalHeight: rendered.naturalHeight,
  });
  if (crop.error) return { error: crop.error };
  let poly;
  if (region.kind === "poly") {
    const el = drawing.elements.find((e) => e.id === region.el);
    const p = displayedPoly(el, region.p);
    if (!p) return { error: "outside-crop" };
    poly = polyToLocal(p, polyBBox(p));
  }
  let background;
  if (band?.covers.length) {
    background = backgroundOf(rendered.canvas);
    if (band.label) {
      const k = crop.sw / (sceneBox.bbox[2] - sceneBox.bbox[0]);
      labels = [{ text: band.label.text, x: band.label.dx * k, y: (band.label.dy - 3) * k, size: 14 * k, maxW: band.label.maxW * k, bg: background }];
    }
  }
  const blob = await cropCanvasToBlob(rendered.canvas, crop, { doc, poly, covers, labels, background });
  return { blob, w: crop.sw, h: crop.sh, settled: rendered.settled !== false };
}

const GLYPH = '<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><path d="M1.5 5V1.5H5M9 1.5h3.5V5M12.5 9v3.5H9M5 12.5H1.5V9" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';

const isDarkTier = (key) => typeof key === "string" && key.endsWith("|png2x-dark");
const isSvgTier = (key) => typeof key === "string" && key.endsWith("|svg");

const num = (v, d) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : d);

const overlaps = (bbox, el) => el.x < bbox[2] && el.x + el.width > bbox[0] && el.y < bbox[3] && el.y + el.height > bbox[1];

const UI_SEL = ".plexus-embedbar, .plexus-lens-ui, .plexus-lens-map, .plexus-lens-mark";
const TOOL_SEL = `.plexus-resize, ${UI_SEL}`;
const LENS_WHOLE_GEOMETRY = "lens-whole";
const RESIZE_WRITE_MS = 400;
const PAD_DEFAULT = 10;
const PREVIEW_MS = 120;
const COPY_CAP = 50;
const GRAPH_REF_CAP = 500;

// setRefOverride(blockUid, refUid, patch) persists a display choice. Without it a choice lasts for this session only.
// renderSharp(regionUid, { dark }) is optional: it asks the host to put a 2x render of the region in the cache (resolve
// when done); the quick look swaps it in once it arrives.
// hoverDelayMs: how long the pointer rests on an embed before its hover bar shows. canvasToBlob turns the cached
// full-drawing render into the picture the lens moves. copyText(text) copies a ref (the clipboard by default).
// toaster.show(message, { action }) tells the user what Keep wrote and offers Undo.
export function createRegionRefRenderer({ host, cache, cold, getSettings, onOpen, onReveal, doc, api = globalThis.roamAlphaAPI, loadBitmap = loadImageBitmap, setRefOverride = null, renderSharp = null, openForm = openFormPrompt, hoverDelayMs = BAR_DELAY_MS, canvasToBlob = cropCanvasToBlob, copyText = null, toaster = null }) {
  const roots = new Map();
  // Session-only view picks and lens positions, by overrideKey(block, ref). Cleared on unload.
  const picks = new Map();
  const lensStates = new Map();
  const lenses = new Map();
  const wholeMemo = new Map();
  let bar = null;
  const getBar = () => bar || (bar = createEmbedBar({ doc, delayMs: hoverDelayMs }));
  const aliases = new Map();
  const notRegions = new WeakSet();
  const engagedButtons = new WeakSet();
  const hostRefs = new Map();
  const failed = new Map();
  let pruneAt = PRUNE_FLOOR;
  let popover = null;
  const getPopover = () => popover || (popover = createCropPopover({ doc }));
  let lightbox = null;
  const getLightbox = () => lightbox || (lightbox = createLightbox({ doc }));
  let sessionOverrides = {};
  // The choice being typed into the open options form: shown on the page, never stored. Empty unless a form is open.
  let previewOverrides = {};
  let optionsHandle = null;

  let chooser = null;
  const closeChooser = () => {
    const current = chooser;
    chooser = null;
    current?.dispose();
  };
  const manyLinks = (region) => {
    const links = captionLinks(region?.caption);
    return links.length >= 2 ? links : null;
  };
  const atOf = (el, e) => {
    const r = el?.getBoundingClientRect?.() || { left: 0, top: 0 };
    return { x: Number.isFinite(e?.clientX) ? e.clientX : r.left, y: Number.isFinite(e?.clientY) ? e.clientY : r.top };
  };
  function openCaptionChooser(links, at) {
    closeChooser();
    if (!links?.length || typeof doc?.body?.append !== "function" || typeof doc.createElement !== "function") return;
    const root = doc.createElement("div");
    root.className = "rm-autocomplete__results bp3-elevation-3 plexus-portal plexus-token-chooser";
    root.setAttribute?.("tabindex", "-1");
    if (root.style) {
      root.style.position = "fixed";
      root.style.zIndex = "4000";
    }
    const rows = [];
    let active = 0;
    const paint = () => rows.forEach((row, k) => { if (row.style) row.style.backgroundColor = k === active ? "rgb(213, 218, 223)" : ""; });
    const labelOf = (link) => {
      if (link.type === "page") return link.title;
      try {
        const text = String(host.pullBlock(link.uid)?.string ?? "").replace(/\s+/g, " ").trim();
        return (text || `((${link.uid}))`).slice(0, 80);
      } catch { return `((${link.uid}))`; }
    };
    const choose = (link) => {
      try { navigateToTarget({ api, containerEl: root, target: link }); }
      catch (error) { console.warn("[plexus] caption link failed", error); }
      closeChooser();
    };
    links.forEach((link, k) => {
      const row = doc.createElement("div");
      row.className = "dont-unfocus-block";
      if (row.style) {
        row.style.padding = "6px";
        row.style.cursor = "pointer";
      }
      const inner = doc.createElement("div");
      inner.className = "rm-autocomplete-result";
      inner.textContent = labelOf(link);
      row.append?.(inner);
      row.addEventListener?.("click", (ev) => {
        ev.preventDefault?.();
        ev.stopPropagation?.();
        choose(link);
      });
      row.addEventListener?.("mousemove", () => { active = k; paint(); });
      root.append?.(row);
      rows.push(row);
    });
    root.addEventListener?.("keydown", (ev) => {
      ev.stopPropagation?.();
      if (ev.key === "Escape") { ev.preventDefault?.(); closeChooser(); }
      else if (ev.key === "ArrowDown") { ev.preventDefault?.(); active = (active + 1) % rows.length; paint(); }
      else if (ev.key === "ArrowUp") { ev.preventDefault?.(); active = (active - 1 + rows.length) % rows.length; paint(); }
      else if (ev.key === "Enter") { ev.preventDefault?.(); choose(links[active]); }
    });
    const onOutside = (ev) => { if (!(ev?.target && root.contains?.(ev.target))) closeChooser(); };
    const onEsc = (ev) => {
      if (ev?.key !== "Escape") return;
      ev.stopPropagation?.();
      closeChooser();
    };
    doc.addEventListener?.("pointerdown", onOutside, true);
    doc.addEventListener?.("keydown", onEsc, true);
    doc.body.append(root);
    const rect = root.getBoundingClientRect?.() || { width: 0, height: 0 };
    const view = doc.defaultView;
    const vw = view?.innerWidth ?? 800;
    const vh = view?.innerHeight ?? 600;
    if (root.style) {
      root.style.left = `${Math.max(0, Math.min(at?.x || 0, vw - (rect.width || 0) - 8))}px`;
      root.style.top = `${Math.max(0, Math.min(at?.y || 0, vh - (rect.height || 0) - 8))}px`;
    }
    paint();
    try { root.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ }
    chooser = {
      dispose() {
        doc.removeEventListener?.("pointerdown", onOutside, true);
        doc.removeEventListener?.("keydown", onEsc, true);
        root.remove?.();
      },
    };
  }

  // Persisted choices plus the ones made this session when nothing could persist them.
  function mergedOverrides(persisted) {
    const base = persisted && typeof persisted === "object" ? persisted : {};
    const kept = Object.keys(sessionOverrides).length ? { ...base, ...sessionOverrides } : base;
    return Object.keys(previewOverrides).length ? { ...kept, ...previewOverrides } : kept;
  }

  const settings = () => {
    const s = getSettings() || {};
    return {
      figureHeight: num(s.figureHeight, 280),
      thumbHeight: num(s.thumbHeight, 72),
      // SET-79: default embed width (0 = none); read defensively until the setting is wired.
      figureWidth: figureWidthPx(s.figureWidth ?? s["figure-width"]),
      inlineDisplay: s.inlineDisplay === "link" ? "link" : "thumbnail",
      captionDisplay: s.captionDisplay === "always" || s.captionDisplay === "never" ? s.captionDisplay : "written",
      refOverrides: mergedOverrides(s.refOverrides),
      darkCrops: s.darkCrops !== false,
      openInSidebar: s.openInSidebar,
    };
  };

  const prune = () => {
    if (roots.size + aliases.size < pruneAt) return;
    for (const [root, info] of [...roots]) if (!root.isConnected) { dropInfo(info); roots.delete(root); }
    for (const [anchor, info] of [...aliases]) if (anchor.isConnected === false) unalias(anchor, info);
    pruneAt = Math.max(PRUNE_FLOOR, (roots.size + aliases.size) * 2);
  };

  function dropInfo(info) {
    for (const d of info.disposers.splice(0)) {
      try { d(); } catch (error) { console.warn("[plexus] dispose failed", error); }
    }
  }

  const HOST_SEL = ".bp3-popover-target, .bp3-popover-wrapper";
  const STOP_SEL = '.rm-block__input, .roam-block, [id^="block-input-"]';

  // Roam wraps a block ref in inline Blueprint popover spans; make them wrap the tall card so its tooltip anchors to the card box.
  const hostAncestors = (refEl, info) => {
    let el = refEl.parentElement;
    for (let i = 0; el && i < 6; i += 1, el = el.parentElement) {
      if (el.matches?.(STOP_SEL)) break;
      if (!el.matches?.(HOST_SEL)) continue;
      el.setAttribute("data-plexus-card-host", "1");
      hostRefs.set(el, (hostRefs.get(el) || 0) + 1);
      info.hosts.push(el);
    }
  };

  const releaseHosts = (info) => {
    for (const el of info.hosts.splice(0)) {
      const n = (hostRefs.get(el) || 0) - 1;
      if (n > 0) { hostRefs.set(el, n); continue; }
      hostRefs.delete(el);
      el.removeAttribute("data-plexus-card-host");
    }
  };

  // Keep React's delegated hover on Roam's tooltip Popover from seeing the pointer over our preview anchor.
  const stopHover = (el, info) => {
    const stop = (e) => e.stopPropagation();
    el.addEventListener("mouseover", stop);
    el.addEventListener("mouseout", stop);
    info.disposers.push(() => {
      el.removeEventListener?.("mouseover", stop);
      el.removeEventListener?.("mouseout", stop);
    });
  };

  const unclaim = (root, info) => {
    closeLens(root);
    if (bar?.owner() === root) bar.hide();
    dropInfo(info);
    releaseHosts(info);
    for (const c of ["plexus-ref-card", "plexus-mode-image", "plexus-mode-thumbnail", "plexus-caption-hidden", "plexus-ref-bare"]) info.refEl?.classList?.remove(c);
    if (info.refEl?.style) {
      info.refEl.style.padding = "";
      info.refEl.style.textAlign = "";
      info.refEl.style.maxWidth = "";
    }
    for (const el of info.extras.splice(0)) el.remove?.();
    info.btn.classList.remove("plexus-hidden");
    info.btn.removeAttribute(CLAIMED);
    if (info.btn.getAttribute?.("data-plexus-owner") === "roam-plexus") info.btn.removeAttribute("data-plexus-owner");
    root.remove();
    roots.delete(root);
  };

  const chip = (root, text) => {
    root.removeAttribute?.("role");
    root.removeAttribute?.("aria-label");
    root.removeAttribute?.("tabindex");
    root.className = "plexus-root plexus-regionref plexus-chip";
    root.textContent = text;
  };

  const buildTools = (root, info) => {
    if (info.toolsBuilt || !info.painted || typeof info.tools !== "function" || info.mode === "link" || !root.isConnected) return;
    info.toolsBuilt = true;
    info.tools(root, info.painted);
  };

  const paint = (root, entry, key, region, info, target) => {
    if (!root.isConnected) return;
    const s = settings();
    const img = doc.createElement("img");
    img.draggable = false;
    if (info.label) img.alt = info.label;
    const inv = !isDarkTier(key) && invertible(region, target, s);
    img.className = `plexus-crop${inv ? " plexus-crop--invertible" : ""}`;
    if (inv && isHostDark(doc) && !hostDarkMarker(doc)) img.classList.add("plexus-crop--invert");
    img.onerror = () => {
      if (key) Promise.resolve(cache.delete?.(key)).catch(() => {});
      if (root.isConnected) finishChip(root, region);
    };
    const scale = cardScale(info.size);
    const box = pixelBox(info);
    if (box) {
      img.style.width = box.width;
      img.style.height = box.height;
      if (box.objectFit) img.style.objectFit = box.objectFit;
      const position = box.objectFit ? anchorPosition(info.anchor) : "";
      if (position) img.style.objectPosition = position;
      img.style.maxHeight = "none";
      img.style.maxWidth = "100%";
    } else if (info.mode === "thumbnail") {
      const h = Math.round(s.thumbHeight * scale);
      img.style.height = `${h}px`;
      img.style.maxHeight = "none";
      img.style.maxWidth = `min(100%, ${4 * h}px)`;
    } else {
      img.style.maxHeight = `${Math.round(s.figureHeight * scale)}px`;
      if (s.figureWidth) img.style.maxWidth = `min(100%, ${Math.round(s.figureWidth * scale)}px)`;
    }
    img.src = entry.url;
    root.className = `plexus-root plexus-regionref plexus-regionref--${info.mode}`;
    const boxes = occludeCovers(target, info.refUid);
    if (boxes.length) root.classList.add("plexus-occlude-host");
    if (root.style) {
      const align = info.align;
      root.style.marginLeft = align === "center" || align === "right" ? "auto" : align === "left" ? "0" : "";
      root.style.marginRight = align === "center" || align === "left" ? "auto" : align === "right" ? "0" : "";
    }
    root.textContent = "";
    root.append(img);
    // The hover tools are built on the first pointer or key contact, never while a page of refs renders.
    info.painted = img;
    info.toolsBuilt = false;
    if (info.engaged) buildTools(root, info);
    for (const box of boxes) {
      const span = doc.createElement("span");
      span.className = "plexus-occlude";
      span.style.left = `${box.x * 100}%`;
      span.style.top = `${box.y * 100}%`;
      span.style.width = `${box.w * 100}%`;
      span.style.height = `${box.h * 100}%`;
      root.append(span);
    }
    // A lens left out earlier this session comes back once the picture has its size.
    const lensCtx = info.lensCtx;
    if (lensCtx && lensStates.has(lensCtx.key)) {
      const again = () => { void openLens(root, info, { ...lensStates.get(lensCtx.key), restore: true }); };
      if (img.complete === false && typeof img.addEventListener === "function") img.addEventListener("load", again, { once: true });
      else again();
    }
  };

  const lensKeyOf = (info) => overrideKey(info.blockUid ?? "home", info.refUid);

  // The full-drawing render the lens moves: one cold render per drawing per edit time, shared by every embed.
  async function loadWhole(drawingUid, target) {
    const key = cropKey({ regionUid: drawingUid, geometryKey: LENS_WHOLE_GEOMETRY, drawingHash: target.hash, tier: "png" });
    const hit = cache.peek?.(key) ?? (await cache.get?.(key));
    if (hit?.url) return { url: hit.url, w: hit.w, h: hit.h };
    const hasImage = target.drawing.elements.some((el) => !el.isDeleted && (el.type === "image" || el.fileId));
    const rendered = await cold.renderDrawing(drawingUid, { settleMs: hasImage ? IMAGE_SETTLE_MS : PLAIN_SETTLE_MS });
    if (!rendered?.canvas || !(rendered.naturalWidth > 0) || !(rendered.naturalHeight > 0)) return null;
    const w = rendered.naturalWidth;
    const h = rendered.naturalHeight;
    const blob = await canvasToBlob(rendered.canvas, { sx: 0, sy: 0, sw: w, sh: h }, { doc });
    await cache.put(key, blob, { w, h, persist: rendered.settled !== false });
    const entry = cache.peek?.(key) ?? (await cache.get?.(key));
    return entry?.url ? { url: entry.url, w: entry.w ?? w, h: entry.h ?? h } : null;
  }

  function wholeImage(drawingUid, target) {
    const memoKey = `${drawingUid}|${target.hash}`;
    let job = wholeMemo.get(memoKey);
    if (job) return job;
    for (const k of [...wholeMemo.keys()]) if (k.startsWith(`${drawingUid}|`)) wholeMemo.delete(k);
    job = loadWhole(drawingUid, target).catch((error) => {
      wholeMemo.delete(memoKey);
      throw error;
    });
    wholeMemo.set(memoKey, job);
    return job;
  }

  function closeLens(root, { forget = false } = {}) {
    const open = lenses.get(root);
    if (!open) return;
    lenses.delete(root);
    if (forget) lensStates.delete(open.key);
    try { open.handle.dispose(); } catch (error) { console.warn("[plexus] lens close failed", error); }
  }

  const resolveLinkTarget = (link) => {
    const t = parseRoamLink(link, api?.graph?.name);
    if (!t) return null;
    if (t.title || t.type === "block") return t;
    try {
      const raw = api.data.pull("[:node/title]", [":block/uid", t.uid]);
      return raw?.[":node/title"] != null ? { type: "page", uid: t.uid } : { type: "block", uid: t.uid };
    } catch { return t; }
  };

  const markLabel = (link) => {
    const t = parseRoamLink(link, api?.graph?.name);
    if (t?.title) return t.title;
    if (t?.uid) {
      try {
        const raw = api.data.pull("[:node/title :block/string]", [":block/uid", t.uid]);
        const text = String(raw?.[":node/title"] ?? raw?.[":block/string"] ?? "").replace(/\s+/g, " ").trim();
        if (text) return text.slice(0, 80);
      } catch { /* the link itself answers */ }
    }
    return link;
  };

  const followMark = (root, mark, { sidebar }) => {
    const target = resolveLinkTarget(mark.link);
    if (target) {
      navigateToTarget({ api, containerEl: root, target, sidebar });
      return;
    }
    if (/^https?:\/\//i.test(mark.link)) doc.defaultView?.open?.(mark.link, "_blank", "noopener");
  };

  // Opens the lens on a painted drawing embed. Resolves true when it is showing.
  async function openLens(root, info, { t = 0, center = null, restore = false, focus = false } = {}) {
    const ctx = info.lensCtx;
    if (!ctx?.lensable || !root.isConnected) return false;
    if (lenses.has(root)) return true;
    const img = info.painted;
    const rect = img?.getBoundingClientRect?.();
    const boxW = rect?.width || 0;
    const boxH = rect?.height || 0;
    if (!(boxW > 0) || !(boxH > 0)) return false;
    let whole = null;
    try { whole = await wholeImage(ctx.shown.drawingUid, ctx.target); } catch (error) { console.warn("[plexus] lens render failed", error); }
    if (!whole || !root.isConnected || lenses.has(root) || info.painted !== img) return false;
    const { elements, appState } = ctx.target.drawing;
    const geometry = lensGeometry({ elements, appState, bbox: ctx.target.sceneBox.bbox, naturalWidth: whole.w, naturalHeight: whole.h });
    if (!geometry) return false;
    const marks = linkMarks(elements, geometry.origin).map((m) => ({ ...m, label: markLabel(m.link) }));
    const s = settings();
    const invert = s.darkCrops && appState?.theme !== "dark" && !elements.some((el) => !el.isDeleted && (el.type === "image" || el.fileId))
      ? `plexus-crop--invertible${isHostDark(doc) && !hostDarkMarker(doc) ? " plexus-crop--invert" : ""}` : "";
    const padKind = PAD_KINDS.has(ctx.shown.kind);
    const canKeep = !!info.blockUid && !ctx.refPick;
    const handle = createLens({
      doc, root, image: whole, geometry, boxW, boxH, marks, t, center, invert, canKeep,
      keepTitle: padKind ? "Keep this view as a region on this embed" : "Keep the whole drawing on this embed (slide all the way out)",
      onSettle: (st) => { lensStates.set(ctx.key, st); },
      onKeep: (st) => { void keepLens(root, info, geometry, st); },
      onLink: (mark, opts) => followMark(root, mark, opts),
      onClose: () => {
        closeLens(root, { forget: true });
        bar?.refresh();
        try { root.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ }
      },
    });
    lenses.set(root, { handle, key: ctx.key });
    lensStates.set(ctx.key, handle.state());
    if (!restore) bar?.refresh();
    if (focus) handle.focus();
    return true;
  }

  const toast = (message, opts) => { try { toaster?.show?.(message, opts); } catch { /* the toast is a courtesy */ } };

  // Where the shown region's block sits: its region container, the siblings, and its place among them. Null when the
  // block is not under a {{[[plexus-regions]]}} container.
  function regionSlot(regionUid) {
    let raw = null;
    try { raw = api.data.pull("[:block/uid {:block/_children [:block/uid :block/string]}]", [":block/uid", regionUid]); } catch { raw = null; }
    const parents = raw?.[":block/_children"];
    const parent = Array.isArray(parents) ? parents[0] : parents;
    const containerUid = parent?.[":block/uid"];
    if (!containerUid || !isContainerString(parent[":block/string"])) return null;
    const children = host.pullBlock(containerUid)?.children ?? [];
    return { containerUid, children, at: children.findIndex((c) => c.uid === regionUid) };
  }

  const referencedBy = (uid) => {
    const rows = api.data.q('[:find ?u :in $ ?t :where [?r :block/uid ?t] [?b :block/refs ?r] [?b :block/uid ?u]]', uid);
    return Array.isArray(rows) && rows.length > 0;
  };

  // Keep for the padding kinds: the kept view becomes a region block (found or made next to the shown one), the embed
  // block points at it, and the embed's other display choices move to the new reference.
  async function keepAsRegion(info, ctx, vpad) {
    const { blockUid, refUid } = info;
    const before = host.pullBlock(blockUid)?.string ?? "";
    if (swapRef(before, refUid, refUid) == null) { toast("This block no longer shows that region", { kind: "error" }); return null; }
    const built = keptRegion({ shown: ctx.shown, vpad });
    if (!built) { toast("Could not keep this view", { kind: "error" }); return null; }
    const slot = regionSlot(refUid);
    const siblings = slot ? slot.children : (host.regionsOf?.(ctx.shown.drawingUid) ?? []);
    const found = findByHead(siblings, built.head);
    let newUid = found?.uid ?? null;
    let created = false;
    const caption = found ? (parseRegion(found.string)?.caption || built.caption) : built.caption;
    try {
      if (!newUid) {
        if (slot) {
          const uid = api.util.generateUID();
          await api.data.block.create({
            location: { "parent-uid": slot.containerUid, order: slot.at >= 0 ? slot.at + 1 : "last" },
            block: { uid, string: built.string },
          });
          newUid = uid;
        } else {
          newUid = await host.createRegion(ctx.shown.drawingUid, built.string);
        }
        created = true;
      }
    } catch (error) {
      console.warn("[plexus] keep: could not write the region", error);
      toast("Could not keep this view", { kind: "error" });
      return null;
    }
    const after = swapRef(before, refUid, newUid);
    const changed = after !== before;
    try {
      if (changed) await api.data.block.update({ block: { uid: blockUid, string: after } });
    } catch (error) {
      console.warn("[plexus] keep: could not rewrite the embed", error);
      if (created) { try { await api.data.block.delete({ block: { uid: newUid } }); } catch { /* the region stays; Browse lists it */ } }
      toast("Could not keep this view", { kind: "error" });
      return null;
    }
    const oldEntry = freshOverride(info);
    const newEntry = changed ? overrideOf({ blockUid, outerUid: info.outerUid }, newUid, settings()) : null;
    const carry = carryPatch(oldEntry);
    try {
      if (changed) {
        if (carry) await writeOverride(blockUid, newUid, carry);
        await writeOverride(blockUid, refUid, fullPatch(null));
      } else {
        await writeOverride(blockUid, refUid, { show: null, frame: null, vpad: null });
      }
    } catch (error) {
      console.warn("[plexus] keep: could not move the display choices", error);
    }
    const undo = async () => {
      try {
        if (changed) {
          const now = host.pullBlock(blockUid)?.string ?? "";
          const back = swapRef(now, newUid, refUid);
          if (back != null) await api.data.block.update({ block: { uid: blockUid, string: back } });
          await writeOverride(blockUid, newUid, fullPatch(newEntry));
        }
        await writeOverride(blockUid, refUid, fullPatch(oldEntry));
        if (created) {
          let used = true;
          try { used = referencedBy(newUid); } catch { used = true; }
          if (!used) await api.data.block.delete({ block: { uid: newUid } });
        }
      } catch (error) {
        console.warn("[plexus] keep: undo failed", error);
        toast("Could not undo the keep", { kind: "error" });
        return;
      }
      reclaim((i) => i.blockUid === blockUid || i.outerUid === blockUid);
      focusRef(blockUid, refUid);
    };
    toast(`Kept as region ${caption}`, { action: { label: "Undo", run: () => { void undo(); } } });
    return newUid;
  }

  async function keepLens(root, info, geometry, st) {
    const ctx = info.lensCtx;
    if (!ctx || !info.blockUid || ctx.refPick) return;
    const kept = keepPadding({ region: geometry.region, whole: geometry.whole, t: st.t, kind: ctx.shown.kind, basePad: ctx.shown.pad });
    if (!kept) return;
    if (!kept.whole) {
      const newUid = await keepAsRegion(info, ctx, kept.vpad);
      if (!newUid) return;
      lensStates.delete(ctx.key);
      picks.delete(ctx.key);
      reclaim((i) => i.blockUid === info.blockUid || i.outerUid === info.blockUid);
      focusRef(info.blockUid, newUid);
      return;
    }
    // A reference to the drawing block itself is not drawn by Plexus, so the whole drawing stays a display choice.
    const base = Number.isInteger(ctx.region.pad) ? ctx.region.pad : PAD_DEFAULT;
    const patch = optionsPatch({ show: "whole", vpad: base }, base);
    try {
      await writeOverride(info.blockUid, info.refUid, patch);
    } catch (error) {
      console.warn("[plexus] keep lens failed", error);
      return;
    }
    lensStates.delete(ctx.key);
    picks.delete(ctx.key);
    reclaim((i) => i.blockUid === info.blockUid || i.outerUid === info.blockUid);
    focusRef(info.blockUid, info.refUid);
  }

  function occludeCovers(target, uid) {
    if (!target?.drawing || !uid) return [];
    const ids = occluderIds(target.drawing.elements, uid);
    if (!ids.length || !target.sceneBox?.bbox) return [];
    return coverBoxes(target.drawing.elements, ids, target.sceneBox.bbox);
  }

  async function showReveal(root, uid, region, target) {
    if (!root?.isConnected || !target?.hash) return;
    const key = cropKey({ regionUid: uid, geometryKey: geometryKey(region), drawingHash: target.hash, tier: "svg-reveal" });
    const read = async () => {
      try { return cache.peek?.(key) || await cache.get?.(key); } catch { return null; }
    };
    let entry = await read();
    if (!entry?.url && typeof onReveal === "function") {
      try { await onReveal(uid); } catch (error) { console.warn("[plexus] reveal failed", error); }
      entry = await read();
    }
    if (!entry?.url) return;
    const img = (root.children || []).find((child) => child?.tag === "img");
    if (img) img.src = entry.url;
    root.classList.add("plexus-revealed");
  }

  function invertible(region, target, s) {
    if (!s.darkCrops || isImageKind(region.kind) || !target?.drawing) return false;
    if (target.drawing.appState?.theme === "dark") return false;
    const bbox = target.sceneBox?.bbox;
    if (!bbox) return true;
    return !target.drawing.elements.some((el) => !el.isDeleted && (el.type === "image" || el.fileId) && overlaps(bbox, el));
  }

  const keysFor = (uid, region, target, suffix = "") => {
    const gk = `${geometryKey(region)}${suffix}`;
    const drawing = !target.url;
    return {
      png: cropKey({ regionUid: uid, geometryKey: gk, drawingHash: target.hash, tier: "png" }),
      svg: drawing ? cropKey({ regionUid: uid, geometryKey: gk, drawingHash: target.hash, tier: "svg" }) : null,
      png2x: drawing ? png2xKey({ regionUid: uid, geometryKey: gk, drawingHash: target.hash }) : null,
      png2xDark: drawing ? png2xKey({ regionUid: uid, geometryKey: gk, drawingHash: target.hash, dark: true }) : null,
    };
  };

  // A dark 2x export is worth using when the host is dark, the setting is on and the drawing itself is light.
  const wantsDark = (region, target, s) => !!(s.darkCrops && !isImageKind(region.kind) && target?.drawing
    && target.drawing.appState?.theme !== "dark" && isHostDark(doc));

  // Memory-only lookup in paint order: png2x-dark (when wanted) > svg > png2x > png. png2x tiers are never read with get.
  const hotEntry = (region, target, keys, s) => {
    if (keys.png2xDark && wantsDark(region, target, s)) {
      const e = cache.peek(keys.png2xDark);
      if (e) return { entry: e, key: keys.png2xDark };
    }
    if (keys.svg) {
      const e = cache.peek(keys.svg);
      if (e) return { entry: e, key: keys.svg };
    }
    if (keys.png2x) {
      const e = cache.peek(keys.png2x);
      if (e) return { entry: e, key: keys.png2x };
    }
    const e = cache.peek(keys.png);
    return e ? { entry: e, key: keys.png } : null;
  };

  // Cache, then a cold render. Resolves { entry, entryKey } | { error } | { gone }.
  async function fetchEntry(region, target, keys, alive, covers) {
    let entry = null;
    let entryKey = keys.svg || keys.png;
    if (keys.svg) entry = await cache.get(keys.svg);
    if (!entry && keys.png2x) {
      entry = cache.peek(keys.png2x);
      if (entry) entryKey = keys.png2x;
    }
    if (!entry) { entryKey = keys.png; entry = await cache.get(keys.png); }
    if (!entry) {
      const failKey = `${region.drawingUid}|${target.hash}`;
      const failedAt = failed.get(failKey);
      if (failedAt != null && Date.now() - failedAt < FAIL_TTL_MS) return { error: true };
      if (!alive()) return { gone: true };
      let rendered;
      try {
        rendered = await renderRegionCrop({ region, target, cold, doc, api, loadBitmap, covers: covers?.length ? covers : undefined });
      } catch (error) {
        console.warn("[plexus] crop failed", error);
        rendered = { error: "render-failed" };
      }
      if (!alive()) return { gone: true };
      if (rendered.error) {
        failed.set(failKey, Date.now());
        return { error: true };
      }
      entryKey = keys.png;
      // An unsettled render may still be Roam's placeholder: paint it from memory, never persist it.
      await cache.put(keys.png, rendered.blob, { w: rendered.w, h: rendered.h, persist: rendered.settled !== false });
      entry = cache.peek(keys.png) || (await cache.get(keys.png));
    }
    return { entry, entryKey };
  }

  function childNotes(uid) {
    try {
      return regionMeta(host.pullBlock(uid)?.children).hover;
    } catch {
      return [];
    }
  }

  async function hoverEntryOf(region, target, keys, uid) {
    const s = settings();
    const hot = hotEntry(region, target, keys, s);
    let entry = hot?.entry;
    let key = hot?.key;
    if (!entry?.url) {
      const res = await fetchEntry(region, target, keys, () => true, occludeCovers(target, uid));
      if (res?.entry?.url) {
        entry = res.entry;
        key = res.entryKey;
      }
    }
    const notes = childNotes(uid);
    if (!entry?.url) return notes.length ? { notes } : null;
    const out = { url: entry.url, w: entry.w, h: entry.h, invertible: !isDarkTier(key) && invertible(region, target, s) };
    if (notes.length) out.notes = notes;
    const peek = await peekOf(region, target, uid);
    if (peek) out.peek = peek;
    return out;
  }

  let peekLogged = false;

  // Source peek: cache-only 160 px thumbnail of the whole drawing plus the region rect in thumbnail pixels.
  // Image kinds and cold thumbnails give null (the crop alone).
  async function peekOf(region, target, uid) {
    try {
      if (isImageKind(region.kind) || !target?.drawing || !target.sceneBox?.bbox) return null;
      const key = thumbKey({ uid: region.drawingUid, hash: target.hash, maxWidth: 160 });
      const thumb = cache.peek(key) ?? (await cache.get(key));
      if (!thumb?.url || !(thumb.w > 0) || !(thumb.h > 0)) return null;
      const { elements, appState } = target.drawing;
      const cb = exportBounds(elements, appState);
      if (!cb) return null;
      const ew = Math.round(cb[2] - cb[0] + 2 * 10);
      const eh = Math.round(cb[3] - cb[1] + 2 * 10);
      const crop = viewPngCropRect({ elements, appState, bbox: target.sceneBox.bbox, naturalWidth: ew, naturalHeight: eh });
      if (crop.error) return null;
      const k = thumb.w / ew;
      const ky = thumb.h / eh;
      const rect = {
        x: crop.sx * k,
        y: crop.sy * ky,
        w: Math.max(4, crop.sw * k),
        h: Math.max(4, crop.sh * ky),
      };
      let src = null;
      try { src = host.labelSource?.(region.drawingUid); } catch { /* ignore */ }
      const title = drawingTitleOf(src?.string ?? "", src?.pageTitle ?? null);
      return { url: thumb.url, w: thumb.w, h: thumb.h, rect, title, kind: KIND_WORDS[region.kind] ?? region.kind };
    } catch (error) {
      if (!peekLogged) { peekLogged = true; console.warn("[plexus] source peek unavailable", error); }
      return null;
    }
  }

  const contextOf = (btn, uid) => {
    const refEl = btn.closest?.(".rm-block-ref[data-uid]") || null;
    if (!refEl) return { refEl: null, blockUid: null, outerUid: null, context: "home" };
    const blockUid = host.blockUidFromNode(refEl.parentElement) || null;
    const outerUid = refEl.closest?.('[id^="block-input-"]')?.id?.slice(-9) || null;
    const context = blockUid ? refContext(host.pullBlock(blockUid)?.string ?? "", uid) : "inline";
    return { refEl, blockUid, outerUid, context };
  };

  // Each field comes from the first of the block and outer-block entries that has it.
  const overrideOf = (ctx, uid, s) => {
    if (!ctx.blockUid) return {};
    const entries = [ctx.blockUid, ctx.outerUid]
      .filter(Boolean)
      .map((b) => s.refOverrides[overrideKey(b, uid)])
      .map((e) => (typeof e === "string" ? { mode: e } : e))
      .filter((e) => e && typeof e === "object");
    const pick = (field) => entries.find((e) => e[field] != null)?.[field];
    return { mode: pick("mode"), caption: pick("caption"), size: pick("size"), align: pick("align"), bare: pick("bare"), anchor: pick("anchor"), pad: pick("pad"), show: pick("show"), frame: pick("frame"), vpad: pick("vpad"), w: pick("w"), h: pick("h") };
  };

  const captionOf = (ctx, override, s) => resolveCaption({ captionDisplay: s.captionDisplay, override: { caption: override.caption }, context: ctx.context });

  const modeFor = (btn, ctx, override, s) => {
    let mode = resolveDisplay({ context: ctx.context, override: override.mode, inlineDisplay: s.inlineDisplay });
    if (mode === "image" && btn.closest?.(".plexus-portal.plexus-embed")) mode = "thumbnail";
    return mode;
  };

  const labelOf = (region, elements) => {
    try {
      const src = host.labelSource?.(region.drawingUid) ?? { string: "", pageTitle: null };
      return regionLabel({
        kind: region.kind,
        caption: region.caption,
        drawingTitle: drawingTitleOf(src.string, src.pageTitle),
        imageAlt: isImageKind(region.kind) ? imageAltAt(src.string, region.i) : null,
        resolveBlock: (u) => host.pullBlock(u)?.string,
        ...(elements ? regionContext(elements, region) : null),
      });
    } catch {
      return "Region";
    }
  };

  const addSpan = (root, info, className, text) => {
    const span = doc.createElement("span");
    span.className = className;
    span.textContent = text;
    root.parentNode?.insertBefore(span, root.nextSibling);
    info.extras.push(span);
  };

  const addMeta = (root, info, children) => {
    const meta = regionMeta(children);
    if (!(meta.count > 0)) return;
    const parent = root.parentNode;
    const place = (node) => {
      const anchor = info.extras.length ? info.extras[info.extras.length - 1] : root;
      parent?.insertBefore?.(node, anchor.nextSibling);
      info.extras.push(node);
    };
    const sup = doc.createElement("sup");
    sup.className = "plexus-count";
    sup.textContent = String(meta.count);
    place(sup);
    for (const attr of meta.attrs) {
      const span = doc.createElement("span");
      span.className = "plexus-attr";
      span.textContent = typeof attr === "string" ? attr : String(attr?.string ?? "");
      place(span);
    }
  };

  const hasTail = (region) => !!String(region.caption ?? "").trim();

  // Image and thumbnail cards: hide the written text, or show the derived label when there is no tail.
  const applyCaption = (root, region, ctx, info, state) => {
    if (!ctx.refEl || ctx.context === "home") return;
    if (state === "hide") {
      const size = ctx.refEl.ownerDocument?.defaultView?.getComputedStyle?.(ctx.refEl)?.fontSize || doc.defaultView?.getComputedStyle?.(ctx.refEl)?.fontSize;
      if (size) root.style.fontSize = size;
      ctx.refEl.classList.add("plexus-caption-hidden");
    } else if (state === "show" && !hasTail(region)) {
      addSpan(root, info, "plexus-root plexus-caption-derived", info.label);
    }
  };

  // The region to render for a reference given its "Show" choice, and the suffix that keeps each choice's crop apart.
  const viewOf = (region, ov) => {
    if (!(ov?.show || ov?.vpad != null) || isImageKind(region.kind)) return { shown: region, suffix: "" };
    let elements = [];
    if (ov.show) {
      try { elements = host.drawing(region.drawingUid)?.elements ?? []; } catch { elements = []; }
    }
    const shown = viewRegion({ region, show: ov.show, frame: ov.frame, vpad: ov.vpad, elements });
    return { shown, suffix: shown === region ? "" : viewKey(ov) };
  };

  // The picker value for what an override shows: "region", "whole" or "frame:<id>".
  const showValueOf = (ov) => (ov?.show === "frame" && ov.frame ? `frame:${ov.frame}` : ov?.show === "whole" ? "whole" : "region");

  // The view with this session's pick laid over the stored choice. A "ref:<uid>" pick shows another saved region of
  // the same drawing; anything else is a Show value. refPick is the other region's uid.
  const pickedView = (region, ov, pick) => {
    if (!pick || isImageKind(region.kind)) return { ...viewOf(region, ov), ov, refPick: null };
    if (pick.startsWith("ref:")) {
      const otherUid = pick.slice(4);
      let other = null;
      try { other = regionOf(otherUid); } catch { other = null; }
      if (other && other.drawingUid === region.drawingUid && !isImageKind(other.kind)) return { shown: other, suffix: `|view:ref:${otherUid}`, ov, refPick: otherUid };
      return { ...viewOf(region, ov), ov, refPick: null };
    }
    const show = pick === "whole" ? "whole" : pick.startsWith("frame:") ? "frame" : undefined;
    const next = { ...ov, show, frame: show === "frame" ? pick.slice(6) : undefined };
    return { ...viewOf(region, next), ov: next, refPick: null };
  };

  async function writeOverride(blockUid, refUid, patch) {
    if (!blockUid) return;
    if (typeof setRefOverride === "function") {
      await setRefOverride(blockUid, refUid, patch);
      return;
    }
    const persisted = parseOverrides(getSettings()?.refOverrides);
    sessionOverrides = withOverride({ ...persisted, ...sessionOverrides }, blockUid, refUid, patch);
  }

  const scopeOf = (info) => info.refEl?.closest?.(".roam-article, .rm-sidebar-window") ?? doc.body;

  // Other blocks on this page that show the same reference.
  const copiesOf = (info) => {
    const scope = scopeOf(info);
    const seen = new Set([info.blockUid]);
    const out = [];
    for (const [root, other] of roots) {
      if (out.length >= COPY_CAP) break;
      if (other === info || other.refUid !== info.refUid || !other.blockUid || seen.has(other.blockUid)) continue;
      if (!root.isConnected || !(scope?.contains?.(root) ?? true)) continue;
      seen.add(other.blockUid);
      out.push(other.blockUid);
    }
    return out;
  };

  const focusRef = (blockUid, refUid) => {
    for (const [root, other] of roots) {
      if (root.isConnected && other.refUid === refUid && other.blockUid === blockUid) {
        try { root.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ }
        return;
      }
    }
  };

  const freshOverride = (info) => overrideOf({ blockUid: info.blockUid, outerUid: info.outerUid }, info.refUid, settings());

  // One small form: what to show, the padding around it, and whether other copies on the page follow.
  function openOptions(info, region) {
    if (!region || isImageKind(region.kind) || !info.blockUid) return null;
    let drawing = null;
    try { drawing = host.drawing(region.drawingUid); } catch { drawing = null; }
    const frames = frameChoices(drawing?.elements ?? []).slice(0, 200);
    const ov = freshOverride(info);
    const base = Number.isInteger(region.pad) ? region.pad : PAD_DEFAULT;
    const copies = copiesOf(info);
    const current = ov.show === "frame" && frames.some((f) => f.id === ov.frame) ? `frame:${ov.frame}` : ov.show === "whole" ? "whole" : "region";
    const fields = [
      { key: "show", type: "select", label: "Show", value: current, options: [{ value: "region", label: "Saved region" }, { value: "whole", label: "Whole drawing" }, ...frames.map((f) => ({ value: `frame:${f.id}`, label: `Frame: ${f.name}` }))] },
      { key: "vpad", type: "number", label: "Padding", min: 0, max: 200, step: 1, value: Number.isInteger(ov.vpad) ? ov.vpad : base },
      { key: "pixels", type: "text", label: "Size in pixels", value: sizeToken(ov), hint: "Width, or width x height: 400 or 400x300. Blank uses the card size" },
      { key: "anchor", type: "select", label: "Anchor in its box", value: REF_ANCHORS.includes(ov.anchor) ? ov.anchor : "", options: [{ value: "", label: "Default" }, ...REF_ANCHORS.map((a) => ({ value: a, label: a[0].toUpperCase() + a.slice(1) }))], hint: "Where a width x height picture sits when it does not fill the box" },
    ];
    const graphRefs = typeof host.blocksReferencing === "function";
    const scopes = [{ value: "this", label: "This one" }];
    if (copies.length) scopes.push({ value: "all", label: `All ${copies.length + 1} copies on this page` });
    if (graphRefs) scopes.push({ value: "graph", label: "Every reference to this region" });
    if (scopes.length > 1) fields.push({ key: "scope", type: "select", label: "Apply to", value: "this", options: scopes, hint: graphRefs ? "Every reference copies all of this one's display choices" : undefined });

    // Live preview: the embed on the page follows the form (120 ms after the last change); closing without Apply puts it back.
    const key = overrideKey(info.blockUid, info.refUid);
    let timer = null;
    let previewing = false;
    let submitted = false;
    const detach = [];
    const redraw = () => reclaim((i) => i.blockUid === info.blockUid || i.outerUid === info.blockUid);
    const clearPreview = () => {
      if (timer != null) { clearTimeout(timer); timer = null; }
      if (!previewing) return false;
      previewing = false;
      delete previewOverrides[key];
      return true;
    };
    const showPreview = (controls) => {
      timer = null;
      if (submitted) return;
      const at = (name) => controls[fields.findIndex((f) => f.key === name)];
      const patch = optionsPatch({ show: at("show")?.value ?? current, vpad: at("vpad")?.value }, base);
      const persisted = { ...parseOverrides(getSettings()?.refOverrides), ...sessionOverrides };
      previewOverrides[key] = withOverride(persisted, info.blockUid, info.refUid, patch)[key] ?? {};
      previewing = true;
      redraw();
    };
    const wire = (handle) => {
      let found = null;
      try { found = handle?.el?.querySelectorAll?.(".plexus-form-input"); } catch { found = null; }
      const controls = found ? [...found] : [];
      for (const name of ["show", "vpad"]) {
        const control = controls[fields.findIndex((f) => f.key === name)];
        if (!control?.addEventListener) continue;
        const onChange = () => {
          if (timer != null) clearTimeout(timer);
          timer = setTimeout(() => showPreview(controls), PREVIEW_MS);
        };
        for (const type of name === "vpad" ? ["input", "change"] : ["change"]) {
          control.addEventListener(type, onChange);
          detach.push(() => control.removeEventListener?.(type, onChange));
        }
      }
    };
    const handle = openForm({
      doc, zIndex: 100003, title: "Embed display", fields, submitLabel: "Apply",
      onSubmit: async (values) => {
        const size = parseSizeToken(values.pixels);
        if (!size) throw new Error("Size is a width or width x height, such as 400 or 400x300");
        const sized = String(values.pixels ?? "").trim() === sizeToken(ov) ? optionsPatch(values, base) : { ...optionsPatch(values, base), w: size.w, h: size.h };
        const anchor = REF_ANCHORS.includes(values.anchor) ? values.anchor : null;
        const patch = values.anchor === undefined || anchor === (REF_ANCHORS.includes(ov.anchor) ? ov.anchor : null) ? sized : { ...sized, anchor };
        let targets = values.scope === "all" ? [info.blockUid, ...copies] : [info.blockUid];
        let write = patch;
        if (values.scope === "graph") {
          // NEW-19: every block that references this region gets this one's whole look, the new choices included.
          const merged = withOverride({ [overrideKey(info.blockUid, info.refUid)]: ov }, info.blockUid, info.refUid, patch)[overrideKey(info.blockUid, info.refUid)];
          write = copyablePatch(merged);
          let rows = [];
          try { rows = host.blocksReferencing([info.refUid], { limit: GRAPH_REF_CAP }) ?? []; } catch (error) { console.warn("[plexus] region references failed", error); }
          targets = [...new Set([info.blockUid, ...rows.map((r) => r?.uid).filter((u) => typeof u === "string" && u)])];
        }
        submitted = true;
        clearPreview();
        try {
          for (const blockUid of targets) await writeOverride(blockUid, info.refUid, blockUid === info.blockUid ? patch : write);
        } catch (error) {
          submitted = false;
          redraw();
          throw error;
        }
        for (const blockUid of targets) reclaim((i) => i.blockUid === blockUid || i.outerUid === blockUid);
      },
      onClose: () => {
        for (const off of detach.splice(0)) off();
        if (clearPreview()) redraw();
        focusRef(info.blockUid, info.refUid);
      },
    });
    wire(handle);
    optionsHandle = handle;
    return handle;
  }

  const claim = (btn) => {
    try {
      if (btn.closest?.(".plexus-offscreen")) return;
      if (btn.isConnected === false) return;
      if (btn.getAttribute(CLAIMED)) return;
      const uid = host.blockUidFromNode(btn);
      if (!uid) return;
      const block = host.pullBlock(uid);
      const region = block ? parseRegion(block.string) : null;
      if (!region) return;
      const marked = btn.getAttribute("data-plexus-owner");
      if (marked && marked !== "roam-plexus") return;
      if (RESERVED_KINDS.includes(region.kind)) return;

      const s = settings();
      const ctx = contextOf(btn, uid);
      const override = overrideOf(ctx, uid, s);
      const mode = modeFor(btn, ctx, override, s);
      const capState = captionOf(ctx, override, s);
      const label = labelOf(region);

      btn.setAttribute(CLAIMED, "1");
      btn.setAttribute("data-plexus-owner", "roam-plexus");
      btn.classList.add("plexus-hidden");
      const root = doc.createElement("span");
      root.className = `plexus-root plexus-regionref plexus-regionref--${mode}`;
      root.title = label;
      btn.parentNode.insertBefore(root, btn.nextSibling);
      prune();
      const info = { btn, refEl: ctx.refEl, refUid: uid, blockUid: ctx.blockUid, outerUid: ctx.outerUid, mode, label, capState, size: override.size, align: override.align, anchor: override.anchor, w: clampWidth(override.w) ?? undefined, h: override.h, disposers: [], hosts: [], extras: [], engaged: engagedButtons.has(btn) };
      roots.set(root, info);
      if (ctx.refEl && mode !== "link") {
        ctx.refEl.classList.add("plexus-ref-card");
        ctx.refEl.classList.add(`plexus-mode-${mode}`);
        if (override.bare === true) ctx.refEl.classList.add("plexus-ref-bare");
        if (Number.isInteger(override.pad) && ctx.refEl.style) ctx.refEl.style.padding = `${override.pad}px`;
        if ((override.align === "left" || override.align === "center" || override.align === "right") && ctx.refEl.style) ctx.refEl.style.textAlign = override.align;
        // SET-79: the card follows the default embed width; a pixel size of its own wins.
        const fw = s.figureWidth;
        if (mode === "image" && fw && override.w == null && ctx.refEl.style) ctx.refEl.style.maxWidth = `${Math.round(fw * cardScale(override.size))}px`;
        hostAncestors(ctx.refEl, info);
      }
      addMeta(root, info, block.children);

      if (!region.supported) {
        chip(root, region.error ? `Invalid region: ${region.error}` : `Region kind ${region.kind} needs a newer Plexus`);
        return;
      }

      root.setAttribute("role", "img");
      root.setAttribute("aria-label", label);
      root.setAttribute("tabindex", "0");
      if (mode !== "link") applyCaption(root, region, ctx, info, capState);

      let sceneTarget = null;
      const occluded = (e) => !e?.shiftKey && !root.classList.contains("plexus-revealed") && occluderIds(sceneTarget?.drawing?.elements, uid).length > 0;
      const openFrom = (e) => {
        if (occluded(e)) {
          void showReveal(root, uid, region, sceneTarget);
          return;
        }
        onOpen(uid, { sidebar: !!getSettings().openInSidebar !== !!e.shiftKey });
      };
      // The caption can land, or be edited, after the card is drawn. Read it at the click.
      const linksNow = () => {
        try {
          const fresh = host.pullBlock(uid);
          const parsed = fresh ? parseRegion(fresh.string) : null;
          if (parsed) return manyLinks(parsed);
        } catch { /* the region captured at claim still answers */ }
        return manyLinks(region);
      };
      // Quick look: the picture in a read-only viewer. whole shows the entire drawing instead of the saved region.
      let quickBusy = false;
      const quickLook = async ({ whole = false } = {}) => {
        if (quickBusy || region.supported !== true || isImageKind(region.kind) && whole) return;
        quickBusy = true;
        try {
          const ov = whole ? { ...freshOverride(info), show: "whole", frame: undefined } : freshOverride(info);
          const v = whole ? viewOf(region, ov) : pickedView(region, ov, picks.get(lensKeyOf(info)));
          const tgt = resolveRegionTarget(host, v.shown);
          if (tgt.error) return;
          const ks = keysFor(uid, region, tgt, v.suffix);
          const cfg = settings();
          const hotNow = hotEntry(v.shown, tgt, ks, cfg);
          let entry = hotNow?.entry;
          let entryKey = hotNow?.key;
          if (!entry?.url) {
            const res = await fetchEntry(v.shown, tgt, ks, () => true, occludeCovers(tgt, uid));
            entry = res?.entry;
            entryKey = res?.entryKey;
          }
          if (!entry?.url) return;
          const invert = !isDarkTier(entryKey) && invertible(v.shown, tgt, cfg) && isHostDark(doc) && !hostDarkMarker(doc);
          getLightbox().open({
            url: entry.url, w: entry.w, h: entry.h, title: label, invert,
            onEdit: () => onOpen(uid, { sidebar: !!getSettings().openInSidebar }),
            loadSharp: isSvgTier(entryKey) || isImageKind(v.shown.kind) ? undefined : async () => {
              const dark = isDarkTier(entryKey);
              const sharpKey = dark ? ks.png2xDark : ks.png2x;
              if (!sharpKey) return null;
              const sharpNow = () => {
                const sharp = cache.peek?.(sharpKey);
                return sharp?.url && sharp.url !== entry.url ? { url: sharp.url, w: sharp.w, h: sharp.h } : null;
              };
              const have = sharpNow();
              if (have || typeof renderSharp !== "function") return have;
              // Not cached: ask the host for a 2x render. The viewer already painted, so nothing waits on this.
              try { await renderSharp(uid, { dark }); } catch (error) { console.warn("[plexus] sharper render failed", error); }
              return sharpNow();
            },
            onClose: () => { try { root.focus?.({ preventScroll: true }); } catch { /* focus is best effort */ } },
          });
        } catch (error) {
          console.warn("[plexus] quick look failed", error);
        } finally {
          quickBusy = false;
        }
      };
      const press = createLongPress({ onFire: () => { void quickLook(); } });
      const touchLike = (e) => e.pointerType === "touch" || e.pointerType === "pen";
      const engage = () => {
        if (info.toolsBuilt) return;
        info.engaged = true;
        engagedButtons.add(btn);
        buildTools(root, info);
      };
      root.addEventListener("pointerdown", (e) => { engage(); if (touchLike(e) && !e.target?.closest?.(TOOL_SEL)) press.start(e.clientX, e.clientY); });
      root.addEventListener("pointermove", (e) => { engage(); if (press.active()) press.move(e.clientX, e.clientY); });
      root.addEventListener("pointerup", () => press.end());
      root.addEventListener("pointercancel", () => press.end());
      root.addEventListener("pointerleave", () => press.end());
      info.disposers.push(() => press.end());
      const onQuick = (e) => { void quickLook({ whole: !!e.detail?.whole }); };
      const onOptions = () => { openOptions(info, region); };
      root.addEventListener("plexus:quicklook", onQuick);
      root.addEventListener("plexus:embedoptions", onOptions);

      // Width writes: one per drag, and one after the last Alt+Arrow press.
      let widthTimer = null;
      let keyPending = null;
      const writePending = () => {
        if (widthTimer != null) clearTimeout(widthTimer);
        widthTimer = null;
        const w = keyPending;
        keyPending = null;
        if (w == null || !info.blockUid) return;
        Promise.resolve(writeOverride(info.blockUid, uid, info.h != null ? { w, h: null } : { w })).catch((error) => console.warn("[plexus] resize failed", error));
      };
      info.disposers.push(writePending);
      const commitWidth = async (w) => {
        if (!info.blockUid) return;
        try {
          await writeOverride(info.blockUid, uid, info.h != null ? { w, h: null } : { w });
          reclaim((i) => i.blockUid === info.blockUid);
          focusRef(info.blockUid, uid);
        } catch (error) { console.warn("[plexus] resize failed", error); }
      };
      const nudgeWidth = (img, key, shift) => {
        const current = img?.getBoundingClientRect?.().width || info.w;
        const next = keyWidth(current, key, { shift });
        if (next == null || !img) return false;
        img.style.width = `${next}px`;
        img.style.height = "auto";
        img.style.maxHeight = "none";
        img.style.maxWidth = "100%";
        info.w = next;
        keyPending = next;
        if (widthTimer != null) clearTimeout(widthTimer);
        widthTimer = setTimeout(writePending, RESIZE_WRITE_MS);
        return true;
      };
      const paintedImg = () => root.querySelector?.("img.plexus-crop") ?? null;

      // The shared hover bar: what this embed offers, read each time the bar shows.
      const lensKey = lensKeyOf(info);
      const drawingKind = !isImageKind(region.kind);
      const pickNow = () => picks.get(lensKey) ?? null;
      const pickView = (value) => {
        const stored = showValueOf(freshOverride(info));
        if (value === stored) picks.delete(lensKey);
        else picks.set(lensKey, value);
        lensStates.delete(lensKey);
        reclaim((i) => i === info);
        focusRef(info.blockUid, uid);
      };
      const viewItems = () => {
        let drawing = null;
        try { drawing = host.drawing(region.drawingUid); } catch { drawing = null; }
        let others = [];
        try { others = host.regionsOf?.(region.drawingUid) ?? []; } catch { others = []; }
        const regions = others
          .filter((r) => r?.uid && r.uid !== uid && r.region?.supported && !isImageKind(r.region.kind) && !RESERVED_KINDS.includes(r.region.kind))
          .slice(0, 200)
          .map((r) => ({ uid: r.uid, label: labelOf(r.region, drawing?.elements) }));
        return viewChoices({ frames: frameChoices(drawing?.elements ?? []), regions, current: pickNow() ?? showValueOf(freshOverride(info)) });
      };
      const keepPick = async () => {
        const value = pickNow();
        if (!value || !info.blockUid) return;
        // Another saved region is a session view only: keeping it would mean rewriting the block's ref.
        if (value.startsWith("ref:")) return;
        try {
          const ov = freshOverride(info);
          const base = Number.isInteger(region.pad) ? region.pad : PAD_DEFAULT;
          await writeOverride(info.blockUid, uid, optionsPatch({ show: value, vpad: Number.isInteger(ov.vpad) ? ov.vpad : base }, base));
        } catch (error) {
          console.warn("[plexus] keep view failed", error);
          return;
        }
        picks.delete(lensKey);
        reclaim((i) => i.blockUid === info.blockUid || i.outerUid === info.blockUid);
        focusRef(info.blockUid, uid);
      };
      const copyRef = () => {
        const text = `((${uid}))`;
        const write = copyText ?? ((t) => doc.defaultView?.navigator?.clipboard?.writeText?.(t) ?? globalThis.navigator?.clipboard?.writeText?.(t));
        Promise.resolve(write(text)).catch((error) => console.warn("[plexus] copy ref failed", error));
      };
      const toggleLens = () => {
        if (lenses.has(root)) {
          closeLens(root, { forget: true });
          bar?.refresh();
          return;
        }
        void openLens(root, info, { t: LENS_STEP * 3, focus: true });
      };
      // Snip: hands the painted picture and the scene rectangle it shows to the snip tool (the snip pack listens).
      const snipHere = () => {
        if (lenses.has(root)) closeLens(root, { forget: true });
        const img = paintedImg();
        if (!img) return;
        const v = pickedView(region, freshOverride(info), pickNow());
        const tgt = resolveRegionTarget(host, v.shown);
        if (tgt.error || !tgt.drawing) return;
        const sceneRect = embedSceneRect(tgt);
        if (!sceneRect) return;
        bar?.hide();
        const View = doc.defaultView;
        const Ctor = View?.CustomEvent ?? globalThis.CustomEvent;
        if (typeof Ctor !== "function") return;
        root.dispatchEvent(new Ctor(SNIP_EVENT, { bubbles: true, detail: { drawingUid: region.drawingUid, img, sceneRect, blockUid: info.blockUid ?? null, regionUid: uid } }));
      };
      const barCtx = () => {
        const actions = [];
        const lensOn = lenses.has(root);
        if (drawingKind) {
          actions.push({ id: "view", icon: "layout-list", label: "Show", menu: { label: "Show", items: viewItems, pick: pickView } });
          if (pickNow() && !pickNow().startsWith("ref:") && info.blockUid) actions.push({ id: "keep", icon: "bookmark-plus", label: "Keep this view on this embed", run: () => { void keepPick(); } });
          if (info.lensCtx?.lensable) actions.push({ id: "lens", icon: "zoom-out", label: lensOn ? "Close the lens" : "Lens: zoom out around the region", shortcut: "Alt+scroll", pressed: lensOn, run: toggleLens });
          actions.push({ id: "snip", icon: SNIP_ICON, label: "Snip part of this picture", run: snipHere });
        }
        actions.push({ id: "look", icon: "scan-eye", label: "Quick look", shortcut: "Space", run: () => { void quickLook(); } });
        actions.push({ id: "sidebar", icon: "panel-right-open", label: "Open in sidebar", shortcut: "Shift+click", run: () => onOpen(uid, { sidebar: true }) });
        const openLegend = getSettings().openInSidebar
          ? (drawingKind ? "Click: sidebar · Shift+click: main · Alt+scroll: lens · Space: quick look" : "Click: sidebar · Shift+click: main · Space: quick look")
          : (drawingKind ? "Click: open · Shift+click: sidebar · Alt+scroll: lens · Space: quick look" : "Click: open · Shift+click: sidebar · Space: quick look");
        actions.push({ id: "open", icon: "square-pen", label: isImageKind(region.kind) ? "Open the block" : "Open drawing", shortcut: openLegend, run: () => onOpen(uid, { sidebar: false }) });
        actions.push({ id: "copy", icon: "link-2", label: "Copy ref", run: copyRef });
        if (drawingKind && info.blockUid) actions.push({ id: "options", icon: "ellipsis", label: "Embed display options…", run: () => { openOptions(info, region); } });
        return { actions };
      };
      const barWanted = () => info.mode !== "link" && !!info.painted && region.supported === true;
      // The embedHoverBar setting turns the bar off; Alt+scroll still opens the lens.
      const barShown = () => getSettings()?.embedHoverBar !== false && barWanted();
      root.addEventListener("pointerenter", () => { if (barShown()) getBar().hover(root, barCtx); });
      root.addEventListener("pointermove", () => { if (barShown()) getBar().hover(root, barCtx); });
      root.addEventListener("pointerleave", () => { bar?.leave(root); });
      root.addEventListener("focusin", () => { if (barShown()) getBar().focus(root, barCtx); });
      root.addEventListener("focusout", (e) => { bar?.blur(root, e.relatedTarget ?? null); });
      // Alt+scroll over the embed moves the lens: down zooms out, up zooms back in.
      root.addEventListener("wheel", (e) => {
        if (!e.altKey || e.ctrlKey || e.metaKey || !barWanted() || !info.lensCtx?.lensable) return;
        e.preventDefault();
        e.stopPropagation();
        const dir = (e.deltaY || 0) > 0 ? 1 : (e.deltaY || 0) < 0 ? -1 : 0;
        if (!dir) return;
        const open = lenses.get(root);
        if (open) open.handle.step(dir);
        else if (dir > 0) void openLens(root, info, { t: LENS_STEP });
      }, { passive: false });

      // The resize handle lives inside the painted card; CSS shows it on hover or focus.
      info.tools = (card, img) => {
        if (region.supported !== true) return;
        if (!info.blockUid) return;
        const handle = doc.createElement("span");
        handle.className = "plexus-resize";
        handle.setAttribute("aria-hidden", "true");
        handle.title = "Drag to resize (double-click to reset)";
        let drag = null;
        handle.addEventListener("pointerdown", (ev) => {
          if ((ev.button ?? 0) !== 0) return;
          ev.preventDefault();
          ev.stopPropagation();
          const start = img.getBoundingClientRect?.().width || 0;
          if (!(start > 0)) return;
          drag = { x: ev.clientX, start, id: ev.pointerId, last: start };
          try { handle.setPointerCapture?.(ev.pointerId); } catch { /* capture is best effort */ }
        });
        handle.addEventListener("pointermove", (ev) => {
          if (!drag || ev.pointerId !== drag.id) return;
          const w = dragWidth(drag.start, ev.clientX - drag.x);
          if (w == null) return;
          drag.last = w;
          img.style.width = `${w}px`;
          img.style.height = "auto";
          img.style.maxHeight = "none";
          img.style.maxWidth = "100%";
        });
        const finish = (ev) => {
          if (!drag || ev.pointerId !== drag.id) return;
          const { last, start } = drag;
          drag = null;
          if (ev.type === "pointerup" && Math.round(last) !== Math.round(start)) void commitWidth(last);
          else if (ev.type === "pointercancel") { img.style.width = `${start}px`; }
        };
        handle.addEventListener("pointerup", finish);
        handle.addEventListener("pointercancel", finish);
        handle.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); });
        handle.addEventListener("dblclick", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          void commitWidth(null);
        });
        card.append(handle);
      };

      root.addEventListener("keydown", (e) => {
        try {
          engage();
          if (e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing && e.key.startsWith("Arrow")) {
            const img = paintedImg();
            if (img && nudgeWidth(img, e.key, e.shiftKey)) { e.preventDefault(); e.stopPropagation(); }
            return;
          }
          if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
          if (e.key === "Escape" && (lenses.has(root) || bar?.owner() === root)) {
            e.preventDefault();
            e.stopPropagation();
            if (lenses.has(root)) { closeLens(root, { forget: true }); bar?.refresh(); }
            else bar.hide();
            return;
          }
          if (e.key !== "Enter" && e.key !== " ") return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === " " && !e.shiftKey) { void quickLook(); return; }
          const links = linksNow();
          if (links && !e.shiftKey) openCaptionChooser(links, atOf(root, e));
          else openFrom(e);
        } catch (error) {
          console.warn("[plexus] open failed", error);
        }
      });
      root.addEventListener("mousedown", (e) => {
        e.stopPropagation();
        // The bar's buttons and the lens slider need their own press (focus, dragging the thumb).
        if (!e.target?.closest?.(UI_SEL)) e.preventDefault();
      }, true);
      root.addEventListener("click", (e) => {
        if (press.consumeFired()) {
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        if (e.target?.closest?.(TOOL_SEL)) return;
        const links = linksNow();
        if (links && (e.ctrlKey || e.metaKey || e.altKey)) return;
        e.stopPropagation();
        e.preventDefault();
        try {
          if (links && !e.shiftKey) openCaptionChooser(links, atOf(root, e));
          else openFrom(e);
        } catch (error) {
          console.warn("[plexus] open failed", error);
        }
      }, true);

      const view = pickedView(region, override, pickNow());
      const shown = view.shown;
      const target = resolveRegionTarget(host, shown);
      sceneTarget = target.error ? null : target;
      if (target.error) return chip(root, target.error);
      const keys = keysFor(uid, region, target, view.suffix);
      // The lens needs a drawing, a scene box and nothing hidden under slide covers (zooming out would show it).
      let lensable = null;
      info.lensCtx = {
        key: lensKey,
        region,
        shown,
        target,
        refPick: view.refPick,
        showValue: showValueOf(view.ov),
        // Worked out on first use, not while a page of embeds renders.
        get lensable() {
          if (lensable == null) lensable = !!(target.drawing && target.sceneBox?.bbox && !isImageKind(shown.kind) && occludeCovers(target, uid).length === 0);
          return lensable;
        },
      };

      const hoverEntry = () => hoverEntryOf(shown, target, keys, uid);

      if (mode === "link") {
        root.className = "plexus-root plexus-regionref plexus-regionref--link plexus-ref-glyph";
        root.innerHTML = GLYPH;
        if (ctx.context !== "home" && !hasTail(region)) addSpan(root, info, "plexus-root plexus-ref-label", label);
        const anchor = ctx.refEl || root;
        info.disposers.push(getPopover().hoverOn(anchor, hoverEntry));
        stopHover(anchor, info);
        return;
      }
      if (mode === "thumbnail" || mode === "image") {
        info.disposers.push(getPopover().hoverOn(root, hoverEntry));
        stopHover(root, info);
      }

      const hot = hotEntry(shown, target, keys, s);
      if (hot) return paint(root, hot.entry, hot.key, shown, info, target);

      let bw = 4;
      let bh = 3;
      if (target.sceneBox) {
        const [x1, y1, x2, y2] = target.sceneBox.bbox;
        bw = Math.max(1, x2 - x1);
        bh = Math.max(1, y2 - y1);
      }
      const h = mode === "thumbnail" ? s.thumbHeight : Math.min(s.figureHeight, target.sceneBox ? bh : 120);
      root.className = `plexus-root plexus-regionref plexus-regionref--${mode} plexus-placeholder`;
      root.style.height = `${h}px`;
      root.style.width = `${Math.round((h * bw) / bh)}px`;

      void (async () => {
        try {
          const res = await fetchEntry(shown, target, keys, () => root.isConnected, occludeCovers(target, uid));
          if (res.gone) return;
          if (res.error) return finishChip(root, region);
          if (!root.isConnected) return;
          if (!res.entry) return finishChip(root, region);
          root.style.height = "";
          root.style.width = "";
          paint(root, res.entry, res.entryKey, shown, info, target);
        } catch (error) {
          console.warn("[plexus] crop failed", error);
          finishChip(root, region);
        }
      })();
    } catch (error) {
      console.warn("[plexus] claim failed", error);
    }
  };

  function unalias(anchor, info) {
    dropInfo(info);
    anchor.removeAttribute?.(ALIAS_CLAIMED);
    aliases.delete(anchor);
  }

  const regionOf = (uid) => {
    const block = host.pullBlock(uid);
    const region = block ? parseRegion(block.string) : null;
    return region?.supported ? region : null;
  };

  // [text](((regionUid))) alias: crop hover, plain click opens the region, modified clicks stay Roam's.
  const claimAlias = (anchor) => {
    try {
      if (!anchor || anchor.isConnected === false) return;
      if (anchor.closest?.(".plexus-offscreen, .plexus-root")) return;
      if (anchor.classList?.contains("rm-alias--page") || !anchor.classList?.contains("rm-alias--block")) return;
      if (anchor.getAttribute?.(ALIAS_CLAIMED) || notRegions.has(anchor)) return;
      const uid = anchor.dataset?.linkUid ?? anchor.getAttribute?.("data-link-uid");
      if (!uid) return;
      if (!regionOf(uid)) { notRegions.add(anchor); return; }

      anchor.setAttribute(ALIAS_CLAIMED, "1");
      const info = { uid, disposers: [] };
      aliases.set(anchor, info);
      prune();

      const currentUid = () => anchor.dataset?.linkUid ?? anchor.getAttribute?.("data-link-uid");
      const hoverEntry = async () => {
        const u = currentUid();
        const region = u ? regionOf(u) : null;
        if (!region) return null;
        info.uid = u;
        const target = resolveRegionTarget(host, region);
        if (target.error) return null;
        return hoverEntryOf(region, target, keysFor(u, region, target), u);
      };
      info.disposers.push(getPopover().hoverOn(anchor, hoverEntry));
      stopHover(anchor, info);

      const plain = (e) => (e.button ?? 0) === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
      const capture = (open) => (e) => {
        try {
          const u = currentUid();
          const region = u ? regionOf(u) : null;
          if (!plain(e) || !u || !region) return;
          e.preventDefault();
          e.stopPropagation();
          info.uid = u;
          if (!open) return;
          const links = manyLinks(region);
          if (links) openCaptionChooser(links, atOf(anchor, e));
          else onOpen(u, { sidebar: !!getSettings().openInSidebar });
        } catch (error) {
          console.warn("[plexus] alias open failed", error);
        }
      };
      const onDown = capture(false);
      const onClick = capture(true);
      anchor.addEventListener("mousedown", onDown, true);
      anchor.addEventListener("click", onClick, true);
      info.disposers.push(() => {
        anchor.removeEventListener?.("mousedown", onDown, true);
        anchor.removeEventListener?.("click", onClick, true);
      });
    } catch (error) {
      console.warn("[plexus] alias claim failed", error);
    }
  };

  const reclaimAliases = (match) => {
    for (const [anchor, info] of [...aliases]) {
      try {
        if (anchor.isConnected === false) { unalias(anchor, info); continue; }
        if (!match(info)) continue;
        unalias(anchor, info);
        claimAlias(anchor);
      } catch (error) {
        console.warn("[plexus] alias refresh failed", error);
      }
    }
  };

  function finishChip(root, region) {
    root.style.height = "";
    root.style.width = "";
    chip(root, region && isImageKind(region.kind) ? "Image not available" : "Open the drawing to render this region");
  }

  const reclaim = (match) => {
    for (const [root, info] of [...roots]) {
      try {
        if (info.btn.isConnected === false || !root.isConnected) {
          unclaim(root, info);
          continue;
        }
        if (!match(info)) continue;
        unclaim(root, info);
        claim(info.btn);
      } catch (error) {
        console.warn("[plexus] refresh failed", error);
      }
    }
  };

  return {
    claim,
    claimAlias,
    refreshAll() {
      reclaim(() => true);
      reclaimAliases(() => true);
    },
    refreshBlock(blockUid) {
      reclaim((info) => info.blockUid === blockUid || info.outerUid === blockUid);
    },
    // One region's picture for a gallery tile, through the same cache and cold render as a region ref.
    // Resolves { label, url, w, h, invert } | { label, error } | { gone: true }.
    async cropOf(uid, { alive = () => true } = {}) {
      let label = "Region";
      try {
        const block = host.pullBlock(uid);
        const region = block ? parseRegion(block.string) : null;
        if (!region) return { label, error: "Region not found" };
        label = labelOf(region);
        if (!region.supported || RESERVED_KINDS.includes(region.kind)) return { label, error: "Region unavailable" };
        const target = resolveRegionTarget(host, region);
        if (target.error) return { label, error: target.error };
        if (target.drawing?.elements) label = labelOf(region, target.drawing.elements);
        const keys = keysFor(uid, region, target);
        const s = settings();
        const hot = hotEntry(region, target, keys, s);
        let entry = hot?.entry;
        let key = hot?.key;
        if (!entry?.url) {
          const res = await fetchEntry(region, target, keys, alive, occludeCovers(target, uid));
          if (res.gone) return { gone: true };
          if (res.error || !res.entry?.url) return { label, error: "Could not draw" };
          entry = res.entry;
          key = res.entryKey;
        }
        const invertable = !isDarkTier(key) && invertible(region, target, s);
        return { label, url: entry.url, w: entry.w, h: entry.h, invertible: invertable, invert: invertable && isHostDark(doc) && !hostDarkMarker(doc) };
      } catch (error) {
        console.warn("[plexus] gallery crop failed", error);
        return { label, error: "Could not draw" };
      }
    },
    async refreshRegion(regionUid, { purge = true } = {}) {
      try {
        if (purge) {
          const block = host.pullBlock(regionUid);
          const region = block ? parseRegion(block.string) : null;
          if (region?.supported) {
            const target = resolveRegionTarget(host, region);
            if (!target.error) {
              const keys = keysFor(regionUid, region, target);
              await Promise.all([keys.svg, keys.png2x, keys.png2xDark, keys.png].filter(Boolean).map((k) => Promise.resolve(cache.delete?.(k)).catch(() => {})));
              failed.delete(`${region.drawingUid}|${target.hash}`);
            }
          }
        }
        reclaim((info) => info.refUid === regionUid);
        reclaimAliases((info) => info.uid === regionUid);
      } catch (error) {
        console.warn("[plexus] refreshRegion failed", error);
      }
    },
    modeOf({ blockUid, refUid }) {
      try {
        for (const [root, info] of roots) {
          if (root.isConnected && info.refUid === refUid && (info.blockUid === blockUid || info.outerUid === blockUid)) return info.mode;
        }
        const s = settings();
        const context = blockUid ? refContext(host.pullBlock(blockUid)?.string ?? "", refUid) : "inline";
        const override = blockUid ? s.refOverrides[overrideKey(blockUid, refUid)] : undefined;
        return resolveDisplay({ context, override, inlineDisplay: s.inlineDisplay });
      } catch (error) {
        console.warn("[plexus] modeOf failed", error);
        return "thumbnail";
      }
    },
    captionStateOf({ blockUid, refUid }) {
      try {
        for (const [root, info] of roots) {
          if (root.isConnected && info.refUid === refUid && (info.blockUid === blockUid || info.outerUid === blockUid)) return info.capState;
        }
        const s = settings();
        const context = blockUid ? refContext(host.pullBlock(blockUid)?.string ?? "", refUid) : "inline";
        const override = overrideOf({ blockUid, outerUid: null }, refUid, s);
        return captionOf({ context }, override, s);
      } catch (error) {
        console.warn("[plexus] captionStateOf failed", error);
        return "written";
      }
    },
    releaseAll() {
      closeChooser();
      lightbox?.dispose();
      lightbox = null;
      try { optionsHandle?.close?.(); } catch (error) { console.warn("[plexus] options close failed", error); }
      optionsHandle = null;
      sessionOverrides = {};
      previewOverrides = {};
      for (const [root, info] of [...roots]) unclaim(root, info);
      roots.clear();
      for (const root of [...lenses.keys()]) closeLens(root);
      bar?.dispose();
      bar = null;
      picks.clear();
      lensStates.clear();
      wholeMemo.clear();
      for (const [anchor, info] of [...aliases]) unalias(anchor, info);
      aliases.clear();
      failed.clear();
      popover?.dispose();
      popover = null;
    },
  };
}
