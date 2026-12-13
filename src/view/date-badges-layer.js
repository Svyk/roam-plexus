// The date badges overlay: a tinted dashed outline and a pill ("3d overdue", "Today", "in 4d") per dated region or card,
// plus a legend card with counts, Refresh and ×. Viewport-synced like the regions layer. Read only: it never calls
// updateScene and never writes the graph. Listeners live only while it is mounted; dispose() removes every one.
import * as defaultNative from "../host/native.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const PILL_TRANSFORM = "scale(var(--plexus-inv-zoom)) translate(-100%, -100%) translateY(-2px)";
const OVERLAY_KEYS = ["contextMenu", "openDialog", "openMenu", "openPopup"];

export function createDateBadgesLayer({
  doc,
  app,
  containerEl = null,
  native = defaultNative,
  zIndex = 1000,
  onSelect = () => {},
  onClose = () => {},
  onRefresh = null,
  geometry = null,
  raf,
  caf,
}) {
  const view = doc?.defaultView;
  const requestFrame = raf ?? ((cb) => (typeof view?.requestAnimationFrame === "function" ? view.requestAnimationFrame(cb) : setTimeout(cb, 16)));
  const cancelFrame = caf ?? ((id) => (typeof view?.cancelAnimationFrame === "function" ? view.cancelAnimationFrame(id) : clearTimeout(id)));
  const warn = (message, error) => console.warn("[plexus] date badges", message, error);

  let root = null;
  let stage = null;
  let svg = null;
  let legendNode = null;
  let legendOff = [];
  let nodes = new Map();
  let items = [];
  let legend = null;
  let unsubscribe = null;
  let pendingFrame = null;
  let onKey = null;
  let disposed = false;
  let rootKey = "";
  let stageKey = "";
  let svgKey = "";
  let lastZoom = NaN;
  let dark = null;
  let coverHidden = false;
  let sceneSig = null;

  const mounted = () => root != null;

  const listen = (node, type, fn, list) => {
    node.addEventListener(type, fn);
    list.push(() => node.removeEventListener(type, fn));
  };

  function sceneSignature() {
    const nonce = app?.scene?.getSceneNonce?.();
    if (nonce != null) return `n${nonce}`;
    const elements = app?.getSceneElementsIncludingDeleted?.() ?? [];
    let sum = elements.length;
    for (const el of elements) sum += Number(el?.version) || 0;
    return `v${sum}:${elements.length}`;
  }

  function mount() {
    root = doc.createElement("div");
    root.className = "plexus-portal plexus-date-badges";
    root.style.zIndex = String(zIndex);
    root.setAttribute?.("data-plexus-date-badges", "");
    stage = doc.createElement("div");
    stage.className = "plexus-date-badges-stage";
    svg = doc.createElementNS ? doc.createElementNS(SVG_NS, "svg") : doc.createElement("svg");
    svg.setAttribute("class", "plexus-date-badges-svg");
    stage.append(svg);
    root.append(stage);
    doc.body.append(root);
    rootKey = ""; stageKey = ""; svgKey = ""; lastZoom = NaN; dark = null; coverHidden = false;
    try { unsubscribe = native.subscribeViewport(app, schedule); } catch (error) { warn("subscribe failed", error); }
    const isEditable = (node) => {
      const tag = String(node?.tagName ?? "").toUpperCase();
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || node?.isContentEditable === true;
    };
    onKey = (e) => {
      if (e?.key !== "Escape" || e.defaultPrevented || isEditable(e.target)) return;
      close();
    };
    doc.addEventListener("keydown", onKey);
    sceneSig = sceneSignature();
  }

  function makeNode(item) {
    const outline = doc.createElementNS ? doc.createElementNS(SVG_NS, "rect") : doc.createElement("rect");
    outline.setAttribute("class", "plexus-date-badges-outline");
    outline.setAttribute("vector-effect", "non-scaling-stroke");
    outline.setAttribute("fill-opacity", "0.08");
    outline.setAttribute("pointer-events", "none");
    const pill = doc.createElement("button");
    pill.type = "button";
    pill.className = "plexus-date-badges-pill";
    const off = [];
    const node = { id: item.id, item, outline, pill, off, rectKey: "", posKey: "", look: "" };
    listen(pill, "mousedown", (e) => { e?.preventDefault?.(); e?.stopPropagation?.(); }, off);
    listen(pill, "pointerdown", (e) => e?.stopPropagation?.(), off);
    listen(pill, "click", (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      try { onSelect(node.item, e); } catch (error) { warn("select failed", error); }
    }, off);
    svg.append(outline);
    stage.append(pill);
    return node;
  }

  function dropNode(node) {
    for (const off of node.off.splice(0)) { try { off(); } catch { /* gone */ } }
    node.outline.remove();
    node.pill.remove();
  }

  function syncItems() {
    const keep = new Set();
    for (const item of items) {
      keep.add(item.id);
      let node = nodes.get(item.id);
      if (!node) { node = makeNode(item); nodes.set(item.id, node); }
      node.item = item;
      const look = `${item.colour}|${item.ink}|${item.text}|${item.label}`;
      if (look !== node.look) {
        node.look = look;
        node.outline.setAttribute("stroke", String(item.colour));
        node.outline.setAttribute("fill", String(item.colour));
        node.pill.textContent = String(item.text);
        node.pill.style.backgroundColor = String(item.colour);
        node.pill.style.color = String(item.ink ?? "#ffffff");
        node.pill.className = `plexus-date-badges-pill plexus-date-badges-pill--${item.state}`;
        const tip = `${item.label} — ${item.text}${item.iso ? ` (${item.iso})` : ""}`;
        node.pill.title = tip;
        node.pill.setAttribute?.("aria-label", tip);
      }
    }
    for (const [id, node] of [...nodes]) {
      if (keep.has(id)) continue;
      nodes.delete(id);
      dropNode(node);
    }
    syncGeometry();
  }

  function syncGeometry() {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of nodes.values()) {
      const [x1, y1, x2, y2] = node.item.bbox;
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
    for (const node of nodes.values()) {
      const [x1, y1, x2, y2] = node.item.bbox;
      const rk = `${x1 - minX}|${y1 - minY}|${Math.max(0, x2 - x1)}|${Math.max(0, y2 - y1)}|${minX}|${minY}`;
      if (rk !== node.rectKey) {
        node.rectKey = rk;
        node.outline.setAttribute("x", String(x1 - minX));
        node.outline.setAttribute("y", String(y1 - minY));
        node.outline.setAttribute("width", String(Math.max(0, x2 - x1)));
        node.outline.setAttribute("height", String(Math.max(0, y2 - y1)));
      }
      const pk = `${x2}|${y1}`;
      if (pk !== node.posKey) {
        node.posKey = pk;
        node.pill.style.left = `${x2}px`;
        node.pill.style.top = `${y1}px`;
        node.pill.style.transform = PILL_TRANSFORM;
      }
    }
  }

  function dropLegend() {
    for (const off of legendOff.splice(0)) { try { off(); } catch { /* gone */ } }
    legendNode?.remove();
    legendNode = null;
  }

  function button(className, text, label, run) {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = className;
    b.textContent = text;
    b.title = label;
    b.setAttribute?.("aria-label", label);
    listen(b, "mousedown", (e) => { e?.preventDefault?.(); e?.stopPropagation?.(); }, legendOff);
    listen(b, "pointerdown", (e) => e?.stopPropagation?.(), legendOff);
    listen(b, "click", (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      try { run(); } catch (error) { warn(`${label} failed`, error); }
    }, legendOff);
    return b;
  }

  function syncLegend() {
    dropLegend();
    if (!root || !legend) return;
    legendNode = doc.createElement("div");
    legendNode.className = "plexus-date-badges-legend";
    legendNode.setAttribute?.("role", "group");
    legendNode.setAttribute?.("aria-label", "Date badges");
    const head = doc.createElement("div");
    head.className = "plexus-date-badges-legend-head";
    const title = doc.createElement("span");
    title.className = "plexus-date-badges-legend-title";
    title.textContent = String(legend.title ?? "Dates");
    head.append(title);
    if (typeof onRefresh === "function") head.append(button("plexus-date-badges-refresh", "↻", "Refresh date badges", () => onRefresh()));
    head.append(button("plexus-date-badges-close", "×", "Hide date badges", () => close()));
    legendNode.append(head);
    for (const row of legend.rows ?? []) {
      const line = doc.createElement("div");
      line.className = "plexus-date-badges-legend-row";
      const swatch = doc.createElement("span");
      swatch.className = "plexus-date-badges-legend-swatch";
      swatch.style.backgroundColor = String(row.colour);
      const label = doc.createElement("span");
      label.className = "plexus-date-badges-legend-label";
      label.textContent = String(row.label);
      const count = doc.createElement("span");
      count.className = "plexus-date-badges-legend-count";
      count.textContent = String(row.count);
      line.append(swatch, label, count);
      legendNode.append(line);
    }
    root.append(legendNode);
  }

  function setVar(node, name, value) {
    if (typeof node.style.setProperty === "function") node.style.setProperty(name, value);
    else node.style[name] = value;
  }

  function layout() {
    if (!mounted()) return;
    const st = app?.state ?? {};
    const isDark = st.theme === "dark";
    if (isDark !== dark) {
      dark = isDark;
      root.className = isDark ? "plexus-portal plexus-date-badges plexus-date-badges--dark" : "plexus-portal plexus-date-badges";
    }
    const cover = OVERLAY_KEYS.some((k) => !!st[k]);
    if (cover !== coverHidden) {
      coverHidden = cover;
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

  // Shapes moved: ask for new boxes (no graph read), then lay out.
  function frame() {
    if (!mounted()) return;
    const sig = sceneSignature();
    if (sig !== sceneSig) {
      sceneSig = sig;
      if (typeof geometry === "function") {
        try {
          const boxes = geometry(items);
          if (boxes instanceof Map && boxes.size) {
            items = items.map((it) => (boxes.has(it.id) ? { ...it, bbox: boxes.get(it.id) } : it));
            for (const it of items) { const n = nodes.get(it.id); if (n) n.item = it; }
            syncGeometry();
          }
        } catch (error) { warn("geometry failed", error); }
      }
    }
    layout();
  }

  function schedule() {
    if (disposed || !mounted() || pendingFrame != null) return;
    pendingFrame = requestFrame(() => {
      pendingFrame = null;
      try { frame(); } catch (error) { warn("update failed", error); }
    });
  }

  // result: { items, legend } from computeDateBadges.
  function update(result) {
    if (disposed) return false;
    if (!mounted()) mount();
    items = Array.isArray(result?.items) ? result.items.filter((it) => Array.isArray(it?.bbox) && it.bbox.length === 4) : [];
    legend = result?.legend ?? null;
    syncItems();
    syncLegend();
    layout();
    return true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (pendingFrame != null) { try { cancelFrame(pendingFrame); } catch { /* gone */ } pendingFrame = null; }
    try { unsubscribe?.(); } catch (error) { warn("unsubscribe failed", error); }
    unsubscribe = null;
    if (onKey) { try { doc.removeEventListener("keydown", onKey); } catch { /* gone */ } onKey = null; }
    for (const node of nodes.values()) dropNode(node);
    nodes = new Map();
    dropLegend();
    root?.remove();
    root = null;
    stage = null;
    svg = null;
    items = [];
    legend = null;
  }

  // Escape or ×: take everything down, then tell the owner.
  function close() {
    if (disposed) return;
    dispose();
    try { onClose(); } catch (error) { warn("close failed", error); }
  }

  return {
    update,
    dispose,
    close,
    visible: () => mounted() && !disposed,
    items: () => items.slice(),
    root: () => root,
  };
}
