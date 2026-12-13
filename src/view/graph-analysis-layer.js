// Read-only overlay for graph analysis: coloured outlines on shapes, strokes over arrows, small badges, an optional dim
// veil outside the highlighted shapes, and a legend card. It never writes the scene. Nothing is mounted and no listener
// is attached until show(); dispose() (also Escape and the x button) removes every node, listener and subscription.
import * as defaultNative from "../host/native.js";
import { absPoints, rotatePoint } from "../model/elements.js";
import { elementBounds } from "../model/scene.js";
import { showFocusVeil } from "./spotlight.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const PAD = 5;
const HOLE_PAD = 6;
const OVERLAY_KEYS = ["contextMenu", "openDialog", "openMenu", "openPopup"];

const finiteBox = (b) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite);

function boundsOf(el) {
  try {
    const b = elementBounds(el);
    return finiteBox(b) ? b : null;
  } catch { return null; }
}

// Scene points of an arrow (rotation applied the way Excalidraw does, about the centre of its points).
function arrowPoints(el) {
  const pts = absPoints(el).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  const angle = Number(el.angle) || 0;
  if (!angle || pts.length < 2) return pts;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const [x, y] of pts) { x1 = Math.min(x1, x); y1 = Math.min(y1, y); x2 = Math.max(x2, x); y2 = Math.max(y2, y); }
  const c = [(x1 + x2) / 2, (y1 + y2) / 2];
  return pts.map((p) => rotatePoint(p, c, angle));
}

