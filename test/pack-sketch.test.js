import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as sketch from "../src/packs/sketch.js";

const TAU = Math.PI * 2;
const circle = (cx, cy, r, n = 120) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos((TAU * i) / n), cy + r * Math.sin((TAU * i) / n)]);

const freedraw = (id, abs, extra = {}) => {
  const [x, y] = abs[0];
  const points = abs.map(([px, py]) => [px - x, py - y]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return {
    ...baseElement(id, "freedraw", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)),
    points, pressures: points.map(() => 0.5), simulatePressure: false, lastCommittedPoint: null, strokeColor: "#1971c2", strokeWidth: 2, ...extra,
  };
};
const lineEl = (id, abs, extra = {}) => {
  const [x, y] = abs[0];
  const points = abs.map(([px, py]) => [px - x, py - y]);
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { ...baseElement(id, "line", x, y, Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), points, startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, ...extra };
};
const glyph = (id, x, bottom) => freedraw(id, [[x, bottom - 20], [x + 10, bottom - 20], [x + 10, bottom], [x, bottom]]);

function setup({ editor = true, scene = [], selection = null, state = {}, answers = [], settings = {}, scripted = false } = {}) {
  const log = { toasts: [], writes: [], timers: [], cleared: [], forms: [] };
  const listeners = [];
  const queue = [...answers];
  const app = { state: { activeTool: { type: "freedraw" }, newElement: null, ...state }, getAppState: () => app.state };
  let nextId = 0;
  const win = {
    setTimeout: (fn, ms) => { log.timers.push({ fn, ms }); return log.timers.length; },
    clearTimeout: (id) => log.cleared.push(id),
  };
  const ed = { app, drawingUid: "uid000001" };
  const env = {
    win, doc: {},
    settings: () => settings,
    editor: () => (editor ? ed : null),
    need: () => (editor ? ed : null),
    all: () => scene,
    selected: () => selection ?? scene.filter((el) => el.selected),
    scripted: () => scripted,
    toast: (m) => log.toasts.push(m),
    newId: () => `id${(nextId += 1)}`,
    listen: (_t, type, handler, options) => {
      const entry = { type, handler, options };
      listeners.push(entry);
      return () => { const i = listeners.indexOf(entry); if (i >= 0) listeners.splice(i, 1); };
    },
    apply: (_ed, label, next, opts) => { log.writes.push({ label, next: next(env.all()), opts }); return true; },
    form: async (spec) => { log.forms.push(spec); const a = queue.shift(); return a === undefined ? null : a; },
  };
  const rows = Object.fromEntries(sketch.commands(env).map((r) => [r.id, r]));
  const cleanup = sketch.setup(env);
  const fire = (type, e) => { for (const l of [...listeners].filter((x) => x.type === type)) l.handler(e); };
  const flush = () => { const t = log.timers.splice(0); for (const { fn } of t) fn(); };
  return { rows, log, app, listeners, cleanup, fire, flush, env };
}

const canvas = { matches: (sel) => sel === "canvas.excalidraw__canvas.interactive" };
const down = (extra = {}) => ({ target: canvas, pointerType: "mouse", pointerId: 1, timeStamp: 1000, preventDefault() { this.stopped = true; }, stopPropagation() {}, stopImmediatePropagation() {}, ...extra });

test("rows, ids, labels, when and hint", () => {
  const { rows } = setup();
  assert.deepEqual(Object.keys(rows), ["stroke-to-shape", "auto-shape", "fill-region", "tidy-handwriting", "quick-edit-text", "palm-guard"]);
  assert.equal(sketch.id, "sketch");
  assert.equal(sketch.group, "Sketch");
  assert.deepEqual(rows["stroke-to-shape"].when, { min: 1, types: ["freedraw"] });
  assert.deepEqual(rows["tidy-handwriting"].when, { min: 2, types: ["freedraw"] });
  assert.equal(rows["fill-region"].when, "any");
  assert.equal(rows["auto-shape"].when, "any");
  assert.equal(rows["palm-guard"].when, "any");
  const labels = Object.values(rows).map((r) => r.label);
  assert.equal(new Set(labels.map((l) => l.toLowerCase())).size, labels.length);
  for (const r of Object.values(rows)) {
    assert.ok(r.hint && r.hint.length <= 60, r.hint);
    assert.ok(r.label.length <= 30);
    assert.ok(Array.isArray(r.keywords) && r.keywords.length);
  }
  assert.ok(rows["fill-region"].label.endsWith("…"));
});

