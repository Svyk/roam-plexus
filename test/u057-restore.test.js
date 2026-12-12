import assert from "node:assert/strict";
import test from "node:test";

import { updateShapeUses } from "../src/host/shape-update.js";
import { createSnapshotStore, planRestore } from "../src/host/snapshots.js";
import { baseElement } from "../src/model/embeds.js";
import { stampShapeElements } from "../src/model/library-usage.js";
import { createPackEnv } from "../src/packs/env.js";
import { FakeDoc } from "./helpers-fake-dom.js";
import { openRestoreDialog } from "../src/view/restore-dialog.js";

// IndexedDB key order: numbers < strings < arrays; arrays compare element by element.
const rank = (v) => (Array.isArray(v) ? 2 : typeof v === "string" ? 1 : 0);
function cmp(a, b) {
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (Array.isArray(a)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) { const c = cmp(a[i], b[i]); if (c) return c; }
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
const fakeRange = { bound: (lower, upper) => ({ lower, upper }) };
const inRange = (k, r) => !r || (cmp(k, r.lower) >= 0 && cmp(k, r.upper) <= 0);

// Fake IndexedDB with named stores keyed on "key", versions, upgrade and block behaviour.
function fakeIdb({ dbs = new Map(), block = false, hang = false, failWrites = 0 } = {}) {
  const state = { opens: [], closed: 0, dbs, failWrites, txs: 0 };
  const later = (fn) => queueMicrotask(fn);
  const req = (produce) => {
    const r = { result: undefined, error: null };
    let out;
    try { out = { value: produce() }; } catch (error) { out = { error }; }
    later(() => {
      if (out.error) { r.error = out.error; r.onerror?.(); } else { r.result = out.value; r.onsuccess?.(); }
    });
    return r;
  };
  function makeDb(rec) {
    const db = {
      get version() { return rec.version; },
      objectStoreNames: { contains: (n) => rec.stores.has(n) },
      createObjectStore: (n) => { rec.stores.set(n, new Map()); },
      transaction(names, mode) {
        state.txs += 1;
        const tx = {};
        const writing = mode === "readwrite";
        let failed = false;
        let failError = null;
        tx.objectStore = (n) => {
          const rows = rec.stores.get(n);
          const sorted = (range) => [...rows.values()].filter((v) => inRange(v.key, range)).sort((a, b) => cmp(a.key, b.key));
          return {
            put: (v) => req(() => {
              if (writing && state.failWrites > 0) {
                state.failWrites -= 1;
                failed = true;
                const e = new Error("quota"); e.name = "QuotaExceededError"; failError = e; throw e;
              }
              rows.set(JSON.stringify(v.key), v);
            }),
            get: (k) => req(() => rows.get(JSON.stringify(k))),
            delete: (k) => req(() => { rows.delete(JSON.stringify(k)); }),
            getAll: (range) => req(() => sorted(range)),
          };
        };
        tx.abort = () => { failed = true; };
        setTimeout(() => { if (failed) { tx.error = failError ?? new Error("aborted"); tx.onabort?.(); } else tx.oncomplete?.(); }, 3);
        return tx;
      },
      close() { state.closed += 1; db.isClosed = true; },
    };
    return db;
  }
  return {
    state,
    open(name, version) {
      state.opens.push({ name, version });
      const r = { result: null };
      later(() => {
        if (hang) return;
        if (block) { r.onblocked?.(); return; }
        let rec = state.dbs.get(name);
        const wanted = version ?? (rec ? rec.version : 1);
        const fresh = !rec;
        if (fresh) { rec = { version: 0, stores: new Map() }; state.dbs.set(name, rec); }
        const db = makeDb(rec);
        r.result = db;
        if (fresh || wanted > rec.version) {
          rec.version = wanted;
          r.onupgradeneeded?.();
        }
        state.last = db;
        r.onsuccess?.();
      });
      return r;
    },
  };
}

const el = (id, extra = {}) => ({ id, type: "rectangle", version: 1, versionNonce: 1, isDeleted: false, x: 0, y: 0, ...extra });
const scene = (n) => Array.from({ length: n }, (_, i) => el(`e${i}`));
const mk = (idb, over = {}) => {
  let t = 1000;
  return createSnapshotStore({ idb, keyRange: fakeRange, graphName: "g", now: () => (t += 10), openTimeoutMs: 40, disposeWaitMs: 40, ...over });
};

test("a labelled put is listed with its label and reads back through planRestore", async () => {
  const store = mk(fakeIdb());
  assert.equal(await store.put("d1", scene(3), "Before updating shape Pump"), true);
  assert.equal(await store.put("d1", scene(3)), false);
  const rows = await store.list("d1");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, "Before updating shape Pump");
  const snapshot = await store.get(rows[0].key);
  const plan = planRestore({ current: scene(1), snapshot, files: {} });
  assert.deepEqual(plan.next.filter((e) => !e.isDeleted).map((e) => e.id).sort(), ["e0", "e1", "e2"]);
  await store.dispose();
});

