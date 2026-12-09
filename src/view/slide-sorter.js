// Slide sorter: a grid of slide thumbnails. Drag or Alt+Arrow reorders, X or the eye skips a slide, Enter or a double
// click presents from it, F2 renames it, the small number sets its seconds. Keys never reach Roam or Excalidraw.
// Thumbnails load lazily (when a card scrolls into view) and once per slide version, one at a time.
const ISOLATED = ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"];
const PAGE = 200;
const COLUMNS_FALLBACK = 4;
const DRAG_TYPE = "text/plexus-slide";

let current = null;

const tagOf = (node) => String(node?.tag ?? node?.tagName ?? "").toLowerCase();

// rows(): [{ id, name, index, skip, seconds, aspect, key }] in slide order. thumb(row): Promise<Blob|null>.
// onMove(id, toIndex), onSkip(id), onRename(id, name), onSeconds(id, seconds|null), onPresent(id), onClose().
export function openSlideSorter({
  doc, rows, thumb, onMove, onSkip, onRename, onSeconds, onPresent, onClose = () => {}, zIndex = 100003, focusId = null,
} = {}) {
  if (current) current.close();
  const view = doc.defaultView;
  const state = { done: false, shown: PAGE, focus: focusId, renaming: null };
  const listeners = [];
  const urls = new Map();
  const cache = new Map();
  const pending = new Set();
  const queue = [];
  let pumping = false;
  let observer = null;
  const cards = new Map();

  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); listeners.push([node, type, fn, opts]); };
  const cardListeners = [];
  const onCard = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); cardListeners.push([node, type, fn, opts]); };

  const root = mk("div", "plexus-portal plexus-sorter");
  root.style.zIndex = String(zIndex);
  root.setAttribute?.("role", "dialog");
  root.setAttribute?.("aria-label", "Slide sorter");
  const head = mk("div", "plexus-sorter-head");
  const title = mk("div", "plexus-sorter-title", "Slide sorter");
  const help = mk("div", "plexus-sorter-help", "Drag or Alt+Arrow to reorder. X skips, Enter presents, F2 renames.");
  const closeBtn = mk("button", "plexus-sorter-close", "Done");
  closeBtn.type = "button";
  head.append(title, help, closeBtn);
  const grid = mk("div", "plexus-sorter-grid");
  grid.setAttribute?.("role", "listbox");
  grid.setAttribute?.("aria-label", "Slides");
  const more = mk("button", "plexus-sorter-more", "Show more");
  more.type = "button";
  more.hidden = true;
  root.append(head, grid, more);

  const list = () => { try { return rows() ?? []; } catch (error) { console.warn("[plexus] sorter rows failed", error); return []; } };
  const labelOf = (row) => row.name.trim() || `Slide ${row.index + 1}`;

  // ----- thumbnails -----
  const paint = (row, url) => {
    const entry = cards.get(row.id);
    if (!entry || entry.key !== row.key) return;
    if (url) {
      const img = mk("img", "plexus-sorter-img");
      img.src = url;
      img.alt = "";
      img.draggable = false;
      entry.thumb.replaceChildren?.(img);
      entry.thumb.setAttribute?.("data-state", "ready");
    } else {
      entry.thumb.setAttribute?.("data-state", "failed");
    }
  };
  const pump = async () => {
    if (pumping || state.done) return;
    pumping = true;
    while (queue.length && !state.done) {
      const row = queue.shift();
      if (!cards.has(row.id) || cache.has(row.key)) { const hit = cache.get(row.key); if (hit !== undefined) paint(row, hit); continue; }
      let url = null;
      try {
        const blob = await thumb?.(row);
        if (blob && !state.done) {
          url = view.URL.createObjectURL(blob);
          urls.set(row.key, url);
        }
      } catch (error) { console.warn("[plexus] sorter thumbnail failed", error); }
      pending.delete(row.key);
      cache.set(row.key, url);
      paint(row, url);
    }
    pumping = false;
  };
  const want = (row) => {
    if (cache.has(row.key)) { paint(row, cache.get(row.key)); return; }
    if (pending.has(row.key)) return;
    pending.add(row.key);
    queue.push(row);
    pump();
  };

  // ----- cards -----
  const idsInOrder = () => list().map((r) => r.id);
  const columns = () => {
    const first = [...cards.values()][0]?.card;
    const w = Number(grid.clientWidth) || 0;
    const cw = Number(first?.offsetWidth) || 0;
    return w > 0 && cw > 0 ? Math.max(1, Math.floor(w / cw)) : COLUMNS_FALLBACK;
  };
  const focusCard = (id) => {
    state.focus = id;
    for (const [rid, e] of cards) e.card.setAttribute?.("tabindex", rid === id ? "0" : "-1");
    const entry = cards.get(id);
    entry?.card.focus?.();
    entry?.card.scrollIntoView?.({ block: "nearest" });
  };

  const stopRename = (commit) => {
    const r = state.renaming;
    if (!r) return;
    state.renaming = null;
    const value = String(r.input.value ?? "");
    if (commit) { try { onRename?.(r.id, value); } catch (error) { console.warn("[plexus] sorter rename failed", error); } }
    render(r.id);
  };
  const startRename = (id) => {
    const entry = cards.get(id);
    if (!entry || state.renaming) return;
    const row = list().find((r) => r.id === id);
    if (!row) return;
    const input = mk("input", "plexus-sorter-rename");
    input.type = "text";
    input.value = row.name;
    input.placeholder = `Slide ${row.index + 1}`;
    state.renaming = { id, input };
    entry.label.replaceChildren?.(input);
    const finish = (e) => {
      e.stopPropagation?.();
      if (e.key === "Enter") { e.preventDefault?.(); stopRename(true); }
      else if (e.key === "Escape") { e.preventDefault?.(); stopRename(false); }
    };
    input.addEventListener("keydown", finish);
    input.addEventListener("blur", () => { if (state.renaming?.input === input) stopRename(true); });
    for (const type of ISOLATED) input.addEventListener(type, (e) => e.stopPropagation?.());
    input.focus?.();
    input.select?.();
  };

  function render(keep = state.focus) {
    for (const [node, type, fn, opts] of cardListeners.splice(0)) node.removeEventListener?.(type, fn, opts);
    observer?.disconnect?.();
    observer = null;
    cards.clear();
    queue.length = 0;
    pending.clear();
    grid.replaceChildren?.();
    const all = list();
    const shown = all.slice(0, state.shown);
    const Observer = view?.IntersectionObserver;
    if (Observer) observer = new Observer((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const entry = [...cards.values()].find((c) => c.card === en.target);
        observer?.unobserve?.(en.target);
        if (entry) want(entry.row);
      }
    }, { root: grid, rootMargin: "120px" });
    shown.forEach((row, i) => {
      const card = mk("div", `plexus-sorter-card${row.skip ? " plexus-sorter-skip" : ""}`);
      card.setAttribute?.("role", "option");
      card.setAttribute?.("aria-selected", String(row.id === keep));
      card.setAttribute?.("aria-label", `${i + 1}. ${labelOf(row)}${row.skip ? " (skipped)" : ""}`);
      card.setAttribute?.("tabindex", row.id === keep ? "0" : "-1");
      card.setAttribute?.("data-slide", row.id);
      card.draggable = true;
      const box = mk("div", "plexus-sorter-thumb");
      box.style.aspectRatio = String(row.aspect > 0 ? row.aspect : 16 / 9);
      box.setAttribute?.("data-state", "loading");
      const badge = mk("span", "plexus-sorter-num", String(i + 1));
      const eye = mk("button", "plexus-sorter-eye", row.skip ? "Skipped" : "Shown");
      eye.type = "button";
      eye.setAttribute?.("aria-pressed", String(row.skip));
      eye.setAttribute?.("aria-label", row.skip ? "Include this slide" : "Skip this slide");
      eye.title = row.skip ? "Include this slide (X)" : "Skip this slide (X)";
      box.append(badge, eye);
      const label = mk("div", "plexus-sorter-label", labelOf(row));
      const secs = mk("input", "plexus-sorter-secs");
      secs.type = "number";
      secs.min = "1";
      secs.max = "3600";
      secs.placeholder = "sec";
      secs.title = "Seconds on this slide when a timer runs";
      secs.setAttribute?.("aria-label", "Seconds on this slide");
      secs.value = row.seconds ? String(row.seconds) : "";
      const foot = mk("div", "plexus-sorter-foot");
      foot.append(label, secs);
      card.append(box, foot);
      grid.append(card);
      cards.set(row.id, { card, thumb: box, label, row, key: row.key });

      onCard(card, "focus", () => { state.focus = row.id; });
      onCard(card, "click", (e) => { e.stopPropagation?.(); focusCard(row.id); });
      onCard(card, "dblclick", (e) => { if (tagOf(e.target) === "input" || tagOf(e.target) === "button") return; e.stopPropagation?.(); onPresent?.(row.id); });
      onCard(eye, "click", (e) => { e.stopPropagation?.(); state.focus = row.id; onSkip?.(row.id); render(row.id); });
      const setSecs = () => {
        const raw = String(secs.value ?? "").trim();
        const n = raw === "" ? null : Number(raw);
        try { onSeconds?.(row.id, Number.isFinite(n) && n > 0 ? n : null); } catch (error) { console.warn("[plexus] sorter seconds failed", error); }
      };
      onCard(secs, "change", setSecs);
      onCard(secs, "keydown", (e) => {
        e.stopPropagation?.();
        if (e.key === "Enter") { e.preventDefault?.(); setSecs(); focusCard(row.id); }
        else if (e.key === "Escape") { e.preventDefault?.(); secs.value = row.seconds ? String(row.seconds) : ""; focusCard(row.id); }
      });
      onCard(card, "dragstart", (e) => {
        try { e.dataTransfer?.setData?.(DRAG_TYPE, row.id); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; } catch { /* drag data is optional */ }
        card.setAttribute?.("data-dragging", "1");
        state.dragId = row.id;
      });
      onCard(card, "dragend", () => { card.removeAttribute?.("data-dragging"); state.dragId = null; });
      onCard(card, "dragover", (e) => { if (state.dragId && state.dragId !== row.id) e.preventDefault?.(); });
      onCard(card, "drop", (e) => {
        const from = state.dragId;
        state.dragId = null;
        if (!from || from === row.id) return;
        e.preventDefault?.();
        e.stopPropagation?.();
        try { onMove?.(from, i); } catch (error) { console.warn("[plexus] sorter move failed", error); }
        render(from);
        focusCard(from);
      });
      if (observer) observer.observe(card);
    });
    more.hidden = all.length <= shown.length;
    more.textContent = `Show more (${all.length - shown.length} left)`;
    if (!observer) for (const row of shown.slice(0, 24)) want(row);
    if (keep && cards.has(keep)) state.focus = keep;
    else state.focus = shown[0]?.id ?? null;
  }

  const move = (id, to) => {
    try { onMove?.(id, to); } catch (error) { console.warn("[plexus] sorter move failed", error); }
    render(id);
    focusCard(id);
  };

  const close = () => {
    if (state.done) return;
    state.done = true;
    for (const [node, type, fn, opts] of [...listeners.splice(0), ...cardListeners.splice(0)]) node.removeEventListener?.(type, fn, opts);
    observer?.disconnect?.();
    observer = null;
    queue.length = 0;
    for (const url of urls.values()) { try { view.URL.revokeObjectURL(url); } catch { /* already gone */ } }
    urls.clear();
    try { root.remove?.(); } catch (error) { console.warn("[plexus] sorter remove failed", error); }
    if (current === handle) current = null;
    try { onClose(); } catch (error) { console.warn("[plexus] sorter onClose failed", error); }
  };

  const keydown = (e) => {
    e.stopPropagation?.();
    if (e.isComposing || e.keyCode === 229) return;
    const t = tagOf(e.target);
    if (t === "input") return;
    const ids = idsInOrder();
    const at = ids.indexOf(state.focus);
    if (e.key === "Escape") { e.preventDefault?.(); close(); return; }
    if (t === "button" && (e.key === "Enter" || e.key === " ")) return;
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" ? -columns() : e.key === "ArrowDown" ? columns() : 0;
    if (step) {
      e.preventDefault?.();
      if (at < 0) return;
      if (e.altKey) {
        const to = Math.min(ids.length - 1, Math.max(0, at + step));
        if (to !== at) move(state.focus, to);
      } else {
        const next = ids[Math.min(ids.length - 1, Math.max(0, at + step))];
        if (next) focusCard(next);
      }
      return;
    }
    if (at < 0) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    const k = typeof e.key === "string" ? e.key.toLowerCase() : "";
    if (e.key === "Enter" && plain) { e.preventDefault?.(); onPresent?.(state.focus); }
    else if (plain && (k === "x" || e.key === " ")) { e.preventDefault?.(); onSkip?.(state.focus); render(state.focus); focusCard(state.focus); }
    else if (e.key === "F2") { e.preventDefault?.(); startRename(state.focus); }
    else if (e.key === "Home") { e.preventDefault?.(); focusCard(ids[0]); }
    else if (e.key === "End") { e.preventDefault?.(); focusCard(ids[ids.length - 1]); }
  };
  on(root, "keydown", keydown);
  for (const type of ISOLATED) on(root, type, (e) => e.stopPropagation?.());
  on(closeBtn, "click", (e) => { e.stopPropagation?.(); close(); });
  on(more, "click", (e) => { e.stopPropagation?.(); state.shown += PAGE; render(state.focus); focusCard(state.focus); });

  const handle = { el: root, close, isOpen: () => !state.done, refresh: () => { if (!state.done) render(state.focus); } };
  try {
    doc.body.append(root);
    render(focusId);
    if (state.focus) focusCard(state.focus);
  } catch (error) {
    console.warn("[plexus] sorter failed", error);
    close();
    return null;
  }
  current = handle;
  return handle;
}
