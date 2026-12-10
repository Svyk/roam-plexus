// Pages and blocks for a drawing: the Pages tab of Browse (search pages, blocks and daily pages, or Strata when it is
// installed, and place the hits as embed cards or link text), "Bring in pages and blocks…", and "Add pages it links to"
// / "Add pages that link here" on a selected page or block embed. Pure logic: src/model/page-search.js.
// The graph is only read, except that a daily page that does not exist yet is created when it is embedded, the way
// the Embed… command does it.
import { parseNaturalDate } from "../model/dates.js";
import { isRoamCard } from "../model/embed-tools.js";
import { parseEmbedRef } from "../model/embeds.js";
import { pageLinkText } from "../model/link-tools.js";
import { chooseNeighbours, presentUids } from "../model/neighbours.js";
import {
  BLOCK_DETAILS_QUERY, DEBOUNCE_MS, LINKED_CAP, LINKS_IN, LINKS_OUT_BLOCK, LINKS_OUT_CHILDREN, LINKS_OUT_PAGE, PAGE_CHIPS,
  PER_KIND, RECENT_QUERY, RECENT_TTL_MS, ROW_INFO, STRATA_LIMIT, allChips, blockContext, blockLinkText, createSearcher,
  dailyUid, embedCard, findEmbedded, linkedElements, linkedPages, recentRows, searchRows, strataRows, withLinked,
} from "../model/page-search.js";
import { KINDS, placeInRow, unionBBox, viewPatch } from "../model/resource-tools.js";
import { sceneToViewport } from "../model/scene.js";
import { uiIconSvg } from "../model/ui-icons.js";
import { strataAvailable, strataSearch } from "../host/strata.js";
import { pulseRing } from "../view/pulse-ring.js";
import { sidePanelHandle } from "../view/side-panel.js";

export const id = "pages";
export const group = "Embeds";

// No `max`: a max that fits would rank these rows above the embed rows of the selection list. The run asks for one.
const WHEN_ONE_CARD = { min: 1, types: ["rectangle"], match: isRoamCard };
const BROWSE_ID = "pack.browser.browse";
const controllers = new WeakMap();
// The Strata toggle, remembered for the session.
const session = { strata: false };

const warn = (what, error) => console.warn(`[plexus] pages ${what} failed`, error);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Every tile under `root` with the class is-selected, by data-key.
function selectedKeys(root) {
  const out = [];
  const walk = (node) => {
    for (const child of Array.from(node?.children ?? [])) {
      const key = child.getAttribute?.("data-key");
      if (key && String(child.className ?? "").split(/\s+/).includes("is-selected")) out.push(key);
      walk(child);
    }
  };
  walk(root);
  return out;
}

// The data-key of the tile that holds `target`, looking no higher than `root`.
function tileOf(target, root) {
  for (let n = target; n && n !== root; n = n.parentNode) if (n.getAttribute?.("data-key")) return n;
  return null;
}
const tileKey = (target, root) => tileOf(target, root)?.getAttribute?.("data-key") ?? null;

