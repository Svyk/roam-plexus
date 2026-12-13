import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  FRAME_RENDERING_DEFAULT, effectiveRendering, frameSettingsOf, frameSettingsPatch, frameTitle, navigableFrames,
  normalFrameRendering, renderingDiffers,
} from "../src/model/frame-tools.js";
import { bindConverted, bindEnds, bindTargetAt, distanceToShape, previewKind, quickTextPatch } from "../src/model/sketch-tools.js";
import * as frames from "../src/packs/frames.js";
import * as sketch from "../src/packs/sketch.js";

const frame = (id, name, extra = {}) => ({ ...baseElement(id, "frame", 0, 0, 400, 300), name, ...extra });
const rect = (id, x, y, w = 100, h = 60, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const measure = (s, f) => String(s).length * f * 0.5;

// ---- CMD-046 frame settings ----

test("frame rendering: missing keys are on, strings read as switches", () => {
  assert.deepEqual(normalFrameRendering(null), { ...FRAME_RENDERING_DEFAULT });
  assert.deepEqual(normalFrameRendering({ clip: "false", name: false }), { enabled: true, name: false, outline: true, clip: false });
  assert.equal(renderingDiffers({ frameRendering: { enabled: true, name: true, outline: true, clip: true } }, FRAME_RENDERING_DEFAULT), false);
  assert.equal(renderingDiffers({}, { ...FRAME_RENDERING_DEFAULT, clip: false }), true);
});

test("frame settings: hiding the name keeps it, blanks the label and shows it again", () => {
  const f = frame("f1", "Plan");
  const hidden = frameSettingsPatch(f, { showName: false });
  assert.equal(hidden.name, "");
  assert.equal(hidden.customData.plexusFrame.name, "Plan");
  assert.equal(frameTitle(hidden), "Plan");
  assert.equal(frameSettingsOf(hidden).showName, false);
  assert.ok(hidden.version > f.version);
  const back = frameSettingsPatch(hidden, { showName: true });
  assert.equal(back.name, "Plan");
  assert.equal(back.customData, undefined);
  assert.equal(frameSettingsPatch(f, {}), null);
  assert.equal(frameSettingsPatch({ ...f, locked: true }, { showName: false }), null);
});

test("frame settings: per-frame switches narrow the global rendering; disabled frames drop out of navigation", () => {
  const a = frameSettingsPatch(frame("a", "A"), { showOutline: false, clip: false });
  const b = frameSettingsPatch(frame("b", "B"), { enabled: false });
  const c = frame("c", "C");
  assert.deepEqual(effectiveRendering(FRAME_RENDERING_DEFAULT, a), { enabled: true, name: true, outline: false, clip: false });
  assert.deepEqual(effectiveRendering({ ...FRAME_RENDERING_DEFAULT, name: false }, c), { enabled: true, name: false, outline: true, clip: true });
  assert.deepEqual(navigableFrames([a, b, c]).map((f) => f.id), ["a", "c"]);
  assert.deepEqual(navigableFrames([b]).map((f) => f.id), ["b"]);
});

test("frames pack: settings row exists and the global rendering reads a stored JSON string", () => {
  frames.resetFrameRendering();
  const env = { settings: () => ({ frameRendering: JSON.stringify({ clip: false }) }) };
  assert.deepEqual(frames.globalRendering(env), { enabled: true, name: true, outline: true, clip: false });
  const rows = frames.commands({ settings: () => ({}) });
  const row = rows.find((r) => r.id === "settings");
  assert.ok(row);
  assert.ok(row.hint.length > 0 && row.hint.length <= 60);
});

// ---- FORK-21 arrow binding and live preview ----

test("bind target: inside the smallest shape, near the nearest outline, never a frame", () => {
  const big = rect("big", 0, 0, 400, 400);
  const small = rect("small", 100, 100, 50, 50);
  assert.equal(bindTargetAt([big, small], [120, 120]).id, "small");
  assert.equal(bindTargetAt([rect("r", 0, 0)], [110, 30], { tolerance: 16 }).id, "r");
  assert.equal(bindTargetAt([rect("r", 0, 0)], [150, 30], { tolerance: 16 }), null);
  assert.equal(bindTargetAt([frame("f", "F")], [10, 10]), null);
  assert.equal(distanceToShape(rect("r", 0, 0), [50, 30]), 0);
});

test("bind ends: a drawn line between two shapes becomes a headless arrow bound at both ends", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 300, 0);
  const line = { ...baseElement("l", "line", 90, 30, 220, 0), points: [[0, 0], [220, 0]] };
  const out = bindEnds(line, [a, b, line]);
  assert.equal(out.element.type, "arrow");
  assert.equal(out.element.startArrowhead, null);
  assert.equal(out.element.endArrowhead, null);
  assert.equal(out.element.startBinding.elementId, "a");
  assert.equal(out.element.endBinding.elementId, "b");
  assert.ok(out.targets.get("a").boundElements.some((x) => x.id === "l"));
  assert.ok(out.targets.get("b").boundElements.some((x) => x.id === "l"));
  const far = { ...baseElement("f", "arrow", 1000, 1000, 50, 0), points: [[0, 0], [50, 0]] };
  assert.equal(bindEnds(far, [a, b]), null);
});

