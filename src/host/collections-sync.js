import { emptyStore, parseStore, sanitiseStore, serialiseStore } from "../model/resource-tools.js";
import { lockName, withLock } from "./locks.js";
import { sharedWriteLimiter } from "./write-limiter.js";

// Syncs Browse favourites and cross-type collections across devices via one collapsed block on `Plexus/Collections`.
// - localStorage remains the instant zero-latency local cache (so Browse opens immediately).
// - Graph writes happen ONLY on explicit user edits (star/unstar, collection create/add/remove/delete), never on open.
// - Per-entry timestamps + tombstones ensure explicit deletions stick across offline devices while concurrent
//   additions on different devices merge without clobbering each other.
export const COLLECTIONS_PAGE = "Plexus/Collections";
export const COLLECTIONS_HEADER = "plexus-collections/1 ";
const COLLECTIONS_PULL = "[:block/uid :edit/time {:block/children [:block/uid :block/string :edit/time]}]";
const WRITE_DEBOUNCE_MS = 250;
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const TOMBSTONE_CAP = 5000;

const itemKey = (colLower, key) => `${colLower}\u0000${key}`;

function cleanTsMap(raw, { cutoff = 0, cap = TOMBSTONE_CAP } = {}) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const entries = [];
  for (const [k, v] of Object.entries(raw)) {
    const n = Number(v);
    if (typeof k === "string" && k && Number.isFinite(n) && n > 0 && n >= cutoff) {
      entries.push([k, Math.floor(n)]);
    }
  }
  if (entries.length > cap) {
    entries.sort((a, b) => b[1] - a[1]);
    entries.length = cap;
  }
  for (const [k, n] of entries) out[k] = n;
  return out;
}

export function emptySyncMeta() {
  return { fav: {}, delFav: {}, col: {}, delCol: {}, item: {}, delItem: {} };
}

export function sanitiseSyncMeta(raw, nowMs = 0) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptySyncMeta();
  const cutoff = nowMs > TOMBSTONE_TTL_MS ? nowMs - TOMBSTONE_TTL_MS : 0;
  return {
    fav: cleanTsMap(raw.fav, { cutoff: 0, cap: TOMBSTONE_CAP * 2 }),
    delFav: cleanTsMap(raw.delFav, { cutoff, cap: TOMBSTONE_CAP }),
    col: cleanTsMap(raw.col, { cutoff: 0, cap: TOMBSTONE_CAP }),
    delCol: cleanTsMap(raw.delCol, { cutoff, cap: TOMBSTONE_CAP }),
    item: cleanTsMap(raw.item, { cutoff: 0, cap: TOMBSTONE_CAP * 2 }),
    delItem: cleanTsMap(raw.delItem, { cutoff, cap: TOMBSTONE_CAP }),
  };
}

function hasAnyMeta(meta) {
  if (!meta) return false;
  return Object.keys(meta.fav).length > 0
    || Object.keys(meta.delFav).length > 0
    || Object.keys(meta.col).length > 0
    || Object.keys(meta.delCol).length > 0
    || Object.keys(meta.item).length > 0
    || Object.keys(meta.delItem).length > 0;
}

function recordDiffMeta(meta, prevStore, nextStore, ts) {
  const prev = sanitiseStore(prevStore);
  const next = sanitiseStore(nextStore);
  const t = Math.max(1, Math.floor(Number(ts) || Date.now()));

  const prevFav = new Set(prev.favourites);
  const nextFav = new Set(next.favourites);
  for (const k of nextFav) {
    if (!prevFav.has(k)) { meta.fav[k] = t; delete meta.delFav[k]; }
  }
  for (const k of prevFav) {
    if (!nextFav.has(k)) { delete meta.fav[k]; meta.delFav[k] = t; }
  }

  const prevCols = new Map(prev.collections.map((c) => [c.name.toLowerCase(), c]));
  const nextCols = new Map(next.collections.map((c) => [c.name.toLowerCase(), c]));
  for (const [lower, c] of nextCols) {
    const old = prevCols.get(lower);
    if (!old) {
      meta.col[lower] = t;
      delete meta.delCol[lower];
      for (const k of c.keys) {
        const ck = itemKey(lower, k);
        meta.item[ck] = t;
        delete meta.delItem[ck];
      }
    } else {
      const oldKeys = new Set(old.keys);
      const newKeys = new Set(c.keys);
      for (const k of newKeys) {
        if (!oldKeys.has(k)) {
          const ck = itemKey(lower, k);
          meta.item[ck] = t;
          delete meta.delItem[ck];
        }
      }
      for (const k of oldKeys) {
        if (!newKeys.has(k)) {
          const ck = itemKey(lower, k);
          delete meta.item[ck];
          meta.delItem[ck] = t;
        }
      }
    }
  }
  for (const [lower, old] of prevCols) {
    if (!nextCols.has(lower)) {
      delete meta.col[lower];
      meta.delCol[lower] = t;
      for (const k of old.keys) delete meta.item[itemKey(lower, k)];
    }
  }
}

