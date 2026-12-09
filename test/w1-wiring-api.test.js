import assert from "node:assert/strict";
import test from "node:test";

import { createPublicApi } from "../src/api.js";
import { createPlexusExtensionTools } from "../src/extension-tools.js";

const drawingHost = { graphName: () => "g", pullBlock: () => ({ string: "{{[[excalidraw]]}}" }) };

function modeFixture(state = {}) {
  const app = {
    state: { viewModeEnabled: false, zenModeEnabled: false, ...state },
    updates: [],
    updateScene(u) { this.updates.push(u); Object.assign(this.state, u.appState); },
    onChangeEmitter: { on: () => () => {} },
    getSceneElementsIncludingDeleted: () => [],
    getFiles: () => ({}),
  };
  const opens = [];
  const scenes = {
    sceneOf: () => null, activeApp: () => app, activeUid: () => null, ready: async () => true, sceneFor: () => ({ ok: true }), onDispose: () => () => {},
  };
  const api = createPublicApi({ host: drawingHost, actions: {}, version: "0.36.0", scenes, openDrawing: async (uid) => { opens.push(uid); return { app }; } });
  return { api, app, opens };
}

test("whenOpen mode: a bad value rejects before the drawing opens", async () => {
  const { api, opens } = modeFixture();
  await assert.rejects(() => api.whenOpen("d1", { mode: "sideways" }), /mode must be one of edit, view, zen/);
  assert.equal(opens.length, 0);
});

test("whenOpen mode: view and zen are applied once the scene is ready, edit and no mode leave a normal drawing alone", async () => {
  const view = modeFixture();
  await view.api.whenOpen("d1", { mode: "view" });
  assert.equal(view.app.state.viewModeEnabled, true);
  const zen = modeFixture();
  await zen.api.whenOpen("d1", { mode: "zen" });
  assert.deepEqual([zen.app.state.viewModeEnabled, zen.app.state.zenModeEnabled], [false, true]);
  const edit = modeFixture();
  await edit.api.whenOpen("d1", { mode: "edit" });
  assert.equal(edit.app.updates.length, 0);
  const none = modeFixture({ viewModeEnabled: true });
  await none.api.whenOpen("d1");
  assert.equal(none.app.updates.length, 0);
});

test("panel.registerTab validates, replaces a tab with the same id and clears tabs when Plexus unloads", () => {
  let dispose = null;
  const scenes = { onDispose: (fn) => { dispose = fn; return () => {}; } };
  const api = createPublicApi({ host: drawingHost, actions: {}, version: "0.36.0", scenes });
  assert.throws(() => api.panel.registerTab({ title: "x", render() {} }), /id/);
  assert.throws(() => api.panel.registerTab({ id: "a", render() {} }), /title/);
  assert.throws(() => api.panel.registerTab({ id: "a", title: "A" }), /render/);
  const remove = api.panel.registerTab({ id: "a", title: "A", render() {} });
  assert.equal(typeof remove, "function");
  assert.doesNotThrow(() => remove());
  assert.doesNotThrow(() => remove());
  api.panel.registerTab({ id: "b", title: "B", render() {} });
  assert.doesNotThrow(() => dispose());
  assert.equal(api.panel.isOpen(), false);
  assert.throws(() => api.panel.open(""), /tab id/);
});

test("createPlexusExtensionTools: a scripted run cannot open a drawing screen", async () => {
  const tool = createPlexusExtensionTools({
    host: drawingHost,
    publicApi: { whenOpen: async () => { throw new Error("must not open"); }, isAvailable: () => true },
    scenes: { activeApp: () => null, activeUid: () => null },
    isScripted: () => true,
  }).tools.find((t) => t.name === "px_open_drawing");
  const out = await tool.execute({ uid: "draw00002" });
  assert.deepEqual([out.ok, out.code], [false, "NEEDS_PERSON"]);
});
