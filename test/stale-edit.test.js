import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { clearStaleTextEdit, hasStaleTextEdit, healStaleTextEdit, STALE_EDIT_CHECKS, WYSIWYG_SELECTOR } from "../src/host/stale-edit.js";

const appWith = (editing) => {
  const calls = [];
  return { calls, state: { editingTextElement: editing }, updateScene(arg) { calls.push(arg); this.state = { ...this.state, ...arg.appState }; } };
};
const rootWith = (box) => ({ querySelector: (sel) => (sel === WYSIWYG_SELECTOR && box ? {} : null) });

test("a restored edit with no text box is stale; a live edit or no edit is not", () => {
  assert.equal(hasStaleTextEdit(appWith({ id: "t" }), rootWith(false)), true);
  assert.equal(hasStaleTextEdit(appWith({ id: "t" }), rootWith(true)), false);
  assert.equal(hasStaleTextEdit(appWith(null), rootWith(false)), false);
});

test("clearing a stale edit ends it outside undo history", () => {
  const app = appWith({ id: "t" });
  assert.equal(clearStaleTextEdit(app, rootWith(false)), true);
  assert.deepEqual(app.calls, [{ appState: { editingTextElement: null }, captureUpdate: "NEVER" }]);
  assert.equal(app.state.editingTextElement, null);
  const live = appWith({ id: "t" });
  assert.equal(clearStaleTextEdit(live, rootWith(true)), false);
  assert.equal(live.calls.length, 0);
});

test("the heal checks at each delay after open, including state that loads after mount", () => {
  const timers = [];
  const opts = { setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: (id) => { timers[id - 1].fn = null; } };
  const app = appWith(null);
  healStaleTextEdit(app, rootWith(false), opts);
  assert.deepEqual(timers.map((t) => t.ms), [...STALE_EDIT_CHECKS]);
  timers[0].fn();
  assert.equal(app.calls.length, 0);
  app.state = { editingTextElement: { id: "t" } };
  timers[1].fn();
  assert.equal(app.state.editingTextElement, null);
  assert.equal(app.calls.length, 1);
  const kept = appWith({ id: "t" });
  const cancel = healStaleTextEdit(kept, rootWith(false), opts);
  cancel();
  assert.ok(timers.slice(3).every((t) => t.fn === null));
  assert.equal(kept.calls.length, 0);
});

test("the editor mount runs the stale edit heal before packs hear the open", () => {
  const src = readFileSync(new URL("../src/extension.js", import.meta.url), "utf8");
  const heal = src.indexOf("healStaleTextEdit(app, outer ?? el)");
  const open = src.indexOf("packEditorEvents.fireOpen({ drawingUid: mountUid })");
  assert.ok(heal > 0 && open > heal);
});