test("bind converted: targets carry every new arrow once", () => {
  const a = rect("a", 0, 0);
  const b = rect("b", 300, 0);
  const stroke = { ...baseElement("s", "freedraw", 90, 30, 220, 0), points: [[0, 0], [220, 0]] };
  const made = { ...baseElement("m", "arrow", 90, 30, 220, 0), points: [[0, 0], [220, 0]], endArrowhead: "arrow" };
  const { map, targets } = bindConverted([a, b, stroke], new Map([["s", [{ ...stroke, isDeleted: true }, made]]]));
  assert.equal(map.get("s")[1].endBinding.elementId, "b");
  assert.equal(targets.size, 2);
});

test("live preview: a closed loop previews as a shape, a scribble as nothing", () => {
  const box = [];
  for (let i = 0; i <= 40; i += 1) box.push([i * 5, 0]);
  for (let i = 0; i <= 40; i += 1) box.push([200, i * 5]);
  for (let i = 0; i <= 40; i += 1) box.push([200 - i * 5, 200]);
  for (let i = 0; i <= 40; i += 1) box.push([0, 200 - i * 5]);
  const got = previewKind(box);
  assert.ok(got && typeof got.label === "string");
  assert.equal(previewKind([[0, 0], [1, 1]]), null);
});

// ---- SCR-70 quick text edit ----

test("quick text edit: new text relays out, centred text keeps its centre, same text and locked text do nothing", () => {
  const t = { ...baseElement("t", "text", 100, 100, 40, 25), text: "abcd", originalText: "abcd", fontSize: 20, fontFamily: 5, lineHeight: 1.25, textAlign: "center", verticalAlign: "top", containerId: null, autoResize: true };
  const out = quickTextPatch(t, "abcdefgh", measure);
  assert.equal(out.text, "abcdefgh");
  assert.ok(Math.abs(out.x + out.width / 2 - 120) < 1e-6);
  assert.ok(out.version > t.version);
  assert.equal(quickTextPatch(t, "abcd", measure), null);
  assert.equal(quickTextPatch({ ...t, locked: true }, "x", measure), null);
});

test("sketch pack: Quick edit text row needs one text and runs one write", async () => {
  const t = { ...baseElement("t", "text", 0, 0, 40, 25), text: "old", originalText: "old", fontSize: 20, fontFamily: 5, lineHeight: 1.25, textAlign: "left", verticalAlign: "top", containerId: null, autoResize: true };
  let live = [t];
  const writes = [];
  const ed = { app: { state: {} }, el: {} };
  const env = {
    editor: () => ed, need: () => ed, all: () => live, live: () => live, selectedIds: () => ["t"],
    selected: () => live.filter((x) => x.id === "t"), settings: () => ({}), measure,
    form: async () => ({ text: "new words" }), scripted: () => true, toast: () => {},
    apply: (_e, label, next) => { live = next(live); writes.push(label); return true; },
  };
  const row = sketch.commands(env).find((r) => r.id === "quick-edit-text");
  assert.deepEqual(row.when, { min: 1, max: 1, types: ["text"] });
  await row.run();
  assert.deepEqual(writes, ["Quick edit text"]);
  assert.equal(live[0].text, "new words");
});
