import * as defaultNative from "../host/native.js";
import { KIND_WORDS, isImageKind, plainCaption, regionContext } from "../model/label.js";
import { liveElements } from "../model/scene.js";
import { regionBBox } from "../model/snip.js";
import { commentBadgeText } from "../model/region-comments.js";
import { regionMatchesTag } from "./regionref.js";

export const REGION_LAYER_CAP = 150;
export const EMPTY_HINT = "No regions yet. Snip part of the drawing (Shift+Alt+S), or select shapes and create a region.";
const REGION_REFETCH_MS = 3000;
const CHIP_HEIGHT = 20;
const SVG_NS = "http://www.w3.org/2000/svg";
const CHIP_ABOVE = "scale(var(--plexus-inv-zoom)) translateY(-100%)";
const CHIP_INSIDE = "scale(var(--plexus-inv-zoom)) translateY(2px)";
const CHIP_MAX_TEXT = 32;
const P95_EVERY = 120;
const DRAWN_KINDS = new Set(["area", "group", "frame", "cframe", "rect", "poly", "box"]);
const GESTURE_KEYS = ["newElement", "resizingElement", "isResizing", "isRotating", "editingTextElement", "selectedElementsAreBeingDragged"];
const OVERLAY_KEYS = ["contextMenu", "openDialog", "openMenu", "openPopup"];

const cutChip = (text) => (text.length <= CHIP_MAX_TEXT ? text : `${text.slice(0, CHIP_MAX_TEXT - 1).trimEnd()}…`);

