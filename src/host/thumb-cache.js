import { createLru } from "../model/resource-tools.js";

// Persistent IndexedDB SVG thumbnail cache for shape libraries, fronted by a memory LRU (createLru).
// Database: `plexus-thumbs`, store: `svg`.
// Keys: `<dataUid>@<editTime>` for graph shapes; `builtin:<libraryId>:<shapeId>:<buildVersion>` for built-ins.
// Falls back silently to memory-only when IndexedDB is missing or fails. Evicts entries older than 60 days on open.
export const THUMB_DB_NAME = "plexus-thumbs";
export const THUMB_STORE_NAME = "svg";
export const THUMB_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;

export const pageThumbKey = (dataUid, editTime = 0) => `${String(dataUid ?? "")}@${Number(editTime) || 0}`;
export const builtinThumbKey = (libraryId, shapeId, buildVersion = "1") => `builtin:${String(libraryId ?? "")}:${String(shapeId ?? "")}:${String(buildVersion || "1")}`;

const reqPromise = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const txPromise = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error || new Error("aborted"));
});

export function createShapeThumbCache({
  idb = globalThis.indexedDB,
  memoryCap = 400,
  maxAgeMs = THUMB_MAX_AGE_MS,
  now = () => Date.now(),
} = {}) {
  const memory = createLru(memoryCap);
  let dbPromise = null;
  let dbFailed = !idb || typeof idb.open !== "function";
  let disposed = false;

  async function evictOld(db) {
    const cutoff = now() - maxAgeMs;
    const tx = db.transaction(THUMB_STORE_NAME, "readwrite");
    const store = tx.objectStore(THUMB_STORE_NAME);
    const source = typeof store.index === "function" ? store.index("ts") : store;
    await new Promise((resolve, reject) => {
      const cursorReq = source.openCursor();
      cursorReq.onerror = () => reject(cursorReq.error);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) { resolve(); return; }
        const ts = Number(cursor.value?.ts);
        if (Number.isFinite(ts) && ts < cutoff) cursor.delete();
        cursor.continue();
      };
    });
    await txPromise(tx);
  }

  function openDb() {
    if (dbFailed || disposed) return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = new Promise((resolve) => {
        try {
          const request = idb.open(THUMB_DB_NAME, 1);
          request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames?.contains?.(THUMB_STORE_NAME)) {
              const store = db.createObjectStore(THUMB_STORE_NAME, { keyPath: "key" });
              store.createIndex("ts", "ts");
            }
          };
          request.onsuccess = () => {
            const db = request.result;
            evictOld(db).catch((error) => console.warn("[plexus] thumb cache evict failed", error));
            resolve(db);
          };
          request.onerror = () => {
            dbFailed = true;
            console.warn("[plexus] thumb cache db unavailable", request.error);
            resolve(null);
          };
        } catch (error) {
          dbFailed = true;
          console.warn("[plexus] thumb cache db unavailable", error);
          resolve(null);
        }
      });
    }
    return dbPromise;
  }

  return {
    peek(key) {
      return memory.get(key);
    },

    async get(key) {
      if (!key) return null;
      const hit = memory.get(key);
      if (hit !== undefined) return hit;
      const db = await openDb();
      if (!db || disposed) return null;
      try {
        const tx = db.transaction(THUMB_STORE_NAME, "readonly");
        const row = await reqPromise(tx.objectStore(THUMB_STORE_NAME).get(key));
        if (disposed || !row || typeof row.svg !== "string") return null;
        if (Number.isFinite(row.ts) && row.ts < now() - maxAgeMs) return null;
        memory.set(key, row.svg);
        return row.svg;
      } catch (error) {
        dbFailed = true;
        console.warn("[plexus] thumb cache read failed", error);
        return null;
      }
    },

    async set(key, svg) {
      if (!key || typeof svg !== "string" || disposed) return;
      memory.set(key, svg);
      const db = await openDb();
      if (!db || disposed) return;
      try {
        const tx = db.transaction(THUMB_STORE_NAME, "readwrite");
        tx.objectStore(THUMB_STORE_NAME).put({ key, svg, ts: now() });
        await txPromise(tx);
      } catch (error) {
        dbFailed = true;
        console.warn("[plexus] thumb cache write failed", error);
      }
    },

    clear() {
      memory.clear();
    },

    get memorySize() {
      return memory.size;
    },

    dispose() {
      disposed = true;
      memory.clear();
      const p = dbPromise;
      dbPromise = null;
      p?.then((db) => { try { db?.close?.(); } catch { /* ignore */ } });
    },
  };
}
