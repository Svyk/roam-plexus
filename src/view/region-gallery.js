// Renders {{[[plexus-gallery]]: filter}} as a grid of region crops. The block queries on first sight, then again when a
// region changes (never faster than every refreshMs) and on a slow tick, and only while it is on screen. Crops load
// lazily, two at a time, through the region ref renderer's cache and cold render. Nothing here writes to the graph.

import { GALLERY_BUTTON_CLASS, galleryHeader, matchRegions, parseGalleryFilter, parseGalleryMacro } from "../model/region-gallery.js";
import { commentBadgeText } from "../model/region-comments.js";
import { parseRegion } from "../model/region.js";

export { GALLERY_BUTTON_CLASS };
const CLAIMED = "data-plexus-gallery";
export const REFRESH_MS = 10000;
const LOAD_CONCURRENCY = 2;

const unref = (timer) => { try { timer?.unref?.(); } catch { /* browsers have no unref */ } return timer; };

export function createRegionGalleryRenderer({
  host,
  doc,
  data,
  cropOf,
  onOpen,
  onOpenComments = (uid, info) => host?.openBlockComments?.(uid, info),
  onPresent = null,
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
      Promise.resolve().then(job).catch((error) => console.warn("[plexus] gallery tile failed", error)).finally(() => { active -= 1; pump(); });
    }
  };

  const drawingTitle = (drawingUid) => {
    try { return host.blockInfo?.(drawingUid)?.pageTitle ?? ""; } catch { return ""; }
  };

  const loadTile = (tile, parts, uid, drawingUid) => {
    let loaded = false;
    return async () => {
      if (loaded || !tile.isConnected) return;
      loaded = true;
      const res = await cropOf(uid, { alive: () => tile.isConnected && !disposed });
      if (res?.gone || !tile.isConnected) return;
      const label = res?.label ?? "Region";
      parts.label.textContent = label;
      parts.page.textContent = drawingTitle(drawingUid);
      tile.setAttribute("aria-label", label);
      parts.thumb.textContent = "";
      if (!res?.url) {
        parts.thumb.append(el("span", "plexus-gallery-quiet", res?.error ?? "Could not draw"));
        return;
      }
      const img = el("img", `plexus-crop${res.invertible ? " plexus-crop--invertible" : ""}${res.invert ? " plexus-crop--invert" : ""}`);
      img.draggable = false;
      img.alt = label;
      img.src = res.url;
      parts.thumb.append(img);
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
    info.tileMap?.clear?.();
  };

  const quiet = (info, text) => {
    forgetTiles(info);
    info.root.textContent = "";
    info.root.append(el("div", "plexus-gallery-quiet", text));
    info.key = `quiet:${text}`;
    info.uidsKey = "";
  };

  const openTile = (uid, e) => {
    try { onOpen(uid, e); } catch (error) { console.warn("[plexus] gallery open failed", error); }
  };

  const openTileComments = (uid, commentInfo) => {
    try { onOpenComments?.(uid, commentInfo); } catch (error) { console.warn("[plexus] gallery comments open failed", error); }
  };

  const syncTileBadge = (entry, uid, commentInfo) => {
    const count = commentInfo?.count ?? 0;
    entry.commentInfo = commentInfo ?? null;
    if (count <= 0) {
      if (entry.badge) { entry.badge.remove?.(); entry.badge = null; }
      return;
    }
    if (!entry.badge) {
      const badge = el("button", "plexus-gallery-comments", "");
      badge.type = "button";
      const open = (e) => {
        e?.stopPropagation?.();
        e?.preventDefault?.();
        openTileComments(uid, entry.commentInfo);
      };
      badge.addEventListener("click", open);
      badge.addEventListener("mousedown", (e) => { e?.stopPropagation?.(); e?.preventDefault?.(); });
      badge.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        open(e);
      });
      entry.badge = badge;
      entry.tile.append(badge);
    }
    const text = commentBadgeText(count);
    entry.badge.textContent = text;
    entry.badge.title = "Open comments in sidebar";
    entry.badge.setAttribute("aria-label", `${text} — open in sidebar`);
  };

  const paint = (info, uids, total, comments) => {
    forgetTiles(info);
    const root = info.root;
    root.textContent = "";
    if (typeof onPresent === "function" && uids.length) {
      const header = el("div", "plexus-gallery-header plexus-gallery-header--bar");
      header.append(el("span", "plexus-gallery-header-text", galleryHeader(total, uids.length)));
      const presentBtn = el("button", "plexus-gallery-present", "Present");
      presentBtn.type = "button";
      presentBtn.title = "Present these regions as slides";
      presentBtn.addEventListener("mousedown", (e) => { e.stopPropagation?.(); });
      presentBtn.addEventListener("click", (e) => {
        e.stopPropagation?.();
        e.preventDefault?.();
        try { onPresent([...uids], { filterText: info.filterText }); } catch (error) { console.warn("[plexus] gallery present failed", error); }
      });
      header.append(presentBtn);
      root.append(header);
    } else {
      root.append(el("div", "plexus-gallery-header", galleryHeader(total, uids.length)));
    }
    if (!uids.length) return;
    const grid = el("div", "plexus-gallery-grid");
    const jobs = [];
    for (const uid of uids) {
      const block = host.pullBlock(uid);
      const drawingUid = (block ? parseRegion(block.string) : null)?.drawingUid ?? "";
      const tile = el("div", "plexus-gallery-tile");
      tile.setAttribute("role", "button");
      tile.setAttribute("tabindex", "0");
      tile.setAttribute("data-uid", uid);
      const parts = { thumb: el("div", "plexus-gallery-thumb"), label: el("span", "plexus-gallery-label", ""), page: el("span", "plexus-gallery-page", "") };
      tile.append(parts.thumb, parts.label, parts.page);
      const entry = { tile, badge: null, commentInfo: null };
      info.tileMap.set(uid, entry);
      syncTileBadge(entry, uid, comments?.get?.(uid) ?? null);
      tile.addEventListener("click", (e) => { e.stopPropagation?.(); e.preventDefault?.(); openTile(uid, e); });
      tile.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.stopPropagation?.();
        e.preventDefault?.();
        openTile(uid, e);
      });
      tile.addEventListener("mousedown", (e) => { e.stopPropagation?.(); });
      grid.append(tile);
      info.tiles.push(tile);
      jobs.push([tile, loadTile(tile, parts, uid, drawingUid)]);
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
      const filter = parseGalleryFilter(info.filterText);
      if (filter.error) {
        if (info.key !== `quiet:${filter.error}`) quiet(info, filter.error);
        return;
      }
      const scan = data.scan();
      const herePage = filter.kind === "here" ? await scan.herePage() : null;
      if (disposed || !info.root.isConnected) return;
      const { uids, total } = matchRegions(scan.rows(), filter, { refsOf: scan.refsOf, attrsOf: scan.attrsOf, pageOf: scan.pageOf, timeOf: scan.timeOf, herePage });
      let comments = new Map();
      if (uids.length) {
        try {
          comments = (typeof scan.commentCounts === "function" ? scan.commentCounts(uids) : host?.commentCountsOf?.(uids)) || new Map();
        } catch (error) {
          console.warn("[plexus] gallery comments failed", error);
          comments = new Map();
        }
      }
      const uidsKey = `${total}|${uids.join(",")}`;
      const commentSig = uids.map((u) => comments?.get?.(u)?.count ?? 0).join(",");
      const key = `${uidsKey}|${commentSig}`;
      if (key === info.key) return;
      info.key = key;
      if (uidsKey === info.uidsKey && info.tileMap.size === uids.length) {
        for (const uid of uids) {
          const entry = info.tileMap.get(uid);
          if (entry) syncTileBadge(entry, uid, comments?.get?.(uid) ?? null);
        }
        return;
      }
      info.uidsKey = uidsKey;
      paint(info, uids, total, comments);
    } catch (error) {
      console.warn("[plexus] gallery query failed", error);
      if (info.root.isConnected && !info.key) quiet(info, "Could not read regions");
    } finally {
      info.running = false;
    }
  }

  // At most one run per refreshMs; a request inside the window waits for its end.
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
      const filterText = parseGalleryMacro(host.pullBlock(uid)?.string);
      if (filterText == null) return;
      prune();
      btn.setAttribute(CLAIMED, "1");
      btn.classList.add("plexus-hidden");
      const root = el("div", "plexus-root plexus-region-gallery");
      btn.parentNode.insertBefore(root, btn.nextSibling);
      const info = { btn, root, uid, filterText, visible: false, running: false, lastRun: -Infinity, key: "", uidsKey: "", timer: null, poll: null, tiles: [], tileMap: new Map() };
      infos.add(info);
      const observer = getRootObserver();
      if (observer) observer.observe(root);
      else {
        info.visible = true;
        void run(info);
      }
    } catch (error) {
      console.warn("[plexus] gallery claim failed", error);
    }
  }

  return {
    claim,
    refresh() { for (const info of infos) { info.key = ""; info.uidsKey = ""; info.lastRun = -Infinity; request(info); } },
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
