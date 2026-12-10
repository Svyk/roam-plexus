import test from "node:test";
import assert from "node:assert/strict";
import { SETTING_IDS, createSettingsPanel, initializeSettings, readSettings } from "../src/settings.js";
import { readDefaults } from "../src/model/md-style.js";

const fakeApi = (init = {}) => {
  const store = { ...init };
  return { store, settings: { get: (id) => store[id], set: async (id, v) => { store[id] = v; } } };
};

test("mdImageDefaults: one hidden JSON setting, empty object by default, bad values read as empty", async () => {
  assert.equal(SETTING_IDS.mdImageDefaults, "md-image-defaults");
  assert.equal(readSettings(fakeApi()).mdImageDefaults, "{}");
  assert.equal(readDefaults(readSettings(fakeApi()).mdImageDefaults), null);
  for (const bad of ["{oops", "[1]", "3", null]) assert.equal(readSettings(fakeApi({ "md-image-defaults": bad })).mdImageDefaults, "{}");
  const good = JSON.stringify({ width: 640, look: { border: "card" } });
  assert.equal(readDefaults(readSettings(fakeApi({ "md-image-defaults": good })).mdImageDefaults).width, 640);
  const api = fakeApi();
  await initializeSettings(api);
  assert.equal(api.store["md-image-defaults"], "{}");
  assert.equal(createSettingsPanel().settings.some((x) => x.id === "md-image-defaults"), false);
});
