import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as view from "../src/packs/view.js";

const el = (id, type = "rectangle", extra = {}) => ({ ...baseElement(id, type, 0, 0, 10, 10), ...extra });
const arrow = (id, from, to) => el(id, "arrow", { points: [[0, 0], [10, 0]], startBinding: { elementId: from }, endBinding: { elementId: to } });

let uidCounter = 0;
function setup({ elements = [], selection = [], state = {}, answers = [], noEditor = false, settings = {} } = {}) {
  const calls = { select: [], state: [], toasts: [], forms: [], picks: [] };
  const app = { getAppState: () => ({ zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 800, height: 600, gridSize: 20, ...state }) };
  const ed = { app, drawingUid: `uid${++uidCounter}` };
  const queue = [...answers];
  const env = {
    need: () => (noEditor ? null : ed),
    settings: () => settings,
    live: () => elements.filter((e) => !e.isDeleted),
    selectedIds: () => selection,
    select: (_ed, ids) => { calls.select.push([...ids]); return true; },
    setAppState: (_ed, patch) => { calls.state.push(patch); return true; },
    toast: (m) => calls.toasts.push(m),
    form: async (spec) => { calls.forms.push(spec); return queue.shift() ?? null; },
    pick: async (spec) => { calls.picks.push(spec); const a = queue.shift(); return spec.items.find((i) => i.id === a) ?? null; },
    apply: () => assert.fail("view commands never write the scene"),
    insert: () => assert.fail("view commands never write the scene"),
  };
  const rows = Object.fromEntries(view.commands(env).map((r) => [r.id, r]));
  return { rows, calls };
}

test("pack metadata and unique labels", () => {
  assert.equal(view.id, "view");
  assert.equal(view.group, "Select and view");
  const rows = view.commands({});
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
});

test("every command does nothing without an editor", async () => {
  const { rows, calls } = setup({ noEditor: true, elements: [el("a")], selection: ["a"] });
  for (const row of Object.values(rows)) await row.run({});
  assert.deepEqual(calls.select, []);
  assert.deepEqual(calls.state, []);
  assert.deepEqual(calls.toasts, []);
  assert.deepEqual(calls.forms, []);
});

test("select by type: pick with counts, then select; one type selects at once; selection of 2+ limits the scope", async () => {
  const els = [el("a"), el("b"), el("c", "ellipse"), el("d", "text"), el("e", "rectangle", { locked: true })];
  const s = setup({ elements: els, answers: ["ellipse"] });
  await s.rows.selectByType.run();
  assert.deepEqual(s.calls.picks[0].items.map((i) => i.label), ["Rectangles (2)", "Ellipses (1)", "Text (1)"]);
  assert.deepEqual(s.calls.select, [["c"]]);
  const one = setup({ elements: [el("a"), el("b")] });
  await one.rows.selectByType.run();
  assert.equal(one.calls.picks.length, 0);
  assert.deepEqual(one.calls.select, [["a", "b"]]);
  const scoped = setup({ elements: els, selection: ["a", "c"], answers: ["rectangle"] });
  await scoped.rows.selectByType.run();
  assert.deepEqual(scoped.calls.picks[0].items.map((i) => i.label), ["Ellipses (1)", "Rectangles (1)"]);
  assert.deepEqual(scoped.calls.select, [["a"]]);
  const cancelled = setup({ elements: els, answers: [null] });
  await cancelled.rows.selectByType.run();
  assert.deepEqual(cancelled.calls.select, []);
  const empty = setup();
  await empty.rows.selectByType.run();
  assert.deepEqual(empty.calls.toasts, ["No elements to select"]);
});

test("select similar uses type, stroke and background of the first selected element", async () => {
  const els = [el("a", "rectangle", { strokeColor: "#f00" }), el("b", "rectangle", { strokeColor: "#F00" }), el("c", "rectangle", { strokeColor: "#00f" })];
  const s = setup({ elements: els, selection: ["b"] });
  await s.rows.selectSimilar.run();
  assert.deepEqual(s.calls.select, [["a", "b"]]);
  const none = setup({ elements: els });
  await none.rows.selectSimilar.run();
  assert.deepEqual(none.calls.toasts, ["Select something first"]);
  assert.deepEqual(none.calls.select, []);
});

