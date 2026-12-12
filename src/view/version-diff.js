// Compare overlay: a schematic of one version of a drawing next to what changed since, with Then / Now, stepping
// through earlier versions, and pan and zoom. Draws its own SVG; it never writes to the scene or the graph.
import { diffScenes, unionBounds } from "../model/version-diff.js";
import { liveElements } from "../model/scene.js";
import { schematicMarkup, schematicSvg, viewBoxOf } from "./schematic-svg.js";
import { formatWhen } from "./restore-dialog.js";
import { FORM_MIN_Z_INDEX } from "./form-prompt.js";

const STOP_EVENTS = ["keydown", "keyup", "keypress", "paste", "copy", "cut"];
const open = new WeakMap();
const PAD = 40;
const whenOf = (entry) => {
  if (entry?.title != null) return String(entry.title);
  const t = entry?.when ?? entry?.time ?? entry?.t;
  return t != null ? formatWhen(t) : "";
};

// versions: entries newest first ({kind, ...}); a version with a `title` shows that instead of a time. load(entry)
// resolves the element list of that version (called once per entry). current: the live elements.
// actions: [{label, run(entry)}] replaces "Restore this version". labels: {then, now} rename the toggle.
export function openVersionDiff({ doc, container = null, zIndex = 100000, versions = [], index = 0, current = [], load, onRestore, onFind, onClose, labels = {}, actions } = {}) {
  const existing = open.get(doc);
  if (existing) existing.close();

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = String(text);
    return node;
  };
  const button = (className, text, title) => {
    const b = el("button", `plexus-toolbar-button ${className}`, text);
    b.type = "button";
    if (title) b.setAttribute?.("title", title);
    return b;
  };

  const thenLabel = labels.then ?? "Then";
  const nowLabel = labels.now ?? "Now";
  const list = Array.isArray(versions) ? versions : [];
  let at = Math.min(Math.max(Number.isInteger(index) ? index : 0, 0), Math.max(list.length - 1, 0));
  let mode = "then";
  let closed = false;
  let vb = null;
  let data = null;
  let token = 0;
  const cache = new Map();
  const nowLive = new Set(liveElements(current).map((e) => e.id));

  const root = el("div", "plexus-portal plexus-vdiff");
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-modal", "true");
  root.setAttribute?.("aria-label", "Compare versions");
  root.setAttribute?.("tabindex", "-1");
  root.style.zIndex = String(Math.max(Number(zIndex) + 2, FORM_MIN_Z_INDEX));
  const rect = container?.getBoundingClientRect?.();
  if (rect && rect.width > 0) {
    root.style.left = `${rect.left}px`;
    root.style.top = `${rect.top}px`;
    root.style.width = `${rect.width}px`;
    root.style.height = `${rect.height}px`;
  }

  const previous = doc.activeElement ?? null;
  const close = () => {
    if (closed) return;
    closed = true;
    if (open.get(doc) === handle) open.delete(doc);
    root.remove?.();
    try { previous?.focus?.(); } catch { /* ignore */ }
    try { onClose?.(); } catch (error) { console.warn("[plexus] compare close failed", error); }
  };

  const stop = (e) => e?.stopPropagation?.();
  for (const type of STOP_EVENTS) root.addEventListener(type, stop);

  const title = el("span", "plexus-vdiff-title", "");
  const older = button("plexus-vdiff-older", "◀", "Older version (Left)");
  const newer = button("plexus-vdiff-newer", "▶", "Newer version (Right)");
  const thenBtn = button("plexus-vdiff-then", thenLabel);
  const nowBtn = button("plexus-vdiff-now", nowLabel);
  const fitBtn = button("plexus-vdiff-fit", "Fit");
  const closeBtn = button("plexus-vdiff-close", "×", "Close (Esc)");
  const head = el("div", "plexus-vdiff-head");
  const stepping = list.length > 1;
  head.append(...(stepping ? [older, newer] : []), title, thenBtn, nowBtn, fitBtn);

  const doActions = Array.isArray(actions) && actions.length
    ? actions
    : typeof onRestore === "function" ? [{ label: "Restore this version", run: (entry) => onRestore(entry) }] : [];
  for (const a of doActions) {
    const b = button("plexus-vdiff-action", a.label);
    b.addEventListener("click", (e) => {
      e?.stopPropagation?.();
      const entry = list[at];
      close();
      try { a.run?.(entry); } catch (error) { console.warn("[plexus] compare action failed", error); }
    });
    head.append(b);
  }
  head.append(closeBtn);

  const stage = el("div", "plexus-vdiff-stage");
  const hint = el("div", "plexus-vdiff-hint", "");
  const svg = schematicSvg(doc, [], { viewBox: [0, 0, 400, 300] });
  stage.append(svg);
  root.append(head, stage, hint);

  const fit = () => {
    if (!data) return;
    vb = viewBoxOf(unionBounds(data.then, current), PAD);
    svg.setViewBox(vb);
  };

  const redraw = () => {
    if (!data) return;
    const status = new Map();
    if (mode === "then") {
      for (const id of data.diff.removed) status.set(id, "removed");
    } else {
      for (const id of data.diff.added) status.set(id, "added");
    }
    for (const id of data.diff.changed) status.set(id, "changed");
    svg.setMarkup(schematicMarkup(mode === "then" ? data.then : current, { status }));
  };

  const header = () => {
    const d = data?.diff;
    const when = whenOf(list[at]);
    const counts = d ? `${d.changed.length} changed · ${d.removed.length} removed · ${d.added.length} added` : "Loading…";
    title.textContent = [when, counts].filter(Boolean).join(" · ");
    thenBtn.setAttribute?.("aria-pressed", String(mode === "then"));
    nowBtn.setAttribute?.("aria-pressed", String(mode === "now"));
    older.disabled = at >= list.length - 1;
    newer.disabled = at <= 0;
    hint.textContent = mode === "now" ? "Click a shape to find it in the drawing" : "Removed shapes are red, changed shapes amber";
  };

  const show = async () => {
    const mine = ++token;
    data = null;
    header();
    const entry = list[at];
    let then = [];
    try {
      if (!cache.has(at)) cache.set(at, Promise.resolve(typeof load === "function" ? load(entry) : entry?.elements ?? []));
      then = (await cache.get(at)) ?? [];
    } catch (error) {
      console.warn("[plexus] compare load failed", error);
      cache.delete(at);
      if (!closed && mine === token) title.textContent = "Could not read that version";
      return;
    }
    if (closed || mine !== token) return;
    data = { then, diff: diffScenes(then, current) };
    header();
    if (!vb) fit();
    redraw();
  };

  const step = (by) => {
    const to = at + by;
    if (to < 0 || to > list.length - 1) return;
    at = to;
    show();
  };
  const setMode = (m) => {
    if (mode === m) return;
    mode = m;
    header();
    redraw();
  };

  older.addEventListener("click", (e) => { e?.stopPropagation?.(); step(1); });
  newer.addEventListener("click", (e) => { e?.stopPropagation?.(); step(-1); });
  thenBtn.addEventListener("click", (e) => { e?.stopPropagation?.(); setMode("then"); });
  nowBtn.addEventListener("click", (e) => { e?.stopPropagation?.(); setMode("now"); });
  fitBtn.addEventListener("click", (e) => { e?.stopPropagation?.(); fit(); });
  closeBtn.addEventListener("click", (e) => { e?.stopPropagation?.(); close(); });
  root.addEventListener("keydown", (e) => {
    const key = e?.key;
    if (key === "Escape") { e.preventDefault?.(); close(); }
    else if (key === "ArrowLeft" && stepping) { e.preventDefault?.(); step(1); }
    else if (key === "ArrowRight" && stepping) { e.preventDefault?.(); step(-1); }
  });

  // Wheel zooms around the pointer; drag pans; double-click refits.
  const box = () => {
    const r = svg.getBoundingClientRect?.();
    return r && r.width > 0 && r.height > 0 ? r : { left: 0, top: 0, width: 400, height: 300 };
  };
  svg.addEventListener("wheel", (e) => {
    if (!vb) return;
    e.preventDefault?.();
    const r = box();
    const f = e.deltaY < 0 ? 0.85 : 1 / 0.85;
    const px = vb[0] + ((e.clientX ?? r.left) - r.left) / r.width * vb[2];
    const py = vb[1] + ((e.clientY ?? r.top) - r.top) / r.height * vb[3];
    const w = vb[2] * f;
    const h = vb[3] * f;
    vb = [px - (px - vb[0]) * f, py - (py - vb[1]) * f, w, h];
    svg.setViewBox(vb);
  });
  let drag = null;
  svg.addEventListener("pointerdown", (e) => {
    if (!vb || (e.button ?? 0) !== 0) return;
    drag = { x: e.clientX, y: e.clientY, vb: vb.slice(), moved: false };
  });
  svg.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    if (!drag.moved) return;
    const r = box();
    vb = [drag.vb[0] - dx / r.width * drag.vb[2], drag.vb[1] - dy / r.height * drag.vb[3], drag.vb[2], drag.vb[3]];
    svg.setViewBox(vb);
  });
  const endDrag = () => {
    if (!drag) return;
    const t = setTimeout(() => { drag = null; }, 0);
    t?.unref?.();
  };
  svg.addEventListener("pointerup", endDrag);
  svg.addEventListener("pointercancel", endDrag);
  svg.addEventListener("dblclick", (e) => { e?.preventDefault?.(); fit(); });
  svg.addEventListener("click", (e) => {
    if (mode !== "now" || drag?.moved) return;
    let node = e?.target;
    let id = null;
    while (node && node !== svg) {
      id = node.getAttribute?.("data-id") ?? null;
      if (id) break;
      node = node.parentNode;
    }
    if (!id || !nowLive.has(id)) return;
    try { onFind?.(id); } catch (error) { console.warn("[plexus] compare find failed", error); }
    close();
  });

  const handle = { close, isOpen: () => !closed, node: root, ready: null };
  open.set(doc, handle);
  doc.body.append(root);
  try { root.focus?.(); } catch { /* ignore */ }
  handle.ready = show();
  return handle;
}
