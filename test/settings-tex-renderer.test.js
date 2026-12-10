import test from "node:test";
import assert from "node:assert/strict";
import { SETTING_IDS, createSettingsPanel, initializeSettings, readSettings } from "../src/settings.js";

const fakeApi = (init = {}) => {
  const store = { ...init };
  return { store, settings: { get: (id) => store[id], set: async (id, v) => { store[id] = v; } } };
};

test("texRenderer setting: id, default roam, two values, anything else falls back to roam", async () => {
  assert.equal(SETTING_IDS.texRenderer, "tex-renderer");
  assert.equal(readSettings(fakeApi()).texRenderer, "roam");
  for (const v of ["roam", "extras"]) assert.equal(readSettings(fakeApi({ "tex-renderer": v })).texRenderer, v);
  assert.equal(readSettings(fakeApi({ "tex-renderer": "mathjax" })).texRenderer, "roam");
  const api = fakeApi();
  await initializeSettings(api);
  assert.equal(api.store["tex-renderer"], "roam");
});

test("texRenderer has a Depot row named Formula renderer with the two choices", () => {
  const items = createSettingsPanel().settings;
  const row = items.find((x) => x.id === "tex-renderer");
  assert.equal(row.name, "Formula renderer");
  assert.deepEqual(row.action, { type: "select", items: ["roam", "extras"] });
  assert.match(row.description, /^roam: Roam's own KaTeX, no extra extension\. extras: Plexus Extras \(MathJax, preamble\) when it is installed\.$/);
  assert.equal(new Set(items.map((x) => x.id)).size, items.length);
});
