import assert from "node:assert/strict";
import test from "node:test";

import { createTagLinks, tagLinkUid } from "../src/host/tag-links.js";

function fakeApi(blocks = {}) {
  const calls = [];
  return {
    calls, blocks,
    graph: { name: "g" },
    data: {
      pull: (_sel, [, uid]) => (blocks[uid] ? { ":block/uid": uid, ":block/string": blocks[uid] } : null),
      block: {
        create: async ({ location, block }) => { calls.push(["create", location["parent-uid"], block.uid]); blocks[block.uid] = block.string; },
        update: async ({ block }) => { calls.push(["update", block.uid]); blocks[block.uid] = block.string; },
        delete: async ({ block }) => { calls.push(["delete", block.uid]); delete blocks[block.uid]; },
      },
    },
  };
}
const direct = async (_n, fn) => ({ acquired: true, value: await fn() });

test("creates the attribute block under the drawing block, then reports same, updated and removed", async () => {
  const api = fakeApi({ drawing1: "{{[[excalidraw]]}}" });
  const t = createTagLinks({ api, withLockFn: direct });
  const uid = tagLinkUid("drawing1");
  assert.deepEqual(await t.sync("drawing1", ["Pump"]), { action: "created", uid });
  assert.equal(api.blocks[uid], "Plexus tags:: [[Pump]]");
  assert.equal((await t.sync("drawing1", ["Pump"])).action, "same");
  assert.equal((await t.sync("drawing1", ["Pump", "Seal"])).action, "updated");
  assert.equal(api.blocks[uid], "Plexus tags:: [[Pump]] [[Seal]]");
  assert.equal((await t.sync("drawing1", [])).action, "removed");
  assert.equal(api.blocks[uid], undefined);
  assert.equal((await t.sync("drawing1", [])).action, "same");
});

test("a block the user rewrote is never touched", async () => {
  const uid = tagLinkUid("d");
  const api = fakeApi({ d: "x", [uid]: "my own words" });
  const t = createTagLinks({ api, withLockFn: direct });
  assert.equal((await t.sync("d", ["A"])).action, "skipped");
  assert.equal((await t.sync("d", [])).action, "skipped");
  assert.deepEqual(api.calls, []);
});

test("a missing drawing block, no uid, or a lock that was not acquired skips without writing", async () => {
  const api = fakeApi({});
  const t = createTagLinks({ api, withLockFn: direct });
  assert.equal((await t.sync("gone", ["A"])).action, "skipped");
  assert.equal((await t.sync(null, ["A"])).action, "skipped");
  const busy = createTagLinks({ api: fakeApi({ d: "x" }), withLockFn: async () => ({ acquired: false }) });
  assert.equal((await busy.sync("d", ["A"])).action, "skipped");
  assert.deepEqual(api.calls, []);
});

test("the block uid is stable per drawing", () => {
  assert.equal(tagLinkUid("abc"), tagLinkUid("abc"));
  assert.notEqual(tagLinkUid("abc"), tagLinkUid("abd"));
});
