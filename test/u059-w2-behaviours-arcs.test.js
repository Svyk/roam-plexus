import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { absPoints } from "../src/model/elements.js";
import { arcAbsPoints, arcAngleAt, arcFromPiece, arcHandles, arcOf, arcPatch, dragArc, normalArc } from "../src/model/polygon-tools.js";
import * as behaviours from "../src/packs/behaviours.js";
import * as canvasprefs from "../src/packs/canvasprefs.js";
import { wheelDevice, wheelZooms } from "../src/packs/gestures.js";
import * as gestures from "../src/packs/gestures.js";

const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });

// ---- FORK-25 arc and pie handles ----

test("arc: pie points start and end at the centre; closed arc returns to its first point", () => {
  const pie = { kind: "pie", cx: 0, cy: 0, rx: 100, ry: 50, startDeg: 0, sweepDeg: 90 };
  const pts = arcAbsPoints(pie);
  assert.deepEqual(pts[0], [0, 0]);
  assert.deepEqual(pts.at(-1), [0, 0]);
  assert.ok(Math.abs(pts[1][0] - 100) < 1e-9);
  const arc = arcAbsPoints({ ...pie, kind: "arc" });
  assert.deepEqual(arc.at(-1), arc[0]);
  assert.equal(normalArc({ cx: 0, cy: 0, rx: 0, ry: 1, startDeg: 0, sweepDeg: 10 }), null);
});

test("arc: the description follows a move and a resize of the line", () => {
  const line = { ...baseElement("p", "line", 0, 0, 1, 1), points: [[0, 0], [1, 1], [0, 0]] };
  const placed = { ...line, ...arcPatch(line, { kind: "pie", cx: 100, cy: 100, rx: 50, ry: 50, startDeg: 0, sweepDeg: 180 }) };
  const d0 = arcOf(placed);
  assert.ok(Math.abs(d0.cx - 100) < 1e-6 && Math.abs(d0.rx - 50) < 1e-6);
  const moved = arcOf({ ...placed, x: placed.x + 30 });
  assert.ok(Math.abs(moved.cx - 130) < 1e-6);
  const scaled = arcOf({ ...placed, points: placed.points.map(([x, y]) => [x * 2, y * 2]) });
  assert.ok(Math.abs(scaled.rx - 100) < 1e-6);
});

test("arc: dragging the start keeps the end, dragging the end changes the sweep, Shift snaps to 15 degrees", () => {
  const d = normalArc({ kind: "pie", cx: 0, cy: 0, rx: 100, ry: 100, startDeg: 0, sweepDeg: 90 });
  const h = arcHandles(d);
  assert.ok(Math.abs(h.end[1] - 100) < 1e-6);
  const s = dragArc(d, "start", [100 * Math.cos(Math.PI / 6), 100 * Math.sin(Math.PI / 6)]);
  assert.equal(s.startDeg, 30);
  assert.equal(s.sweepDeg, 60);
  const e = dragArc(d, "end", [-100, 0]);
  assert.equal(e.sweepDeg, 180);
  const snapped = dragArc(d, "end", [100 * Math.cos(0.75), 100 * Math.sin(0.75)], { snap: 15 });
  assert.equal(snapped.sweepDeg % 15, 0);
  assert.ok(Math.abs(arcAngleAt(d, [0, -10]) - 270) < 1e-6);
});

test("arc: a split ellipse piece is read back as an arc of that ellipse", () => {
  const ellipse = { ...baseElement("e", "ellipse", 0, 0, 200, 100) };
  const piece = arcAbsPoints({ kind: "arc", cx: 100, cy: 50, rx: 100, ry: 50, startDeg: 10, sweepDeg: 120 });
  const d = arcFromPiece(ellipse, piece, true);
  assert.ok(Math.abs(d.startDeg - 10) < 1e-6);
  assert.ok(Math.abs(d.sweepDeg - 120) < 1e-6);
});

test("lines pack: setup installs no document listeners while no arc is selected and cleans up", () => {
  const listened = [];
  const env = {
    doc: { createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {}, removeEventListener() {} }), body: { appendChild() {} } },
    editor: () => null, listen: (t, type) => { listened.push(type); return () => {}; },
    onEditorOpen: () => () => {}, onEditorClose: () => () => {},
  };
  return import("../src/packs/lines.js").then((lines) => {
    const off = lines.setup(env);
    assert.equal(typeof off, "function");
    off();
    assert.ok(!listened.includes("pointermove"));
  });
});

// ---- FORK-04 drag an unlocked shape from under a locked one ----

function dragEnv({ elements }) {
  let live = elements;
  const writes = [];
  const handlers = new Map();
  const canvas = { matches: () => true };
  const app = { state: { zoom: { value: 2 }, scrollX: 0, scrollY: 0 }, getAppState() { return { activeTool: { type: "selection" } }; } };
  const ed = { app, el: { contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }) } };
  const env = {
    doc: { body: {}, documentElement: {} }, win: { setTimeout: (fn) => { fn(); return 1; }, clearTimeout() {} },
    editor: () => ed, all: () => live, live: () => live.filter((x) => !x.isDeleted), selectedIds: () => [], settings: () => ({}),
    apply: (_e, label, next, opts) => { live = next(live); writes.push({ label, opts: opts ?? {} }); return true; },
    select: () => true, toast: () => {}, measure: () => 10,
    listen: (_t, type, fn) => { handlers.set(type, fn); return () => handlers.delete(type); },
  };
  return { env, writes, handlers, canvas, get live() { return live; } };
}

