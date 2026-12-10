import assert from "node:assert/strict";
import test from "node:test";

import { asOwn, watchNativeAdds } from "../src/host/library-watch.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

function fakeApp() {
  const store = { items: [{ id: "a" }] };
  const inner = { getLatestLibrary: async () => store.items.map((i) => ({ ...i })) };
  const app = {
    library: inner,
    updateLibrary: async ({ libraryItems, merge }) => {
      store.items = merge ? [...store.items, ...libraryItems] : libraryItems;
    },
  };
  inner.updateLibrary = (arg) => app.updateLibrary(arg);
  return { app, store };
}

test("a native add is reported with the new ids", async () => {
  const { app } = fakeApp();
  const seen = [];
  const stop = watchNativeAdds(app, (ids) => seen.push(ids));
  await app.updateLibrary({ libraryItems: [{ id: "b" }, { id: "c" }], merge: true });
  await settle();
  assert.deepEqual(seen, [["b", "c"]]);
  stop();
});

test("a call that wraps another is reported once", async () => {
  const { app } = fakeApp();
  const seen = [];
  const stop = watchNativeAdds(app, (ids) => seen.push(ids));
  await app.library.updateLibrary({ libraryItems: [{ id: "b" }], merge: true });
  await settle();
  assert.deepEqual(seen, [["b"]]);
  stop();
});

test("Plexus's own writes are never reported", async () => {
  const { app } = fakeApp();
  const seen = [];
  const stop = watchNativeAdds(app, (ids) => seen.push(ids));
  await asOwn(() => app.updateLibrary({ libraryItems: [{ id: "x" }], merge: true }));
  await settle();
  assert.deepEqual(seen, []);
  await app.updateLibrary({ libraryItems: [{ id: "y" }], merge: true });
  await settle();
  assert.deepEqual(seen, [["y"]]);
  stop();
});

test("a replace that adds nothing, and a failing call, report nothing", async () => {
  const { app, store } = fakeApp();
  const seen = [];
  const stop = watchNativeAdds(app, (ids) => seen.push(ids));
  await app.updateLibrary({ libraryItems: [], merge: false });
  assert.deepEqual(store.items, []);
  const failing = { library: { getLatestLibrary: async () => [{ id: "a" }] }, updateLibrary: async () => { throw new Error("boom"); } };
  const stopFailing = watchNativeAdds(failing, (ids) => seen.push(ids));
  await assert.rejects(failing.updateLibrary({ libraryItems: [{ id: "z" }], merge: true }));
  stopFailing();
  await settle();
  assert.deepEqual(seen, []);
  stop();
});

test("stop puts the editor's own methods back and silences the watch", async () => {
  const { app } = fakeApp();
  const original = app.updateLibrary;
  const originalInner = app.library.updateLibrary;
  const seen = [];
  const stop = watchNativeAdds(app, (ids) => seen.push(ids));
  assert.notEqual(app.updateLibrary, original);
  stop();
  assert.equal(app.updateLibrary, original);
  assert.equal(app.library.updateLibrary, originalInner);
  await app.updateLibrary({ libraryItems: [{ id: "q" }], merge: true });
  await settle();
  assert.deepEqual(seen, []);
  stop();
});

test("an editor without a library, or a missing callback, is left alone", () => {
  const app = { updateLibrary: async () => {} };
  const original = app.updateLibrary;
  watchNativeAdds(app, () => {})();
  watchNativeAdds({ library: { getLatestLibrary: async () => [] }, updateLibrary: original }, null)();
  assert.equal(app.updateLibrary, original);
  watchNativeAdds(null, () => {})();
});

test("a frozen editor keeps its own method", () => {
  const app = Object.freeze({ library: Object.freeze({ getLatestLibrary: async () => [] }), updateLibrary: async () => {} });
  assert.doesNotThrow(() => watchNativeAdds(app, () => {})());
});