function controller(env) {
  const known = controllers.get(env);
  if (known) return known;

  let recent = { at: 0, rows: [] };
  let ring = null;
  const views = new Set();
  const lists = new WeakSet();

  // ---- reading the graph
  const today = () => {
    const now = new Date();
    let title = "";
    try { title = env.api?.util?.dateToPageTitle?.(now) || ""; } catch { title = ""; }
    return title ? { title, uid: dailyUid(now) } : null;
  };

  const recentList = (kinds) => {
    if (Date.now() - recent.at > RECENT_TTL_MS) {
      let rows = [];
      try { rows = env.api?.data?.q?.(RECENT_QUERY) ?? []; } catch (error) { warn("recent pages", error); rows = []; }
      recent = { at: Date.now(), rows: Array.isArray(rows) ? rows : [] };
    }
    return recentRows(recent.rows, { kinds, today: today() });
  };

  const blockDetails = (uids) => {
    const by = new Map();
    if (!uids.length) return by;
    try {
      for (const row of env.api?.data?.q?.(BLOCK_DETAILS_QUERY, uids) ?? []) {
        const pulled = Array.isArray(row) ? row[0] : row;
        const uid = pulled?.[":block/uid"];
        if (typeof uid === "string") by.set(uid, blockContext(pulled));
      }
    } catch (error) { warn("block details", error); }
    return by;
  };

  const roamSearch = async ({ query, kinds }) => {
    const search = env.api?.data?.async?.search;
    if (typeof search !== "function") return { items: [], error: "Search is not available here." };
    const call = (opts) => Promise.resolve(search.call(env.api.data.async, { "search-str": query, limit: PER_KIND, ...opts }));
    const [pageRes, blockRes] = await Promise.all([
      kinds.has("pages") || kinds.has("days") ? call({ "search-pages": true, "search-blocks": false }) : [],
      kinds.has("blocks") ? call({ "search-pages": false, "search-blocks": true, "hide-code-blocks": true }) : [],
    ]);
    const pages = (pageRes ?? []).map((r) => ({ uid: r?.[":block/uid"] ?? r?.uid, title: r?.[":node/title"] ?? r?.title }));
    const found = (blockRes ?? []).map((r) => ({ uid: r?.[":block/uid"] ?? r?.uid, string: r?.[":block/string"] ?? r?.string ?? "" })).filter((b) => typeof b.uid === "string");
    const details = blockDetails(found.map((b) => b.uid));
    const blocks = found.map((b) => ({ ...b, ...(details.get(b.uid) ?? { pageTitle: "", path: [], refs: new Map() }) }));
    let date = null;
    if (kinds.has("days")) {
      const d = parseNaturalDate(query, new Date());
      try {
        const title = d ? env.api?.util?.dateToPageTitle?.(d) : "";
        if (title) date = { title, uid: dailyUid(d) };
      } catch (error) { warn("date row", error); }
    }
    return { items: searchRows({ query, pages, blocks, date, kinds }) };
  };

  const runSearch = async ({ query, kinds, strata }) => {
    if (strata) return strataRows(await strataSearch(env.win, query, STRATA_LIMIT), { kinds });
    return roamSearch({ query, kinds });
  };

  // ---- the canvas
  const pageExists = (item) => {
    try {
      if (typeof env.host?.pageUidByTitle === "function") return !!env.host.pageUidByTitle(item.title);
      return !!env.api?.data?.pull?.("[:node/title]", [":block/uid", item.uid])?.[":node/title"];
    } catch { return true; }
  };

  const pulse = (ed, els) => {
    const box = unionBBox(els.map((el) => [el.x, el.y, el.x + el.width, el.y + el.height]));
    if (!box) return;
    let st = ed.app?.state ?? {};
    const a = sceneToViewport({ x: box[0], y: box[1], appState: st });
    const b = sceneToViewport({ x: box[2], y: box[3], appState: st });
    const left = Number(st.offsetLeft) || 0;
    const top = Number(st.offsetTop) || 0;
    const inside = a.x >= left && a.y >= top && b.x <= left + (Number(st.width) || 0) && b.y <= top + (Number(st.height) || 0);
    if (!inside) {
      const patch = viewPatch(st, box, { mode: "keep" });
      if (patch) { env.setAppState(ed, patch); st = { ...st, ...patch }; }
    }
    if (env.scripted?.()) return;
    const p = sceneToViewport({ x: box[0], y: box[1], appState: st });
    const q = sceneToViewport({ x: box[2], y: box[3], appState: st });
    ring?.();
    ring = pulseRing({ doc: env.doc, rect: { left: p.x, top: p.y, width: q.x - p.x, height: q.y - p.y } });
  };

  const insert = async (items, at = null) => {
    const ed = env.need();
    if (!ed) return;
    const list = [];
    const keys = new Set();
    for (const item of items ?? []) {
      if (!item || (item.kind !== "page" && item.kind !== "block") || keys.has(item.key)) continue;
      keys.add(item.key);
      list.push(item);
    }
    if (!list.length) return;
    const live = env.live(ed.app);
    const already = [];
    const fresh = [];
    for (const item of list) {
      const el = findEmbedded(live, item);
      if (el) already.push(el); else fresh.push(item);
    }
    if (!fresh.length) {
      env.select(ed, already.map((el) => el.id));
      pulse(ed, already);
      env.toast(already.length === 1 ? "Already on the canvas" : `All ${already.length} are already on the canvas`);
      return;
    }
    for (const item of fresh) {
      if (!item.daily || pageExists(item)) continue;
      try { await env.host?.ensurePage?.(item.title); } catch (error) {
        warn("daily page", error);
        env.toast("Could not create that daily page", { kind: "error" });
        return;
      }
    }
    if (env.editor()?.app !== ed.app) { env.toast("Drawing closed"); return; }
    const settings = env.settings?.() ?? {};
    const elements = placeInRow(fresh.map((item) => embedCard(item, settings)), at ?? env.center(ed.app));
    if (!elements.length) { env.toast("Could not place that"); return; }
    if (env.insert(ed, fresh.length === 1 ? "Embed" : "Embed pages and blocks", elements) === false) return;
    if (already.length) env.toast(`Skipped ${plural(already.length, "row")} already on the canvas`);
  };

  const insertLinks = (items, at = null) => {
    const ed = env.need();
    if (!ed) return;
    const groups = [];
    for (const item of items ?? []) {
      const el = item?.kind === "page"
        ? pageLinkText({ title: item.title, center: { x: 0, y: 0 }, measure: env.measure, newId: env.newId })
        : item?.kind === "block" ? blockLinkText({ uid: item.uid, measure: env.measure, newId: env.newId }) : null;
      if (el) groups.push([el]);
    }
    const elements = placeInRow(groups, at ?? env.center(ed.app));
    if (!elements.length) { env.toast("Could not place that"); return; }
    env.insert(ed, groups.length === 1 ? "Insert link text" : "Insert link texts", elements);
  };

  const open = (item, sidebar = false) => {
    const ui = env.api?.ui;
    try {
      if (item.kind === "page") {
        const uid = env.host?.pageUidByTitle?.(item.title) || "";
        if (sidebar) {
          if (!uid) { env.toast("That page does not exist yet"); return; }
          ui.rightSidebar.addWindow({ window: { type: "outline", "block-uid": uid } });
        } else ui.mainWindow.openPage({ page: { title: item.title } });
      } else if (sidebar) ui.rightSidebar.addWindow({ window: { type: "block", "block-uid": item.uid } });
      else ui.mainWindow.openBlock({ block: { uid: item.uid } });
    } catch (error) {
      warn("open", error);
      env.toast(item.kind === "page" ? "Could not open that page" : "Could not open that block", { kind: "error" });
    }
  };

  const menu = (item) => (item?.kind === "page" || item?.kind === "block" ? [
    { id: "pages-link", label: "Insert as link", run: (it) => insertLinks([it]) },
    { id: "pages-open", label: "Open", run: (it) => open(it, false) },
    { id: "pages-sidebar", label: "Open in sidebar", run: (it) => open(it, true) },
  ] : []);

  // Keys and double-click on a list of rows: Alt+Enter inserts link text, double-click inserts the embed. With no
  // drawing open (the panel by Roam's main window) both are left to the panel, which inserts into the block.
  const hookList = (container, itemOf) => {
    if (!container?.addEventListener || lists.has(container)) return;
    lists.add(container);
    const pick = (target) => {
      const key = tileKey(target, container);
      const item = key ? itemOf(key) : null;
      if (!item) return [];
      const keys = selectedKeys(container);
      return keys.length > 1 && keys.includes(key) ? keys.map(itemOf).filter(Boolean) : [item];
    };
    container.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || !e.altKey || e.metaKey || e.ctrlKey || e.isComposing || !env.editor?.()) return;
      const list = pick(e.target);
      if (!list.length) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      insertLinks(list);
    }, true);
    container.addEventListener("dblclick", (e) => {
      const list = pick(e.target);
      if (!list.length) return;
      if (!env.editor?.()) {
        // The tile's own insert button: it inserts the selection when the tile is part of it.
        const button = tileOf(e.target, container)?.querySelector?.(".plexus-rb-insert");
        if (button) { e.preventDefault?.(); button.click?.(); }
        return;
      }
      e.preventDefault?.();
      Promise.resolve(insert(list)).catch((error) => warn("insert", error));
    });
  };

  const focusSearch = () => {
    for (const v of views) {
      if (!v.search) continue;
      try { v.search.focus?.(); return true; } catch { /* detached */ }
    }
    return false;
  };

  const dispose = () => {
    ring?.();
    ring = null;
    for (const v of views) v.searcher.cancel();
    views.clear();
    controllers.delete(env);
  };

  const made = { insert, insertLinks, open, menu, hookList, runSearch, recentList, focusSearch, views, dispose };
  controllers.set(env, made);
  return made;
}

