// Browse pack: a side panel next to the open drawing. The All tab searches every type at once; the type tabs list
// the drawings in the graph, the frames and images of this drawing, the icon set, and the shape library with the
// thinking frameworks. Tiles can be dragged onto the canvas. Favourites and collections live in localStorage under
// one key (plexus.resources.v1). The graph is written only by the library menu entries (move, copy, remove, rename),
// which change the pages under Plexus/Libraries/.
// The panel shell is src/view/side-panel.js (other features add tabs with registerPanelTab); the list is
// src/view/resource-browser.js; the pure logic is src/model/resource-tools.js.
import {
  ANYWHERE_TABS, BROWSE_CHORD, MAIN_ANCHORS, REGION_ROWS_QUERY, USES_QUERY, drillItems, imageMarkdown, isBrowseChord,
  frameRefText, joinNote, outlineText, parseInputId, regionItems, spliceAt, usesMap, usesNote,
} from "../model/browse-anywhere.js";
import {
  browseInsertWidthOf, filterByAssetGroups, parseAssetGroups, scaleElementsToWidth, serializeAssetGroups,
} from "../model/browse-groups.js";
import {
  DRAWING_BATCH_QUERY, DRAWING_INDEX_PULL, INDEX_BATCH_SIZE, createDrawingSearchIndex, extractPulledDrawing,
  indexDrawingsInBatches, resolveMatchElements,
} from "../model/drawing-search.js";
import { makeEmbedAnchor } from "../model/embeds.js";
import { duplicateImage } from "../model/image-tools.js";
import { matchesSpec, parseCustomKeys, resolveKey } from "../model/keymap.js";
import { parseUploadResult } from "../model/file-tools.js";
import { FRAMEWORKS, GROUPS } from "../model/framework-catalog.js";
import { buildFramework, placeFramework, translateElements } from "../model/framework-layouts.js";
import { iconSvg } from "../model/icon-set.js";
import { libraryPages, panelHooks } from "../host/library-pages.js";
import { createCollectionsSync } from "../host/collections-sync.js";
import { installLibraryTrigger } from "../host/library-trigger.js";
import { asOwn } from "../host/library-watch.js";
import { builtinThumbKey, createShapeThumbCache, pageThumbKey } from "../host/thumb-cache.js";
import { instantiateItem, libraryItems } from "../model/library-tools.js";
import {
  COMPUTER_LABEL, DEVICE, DEVICE_LABEL, DEVICE_NOTE, LIBRARY_EMPTY_GRAPH, SYNCED_NOTE, builtinChipState,
  builtinLibraries, checkLibraryName, libraryTitle, planTransfer, registerBuiltinLibrary, targetNameForBuiltin,
  transferMessage,
} from "../model/library-store.js";
import { shapeUsageLabel, stampShapeElements } from "../model/library-usage.js";
import { updateShapeUses } from "../host/shape-update.js";
import { countShapeCategories, searchShapes } from "../model/shape-search.js";
import { renderShapeSvg } from "../model/shape-svg.js";
import { SHAPE_CATEGORIES } from "../model/shape-taxonomy.js";
import { uiIconSvg } from "../model/ui-icons.js";
import { resourceInfo } from "../model/resource-info.js";
import {
  RULES, STORE_KEY, TAB_IDS, addCollection, addToCollection, builtinShapeRows, createLoadQueue, createLru, createStoreBinding, deleteCollection,
  discoveryQuery, drawingItems, dropScenePoint, frameItems, frameworkRows, iconItems, imageItems, libraryRows, mapDrawingRows,
  mergeResults, miniShapes, pageShapeRows, placeInRow, removeFromCollection, renameLibraryItem, searchIconItems, unionBBox, viewPatch,
  withLibraryLabel,
} from "../model/resource-tools.js";
import { commonBounds, liveElements } from "../model/scene.js";
import { matchesRules, parseDiscoveryRules, ruleTags } from "../model/browser-rules.js";
import { fitIntoFrame, namedFrames } from "../model/browser-frame-fit.js";
import { zoomIntoRegion } from "../host/region-zoom.js";
import { motionOk } from "../host/theme.js";
import { svgToElements } from "../model/svg-to-elements.js";
import { importDroppedLibraryFile, openLibraryImportFlow } from "./library.js";
import { pagesAll, pagesTab } from "./pages.js";
import { mindMapDoor } from "../view/mindmap.js";
import { mountLibraryEdgeTab } from "../view/library-edge-tab.js";
import { createResourceTab } from "../view/resource-browser.js";
import { closeShapeUsagePopover, openShapeUsagePopover } from "../view/shape-usage.js";
import { closeSidePanel, onSidePanelChange, openSidePanel, registerPanelTab, sidePanelHandle } from "../view/side-panel.js";

export const id = "browser";
export const group = "Browse";
export { builtinLibraries, registerBuiltinLibrary };

const DEFAULT_COLOR = "#1e1e1e";
const ICON_SIZE = 96;
const LIBRARY_WAIT_MS = 1500;
const MAIN_Z = 30;
const THUMB_WIDTH = 160;
const SCAN_CHUNK = 8;
const MANY_LIBS_THRESHOLD = 6;
const LAST_LIBRARY_KEY = "plexus.library.last.v1";
const DRILLED = new Set(["dframe", "region"]);
const controllers = new WeakMap();
const RULE_PULL = "[{:block/children [:block/string {:block/children [:block/string]}]} {:block/page [{:block/children [:block/string]}]}]";
const RULE_FACTS_CAP = 2000;
const RULE_LINES_CAP = 400;
let lastTab = "all";
let lastMainTab = "drawings";

