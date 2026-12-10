import assert from "node:assert/strict";
import test from "node:test";

import {
  ANYWHERE_TABS, PALETTE_LABEL, REGION_ROWS_QUERY, USES_QUERY, drillItems, frameRefText, imageMarkdown, isBrowseChord, isPaletteChord,
  joinNote, mainPlacement, outlineText, parseInputId, regionItems, spliceAt, usesMap, usesNote,
} from "../src/model/browse-anywhere.js";
import { baseElement } from "../src/model/embeds.js";
import { parseRegion } from "../src/model/region.js";
import { budget } from "./helpers-bench.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const region = (fr, caption = "") => `{{[[plexus-region]]: k=frame d=drawUid01 fr=${fr} pad=10}}${caption ? ` ${caption}` : ""}`;

test("the tabs by Roam's main window are Drawings, Frames, Regions, Icons and Pages, in that order", () => {
  assert.deepEqual([...ANYWHERE_TABS], ["drawings", "frames", "regions", "icons", "pages"]);
  assert.match(PALETTE_LABEL, /^Plexus: /);
});

test("the queries name the region container and count block references in one pass", () => {
  assert.match(REGION_ROWS_QUERY, /plexus-regions/);
  assert.match(USES_QUERY, /\(count \?r\)/);
  assert.match(USES_QUERY, /:block\/refs/);
  assert.match(USES_QUERY, /excalidraw/);
  assert.match(USES_QUERY, /plexus-regions/);
});

test("usesMap keeps finite counts, drops junk rows; usesNote says it in words", () => {
  const m = usesMap([["a", 3], ["b", "2"], ["", 4], ["c", NaN], null, ["d", -1]]);
  assert.deepEqual([...m], [["a", 3], ["b", 2]]);
  assert.equal(usesMap(null).size, 0);
  assert.equal(usesNote(1), "Used in 1 block");
  assert.equal(usesNote(3), "Used in 3 blocks");
  assert.equal(usesNote(0), "Not used in a block yet");
  assert.equal(usesNote(undefined), "Not used in a block yet");
  assert.equal(joinNote("2 frames", "", null, "Used in 1 block"), "2 frames · Used in 1 block");
});

test("regionItems: one tile per parseable region, caption or a plain name, newest drawing first, backlink note", () => {
  const rows = [
    ["regA00001", region("f1", "Garden plan"), "drawUid01", "Plants", 10],
    ["regB00001", region("f2"), "drawUid01", "Plants", 10],
    ["regC00001", "not a region", "drawUid01", "Plants", 10],
    ["regD00001", region("f3"), "drawUid02", "Trees", 20],
    ["regA00001", region("f1", "dupe"), "drawUid01", "Plants", 10],
    ["bad uid!", region("f4"), "drawUid01", "Plants", 10],
  ];
  const items = regionItems(rows, new Map([["regA00001", 2]]));
  assert.deepEqual(items.map((i) => i.id), ["regD00001", "regA00001", "regB00001"]);
  const a = items.find((i) => i.id === "regA00001");
  assert.equal(a.name, "Garden plan");
  assert.equal(a.meta, "Plants");
  assert.equal(a.note, "Used in 2 blocks");
  assert.equal(a.kind, "region");
  assert.equal(a.rev, "10");
  assert.equal(items.find((i) => i.id === "regB00001").name, "Frame of Plants");
  assert.deepEqual(regionItems(null), []);
});

test("drillItems: frames with their children for the crop, then saved regions; nothing mutated", () => {
  const elements = [
    el("fA", "frame", 0, 0, 200, 100, { name: "Intro" }),
    el("r1", "rectangle", 10, 10, 20, 20, { frameId: "fA" }),
    el("fB", "frame", 300, 0, 200, 100, { name: "" }),
    el("gone", "frame", 0, 0, 1, 1, { isDeleted: true }),
  ];
  const before = JSON.stringify(elements);
  const drawing = { id: "drawUid01", meta: "Plants", rev: "77" };
  const regions = [{ uid: "regA00001", region: parseRegion(region("fA", "Saved intro")) }, { uid: "regB00001", string: region("fB") }, { uid: "regC00001", string: "nope" }];
  const items = drillItems(drawing, { elements, regions, uses: new Map([["regA00001", 1]]) });
  assert.deepEqual(items.map((i) => i.kind), ["dframe", "dframe", "region", "region"]);
  const intro = items.find((i) => i.frameId === "fA");
  const second = items.find((i) => i.frameId === "fB");
  const [saved, plain] = items.slice(2);
  assert.equal(intro.name, "Intro");
  assert.equal(intro.drawingUid, "drawUid01");
  assert.equal(intro.frameId, "fA");
  assert.equal(intro.meta, "Plants");
  assert.equal(intro.rev, "77");
  assert.equal(intro.children.length, 1);
  assert.equal(second.name, "Frame 1");
  assert.equal(saved.name, "Saved intro");
  assert.equal(saved.note, "Used in 1 block");
  assert.equal(plain.name, "Frame 2");
  assert.equal(JSON.stringify(elements), before);
  assert.deepEqual(drillItems(drawing), []);
  assert.deepEqual(drillItems(null, { elements: [] }), []);
});