test("a labelled put is kept even when the scene matches the newest saved version", async () => {
  const store = mk(fakeIdb());
  await store.put("d1", scene(2));
  assert.equal(await store.put("d1", scene(2), "Before updating shape Pump"), true);
  const rows = await store.list("d1");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].label, "Before updating shape Pump");
  await store.dispose();
});

test("the restore dialog shows the label of a saved version", async () => {
  const doc = { body: null };
  const mkNode = (tag) => {
    const n = { tag, children: [], listeners: {}, attrs: {}, className: "", style: {}, text: "", parent: null,
      set textContent(v) { this.text = String(v); }, get textContent() { return this.text; },
      append(...c) { for (const x of c) { if (typeof x === "object") x.parent = this; this.children.push(x); } },
      replaceChildren(...c) { this.children = []; this.append(...c); },
      addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
      setAttribute(k, v) { this.attrs[k] = v; }, remove() {}, focus() {} };
    return n;
  };
  doc.body = mkNode("body");
  const d = { body: doc.body, activeElement: mkNode("canvas"), createElement: mkNode };
  openRestoreDialog({ doc: d, loadSaved: async () => [{ key: ["g", "d1", 5], t: 5, count: 3, label: "Before updating shape Pump" }] });
  await new Promise((r) => setTimeout(r, 0));
  const texts = [];
  const walk = (n) => { texts.push(n.text); n.children.forEach(walk); };
  walk(d.body);
  assert.ok(texts.includes("Before updating shape Pump"));
});

const UID = "shape0001";
const sel = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const libShape = () => [sel("L1", "rectangle", 0, 0, 100, 50, { groupIds: ["LG"] }), sel("L2", "ellipse", 10, 10, 30, 30, { groupIds: ["LG"] })];
const drawingScene = (prefix, x) => stampShapeElements([
  sel(`${prefix}1`, "rectangle", x, 0, 100, 50, { groupIds: [`${prefix}g`] }),
  sel(`${prefix}2`, "ellipse", x + 10, 10, 30, 30, { groupIds: [`${prefix}g`] }),
], UID);
const counter = () => { let k = 0; return () => `n${++k}`; };

function flow({ saveVersion, activeUid = null, activeScene = [], closed = {} }) {
  const log = { order: [], saves: [], remembers: [] };
  const env = {
    editor: () => (activeUid ? { drawingUid: activeUid, app: {} } : null),
    all: () => activeScene,
    host: { drawing: (uid) => (closed[uid] ? { elements: closed[uid] } : null) },
    api: {}, newId: counter(),
    toast: () => {}, form: async () => ({}),
    apply: (ed, label, next) => { log.order.push(`apply:${ed.drawingUid}`); next(activeScene); return true; },
    remember: (uid, spec) => { log.order.push(`remember:${uid}`); log.remembers.push(spec); return true; },
    ...(saveVersion ? { saveVersion: async (uid, els, label) => { log.order.push(`save:${uid}`); log.saves.push({ uid, label, n: els.length }); return saveVersion(); } } : {}),
  };
  const writer = { write: async (uid) => { log.order.push(`write:${uid}`); return true; } };
  return { env, log, seams: { writer, limiter: { run: (fn) => fn() } } };
}
const shape = (drawings) => ({ uid: UID, name: "Pump", elements: libShape(), drawings: drawings.map((drawingUid) => ({ drawingUid })) });