// ---- stroke to shape ------------------------------------------------------------------------------------------------

test("stroke to shape: no editor, nothing selected, nothing recognisable", () => {
  const none = setup({ editor: false });
  none.rows["stroke-to-shape"].run({});
  assert.deepEqual(none.log.writes, []);
  const empty = setup({ scene: [] });
  empty.rows["stroke-to-shape"].run({});
  assert.deepEqual(empty.log.toasts, ["Select a freehand stroke first"]);
  assert.equal(empty.log.writes.length, 0);
  const scribble = freedraw("s", Array.from({ length: 90 }, (_, i) => [100 + 80 * Math.sin(i / 7), 100 + 80 * Math.cos(i / 4.1)]), { selected: true });
  const bad = setup({ scene: [scribble] });
  bad.rows["stroke-to-shape"].run({});
  assert.equal(bad.log.writes.length, 0);
  assert.deepEqual(bad.log.toasts, ["That stroke does not look like a shape"]);
  const locked = setup({ scene: [{ ...freedraw("k", circle(0, 0, 50)), locked: true, selected: true }] });
  locked.rows["stroke-to-shape"].run({});
  assert.deepEqual(locked.log.toasts, ["Select a freehand stroke first"]);
});

test("stroke to shape: one write, stroke removed, shape selected", () => {
  const stroke = freedraw("s", circle(100, 100, 60), { selected: true });
  const other = baseElement("r", "rectangle", 0, 0, 10, 10);
  const { rows, log } = setup({ scene: [other, stroke] });
  rows["stroke-to-shape"].run({});
  assert.equal(log.writes.length, 1);
  const { label, next, opts } = log.writes[0];
  assert.equal(label, "Stroke to shape");
  assert.equal(next.length, 3);
  assert.equal(next[0], other);
  assert.equal(next[1].id, "s");
  assert.equal(next[1].isDeleted, true);
  assert.equal(next[2].type, "ellipse");
  assert.equal(next[2].strokeColor, "#1971c2");
  assert.equal(next[2].strokeWidth, 2);
  assert.deepEqual(opts.select, [next[2].id]);
  assert.deepEqual(log.toasts, []);
  assert.equal(stroke.isDeleted, false);
});

test("stroke to shape: several strokes, the unrecognised one is named in a toast", () => {
  const good = freedraw("g", circle(100, 100, 60), { selected: true });
  const bad = freedraw("b", Array.from({ length: 90 }, (_, i) => [100 + 80 * Math.sin(i / 7), 100 + 80 * Math.cos(i / 4.1)]), { selected: true });
  const { rows, log } = setup({ scene: [good, bad] });
  rows["stroke-to-shape"].run({});
  assert.equal(log.writes.length, 1);
  assert.deepEqual(log.toasts, ["1 stroke left as drawn"]);
});

// ---- auto shape -----------------------------------------------------------------------------------------------------

test("auto shape toggles and starts from the setting", () => {
  const on = setup({ settings: { autoShape: true } });
  on.rows["auto-shape"].run({});
  assert.match(on.log.toasts[0], /off/);
  on.rows["auto-shape"].run({});
  assert.match(on.log.toasts[1], /on/);
  const off = setup({ settings: {} });
  off.rows["auto-shape"].run({});
  assert.match(off.log.toasts[0], /on/);
});

test("auto shape: a finished stroke is converted about 300 ms later", () => {
  const stroke = freedraw("s", circle(100, 100, 60));
  const t = setup({ scene: [] });
  t.rows["auto-shape"].run({});
  const scene = [];
  t.env.all = () => scene;
  t.fire("pointerdown", down());
  scene.push(stroke);
  t.fire("pointerup", down());
  assert.equal(t.log.timers.length, 1);
  assert.equal(t.log.timers[0].ms, 300);
  assert.equal(t.log.writes.length, 0, "nothing before the delay");
  t.flush();
  assert.equal(t.log.writes.length, 1);
  assert.equal(t.log.writes[0].label, "Auto shape");
  assert.equal(t.log.writes[0].opts?.select, undefined);
  const out = t.log.writes[0].next;
  assert.equal(out[0].isDeleted, true);
  assert.equal(out[1].type, "ellipse");
});

test("auto shape: drawing on again cancels the pending conversion", () => {
  const t = setup({ scene: [] });
  t.rows["auto-shape"].run({});
  const scene = [freedraw("s", circle(100, 100, 60))];
  t.env.all = () => scene;
  t.fire("pointerdown", down());
  t.fire("pointerup", down());
  assert.equal(t.log.timers.length, 1);
  t.fire("pointerdown", down());
  assert.equal(t.log.cleared.length, 1);
  t.log.timers.length = 0;
  t.flush();
  assert.equal(t.log.writes.length, 0);
});

