// A small mark after a block (or beside a page title) that a drawing shows as a card. Hover lists the drawings; a click
// opens that drawing at the card, or a small menu to pick when there are several.
//
// Cost: nothing runs per keystroke. One MutationObserver watches the main article and the right sidebar for added
// elements (typing changes a textarea's value, not the tree), queues them, and one idle pass reads them together. With
// an empty index the pass does no DOM work. Marks sit beside Roam's text input, never inside it, and hide while the
// block is being edited (CSS), so the caret and the text never move.
import { byDrawing, createEmbedIndex, drawingLister } from "../model/embed-index.js";
import { setBackOpener, setBackUses } from "../model/back-uses.js";
import { iconMarkup } from "./icon-node.js";

const MARK = "data-px-omark";
const KIND = "data-px-okind";
const SIG = "data-px-osig";
const ROOTS = [".roam-body-main", "#right-sidebar"];
const PORTAL = ".plexus-portal";
const PASS_CAP = 400;
const SWEEP_CAP = 600;

const plural = (n) => (n === 1 ? "1 drawing" : `${n} drawings`);

// The tooltip of a back mark (one row per shape) and of a notes mark (one row per drawing).
export const backTitle = (rows) => (rows.length === 1
  ? `Back of "${rows[0].label || "Shape"}" in ${rows[0].drawingName}`
  : `Back of ${rows.length} shapes`);
export const notesTitle = (rows) => {
  const list = byDrawing(rows);
  return list.length === 1 ? `Notes of ${list[0].drawingName}` : `Notes of ${list.length} drawings`;
};

