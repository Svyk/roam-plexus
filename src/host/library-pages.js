import { cloneElements } from "../model/library-tools.js";
import { formatSourceLine } from "../model/library-import.js";
import {
  DEVICE, LIBRARIES_QUERY, LIBRARY_SOFT_LIMIT, SHARD_TARGET, SHAPES_QUERY, checkLibraryName, cleanShapeName,
  isAttributeBlock, libraryPageFingerprint, libraryShardTitle, libraryTitle, mapLibraryRows, mapLibraryShards,
  mapShapeRows, missingShapesToInstall, planShardWrites, shapeNames,
} from "../model/library-store.js";
import { SHAPE_USAGE_PULL_PATTERN, mapShapeUsagePull, stripShapeStamp } from "../model/library-usage.js";
import { createLru } from "../model/resource-tools.js";
import { liveElements } from "../model/scene.js";
import {
  decodePlainShapePayload, decodeShapePayload, encodeShapePayload, formatCategoryLine, formatKeywordsLine,
  formatShapeCodeBlock, formatShapesMarkdown, planShapeBlocks,
} from "../model/shape-payload.js";
import { SHAPE_REQUESTS_PAGE, mapShapeRequests, planRequestCompletion, planShapeRequest } from "../model/shape-requests.js";
import { asOwn } from "./library-watch.js";
import { lockName, withLock } from "./locks.js";
import { createWriteLimiter, sharedWriteLimiter } from "./write-limiter.js";

// Named shape libraries on Roam pages (Plexus/Libraries/<Name>), and the editor's own library ("This device") behind
// the same calls. Bulk writes go through roamAlphaAPI.data.block.fromMarkdown (20 shapes/call) with post-write
// verification and fallback to data.block.create; every graph mutation passes through one shared rate limiter.
// Reads support any ```<lang> code fence containing `plexus-shape/` and legacy {{[[excalidraw]]}} drawings.
export const WRITE_CHUNK = 25;
export const MARKDOWN_CHUNK = 20;
const WATCH_DEBOUNCE_MS = 150;
// Lightweight 2-level metadata pull watch: sees edits to shapes AND child blocks (Category/Keywords/data)
// without pulling or serializing multi-MB `:block/string` payloads.
const WATCH_PATTERN = "[:block/uid :edit/time {:block/children [:block/uid :edit/time {:block/children [:block/uid :edit/time]}]}]";
const DATA_PULL_PATTERN = "[:block/string :edit/time]";
const TREE_PULL_PATTERN = "[:block/uid :block/string :block/open :edit/time {:block/children [:block/uid :block/string :block/order :edit/time]}]";

const instances = new WeakMap();
// env -> { openLibraryAdd(items), snapshot?(), restore?(snap) }: the Browse pack registers hooks for library adds.
export const panelHooks = new WeakMap();
const liveCount = (els) => (Array.isArray(els) ? els.reduce((n, e) => n + (e && !e.isDeleted ? 1 : 0), 0) : 0);
const holderOf = (app) => [app, app?.library, app?.api].find((h) => typeof h?.updateLibrary === "function") ?? null;

