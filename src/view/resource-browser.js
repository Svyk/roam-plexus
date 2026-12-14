import { acquireFastTip } from "./fast-tip.js";
import { openResourceInfo } from "./resource-info.js";
import { KINDS, LIST_CAP, MORE_STEP, collectionKeys, filterItems, kindInfo, sortItems, toggleFavourite, windowSlice } from "../model/resource-tools.js";
import { uiIconSvg } from "../model/ui-icons.js";
import { computeGridWindow } from "../model/virtual-grid.js";

// One browsable list for the side panel: search, a Favourites chip, a collection filter, tiles with lazy
// thumbnails, multi-select and a batch bar. The spec says where items come from and what a click does;
// everything that touches the drawing or the graph lives in the pack.
const SVG_NS = "http://www.w3.org/2000/svg";
const ARROWS = new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"]);

const warn = (what, error) => console.warn(`[plexus] resource browser ${what} failed`, error);

// Grid or list, shared by every tab and kept for the session.
let sessionView = "grid";
const viewSubs = new Set();
export const sessionViewMode = () => sessionView;
export function setSessionViewMode(mode) {
  sessionView = mode === "list" ? "list" : "grid";
  for (const fn of [...viewSubs]) { try { fn(sessionView); } catch (error) { warn("view", error); } }
}