test("auto shape: off, other tool, or off-canvas target does nothing", () => {
  const stroke = freedraw("s", circle(100, 100, 60));
  const off = setup({ scene: [stroke] });
  off.fire("pointerdown", down());
  off.fire("pointerup", down());
  assert.equal(off.log.timers.length, 0);
  const tool = setup({ scene: [stroke], state: { activeTool: { type: "selection" } } });
  tool.rows["auto-shape"].run({});
  tool.fire("pointerdown", down());
  tool.fire("pointerup", down());
  assert.equal(tool.log.timers.length, 0);
  const away = setup({ scene: [stroke] });
  away.rows["auto-shape"].run({});
  away.fire("pointerdown", down({ target: { matches: () => false } }));
  away.fire("pointerup", down({ target: { matches: () => false } }));
  assert.equal(away.log.timers.length, 0);
});

test("auto shape: the stroke drawn before is never converted, and an unrecognised stroke stays", () => {
  const old = freedraw("old", circle(100, 100, 60));
  const t = setup({ scene: [old] });
  t.rows["auto-shape"].run({});
  t.fire("pointerdown", down());
  t.fire("pointerup", down());
  t.flush();
  assert.equal(t.log.writes.length, 0, "no new stroke: nothing to convert");
  const scene = [old];
  t.env.all = () => scene;
  t.fire("pointerdown", down());
  scene.push(freedraw("scrawl", Array.from({ length: 90 }, (_, i) => [100 + 80 * Math.sin(i / 7), 100 + 80 * Math.cos(i / 4.1)])));
  t.fire("pointerup", down());
  t.flush();
  assert.equal(t.log.writes.length, 0);
});

test("auto shape: waits while a stroke is still in progress", () => {
  const scene = [];
  const t = setup({ scene, state: { newElement: { id: "x" } } });
  t.rows["auto-shape"].run({});
  t.env.all = () => scene;
  t.fire("pointerdown", down());
  scene.push(freedraw("s", circle(100, 100, 60)));
  t.fire("pointerup", down());
  t.flush();
  assert.equal(t.log.writes.length, 0);
});

// ---- fill region ----------------------------------------------------------------------------------------------------

test("fill region: no editor, nothing selected, open line", async () => {
  const none = setup({ editor: false });
  await none.rows["fill-region"].run({});
  assert.deepEqual(none.log.writes, []);
  const empty = setup({ scene: [] });
  await empty.rows["fill-region"].run({});
  assert.equal(empty.log.toasts.length, 1);
  assert.equal(empty.log.forms.length, 0);
  assert.equal(empty.log.writes.length, 0);
  const open = setup({ scene: [lineEl("o", [[0, 0], [100, 0], [100, 100]], { selected: true })] });
  await open.rows["fill-region"].run({});
  assert.deepEqual(open.log.toasts, ["That line is not closed"]);
  assert.equal(open.log.forms.length, 0);
});

test("fill region: cancelled form writes nothing", async () => {
  const { rows, log } = setup({ scene: [lineEl("c", [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], { selected: true })], answers: [] });
  await rows["fill-region"].run({});
  assert.equal(log.forms.length, 1);
  assert.equal(log.writes.length, 0);
});

test("fill region: a closed line gets its background in one write; Enter alone is enough", async () => {
  const closed = lineEl("c", [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], { selected: true });
  const { rows, log } = setup({ scene: [closed], answers: [{}], state: { currentItemBackgroundColor: "#ffc9c9" } });
  await rows["fill-region"].run({});
  const spec = log.forms[0];
  assert.equal(spec.fields.find((f) => f.key === "color").value, "#ffc9c9");
  assert.equal(spec.fields.find((f) => f.key === "fillStyle").value, "solid");
  assert.equal(log.writes.length, 1);
  assert.equal(log.writes[0].next[0].backgroundColor, "#ffc9c9");
  assert.deepEqual(log.writes[0].opts.select, ["c"]);
  assert.equal(closed.backgroundColor, "transparent");
});

