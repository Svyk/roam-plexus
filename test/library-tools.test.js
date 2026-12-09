import assert from "node:assert/strict";
import test from "node:test";

import { newElement } from "../src/model/elements.js";
import {
  fileName, instantiateItem, itemLabel, libraryFile, libraryItems, parseLibraryFile,
} from "../src/model/library-tools.js";

let k = 0;
const newId = () => `n${++k}`;
const rect = (id, x, y, extra = {}) => ({ ...newElement("rectangle", { x, y, width: 100, height: 50 }, { newId: () => id }), ...extra });
const text = (id, t, extra = {}) => ({ ...newElement("text", { x: 5, y: 5, width: 40, height: 25, text: t }, { newId: () => id }), ...extra });

const sample = () => {
  const box = rect("box", 0, 0, { boundElements: [{ id: "lbl", type: "text" }, { id: "outside", type: "arrow" }], groupIds: [] });
  const lbl = text("lbl", "  Hello   world  ", { containerId: "box" });
  const arrow = {
    ...newElement("arrow", { x: 100, y: 25, points: [[0, 0], [60, 0]] }, { newId: () => "arr" }),
    startBinding: { elementId: "box", focus: 0, gap: 2 }, endBinding: { elementId: "far", focus: 0, gap: 2 },
  };
  const other = rect("other", 300, 0, { groupIds: ["g1"], frameId: "frame1", locked: false });
  const other2 = rect("other2", 400, 0, { groupIds: ["g1"] });
  return [box, lbl, arrow, other, other2];
};

test("one item per selection unit; container and bound text share a unit, a group is one unit", () => {
  const els = sample();
  const { items, images } = libraryItems(els, ["box", "arr", "other"], { newId, now: 1000 });
  assert.equal(images, 0);
  assert.equal(items.length, 3);
  assert.equal(items[0].elements.length, 2);
  assert.equal(items[2].elements.length, 2);
  assert.equal(items[0].status, "published");
  assert.equal(items[0].created, 1000);
});

test("ids are fresh and references inside the item are remapped, outside ones dropped", () => {
  const els = sample();
  const before = JSON.stringify(els);
  const { items } = libraryItems(els, ["box", "arr"], { newId, now: 1 });
  assert.equal(JSON.stringify(els), before);
  const [boxItem, arrowItem] = items;
  const [box, lbl] = boxItem.elements;
  assert.notEqual(box.id, "box");
  assert.equal(lbl.containerId, box.id);
  assert.deepEqual(box.boundElements, [{ id: lbl.id, type: "text" }]);
  const arr = arrowItem.elements[0];
  assert.equal(arr.startBinding, null);
  assert.equal(arr.endBinding, null);
  for (const el of [box, lbl, arr]) {
    assert.equal(el.version, 1);
    assert.equal(el.isDeleted, false);
    assert.equal(el.locked, false);
    assert.equal(el.frameId, null);
  }
});

test("arrow bindings between members of one item are kept and remapped", () => {
  const a = rect("a", 0, 0, { groupIds: ["g"], boundElements: [{ id: "ar", type: "arrow" }] });
  const b = rect("b", 200, 0, { groupIds: ["g"] });
  const ar = { ...newElement("arrow", { x: 100, y: 25, points: [[0, 0], [100, 0]] }, { newId: () => "ar" }), groupIds: ["g"], startBinding: { elementId: "a", focus: 0, gap: 1 }, endBinding: { elementId: "b", focus: 0, gap: 1 } };
  const { items } = libraryItems([a, b, ar], ["a"], { newId });
  assert.equal(items.length, 1);
  const [na, nb, nar] = items[0].elements;
  assert.equal(nar.startBinding.elementId, na.id);
  assert.equal(nar.endBinding.elementId, nb.id);
  assert.deepEqual(na.boundElements, [{ id: nar.id, type: "arrow" }]);
  assert.notEqual(na.groupIds[0], "g");
  assert.deepEqual(na.groupIds, nar.groupIds);
});

test("name is the first text, trimmed, whitespace collapsed, 40 characters", () => {
  const { items } = libraryItems(sample(), ["box"], { newId });
  assert.equal(items[0].name, "Hello world");
  const long = [text("t", "x".repeat(90))];
  assert.equal(libraryItems(long, ["t"], { newId }).items[0].name.length, 40);
  assert.equal(libraryItems([rect("r", 0, 0)], ["r"], { newId }).items[0].name, "");
});

test("images are left out and counted; locked and deleted elements are skipped", () => {
  const img = { ...rect("img", 0, 0), type: "image", fileId: "f" };
  const locked = rect("lk", 0, 0, { locked: true });
  const gone = rect("gone", 0, 0, { isDeleted: true });
  const r = rect("r", 50, 0);
  const res = libraryItems([img, locked, gone, r], ["img", "lk", "gone", "r"], { newId });
  assert.equal(res.images, 1);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].elements.length, 1);
  assert.deepEqual(libraryItems([img], ["img"], { newId }), { items: [], images: 1 });
});