test("select similar with options: form, chosen properties, within selection, cancel", async () => {
  const els = [el("a", "rectangle", { strokeColor: "#f00" }), el("b", "ellipse", { strokeColor: "#f00" }), el("c", "ellipse", { strokeColor: "#f00" })];
  const s = setup({ elements: els, selection: ["b", "c"], answers: [{ type: false, stroke: true, background: false, withinSelection: false }] });
  await s.rows.selectSimilarOptions.run();
  assert.deepEqual(s.calls.forms[0].fields.map((f) => f.key).slice(0, 3), ["type", "stroke", "background"]);
  assert.deepEqual(s.calls.select, [["a", "b", "c"]]);
  const within = setup({ elements: els, selection: ["b", "c"], answers: [{ stroke: true, withinSelection: true }] });
  await within.rows.selectSimilarOptions.run();
  assert.deepEqual(within.calls.select, [["b", "c"]]);
  const noProps = setup({ elements: els, selection: ["b"], answers: [{}] });
  await noProps.rows.selectSimilarOptions.run();
  assert.deepEqual(noProps.calls.toasts, ["Tick at least one property"]);
  const cancelled = setup({ elements: els, selection: ["b"], answers: [null] });
  await cancelled.rows.selectSimilarOptions.run();
  assert.deepEqual(cancelled.calls.select, []);
  const nothing = setup({ elements: els });
  await nothing.rows.selectSimilarOptions.run();
  assert.deepEqual(nothing.calls.forms, []);
  assert.deepEqual(nothing.calls.toasts, ["Select something first"]);
});

test("invert selection, select connected, frame contents and all text", () => {
  const els = [el("a"), el("b"), el("c"), arrow("ab", "a", "b"), el("f", "frame"), el("k", "rectangle", { frameId: "f" }), el("t", "text")];
  const inv = setup({ elements: [el("a"), el("b")], selection: ["a"] });
  inv.rows.invertSelection.run();
  assert.deepEqual(inv.calls.select, [["b"]]);
  const invNone = setup({ elements: [el("a")], selection: ["a"] });
  invNone.rows.invertSelection.run();
  assert.deepEqual(invNone.calls.toasts, ["Nothing else to select"]);

  const con = setup({ elements: els, selection: ["a"] });
  con.rows.selectConnected.run();
  assert.deepEqual(new Set(con.calls.select[0]), new Set(["a", "b", "ab"]));
  const conNone = setup({ elements: els });
  conNone.rows.selectConnected.run();
  assert.deepEqual(conNone.calls.toasts, ["Select a shape or an arrow first"]);

  const fr = setup({ elements: els, selection: ["f"] });
  fr.rows.selectFrameContents.run();
  assert.deepEqual(fr.calls.select, [["k"]]);
  const frNone = setup({ elements: els, selection: ["a"] });
  frNone.rows.selectFrameContents.run();
  assert.deepEqual(frNone.calls.toasts, ["Select a frame first"]);

  const txt = setup({ elements: els });
  txt.rows.selectAllText.run();
  assert.deepEqual(txt.calls.select, [["t"]]);
  const txtNone = setup({ elements: [el("a")] });
  txtNone.rows.selectAllText.run();
  assert.deepEqual(txtNone.calls.toasts, ["No text in this drawing"]);
});

test("zoom to: form default is the current zoom, writes zoom and scroll about the centre, rejects bad values", async () => {
  const s = setup({ state: { zoom: { value: 0.5 }, scrollX: 100, scrollY: 50 }, answers: [{ percent: 100 }] });
  await s.rows.zoomTo.run();
  assert.equal(s.calls.forms[0].fields[0].value, 50);
  const patch = s.calls.state[0];
  assert.equal(patch.zoom.value, 1);
  assert.equal(800 / 2 / 1 - patch.scrollX, 800 / 2 / 0.5 - 100);
  assert.equal(600 / 2 / 1 - patch.scrollY, 600 / 2 / 0.5 - 50);
  const bad = setup({ answers: [{ percent: 5 }] });
  await bad.rows.zoomTo.run();
  assert.deepEqual(bad.calls.state, []);
  assert.deepEqual(bad.calls.toasts, ["Zoom must be between 10 and 3000 percent"]);
  const nan = setup({ answers: [{ percent: "abc" }] });
  await nan.rows.zoomTo.run();
  assert.deepEqual(nan.calls.state, []);
  const cancelled = setup({ answers: [null] });
  await cancelled.rows.zoomTo.run();
  assert.deepEqual(cancelled.calls.state, []);
  assert.deepEqual(cancelled.calls.toasts, []);
});

