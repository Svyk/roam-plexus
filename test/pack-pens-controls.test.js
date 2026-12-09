import assert from "node:assert/strict";
import test from "node:test";

import * as pens from "../src/packs/pens.js";

function setup({ state = {}, stored = null } = {}) {
  const log = { toasts: [], states: [], tools: [], picks: [] };
  const app = { state: { currentItemStrokeWidth: 3, currentItemOpacity: 90, currentItemStrokeColor: "#111111", ...state }, setActiveTool: (t) => { log.tools.push(t); app.state = { ...app.state, activeTool: { type: t.type } }; } };
  const store = new Map(stored ? [["plexus-pens", stored]] : []);
  const answers = [];
  const env = {
    win: { localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } },
    toast: (m) => log.toasts.push(m),
    setAppState: (_e, patch) => { log.states.push(patch); app.state = { ...app.state, ...patch }; return true; },
    pick: async ({ items, title }) => { log.picks.push({ items, title }); const a = answers.shift(); return items.find((i) => i.id === a) ?? null; },
    form: async () => answers.shift() ?? null,
  };
  const editor = { app, drawingUid: "uid000001" };
  env.need = () => editor;
  env.editor = () => editor;
  return { env, editor, app, log, store, answers, controls: pens.penControls(env) };
}

test("pens() lists the built-in pens then the saved ones, read from storage", () => {
  const s = setup({ stored: JSON.stringify([{ id: "custom-ink", label: "Ink", strokeWidth: 3, opacity: 80, color: null }]) });
  assert.deepEqual(s.controls.pens().map((p) => p.id), ["fine", "pen", "marker", "brush", "pencil", "highlighter", "custom-ink"]);
  assert.equal(setup({ stored: "{{" }).controls.pens().length, 6);
});

test("apply sets the style and the freehand tool without a toast; unknown pen or no editor does nothing", () => {
  const s = setup();
  assert.equal(s.controls.apply(s.editor, "marker"), true);
  assert.equal(s.log.states.at(-1).currentItemStrokeWidth, 4);
  assert.deepEqual(s.log.tools, [{ type: "freedraw" }]);
  assert.deepEqual(s.log.toasts, []);
  assert.equal(s.controls.active(s.editor), "marker");
  assert.equal(s.controls.apply(s.editor, "nope"), false);
  assert.equal(s.controls.apply(null, "pen"), false);
});

test("active is null before any pen, after another tool is chosen, and in another drawing", () => {
  const s = setup();
  assert.equal(s.controls.active(s.editor), null);
  s.controls.apply(s.editor, "pen");
  assert.equal(s.controls.active(s.editor), "pen");
  s.app.state = { ...s.app.state, activeTool: { type: "selection" } };
  assert.equal(s.controls.active(s.editor), null);
  s.app.state = { ...s.app.state, activeTool: { type: "freedraw" } };
  assert.equal(s.controls.active({ ...s.editor, drawingUid: "other" }), null);
});

test("a second pen keeps the style from before the first; restore puts that style back and clears the stash", () => {
  const s = setup();
  s.controls.apply(s.editor, "marker");
  s.controls.apply(s.editor, "highlighter");
  assert.equal(s.controls.restore(s.editor), true);
  assert.deepEqual(s.log.states.at(-1), { currentItemStrokeWidth: 3, currentItemOpacity: 90, currentItemStrokeColor: "#111111" });
  assert.equal(s.controls.active(s.editor), null);
  assert.equal(s.controls.restore(s.editor), false);
  assert.equal(s.app.state.activeTool.type, "freedraw");
});

test("after a restore the next pen starts from the restored style", () => {
  const s = setup();
  s.controls.apply(s.editor, "marker");
  s.controls.restore(s.editor);
  s.app.state = { ...s.app.state, currentItemStrokeWidth: 6 };
  s.controls.apply(s.editor, "pen");
  s.controls.restore(s.editor);
  assert.equal(s.log.states.at(-1).currentItemStrokeWidth, 6);
});

test("settings of a built-in pen opens the pen list with that pen first, and choosing applies it", async () => {
  const s = setup();
  s.answers.push("brush");
  await s.controls.settings(s.editor, "brush");
  assert.equal(s.log.picks[0].title, "Pen preset");
  assert.equal(s.log.picks[0].items[0].id, "brush");
  assert.equal(s.log.picks[0].items.length, 6);
  assert.equal(s.app.state.currentItemStrokeWidth, 8);
  assert.equal(s.log.toasts.at(-1), "Pen: Brush");
});

test("the commands and the controls share one saved list", async () => {
  const s = setup();
  const rows = Object.fromEntries(pens.commands(s.env).map((r) => [r.id, r]));
  s.answers.push({ name: "Mine" });
  await rows.save.run();
  assert.deepEqual(s.controls.pens().map((p) => p.id).slice(-1), ["custom-mine"]);
  s.answers.push("custom-mine");
  await rows.forget.run();
  assert.equal(s.controls.pens().length, 6);
});
