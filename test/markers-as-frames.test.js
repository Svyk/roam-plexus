import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { frameMemberIds } from "../src/model/frame-clip.js";
import { captureSelectionPng, captureSelectionSvg } from "../src/host/native.js";
import { frameByName, frameOfSelection } from "../src/model/link-copy.js";
import { withoutMarkerIds } from "../src/model/marker-tools.js";
import { regionSceneBBox } from "../src/model/scene.js";
import { renameSlide, renumberPatches, setSeconds, slideExtras, sorterRows, toggleSkip } from "../src/model/slide-steps.js";
import { frameMembers, orderFrames } from "../src/model/slides.js";
import { budget } from "./helpers-bench.js";

const frame = (id, x, order) => ({ ...baseElement(id, "frame", x, 0, 100, 100), name: id, customData: { plexus: { order } } });
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const marker = (id, x, order) => rect(id, x, 0, 100, 100, { strokeStyle: "dashed", customData: { plexus: { marker: true, order } } });
const title = (id, of, text) => ({ ...baseElement(id, "text", 0, -24, 60, 20), text, originalText: text, customData: { plexus: { markerTitle: of } } });

const scene = () => [
  frame("a", 0, 1),
  rect("a1", 10, 10, 20, 20, { frameId: "a" }),
  marker("m", 200, 2),
  title("mt", "m", "Intro"),
  rect("m1", 220, 20, 20, 20),
  rect("out", 900, 900, 10, 10),
];

test("orderFrames lists a marker as a frame named by its title, in order", () => {
  const list = orderFrames(scene());
  assert.deepEqual(list.map((f) => f.id), ["a", "m"]);
  assert.equal(list[1].type, "frame");
  assert.equal(list[1].name, "Intro");
});

test("frameMembers of a marker is what lies inside it, not its title or outline", () => {
  assert.deepEqual(frameMembers(scene(), "m").map((el) => el.id), ["m1"]);
  assert.deepEqual(frameMembers(scene(), "a").map((el) => el.id), ["a1"]);
  assert.deepEqual([...frameMemberIds(scene(), "m")].sort(), ["m", "m1"]);
});

test("sorter patches on a marker keep it a rectangle", () => {
  const order = renumberPatches(scene(), ["m", "a"]);
  assert.equal(order.get("m").type, "rectangle");
  assert.equal(order.get("m").customData.plexus.order, 1);
  assert.equal(order.get("m").customData.plexus.marker, true);
  assert.equal(toggleSkip(scene(), ["m"]).patches.get("m").type, "rectangle");
  assert.equal(setSeconds(scene(), ["m"], 5).get("m").type, "rectangle");
  assert.equal(renameSlide(scene(), "m", "Other").size, 0, "a marker's title is renamed through its text");
  assert.equal(renameSlide(scene(), "a", "Other").get("a").name, "Other");
});

test("slide extras and sorter rows count a marker's contents", () => {
  const rows = sorterRows(scene());
  assert.deepEqual(rows.map((r) => r.id), ["a", "m"]);
  assert.match(rows[1].key, /^m:100x100:1:/, "one shape inside the marker");
  const extras = slideExtras(scene(), [{ frameId: "m", build: 0 }]);
  assert.equal(extras.length, 1);
});

test("Copy link to frame finds a marker by title or selection", () => {
  assert.equal(frameByName(scene(), "intro")?.id, "m");
  const els = scene();
  assert.equal(frameOfSelection(els, [els[2]])?.id, "m");
  assert.equal(frameOfSelection(els, [els[2]]).name, "Intro");
});

test("a frame region on a marker uses its box with no label row", () => {
  const r = regionSceneBBox({ kind: "cframe", frameId: "m" }, scene(), {});
  assert.deepEqual(r.bbox, [200, 0, 300, 100]);
  const padded = regionSceneBBox({ kind: "frame", frameId: "m", pad: 10 }, scene(), {});
  assert.deepEqual(padded.bbox, [190, -10, 310, 110]);
  assert.equal(regionSceneBBox({ kind: "frame", frameId: "m1" }, scene(), {}).error, "not-frame");
});

test("exports drop markers and their titles but keep what they hold", () => {
  assert.deepEqual(withoutMarkerIds(scene(), ["a", "a1", "m", "mt", "m1"]), ["a", "a1", "m1"]);
  assert.deepEqual(withoutMarkerIds([frame("a", 0, 1)], ["a"]), ["a"]);
});

test("bench: orderFrames and sorterRows over 5,000 elements with 100 markers", () => {
  const els = [];
  for (let i = 0; i < 100; i++) {
    els.push(marker(`m${i}`, i * 200, i + 1), title(`t${i}`, `m${i}`, `Slide ${i}`));
    for (let j = 0; j < 48; j++) els.push(rect(`r${i}_${j}`, i * 200 + 5 + j, 5 + j, 2, 2));
  }
  assert.equal(els.length, 5000);
  const best = (fn) => {
    let b = Infinity;
    for (let k = 0; k < 3; k++) { const t = performance.now(); fn(); b = Math.min(b, performance.now() - t); }
    return b;
  };
  assert.equal(orderFrames(els).length, 100);
  const order = best(() => orderFrames(els));
  assert.ok(order < budget(20), `orderFrames best of 3 was ${order.toFixed(1)} ms`);
  const rows = best(() => sorterRows(els));
  assert.ok(rows < budget(400), `sorterRows best of 3 was ${rows.toFixed(1)} ms`);
});

test("a native capture of markers only is refused instead of exporting the whole scene", async () => {
  const app = { getSceneElementsIncludingDeleted: () => scene() };
  assert.equal(await captureSelectionPng(app, ["m", "mt"]), null);
  await assert.rejects(captureSelectionSvg(app, ["m"]), /markers do not export/);
});
