// Overlay layer that draws small owner and due chips next to comment pins in an open drawing.
// Modeled on regions-layer.js: single transformed stage, no writes to the Excalidraw scene, lazy Roam reads,
// and zero DOM nodes when the drawing has no comment pins with owner or due metadata.

import * as defaultNative from "../host/native.js";
import { parseAttr } from "../model/back-attrs.js";
import { parsePinMeta, pinChipState } from "../model/pin-meta.js";
import { liveElements } from "../model/scene.js";

const PIN_REFETCH_MS = 3000;
const CHIP_TRANSFORM = "scale(var(--plexus-inv-zoom)) translate(4px, 0)";
const GESTURE_KEYS = ["newElement", "resizingElement", "isResizing", "isRotating", "editingTextElement", "selectedElementsAreBeingDragged"];
const OVERLAY_KEYS = ["contextMenu", "openDialog", "openMenu", "openPopup"];

function hydrateBlockTree(host, uid) {
  if (!uid || !host) return null;
  if (typeof host.pullBlockTree === "function") {
    try {
      const tree = host.pullBlockTree(uid);
      if (tree) return tree;
    } catch { /* fall through */ }
  }
  if (typeof host.pullBlock !== "function") return null;
  let block;
  try { block = host.pullBlock(uid); } catch { return null; }
  if (!block) return null;
  const children = (Array.isArray(block.children) ? block.children : []).map((child) => {
    const parsed = parseAttr(child?.string);
    if (parsed && !String(parsed.tail ?? "").trim() && child?.uid) {
      let sub = null;
      try { sub = host.pullBlock(child.uid); } catch { sub = null; }
      if (sub?.children) return { ...child, children: sub.children };
    }
    return child;
  });
  return { ...block, children };
}