export function installOutlineMarks({
  doc, host, index, onOpen, onOpenBack, onOpenNotes, enabled = () => true, idle, MutationObserverImpl = globalThis.MutationObserver,
} = {}) {
  const win = doc?.defaultView ?? null;
  const later = idle ?? ((fn) => {
    const ric = win?.requestIdleCallback;
    if (typeof ric === "function") { const id = ric.call(win, fn, { timeout: 1500 }); return () => win.cancelIdleCallback?.(id); }
    const id = typeof win?.setTimeout === "function" ? win.setTimeout(fn, 50) : globalThis.setTimeout(fn, 50);
    return () => (typeof win?.clearTimeout === "function" ? win.clearTimeout(id) : globalThis.clearTimeout(id));
  });
  const marks = new Set();
  let observer = null;
  let cancelPass = null;
  let pending = new Set();
  let sweepAll = false;
  let menu = null;
  let stopMenu = null;
  let offIndex = null;
  let disposed = false;
  const stats = { passes: 0, marks: 0 };

  const closeMenu = () => {
    menu?.remove?.();
    menu = null;
    stopMenu?.();
    stopMenu = null;
  };

  // opts.each: one menu row per row (shapes) instead of one per drawing; opts.open/text override the card defaults.
  const choose = (rows, anchor, { each = false, open = (row) => onOpen?.(row), text = (row) => row.drawingName } = {}) => {
    closeMenu();
    const list = each ? rows : byDrawing(rows);
    if (!list.length) return;
    if (list.length === 1) { open(list[0]); return; }
    const box = doc.createElement("div");
    box.className = "px-omark-menu";
    box.setAttribute("role", "menu");
    for (const row of list) {
      const item = doc.createElement("button");
      item.type = "button";
      item.className = "px-omark-item";
      item.setAttribute("role", "menuitem");
      item.textContent = text(row);
      item.addEventListener("click", (event) => {
        event.preventDefault?.();
        event.stopPropagation?.();
        closeMenu();
        open(row);
      });
      box.append(item);
    }
    const rect = anchor?.getBoundingClientRect?.();
    if (rect) { box.style.left = `${Math.round(rect.left)}px`; box.style.top = `${Math.round(rect.bottom + 4)}px`; }
    doc.body.append(box);
    menu = box;
    const away = (event) => { if (!box.contains?.(event.target)) closeMenu(); };
    const key = (event) => { if (event.key === "Escape") closeMenu(); };
    doc.addEventListener("mousedown", away, true);
    doc.addEventListener("keydown", key, true);
    stopMenu = () => {
      doc.removeEventListener("mousedown", away, true);
      doc.removeEventListener("keydown", key, true);
    };
  };

  // One mark: kind "card" | "back" | "notes". count > 1 adds the number; activate runs on click, Enter and Space.
  const shell = ({ kind, rows, key, icon, title, count, activate, extra = "" }) => {
    const el = doc.createElement("span");
    el.className = `px-omark${extra ? ` ${extra}` : ""}`;
    el.setAttribute(MARK, key);
    el.setAttribute(KIND, kind);
    el.setAttribute(SIG, sigOf(rows));
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.setAttribute("contenteditable", "false");
    el.setAttribute("title", title);
    const glyph = doc.createElement("span");
    glyph.className = "px-omark-icon";
    glyph.innerHTML = iconMarkup(icon, 12);
    el.append(glyph);
    if (count > 1) {
      const n = doc.createElement("span");
      n.className = "px-omark-count";
      n.textContent = String(count);
      el.append(n);
    }
    const open = (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      activate(el);
    };
    el.addEventListener("mousedown", (event) => { event.stopPropagation?.(); });
    el.addEventListener("click", open);
    el.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") open(event); });
    return el;
  };

  const build = (rows, key) => {
    const list = byDrawing(rows);
    return shell({
      kind: "card", rows, key, icon: "square-pen", count: list.length,
      title: `In ${plural(list.length)}: ${list.map((r) => r.drawingName).join(", ")}`,
      activate: (el) => choose(rows, el),
    });
  };

  const buildBack = (rows, key) => shell({
    kind: "back", rows, key, icon: "sticky-note", count: rows.length, extra: "px-omark-back", title: backTitle(rows),
    activate: (el) => choose(rows, el, { each: true, open: (row) => onOpenBack?.(row), text: (row) => `${row.label || "Shape"} in ${row.drawingName}` }),
  });

  const buildNotes = (rows, key) => shell({
    kind: "notes", rows, key, icon: "file-text", count: byDrawing(rows).length, extra: "px-omark-back px-omark-notes", title: notesTitle(rows),
    activate: (el) => choose(rows, el, { open: (row) => onOpenNotes?.(row, key) }),
  });

  const sigOf = (rows) => rows.map((r) => `${r.drawingUid}:${r.elementId}:${r.drawingName}:${r.label ?? ""}`).join("|");

  const own = (parent, selector) => {
    for (const child of parent?.children ?? []) if (child.matches?.(selector)) return child;
    return null;
  };
  const markIn = (parent, kind) => {
    for (const child of parent?.children ?? []) if (child.getAttribute?.(MARK) != null && (child.getAttribute(KIND) ?? "card") === kind) return child;
    return null;
  };

  // Puts, replaces or removes the mark of one kind in `parent` for rows (an array, maybe empty).
  const sync = (parent, rows, key, kind = "card") => {
    const existing = markIn(parent, kind);
    if (!rows.length) {
      if (existing) { marks.delete(existing); existing.remove(); }
      return;
    }
    if (existing && existing.getAttribute(SIG) === sigOf(rows)) return;
    if (existing) { marks.delete(existing); existing.remove(); }
    const el = kind === "back" ? buildBack(rows, key) : kind === "notes" ? buildNotes(rows, key) : build(rows, key);
    parent.append(el);
    marks.add(el);
    stats.marks += 1;
  };

  const editing = (main) => {
    const area = main.querySelector?.("textarea");
    return !!area && area === doc.activeElement;
  };

  const uidOf = (container) => {
    const input = own(container, ".rm-block-main")?.querySelector?.(".roam-block");
    try { return input ? host?.blockUidFromNode?.(input) ?? null : null; } catch { return null; }
  };

  // Notes rows of a block without the drawings whose Notes tree already has a mark on the nearest rendered block above.
  const topNotes = (container, uid) => {
    const rows = index.lookupNotes?.(uid) ?? [];
    if (!rows.length) return rows;
    const above = container.parentElement?.closest?.(".roam-block-container");
    const upUid = above ? uidOf(above) : null;
    if (!upUid) return rows;
    const inside = new Set((index.lookupNotes?.(upUid) ?? []).map((r) => r.drawingUid));
    return rows.filter((r) => !inside.has(r.drawingUid));
  };

  const markBlock = (container) => {
    const main = own(container, ".rm-block-main");
    if (!main) return;
    const uid = uidOf(container);
    if (!uid) return;
    if (editing(main) || container.closest?.(PORTAL)) { for (const kind of ["card", "back", "notes"]) sync(main, [], uid, kind); return; }
    const backs = index.lookupBack?.(uid) ?? [];
    sync(main, index.lookup(uid), uid);
    sync(main, backs, uid, "back");
    sync(main, backs.length ? [] : topNotes(container, uid), uid, "notes");
  };

  const markTitle = (box) => {
    const h1 = box.querySelector?.("h1");
    const title = String(h1?.textContent ?? "").trim();
    if (!title) return;
    let rows = index.lookupTitle(title);
    if (!rows.length) {
      let pageUid = null;
      try { pageUid = host?.pageUidByTitle?.(title) ?? null; } catch { pageUid = null; }
      rows = pageUid ? index.lookup(pageUid) : [];
    }
    if ((doc.activeElement && h1.contains?.(doc.activeElement)) || box.closest?.(PORTAL)) { sync(box, [], title); return; }
    sync(box, rows, title);
  };

  const containersIn = (node) => {
    const out = [];
    if (node.matches?.(".roam-block-container")) out.push(node);
    const outer = node.closest?.(".roam-block-container");
    if (outer && outer !== node) out.push(outer);
    for (const c of node.querySelectorAll?.(".roam-block-container") ?? []) out.push(c);
    return out;
  };
  const titlesIn = (node) => {
    const out = [];
    if (node.matches?.(".rm-title-display-container")) out.push(node);
    const outer = node.closest?.(".rm-title-display-container");
    if (outer && outer !== node) out.push(outer);
    for (const c of node.querySelectorAll?.(".rm-title-display-container") ?? []) out.push(c);
    return out;
  };

  const clearMarks = () => {
    for (const m of [...marks]) m.remove?.();
    marks.clear();
    for (const m of Array.from(doc.querySelectorAll?.(`[${MARK}]`) ?? [])) m.remove?.();
  };

  const pass = () => {
    cancelPass = null;
    if (disposed) return;
    const nodes = pending;
    const all = sweepAll;
    pending = new Set();
    sweepAll = false;
    if (!enabled()) return;
    stats.passes += 1;
    if (index.size() === 0 && marks.size === 0) return;
    const todo = new Set();
    const titles = new Set();
    if (all) {
      for (const c of Array.from(doc.querySelectorAll?.(".roam-block-container") ?? []).slice(0, SWEEP_CAP)) todo.add(c);
      for (const t of Array.from(doc.querySelectorAll?.(".rm-title-display-container") ?? [])) titles.add(t);
    }
    for (const node of nodes) {
      if (node.isConnected === false) continue;
      for (const c of containersIn(node)) todo.add(c);
      for (const t of titlesIn(node)) titles.add(t);
    }
    let n = 0;
    for (const c of todo) {
      if (n++ >= PASS_CAP) { pending.add(c); continue; }
      if (c.isConnected !== false) markBlock(c);
    }
    for (const t of titles) if (t.isConnected !== false) markTitle(t);
    for (const m of [...marks]) if (m.isConnected === false) marks.delete(m);
    if (pending.size) schedule();
  };

  const schedule = () => {
    if (cancelPass || disposed) return;
    cancelPass = later(pass);
  };

  const onMutations = (records) => {
    if (disposed) return;
    let seen = false;
    for (const record of records) {
      for (const node of record.addedNodes ?? []) {
        if (node.nodeType !== 1 || node.tagName === "TEXTAREA") continue;
        if (node.getAttribute?.(MARK) != null || node.classList?.contains("px-omark-menu")) continue;
        pending.add(node);
        seen = true;
      }
    }
    if (seen) schedule();
  };

  const start = () => {
    if (observer || disposed || typeof MutationObserverImpl !== "function") return;
    observer = new MutationObserverImpl(onMutations);
    let watched = 0;
    for (const sel of ROOTS) {
      const root = doc.querySelector?.(sel);
      if (root) { observer.observe(root, { childList: true, subtree: true }); watched += 1; }
    }
    if (!watched && doc.body) observer.observe(doc.body, { childList: true, subtree: true });
    offIndex = index.onChange(() => { sweepAll = true; schedule(); });
    sweepAll = true;
    schedule();
  };

  const stop = () => {
    observer?.disconnect?.();
    observer = null;
    offIndex?.();
    offIndex = null;
    cancelPass?.();
    cancelPass = null;
    pending = new Set();
    sweepAll = false;
    closeMenu();
    clearMarks();
  };

  const sync2 = () => { if (enabled()) start(); else stop(); };
  sync2();

  return {
    // Call when the setting changes.
    sync: sync2,
    stats: () => ({ ...stats }),
    dispose() {
      if (disposed) return;
      stop();
      disposed = true;
    },
  };
}