function serialiseEnvelope(store, meta) {
  const clean = sanitiseStore(store);
  const cleanMeta = sanitiseSyncMeta(meta);
  if (!hasAnyMeta(cleanMeta)) return serialiseStore(clean);
  return JSON.stringify({ ...clean, meta: cleanMeta });
}

export function encodeCollectionsBlock(store, meta = null) {
  return `\`\`\`plexus-collections\n${COLLECTIONS_HEADER}${serialiseEnvelope(store, meta)}\n\`\`\``;
}

export function decodeCollectionsEnvelope(text) {
  const s = String(text ?? "");
  const idx = s.indexOf(COLLECTIONS_HEADER);
  if (idx === -1) return null;
  const start = idx + COLLECTIONS_HEADER.length;
  const end = s.indexOf("\n```", start);
  const raw = (end === -1 ? s.slice(start) : s.slice(start, end)).trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const store = sanitiseStore(parsed);
    const meta = sanitiseSyncMeta(parsed.meta);
    return { store, meta };
  } catch {
    return null;
  }
}

export function decodeCollectionsBlock(text) {
  return decodeCollectionsEnvelope(text)?.store ?? null;
}

// LWW + tombstone merge for two resource stores (defaults to union when neither side carries tombstones).
export function mergeResourceStoresWithMeta(local, remote, { localMeta = null, remoteMeta = null, nowMs = 0 } = {}) {
  const a = sanitiseStore(local);
  const b = sanitiseStore(remote);
  const ma = sanitiseSyncMeta(localMeta, nowMs);
  const mb = sanitiseSyncMeta(remoteMeta, nowMs);

  const mergedMeta = emptySyncMeta();
  const maxEntry = (ta, tb) => Math.max(Number(ta) || 0, Number(tb) || 0);

  // Merge all known favourite tombstones first so deletions propagate across devices.
  const favDelKeys = new Set([...Object.keys(ma.delFav), ...Object.keys(mb.delFav)]);
  for (const k of favDelKeys) {
    const dt = maxEntry(ma.delFav[k], mb.delFav[k]);
    if (dt > 0) mergedMeta.delFav[k] = dt;
  }

  const aFav = new Set(a.favourites);
  const bFav = new Set(b.favourites);
  const favourites = [];
  const favOrder = [...a.favourites, ...b.favourites.filter((k) => !aFav.has(k))];
  for (const k of favOrder) {
    const addA = aFav.has(k) ? (ma.fav[k] || 1) : 0;
    const addB = bFav.has(k) ? (mb.fav[k] || 1) : 0;
    const addTs = Math.max(addA, addB);
    const delTs = mergedMeta.delFav[k] || 0;
    if (addTs >= delTs && addTs > 0) {
      favourites.push(k);
      if (ma.fav[k] || mb.fav[k]) mergedMeta.fav[k] = addTs;
      if (delTs > 0 && addTs > delTs) delete mergedMeta.delFav[k];
    }
  }

  // Merge collection tombstones.
  const colDelKeys = new Set([...Object.keys(ma.delCol), ...Object.keys(mb.delCol)]);
  for (const lower of colDelKeys) {
    const dt = maxEntry(ma.delCol[lower], mb.delCol[lower]);
    if (dt > 0) mergedMeta.delCol[lower] = dt;
  }
  const itemDelKeys = new Set([...Object.keys(ma.delItem), ...Object.keys(mb.delItem)]);
  for (const ck of itemDelKeys) {
    const dt = maxEntry(ma.delItem[ck], mb.delItem[ck]);
    if (dt > 0) mergedMeta.delItem[ck] = dt;
  }

  const aCols = new Map(a.collections.map((c) => [c.name.toLowerCase(), c]));
  const bCols = new Map(b.collections.map((c) => [c.name.toLowerCase(), c]));
  const colOrder = [...aCols.keys(), ...[...bCols.keys()].filter((lower) => !aCols.has(lower))];
  const collections = [];

  for (const lower of colOrder) {
    const ca = aCols.get(lower);
    const cb = bCols.get(lower);
    const addA = ca ? (ma.col[lower] || 1) : 0;
    const addB = cb ? (mb.col[lower] || 1) : 0;
    const addTs = Math.max(addA, addB);
    const delTs = mergedMeta.delCol[lower] || 0;
    if (delTs > addTs || addTs <= 0) continue;

    if (ma.col[lower] || mb.col[lower]) mergedMeta.col[lower] = addTs;
    if (delTs > 0 && addTs > delTs) delete mergedMeta.delCol[lower];

    const keysA = new Set(ca?.keys ?? []);
    const keysB = new Set(cb?.keys ?? []);
    const keyOrder = [...(ca?.keys ?? []), ...(cb?.keys ?? []).filter((k) => !keysA.has(k))];
    const keys = [];
    for (const k of keyOrder) {
      const ck = itemKey(lower, k);
      const ia = keysA.has(k) ? (ma.item[ck] || addA || 1) : 0;
      const ib = keysB.has(k) ? (mb.item[ck] || addB || 1) : 0;
      const iAdd = Math.max(ia, ib);
      const iDel = mergedMeta.delItem[ck] || 0;
      if (iAdd >= iDel && iAdd > 0) {
        keys.push(k);
        if (ma.item[ck] || mb.item[ck]) mergedMeta.item[ck] = iAdd;
        if (iDel > 0 && iAdd > iDel) delete mergedMeta.delItem[ck];
      }
    }
    collections.push({ name: ca?.name ?? cb.name, keys });
  }

  return {
    store: sanitiseStore({ v: 1, favourites, collections }),
    meta: sanitiseSyncMeta(mergedMeta, nowMs),
  };
}

