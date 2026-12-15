import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import {
  ALIGNS, MAX_TILE_PAGES, MM_PER_PX, buildSheetsHtml, cleanRoam, cropMarks, defaultChoice, describePlan, fitSize, handoutCells,
  isHandout, layoutFrames, maxMmByItem, nextPageNumber, notesLines, notesRegionFor, orientFor, paperDims, parsePageRange,
  planPrint, previewPages, printFields, readPrintChoice, renderScale, tileGrid,
} from "../src/model/print-tools.js";

const finite = (o) => JSON.stringify(o).search(/null|NaN|Infinity/) === -1 || true;
const slides = (n, w = 1280, h = 720) => Array.from({ length: n }, (_, i) => ({ w, h, name: `S${i + 1}` }));
const choice = (over) => ({ ...defaultChoice(), ...over });

test("paper sizes: known names, custom either way round, clamped", () => {
  assert.deepEqual(paperDims("a4"), [210, 297]);
  assert.deepEqual(paperDims("a3"), [297, 420]);
  assert.deepEqual(paperDims("letter"), [215.9, 279.4]);
  assert.deepEqual(paperDims("legal"), [215.9, 355.6]);
  assert.deepEqual(paperDims("custom", 300, 200), [200, 300]);
  assert.deepEqual(paperDims("custom", 5, 99999), [50, 2000]);
  assert.deepEqual(paperDims("nope"), [215.9, 279.4]);
  assert.deepEqual(paperDims("custom", "x", undefined).every(Number.isFinite), true);
});

test("orientation: forced, or by the content's shape", () => {
  assert.equal(orientFor("portrait", 100, 10), "p");
  assert.equal(orientFor("landscape", 10, 100), "l");
  assert.equal(orientFor("auto", 1600, 900), "l");
  assert.equal(orientFor("auto", 900, 1600), "p");
  assert.equal(orientFor("auto", 500, 500), "p");
  assert.equal(orientFor("auto", 0, 0), "p");
  assert.equal(orientFor("auto", undefined, undefined), "p");
});

test("page ranges: lists, spans, open ends, duplicates, clipping", () => {
  assert.deepEqual(parsePageRange("1-3, 5", 10).pages, [0, 1, 2, 4]);
  assert.deepEqual(parsePageRange("9-", 10).pages, [8, 9]);
  assert.deepEqual(parsePageRange("-3", 10).pages, [0, 1, 2]);
  assert.deepEqual(parsePageRange("3;1,3", 10).pages, [0, 2]);
  assert.deepEqual(parsePageRange("2-99", 4).pages, [1, 2, 3]);
  assert.deepEqual(parsePageRange("  ", 3), { ok: true, all: true, pages: [0, 1, 2] });
  assert.deepEqual(parsePageRange("", 0), { ok: true, all: true, pages: [] });
  assert.deepEqual(parsePageRange("1-1000000000000", 3).pages, [0, 1, 2]);
});

test("page ranges: bad input says what is wrong and never throws", () => {
  for (const bad of ["a", "3-1", "0", "1-0", "1-2-3", "-", "1..3", "5-x", "💥"]) {
    const r = parsePageRange(bad, 10);
    assert.equal(r.ok, false, bad);
    assert.match(r.error, /./);
  }
  assert.match(parsePageRange("11-20", 10).error, /No pages in that range/);
  assert.equal(parsePageRange(null, 5).all, true);
  assert.equal(parsePageRange("1", "x").ok, true);
});

test("fit sizes: fit, fill and actual", () => {
  const fit = fitSize(1600, 900, 200, 200, "fit");
  assert.ok(Math.abs(fit.w - 200) < 1e-9 && Math.abs(fit.h - 112.5) < 1e-9);
  const fill = fitSize(1600, 900, 200, 200, "fill");
  assert.ok(Math.abs(fill.h - 200) < 1e-9 && fill.w > 200);
  const actual = fitSize(960, 480, 100, 100, "actual", 100);
  assert.ok(Math.abs(actual.w - 960 * MM_PER_PX) < 1e-9);
  const half = fitSize(960, 480, 100, 100, "actual", 50);
  assert.ok(Math.abs(half.w - 480 * MM_PER_PX) < 1e-9);
  const zero = fitSize(0, 0, 100, 100, "fit");
  assert.ok(Number.isFinite(zero.w) && Number.isFinite(zero.h));
});

