import assert from "node:assert/strict";
import test from "node:test";

import {
  createPlexusExtensionTools,
  EXTENSION_TOOLS_KEY,
  installPlexusExtensionTools,
} from "../src/extension-tools.js";
import { serializeRegion } from "../src/model/region.js";

test("Plexus extension tools list and inspect Excalidraw regions read-only", () => {
  const regionStr = serializeRegion({
    kind: "area",
    drawingUid: "draw12345",
    ids: ["el1", "el2"],
    pad: 16,
    caption: "Architecture box",
  });
  const host = {
    allRegionBlocks: () => [{ uid: "reg-1", containerUid: "cont-1", string: regionStr }],
    pullBlock: (uid) => {
      if (uid === "reg-1") return { uid: "reg-1", string: regionStr };
      if (uid === "bad-reg") return { uid: "bad-reg", string: "{{[[plexus-region]]: k=area}}" };
      return null;
    },
  };
  const publicApi = {
    regionsOf: (drawingUid) => (drawingUid === "draw-1" ? [{ uid: "reg-1", kind: "area", caption: "Architecture box", label: "Architecture box" }] : []),
  };
  const api = {
    data: {
      pull: () => ({ ":block/uid": "reg-1", ":block/_refs": [{ ":block/uid": "ref-1" }] }),
    },
  };

  const reg = createPlexusExtensionTools({ host, publicApi, api });
  const tools = Object.fromEntries(reg.tools.map((t) => [t.name, t]));
  assert.equal(tools.px_list_regions.readOnly, true);
  assert.equal(tools.px_get_region.readOnly, true);

  const all = tools.px_list_regions.execute({});
  assert.equal(all.ok, true);
  assert.equal(all.count, 1);
  assert.equal(all.regions[0].caption, "Architecture box");

  const scoped = tools.px_list_regions.execute({ drawing_uid: "draw-1" });
  assert.equal(scoped.count, 1);

  const detail = tools.px_get_region.execute({ uid: "reg-1" });
  assert.equal(detail.ok, true);
  assert.deepEqual(detail.backlinkUids, ["ref-1"]);

  assert.equal(tools.px_get_region.execute({ uid: "missing" }).ok, false);
  assert.equal(tools.px_get_region.execute({ uid: "bad-reg" }).ok, false);

  const win = {};
  const remove = installPlexusExtensionTools(win, reg);
  assert.equal(win.RoamExtensionTools[EXTENSION_TOOLS_KEY], reg);
  remove();
  assert.equal(win.RoamExtensionTools[EXTENSION_TOOLS_KEY], undefined);
});

test("Plexus extension tools carry Tool Hub description, guide, keywords and examples", () => {
  const reg = createPlexusExtensionTools({});
  assert.ok(reg.description.length > 0 && reg.description.length <= 220);
  assert.match(reg.description, /^Read and change Plexus Excalidraw drawings/);
  assert.ok(reg.guide.length > 0 && reg.guide.length <= 900, `guide is ${reg.guide.length} chars`);
  for (const tool of reg.tools) assert.ok(reg.guide.includes(tool.name), `guide names ${tool.name}`);
  assert.match(reg.guide, /expectedRevision/);
  assert.match(reg.guide, /not Plexus Diagram/);
  for (const list of [reg.keywords, reg.examples]) {
    assert.ok(Array.isArray(list) && list.length > 0);
    assert.equal(new Set(list).size, list.length, "no duplicates");
  }
  assert.ok(reg.keywords.length <= 24);
  for (const keyword of reg.keywords) assert.ok(keyword === keyword.toLowerCase() && keyword.length <= 48, keyword);
  for (const word of ["plexus", "excalidraw", "drawing", "sketch", "region", "regions", "canvas", "selection"]) assert.ok(reg.keywords.includes(word), word);
  assert.ok(reg.examples.length <= 12);
  for (const example of reg.examples) assert.ok(example.length <= 120, example);
});

test("Plexus extension tools: region tools first, then the agent drawing tools", () => {
  const reg = createPlexusExtensionTools({});
  assert.deepEqual(reg.tools.map((t) => t.name), [
    "px_list_regions", "px_get_region", "px_list_drawings", "px_read_scene", "px_describe", "px_revision", "px_apply",
    "px_get_selection", "px_list_commands", "px_run_command", "px_export_image",
    "px_status", "px_create_drawing", "px_draw_graph", "px_mindmap", "px_check_layout", "px_inspect_library", "px_guide",
    "px_open_drawing", "px_find_icons", "px_result", "px_shape_requests", "px_library_add", "px_look", "px_send_region", "px_render_ref",
  ]);
  assert.equal(new Set(reg.tools.map((t) => t.name)).size, reg.tools.length);
});
