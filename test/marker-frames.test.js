import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { countFrames, isMarkerFrame, markersShownBySetting } from "../src/model/marker-frames.js";
import * as modes from "../src/packs/modes.js";

const frame = (id, order, extra = {}) => ({ ...baseElement(id, "frame", 0, 0, 100, 60), customData: order == null ? undefined : { plexus: { order } }, ...extra });

test("a marker frame is a live frame with a numeric order", () => {
  assert.equal(isMarkerFrame(frame("a", 0)), true);
  assert.equal(isMarkerFrame(frame("a", 3)), true);
  assert.equal(isMarkerFrame(frame("a", null)), false);
  assert.equal(isMarkerFrame(frame("a", NaN)), false);
  assert.equal(isMarkerFrame(frame("a", 1, { isDeleted: true })), false);
  assert.equal(isMarkerFrame({ ...baseElement("r", "rectangle", 0, 0, 1, 1), customData: { plexus: { order: 1 } } }), false);
  assert.equal(isMarkerFrame(null), false);
});

test("countFrames splits markers from other frames and ignores the rest", () => {
  const els = [frame("a", 0), frame("b", null), frame("c", 2, { isDeleted: true }), baseElement("r", "rectangle", 0, 0, 1, 1)];
  assert.deepEqual(countFrames(els), { markers: 1, others: 1 });
  assert.deepEqual(countFrames([]), { markers: 0, others: 0 });
  assert.deepEqual(countFrames(undefined), { markers: 0, others: 0 });
});

test("markerFrames setting: shown unless false", () => {
  assert.equal(markersShownBySetting(undefined), true);
  assert.equal(markersShownBySetting(true), true);
  assert.equal(markersShownBySetting(false), false);
  assert.equal(markersShownBySetting("false"), false);
});

function setup({ elements = [frame("a", 0)], frameRendering = { enabled: true, name: true, outline: true, clip: true }, editor = true, settings = {} } = {}) {
  const toasts = [];
  const states = [];
  let openHandler = null;
  const ed = { app: { state: { frameRendering } }, drawingUid: "uid000001" };
  const env = {
    need: () => (editor ? ed : null),
    all: () => elements,
    toast: (m) => toasts.push(m),
    setAppState: (_ed, patch) => { states.push(patch); ed.app.state = { ...ed.app.state, ...patch }; return true; },
    settings: () => settings,
    onEditorOpen: (fn) => { openHandler = fn; return () => { openHandler = null; }; },
  };
  const row = () => modes.commands(env).find((r) => r.id === "marker-frames");
  return { env, toasts, states, row, ed, open: () => openHandler?.(ed), hasHandler: () => openHandler != null };
}

// The session switch lives in the pack module, so the test that needs it unset runs before any toggle test.
test("setup: markerFrames false hides frames when a drawing opens; true or unset leaves them", () => {
  const off = setup({ settings: { markerFrames: false } });
  const cleanup = modes.setup(off.env);
  off.open();
  assert.deepEqual(off.states, [{ frameRendering: { enabled: false, name: true, outline: true, clip: true } }]);
  off.open();
  assert.equal(off.states.length, 1, "already hidden: no second write");
  cleanup();
  assert.equal(off.hasHandler(), false);
  const on = setup({ settings: { markerFrames: true } });
  const c2 = modes.setup(on.env);
  on.open();
  assert.equal(on.states.length, 0);
  c2();
});

test("marker frames row: shape, labels stay unique in the pack", () => {
  const { env, row } = setup();
  const rows = modes.commands(env);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  assert.equal(row().label, "Marker frames");
  assert.equal(row().when, "any");
  assert.ok(row().hint.length <= 60);
});

test("marker frames toggles frame drawing, writes only appState and keeps the other flags", () => {
  const t = setup();
  t.row().run();
  assert.deepEqual(t.states, [{ frameRendering: { enabled: false, name: true, outline: true, clip: true } }]);
  assert.deepEqual(t.toasts, ["Frames hidden"]);
  t.row().run();
  assert.equal(t.states[1].frameRendering.enabled, true);
  assert.deepEqual(t.toasts, ["Frames hidden", "Frames shown"]);
});

test("marker frames: no editor, no frames, no frame state", () => {
  const none = setup({ editor: false });
  none.row().run();
  assert.equal(none.states.length, 0);
  const empty = setup({ elements: [] });
  empty.row().run();
  assert.deepEqual(empty.toasts, ["No frames in this drawing"]);
  assert.equal(empty.states.length, 0);
  const bare = setup({ frameRendering: null });
  bare.row().run();
  assert.deepEqual(bare.toasts, ["Not available here"]);
});

test("a toggle in this session wins over the setting at the next open", () => {
  const first = setup({ settings: { markerFrames: false } });
  first.row().run(); // hides (enabled was true), override is now false
  first.row().run(); // shows again, override true
  const cleanup = modes.setup(first.env);
  first.states.length = 0;
  first.ed.app.state = { frameRendering: { enabled: true } };
  first.open();
  assert.equal(first.states.length, 0);
  cleanup();
  assert.equal(typeof modes.setup({ settings: () => ({}) }), "function", "a host without onEditorOpen still gets a cleanup");
});