test("fill region: several lines get a filled region behind them, grouped, and are selected", async () => {
  const els = [
    lineEl("t", [[0, 0], [100, 0]], { selected: true }), lineEl("r", [[100, 0], [100, 100]], { selected: true }),
    lineEl("b", [[100, 100], [0, 100]], { selected: true }), lineEl("l", [[0, 100], [0, 0]], { selected: true }),
  ];
  const { rows, log } = setup({ scene: [baseElement("under", "rectangle", 500, 500, 5, 5), ...els], answers: [{ color: "#b2f2bb", fillStyle: "hachure" }] });
  await rows["fill-region"].run({});
  assert.equal(log.writes.length, 1);
  const { next, opts } = log.writes[0];
  assert.equal(next[0].id, "under");
  const fill = next[1];
  assert.equal(fill.type, "line");
  assert.equal(fill.backgroundColor, "#b2f2bb");
  assert.equal(fill.fillStyle, "hachure");
  assert.equal(fill.strokeColor, "transparent");
  assert.deepEqual(next.slice(2).map((e) => e.id), ["t", "r", "b", "l"]);
  for (const el of next.slice(2)) assert.ok(el.groupIds.includes(fill.groupIds[0]));
  assert.equal(opts.select.length, 5);
  assert.ok(opts.select.includes(fill.id));
});

test("fill region: lines that enclose nothing say so; a bad colour falls back; answers are remembered", async () => {
  const two = setup({ scene: [lineEl("a", [[0, 0], [100, 0]], { selected: true }), lineEl("b", [[0, 50], [100, 50]], { selected: true })], answers: [{}] });
  await two.rows["fill-region"].run({});
  assert.deepEqual(two.log.toasts, ["Those lines do not enclose a region"]);
  assert.equal(two.log.forms.length, 0);
  const closed = lineEl("c", [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]], { selected: true });
  const first = setup({ scene: [closed], answers: [{ color: "#123456", fillStyle: "cross-hatch" }] });
  await first.rows["fill-region"].run({});
  const second = setup({ scene: [closed], answers: [{ color: "not a colour", fillStyle: "wavy" }] });
  await second.rows["fill-region"].run({});
  assert.equal(second.log.forms[0].fields.find((f) => f.key === "color").value, "#123456");
  assert.equal(second.log.writes[0].next[0].backgroundColor, "#a5d8ff");
  assert.equal(second.log.writes[0].next[0].fillStyle, "solid");
});

// ---- tidy handwriting -----------------------------------------------------------------------------------------------

test("tidy handwriting: no editor, too few strokes, already tidy", () => {
  const none = setup({ editor: false });
  none.rows["tidy-handwriting"].run({});
  assert.equal(none.log.writes.length, 0);
  const one = setup({ scene: [{ ...glyph("a", 0, 100), selected: true }] });
  one.rows["tidy-handwriting"].run({});
  assert.deepEqual(one.log.toasts, ["Select the pen strokes of your writing"]);
  const tidy = setup({ scene: [glyph("a", 0, 100), glyph("b", 20, 100), glyph("c", 40, 100)].map((e) => ({ ...e, selected: true })) });
  tidy.rows["tidy-handwriting"].run({});
  assert.deepEqual(tidy.log.toasts, ["The writing is already tidy"]);
  assert.equal(tidy.log.writes.length, 0);
});

test("tidy handwriting: one write that moves strokes and keeps them selected", () => {
  const scene = [glyph("a", 0, 100), glyph("b", 18, 104), glyph("c", 50, 97), glyph("d", 66, 102), baseElement("r", "rectangle", 0, 0, 5, 5)];
  scene.slice(0, 4).forEach((e) => { e.selected = true; });
  const { rows, log } = setup({ scene });
  rows["tidy-handwriting"].run({});
  assert.equal(log.writes.length, 1);
  const out = log.writes[0].next;
  assert.equal(out[4], scene[4]);
  const bottoms = out.slice(0, 4).map((e) => e.y + 20);
  assert.ok(Math.max(...bottoms) - Math.min(...bottoms) < 0.01);
  assert.ok(out[1].version > scene[1].version);
  assert.deepEqual(log.writes[0].opts.select, ["a", "b", "c", "d"]);
  assert.equal(scene[1].y, 84, "input untouched");
});

// ---- palm guard -----------------------------------------------------------------------------------------------------

