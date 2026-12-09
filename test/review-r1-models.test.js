import assert from "node:assert/strict";
import test from "node:test";

import { absPoints, translate } from "../src/model/elements.js";
import { baseElement } from "../src/model/embeds.js";
import { followBound } from "../src/model/arrow-follow.js";
import { reverseArrow } from "../src/model/arrow-tools.js";
import { GenError, integerTicks, plotFunction } from "../src/model/generate-tools.js";
import { instantiateItem, parseLibraryFile } from "../src/model/library-tools.js";
import { newElement } from "../src/model/elements.js";
import * as pens from "../src/packs/pens.js";

const measure = (t, s) => t.length * s * 0.6;
const ids = () => { let n = 0; return () => `n${n++}`; };
const rect = (id, x, y, w = 100, h = 100) => baseElement(id, "rectangle", x, y, w, h);
const arrow = (id, x, y, points, extra = {}) => ({
  ...baseElement(id, "arrow", x, y, 0, 0), points, elbowed: false,
  startBinding: { elementId: "a", focus: 0, gap: 4 }, endBinding: { elementId: "b", focus: 0, gap: 4 }, ...extra,
});
const label = (id, containerId, x, y) => ({ ...baseElement(id, "text", x, y, 40, 20), containerId, text: "t" });
const by = (els, id) => els.find((el) => el.id === id);

test("plot: a huge x range is rejected at once instead of hanging the tick loop", () => {
  assert.throws(() => plotFunction({ expression: "sin(x)", xFrom: 1e18, xTo: 1e18 + 256, xScale: 1, newId: ids(), measure }), GenError);
  assert.throws(() => plotFunction({ expression: "x", xFrom: -2e9, xTo: 5, xScale: 1, newId: ids(), measure }), GenError);
});

test("integerTicks finishes with few ticks where the step is below the float spacing", () => {
  const t = integerTicks(1e18, 1e18 + 256);
  assert.ok(t.length <= 24);
  assert.ok(integerTicks(-3, 9).length > 0);
});

test("a curved arrow whose two shapes move by the same delta moves as a whole, interior point and label included", () => {
  const pts = [[0, 0], [90, -60], [192, 0]];
  const before = [rect("a", 0, 0), rect("b", 300, 0), arrow("ar", 104, 50, pts), label("l", "ar", 180, 20)];
  const after = before.map((el) => (el.id === "a" || el.id === "b" ? translate(el, 40, 70) : el));
  const out = followBound(before, after);
  const ar = by(out, "ar");
  assert.deepEqual(ar.points, pts);
  assert.equal(ar.x, 144);
  assert.equal(ar.y, 120);
  assert.equal(by(out, "l").x, 220);
  assert.equal(by(out, "l").y, 90);
});

test("an elbowed arrow bound at one end only keeps its free end when that shape moves", () => {
  const before = [rect("a", 0, 0), arrow("ar", 104, 50, [[0, 0], [100, 0], [100, 80]], { elbowed: true, endBinding: null })];
  const after = before.map((el) => (el.id === "a" ? translate(el, 0, 200) : el));
  const abs = absPoints(by(followBound(before, after), "ar"));
  assert.deepEqual(abs[abs.length - 1], [204, 130]);
});

test("reverseArrow clears the elbow segment memory so Excalidraw re-routes", () => {
  const a = {
    ...baseElement("e", "arrow", 10, 10, 100, 50), points: [[0, 0], [100, 0], [100, 50]], elbowed: true,
    fixedSegments: [{ index: 1, start: [50, 0], end: [50, 20] }], startIsSpecial: true, endIsSpecial: false, startBinding: null, endBinding: null,
  };
  const patch = reverseArrow(a);
  assert.equal(patch.fixedSegments, null);
  assert.equal(patch.startIsSpecial, null);
  assert.equal(patch.endIsSpecial, null);
  assert.ok(!("fixedSegments" in reverseArrow({ ...a, elbowed: false })));
});

const libRect = (id, x, y) => ({ ...newElement("rectangle", { x, y, width: 100, height: 50 }, { newId: () => id }) });

test("import: elements with missing or repeated ids each get their own new id", () => {
  let n = 0;
  const id = () => `g${++n}`;
  const c = libRect("x", 0, 0); delete c.id;
  const d = libRect("y", 0, 0); delete d.id;
  const out = instantiateItem({ id: "i", elements: [libRect("dup", 0, 0), libRect("dup", 50, 0), c, d] }, { x: 0, y: 0 }, { newId: id });
  assert.equal(new Set(out.map((el) => el.id)).size, 4);
});

test("import: own __proto__ keys dropped, non-finite sizes rejected, unsafe links cleared", () => {
  const raw = `{"type":"excalidrawlib","version":2,"libraryItems":[{"id":"i","elements":[
    {"type":"rectangle","x":0,"y":0,"width":10,"height":10,"link":"javascript:alert(1)","__proto__":{"polluted":1}},
    {"type":"rectangle","x":0,"y":0,"width":"NaN","height":10},
    {"type":"rectangle","x":0,"y":0,"width":10,"height":null},
    {"type":"rectangle","x":0,"y":0,"width":10,"height":10,"link":"[[Page]]"},
    {"type":"rectangle","x":0,"y":0,"width":10,"height":10,"link":"https://a.b/c"}]}]}`;
  const els = parseLibraryFile(raw).items[0].elements;
  assert.equal(els.length, 3);
  assert.equal(els[0].link, null);
  assert.ok(!Object.prototype.hasOwnProperty.call(els[0], "__proto__"));
  assert.equal(els[1].link, "[[Page]]");
  assert.equal(els[2].link, "https://a.b/c");
});

test("pens: a stash taken in one drawing is dropped, not written, when another drawing is open", () => {
  const writes = [];
  const timers = [];
  const listeners = [];
  const app = { state: { currentItemStrokeWidth: 3, currentItemOpacity: 90, currentItemStrokeColor: "#112233" }, setActiveTool: () => {} };
  let uid = "uid000001";
  const env = {
    win: { localStorage: null, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {} },
    doc: {},
    editor: () => ({ app, drawingUid: uid }),
    need: () => ({ app, drawingUid: uid }),
    listen: (_t, type, handler) => { listeners.push({ type, handler }); return () => {}; },
    toast: () => {},
    setAppState: (_ed, patch) => { writes.push(patch); return true; },
  };
  const rows = Object.fromEntries(pens.commands(env, { storage: { getItem: () => null, setItem: () => {} } }).map((r) => [r.id, r]));
  pens.setup(env);
  const fire = () => { for (const l of listeners.filter((x) => x.type === "pointerup")) l.handler({}); for (const fn of timers.splice(0)) fn(); };
  rows.highlighter.run({});
  const before = writes.length;
  app.state = { ...app.state, activeTool: { type: "selection" } };
  uid = "uid000002";
  fire();
  assert.equal(writes.length, before);
  uid = "uid000001";
  fire();
  assert.equal(writes.length, before);
});