export function createPinChipsLayer({
  doc,
  app,
  containerEl,
  host,
  native = defaultNative,
  zIndex = 1000,
  onOpenThread = null,
  onEditMeta = null,
  raf,
  caf,
  now = () => Date.now(),
} = {}) {
  const view = doc?.defaultView;
  const requestFrame = raf ?? ((cb) => (typeof view?.requestAnimationFrame === "function" ? view.requestAnimationFrame(cb) : setTimeout(cb, 16)));
  const cancelFrame = caf ?? ((id) => (typeof view?.cancelAnimationFrame === "function" ? view.cancelAnimationFrame(id) : clearTimeout(id)));
  const warn = (message, error) => console.warn("[plexus]", message, error);

  let root = null;
  let stage = null;
  let rootKey = "";
  let stageKey = "";
  let lastZoom = NaN;
  let coverHidden = false;
  let dark = null;
  let sceneSig = null;
  let metaAt = -Infinity;
  let items = new Map();
  let unsubscribe = null;
  let pendingFrame = null;
  let disposed = false;

  const gestureActive = () => {
    const s = app?.state ?? {};
    return GESTURE_KEYS.some((k) => !!s[k]);
  };

  const overlayOpen = () => {
    const s = app?.state ?? {};
    return OVERLAY_KEYS.some((k) => !!s[k]);
  };

  function sceneSignature() {
    const nonce = app?.scene?.getSceneNonce?.();
    if (nonce != null) return `n${nonce}`;
    const elements = app?.getSceneElementsIncludingDeleted?.() ?? app?.getSceneElements?.() ?? [];
    let sum = elements.length;
    for (const el of elements) sum += Number(el?.version) || 0;
    return `v${sum}:${elements.length}`;
  }

  function ensureRoot() {
    if (root || !doc?.createElement || !doc?.body) return;
    root = doc.createElement("div");
    root.className = "plexus-portal plexus-pin-chips-layer";
    root.style.zIndex = String(zIndex);
    stage = doc.createElement("div");
    stage.className = "plexus-pin-chips-stage";
    root.append(stage);
    doc.body.append(root);
    rootKey = "";
    stageKey = "";
    lastZoom = NaN;
    dark = null;
    coverHidden = false;
  }

  function teardownRoot() {
    for (const item of items.values()) item.detach();
    items = new Map();
    if (root) { root.remove(); root = null; }
    stage = null;
    rootKey = "";
    stageKey = "";
    lastZoom = NaN;
    dark = null;
    coverHidden = false;
  }

  function makeItem(id, uid) {
    const group = doc.createElement("div");
    group.className = "plexus-pin-chips";
    group.setAttribute?.("role", "button");
    group.setAttribute?.("tabindex", "0");
    group.setAttribute?.("data-uid", uid);
    group.style.transform = CHIP_TRANSFORM;

    const activate = (e) => {
      e?.stopPropagation?.();
      e?.preventDefault?.();
      try {
        if (e?.shiftKey && typeof onEditMeta === "function") onEditMeta(entry.uid);
        else if (typeof onOpenThread === "function") onOpenThread(entry.uid);
        else if (typeof onEditMeta === "function") onEditMeta(entry.uid);
      } catch (error) { warn("pin chip click failed", error); }
    };
    const onContext = (e) => {
      if (typeof onEditMeta !== "function") return;
      e?.stopPropagation?.();
      e?.preventDefault?.();
      try { onEditMeta(entry.uid); } catch (error) { warn("pin chip menu failed", error); }
    };
    const onMouseDown = (e) => e?.preventDefault?.();
    const onPointerDown = (e) => e?.stopPropagation?.();
    const onKeyDown = (e) => {
      if (e?.key === "Enter" || e?.key === " " || e?.key === "Spacebar") activate(e);
    };
    group.addEventListener("mousedown", onMouseDown);
    group.addEventListener("pointerdown", onPointerDown);
    group.addEventListener("click", activate);
    group.addEventListener("contextmenu", onContext);
    group.addEventListener("keydown", onKeyDown);
    stage.append(group);

    const entry = {
      id,
      uid,
      group,
      posKey: "",
      stateKey: "",
      detach() {
        group.removeEventListener("mousedown", onMouseDown);
        group.removeEventListener("pointerdown", onPointerDown);
        group.removeEventListener("click", activate);
        group.removeEventListener("contextmenu", onContext);
        group.removeEventListener("keydown", onKeyDown);
        group.remove();
      },
    };
    return entry;
  }

  function paintChips(entry, chip) {
    const key = JSON.stringify(chip);
    if (key === entry.stateKey) return;
    entry.stateKey = key;
    entry.group.title = chip.tooltip;
    entry.group.setAttribute?.("aria-label", chip.tooltip);
    entry.group.setAttribute?.("data-status", chip.status);
    if (typeof entry.group.replaceChildren === "function") entry.group.replaceChildren();
    else {
      for (const c of [...(entry.group.children || [])]) c.remove?.();
      entry.group.textContent = "";
    }
    if (chip.ownerChip) {
      const span = doc.createElement("span");
      span.className = `plexus-pin-chip plexus-pin-chip--owner${chip.ownerChip.state === "done" ? " plexus-pin-chip--done" : ""}`;
      span.textContent = chip.ownerChip.text;
      span.title = chip.tooltip;
      entry.group.append(span);
    }
    if (chip.dueChip) {
      const stateClass = chip.dueChip.state === "overdue"
        ? " plexus-pin-chip--overdue"
        : chip.dueChip.state === "done"
          ? " plexus-pin-chip--done"
          : "";
      const span = doc.createElement("span");
      span.className = `plexus-pin-chip plexus-pin-chip--due${stateClass}`;
      span.textContent = chip.dueChip.text;
      span.title = chip.tooltip;
      entry.group.append(span);
    }
  }

  function collect() {
    const elements = app?.getSceneElementsIncludingDeleted?.() ?? app?.getSceneElements?.() ?? [];
    const live = liveElements(elements);
    const pins = live.filter((el) => typeof el?.customData?.plexus?.comment === "string" && el.customData.plexus.comment);
    metaAt = now();
    if (!pins.length) {
      if (root) teardownRoot();
      return;
    }
    const nowDate = new Date(metaAt);
    const wanted = [];
    for (const el of pins) {
      const uid = el.customData.plexus.comment;
      const tree = hydrateBlockTree(host, uid);
      if (!tree) continue;
      const chip = pinChipState(parsePinMeta(tree, { now: nowDate }));
      if (!chip) continue;
      const x = (Number(el.x) || 0) + (Number(el.width) || 0);
      const y = Number(el.y) || 0;
      wanted.push({ id: el.id, uid, x, y, chip });
    }
    if (!wanted.length) {
      if (root) teardownRoot();
      return;
    }
    ensureRoot();
    if (!root) return;
    const keep = new Set();
    for (const w of wanted) {
      keep.add(w.id);
      let item = items.get(w.id);
      if (!item) { item = makeItem(w.id, w.uid); items.set(w.id, item); }
      item.uid = w.uid;
      const posKey = `${w.x}|${w.y}`;
      if (posKey !== item.posKey) {
        item.posKey = posKey;
        item.group.style.left = `${w.x}px`;
        item.group.style.top = `${w.y}px`;
      }
      paintChips(item, w.chip);
    }
    for (const [id, item] of [...items]) {
      if (keep.has(id)) continue;
      items.delete(id);
      item.detach();
    }
  }

  function setVar(node, name, value) {
    if (typeof node.style.setProperty === "function") node.style.setProperty(name, value);
    else node.style[name] = value;
  }

  function layout() {
    if (!root) return;
    const isDark = app?.state?.theme === "dark";
    if (isDark !== dark) {
      dark = isDark;
      root.className = isDark ? "plexus-portal plexus-pin-chips-layer plexus-pin-chips-layer--dark" : "plexus-portal plexus-pin-chips-layer";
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
    const st = app?.state ?? {};
    const zoom = (typeof st.zoom === "number" ? st.zoom : st.zoom?.value) || 1;
    if (zoom !== lastZoom) {
      lastZoom = zoom;
      setVar(stage, "--plexus-inv-zoom", String(1 / zoom));
    }
    const tx = (st.scrollX || 0) * zoom + (st.offsetLeft || 0) - box.left;
    const ty = (st.scrollY || 0) * zoom + (st.offsetTop || 0) - box.top;
    const sk = `translate(${tx}px, ${ty}px) scale(${zoom})`;
    if (sk !== stageKey) {
      stageKey = sk;
      stage.style.transform = sk;
    }
  }

  function update() {
    if (disposed) return;
    if (!gestureActive()) {
      const sig = sceneSignature();
      if (sig !== sceneSig || now() - metaAt > PIN_REFETCH_MS) {
        sceneSig = sig;
        collect();
      }
    }
    layout();
  }

  function schedule() {
    if (disposed || pendingFrame != null) return;
    pendingFrame = requestFrame(() => {
      pendingFrame = null;
      try { update(); } catch (error) { warn("pin chips update failed", error); }
    });
  }

  function refresh() {
    if (disposed) return;
    try {
      sceneSig = null;
      metaAt = -Infinity;
      update();
    } catch (error) { warn("pin chips refresh failed", error); }
  }

  try {
    unsubscribe = native.subscribeViewport(app, schedule);
  } catch (error) { warn("pin chips subscribe failed", error); }
  refresh();

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (pendingFrame != null) { cancelFrame(pendingFrame); pendingFrame = null; }
    try { unsubscribe?.(); } catch (error) { warn("pin chips unsubscribe failed", error); }
    unsubscribe = null;
    teardownRoot();
  }

  return { refresh, dispose, count: () => items.size };
}
