import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { FRAMEWORKS } from "../src/model/framework-catalog.js";
import {
  LIST_CAP, STORE_KEY, addCollection, addToCollection, cleanName, collectionKeys, createLoadQueue, createLru, createStoreBinding,
  deleteCollection, discoveryQuery, drawingItems, emptyStore, filterItems, frameItems, frameworkRows, iconItems, imageItems, isFavourite,
  itemKey, libraryRows, mapDrawingRows, miniShapes, normaliseTag, parseStore, placeInRow, removeFromCollection, sanitiseStore,
  searchIconItems, sortItems, toggleFavourite, unionBBox, viewPatch, windowSlice,
} from "../src/model/resource-tools.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const item = (name, extra = {}) => ({ kind: "t", id: name, key: itemKey("t", name), name, meta: "", search: name.toLowerCase(), ...extra });
const finiteDeep = (v) => {
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(finiteDeep);
  if (v && typeof v === "object") return Object.values(v).every(finiteDeep);
  return true;
};
const best = (fn, n = 3) => { let t = Infinity; for (let i = 0; i < n; i++) { const s = performance.now(); fn(); t = Math.min(t, performance.now() - s); } return t; };

test("filterItems matches every word, keeps order and does not mutate", () => {
  const list = [item("Red cat"), item("Blue cat"), item("Red dog")];
  const copy = JSON.stringify(list);
  assert.deepEqual(filterItems(list, { query: "red" }).map((i) => i.name), ["Red cat", "Red dog"]);
  assert.deepEqual(filterItems(list, { query: "cat red" }).map((i) => i.name), ["Red cat"]);
  assert.deepEqual(filterItems(list, { query: "  " }).length, 3);
  assert.deepEqual(filterItems(null, {}), []);
  assert.equal(JSON.stringify(list), copy);
});

test("filterItems applies the favourites chip and a collection together with the search", () => {
  const list = [item("a1"), item("a2"), item("b1")];
  const fav = [list[0].key, list[2].key];
  assert.deepEqual(filterItems(list, { favouritesOnly: true, favourites: fav }).map((i) => i.name), ["a1", "b1"]);
  assert.deepEqual(filterItems(list, { favouritesOnly: true, favourites: new Set(fav), query: "b" }).map((i) => i.name), ["b1"]);
  assert.deepEqual(filterItems(list, { collection: [list[1].key] }).map((i) => i.name), ["a2"]);
  assert.deepEqual(filterItems(list, { collection: [] }), []);
});

test("sortItems: recent puts newest first, name sorts naturally, ties are stable by key", () => {
  const list = [item("Page 10", { editTime: 5 }), item("Page 2", { editTime: 9 }), item("Page 1", { editTime: 9 })];
  assert.deepEqual(sortItems(list, "recent").map((i) => i.name), ["Page 1", "Page 2", "Page 10"]);
  assert.deepEqual(sortItems(list, "name").map((i) => i.name), ["Page 1", "Page 2", "Page 10"]);
  assert.deepEqual(list.map((i) => i.name), ["Page 10", "Page 2", "Page 1"]);
});

test("windowSlice shows the first rows and counts the rest", () => {
  const list = Array.from({ length: 450 }, (_, i) => i);
  assert.deepEqual(windowSlice(list, LIST_CAP).more, 250);
  assert.equal(windowSlice(list, LIST_CAP).rows.length, 200);
  assert.equal(windowSlice(list, 1000).more, 0);
  assert.deepEqual(windowSlice([], 200), { rows: [], more: 0 });
  assert.equal(windowSlice(list, -5).rows.length, 0);
});

test("favourites toggle on and off and never change the old store", () => {
  const s0 = emptyStore();
  const s1 = toggleFavourite(s0, "drawing:abc");
  assert.ok(isFavourite(s1, "drawing:abc"));
  assert.equal(s0.favourites.length, 0);
  assert.equal(toggleFavourite(s1, "drawing:abc").favourites.length, 0);
  assert.equal(toggleFavourite(s1, "").favourites.length, 1);
});