const encodeChoice = (c) => {
  if (!c || c.kind === "device") return "dev";
  if (c.kind === "all") return "all";
  if (c.kind === "builtin") return `bi:${c.id}`;
  return `lib:${c.name}`;
};
const decodeChoice = (raw) => {
  if (raw && typeof raw === "object") return raw;
  const s = String(raw ?? "");
  if (s === "all") return { kind: "all" };
  if (s.startsWith("lib:") && s.length > 4) return { kind: "graph", name: s.slice(4) };
  if (s.startsWith("bi:") && s.length > 3) return { kind: "builtin", id: s.slice(3) };
  if (s === "dev" || s === DEVICE) return { kind: "device" };
  return null;
};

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
  const collectionsSync = createCollectionsSync(env, store);
  const queue = createLoadQueue();
  const thumbCache = createLru(400);
  const shapeThumbCache = createShapeThumbCache({ idb: env.win?.indexedDB ?? globalThis.indexedDB });
  const urls = new Set();
  const where = { rule: "graph", tag: "", filter: "", hasFrames: false };
  // NEW-33: the frame the next insert from the panel goes into (one insert), set by "Insert into frame…".
  let targetFrame = null;
  const unregister = [];
  let drag = null;
  let chooser = null;
  let activeCategory = null;
  const shapeUsageCache = createLru(2000);
  let libWatch = null;
  let offWritten = null;
  let detachTrigger = () => {};
  let activeEditor = null;
  let edgeTab = null;
  let offPanelChange = () => {};
  let offThemeChange = () => {};
  let libraryChoice = (() => {
    try { return decodeChoice(storage?.getItem?.(LAST_LIBRARY_KEY)); } catch { return null; }
  })();
  const setLibraryChoice = (choice) => {
    libraryChoice = choice;
    try { storage?.setItem?.(LAST_LIBRARY_KEY, encodeChoice(choice)); } catch { /* ignore */ }
  };
  const builtinChipEntries = (libs, builtins) => builtins.map((b) => ({
    builtin: b,
    chip: builtinChipState(b, libs, (name) => pages().shapes(name).map((s) => s.name)),
  }));
  const resolveLibraryChoice = (libs, builtins) => {
    const shownBuiltins = builtinChipEntries(libs, builtins).filter((e) => !e.chip.hidden).map((e) => e.builtin);
    if (libraryChoice?.kind === "all") return libraryChoice;
    if (libraryChoice?.kind === "graph" && libs.some((l) => l.name === libraryChoice.name)) return libraryChoice;
    if (libraryChoice?.kind === "builtin" && shownBuiltins.some((b) => b.id === libraryChoice.id)) return libraryChoice;
    if (libraryChoice?.kind === "device") return libraryChoice;
    if (libs.length) return { kind: "graph", name: libs[0].name };
    if (shownBuiltins.length) return { kind: "builtin", id: shownBuiltins[0].id };
    return { kind: "device" };
  };
  const isPlexusLibraryMode = () => env.settings?.().libraryButton !== "Excalidraw library";
  let sessionGroups = null;
  let sessionInsertWidth = null;
  const currentAssetGroups = () => parseAssetGroups(sessionGroups ?? env.settings?.().browseAssetGroups ?? "");
  const browseInsertWidth = () => browseInsertWidthOf(sessionInsertWidth ?? env.settings?.().browseInsertWidth ?? 0);
  const drawingHasFramesSync = (item) => {
    if (!item || item.kind !== "drawing") return true;
    let hit = frameScan.get(item.id);
    if (!hit || hit.rev !== item.rev) {
      let count = 0;
      try { count = frameItems(env.host?.drawing?.(item.id)?.elements ?? []).length; } catch { count = 0; }
      hit = { rev: item.rev, count };
      frameScan.set(item.id, hit);
    }
    return hit.count > 0;
  };
  const applyBrowseFilters = (list, st) => {
    let out = Array.isArray(list) ? list : [];
    if (st?.hasFrames) out = out.filter((it) => it.kind !== "drawing" || drawingHasFramesSync(it));
    if (st?.groups?.size) out = filterByAssetGroups(out, st.groups, currentAssetGroups());
    return out;
  };
  const openBrowseSettings = async () => {
    if (typeof env.form !== "function") return;
    const values = await env.form({
      title: "Browse settings",
      submitLabel: "Save",
      fields: [
        {
          key: "groups",
          label: "Roam asset groups",
          type: "textarea",
          value: serializeAssetGroups(currentAssetGroups()),
          placeholder: "Icons = Icons/*\nDiagrams = #diagram\nDone = Status:: Done",
          hint: "One per line: Name = #tag, Page/*, Attr:: value, or /regex/",
        },
        {
          key: "insertWidth",
          label: "Default insert width (px)",
          type: "number",
          value: browseInsertWidth(),
          min: 0,
          max: 1200,
          step: 1,
          hint: "0 keeps native size; otherwise scales inserted icons and shapes to this width",
        },
      ],
    });
    if (!values) return;
    const groupsText = serializeAssetGroups(values.groups, { singleLine: true });
    const widthNum = browseInsertWidthOf(values.insertWidth);
    let savedAll = true;
    if (typeof env.setSetting === "function") {
      const okG = await Promise.resolve(env.setSetting("browseAssetGroups", groupsText)).catch(() => false);
      const okW = await Promise.resolve(env.setSetting("browseInsertWidth", String(widthNum))).catch(() => false);
      if (okG === false) { sessionGroups = groupsText; savedAll = false; } else sessionGroups = null;
      if (okW === false) { sessionInsertWidth = widthNum; savedAll = false; } else sessionInsertWidth = null;
    } else {
      sessionGroups = groupsText;
      sessionInsertWidth = widthNum;
      savedAll = false;
    }
    env.toast(savedAll ? "Saved Browse settings" : "Applied Browse settings for this session");
    sidePanelHandle()?.refresh?.();
  };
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
  // Every insert from the panel goes through here: with a target frame set for this drawing, the new elements are
  // fitted inside that frame (once), else they land where the caller put them.
  const insertHere = (ed, label, elements) => {
    const aim = targetFrame;
    if (aim && aim.drawingUid === ed.drawingUid) {
      targetFrame = null;
      const frame = env.live(ed.app).find((el) => el.id === aim.frameId && (el.type === "frame" || el.type === "magicframe"));
      if (frame) {
        const ok = env.insert(ed, `${label} into ${aim.name}`, fitIntoFrame(elements, frame));
        if (ok !== false) env.toast(`Put it in ${aim.name}`);
        return ok;
      }
      env.toast(`${aim.name} is gone; inserted in the view instead`);
    }
    return env.insert(ed, label, elements);
  };

  const insertIntoFrame = async () => {
    const ed = env.need();
    if (!ed) return;
    const frames = namedFrames(env.live(ed.app));
    if (!frames.length) return env.toast("This drawing has no frames");
    const picked = frames.length === 1 ? frames[0] : await env.pick({ title: "Insert into frame", items: frames.map((f) => ({ id: f.id, label: f.name })) });
    const frame = picked && frames.find((f) => f.id === picked.id);
    if (!frame) return;
    targetFrame = { drawingUid: ed.drawingUid, frameId: frame.id, name: frame.name };
    env.toast(`Pick what to insert; it goes into ${frame.name}`);
    open(null);
  };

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
    insertHere(ed, usable.length === 1 ? "Insert drawing" : "Insert drawings", elements);
  };

  const insertIcons = (list, at = null) => {
    const ed = env.need();
    if (!ed) return;
    const color = strokeColor(ed);
    const iconSize = browseInsertWidth() || ICON_SIZE;
    const groups = [];
    for (const item of list) {
      const out = svgToElements(iconSvg(item.icon, { color }), { size: iconSize, center: [0, 0], newId: env.newId, groupId: env.newId(), currentColor: color });
      if (!out.error && out.elements.length) groups.push(out.elements);
    }
    const elements = placeInRow(groups, at ?? env.center(ed.app));
    if (!elements.length) { env.toast("Could not place that icon"); return; }
    insertHere(ed, list.length === 1 ? "Insert icon" : "Insert icons", elements);
  };

  const pages = () => libraryPages(env);
  const builtinElements = (item) => {
    if (Array.isArray(item?.elements) && item.elements.length) return item.elements;
    const lib = builtinLibraries().find((b) => b.id === item?.builtinId);
    return lib?.elementsOf?.(item.shapeId) ?? [];
  };
  // Synchronous elements lookup: works immediately for built-ins, device shapes, legacy drawings and cached new-format shapes.
  const shapeElements = (item) => {
    if (item.source === "page") return pages().elementsOf(item);
    if (item.source === "builtin") return builtinElements(item);
    return item.elements ?? [];
  };
  // Async elements loader: pulls & decompresses cold plexus-shape/1 blocks on demand.
  const loadShapeElements = async (item) => {
    if (item.source === "page") return await pages().loadElements(item);
    if (item.source === "builtin") return builtinElements(item);
    return item.elements ?? [];
  };
  const buildFromElements = (item, els) => {
    if (item.framework) return buildFramework(item.framework, { measure: env.measure, newId: env.newId, origin: { x: 0, y: 0 } });
    const rawPlaced = instantiateItem({ elements: els }, { x: 0, y: 0 }, { newId: env.newId });
    const placed = scaleElementsToWidth(rawPlaced, browseInsertWidth());
    if (item.source === "page") {
      const uid = item.blockUid ?? item.uid;
      if (uid) return stampShapeElements(placed, uid);
    }
    return placed;
  };
  const buildItem = (item) => buildFromElements(item, shapeElements(item));

  const placeBuiltLibrary = (ed, built, at) => {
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
    insertHere(ed, built.length === 1 ? "Insert shape" : "Insert shapes", elements);
  };

  const needsAsyncElements = (item) => item?.source === "page" && item.format === "shape" && !pages().elementsOf(item).length;

  const insertLibrary = (list, at = null) => {
    const ed = env.need();
    if (!ed) return;
    if (list.some(needsAsyncElements)) {
      return (async () => {
        const built = [];
        for (const item of list) {
          try {
            const raw = item.framework ? null : await loadShapeElements(item);
            const els = buildFromElements(item, raw ?? []);
            if (els.length) built.push({ item, els });
          } catch (error) { console.warn("[plexus] browse build failed", error); }
        }
        placeBuiltLibrary(ed, built, at);
      })();
    }
    const built = [];
    for (const item of list) {
      try { const els = buildItem(item); if (els.length) built.push({ item, els }); } catch (error) { console.warn("[plexus] browse build failed", error); }
    }
    placeBuiltLibrary(ed, built, at);
  };

  const shapeThumbKeyFor = (item) => {
    if (!item || item.kind !== "library") return null;
    if (item.source === "page") {
      const uid = item.dataUid ?? item.drawingUid;
      return uid ? pageThumbKey(uid, item.editTime) : null;
    }
    if (item.source === "builtin") {
      return builtinThumbKey(item.builtinId, item.shapeId ?? item.id, item.builtinVersion ?? "1");
    }
    return null;
  };

  const peekLibraryThumb = (item) => {
    const key = shapeThumbKeyFor(item);
    if (!key) return null;
    const hit = shapeThumbCache.peek(key);
    return hit ? { svg: hit } : null;
  };

  const libraryThumb = async (item) => {
    const key = shapeThumbKeyFor(item);
    if (key) {
      const cached = await shapeThumbCache.get(key);
      if (cached) return { svg: cached };
    }
    const els = item.framework ? buildItem(item) : await loadShapeElements(item);
    const svg = renderShapeSvg(els);
    if (!svg) return null;
    if (key) shapeThumbCache.set(key, svg).catch(() => {});
    return { svg };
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
    offWritten = store.onWritten(() => { if (panelOpen()) { store.invalidate(); refresh(); } else stopLibraryWatch(); });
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
      const res = await pages().transfer({ from, to, items, move, onProgress: ({ message }) => env.toast(message) });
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

  const copyBuiltinItems = (group) => {
    const items = (group ?? [])
      .filter((i) => i?.kind === "library" && i.source === "builtin")
      .map((i) => ({ name: i.name, category: i.category ?? null, keywords: i.keywords ?? [], elements: builtinElements(i) }))
      .filter((i) => Array.isArray(i.elements) && i.elements.length);
    if (!items.length) return;
    openLibraryAdd(items);
  };

  const libraryMenu = (item) => {
    if (item?.kind === "library" && item.source === "builtin") {
      return [{ id: "copy", label: "Copy to…", run: (it, group) => copyBuiltinItems(group) }];
    }
    if (!isShape(item)) return [];
    if (item.source === "library" && (item.libId == null || !deviceUsable())) return [];
    const used = item.source === "page" ? shapeUsageCache.get(item.blockUid ?? item.uid)?.count ?? 0 : 0;
    return [
      { id: "move", label: "Move to library…", run: (it, group) => transferItems(group, true) },
      { id: "copy", label: "Copy to library…", run: (it, group) => transferItems(group, false) },
      { id: "remove", label: "Remove from library", run: (it, group) => removeShapes(group) },
      { id: "rename", label: "Rename…", run: renameShape },
      ...(used > 0 ? [{ id: "update-uses", label: "Update all uses…", run: (it) => updateUses(it) }] : []),
    ];
  };

  // Swaps every placed copy of a graph-library shape for its current version, in every drawing that holds one.
  const updateUses = async (item) => {
    const uid = item?.blockUid ?? item?.uid;
    if (!uid || item.source !== "page") return;
    try {
      const elements = await loadShapeElements(item);
      const drawings = pages().usageFor([uid]).get(uid)?.drawings ?? [];
      await updateShapeUses(env, { uid, name: item.name, elements, drawings });
    } catch (error) {
      console.warn("[plexus] update shape uses failed", error);
      env.toast("Could not update the copies", { kind: "error" });
    }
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

  const infoFor = (item) => {
    if (needsAsyncElements(item)) {
      return pages().loadElements(item).then((els) => resourceInfo(item, {
        elementsOf: () => els,
        pageOf: () => null,
      }));
    }
    return resourceInfo(item, {
      elementsOf: elementsFor,
      pageOf: (it) => (it.kind === "drawing" && it.meta ? { title: it.meta, uid: null } : null),
    });
  };

  // ---- by Roam's main window: the panel docks there and inserts go into the outline
  let origin = null;
  let openToken = 0;
  let uses = { token: -1, map: new Map() };
  let caret = null;
  let tracking = null;
  const frameScan = new Map();
  const drawingIndex = createDrawingSearchIndex();
  let searchInside = true;
  let indexRunId = 0;
  let drawingsTab = null;
  let lastDrawingsList = [];
  let disposed = false;

  const outline = () => {
    const h = sidePanelHandle();
    return !!h?.isOpen?.() && h.doc === env.doc && h.place?.() === "main";
  };
  const focusedBlock = () => { try { return env.api?.ui?.getFocusedBlock?.() ?? null; } catch { return null; } };
  const mainAnchor = () => {
    for (const sel of MAIN_ANCHORS) {
      try { const n = env.doc.querySelector?.(sel); if (n) return n; } catch { /* keep looking */ }
    }
    return null;
  };

  // Backlink counts for every drawing and saved region: one query per panel open, shared by every tab.
  const usesNow = () => {
    if (uses.token === openToken) return uses.map;
    let map = new Map();
    try { map = usesMap(env.api?.data?.q?.(USES_QUERY)); } catch (error) { console.warn("[plexus] browse backlink count failed", error); }
    uses = { token: openToken, map };
    return map;
  };

  // The block being edited when focus left it for the panel, with its caret. Read from the textarea itself.
  const isBlockInput = (n) => String(n?.tagName ?? "").toUpperCase() === "TEXTAREA" && String(n?.className ?? "").split(/\s+/).includes("rm-block-input");
  const capture = (ta) => {
    if (!isBlockInput(ta)) return false;
    const loc = focusedBlock();
    const parsed = parseInputId(ta.id);
    const uid = loc?.["block-uid"] && String(ta.id ?? "").endsWith(loc["block-uid"]) ? loc["block-uid"] : parsed?.uid ?? loc?.["block-uid"] ?? null;
    if (!uid) return false;
    const value = String(ta.value ?? "");
    const num = (n, d) => (Number.isInteger(n) ? n : d);
    caret = { uid, windowId: loc?.["block-uid"] === uid ? loc["window-id"] ?? parsed?.windowId ?? null : parsed?.windowId ?? null, start: num(ta.selectionStart, value.length), end: num(ta.selectionEnd, value.length), value };
    return true;
  };
  const startTracking = () => {
    if (tracking) return;
    const out = (e) => { if (isBlockInput(e.target)) capture(e.target); };
    env.doc.addEventListener("focusout", out, true);
    tracking = () => env.doc.removeEventListener("focusout", out, true);
  };
  const stopTracking = () => { try { tracking?.(); } catch { /* already gone */ } tracking = null; };

  const readString = (uid) => {
    const info = env.host?.blockInfo?.(uid);
    if (info) return info.string ?? "";
    try {
      const raw = env.api?.data?.pull?.("[:block/string]", [":block/uid", uid]);
      return raw ? raw[":block/string"] ?? "" : null;
    } catch { return null; }
  };

  const giveBackFocus = () => {
    if (!caret?.uid) return false;
    try {
      const out = env.api?.ui?.setBlockFocusAndSelection?.({ location: { "block-uid": caret.uid, "window-id": caret.windowId ?? "main-window" }, selection: { start: caret.end } });
      out?.catch?.(() => {});
      return true;
    } catch { return false; }
  };

  // Text into the outline: at the caret of the block being edited, else as the last child of the last focused block.
  // One Roam write, so one undo step. `asBlock` puts the text in a block of its own (an image), after the edited one.
  const writeOutline = async (text, { asBlock = false, offset = 0 } = {}) => {
    const data = env.api?.data;
    if (!data?.block) { env.toast("Roam is not ready for that yet"); return false; }
    const fUid = focusedBlock()?.["block-uid"] ?? null;
    const editing = caret?.uid && (!fUid || fUid === caret.uid) ? caret : null;
    try {
      if (editing && !asBlock) {
        const current = readString(editing.uid);
        if (current != null) {
          const same = current === editing.value;
          const next = spliceAt(current, same ? editing.start : current.length, same ? editing.end : current.length, text);
          await data.block.update({ block: { uid: editing.uid, string: next.string } });
          caret = { ...editing, value: next.string, start: next.caret, end: next.caret };
          giveBackFocus();
          return true;
        }
      }
      if (editing && asBlock) {
        const info = env.host?.blockInfo?.(editing.uid);
        if (info?.parentUid) {
          await data.block.create({ location: { "parent-uid": info.parentUid, order: (Number(info.order) || 0) + 1 + offset }, block: { string: text } });
          return true;
        }
      }
      const parent = fUid ?? caret?.uid ?? null;
      if (!parent) { env.toast("Click into a block first, then insert"); return false; }
      await data.block.create({ location: { "parent-uid": parent, order: "last" }, block: { string: text } });
      env.toast("Added as a child block");
      return true;
    } catch (error) {
      console.warn("[plexus] browse insert failed", error);
      env.toast("Could not insert that", { kind: "error" });
      return false;
    }
  };

  // An icon goes into the outline as an image: the SVG is uploaded to Roam, then one block holds it.
  const iconImage = async (item) => {
    const send = env.api?.file?.upload;
    const FileCtor = env.win?.File ?? globalThis.File;
    if (typeof send !== "function" || typeof FileCtor !== "function") { env.toast("Roam file upload is not available"); return null; }
    try {
      const file = new FileCtor([iconSvg(item.icon, { color: DEFAULT_COLOR, size: ICON_SIZE })], `${item.icon}.svg`, { type: "image/svg+xml" });
      const parsed = parseUploadResult(await send.call(env.api.file, { file, toast: { hide: true } }));
      return parsed?.url ? imageMarkdown(item.name, parsed.url) : null;
    } catch (error) {
      console.warn("[plexus] icon upload failed", error);
      return null;
    }
  };

  const insertOutline = async (list) => {
    const frames = list.map((i) => (i.kind === "dframe" ? outlineText(i) : null)).filter(Boolean);
    const text = list.filter((i) => i.kind !== "dframe").map(outlineText).filter(Boolean);
    const icons = list.filter((i) => i.kind === "icon");
    if (!text.length && !icons.length && !frames.length) { env.toast("That cannot go into a block"); return; }
    if (text.length) await writeOutline(text.join(" "));
    // A frame link is a region block, which renders only as the whole block: each frame gets a block of its own.
    for (let i = 0; i < frames.length; i++) await writeOutline(frames[i], { asBlock: true, offset: i });
    if (!icons.length) return;
    const images = [];
    for (const icon of icons) { const md = await iconImage(icon); if (md) images.push(md); }
    if (!images.length) { env.toast("Could not upload that icon", { kind: "error" }); return; }
    await writeOutline(images.join(" "), { asBlock: true, offset: frames.length });
  };

  // ---- a drawing's frames and saved regions (the drill-down)
  const drillOf = (item) => {
    let elements = [];
    let regions = [];
    try { elements = env.host?.drawing?.(item.id)?.elements ?? []; } catch { elements = []; }
    try { regions = env.host?.regionsOf?.(item.id) ?? []; } catch { regions = []; }
    return drillItems(item, { elements, regions, uses: usesNow() });
  };
  const drillSpec = {
    label: "Frames and regions (Right arrow in a list, Alt+Right in a grid)",
    empty: "No frames or saved regions in this drawing.",
    can: (item) => item.kind === "drawing",
    load: drillOf,
  };

  const blobThumb = async (uid, render) => {
    const blob = await env.plexus()?.thumbnail?.(uid, { maxWidth: THUMB_WIDTH, render });
    const url = blob ? objectUrl(blob) : null;
    return url ? { url } : null;
  };
  const drilledThumb = (item) => (item.kind === "dframe" ? { shapes: miniShapes([item.frame, ...item.children]) } : blobThumb(item.id, true));

  const openDrilled = (item) => {
    const api = env.plexus();
    if (!api?.open) { env.toast("Could not open that"); return undefined; }
    const run = item.kind === "dframe" ? api.open(item.drawingUid, { frame: item.frameId }) : api.open(item.id, { region: true });
    return Promise.resolve(run).catch(() => env.toast("Could not open that"));
  };

  const regionsOnCanvas = (list, at = null) => {
    const ed = env.need();
    if (!ed) return;
    const c = at ?? env.center(ed.app);
    const anchors = list.map((i) => makeEmbedAnchor({ ref: `((${i.id}))`, label: i.name, x: 0, y: 0, width: 360, height: 240 }));
    const elements = list.length === 1
      ? makeEmbedAnchor({ ref: `((${list[0].id}))`, label: list[0].name, x: c.x - 180, y: c.y - 120, width: 360, height: 240 })
      : placeInRow(anchors, c);
    if (elements.length) insertHere(ed, list.length === 1 ? "Insert region" : "Insert regions", elements);
  };

  // A selection of several kinds (drawings, icons, shapes, regions) goes in as one row and one undo step.
  const CANVAS_KINDS = new Set(["frame", "dframe", "image"]);
  const MIXABLE = new Set(["drawing", "icon", "library", "region", ...CANVAS_KINDS]);
  const IMAGE_MAX = 480;
  // A frame goes in as an embed of its region block: an existing one, else a new one under the frame's drawing.
  const frameRegionUid = async (drawingUid, frameId, name) => {
    const found = (env.host?.regionsOf?.(drawingUid) ?? []).find(({ region }) => region?.kind === "frame" && region.frameId === frameId);
    if (found?.uid) return found.uid;
    const text = frameRefText({ drawingUid, frameId, name });
    return text ? env.host?.createRegion?.(drawingUid, text) ?? null : null;
  };
  const frameCard = async (item, ed) => {
    const drawingUid = item.kind === "dframe" ? item.drawingUid : ed.drawingUid;
    const frameId = item.kind === "dframe" ? item.frameId : item.id;
    try {
      const uid = await frameRegionUid(drawingUid, frameId, item.name);
      return uid ? makeEmbedAnchor({ ref: `((${uid}))`, label: item.name, x: 0, y: 0, width: 360, height: 240 }) : null;
    } catch (error) {
      console.warn("[plexus] browse frame failed", error);
      return null;
    }
  };
  const imageCopy = (item, ed) => {
    const src = env.all(ed.app).find((e) => e.id === item.id && !e.isDeleted && e.type === "image");
    if (!src) return null;
    const w = Number(src.width) || 0;
    const h = Number(src.height) || 0;
    if (!(w > 0) || !(h > 0)) return null;
    const k = Math.min(1, IMAGE_MAX / Math.max(w, h));
    const copy = duplicateImage(src, { id: env.newId(), fileId: src.fileId });
    return [{ ...copy, x: 0, y: 0, width: w * k, height: h * k, angle: 0, frameId: null, groupIds: [] }];
  };
  const groupFor = (item, ed, color) => {
    try {
      if (item.kind === "frame" || item.kind === "dframe") return frameCard(item, ed);
      if (item.kind === "image") return imageCopy(item, ed);
      if (item.kind === "drawing" || item.kind === "region") {
        if (item.id === ed.drawingUid) return null;
        return makeEmbedAnchor({ ref: `((${item.id}))`, label: item.name, x: 0, y: 0, width: 360, height: 240 });
      }
      if (item.kind === "icon") {
        const out = svgToElements(iconSvg(item.icon, { color }), { size: browseInsertWidth() || ICON_SIZE, center: [0, 0], newId: env.newId, groupId: env.newId(), currentColor: color });
        return !out.error && out.elements.length ? out.elements : null;
      }
      const build = (raw) => { const els = buildFromElements(item, raw ?? []); return els.length ? els : null; };
      if (needsAsyncElements(item)) return loadShapeElements(item).then(build, () => null);
      return build(shapeElements(item));
    } catch (error) { console.warn("[plexus] browse build failed", error); return null; }
  };
  const insertMixed = (list, at = null) => {
    const ed = env.need();
    if (!ed) return undefined;
    const color = strokeColor(ed);
    const parts = list.map((item) => groupFor(item, ed, color));
    const place = (found) => {
      const groups = found.filter((g) => g && g.length);
      if (!groups.length) { env.toast("Could not place those"); return; }
      const elements = placeInRow(groups, at ?? env.center(ed.app));
      if (elements.length) insertHere(ed, groups.length === 1 ? "Insert item" : `Insert ${groups.length} items`, elements);
    };
    if (parts.some((p) => p && typeof p.then === "function")) return Promise.all(parts).then(place);
    place(parts);
    return undefined;
  };
  const mixed = (items) => {
    const mine = items.filter((i) => MIXABLE.has(i.kind));
    return new Set(mine.map((i) => i.kind)).size > 1 || mine.some((i) => CANVAS_KINDS.has(i.kind)) ? mine : null;
  };

  // Every tab goes through this: tiles from a drill-down, and inserts into the outline while the panel is by Roam's
  // main window. The tab's own handlers see only their own kinds.
  const placed = (spec) => {
    const own = (items) => items.filter((i) => DRILLED.has(i.kind));
    const rest = (items) => items.filter((i) => !DRILLED.has(i.kind));
    return {
      ...spec,
      variant: () => (outline() ? "outline" : "canvas"),
      insertLabel: (item) => (outline() ? "Insert into the block" : spec.insertLabel ?? "Insert on this canvas"),
      drill: spec.drillable ? drillSpec : undefined,
      thumb: (item) => (DRILLED.has(item.kind) ? drilledThumb(item) : spec.thumb?.(item) ?? null),
      onActivate: (items, opts) => {
        const mine = own(items);
        if (mine.length) return openDrilled(mine[0]);
        return spec.onActivate?.(rest(items), opts);
      },
      onSelect: spec.onSelect ? (items) => { const r = rest(items); if (r.length) spec.onSelect(r); } : undefined,
      onInsert: (items) => {
        if (outline()) return insertOutline(items);
        const many = mixed(items);
        if (many) {
          const others = rest(items.filter((i) => !MIXABLE.has(i.kind)));
          if (others.length) spec.onInsert?.(others);
          return insertMixed(many);
        }
        const regions = items.filter((i) => i.kind === "region");
        if (regions.length) regionsOnCanvas(regions);
        const r = rest(items);
        return r.length ? spec.onInsert?.(r) : undefined;
      },
      canInsert: (item) => {
        if (outline()) return !!outlineText(item) || item.kind === "icon";
        if (item.kind === "region" || CANVAS_KINDS.has(item.kind)) return true;
        return !!spec.onInsert && (spec.canInsert?.(item) ?? true);
      },
      onDrop: (items, at) => {
        const many = mixed(items);
        if (many) {
          const others = rest(items.filter((i) => !MIXABLE.has(i.kind)));
          if (others.length) spec.onDrop?.(others, at);
          return insertMixed(many, at);
        }
        const regions = items.filter((i) => i.kind === "region");
        if (regions.length) regionsOnCanvas(regions, at);
        const r = rest(items);
        if (r.length) spec.onDrop?.(r, at);
      },
      canDrop: (item) => {
        if (outline()) return item.kind !== "dframe" && !!outlineText(item);
        if (item.kind === "region" || CANVAS_KINDS.has(item.kind)) return true;
        return !!spec.onDrop && (spec.canDrop?.(item) ?? true);
      },
      dragText: (items) => (outline() ? items.filter((i) => i.kind !== "dframe").map(outlineText).filter(Boolean).join(" ") : null),
    };
  };

  // NEW-06: block strings that describe a drawing for the filter: its children (and theirs, for roam/meta::) and the
  // top-level blocks of its page. Read once per drawing edit.
  const ruleFacts = new Map();
  const linesOf = (item) => {
    const hit = ruleFacts.get(item.id);
    if (hit && hit.rev === item.rev) return hit.lines;
    const lines = [];
    try {
      const raw = env.api?.data?.pull?.(RULE_PULL, [":block/uid", item.id]);
      for (const c of raw?.[":block/children"] ?? []) {
        lines.push(c?.[":block/string"]);
        for (const g of c?.[":block/children"] ?? []) lines.push(g?.[":block/string"]);
      }
      for (const c of raw?.[":block/page"]?.[":block/children"] ?? []) lines.push(c?.[":block/string"]);
    } catch (error) { console.warn("[plexus] browse filter read failed", error); }
    const kept = lines.filter((x) => typeof x === "string" && x).slice(0, RULE_LINES_CAP);
    ruleFacts.delete(item.id);
    ruleFacts.set(item.id, { rev: item.rev, lines: kept });
    if (ruleFacts.size > RULE_FACTS_CAP) ruleFacts.delete(ruleFacts.keys().next().value);
    return kept;
  };
  const taggedSets = (tags) => {
    const out = new Map();
    for (const t of tags) {
      const q = discoveryQuery({ rule: "tag", tag: t });
      if (q.error) { out.set(t, new Set()); continue; }
      try { out.set(t, new Set(mapDrawingRows(env.api.data.q(q.query, ...q.args)).map((r) => r.uid))); } catch (error) {
        console.warn("[plexus] browse tag rule failed", error);
        out.set(t, new Set());
      }
    }
    return out;
  };
  const applyRules = (state, list, filter) => {
    const { rules, error } = parseDiscoveryRules(filter);
    if (error) { state.error = error; return []; }
    if (!rules.length) return list;
    const tagged = taggedSets(ruleTags(rules));
    const needLines = rules.some((r) => r.type !== "tag");
    return list.filter((item) => matchesRules(item, rules, { lines: needLines ? linesOf(item) : [], tagged }));
  };

  const listDrawings = (state, rule, tag, filter = "") => {
    const ed = env.editor();
    let pageUid = ed?.drawingUid ? env.host?.blockInfo?.(ed.drawingUid)?.pageUid ?? null : null;
    if (!ed) { const f = focusedBlock()?.["block-uid"]; pageUid = f ? env.host?.blockInfo?.(f)?.pageUid ?? null : null; }
    const q = discoveryQuery({ rule, pageUid, tag });
    if (q.error) { state.error = ed || !outline() ? q.error : "Click into a block on the page first"; return []; }
    let list;
    try { list = drawingItems(mapDrawingRows(env.api.data.q(q.query, ...q.args))); } catch (error) {
      console.warn("[plexus] browse query failed", error);
      state.error = "Could not list drawings.";
      return [];
    }
    if (String(filter ?? "").trim()) list = applyRules(state, list, filter);
    const counts = usesNow();
    return list.map((i) => ({ ...i, note: usesNote(counts.get(i.id) ?? 0) }));
  };

  const filterHasFrames = async (list) => {
    const out = [];
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      let hit = frameScan.get(item.id);
      if (!hit || hit.rev !== item.rev) {
        let count = 0;
        try { count = frameItems(env.host?.drawing?.(item.id)?.elements ?? []).length; } catch { count = 0; }
        hit = { rev: item.rev, count };
        frameScan.set(item.id, hit);
        if (i % SCAN_CHUNK === SCAN_CHUNK - 1) await new Promise((r) => setTimeout(r, 0));
      }
      if (hit.count > 0) out.push({ ...item, note: joinNote(plural(hit.count, "frame"), item.note) });
    }
    return out;
  };

  // Drawings that have at least one frame. Each drawing is read once per edit, a few at a time so the page stays free.
  const framedDrawings = () => filterHasFrames(listDrawings({}, "graph", ""));

  const drawingThumb = (item) => blobThumb(item.id, false);

  // Lazy background indexing of drawings in yielding batches of 50 (uid + :edit/time cached in memory).
  const pullBatchRaw = async (uids) => {
    const data = env.api?.data;
    const idents = uids.map((u) => [":block/uid", u]);
    const mapFrom = (list) => {
      const byUid = new Map();
      for (const item of Array.isArray(list) ? list : []) {
        const obj = Array.isArray(item) ? item[0] : item;
        if (obj && typeof obj === "object" && !Array.isArray(obj) && typeof obj[":block/uid"] === "string") {
          byUid.set(obj[":block/uid"], obj);
        }
      }
      return byUid;
    };
    if (typeof data?.async?.pull_many === "function") {
      try { return mapFrom(await data.async.pull_many(DRAWING_INDEX_PULL, idents)); } catch { /* fallback */ }
    }
    if (typeof data?.async?.q === "function") {
      try { return mapFrom(await data.async.q(DRAWING_BATCH_QUERY, uids)); } catch { /* fallback */ }
    }
    if (typeof data?.pull_many === "function") {
      try { return mapFrom(data.pull_many(DRAWING_INDEX_PULL, idents)); } catch { /* fallback */ }
    }
    const byUid = new Map();
    if (typeof env.host?.pullBlock === "function") {
      for (const uid of uids) {
        try {
          const b = env.host.pullBlock(uid);
          if (b && b.uid) {
            byUid.set(uid, {
              ":block/uid": b.uid,
              ":block/string": b.string ?? "",
              ":edit/time": b.editTime ?? 0,
              ":block/children": (b.children ?? []).map((c) => ({ ":block/uid": c.uid, ":block/string": c.string ?? "", ":block/order": c.order ?? 0 })),
            });
          }
        } catch { /* ignore */ }
      }
    }
    return byUid;
  };

  const fetchIndexBatch = async (chunk) => {
    const uids = chunk.map((r) => r.id);
    const pulled = await pullBatchRaw(uids);
    const ed = env.editor();
    const out = [];
    for (let i = 0; i < chunk.length; i += 1) {
      const item = chunk[i];
      const rawPulled = pulled.get(item.id) ?? null;
      let elements = null;
      if (ed && ed.drawingUid === item.id) {
        try { elements = env.all(ed.app); } catch { elements = null; }
      } else if (typeof env.host?.drawing === "function") {
        try { elements = env.host.drawing(item.id)?.elements ?? null; } catch { elements = null; }
      }
      let regions = [];
      if (!rawPulled && typeof env.host?.regionsOf === "function") {
        try { regions = env.host.regionsOf(item.id) ?? []; } catch { regions = []; }
      }
      out.push(extractPulledDrawing(rawPulled, {
        uid: item.id,
        editTime: item.editTime,
        pageTitle: item.meta,
        label: item.name,
        elements,
        regions,
      }));
    }
    return out;
  };

  const scheduleDrawingIndex = (list) => {
    const rows = Array.isArray(list) ? list : [];
    drawingIndex.seed(rows);
    if (!rows.length) return;
    const ed = env.editor();
    const forceUids = ed?.drawingUid ? [ed.drawingUid] : null;
    if (!drawingIndex.stale(rows, { forceUids }).length) return;
    const myRun = ++indexRunId;
    const run = async () => {
      await new Promise((r) => setTimeout(r, 0));
      if (disposed || myRun !== indexRunId) return;
      await indexDrawingsInBatches(drawingIndex, rows, {
        batchSize: INDEX_BATCH_SIZE,
        prune: where.rule === "graph",
        forceUids,
        fetchBatch: fetchIndexBatch,
        isCancelled: () => disposed || myRun !== indexRunId,
        onBatch: () => {
          if (disposed || myRun !== indexRunId) return;
          if (String(drawingsTab?.peek?.()?.state?.query ?? "").trim()) drawingsTab.repaint?.();
        },
      });
    };
    run().catch((error) => console.warn("[plexus] drawing search index failed", error));
  };

  const searchDrawings = (list, query) => {
    const trimmed = String(query ?? "").trim();
    if (!trimmed) return list;
    if (!searchInside) {
      const words = trimmed.toLowerCase().split(/[\s,]+/).filter(Boolean);
      return list.filter((item) => {
        const hay = `${item.name ?? ""} ${item.meta ?? ""}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      });
    }
    drawingIndex.seed(list);
    const byId = new Map(list.map((i) => [i.id, i]));
    const hits = drawingIndex.search(trimmed, { uids: byId.keys() });
    const out = [];
    for (const hit of hits) {
      const base = byId.get(hit.uid);
      if (!base) continue;
      out.push({ ...base, match: hit.match });
    }
    return out;
  };

  const glideToTarget = async (app, target, { fromWhole = true } = {}) => {
    if (!app || !target) return false;
    const resolved = resolveMatchElements(env.all(app), target);
    const bbox = commonBounds(resolved);
    if (!bbox) return false;
    const settings = env.settings?.() ?? {};
    const maxZoom = Number.isFinite(Number(settings.zoomCap)) && Number(settings.zoomCap) > 0 ? Number(settings.zoomCap) : 1;
    const animate = motionOk(env.doc, settings.animation);
    await zoomIntoRegion(app, bbox, { doc: env.doc, animate, pulse: true, maxZoom, fromWhole });
    return true;
  };

  const openDrawing = (item, opts = {}) => {
    const id = typeof item === "string" ? item : item?.id ?? item?.drawingUid;
    const api = env.plexus();
    if (!id || !api?.open) { env.toast("Could not open that drawing"); return undefined; }
    const sidebar = !!opts?.sidebar;
    const target = typeof item === "string" ? null : item?.match?.target ?? null;
    if (target?.regionUid) {
      return Promise.resolve(api.open(target.regionUid, { region: true, ...(sidebar ? { sidebar: true } : {}) }))
        .catch(() => env.toast("Could not open that drawing"));
    }
    if (target) {
      const cur = env.editor();
      if (cur && cur.drawingUid === id && !sidebar) {
        return glideToTarget(cur.app, target, { fromWhole: false }).catch(() => {});
      }
      // whenOpen refuses while another drawing is open, so then the drawing opens the plain way and glides only if it is ready.
      const ready = !cur && typeof api.whenOpen === "function"
        ? api.whenOpen(id, { sidebar })
        : api.open(id, sidebar ? { sidebar: true } : undefined);
      return Promise.resolve(ready)
        .then(async () => {
          const opened = env.editor();
          if (opened?.app && opened.drawingUid === id) {
            await glideToTarget(opened.app, target, { fromWhole: true });
          }
        })
        .catch(() => env.toast("Could not open that drawing"));
    }
    return Promise.resolve(api.open(id, sidebar ? { sidebar: true } : undefined))
      .catch(() => env.toast("Could not open that drawing"));
  };

  // Batched `:block/_refs` pull per visible window of graph-library tiles; built-in and device tiles get no count.
  const syncLibraryUsage = (visibleItems, tileNodeOf) => {
    const graphItems = (Array.isArray(visibleItems) ? visibleItems : []).filter(
      (it) => it && it.kind === "library" && it.source === "page" && (it.blockUid || it.uid),
    );
    if (!graphItems.length) return;
    const missing = [];
    for (const it of graphItems) {
      const uid = it.blockUid ?? it.uid;
      if (shapeUsageCache.get(uid) === undefined) missing.push(uid);
    }
    if (missing.length) {
      const fetched = pages().usageFor(missing);
      for (const uid of missing) {
        shapeUsageCache.set(uid, fetched.get(uid) ?? { count: 0, drawings: [] });
      }
    }
    for (const it of graphItems) {
      const node = tileNodeOf(it.key);
      if (!node) continue;
      const uid = it.blockUid ?? it.uid;
      const usage = shapeUsageCache.get(uid);
      const label = shapeUsageLabel(usage?.count ?? 0);
      const existing = node.querySelector?.(".plexus-rb-usage")
        ?? (Array.isArray(node.children) ? node.children.find((c) => String(c?.className ?? "").split(/\s+/).includes("plexus-rb-usage")) : null);
      if (!label) {
        existing?.remove?.();
        continue;
      }
      if (existing) {
        existing.textContent = label;
        existing._plexusDrawings = usage.drawings;
        continue;
      }
      const btn = env.doc.createElement("button");
      btn.type = "button";
      btn.className = "plexus-rb-usage";
      btn.textContent = label;
      btn.title = "Click to see drawings using this shape";
      btn._plexusDrawings = usage.drawings;
      btn.addEventListener("click", (e) => {
        e.stopPropagation?.();
        e.preventDefault?.();
        const drawings = btn._plexusDrawings ?? [];
        if (!drawings.length) return;
        const dark = env.editor()?.app?.state?.theme === "dark";
        openShapeUsagePopover({
          doc: env.doc,
          anchor: btn,
          title: it.name,
          drawings,
          dark,
          onOpen: (d, opts) => openDrawing(d.drawingUid, opts),
          onUpdateAll: () => updateUses(it),
        });
      });
      node.append(btn);
    }
  };

  const regionList = () => {
    let rows = [];
    try { rows = env.api?.data?.q?.(REGION_ROWS_QUERY) ?? []; } catch (error) { console.warn("[plexus] browse regions query failed", error); }
    return regionItems(rows, usesNow());
  };

  // ---- the tabs
  const specs = () => [
    {
      id: "drawings", title: "Drawings",
      placeholder: () => (searchInside ? "Search inside drawings, frames, text, #tags…" : "Search drawings or pages"),
      insertLabel: "Insert on this canvas", drillable: true, keepSearchOrder: true,
      assetGroups: currentAssetGroups,
      filterExtras: applyBrowseFilters,
      onSettings: openBrowseSettings,
      splitDrawer: { ...drillSpec, label: "Preview frames in split pane" },
      hasFilter: () => !!where.hasFrames || !!String(where.filter ?? "").trim(),
      sorts: [{ id: "recent", label: "Recent" }, { id: "name", label: "Name" }],
      empty: () => (where.hasFrames ? "No drawings with frames match here." : "No drawings found here. Try a wider place to look."),
      load: (state) => {
        const list = listDrawings(state, where.rule, where.tag, where.filter);
        if (where.hasFrames) {
          return filterHasFrames(list).then((framed) => {
            lastDrawingsList = framed;
            if (searchInside) scheduleDrawingIndex(framed);
            return framed;
          });
        }
        lastDrawingsList = list;
        if (searchInside) scheduleDrawingIndex(list);
        return list;
      },
      search: searchDrawings,
      searchMenu: [{
        id: "search-inside",
        label: "Search inside drawings",
        checked: () => searchInside,
        toggle: () => {
          searchInside = !searchInside;
          if (searchInside) scheduleDrawingIndex(lastDrawingsList);
        },
      }],
      shiftActivates: (item, state) => !!String(state?.query ?? "").trim() && !!item?.match,
      thumb: drawingThumb,
      onActivate: ([item], opts) => openDrawing(item, opts),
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
        const filter = doc.createElement("input");
        filter.type = "text";
        filter.className = "plexus-rb-search plexus-rb-filter";
        filter.placeholder = "Filter: /regex/i; Status:: Done; #tag";
        filter.title = "Clauses split by ; all must hold. /pattern/ tries the name, page and attributes; Name:: value; #tag; plain words";
        filter.value = where.filter;
        const commitFilter = () => { if (filter.value !== where.filter) { where.filter = filter.value; reload(); } };
        filter.addEventListener("change", commitFilter);
        filter.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault?.(); where.filter = filter.value; reload(); } });
        const hasFramesBtn = doc.createElement("button");
        hasFramesBtn.type = "button";
        hasFramesBtn.className = `plexus-rb-chip plexus-rb-has-frames${where.hasFrames ? " is-on" : ""}`;
        hasFramesBtn.textContent = "Has frames";
        hasFramesBtn.title = "Show only drawings that contain named frames";
        hasFramesBtn.setAttribute?.("aria-pressed", where.hasFrames ? "true" : "false");
        hasFramesBtn.addEventListener("click", (e) => {
          e.stopPropagation?.();
          where.hasFrames = !where.hasFrames;
          hasFramesBtn.setAttribute?.("aria-pressed", where.hasFrames ? "true" : "false");
          try { where.hasFrames ? hasFramesBtn.classList?.add("is-on") : hasFramesBtn.classList?.remove("is-on"); } catch { /* detached */ }
          reload();
        });
        wrap.append(label, hasFramesBtn, tag, filter);
        slot.append(wrap);
      },
    },
    {
      id: "frames", title: "Frames", placeholder: "Search frames", drillable: true,
      // In a drawing: its frames. By Roam's main window: the drawings that have frames, each opening onto them.
      empty: () => (env.editor() ? "No frames yet. Draw one with F." : outline() ? "No drawing has a frame yet." : "Open a drawing to see its frames."),
      load() {
        const ed = env.editor();
        if (!ed && outline()) return framedDrawings();
        return ed ? frameItems(env.all(ed.app)) : [];
      },
      thumb: (item) => (item.kind === "drawing" ? drawingThumb(item) : { shapes: miniShapes([item.frame, ...item.children]) }),
      onActivate: (list) => {
        if (list[0]?.kind === "drawing") return openDrawing(list[0]);
        const ed = env.need();
        if (ed) goTo(ed, list, "fit");
        return undefined;
      },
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
      id: "regions", title: "Regions", placeholder: "Search saved regions", mainOnly: true,
      empty: "No saved regions yet. In a drawing, select shapes and run Create region.",
      load: regionList,
      thumb: (item) => blobThumb(item.id, true),
      onActivate: ([item]) => openDrilled(item),
    },
    {
      id: "icons", title: "Icons", placeholder: "Search icons", insertLabel: "Insert icon",
      assetGroups: currentAssetGroups,
      filterExtras: applyBrowseFilters,
      onSettings: openBrowseSettings,
      empty: "No icons match.",
      load: () => iconItems(),
      search: searchIconItems,
      thumb: (item) => ({ markup: iconSvg(item.icon, { color: "currentColor", size: 32 }) }),
      onActivate: (list) => insertIcons(list),
      onInsert: insertIcons,
      onDrop: insertIcons,
    },
    {
      id: "library", title: "Library", placeholder: "Search shapes, keywords or #category", insertLabel: "Insert on this canvas",
      virtual: true,
      assetGroups: currentAssetGroups,
      filterExtras: applyBrowseFilters,
      onSettings: openBrowseSettings,
      hasFilter: () => !!activeCategory,
      search: (list, query) => searchShapes(list, query, { category: activeCategory }),
      empty: () => {
        const libs = pages().list();
        const active = resolveLibraryChoice(libs, builtinLibraries());
        if (active.kind === "all") return "No shapes found across your libraries.";
        if (active.kind === "graph") return LIBRARY_EMPTY_GRAPH;
        if (active.kind === "builtin") return "No shapes in this library.";
        return "No shapes saved on this computer yet. Select shapes and press Add selection.";
      },
      load() {
        startLibraryWatch();
        shapeUsageCache.clear();
        const libs = pages().list();
        const builtins = builtinLibraries();
        const active = resolveLibraryChoice(libs, builtins);
        libraryChoice = active;
        chooser?.rebuild(libs, builtins);
        const finalize = (rows) => {
          chooser?.rebuildCategories(rows);
          return rows;
        };
        if (active.kind === "all") return thenRows(loadEveryShape(), finalize);
        if (active.kind === "graph") {
          const storePages = pages();
          if (typeof storePages.loadShapes === "function") {
            return storePages.loadShapes(active.name).then((rows) => finalize(pageShapeRows(active.name, rows)));
          }
          return finalize(pageShapeRows(active.name, storePages.shapes(active.name)));
        }
        if (active.kind === "builtin") {
          const hit = builtins.find((b) => b.id === active.id);
          return finalize(hit ? builtinShapeRows(hit) : []);
        }
        const frameworks = frameworkRows(FRAMEWORKS, groupName);
        return thenRows(deviceRows(), (device) => finalize([...device, ...frameworks]));
      },
      onMatchCount(shownCount, totalCount) {
        chooser?.setCount?.(shownCount, totalCount);
      },
      topControls(slot, { reload, repaint, on }) {
        const doc = env.doc;
        const wrap = doc.createElement("div");
        wrap.className = "plexus-rb-lib-top";

        const bar = doc.createElement("div");
        bar.className = "plexus-rb-lib-bar";
        const addSelBtn = doc.createElement("button");
        addSelBtn.type = "button";
        addSelBtn.className = "plexus-rb-chip plexus-rb-add-sel";
        addSelBtn.textContent = "Add selection";
        const importBtn = doc.createElement("button");
        importBtn.type = "button";
        importBtn.className = "plexus-rb-chip plexus-rb-chip--quiet plexus-rb-lib-import";
        importBtn.textContent = "Import…";
        importBtn.title = "Import a shared .excalidrawlib file or URL";
        const sync = doc.createElement("span");
        sync.className = "plexus-rb-sync";
        const countEl = doc.createElement("span");
        countEl.className = "plexus-rb-lib-count";
        countEl.hidden = true;
        bar.append(addSelBtn, sync, countEl, importBtn);

        const inlineBox = doc.createElement("div");
        inlineBox.className = "plexus-rb-lib-inline";
        inlineBox.hidden = true;

        const targetRow = doc.createElement("div");
        targetRow.className = "plexus-rb-lib-inline-row plexus-rb-lib-target-row";
        const targetSelect = doc.createElement("select");
        targetSelect.className = "plexus-rb-select plexus-rb-lib-target";
        targetSelect.setAttribute?.("aria-label", "Target library");
        const addToTargetBtn = doc.createElement("button");
        addToTargetBtn.type = "button";
        addToTargetBtn.className = "plexus-rb-chip plexus-rb-lib-add";
        addToTargetBtn.textContent = "Add";
        targetRow.append(targetSelect, addToTargetBtn);

        const createRow = doc.createElement("div");
        createRow.className = "plexus-rb-lib-inline-row plexus-rb-lib-create-row";
        const nameInput = doc.createElement("input");
        nameInput.type = "text";
        nameInput.className = "plexus-rb-lib-name";
        nameInput.placeholder = "Name your library";
        nameInput.setAttribute?.("aria-label", "Name your library");
        nameInput.value = "My shapes";
        const createBtn = doc.createElement("button");
        createBtn.type = "button";
        createBtn.className = "plexus-rb-chip plexus-rb-lib-create";
        createBtn.textContent = "Create and add";
        const cancelBtn = doc.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "plexus-rb-chip plexus-rb-chip--quiet plexus-rb-lib-cancel";
        cancelBtn.textContent = "Cancel";
        createRow.append(nameInput, createBtn, cancelBtn);
        inlineBox.append(targetRow, createRow);

        const chipRow = doc.createElement("div");
        chipRow.className = "plexus-rb-lib-chips";
        chipRow.setAttribute?.("aria-label", "Shape libraries");

        const catRow = doc.createElement("div");
        catRow.className = "plexus-rb-cat-chips";
        catRow.setAttribute?.("aria-label", "Shape categories");

        wrap.append(bar, inlineBox, chipRow, catRow);
        slot.append(wrap);

        let pending = null;

        const setChipPressed = (btn, value) => {
          btn.setAttribute?.("aria-pressed", value ? "true" : "false");
          try { value ? btn.classList?.add("is-on") : btn.classList?.remove("is-on"); } catch { /* detached */ }
        };

        const showSync = () => {
          const active = resolveLibraryChoice(pages().list(), builtinLibraries());
          const graph = active.kind === "graph";
          const device = active.kind === "device";
          sync.innerHTML = graph ? uiIconSvg("cloud", { size: 14 }) : device ? uiIconSvg("laptop", { size: 14 }) : "";
          sync.title = graph ? SYNCED_NOTE : device ? DEVICE_NOTE : "";
          sync.hidden = !graph && !device;
        };

        const fillTargetSelect = (libs) => {
          targetSelect.replaceChildren();
          for (const l of libs) {
            const o = doc.createElement("option");
            o.value = l.name;
            o.textContent = l.name;
            targetSelect.append(o);
          }
          if (libs.length) targetSelect.value = libs[0].name;
          targetRow.hidden = libs.length === 0;
          createBtn.textContent = libs.length > 0 ? "Create" : "Create and add";
        };

        const closeInline = () => {
          pending = null;
          inlineBox.hidden = true;
          addSelBtn.hidden = false;
        };

        const openInline = (payload = null) => {
          pending = payload;
          const libs = pages().list();
          fillTargetSelect(libs);
          nameInput.value = "My shapes";
          addSelBtn.hidden = true;
          inlineBox.hidden = false;
          try { nameInput.focus?.(); nameInput.select?.(); } catch { /* detached */ }
        };

        const captureSelection = () => {
          const ed = env.need();
          if (!ed) return null;
          const els = env.selected?.(ed.app) ?? [];
          if (!els.length) { env.toast("Select something first"); return null; }
          const { items, images } = libraryItems(els, els.map((el) => el.id), { newId: env.newId });
          if (!items.length) {
            env.toast(images ? "Images cannot go into a library" : "Select something first");
            return null;
          }
          return { items, images };
        };

        const writeToGraph = async (target, items, images = 0) => {
          if (env.scripted?.()) {
            env.toast("Writing to a library page is not available in a scripted run");
            return false;
          }
          env.toast("Writing to the library…");
          const res = await pages().add(target, items, { onProgress: ({ message }) => env.toast(message) });
          if (res.added) {
            const imgNote = images ? `; ${plural(images, "image")} left out` : "";
            const skipNote = res.skipped ? `; ${plural(res.skipped, "shape")} left out` : "";
            const warnNote = res.warning ? `. ${res.warning}` : "";
            env.toast(`Added ${plural(res.added, "shape")} to ${target}${skipNote}${imgNote}${res.error ? `. ${res.error}` : ""}${warnNote}`);
            reload();
            return true;
          }
          env.toast(res.error ?? "Nothing was added", { kind: "error" });
          reload();
          return false;
        };

        const handleAddSelection = async () => {
          const captured = captureSelection();
          if (!captured) return;
          const libs = pages().list();
          const active = resolveLibraryChoice(libs, builtinLibraries());
          if (!libs.length || active.kind === "builtin" || active.kind === "all") {
            openInline(captured);
            return;
          }
          if (active.kind === "graph") {
            setLibraryChoice(active);
            await writeToGraph(active.name, captured.items, captured.images);
            return;
          }
          // "This computer" when graph libraries exist: save to device library directly.
          const res = await pages().add(DEVICE, captured.items);
          if (res.added) {
            const imgNote = captured.images ? `; ${plural(captured.images, "image")} left out` : "";
            env.toast(`Added ${plural(res.added, "shape")} to ${COMPUTER_LABEL}${imgNote}`);
            reload();
          } else {
            env.toast(res.error ?? "Nothing was added", { kind: "error" });
          }
        };

        const submitCreate = async () => {
          const libs = pages().list();
          const check = checkLibraryName(nameInput.value, libs.map((l) => l.name));
          if (check.error) { env.toast(check.error, { kind: "error" }); nameInput.focus?.(); return; }
          const payload = pending ?? captureSelection();
          if (!payload?.items?.length) return;
          const made = await pages().create(check.name);
          if (made.error) { env.toast(made.error, { kind: "error" }); nameInput.focus?.(); return; }
          closeInline();
          setLibraryChoice({ kind: "graph", name: made.name });
          await writeToGraph(made.name, payload.items, payload.images ?? 0);
        };

        const submitExisting = async () => {
          const target = targetSelect.value;
          if (!target) return;
          const payload = pending ?? captureSelection();
          if (!payload?.items?.length) return;
          closeInline();
          setLibraryChoice({ kind: "graph", name: target });
          await writeToGraph(target, payload.items, payload.images ?? 0);
        };

        const installBuiltin = async (builtinId) => {
          if (env.scripted?.()) {
            env.toast("Writing to a library page is not available in a scripted run");
            return;
          }
          const lib = builtinLibraries().find((b) => b.id === builtinId);
          if (!lib) return;
          const rawItems = typeof lib.getItems === "function" ? lib.getItems() : (lib.items ?? []);
          const items = rawItems.map((it) => ({
            name: it.name,
            category: it.category ?? null,
            keywords: Array.isArray(it.keywords) ? it.keywords : [],
            elements: it.elements,
          }));
          if (!items.length) { env.toast("That library has no shapes"); return; }
          const target = targetNameForBuiltin(lib);
          env.toast(`Adding ${items.length} shapes to ${target}…`);
          const res = await pages().installShapes(target, items, { onProgress: ({ message }) => env.toast(message) });
          setLibraryChoice({ kind: "graph", name: target });
          activeCategory = null;
          if (res.added > 0) {
            env.toast(`Added ${plural(res.added, "shape")} to ${target}${res.error ? `. ${res.error}` : ""}`);
          } else if (res.skipped > 0 && !res.error) {
            env.toast(`All shapes are already in ${target}`);
          } else {
            env.toast(res.error ?? "Nothing was added", { kind: "error" });
          }
          reload();
        };

        const rebuildCategories = (rows) => {
          const counts = countShapeCategories(rows);
          if (activeCategory && !counts.has(activeCategory)) activeCategory = null;
          catRow.replaceChildren();
          for (const cat of SHAPE_CATEGORIES) {
            const count = counts.get(cat.id) ?? 0;
            if (!count) continue;
            const chip = doc.createElement("button");
            chip.type = "button";
            chip.className = "plexus-rb-chip plexus-rb-cat-chip";
            chip.setAttribute?.("data-cat-id", cat.id);
            chip.textContent = `${cat.name} (${count})`;
            chip.title = cat.hint;
            setChipPressed(chip, activeCategory === cat.id);
            catRow.append(chip);
          }
        };

        const setCount = (shownCount, totalCount) => {
          if (!totalCount) { countEl.hidden = true; countEl.textContent = ""; return; }
          countEl.hidden = false;
          const fmt = (n) => Number(n).toLocaleString("en-US");
          countEl.textContent = shownCount === totalCount
            ? `${fmt(totalCount)} ${totalCount === 1 ? "shape" : "shapes"}`
            : `${fmt(shownCount)} / ${fmt(totalCount)}`;
        };

        const rebuild = (libs, builtins = builtinLibraries()) => {
          const entries = builtinChipEntries(libs, builtins).filter((e) => !e.chip.hidden);
          const active = resolveLibraryChoice(libs, builtins);
          libraryChoice = active;
          chipRow.replaceChildren();
          if (libs.length + entries.length > 0) {
            const allChip = doc.createElement("button");
            allChip.type = "button";
            allChip.className = "plexus-rb-chip plexus-rb-lib-all";
            allChip.textContent = "All";
            allChip.title = "All shape libraries";
            allChip.setAttribute?.("data-lib-kind", "all");
            setChipPressed(allChip, active.kind === "all");
            chipRow.append(allChip);
          }
          if (libs.length > MANY_LIBS_THRESHOLD) {
            const sel = doc.createElement("select");
            sel.className = "plexus-rb-select plexus-rb-lib-select";
            sel.setAttribute?.("aria-label", "Choose shape library");
            const optNone = doc.createElement("option");
            optNone.value = "";
            optNone.textContent = `Libraries (${libs.length})…`;
            sel.append(optNone);
            for (const l of libs) {
              const o = doc.createElement("option");
              o.value = l.name;
              o.textContent = l.name;
              sel.append(o);
            }
            sel.value = active.kind === "graph" ? active.name : "";
            sel.addEventListener("change", () => {
              if (!sel.value) return;
              setLibraryChoice({ kind: "graph", name: sel.value });
              activeCategory = null;
              closeInline();
              showSync();
              reload();
            });
            chipRow.append(sel);
          } else {
            for (const l of libs) {
              const chip = doc.createElement("button");
              chip.type = "button";
              chip.className = "plexus-rb-chip plexus-rb-lib-chip";
              chip.textContent = l.name;
              chip.title = SYNCED_NOTE;
              chip.setAttribute?.("data-lib-kind", "graph");
              chip.setAttribute?.("data-lib-name", l.name);
              setChipPressed(chip, active.kind === "graph" && active.name === l.name);
              chipRow.append(chip);
            }
          }
          for (const { builtin: b, chip: state } of entries) {
            const group = doc.createElement("span");
            group.className = "plexus-rb-lib-chip-wrap";
            const chip = doc.createElement("button");
            chip.type = "button";
            chip.className = "plexus-rb-chip plexus-rb-lib-chip plexus-rb-lib-chip--readonly";
            chip.textContent = state.label;
            chip.title = "Built-in (read-only)";
            chip.setAttribute?.("data-lib-kind", "builtin");
            chip.setAttribute?.("data-lib-id", b.id);
            setChipPressed(chip, active.kind === "builtin" && active.id === b.id);
            const installBtn = doc.createElement("button");
            installBtn.type = "button";
            installBtn.className = "plexus-rb-chip plexus-rb-chip--quiet plexus-rb-lib-copyall";
            installBtn.textContent = state.buttonLabel;
            installBtn.setAttribute?.("data-install-builtin", b.id);
            group.append(chip, installBtn);
            chipRow.append(group);
          }
          const devChip = doc.createElement("button");
          devChip.type = "button";
          devChip.className = "plexus-rb-chip plexus-rb-lib-chip";
          devChip.textContent = COMPUTER_LABEL;
          devChip.title = DEVICE_NOTE;
          devChip.setAttribute?.("data-lib-kind", "device");
          setChipPressed(devChip, active.kind === "device");
          chipRow.append(devChip);
          if (!inlineBox.hidden) fillTargetSelect(libs);
          showSync();
        };

        chooser = { rebuild, rebuildCategories, setCount, openInline, closeInline };
        rebuild(pages().list(), builtinLibraries());

        on(addSelBtn, "click", (e) => {
          e.stopPropagation?.();
          handleAddSelection().catch((error) => console.warn("[plexus] add selection failed", error));
        });
        const afterImport = (targetName) => {
          setLibraryChoice({ kind: "graph", name: targetName });
          activeCategory = null;
          reload();
        };
        on(importBtn, "click", (e) => {
          e.stopPropagation?.();
          openLibraryImportFlow(env, { onDone: afterImport });
        });
        const pane = slot.parentNode;
        if (pane?.addEventListener) {
          const hasFile = (e) => {
            const types = e?.dataTransfer?.types;
            return Array.isArray(types) ? types.includes("Files") : typeof types?.includes === "function" ? types.includes("Files") : !!e?.dataTransfer?.files?.length;
          };
          on(pane, "dragover", (e) => {
            if (!hasFile(e)) return;
            e.preventDefault?.();
            try { if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; } catch { /* read-only */ }
            pane.classList?.add("plexus-rb-drop-target");
          });
          on(pane, "dragleave", (e) => {
            if (e.target === pane) pane.classList?.remove("plexus-rb-drop-target");
          });
          on(pane, "drop", (e) => {
            pane.classList?.remove("plexus-rb-drop-target");
            const file = e?.dataTransfer?.files?.[0];
            if (!file) return;
            const name = String(file.name ?? "").toLowerCase();
            if (name && !name.endsWith(".excalidrawlib") && !name.endsWith(".json")) return;
            e.preventDefault?.();
            e.stopPropagation?.();
            importDroppedLibraryFile(env, file, { onDone: afterImport }).catch((error) => console.warn("[plexus] drop library failed", error));
          });
        }
        on(addToTargetBtn, "click", (e) => {
          e.stopPropagation?.();
          submitExisting().catch((error) => console.warn("[plexus] add to library failed", error));
        });
        on(createBtn, "click", (e) => {
          e.stopPropagation?.();
          submitCreate().catch((error) => console.warn("[plexus] create library failed", error));
        });
        on(cancelBtn, "click", (e) => { e.stopPropagation?.(); closeInline(); });
        on(nameInput, "keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault?.();
            e.stopPropagation?.();
            submitCreate().catch((error) => console.warn("[plexus] create library failed", error));
          } else if (e.key === "Escape") {
            e.preventDefault?.();
            e.stopPropagation?.();
            closeInline();
          }
        });
        on(chipRow, "click", (e) => {
          let node = e.target;
          while (node && node !== chipRow) {
            const installId = node.getAttribute?.("data-install-builtin");
            if (installId) {
              e.stopPropagation?.();
              installBuiltin(installId).catch((error) => console.warn("[plexus] starter install failed", error));
              return;
            }
            const kind = node.getAttribute?.("data-lib-kind");
            if (kind) {
              e.stopPropagation?.();
              if (kind === "all") setLibraryChoice({ kind: "all" });
              else if (kind === "graph") setLibraryChoice({ kind: "graph", name: node.getAttribute("data-lib-name") });
              else if (kind === "builtin") setLibraryChoice({ kind: "builtin", id: node.getAttribute("data-lib-id") });
              else setLibraryChoice({ kind: "device" });
              activeCategory = null;
              closeInline();
              showSync();
              reload();
              return;
            }
            node = node.parentNode;
          }
        });
        on(catRow, "click", (e) => {
          let node = e.target;
          while (node && node !== catRow) {
            const catId = node.getAttribute?.("data-cat-id");
            if (catId) {
              e.stopPropagation?.();
              activeCategory = activeCategory === catId ? null : catId;
              for (const child of catRow.children) {
                setChipPressed(child, child.getAttribute?.("data-cat-id") === activeCategory);
              }
              repaint();
              return;
            }
            node = node.parentNode;
          }
        });

        return () => {
          if (chooser?.rebuild === rebuild) chooser = null;
        };
      },
      peekThumb: peekLibraryThumb,
      thumb: libraryThumb,
      onVisible: syncLibraryUsage,
      onActivate: (list) => insertLibrary(list),
      onInsert: insertLibrary,
      onDrop: insertLibrary,
      menu: libraryMenu,
    },
  ];

  // Shapes of every library for the All tab and Library "All" view, loaded asynchronously across shards so large
  // libraries (100,000+ shapes) stay responsive.
  const loadEveryShape = () => {
    startLibraryWatch();
    const frameworks = frameworkRows(FRAMEWORKS, groupName);
    const builtins = builtinLibraries().flatMap(builtinShapeRows);
    const storePages = pages();
    const graphPromise = typeof storePages.loadAllShapes === "function"
      ? storePages.loadAllShapes().then((groups) => groups.flatMap((g) => pageShapeRows(g.name, g.shapes)))
      : Promise.resolve(storePages.list().flatMap((l) => pageShapeRows(l.name, storePages.shapes(l.name))));
    return Promise.all([Promise.resolve(deviceRows()), graphPromise]).then(([device, named]) => {
      const merged = [];
      for (const r of device) merged.push(withLibraryLabel(r));
      for (const r of named) merged.push(withLibraryLabel(r));
      for (const r of builtins) merged.push(withLibraryLabel(r));
      for (const r of frameworks) merged.push(withLibraryLabel(r));
      return merged;
    });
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
      id: "all", title: "All", placeholder: "Search pages, drawings, frames, icons and shapes", insertLabel: "Insert on this canvas", drillable: true,
      kinds: true, badges: true,
      hasFramesOption: true,
      assetGroups: currentAssetGroups,
      filterExtras: applyBrowseFilters,
      onSettings: openBrowseSettings,
      empty: "Nothing to show yet.",
      loadParts: (state) => [
        { kind: "drawing", load: () => listDrawings({}, "graph", "") },
        { kind: "frame", load: () => kindTab.frame.load({}) },
        { kind: "icon", load: () => kindTab.icon.load({}) },
        { kind: "library", load: loadEveryShape },
        { kind: "image", load: () => kindTab.image.load({}) },
        pages.part(state),
      ],
      compose: (parts, opts) => pages.compose(mergeResults(parts, { ...opts, searchers: { icon: searchIconItems, library: (list, q) => searchShapes(list, q) } }), opts),
      controls: (slot, ctx) => pages.controls(slot, ctx),
      peekThumb: (item) => kindTab[item.kind]?.peekThumb?.(item) ?? null,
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
    const inPanel = (target) => {
      for (let n = target; n; n = n.parentNode) {
        if (String(n.className ?? "").split(/\s+/).includes("plexus-sp")) return true;
      }
      return false;
    };
    const inEditor = (target) => {
      const host = env.editor()?.outer ?? env.editor()?.el;
      try { return !!host && !!target && host.contains(target) && !inPanel(target); } catch { return false; }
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
    for (const spec of [allSpec(list), ...list]) {
      const tab = createResourceTab(placed(spec), deps);
      if (spec.id === "drawings") drawingsTab = tab;
      if (spec.mainOnly) tab.mainOnly = true;
      unregister.push(registerPanelTab(tab));
    }
  };

  const dockOffset = () => {
    try {
      const w = env.doc.querySelector?.(".plexus-dock")?.getBoundingClientRect?.().width;
      return Number.isFinite(w) && w > 0 ? Math.round(w) : 0;
    } catch { return 0; }
  };

  const hostOf = (ed) => ed?.outer ?? null;

  const focusCanvas = () => { const el = env.editor()?.el; if (!el?.focus) return false; el.focus(); return true; };
  const rememberTab = (t) => {
    if (sidePanelHandle()?.place?.() === "main") lastMainTab = t;
    else lastTab = t;
  };
  const panelClosed = () => {
    origin = null;
    stopTracking();
    stopLibraryWatch();
    collectionsSync.stopWatch();
    closeShapeUsagePopover();
  };

  const syncPanelTheme = (handle, ed) => {
    if (!handle?.el) return;
    const dark = ed?.app?.state?.theme === "dark";
    try { dark ? handle.el.classList?.add("plexus-dark") : handle.el.classList?.remove("plexus-dark"); } catch { /* detached */ }
  };

  // In a drawing: the panel by the drawing, as before.
  const openInDrawing = (tab) => {
    const ed = env.editor();
    const want = TAB_IDS.includes(tab) ? tab : lastTab;
    const existing = sidePanelHandle();
    if (existing?.isOpen() && existing.doc === env.doc && existing.place?.() === "main") existing.close();
    if (!(sidePanelHandle()?.isOpen() && sidePanelHandle().doc === env.doc)) openToken += 1;
    const handle = openSidePanel({ doc: env.doc, tab: want, host: hostOf(ed), rightOffset: dockOffset(), focusCanvas, onTab: rememberTab, onClose: panelClosed });
    syncPanelTheme(handle, ed);
    if (handle && origin !== "main") origin = "drawing";
    return handle;
  };

  // On any Roam page: the panel docks to the main window and inserts go into the block being edited.
  const openAnywhere = (tab) => {
    const want = ANYWHERE_TABS.includes(tab) ? tab : lastMainTab;
    const existing = sidePanelHandle();
    const again = existing?.isOpen() && existing.doc === env.doc && existing.place?.() === "main";
    if (!again) {
      if (existing?.isOpen() && existing.doc === env.doc) existing.close();
      openToken += 1;
      caret = null;
    }
    capture(env.doc.activeElement);
    const handle = openSidePanel({
      doc: env.doc, tab: want, place: "main", anchor: mainAnchor(), only: [...ANYWHERE_TABS], zIndex: MAIN_Z,
      focusCanvas: giveBackFocus, onTab: rememberTab, onClose: panelClosed,
    });
    if (!handle) return null;
    origin = "main";
    startTracking();
    return handle;
  };

  const open = (tab) => {
    if (env.scripted?.()) { env.toast("The panel opens from the command list, not in a scripted run"); return null; }
    collectionsSync.pullNow();
    ensureTabs();
    const handle = env.editor() ? openInDrawing(tab) : openAnywhere(tab);
    if (handle) collectionsSync.startWatch();
    else env.toast("Could not open the panel", { kind: "error" });
    return handle;
  };

  const openSearch = () => {
    searchInside = true;
    const handle = open("drawings");
    if (!handle) return null;
    if (handle.isCollapsed?.()) handle.collapse(false);
    drawingsTab?.syncSearch?.();
    drawingsTab?.focusSearch?.();
    return handle;
  };

  const toggleLibraryPanel = () => {
    const h = sidePanelHandle();
    if (h?.isOpen() && h.doc === env.doc && h.activeTab() === "library") {
      if (h.isCollapsed?.()) { h.collapse(false); return h; }
      h.close();
      return null;
    }
    return open("library");
  };

  const openLibraryAdd = (items = null) => {
    const handle = open("library");
    if (!handle) return null;
    if (handle.isCollapsed?.()) handle.collapse(false);
    chooser?.openInline(Array.isArray(items) && items.length ? { items, images: 0 } : null);
    return handle;
  };

  const readPanelState = () => {
    const h = sidePanelHandle();
    const open = !!h?.isOpen() && h.doc === env.doc && h.place?.() !== "main";
    const collapsed = !!h?.isCollapsed?.();
    const libraryActive = open && !collapsed && h.activeTab() === "library";
    const offset = open ? (h.edgeOffset?.() ?? h.width?.() ?? 0) : 0;
    return { open, offset, libraryActive };
  };

  const unmountEdgeTab = () => {
    try { offPanelChange(); } catch { /* already gone */ }
    offPanelChange = () => {};
    try { offThemeChange(); } catch { /* already gone */ }
    offThemeChange = () => {};
    try { edgeTab?.dispose(); } catch { /* already gone */ }
    edgeTab = null;
  };

  const syncEdgeTab = () => {
    unmountEdgeTab();
    const ed = activeEditor;
    if (!ed || !isPlexusLibraryMode()) return;
    const container = ed.outer ?? ed.el;
    if (!container) return;
    edgeTab = mountLibraryEdgeTab({
      doc: env.doc,
      container,
      onToggle: toggleLibraryPanel,
      dark: ed.app?.state?.theme === "dark",
      panelState: readPanelState(),
    });
    offPanelChange = onSidePanelChange(() => {
      edgeTab?.syncPanel(readPanelState());
    });
    if (typeof ed.app?.onChangeEmitter?.on === "function") {
      try {
        const off = ed.app.onChangeEmitter.on((_els, appState) => {
          const dark = (appState?.theme ?? ed.app?.state?.theme) === "dark";
          edgeTab?.syncTheme(dark);
        });
        if (typeof off === "function") offThemeChange = off;
      } catch { /* ignore */ }
    }
  };

  const attachTrigger = (ed) => {
    detachTrigger();
    detachTrigger = () => {};
    activeEditor = ed ?? null;
    if (!ed) {
      unmountEdgeTab();
      return;
    }
    detachTrigger = installLibraryTrigger({
      container: ed.outer ?? ed.el,
      app: ed.app,
      enabled: isPlexusLibraryMode,
      onToggle: toggleLibraryPanel,
      onNativeOpened: () => { open("library"); },
    });
    syncEdgeTab();
  };

  // A drawing opening over a panel that began on a page takes the panel along; closing it puts the panel back.
  const onEditor = (ed) => {
    attachTrigger(ed);
    const handle = sidePanelHandle();
    if (!handle?.isOpen() || handle.doc !== env.doc) return;
    if (ed && handle.place?.() === "main") {
      handle.setPlace("editor", { zIndex: 100003 });
      handle.setOnly(null);
      handle.setFocusCanvas(focusCanvas);
    } else if (!ed && origin === "main" && handle.place?.() !== "main") {
      handle.setHost(null);
      handle.setPlace("main", { anchor: mainAnchor(), zIndex: MAIN_Z });
      handle.setOnly([...ANYWHERE_TABS]);
      handle.setFocusCanvas(giveBackFocus);
      if (ANYWHERE_TABS.includes(lastMainTab)) handle.show(lastMainTab);
      handle.refresh();
      return;
    }
    syncPanelTheme(handle, ed);
    handle.setHost(hostOf(ed), dockOffset());
    handle.refresh();
  };

  // ---- the hotkey. The Roam command palette entry "Plexus: Browse drawings" lives in src/extension.js.
  const onKey = (e) => {
    const overrides = parseCustomKeys(env.settings?.()?.customKeys);
    const browseSpec = resolveKey("browse", overrides);
    if (!browseSpec || e.isComposing || e.repeat || !matchesSpec(e, browseSpec)) return;
    const ed = env.editor();
    if (ed?.app?.state?.editingTextElement) return;
    // With a mind map node selected, yield if the mind map's subtree outline uses the same key.
    try { if (ed?.app && resolveKey("mm-hull", overrides) === browseSpec && mindMapDoor(ed.app)?.selectedNode?.()) return; } catch { /* no map */ }
    e.preventDefault?.();
    e.stopPropagation?.();
    const h = sidePanelHandle();
    const inPanel = (() => { try { return !!h?.isOpen() && h.el.contains(env.doc.activeElement); } catch { return false; } })();
    if (inPanel && h.place?.() === "main") { h.close(); giveBackFocus(); return; }
    open(null);
  };
  const keyOn = { done: false };
  const listenKeys = () => {
    if (keyOn.done || typeof env.doc?.addEventListener !== "function") return () => {};
    keyOn.done = true;
    env.doc.addEventListener("keydown", onKey, true);
    return () => {
      env.doc.removeEventListener("keydown", onKey, true);
      keyOn.done = false;
    };
  };

  const dispose = () => {
    disposed = true;
    indexRunId += 1;
    drawingIndex.clear();
    drawingsTab = null;
    lastDrawingsList = [];
    detachTrigger();
    detachTrigger = () => {};
    activeEditor = null;
    unmountEdgeTab();
    endDrag();
    stopTracking();
    caret = null;
    origin = null;
    frameScan.clear();
    shapeUsageCache.clear();
    closeShapeUsagePopover();
    chooser = null;
    stopLibraryWatch();
    collectionsSync.dispose();
    const handle = sidePanelHandle();
    if (handle && handle.doc === env.doc) handle.close();
    for (const off of unregister.splice(0)) off();
    queue.stop();
    thumbCache.clear();
    shapeThumbCache.dispose();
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
      if (snap.library) setLibraryChoice(decodeChoice(snap.library));
      open(snap.tab);
    },
    openLibraryAdd,
  });

  const syncEdgeTabHeight = () => {
    edgeTab?.syncHeight();
  };

  const clearSessionBrowseOverrides = () => {
    sessionGroups = null;
    sessionInsertWidth = null;
  };
  const made = { insertIntoFrame, targetFrame: () => targetFrame, open, openSearch, openLibraryAdd, toggleLibraryPanel, attachTrigger, syncEdgeTab, syncEdgeTabHeight, clearSessionBrowseOverrides, onEditor, dispose, listenKeys, store, queue, where, outline, insertOutline, drawingIndex };
  controllers.set(env, made);
  return made;
}

export function setup(env) {
  const c = controller(env);
  const offOpen = env.onEditorOpen?.((ed) => c.onEditor(ed));
  const offClose = env.onEditorClose?.(() => c.onEditor(null));
  const offSetting = env.onSettingChange?.((key) => {
    if (!key || key === "browseAssetGroups" || key === "browseInsertWidth") c.clearSessionBrowseOverrides();
    if (!key || key === "libraryButton") c.syncEdgeTab();
  });
  const offResize = env.listen?.(env.win, "resize", () => c.syncEdgeTabHeight());
  const offKeys = c.listenKeys();
  const ed = env.editor?.();
  if (ed) c.attachTrigger(ed);
  return () => {
    try { offOpen?.(); } catch { /* already gone */ }
    try { offClose?.(); } catch { /* already gone */ }
    try { offSetting?.(); } catch { /* already gone */ }
    try { offResize?.(); } catch { /* already gone */ }
    try { offKeys?.(); } catch { /* already gone */ }
    c.dispose();
  };
}

export function commands(env) {
  const opener = (tab) => () => { controller(env).open(tab); };
  let mac = false;
  try { mac = /mac|iphone|ipad/i.test(String(env.win?.navigator?.platform ?? "")); } catch { mac = false; }
  return [
    {
      id: "browse", label: "Browse…", keywords: ["panel", "resources", "side", "sidebar", "library", "insert", "block"], when: "any", interactive: true,
      hint: "Search drawings, frames, icons and shapes on any page", hotkey: mac ? BROWSE_CHORD.macLabel : BROWSE_CHORD.label, run: opener(null),
    },
    { id: "drawings", label: "Browse drawings", keywords: ["panel", "gallery", "find", "insert", "favourites", "block", "regions"], when: "any", interactive: true, hint: "Lists drawings to put on the canvas or in a block", run: opener("drawings") },
    { id: "search-drawings", label: "Search inside drawings…", icon: "search", keywords: ["find", "search", "text", "frame", "caption", "tag", "drawing", "browse", "panel"], when: "any", interactive: true, hint: "Search text, frames, regions and tags across drawings", run: () => { controller(env).openSearch(); } },
    { id: "icons", label: "Browse icons", keywords: ["panel", "lucide", "symbols", "insert"], when: "any", interactive: true, hint: "Search icons and place them in the middle of the view", run: opener("icons") },
    { id: "frames", label: "Browse frames", keywords: ["panel", "slides", "jump", "export"], when: "any", interactive: true, hint: "Lists frames here, or the drawings that have frames", run: opener("frames") },
    { id: "insert-into-frame", label: "Insert into frame…", keywords: ["frame", "place", "fit", "image", "drawing", "browse", "target"], when: "any", interactive: true, hint: "Pick a frame; the next insert from Browse fits inside it", run: () => controller(env).insertIntoFrame() },
    {
      id: "close", label: "Close panel", keywords: ["panel", "hide", "side"], when: "any", hint: "Closes the side panel",
      run: () => { const h = sidePanelHandle(); if (h?.isOpen() && h.doc === env.doc) closeSidePanel(); },
    },
  ];
}