test("a closed drawing gets a labelled saved version before its write, and no session fallback", async () => {
  const f = flow({ saveVersion: () => true, closed: { clos00001: drawingScene("b", 0) } });
  const res = await updateShapeUses(f.env, shape(["clos00001"]), f.seams);
  assert.deepEqual(res, { updated: 1, drawings: 1, skipped: 0 });
  assert.deepEqual(f.log.order, ["save:clos00001", "write:clos00001"]);
  assert.deepEqual(f.log.saves, [{ uid: "clos00001", label: "Before updating shape Pump", n: 2 }]);
  assert.equal(f.log.remembers.length, 0);
});

test("the open drawing gets a labelled saved version before the guarded apply", async () => {
  const f = flow({ saveVersion: () => true, activeUid: "open00001", activeScene: drawingScene("a", 0) });
  await updateShapeUses(f.env, shape([]), f.seams);
  assert.deepEqual(f.log.order, ["save:open00001", "apply:open00001"]);
  assert.equal(f.log.saves[0].label, "Before updating shape Pump");
});

test("when the store says no, or throws, the session restore point is used and the write still happens", async () => {
  const no = flow({ saveVersion: () => false, closed: { clos00001: drawingScene("b", 0) } });
  await updateShapeUses(no.env, shape(["clos00001"]), no.seams);
  assert.deepEqual(no.log.order, ["save:clos00001", "write:clos00001", "remember:clos00001"]);
  assert.equal(no.log.remembers[0].label, "Before updating shape Pump");

  const boom = flow({ saveVersion: () => { throw new Error("idb"); }, closed: { clos00001: drawingScene("b", 0) } });
  await updateShapeUses(boom.env, shape(["clos00001"]), boom.seams);
  assert.deepEqual(boom.log.order, ["save:clos00001", "write:clos00001", "remember:clos00001"]);
});

test("a pack env without a saved-version door falls back to the session restore point", async () => {
  const f = flow({ closed: { clos00001: drawingScene("b", 0) } });
  await updateShapeUses(f.env, shape(["clos00001"]), f.seams);
  assert.deepEqual(f.log.order, ["write:clos00001", "remember:clos00001"]);
});

test("the pack env exposes saveVersion: true when stored, false when the store is missing, refuses or throws", async () => {
  const calls = [];
  const env = createPackEnv({ doc: new FakeDoc(), saveVersion: async (uid, els, label) => { calls.push([uid, els.length, label]); return true; } });
  assert.equal(await env.saveVersion("d1", [1, 2], "x"), true);
  assert.deepEqual(calls, [["d1", 2, "x"]]);
  assert.equal(await createPackEnv({ doc: new FakeDoc() }).saveVersion("d1", [1], "x"), false);
  assert.equal(await createPackEnv({ doc: new FakeDoc(), saveVersion: async () => false }).saveVersion("d1", [1], "x"), false);
  assert.equal(await createPackEnv({ doc: new FakeDoc(), saveVersion: async () => { throw new Error("x"); } }).saveVersion("d1", [1], "x"), false);
});

test("an encrypted graph store refuses a labelled put", async () => {
  const store = mk(fakeIdb(), { isEncrypted: true });
  assert.equal(await store.put("d1", scene(2), "Before updating shape Pump"), false);
  assert.deepEqual(await store.list("d1"), []);
});
