import assert from "node:assert/strict";
import test from "node:test";

import { GATE_ITEMS, createGate, itemFromMode, modeFromItem } from "../extras/src/gate.js";

function clock(start = 1_000_000) {
  let t = start;
  const timers = new Map();
  let next = 1;
  return {
    now: () => t,
    setTimer: (fn, ms) => { const id = next++; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimer: (id) => { timers.delete(id); },
    advance(ms) {
      t += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= t) { timers.delete(id); timer.fn(); }
      }
    },
    pending: () => timers.size,
  };
}

function gateWith(stored = {}, extra = {}) {
  const c = clock();
  const writes = [];
  const expired = [];
  let store = { ...stored };
  const gate = createGate({
    read: () => store,
    write: (v) => { writes.push(v); store = { ...v }; },
    onExpire: () => expired.push(c.now()),
    now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer,
    ...extra,
  }).init();
  return { gate, c, writes, expired, store: () => store };
}

test("settings items map to modes and back; unknown values mean ask", () => {
  assert.deepEqual(GATE_ITEMS, ["Off", "Ask each time", "Allow for 30 minutes", "Always"]);
  assert.equal(modeFromItem("Off"), "off");
  assert.equal(modeFromItem("Allow for 30 minutes"), "minutes");
  assert.equal(modeFromItem("Always"), "always");
  assert.equal(modeFromItem(undefined), "ask");
  assert.equal(modeFromItem("nonsense"), "ask");
  assert.equal(itemFromMode("always"), "Always");
  assert.equal(itemFromMode("bogus"), "Off");
});

test("a fresh gate asks and is not active", () => {
  const { gate } = gateWith();
  assert.equal(gate.mode(), "ask");
  assert.equal(gate.isActive(), false);
  assert.equal(gate.label(), "Asks each time");
});

test("enable for minutes: active, label counts down, expires with one notice and goes back to asking", () => {
  const { gate, c, writes, expired } = gateWith();
  gate.enable("minutes", 30);
  assert.equal(gate.isActive(), true);
  assert.equal(gate.mode(), "minutes");
  assert.equal(writes.at(-1).until, c.now() + 30 * 60000);
  assert.equal(gate.label(), "On for 30 more minutes");
  c.advance(6 * 60000);
  assert.equal(gate.label(), "On for 24 more minutes");
  c.advance(23 * 60000 + 30000);
  assert.equal(gate.label(), "On for 1 more minute");
  c.advance(30000);
  assert.equal(gate.isActive(), false);
  assert.equal(gate.mode(), "ask");
  assert.equal(expired.length, 1);
  assert.deepEqual(writes.at(-1), { mode: "ask", until: 0 });
  assert.equal(c.pending(), 0);
});

test("enable for this session is memory only; permanent is stored", () => {
  const { gate, writes } = gateWith();
  gate.enable("session");
  assert.equal(gate.isActive(), true);
  assert.equal(gate.label(), "On for this session");
  assert.equal(writes.length, 0);
  gate.enable("permanent");
  assert.equal(gate.mode(), "always");
  assert.equal(gate.label(), "Always on");
  assert.deepEqual(writes.at(-1), { mode: "always", until: 0 });
  assert.equal(gate.enable("weird"), false);
});

test("disable clears timers, the session approval and stores off", () => {
  const { gate, c, writes } = gateWith();
  gate.enable("session");
  gate.enable("minutes", 10);
  gate.disable();
  assert.equal(gate.isActive(), false);
  assert.equal(gate.label(), "Off");
  assert.deepEqual(writes.at(-1), { mode: "off", until: 0 });
  assert.equal(c.pending(), 0);
});

test("init resumes a 30-minute window that is still running and ends a stale one quietly", () => {
  const c = clock();
  const live = createGate({ read: () => ({ mode: "minutes", until: c.now() + 5 * 60000 }), now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer }).init();
  assert.equal(live.isActive(), true);
  assert.equal(c.pending(), 1);
  const expired = [];
  const stale = gateWith({ mode: "minutes", until: 1 }, { onExpire: () => expired.push(1) });
  assert.equal(stale.gate.mode(), "ask");
  assert.equal(stale.gate.isActive(), false);
  assert.equal(expired.length, 0);
  assert.deepEqual(stale.store(), { mode: "ask", until: 0 });
});

test("setMode follows the settings panel; ask clears a session approval", () => {
  const { gate } = gateWith();
  gate.setMode("always");
  assert.equal(gate.mode(), "always");
  gate.enable("session");
  gate.setMode("ask");
  assert.equal(gate.isActive(), false);
  gate.setMode("minutes");
  assert.equal(gate.isActive(), true);
  gate.setMode("off");
  assert.equal(gate.mode(), "off");
});

test("minutes are clamped and a bad number means 30; dispose stops the timer", () => {
  const { gate, c, writes } = gateWith();
  gate.enable("minutes", -5);
  assert.equal(writes.at(-1).until, c.now() + 30 * 60000);
  gate.enable("minutes", 1e9);
  assert.equal(writes.at(-1).until, c.now() + 24 * 60 * 60000);
  gate.dispose();
  assert.equal(c.pending(), 0);
});

test("a store that throws does not break the gate", () => {
  const gate = createGate({ read: () => { throw new Error("no"); }, write: () => { throw new Error("no"); } }).init();
  assert.equal(gate.mode(), "ask");
  assert.equal(gate.enable("permanent"), true);
  assert.equal(gate.isActive(), true);
  gate.dispose();
});
