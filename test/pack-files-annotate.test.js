import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as files from "../src/packs/files.js";
import { ANNOTATE_LABEL, installAnnotateMenu } from "../src/view/context-menus.js";

const image = (id) => ({ ...baseElement(id, "image", 0, 0, 100, 50), fileId: `f-${id}`, status: "saved", scale: [1, 1], crop: null });

function fakeEnv({ editor = null, focused = null, scene = [] } = {}) {
  const log = { toasts: [], writes: [] };
  const app = { files: {}, state: { width: 1000, height: 800, zoom: { value: 1 } } };
  const ed = editor ? { app, drawingUid: "u" } : null;
  const env = {
    log,
    editor: () => ed,
    need: () => ed,
    selected: () => scene,
    live: () => scene,
    toast: (m) => log.toasts.push(m),
    newId: () => "n1",
    apply: (_e, label, next) => { log.writes.push({ label, out: next(scene) }); return true; },
    setAppState: () => true,
    scripted: () => false,
    api: { ui: { getFocusedBlock: () => focused } },
    win: null, doc: null,
  };
  return env;
}
const annotateRow = (env, deps) => files.commands(env, deps).find((r) => r.id === "annotate");

test("Annotate image with no drawing open runs the block flow on the context block", async () => {
  const calls = [];
  const env = fakeEnv();
  await annotateRow(env, { annotator: { run: async (a) => { calls.push(a); } } }).run({ focusedUid: "blockuid1", imageIndex: 1 });
  assert.deepEqual(calls, [{ blockUid: "blockuid1", index: 1 }]);
});

test("Annotate image falls back to Roam's focused block, and asks for one when there is none", async () => {
  const calls = [];
  const annotator = { run: async (a) => { calls.push(a); } };
  await annotateRow(fakeEnv({ focused: { "block-uid": "blockuid2" } }), { annotator }).run({});
  assert.deepEqual(calls, [{ blockUid: "blockuid2", index: undefined }]);
  const none = fakeEnv();
  await annotateRow(none, { annotator }).run({});
  assert.deepEqual(none.log.toasts, ["Focus a block with an image, or select an image in a drawing"]);
  assert.equal(calls.length, 1);
});

test("Annotate image in an open drawing keeps the frame-and-pen behaviour and never touches the block flow", async () => {
  const calls = [];
  const env = fakeEnv({ editor: true, scene: [image("i1")] });
  await annotateRow(env, { annotator: { run: async (a) => { calls.push(a); } } }).run({});
  assert.equal(calls.length, 0);
  assert.equal(env.log.writes.length, 1);
  assert.equal(env.log.writes[0].label, "Annotate image");
  const empty = fakeEnv({ editor: true, scene: [] });
  await annotateRow(empty, { annotator: { run: async () => { throw new Error("no"); } } }).run({});
  assert.deepEqual(empty.log.toasts, ["Select an image first"]);
});

test("the row is available everywhere and still has a short sentence-case label and hint", () => {
  const row = annotateRow(fakeEnv());
  assert.equal(row.when, "any");
  assert.equal(row.label, "Annotate image");
  assert.ok(row.hint.length <= 60);
});

function fakeMenuApi() {
  const commands = new Map();
  return { commands, ui: { blockContextMenu: { addCommand: (c) => { commands.set(c.label, c); }, removeCommand: ({ label }) => { commands.delete(label); } } } };
}

test("the block menu shows Annotate image only on blocks with a picture and passes the right-clicked image", () => {
  const api = fakeMenuApi();
  const runs = [];
  let seen = { blockUid: "blockuid1", index: 2 };
  const off = installAnnotateMenu({ api, run: (a) => { runs.push(a); }, contextImage: () => seen });
  const cmd = api.commands.get(ANNOTATE_LABEL);
  assert.equal(cmd["display-conditional"]({ "block-string": "x ![a](https://f/1.png)" }), true);
  assert.equal(cmd["display-conditional"]({ "block-string": "no image" }), false);
  assert.equal(cmd["display-conditional"]({ "block-string": "`![a](https://f/1.png)`" }), false);
  assert.equal(cmd["display-conditional"](null), false);
  cmd.callback({ "block-uid": "blockuid1" });
  cmd.callback({ "block-uid": "other0001" });
  seen = null;
  cmd.callback({ "block-uid": "blockuid1" });
  assert.deepEqual(runs, [{ blockUid: "blockuid1", index: 2 }, { blockUid: "other0001", index: undefined }, { blockUid: "blockuid1", index: undefined }]);
  off();
  assert.equal(api.commands.size, 0);
});

test("the block menu does nothing without a menu API or a runner", () => {
  assert.equal(typeof installAnnotateMenu({ api: {}, run: () => {} }), "function");
  const api = fakeMenuApi();
  installAnnotateMenu({ api });
  assert.equal(api.commands.size, 0);
});

test("setup adds the menu and the badge listeners, rescans after a drawing closes, and removes all of it", () => {
  const api = fakeMenuApi();
  const listeners = [];
  const timers = [];
  const closeHandlers = [];
  const doc = {
    addEventListener: (t, f) => listeners.push([t, f]),
    removeEventListener: (t, f) => { const i = listeners.findIndex((l) => l[0] === t && l[1] === f); if (i >= 0) listeners.splice(i, 1); },
    querySelectorAll: () => [],
    body: { children: [] },
    defaultView: {},
  };
  let scans = 0;
  doc.querySelectorAll = () => { scans += 1; return []; };
  const env = {
    doc, host: { pullBlock: () => null, blockUidFromNode: () => null }, api, toast() {},
    win: { setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {} },
    editor: () => null,
    onEditorOpen: () => () => {},
    onEditorClose: (h) => { closeHandlers.push(h); return () => { closeHandlers.splice(closeHandlers.indexOf(h), 1); }; },
    plexus: () => null,
  };
  const cleanup = files.setup(env);
  assert.ok(api.commands.has(ANNOTATE_LABEL));
  assert.deepEqual(listeners.map((l) => l[0]).sort(), ["contextmenu", "pointerover"]);
  const after = scans;
  for (const h of [...closeHandlers]) h({ drawingUid: "u" });
  assert.equal(timers.length >= 1, true);
  timers.at(-1)();
  assert.ok(scans > after, "a scan ran after the drawing closed");
  cleanup();
  assert.equal(api.commands.size, 0);
  assert.equal(listeners.length, 0);
  assert.equal(closeHandlers.length, 0);
});

test("setup without a document or host adds no listeners and still cleans up", () => {
  const api = fakeMenuApi();
  const env = { doc: null, host: null, api, win: {}, onEditorOpen: () => () => {}, onEditorClose: () => () => {}, editor: () => null };
  const cleanup = files.setup(env);
  assert.ok(api.commands.has(ANNOTATE_LABEL));
  cleanup();
  assert.equal(api.commands.size, 0);
});
