import { cloneElements } from "../model/library-tools.js";
import {
  DEVICE, LIBRARIES_QUERY, LIBRARY_CAP, SHAPES_QUERY, checkLibraryName, cleanShapeName, libraryTitle, mapLibraryRows, mapShapeRows, roomLeft,
  shapeNames,
} from "../model/library-store.js";
import { liveElements } from "../model/scene.js";
import { asOwn } from "./library-watch.js";
import { lockName, withLock } from "./locks.js";

// Named shape libraries on Roam pages (Plexus/Libraries/<Name>), and the editor's own library ("This device") behind
// the same calls. Reads are synchronous pulls; every write runs under one lock, through the host, and is verified.
const CLOSE_WAIT_MS = 3000;
const VERIFY_POLL_MS = 20;
const CLOSE_POLL_MS = 20;
const WATCH_DEBOUNCE_MS = 150;
const WATCH_PATTERN = "[:block/uid {:block/children [:block/uid :block/string {:block/children [:block/uid]}]}]";
const VERIFY_TIMEOUT_MS = 8000;
const OPEN_TIMEOUT_MS = 15000;

const instances = new WeakMap();
// env -> { snapshot(), restore(snap) }: the Browse pack registers how to save and bring back its open side panel.
export const panelHooks = new WeakMap();
const liveCount = (els) => (Array.isArray(els) ? els.reduce((n, e) => n + (e && !e.isDeleted ? 1 : 0), 0) : 0);
const holderOf = (app) => [app, app?.library, app?.api].find((h) => typeof h?.updateLibrary === "function") ?? null;

