import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  firstPageBox, isEmptyPage, isPageFrame, makePage, nextSlot, orderPages, pageContents, pageCountText, pageData, pageFrames, readingPages,
  rotatePage, summarize,
} from "../src/model/print-pages.js";
import { budget } from "./helpers-bench.js";

const page = (id, x, y, w = 100, h = 140, name = id) => ({ ...baseElement(id, "frame", x, y, w, h), name, customData: pageData(undefined) });
const rect = (id, x, y, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 20, 20), ...extra });

test("only frames carrying the page mark are pages", () => {
  assert.equal(isPageFrame(page("a", 0, 0)), true);
  assert.equal(isPageFrame({ ...baseElement("f", "frame", 0, 0, 10, 10) }), false);
  assert.equal(isPageFrame({ ...page("d", 0, 0), isDeleted: true }), false);
  assert.equal(isPageFrame(null), false);
});

test("pages read in rows from the top, left to right", () => {
  const list = [page("d", 0, 200), page("b", 120, 0), page("a", 0, 0), page("c", 240, 5), page("e", 120, 200)];
  assert.deepEqual(readingPages(list).map((p) => p.id), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(pageFrames([...list, rect("r", 0, 0)]).map((p) => p.id), ["a", "b", "c", "d", "e"]);
});

test("next slot: right or below, same size, skipping taken spots", () => {
  const a = page("a", 0, 0, 100, 140);
  assert.deepEqual(nextSlot(a, "right", [a]), { x: 100, y: 0, width: 100, height: 140 });
  assert.deepEqual(nextSlot(a, "below", [a]), { x: 0, y: 140, width: 100, height: 140 });
  const b = page("b", 100, 0, 100, 140);
  assert.equal(nextSlot(a, "right", [a, b]).x, 200);
  assert.equal(nextSlot({ ...a, width: 0 }, "right", [a]), null);
});

test("first page box: paper in pixels at the top left of the drawing", () => {
  const box = firstPageBox([rect("r", 50, 80)], { paper: "a4", orientation: "portrait" });
  assert.equal(box.x, 50);
  assert.equal(box.y, 80);
  assert.ok(box.height > box.width);
  const land = firstPageBox([], { paper: "a4", orientation: "landscape" });
  assert.deepEqual([land.x, land.y], [0, 0]);
  assert.ok(land.width > land.height);
  const ignoresPages = firstPageBox([page("p", -500, -500), rect("r", 10, 10)], { paper: "a4" });
  assert.equal(ignoresPages.x, 10);
});

test("make page numbers on from the highest Page name", () => {
  const els = [page("a", 0, 0, 10, 10, "Page 3"), page("b", 0, 0, 10, 10, "Page 1")];
  const made = makePage(els, { x: 0, y: 0, width: 50, height: 70 }, () => "n1");
  assert.equal(made.name, "Page 4");
  assert.equal(made.type, "frame");
  assert.equal(isPageFrame(made), true);
});

test("rotating swaps width and height, keeps the corner, never mutates", () => {
  const p = page("a", 5, 6, 100, 140);
  const r = rotatePage(p);
  assert.deepEqual([r.x, r.y, r.width, r.height], [5, 6, 140, 100]);
  assert.equal(p.width, 100);
  assert.equal(rotatePage({ ...p, width: 0 }), null);
});

test("page contents: frame members, loose elements fully inside, bound text; not what sticks out", () => {
  const p1 = page("p1", 0, 0, 100, 100);
  const p2 = page("p2", 200, 0, 100, 100);
  const els = [
    p1, p2,
    rect("in", 10, 10, { frameId: "p1" }),
    rect("loose", 210, 10),
    rect("straddle", 90, 10),
    rect("other", 400, 400, { frameId: "elsewhere" }),
    { ...baseElement("t", "text", 10, 10, 10, 10), containerId: "loose" },
    { ...baseElement("t2", "text", 10, 10, 10, 10), containerId: "in" },
  ];
  const map = pageContents(els, [p1, p2]);
  assert.deepEqual([...map.get("p1")].sort(), ["in", "p1", "t2"]);
  assert.deepEqual([...map.get("p2")].sort(), ["loose", "p2", "t"]);
  assert.equal(isEmptyPage(map, page("x", 0, 0)), true);
  assert.equal(isEmptyPage(map, p1), false);
});

test("an empty page holds only its own frame", () => {
  const els = [page("a", 0, 0), page("b", 200, 0), rect("r", 10, 10, { frameId: "a" })];
  const s = summarize(els);
  assert.equal(s.pages.length, 2);
  assert.equal(s.empty, 1);
  assert.deepEqual(s.printable.map((p) => p.id), ["a"]);
  assert.equal(pageCountText(s), "1 of 2 pages");
  const all = summarize(els, { printEmpty: true });
  assert.deepEqual(all.printable.map((p) => p.id), ["a", "b"]);
  assert.equal(pageCountText(all), "2 pages");
  assert.equal(pageCountText(summarize([])), "No pages yet");
  assert.equal(pageCountText({ pages: [1], printable: [1] }), "1 page");
});

test("numbering: none has no labels, number counts positions, name sorts by name with numbers as numbers", () => {
  const a = page("a", 0, 0, 100, 140, "Page 10");
  const b = page("b", 120, 0, 100, 140, "Page 2");
  const c = page("c", 240, 0, 100, 140, "  ");
  assert.equal(orderPages([a, b], "none").labels.size, 0);
  const num = orderPages([b, a], "number");
  assert.deepEqual(num.pages.map((p) => p.id), ["a", "b"]);
  assert.deepEqual([...num.labels], [["a", "1"], ["b", "2"]]);
  const byName = orderPages([a, b, c], "name");
  assert.deepEqual(byName.pages.map((p) => p.id), ["c", "b", "a"]);
  assert.equal(byName.labels.get("b"), "Page 2");
  assert.equal(byName.labels.get("c"), "Page 1");
});

test("5,000 elements: summarizing 40 pages stays quick", () => {
  const pages = Array.from({ length: 40 }, (_, i) => page(`p${i}`, (i % 8) * 120, Math.floor(i / 8) * 160));
  const filler = Array.from({ length: 5000 }, (_, i) => rect(`r${i}`, (i % 100) * 10, Math.floor(i / 100) * 10));
  const start = performance.now();
  const s = summarize([...pages, ...filler]);
  assert.equal(s.pages.length, 40);
  assert.ok(performance.now() - start < budget(400));
});