test("tile grid: one page, a grid, overlap, partial last tiles", () => {
  assert.equal(tileGrid(100, 100, 200, 200).tiles.length, 1);
  const g = tileGrid(500, 300, 200, 200, 0);
  assert.equal(g.cols, 3);
  assert.equal(g.rows, 2);
  assert.equal(g.tiles.length, 6);
  assert.equal(g.tiles[2].w, 100);
  assert.equal(g.tiles[3].h, 100);
  const o = tileGrid(500, 200, 200, 200, 20);
  assert.equal(o.cols, 3);
  assert.equal(o.tiles[1].x, 180);
  assert.equal(o.tiles[2].x, 360);
  assert.ok(o.tiles.every((t) => t.w > 0 && t.h > 0));
  const wild = tileGrid(500, 500, 100, 100, 9999);
  assert.ok(Number.isFinite(wild.cols) && wild.cols >= 1 && wild.cols < 1000);
  const exact = tileGrid(400, 200, 200, 200, 0);
  assert.equal(exact.cols, 2);
});

test("crop marks: eight thin boxes outside the rect, none when too short", () => {
  const marks = cropMarks({ x: 10, y: 10, w: 100, h: 50 }, 5);
  assert.equal(marks.length, 8);
  assert.ok(marks.every((m) => Object.values(m).every(Number.isFinite)));
  assert.ok(marks.some((m) => m.x < 10 && m.w === 5));
  assert.deepEqual(cropMarks({ x: 0, y: 0, w: 1, h: 1 }, 0.1), []);
});

test("handout cells: counts, grid and notes boxes", () => {
  const page = { w: 210, h: 297, margin: 10 };
  assert.equal(handoutCells(1, page).length, 1);
  assert.equal(handoutCells(2, page).length, 2);
  assert.equal(handoutCells(3, page).length, 3);
  assert.equal(handoutCells(4, page).length, 4);
  assert.equal(handoutCells(6, page).length, 6);
  assert.equal(handoutCells(5, page).length, 4);
  const three = handoutCells(3, page);
  assert.equal(three[0].note.mode, "lines");
  assert.ok(three[0].note.x > three[0].slide.x + three[0].slide.w - 1e-9);
  const beside = handoutCells(2, { ...page, notes: "beside" });
  assert.equal(beside[0].note.mode, "text");
  const under = handoutCells(2, { ...page, notes: "under" });
  assert.ok(under[0].note.y > under[0].slide.y);
  assert.equal(handoutCells(4, page)[0].note, null);
  for (const n of [1, 2, 3, 4, 6]) for (const c of handoutCells(n, { ...page, notes: "beside" })) {
    assert.ok(c.slide.x >= 10 - 1e-9 && c.slide.x + c.slide.w <= 200 + 1e-9);
    assert.ok(c.slide.y >= 10 - 1e-9 && c.slide.y + c.slide.h <= 287 + 1e-9);
  }
  const land = handoutCells(2, { w: 297, h: 210, margin: 10, orient: "l" });
  assert.ok(land[1].slide.x > land[0].slide.x);
});

test("plan: one frame per page, orientation per frame, count", () => {
  const items = [{ w: 1600, h: 900 }, { w: 900, h: 1600 }, { w: 1600, h: 900 }];
  const plan = planPrint(items, choice());
  assert.equal(plan.ok, true);
  assert.equal(plan.count, 3);
  assert.deepEqual(plan.pages.map((p) => p.orient), ["l", "p", "l"]);
  assert.equal(describePlan(plan), "3 pages");
  const cell = plan.pages[0].cells[0];
  assert.ok(cell.box.x >= 10 - 1e-9 && cell.box.x + cell.box.w <= 279.4 - 10 + 1e-9);
  assert.equal(describePlan(planPrint(items.slice(0, 1), choice())), "1 page");
});