const iconThumb = (item) => ({ markup: uiIconSvg(item?.icon ?? ROW_INFO.page.icon, { size: 24 }) });

// The Pages tab of Browse, as a createResourceTab spec. browser.js adds it after All.
export function pagesTab(env, deps = {}) {
  const c = controller(env);
  const view = { kinds: allChips(), state: null, reload: null, search: null, rows: new Map(), searcher: null };
  view.searcher = createSearcher({ run: (args) => c.runSearch(args), onUpdate: () => view.reload?.(), delay: DEBOUNCE_MS });
  c.views.add(view);

  const remember = (items) => {
    view.rows = new Map(items.map((i) => [i.key, i]));
    return items;
  };

  const rows = (query) => {
    const q = String(query ?? "").trim();
    const state = view.state;
    if (!q) {
      if (state) state.pending = 0;
      return remember(c.recentList(view.kinds));
    }
    const strata = session.strata && strataAvailable(env.win);
    const key = `${strata ? "strata" : "roam"}|${[...view.kinds].sort().join(",")}|${q.toLowerCase()}`;
    const got = view.searcher.get(key, { query: q, kinds: new Set(view.kinds), strata });
    if (state) {
      state.pending = got.pending ? 1 : 0;
      if (got.error) state.error = got.error;
    }
    return remember(got.items);
  };

  const chip = (doc, label, pressed) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "plexus-rb-chip";
    b.textContent = label;
    b.setAttribute?.("aria-pressed", pressed ? "true" : "false");
    if (pressed) b.classList?.add("is-on");
    return b;
  };
  const press = (b, on) => {
    b.setAttribute?.("aria-pressed", on ? "true" : "false");
    try { on ? b.classList?.add("is-on") : b.classList?.remove("is-on"); } catch { /* detached */ }
  };

  return {
    id: "pages", title: "Pages", placeholder: "Search pages, blocks and days", insertLabel: "Insert on this canvas",
    empty: () => "No pages yet.",
    // The loaded list is the current answer, so multi-select, drag and the batch bar see the rows on screen.
    load(state) {
      view.state = state;
      return rows(state?.query);
    },
    search: (_items, query) => rows(query),
    thumb: iconThumb,
    onActivate: () => undefined,
    onInsert: (items) => c.insert(items),
    onDrop: (items, at) => c.insert(items, at),
    menu: (item) => c.menu(item),
    controls(slot, { reload, state }) {
      const doc = deps.doc ?? env.doc;
      view.reload = reload;
      view.state = state ?? view.state;
      const row = doc.createElement("div");
      row.className = "plexus-rb-kinds plexus-pg-chips";
      for (const k of PAGE_CHIPS) {
        const b = chip(doc, k.label, view.kinds.has(k.id));
        b.title = `Show ${k.label.toLowerCase()}`;
        b.addEventListener("click", () => {
          if (view.kinds.has(k.id)) {
            if (view.kinds.size === 1) return;
            view.kinds.delete(k.id);
          } else view.kinds.add(k.id);
          press(b, view.kinds.has(k.id));
          reload();
        });
        row.append(b);
      }
      if (strataAvailable(env.win)) {
        const b = chip(doc, "Strata", session.strata);
        b.className = `${b.className} plexus-pg-strata`;
        b.title = "Search with Strata";
        b.addEventListener("click", () => {
          session.strata = !session.strata;
          press(b, session.strata);
          reload();
        });
        row.append(b);
      }
      slot.append(row);
      const container = slot.parentNode;
      view.search = container?.querySelector?.(".plexus-rb-search") ?? null;
      c.hookList(container, (key) => view.rows.get(key) ?? null);
    },
  };
}

