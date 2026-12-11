import test from "node:test";
import assert from "node:assert/strict";
import { SETTING_IDS, createSettingsPanel, initializeSettings, readSettings } from "../src/settings.js";

const fakeApi = (init = {}) => {
  const store = { ...init };
  return { store, settings: { get: (id) => store[id], set: async (id, v) => { store[id] = v; } } };
};

test("toolsDock setting: id, default auto, three values, anything else falls back to auto", async () => {
  assert.equal(SETTING_IDS.toolsDock, "tools-dock");
  assert.equal(readSettings(fakeApi()).toolsDock, "auto");
  for (const v of ["auto", "always", "off"]) assert.equal(readSettings(fakeApi({ "tools-dock": v })).toolsDock, v);
  assert.equal(readSettings(fakeApi({ "tools-dock": "sometimes" })).toolsDock, "auto");
  const api = fakeApi();
  await initializeSettings(api);
  assert.equal(api.store["tools-dock"], "auto");
});

test("toolsDock has a Depot row with three items, next to the selection bar row", () => {
  const items = createSettingsPanel().settings;
  const at = items.findIndex((x) => x.id === "tools-dock");
  assert.ok(at > 0);
  assert.equal(items[at - 1].id, "selection-bar");
  assert.deepEqual(items[at].action.items, ["auto", "always", "off"]);
  assert.equal(new Set(items.map((x) => x.id)).size, items.length);
});

test("toolbar labels: a stored default of icons switches to under once, a later icons choice sticks", async () => {
  const api = fakeApi({ "toolbar-labels": "icons" });
  await initializeSettings(api);
  assert.equal(api.store["toolbar-labels"], "under");
  api.store["toolbar-labels"] = "icons";
  await initializeSettings(api);
  assert.equal(api.store["toolbar-labels"], "icons");
  const fresh = fakeApi();
  await initializeSettings(fresh);
  assert.equal(fresh.store["toolbar-labels"], "under");
  const names = fakeApi({ "toolbar-labels": "names" });
  await initializeSettings(names);
  assert.equal(names.store["toolbar-labels"], "names");
});
