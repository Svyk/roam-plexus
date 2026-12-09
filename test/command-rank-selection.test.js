import assert from "node:assert/strict";
import test from "node:test";

import { prepare, sections } from "../src/model/command-rank.js";

const SEL = (count, byType = {}) => ({ open: true, count, byType });
const R = (label, when, extra = {}) => ({ id: label, label, when, run() {}, ...extra });

// Registry order puts the any-selection rows first, as in the live build.
const rows = () => [
  R("Create region", { min: 1 }),
  R("Tag elements", { min: 1 }),
  R("Set link", { min: 1 }),
  R("Align left", { min: 2 }),
  R("Space evenly", { min: 2 }),
  R("Same size", { min: 2 }),
  R("Edit text", { min: 1, types: ["text"] }),
  R("Crop image", { min: 1, types: ["image"] }),
  R("Only one", { min: 1, max: 1 }),
  R("Needs frame", { min: 1, types: ["frame"] }),
  R("Fill", { min: 1 }),
  R("Stroke", { min: 1 }),
  R("Opacity", { min: 1 }),
  R("Layer", { min: 1 }),
  R("Anywhere", "any"),
  R("No idea", undefined),
];
const titles = (list) => list.find((s) => s.title === "For this selection")?.rows.map((r) => r.cmd.label) ?? [];

test("two rectangles: several-shape rows come before the any-selection rows", () => {
  const got = titles(sections(prepare(rows()), { sel: SEL(2, { rectangle: 2 }) }));
  assert.deepEqual(got.slice(0, 3), ["Align left", "Space evenly", "Same size"]);
  assert.equal(got.length, 8);
  assert.ok(!got.includes("Edit text") && !got.includes("Crop image") && !got.includes("Needs frame") && !got.includes("Only one"));
});

test("one text: the text row first, then the one-shape row, then any-selection rows", () => {
  const got = titles(sections(prepare(rows()), { sel: SEL(1, { text: 1 }) }));
  assert.equal(got[0], "Edit text");
  assert.equal(got[1], "Only one");
  assert.ok(!got.includes("Align left") && !got.includes("Crop image"));
  assert.deepEqual(got.slice(2, 5), ["Create region", "Tag elements", "Set link"]);
});

test("one image: the image row first", () => {
  const got = titles(sections(prepare(rows()), { sel: SEL(1, { image: 1 }) }));
  assert.equal(got[0], "Crop image");
  assert.ok(!got.includes("Edit text"));
});

test("recent rows come first, most recent first, even when less specific", () => {
  const got = titles(sections(prepare(rows()), { sel: SEL(2, { rectangle: 2 }), recentIds: ["Opacity", "Create region", "Align left", "Edit text"] }));
  assert.deepEqual(got.slice(0, 3), ["Opacity", "Create region", "Align left"]);
  assert.ok(!got.includes("Edit text"));
  assert.equal(new Set(got).size, got.length);
  assert.equal(got[3], "Space evenly");
});

test("a row whose when says no never appears, any/unknown rows stay out, nothing selected has no section", () => {
  const sel = SEL(1, { rectangle: 1 });
  const got = titles(sections(prepare(rows()), { sel, recentIds: ["Align left", "Needs frame", "Anywhere", "No idea"] }));
  for (const label of ["Align left", "Needs frame", "Anywhere", "No idea", "Edit text"]) assert.ok(!got.includes(label), label);
  assert.deepEqual(titles(sections(prepare(rows()), { sel: SEL(0) })), []);
});

test("rows of equal specificity keep registry order", () => {
  const got = titles(sections(prepare(rows()), { sel: SEL(3, { rectangle: 3 }) }));
  assert.deepEqual(got.slice(3), ["Create region", "Tag elements", "Set link", "Fill", "Stroke"]);
});