test("collections: new names are cleaned, an existing name in another case is reused, empty names are refused", () => {
  const first = addCollection(emptyStore(), "  Plant   ideas ");
  assert.equal(first.name, "Plant ideas");
  assert.equal(first.error, null);
  const again = addCollection(first.store, "plant IDEAS");
  assert.equal(again.name, "Plant ideas");
  assert.equal(again.store.collections.length, 1);
  assert.match(addCollection(first.store, "   ").error, /name/);
  assert.equal(cleanName("x".repeat(80)).length, 40);
});

test("collections: add dedupes, remove and delete work, unknown names are no-ops", () => {
  let s = addCollection(emptyStore(), "A").store;
  s = addToCollection(s, "A", ["k1", "k2", "k1"]);
  assert.deepEqual(collectionKeys(s, "A"), ["k1", "k2"]);
  s = addToCollection(s, "A", ["k2", "k3"]);
  assert.deepEqual(collectionKeys(s, "A"), ["k1", "k2", "k3"]);
  s = removeFromCollection(s, "A", ["k2"]);
  assert.deepEqual(collectionKeys(s, "A"), ["k1", "k3"]);
  assert.equal(collectionKeys(s, "Z"), null);
  assert.deepEqual(addToCollection(s, "Z", ["x"]), s);
  assert.equal(deleteCollection(s, "A").collections.length, 0);
});

test("sanitiseStore and parseStore turn garbage into a valid store", () => {
  assert.deepEqual(parseStore("not json"), emptyStore());
  assert.deepEqual(parseStore("[]"), emptyStore());
  const dirty = sanitiseStore({ favourites: ["a", "a", 7, "", "b"], collections: [{ name: "X", keys: ["k", "k", null] }, { name: "x", keys: ["z"] }, { name: "", keys: [] }, null] });
  assert.deepEqual(dirty, { v: 1, favourites: ["a", "b"], collections: [{ name: "X", keys: ["k"] }] });
});

test("store binding persists one JSON value, notifies subscribers and survives blocked storage", () => {
  const saved = new Map();
  const storage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  const a = createStoreBinding({ storage });
  const seen = [];
  const off = a.subscribe((s) => seen.push(s.favourites.length));
  a.update((s) => toggleFavourite(s, "k"));
  assert.equal(seen.length, 1);
  assert.deepEqual(JSON.parse(saved.get(STORE_KEY)).favourites, ["k"]);
  off();
  a.update((s) => toggleFavourite(s, "j"));
  assert.equal(seen.length, 1);
  const b = createStoreBinding({ storage });
  assert.deepEqual(b.read().favourites, ["k", "j"]);
  const blocked = createStoreBinding({ storage: { getItem() { throw new Error("no"); }, setItem() { throw new Error("no"); } } });
  blocked.update((s) => toggleFavourite(s, "m"));
  assert.deepEqual(blocked.read().favourites, ["m"]);
  assert.deepEqual(createStoreBinding({ storage: null }).read(), emptyStore());
});

test("normaliseTag accepts #tag, [[tag]], #[[tag]] and plain names", () => {
  for (const raw of ["#Plants", "[[Plants]]", "#[[Plants]]", "  Plants ", "#[[Plants]] "]) assert.equal(normaliseTag(raw), "Plants");
  assert.equal(normaliseTag("#[[Two words]]"), "Two words");
  assert.equal(normaliseTag(null), "");
});

