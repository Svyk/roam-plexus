import { attachThumbs, galleryRows, readDrawingRows, withHashes } from "../model/drawings.js";
import { anchoredCrop, anchorPosition, frameCrop, readDrawingOptions, resolveThumbnail, thumbMemory } from "../model/drawing-options.js";
import { exportBounds } from "../model/scene.js";
import { createRoamHost } from "../host/roam.js";

const TILE_W = 160;
const TILE_H = 90;

// Rows whose drawing has a `Drawing thumbnail` option get { crop }: where the frame sits inside the whole-drawing
// image. Reads the outline only; never writes. Rows without a frame, or any failure, are left as they were.
export function addThumbnailCrops(rows, rawApi, { pad = 10 } = {}) {
  if (!rawApi?.data?.pull) return rows;
  let host = null;
  try { host = createRoamHost({ api: rawApi }); } catch { return rows; }
  return rows.map((row) => {
    if (!row.thumb) return row;
    try {
      const opts = readDrawingOptions(host.pullBlock, row.uid).options;
      const value = opts.thumbnail;
      const anchor = opts.anchor || "center";
      if (!value) return anchor !== "center" ? { ...row, anchor } : row;
      const drawing = host.drawing(row.uid);
      const elements = drawing?.elements ?? [];
      const frames = elements.filter((el) => el?.type === "frame" && !el.isDeleted);
      const found = resolveThumbnail(value, frames, thumbMemory.get(row.uid));
      if (!found) return anchor !== "center" ? { ...row, anchor } : row;
      const rawCrop = frameCrop({ bounds: exportBounds(elements, drawing.appState), frame: found.frame, pad });
      const crop = rawCrop ? (anchor !== "center" ? anchoredCrop(rawCrop, { anchor, boxAspect: TILE_W / TILE_H }) : rawCrop) : null;
      return crop ? { ...row, crop, ...(anchor !== "center" ? { anchor } : {}) } : (anchor !== "center" ? { ...row, anchor } : row);
    } catch (error) {
      console.warn("[plexus] drawing gallery crop failed", error);
      return row;
    }
  });
}

const MIN_Z = 100003;
const openPanels = new WeakMap();

const warn = (what, error) => console.warn(`[plexus] drawing gallery ${what} failed`, error);

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === "function") {
    node.replaceChildren();
    return;
  }
  for (const child of [...(node.children || [])]) child.remove?.();
}

// rawApi: roamAlphaAPI, for reading each drawing's thumbnail frame (default: the page's own).
export function openDrawingGallery({ doc, api, hashOf, lookup, openDrawing, toast, zIndex = 0, rawApi } = {}) {
  if (!doc) return { close() {}, ready: Promise.resolve() };
  const existing = openPanels.get(doc);
  if (existing) return existing.handle;

  let dead = false;
  const root = doc.createElement("div");
  root.className = "rm-autocomplete__results bp3-elevation-3 plexus-portal plexus-picker plexus-gallery";
  root.style.zIndex = String(Math.max(zIndex || 0, MIN_Z));
  const main = doc.createElement("div");
  main.className = "rm-autocomplete__results-main";
  const scroll = doc.createElement("div");
  scroll.className = "rm-autocomplete__results-scroll";
  const footer = doc.createElement("div");
  footer.className = "rm-autocomplete-footer";
  const footerTitle = doc.createElement("div");
  footerTitle.className = "rm-autocomplete-footer__title";
  footerTitle.textContent = "Drawings";
  footer.append(footerTitle);
  main.append(scroll, footer);
  root.append(main);

  const stop = (e) => e.stopPropagation?.();
  root.addEventListener("pointerdown", stop);
  root.addEventListener("mousedown", (e) => { e.preventDefault?.(); stop(e); });
  root.addEventListener("click", stop);

  function close() {
    if (dead) return;
    dead = true;
    doc.removeEventListener?.("pointerdown", onDocPointer, true);
    doc.removeEventListener?.("keydown", onKey, true);
    try { root.remove(); } catch { /* already gone */ }
    if (openPanels.get(doc)?.handle === handle) openPanels.delete(doc);
  }

  function onDocPointer(e) {
    if (!(e?.target && root.contains?.(e.target))) close();
  }

  function onKey(e) {
    if (e.key === "Escape") {
      e.preventDefault?.();
      close();
    }
  }

  function paint(rows) {
    clearNode(scroll);
    if (!rows.length) {
      const empty = doc.createElement("div");
      empty.className = "plexus-gallery-empty";
      empty.textContent = "There are no drawings";
      scroll.append(empty);
      return;
    }
    for (const row of rows) {
      const line = doc.createElement("button");
      line.type = "button";
      line.className = "dont-unfocus-block plexus-gallery-row";
      line.setAttribute("data-testid", `plexus-gallery-${row.uid}`);
      if (row.thumb && row.crop) {
        const box = doc.createElement("div");
        box.className = "plexus-gallery-tile plexus-gallery-crop";
        const fit = doc.createElement("div");
        fit.className = "plexus-gallery-crop-frame";
        const wide = row.crop.aspect >= TILE_W / TILE_H;
        fit.style.width = `${Math.round(wide ? TILE_W : TILE_H * row.crop.aspect)}px`;
        fit.style.height = `${Math.round(wide ? TILE_W / row.crop.aspect : TILE_H)}px`;
        const img = doc.createElement("img");
        img.alt = "";
        img.src = row.thumb;
        img.style.width = `${row.crop.width}%`;
        img.style.left = `${row.crop.left}%`;
        img.style.top = `${row.crop.top}%`;
        fit.append(img);
        box.append(fit);
        line.append(box);
      } else if (row.thumb) {
        const img = doc.createElement("img");
        img.className = "plexus-gallery-tile";
        img.alt = "";
        img.src = row.thumb;
        if (row.anchor && row.anchor !== "center") img.style.objectPosition = anchorPosition(row.anchor);
        line.append(img);
      } else {
        const blank = doc.createElement("div");
        blank.className = "plexus-gallery-blank";
        line.append(blank);
      }
      const label = doc.createElement("span");
      label.className = "plexus-gallery-label";
      label.textContent = row.label;
      line.append(label);
      line.addEventListener("click", (e) => {
        stop(e);
        const uid = row.uid;
        close();
        try {
          const out = openDrawing?.(uid);
          if (out && typeof out.catch === "function") out.catch((error) => warn("open", error));
        } catch (error) {
          warn("open", error);
        }
      });
      scroll.append(line);
    }
  }

  const ready = (async () => {
    let raw = [];
    try {
      raw = readDrawingRows(api);
    } catch (error) {
      warn("query", error);
      try { toast?.("Could not list drawings"); } catch { /* toast is best effort */ }
    }
    const labeled = galleryRows(raw);
    const hashed = withHashes(labeled, hashOf);
    let rows = hashed.map((row) => ({ ...row, thumb: null }));
    try {
      rows = await attachThumbs(hashed, { lookup });
    } catch (error) {
      warn("thumbs", error);
    }
    try { rows = addThumbnailCrops(rows, rawApi ?? doc.defaultView?.roamAlphaAPI); } catch (error) { warn("crops", error); }
    if (!dead) {
      try { paint(rows); } catch (error) { warn("paint", error); }
    }
  })();

  const handle = { close, ready };
  openPanels.set(doc, { handle });
  try {
    doc.body.append(root);
    doc.addEventListener?.("pointerdown", onDocPointer, true);
    doc.addEventListener?.("keydown", onKey, true);
  } catch (error) {
    warn("open", error);
    close();
  }
  return handle;
}
