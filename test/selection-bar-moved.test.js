import assert from "node:assert/strict";
import test from "node:test";

import { movedActions } from "../src/model/selection-bar-tools.js";
import * as pack from "../src/packs/selectionbar.js";
import { click, el, makeWorld } from "./sbar-world.js";

const spec = (can, log, name) => ({ can: () => can, run: () => { log.push(name); } });
const labels = (list) => list.map((a) => a.label);
const specs = (cans = {}, log = []) => ({
  edit: spec(cans.edit ?? false, log, "edit"),
  frame: spec(cans.frame ?? false, log, "frame"),
  crop: spec(cans.crop ?? false, log, "crop"),
});

test("movedActions offers edit embed for a selected embed, with F2 in the title", () => {
  const log = [];
  const out = movedActions({ elements: [{ type: "embeddable" }], ...specs({ edit: true }, log) });
  assert.deepEqual(labels(out), ["Edit embed"]);
  assert.equal(out[0].title, "Edit embed (F2)");
  assert.equal(out[0].id, "bar.edit-embed");
  out[0].run();
  assert.deepEqual(log, ["edit"]);
  assert.deepEqual(labels(movedActions({ elements: [{ type: "rectangle" }, { type: "text" }], ...specs({ edit: true }) })), ["Edit embed"], "a card is a rectangle plus its text");
});

test("movedActions offers frame region for a frame and region from crop for an image", () => {
  assert.deepEqual(labels(movedActions({ elements: [{ type: "frame" }], ...specs({ frame: true }) })), ["Frame region"]);
  assert.deepEqual(labels(movedActions({ elements: [{ type: "magicframe" }], ...specs({ frame: true }) })), ["Frame region"]);
  assert.deepEqual(labels(movedActions({ elements: [{ type: "image" }], ...specs({ crop: true }) })), ["From crop"]);
  const crop = movedActions({ elements: [{ type: "image" }], ...specs({ crop: true }) })[0];
  assert.equal(crop.title, "Region from crop");
  assert.equal(movedActions({ elements: [{ type: "frame" }], ...specs({ frame: true }) })[0].title, "Frame region (with margin)");
});

test("movedActions offers nothing for the wrong selection or when the rule says no", () => {
  assert.deepEqual(movedActions({ elements: [{ type: "ellipse" }], ...specs({ edit: true, frame: true, crop: true }) }), []);
  assert.deepEqual(movedActions({ elements: [{ type: "frame" }], ...specs({ frame: false }) }), []);
  assert.deepEqual(movedActions({ elements: [{ type: "image" }], ...specs({ crop: false }) }), []);
  assert.deepEqual(movedActions({ elements: [{ type: "rectangle" }], ...specs({ edit: false }) }), []);
  assert.deepEqual(movedActions({ elements: [], ...specs({ edit: true, frame: true, crop: true }) }), []);
  assert.deepEqual(movedActions({}), []);
  assert.deepEqual(movedActions({ elements: null, ...specs({ edit: true }) }), []);
  assert.deepEqual(movedActions({ elements: [{ type: "rectangle" }, { type: "rectangle" }, { type: "rectangle" }], ...specs({ edit: true }) }), [], "three shapes are not one card");
});

test("movedActions does not read a rule that cannot apply, and a throwing rule only drops its action", () => {
  let reads = 0;
  const counting = { can: () => { reads += 1; return true; }, run() {} };
  movedActions({ elements: [{ type: "ellipse" }], edit: counting, frame: counting, crop: counting });
  assert.equal(reads, 0);
  const bad = { can: () => { throw new Error("gone"); }, run() {} };
  assert.deepEqual(movedActions({ elements: [{ type: "frame" }], frame: bad }), []);
  assert.deepEqual(movedActions({ elements: [{ type: "frame" }], frame: { can: () => true } }), [], "no run function, no action");
});

test("the selection bar shows the moved actions first for the right selection and not for others", () => {
  const log = [];
  const provider = (cans) => (ctx) => movedActions({ elements: ctx.elements, ...specs(cans, log) });
  const bars = (elements, cans) => {
    const w = makeWorld({ elements, selected: elements.map((e) => e.id), commands: [] });
    const off = pack.setup(w.env);
    w.env.selectionActions.add(provider(cans));
    w.open();
    w.runTimers();
    const out = (w.bars()[0]?.children ?? []).map((b) => b.textContent);
    off();
    return out;
  };
  assert.deepEqual(bars([el("f", { type: "frame" })], { frame: true }).slice(0, 1), ["Frame region"]);
  assert.deepEqual(bars([el("i", { type: "image" })], { crop: true }).slice(0, 1), ["From crop"]);
  assert.deepEqual(bars([el("e", { type: "embeddable" })], { edit: true }).slice(0, 1), ["Edit embed"]);
  assert.equal(bars([el("r", { type: "ellipse" })], { edit: true, frame: true, crop: true }).some((t) => /Edit embed|Frame region|From crop/.test(t)), false);
  assert.equal(bars([el("f", { type: "frame" })], { frame: false }).includes("Frame region"), false);
});

test("clicking a moved action in the selection bar runs it", async () => {
  const log = [];
  const w = makeWorld({ elements: [el("f", { type: "frame" })], selected: ["f"], commands: [] });
  const off = pack.setup(w.env);
  w.env.selectionActions.add((ctx) => movedActions({ elements: ctx.elements, ...specs({ frame: true }, log) }));
  w.open();
  w.runTimers();
  click(w.bars()[0].children[0]);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(log, ["frame"]);
  off();
});