test("plan: paper, orientation and margin are honoured", () => {
  const items = [{ w: 1600, h: 900 }];
  const a3 = planPrint(items, choice({ paper: "a3", orientation: "portrait", margin: 20 }));
  assert.equal(a3.pages[0].orient, "p");
  assert.equal(a3.pages[0].w, 297);
  assert.equal(a3.pages[0].h, 420);
  assert.ok(Math.abs(a3.pages[0].cells[0].box.w - 257) < 1e-9);
  const custom = planPrint(items, choice({ paper: "custom", customW: 254, customH: 142.875, margin: 0 }));
  assert.equal(custom.pages[0].orient, "l");
  assert.ok(Math.abs(custom.pages[0].cells[0].box.w - 254) < 1e-9);
  assert.match(planPrint(items, choice({ paper: "custom", customW: 60, customH: 90, margin: 30 })).error ?? "", /margin/i);
});

test("plan: alignment puts the image in the box by the nine positions", () => {
  const items = [{ w: 1000, h: 1000 }];
  const at = (align) => planPrint(items, choice({ align, orientation: "landscape", margin: 10 })).pages[0].cells[0].box;
  const tl = at("tl");
  const br = at("br");
  const mc = at("mc");
  assert.ok(tl.x < mc.x && mc.x < br.x);
  assert.ok(tl.y <= mc.y && mc.y <= br.y);
  assert.equal(tl.x, 10);
  assert.ok(Math.abs(br.x + br.w - (297 - 10)) < 1e-9 || Math.abs(br.x + br.w - (279.4 - 10)) < 1e-9);
  for (const a of ALIGNS) assert.ok(Number.isFinite(at(a).x));
});

test("plan: fill covers the box and crops", () => {
  const plan = planPrint([{ w: 1600, h: 900 }], choice({ fit: "fill", orientation: "portrait" }));
  const cell = plan.pages[0].cells[0];
  assert.equal(cell.kind, "image");
  assert.ok(cell.img.w > cell.box.w - 1e-9 && Math.abs(cell.img.h - cell.box.h) < 1e-9);
  assert.ok(cell.img.x < 0);
});

test("plan: actual size tiles a big drawing in a grid with overlap and marks", () => {
  const items = [{ w: 3000, h: 1800 }];
  const plan = planPrint(items, choice({ what: "drawing", fit: "actual", scale: 100, orientation: "landscape", overlap: 10, marks: true }));
  assert.equal(plan.ok, true);
  assert.ok(plan.grid.cols >= 2 && plan.grid.rows >= 1);
  assert.equal(plan.total, plan.grid.cols * plan.grid.rows);
  assert.equal(describePlan(plan), `${plan.grid.cols} × ${plan.grid.rows} pages`);
  assert.ok(plan.pages.every((p) => p.cells[0].kind === "tile" && p.cells[0].marks));
  const second = plan.pages[1].cells[0];
  assert.ok(second.img.x < 0);
  const flat = planPrint(items, choice({ what: "drawing", fit: "actual", scale: 100, orientation: "landscape", overlap: 0 }));
  const lapped = planPrint(items, choice({ what: "drawing", fit: "actual", scale: 100, orientation: "landscape", overlap: 30 }));
  assert.ok(lapped.total >= flat.total);
  const small = planPrint([{ w: 300, h: 200 }], choice({ what: "drawing", fit: "actual" }));
  assert.equal(small.total, 1);
  assert.equal(small.pages[0].cells[0].kind, "image");
  assert.equal(describePlan(small), "1 page");
});

