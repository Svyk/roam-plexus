import assert from "node:assert/strict";
import test from "node:test";

import { claimableTypes, dropMode, parseRoamDrop } from "../src/view/drop.js";

// A bullet dragged out of Roam's right sidebar carries the same Roam types as one from the main page: the block uid
// list, the parents-only list and the roam:// uri list. These payloads are shaped like that drag.
const sidebarDrag = (uid) => ({
  "text/plain": " ",
  "text/uri-list": `https://roamresearch.com/#/app/Graph/page/${uid}`,
  "roam/roam-uri-list": `roam://#/app/Graph/page/${uid}`,
  "roam/block-uid-list": uid,
  "roam/block-uid-list-only-parents": uid,
});
const dt = (data) => ({ types: Object.keys(data), getData: (t) => data[t] ?? "" });

test("a sidebar bullet drag is claimed and becomes one block embed, Alt a link, Shift a label", async () => {
  const data = sidebarDrag("sideblk01");
  assert.equal(claimableTypes(Object.keys(data)), true);
  const got = await parseRoamDrop(dt(data), { resolve: async (uid) => (uid === "sideblk01" ? { kind: "block" } : null) });
  assert.deepEqual(got, { items: [{ kind: "block", uid: "sideblk01", ref: "((sideblk01))" }], excluded: 0 });
  assert.equal(dropMode({}), "embed");
  assert.equal(dropMode({ altKey: true }), "link");
  assert.equal(dropMode({ shiftKey: true }), "label");
});

test("a sidebar bullet with only the uri list still lands as a block; a page uid becomes a page embed", async () => {
  const data = sidebarDrag("sidepage1");
  delete data["roam/block-uid-list"];
  delete data["roam/block-uid-list-only-parents"];
  data["roam/block-uid-list"] = "";
  const got = await parseRoamDrop(dt(data), { resolve: async () => ({ kind: "page", title: "Seeds" }) });
  assert.deepEqual(got.items, [{ kind: "page", title: "Seeds", ref: "[[Seeds]]" }]);
});
