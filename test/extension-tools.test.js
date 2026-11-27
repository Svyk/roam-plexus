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