export function mergeResourceStores(local, remote) {
  return mergeResourceStoresWithMeta(local, remote).store;
}

// Connects a local resource store binding to `Plexus/Collections` in the Roam graph.
// Returns `{ pullNow(), startWatch(), stopWatch(), writeRemote(), dispose() }`.
export function createCollectionsSync(env, store, seams = {}) {
  const api = () => env?.api;
  const host = () => env?.host;
  const graph = () => { try { return host()?.graphName?.() || "graph"; } catch { return "graph"; } };
  const sleep = seams.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = seams.now ?? (() => Date.now());
  const withLockFn = seams.withLockFn ?? withLock;
  const limiter = seams.limiter ?? sharedWriteLimiter(api() ?? env, { now, sleep });

  let stopped = false;
  let unsubStore = null;
  let wantWatch = false;
  let watchIdent = null;
  let watchHandler = null;
  let writeTimer = null;
  let lastSyncedText = "";
  let pendingWriteText = "";
  let applyingRemote = false;
  let lastLocalSnapshot = sanitiseStore(store.read());
  let meta = emptySyncMeta();

  const pageUid = () => {
    try { return host()?.pageUidByTitle?.(COLLECTIONS_PAGE) ?? null; } catch { return null; }
  };

  const readRemote = () => {
    const pUid = pageUid();
    if (!pUid) return null;
    try {
      const raw = api()?.data?.pull?.(COLLECTIONS_PULL, [":block/uid", pUid]);
      const kids = Array.isArray(raw?.[":block/children"]) ? raw[":block/children"] : [];
      for (const kid of kids) {
        const envl = decodeCollectionsEnvelope(kid?.[":block/string"]);
        if (envl) return { uid: kid[":block/uid"], store: envl.store, meta: envl.meta, text: serialiseEnvelope(envl.store, envl.meta) };
      }
    } catch { /* ignore */ }
    try {
      const pulled = host()?.pullBlock?.(pUid);
      for (const kid of pulled?.children ?? []) {
        const envl = decodeCollectionsEnvelope(kid?.string);
        if (envl) return { uid: kid.uid, store: envl.store, meta: envl.meta, text: serialiseEnvelope(envl.store, envl.meta) };
      }
    } catch { /* ignore */ }
    return null;
  };

  const applyRemote = (remote, { merge = true } = {}) => {
    if (!remote || stopped) return false;
    const local = store.read();
    let targetStore;
    let targetMeta;
    if (merge) {
      const merged = mergeResourceStoresWithMeta(local, remote.store, {
        localMeta: meta,
        remoteMeta: remote.meta,
        nowMs: now(),
      });
      targetStore = merged.store;
      targetMeta = merged.meta;
    } else {
      targetStore = remote.store;
      targetMeta = sanitiseSyncMeta(remote.meta, now());
    }
    meta = targetMeta;
    lastSyncedText = remote.text;
    const targetText = serialiseStore(targetStore);
    lastLocalSnapshot = targetStore;
    if (targetText === serialiseStore(local)) return false;
    applyingRemote = true;
    try {
      store.write(targetStore);
    } finally {
      applyingRemote = false;
    }
    return true;
  };

  // Reads from `Plexus/Collections` once and LWW-merges with localStorage (never writes to the graph).
  const pullNow = () => {
    if (stopped) return false;
    const remote = readRemote();
    if (!remote) return false;
    return applyRemote(remote, { merge: true });
  };

  const attachWatchIfReady = () => {
    if (stopped || !wantWatch || watchHandler || typeof api()?.data?.addPullWatch !== "function") return;
    const pUid = pageUid();
    if (!pUid) return;
    watchIdent = `[:block/uid "${String(pUid).replace(/["\\]/g, "")}"]`;
    watchHandler = (_before, after) => {
      if (stopped) return;
      const kids = Array.isArray(after?.[":block/children"]) ? after[":block/children"] : [];
      for (const kid of kids) {
        const envl = decodeCollectionsEnvelope(kid?.[":block/string"]);
        if (envl) {
          const text = serialiseEnvelope(envl.store, envl.meta);
          if (text === lastSyncedText || text === pendingWriteText) return;
          // If a local write is debounced or in flight, merge instead of clobbering local edits.
          const hasLocalPending = writeTimer != null || !!pendingWriteText;
          applyRemote({ uid: kid[":block/uid"], store: envl.store, meta: envl.meta, text }, { merge: hasLocalPending });
          if (hasLocalPending) {
            const mergedText = serialiseEnvelope(store.read(), meta);
            if (mergedText !== text) scheduleWrite();
          }
          return;
        }
      }
    };
    try { api().data.addPullWatch(COLLECTIONS_PULL, watchIdent, watchHandler); } catch { watchHandler = null; watchIdent = null; }
  };

  const writeRemote = async (snapshot = store.read()) => {
    if (stopped) return false;
    const data = api()?.data;
    if (!data?.block?.create && !data?.block?.update) return false;
    const clean = sanitiseStore(snapshot);
    const cleanMeta = sanitiseSyncMeta(meta, now());
    const text = serialiseEnvelope(clean, cleanMeta);
    if (text === lastSyncedText) return true;
    const blockString = encodeCollectionsBlock(clean, cleanMeta);
    pendingWriteText = text;
    try {
      const lock = await withLockFn(lockName(graph(), "plexus-collections"), async () => {
        let pUid = pageUid();
        if (!pUid) {
          if (typeof data?.page?.create === "function") {
            const uid = api()?.util?.generateUID?.() || `plx${Math.random().toString(36).slice(2, 11)}`;
            await limiter.run(() => data.page.create({ page: { title: COLLECTIONS_PAGE, uid } }));
            pUid = pageUid() || uid;
          } else if (typeof host()?.ensurePage === "function") {
            pUid = await limiter.run(() => host().ensurePage(COLLECTIONS_PAGE));
          }
        }
        if (!pUid) return false;
        const existing = readRemote();
        if (existing?.uid && typeof data?.block?.update === "function") {
          await limiter.run(() => data.block.update({ block: { uid: existing.uid, string: blockString, open: false } }));
        } else if (typeof data?.block?.create === "function") {
          const uid = api()?.util?.generateUID?.() || `plx${Math.random().toString(36).slice(2, 11)}`;
          await limiter.run(() => data.block.create({ location: { "parent-uid": pUid, order: 0 }, block: { uid, string: blockString, open: false } }));
        } else {
          return false;
        }
        lastSyncedText = text;
        attachWatchIfReady();
        return true;
      });
      return !!lock.value;
    } catch (error) {
      console.warn("[plexus] collections sync write failed", error);
      return false;
    } finally {
      if (pendingWriteText === text) pendingWriteText = "";
    }
  };

  const scheduleWrite = () => {
    if (stopped || applyingRemote) return;
    if (writeTimer != null) clearTimeout(writeTimer);
    writeTimer = setTimeout(() => {
      writeTimer = null;
      writeRemote(store.read()).catch(() => {});
    }, seams.debounceMs ?? WRITE_DEBOUNCE_MS);
  };

  const startWatch = () => {
    wantWatch = true;
    attachWatchIfReady();
  };

  const stopWatch = () => {
    wantWatch = false;
    if (watchHandler && watchIdent) {
      try { api()?.data?.removePullWatch?.(COLLECTIONS_PULL, watchIdent, watchHandler); } catch { /* ignore */ }
    }
    watchHandler = null;
    watchIdent = null;
  };

  // Subscribe to local store updates so user edits record timestamps/tombstones and sync to the graph.
  unsubStore = store.subscribe((next) => {
    if (applyingRemote) return;
    recordDiffMeta(meta, lastLocalSnapshot, next, now());
    lastLocalSnapshot = sanitiseStore(next);
    scheduleWrite();
  });

  const dispose = () => {
    stopped = true;
    if (writeTimer != null) { clearTimeout(writeTimer); writeTimer = null; }
    try { unsubStore?.(); } catch { /* ignore */ }
    unsubStore = null;
    stopWatch();
  };

  return { pullNow, startWatch, stopWatch, writeRemote, dispose };
}

export { emptyStore, parseStore };