export function createGraphAnalysisLayer({
  doc,
  app,
  containerEl = null,
  native = defaultNative,
  zIndex = 100001,
  onSelectIds = null,
  onClose = null,
  raf,
  caf,
  veil = showFocusVeil,
} = {}) {
  const view = doc?.defaultView;
  const requestFrame = raf ?? ((cb) => (typeof view?.requestAnimationFrame === "function" ? view.requestAnimationFrame(cb) : setTimeout(cb, 16)));
  const cancelFrame = caf ?? ((id) => (typeof view?.cancelAnimationFrame === "function" ? view.cancelAnimationFrame(id) : clearTimeout(id)));
  const warn = (message, error) => console.warn("[plexus]", message, error);
  const make = (tag) => doc.createElement(tag);
  const makeSvg = (tag) => (typeof doc.createElementNS === "function" ? doc.createElementNS(SVG_NS, tag) : doc.createElement(tag));

  let root = null;
  let stage = null;
  let svg = null;
  let legend = null;
  let current = null;
  let nodeItems = [];
  let edgeItems = [];
  let unsubscribe = null;
  let removeVeil = null;
  let pendingFrame = null;
  let placeListeners = new Set();
  let sceneSig = null;
  let rootKey = "";
  let stageKey = "";
  let lastZoom = NaN;
  let dark = null;
  let covered = false;
  let disposed = false;
  const offs = [];

  const on = (node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    offs.push(() => node.removeEventListener(type, fn, opts));
  };

  function sceneSignature() {
    const nonce = app?.scene?.getSceneNonce?.();
    if (nonce != null) return `n${nonce}`;
    const elements = app?.getSceneElementsIncludingDeleted?.() ?? [];
    let sum = elements.length;
    for (const el of elements) sum += Number(el?.version) || 0;
    return `v${sum}:${elements.length}`;
  }

  function liveById() {
    const map = new Map();
    for (const el of app?.getSceneElementsIncludingDeleted?.() ?? []) if (el && !el.isDeleted && typeof el.id === "string") map.set(el.id, el);
    return map;
  }

  function geometry() {
    const byId = liveById();
    for (const item of nodeItems) {
      const el = byId.get(item.id);
      const b = el ? boundsOf(el) : null;
      item.bbox = b;
      if (!b) { item.rect.setAttribute("display", "none"); if (item.badge) item.badge.style.display = "none"; continue; }
      item.rect.removeAttribute?.("display");
      item.rect.setAttribute("x", String(b[0] - PAD));
      item.rect.setAttribute("y", String(b[1] - PAD));
      item.rect.setAttribute("width", String(Math.max(0, b[2] - b[0] + PAD * 2)));
      item.rect.setAttribute("height", String(Math.max(0, b[3] - b[1] + PAD * 2)));
      if (item.badge) {
        item.badge.style.display = "";
        item.badge.style.left = `${b[2] + PAD}px`;
        item.badge.style.top = `${b[1] - PAD}px`;
      }
    }
    for (const item of edgeItems) {
      const el = byId.get(item.id);
      const pts = el ? arrowPoints(el) : [];
      item.bbox = el ? boundsOf(el) : null;
      if (pts.length < 2) { item.line.setAttribute("display", "none"); continue; }
      item.line.removeAttribute?.("display");
      item.line.setAttribute("points", pts.map(([x, y]) => `${x},${y}`).join(" "));
    }
  }

  function setVar(node, name, value) {
    if (typeof node.style.setProperty === "function") node.style.setProperty(name, value);
    else node.style[name] = value;
  }

  function layout() {
    if (!root) return;
    const st = app?.state ?? {};
    const isDark = st.theme === "dark";
    if (isDark !== dark) {
      dark = isDark;
      root.className = isDark ? "plexus-portal plexus-graph-analysis plexus-graph-analysis--dark" : "plexus-portal plexus-graph-analysis";
    }
    const cover = OVERLAY_KEYS.some((k) => !!st[k]);
    if (cover !== covered) {
      covered = cover;
      root.style.display = cover ? "none" : "";
    }
    if (cover) return;
    const raw = containerEl?.getBoundingClientRect?.();
    const clipped = raw != null && Number.isFinite(raw.left) && Number.isFinite(raw.top);
    const box = clipped ? raw : { left: 0, top: 0, right: Infinity, bottom: Infinity };
    const key = clipped ? `${box.left}|${box.top}|${box.right}|${box.bottom}` : "open";
    if (key !== rootKey) {
      rootKey = key;
      root.style.left = `${box.left}px`;
      root.style.top = `${box.top}px`;
      root.style.width = clipped ? `${Math.max(0, box.right - box.left)}px` : "100vw";
      root.style.height = clipped ? `${Math.max(0, box.bottom - box.top)}px` : "100vh";
    }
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
    if (!root) return;
    const sig = sceneSignature();
    if (sig !== sceneSig) {
      sceneSig = sig;
      geometry();
    }
    layout();
    for (const cb of [...placeListeners]) {
      try { cb(); } catch (error) { warn("graph analysis veil place failed", error); }
    }
  }

  function schedule() {
    if (disposed || !root || pendingFrame != null) return;
    pendingFrame = requestFrame(() => {
      pendingFrame = null;
      try { update(); } catch (error) { warn("graph analysis update failed", error); }
    });
  }

  function holes() {
    const out = [];
    if (!current) return out;
    const byId = liveById();
    for (const id of current.veilIds) {
      const el = byId.get(id);
      const b = el ? boundsOf(el) : null;
      if (!b) continue;
      try {
        const r = native.viewportRectOf(app, b);
        out.push({ left: r.left - HOLE_PAD, top: r.top - HOLE_PAD, width: r.width + HOLE_PAD * 2, height: r.height + HOLE_PAD * 2 });
      } catch { /* skip this hole */ }
    }
    return out;
  }

  function stop(e) { e?.stopPropagation?.(); }
  function stopMouse(e) { e?.preventDefault?.(); e?.stopPropagation?.(); }

  function button(className, text, title, fn) {
    const btn = make("button");
    btn.type = "button";
    btn.className = className;
    btn.textContent = text;
    if (title) { btn.title = title; btn.setAttribute?.("aria-label", title); }
    on(btn, "mousedown", stopMouse);
    on(btn, "pointerdown", stop);
    on(btn, "click", (e) => {
      stopMouse(e);
      try { fn(); } catch (error) { warn("graph analysis button failed", error); }
    });
    return btn;
  }

  function buildLegend(spec) {
    const card = make("div");
    card.className = "plexus-graph-analysis-legend";
    card.setAttribute?.("role", "group");
    card.setAttribute?.("aria-label", String(spec.title ?? "Graph analysis"));
    on(card, "pointerdown", stop);
    on(card, "wheel", stop);
    const head = make("div");
    head.className = "plexus-graph-analysis-legend-head";
    const title = make("span");
    title.className = "plexus-graph-analysis-legend-title";
    title.textContent = String(spec.title ?? "Graph analysis");
    head.append(title, button("plexus-graph-analysis-close", "×", "Clear graph analysis", () => close()));
    card.append(head);
    const summary = Array.isArray(spec.summary) ? spec.summary : spec.summary ? [spec.summary] : [];
    for (const line of summary) {
      const p = make("div");
      p.className = "plexus-graph-analysis-summary";
      p.textContent = String(line);
      card.append(p);
    }
    for (const row of spec.legend ?? []) {
      const line = make("div");
      line.className = "plexus-graph-analysis-row";
      const swatch = make("span");
      swatch.className = "plexus-graph-analysis-swatch";
      swatch.style.backgroundColor = String(row.colour);
      const label = make("span");
      label.className = "plexus-graph-analysis-label";
      label.textContent = String(row.label ?? "");
      line.append(swatch, label);
      if (row.count != null) {
        const count = make("span");
        count.className = "plexus-graph-analysis-count";
        count.textContent = String(row.count);
        line.append(count);
      }
      card.append(line);
    }
    const ids = [...(spec.selectIds ?? [])];
    if (ids.length && typeof onSelectIds === "function") {
      const actions = make("div");
      actions.className = "plexus-graph-analysis-actions";
      actions.append(button("plexus-graph-analysis-select", "Select matching", `Select these ${ids.length} elements`, () => onSelectIds(ids)));
      card.append(actions);
    }
    return card;
  }

  function clearContent() {
    for (const off of offs.splice(0)) { try { off(); } catch { /* already gone */ } }
    nodeItems = [];
    edgeItems = [];
    if (svg) while (svg.firstChild) svg.firstChild.remove();
    if (stage) for (const child of [...(stage.children ?? [])]) if (child !== svg) child.remove();
    legend?.remove();
    legend = null;
    try { removeVeil?.(); } catch (error) { warn("graph analysis veil remove failed", error); }
    removeVeil = null;
    placeListeners = new Set();
  }

  function mountRoot() {
    root = make("div");
    root.className = "plexus-portal plexus-graph-analysis";
    root.style.zIndex = String(zIndex);
    stage = make("div");
    stage.className = "plexus-graph-analysis-stage";
    svg = makeSvg("svg");
    svg.setAttribute("class", "plexus-graph-analysis-svg");
    stage.append(svg);
    root.append(stage);
    doc.body.append(root);
    rootKey = ""; stageKey = ""; lastZoom = NaN; dark = null; covered = false; sceneSig = null;
    try { unsubscribe = native.subscribeViewport(app, schedule); } catch (error) { warn("graph analysis subscribe failed", error); }
  }

  const isEditable = (node) => {
    const tag = String(node?.tagName ?? "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || node?.isContentEditable === true;
  };

  function onKey(e) {
    if (e?.key !== "Escape" || e.defaultPrevented || isEditable(e.target)) return;
    close();
  }

  // spec: { title, summary, nodes: [{ id, colour, badge, title }], edges: [{ id, colour }], legend: [{ colour, label,
  // count }], selectIds, dimOthers, veilIds }. A second show() replaces the first.
  function show(spec = {}) {
    if (disposed || !doc?.body || !app) return false;
    if (!root) mountRoot();
    clearContent();
    const nodes = Array.isArray(spec.nodes) ? spec.nodes : [];
    const edges = Array.isArray(spec.edges) ? spec.edges : [];
    current = {
      ...spec,
      veilIds: new Set(spec.veilIds ?? [...nodes.map((n) => n.id), ...edges.map((e) => e.id)]),
    };
    for (const e of edges) {
      const line = makeSvg("polyline");
      line.setAttribute("class", "plexus-graph-analysis-edge");
      line.setAttribute("vector-effect", "non-scaling-stroke");
      line.setAttribute("stroke", String(e.colour ?? "#1971c2"));
      svg.append(line);
      edgeItems.push({ id: e.id, line, bbox: null });
    }
    for (const n of nodes) {
      const rect = makeSvg("rect");
      rect.setAttribute("class", "plexus-graph-analysis-node");
      rect.setAttribute("vector-effect", "non-scaling-stroke");
      rect.setAttribute("rx", "6");
      rect.setAttribute("stroke", String(n.colour ?? "#1971c2"));
      svg.append(rect);
      let badge = null;
      if (n.badge != null && n.badge !== "") {
        badge = make("div");
        badge.className = "plexus-graph-analysis-badge";
        badge.textContent = String(n.badge);
        badge.style.backgroundColor = String(n.colour ?? "#1971c2");
        if (n.title) badge.title = String(n.title);
        stage.append(badge);
      }
      nodeItems.push({ id: n.id, rect, badge, bbox: null });
    }
    legend = buildLegend(spec);
    root.append(legend);
    on(doc, "keydown", onKey, { capture: true });
    sceneSig = null;
    update();
    if (spec.dimOthers && typeof veil === "function") {
      try {
        removeVeil = veil({
          doc,
          getHoles: holes,
          subscribe: (place) => { placeListeners.add(place); return () => placeListeners.delete(place); },
        });
      } catch (error) { warn("graph analysis veil failed", error); }
    }
    return true;
  }

  function teardown() {
    if (pendingFrame != null) { cancelFrame(pendingFrame); pendingFrame = null; }
    clearContent();
    try { unsubscribe?.(); } catch (error) { warn("graph analysis unsubscribe failed", error); }
    unsubscribe = null;
    root?.remove();
    root = null;
    stage = null;
    svg = null;
    current = null;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    teardown();
  }

  // Escape or the x: tear down, then tell the owner.
  function close() {
    if (disposed) return;
    dispose();
    try { onClose?.(); } catch (error) { warn("graph analysis close failed", error); }
  }

  return {
    show,
    dispose,
    close,
    refresh: () => { sceneSig = null; schedule(); },
    visible: () => root != null,
    spec: () => current,
    root: () => root,
  };
}