export function createRegionsLayer({
  doc,
  app,
  containerEl,
  host,
  drawingUid,
  native = defaultNative,
  zIndex = 1000,
  labelOf = () => "Region",
  onSelect = () => {},
  onOpenSidebar = () => {},
  onOpenComments = (uid, info) => host?.openBlockComments?.(uid, info),
  onCommentRegion = null,
  debug = false,
  raf,
  caf,
  now = () => Date.now(),
  clock = () => (typeof globalThis.performance?.now === "function" ? globalThis.performance.now() : Date.now()),
}) {
  const view = doc.defaultView;
  const requestFrame = raf ?? ((cb) => (typeof view?.requestAnimationFrame === "function" ? view.requestAnimationFrame(cb) : setTimeout(cb, 16)));
  const cancelFrame = caf ?? ((id) => (typeof view?.cancelAnimationFrame === "function" ? view.cancelAnimationFrame(id) : clearTimeout(id)));
  const debugOn = () => (typeof debug === "function" ? !!debug() : !!debug);
  const warn = (message, error) => console.warn("[plexus]", message, error);

  let root = null;
  let stage = null;
  let svg = null;
  let emptyHint = null;
  let rootKey = "";
  let stageKey = "";
  let svgKey = "";
  let lastZoom = NaN;
  let chipsDirty = true;
  let items = new Map();
  let regions = [];
  let commentCounts = new Map();
  let commentSig = "";
  let chipMenu = null;
  let regionsAt = -Infinity;
  let regionSig = "";
  let sceneSig = null;
  let unsubscribe = null;
  let pendingFrame = null;
  let coverHidden = false;
  let dark = null;
  let capLogged = false;
  let samples = [];
  let disposed = false;
  let filterTag = "";
  let onFilterKey = null;
  let heat = null;
  let heatLegend = null;
  let legendNode = null;
  let legendSig = "";
  let fetchedOnce = false;
  let heatStale = false;

  const isVisible = () => root != null;

  const resolveBlock = (uid) => host?.labelSource?.(uid)?.string ?? "";

  function closeChipMenu() {
    if (!chipMenu) return;
    const m = chipMenu;
    chipMenu = null;
    try { m.close(); } catch { /* already gone */ }
  }

  function openChipMenu(uid, e) {
    closeChipMenu();
    if (!doc?.createElement || !doc?.body) return;
    const menu = doc.createElement("div");
    menu.className = "plexus-portal plexus-region-chip-menu";
    menu.setAttribute?.("role", "menu");
    menu.style.zIndex = String(Math.max(Number(zIndex) || 0, 100004));
    menu.style.left = `${Number(e?.clientX) || 0}px`;
    menu.style.top = `${Number(e?.clientY) || 0}px`;
    const listeners = [];
    const on = (node, type, fn) => { node.addEventListener?.(type, fn); listeners.push([node, type, fn]); };
    const close = () => {
      for (const [n, t, f] of listeners.splice(0)) n.removeEventListener?.(t, f);
      try { menu.remove?.(); } catch { /* gone */ }
      if (chipMenu?.el === menu) chipMenu = null;
    };
    const addAction = (label, fn) => {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "plexus-region-chip-menu-item";
      btn.setAttribute?.("role", "menuitem");
      btn.textContent = label;
      on(btn, "mousedown", (ev) => { ev?.preventDefault?.(); ev?.stopPropagation?.(); });
      on(btn, "pointerdown", (ev) => ev?.stopPropagation?.());
      on(btn, "click", (ev) => {
        ev?.preventDefault?.();
        ev?.stopPropagation?.();
        close();
        try { fn(); } catch (error) { warn("regions layer chip menu failed", error); }
      });
      menu.append(btn);
    };
    if (typeof onCommentRegion === "function") addAction("Comment on region\u2026", () => onCommentRegion(uid));
    const cInfo = commentCounts.get(uid);
    if (cInfo?.count > 0) addAction("Open comments in sidebar", () => onOpenComments?.(uid, cInfo));
    addAction("Open in sidebar", () => onOpenSidebar(uid));
    on(doc, "mousedown", (ev) => { if (!menu.contains?.(ev?.target)) close(); });
    on(doc, "keydown", (ev) => { if (ev?.key === "Escape") { ev?.preventDefault?.(); close(); } });
    doc.body.append(menu);
    chipMenu = { el: menu, close };
  }

  function fetchRegions() {
    try {
      regions = host.regionsOf(drawingUid) ?? [];
    } catch (error) {
      warn("regions layer regions failed", error);
      regions = [];
    }
    if (typeof host?.commentCountsOf === "function" && regions.length) {
      try {
        commentCounts = host.commentCountsOf(regions.map((r) => r.uid)) || new Map();
      } catch (error) {
        warn("regions layer comments failed", error);
        commentCounts = new Map();
      }
    } else {
      commentCounts = new Map();
    }
    regionsAt = now();
    const sig = regions.map((r) => `${r.uid}\u0000${r.string}`).join("\u0001");
    const cSig = regions.map((r) => `${r.uid}:${commentCounts.get(r.uid)?.count ?? 0}`).join(",");
    const changed = sig !== regionSig;
    const commentsChanged = cSig !== commentSig;
    if (changed && fetchedOnce && heat) heatStale = true;
    fetchedOnce = true;
    regionSig = sig;
    commentSig = cSig;
    if (!changed && commentsChanged) syncCommentBadges();
    return changed;
  }

  function sceneSignature() {
    const nonce = app.scene?.getSceneNonce?.();
    if (nonce != null) return `n${nonce}`;
    const elements = app.getSceneElementsIncludingDeleted?.() ?? [];
    let sum = elements.length;
    for (const el of elements) sum += Number(el?.version) || 0;
    return `v${sum}:${elements.length}`;
  }

  const gestureActive = () => {
    const s = app.state ?? {};
    return GESTURE_KEYS.some((k) => !!s[k]);
  };

  const overlayOpen = () => {
    const s = app.state ?? {};
    return OVERLAY_KEYS.some((k) => !!s[k]);
  };

  // Caption first, then the frame name or the first words inside the region's box, then "area 2".
  function chipTextOf(region, index, live = null, bbox = null) {
    let text = "";
    try { text = plainCaption(region.caption, resolveBlock); } catch { text = ""; }
    if (!text && live && Array.isArray(bbox) && bbox.length === 4) {
      try {
        const framed = region.kind === "frame" || region.kind === "cframe";
        const ctx = regionContext(live, framed ? region : { kind: "box", b: [bbox[0], bbox[1], bbox[2] - bbox[0], bbox[3] - bbox[1]] });
        text = (framed && ctx.frameName) || ctx.memberText[0] || "";
        text = String(text).replace(/\s+/g, " ").trim();
      } catch { text = ""; }
    }
    if (!text) text = `${KIND_WORDS[region.kind] ?? "region"} ${index + 1}`;
    return cutChip(text);
  }

  function labelFor(entry) {
    try { return String(labelOf(entry.region, entry.uid) ?? ""); } catch { return ""; }
  }

  function makeItem(uid) {
    const outline = doc.createElementNS ? doc.createElementNS(SVG_NS, "rect") : doc.createElement("rect");
    outline.setAttribute("class", "plexus-region-outline");
    outline.setAttribute("vector-effect", "non-scaling-stroke");
    const chip = doc.createElement("div");
    chip.className = "plexus-region-chip";
    chip.setAttribute?.("role", "button");
    chip.setAttribute?.("tabindex", "0");
    const activate = (e) => {
      e?.stopPropagation?.();
      e?.preventDefault?.();
      try {
        if (e?.shiftKey) onOpenSidebar(uid); else onSelect(uid);
      } catch (error) { warn("regions layer chip failed", error); }
    };
    const onMouseDown = (e) => e?.preventDefault?.();
    const onPointerDown = (e) => e?.stopPropagation?.();
    const onKeyDown = (e) => {
      if (e?.key === "Enter" || e?.key === " " || e?.key === "Spacebar") activate(e);
    };
    const onContextMenu = (e) => {
      if (typeof onCommentRegion !== "function" && !(commentCounts.get(uid)?.count > 0)) return;
      e?.preventDefault?.();
      e?.stopPropagation?.();
      openChipMenu(uid, e);
    };
    chip.addEventListener("mousedown", onMouseDown);
    chip.addEventListener("pointerdown", onPointerDown);
    chip.addEventListener("click", activate);
    chip.addEventListener("keydown", onKeyDown);
    chip.addEventListener("contextmenu", onContextMenu);
    svg.append(outline);
    stage.append(chip);
    return {
      uid, outline, chip, bbox: null, text: null, label: null,
      rectKey: "", chipPos: "", chipFlip: null, geom: null, heatRect: null, heatFill: "",
      badge: null, badgeDetach: null, commentCount: 0, commentInfo: null,
      detach() {
        this.badgeDetach?.();
        this.badgeDetach = null;
        this.badge = null;
        this.heatRect?.remove();
        chip.removeEventListener("mousedown", onMouseDown);
        chip.removeEventListener("pointerdown", onPointerDown);
        chip.removeEventListener("click", activate);
        chip.removeEventListener("keydown", onKeyDown);
        chip.removeEventListener("contextmenu", onContextMenu);
        outline.remove();
        chip.remove();
      },
    };
  }

  function syncCommentBadge(item) {
    const info = commentCounts.get(item.uid) ?? null;
    const count = info?.count ?? 0;
    item.commentInfo = info;
    if (count === item.commentCount && (count === 0 || item.badge?.parentNode === item.chip)) return;
    item.commentCount = count;
    if (count <= 0) {
      item.badgeDetach?.();
      item.badgeDetach = null;
      item.badge = null;
      return;
    }
    if (!item.badge) {
      const badge = doc.createElement("button");
      badge.type = "button";
      badge.className = "plexus-region-comment-badge";
      const open = (e) => {
        e?.stopPropagation?.();
        e?.preventDefault?.();
        try { onOpenComments?.(item.uid, item.commentInfo); } catch (error) { warn("regions layer comments open failed", error); }
      };
      const stopMouse = (e) => { e?.preventDefault?.(); e?.stopPropagation?.(); };
      const stopPtr = (e) => e?.stopPropagation?.();
      const onBadgeKey = (e) => {
        if (e?.key === "Enter" || e?.key === " " || e?.key === "Spacebar") open(e);
      };
      badge.addEventListener("mousedown", stopMouse);
      badge.addEventListener("pointerdown", stopPtr);
      badge.addEventListener("click", open);
      badge.addEventListener("keydown", onBadgeKey);
      item.badge = badge;
      item.badgeDetach = () => {
        badge.removeEventListener("mousedown", stopMouse);
        badge.removeEventListener("pointerdown", stopPtr);
        badge.removeEventListener("click", open);
        badge.removeEventListener("keydown", onBadgeKey);
        badge.remove();
      };
    }
    const label = commentBadgeText(count);
    item.badge.textContent = label;
    item.badge.title = "Open comments in sidebar";
    item.badge.setAttribute?.("aria-label", `${label} — open in sidebar`);
    if (item.badge.parentNode !== item.chip) item.chip.append(item.badge);
  }

  function syncCommentBadges() {
    for (const item of items.values()) syncCommentBadge(item);
  }

  function collect() {
    const elements = app.getSceneElementsIncludingDeleted?.() ?? [];
    const appState = app.state;
    // One live list shared by every region (built once here with its id map, not per region).
    const live = liveElements(elements);
    const sceneIndex = { live, byId: new Map(live.map((el) => [el.id, el])) };
    const wanted = [];
    regions.forEach((entry, index) => {
      const region = entry?.region;
      if (!region || isImageKind(region.kind) || !DRAWN_KINDS.has(region.kind)) return;
      wanted.push({ entry, index });
    });
    let drawn = wanted;
    if (wanted.length > REGION_LAYER_CAP) {
      drawn = wanted.slice(0, REGION_LAYER_CAP);
      if (!capLogged) { capLogged = true; console.warn(`[plexus] regions layer: more than ${REGION_LAYER_CAP} regions, extra outlines are not drawn`); }
    }
    const keep = new Set();
    for (const { entry, index } of drawn) {
      let out;
      try { out = regionBBox(entry.region, live, appState, sceneIndex); } catch (error) { warn("regions layer bbox failed", error); continue; }
      if (!out?.bbox) continue;
      keep.add(entry.uid);
      let item = items.get(entry.uid);
      if (!item) { item = makeItem(entry.uid); items.set(entry.uid, item); }
      item.bbox = out.bbox;
      const text = chipTextOf(entry.region, index, live, out.bbox);
      if (item.text !== text) {
        item.text = text;
        item.chip.textContent = text;
        if (item.badge) item.chip.append(item.badge);
      }
      syncCommentBadge(item);
      const label = labelFor(entry);
      if (item.label !== label) {
        item.label = label;
        item.chip.title = label;
        item.chip.setAttribute?.("aria-label", label);
      }
    }
    for (const [uid, item] of [...items]) {
      if (keep.has(uid)) continue;
      items.delete(uid);
      item.detach();
    }
    syncEmpty(keep.size === 0);
    syncOutlines();
    chipsDirty = true;
    applyFilter();
    applyHeat();
  }

  // The layer is on but the drawing has no region it can outline: say how to make one.
  function syncEmpty(on) {
    if (!root) return;
    if (!on) {
      emptyHint?.remove();
      emptyHint = null;
      return;
    }
    if (emptyHint) return;
    emptyHint = doc.createElement("div");
    emptyHint.className = "plexus-regions-empty";
    emptyHint.textContent = EMPTY_HINT;
    root.append(emptyHint);
  }

  function classOf(outline) {
    if (typeof outline?.getAttribute === "function") return outline.getAttribute("class") || "";
    return outline?.attrs?.class || "";
  }

  function setDim(outline, on) {
    const parts = classOf(outline).split(/\s+/).filter(Boolean);
    const has = parts.includes("plexus-region-dim");
    if (on === has) return;
    const next = on ? [...parts, "plexus-region-dim"] : parts.filter((c) => c !== "plexus-region-dim");
    outline.setAttribute?.("class", next.join(" "));
  }

  function textsFor(entry) {
    const texts = [];
    if (typeof entry?.string === "string") texts.push(entry.string);
    if (!entry) return texts;
    let children = null;
    try { children = host?.pullBlock?.(entry.uid)?.children ?? null; } catch { children = null; }
    if (!Array.isArray(children)) return texts;
    for (const child of children) texts.push(typeof child === "string" ? child : String(child?.string ?? ""));
    return texts;
  }

  function applyFilter() {
    const active = filterTag !== "";
    const byUid = active ? new Map(regions.map((r) => [r.uid, r])) : null;
    for (const [uid, item] of items) {
      const dim = active && !regionMatchesTag(textsFor(byUid.get(uid)), filterTag);
      setDim(item.outline, dim);
    }
  }

  function listenFilter() {
    if (onFilterKey || !filterTag) return;
    const fn = (e) => { if (e?.key === "Escape") setTagFilter(""); };
    try {
      doc.addEventListener("keydown", fn);
      onFilterKey = fn;
    } catch (error) {
      warn("regions layer filter key failed", error);
    }
  }

  function silenceFilter() {
    if (!onFilterKey) return;
    const fn = onFilterKey;
    onFilterKey = null;
    try { doc.removeEventListener("keydown", fn); } catch (error) { warn("regions layer filter key failed", error); }
  }

  function setTagFilter(tag) {
    if (disposed) return;
    filterTag = typeof tag === "string" ? tag : "";
    if (filterTag) listenFilter();
    else silenceFilter();
    applyFilter();
  }

  // Scene-unit outlines: only touched when the scene signature changes, never on pan.
  function syncOutlines() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const item of items.values()) {
      const [x1, y1, x2, y2] = item.bbox;
      if (x1 < minX) minX = x1;
      if (y1 < minY) minY = y1;
      if (x2 > maxX) maxX = x2;
      if (y2 > maxY) maxY = y2;
    }
    if (!(minX <= maxX)) { minX = 0; minY = 0; maxX = 0; maxY = 0; }
    const key = `${minX}|${minY}|${maxX}|${maxY}`;
    if (key !== svgKey) {
      svgKey = key;
      svg.style.left = `${minX}px`;
      svg.style.top = `${minY}px`;
      svg.style.width = `${Math.max(0, maxX - minX)}px`;
      svg.style.height = `${Math.max(0, maxY - minY)}px`;
    }
    for (const item of items.values()) {
      const [x1, y1, x2, y2] = item.bbox;
      const x = x1 - minX, y = y1 - minY;
      const w = Math.max(0, x2 - x1), h = Math.max(0, y2 - y1);
      const rk = `${x}|${y}|${w}|${h}`;
      if (rk === item.rectKey) continue;
      item.rectKey = rk;
      item.geom = [x, y, w, h];
      for (const node of [item.outline, item.heatRect]) {
        if (!node) continue;
        node.setAttribute("x", String(x));
        node.setAttribute("y", String(y));
        node.setAttribute("width", String(w));
        node.setAttribute("height", String(h));
      }
    }
  }

  // Translucent fills under the outlines, one rect per coloured region. Read only: nothing here touches the scene.
  function applyHeat() {
    if (!svg) return;
    for (const [uid, item] of items) {
      const cell = heat?.get(uid);
      if (!cell) {
        if (item.heatRect) { item.heatRect.remove(); item.heatRect = null; item.heatFill = ""; }
        continue;
      }
      if (!item.heatRect) {
        const rect = doc.createElementNS ? doc.createElementNS(SVG_NS, "rect") : doc.createElement("rect");
        rect.setAttribute("class", "plexus-region-heat");
        rect.setAttribute("fill-opacity", "0.35");
        rect.setAttribute("pointer-events", "none");
        if (typeof svg.insertBefore === "function") svg.insertBefore(rect, item.outline); else svg.append(rect);
        item.heatRect = rect;
        item.heatFill = "";
        if (item.geom) {
          rect.setAttribute("x", String(item.geom[0]));
          rect.setAttribute("y", String(item.geom[1]));
          rect.setAttribute("width", String(item.geom[2]));
          rect.setAttribute("height", String(item.geom[3]));
        }
      }
      if (item.heatFill !== cell.fill) {
        item.heatFill = cell.fill;
        item.heatRect.setAttribute("fill", String(cell.fill));
      }
    }
    syncLegend();
  }

  function syncLegend() {
    if (!root) return;
    const rows = heat && heatLegend?.rows?.length ? heatLegend : null;
    if (!rows) {
      legendNode?.remove();
      legendNode = null;
      legendSig = "";
      return;
    }
    const sig = JSON.stringify([rows.title, rows.rows]);
    if (legendNode && sig === legendSig) return;
    legendSig = sig;
    legendNode?.remove();
    legendNode = doc.createElement("div");
    legendNode.className = "plexus-regions-legend";
    legendNode.setAttribute?.("role", "group");
    const head = doc.createElement("div");
    head.className = "plexus-regions-legend-head";
    const title = doc.createElement("span");
    title.className = "plexus-regions-legend-title";
    title.textContent = String(rows.title ?? "");
    const close = doc.createElement("button");
    close.className = "plexus-regions-legend-close";
    close.textContent = "\u00d7";
    close.title = "Stop colouring";
    close.setAttribute?.("aria-label", "Stop colouring regions");
    close.addEventListener("click", (e) => {
      e?.stopPropagation?.();
      try { heatLegend?.onClose?.(); } catch (error) { warn("regions layer heat close failed", error); }
    });
    close.addEventListener("mousedown", (e) => e?.stopPropagation?.());
    close.addEventListener("pointerdown", (e) => e?.stopPropagation?.());
    head.append(title, close);
    legendNode.append(head);
    for (const row of rows.rows) {
      const line = doc.createElement("div");
      line.className = "plexus-regions-legend-row";
      const swatch = doc.createElement("span");
      swatch.className = "plexus-regions-legend-swatch";
      swatch.style.backgroundColor = String(row.colour);
      const label = doc.createElement("span");
      label.className = "plexus-regions-legend-label";
      label.textContent = String(row.label);
      const count = doc.createElement("span");
      count.className = "plexus-regions-legend-count";
      count.textContent = String(row.count);
      line.append(swatch, label, count);
      legendNode.append(line);
    }
    root.append(legendNode);
  }

  // map: uid -> { fill, label }, or null to clear. legend: { title, rows: [{ label, colour, count }], onClose }.
  function setHeat(map, legend = null) {
    if (disposed) return;
    heat = map instanceof Map && map.size ? map : null;
    heatLegend = heat ? legend : null;
    applyHeat();
  }

  // Chips sit at the region's top-left in scene units. The flip-inside rule is evaluated here
  // (scene change or zoom change), not per pan frame.
  function placeChips(box) {
    for (const item of items.values()) {
      const pos = `${item.bbox[0]}|${item.bbox[1]}`;
      if (pos !== item.chipPos) {
        item.chipPos = pos;
        item.chip.style.left = `${item.bbox[0]}px`;
        item.chip.style.top = `${item.bbox[1]}px`;
      }
      const rect = native.viewportRectOf(app, item.bbox);
      const inside = rect.top - CHIP_HEIGHT < box.top;
      if (inside !== item.chipFlip) {
        item.chipFlip = inside;
        item.chip.style.transform = inside ? CHIP_INSIDE : CHIP_ABOVE;
      }
    }
  }

  function setVar(node, name, value) {
    if (typeof node.style.setProperty === "function") node.style.setProperty(name, value);
    else node.style[name] = value;
  }

  function layout() {
    if (!isVisible()) return;
    const isDark = app.state?.theme === "dark";
    if (isDark !== dark) {
      dark = isDark;
      root.className = isDark ? "plexus-portal plexus-regions-layer plexus-regions-layer--dark" : "plexus-portal plexus-regions-layer";
    }
    const cover = overlayOpen();
    if (cover !== coverHidden) {
      coverHidden = cover;
      root.style.display = cover ? "none" : "";
    }
    if (cover) return;
    const raw = containerEl?.getBoundingClientRect?.();
    const clipped = raw != null && Number.isFinite(raw.left) && Number.isFinite(raw.top);
    const box = clipped ? raw : { left: 0, top: 0, right: Infinity, bottom: Infinity };
    const key = clipped
      ? `${box.left}|${box.top}|${Math.max(0, box.right - box.left)}|${Math.max(0, box.bottom - box.top)}`
      : "open";
    if (key !== rootKey) {
      rootKey = key;
      root.style.left = `${box.left}px`;
      root.style.top = `${box.top}px`;
      root.style.width = clipped ? `${Math.max(0, box.right - box.left)}px` : "100vw";
      root.style.height = clipped ? `${Math.max(0, box.bottom - box.top)}px` : "100vh";
    }
    const st = app.state ?? {};
    const zoom = (typeof st.zoom === "number" ? st.zoom : st.zoom?.value) || 1;
    if (zoom !== lastZoom) {
      lastZoom = zoom;
      setVar(stage, "--plexus-inv-zoom", String(1 / zoom));
      chipsDirty = true;
    }
    if (chipsDirty) {
      chipsDirty = false;
      placeChips(box);
    }
    // Same math as native.viewportRectOf / sceneToViewport, relative to the layer's fixed origin.
    const tx = (st.scrollX || 0) * zoom + (st.offsetLeft || 0) - box.left;
    const ty = (st.scrollY || 0) * zoom + (st.offsetTop || 0) - box.top;
    const sk = `translate(${tx}px, ${ty}px) scale(${zoom})`;
    if (sk !== stageKey) {
      stageKey = sk;
      stage.style.transform = sk;
    }
  }

  function update() {
    if (!isVisible()) return;
    const started = clock();
    let changed = false;
    if (now() - regionsAt > REGION_REFETCH_MS && fetchRegions()) changed = true;
    if (!gestureActive()) {
      const sig = sceneSignature();
      if (changed || sig !== sceneSig) {
        sceneSig = sig;
        collect();
      }
    }
    layout();
    if (heatStale) {
      heatStale = false;
      try { heatLegend?.onRefresh?.(); } catch (error) { warn("regions layer heat refresh failed", error); }
    }
    if (debugOn()) {
      samples.push(clock() - started);
      if (samples.length >= P95_EVERY) {
        const sorted = [...samples].sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
        console.log(`[plexus] regions layer p95 ${p95.toFixed(2)} ms`);
        samples = [];
      }
    }
  }

  function schedule() {
    if (disposed || !isVisible() || pendingFrame != null) return;
    pendingFrame = requestFrame(() => {
      pendingFrame = null;
      try { update(); } catch (error) { warn("regions layer update failed", error); }
    });
  }

  function refresh() {
    if (disposed || !isVisible()) return;
    try {
      fetchRegions();
      sceneSig = null;
      update();
    } catch (error) { warn("regions layer refresh failed", error); }
  }

  function show() {
    if (disposed || !drawingUid) return;
    if (isVisible()) { refresh(); return; }
    root = doc.createElement("div");
    root.className = "plexus-portal plexus-regions-layer";
    root.style.zIndex = String(zIndex);
    stage = doc.createElement("div");
    stage.className = "plexus-regions-stage";
    svg = doc.createElementNS ? doc.createElementNS(SVG_NS, "svg") : doc.createElement("svg");
    svg.setAttribute("class", "plexus-regions-svg");
    stage.append(svg);
    root.append(stage);
    doc.body.append(root);
    rootKey = ""; stageKey = ""; svgKey = ""; lastZoom = NaN; chipsDirty = true;
    dark = null;
    coverHidden = false;
    capLogged = false;
    samples = [];
    try {
      unsubscribe = native.subscribeViewport(app, schedule);
    } catch (error) { warn("regions layer subscribe failed", error); }
    refresh();
  }

  function hide() {
    closeChipMenu();
    if (pendingFrame != null) { cancelFrame(pendingFrame); pendingFrame = null; }
    try { unsubscribe?.(); } catch (error) { warn("regions layer unsubscribe failed", error); }
    unsubscribe = null;
    for (const item of items.values()) item.detach();
    items = new Map();
    if (root) { root.remove(); root = null; }
    emptyHint = null;
    legendNode = null;
    legendSig = "";
    stage = null;
    svg = null;
    sceneSig = null;
    regionSig = "";
    commentSig = "";
    commentCounts = new Map();
    fetchedOnce = false;
    heatStale = false;
    regionsAt = -Infinity;
  }

  function toggle() {
    if (isVisible()) hide(); else show();
    return isVisible();
  }

  function dispose() {
    if (disposed) return;
    hide();
    heat = null;
    heatLegend = null;
    filterTag = "";
    silenceFilter();
    disposed = true;
  }

  return { show, hide, toggle, visible: isVisible, refresh, dispose, setTagFilter, setHeat };
}