test("discoveryQuery: graph, page, linked and tag rules; arguments never enter the query text", () => {
  const graph = discoveryQuery({ rule: "graph" });
  assert.deepEqual(graph.args, []);
  assert.match(graph.query, /:find \?uid \?t \?page/);
  const page = discoveryQuery({ rule: "page", pageUid: "pageUid01" });
  assert.deepEqual(page.args, ["pageUid01"]);
  assert.match(page.query, /:in \$ \?pg/);
  assert.ok(!page.query.includes("pageUid01"));
  const linked = discoveryQuery({ rule: "linked", pageUid: "pageUid01" });
  assert.match(linked.query, /:block\/refs \?tg/);
  const tag = discoveryQuery({ rule: "tag", tag: '#[[Plants "x"]]' });
  assert.deepEqual(tag.args, ['Plants "x"']);
  assert.ok(!tag.query.includes("Plants"));
  assert.match(tag.query, /or-join/);
  assert.match(discoveryQuery({ rule: "page" }).error, /Open a drawing/);
  assert.match(discoveryQuery({ rule: "linked", pageUid: "" }).error, /Open a drawing/);
  assert.match(discoveryQuery({ rule: "tag", tag: "  " }).error, /page name/);
  assert.ok(discoveryQuery({ rule: "nope" }).error);
});

test("mapDrawingRows drops duplicates and bad rows; drawingItems names repeated pages", () => {
  const rows = mapDrawingRows([["u1", 5, "Garden"], ["u1", 6, "Garden"], ["u2", 9, "Garden"], [null, 1, "x"], ["u3", "bad", null]]);
  assert.deepEqual(rows.map((r) => r.uid), ["u1", "u2", "u3"]);
  const items = drawingItems(rows);
  assert.deepEqual(items.map((i) => i.name), ["Garden", "Garden 2", "Drawing"]);
  assert.equal(items[0].kind, "drawing");
  assert.ok(items[0].search.includes("garden"));
  assert.equal(drawingItems(mapDrawingRows(null)).length, 0);
  assert.equal(drawingItems(Array.from({ length: 450 }, (_, i) => ({ uid: `u${i}`, editTime: i, pageTitle: `P${i}` }))).length, 450);
});

test("frameItems: reading order, names, sizes, child counts; deleted frames are skipped", () => {
  const f1 = el("f1", "frame", 0, 0, 800, 600, { name: "Intro", customData: { plexus: { order: 1 } } });
  const f2 = el("f2", "frame", 900, 0, 400, 300, { customData: { plexus: { order: 0 } } });
  const gone = el("f3", "frame", 0, 0, 10, 10, { isDeleted: true });
  const kids = [el("a", "rectangle", 10, 10, 50, 50, { frameId: "f1" }), el("b", "rectangle", 10, 10, 50, 50, { frameId: "f1" }), el("c", "ellipse", 0, 0, 5, 5, { frameId: "f1", isDeleted: true })];
  const items = frameItems([f1, f2, gone, ...kids]);
  assert.deepEqual(items.map((i) => i.name), ["Frame 1", "Intro"]);
  assert.equal(items[1].meta, "800 × 600");
  assert.equal(items[1].children.length, 2);
  assert.deepEqual(items[1].bbox, [0, 0, 800, 600]);
  assert.ok(finiteDeep(items.map((i) => i.bbox)));
  assert.deepEqual(frameItems([]), []);
  assert.deepEqual(frameItems(null), []);
});

test("frameItems rev changes when a child changes", () => {
  const f = el("f1", "frame", 0, 0, 100, 100);
  const k1 = el("a", "rectangle", 0, 0, 5, 5, { frameId: "f1", version: 1 });
  const k2 = { ...k1, version: 2 };
  assert.notEqual(frameItems([f, k1])[0].rev, frameItems([f, k2])[0].rev);
});

test("imageItems: live images with sizes and the file data when the file is known", () => {
  const files = { f1: { dataURL: "data:image/png;base64,AA" } };
  const items = imageItems([
    el("i1", "image", 0, 0, 200.4, 100, { fileId: "f1" }), el("i2", "image", 300, 0, 50, 50, { fileId: "missing" }),
    el("i3", "image", 0, 0, 5, 5, { fileId: "f1", isDeleted: true }), el("r", "rectangle", 0, 0, 5, 5),
  ], files);
  assert.equal(items.length, 2);
  assert.equal(items[0].meta, "200 × 100");
  assert.equal(items[0].dataURL, "data:image/png;base64,AA");
  assert.equal(items[1].dataURL, null);
  assert.deepEqual(imageItems(null, null), []);
});

