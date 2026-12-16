import assert from "node:assert/strict";
import test from "node:test";

import { createMarginRoam } from "../src/host/margin-roam.js";

function fakeApi(raw = {}) {
  const calls = [];
  let n = 0;
  const api = {
    graph: { name: "g" },
    util: { generateUID: () => `uid${String(++n).padStart(6, "0")}` },
    data: {
      pull: (pattern, [, uid]) => { calls.push(["pull", uid, pattern]); return raw[uid] ?? null; },
      q: (query) => { calls.push(["q", query]); return query.includes(":attr/proxy") ? [["Hidden"], ["Tucked"]] : []; },
      block: {
        create: async (spec) => { calls.push(["create", spec]); },
        update: async (spec) => { calls.push(["update", spec]); },
        delete: async (spec) => { calls.push(["delete", spec]); },
      },
    },
  };
  return { api, calls };
}

test("noteTree gives the core's shape, children sorted by order, six levels pulled", () => {
  const { api, calls } = fakeApi({
    note00001: {
      ":block/uid": "note00001", ":block/string": "A note on bridges",
      ":block/children": [
        { ":block/uid": "b", ":block/string": "second:: ((hl2))", ":block/order": 1 },
        { ":block/uid": "a", ":block/string": "see also::", ":block/order": 0, ":block/children": [{ ":block/uid": "c", ":block/string": "((hl1))", ":block/order": 0 }] },
      ],
    },
  });
  const roam = createMarginRoam(api);
  const tree = roam.noteTree("note00001");
  assert.deepEqual(tree, {
    uid: "note00001", string: "A note on bridges", order: 0,
    children: [
      { uid: "a", string: "see also::", order: 0, children: [{ uid: "c", string: "((hl1))", order: 0, children: [] }] },
      { uid: "b", string: "second:: ((hl2))", order: 1, children: [] },
    ],
  });
  assert.equal((calls[0][2].match(/:block\/children/g) ?? []).length, 6);
  assert.equal(roam.noteTree("missing01"), null);
  assert.deepEqual(roam.passThrough(), ["Hidden", "Tucked"]);
});

test("run writes the ops in order: create, update, delete", async () => {
  const { api, calls } = fakeApi();
  const roam = createMarginRoam(api);
  await roam.run([
    { op: "create", uid: "n1", parent: "note00001", order: "last", string: "about:: ((hl1))" },
    { op: "update", uid: "x1", string: "supports:: ((hl2))" },
    { op: "delete", uid: "x2" },
  ]);
  assert.deepEqual(calls.filter((c) => c[0] !== "pull").map((c) => [c[0], c[1]]), [
    ["create", { location: { "parent-uid": "note00001", order: "last" }, block: { uid: "n1", string: "about:: ((hl1))" } }],
    ["update", { block: { uid: "x1", string: "supports:: ((hl2))" } }],
    ["delete", { block: { uid: "x2" } }],
  ]);
});

test("notesBlock reuses the drawing's Notes block and makes one only when there is none", async () => {
  const withNotes = fakeApi({ drawing01: { ":block/children": [{ ":block/uid": "notes0001", ":block/string": "Notes" }] } });
  assert.equal(await createMarginRoam(withNotes.api).notesBlock("drawing01"), "notes0001");
  assert.equal(withNotes.calls.filter((c) => c[0] === "create").length, 0);
  const bare = fakeApi({ drawing01: { ":block/children": [] } });
  const uid = await createMarginRoam(bare.api).notesBlock("drawing01");
  assert.deepEqual(bare.calls.filter((c) => c[0] === "create").map((c) => c[1]), [{ location: { "parent-uid": "drawing01", order: "last" }, block: { uid, string: "Notes" } }]);
  const made = await createMarginRoam(bare.api).createBlock("notes0001", "A note", "given0001");
  assert.equal(made, "given0001");
});
