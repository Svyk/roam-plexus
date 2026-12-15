import assert from "node:assert/strict";
import test from "node:test";

import { MAX_SHEET_ID as CORE_MAX_SHEET_ID } from "../src/vendor/lift/marks.js";
import { baseElement } from "../src/model/embeds.js";
import {
  LIFT_CAP_TEXT, LIFT_CORE, LIFT_LAYOUT, LIFT_LAYOUT_FALLBACK, MAX_LIFT_SHEETS, MAX_SHEET_ID, exportRect, liftAvailable, liftMinMargin, newSheetId, noMarks, parseSheetRecord,
  planSheetWrites, sheetGeometry, sheetIdsQuery, sheetRecord, takenIds,
} from "../src/model/lift-sheet.js";
import { defaultChoice, planPrint } from "../src/model/print-tools.js";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg ?? ""} ${a} vs ${b}`);
// The inverse of the map: a paper point in mm back to scene pixels.
const toScene = (rect, page, mmX, mmY) => [rect.x + (mmX / page.w) * rect.w, rect.y + (mmY / page.h) * rect.h];

test("the fallback layout, the real layout from the vendored core, the availability gate and the blank renderer", () => {
  assert.deepEqual({ ...LIFT_LAYOUT_FALLBACK }, { insetMm: 8, finderMm: 7, codeHeightMm: 4 });
  assert.deepEqual({ ...LIFT_LAYOUT }, { insetMm: 8, finderMm: 10.5, codeHeightMm: 2.5 });
  assert.equal(liftMinMargin(LIFT_LAYOUT), 20.5, "inset 8 + finder 10.5 + 2");
  assert.equal(liftAvailable(), true);
  assert.equal(LIFT_CORE.available(), true);
  assert.equal(LIFT_CORE.layout, LIFT_LAYOUT);
  assert.equal(noMarks({ id: 1 }), "");
  assert.match(LIFT_CORE.renderMarks({ id: 5, w: 210, h: 297 }), /^<g class="pxd-lift-marks"/);
});

test("sheet ids stay inside the core's range and never 0", () => {
  assert.ok(MAX_SHEET_ID <= CORE_MAX_SHEET_ID);
  for (const r of [0, 0.5, 0.999999999]) { const id = newSheetId(new Set(), () => r); assert.ok(id >= 1 && id <= CORE_MAX_SHEET_ID); }
});

test("sheetRecord carries how the sheet was printed, so a lift can render it the same way", () => {
  const rect = { x: 0, y: 0, w: 100, h: 100 };
  const rec = sheetRecord({ id: 7, drawingUid: "d", sceneRect: rect, paper: "a4", w: 210, h: 297, made: 0, print: { theme: "dark", background: "white", includeFrames: true } });
  assert.deepEqual(rec.props.plexus.sheet.print, { theme: "dark", background: "white", includeFrames: true });
  const none = sheetRecord({ id: 7, drawingUid: "d", sceneRect: rect, paper: "a4", w: 210, h: 297, made: 0 });
  assert.equal("print" in none.props.plexus.sheet, false);
});

test("liftMinMargin: top, left and right clear inset + finder + 2; the bottom clears inset + the larger of finder and code + 2", () => {
  assert.equal(liftMinMargin(LIFT_LAYOUT_FALLBACK), 17);
  assert.equal(liftMinMargin(), 17);
  assert.equal(liftMinMargin({ insetMm: 6, finderMm: 5, codeHeightMm: 9 }), 17, "a tall code strip raises the bottom");
  assert.equal(liftMinMargin({ insetMm: 6, finderMm: 5, codeHeightMm: 1 }), 13);
});

test("planPrint raises the margin to the lift minimum only when lift is on, never lowers one, and skips handouts", () => {
  const one = [{ w: 1600, h: 900 }];
  const base = planPrint(one, defaultChoice({ paper: "a4", margin: 5 }));
  assert.equal(base.pages[0].cells[0].box.x, 5);
  const lifted = planPrint(one, defaultChoice({ paper: "a4", margin: 5, lift: true }));
  assert.equal(lifted.pages[0].cells[0].box.x, 17);
  assert.equal(planPrint(one, defaultChoice({ paper: "a4", margin: 30, lift: true })).pages[0].cells[0].box.x, 30);
  const custom = planPrint(one, defaultChoice({ paper: "a4", margin: 5, lift: true }), { liftLayout: { insetMm: 10, finderMm: 8, codeHeightMm: 4 } });
  assert.equal(custom.pages[0].cells[0].box.x, 20);
  const handout = planPrint([{ w: 1600, h: 900 }, { w: 1600, h: 900 }], defaultChoice({ paper: "a4", margin: 5, lift: true, layout: "2" }));
  assert.equal(handout.pages[0].cells[0].box.x, 5, "a handout page keeps its margin");
  assert.equal(planPrint(one, defaultChoice({ paper: "a4", margin: 5, lift: true, marks: true, fit: "actual", scale: 300 })).pages[0].cells[0].markLen > 0, true);
});

// Scene picture of 1600 x 900 at (1000, 500).
const item = { x: 1000, y: 500, w: 1600, h: 900 };

test("sheetGeometry, fit: the paper rectangle puts the picture's corners on the margin box", () => {
  const plan = planPrint([item], defaultChoice({ paper: "a4", margin: 10, orientation: "portrait", lift: true }));
  const page = plan.pages[0];
  const cell = page.cells[0];
  const rect = sheetGeometry(page, item);
  // 176 mm wide picture at margin 17: 1 mm = 1600/176 px
  const s = item.w / cell.img.w;
  near(rect.w, 210 * s);
  near(rect.h, 297 * s);
  const [px, py] = toScene(rect, page, cell.box.x + cell.img.x, cell.box.y + cell.img.y);
  near(px, item.x, "picture left");
  near(py, item.y, "picture top");
  const [qx, qy] = toScene(rect, page, cell.box.x + cell.img.x + cell.img.w, cell.box.y + cell.img.y + cell.img.h);
  near(qx, item.x + item.w, "picture right");
  near(qy, item.y + item.h, "picture bottom");
  // a known number: 176 mm wide picture, 17 mm margin, left edge at 17 mm -> paper x 0 is 17 mm * (1600/176) px left of the picture
  near(rect.x, 1000 - 17 * (1600 / 176));
});

test("sheetGeometry, fill: the picture overflows the margin box, the paper rectangle still maps its corners", () => {
  const plan = planPrint([item], defaultChoice({ paper: "a4", margin: 10, fit: "fill", orientation: "portrait", lift: true }));
  const page = plan.pages[0];
  const cell = page.cells[0];
  assert.ok(cell.img.x < 0, "the picture is wider than the box");
  const rect = sheetGeometry(page, item);
  const [px, py] = toScene(rect, page, cell.box.x + cell.img.x, cell.box.y + cell.img.y);
  near(px, item.x);
  near(py, item.y);
  // the margin box's left edge (17 mm) lies inside the picture, to the right of its left edge
  const [bx] = toScene(rect, page, cell.box.x, cell.box.y);
  assert.ok(bx > item.x);
});

test("sheetGeometry, actual size on one page: 1 px is 1/96 inch", () => {
  const small = { x: 40, y: 60, w: 384, h: 192 };
  const plan = planPrint([small], defaultChoice({ paper: "a4", margin: 10, fit: "actual", orientation: "portrait", lift: true }));
  assert.equal(plan.pages.length, 1);
  const page = plan.pages[0];
  const rect = sheetGeometry(page, small);
  near(rect.w, 210 * (96 / 25.4), "paper width in px at 96 dpi");
  near(rect.h, 297 * (96 / 25.4));
  const cell = page.cells[0];
  const [px, py] = toScene(rect, page, cell.box.x + cell.img.x, cell.box.y + cell.img.y);
  near(px, 40);
  near(py, 60);
});

test("sheetGeometry, tiles with overlap: every tile's paper rectangle lines the same picture point up", () => {
  const big = { x: -200, y: 100, w: 3000, h: 1500 };
  const plan = planPrint([big], defaultChoice({ paper: "a4", margin: 10, fit: "actual", scale: 100, overlap: 10, lift: true }));
  assert.ok(plan.pages.length > 3, "several tiles");
  const k = 96 / 25.4;
  const rects = plan.pages.map((p) => sheetGeometry(p, big));
  // neighbouring tiles in one row step by (box width - overlap) mm = this many scene px
  const row = plan.pages.filter((p) => p.cells[0].img.y === plan.pages[0].cells[0].img.y);
  const stepMm = row[1].cells[0].img.x - row[0].cells[0].img.x;
  near(rects[1].x - rects[0].x, -stepMm * k * (big.w / (plan.pages[0].cells[0].img.w * k)) , "tile step in scene px");
  for (const [i, p] of plan.pages.entries()) {
    const c = p.cells[0];
    const [px, py] = toScene(rects[i], p, c.box.x + c.img.x, c.box.y + c.img.y);
    near(px, big.x, `tile ${i} left`);
    near(py, big.y, `tile ${i} top`);
  }
});

test("sheetGeometry gives null for a page that is not one picture, or an item with no size", () => {
  const plan = planPrint([item, item], defaultChoice({ paper: "a4", layout: "2", margin: 10 }));
  assert.equal(sheetGeometry(plan.pages[0], item), null);
  assert.equal(sheetGeometry({ w: 210, h: 297, cells: [] }, item), null);
  const page = planPrint([item], defaultChoice({ paper: "a4" })).pages[0];
  assert.equal(sheetGeometry(page, { x: 0, y: 0, w: 0, h: 0 }), null);
  assert.equal(sheetGeometry(page, { w: 100, h: 100 }), null);
});

test("exportRect follows Roam's view PNG: the shapes plus a frame's name above it, grown by the padding", () => {
  const frame = { ...baseElement("f", "frame", 100, 200, 160, 90), name: "F" };
  const inside = { ...baseElement("r", "rectangle", 110, 210, 40, 30), frameId: "f" };
  const other = baseElement("o", "rectangle", 9000, 9000, 40, 30);
  const els = [frame, inside, other];
  assert.deepEqual(exportRect(els, ["f", "r"], 0, {}), { x: 100, y: 179.5, w: 160, h: 110.5 });
  assert.deepEqual(exportRect(els, ["f", "r"], 0, { frameRendering: { name: false } }), { x: 100, y: 200, w: 160, h: 90 });
  assert.deepEqual(exportRect(els, ["r"], 10, {}), { x: 100, y: 200, w: 60, h: 50 });
  assert.equal(exportRect(els, ["nope"], 0, {}), null);
});

test("newSheetId: 20-bit ids in 1..0xFFFFE, never a taken one, deterministic with an injected random, gives up after 64 tries", () => {
  const seq = [0, 0.5, 0.999999999];
  let i = 0;
  const random = () => seq[i++ % seq.length];
  assert.equal(newSheetId(new Set(), random), 1);
  assert.equal(newSheetId(new Set(), random), 1 + Math.floor(0.5 * MAX_SHEET_ID));
  assert.equal(newSheetId(new Set(), random), MAX_SHEET_ID);
  i = 0;
  assert.equal(newSheetId(new Set([1]), random), 1 + Math.floor(0.5 * MAX_SHEET_ID), "skips a taken id");
  let calls = 0;
  assert.throws(() => newSheetId(new Set([1]), () => { calls += 1; return 0; }), /free sheet code/);
  assert.equal(calls, 64);
  assert.equal(MAX_SHEET_ID, 1048574);
  const ok = newSheetId(new Set());
  assert.ok(ok >= 1 && ok <= MAX_SHEET_ID);
});

const made = new Date(2026, 11, 14, 9, 30).getTime();
const rec = () => sheetRecord({ id: 4242, drawingUid: "draw00001", sceneRect: { x: -16.5517241, y: 99.999, w: 193.1034, h: 273.1005 }, paper: "a4", w: 210, h: 297, made });

test("sheetRecord: string with the macro, a Roam date ref and the paper label; props with the rounded scene rectangle", () => {
  const r = rec();
  assert.equal(r.string, "{{[[plexus-sheet]]}} [[December 14th, 2026]] A4");
  assert.deepEqual(r.props, {
    plexus: { sheet: { id: 4242, kind: "excalidraw", drawingUid: "draw00001", sceneRect: { x: -16.55, y: 100, w: 193.1, h: 273.1 }, paper: "a4", w: 210, h: 297, made } },
  });
  assert.equal(sheetRecord({ id: 1, drawingUid: "d", sceneRect: { x: 0, y: 0, w: 1, h: 1 }, paper: "frame", w: 1, h: 1, made }).string, "{{[[plexus-sheet]]}} [[December 14th, 2026]] Each frame's own size");
});

test("planSheetWrites: a collapsed container only when it is missing, then one child per sheet, capped at 60", () => {
  let n = 0;
  const generateUid = () => `u${++n}`;
  const sheets = [{ record: rec() }, { record: rec() }];
  const fresh = planSheetWrites({ drawingUid: "draw00001", sheets, generateUid });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.creates.length, 3);
  assert.deepEqual(fresh.creates[0], { parentUid: "draw00001", uid: "u1", string: "Print sheets", order: "last", open: false });
  assert.deepEqual(fresh.creates.slice(1).map((c) => [c.parentUid, c.uid, c.string === rec().string]), [["u1", "u2", true], ["u1", "u3", true]]);
  assert.deepEqual(fresh.creates[1].props, rec().props);
  const reuse = planSheetWrites({ drawingUid: "draw00001", containerUid: "box000001", sheets, generateUid });
  assert.equal(reuse.creates.length, 2);
  assert.ok(reuse.creates.every((c) => c.parentUid === "box000001"));
  assert.equal(reuse.containerUid, "box000001");
  const many = planSheetWrites({ drawingUid: "draw00001", sheets: new Array(MAX_LIFT_SHEETS + 1).fill({ record: rec() }), generateUid });
  assert.deepEqual(many, { error: "Lift marks are for up to 60 pages at a time" });
  assert.equal(many.error, LIFT_CAP_TEXT);
  assert.equal(planSheetWrites({ drawingUid: "draw00001", sheets: new Array(60).fill({ record: rec() }), generateUid }).ok, true);
  assert.ok(planSheetWrites({ sheets, generateUid }).error);
  assert.deepEqual(planSheetWrites({ drawingUid: "d", sheets: [], generateUid }).creates.length, 1);
});

test("parseSheetRecord reads a record back (also Roam's colon keys); anything else is null", () => {
  const r = rec();
  const got = parseSheetRecord({ uid: "blk000001", ...r });
  assert.equal(got.uid, "blk000001");
  assert.equal(got.id, 4242);
  assert.deepEqual(got.sceneRect, { x: -16.55, y: 100, w: 193.1, h: 273.1 });
  const colon = { ":plexus": { ":sheet": { ":id": 7, ":sceneRect": { ":x": 1, ":y": 2, ":w": 3, ":h": 4 } } } };
  assert.equal(parseSheetRecord({ uid: "b", string: r.string, props: colon }).id, 7);
  assert.equal(parseSheetRecord({ uid: "b", string: r.string, props: JSON.stringify(r.props) }).id, 4242);
  assert.equal(parseSheetRecord({ uid: "b", string: "plain", props: r.props }), null);
  assert.equal(parseSheetRecord({ uid: "b", string: r.string, props: null }), null);
  assert.equal(parseSheetRecord({ uid: "b", string: r.string, props: { plexus: { sheet: { id: 0, sceneRect: r.props.plexus.sheet.sceneRect } } } }), null);
  assert.equal(parseSheetRecord({ uid: "b", string: r.string, props: { plexus: { sheet: { id: 5 } } } }), null);
  assert.equal(parseSheetRecord(null), null);
});

test("sheetIdsQuery names the page and the props; takenIds collects the ids of the rows it returns", () => {
  assert.match(sheetIdsQuery, /:node\/title "plexus-sheet"/);
  assert.match(sheetIdsQuery, /:block\/refs/);
  assert.match(sheetIdsQuery, /:block\/props/);
  const r = rec();
  const rows = [["a", r.string, r.props], ["b", "not a sheet", r.props], ["c", r.string, null]];
  assert.deepEqual([...takenIds(rows)], [4242]);
  assert.deepEqual([...takenIds(null)], []);
});
