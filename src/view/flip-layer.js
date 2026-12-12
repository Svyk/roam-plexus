// Turns shapes and cards over in place. The back is a live Roam outline drawn over the shape's rectangle; nothing is
// written to the scene or the drawing block, and a reopened drawing shows every front. Also draws the small dog-ear on
// shapes whose back has something on it. Placement follows the viewport the same way the embed overlay does; the
// dog-ears are placed from a cached list and only the visible ones are measured, never per frame beyond arithmetic.
import { subscribeViewport } from "../host/native.js";
import { sceneToViewport } from "../model/scene.js";
import { ROAM_MENU_SELECTOR, embedNearView } from "./embeds.js";
import { BADGE_TTL_MS, FLIP_CHILD_CAP, FLIP_REF_CAP, backBox, badgeCandidates, hasBackContent } from "../model/flip-card.js";

const TURN_MS = 200;
const SAVE_WAIT_MS = 300;
const CLICK_WAIT_MS = 30;
const DRAIN_BATCH = 20;
const BASE_CLASS = "plexus-portal plexus-flip";
const POPUP_HOST_SELECTOR = ".bp3-portal";
const MENU_KEYS = new Set(["Escape", "Enter", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"]);
const KEY_EVENTS = ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"];
const POINTER_EVENTS = ["pointerdown", "mousedown", "dblclick", "wheel"];
const REFS_PATTERN = "[{:block/_refs [:block/uid]}]";

const within = (node, root) => !!node && !!root && (node === root || root.contains?.(node) === true);

export function createFlipLayer({
  doc,
  api = globalThis.roamAlphaAPI,
  host,
  app,
  containerEl,
  zIndex = 1000,
  subscribe = subscribeViewport,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  menuSelector = ROAM_MENU_SELECTOR,
  reduceMotion = null,
  toast = () => {},
  onOpenFull = null,
}) {
  const view = doc.defaultView;
  const entries = new Map();
  const content = new Map();
  const pending = new Map();
  const badges = new Map();
  let candidates = [];
  let candKey;
  let candArr = null;
  let raf = null;
  let drainTimer = null;
  let clickTimer = null;
  let disposed = false;
  let listening = false;
  let unsubscribe = null;

  const requestFrame = (cb) => (typeof view?.requestAnimationFrame === "function" ? view.requestAnimationFrame(cb) : setTimeout(cb, 16));
  const cancelFrame = (id) => (typeof view?.cancelAnimationFrame === "function" ? view.cancelAnimationFrame(id) : clearTimeout(id));
  const still = () => (typeof reduceMotion === "function" ? reduceMotion() : view?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true);
  const elements = () => app.getSceneElementsIncludingDeleted?.() ?? app.getSceneElements?.() ?? [];

  const badgeLayer = doc.createElement("div");
  badgeLayer.className = "plexus-portal plexus-flip-badges";
  badgeLayer.style.zIndex = String(zIndex + 1);
  badgeLayer.setAttribute?.("aria-hidden", "true");
  doc.body.append(badgeLayer);

  const rootOf = (node) => {
    for (const entry of entries.values()) if (within(node, entry.root)) return entry;
    return null;
  };
  const menuOpen = () => !!doc.querySelector?.(menuSelector);
  const swallow = (e) => { e.preventDefault?.(); e.stopPropagation?.(); };

  // ---- the back face ----

  const renderBlockInto = (entry, uid) => {
    const el = doc.createElement("div");
    el.className = "plexus-flip-row";
    entry.body.append(el);
    entry.mounts.push(el);
    api.ui.components.renderBlock({ uid, el });
    return el;
  };

  const childUids = (uid) => {
    let block = null;
    try { block = host.pullBlock(uid); } catch (error) { console.warn("[plexus] flip pull failed", error); }
    return (block?.children ?? []).map((c) => c?.uid).filter((u) => typeof u === "string" && u).slice(0, FLIP_CHILD_CAP);
  };

  const showNewRow = (entry, parentUid) => {
    const row = doc.createElement("div");
    row.className = "plexus-flip-new";
    row.textContent = "Click to write";
    row.setAttribute?.("tabindex", "0");
    entry.body.append(row);
    let started = false;
    const start = async () => {
      if (started || entry.dead) return;
      started = true;
      let uid = null;
      try { uid = await host.createBlock({ parentUid, order: "last", string: "" }); } catch (error) { console.warn("[plexus] flip first block failed", error); }
      if (!uid || entry.dead) { started = false; if (!uid) toast("Could not add a block"); return; }
      row.remove?.();
      try { renderBlockInto(entry, uid); } catch (error) { console.warn("[plexus] flip render failed", error); toast("Could not open the block editor"); }
    };
    row.addEventListener?.("pointerdown", start);
    row.addEventListener?.("click", start);
    row.addEventListener?.("focus", start);
  };

  const refUids = (title) => {
    let pageUid = null;
    try { pageUid = host.pageUidByTitle?.(title) ?? null; } catch { pageUid = null; }
    if (!pageUid) return [];
    let raw = null;
    try { raw = api.data.pull(REFS_PATTERN, [":block/uid", pageUid]); } catch (error) { console.warn("[plexus] flip refs failed", error); }
    const list = raw?.[":block/_refs"];
    const rows = Array.isArray(list) ? list : list ? [list] : [];
    return rows.map((r) => r?.[":block/uid"]).filter((u) => typeof u === "string" && u).slice(0, FLIP_REF_CAP);
  };

  const mountBack = (entry) => {
    const { back } = entry;
    if (back.kind === "note") {
      renderBlockInto(entry, back.uid);
    } else if (back.kind === "children") {
      const uids = childUids(back.uid);
      if (uids.length) for (const uid of uids) renderBlockInto(entry, uid);
      else showNewRow(entry, back.uid);
    } else {
      const uids = refUids(back.title);
      if (!uids.length) {
        const empty = doc.createElement("div");
        empty.className = "plexus-flip-empty";
        empty.textContent = "No linked references";
        entry.body.append(empty);
      }
      for (const uid of uids) {
        const el = doc.createElement("div");
        el.className = "plexus-flip-row";
        entry.body.append(el);
        entry.mounts.push(el);
        api.ui.components.renderString({ el, string: `((${uid}))` });
      }
    }
  };

  const installStoppers = (entry) => {
    const root = entry.root;
    const on = (type, fn) => { root.addEventListener?.(type, fn); };
    const stop = (e) => e.stopPropagation?.();
    const stopKey = (e) => {
      if (MENU_KEYS.has(e.key) && doc.querySelector?.(menuSelector)) return;
      e.stopPropagation?.();
    };
    for (const type of KEY_EVENTS) on(type, type === "keydown" || type === "keyup" ? stopKey : stop);
    for (const type of POINTER_EVENTS) on(type, stop);
  };

  // ---- listeners that exist only while something is flipped ----

  const onKey = (e) => {
    if (!entries.size || e.key !== "Escape" || e.isComposing) return;
    const t = e.target;
    const entry = rootOf(t);
    if (entry) {
      if (menuOpen()) return;
      swallow(e);
      void flipBack(entry.id);
      return;
    }
    if (t?.closest?.(`${menuSelector}, ${POPUP_HOST_SELECTOR}`)) return;
    if (!t || t === doc.body || within(t, containerEl)) {
      swallow(e);
      void flipAllBack();
    }
  };

  // An empty-canvas click clears Excalidraw's selection; read that a moment later instead of hit-testing here.
  const onDown = (e) => {
    if (!entries.size) return;
    const t = e.target;
    if (rootOf(t) || t?.closest?.(`${menuSelector}, ${POPUP_HOST_SELECTOR}`) || !within(t, containerEl)) return;
    if (clickTimer != null) clearTimer(clickTimer);
    clickTimer = setTimer(() => {
      clickTimer = null;
      if (entries.size && !Object.values(app.state?.selectedElementIds ?? {}).some(Boolean)) void flipAllBack();
    }, CLICK_WAIT_MS);
  };

  const listen = () => {
    if (listening) return;
    listening = true;
    view?.addEventListener?.("keydown", onKey, true);
    doc.addEventListener?.("pointerdown", onDown, true);
  };
  const unlisten = () => {
    if (!listening) return;
    listening = false;
    view?.removeEventListener?.("keydown", onKey, true);
    doc.removeEventListener?.("pointerdown", onDown, true);
    if (clickTimer != null) { clearTimer(clickTimer); clickTimer = null; }
  };

  // ---- placement ----

  const place = (entry, el) => {
    const zoom = app.state?.zoom?.value || 1;
    const rect = containerEl.getBoundingClientRect?.();
    const cw = rect ? (rect.width ?? (rect.right - rect.left)) : Infinity;
    const box = backBox(el, zoom, cw);
    const p = sceneToViewport({ x: el.x, y: el.y, appState: app.state });
    const s = entry.root.style;
    s.left = `${p.x}px`;
    s.top = `${p.y}px`;
    s.width = `${box.width}px`;
    s.minHeight = `${box.minHeight}px`;
    s.maxHeight = `${box.maxHeight}px`;
    s.display = rect && !embedNearView(el, app.state, rect, 0) ? "none" : "";
    const theme = app.state?.theme === "dark" ? "dark" : "light";
    if (entry.theme !== theme) { entry.theme = theme; entry.root.setAttribute?.("data-theme", theme); }
  };

  const placeEntries = () => {
    if (!entries.size) return;
    const byId = new Map(elements().filter((el) => el && !el.isDeleted).map((el) => [el.id, el]));
    for (const entry of [...entries.values()]) {
      if (entry.leaving) continue;
      const el = byId.get(entry.id);
      if (!el) { void flipBack(entry.id); continue; }
      place(entry, el);
    }
  };

  // ---- dog-ears ----

  const rebuildCandidates = () => {
    const nonce = app.scene?.getSceneNonce?.();
    if (nonce !== undefined && nonce === candKey) return;
    const els = elements();
    if (nonce === undefined && els === candArr) return;
    candKey = nonce;
    candArr = els;
    candidates = badgeCandidates(els).map((c) => ({ ...c, el: els.find((e) => e.id === c.id) }));
  };

  const drain = () => {
    drainTimer = null;
    if (disposed) return;
    let n = 0;
    for (const [uid, kind] of [...pending]) {
      if (n >= DRAIN_BATCH) break;
      n += 1;
      pending.delete(uid);
      let block = null;
      try { block = host.pullBlock(uid); } catch (error) { console.warn("[plexus] flip badge pull failed", error); }
      content.set(uid, { has: hasBackContent(block, kind), at: now() });
    }
    if (pending.size) drainTimer = setTimer(drain, 0);
    schedule();
  };

  const queue = (uid, kind) => {
    if (pending.has(uid)) return;
    pending.set(uid, kind);
    if (drainTimer == null) drainTimer = setTimer(drain, 0);
  };

  const hideBadge = (id) => {
    const node = badges.get(id);
    if (!node) return;
    node.remove?.();
    badges.delete(id);
  };

  const placeBadges = () => {
    rebuildCandidates();
    const state = app.state;
    const rect = containerEl.getBoundingClientRect?.();
    const zoom = state?.zoom?.value || 1;
    const size = Math.max(10, Math.min(18, 14 * zoom));
    const shown = new Set();
    for (const c of candidates) {
      if (!c.el || entries.has(c.id)) continue;
      if (rect && !embedNearView(c.el, state, rect, 0)) continue;
      const known = content.get(c.uid);
      if (!known || now() - known.at > BADGE_TTL_MS) queue(c.uid, c.kind);
      if (!known?.has) continue;
      shown.add(c.id);
      let node = badges.get(c.id);
      if (!node) {
        node = doc.createElement("div");
        node.className = "plexus-flip-badge";
        badgeLayer.append(node);
        badges.set(c.id, node);
      }
      const p = sceneToViewport({ x: c.el.x + c.el.width, y: c.el.y, appState: state });
      node.style.left = `${p.x - size}px`;
      node.style.top = `${p.y}px`;
      node.style.width = `${size}px`;
      node.style.height = `${size}px`;
    }
    for (const id of [...badges.keys()]) if (!shown.has(id)) hideBadge(id);
  };

  function schedule() {
    if (disposed || raf != null) return;
    raf = requestFrame(() => {
      raf = null;
      if (disposed) return;
      try { placeEntries(); placeBadges(); } catch (error) { console.warn("[plexus] flip reposition failed", error); }
    });
  }

  // ---- flip and flip back ----

  const teardown = (entry) => {
    entry.dead = true;
    for (const el of entry.mounts) {
      try { api?.ui?.components?.unmountNode?.({ el }); } catch (error) { console.warn("[plexus] unmount failed", error); }
    }
    entry.mounts.length = 0;
    entry.root.remove?.();
  };

  const ownsSelection = async (entry) => {
    try {
      const get = api?.ui?.multiselect?.getSelected;
      if (typeof get !== "function" || !entry.back.uid) return false;
      const list = await get.call(api.ui.multiselect);
      const prefix = `render-block-path-${entry.back.uid}`;
      return Array.isArray(list) && list.some((x) => String(x?.["window-id"] ?? "").startsWith(prefix));
    } catch { return false; }
  };

  const dispatchEscape = () => {
    try {
      const Ctor = view?.KeyboardEvent ?? globalThis.KeyboardEvent;
      doc.dispatchEvent?.(new Ctor("keydown", { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true }));
    } catch (error) { console.warn("[plexus] selection clear failed", error); }
  };

  function flip(unit) {
    if (disposed || !unit?.id || entries.has(unit.id)) return false;
    const back = unit.back;
    if (!back || !(back.kind === "note" || back.kind === "children" || back.kind === "refs")) return false;
    const el = elements().find((e) => e && !e.isDeleted && e.id === unit.id);
    if (!el) return false;
    const root = doc.createElement("div");
    root.className = still() ? BASE_CLASS : `${BASE_CLASS} plexus-flip--in`;
    root.style.zIndex = String(zIndex + 2);
    const head = doc.createElement("div");
    head.className = "plexus-flip-head";
    const body = doc.createElement("div");
    body.className = "plexus-flip-body";
    root.append(head, body);
    const entry = { id: unit.id, back, root, body, mounts: [], theme: null, dead: false, leaving: null };
    if (back.kind !== "refs" && back.uid) {
      const open = doc.createElement("button");
      open.className = "plexus-flip-open";
      open.textContent = "Open as full note";
      open.setAttribute?.("type", "button");
      open.addEventListener?.("pointerdown", (e) => e.stopPropagation?.());
      open.addEventListener?.("click", (e) => {
        e.stopPropagation?.();
        try { onOpenFull?.({ uid: back.uid }); } catch (error) { console.warn("[plexus] open note failed", error); }
      });
      head.append(open);
    }
    try {
      mountBack(entry);
    } catch (error) {
      console.warn("[plexus] flip render failed", error);
      teardown(entry);
      toast("Could not open the back");
      return false;
    }
    installStoppers(entry);
    doc.body.append(root);
    entries.set(entry.id, entry);
    place(entry, el);
    listen();
    schedule();
    return true;
  }

  function flipBack(id) {
    const entry = entries.get(id);
    if (!entry) return Promise.resolve();
    if (entry.leaving) return entry.leaving;
    entry.leaving = (async () => {
      const active = doc.activeElement;
      if (within(active, entry.root)) { try { active.blur?.(); } catch (error) { console.warn("[plexus] blur failed", error); } }
      if (!still()) entry.root.className = `${BASE_CLASS} plexus-flip--out`;
      await sleep(Math.max(SAVE_WAIT_MS, TURN_MS));
      if (!entry.dead) teardown(entry);
      if (entries.get(id) === entry) entries.delete(id);
      if (!entries.size) unlisten();
      if (entry.back.uid) { content.delete(entry.back.uid); pending.delete(entry.back.uid); }
      if (disposed) return;
      try { containerEl.focus?.({ preventScroll: true }); } catch (error) { console.warn("[plexus] container focus failed", error); }
      if (await ownsSelection(entry)) dispatchEscape();
      schedule();
    })();
    return entry.leaving;
  }

  const flipAllBack = () => Promise.all([...entries.keys()].map((id) => flipBack(id)));

  unsubscribe = subscribe(app, schedule);
  schedule();

  return {
    flip,
    flipBack,
    flipAllBack,
    isFlipped: (id) => entries.has(id) && !entries.get(id).leaving,
    flippedIds: () => [...entries.keys()],
    badgeCount: () => badges.size,
    refresh: schedule,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (raf != null) cancelFrame(raf);
      raf = null;
      if (drainTimer != null) clearTimer(drainTimer);
      drainTimer = null;
      unlisten();
      try { unsubscribe?.(); } catch (error) { console.warn("[plexus] unsubscribe failed", error); }
      for (const entry of [...entries.values()]) if (!entry.dead) teardown(entry);
      entries.clear();
      for (const node of badges.values()) node.remove?.();
      badges.clear();
      badgeLayer.remove?.();
    },
  };
}
