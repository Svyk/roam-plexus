import assert from "node:assert/strict";
import test from "node:test";

import { createPackEnv } from "../src/packs/env.js";
import { createSelectionActions, defaultSelectionActions } from "../src/model/selection-actions.js";
import { createPublicApi, uninstallPublicApi } from "../src/api.js";
import { METHODS, listMethods } from "../src/model/api-docs.js";

const base = (extra = {}) => createPackEnv({ doc: {}, native: { activeEditor: () => null, selectedElementIds: () => [] }, toaster: { show() {} }, ...extra });

test("setSetting maps the settings key to the stored id, accepts a stored id, and resolves true", async () => {
  const writes = [];
  const env = base({ setSetting: async (id, value) => { writes.push([id, value]); } });
  assert.equal(await env.setSetting("toolbarPins", '["a"]'), true);
  assert.equal(await env.setSetting("selection-bar", false), true);
  assert.equal(await env.setSetting("toolsDock", "always"), true);
  assert.deepEqual(writes, [["toolbar-pins", '["a"]'], ["selection-bar", false], ["tools-dock", "always"]]);
});

test("setSetting with no writer or an unknown id does nothing and says false", async () => {
  const none = base();
  assert.equal(await none.setSetting("toolbarPins", "[]"), false);
  const writes = [];
  const env = base({ setSetting: async (id, value) => { writes.push([id, value]); } });
  assert.equal(await env.setSetting("noSuchThing", 1), false);
  assert.deepEqual(writes, []);
});

test("setSetting says false when the write throws, and tells listeners only after a good write", async () => {
  const seen = [];
  const warn = console.warn;
  console.warn = () => {};
  try {
    let fail = true;
    const env = base({ setSetting: async () => { if (fail) throw new Error("no"); } });
    const off = env.onSettingChange((id, value) => seen.push([id, value]));
    assert.equal(await env.setSetting("toolbarPins", "[]"), false);
    assert.deepEqual(seen, []);
    fail = false;
    assert.equal(await env.setSetting("toolbarPins", '["x"]'), true);
    assert.deepEqual(seen, [["toolbarPins", '["x"]']]);
    off();
    await env.setSetting("toolbarPins", "[]");
    assert.equal(seen.length, 1);
    assert.equal(typeof env.onSettingChange(null), "function");
  } finally { console.warn = warn; }
});

test("commands() gives the injected rows, a copy-safe empty list otherwise, and never throws", () => {
  const rows = [{ id: "a", label: "A", run() {} }];
  assert.deepEqual(base({ getCommands: () => rows }).commands(), rows);
  assert.deepEqual(base().commands(), []);
  assert.deepEqual(base({ getCommands: () => { throw new Error("late"); } }).commands(), []);
  assert.deepEqual(base({ getCommands: () => "nope" }).commands(), []);
});

test("openCommands is present only when the host injected it, and a throw does not escape", () => {
  assert.equal(base().openCommands, undefined);
  let opened = 0;
  const env = base({ openCommands: () => { opened += 1; } });
  env.openCommands();
  assert.equal(opened, 1);
  const warn = console.warn;
  console.warn = () => {};
  try { assert.doesNotThrow(() => base({ openCommands: () => { throw new Error("x"); } }).openCommands()); } finally { console.warn = warn; }
});

test("selectionActions: add returns a remover, list calls every provider in order and skips a bad one", () => {
  const registry = createSelectionActions({ warn() {} });
  const env = base({ selectionActions: registry });
  const ctx = { selection: { open: true, count: 1, byType: { text: 1 } }, elements: [{ id: "t" }], editor: {} };
  const seen = [];
  const off1 = env.selectionActions.add((c) => { seen.push(c); return [{ id: "one", label: "One", run() {} }]; });
  env.selectionActions.add(() => { throw new Error("boom"); });
  env.selectionActions.add(() => [{ id: "two", label: "Two", run() {} }, { id: 3 }, null, { id: "no-run", label: "x" }]);
  env.selectionActions.add(() => undefined);
  const listed = env.selectionActions.list(ctx);
  assert.deepEqual(listed.map((a) => a.id), ["one", "two"]);
  assert.equal(seen[0], ctx);
  off1();
  assert.deepEqual(env.selectionActions.list(ctx).map((a) => a.id), ["two"]);
  assert.throws(() => env.selectionActions.add("no"), /provider must be a function/);
  env.selectionActions.clear();
  assert.deepEqual(env.selectionActions.list(ctx), []);
});

test("the pack env and the public API share one provider registry, and unloading the API clears it", () => {
  defaultSelectionActions.clear();
  const env = base();
  const api = createPublicApi({ win: {} });
  const off = api.selectionActions.add(() => [{ id: "from-api", label: "From API", run() {} }]);
  assert.deepEqual(env.selectionActions.list({}).map((a) => a.id), ["from-api"]);
  off();
  assert.deepEqual(env.selectionActions.list({}), []);
  api.selectionActions.add(() => [{ id: "again", label: "Again", run() {} }]);
  uninstallPublicApi(api, { win: { dispatchEvent() {} }, CustomEventCtor: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } } });
  assert.deepEqual(env.selectionActions.list({}), []);
  assert.throws(() => api.selectionActions.add(1), /provider must be a function/);
});

test("the API table lists selectionActions.add in its own group, with a description and one function argument", () => {
  assert.ok(METHODS["selectionActions.add"].description.length > 8);
  assert.equal(METHODS["selectionActions.add"].args, "provider:function");
  const listed = listMethods();
  assert.deepEqual(listed.selectionActions.map((m) => m.name), ["selectionActions.add"]);
  const api = createPublicApi({ win: {} });
  assert.deepEqual(api.validate("call", { method: "selectionActions.add", args: [() => {}] }).ok, true);
  assert.equal(api.validate("call", { method: "selectionActions.add", args: [] }).ok, false);
  assert.equal(api.validate("apiVersion", 10).ok, true);
});
