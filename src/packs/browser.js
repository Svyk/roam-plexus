// Browse pack: a side panel next to the open drawing. The All tab searches every type at once; the type tabs list
// the drawings in the graph, the frames and images of this drawing, the icon set, and the shape library with the
// thinking frameworks. Tiles can be dragged onto the canvas. Favourites and collections live in localStorage under
// one key (plexus.resources.v1). The graph is written only by the library menu entries (move, copy, remove, rename),
// which change the pages under Plexus/Libraries/.
// The panel shell is src/view/side-panel.js (other features add tabs with registerPanelTab); the list is
// src/view/resource-browser.js; the pure logic is src/model/resource-tools.js.
import { makeEmbedAnchor } from "../model/embeds.js";
import { FRAMEWORKS, GROUPS } from "../model/framework-catalog.js";
import { buildFramework, placeFramework, translateElements } from "../model/framework-layouts.js";
import { iconSvg } from "../model/icon-set.js";
import { libraryPages, panelHooks } from "../host/library-pages.js";
import { asOwn } from "../host/library-watch.js";
import { instantiateItem } from "../model/library-tools.js";
import { DEVICE, DEVICE_GROUP, DEVICE_LABEL, GRAPH_GROUP, SYNCED_NOTE, libraryTitle, planTransfer, transferMessage } from "../model/library-store.js";
import { uiIconSvg } from "../model/ui-icons.js";
import { resourceInfo } from "../model/resource-info.js";
import {
  RULES, STORE_KEY, TAB_IDS, addCollection, addToCollection, createLoadQueue, createLru, createStoreBinding, deleteCollection,
  discoveryQuery, drawingItems, dropScenePoint, frameItems, frameworkRows, iconItems, imageItems, libraryRows, mapDrawingRows,
  mergeResults, miniShapes, pageShapeRows, placeInRow, removeFromCollection, renameLibraryItem, searchIconItems, unionBBox, viewPatch,
  withLibraryLabel,
} from "../model/resource-tools.js";
import { liveElements } from "../model/scene.js";
import { svgToElements } from "../model/svg-to-elements.js";
import { pagesAll, pagesTab } from "./pages.js";
import { createResourceTab } from "../view/resource-browser.js";
import { closeSidePanel, openSidePanel, registerPanelTab, sidePanelHandle } from "../view/side-panel.js";

export const id = "browser";
export const group = "Browse";

const DEFAULT_COLOR = "#1e1e1e";
const ICON_SIZE = 96;
const LIBRARY_WAIT_MS = 1500;
const controllers = new WeakMap();
let lastTab = "all";
let libraryChoice = DEVICE;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const strokeColor = (ed) => {
  const c = ed?.app?.state?.currentItemStrokeColor;
  return typeof c === "string" && c && c !== "transparent" ? c : DEFAULT_COLOR;
};
const filesOf = (ed) => ed?.app?.files ?? ed?.app?.getFiles?.() ?? {};
const libraryHolder = (app) => [app, app?.library, app?.api].find((h) => typeof h?.updateLibrary === "function") ?? null;