test("icon items: the whole bundled set, searched by relevance", () => {
  const all = iconItems();
  assert.ok(all.length > 300);
  assert.equal(iconItems(), all);
  assert.deepEqual(searchIconItems(all, "").length, all.length);
  const hits = searchIconItems(all, "arrow right");
  assert.ok(hits.length > 0);
  assert.equal(hits[0].id, "arrow-right");
  assert.deepEqual(searchIconItems(all, "zzzzqqq"), []);
});

test("libraryRows and frameworkRows map names, counts and search text", () => {
  const rows = libraryRows([{ id: "x1", name: "Pump", elements: [el("a", "rectangle", 0, 0, 5, 5)] }, { id: "x2", elements: [] }, { id: "x3", elements: [el("b", "ellipse", 0, 0, 5, 5), el("c", "ellipse", 0, 0, 5, 5)] }]);
  assert.deepEqual(rows.map((r) => [r.name, r.meta]), [["Pump", "1 element"], ["Shape 2", "2 elements"]]);
  const fw = frameworkRows(FRAMEWORKS.slice(0, 3), () => "Group");
  assert.equal(fw.length, 3);
  assert.equal(fw[0].meta, "Framework");
  assert.ok(fw[0].search.includes("group"));
  assert.deepEqual(libraryRows(null), []);
});

test("miniShapes: every number is finite, text becomes a bar, bound text is skipped, nothing is mutated", () => {
  const els = [
    el("r", "rectangle", 0, 0, 100, 50, { backgroundColor: "#ffc9c9", angle: 0.5 }), el("e", "ellipse", 120, 0, 40, 40), el("d", "diamond", 0, 80, 40, 40),
    el("l", "line", 200, 0, 50, 20, { points: [[0, 0], [50, 20]] }), el("t", "text", 0, 150, 60, 20), el("bt", "text", 5, 5, 20, 10, { containerId: "r" }),
    el("x", "rectangle", 0, 0, 10, 10, { isDeleted: true }), el("im", "image", 300, 0, 30, 30),
  ];
  const copy = JSON.stringify(els);
  const out = miniShapes(els);
  assert.equal(out.shapes.length, 6);
  assert.ok(finiteDeep(out.shapes.map((s) => Object.values(s.attrs).filter((v) => /^-?[\d.]+$/.test(v)).map(Number))));
  assert.deepEqual(out.shapes.map((s) => s.tag), ["rect", "ellipse", "polygon", "path", "line", "rect"]);
  assert.equal(JSON.stringify(els), copy);
  assert.equal(miniShapes([]).empty, true);
  assert.equal(miniShapes(null).empty, true);
  const zero = miniShapes([el("z", "rectangle", 5, 5, 0, 0)]);
  assert.ok(finiteDeep(zero.shapes.map((s) => s.attrs.width)));
});

test("miniShapes fits inside its box and caps big scenes", () => {
  const out = miniShapes([el("a", "rectangle", 0, 0, 1000, 500)], { width: 96, height: 64, pad: 4 });
  const r = out.shapes[0].attrs;
  assert.ok(Number(r.x) >= 4 - 0.1 && Number(r.x) + Number(r.width) <= 92 + 0.1);
  assert.ok(Number(r.y) >= 0 && Number(r.y) + Number(r.height) <= 64);
  const many = Array.from({ length: 5000 }, (_, i) => el(`e${i}`, "rectangle", i, i, 10, 10));
  const big = miniShapes(many);
  assert.equal(big.shapes.length, 300);
  assert.equal(big.truncated, true);
});