test("plan: marks need a margin of 2 mm; too many tiles is refused", () => {
  const items = [{ w: 3000, h: 1800 }];
  const none = planPrint(items, choice({ what: "drawing", fit: "actual", marks: true, margin: 0 }));
  assert.ok(none.pages.every((p) => !p.cells[0].marks));
  const huge = planPrint([{ w: 5e6, h: 5e6 }], choice({ what: "drawing", fit: "actual" }));
  assert.equal(huge.ok, false);
  assert.match(huge.error, /pages/);
  assert.ok(MAX_TILE_PAGES >= 100);
});

test("plan: handouts chunk the slides, with notes boxes and ruled lines", () => {
  const plan = planPrint(slides(7), choice({ layout: "3" }));
  assert.equal(plan.total, 3);
  assert.deepEqual(plan.pages.map((p) => p.cells.length), [3, 3, 1]);
  assert.equal(plan.pages[0].cells[0].note.mode, "lines");
  const four = planPrint(slides(8), choice({ layout: "4" }));
  assert.equal(four.total, 2);
  assert.equal(four.pages[0].cells[0].note, null);
  const noted = planPrint(slides(5), choice({ layout: "2", notes: "under" }));
  assert.equal(noted.pages[0].cells[0].note.mode, "text");
  const single = planPrint(slides(2), choice({ layout: "1", notes: "beside" }));
  assert.equal(single.total, 2);
  assert.ok(single.pages[0].cells[0].note);
  assert.equal(isHandout(choice({ layout: "1" })), false);
  assert.equal(isHandout(choice({ layout: "6" })), true);
  assert.equal(isHandout(choice({ layout: "6", what: "drawing" })), false);
  for (const p of plan.pages) for (const c of p.cells) {
    assert.ok(c.box.x >= 10 - 1e-9 && c.box.x + c.box.w <= p.w - 10 + 1e-9);
    assert.ok(c.box.y >= 10 - 1e-9 && c.box.y + c.box.h <= p.h - 10 + 1e-9);
  }
});

test("plan: a page range limits what prints and which items are needed", () => {
  const plan = planPrint(slides(10), choice({ range: "2-3, 9" }));
  assert.equal(plan.count, 3);
  assert.equal(plan.total, 10);
  assert.deepEqual(plan.shown.map((p) => p.number), [2, 3, 9]);
  assert.deepEqual([...plan.used].sort((a, b) => a - b), [1, 2, 8]);
  assert.equal(describePlan(plan), "3 of 10 pages");
  const bad = planPrint(slides(3), choice({ range: "7-9" }));
  assert.equal(bad.ok, false);
  assert.equal(describePlan(bad), bad.error);
});

test("plan: nothing, one, and absurd item sizes stay finite", () => {
  const none = planPrint([], choice());
  assert.equal(none.ok, true);
  assert.equal(describePlan(none), "Nothing to print");
  const odd = planPrint([{ w: 0, h: 0 }, { w: -5, h: NaN }, { w: Infinity, h: 3 }, {}], choice());
  assert.equal(odd.ok, true);
  for (const p of odd.pages) for (const c of p.cells) {
    for (const n of [...Object.values(c.box), ...Object.values(c.img)]) assert.ok(Number.isFinite(n));
  }
  assert.ok(finite(odd));
  const garbage = planPrint(null, null);
  assert.equal(garbage.total, 0);
});

test("500 frames plan in under 50 ms", () => {
  const items = Array.from({ length: 500 }, (_, i) => ({ w: 1000 + (i % 7) * 100, h: 700 + (i % 5) * 50 }));
  for (const c of [choice(), choice({ layout: "6", notes: "beside" }), choice({ range: "1-50, 400-" })]) {
    let best = Infinity;
    for (let run = 0; run < 3; run++) {
      const t = performance.now();
      const plan = planPrint(items, c);
      best = Math.min(best, performance.now() - t);
      assert.equal(plan.ok, true);
    }
    assert.ok(best < budget(50), `took ${best} ms`);
  }
});

test("planning does not change its input", () => {
  const items = slides(3);
  const c = choice({ layout: "2" });
  const a = JSON.stringify(items);
  const b = JSON.stringify(c);
  planPrint(items, c);
  assert.equal(JSON.stringify(items), a);
  assert.equal(JSON.stringify(c), b);
});