// What the All tab needs for page and block rows: they join the list only while the box has text and every type is on.
export function pagesAll(env) {
  const c = controller(env);
  const view = { kinds: allChips(), reload: null, search: null, rows: new Map(), searcher: null };
  view.searcher = createSearcher({ run: (args) => c.runSearch(args), onUpdate: () => view.reload?.(), delay: DEBOUNCE_MS });
  c.views.add(view);
  const answer = (query) => {
    const q = String(query ?? "").trim();
    return q ? view.searcher.get(`roam|${q.toLowerCase()}`, { query: q, kinds: allChips(), strata: false }).items : [];
  };
  return {
    // A part of the All list, so multi-select and the batch bar know the page and block rows on screen.
    part: (state) => ({ kind: "page", load: () => answer(state?.query) }),
    compose(base, { query = "", kinds = null, filter = null } = {}) {
      const every = !(kinds instanceof Set) || kinds.size === KINDS.length;
      if (!String(query ?? "").trim() || !every) { view.rows = new Map(); return base; }
      const items = answer(query);
      const extra = filter ? filter(items) : items;
      view.rows = new Map(extra.map((i) => [i.key, i]));
      return { ...base, items: [...(base?.items ?? []), ...extra] };
    },
    controls(slot, { reload }) {
      view.reload = reload;
      c.hookList(slot.parentNode, (key) => view.rows.get(key) ?? null);
    },
    thumb: iconThumb,
  };
}

