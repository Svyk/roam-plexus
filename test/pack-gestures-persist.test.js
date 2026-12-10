import assert from "node:assert/strict";
import test from "node:test";

import * as gestures from "../src/packs/gestures.js";
import { gestureKeysOf, zoomStepOf } from "../src/settings.js";
import { parseGestureKeys, parseStep } from "../src/model/gesture-keys.js";

function stub({ answer, setSetting, settings = {} } = {}) {
  const toasts = [];
  const env = { settings: () => settings, form: async () => answer, toast: (m) => toasts.push(m) };
  if (setSetting !== undefined) env.setSetting = setSetting;
  const row = (id) => gestures.commands(env).find((r) => r.id === id);
  return { env, toasts, row };
}

test("Wheel zoom step stores the value when the host can", async () => {
  const writes = [];
  const s = stub({ answer: { step: 15 }, setSetting: async (id, value) => { writes.push([id, value]); return true; } });
  await s.row("wheel-step").run();
  assert.deepEqual(writes, [["zoomStep", "15"]]);
  assert.equal(zoomStepOf(writes[0][1]), "15");
  assert.equal(parseStep(writes[0][1]), 15);
  assert.deepEqual(s.toasts, ["Zoom step: 15%"]);
});

test("Wheel zoom step keeps the session value when the write is refused or missing", async () => {
  for (const setSetting of [undefined, () => false, async () => false, async () => { throw new Error("no"); }]) {
    const s = stub({ answer: { step: 20 }, setSetting });
    await s.row("wheel-step").run();
    assert.deepEqual(s.toasts, ["Zoom step: 20%"]);
  }
});

test("Gesture keys stores all three keys as JSON the settings reader accepts", async () => {
  const writes = [];
  const s = stub({ answer: { find: false, wrap: true, autoresize: false }, setSetting: (id, value) => { writes.push([id, value]); return true; } });
  await s.row("gesture-keys").run();
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0], "gestureKeys");
  assert.deepEqual(parseGestureKeys(gestureKeysOf(writes[0][1])), { find: false, wrap: true, autoresize: false });
  assert.deepEqual(s.toasts, ["Gesture keys updated"]);
});

test("Gesture keys without a writer keeps the session choice", async () => {
  const s = stub({ answer: { find: true, wrap: true, autoresize: true } });
  await s.row("gesture-keys").run();
  assert.deepEqual(s.toasts, ["Gesture keys updated"]);
});
