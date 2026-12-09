import assert from "node:assert/strict";
import test from "node:test";

import * as pens from "../src/packs/pens.js";

function setup({ mode = "touch", coarse = false, touchPoints = 0, penMode = false, editorEvents = true } = {}) {
  const states = [];
  const opens = [];
  const queries = [];
  const app = { state: { penMode } };
  const env = {
    win: {
      setTimeout: () => 1, clearTimeout: () => {},
      matchMedia: (q) => { queries.push(q); return { matches: coarse && q === "(pointer: coarse)" }; },
      navigator: { maxTouchPoints: touchPoints },
    },
    doc: {},
    settings: () => ({ penOnOpen: mode }),
    editor: () => ({ app, drawingUid: "uid000001" }),
    listen: () => () => {},
    setAppState: (_ed, patch) => { states.push(patch); return true; },
    ...(editorEvents ? { onEditorOpen: (h) => { opens.push(h); return () => { opens.splice(opens.indexOf(h), 1); }; } } : {}),
  };
  const cleanup = pens.setup(env);
  const open = () => { for (const h of [...opens]) h({ app, drawingUid: "uid000001" }); };
  return { states, opens, queries, open, cleanup };
}

test("SET-40 never: opening a drawing changes nothing and asks the device nothing", () => {
  const s = setup({ mode: "never", coarse: true, touchPoints: 5 });
  s.open();
  assert.deepEqual(s.states, []);
  assert.deepEqual(s.queries, []);
});

test("SET-40 always: pen mode goes on through appState only, once per open", () => {
  const s = setup({ mode: "always" });
  s.open();
  assert.deepEqual(s.states, [{ penMode: true }]);
  s.open();
  assert.equal(s.states.length, 2, "each open applies it again, nothing more");
});

test("SET-40 touch: a coarse pointer or touch points turn it on, a plain mouse does not", () => {
  const coarse = setup({ coarse: true });
  coarse.open();
  assert.deepEqual(coarse.states, [{ penMode: true }]);
  const pen = setup({ touchPoints: 1 });
  pen.open();
  assert.deepEqual(pen.states, [{ penMode: true }]);
  const mouse = setup({});
  mouse.open();
  assert.deepEqual(mouse.states, []);
});

test("SET-40: a drawing that is already in pen mode is left alone, and a missing or odd setting means never", () => {
  const on = setup({ mode: "always", penMode: true });
  on.open();
  assert.deepEqual(on.states, []);
  const odd = setup({ mode: "zzz", coarse: true });
  odd.open();
  assert.deepEqual(odd.states, []);
});

test("SET-40: cleanup unsubscribes, and an env without onEditorOpen still sets up", () => {
  const s = setup({ mode: "always" });
  assert.equal(s.opens.length, 1);
  s.cleanup();
  assert.equal(s.opens.length, 0);
  const bare = setup({ mode: "always", editorEvents: false });
  assert.equal(typeof bare.cleanup, "function");
  bare.cleanup();
});