function controller(env) {
  const known = controllers.get(env);
  if (known) return known;

  let storage = null;
  try { storage = env.win?.localStorage ?? null; } catch { storage = null; }
  const store = createStoreBinding({ storage, key: STORE_KEY });
  const queue = createLoadQueue();
  const thumbCache = createLru(400);
  const urls = new Set();
  const where = { rule: "graph", tag: "" };
  const unregister = [];
  let drag = null;
  let chooser = null;
  let libWatch = null;
  let offWritten = null;
  const groupName = (gid) => GROUPS.find((g) => g.id === gid)?.name ?? "";

  const objectUrl = (blob) => {
    const U = env.win?.URL ?? globalThis.URL;
    if (!U?.createObjectURL) return null;
    const url = U.createObjectURL(blob);
    urls.add(url);
    return url;
  };

  // ---- reading the drawing
  const goTo = (ed, items, mode) => {
    const patch = viewPatch(ed.app.state, unionBBox(items.map((i) => i.bbox)), { mode });
    env.select(ed, items.map((i) => i.id));
    if (patch) env.setAppState(ed, patch);
  };

  const chooseCollection = async (keys) => {
    const names = store.read().collections.map((c) => c.name);
    const picked = await env.pick({ title: "Add to collection", items: [...names.map((n) => ({ id: `c:${n}`, label: n })), { id: "new", label: "New collection…" }] });
    if (!picked) return false;
    let name = picked.id.slice(2);
    if (picked.id === "new") {
      const values = await env.form({ title: "New collection", submitLabel: "Create", fields: [{ key: "name", type: "text", label: "Name", value: "" }] });
      if (!values) return false;
      const made = addCollection(store.read(), values.name);
      if (made.error) { env.toast(made.error); return false; }
      store.write(made.store);
      name = made.name;
    }
    store.update((s) => addToCollection(s, name, keys));
    env.toast(`Added ${plural(keys.length, "item")} to ${name}`);
    return true;
  };

  const deleteNamed = async (name) => {
    const picked = await env.pick({ title: `Delete “${name}”?`, items: [{ id: "yes", label: "Delete collection" }, { id: "no", label: "Keep it" }] });
    if (picked?.id !== "yes") return;
    store.update((s) => deleteCollection(s, name));
    env.toast("Collection deleted");
  };

  const removeNamed = (keys, name) => {
    store.update((s) => removeFromCollection(s, name, keys));
    env.toast(`Removed ${plural(keys.length, "item")} from ${name}`);
  };

  // ---- inserting
  const insertDrawings = (list, at = null) => {
    const ed = env.need();
    if (!ed) return;
    const usable = list.filter((i) => i.id !== ed.drawingUid);
    if (!usable.length) { env.toast("That is the drawing you are in"); return; }
    const c = at ?? env.center(ed.app);
    let elements;
    if (usable.length === 1) {
      elements = makeEmbedAnchor({ ref: `((${usable[0].id}))`, label: usable[0].name, x: c.x - 240, y: c.y - 180, width: 480, height: 360 });
    } else {
      elements = placeInRow(usable.map((i) => makeEmbedAnchor({ ref: `((${i.id}))`, label: i.name, x: 0, y: 0, width: 360, height: 240 })), c);
    }
    if (!elements.length) return;
    env.insert(ed, usable.length === 1 ? "Insert drawing" : "Insert drawings", elements);
  };

  const insertIcons = (list, at = null) => {
    const ed = env.need();
    if (!ed) return;
    const color = strokeColor(ed);
    const groups = [];
    for (const item of list) {
      const out = svgToElements(iconSvg(item.icon, { color }), { size: ICON_SIZE, center: [0, 0], newId: env.newId, groupId: env.newId(), currentColor: color });
      if (!out.error && out.elements.length) groups.push(out.elements);
    }
    const elements = placeInRow(groups, at ?? env.center(ed.app));
    if (!elements.length) { env.toast("Could not place that icon"); return; }
    env.insert(ed, list.length === 1 ? "Insert icon" : "Insert icons", elements);
  };

  const pages = () => libraryPages(env);
  // The elements of a library tile: a page shape reads its drawing, a device shape carries them.
  const shapeElements = (item) => (item.source === "page" ? pages().elementsOf(item) : item.elements ?? []);
  const buildItem = (item) => (item.framework
    ? buildFramework(item.framework, { measure: env.measure, newId: env.newId, origin: { x: 0, y: 0 } })
    : instantiateItem({ elements: shapeElements(item) }, { x: 0, y: 0 }, { newId: env.newId }));

  const insertLibrary = (list, at = null) => {
    const ed = env.need();
    if (!ed) return;
    const built = [];
    for (const item of list) {
      try { const els = buildItem(item); if (els.length) built.push({ item, els }); } catch (error) { console.warn("[plexus] browse build failed", error); }
    }
    if (!built.length) { env.toast("Could not place that shape"); return; }
    const c = at ?? env.center(ed.app);
    if (built.length === 1 && built[0].item.framework) {
      const els = built[0].els;
      const frame = els[els.length - 1];
      const spot = at ? { x: at.x - frame.width / 2, y: at.y - frame.height / 2 } : placeFramework(env.live(ed.app), c, { width: frame.width, height: frame.height });
      translateElements(els, spot.x, spot.y);
      env.apply(ed, `Framework: ${built[0].item.name}`, (current) => [...current, ...els], { select: [frame.id] });
      return;
    }
    const elements = placeInRow(built.map((b) => b.els), c);
    env.insert(ed, built.length === 1 ? "Insert shape" : "Insert shapes", elements);
  };

  const thenRows = (rows, fn) => (rows && typeof rows.then === "function" ? rows.then(fn) : fn(rows));
  // The editor library's shapes: an array at once when there is no library to ask, else a promise (it may never answer).
  const deviceRows = () => {
    const lib = env.editor()?.app?.library?.getLatestLibrary?.();
    if (!lib || typeof lib.then !== "function") return [];
    let timer;
    const limit = new Promise((resolve) => { timer = setTimeout(() => resolve(null), LIBRARY_WAIT_MS); });
    const label = (rows) => rows.map((r) => ({ ...r, library: DEVICE_LABEL }));
    return Promise.race([lib, limit]).then((list) => label(libraryRows(list ?? [])), () => []).finally(() => clearTimeout(timer));
  };

  // ---- shape libraries: the editor library ("This device") and the pages under Plexus/Libraries
  const isShape = (item) => item?.kind === "library" && (item.source === "library" || item.source === "page");
  const sourceOf = (item) => (item.source === "page" ? item.library : DEVICE);
  const deviceUsable = () => !!pages().device();
  const refresh = () => { sidePanelHandle()?.refresh(); };
  const panelOpen = () => { const h = sidePanelHandle(); return !!h?.isOpen() && h.doc === env.doc; };
  const stopLibraryWatch = () => {
    libWatch?.stop();
    libWatch = null;
    offWritten?.();
    offWritten = null;
  };
  // While the panel is open, a library page that changes in the graph (a shape saved on another computer that has just
  // synced) refreshes the tiles. Pull watches only; it stops by itself once the panel is closed.
  const startLibraryWatch = () => {
    if (libWatch) { libWatch.sync(); return; }
    const store = pages();
    if (typeof store.watch !== "function") return;
    libWatch = store.watch(() => {
      if (!panelOpen()) { stopLibraryWatch(); return; }
      if (!pages().busy()) refresh();
    });
    offWritten = store.onWritten(() => { if (panelOpen()) refresh(); else stopLibraryWatch(); });
    libWatch.sync();
  };
  const bySource = (shapes) => {
    const parts = new Map();
    for (const s of shapes) { const k = sourceOf(s); parts.set(k, [...(parts.get(k) ?? []), s]); }
    return parts;
  };

  const renameDeviceShape = async (item) => {
    const ed = env.editor();
    const holder = libraryHolder(ed?.app);
    const lib = ed?.app?.library?.getLatestLibrary;
    if (!holder || typeof lib !== "function") { env.toast("The library is not available here"); return; }
    const values = await env.form({ title: "Rename shape", submitLabel: "Rename", fields: [{ key: "name", type: "text", label: "Name", value: item.name }] });
    if (!values) return;
    try {
      const next = renameLibraryItem(await lib.call(ed.app.library), item.libId, values.name);
      if (!next) { env.toast("Type a name for the shape"); return; }
      await asOwn(() => holder.updateLibrary.call(holder, { libraryItems: next, merge: false }));
    } catch (error) {
      console.warn("[plexus] rename shape failed", error);
      env.toast("Could not rename that shape", { kind: "error" });
      return;
    }
    refresh();
  };

  const renameShape = async (item) => {
    if (item.source !== "page") { await renameDeviceShape(item); return; }
    const values = await env.form({ title: "Rename shape", submitLabel: "Rename", fields: [{ key: "name", type: "text", label: "Name", value: item.name }] });
    if (!values) return;
    const res = await pages().renameShape(item.blockUid, values.name);
    if (res.error) { env.toast(res.error, { kind: "error" }); return; }
    refresh();
  };

  const createNamed = async () => {
    const values = await env.form({ title: "New library", submitLabel: "Create", fields: [{ key: "name", type: "text", label: "Name", value: "" }] });
    if (!values) return null;
    const made = await pages().create(values.name);
    if (made.error) { env.toast(made.error, { kind: "error" }); return null; }
    return made.name;
  };

  // The library to move or copy into: DEVICE, a library name, or null when the user cancelled.
  const askTarget = async (title, sources) => {
    const only = sources.size === 1 ? [...sources][0] : null;
    const items = [
      ...(deviceUsable() && only !== DEVICE ? [{ id: "dev", label: DEVICE_LABEL }] : []),
      ...pages().list().filter((l) => l.name !== only).map((l) => ({ id: `lib:${l.name}`, label: l.name })),
      { id: "new", label: "New library…" },
    ];
    const picked = await env.pick({ title, items });
    if (!picked) return null;
    if (picked.id === "new") return createNamed();
    return picked.id === "dev" ? DEVICE : picked.id.slice(4);
  };

  const transferItems = async (group, move) => {
    const shapes = (group ?? []).filter(isShape);
    if (!shapes.length) { env.toast("Select a shape first"); return; }
    const parts = bySource(shapes);
    const to = await askTarget(move ? "Move to library" : "Copy to library", new Set(parts.keys()));
    if (to == null) return;
    if (to !== DEVICE) env.toast("Writing to the library…");
    let count = 0;
    let skipped = 0;
    let failed = 0;
    let error = null;
    for (const [from, items] of parts) {
      const plan = planTransfer({ from, to, count: items.length, move });
      if (plan.error) { error = error ?? plan.error; continue; }
      const res = await pages().transfer({ from, to, items, move });
      count += res.count;
      skipped += res.skipped;
      failed += res.failed;
      error = error ?? res.error;
    }
    if (!count) env.toast(error ?? "Nothing was copied", { kind: "error" });
    else env.toast(`${transferMessage({ move, count, to, skipped, failed })}${error ? `. ${error}` : ""}`);
    refresh();
  };

  const removeShapes = async (group) => {
    const shapes = (group ?? []).filter(isShape);
    if (!shapes.length) return;
    const picked = await env.pick({ title: "Remove from library?", items: [{ id: "yes", label: `Remove ${plural(shapes.length, "shape")}` }, { id: "no", label: "Keep it" }] });
    if (picked?.id !== "yes") return;
    let removed = 0;
    let error = null;
    for (const [from, items] of bySource(shapes)) {
      const res = await pages().removeItems(from, items);
      removed += res.removed ?? 0;
      error = error ?? res.error ?? null;
    }
    env.toast(error && !removed ? error : `Removed ${plural(removed, "shape")} from the library`, error && !removed ? { kind: "error" } : undefined);
    refresh();
  };

  const libraryMenu = (item) => {
    if (!isShape(item)) return [];
    if (item.source === "library" && (item.libId == null || !deviceUsable())) return [];
    return [
      { id: "move", label: "Move to library…", run: (it, group) => transferItems(group, true) },
      { id: "copy", label: "Copy to library…", run: (it, group) => transferItems(group, false) },
      { id: "remove", label: "Remove from library", run: (it, group) => removeShapes(group) },
      { id: "rename", label: "Rename…", run: renameShape },
    ];
  };

  // ---- Resource information (the tile menu entry and the i key)
  const elementsFor = (item) => {
    switch (item.kind) {
      case "drawing": return liveElements(env.host?.drawing?.(item.id)?.elements);
      case "frame": return [item.frame, ...item.children];
      case "icon": {
        const out = svgToElements(iconSvg(item.icon, { color: "#1e1e1e" }), { size: ICON_SIZE, center: [0, 0], newId: env.newId, groupId: env.newId(), currentColor: "#1e1e1e" });
        return out.error ? null : out.elements;
      }
      case "library": return buildOrRead(item);
      default: return null;
    }
  };
  const buildOrRead = (item) => {
    try { return item.framework ? buildItem(item) : shapeElements(item); } catch { return null; }
  };

  const openPage = (link, { sidebar = false } = {}) => {
    let uid = link?.uid ?? null;
    if (!uid && link?.title) { try { uid = env.host?.pageUidByTitle?.(link.title) ?? null; } catch { uid = null; } }
    if (!uid) { env.toast("Could not find that page"); return; }
    try {
      if (sidebar) env.api.ui.rightSidebar.addWindow({ window: { type: "outline", "block-uid": uid } });
      else env.api.ui.mainWindow.openPage({ page: { uid } });
    } catch (error) {
      console.warn("[plexus] open page failed", error);
      env.toast("Could not open that page", { kind: "error" });
    }
  };

  const openResource = (item, opts = {}) => {
    if (item.kind === "drawing") {
      const api = env.plexus();
      if (!api?.open) { env.toast("Could not open that drawing"); return; }
      Promise.resolve(api.open(item.id, { sidebar: !!opts.sidebar })).catch(() => env.toast("Could not open that drawing"));
    } else if (item.kind === "frame" || item.kind === "image") {
      const ed = env.need();
      if (ed) goTo(ed, [item], item.kind === "frame" ? "fit" : "keep");
    } else if (item.kind === "library" && item.source === "page") openPage({ title: libraryTitle(item.library) }, opts);
    else if (item.kind === "page") openPage({ title: item.title ?? item.name, uid: item.pageUid ?? null }, opts);
  };

  const copyText = (text) => {
    const nav = env.win?.navigator;
    const done = () => env.toast(`Copied ${text}`);
    const fail = () => env.toast("Could not copy", { kind: "error" });
    try {
      if (nav?.clipboard?.writeText) { Promise.resolve(nav.clipboard.writeText(text)).then(done, fail); return; }
    } catch { /* fall through to the older way */ }
    try {
      const area = env.doc.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      env.doc.body.append(area);
      area.select?.();
      const ok = env.doc.execCommand?.("copy");
      area.remove();
      if (ok) done(); else fail();
    } catch { fail(); }
  };

  const infoFor = (item) => resourceInfo(item, {
    elementsOf: elementsFor,
    pageOf: (it) => (it.kind === "drawing" && it.meta ? { title: it.meta, uid: null } : null),
  });

  const listDrawings = (state, rule, tag) => {
    const ed = env.editor();
    const pageUid = ed?.drawingUid ? env.host?.blockInfo?.(ed.drawingUid)?.pageUid ?? null : null;
    const q = discoveryQuery({ rule, pageUid, tag });
    if (q.error) { state.error = q.error; return []; }
    try { return drawingItems(mapDrawingRows(env.api.data.q(q.query, ...q.args))); } catch (error) {
      console.warn("[plexus] browse query failed", error);
      state.error = "Could not list drawings.";
      return [];
    }
  };

  // ---- the tabs
  const specs = () => [
    {
      id: "drawings", title: "Drawings", placeholder: "Search drawings or pages", insertLabel: "Insert on this canvas",
      sorts: [{ id: "recent", label: "Recent" }, { id: "name", label: "Name" }],
      empty: "No drawings found here. Try a wider place to look.",
      load: (state) => listDrawings(state, where.rule, where.tag),
      async thumb(item) {
        const blob = await env.plexus()?.thumbnail?.(item.id, { maxWidth: 160, render: false });
        const url = blob ? objectUrl(blob) : null;
        return url ? { url } : null;
      },
      onActivate: ([item]) => {
        const api = env.plexus();
        if (!api?.open) { env.toast("Could not open that drawing"); return undefined; }
        return Promise.resolve(api.open(item.id)).catch(() => env.toast("Could not open that drawing"));
      },
      onInsert: insertDrawings,
      onDrop: insertDrawings,
      controls(slot, { reload }) {
        const doc = env.doc;
        const wrap = doc.createElement("div");
        wrap.className = "plexus-rb-where";
        const label = doc.createElement("label");
        label.className = "plexus-rb-where-label";
        label.textContent = "Where to look";
        const select = doc.createElement("select");
        select.className = "plexus-rb-select";
        for (const r of RULES) {
          const o = doc.createElement("option");
          o.value = r.id;
          o.textContent = r.label;
          select.append(o);
        }
        select.value = where.rule;
        const tag = doc.createElement("input");
        tag.type = "text";
        tag.className = "plexus-rb-search plexus-rb-tag";
        tag.placeholder = "Page name, e.g. Plants";
        tag.value = where.tag;
        tag.hidden = where.rule !== "tag";
        select.addEventListener("change", () => {
          where.rule = select.value;
          tag.hidden = where.rule !== "tag";
          if (!tag.hidden) tag.focus?.();
          reload();
        });
        const commit = () => { if (tag.value !== where.tag) { where.tag = tag.value; reload(); } };
        tag.addEventListener("change", commit);
        tag.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault?.(); where.tag = tag.value; reload(); } });
        label.append(select);
        wrap.append(label, tag);
        slot.append(wrap);
      },
    },
    {
      id: "frames", title: "Frames", placeholder: "Search frames",
      empty: () => (env.editor() ? "No frames yet. Draw one with F." : "Open a drawing to see its frames."),
      load() {
        const ed = env.editor();
        return ed ? frameItems(env.all(ed.app)) : [];
      },
      thumb: (item) => ({ shapes: miniShapes([item.frame, ...item.children]) }),
      onActivate: (list) => { const ed = env.need(); if (ed) goTo(ed, list, "fit"); },
      onSelect: (list) => { const ed = env.editor(); if (ed) goTo(ed, list, "fit"); },
      batch: [{
        label: "Export as images",
        run: async () => {
          const api = env.plexus();
          if (!api?.run) { env.toast("Could not start the export"); return; }
          const out = await api.run("pngFrames");
          if (out && out.ok === false) env.toast(out.error || "Could not export the frames");
        },
      }],
    },
    {
      id: "images", title: "Images", placeholder: "Search images",
      empty: () => (env.editor() ? "No images yet. Paste or drop one on the canvas." : "Open a drawing to see its images."),
      load() {
        const ed = env.editor();
        return ed ? imageItems(env.all(ed.app), filesOf(ed)) : [];
      },
      thumb: (item) => (item.dataURL ? { url: item.dataURL } : null),
      onActivate: (list) => { const ed = env.need(); if (ed) goTo(ed, list, "keep"); },
      onSelect: (list) => { const ed = env.editor(); if (ed) goTo(ed, list, "keep"); },
    },
    {
      id: "icons", title: "Icons", placeholder: "Search icons", insertLabel: "Insert icon",
      empty: "No icons match.",
      load: () => iconItems(),
      search: searchIconItems,
      thumb: (item) => ({ markup: iconSvg(item.icon, { color: "currentColor", size: 32 }) }),
      onActivate: (list) => insertIcons(list),
      onInsert: insertIcons,
      onDrop: insertIcons,
    },
    {
      id: "library", title: "Library", placeholder: "Search shapes and frameworks", insertLabel: "Insert on this canvas",
      empty: () => (libraryChoice === DEVICE ? "No shapes saved on this computer yet. Add some to the Excalidraw library." : "No shapes in this library yet. Save a selection to it."),
      load() {
        startLibraryWatch();
        const libs = pages().list();
        if (libraryChoice !== DEVICE && !libs.some((l) => l.name === libraryChoice)) libraryChoice = DEVICE;
        chooser?.rebuild(libs);
        if (libraryChoice !== DEVICE) return pageShapeRows(libraryChoice, pages().shapes(libraryChoice));
        const frameworks = frameworkRows(FRAMEWORKS, groupName);
        return thenRows(deviceRows(), (device) => [...device, ...frameworks]);
      },
      controls(slot, { reload }) {
        const doc = env.doc;
        const wrap = doc.createElement("div");
        wrap.className = "plexus-rb-where";
        const label = doc.createElement("label");
        label.className = "plexus-rb-where-label";
        label.textContent = "Library";
        const select = doc.createElement("select");
        select.className = "plexus-rb-select";
        select.setAttribute?.("aria-label", "Library");
        const sync = doc.createElement("span");
        sync.className = "plexus-rb-sync";
        const showSync = () => {
          const graph = select.value.startsWith("lib:");
          sync.innerHTML = graph ? uiIconSvg("link-2", { size: 14 }) : "";
          sync.title = graph ? SYNCED_NOTE : "";
          sync.hidden = !graph;
        };
        const rebuild = (libs) => {
          select.replaceChildren();
          const add = (parent, value, text) => {
            const o = doc.createElement("option");
            o.value = value;
            o.textContent = text;
            parent.append(o);
          };
          const group = (name) => {
            const g = doc.createElement("optgroup");
            g.label = name;
            select.append(g);
            return g;
          };
          if (libs.length) {
            const graph = group(GRAPH_GROUP);
            for (const l of libs) add(graph, `lib:${l.name}`, l.name);
          }
          add(group(DEVICE_GROUP), "dev", DEVICE_LABEL);
          add(select, "new", "New library…");
          select.value = libraryChoice === DEVICE ? "dev" : `lib:${libraryChoice}`;
          showSync();
        };
        chooser = { rebuild };
        rebuild(pages().list());
        select.addEventListener("change", async () => {
          if (select.value === "new") {
            const name = await createNamed();
            if (name) libraryChoice = name;
            rebuild(pages().list());
            reload();
            return;
          }
          libraryChoice = select.value === "dev" ? DEVICE : select.value.slice(4);
          showSync();
          reload();
        });
        label.append(select);
        wrap.append(label, sync);
        slot.append(wrap);
      },
      thumb: (item) => ({ shapes: miniShapes(item.framework ? buildItem(item) : shapeElements(item)) }),
      onActivate: (list) => insertLibrary(list),
      onInsert: insertLibrary,
      onDrop: insertLibrary,
      menu: libraryMenu,
    },
  ];

  // Shapes of every library for the All tab, each tile carrying its library's name, plus the built-in frameworks.
  const loadEveryShape = () => {
    startLibraryWatch();
    const frameworks = frameworkRows(FRAMEWORKS, groupName);
    const named = pages().list().flatMap((l) => pageShapeRows(l.name, pages().shapes(l.name)));
    return thenRows(deviceRows(), (device) => [...device, ...named, ...frameworks].map(withLibraryLabel));
  };

  // One tab over every type: it loads each type with the loader of its own tab and, for drawings, always the whole graph.
  const allSpec = (list) => {
    const by = Object.fromEntries(list.map((t) => [t.id, t]));
    const kindTab = { drawing: by.drawings, frame: by.frames, icon: by.icons, library: by.library, image: by.images, page: by.pages, block: by.pages };
    const pages = pagesAll(env);
    const perKind = (items, fn) => {
      const groups = new Map();
      for (const item of items) { if (!groups.has(item.kind)) groups.set(item.kind, []); groups.get(item.kind).push(item); }
      return [...groups].map(([kind, group]) => fn(kindTab[kind], group)).filter((x) => x !== undefined);
    };
    return {
      id: "all", title: "All", placeholder: "Search pages, drawings, frames, icons and shapes", insertLabel: "Insert on this canvas",
      kinds: true, badges: true,
      empty: "Nothing to show yet.",
      loadParts: (state) => [
        { kind: "drawing", load: () => listDrawings({}, "graph", "") },
        { kind: "frame", load: () => kindTab.frame.load({}) },
        { kind: "icon", load: () => kindTab.icon.load({}) },
        { kind: "library", load: loadEveryShape },
        { kind: "image", load: () => kindTab.image.load({}) },
        pages.part(state),
      ],
      compose: (parts, opts) => pages.compose(mergeResults(parts, { ...opts, searchers: { icon: searchIconItems } }), opts),
      controls: (slot, ctx) => pages.controls(slot, ctx),
      thumb: (item) => kindTab[item.kind]?.thumb?.(item) ?? null,
      onActivate: (items, opts) => Promise.all(perKind(items, (t, g) => t?.onActivate?.(g, opts))),
      onSelect: (items) => { perKind(items, (t, g) => t?.onSelect?.(g)); },
      onInsert: (items) => { perKind(items, (t, g) => t?.onInsert?.(g)); },
      onDrop: (items, at) => { perKind(items, (t, g) => t?.onDrop?.(g, at)); },
      canInsert: (item) => !!kindTab[item.kind]?.onInsert,
      canDrop: (item) => !!kindTab[item.kind]?.onDrop,
      menu: (item) => (item.kind === "library" ? libraryMenu(item) : item.kind === "page" || item.kind === "block" ? by.pages.menu(item) : []),
      onMore: (row) => { sidePanelHandle()?.show(row.tab); },
    };
  };

  // ---- dragging a tile onto the canvas: listeners exist only while a drag from the panel is under way
  const endDrag = () => {
    if (!drag) return;
    for (const [type, fn] of drag.off) env.doc.removeEventListener(type, fn, true);
    drag = null;
  };

  const beginDrag = (run) => {
    endDrag();
    const inEditor = (target) => {
      const host = env.editor()?.outer ?? env.editor()?.el;
      try { return !!host && !!target && host.contains(target); } catch { return false; }
    };
    const over = (e) => {
      if (!inEditor(e.target)) return;
      e.preventDefault?.();
      try { if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; } catch { /* read-only transfer */ }
    };
    const drop = (e) => {
      if (!inEditor(e.target)) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      const ed = env.editor();
      const rect = ed?.el?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      const at = ed ? dropScenePoint(ed.app?.state, rect, e.clientX, e.clientY) : null;
      endDrag();
      if (!at) return;
      try { run(at); } catch (error) { console.warn("[plexus] browse drop failed", error); }
    };
    const off = [["dragover", over], ["drop", drop], ["dragend", () => endDrag()]];
    for (const [type, fn] of off) env.doc.addEventListener(type, fn, true);
    drag = { off };
  };

  const ensureTabs = () => {
    if (unregister.length) return;
    const deps = {
      doc: env.doc, store, queue, thumbCache, askCollection: chooseCollection, removeFromCollection: removeNamed, deleteCollection: deleteNamed,
      openMenu: async (entries) => (await env.pick({ title: "Actions", items: entries }))?.id ?? null,
      beginDrag, endDrag, resourceInfo: infoFor, openPage, openResource, copyText,
    };
    const list = [pagesTab(env, deps), ...specs()];
    for (const spec of [allSpec(list), ...list]) unregister.push(registerPanelTab(createResourceTab(spec, deps)));
  };

  const dockOffset = () => {
    try {
      const w = env.doc.querySelector?.(".plexus-dock")?.getBoundingClientRect?.().width;
      return Number.isFinite(w) && w > 0 ? Math.round(w) : 0;
    } catch { return 0; }
  };

  const hostOf = (ed) => ed?.outer ?? null;

  const open = (tab) => {
    if (env.scripted?.()) { env.toast("The panel opens from the command list, not in a scripted run"); return null; }
    ensureTabs();
    const ed = env.editor();
    const want = TAB_IDS.includes(tab) ? tab : lastTab;
    const handle = openSidePanel({
      doc: env.doc, tab: want, host: hostOf(ed), rightOffset: dockOffset(),
      focusCanvas: () => { const el = env.editor()?.el; if (!el?.focus) return false; el.focus(); return true; },
      onTab: (t) => { lastTab = t; },
    });
    if (!handle) env.toast("Could not open the panel", { kind: "error" });
    return handle;
  };

  const onEditor = (ed) => {
    const handle = sidePanelHandle();
    if (!handle?.isOpen() || handle.doc !== env.doc) return;
    handle.setHost(hostOf(ed), dockOffset());
    handle.refresh();
  };

  const dispose = () => {
    endDrag();
    chooser = null;
    stopLibraryWatch();
    const handle = sidePanelHandle();
    if (handle && handle.doc === env.doc) handle.close();
    for (const off of unregister.splice(0)) off();
    queue.stop();
    thumbCache.clear();
    const U = env.win?.URL ?? globalThis.URL;
    for (const url of urls) { try { U?.revokeObjectURL?.(url); } catch { /* already gone */ } }
    urls.clear();
    panelHooks.delete(env);
    controllers.delete(env);
  };

  // A library write closes and reopens the drawing; the host snapshots the panel first and brings it back after.
  panelHooks.set(env, {
    snapshot: () => {
      const h = sidePanelHandle();
      return h?.isOpen() && h.doc === env.doc ? { tab: h.activeTab(), library: libraryChoice } : null;
    },
    restore: (snap) => {
      if (!snap) return;
      libraryChoice = snap.library;
      open(snap.tab);
    },
  });

  const made = { open, onEditor, dispose, store, queue, where };
  controllers.set(env, made);
  return made;
}