test("drillItems reads a 5,000-element drawing fast", () => {
  const elements = [];
  for (let i = 0; i < 250; i++) elements.push(el(`f${i}`, "frame", i * 300, 0, 200, 100, { name: `F${i}` }));
  for (let i = elements.length; i < 5000; i++) elements.push(el(`e${i}`, "rectangle", i, i, 10, 10, { frameId: `f${i % 250}` }));
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    const out = drillItems({ id: "drawUid01", meta: "P", rev: "1" }, { elements });
    best = Math.min(best, performance.now() - t0);
    assert.equal(out.length, 250);
  }
  assert.ok(best < budget(50), `${best} ms`);
});

test("outlineText: a drawing or region is its block ref, a frame its region link, a page or block its ref", () => {
  assert.equal(outlineText({ kind: "drawing", id: "drawUid01" }), "((drawUid01))");
  assert.equal(outlineText({ kind: "region", id: "regA00001" }), "((regA00001))");
  const frame = outlineText({ kind: "dframe", drawingUid: "drawUid01", frameId: "fA", name: "  Intro  slide " });
  assert.equal(frame, "{{[[plexus-region]]: k=frame d=drawUid01 fr=fA pad=10}} Intro slide");
  assert.equal(frame, frameRefText({ drawingUid: "drawUid01", frameId: "fA", name: "Intro slide" }));
  assert.equal(parseRegion(frame).frameId, "fA");
  assert.equal(outlineText({ kind: "page", ref: "[[Plants]]" }), "[[Plants]]");
  assert.equal(outlineText({ kind: "block", ref: "((blockuid1))" }), "((blockuid1))");
  assert.equal(outlineText({ kind: "icon", icon: "star" }), null);
  assert.equal(outlineText({ kind: "drawing", id: "bad id" }), null);
  assert.equal(outlineText({ kind: "dframe", drawingUid: "x y", frameId: "fA" }), null);
  assert.equal(outlineText(null), null);
  assert.equal(imageMarkdown("Star [big]", "https://x/y.svg"), "![Star big](https://x/y.svg)");
});

test("spliceAt puts text at the caret with spaces where words would touch, and returns the caret after it", () => {
  assert.deepEqual(spliceAt("see here", 4, 4, "((u))"), { string: "see ((u)) here", caret: 9 });
  assert.deepEqual(spliceAt("seehere", 3, 3, "X"), { string: "see X here", caret: 5 });
  assert.deepEqual(spliceAt("", 0, 0, "X"), { string: "X", caret: 1 });
  assert.deepEqual(spliceAt("abc", 3, 3, "X"), { string: "abc X", caret: 5 });
  assert.deepEqual(spliceAt("a old b", 2, 5, "new"), { string: "a new b", caret: 5 });
  assert.deepEqual(spliceAt("abc", 99, 120, "X"), { string: "abc X", caret: 5 });
  assert.deepEqual(spliceAt("abc", null, null, "X"), { string: "abc X", caret: 5 });
  assert.deepEqual(spliceAt("abc", 2, 1, "X"), { string: "ab X c", caret: 4 });
});

test("parseInputId reads Roam's block textarea id", () => {
  assert.deepEqual(parseInputId("block-input-uid1-body-outline-12-10-2026-abcdefghi"), { windowId: "uid1-body-outline-12-10-2026", uid: "abcdefghi" });
  assert.equal(parseInputId("something-else"), null);
  assert.equal(parseInputId(undefined), null);
});

test("mainPlacement: the panel sits at the main window's right edge, below its top, never over the sidebar", () => {
  const at = mainPlacement({ left: 240, top: 45, right: 900, bottom: 800, width: 660 }, { width: 1200, height: 800 });
  assert.deepEqual(at, { top: 45, right: 300, bottom: 0, room: 660 });
  assert.deepEqual(mainPlacement(null, { width: 1000 }), { top: 0, right: 0, bottom: 0, room: 1000 });
  const odd = mainPlacement({ left: 0, top: -5, right: 1300, bottom: 900 }, { width: 1200, height: 800 });
  assert.deepEqual(odd, { top: 0, right: 0, bottom: 0, room: 1300 });
  for (const v of Object.values(mainPlacement({ top: NaN, right: 5 }))) assert.ok(Number.isFinite(v));
});

test("the chords: Alt+Shift+B by its physical key, and the palette's Cmd/Ctrl+P", () => {
  assert.equal(isBrowseChord({ code: "KeyB", key: "ı", altKey: true, shiftKey: true }), true);
  assert.equal(isBrowseChord({ code: "KeyB", altKey: true, shiftKey: true, metaKey: true }), false);
  assert.equal(isBrowseChord({ code: "KeyB", altKey: true }), false);
  assert.equal(isBrowseChord(null), false);
  assert.equal(isPaletteChord({ key: "p", metaKey: true }), true);
  assert.equal(isPaletteChord({ key: "P", ctrlKey: true }), true);
  assert.equal(isPaletteChord({ key: "p", metaKey: true, shiftKey: true }), false);
  assert.equal(isPaletteChord({ key: "p" }), false);
});