// createResourceTab(spec, deps) -> a side-panel tab.
// spec: { id, title, empty(state) | string, load(state) -> items | Promise, search?(items, query), search placeholder,
//   thumb(item) -> { url } | { shapes } | { markup } | null (or a promise of one), onActivate(items, { multi }),
//   onInsert?(items), insertLabel, batch?: [{ label, run(items) }], controls?(slot, { reload, state }), sorts?: [{ id, label }],
//   onDrop?(items, point) (makes tiles draggable), menu?(item) -> [{ id, label, run(item) }] (extra entries of the tile menu),
//   onSelect?(items) }
// A merged tab (the All tab) gives loadParts(state) -> [{ kind, load }] instead of load, compose(parts, { query, kinds, filter })
// -> { items }, kinds: true (type chips), badges: true and onMore(row) for the "Show more" rows.
// deps: { doc, store, queue, thumbCache, toast, askCollection(keys), removeFromCollection(keys, name), deleteCollection(name),
//   openMenu(entries) -> Promise<id | null>, beginDrag(run), endDrag(),
//   resourceInfo?(item) -> { title, rows, open, reference } (adds "Resource information" and the i key), openPage?(link, { sidebar }),
//   openResource?(item, { sidebar }), copyText?(text) }
// A menu entry's run(item, items) gets the whole multi-selection as its second argument.
export function createResourceTab(spec, deps) {
  const { doc, store, queue, thumbCache } = deps;
  const state = {
    query: "", favouritesOnly: false, collection: "", sort: spec.sorts?.[0]?.id ?? "recent",
    shown: LIST_CAP, error: "", kinds: new Set(KINDS.map((k) => k.id)), pending: 0,
    multiSelect: false, hasFrames: false, groups: new Set(),
  };
  let items = [];
  let parts = {};
  let selected = new Set();
  let nodes = new Map();
  let ui = null;
  let observer = null;
  let alive = false;
  let visible = [];
  let matched = [];
  let favSet = new Set();
  let collectedSet = new Set();
  let lastWindow = null;
  let scrollFrame = null;
  let searchTimer = null;
  let resizeObs = null;
  let lastReload = 0;
  let loadToken = 0;
  let unsubscribe = null;
  let drill = null;
  let drillToken = 0;
  let drawer = null;
  let drawerToken = 0;
  const removers = [];
  const DEBOUNCE_THRESHOLD = 2000;
  const SEARCH_DEBOUNCE_MS = 60;

  const mk = (tag, className, text) => {
    const n = doc.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const on = (node, type, fn, opts) => { node.addEventListener(type, fn, opts); removers.push(() => node.removeEventListener?.(type, fn, opts)); };
  const setPressed = (node, value) => {
    node.setAttribute?.("aria-pressed", value ? "true" : "false");
    try { value ? node.classList?.add("is-on") : node.classList?.remove("is-on"); } catch { /* detached */ }
  };
  const emptyText = () => (typeof spec.empty === "function" ? spec.empty(state) : spec.empty ?? "Nothing here yet.");
  const insertLabel = (item) => (typeof spec.insertLabel === "function" ? spec.insertLabel(item) : spec.insertLabel) ?? "Insert";
  const canDrill = (item) => !!spec.drill && !item.more && (spec.drill.can?.(item) ?? true);
  const canDrawer = (item) => !!spec.splitDrawer && !item.more && (spec.splitDrawer.can?.(item) ?? true);
  const canDrag = (item) => (!!spec.onDrop || typeof spec.dragText === "function") && (spec.canDrop?.(item) ?? true);

  // ---- thumbnails
  const drawShapes = (box, thumb) => {
    const s = thumb.shapes;
    const svg = doc.createElementNS ? doc.createElementNS(SVG_NS, "svg") : mk("svg");
    svg.setAttribute("viewBox", `0 0 ${s.width} ${s.height}`);
    svg.setAttribute("class", "plexus-rb-svg");
    svg.setAttribute("aria-hidden", "true");
    for (const shape of s.shapes) {
      const el = doc.createElementNS ? doc.createElementNS(SVG_NS, shape.tag) : mk(shape.tag);
      for (const [k, v] of Object.entries(shape.attrs)) el.setAttribute(k, String(v));
      svg.append(el);
    }
    box.append(svg);
  };

  const showThumb = (rec, thumb) => {
    if (!alive || !rec.box) return;
    rec.box.setAttribute?.("data-state", thumb ? "ready" : "none");
    if (!thumb) return;
    if (thumb.url) {
      const img = mk("img", "plexus-rb-img");
      img.alt = "";
      img.decoding = "async";
      img.src = thumb.url;
      rec.box.append(img);
    } else if (thumb.shapes) {
      if (thumb.shapes.empty) { rec.box.setAttribute?.("data-state", "none"); return; }
      drawShapes(rec.box, thumb);
    } else if (typeof thumb.svg === "string") {
      if (!thumb.svg) { rec.box.setAttribute?.("data-state", "none"); return; }
      const wrap = mk("span", "plexus-rb-svg");
      wrap.setAttribute?.("aria-hidden", "true");
      wrap.innerHTML = thumb.svg;
      rec.box.append(wrap);
    } else if (typeof thumb.markup === "string") {
      const span = mk("span", "plexus-rb-markup");
      span.innerHTML = thumb.markup;
      rec.box.append(span);
    }
  };

  const loadThumb = (rec) => {
    if (rec.loading || rec.done) return;
    const cacheKey = `${rec.item.key}|${rec.item.rev ?? ""}`;
    const hit = thumbCache.get(cacheKey);
    if (hit !== undefined) { rec.done = true; showThumb(rec, hit); return; }
    if (typeof spec.peekThumb === "function") {
      try {
        const fast = spec.peekThumb(rec.item);
        if (fast) {
          rec.done = true;
          thumbCache.set(cacheKey, fast);
          showThumb(rec, fast);
          return;
        }
      } catch { /* fall through to async load */ }
    }
    rec.loading = true;
    rec.box.setAttribute?.("data-state", "loading");
    queue.add(async () => {
      if (!alive || !nodes.has(rec.item.key)) return null;
      try { return await spec.thumb(rec.item); } catch (error) { warn("thumbnail", error); return null; }
    }).then((thumb) => {
      rec.loading = false;
      if (!alive || nodes.get(rec.item.key) !== rec) return;
      rec.done = true;
      if (thumb) thumbCache.set(cacheKey, thumb);
      showThumb(rec, thumb);
    });
  };

  const watch = (rec) => {
    if (observer) observer.observe(rec.node);
    else loadThumb(rec);
  };

  // ---- tiles
  const sig = (item) => `${item.name}|${item.meta ?? ""}|${item.note ?? ""}|${item.rev ?? ""}|${spec.variant?.() ?? ""}`;

  const toggleSelect = (key) => {
    if (selected.has(key)) selected.delete(key); else selected.add(key);
    syncSelection();
  };

  const byKeys = (keys) => {
    const set = new Set(keys);
    return (drill ? drill.items : items).filter((it) => set.has(it.key));
  };

  const activate = (item, event) => {
    const shiftOpens = !!event?.shiftKey && !event?.metaKey && !event?.ctrlKey && !!spec.shiftActivates?.(item, state);
    const multi = !shiftOpens && !!(state.multiSelect || event?.shiftKey || event?.metaKey || event?.ctrlKey);
    if (multi) {
      toggleSelect(item.key);
      const chosen = byKeys([...selected]);
      if (spec.onSelect && chosen.length) {
        try { spec.onSelect(chosen); } catch (error) { warn("select", error); }
      }
      return;
    }
    selected = new Set([item.key]);
    syncSelection();
    try {
      const out = spec.onActivate([item], { multi: false, sidebar: shiftOpens });
      if (out && typeof out.catch === "function") out.catch((error) => warn("action", error));
    } catch (error) { warn("action", error); }
  };

  const insertItems = (list) => {
    const usable = list.filter((i) => spec.canInsert?.(i) ?? true);
    if (!spec.onInsert || !usable.length) return;
    try {
      const out = spec.onInsert(usable);
      if (out && typeof out.catch === "function") out.catch((error) => warn("insert", error));
    } catch (error) { warn("insert", error); }
  };

  // The popover of the "Resource information" entry (and the i key). One graph read per open, done in deps.resourceInfo.
  let infoHandle = null;
  function showInfo(rec) {
    if (!deps.resourceInfo || !alive) return;
    const main = rec.node.querySelector?.(".plexus-rb-main") ?? rec.node;
    const present = (info) => {
      if (!info || !alive) return;
      const handle = openResourceInfo({
        doc, anchor: rec.node, info,
        onOpenPage: (link, opts) => deps.openPage?.(link, opts),
        onOpen: (opts) => deps.openResource?.(rec.item, opts),
        onCopy: (text) => deps.copyText?.(text),
        onClose: () => { if (infoHandle === handle) infoHandle = null; if (alive) main.focus?.(); },
      });
      infoHandle = handle;
    };
    let info = null;
    try { info = deps.resourceInfo(rec.item); } catch (error) { warn("info", error); return; }
    if (info && typeof info.then === "function") info.then(present, (error) => warn("info", error));
    else present(info);
  }

  const snippetKeyOf = (match) => {
    if (!match) return "";
    const segs = Array.isArray(match.segments) ? match.segments.map((s) => `${s.hit ? 1 : 0}:${s.text}`).join("|") : "";
    return `${match.whereLabel ?? ""}|${match.text ?? ""}|${segs}`;
  };

  const syncSnippet = (rec, item) => {
    if (!rec?.snippetEl) return;
    const match = item?.match ?? null;
    const key = snippetKeyOf(match);
    if (rec.snippetKey === key) return;
    rec.snippetKey = key;
    if (!match) {
      rec.snippetEl.replaceChildren();
      rec.snippetEl.hidden = true;
      rec.snippetEl.title = "";
      return;
    }
    rec.snippetEl.hidden = false;
    const prefix = match.whereLabel ? `${match.whereLabel}: ` : "";
    rec.snippetEl.title = `${prefix}${match.text ?? ""}`;
    const nodesOut = [];
    if (prefix) nodesOut.push(mk("span", "plexus-rb-match-where", prefix));
    const segs = Array.isArray(match.segments) && match.segments.length
      ? match.segments
      : (match.text ? [{ text: match.text, hit: false }] : []);
    for (const seg of segs) {
      nodesOut.push(seg.hit ? mk("mark", "plexus-rb-mark", seg.text) : mk("span", "", seg.text));
    }
    rec.snippetEl.replaceChildren(...nodesOut);
  };

  const buildTile = (item) => {
    const node = mk("div", "plexus-rb-tile");
    node.setAttribute?.("role", "listitem");
    node.setAttribute?.("data-key", item.key);
    const main = mk("button", "plexus-rb-main");
    main.type = "button";
    main.setAttribute?.("aria-label", item.meta ? `${item.name}, ${item.meta}` : item.name);
    const box = mk("span", "plexus-rb-thumb");
    box.setAttribute?.("data-state", "idle");
    const name = mk("span", "plexus-rb-name", item.name);
    name.title = item.name;
    const text = mk("span", "plexus-rb-text");
    text.append(name);
    if (item.meta) text.append(mk("span", "plexus-rb-meta", item.meta));
    if (item.note) text.append(mk("span", "plexus-rb-note", item.note));
    const snippetEl = mk("span", "plexus-rb-snippet");
    snippetEl.hidden = true;
    text.append(snippetEl);
    main.append(box, text);
    const star = mk("button", "plexus-rb-star", "★");
    star.type = "button";
    star.title = "Favourite";
    const fav = favSet.has(item.key);
    star.setAttribute?.("aria-label", fav ? "Remove from favourites" : "Add to favourites");
    setPressed(star, fav);
    const actions = mk("span", "plexus-rb-actions");
    let add = null;
    if (spec.onInsert && (spec.canInsert?.(item) ?? true)) {
      add = mk("button", "plexus-rb-act plexus-rb-insert", "+");
      add.type = "button";
      add.title = `${insertLabel(item)} (Enter)`;
      add.setAttribute?.("aria-label", `${insertLabel(item)}: ${item.name}`);
      actions.append(add);
    }
    let splitBtn = null;
    if (canDrawer(item)) {
      splitBtn = mk("button", "plexus-rb-act plexus-rb-split-btn");
      splitBtn.innerHTML = uiIconSvg("frame", { size: 13 });
      splitBtn.type = "button";
      splitBtn.title = spec.splitDrawer.label ?? "Preview frames in split pane";
      splitBtn.setAttribute?.("aria-label", `${spec.splitDrawer.label ?? "Preview frames"}: ${item.name}`);
      actions.append(splitBtn);
    }
    let into = null;
    if (canDrill(item)) {
      into = mk("button", "plexus-rb-act plexus-rb-drill");
      into.innerHTML = uiIconSvg("chevron-right", { size: 14 });
      into.type = "button";
      into.title = spec.drill.label ?? "Open";
      into.setAttribute?.("aria-label", `${spec.drill.label ?? "Open"}: ${item.name}`);
      actions.append(into);
    }
    let collBtn = null;
    if (typeof deps.askCollection === "function") {
      const inColl = collectedSet.has(item.key);
      collBtn = mk("button", `plexus-rb-act plexus-rb-tile-coll${inColl ? " is-collected" : ""}`);
      collBtn.type = "button";
      collBtn.innerHTML = uiIconSvg(inColl ? "book-marked" : "bookmark-plus", { size: 13 });
      collBtn.title = inColl ? "In a collection — add or change" : "Add to collection";
      collBtn.setAttribute?.("aria-label", `Add to collection: ${item.name}`);
      actions.append(collBtn);
    }
    const menuful = !!deps.openMenu;
    const more = mk("button", "plexus-rb-act plexus-rb-coll", "⋯");
    more.type = "button";
    more.title = menuful ? "More actions" : "Add to collection";
    more.setAttribute?.("aria-label", `${menuful ? "More actions" : "Add to collection"}: ${item.name}`);
    actions.append(more);
    node.append(main, star, actions);
    if (spec.badges) {
      const info = kindInfo(item.kind) ?? item.kindInfo ?? null;
      const badge = mk("span", "plexus-rb-badge");
      if (info) { badge.title = info.label; badge.innerHTML = uiIconSvg(info.icon, { size: 12 }); }
      node.append(badge);
    }
    if (item.badge != null && item.badge !== "") {
      const points = mk("span", "plexus-rb-points", item.badge);
      points.title = `Score ${item.badge}`;
      node.append(points);
    }
    if (canDrag(item)) {
      main.draggable = true;
      main.setAttribute?.("draggable", "true");
      main.addEventListener("dragstart", (e) => {
        const group = (selected.has(rec.item.key) && selected.size > 1 ? byKeys([...selected]) : [rec.item]).filter((i) => spec.canDrop?.(i) ?? true);
        // Text the drop target can take as it is (a block, when the panel sits by Roam's main window); else the name.
        let text = null;
        try { text = spec.dragText?.(group) || null; } catch (error) { warn("drag text", error); }
        try { if (e.dataTransfer) { e.dataTransfer.effectAllowed = "copy"; e.dataTransfer.setData?.("text/plain", text ?? rec.item.name); } } catch { /* read-only transfer */ }
        if (group.length > 1) {
          try {
            const chip = mk("div", "plexus-rb-dragchip", `${group.length} items`);
            deps.doc.body.append(chip);
            e.dataTransfer?.setDragImage?.(chip, 0, 0);
            const timer = setTimeout(() => { try { chip.remove(); } catch { /* gone */ } }, 0);
            timer?.unref?.();
          } catch { /* no drag image */ }
        }
        if (!text && spec.onDrop) deps.beginDrag?.((point) => spec.onDrop(group, point));
      });
      main.addEventListener("dragend", () => deps.endDrag?.());
    }
    const rec = { item, node, box, star, collBtn, collected: collectedSet.has(item.key), snippetEl, snippetKey: "", sig: sig(item), loading: false, done: false };
    syncSnippet(rec, item);
    node.addEventListener("click", (e) => {
      const t = e.target;
      if (t?.classList?.contains?.("plexus-rb-usage") || String(t?.className ?? "").split(/\s+/).includes("plexus-rb-usage")) return;
      if (t === star) { e.preventDefault?.(); store.update((s) => toggleFavourite(s, rec.item.key)); return; }
      if (t === add) { e.preventDefault?.(); insertItems(selected.has(rec.item.key) && selected.size > 1 ? byKeys([...selected]) : [rec.item]); return; }
      if (splitBtn && (t === splitBtn || splitBtn.contains?.(t))) { e.preventDefault?.(); openDrawer(rec.item); return; }
      if (into && (t === into || into.contains?.(t))) { e.preventDefault?.(); enterDrill(rec.item, { focus: true }); return; }
      if (collBtn && (t === collBtn || collBtn.contains?.(t))) {
        e.preventDefault?.();
        const keys = selected.has(rec.item.key) && selected.size > 1 ? [...selected] : [rec.item.key];
        deps.askCollection(keys);
        return;
      }
      if (t === more) {
        e.preventDefault?.();
        const keys = selected.has(rec.item.key) && selected.size > 1 ? [...selected] : [rec.item.key];
        if (!deps.openMenu) { deps.askCollection(keys); return; }
        const entries = spec.menu ? spec.menu(rec.item) ?? [] : [];
        const menu = [{ id: "collection", label: "Add to collection…" }, ...entries.map((x) => ({ id: x.id, label: x.label })), { id: "info", label: "Resource information" }];
        Promise.resolve(deps.openMenu(menu)).then((id) => {
          if (!id || !alive) return;
          if (id === "collection") deps.askCollection(keys);
          else if (id === "info") showInfo(rec);
          else entries.find((x) => x.id === id)?.run(rec.item, keys.length > 1 ? byKeys(keys) : [rec.item]);
        }).catch((error) => warn("menu", error));
        return;
      }
      activate(rec.item, e);
    });
    return rec;
  };

  const buildMore = (item) => {
    const node = mk("button", "plexus-rb-morerow", item.name);
    node.type = "button";
    node.setAttribute?.("role", "listitem");
    node.setAttribute?.("data-key", item.key);
    node.addEventListener("click", (e) => {
      e.preventDefault?.();
      try { spec.onMore?.(item); } catch (error) { warn("more", error); }
    });
    return { item, node, box: null, star: null, sig: sig(item), more: true, loading: false, done: true };
  };

  // ---- painting
  const matches = () => {
    const s = store.read();
    if (drill) {
      return filterItems(drill.items, {
        query: state.query, favouritesOnly: state.favouritesOnly, favourites: s.favourites,
        collection: state.collection ? collectionKeys(s, state.collection) ?? [] : null,
      });
    }
    const applyExtraFilters = (list) => (typeof spec.filterExtras === "function" ? spec.filterExtras(list, state) : list);
    if (spec.compose) {
      const filter = (list) => applyExtraFilters(filterItems(list, { favouritesOnly: state.favouritesOnly, favourites: s.favourites, collection: state.collection ? collectionKeys(s, state.collection) ?? [] : null }));
      return spec.compose(parts, { query: state.query, kinds: state.kinds, filter, hasFrames: state.hasFrames, groups: state.groups }).items;
    }
    const base = spec.search ? spec.search(items, state.query) : items;
    const keepOrder = !!spec.search && !!spec.keepSearchOrder && String(state.query ?? "").trim() !== "";
    const sorted = spec.sorts && !keepOrder ? sortItems(base, state.sort) : base;
    return applyExtraFilters(filterItems(sorted, {
      query: spec.search ? "" : state.query, favouritesOnly: state.favouritesOnly, favourites: s.favourites,
      collection: state.collection ? collectionKeys(s, state.collection) ?? [] : null,
    }));
  };

  const scrollHost = () => {
    if (!ui) return null;
    return ui.container;
  };

  const virtualMetrics = () => {
    const host = scrollHost();
    const listTop = Number.isFinite(ui?.list?.offsetTop) ? ui.list.offsetTop : 0;
    const rawScroll = Number.isFinite(host?.scrollTop) ? host.scrollTop : 0;
    const scrollTop = Math.max(0, rawScroll - listTop);
    const viewportHeight = Number.isFinite(host?.clientHeight) && host.clientHeight > 0 ? host.clientHeight : 800;
    const widthFromList = Number.isFinite(ui?.list?.clientWidth) && ui.list.clientWidth > 0 ? ui.list.clientWidth : 0;
    const widthFromHost = Number.isFinite(host?.clientWidth) && host.clientWidth > 0 ? host.clientWidth - 16 : 0;
    const containerWidth = widthFromList || widthFromHost || 320;
    return { scrollTop, viewportHeight, containerWidth, listMode: sessionView === "list" };
  };

  const paint = ({ recompute = true } = {}) => {
    if (!ui) return;
    if (recompute) {
      const curStore = store.read();
      favSet = new Set(curStore.favourites);
      collectedSet = new Set();
      for (const c of curStore.collections ?? []) {
        for (const k of c.keys ?? []) collectedSet.add(k);
      }
      matched = matches();
      if (drawer && !matched.some((m) => m.key === drawer.item.key)) closeDrawer();
      if (typeof spec.onMatchCount === "function") {
        try { spec.onMatchCount(matched.length, drill ? drill.items.length : items.length); } catch (error) { warn("onMatchCount", error); }
      }
    }
    const all = matched;
    let moreCount = 0;
    if (spec.virtual && !drill && !spec.compose) {
      const m = virtualMetrics();
      const win = computeGridWindow({
        total: all.length,
        scrollTop: m.scrollTop,
        viewportHeight: m.viewportHeight,
        containerWidth: m.containerWidth,
        listMode: m.listMode,
      });
      lastWindow = win;
      visible = all.slice(win.startIndex, win.endIndex);
      if (ui.list.style) {
        ui.list.style.paddingTop = win.topSpacer > 0 ? `${win.topSpacer}px` : "";
        ui.list.style.paddingBottom = win.bottomSpacer > 0 ? `${win.bottomSpacer}px` : "";
      }
      moreCount = 0;
    } else {
      lastWindow = null;
      if (ui.list.style) {
        ui.list.style.paddingTop = "";
        ui.list.style.paddingBottom = "";
      }
      const slice = windowSlice(all, state.shown);
      visible = slice.rows;
      moreCount = slice.more;
    }
    const frag = doc.createDocumentFragment ? doc.createDocumentFragment() : ui.list;
    const keep = new Set();
    for (const item of visible) {
      keep.add(item.key);
      let rec = nodes.get(item.key);
      if (rec && rec.sig !== sig(item)) {
        observer?.unobserve?.(rec.node);
        rec = null;
      }
      if (!rec) {
        rec = item.more ? buildMore(item) : buildTile(item);
        nodes.set(item.key, rec);
        if (!item.more) watch(rec);
      } else {
        rec.item = item;
        if (!item.more) syncSnippet(rec, item);
      }
      if (item.more) { frag.append(rec.node); continue; }
      const fav = favSet.has(item.key);
      if (rec.fav !== fav) {
        rec.fav = fav;
        setPressed(rec.star, fav);
        rec.star.setAttribute?.("aria-label", fav ? "Remove from favourites" : "Add to favourites");
      }
      if (rec.collBtn) {
        const inColl = collectedSet.has(item.key);
        if (rec.collected !== inColl) {
          rec.collected = inColl;
          rec.collBtn.innerHTML = uiIconSvg(inColl ? "book-marked" : "bookmark-plus", { size: 13 });
          rec.collBtn.title = inColl ? "In a collection — add or change" : "Add to collection";
          try { inColl ? rec.collBtn.classList?.add("is-collected") : rec.collBtn.classList?.remove("is-collected"); } catch { /* detached */ }
        }
      }
      const sel = selected.has(item.key);
      if (rec.sel !== sel) { rec.sel = sel; try { sel ? rec.node.classList?.add("is-selected") : rec.node.classList?.remove("is-selected"); } catch { /* detached */ } }
      frag.append(rec.node);
    }
    for (const [key, rec] of nodes) {
      if (!keep.has(key)) { observer?.unobserve?.(rec.node); nodes.delete(key); }
    }
    if (frag !== ui.list) ui.list.replaceChildren(frag);
    ui.more.hidden = moreCount === 0;
    if (moreCount) ui.more.textContent = `Show more (${moreCount})`;
    const none = visible.length === 0;
    ui.empty.hidden = !none;
    const filtered = !!(state.favouritesOnly || state.query || state.collection || state.hasFrames || state.groups.size > 0 || (spec.kinds && state.kinds.size < KINDS.length) || spec.hasFilter?.(state));
    if (none && drill) {
      ui.empty.textContent = drill.loading ? "Loading…" : drill.error
        || (filtered ? "Nothing matches. Clear the search or the filters." : spec.drill.empty ?? "Nothing in here.");
    } else if (none) {
      ui.empty.textContent = state.pending > 0 ? "Searching…" : state.error
        || (filtered ? "Nothing matches. Clear the search or the filters." : emptyText());
    }
    syncBatch();
    if (typeof spec.onVisible === "function") {
      try { spec.onVisible(visible, (key) => nodes.get(key)?.node ?? null); } catch (error) { warn("onVisible", error); }
    }
  };

  function syncSelection() {
    for (const rec of nodes.values()) {
      if (rec.more) continue;
      const sel = selected.has(rec.item.key);
      if (rec.sel === sel) continue;
      rec.sel = sel;
      try { sel ? rec.node.classList?.add("is-selected") : rec.node.classList?.remove("is-selected"); } catch { /* detached */ }
    }
    syncBatch();
  }

  function syncBatch() {
    if (!ui) return;
    const n = selected.size;
    ui.batch.hidden = n < 2;
    if (n >= 2) ui.batchCount.textContent = `${n} selected`;
    ui.removeBtn.hidden = !state.collection;
    if (ui.rowBtn) ui.rowBtn.hidden = n >= 2 && !byKeys([...selected]).some((i) => spec.canInsert?.(i) ?? true);
  }

  // ---- drilling into a tile (a drawing's frames and regions) and back out
  const tileOf = (key) => nodes.get(key)?.node?.querySelector?.(".plexus-rb-main") ?? null;
  const syncCrumb = () => {
    if (!ui) return;
    ui.crumb.hidden = !drill;
    if (drill) {
      ui.crumbName.textContent = drill.item.name;
      ui.crumbName.title = drill.item.name;
    }
  };
  const loadDrill = (focusFirst = false) => {
    if (!drill) return;
    const at = drill;
    const token = ++drillToken;
    at.loading = true;
    at.error = "";
    const done = (list) => {
      if (!alive || drill !== at || token !== drillToken) return;
      at.loading = false;
      at.items = Array.isArray(list) ? list : [];
      paint();
      if (focusFirst) focusables()[0]?.focus?.();
    };
    let out;
    try { out = spec.drill.load(at.item); } catch (error) { warn("drill", error); at.error = "Could not open this."; out = []; }
    if (out && typeof out.then === "function") out.then(done, (error) => { warn("drill", error); at.error = "Could not open this."; done([]); });
    else done(out);
  };
  function enterDrill(item, { focus = false } = {}) {
    if (!alive || !canDrill(item)) return;
    closeDrawer();
    drill = { item, items: [], loading: true, error: "", query: state.query };
    state.query = "";
    if (ui) ui.search.value = "";
    selected = new Set();
    state.shown = LIST_CAP;
    syncCrumb();
    paint();
    loadDrill(focus);
  }
  function leaveDrill({ focus = false } = {}) {
    if (!drill) return;
    const from = drill;
    drill = null;
    drillToken += 1;
    state.query = from.query;
    if (ui) ui.search.value = from.query;
    selected = new Set();
    syncCrumb();
    paint();
    if (focus) (tileOf(from.item.key) ?? ui?.search)?.focus?.();
  }

  // ---- inline split bottom drawer (e.g. a drawing's named frames while keeping the drawings grid visible)
  function renderDrawer() {
    if (!ui?.drawer) return;
    if (!drawer) {
      ui.drawer.hidden = true;
      ui.drawerList.replaceChildren();
      return;
    }
    ui.drawer.hidden = false;
    ui.drawerTitle.textContent = `${drawer.item.name}${drawer.loading ? "" : ` (${drawer.items.length})`}`;
    ui.drawerTitle.title = drawer.item.name;
    ui.drawerList.replaceChildren();
    if (drawer.loading) {
      ui.drawerEmpty.hidden = false;
      ui.drawerEmpty.textContent = "Loading…";
      return;
    }
    if (drawer.error || !drawer.items.length) {
      ui.drawerEmpty.hidden = false;
      ui.drawerEmpty.textContent = drawer.error || spec.splitDrawer?.empty || "Nothing in here.";
      return;
    }
    ui.drawerEmpty.hidden = true;
    const frag = doc.createDocumentFragment ? doc.createDocumentFragment() : ui.drawerList;
    for (const sub of drawer.items) {
      const row = mk("div", "plexus-rb-drawer-row");
      row.setAttribute?.("data-key", sub.key);
      const btn = mk("button", "plexus-rb-drawer-main");
      btn.type = "button";
      const thumb = mk("span", "plexus-rb-drawer-thumb");
      const label = mk("span", "plexus-rb-drawer-name", sub.name);
      label.title = sub.name;
      btn.append(thumb, label);
      if (sub.meta) btn.append(mk("span", "plexus-rb-drawer-meta", sub.meta));
      btn.addEventListener("click", (e) => {
        e.preventDefault?.();
        try {
          const out = spec.onActivate?.([sub], { multi: false, sidebar: !!e.shiftKey });
          out?.catch?.((err) => warn("drawer open", err));
        } catch (err) { warn("drawer open", err); }
      });
      if (canDrag(sub)) {
        btn.draggable = true;
        btn.setAttribute?.("draggable", "true");
        btn.addEventListener("dragstart", (e) => {
          let text = null;
          try { text = spec.dragText?.([sub]) || null; } catch { text = null; }
          try { if (e.dataTransfer) { e.dataTransfer.effectAllowed = "copy"; e.dataTransfer.setData?.("text/plain", text ?? sub.name); } } catch { /* read-only */ }
          if (!text && spec.onDrop) deps.beginDrag?.((point) => spec.onDrop([sub], point));
        });
        btn.addEventListener("dragend", () => deps.endDrag?.());
      }
      row.append(btn);
      if (spec.onInsert && (spec.canInsert?.(sub) ?? true)) {
        const ins = mk("button", "plexus-rb-act plexus-rb-insert", "+");
        ins.type = "button";
        ins.title = insertLabel(sub);
        ins.setAttribute?.("aria-label", `${insertLabel(sub)}: ${sub.name}`);
        ins.addEventListener("click", (e) => { e.preventDefault?.(); e.stopPropagation?.(); insertItems([sub]); });
        row.append(ins);
      }
      // Load thumbnail eagerly (drawer lists only one drawing's frames/regions, typically <= 30 items).
      Promise.resolve().then(() => spec.thumb?.(sub)).then((got) => {
        if (!alive || !drawer || !got) return;
        showThumb({ box: thumb, item: sub }, got);
      }).catch(() => {});
      frag.append(row);
    }
    if (frag !== ui.drawerList) ui.drawerList.replaceChildren(frag);
  }

  function closeDrawer() {
    if (!drawer) return;
    drawer = null;
    drawerToken += 1;
    renderDrawer();
  }

  function openDrawer(item) {
    if (!alive || !canDrawer(item)) return;
    if (drawer?.item?.key === item.key) { closeDrawer(); return; }
    const at = { item, items: [], loading: true, error: "" };
    drawer = at;
    const token = ++drawerToken;
    renderDrawer();
    const done = (list) => {
      if (!alive || drawer !== at || token !== drawerToken) return;
      at.loading = false;
      at.items = Array.isArray(list) ? list : [];
      renderDrawer();
    };
    let out;
    try { out = spec.splitDrawer.load(at.item); } catch (err) { warn("drawer", err); at.error = "Could not load frames."; out = []; }
    if (out && typeof out.then === "function") out.then(done, (err) => { warn("drawer", err); at.error = "Could not load frames."; done([]); });
    else done(out);
  }
  const focusables = () => visible.map((it) => nodes.get(it.key)).filter(Boolean).map((rec) => (rec.more ? rec.node : rec.node.querySelector?.(".plexus-rb-main"))).filter(Boolean);

  const syncCollections = () => {
    if (!ui) return;
    const s = store.read();
    const names = s.collections.map((c) => c.name);
    if (state.collection && !names.includes(state.collection)) state.collection = "";
    const sel = ui.coll;
    sel.replaceChildren?.();
    const all = mk("option", "", "All items");
    all.value = "";
    sel.append(all);
    for (const name of names) {
      const o = mk("option", "", name);
      o.value = name;
      sel.append(o);
    }
    sel.value = state.collection;
    sel.hidden = names.length === 0;
    ui.delColl.hidden = !state.collection;
  };

  const reload = ({ force = false } = {}) => {
    if (!alive) return;
    const now = Date.now();
    if (!force && now - lastReload < 800) return;
    lastReload = now;
    const token = ++loadToken;
    state.error = "";
    if (spec.loadParts) {
      let entries = [];
      try { entries = spec.loadParts(state) ?? []; } catch (error) { warn("load", error); state.error = "Could not load this list."; }
      state.pending = entries.length;
      const settle = (kind, list) => {
        if (!alive || token !== loadToken) return;
        parts = { ...parts, [kind]: Array.isArray(list) ? list : [] };
        state.pending -= 1;
        items = Object.values(parts).flat().filter((i) => !i.more);
        if (selected.size) {
          const keys = new Set(items.map((i) => i.key));
          selected = new Set([...selected].filter((k) => keys.has(k)));
        }
        paint();
      };
      for (const entry of entries) {
        let out;
        try { out = entry.load(); } catch (error) { warn("load", error); out = []; }
        if (out && typeof out.then === "function") out.then((list) => settle(entry.kind, list), (error) => { warn("load", error); settle(entry.kind, []); });
        else settle(entry.kind, out);
      }
      if (!entries.length) paint();
      if (drill && force) loadDrill();
      return;
    }
    let out;
    try { out = spec.load(state); } catch (error) { warn("load", error); state.error = "Could not load this list."; out = []; }
    const apply = (list) => {
      if (!alive || token !== loadToken) return;
      items = Array.isArray(list) ? list : [];
      if (selected.size) {
        const keys = new Set(items.map((i) => i.key));
        selected = new Set([...selected].filter((k) => keys.has(k)));
      }
      paint();
    };
    if (out && typeof out.then === "function") {
      out.then(apply, (error) => { warn("load", error); state.error = "Could not load this list."; apply([]); });
    } else apply(out);
    if (drill && force) loadDrill();
  };

  // ---- the tab itself
  const render = (container) => {
    alive = true;
    container.className = `${container.className} plexus-rb`.trim();
    const topSlot = mk("div", "plexus-rb-top");
    const placeholderText = () => (typeof spec.placeholder === "function" ? spec.placeholder(state) : spec.placeholder) ?? "Search";
    const bar = mk("div", "plexus-rb-bar");
    const search = mk("input", "plexus-rb-search");
    search.type = "search";
    search.placeholder = placeholderText();
    search.setAttribute?.("aria-label", `Search ${spec.title.toLowerCase()}`);
    search.setAttribute?.("spellcheck", "false");
    let searchMenuEl = null;
    let searchMenuBtn = null;
    let searchMenuOpen = false;
    let closeSearchMenu = () => {};
    let renderSearchMenu = () => {};
    if (Array.isArray(spec.searchMenu) && spec.searchMenu.length) {
      const tipLease = acquireFastTip(doc);
      removers.push(() => tipLease.release());
      searchMenuBtn = mk("button", "plexus-rb-search-menu");
      searchMenuBtn.type = "button";
      searchMenuBtn.innerHTML = uiIconSvg("sliders-horizontal", { size: 15 });
      searchMenuBtn.setAttribute?.("aria-label", "Search options");
      searchMenuBtn.setAttribute?.("aria-haspopup", "menu");
      searchMenuBtn.setAttribute?.("aria-expanded", "false");
      tipLease.tip.attach(searchMenuBtn, { name: "Search options", hint: "Choose what this search box matches" });
      searchMenuEl = mk("div", "plexus-rb-smenu");
      searchMenuEl.setAttribute?.("role", "menu");
      searchMenuEl.hidden = true;
      let docOff = [];
      const detachDoc = () => {
        for (const off of docOff.splice(0)) off();
      };
      closeSearchMenu = () => {
        if (!searchMenuOpen) return;
        searchMenuOpen = false;
        detachDoc();
        searchMenuEl.hidden = true;
        searchMenuBtn.setAttribute?.("aria-expanded", "false");
      };
      renderSearchMenu = () => {
        const rows = [];
        for (const entry of spec.searchMenu) {
          const on_ = !!entry.checked?.();
          const itemBtn = mk("button", "plexus-rb-smenu-item");
          itemBtn.type = "button";
          itemBtn.setAttribute?.("role", "menuitemcheckbox");
          itemBtn.setAttribute?.("aria-checked", on_ ? "true" : "false");
          itemBtn.setAttribute?.("data-smenu-id", entry.id);
          const check = mk("span", "plexus-rb-smenu-check", on_ ? "✓" : "");
          const label = mk("span", "plexus-rb-smenu-label", entry.label);
          itemBtn.append(check, label);
          itemBtn.addEventListener("click", (e) => {
            e.stopPropagation?.();
            try { entry.toggle?.(); } catch (error) { warn("searchMenu", error); }
            search.placeholder = placeholderText();
            renderSearchMenu();
            closeSearchMenu();
            paint();
            search.focus?.();
          });
          rows.push(itemBtn);
        }
        searchMenuEl.replaceChildren(...rows);
      };
      on(searchMenuBtn, "click", (e) => {
        e.stopPropagation?.();
        if (searchMenuOpen) { closeSearchMenu(); return; }
        searchMenuOpen = true;
        renderSearchMenu();
        searchMenuEl.hidden = false;
        searchMenuBtn.setAttribute?.("aria-expanded", "true");
        const onDocDown = (ev) => {
          if (searchMenuEl.contains?.(ev.target) || searchMenuBtn.contains?.(ev.target)) return;
          closeSearchMenu();
        };
        const onDocKey = (ev) => {
          if (ev.key !== "Escape") return;
          ev.preventDefault?.();
          ev.stopPropagation?.();
          closeSearchMenu();
          searchMenuBtn.focus?.();
        };
        doc.addEventListener("pointerdown", onDocDown, true);
        doc.addEventListener("keydown", onDocKey, true);
        docOff.push(
          () => doc.removeEventListener?.("pointerdown", onDocDown, true),
          () => doc.removeEventListener?.("keydown", onDocKey, true),
        );
      });
      removers.push(() => closeSearchMenu());
    }
    let filterBtn = null;
    let filterPop = null;
    let syncFilterBtn = () => {};
    let closeFilterPop = () => {};
    let renderFilterPop = () => {};
    const hasFilterPop = !!(spec.kinds || spec.filterPopover || typeof spec.assetGroups === "function");
    if (hasFilterPop) {
      filterBtn = mk("button", "plexus-rb-iconbtn plexus-rb-filter-btn");
      filterBtn.type = "button";
      filterBtn.innerHTML = uiIconSvg("filter", { size: 15 });
      filterBtn.title = "Filter resources";
      filterBtn.setAttribute?.("aria-label", "Filter resources");
      filterBtn.setAttribute?.("aria-haspopup", "dialog");
      filterBtn.setAttribute?.("aria-expanded", "false");
      filterPop = mk("div", "plexus-rb-filter-pop");
      filterPop.hidden = true;
      let fOpen = false;
      let fDocOff = [];
      const fDetach = () => { for (const off of fDocOff.splice(0)) off(); };
      closeFilterPop = () => {
        if (!fOpen) return;
        fOpen = false;
        fDetach();
        filterPop.hidden = true;
        filterBtn.setAttribute?.("aria-expanded", "false");
      };
      syncFilterBtn = () => {
        if (state.groups.size > 0 && typeof spec.assetGroups === "function") {
          const valid = new Set((spec.assetGroups() ?? []).map((g) => g.id));
          for (const id of [...state.groups]) if (!valid.has(id)) state.groups.delete(id);
        }
        const active = (spec.kinds && state.kinds.size < KINDS.length) || state.hasFrames || state.groups.size > 0;
        setPressed(filterBtn, active);
        try { active ? filterBtn.classList?.add("is-filtered") : filterBtn.classList?.remove("is-filtered"); } catch { /* detached */ }
      };
      renderFilterPop = () => {
        const kids = [];
        const head = mk("div", "plexus-rb-fpop-head");
        const selAll = mk("button", "plexus-rb-chip plexus-rb-fpop-all", spec.kinds ? "Select all" : "Reset");
        selAll.type = "button";
        selAll.addEventListener("click", (e) => {
          e.stopPropagation?.();
          if (spec.kinds) state.kinds = new Set(KINDS.map((k) => k.id));
          state.hasFrames = false;
          state.groups = new Set();
          syncKinds();
          syncFilterBtn();
          renderFilterPop();
          paint();
        });
        head.append(selAll);
        if (spec.kinds) {
          const selNone = mk("button", "plexus-rb-chip plexus-rb-fpop-none", "Select none");
          selNone.type = "button";
          selNone.addEventListener("click", (e) => {
            e.stopPropagation?.();
            state.kinds = new Set();
            state.hasFrames = false;
            state.groups = new Set();
            syncKinds();
            syncFilterBtn();
            renderFilterPop();
            paint();
          });
          head.append(selNone);
        }
        const done = mk("button", "plexus-rb-chip plexus-rb-fpop-done", "Done");
        done.type = "button";
        done.addEventListener("click", (e) => { e.stopPropagation?.(); closeFilterPop(); });
        head.append(done);
        kids.push(head);

        const mkCheckRow = (label, checked, onToggle, { dataAttr = null, dataVal = null, sub = "" } = {}) => {
          const row = mk("label", "plexus-rb-fpop-row");
          const cb = mk("input", "plexus-rb-fpop-cb");
          cb.type = "checkbox";
          cb.checked = !!checked;
          if (dataAttr) cb.setAttribute?.(dataAttr, String(dataVal ?? ""));
          cb.addEventListener("change", () => onToggle(!!cb.checked));
          const txt = mk("span", "plexus-rb-fpop-lbl", label);
          row.append(cb, txt);
          if (sub) row.append(mk("span", "plexus-rb-fpop-sub", sub));
          return row;
        };

        if (spec.kinds) {
          for (const k of KINDS) {
            kids.push(mkCheckRow(k.label, state.kinds.has(k.id), (on_) => {
              if (on_) state.kinds.add(k.id); else state.kinds.delete(k.id);
              syncKinds();
              syncFilterBtn();
              paint();
            }, { dataAttr: "data-fpop-kind", dataVal: k.id }));
          }
        }
        if (spec.hasFramesOption) {
          kids.push(mkCheckRow("Has named frames", state.hasFrames, (on_) => {
            state.hasFrames = on_;
            syncFilterBtn();
            if (typeof spec.onHasFramesChange === "function") spec.onHasFramesChange(on_);
            paint();
          }, { dataAttr: "data-fpop-opt", dataVal: "has-frames", sub: "Drawings that contain frames" }));
        }
        const groups = typeof spec.assetGroups === "function" ? (spec.assetGroups() ?? []) : [];
        if (groups.length || typeof spec.onSettings === "function") {
          kids.push(mk("div", "plexus-rb-fpop-sec", "Roam asset groups"));
          if (groups.length) {
            for (const g of groups) {
              kids.push(mkCheckRow(g.name, state.groups.has(g.id), (on_) => {
                if (on_) state.groups.add(g.id); else state.groups.delete(g.id);
                syncFilterBtn();
                paint();
              }, { dataAttr: "data-fpop-group", dataVal: g.id, sub: g.rule }));
            }
          } else {
            const addBtn = mk("button", "plexus-rb-chip plexus-rb-chip--quiet plexus-rb-fpop-addgrp", "Configure groups in settings…");
            addBtn.type = "button";
            addBtn.addEventListener("click", (e) => { e.stopPropagation?.(); closeFilterPop(); spec.onSettings?.(); });
            kids.push(addBtn);
          }
        }
        filterPop.replaceChildren(...kids);
      };
      on(filterBtn, "click", (e) => {
        e.stopPropagation?.();
        if (fOpen) { closeFilterPop(); return; }
        closeSearchMenu();
        fOpen = true;
        renderFilterPop();
        filterPop.hidden = false;
        filterBtn.setAttribute?.("aria-expanded", "true");
        const onDocDown = (ev) => {
          if (filterPop.contains?.(ev.target) || filterBtn.contains?.(ev.target)) return;
          closeFilterPop();
        };
        const onDocKey = (ev) => {
          if (ev.key !== "Escape") return;
          ev.preventDefault?.();
          ev.stopPropagation?.();
          closeFilterPop();
          filterBtn.focus?.();
        };
        doc.addEventListener("pointerdown", onDocDown, true);
        doc.addEventListener("keydown", onDocKey, true);
        fDocOff.push(
          () => doc.removeEventListener?.("pointerdown", onDocDown, true),
          () => doc.removeEventListener?.("keydown", onDocKey, true),
        );
      });
      removers.push(() => closeFilterPop());
    }

    const multiBtn = mk("button", "plexus-rb-iconbtn plexus-rb-multi-btn");
    multiBtn.type = "button";
    multiBtn.innerHTML = uiIconSvg("list-plus", { size: 15 });
    multiBtn.title = "Select multiple resources";
    multiBtn.setAttribute?.("aria-label", "Select multiple resources");
    setPressed(multiBtn, false);
    on(multiBtn, "click", () => {
      state.multiSelect = !state.multiSelect;
      setPressed(multiBtn, state.multiSelect);
      try { state.multiSelect ? container.classList?.add("plexus-rb--multi") : container.classList?.remove("plexus-rb--multi"); } catch { /* detached */ }
      if (!state.multiSelect && selected.size > 1) { selected = new Set(); syncSelection(); }
    });

    const viewBtn = mk("button", "plexus-rb-view");
    viewBtn.type = "button";
    const syncView = (mode) => {
      const list = mode === "list";
      viewBtn.innerHTML = uiIconSvg(list ? "layout-grid" : "layout-list", { size: 16 });
      viewBtn.title = list ? "Grid view" : "List view";
      viewBtn.setAttribute?.("aria-label", viewBtn.title);
      setPressed(viewBtn, list);
      try { list ? container.classList.add("plexus-rb--list") : container.classList.remove("plexus-rb--list"); } catch { /* detached */ }
    };

    let settingsBtn = null;
    if (typeof spec.onSettings === "function") {
      settingsBtn = mk("button", "plexus-rb-iconbtn plexus-rb-settings-btn");
      settingsBtn.type = "button";
      settingsBtn.innerHTML = uiIconSvg("sliders-horizontal", { size: 15 });
      settingsBtn.title = "Browse settings (asset groups & insert width)";
      settingsBtn.setAttribute?.("aria-label", "Browse settings");
      on(settingsBtn, "click", (e) => { e.stopPropagation?.(); closeFilterPop(); closeSearchMenu(); spec.onSettings(); });
    }

    bar.append(search);
    if (filterBtn) bar.append(filterBtn);
    if (searchMenuBtn) bar.append(searchMenuBtn);
    bar.append(multiBtn, viewBtn);
    if (settingsBtn) bar.append(settingsBtn);
    if (searchMenuEl) bar.append(searchMenuEl);
    if (filterPop) bar.append(filterPop);

    const kindRow = mk("div", "plexus-rb-kinds");
    const kindChips = new Map();
    let allChip = null;
    const syncKinds = () => {
      for (const [id, chip] of kindChips) setPressed(chip, state.kinds.has(id));
      if (allChip) setPressed(allChip, state.kinds.size === KINDS.length);
      syncFilterBtn();
    };
    if (spec.kinds) {
      allChip = mk("button", "plexus-rb-chip", "All");
      allChip.type = "button";
      kindRow.append(allChip);
      on(allChip, "click", () => { state.kinds = new Set(KINDS.map((k) => k.id)); syncKinds(); paint(); });
      for (const k of KINDS) {
        const chip = mk("button", "plexus-rb-chip", k.label);
        chip.type = "button";
        kindChips.set(k.id, chip);
        kindRow.append(chip);
        on(chip, "click", () => {
          // With every type on, a click narrows to that one type; after that chips add and remove types.
          if (state.kinds.size === KINDS.length) state.kinds = new Set([k.id]);
          else if (state.kinds.has(k.id)) state.kinds.delete(k.id);
          else state.kinds.add(k.id);
          if (!state.kinds.size) state.kinds = new Set(KINDS.map((x) => x.id));
          syncKinds();
          paint();
        });
      }
      syncKinds();
    }
    const chips = mk("div", "plexus-rb-chips");
    const favChip = mk("button", "plexus-rb-chip", "★ Favourites");
    favChip.type = "button";
    setPressed(favChip, false);
    const coll = mk("select", "plexus-rb-select");
    coll.setAttribute?.("aria-label", "Collection");
    const delColl = mk("button", "plexus-rb-chip plexus-rb-chip--quiet", "Delete collection");
    delColl.type = "button";
    chips.append(favChip, coll, delColl);
    if (spec.sorts) {
      const sort = mk("select", "plexus-rb-select");
      sort.setAttribute?.("aria-label", "Sort");
      for (const s of spec.sorts) {
        const o = mk("option", "", s.label);
        o.value = s.id;
        sort.append(o);
      }
      sort.value = state.sort;
      on(sort, "change", () => { state.sort = sort.value; paint(); });
      chips.append(sort);
    }
    const slot = mk("div", "plexus-rb-controls");
    const batch = mk("div", "plexus-rb-batch");
    batch.hidden = true;
    const batchCount = mk("span", "plexus-rb-count", "");
    batch.append(batchCount);
    const addBatch = (label, fn) => {
      const b = mk("button", "plexus-rb-chip", label);
      b.type = "button";
      on(b, "click", (e) => { e.stopPropagation?.(); fn(byKeys([...selected])); });
      batch.append(b);
      return b;
    };
    const rowBtn = spec.onInsert ? addBatch("Insert in a row", (list) => insertItems(list)) : null;
    addBatch("Add to collection…", (list) => deps.askCollection(list.map((i) => i.key)));
    for (const b of spec.batch ?? []) addBatch(b.label, (list) => { try { const out = b.run(list); out?.catch?.((e) => warn("batch", e)); } catch (error) { warn("batch", error); } });
    const removeBtn = addBatch("Remove from collection", (list) => { if (state.collection) deps.removeFromCollection(list.map((i) => i.key), state.collection); });
    removeBtn.hidden = true;
    const clearBtn = addBatch("Clear", () => { selected = new Set(); syncSelection(); });
    clearBtn.classList?.add("plexus-rb-chip--quiet");
    const list = mk("div", "plexus-rb-list");
    list.setAttribute?.("role", "list");
    const empty = mk("div", "plexus-rb-empty");
    const more = mk("button", "plexus-rb-more", "Show more");
    more.type = "button";
    more.hidden = true;
    const crumb = mk("div", "plexus-rb-crumb");
    crumb.hidden = true;
    const back = mk("button", "plexus-rb-chip plexus-rb-back", `‹ ${spec.title}`);
    back.type = "button";
    back.title = `Back to ${spec.title.toLowerCase()} (Left arrow)`;
    const crumbName = mk("span", "plexus-rb-crumb-name");
    crumb.append(back, crumbName);
    on(back, "click", (e) => { e.stopPropagation?.(); leaveDrill({ focus: true }); });
    const drawerEl = mk("div", "plexus-rb-drawer");
    drawerEl.hidden = true;
    const drawerHead = mk("div", "plexus-rb-drawer-head");
    const drawerTitle = mk("span", "plexus-rb-drawer-title");
    const drawerClose = mk("button", "plexus-rb-act plexus-rb-drawer-close", "×");
    drawerClose.type = "button";
    drawerClose.title = "Close frames pane";
    drawerClose.setAttribute?.("aria-label", "Close frames pane");
    on(drawerClose, "click", (e) => { e.stopPropagation?.(); closeDrawer(); });
    drawerHead.append(drawerTitle, drawerClose);
    const drawerList = mk("div", "plexus-rb-drawer-list");
    const drawerEmpty = mk("div", "plexus-rb-empty plexus-rb-drawer-empty");
    drawerEmpty.hidden = true;
    drawerEl.append(drawerHead, drawerList, drawerEmpty);
    container.append(topSlot, bar, crumb, kindRow, chips, slot, batch, list, empty, more, drawerEl);
    syncView(sessionView);
    viewSubs.add(syncView);
    removers.push(() => viewSubs.delete(syncView));
    on(viewBtn, "click", () => setSessionViewMode(sessionView === "list" ? "grid" : "list"));
    ui = { container, search, favChip, coll, delColl, slot, batch, batchCount, removeBtn, rowBtn, list, empty, more, crumb, crumbName, drawer: drawerEl, drawerTitle, drawerList, drawerEmpty, syncSearch: () => { search.placeholder = placeholderText(); if (searchMenuOpen) renderSearchMenu(); } };
    if (spec.virtual) {
      const scheduleVirtualPaint = () => {
        if (!alive || scrollFrame != null) return;
        const raf = doc.defaultView?.requestAnimationFrame;
        if (typeof raf === "function") {
          scrollFrame = raf(() => { scrollFrame = null; if (alive) paint({ recompute: false }); });
        } else {
          paint({ recompute: false });
        }
      };
      on(container, "scroll", scheduleVirtualPaint, { passive: true });
      const RO = doc.defaultView?.ResizeObserver;
      if (typeof RO === "function") {
        try {
          resizeObs = new RO(() => scheduleVirtualPaint());
          resizeObs.observe(container);
        } catch { resizeObs = null; }
      }
    }

    const IO = doc.defaultView?.IntersectionObserver;
    if (typeof IO === "function") {
      try {
        observer = new IO((entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            for (const rec of nodes.values()) {
              if (rec.node === entry.target) { observer.unobserve(entry.target); loadThumb(rec); break; }
            }
          }
        }, { root: container, rootMargin: "120px" });
      } catch (error) { warn("observer", error); observer = null; }
    }

    const flushSearch = () => {
      if (searchTimer != null) {
        try { (doc.defaultView?.clearTimeout ?? clearTimeout)(searchTimer); } catch { /* gone */ }
        searchTimer = null;
      }
    };
    on(search, "input", () => {
      state.query = search.value;
      state.shown = LIST_CAP;
      flushSearch();
      if (spec.onQueryChange?.(state.query) === "reload") { reload({ force: true }); return; }
      if (items.length > DEBOUNCE_THRESHOLD) {
        const setT = doc.defaultView?.setTimeout ?? setTimeout;
        searchTimer = setT(() => { searchTimer = null; if (alive) paint(); }, SEARCH_DEBOUNCE_MS);
        return;
      }
      paint();
    });
    on(favChip, "click", () => { state.favouritesOnly = !state.favouritesOnly; setPressed(favChip, state.favouritesOnly); state.shown = LIST_CAP; paint(); });
    on(coll, "change", () => { state.collection = coll.value; delColl.hidden = !state.collection; state.shown = LIST_CAP; paint(); });
    on(delColl, "click", () => { if (state.collection) deps.deleteCollection(state.collection); });
    on(more, "click", () => { state.shown += MORE_STEP; paint(); });
    // Tiles in the first grid row: arrows up and down move by one row. Without layout (or in a list) a row is one tile.
    const columns = () => {
      if (sessionView === "list") return 1;
      if (lastWindow?.columns) return lastWindow.columns;
      const recs = visible.map((it) => nodes.get(it.key)).filter(Boolean);
      const top = recs[0]?.node?.offsetTop;
      if (!Number.isFinite(top)) return 1;
      let n = 0;
      for (const rec of recs) { if (rec.node.offsetTop !== top) break; n += 1; }
      return Math.max(1, n);
    };
    on(search, "keydown", (e) => {
      if (e.key === "Enter" && searchTimer != null) { flushSearch(); paint(); return; }
      if (e.key !== "ArrowDown" || e.isComposing) return;
      const first = focusables()[0];
      if (!first) return;
      e.preventDefault?.();
      first.focus?.();
    });
    on(list, "keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
        const hit = visible.map((it) => nodes.get(it.key)).find((rec) => rec && !rec.more && rec.node.querySelector?.(".plexus-rb-main") === e.target);
        if (hit && spec.onInsert && (spec.canInsert?.(hit.item) ?? true)) {
          e.preventDefault?.();
          insertItems(selected.has(hit.item.key) && selected.size > 1 ? byKeys([...selected]) : [hit.item]);
        }
        return;
      }
      if ((e.key === "i" || e.key === "I") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const rec = visible.map((it) => nodes.get(it.key)).find((r) => r && !r.more && r.node.querySelector?.(".plexus-rb-main") === e.target);
        if (rec && deps.resourceInfo) { e.preventDefault?.(); showInfo(rec); return; }
      }
      if (String(e.key ?? "").length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) { ui.search.focus?.(); return; }
      // Right opens a tile's insides and Left comes back: always in a list, with Alt in a grid (where they move).
      const drillKey = (sessionView === "list" || e.altKey) && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (drillKey && e.key === "ArrowRight") {
        const rec = visible.map((it) => nodes.get(it.key)).find((r) => r && !r.more && r.node.querySelector?.(".plexus-rb-main") === e.target);
        if (rec && !drill && canDrill(rec.item)) { e.preventDefault?.(); enterDrill(rec.item, { focus: true }); return; }
      }
      if (drill && ((drillKey && e.key === "ArrowLeft") || e.key === "Backspace")) { e.preventDefault?.(); leaveDrill({ focus: true }); return; }
      if (!ARROWS.has(e.key)) return;
      const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : (e.key === "ArrowDown" ? 1 : -1) * columns();
      if (spec.virtual && lastWindow && matched.length) {
        const hit = visible.find((it) => {
          const rec = nodes.get(it.key);
          return rec && (rec.more ? rec.node : rec.node.querySelector?.(".plexus-rb-main")) === e.target;
        });
        if (!hit) return;
        const absAt = matched.indexOf(hit);
        if (absAt < 0) return;
        e.preventDefault?.();
        if (absAt + step < 0 && e.key === "ArrowUp") { ui.search.focus?.(); return; }
        const nextIdx = Math.max(0, Math.min(matched.length - 1, absAt + step));
        const nextItem = matched[nextIdx];
        if (!nodes.has(nextItem.key) && lastWindow.rowHeight > 0) {
          const nextRow = Math.floor(nextIdx / lastWindow.columns);
          const listTop = Number.isFinite(ui.list.offsetTop) ? ui.list.offsetTop : 0;
          try { container.scrollTop = listTop + nextRow * lastWindow.rowHeight; } catch { /* ignore */ }
          paint();
        }
        const targetRec = nodes.get(nextItem.key);
        const focusEl = targetRec ? (targetRec.more ? targetRec.node : targetRec.node.querySelector?.(".plexus-rb-main")) : null;
        focusEl?.focus?.();
        return;
      }
      const tiles = focusables();
      const at = tiles.indexOf(e.target);
      if (at < 0) return;
      e.preventDefault?.();
      if (at + step < 0 && e.key === "ArrowUp") { ui.search.focus?.(); return; }
      tiles[Math.max(0, Math.min(tiles.length - 1, at + step))]?.focus?.();
    });
    on(container, "pointerenter", () => reload());

    syncCollections();
    unsubscribe = store.subscribe(() => { syncCollections(); paint(); });
    try {
      const offTop = spec.topControls?.(topSlot, { reload: () => reload({ force: true }), repaint: () => paint(), state, on });
      if (typeof offTop === "function") removers.push(offTop);
    } catch (error) { warn("topControls", error); }
    try {
      const offCtrl = spec.controls?.(slot, { reload: () => reload({ force: true }), repaint: () => paint(), state, on });
      if (typeof offCtrl === "function") removers.push(offCtrl);
    } catch (error) { warn("controls", error); }
    reload({ force: true });
  };

  const dispose = () => {
    alive = false;
    loadToken += 1;
    try { infoHandle?.close(); } catch { /* already gone */ }
    infoHandle = null;
    for (const off of removers.splice(0)) off();
    try { observer?.disconnect?.(); } catch { /* already gone */ }
    observer = null;
    try { resizeObs?.disconnect?.(); } catch { /* already gone */ }
    resizeObs = null;
    if (scrollFrame != null) {
      try { doc.defaultView?.cancelAnimationFrame?.(scrollFrame); } catch { /* ignore */ }
      scrollFrame = null;
    }
    if (searchTimer != null) {
      try { (doc.defaultView?.clearTimeout ?? clearTimeout)(searchTimer); } catch { /* ignore */ }
      searchTimer = null;
    }
    lastWindow = null;
    matched = [];
    favSet = new Set();
    try { unsubscribe?.(); } catch { /* already gone */ }
    unsubscribe = null;
    nodes = new Map();
    drill = null;
    drillToken += 1;
    drawer = null;
    drawerToken += 1;
    items = [];
    selected = new Set();
    ui = null;
  };

  return {
    id: spec.id,
    title: spec.title,
    render,
    dispose,
    onShow: () => reload(),
    refresh: () => reload({ force: true }),
    // Test and pack hooks: the current state, without touching the DOM.
    peek: () => ({ items, visible, selected: [...selected], state: { ...state }, drilled: drill ? drill.item.key : null, drawer: drawer ? { key: drawer.item.key, count: drawer.items.length } : null }),
    drillInto: (key) => { const item = items.find((i) => i.key === key); if (item) enterDrill(item); },
    drillOut: () => leaveDrill(),
    openDrawerFor: (key) => { const item = items.find((i) => i.key === key); if (item) openDrawer(item); },
    closeDrawer: () => closeDrawer(),
    focusSearch: () => { try { ui?.search?.focus?.(); ui?.search?.select?.(); } catch { /* detached */ } },
    repaint: () => { if (alive && ui) paint(); },
    syncSearch: () => { if (alive && ui) ui.syncSearch?.(); },
  };
}