test("drag under a locked shape: frames write without undo, the end is one undo step, and bound arrows follow", () => {
  const under = rect("under", 0, 0, 100, 60, { boundElements: [{ id: "arr", type: "arrow" }] });
  const lock = rect("lock", 0, 0, 100, 60, { locked: true });
  const other = rect("other", 400, 0);
  const arr = { ...baseElement("arr", "arrow", 104, 30, 292, 0), points: [[0, 0], [292, 0]], startBinding: { elementId: "under", focus: 0, gap: 4 }, endBinding: { elementId: "other", focus: 0, gap: 4 } };
  const t = dragEnv({ elements: [under, arr, other, lock] });
  behaviours.setup(t.env);
  const ev = (x, y, extra = {}) => ({ button: 0, target: t.canvas, clientX: x, clientY: y, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...extra });
  const down = ev(20, 20);
  t.handlers.get("pointerdown")(down);
  assert.equal(down.stopped, true);
  assert.ok(t.handlers.has("pointermove"));
  t.handlers.get("pointermove")(ev(60, 20));
  t.handlers.get("pointermove")(ev(120, 20));
  t.handlers.get("pointerup")(ev(120, 20));
  assert.ok(!t.handlers.has("pointermove"));
  const undoable = t.writes.filter((w) => w.opts.undo !== false);
  assert.equal(undoable.length, 1);
  assert.ok(t.writes.slice(0, -1).every((w) => w.opts.undo === false));
  const now = new Map(t.live.map((el) => [el.id, el]));
  assert.equal(now.get("under").x, 50);
  assert.equal(now.get("lock").x, 0);
  assert.ok(absPoints(now.get("arr"))[0][0] > 104);
});

test("drag plan: locked and missing ids never move; no movement gives no change", () => {
  const a = rect("a", 0, 0);
  const l = rect("l", 0, 0, 100, 60, { locked: true });
  assert.equal(behaviours.dragPlan([a, l], ["l"], 10, 0).size, 0);
  assert.equal(behaviours.dragPlan([a, l], ["a"], 0, 0).size, 0);
  assert.equal(behaviours.dragPlan([a, l], ["a", "zz"], 5, 5).get("a").x, 5);
});

// ---- FORK-15 remember the multi-line paste choice ----

test("paste: Remember after Split stores lines in the setting, or for the session when the host refuses", async () => {
  for (const accepts of [true, false]) {
    behaviours.resetPasteMemory();
    let live = [];
    const toasts = [];
    const saved = [];
    const handlers = new Map();
    const app = { state: {}, lastViewportPosition: null };
    const ed = { app, el: { contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }) } };
    const body = {};
    const env = {
      doc: { body, documentElement: {} }, win: {}, editor: () => ed, live: () => live, all: () => live,
      settings: () => ({ pasteMultiline: "ask" }), measure: (s, f) => s.length * f * 0.5, newId: (() => { let i = 0; return () => `n${++i}`; })(),
      center: () => ({ x: 0, y: 0 }), toast: (m, o) => toasts.push([m, o]),
      insert: (_e, _l, add) => { live = [...live, ...add]; return true; },
      apply: (_e, _l, next) => { live = next(live); return true; },
      setSetting: async (k, v) => { saved.push([k, v]); return accepts; },
      listen: (_t, type, fn) => { handlers.set(type, fn); return () => handlers.delete(type); },
    };
    const off = behaviours.setup(env);
    const paste = () => handlers.get("paste")({ target: body, clipboardData: { types: ["text/plain"], getData: () => "a\nb" }, preventDefault() {}, stopImmediatePropagation() {} });
    paste();
    toasts.at(-1)[1].action.run();
    const [msg, opts] = toasts.at(-1);
    assert.equal(msg, "Split into lines");
    assert.equal(opts.action.label, "Remember");
    await opts.action.run();
    assert.deepEqual(saved, [["pasteMultiline", "lines"]]);
    assert.match(toasts.at(-1)[0], accepts ? /^Several lines paste as separate texts$/ : /until Roam reloads$/);
    const before = live.length;
    toasts.length = 0;
    paste();
    if (!accepts) {
      assert.equal(live.length, before);
      assert.equal(toasts.length, 0);
    }
    off();
  }
  behaviours.resetPasteMemory();
});

// ---- FORK-07 input device and middle-button zoom, SET-35 fit on resize ----