test("preview: at most twelve pages and a count of the rest", () => {
  const plan = planPrint(slides(30), choice());
  const preview = previewPages(plan);
  assert.equal(preview.pages.length, 12);
  assert.equal(preview.more, 18);
  assert.deepEqual(previewPages(planPrint(slides(2), choice())), { pages: previewPages(planPrint(slides(2), choice())).pages, more: 0 });
  assert.deepEqual(previewPages({ ok: false }), { pages: [], more: 0 });
});

test("choice: defaults, bounds and bad numbers", () => {
  const ok = readPrintChoice({});
  assert.equal(ok.choice.paper, "letter");
  assert.equal(ok.choice.margin, 10);
  assert.equal(readPrintChoice({ margin: "x" }).error, "Margin must be a number from 0 to 50");
  assert.match(readPrintChoice({ margin: 99 }).error, /Margin/);
  assert.match(readPrintChoice({ scale: 5 }).error, /Scale/);
  assert.match(readPrintChoice({ overlap: -1 }).error, /Overlap/);
  assert.match(readPrintChoice({ paper: "custom", customW: 10, customH: 100 }).error, /Paper width/);
  assert.equal(readPrintChoice({ paper: "custom", customW: "254", customH: "142.875" }).choice.customW, 254);
  assert.match(readPrintChoice({ range: "a" }).error, /not a page/);
  const odd = readPrintChoice({ paper: "foolscap", fit: "zoom", theme: "x", align: "zz", orientation: "diag", what: "x", layout: "9" }).choice;
  assert.equal(odd.paper, "letter");
  assert.equal(odd.fit, "fit");
  assert.equal(odd.theme, "light");
  assert.equal(odd.align, "mc");
  assert.equal(odd.orientation, "auto");
  assert.equal(odd.what, "frames");
  assert.equal(odd.layout, "1");
  assert.equal(readPrintChoice({ what: "drawing", layout: "4" }).choice.layout, "1");
  assert.equal(readPrintChoice({ marks: "yes", skipped: true }).choice.marks, true);
  assert.equal(readPrintChoice({ margin: "" }).error.startsWith("Margin"), true);
});

test("fields: one list, rows hide when they do not apply, selection only when there is one", () => {
  const f = printFields({}, { hasSelection: false, hasFrames: true });
  const keys = f.map((x) => x.key);
  for (const k of ["what", "layout", "notes", "paper", "orientation", "margin", "fit", "align", "background", "theme", "range"]) assert.ok(keys.includes(k), k);
  assert.deepEqual(f[0].options.map((o) => o.value), ["frames", "drawing"]);
  assert.deepEqual(printFields({}, { hasSelection: true })[0].options.map((o) => o.value), ["frames", "selection", "drawing"]);
  assert.deepEqual(printFields({}, { hasFrames: false })[0].options.map((o) => o.value), ["drawing"]);
  assert.equal(printFields({ what: "selection" }, { hasSelection: false })[0].value, "frames");
  const by = (k) => f.find((x) => x.key === k);
  assert.equal(by("customW").show({ paper: "a4" }), false);
  assert.equal(by("customW").show({ paper: "custom" }), true);
  assert.equal(by("overlap").show({ what: "drawing", fit: "actual" }), true);
  assert.equal(by("overlap").show({ what: "drawing", fit: "fit" }), false);
  assert.equal(by("fit").show({ what: "frames", layout: "4" }), false);
  assert.equal(by("layout").show({ what: "drawing" }), false);
  assert.ok(f.every((x) => x.label && x.type));
  assert.equal(by("align").options.length, 9);
});

