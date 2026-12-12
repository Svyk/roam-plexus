// Small popover anchored to a Library tile's "Used in N" button. Lists the drawings that use that shape:
// plain click opens the drawing, Shift+click opens it in the right sidebar. Escape and outside click close it.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const WIDTH = 260;
const GAP = 4;
const EDGE = 8;

let current = null;

export function closeShapeUsagePopover() {
  current?.close();
}

export function openShapeUsagePopover({
  doc,
  anchor = null,
  title = "Used in drawings",
  drawings = [],
  dark = false,
  zIndex = 100005,
  onOpen = () => {},
  onUpdateAll = null,
  onClose = () => {},
} = {}) {
  if (!doc?.createElement || !doc.body || !Array.isArray(drawings) || !drawings.length) return null;
  if (current) current.close();

  const listeners = [];
  let done = false;
  let handle = null;

  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn, opts) => {
    node.addEventListener(type, fn, opts);
    listeners.push(() => node.removeEventListener?.(type, fn, opts));
  };

  const root = mk("div", `plexus-portal plexus-shape-usage${dark ? " plexus-dark" : ""}`);
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", title);
  root.setAttribute?.("tabindex", "-1");

  root.append(mk("div", "plexus-shape-usage-title", title));
  const list = mk("div", "plexus-shape-usage-list");
  list.setAttribute?.("role", "list");

  const titleCounts = new Map();
  for (const d of drawings) {
    const label = d.pageTitle || "Untitled page";
    titleCounts.set(label, (titleCounts.get(label) ?? 0) + 1);
  }
  const seenTitles = new Map();
  const buttons = [];

  for (const d of drawings) {
    const base = d.pageTitle || "Untitled page";
    const dup = (titleCounts.get(base) ?? 0) > 1;
    const idx = (seenTitles.get(base) ?? 0) + 1;
    seenTitles.set(base, idx);
    const label = dup ? `${base} (${idx})` : base;

    const btn = mk("button", "plexus-shape-usage-row", label);
    btn.type = "button";
    btn.setAttribute?.("role", "listitem");
    btn.title = "Click to open · Shift+click opens in the sidebar";
    on(btn, "click", (e) => {
      e.stopPropagation?.();
      e.preventDefault?.();
      const sidebar = !!e.shiftKey;
      close();
      try { onOpen(d, { sidebar }); } catch (error) { console.warn("[plexus] shape usage open failed", error); }
    });
    list.append(btn);
    buttons.push(btn);
  }

  root.append(list);

  if (typeof onUpdateAll === "function") {
    const update = mk("button", "plexus-shape-usage-update", "Update all");
    update.type = "button";
    update.title = "Replace every copy with the current version";
    on(update, "click", (e) => {
      e.stopPropagation?.();
      e.preventDefault?.();
      close();
      try { onUpdateAll(); } catch (error) { console.warn("[plexus] shape usage update failed", error); }
    });
    root.append(update);
    buttons.push(update);
  }

  function close() {
    if (done) return;
    done = true;
    for (const off of listeners.splice(0)) { try { off(); } catch { /* gone */ } }
    try { root.remove?.(); } catch { /* detached */ }
    if (current === handle) current = null;
    try { onClose(); } catch (error) { console.warn("[plexus] shape usage close failed", error); }
  }

  on(root, "keydown", (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault?.(); close(); }
  });
  for (const type of ISOLATED) on(root, type, (e) => e.stopPropagation?.());
  on(doc, "pointerdown", (e) => {
    let n = e.target;
    while (n) { if (n === root || n === anchor) return; n = n.parentNode; }
    close();
  }, true);

  try {
    const view = doc.defaultView;
    const rect = anchor?.getBoundingClientRect?.();
    const vw = Number(view?.innerWidth) || 1200;
    const vh = Number(view?.innerHeight) || 800;
    const left = Number.isFinite(rect?.left) ? Math.max(EDGE, Math.min(rect.left, vw - WIDTH - EDGE)) : EDGE;
    const below = Number.isFinite(rect?.bottom) ? rect.bottom + GAP : EDGE;
    root.style.left = `${Math.round(left)}px`;
    root.style.top = `${Math.round(Math.min(below, Math.max(EDGE, vh - 180)))}px`;
    doc.body.append(root);
    (buttons[0] ?? root).focus?.();
  } catch (error) {
    console.warn("[plexus] shape usage popover failed", error);
    close();
    return null;
  }

  handle = { el: root, close, isOpen: () => !done };
  current = handle;
  return handle;
}