test("wheel device: notched or line wheels read as a mouse; mode decides who zooms", () => {
  assert.equal(wheelDevice({ deltaMode: 1, deltaY: 3 }), "mouse");
  assert.equal(wheelDevice({ deltaMode: 0, deltaY: 100, wheelDeltaY: -120, deltaX: 0 }), "mouse");
  assert.equal(wheelDevice({ deltaMode: 0, deltaY: 4, wheelDeltaY: -12, deltaX: 1 }), "trackpad");
  assert.equal(wheelZooms("trackpad", { deltaMode: 1 }), false);
  assert.equal(wheelZooms("mouse", { deltaMode: 0 }), true);
  assert.equal(wheelZooms("auto", { deltaMode: 1 }), true);
  assert.equal(wheelZooms("auto", { deltaMode: 0, wheelDeltaY: -6 }), false);
});

function gestureEnv(settings) {
  const handlers = new Map();
  const states = [];
  const canvas = { matches: () => true };
  const app = { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0 }, getAppState() { return { activeTool: { type: "selection" } }; } };
  const ed = { app, el: { contains: () => true } };
  const env = {
    doc: { body: {} }, win: { setTimeout: () => 1, clearTimeout() {} }, editor: () => ed, settings: () => settings,
    selectedIds: () => [], live: () => [], all: () => [],
    setAppState: (_e, p) => { states.push(p); app.state = { ...app.state, ...p }; return true; },
    listen: (_t, type, fn) => { handlers.set(type, fn); return () => handlers.delete(type); },
  };
  return { env, handlers, states, canvas };
}

test("input device mouse: a plain wheel zooms; trackpad leaves it to the canvas", () => {
  canvasprefs.resetSessionOverrides();
  const m = gestureEnv({ inputDevice: "mouse" });
  const offM = gestures.setup(m.env);
  const e = { target: m.canvas, deltaY: 100, deltaMode: 0, clientX: 10, clientY: 10, preventDefault() { this.p = true; }, stopPropagation() {}, stopImmediatePropagation() {} };
  m.handlers.get("wheel")(e);
  assert.equal(e.p, true);
  assert.ok(m.states[0].zoom.value < 1);
  offM();
  const t = gestureEnv({ inputDevice: "trackpad" });
  const offT = gestures.setup(t.env);
  const e2 = { ...e, p: undefined };
  t.handlers.get("wheel")(e2);
  assert.equal(e2.p, undefined);
  assert.equal(t.states.length, 0);
  offT();
});

test("middle-button drag zoom: only when switched on; up zooms in; listeners leave on release", () => {
  canvasprefs.resetSessionOverrides();
  const off1 = gestureEnv({});
  const o = gestures.setup(off1.env);
  const md = { button: 1, target: off1.canvas, clientX: 50, clientY: 50, preventDefault() { this.p = true; }, stopPropagation() {} };
  off1.handlers.get("pointerdown")(md);
  assert.equal(md.p, undefined);
  assert.ok(!off1.handlers.has("pointermove"));
  o();
  const on = gestureEnv({ middleDragZoom: true });
  const cleanup = gestures.setup(on.env);
  const d2 = { ...md, target: on.canvas, p: undefined };
  on.handlers.get("pointerdown")(d2);
  assert.equal(d2.p, true);
  on.handlers.get("pointermove")({ clientX: 50, clientY: 20, preventDefault() {}, stopPropagation() {} });
  assert.ok(on.states.at(-1).zoom.value > 1);
  on.handlers.get("pointerup")({ button: 1, target: on.canvas, clientX: 50, clientY: 20, preventDefault() {}, stopPropagation() {} });
  assert.ok(!on.handlers.has("pointermove"));
  cleanup();
});

test("fit on resize mode: a stored mode wins, the old switch maps to unchanged or off", () => {
  assert.equal(canvasprefs.fitModeOf("always", false), "always");
  assert.equal(canvasprefs.fitModeOf(undefined, true), "unchanged");
  assert.equal(canvasprefs.fitModeOf(undefined, "false"), "off");
  assert.equal(canvasprefs.fitModeOf("bogus", false), "off");
  assert.equal(canvasprefs.inputDeviceOf("nope"), "trackpad");
  canvasprefs.resetSessionOverrides();
  assert.deepEqual(canvasprefs.inputPrefs({ settings: () => ({ inputDevice: "auto", middleDragZoom: "true" }) }), { inputDevice: "auto", middleDragZoom: true });
});

test("Input device and Fit on resize rows keep the choice for the session when the host cannot save it", async () => {
  canvasprefs.resetSessionOverrides();
  const toasts = [];
  const answers = [{ device: "mouse", middle: true }, { mode: "always" }];
  const env = { settings: () => ({}), form: async () => answers.shift(), toast: (m) => toasts.push(m), setSetting: async () => false };
  const rows = canvasprefs.commands(env);
  await rows.find((r) => r.id === "input-device").run();
  assert.deepEqual(canvasprefs.inputPrefs(env), { inputDevice: "mouse", middleDragZoom: true });
  assert.match(toasts.at(-1), /until Roam reloads$/);
  await rows.find((r) => r.id === "fit-on-resize-mode").run();
  assert.match(toasts.at(-1), /^Fit on resize: always until Roam reloads$/);
  canvasprefs.resetSessionOverrides();
});