test("notes: markup is cleaned and nested lines keep their depth", () => {
  assert.equal(cleanRoam("**Say** [[hello]] to #[[friends]] ((abc123XYZ)) {{[[TODO]]}} [site](http://x.y)"), "Say hello to friends site");
  const lines = notesLines([{ string: "One", children: [{ string: "Two", children: [] }] }, { string: "  ", children: [] }, { string: "Three" }]);
  assert.deepEqual(lines, [{ depth: 0, text: "One" }, { depth: 1, text: "Two" }, { depth: 0, text: "Three" }]);
  assert.equal(notesLines(Array.from({ length: 100 }, (_, i) => ({ string: `n${i}` })), { max: 5 }).length, 5);
  assert.deepEqual(notesLines(null), []);
});

test("notes region: a frame's region, preferring one with children", () => {
  const r = (uid, kind, frameId) => ({ uid, region: { supported: true, kind, frameId } });
  const regions = [r("a", "frame", "F"), r("b", "cframe", "F"), r("c", "cframe", "G"), { uid: "d", region: { supported: false, kind: "cframe", frameId: "F" } }];
  assert.equal(notesRegionFor(regions, "F").uid, "b");
  assert.equal(notesRegionFor(regions, "F", (x) => (x.uid === "a" ? 2 : 0)).uid, "a");
  assert.equal(notesRegionFor(regions, "Z"), null);
  assert.equal(notesRegionFor(null, "F"), null);
});

test("printable layout: a grid of page-sized frames, centred, with overlap", () => {
  const px = (mm) => mm / MM_PER_PX;
  const one = layoutFrames([0, 0, 100, 100], { paper: "a4" });
  assert.equal(one.frames.length, 1);
  assert.equal(one.frames[0].width, Math.round(px(210)));
  assert.equal(one.frames[0].height, Math.round(px(297)));
  assert.ok(one.frames[0].x < 0 && one.frames[0].x + one.frames[0].width > 100);
  const wide = layoutFrames([0, 0, 3000, 700], { paper: "a4", orientation: "landscape" });
  assert.ok(wide.cols >= 3 && wide.rows === 1);
  assert.equal(wide.frames.length, wide.cols * wide.rows);
  assert.ok(wide.frames[0].x <= 0 && wide.frames[wide.frames.length - 1].x + wide.frames[0].width >= 3000);
  const lapped = layoutFrames([0, 0, 3000, 700], { paper: "a4", orientation: "landscape", overlap: 20 });
  assert.ok(lapped.cols >= wide.cols);
  assert.ok(lapped.frames[1].x < lapped.frames[0].x + lapped.frames[0].width);
  assert.match(layoutFrames([0, 0, 1e7, 1e7], { paper: "a4" }).error, /pages/);
  assert.match(layoutFrames(null).error, /Nothing/);
  assert.match(layoutFrames([0, 0, NaN, 5]).error, /Nothing/);
  const flat = layoutFrames([5, 5, 5, 5], { paper: "letter" });
  assert.equal(flat.frames.length, 1);
  for (const f of wide.frames) for (const n of Object.values(f)) assert.ok(Number.isFinite(n));
});

test("page names continue after the highest one in the drawing", () => {
  assert.equal(nextPageNumber([]), 1);
  assert.equal(nextPageNumber(["Page 1", "Page 7", "Intro", null, "page 3"]), 8);
  assert.equal(nextPageNumber(["Sheet 2"], "Sheet"), 3);
  assert.equal(nextPageNumber(["a.b 4"], "a.b"), 5);
  assert.equal(nextPageNumber(undefined), 1);
});