test("palm guard: drops touch after a pen, passes it otherwise", () => {
  const t = setup();
  t.rows["palm-guard"].run({});
  assert.match(t.log.toasts[0], /on/);
  assert.ok(t.listeners.some((l) => l.type === "pointermove"), "the move listener exists only while on");
  const touchEarly = down({ pointerType: "touch", pointerId: 7, timeStamp: 500 });
  t.fire("pointerdown", touchEarly);
  assert.ok(!touchEarly.stopped, "no pen yet: touch passes");
  t.fire("pointerdown", down({ pointerType: "pen", pointerId: 2, timeStamp: 1000 }));
  const palm = down({ pointerType: "touch", pointerId: 8, timeStamp: 2500 });
  t.fire("pointerdown", palm);
  assert.equal(palm.stopped, true);
  const late = down({ pointerType: "touch", pointerId: 9, timeStamp: 3500 });
  t.fire("pointerdown", late);
  assert.ok(!late.stopped, "the pen was last seen more than two seconds ago");
  const mouse = down({ pointerType: "mouse", timeStamp: 1500 });
  t.fire("pointerdown", mouse);
  assert.ok(!mouse.stopped);
});

test("palm guard: a pen that only hovers counts, the blocked touch is swallowed until it lifts, and a touch off the canvas passes", () => {
  const t = setup();
  t.rows["palm-guard"].run({});
  t.fire("pointermove", { pointerType: "pen", timeStamp: 10000, pointerId: 2 });
  const palm = down({ pointerType: "touch", pointerId: 5, timeStamp: 10500 });
  t.fire("pointerdown", palm);
  assert.equal(palm.stopped, true);
  const move = { pointerType: "touch", pointerId: 5, timeStamp: 10600, preventDefault() { this.stopped = true; }, stopPropagation() {} };
  t.fire("pointermove", move);
  assert.equal(move.stopped, true);
  const up = down({ pointerType: "touch", pointerId: 5, timeStamp: 10700 });
  t.fire("pointerup", up);
  assert.equal(up.stopped, true);
  const again = { pointerType: "touch", pointerId: 5, timeStamp: 10800, preventDefault() { this.stopped = true; }, stopPropagation() {} };
  t.fire("pointermove", again);
  assert.ok(!again.stopped, "the block ends with the touch");
  const off = down({ pointerType: "touch", pointerId: 6, timeStamp: 10900, target: { matches: () => false } });
  t.fire("pointerdown", off);
  assert.ok(!off.stopped);
});

test("palm guard: off removes the move listener and forgets the pen", () => {
  const t = setup();
  t.rows["palm-guard"].run({});
  t.fire("pointerdown", down({ pointerType: "pen", timeStamp: 1000 }));
  t.rows["palm-guard"].run({});
  assert.match(t.log.toasts[1], /off/);
  assert.ok(!t.listeners.some((l) => l.type === "pointermove"));
  const touch = down({ pointerType: "touch", pointerId: 3, timeStamp: 1500 });
  t.fire("pointerdown", touch);
  assert.ok(!touch.stopped);
});

test("palm guard works in a scripted run too (it only flips a flag)", () => {
  const t = setup({ scripted: true });
  t.rows["palm-guard"].run({});
  assert.match(t.log.toasts[0], /on/);
});

// ---- cleanup --------------------------------------------------------------------------------------------------------

test("setup's listeners are cheap when nothing is on, and cleanup removes everything", () => {
  const t = setup({ scene: [freedraw("s", circle(0, 0, 50))] });
  assert.deepEqual(t.listeners.map((l) => l.type).sort(), ["pointercancel", "pointerdown", "pointerup"]);
  assert.ok(t.listeners.every((l) => l.options?.capture));
  let calls = 0;
  const wrapped = t.env.editor;
  t.env.editor = () => { calls += 1; return wrapped(); };
  t.fire("pointerdown", down());
  t.fire("pointerup", down());
  assert.equal(calls, 0, "no editor lookup while both features are off");
  t.rows["palm-guard"].run({});
  t.rows["auto-shape"].run({});
  t.fire("pointerdown", down());
  t.log.timers.length = 0;
  t.fire("pointerup", down());
  t.cleanup();
  assert.equal(t.listeners.length, 0);
  assert.ok(t.log.cleared.length >= 1, "the pending timer is cleared");
});

test("auto shape and the editor-close hook: closing cancels the pending conversion", () => {
  const closers = [];
  const t = setup({ scene: [] });
  t.cleanup();
  t.env.onEditorClose = (fn) => { closers.push(fn); return () => {}; };
  const again = sketch.setup(t.env);
  t.rows["auto-shape"].run({});
  const scene = [freedraw("s", circle(100, 100, 60))];
  t.env.all = () => scene;
  t.fire("pointerdown", down());
  t.fire("pointerup", down());
  closers[0]({ drawingUid: "uid000001" });
  assert.ok(t.log.cleared.length >= 1);
  again();
});
