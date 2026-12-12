// Renders {{[[plexus-sketch-log]]}} as a grid of drawing tiles changed on that day. Queries lazily when scrolled on
// screen (IntersectionObserver), refreshes gently while visible, and loads drawing thumbnails two at a time through
// the existing cold/thumbnail path. Read only: never writes to the graph.

import { SKETCH_LOG_BUTTON_CLASS, isSketchLogMacro, sketchLogHeader } from "../model/sketch-log.js";

export { SKETCH_LOG_BUTTON_CLASS };
const CLAIMED = "data-plexus-sketch-log";
export const REFRESH_MS = 10000;
const LOAD_CONCURRENCY = 2;

const unref = (timer) => { try { timer?.unref?.(); } catch { /* browsers have no unref */ } return timer; };

export function createSketchLogRenderer({
  host,
  doc,
  data,
  thumbOf,
  onOpen,
  subscribeChange = null,
  refreshMs = REFRESH_MS,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  IntersectionObserverImpl = globalThis.IntersectionObserver,
} = {}) {
  const infos = new Set();
  let disposed = false;
  let tileObserver = null;
  const tileLoads = new Map();
  const queue = [];
  let active = 0;

  const el = (tag, className, text) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  const pump = () => {
    while (!disposed && active < LOAD_CONCURRENCY && queue.length) {
      const job = queue.shift();
      active += 1;
      Promise.resolve().then(job).catch((error) => console.warn("[plexus] sketch log tile failed", error)).finally(() => { active -= 1; pump(); });
    }
  };

  const revokeUrls = (info) => {
    for (const revoke of info.revokers.splice(0)) {
      try { revoke(); } catch { /* already gone */ }
    }
  };

  const loadTile = (info, tile, thumbBox, item) => {
    let loaded = false;
    return async () => {
      if (loaded || !tile.isConnected || disposed) return;
      loaded = true;
      const res = await thumbOf(item.uid, { alive: () => tile.isConnected && !disposed });
      if (res?.gone || !tile.isConnected || disposed) {
        try { res?.revoke?.(); } catch { /* already gone */ }
        return;
      }
      if (typeof res?.revoke === "function") info.revokers.push(res.revoke);
      thumbBox.textContent = "";
      if (!res?.url) {
        thumbBox.append(el("span", "plexus-gallery-quiet", res?.error ?? "Could not draw"));
        return;
      }
      const img = el("img", "plexus-crop");
      img.draggable = false;
      img.alt = item.title;
      img.src = res.url;
      thumbBox.append(img);
    };
  };

  const wantLoad = (tile, job) => {
    tileLoads.set(tile, job);
    if (tileObserver) tileObserver.observe(tile);
    else { queue.push(job); pump(); }
  };

  const getTileObserver = () => {
    if (tileObserver || typeof IntersectionObserverImpl !== "function") return;
    tileObserver = new IntersectionObserverImpl((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const job = tileLoads.get(entry.target);
        tileObserver.unobserve(entry.target);
        tileLoads.delete(entry.target);
        if (job) { queue.push(job); pump(); }
      }
    }, { rootMargin: "200px" });
  };

  const forgetTiles = (info) => {
    for (const tile of info.tiles.splice(0)) {
      try { tileObserver?.unobserve(tile); } catch { /* already gone */ }
      tileLoads.delete(tile);
    }
    revokeUrls(info);
  };

  const quiet = (info, text) => {
    forgetTiles(info);
    info.root.textContent = "";
    info.root.append(el("div", "plexus-gallery-quiet", text));
    info.key = `quiet:${text}`;
  };

  const openTile = (uid, e) => {
    try { onOpen(uid, e); } catch (error) { console.warn("[plexus] sketch log open failed", error); }
  };

  const paint = (info, dateLabel, items) => {
    forgetTiles(info);
    const root = info.root;
    root.textContent = "";
    root.append(el("div", "plexus-gallery-header", sketchLogHeader(dateLabel, items.length)));
    if (!items.length) return;
    const grid = el("div", "plexus-gallery-grid");
    const jobs = [];
    for (const item of items) {
      const tile = el("div", "plexus-gallery-tile");
      tile.setAttribute("role", "button");
      tile.setAttribute("tabindex", "0");
      tile.setAttribute("data-uid", item.uid);
      tile.setAttribute("aria-label", item.title);
      const thumb = el("div", "plexus-gallery-thumb");
      const label = el("span", "plexus-gallery-label", item.title);
      tile.append(thumb, label);
      if (item.page) tile.append(el("span", "plexus-gallery-page", item.page));
      if (item.summary) tile.append(el("span", "plexus-sketch-log-summary", item.summary));
      tile.addEventListener("click", (e) => { e.stopPropagation?.(); e.preventDefault?.(); openTile(item.uid, e); });
      tile.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.stopPropagation?.();
        e.preventDefault?.();
        openTile(item.uid, e);
      });
      tile.addEventListener("mousedown", (e) => { e.stopPropagation?.(); });
      grid.append(tile);
      info.tiles.push(tile);
      jobs.push([tile, loadTile(info, tile, thumb, item)]);
    }
    root.append(grid);
    getTileObserver();
    for (const [tile, job] of jobs) wantLoad(tile, job);
  };

  async function run(info) {
    if (disposed || info.running || !info.root.isConnected) return;
    info.running = true;
    try {
      info.lastRun = now();
      const res = await data.read(info.uid);
      if (disposed || !info.root.isConnected) return;
      const dateLabel = res?.dateLabel ?? "";
      const items = Array.isArray(res?.items) ? res.items : [];
      const key = `${dateLabel}|${items.map((it) => `${it.uid}:${it.editTime}:${it.title}:${it.page}:${it.summary}`).join(",")}`;
      if (key === info.key) return;
      info.key = key;
      paint(info, dateLabel, items);
    } catch (error) {
      console.warn("[plexus] sketch log query failed", error);
      if (info.root.isConnected && !info.key) quiet(info, "Could not read sketches");
    } finally {
      info.running = false;
    }
  }

  const request = (info) => {
    if (disposed || !info.visible || info.timer != null) return;
    const wait = Math.max(0, info.lastRun + refreshMs - now());
    if (wait === 0) { void run(info); return; }
    info.timer = unref(setTimer(() => { info.timer = null; if (info.visible) void run(info); }, wait));
  };

  const startPoll = (info) => {
    if (info.poll != null) return;
    const tick = () => {
      info.poll = null;
      if (disposed || !info.visible || !info.root.isConnected) return;
      if (!doc.hidden) request(info);
      info.poll = unref(setTimer(tick, refreshMs));
    };
    info.poll = unref(setTimer(tick, refreshMs));
  };

  const stopTimers = (info) => {
    if (info.timer != null) clearTimer(info.timer);
    if (info.poll != null) clearTimer(info.poll);
    info.timer = null;
    info.poll = null;
  };

  const setVisible = (info, visible) => {
    if (info.visible === visible) return;
    info.visible = visible;
    if (visible) {
      request(info);
      startPoll(info);
    } else stopTimers(info);
  };

  let rootObserver = null;
  const getRootObserver = () => {
    if (rootObserver || typeof IntersectionObserverImpl !== "function") return rootObserver;
    rootObserver = new IntersectionObserverImpl((entries) => {
      for (const entry of entries) {
        for (const info of infos) if (info.root === entry.target) setVisible(info, !!entry.isIntersecting);
      }
    });
    return rootObserver;
  };

  const unsubscribe = typeof subscribeChange === "function"
    ? subscribeChange((detail) => {
      if (detail?.kind !== "region" && detail?.kind !== "drawing") return;
      for (const info of infos) request(info);
    })
    : null;

  const release = (info) => {
    stopTimers(info);
    forgetTiles(info);
    try { rootObserver?.unobserve(info.root); } catch { /* already gone */ }
    info.root.remove?.();
    info.btn.classList?.remove("plexus-hidden");
    info.btn.removeAttribute?.(CLAIMED);
    infos.delete(info);
  };

  const prune = () => {
    for (const info of [...infos]) if (info.btn.isConnected === false) release(info);
  };

  function claim(btn) {
    try {
      if (disposed || btn.closest?.(".plexus-offscreen") || btn.isConnected === false || btn.getAttribute(CLAIMED)) return;
      const uid = host.blockUidFromNode(btn);
      if (!uid) return;
      if (!isSketchLogMacro(host.pullBlock(uid)?.string)) return;
      prune();
      btn.setAttribute(CLAIMED, "1");
      btn.classList.add("plexus-hidden");
      const root = el("div", "plexus-root plexus-region-gallery plexus-sketch-log");
      btn.parentNode.insertBefore(root, btn.nextSibling);
      const info = { btn, root, uid, visible: false, running: false, lastRun: -Infinity, key: "", timer: null, poll: null, tiles: [], revokers: [] };
      infos.add(info);
      const observer = getRootObserver();
      if (observer) observer.observe(root);
      else {
        info.visible = true;
        void run(info);
      }
    } catch (error) {
      console.warn("[plexus] sketch log claim failed", error);
    }
  }

  return {
    claim,
    refresh() { for (const info of infos) { info.key = ""; info.lastRun = -Infinity; request(info); } },
    dispose() {
      disposed = true;
      try { unsubscribe?.(); } catch { /* nothing to undo */ }
      for (const info of [...infos]) release(info);
      rootObserver?.disconnect?.();
      tileObserver?.disconnect?.();
      rootObserver = null;
      tileObserver = null;
      tileLoads.clear();
      queue.length = 0;
    },
  };
}