test("zoom menu: fit drawing, fit selection, fixed levels, custom, cancel, empty", async () => {
  const els = [el("a", "rectangle", { x: 0, y: 0, width: 400, height: 200 })];
  const fitAll = setup({ elements: els, state: { width: 880, height: 600 }, answers: ["fit"], settings: { fitZoomMax: "300" } });
  await fitAll.rows.zoomMenu.run();
  assert.equal(fitAll.calls.picks[0].items.length, 6);
  assert.equal(fitAll.calls.state[0].zoom.value, 2);
  const fitSel = setup({ elements: els, selection: ["a"], state: { width: 880, height: 600 }, answers: ["selection"], settings: { fitZoomMax: "300" } });
  const capped = setup({ elements: els, state: { width: 880, height: 600 }, answers: ["fit"] });
  await capped.rows.zoomMenu.run();
  assert.equal(capped.calls.state[0].zoom.value, 1);
  await fitSel.rows.zoomMenu.run();
  assert.equal(fitSel.calls.state[0].zoom.value, 2);
  const fitNone = setup({ elements: els, answers: ["selection"] });
  await fitNone.rows.zoomMenu.run();
  assert.deepEqual(fitNone.calls.toasts, ["Select something first"]);
  assert.deepEqual(fitNone.calls.state, []);
  const level = setup({ answers: ["200"] });
  await level.rows.zoomMenu.run();
  assert.equal(level.calls.state[0].zoom.value, 2);
  const custom = setup({ answers: ["custom", { percent: 300 }] });
  await custom.rows.zoomMenu.run();
  assert.equal(custom.calls.state[0].zoom.value, 3);
  const cancelled = setup({ answers: [null] });
  await cancelled.rows.zoomMenu.run();
  assert.deepEqual(cancelled.calls.state, []);
  const empty = setup({ answers: ["fit"] });
  await empty.rows.zoomMenu.run();
  assert.deepEqual(empty.calls.toasts, ["The drawing is empty"]);
});

test("grid size writes size, bold step and visibility; bad values and cancel write nothing", async () => {
  const s = setup({ state: { gridSize: 30, gridStep: 4 }, answers: [{ size: 25, step: 3, show: true }] });
  await s.rows.gridSize.run();
  assert.deepEqual(s.calls.forms[0].fields.map((f) => f.value), [30, 4, true]);
  assert.deepEqual(s.calls.state, [{ gridSize: 25, gridStep: 3, gridModeEnabled: true }]);
  const bad = setup({ answers: [{ size: 0, step: 5, show: true }] });
  await bad.rows.gridSize.run();
  assert.deepEqual(bad.calls.state, []);
  assert.equal(bad.calls.toasts.length, 1);
  const cancelled = setup({ answers: [null] });
  await cancelled.rows.gridSize.run();
  assert.deepEqual(cancelled.calls.state, []);
});

test("use style for new shapes copies the first selected element's style and toasts", () => {
  const s = setup({ elements: [el("a", "rectangle", { strokeColor: "#123456" })], selection: ["a"] });
  s.rows.useStyle.run();
  assert.equal(s.calls.state[0].currentItemStrokeColor, "#123456");
  assert.deepEqual(s.calls.toasts, ["New shapes will use this style"]);
  const none = setup({ elements: [el("a")] });
  none.rows.useStyle.run();
  assert.deepEqual(none.calls.state, []);
  assert.deepEqual(none.calls.toasts, ["Select something first"]);
});

test("lock view remembers zoom and scroll per drawing; back returns to them", () => {
  const first = setup({ state: { zoom: { value: 2 }, scrollX: 30, scrollY: -10 } });
  first.rows.backToLockedView.run();
  assert.deepEqual(first.calls.toasts, ["Lock a view first"]);
  first.rows.lockView.run();
  assert.deepEqual(first.calls.state, []);
  first.rows.backToLockedView.run();
  assert.deepEqual(first.calls.state, [{ zoom: { value: 2 }, scrollX: 30, scrollY: -10 }]);
  const other = setup();
  other.rows.backToLockedView.run();
  assert.deepEqual(other.calls.toasts, ["Lock a view first"]);
});