// libraryPages(env) -> the one store for this env. `seams` (sleep, now, withLockFn) are for tests.
export function libraryPages(env, seams = {}) {
  const known = instances.get(env);
  if (known && !seams.fresh) return known;
  const sleep = seams.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = seams.now ?? (() => Date.now());
  const withLockFn = seams.withLockFn ?? withLock;
  let busy = false;
  const written = new Set();

  const host = () => env.host;
  const api = () => env.api;
  const graph = () => { try { return host().graphName(); } catch { return "graph"; } };

  // ---- reading
  function list() {
    if (typeof api()?.data?.q !== "function") return [];
    try { return mapLibraryRows(api().data.q(LIBRARIES_QUERY)); } catch (error) { console.warn("[plexus] library list failed", error); return []; }
  }

  function shapes(name) {
    try { return mapShapeRows(api().data.q(SHAPES_QUERY, libraryTitle(name))); } catch (error) { console.warn("[plexus] library read failed", error); return []; }
  }

  function elementsOf(shape) {
    try { return liveElements(host().drawing(shape?.drawingUid)?.elements); } catch { return []; }
  }

  const pageUid = (name) => { try { return host().pageUidByTitle(libraryTitle(name)); } catch { return null; } };
  const shapeCount = (name) => { const uid = pageUid(name); return uid ? host().pullBlock(uid)?.children?.length ?? 0 : 0; };

  // ---- the editor's own library
  function device() {
    const app = env.editor()?.app;
    const holder = holderOf(app);
    const get = app?.library?.getLatestLibrary;
    if (!holder || typeof get !== "function") return null;
    return {
      read: async () => { const items = await get.call(app.library); return Array.isArray(items) ? items : []; },
      merge: (items) => asOwn(() => holder.updateLibrary.call(holder, { libraryItems: items, merge: true })),
      replace: (items) => asOwn(() => holder.updateLibrary.call(holder, { libraryItems: items, merge: false })),
    };
  }

  // ---- the library pages
  const withWriteLock = async (fn) => {
    if (busy) return { error: "A library is being written" };
    busy = true;
    try {
      const lock = await withLockFn(lockName(graph(), "plexus-libraries"), fn);
      if (!lock.acquired) return { error: "A library is being written elsewhere" };
      return lock.value;
    } catch (error) {
      console.warn("[plexus] library write failed", error);
      return { error: "Could not write the library" };
    } finally {
      busy = false;
      for (const cb of [...written]) { try { cb(); } catch (error) { console.warn("[plexus] library written callback failed", error); } }
    }
  };

  // Runs `cb` after every library page write, once the write lock is released. Returns the remove function.
  function onWritten(cb) {
    if (typeof cb !== "function") return () => {};
    written.add(cb);
    return () => { written.delete(cb); };
  }

  // Calls `onChange` (debounced) when a library page changes in the graph, for example a shape saved on another
  // computer that has just synced. One pull watch per library page, no polling. sync() follows the list of libraries.
  function watch(onChange) {
    const marks = new Map();
    let timer = null;
    let stopped = false;
    const fire = () => {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = null; if (!stopped) onChange(); }, WATCH_DEBOUNCE_MS);
    };
    const drop = (mark) => { try { api().data.removePullWatch(WATCH_PATTERN, mark.ident, mark.handler); } catch (error) { console.warn("[plexus] library unwatch failed", error); } };
    function sync() {
      if (stopped || typeof api()?.data?.addPullWatch !== "function") return;
      const now = new Map(list().map((l) => [l.uid, l.name]));
      for (const [uid, mark] of [...marks]) if (!now.has(uid)) { drop(mark); marks.delete(uid); }
      for (const uid of now.keys()) {
        if (marks.has(uid) || !uid) continue;
        const ident = `[:block/uid "${String(uid).replace(/["\\]/g, "")}"]`;
        const handler = (before, after) => { if (JSON.stringify(before) !== JSON.stringify(after)) fire(); };
        try { api().data.addPullWatch(WATCH_PATTERN, ident, handler); marks.set(uid, { ident, handler }); } catch (error) { console.warn("[plexus] library watch failed", error); }
      }
    }
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      for (const mark of marks.values()) drop(mark);
      marks.clear();
    }
    return { sync, stop, count: () => marks.size };
  }

  async function create(rawName) {
    const check = checkLibraryName(rawName, list().map((l) => l.name));
    if (check.error) return { error: check.error };
    return withWriteLock(async () => {
      await host().ensurePage(libraryTitle(check.name));
      return pageUid(check.name) ? { name: check.name } : { error: "Could not create the library" };
    });
  }

  async function rename(oldName, rawName) {
    const check = checkLibraryName(rawName, list().map((l) => l.name), { except: oldName });
    if (check.error) return { error: check.error };
    return withWriteLock(async () => {
      const uid = pageUid(oldName);
      if (!uid) return { error: "That library is gone" };
      if (oldName === check.name) return { name: check.name };
      await api().data.page.update({ page: { uid, title: libraryTitle(check.name) } });
      return pageUid(check.name) === uid ? { name: check.name } : { error: "Could not rename the library" };
    });
  }

  // Deletes the library page only; drawings that already use its shapes hold their own copies.
  async function remove(name) {
    return withWriteLock(async () => {
      const uid = pageUid(name);
      if (!uid) return { name };
      await api().data.page.delete({ page: { uid } });
      return pageUid(name) ? { error: "Could not delete the library" } : { name };
    });
  }

  async function renameShape(blockUid, rawName) {
    const name = cleanShapeName(rawName);
    if (!name) return { error: "Type a name for the shape" };
    return withWriteLock(async () => {
      await api().data.block.update({ block: { uid: blockUid, string: name } });
      return host().pullBlock(blockUid)?.string === name ? { name } : { error: "Could not rename the shape" };
    });
  }

  async function removeShapes(blockUids) {
    return withWriteLock(async () => {
      let removed = 0;
      for (const uid of blockUids ?? []) {
        try { await host().deleteBlock(uid); removed += 1; } catch (error) { console.warn("[plexus] library shape delete failed", error); }
      }
      return { removed };
    });
  }

  // ---- filling drawings (Roam's editor is the only writer of a drawing)
  async function closeEditor() {
    if (!env.editor()) return true;
    let wake = () => {};
    const closed = new Promise((resolve) => { wake = resolve; });
    const off = env.onEditorClose?.(() => wake());
    try {
      try { env.editor()?.outer?.querySelector?.(".bp3-icon-minimize")?.click?.(); } catch (error) { console.warn("[plexus] minimize failed", error); }
      const end = now() + CLOSE_WAIT_MS;
      while (env.editor()) {
        if (now() >= end) return false;
        await Promise.race([closed, sleep(CLOSE_POLL_MS)]);
      }
      return true;
    } finally { try { off?.(); } catch { /* already gone */ } }
  }

  const removeSidebarWindow = (uid) => {
    try { api().ui?.rightSidebar?.removeWindow?.({ window: { type: "block", "block-uid": uid } }); } catch (error) { console.warn("[plexus] sidebar remove failed", error); }
  };

  // entries: [{ uid, elements }]. Returns the uids whose drawing holds its elements afterwards.
  async function fill(entries) {
    const plexus = env.plexus?.();
    if (typeof plexus?.whenOpen !== "function") return { error: "Libraries need the Plexus editor", ok: [] };
    const original = env.editor()?.drawingUid ?? null;
    const panel = original ? panelHooks.get(env)?.snapshot?.() ?? null : null;
    if (original && !(await closeEditor())) return { error: "Could not close the drawing", ok: [] };
    const ok = [];
    let error = null;
    try {
      for (const entry of entries) {
        let opened = false;
        try {
          const scene = await plexus.whenOpen(entry.uid, { sidebar: true, timeoutMs: OPEN_TIMEOUT_MS });
          opened = true;
          scene.add(entry.elements, { select: false });
          const want = liveCount(entry.elements);
          const end = now() + VERIFY_TIMEOUT_MS;
          for (;;) {
            if (liveCount(host().drawing(entry.uid)?.elements) >= want) { ok.push(entry.uid); break; }
            if (now() >= end) break;
            await sleep(VERIFY_POLL_MS);
          }
        } catch (e) {
          console.warn("[plexus] library fill failed", e);
        }
        if (opened || env.editor()?.drawingUid === entry.uid) {
          try { await closeEditor(); } catch (e) { console.warn("[plexus] library close failed", e); }
        }
        removeSidebarWindow(entry.uid);
      }
    } finally {
      if (original) {
        try { await plexus.whenOpen(original, { timeoutMs: OPEN_TIMEOUT_MS }); } catch (e) { console.warn("[plexus] library reopen failed", e); error = "Reopen the drawing from the outline"; }
        if (panel && !error) { try { panelHooks.get(env)?.restore(panel); } catch (e) { console.warn("[plexus] panel restore failed", e); } }
      }
    }
    return { ok, error };
  }

  // shapes: [{ name, elements }] (images already removed). Returns { added, failed, error, ok: [boolean per shape] }.
  async function addShapes(name, wanted) {
    const found = (wanted ?? []).filter((s) => liveCount(s?.elements) > 0);
    if (!found.length) return { error: "Nothing to add", added: 0, failed: 0, ok: [] };
    return withWriteLock(async () => {
      const uid = pageUid(name);
      if (!uid) return { error: "That library is gone", added: 0, failed: found.length, ok: found.map(() => false) };
      const have = shapeCount(name);
      if (found.length > roomLeft(have)) return { error: `A library holds at most ${LIBRARY_CAP} shapes`, added: 0, failed: found.length, ok: found.map(() => false) };
      const names = shapeNames(found, have);
      const made = [];
      for (let i = 0; i < found.length; i += 1) {
        try {
          const blockUid = await host().createBlock({ parentUid: uid, order: "last", string: names[i] });
          const drawing = await host().createDrawing({ parentUid: blockUid, order: "last" });
          made.push({ blockUid, uid: drawing.uid, elements: cloneElements(found[i].elements, { newId: env.newId }) });
        } catch (error) {
          console.warn("[plexus] library shape create failed", error);
          made.push(null);
        }
      }
      const filled = await fill(made.filter(Boolean).map((m) => ({ uid: m.uid, elements: m.elements })));
      const done = new Set(filled.ok);
      const ok = made.map((m) => !!m && done.has(m.uid));
      for (const m of made) {
        if (!m || done.has(m.uid)) continue;
        if (liveCount(host().drawing(m.uid)?.elements) === 0) { try { await host().deleteBlock(m.blockUid); } catch (e) { console.warn("[plexus] library cleanup failed", e); } }
      }
      const added = ok.filter(Boolean).length;
      return { added, failed: found.length - added, ok, error: filled.error ?? (added < found.length ? "Some shapes could not be written" : null) };
    });
  }

  // Items for the editor library, from { name, elements } shapes.
  const deviceItems = (found) => found.map((s) => ({ id: String(env.newId()), status: "unpublished", created: now(), name: s.name ?? "", elements: cloneElements(s.elements, { newId: env.newId }) }));

  async function addToDevice(found) {
    const dev = device();
    if (!dev) return { error: "Open a drawing to use the editor library", added: 0, failed: found.length, ok: found.map(() => false) };
    try {
      await dev.merge(deviceItems(found));
      return { added: found.length, failed: 0, ok: found.map(() => true), error: null };
    } catch (error) {
      console.warn("[plexus] library device add failed", error);
      return { error: "Could not add to the library", added: 0, failed: found.length, ok: found.map(() => false) };
    }
  }

  // Puts shapes into a library: DEVICE or a library name. `ok` lines up with `wanted`.
  async function add(target, wanted) {
    const list = wanted ?? [];
    const found = [];
    const at = [];
    list.forEach((s, i) => {
      const elements = (s?.elements ?? []).filter((el) => el && !el.isDeleted && el.type !== "image");
      if (elements.length) { found.push({ name: s.name, elements }); at.push(i); }
    });
    const skipped = list.length - found.length;
    const none = list.map(() => false);
    if (!found.length) return { error: "Nothing to add", added: 0, failed: 0, ok: none, skipped };
    const res = target === DEVICE ? await addToDevice(found) : await addShapes(target, found);
    const ok = [...none];
    at.forEach((index, k) => { ok[index] = !!res.ok?.[k]; });
    return { added: 0, failed: found.length, ...res, ok, skipped };
  }

  // Browse items -> { name, elements } (page shapes read their drawing).
  const resolve = (item) => ({ name: item.name, elements: item.source === "page" ? elementsOf(item) : item.elements ?? [] });

  // Copies or moves browse items between libraries. Built-in items are read-only (copied, never removed).
  async function transfer({ from, to, items, move }) {
    const picked = (items ?? []).filter((i) => i && (i.source === "page" || i.source === "library" || i.source === "builtin"));
    const wanted = picked.map(resolve);
    const res = await add(to, wanted);
    const okItems = picked.filter((_, i) => res.ok[i]);
    const kept = picked.filter((_, i) => !res.ok[i]).map((i) => i.name);
    const moved = okItems.map((i) => i.name);
    let error = res.error ?? null;
    const removable = okItems.filter((i) => i.source !== "builtin");
    if (move && removable.length) {
      if (from === DEVICE) {
        const dev = device();
        if (!dev) error = "Copied, but could not remove from This device";
        else {
          try {
            const drop = new Set(removable.map((i) => i.libId));
            await dev.replace((await dev.read()).filter((it) => !drop.has(it?.id)));
          } catch (e) { console.warn("[plexus] library device remove failed", e); error = "Copied, but could not remove from This device"; }
        }
      } else {
        const gone = await removeShapes(removable.map((i) => i.blockUid));
        if (gone.error || gone.removed < removable.length) error = gone.error ?? "Copied, but some shapes stayed in the old library";
      }
    }
    return { count: res.added, skipped: res.skipped, failed: res.failed, error, moved, kept };
  }

  async function removeItems(from, items) {
    if (from === DEVICE) {
      const dev = device();
      if (!dev) return { error: "Open a drawing to use the editor library", removed: 0 };
      try {
        const drop = new Set(items.map((i) => i.libId));
        const before = await dev.read();
        const next = before.filter((it) => !drop.has(it?.id));
        await dev.replace(next);
        return { removed: before.length - next.length };
      } catch (error) {
        console.warn("[plexus] library device remove failed", error);
        return { error: "Could not remove from the library", removed: 0 };
      }
    }
    return removeShapes(items.map((i) => i.blockUid));
  }

  const made = {
    list, shapes, elementsOf, shapeCount, pageUid, device, onWritten, watch, create, rename, remove, renameShape, removeShapes, removeItems, add, addShapes, transfer,
    busy: () => busy,
  };
  if (!seams.fresh) instances.set(env, made);
  return made;
}