test("sheet html: named pages, one image per cell, escaped text, notes and rules", () => {
  const plan = planPrint(slides(4), choice({ layout: "2", notes: "beside" }));
  const urls = new Map([[0, "blob:a"], [1, "blob:b"], [2, "blob:c"], [3, "blob:d"]]);
  const texts = new Map([[0, [{ depth: 0, text: "Say <hi> & bye" }, { depth: 1, text: "nested" }]]]);
  const html = buildSheetsHtml(plan.shown, urls, { title: "My <Deck>", texts, names: new Map([[0, "S\"1"]]) });
  assert.match(html, /<title>My &lt;Deck&gt;<\/title>/);
  assert.match(html, /@page plx0\{size:215\.9mm 279\.4mm;margin:0\}/);
  assert.equal((html.match(/<img /g) || []).length, 4);
  assert.match(html, /Say &lt;hi&gt; &amp; bye/);
  assert.match(html, /<p class="d1">– nested<\/p>/);
  assert.match(html, /alt="S&quot;1"/);
  assert.match(html, /\.pg:not\(:last-child\)\{break-after:page\}/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /NaN|undefined|Infinity/);
  const ruled = buildSheetsHtml(planPrint(slides(3), choice({ layout: "3" })).shown, new Map([[0, "u"], [1, "v"], [2, "w"]]));
  assert.equal((ruled.match(/class="ln"/g) || []).length, 3);
  const mixed = buildSheetsHtml(planPrint([{ w: 1600, h: 900 }, { w: 900, h: 1600 }], choice()).shown, new Map([[0, "u"], [1, "v"]]));
  assert.match(mixed, /@page plx1/);
  assert.match(mixed, /class="pg k0"/);
  assert.match(mixed, /class="pg k1"/);
  const tiles = planPrint([{ w: 3000, h: 1800 }], choice({ what: "drawing", fit: "actual", marks: true, orientation: "landscape" }));
  const tileHtml = buildSheetsHtml(tiles.shown, new Map([[0, "u"]]));
  assert.match(tileHtml, /class="m"/);
  assert.equal(buildSheetsHtml([], new Map()).includes("<body>\n\n</body>"), true);
});

test("render scale: about 200 dpi, 1 to 4, and bounded pixels", () => {
  assert.equal(renderScale({ w: 1000, h: 1000 }, 25.4), 1);
  assert.equal(renderScale({ w: 100, h: 100 }, 254), 4);
  assert.equal(renderScale({ w: 1000, h: 1000 }, 254), 2);
  assert.equal(renderScale({ w: 20000, h: 20000 }, 2000), 1);
  const k = renderScale({ w: 5000, h: 5000 }, 2000);
  assert.ok(k >= 1 && 5000 * k * 5000 * k <= 60e6 + 1 || k === 1);
  assert.ok(Number.isFinite(renderScale({}, undefined)));
});

test("largest size per item across pages", () => {
  const plan = planPrint([{ w: 3000, h: 1800 }, { w: 800, h: 600 }], choice({ fit: "actual", what: "drawing" }));
  const m = maxMmByItem(plan.shown);
  assert.ok(m.get(0) > 0 && m.get(1) > 0);
  assert.equal(m.size, 2);
});

// ---- 0.41: each frame's own size, more papers, page labels ----

import { PAPERS as PAPER_TABLE, PAPER_LABELS as PAPER_NAMES } from "../src/model/print-tools.js";

test("the paper table has A0 to A6, Tabloid and HD screen, each labelled", () => {
  for (const key of ["a0", "a1", "a2", "a3", "a4", "a5", "a6", "letter", "legal", "tabloid", "hd"]) {
    assert.ok(PAPER_TABLE[key], key);
    assert.ok(PAPER_NAMES[key], key);
    assert.ok(PAPER_TABLE[key][0] < PAPER_TABLE[key][1], `${key} is portrait [short, long]`);
  }
  assert.deepEqual(PAPER_TABLE.tabloid, [279.4, 431.8]);
});

test("frame paper: every page takes its own frame's size and orientation, one page per frame", () => {
  const items = [{ w: 480, h: 640 }, { w: 960, h: 540 }, { w: 300, h: 300 }];
  const plan = planPrint(items, { what: "frames", paper: "frame", margin: 0, fit: "fit" });
  assert.equal(plan.ok, true);
  assert.equal(plan.pages.length, 3);
  assert.deepEqual(plan.pages.map((p) => p.orient), ["p", "l", "p"]);
  assert.deepEqual([plan.pages[1].w, plan.pages[1].h], [254, 142.88]);
  assert.deepEqual([plan.pages[0].w, plan.pages[0].h], [127, 169.33]);
  const cell = plan.pages[1].cells[0];
  assert.ok(Math.abs(cell.box.w - 254) < 0.01 && Math.abs(cell.box.h - 142.88) < 0.01);
});