// ---- commands
async function bringIn(env) {
  if (env.scripted?.()) return { ok: false, code: "INTERACTIVE", error: "Browse opens from the command list, not in a scripted run" };
  let handle = sidePanelHandle();
  if (!handle?.isOpen?.() || handle.doc !== env.doc || !handle.tabIds?.().includes("pages")) {
    const row = env.commands().find((r) => r.id === BROWSE_ID);
    if (!row) { env.toast("Browse is not available"); return undefined; }
    await row.run({});
    handle = sidePanelHandle();
  }
  if (!handle?.show?.("pages")) { env.toast("Could not open Browse"); return undefined; }
  controller(env).focusSearch();
  return undefined;
}

function linked(env, direction) {
  return () => {
    const ed = env.need();
    if (!ed) return;
    const cards = env.selected(ed.app, { groups: false, boundText: false }).filter(isRoamCard);
    if (cards.length !== 1) { env.toast("Select one page or block embed"); return; }
    const [card] = cards;
    if (card.locked) { env.toast("That embed is locked"); return; }
    const ref = parseEmbedRef(card.customData.plexus.embed);
    let uid = null;
    try { uid = ref.kind === "block" ? ref.uid : env.host?.pageUidByTitle?.(ref.title) ?? null; } catch { uid = null; }
    if (!uid) { env.toast("That page is not in the graph yet"); return; }
    let rows = [];
    try {
      const q = (query) => env.api?.data?.q?.(query, uid) ?? [];
      if (direction === "in") rows = q(LINKS_IN);
      else if (ref.kind === "page") rows = q(LINKS_OUT_PAGE);
      else rows = [...q(LINKS_OUT_BLOCK), ...q(LINKS_OUT_CHILDREN)];
    } catch (error) {
      warn("linked pages", error);
      env.toast("Could not read the links", { kind: "error" });
      return;
    }
    const ranked = linkedPages(rows, { skip: [uid] });
    if (!ranked.length) { env.toast(direction === "in" ? "No pages link here" : "It links to no pages"); return; }
    const present = presentUids(env.live(ed.app), (title) => { try { return env.host?.pageUidByTitle?.(title) ?? null; } catch { return null; } });
    const { picked, total } = chooseNeighbours(ranked, present, LINKED_CAP);
    if (!picked.length) { env.toast("Those pages are already on the canvas"); return; }
    const made = linkedElements({ source: card, pages: picked, direction, newId: env.newId, settings: env.settings?.() ?? {} });
    if (!made.elements.length) return;
    const label = direction === "in" ? "Add pages that link here" : "Add pages it links to";
    const ok = env.apply(ed, label, (current) => withLinked(current, made.elements, card.id), { select: made.cards.map((el) => el.id) });
    if (ok !== false && total > picked.length) env.toast(`Added ${picked.length} pages, ${total - picked.length} more left out`);
  };
}

export function setup(env) {
  return () => { controllers.get(env)?.dispose(); };
}

export function commands(env) {
  return [
    {
      id: "bring-in", label: "Bring in pages and blocks…", keywords: ["browse", "search", "page", "block", "embed", "daily", "strata", "insert"],
      when: "any", interactive: true, hint: "Opens Browse on Pages with the search box ready", run: () => bringIn(env),
    },
    {
      id: "links-out", label: "Add pages it links to", keywords: ["linked", "references", "refs", "outgoing", "neighbours", "expand", "graph"],
      when: WHEN_ONE_CARD, hint: "Adds the pages this embed links to, with arrows", run: linked(env, "out"),
    },
    {
      id: "links-in", label: "Add pages that link here", keywords: ["backlinks", "linked references", "incoming", "neighbours", "expand", "graph"],
      when: WHEN_ONE_CARD, hint: "Adds the pages that link to this embed, with arrows", run: linked(env, "in"),
    },
  ];
}