export function setup(env) {
  const c = controller(env);
  const offOpen = env.onEditorOpen?.((ed) => c.onEditor(ed));
  const offClose = env.onEditorClose?.(() => c.onEditor(null));
  return () => {
    try { offOpen?.(); } catch { /* already gone */ }
    try { offClose?.(); } catch { /* already gone */ }
    c.dispose();
  };
}

export function commands(env) {
  const opener = (tab) => () => { controller(env).open(tab); };
  return [
    { id: "browse", label: "Browse…", keywords: ["panel", "resources", "side", "sidebar", "library"], when: "any", interactive: true, hint: "Search every drawing, frame, icon and shape in one panel", run: opener(null) },
    { id: "drawings", label: "Browse drawings", keywords: ["panel", "gallery", "find", "insert", "favourites"], when: "any", interactive: true, hint: "Lists drawings in the graph and places them on the canvas", run: opener("drawings") },
    { id: "icons", label: "Browse icons", keywords: ["panel", "lucide", "symbols", "insert"], when: "any", interactive: true, hint: "Search icons and place them in the middle of the view", run: opener("icons") },
    { id: "frames", label: "Browse frames", keywords: ["panel", "slides", "jump", "export"], when: "any", interactive: true, hint: "Lists the frames of this drawing and jumps to one", run: opener("frames") },
    {
      id: "close", label: "Close panel", keywords: ["panel", "hide", "side"], when: "any", hint: "Closes the side panel",
      run: () => { const h = sidePanelHandle(); if (h?.isOpen() && h.doc === env.doc) closeSidePanel(); },
    },
  ];
}