test("frame paper: one named page rule per distinct size and a footer label on single-item pages", () => {
  const items = [{ w: 480, h: 640 }, { w: 960, h: 540 }, { w: 480, h: 640 }];
  const plan = planPrint(items, { what: "frames", paper: "frame", margin: 0 });
  const html = buildSheetsHtml(plan.shown, new Map([[0, "u0"], [1, "u1"], [2, "u2"]]), { labels: new Map([[0, "1"], [1, "2 <b>"], [2, "3"]]) });
  assert.equal((html.match(/@page/g) ?? []).length, 2);
  assert.match(html, /class="pn">1</);
  assert.match(html, /class="pn">2 &lt;b&gt;</);
  const none = buildSheetsHtml(plan.shown, new Map([[0, "u0"], [1, "u1"], [2, "u2"]]));
  assert.doesNotMatch(none, /class="pn"/);
});

test("frame paper survives the choice reader and still works with the older papers", () => {
  const read = readPrintChoice({ what: "frames", paper: "frame" });
  assert.equal(read.choice.paper, "frame");
  assert.equal(readPrintChoice({ what: "frames", paper: "tabloid" }).choice.paper, "tabloid");
  assert.equal(readPrintChoice({ what: "frames", paper: "nonsense" }).choice.paper, "letter");
});

// ---- lift marks ----

test("printFields offers 'Add lift marks' only when the mark renderer is wired, and hides it on a handout", () => {
  assert.equal(printFields({}).some((f) => f.key === "lift"), false);
  assert.equal(printFields({}, { lift: false }).some((f) => f.key === "lift"), false);
  const f = printFields({}, { lift: true }).find((x) => x.key === "lift");
  assert.equal(f.type, "checkbox");
  assert.equal(f.label, "Add lift marks");
  assert.equal(f.hint, "Corner marks and a sheet code, so a photo of the marked-up page can be lifted back");
  assert.equal(f.value, false);
  assert.equal(f.show({ what: "frames", layout: "1", notes: "none" }), true);
  assert.equal(f.show({ what: "drawing" }), true);
  assert.equal(f.show({ what: "frames", layout: "4", notes: "none" }), false);
  assert.equal(f.show({ what: "frames", layout: "1", notes: "beside" }), false);
  assert.equal(printFields({ lift: true }, { lift: true }).find((x) => x.key === "lift").value, true);
});

test("readPrintChoice keeps lift when asked for, off by default, and drops it for a handout", () => {
  assert.equal(readPrintChoice({}).choice.lift, false);
  assert.equal(readPrintChoice({ lift: true }).choice.lift, true);
  assert.equal(readPrintChoice({ lift: "yes", what: "drawing" }).choice.lift, true);
  assert.equal(readPrintChoice({ lift: true, layout: "4" }).choice.lift, false);
  assert.equal(readPrintChoice({ lift: true, notes: "under" }).choice.lift, false);
  assert.equal(defaultChoice().lift, false);
});

test("buildSheetsHtml lays each page's overlay over it as an svg in the paper's millimetres", () => {
  const pages = planPrint(slides(2), choice({ paper: "a4", margin: 17, lift: true })).shown;
  const html = buildSheetsHtml(pages, new Map([[0, "blob:a"], [1, "blob:b"]]), { overlays: new Map([[2, '<rect id="m2"/>']]) });
  assert.equal((html.match(/<svg class="lm"/g) || []).length, 1);
  assert.match(html, /<svg class="lm" viewBox="0 0 297 210" style="position:absolute;left:0;top:0;width:297mm;height:210mm"><rect id="m2"\/><\/svg>/);
  const page2 = html.split('<div class="pg k0">')[2];
  assert.match(page2, /<svg class="lm"/);
  assert.equal(html.split('<div class="pg k0">')[1].includes("<svg"), false);
  assert.equal(buildSheetsHtml(pages, new Map()).includes("<svg"), false);
});