test("empty input and empty selection give no items", () => {
  assert.deepEqual(libraryItems([], [], { newId }), { items: [], images: 0 });
  assert.deepEqual(libraryItems(null, null, { newId }), { items: [], images: 0 });
  assert.deepEqual(libraryItems(sample(), [], { newId }), { items: [], images: 0 });
});

test("a zero-size element still makes an item with finite numbers", () => {
  const z = rect("z", 5, 5, { width: 0, height: 0 });
  const { items } = libraryItems([z], ["z"], { newId });
  assert.equal(items.length, 1);
  assert.ok(Number.isFinite(items[0].elements[0].x));
});

test("file round trip", () => {
  const { items } = libraryItems(sample(), ["box", "other"], { newId, now: 5 });
  const json = libraryFile(items, { source: "plexus" });
  const data = JSON.parse(json);
  assert.equal(data.type, "excalidrawlib");
  assert.equal(data.version, 2);
  assert.equal(data.source, "plexus");
  const parsed = parseLibraryFile(json, { newId });
  assert.equal(parsed.error, null);
  assert.equal(parsed.items.length, items.length);
  assert.equal(parsed.items[0].id, items[0].id);
  assert.equal(parsed.items[0].name, "Hello world");
});

test("version 1 files import and get ids", () => {
  const v1 = JSON.stringify({ type: "excalidrawlib", version: 1, library: [[{ type: "rectangle", x: 0, y: 0 }], [{ type: "ellipse", x: 1, y: 2 }, { type: "bogus" }]] });
  const res = parseLibraryFile(v1, { newId });
  assert.equal(res.error, null);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[1].elements.length, 1);
  assert.ok(res.items[0].id);
  assert.notEqual(res.items[0].id, res.items[1].id);
});

test("bad files give an error and no items", () => {
  for (const text of ["", "   ", "not json", "[]", "null", JSON.stringify({ type: "excalidraw" }), JSON.stringify({ type: "excalidrawlib", libraryItems: [] }), JSON.stringify({ type: "excalidrawlib", libraryItems: [{ id: "a", elements: [{ type: "rectangle" }] }] })]) {
    const res = parseLibraryFile(text, { newId });
    assert.deepEqual(res.items, []);
    assert.ok(typeof res.error === "string" && res.error);
  }
  const many = JSON.stringify({ type: "excalidrawlib", libraryItems: Array.from({ length: 2001 }, () => ({ id: "x", elements: [{ type: "rectangle", x: 0, y: 0 }] })) });
  assert.match(parseLibraryFile(many).error, /2000/);
  assert.match(parseLibraryFile("x".repeat(5 * 1024 * 1024 + 1)).error, /too large/);
});

test("duplicate item ids get a fresh id; elements without finite x or y are dropped", () => {
  const file = JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: [
    { id: "d", elements: [{ type: "rectangle", x: 0, y: 0 }] },
    { id: "d", elements: [{ type: "rectangle", x: 0, y: 0 }, { type: "rectangle", x: "1", y: 0 }, { x: 1, y: 1 }] },
  ] });
  const res = parseLibraryFile(file, { newId });
  assert.equal(res.items.length, 2);
  assert.notEqual(res.items[0].id, res.items[1].id);
  assert.equal(res.items[1].elements.length, 1);
});

test("instantiateItem centres a fresh copy and does not touch the item", () => {
  const { items } = libraryItems(sample(), ["box"], { newId });
  const item = items[0];
  const before = JSON.stringify(item);
  const out = instantiateItem(item, { x: 1000, y: 500 }, { newId });
  assert.equal(JSON.stringify(item), before);
  assert.equal(out.length, 2);
  assert.notEqual(out[0].id, item.elements[0].id);
  assert.equal(out[1].containerId, out[0].id);
  assert.equal(out[0].x + out[0].width / 2, 1000);
  assert.equal(out[0].y + out[0].height / 2, 500);
  for (const el of out) assert.ok(Number.isFinite(el.x) && Number.isFinite(el.y));
});

test("instantiateItem with a bad centre or empty item stays finite", () => {
  const { items } = libraryItems(sample(), ["box"], { newId });
  const out = instantiateItem(items[0], { x: NaN, y: 0 }, { newId });
  assert.equal(out.length, 2);
  assert.ok(out.every((el) => Number.isFinite(el.x)));
  assert.deepEqual(instantiateItem({ elements: [] }, { x: 0, y: 0 }), []);
  assert.deepEqual(instantiateItem(null, { x: 0, y: 0 }), []);
});

test("itemLabel and fileName", () => {
  assert.equal(itemLabel({ name: "Box", elements: [1, 2, 3, 4, 5] }, 0), "Box (5 elements)");
  assert.equal(itemLabel({ name: "", elements: [1, 2, 3, 4, 5] }, 2), "Shape 3 (5 elements)");
  assert.equal(itemLabel({ name: "", elements: [1] }, 0), "Shape 1 (1 element)");
  assert.equal(fileName(""), "plexus-library");
  assert.equal(fileName(undefined), "plexus-library");
  assert.equal(fileName("  my/lib:1.excalidrawlib "), "mylib1");
  assert.equal(fileName("a".repeat(200)).length, 80);
});