test("a 5,000 element scene maps to frames, images and previews well under 50 ms", () => {
  const els = [];
  for (let i = 0; i < 5000; i++) els.push(i % 100 === 0 ? el(`f${i}`, "frame", i, 0, 100, 100) : el(`e${i}`, i % 7 === 0 ? "image" : "rectangle", i, i, 10, 10, { frameId: i % 3 ? "f0" : null, fileId: "x" }));
  assert.ok(best(() => frameItems(els)) < budget(50));
  assert.ok(best(() => imageItems(els, {})) < budget(50));
  assert.ok(best(() => miniShapes(els)) < budget(50));
});

test("placeInRow puts groups side by side, centred, without touching the input", () => {
  const g1 = [el("a", "rectangle", 500, 500, 100, 50)];
  const g2 = [el("b", "rectangle", -300, 10, 40, 40), el("c", "ellipse", -300, 10, 40, 40)];
  const copy = JSON.stringify([g1, g2]);
  const out = placeInRow([g1, g2], { x: 0, y: 0 }, 20);
  assert.equal(out.length, 3);
  assert.equal(out[0].x, -80);
  assert.equal(out[1].x, 40);
  assert.equal(out[0].y, -25);
  assert.equal(out[1].y, -20);
  assert.equal(JSON.stringify([g1, g2]), copy);
  assert.deepEqual(placeInRow([], { x: 0, y: 0 }), []);
  assert.deepEqual(placeInRow([g1], { x: NaN, y: 0 }), []);
  assert.deepEqual(placeInRow([[]], { x: 0, y: 0 }), []);
});

test("unionBBox and viewPatch give finite values and centre the box", () => {
  assert.deepEqual(unionBBox([[0, 0, 10, 10], [5, -5, 20, 8]]), [0, -5, 20, 10]);
  assert.equal(unionBBox([]), null);
  assert.equal(unionBBox([[NaN, 0, 1, 1]]), null);
  const state = { width: 1000, height: 600, zoom: { value: 2 }, scrollX: 0, scrollY: 0 };
  const keep = viewPatch(state, [100, 100, 200, 200], { mode: "keep" });
  assert.equal(keep.scrollX, 1000 / 4 - 150);
  assert.equal(keep.zoom, undefined);
  const fit = viewPatch(state, [0, 0, 400, 300]);
  assert.ok(finiteDeep(fit));
  assert.ok(fit.zoom.value > 0.05 && fit.zoom.value <= 2);
  assert.equal(viewPatch({ width: 0, height: 0 }, [0, 0, 1, 1]), null);
  assert.equal(viewPatch(state, null), null);
});

test("the load queue never runs more than six jobs at once and clear() answers waiting jobs with null", async () => {
  const q = createLoadQueue({ limit: 6 });
  let running = 0;
  let max = 0;
  const jobs = Array.from({ length: 30 }, (_, i) => q.add(async () => {
    running += 1;
    max = Math.max(max, running);
    await new Promise((r) => setTimeout(r, 2));
    running -= 1;
    return i;
  }));
  const out = await Promise.all(jobs);
  assert.equal(max, 6);
  assert.equal(q.peak, 6);
  assert.deepEqual(out, Array.from({ length: 30 }, (_, i) => i));
  const slow = createLoadQueue({ limit: 1 });
  const a = slow.add(() => new Promise((r) => setTimeout(() => r("a"), 5)));
  const b = slow.add(() => "b");
  slow.clear();
  assert.equal(await a, "a");
  assert.equal(await b, null);
  slow.stop();
  assert.equal(await slow.add(() => "late"), null);
});

test("a failing load job resolves null instead of rejecting", async () => {
  const q = createLoadQueue();
  assert.equal(await q.add(() => { throw new Error("x"); }), null);
});

test("the lru keeps the newest entries", () => {
  const c = createLru(2);
  c.set("a", 1); c.set("b", 2); c.get("a"); c.set("c", 3);
  assert.equal(c.get("b"), undefined);
  assert.equal(c.get("a"), 1);
  assert.equal(c.size, 2);
});
