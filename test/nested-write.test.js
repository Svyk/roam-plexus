import assert from "node:assert/strict";
import test from "node:test";

import { buildSceneProps, createNestedWriter, propsStyle } from "../src/host/nested-write.js";

const el = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false, ...extra });

test("propsStyle follows the key style of a saved drawing and defaults to the colon style", () => {
  assert.equal(propsStyle(null).prefix, ":excalidraw/");
  assert.equal(propsStyle({}).prefix, ":excalidraw/");
  assert.equal(propsStyle({ ":excalidraw/elements-json": "[]" }).prefix, ":excalidraw/");
  assert.equal(propsStyle({ "excalidraw/elements-json": "[]" }).prefix, "excalidraw/");
  assert.equal(propsStyle({ "elements-json": "[]" }).prefix, "");
});

test("buildSceneProps writes elements and state as JSON strings, keeps the version, and never mutates its inputs", () => {
  const parent = { "excalidraw/elements-json": "[]", "excalidraw/state-json": "{}", "excalidraw/version": 2, "excalidraw/instance-id": "old", other: 1 };
  const frozen = JSON.stringify(parent);
  const elements = [el("a"), null, el("b")];
  const props = buildSceneProps({ elements, appState: { viewBackgroundColor: "#fff" }, parentProps: parent, instanceId: "new" });
  assert.deepEqual(JSON.parse(props["excalidraw/elements-json"]).map((e) => e.id), ["a", "b"]);
  assert.deepEqual(JSON.parse(props["excalidraw/state-json"]), { viewBackgroundColor: "#fff" });
  assert.equal(props["excalidraw/version"], 2);
  assert.equal(props["excalidraw/instance-id"], "new");
  assert.equal("other" in props, false);
  assert.equal(JSON.stringify(parent), frozen);
  const bare = buildSceneProps({ elements: [el("a")] });
  assert.deepEqual(Object.keys(bare).sort(), [":excalidraw/elements-json", ":excalidraw/state-json"]);
  assert.equal(buildSceneProps({}) [":excalidraw/elements-json"], "[]");
});

function fakeApi({ readBack = true, throws = false } = {}) {
  const saved = new Map();
  const updates = [];
  const api = { data: { block: { update: async (spec) => { if (throws) throw new Error("rejected"); updates.push(spec); if (readBack) saved.set(spec.block.uid, spec.block.props); } } } };
  const host = { pullBlock: (uid) => (saved.has(uid) ? { uid, props: saved.get(uid) } : uid === "parent001" ? { uid, props: { ":excalidraw/elements-json": "[]" } } : { uid, props: null }) };
  return { api, host, updates };
}

test("write sends one update with the props and resolves after the block reads back", async () => {
  const { api, host, updates } = fakeApi();
  const writer = createNestedWriter({ api, host, sleep: async () => {}, instanceId: () => "inst" });
  const ok = await writer.write("child0001", { elements: [el("a"), el("gone", { isDeleted: true }), el("b")], appState: {}, parentUid: "parent001" });
  assert.equal(ok, true);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].block.uid, "child0001");
  assert.deepEqual(JSON.parse(updates[0].block.props[":excalidraw/elements-json"]).map((e) => e.id), ["a", "b"]);
});

test("write throws when the update is rejected, when the block never reads back, or with nothing to write", async () => {
  const rejected = fakeApi({ throws: true });
  await assert.rejects(createNestedWriter({ api: rejected.api, host: rejected.host, sleep: async () => {} }).write("c", { elements: [el("a")] }), /rejected/);
  const lost = fakeApi({ readBack: false });
  await assert.rejects(createNestedWriter({ api: lost.api, host: lost.host, sleep: async () => {} }).write("c", { elements: [el("a")] }), /did not save/);
  const empty = fakeApi();
  await assert.rejects(createNestedWriter({ api: empty.api, host: empty.host, sleep: async () => {} }).write("c", { elements: [] }), /nothing to write/);
  assert.equal(empty.updates.length, 0);
  await assert.rejects(createNestedWriter({ api: {}, host: empty.host }).write("c", { elements: [el("a")] }), /cannot write/);
});

test("write checks the live count, so a block that kept a different scene is a failure", async () => {
  const api = { data: { block: { update: async () => {} } } };
  const host = { pullBlock: () => ({ props: { ":excalidraw/elements-json": JSON.stringify([el("a")]) } }) };
  await assert.rejects(createNestedWriter({ api, host, sleep: async () => {} }).write("c", { elements: [el("a"), el("b")] }), /did not save/);
});