const SETTLE_MS = 1200;
const SWEEP_MS = 60000;

// The whole feature: the index, the marks, the refresh triggers (a drawing closing, once a minute) and the setting.
// Returns one cleanup. packEnv supplies onEditorClose and onSettingChange.
export function startOutlineMarks({
  doc, host, api, getSettings, openAt, openBack, openNotes, onEditorClose, onSettingChange, idle,
  makeIndex = createEmbedIndex, MutationObserverImpl,
} = {}) {
  if (!doc || typeof doc.createElement !== "function" || !host) return () => {};
  const view = doc?.defaultView ?? null;
  const win = {
    setTimeout: (fn, ms) => (typeof view?.setTimeout === "function" ? view.setTimeout(fn, ms) : globalThis.setTimeout(fn, ms)),
    clearTimeout: (id) => (typeof view?.clearTimeout === "function" ? view.clearTimeout(id) : globalThis.clearTimeout(id)),
    setInterval: (fn, ms) => (typeof view?.setInterval === "function" ? view.setInterval(fn, ms) : globalThis.setInterval(fn, ms)),
    clearInterval: (id) => (typeof view?.clearInterval === "function" ? view.clearInterval(id) : globalThis.clearInterval(id)),
  };
  const wait = () => new Promise((resolve) => {
    const ric = view?.requestIdleCallback;
    if (typeof ric === "function") ric.call(view, () => resolve(), { timeout: 1000 });
    else win.setTimeout(resolve, 30);
  });
  const index = makeIndex({ host, listDrawings: drawingLister(api), wait });
  const on = () => getSettings?.()?.outlineMarks !== false;
  const marks = installOutlineMarks({ doc, host, index, onOpen: openAt, onOpenBack: openBack, onOpenNotes: openNotes, enabled: on, idle, ...(MutationObserverImpl ? { MutationObserverImpl } : {}) });
  const offUses = setBackUses((uid) => index.lookupAll(uid));
  const offOpener = setBackOpener((uid) => {
    const backs = index.lookupBack(uid);
    if (backs.length) { openBack?.(backs[0]); return "back"; }
    const notes = index.lookupNotes(uid);
    if (notes.length) { openNotes?.(notes[0], uid); return "notes"; }
    const cards = index.lookup(uid);
    if (cards.length) { openAt?.(cards[0]); return "card"; }
    return null;
  });
  let settle = null;
  let timer = null;
  const refresh = () => { if (on() && !doc.hidden) index.refresh(); };
  const offClose = onEditorClose?.((detail) => {
    if (!on()) return;
    if (detail?.drawingUid) index.invalidate(detail.drawingUid);
    if (settle != null) win.clearTimeout(settle);
    settle = win.setTimeout(() => { settle = null; refresh(); }, SETTLE_MS);
    settle?.unref?.();
  });
  const offSetting = onSettingChange?.((key) => {
    if (key !== "outlineMarks") return;
    marks.sync();
    if (on()) refresh();
  });
  timer = win.setInterval(() => { if (index.stale()) refresh(); }, SWEEP_MS);
  timer?.unref?.();
  if (on()) refresh();
  return () => {
    try { offClose?.(); } catch { /* gone */ }
    try { offSetting?.(); } catch { /* gone */ }
    if (settle != null) win.clearTimeout(settle);
    if (timer != null) win.clearInterval(timer);
    offUses?.();
    offOpener?.();
    marks.dispose();
    index.dispose();
  };
}
