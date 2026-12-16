// RPF-6: the margin panel closes with its drawing; a submit with no matching open drawing writes nothing.
import assert from "node:assert/strict";
import test from "node:test";

import * as pack from "../src/packs/margin.js";
import { clip, fakeEnv, fakeRoam, noteText } from "./helpers-margin.js";

// A fake env with editor events, and a fake panel that stays open until closed from outside or by submit.
function withEvents() {
  const r = fakeRoam();
  const t = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], scripted: false });
  const subs = { open: new Set(), close: new Set() };
  t.env.onEditorOpen = (fn) => { subs.open.add(fn); return () => subs.open.delete(fn); };
  t.env.onEditorClose = (fn) => { subs.close.add(fn); return () => subs.close.delete(fn); };
  const panels = [];
  const openPanel = ({ onSubmit, onClose }) => {
    const p = { open: true, onSubmit, close() { if (!p.open) return; p.open = false; onClose(); } };
    panels.push(p);
    return p;
  };
  const dispose = pack.setup(t.env);
  const fire = (kind, arg) => { for (const fn of [...subs[kind]]) fn(arg); };
  return { r, ...t, panels, openPanel, fire, dispose };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the panel closes when its drawing closes, and nothing is written", async () => {
  const s = withEvents();
  const run = pack.linkNote(s.env, { roam: s.r.roam, locks: null, openPanel: s.openPanel });
  await settle();
  assert.equal(s.panels[0].open, true);
  s.fire("close", { drawingUid: "drawing01" });
  assert.equal(s.panels[0].open, false);
  assert.equal(await run, null);
  assert.equal(s.r.log.ops.length + s.r.log.creates.length + s.state.applies.length, 0);
  s.dispose();
});

test("the panel closes when another drawing opens, and stays open when its own drawing is reported open", async () => {
  const s = withEvents();
  const run = pack.linkNote(s.env, { roam: s.r.roam, locks: null, openPanel: s.openPanel });
  await settle();
  s.fire("open", { app: s.env.need().app, drawingUid: "drawing01" });
  assert.equal(s.panels[0].open, true);
  s.fire("open", { app: { id: "other" }, drawingUid: "drawing02" });
  assert.equal(s.panels[0].open, false);
  assert.equal(await run, null);
  assert.equal(s.r.log.ops.length + s.r.log.creates.length, 0);
  s.dispose();
});

test("a submit after the drawing closed writes nothing and says so", async () => {
  const s = withEvents();
  const run = pack.linkNote(s.env, { roam: s.r.roam, locks: null, openPanel: s.openPanel });
  await settle();
  const p = s.panels[0];
  s.env.need = () => null;
  s.env.editor = () => null;
  p.onSubmit({ pick_0: true, label_0: "about" });
  p.close();
  assert.equal(await run, null);
  assert.equal(s.r.log.ops.length + s.r.log.creates.length + s.state.applies.length, 0);
  assert.match(s.state.toasts.at(-1), /drawing.*closed|Nothing was linked/i);
  s.dispose();
});

test("teardown closes an open panel", async () => {
  const s = withEvents();
  const run = pack.linkNote(s.env, { roam: s.r.roam, locks: null, openPanel: s.openPanel });
  await settle();
  s.dispose();
  assert.equal(s.panels[0].open, false);
  assert.equal(await run, null);
});