// libraryPages(env) -> the one store for this env. `seams` (sleep, now, withLockFn, fresh) are for tests.
export function libraryPages(env, seams = {}) {
  const known = instances.get(env);
  if (known && !seams.fresh) return known;
  const sleep = seams.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = seams.now ?? (() => Date.now());
  const withLockFn = seams.withLockFn ?? withLock;
  const shardTarget = Math.max(1, Math.floor(Number(seams.shardTarget) || SHARD_TARGET));
  const limiter = seams.limiter
    ?? (seams.fresh
      ? createWriteLimiter({ now, sleep, ...(seams.limiterOpts ?? {}) })
      : sharedWriteLimiter(env.api ?? env, { now, sleep }));
  let busy = false;
  const written = new Set();

  // Per-library index cache: name -> { list, dirty, loading: Promise | null }.
  // Keeps the last good index while an async reload runs.
  const indexCache = new Map();
  // Decoded element cache keyed by `${dataUid}@${editTime}` (and fallback `${dataUid}@0`).
  const elementCache = createLru(500);

  const host = () => env.host;
  const api = () => env.api;
  const graph = () => { try { return host().graphName(); } catch { return "graph"; } };

  const makeUid = () => {
    try {
      const u = api()?.util?.generateUID?.();
      if (u) return String(u);
    } catch { /* fallback */ }
    if (typeof env.newId === "function") return String(env.newId());
    return `plx${Math.random().toString(36).slice(2, 11)}`;
  };

  async function queryAsync(query, ...args) {
    const data = api()?.data;
    if (typeof data?.async?.q === "function") return await data.async.q(query, ...args);
    if (typeof data?.backend?.q === "function") return await data.backend.q(query, ...args);
    if (typeof data?.q === "function") return data.q(query, ...args);
    return [];
  }

  function querySync(query, ...args) {
    if (typeof api()?.data?.q !== "function") return [];
    return api().data.q(query, ...args);
  }

  function pullDataBlock(uid) {
    if (!uid) return null;
    try {
      if (typeof api()?.data?.pull === "function") {
        const raw = api().data.pull(DATA_PULL_PATTERN, [":block/uid", uid]);
        if (raw && raw[":block/string"] !== undefined) {
          return { string: String(raw[":block/string"] ?? ""), editTime: Number(raw[":edit/time"]) || 0 };
        }
      }
    } catch { /* fall through */ }
    try {
      const b = host()?.pullBlock?.(uid);
      if (b) return { string: String(b.string ?? ""), editTime: Number(b.editTime) || 0 };
    } catch { /* ignore */ }
    return null;
  }

  function pullBlockTree(uid) {
    if (!uid) return null;
    try {
      const b = host()?.pullBlock?.(uid);
      if (b) {
        return {
          uid: b.uid ?? uid,
          string: String(b.string ?? ""),
          open: b.open !== false,
          editTime: Number(b.editTime) || 0,
          children: Array.isArray(b.children)
            ? b.children.map((c) => ({
              uid: c.uid,
              string: String(c.string ?? ""),
              order: Number(c.order) || 0,
              editTime: Number(c.editTime) || 0,
            }))
            : [],
        };
      }
    } catch { /* fall through */ }
    try {
      if (typeof api()?.data?.pull === "function") {
        const raw = api().data.pull(TREE_PULL_PATTERN, [":block/uid", uid]);
        if (raw && raw[":block/uid"]) {
          const children = (raw[":block/children"] || [])
            .map((c) => ({
              uid: c[":block/uid"],
              string: String(c[":block/string"] ?? ""),
              order: Number(c[":block/order"]) || 0,
              editTime: Number(c[":edit/time"]) || 0,
            }))
            .sort((a, b) => a.order - b.order);
          return {
            uid: raw[":block/uid"],
            string: String(raw[":block/string"] ?? ""),
            open: raw[":block/open"] !== false,
            editTime: Number(raw[":edit/time"]) || 0,
            children,
          };
        }
      }
    } catch { /* ignore */ }
    return null;
  }

  const makeWaitNotifier = (onProgress = null, progress = null) => (message) => {
    if (typeof onProgress === "function") {
      try { onProgress({ done: progress?.done ?? 0, total: progress?.total ?? 0, waiting: true, message }); } catch { /* ignore */ }
    } else if (typeof env.toast === "function") {
      try { env.toast(message); } catch { /* ignore */ }
    }
  };

  async function createBlockDirect({ parentUid, order = "last", uid, string = "", open }, { onWait = null } = {}) {
    const id = uid || makeUid();
    const block = { uid: id, string, ...(open === undefined ? {} : { open }) };
    await limiter.run(
      async () => {
        if (typeof api()?.data?.block?.create === "function") {
          await api().data.block.create({ location: { "parent-uid": parentUid, order }, block });
          return id;
        }
        return await host().createBlock({ parentUid, order, string, uid: id, open });
      },
      {
        onWait,
        alreadyLanded: () => (pullBlockTree(id) ? { landed: true, value: id } : { landed: false }),
      },
    );
    return id;
  }

  async function updateBlockDirect(blockPatch, { onWait = null } = {}) {
    if (typeof api()?.data?.block?.update !== "function") return false;
    await limiter.run(
      () => api().data.block.update({ block: blockPatch }),
      {
        onWait,
        alreadyLanded: () => {
          const cur = pullBlockTree(blockPatch.uid);
          if (!cur) return { landed: false };
          const strOk = blockPatch.string === undefined || cur.string === blockPatch.string;
          const openOk = blockPatch.open === undefined || cur.open === blockPatch.open;
          return strOk && openOk ? { landed: true, value: true } : { landed: false };
        },
      },
    );
    return true;
  }

  async function deleteBlockDirect(uid, { onWait = null } = {}) {
    await limiter.run(
      async () => {
        if (typeof api()?.data?.block?.delete === "function") {
          await api().data.block.delete({ block: { uid } });
          return true;
        }
        return await host().deleteBlock(uid);
      },
      {
        onWait,
        alreadyLanded: () => (!pullBlockTree(uid) ? { landed: true, value: true } : { landed: false }),
      },
    );
    return true;
  }

  async function ensurePageDirect(title, { onWait = null } = {}) {
    const existing = host().pageUidByTitle(title);
    if (existing) return existing;
    if (typeof api()?.data?.page?.create === "function") {
      const uid = makeUid();
      try {
        await limiter.run(
          () => api().data.page.create({ page: { title, uid } }),
          {
            onWait,
            alreadyLanded: () => {
              const found = host().pageUidByTitle(title);
              return found ? { landed: true, value: found } : { landed: false };
            },
          },
        );
      } catch (error) {
        const found = host().pageUidByTitle(title);
        if (found) return found;
        throw error;
      }
      return host().pageUidByTitle(title) || uid;
    }
    return await limiter.run(
      () => host().ensurePage(title),
      {
        onWait,
        alreadyLanded: () => {
          const found = host().pageUidByTitle(title);
          return found ? { landed: true, value: found } : { landed: false };
        },
      },
    );
  }

  // ---- index caching
  function invalidate(name = null) {
    if (name == null) {
      for (const rec of indexCache.values()) rec.dirty = true;
      return;
    }
    const rec = indexCache.get(name);
    if (rec) rec.dirty = true;
  }

  function cacheElements(dataUid, editTime, elements) {
    if (!dataUid) return;
    elementCache.set(`${dataUid}@${Number(editTime) || 0}`, elements);
    elementCache.set(`${dataUid}@latest`, elements);
  }

  // ---- reading
  function listWithShards() {
    if (typeof api()?.data?.q !== "function") return [];
    try { return mapLibraryShards(querySync(LIBRARIES_QUERY)); } catch (error) { console.warn("[plexus] library list failed", error); return []; }
  }

  async function listWithShardsAsync() {
    try { return mapLibraryShards(await queryAsync(LIBRARIES_QUERY)); } catch (error) { console.warn("[plexus] library list failed", error); return []; }
  }

  function list() {
    if (typeof api()?.data?.q !== "function") return [];
    try { return mapLibraryRows(querySync(LIBRARIES_QUERY)); } catch (error) { console.warn("[plexus] library list failed", error); return []; }
  }

  async function listAsync() {
    try { return mapLibraryRows(await queryAsync(LIBRARIES_QUERY)); } catch (error) { console.warn("[plexus] library list failed", error); return []; }
  }

  function shardsOf(name) {
    const lower = String(name ?? "").toLowerCase();
    const hit = listWithShards().find((l) => l.name.toLowerCase() === lower);
    if (hit?.shards?.length) return hit.shards;
    const uid = pageUid(name);
    return uid ? [{ shard: 1, title: libraryTitle(name), uid }] : [];
  }

  async function shardsOfAsync(name) {
    const lower = String(name ?? "").toLowerCase();
    const hit = (await listWithShardsAsync()).find((l) => l.name.toLowerCase() === lower);
    if (hit?.shards?.length) return hit.shards;
    const uid = pageUid(name);
    return uid ? [{ shard: 1, title: libraryTitle(name), uid }] : [];
  }

  // Synchronous light index read across all shards of `name` (uses cache when clean, or last good while reloading).
  function shapes(name) {
    const rec = indexCache.get(name);
    if (rec && (!rec.dirty || rec.loading)) return rec.list;
    try {
      const shards = shardsOf(name);
      const titles = shards.length ? shards.map((s) => s.title) : [libraryTitle(name)];
      const next = titles.length === 1
        ? mapShapeRows(querySync(SHAPES_QUERY, titles[0]))
        : titles.flatMap((t) => mapShapeRows(querySync(SHAPES_QUERY, t)));
      indexCache.set(name, { list: next, dirty: false, loading: rec?.loading ?? null });
      return next;
    } catch (error) {
      console.warn("[plexus] library read failed", error);
      return rec?.list ?? [];
    }
  }

  // Async light index read preferring roamAlphaAPI.data.async.q / data.backend.q, yielding between shards so even
  // 50 shards (100,000 shapes) never stall the UI thread. Keeps last good index available via shapes(name).
  async function loadShapes(name, { force = false } = {}) {
    const rec = indexCache.get(name);
    if (rec && !rec.dirty && !force) return rec.list;
    if (rec?.loading) return rec.loading;
    const holder = rec ?? { list: [], dirty: true, loading: null };
    indexCache.set(name, holder);
    const job = (async () => {
      try {
        const shards = shardsOf(name);
        const titles = shards.length ? shards.map((s) => s.title) : [libraryTitle(name)];
        let next;
        if (titles.length === 1) {
          next = mapShapeRows(await queryAsync(SHAPES_QUERY, titles[0]));
        } else {
          next = [];
          for (let i = 0; i < titles.length; i += 1) {
            const part = mapShapeRows(await queryAsync(SHAPES_QUERY, titles[i]));
            for (let j = 0; j < part.length; j += 1) next.push(part[j]);
            if (i + 1 < titles.length) await sleep(0);
          }
        }
        holder.list = next;
        holder.dirty = false;
        return next;
      } catch (error) {
        console.warn("[plexus] library async read failed", error);
        return holder.list;
      } finally {
        holder.loading = null;
      }
    })();
    holder.loading = job;
    return job;
  }

  // Loads every graph library asynchronously, yielding between libraries so large graphs stay responsive.
  async function loadAllShapes({ force = false } = {}) {
    const libs = await listAsync();
    const out = [];
    for (let i = 0; i < libs.length; i += 1) {
      const lib = libs[i];
      const listShapes = await loadShapes(lib.name, { force });
      out.push({ name: lib.name, shapes: listShapes });
      if (i + 1 < libs.length) await sleep(0);
    }
    return out;
  }

  function shapeDataUid(shape) {
    return shape?.dataUid ?? shape?.drawingUid ?? null;
  }

  // Synchronous element read: works immediately for legacy drawing format, cached shapes, and plain JSON payloads.
  function elementsOf(shape) {
    if (!shape) return [];
    const uid = shapeDataUid(shape);
    if (!uid) return [];
    const fmt = shape.format ?? (shape.drawingUid ? "drawing" : "shape");
    if (fmt === "drawing") {
      try { return liveElements(host().drawing(uid)?.elements); } catch { return []; }
    }
    const key = `${uid}@${Number(shape.editTime) || 0}`;
    const hit = elementCache.get(key) ?? elementCache.get(`${uid}@latest`);
    if (hit) return hit;
    const pulled = pullDataBlock(uid);
    if (!pulled?.string) return [];
    try {
      const plain = decodePlainShapePayload(pulled.string);
      if (plain) {
        const live = liveElements(plain.elements);
        cacheElements(uid, pulled.editTime || shape.editTime, live);
        return live;
      }
    } catch (error) {
      console.warn("[plexus] plain shape decode failed", error);
    }
    return [];
  }

  // Async element loader: pulls the data block string by uid only when needed and decompresses plexus-shape/1.
  async function loadElements(shape) {
    if (!shape) return [];
    const uid = shapeDataUid(shape);
    if (!uid) return [];
    const fmt = shape.format ?? (shape.drawingUid ? "drawing" : "shape");
    if (fmt === "drawing") {
      try { return liveElements(host().drawing(uid)?.elements); } catch { return []; }
    }
    const key = `${uid}@${Number(shape.editTime) || 0}`;
    const hit = elementCache.get(key);
    if (hit) return hit;
    const pulled = pullDataBlock(uid);
    if (!pulled?.string) return [];
    try {
      const decoded = await decodeShapePayload(pulled.string);
      const live = liveElements(decoded.elements);
      cacheElements(uid, pulled.editTime || shape.editTime, live);
      return live;
    } catch (error) {
      console.warn("[plexus] shape decode failed", error);
      return [];
    }
  }

  const pageUid = (name) => { try { return host().pageUidByTitle(libraryTitle(name)); } catch { return null; } };
  const pageShapeCount = (uid) => {
    if (!uid) return 0;
    const kids = host().pullBlock(uid)?.children;
    if (!Array.isArray(kids)) return 0;
    return kids.filter((c) => !isAttributeBlock(c?.string)).length;
  };
  const shapeCount = (name) => {
    const shards = shardsOf(name);
    if (!shards.length) return 0;
    let total = 0;
    for (const s of shards) total += pageShapeCount(s.uid);
    return total;
  };

  // One batched `:block/_refs` pull for a visible window of graph-library shape block uids.
  // Returns Map<shapeUid, { count, drawings: [{ drawingUid, pageUid, pageTitle }] }>.
  function usageFor(blockUids) {
    const uids = [...new Set((Array.isArray(blockUids) ? blockUids : []).filter((u) => typeof u === "string" && u))];
    if (!uids.length) return new Map();
    try {
      const data = api()?.data;
      let pulled = [];
      if (typeof data?.pull_many === "function") {
        pulled = data.pull_many(SHAPE_USAGE_PULL_PATTERN, uids.map((u) => [":block/uid", u])) ?? [];
      } else if (typeof data?.pull === "function") {
        pulled = uids.map((u) => data.pull(SHAPE_USAGE_PULL_PATTERN, [":block/uid", u])).filter(Boolean);
      }
      return mapShapeUsagePull(pulled);
    } catch (error) {
      console.warn("[plexus] library usage pull failed", error);
      return new Map();
    }
  }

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

  // Calls `onChange` (debounced) when a library page changes in the graph, invalidating that page's cached index
  // while keeping the last good index until reload completes. One pull watch per library page, no polling.
  function watch(onChange) {
    const marks = new Map();
    const dirtyNames = new Set();
    let timer = null;
    let stopped = false;
    const fire = (libName) => {
      if (stopped) return;
      if (libName) {
        invalidate(libName);
        dirtyNames.add(libName);
      } else {
        invalidate();
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (stopped) return;
        const namesToReload = [...dirtyNames];
        dirtyNames.clear();
        for (const n of namesToReload) loadShapes(n, { force: true }).catch(() => {});
        onChange();
      }, WATCH_DEBOUNCE_MS);
    };
    const drop = (mark) => { try { api().data.removePullWatch(WATCH_PATTERN, mark.ident, mark.handler); } catch (error) { console.warn("[plexus] library unwatch failed", error); } };
    function sync() {
      if (stopped || typeof api()?.data?.addPullWatch !== "function") return;
      const current = new Map();
      for (const lib of listWithShards()) {
        for (const s of lib.shards) {
          if (s.uid) current.set(s.uid, lib.name);
        }
      }
      for (const [uid, mark] of [...marks]) if (!current.has(uid)) { drop(mark); marks.delete(uid); indexCache.delete(mark.name); }
      for (const [uid, name] of current.entries()) {
        if (marks.has(uid) || !uid) continue;
        const ident = `[:block/uid "${String(uid).replace(/["\\]/g, "")}"]`;
        const handler = (before, after) => { if (libraryPageFingerprint(before) !== libraryPageFingerprint(after)) fire(name); };
        try { api().data.addPullWatch(WATCH_PATTERN, ident, handler); marks.set(uid, { ident, handler, name }); } catch (error) { console.warn("[plexus] library watch failed", error); }
      }
    }
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      dirtyNames.clear();
      for (const mark of marks.values()) drop(mark);
      marks.clear();
    }
    return { sync, stop, count: () => marks.size };
  }

  async function create(rawName) {
    const check = checkLibraryName(rawName, list().map((l) => l.name));
    if (check.error) return { error: check.error };
    return withWriteLock(async () => {
      await ensurePageDirect(libraryTitle(check.name), { onWait: makeWaitNotifier() });
      invalidate(check.name);
      return pageUid(check.name) ? { name: check.name } : { error: "Could not create the library" };
    });
  }

  async function rename(oldName, rawName) {
    const check = checkLibraryName(rawName, list().map((l) => l.name), { except: oldName });
    if (check.error) return { error: check.error };
    return withWriteLock(async () => {
      const shards = shardsOf(oldName);
      const primaryUid = shards[0]?.uid ?? pageUid(oldName);
      if (!primaryUid) return { error: "That library is gone" };
      if (oldName === check.name) return { name: check.name };
      const onWait = makeWaitNotifier();
      // Pre-check that no target shard title collides with an existing page before mutating anything.
      for (const s of shards) {
        const nextTitle = libraryShardTitle(check.name, s.shard);
        const existingUid = host().pageUidByTitle(nextTitle);
        if (existingUid && existingUid !== s.uid) {
          return { error: "A library with that name exists" };
        }
      }
      // Rename overflow shards first, then the primary page last so a partial failure never orphans shards silently.
      for (const s of [...shards].reverse()) {
        const nextTitle = libraryShardTitle(check.name, s.shard);
        await limiter.run(
          () => api().data.page.update({ page: { uid: s.uid, title: nextTitle } }),
          {
            onWait,
            alreadyLanded: () => (host().pageUidByTitle(nextTitle) === s.uid ? { landed: true, value: true } : { landed: false }),
          },
        );
      }
      indexCache.delete(oldName);
      invalidate(check.name);
      return pageUid(check.name) === primaryUid ? { name: check.name } : { error: "Could not rename the library" };
    });
  }

  // Deletes the library page (and any overflow shard pages); drawings that already use its shapes hold their own copies.
  async function remove(name) {
    return withWriteLock(async () => {
      const shards = shardsOf(name);
      if (!shards.length) return { name };
      const onWait = makeWaitNotifier();
      for (const s of [...shards].reverse()) {
        await limiter.run(
          () => api().data.page.delete({ page: { uid: s.uid } }),
          {
            onWait,
            alreadyLanded: () => (!host().pageUidByTitle(s.title) ? { landed: true, value: true } : { landed: false }),
          },
        );
      }
      indexCache.delete(name);
      return pageUid(name) ? { error: "Could not delete the library" } : { name };
    });
  }

  async function renameShape(blockUid, rawName) {
    const name = cleanShapeName(rawName);
    if (!name) return { error: "Type a name for the shape" };
    return withWriteLock(async () => {
      await updateBlockDirect({ uid: blockUid, string: name }, { onWait: makeWaitNotifier() });
      invalidate();
      return host().pullBlock(blockUid)?.string === name ? { name } : { error: "Could not rename the shape" };
    });
  }

  async function removeShapes(blockUids) {
    return withWriteLock(async () => {
      const onWait = makeWaitNotifier();
      let removed = 0;
      for (const uid of blockUids ?? []) {
        try { await deleteBlockDirect(uid, { onWait }); removed += 1; } catch (error) { console.warn("[plexus] library shape delete failed", error); }
      }
      invalidate();
      return { removed };
    });
  }

  // Prepares one shape for writing (cloned elements, encoded payload, cleaned name, expected children).
  async function prepareShapeForWrite(shape, fallbackName) {
    const cloned = cloneElements(stripShapeStamp(shape.elements), { newId: env.newId, now: now() });
    const payload = await encodeShapePayload(cloned);
    const name = cleanShapeName(shape.name, fallbackName);
    const catLine = formatCategoryLine(shape.category ?? null);
    const kwLine = formatKeywordsLine(shape.keywords ?? []);
    const expectedChildren = [];
    if (catLine) expectedChildren.push({ role: "category", string: catLine });
    if (kwLine) expectedChildren.push({ role: "keywords", string: kwLine });
    expectedChildren.push({ role: "data", string: formatShapeCodeBlock(payload) });
    return {
      name,
      category: shape.category ?? null,
      keywords: shape.keywords ?? [],
      cloned,
      payload,
      expectedChildren,
    };
  }

  // Fallback path: writes one complete shape (block + Category::/Keywords::/code block) via data.block.create.
  async function writePreparedShapeDirect(pUid, prepared, { onWait = null } = {}) {
    const plan = planShapeBlocks({
      name: prepared.name,
      fallbackName: prepared.name,
      category: prepared.category,
      keywords: prepared.keywords,
      payload: prepared.payload,
      newUid: makeUid,
    });
    let parentCreated = false;
    try {
      await createBlockDirect({ parentUid: pUid, order: "last", uid: plan.block.uid, string: plan.block.string, open: false }, { onWait });
      parentCreated = true;
      for (let c = 0; c < plan.children.length; c += 1) {
        const child = plan.children[c];
        await createBlockDirect({ parentUid: plan.block.uid, order: c, uid: child.uid, string: child.string }, { onWait });
      }
      const pulled = pullDataBlock(plan.dataUid);
      cacheElements(plan.dataUid, pulled?.editTime ?? 0, prepared.cloned);
      return { ok: true, blockUid: plan.block.uid, dataUid: plan.dataUid };
    } catch (error) {
      console.warn("[plexus] library shape write failed", error);
      if (parentCreated) {
        try { await deleteBlockDirect(plan.block.uid, { onWait }); } catch (e) { console.warn("[plexus] library cleanup failed", e); }
      }
      return { ok: false, blockUid: null, dataUid: null };
    }
  }

  // Bulk path: writes up to MARKDOWN_CHUNK (20) shapes in one fromMarkdown call, verifies every created block & child
  // (fixing markdown-altered names/lines via block.update and rewriting undecodable payloads via block.create), then
  // collapses each shape block (open: false).
  async function writeChunkViaMarkdown(pUid, preparedChunk, { onWait = null } = {}) {
    const markdown = formatShapesMarkdown(preparedChunk);
    const beforeChildren = pullBlockTree(pUid)?.children ?? [];
    const beforeUids = new Set(beforeChildren.map((c) => c.uid));
    const insertOrder = beforeChildren.length;

    let createdUids = [];
    try {
      const res = await limiter.run(
        () => api().data.block.fromMarkdown({
          location: { "parent-uid": pUid, order: insertOrder },
          "markdown-string": markdown,
        }),
        {
          onWait,
          alreadyLanded: () => {
            const after = (pullBlockTree(pUid)?.children ?? []).filter((c) => !beforeUids.has(c.uid));
            if (after.length > 0) {
              return { landed: true, value: { uids: after.slice(0, preparedChunk.length).map((c) => c.uid) } };
            }
            return { landed: false };
          },
        },
      );
      if (Array.isArray(res?.uids) && res.uids.length > 0) {
        createdUids = res.uids.map(String);
      } else {
        createdUids = (pullBlockTree(pUid)?.children ?? [])
          .filter((c) => !beforeUids.has(c.uid))
          .map((c) => c.uid);
      }
    } catch (error) {
      console.warn("[plexus] library markdown chunk write failed; checking landed blocks", error);
      createdUids = (pullBlockTree(pUid)?.children ?? [])
        .filter((c) => !beforeUids.has(c.uid))
        .map((c) => c.uid);
    }

    const results = new Array(preparedChunk.length).fill(false);
    const resultUids = new Array(preparedChunk.length).fill(null);

    for (let i = 0; i < preparedChunk.length; i += 1) {
      const expected = preparedChunk[i];
      const uid = createdUids[i] ?? null;
      if (!uid) {
        const fb = await writePreparedShapeDirect(pUid, expected, { onWait });
        results[i] = fb.ok;
        resultUids[i] = fb.ok ? fb.blockUid : null;
        continue;
      }

      const block = pullBlockTree(uid);
      const expectedKids = expected.expectedChildren;
      let payloadOk = false;
      let dataChild = null;
      let decodedElements = null;

      if (block && block.children.length === expectedKids.length) {
        dataChild = block.children[block.children.length - 1];
        if (dataChild?.string) {
          try {
            const decoded = await decodeShapePayload(dataChild.string);
            if (decoded && liveCount(decoded.elements) === expected.cloned.length) {
              payloadOk = true;
              decodedElements = decoded.elements;
            }
          } catch {
            payloadOk = false;
          }
        }
      }

      if (!payloadOk) {
        try { await deleteBlockDirect(uid, { onWait }); } catch (e) { console.warn("[plexus] library markdown cleanup failed", e); }
        const fb = await writePreparedShapeDirect(pUid, expected, { onWait });
        results[i] = fb.ok;
        resultUids[i] = fb.ok ? fb.blockUid : null;
        continue;
      }

      try {
        for (let c = 0; c < expectedKids.length - 1; c += 1) {
          const actualChild = block.children[c];
          const wantChild = expectedKids[c];
          if (actualChild.string !== wantChild.string) {
            await updateBlockDirect({ uid: actualChild.uid, string: wantChild.string }, { onWait });
          }
        }
        const patch = block.string !== expected.name
          ? { uid, string: expected.name, open: false }
          : { uid, open: false };
        await updateBlockDirect(patch, { onWait });
        cacheElements(dataChild.uid, dataChild.editTime ?? 0, decodedElements ?? expected.cloned);
        results[i] = true;
        resultUids[i] = uid;
      } catch (error) {
        console.warn("[plexus] library verify/collapse failed", error);
        try { await deleteBlockDirect(uid, { onWait }); } catch { /* ignore */ }
        const fb = await writePreparedShapeDirect(pUid, expected, { onWait });
        results[i] = fb.ok;
        resultUids[i] = fb.ok ? fb.blockUid : null;
      }
    }

    return { ok: results, uids: resultUids };
  }

  // Writes a batch of shapes to `pUid`: uses bulk fromMarkdown (20/call) when available, else falls back to block.create.
  async function writeShapesBatch(pUid, shapes, fallbackFor, { onProgress = null } = {}) {
    const total = shapes.length;
    const ok = new Array(total).fill(false);
    const uids = new Array(total).fill(null);
    const progress = { done: 0, total };
    const onWait = makeWaitNotifier(onProgress, progress);
    const hasFromMarkdown = typeof api()?.data?.block?.fromMarkdown === "function";

    if (hasFromMarkdown) {
      for (let start = 0; start < total; start += MARKDOWN_CHUNK) {
        const end = Math.min(total, start + MARKDOWN_CHUNK);
        const preparedChunk = [];
        for (let i = start; i < end; i += 1) {
          preparedChunk.push(await prepareShapeForWrite(shapes[i], fallbackFor(i)));
        }
        const chunk = await writeChunkViaMarkdown(pUid, preparedChunk, { onWait });
        for (let j = 0; j < chunk.ok.length; j += 1) {
          ok[start + j] = chunk.ok[j];
          uids[start + j] = chunk.uids[j];
        }
        progress.done = end;
        if (end < total) {
          try { onProgress?.({ done: end, total, message: `Adding ${end} of ${total}…` }); } catch { /* ignore */ }
          await sleep(0);
        }
      }
      return { ok, uids };
    }

    for (let i = 0; i < total; i += 1) {
      const prepared = await prepareShapeForWrite(shapes[i], fallbackFor(i));
      const res = await writePreparedShapeDirect(pUid, prepared, { onWait });
      ok[i] = res.ok;
      uids[i] = res.ok ? res.blockUid : null;
      const done = i + 1;
      progress.done = done;
      if (done % WRITE_CHUNK === 0 && done < total) {
        try { onProgress?.({ done, total, message: `Adding ${done} of ${total}…` }); } catch { /* ignore */ }
        await sleep(0);
      }
    }
    return { ok, uids };
  }

  // Ensures `Source:: <source>` sits as a plain-text first child block on a library page.
  async function ensureSourceAttribute(pUid, source, { onWait = null } = {}) {
    const line = formatSourceLine(source);
    if (!line || !pUid) return;
    const children = pullBlockTree(pUid)?.children ?? [];
    const existing = children.find((c) => /^Source::/i.test(String(c?.string ?? "").trim()));
    if (existing) {
      if (existing.string !== line) {
        await updateBlockDirect({ uid: existing.uid, string: line }, { onWait });
      }
      return;
    }
    await createBlockDirect({ parentUid: pUid, order: 0, string: line }, { onWait });
  }

  // Distributes a batch of shapes across shards of `name` so no single Roam page exceeds `shardTarget` shapes.
  async function writeShapesSharded(name, shapesToWrite, fallbackFor, { onProgress = null } = {}) {
    const shards = shardsOf(name);
    const countsByUid = new Map(shards.map((s) => [s.uid, pageShapeCount(s.uid)]));
    const plan = planShardWrites(name, shards, countsByUid, shapesToWrite.length, { shardTarget });
    const onWait = makeWaitNotifier(onProgress);
    const ok = [];
    const uids = [];
    let offset = 0;
    for (const step of plan) {
      const slice = shapesToWrite.slice(offset, offset + step.count);
      const targetUid = step.create ? await ensurePageDirect(step.title, { onWait }) : step.uid;
      if (!targetUid) {
        for (let k = 0; k < slice.length; k += 1) { ok.push(false); uids.push(null); }
      } else {
        const base = offset;
        const batch = await writeShapesBatch(targetUid, slice, (i) => fallbackFor(base + i), { onProgress });
        for (let k = 0; k < batch.ok.length; k += 1) { ok.push(batch.ok[k]); uids.push(batch.uids[k]); }
      }
      offset += step.count;
    }
    return { ok, uids };
  }

  // shapes: [{ name, elements, category?, keywords? }] (images already removed).
  // Writes via bulk fromMarkdown (20/call) when available or block.create fallback, through the shared rate limiter.
  // Automatically overflows into shard pages above SHARD_TARGET (2,000/page) and warns above LIBRARY_SOFT_LIMIT (10,000).
  async function addShapes(name, wanted, { onProgress = null } = {}) {
    const found = (wanted ?? []).filter((s) => liveCount(s?.elements) > 0);
    if (!found.length) return { error: "Nothing to add", added: 0, failed: 0, ok: [], uids: [], warning: null };
    return withWriteLock(async () => {
      const pUid = pageUid(name);
      if (!pUid) return { error: "That library is gone", added: 0, failed: found.length, ok: found.map(() => false), uids: found.map(() => null), warning: null };
      const have = shapeCount(name);
      const totalAfter = have + found.length;
      const warning = totalAfter > LIBRARY_SOFT_LIMIT
        ? `Library "${name}" now has over ${LIBRARY_SOFT_LIMIT.toLocaleString("en-US")} shapes (${totalAfter})`
        : null;
      if (warning) console.warn(`[plexus] ${warning}`);

      const names = shapeNames(found, have);
      const named = found.map((s, i) => ({ ...s, name: names[i] }));
      const batch = await writeShapesSharded(name, named, (i) => names[i], { onProgress });
      invalidate(name);
      const added = batch.ok.filter(Boolean).length;
      const failed = found.length - added;
      return {
        added,
        failed,
        ok: batch.ok,
        uids: batch.uids,
        warning,
        error: failed > 0 ? "Some shapes could not be written" : null,
      };
    });
  }

  // Installs a set of shapes (e.g. built-in starter library or imported .excalidrawlib) into `Plexus/Libraries/<targetName>`.
  // Creates the page if missing, stores `Source::` as the first child when `source` is provided, skips any shape names
  // that already exist across all shards, and writes the rest across shards cleanly.
  async function installShapes(targetName, incoming, { onProgress = null, source = null } = {}) {
    const valid = (Array.isArray(incoming) ? incoming : []).filter((s) => liveCount(s?.elements) > 0);
    if (!valid.length) return { added: 0, skipped: 0, failed: 0, uids: [], error: "Nothing to add", target: targetName };
    return withWriteLock(async () => {
      const onWait = makeWaitNotifier(onProgress);
      const title = libraryTitle(targetName);
      const pUid = await ensurePageDirect(title, { onWait });
      if (!pUid) return { added: 0, skipped: 0, failed: valid.length, uids: [], error: "Could not create the library", target: targetName };

      if (source) {
        try { await ensureSourceAttribute(pUid, source, { onWait }); } catch (error) { console.warn("[plexus] library source write failed", error); }
      }

      const shards = shardsOf(targetName);
      const titles = shards.length ? shards.map((s) => s.title) : [title];
      const existing = [];
      for (const t of titles) existing.push(...mapShapeRows(await queryAsync(SHAPES_QUERY, t)));
      const existingNames = existing.map((s) => s.name);
      const toAdd = missingShapesToInstall(existingNames, valid);
      const skipped = valid.length - toAdd.length;
      if (!toAdd.length) {
        invalidate(targetName);
        return { added: 0, skipped, failed: 0, uids: [], error: null, warning: null, target: targetName };
      }

      const totalAfter = existing.length + toAdd.length;
      const warning = totalAfter > LIBRARY_SOFT_LIMIT
        ? `Library "${targetName}" now has over ${LIBRARY_SOFT_LIMIT.toLocaleString("en-US")} shapes (${totalAfter})`
        : null;
      if (warning) console.warn(`[plexus] ${warning}`);

      const batch = await writeShapesSharded(targetName, toAdd, (i) => `Shape ${existing.length + i + 1}`, { onProgress });
      const added = batch.ok.filter(Boolean).length;
      const failed = toAdd.length - added;
      invalidate(targetName);
      return {
        added,
        skipped,
        failed,
        uids: batch.uids,
        warning,
        target: targetName,
        error: failed > 0 ? "Some shapes could not be written" : null,
      };
    });
  }

  // ---- Shape requests on `Plexus/Shape requests` (for "Ask for a new shape…" and agent tools)
  async function createShapeRequest({ description, category, library }) {
    const plan = planShapeRequest({ description, category, library, newUid: makeUid });
    if (plan.error) return { ok: false, error: plan.error };
    return withWriteLock(async () => {
      const onWait = makeWaitNotifier();
      const pUid = await ensurePageDirect(SHAPE_REQUESTS_PAGE, { onWait });
      if (!pUid) return { ok: false, error: "Could not create the shape requests page" };
      await createBlockDirect({ parentUid: pUid, order: "last", uid: plan.block.uid, string: plan.block.string }, { onWait });
      for (let i = 0; i < plan.children.length; i += 1) {
        const child = plan.children[i];
        await createBlockDirect({ parentUid: plan.block.uid, order: i, uid: child.uid, string: child.string }, { onWait });
      }
      return {
        ok: true,
        uid: plan.block.uid,
        page: SHAPE_REQUESTS_PAGE,
        description: plan.description,
        category: plan.category,
        categoryName: plan.categoryName,
        library: plan.library,
      };
    });
  }

  function listShapeRequests() {
    let pUid = null;
    try { pUid = host().pageUidByTitle(SHAPE_REQUESTS_PAGE); } catch { pUid = null; }
    if (!pUid) return [];
    const page = pullBlockTree(pUid);
    const direct = page?.children ?? [];
    const enriched = direct.map((child) => {
      const full = pullBlockTree(child.uid);
      return {
        uid: child.uid,
        string: full?.string ?? child.string,
        order: child.order,
        children: full?.children ?? [],
      };
    });
    return mapShapeRequests(enriched);
  }

  // Adds one validated/normalised shape via the bulk writer (creating the library page if needed), and optionally
  // marks a shape request block DONE with a `Shape:: ((uid))` child.
  async function addAgentShape({ library, name, category = null, keywords = [], elements, requestUid = null }) {
    return withWriteLock(async () => {
      const onWait = makeWaitNotifier();
      let reqBlock = null;
      if (requestUid) {
        reqBlock = pullBlockTree(requestUid);
        if (!reqBlock) return { ok: false, notFound: true, error: `Request block "${requestUid}" was not found` };
      }
      const title = libraryTitle(library);
      const pUid = await ensurePageDirect(title, { onWait });
      if (!pUid) return { ok: false, error: "Could not create the library page" };

      const batch = await writeShapesSharded(library, [{ name, category, keywords, elements }], () => name);
      invalidate(library);
      if (!batch.ok[0] || !batch.uids[0]) {
        return { ok: false, error: "Could not write the shape to the library" };
      }
      const shapeUid = batch.uids[0];
      let requestCompleted = false;
      if (reqBlock) {
        const donePlan = planRequestCompletion(reqBlock.string, shapeUid);
        if (!donePlan.error) {
          await updateBlockDirect({ uid: requestUid, string: donePlan.string }, { onWait });
          await createBlockDirect({ parentUid: requestUid, order: "last", string: donePlan.childString }, { onWait });
          requestCompleted = true;
        }
      }
      return {
        ok: true,
        uid: shapeUid,
        library,
        name,
        category,
        keywords,
        requestCompleted,
      };
    });
  }

  // Upgrades one graph library in place from the legacy {{[[excalidraw]]}} format to ```plexus-shape:
  //   1. Write the new payload child under the existing shape block (preserving its uid).
  //   2. Read back the new child and confirm the decoded element count matches the source drawing.
  //   3. Only then delete the old drawing child.
  async function upgradeLibrary(name, { onProgress = null } = {}) {
    return withWriteLock(async () => {
      const shards = shardsOf(name);
      if (!shards.length) return { upgraded: 0, failed: 0, skipped: 0, total: 0, error: "That library is gone" };
      const all = [];
      for (const s of shards) all.push(...mapShapeRows(await queryAsync(SHAPES_QUERY, s.title)));
      const legacy = all.filter((s) => s.format === "drawing" && s.dataUid);
      const skipped = all.length - legacy.length;
      if (!legacy.length) {
        return { upgraded: 0, failed: 0, skipped, total: all.length, alreadyUpgraded: true, error: null };
      }

      const progress = { done: 0, total: legacy.length };
      const onWait = makeWaitNotifier(onProgress, progress);
      let upgraded = 0;
      let failed = 0;
      for (let i = 0; i < legacy.length; i += 1) {
        const shape = legacy[i];
        const elements = liveElements(host().drawing(shape.dataUid)?.elements);
        if (!elements.length) {
          failed += 1;
          continue;
        }
        let newChildUid = null;
        try {
          const payload = await encodeShapePayload(elements);
          newChildUid = makeUid();
          // 1. Write the new child under the existing shape block (keeping shape.uid intact).
          await createBlockDirect({
            parentUid: shape.uid,
            order: "last",
            uid: newChildUid,
            string: formatShapeCodeBlock(payload),
          }, { onWait });
          // 2. Read back and confirm that element counts match.
          const readBack = pullDataBlock(newChildUid);
          if (!readBack?.string) throw new Error("Read-back block missing");
          const decoded = await decodeShapePayload(readBack.string);
          if (!decoded || liveCount(decoded.elements) !== elements.length) {
            throw new Error(`Element count mismatch: expected ${elements.length}, got ${liveCount(decoded?.elements)}`);
          }
          // 3. Only now delete the old drawing child.
          await deleteBlockDirect(shape.dataUid, { onWait });
          // Collapse the shape block (best effort, keeping its uid and name).
          try { await updateBlockDirect({ uid: shape.uid, open: false }, { onWait }); } catch { /* optional */ }
          cacheElements(newChildUid, readBack.editTime, decoded.elements);
          upgraded += 1;
        } catch (error) {
          console.warn("[plexus] shape upgrade failed; keeping old drawing child", error);
          failed += 1;
          // Clean up the bad new child if it was created, leaving the old drawing child untouched.
          if (newChildUid) {
            try { await deleteBlockDirect(newChildUid, { onWait }); } catch { /* ignore */ }
          }
        }
        const done = i + 1;
        progress.done = done;
        if (done % WRITE_CHUNK === 0 && done < legacy.length) {
          try { onProgress?.({ done, total: legacy.length, message: `Upgrading ${done} of ${legacy.length}…` }); } catch { /* ignore */ }
          await sleep(0);
        }
      }
      invalidate(name);
      return {
        upgraded,
        failed,
        skipped,
        total: all.length,
        alreadyUpgraded: false,
        error: failed > 0 && upgraded === 0 ? "Could not upgrade the library shapes" : null,
      };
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
  async function add(target, wanted, opts = {}) {
    const list = wanted ?? [];
    const found = [];
    const at = [];
    list.forEach((s, i) => {
      const elements = (s?.elements ?? []).filter((el) => el && !el.isDeleted && el.type !== "image");
      if (elements.length) {
        found.push({
          name: s.name,
          elements,
          ...(s.category !== undefined ? { category: s.category } : {}),
          ...(s.keywords !== undefined ? { keywords: s.keywords } : {}),
        });
        at.push(i);
      }
    });
    const skipped = list.length - found.length;
    const none = list.map(() => false);
    if (!found.length) return { error: "Nothing to add", added: 0, failed: 0, ok: none, skipped };
    const res = target === DEVICE ? await addToDevice(found) : await addShapes(target, found, opts);
    const ok = [...none];
    at.forEach((index, k) => { ok[index] = !!res.ok?.[k]; });
    return { added: 0, failed: found.length, ...res, ok, skipped };
  }

  // Browse items -> { name, elements, category, keywords } (page shapes lazily load their payload).
  const resolveItem = async (item) => ({
    name: item.name,
    category: item.category ?? null,
    keywords: Array.isArray(item.keywords) ? item.keywords : [],
    elements: item.source === "page" ? await loadElements(item) : item.elements ?? [],
  });

  // Copies or moves browse items between libraries. Built-in items are read-only (copied, never removed).
  async function transfer({ from, to, items, move, onProgress = null }) {
    const picked = (items ?? []).filter((i) => i && (i.source === "page" || i.source === "library" || i.source === "builtin"));
    const wanted = await Promise.all(picked.map(resolveItem));
    const res = await add(to, wanted, { onProgress });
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
        const gone = await removeShapes(removable.map((i) => i.blockUid ?? i.uid));
        if (gone.error || gone.removed < removable.length) error = gone.error ?? "Copied, but some shapes stayed in the old library";
      }
    }
    return { count: res.added, skipped: res.skipped, failed: res.failed, error, warning: res.warning ?? null, moved, kept };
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
    return removeShapes(items.map((i) => i.blockUid ?? i.uid));
  }

  const made = {
    list, listAsync, listWithShards, shardsOf, shapes, loadShapes, loadAllShapes, invalidate, elementsOf, loadElements, shapeCount, pageUid, usageFor, device,
    onWritten, watch, create, rename, remove, renameShape, removeShapes, removeItems, add, addShapes,
    installShapes, upgradeLibrary, transfer, createShapeRequest, listShapeRequests, addAgentShape,
    busy: () => busy,
  };
  if (!seams.fresh) instances.set(env, made);
  return made;
}
