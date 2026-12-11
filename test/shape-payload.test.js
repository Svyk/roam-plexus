import assert from "node:assert/strict";
import test from "node:test";

import { newElement } from "../src/model/elements.js";
import { libraryPages } from "../src/host/library-pages.js";
import { missingShapesToInstall, targetNameForBuiltin } from "../src/model/library-store.js";
import {
  compactElement, compactElements, decodePlainShapePayload, decodeShapePayload, encodeShapePayload,
  formatCategoryLine, formatKeywordsLine, formatShapeCodeBlock, parseCategoryLine, parseKeywordsLine,
  planShapeBlocks,
} from "../src/model/shape-payload.js";
import { fakeGraph } from "./helpers-library-graph.js";

const sampleElements = () => [
  newElement("rectangle", {
    x: 12.34, y: 45.67, width: 120.89, height: 60.12,
    strokeColor: "#1971c2", backgroundColor: "#a5d8ff", fillStyle: "solid",
    strokeWidth: 2, roughness: 1, roundness: { type: 3 }, seed: 12345, groupIds: ["g1"],
  }, { newId: () => "e1" }),
  newElement("ellipse", {
    x: 200.05, y: 10.99, width: 80.44, height: 80.44,
    backgroundColor: "#ffec99", strokeWidth: 3, seed: 23456,
  }, { newId: () => "e2" }),
  newElement("arrow", {
    x: 133.22, y: 75.55,
    points: [[0, 0], [33.33, -12.78], [66.66, 0.14]],
    endArrowhead: "triangle", startArrowhead: "dot", seed: 34567,
  }, { newId: () => "e3" }),
  newElement("text", {
    x: 22.18, y: 55.41, width: 100.2, height: 25.0,
    text: "Key insight", fontSize: 18, textAlign: "center", strokeColor: "#1e1e1e", seed: 45678,
  }, { newId: () => "e4" }),
  newElement("freedraw", {
    x: 5.55, y: 120.44,
    points: [[0, 0], [10.11, 4.96], [20.49, 2.02]],
    pressures: [0.5, 0.72, 0.41], seed: 56789,
  }, { newId: () => "e5" }),
];

test("payload encode/decode round trip restores elements equal to originals up to 1-decimal rounding", async () => {
  const originals = sampleElements();
  const payload = await encodeShapePayload(originals);
  assert.ok(payload.startsWith("plexus-shape/1 "), "starts with version header");
  assert.ok(!payload.includes("120.9"), "base64 keeps coordinate noise out of Roam full-text search");

  const block = formatShapeCodeBlock(payload);
  assert.ok(block.startsWith("```plexus-shape\n"));
  assert.ok(block.endsWith("\n```"));

  const decoded = await decodeShapePayload(block);
  assert.equal(decoded.v, 1);
  assert.equal(decoded.elements.length, originals.length);

  const r1 = (n) => Math.round(n * 10) / 10;
  originals.forEach((orig, i) => {
    const got = decoded.elements[i];
    assert.equal(got.id, orig.id);
    assert.equal(got.type, orig.type);
    assert.equal(got.x, r1(orig.x));
    assert.equal(got.y, r1(orig.y));
    assert.equal(got.width, r1(orig.width));
    assert.equal(got.height, r1(orig.height));
    assert.equal(got.strokeColor, orig.strokeColor);
    assert.equal(got.backgroundColor, orig.backgroundColor);
    assert.equal(got.strokeWidth, orig.strokeWidth);
    assert.equal(got.roughness, orig.roughness);
    assert.equal(got.isDeleted, false);
    assert.equal(got.boundElements, null);
    assert.equal(got.link, null);
    assert.equal(typeof got.version, "number");
    assert.equal(typeof got.versionNonce, "number");
    assert.equal(typeof got.updated, "number");
    if (orig.points) {
      assert.deepEqual(got.points, orig.points.map(([px, py]) => [r1(px), r1(py)]));
    }
    if (orig.type === "text") {
      assert.equal(got.text, orig.text);
      assert.equal(got.originalText, orig.text);
      assert.equal(got.textAlign, orig.textAlign);
      assert.equal(got.fontSize, orig.fontSize);
    }
  });
});

test("compactElement drops defaults and volatile fields (version, versionNonce, updated, isDeleted:false, boundElements:null, link:null)", () => {
  const el = newElement("rectangle", {
    x: 10.123, y: 20.987, width: 100, height: 50,
    strokeWidth: 2, roughness: 1, roundness: null,
  }, { newId: () => "r1" });
  const c = compactElement(el);
  assert.equal("version" in c, false);
  assert.equal("versionNonce" in c, false);
  assert.equal("updated" in c, false);
  assert.equal("isDeleted" in c, false);
  assert.equal("boundElements" in c, false);
  assert.equal("link" in c, false);
  assert.equal("strokeColor" in c, false);
  assert.equal("backgroundColor" in c, false);
  assert.equal("fillStyle" in c, false);
  assert.equal("strokeStyle" in c, false);
  assert.equal("opacity" in c, false);
  assert.equal("angle" in c, false);
  assert.equal("groupIds" in c, false);
  assert.equal(c.x, 10.1);
  assert.equal(c.y, 21);
});

test("plain JSON payloads (both bare and fenced) are accepted on read", async () => {
  const originals = sampleElements().slice(0, 2);
  const plainJson = JSON.stringify({ v: 1, elements: compactElements(originals) });

  const fromBare = await decodeShapePayload(plainJson);
  assert.equal(fromBare.elements.length, 2);
  assert.equal(fromBare.elements[0].type, "rectangle");
  assert.equal(fromBare.elements[0].isDeleted, false);

  const fromFenced = await decodeShapePayload(formatShapeCodeBlock(plainJson));
  assert.equal(fromFenced.elements.length, 2);
  assert.equal(fromFenced.elements[1].type, "ellipse");

  const syncPlain = decodePlainShapePayload(formatShapeCodeBlock(plainJson));
  assert.equal(syncPlain.elements.length, 2);
});

test("unknown plexus-shape/<n> versions are rejected with a clear error", async () => {
  await assert.rejects(() => decodeShapePayload("plexus-shape/2 eJwDAAAAAAE="), /Unsupported plexus-shape version: 2/);
  await assert.rejects(() => decodeShapePayload("```plexus-shape\nplexus-shape/99 abc\n```"), /Unsupported plexus-shape version: 99/);
  await assert.rejects(() => decodeShapePayload("not a payload"), /Invalid plexus-shape/);
});

test("attribute line formatters and parsers follow Roam's attribute data model", () => {
  assert.equal(formatCategoryLine("connector"), "Category:: [[Shapes/Arrows]]");
  assert.equal(formatCategoryLine("Arrows"), "Category:: [[Shapes/Arrows]]");
  assert.equal(formatCategoryLine(null), null);
  assert.equal(formatCategoryLine("nonexistent"), null);
  assert.equal(parseCategoryLine("Category:: [[Shapes/Arrows]]"), "connector");
  assert.equal(parseCategoryLine("Category:: [[Shapes/Book page]]"), "book");

  assert.equal(formatKeywordsLine(["idea", "insight", "aha"]), "Keywords:: idea, insight, aha");
  assert.equal(formatKeywordsLine(["[[idea]]", "#insight", "Idea"]), "Keywords:: idea, insight");
  assert.equal(formatKeywordsLine([]), null);
  assert.deepEqual(parseKeywordsLine("Keywords:: idea, insight, aha"), ["idea", "insight", "aha"]);
});

test("write plan for one shape produces the exact Roam outline via data.block.create, including no category and no keywords", async () => {
  let seq = 0;
  const newUid = () => `uid${++seq}`;
  const full = planShapeBlocks({
    name: "Lightbulb [[idea]]",
    category: "thinking",
    keywords: ["idea", "insight", "aha"],
    payload: "plexus-shape/1 AAAA",
    newUid,
  });
  assert.deepEqual(full.block, { uid: "uid1", string: "Lightbulb idea", open: false });
  assert.deepEqual(full.children.map((c) => c.string), [
    "Category:: [[Shapes/Ideas and thinking]]",
    "Keywords:: idea, insight, aha",
    "```plexus-shape\nplexus-shape/1 AAAA\n```",
  ]);

  const minimal = planShapeBlocks({
    name: "Plain box",
    category: null,
    keywords: [],
    payload: "plexus-shape/1 BBBB",
    newUid,
  });
  assert.equal(minimal.block.open, false);
  assert.equal(minimal.block.string, "Plain box");
  assert.deepEqual(minimal.children.map((c) => c.string), ["```plexus-shape\nplexus-shape/1 BBBB\n```"]);

  // End-to-end through libraryPages with a data.block.create seam.
  const g = fakeGraph();
  const calls = [];
  const origCreate = g.api.data.block.create;
  g.api.data.block.create = async (arg) => { calls.push(arg); return origCreate(arg); };
  let k = 0;
  const pages = libraryPages({ host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` }, { fresh: true, sleep: () => Promise.resolve() });
  await pages.create("Notes");
  const pageUid = g.titles.get("Plexus/Libraries/Notes");
  await pages.addShapes("Notes", [
    { name: "Lightbulb", category: "thinking", keywords: ["idea", "aha"], elements: sampleElements().slice(0, 1) },
    { name: "Bare", elements: sampleElements().slice(0, 1) },
  ]);

  // First shape: collapsed parent block + Category:: + Keywords:: + code fence = 4 creates.
  assert.equal(calls[0].location["parent-uid"], pageUid);
  assert.equal(calls[0].block.string, "Lightbulb");
  assert.equal(calls[0].block.open, false);
  assert.ok(calls[0].block.uid, "explicit uid");
  const shape1Uid = calls[0].block.uid;
  assert.equal(calls[1].location["parent-uid"], shape1Uid);
  assert.equal(calls[1].block.string, "Category:: [[Shapes/Ideas and thinking]]");
  assert.equal(calls[2].location["parent-uid"], shape1Uid);
  assert.equal(calls[2].block.string, "Keywords:: idea, aha");
  assert.equal(calls[3].location["parent-uid"], shape1Uid);
  assert.ok(calls[3].block.string.startsWith("```plexus-shape\nplexus-shape/1 "));

  // Second shape (no category, no keywords): collapsed parent + code fence = 2 creates.
  assert.equal(calls[4].location["parent-uid"], pageUid);
  assert.equal(calls[4].block.string, "Bare");
  assert.equal(calls[4].block.open, false);
  assert.equal(calls[5].location["parent-uid"], calls[4].block.uid);
  assert.ok(calls[5].block.string.startsWith("```plexus-shape\nplexus-shape/1 "));
  assert.equal(calls.length, 6);
});

test("starter install skips shape names that already exist and never duplicates", async () => {
  assert.equal(targetNameForBuiltin({ name: "Visual notes (starter)" }), "Visual notes");
  assert.deepEqual(
    missingShapesToInstall(["Lightbulb", "Arrow"], [{ name: "lightbulb" }, { name: "Cloud" }, { name: "CLOUD" }]).map((s) => s.name),
    ["Cloud"],
  );

  const g = fakeGraph();
  let k = 0;
  const pages = libraryPages({ host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` }, { fresh: true, sleep: () => Promise.resolve() });
  const batch1 = [
    { name: "Lightbulb", category: "thinking", keywords: ["idea"], elements: sampleElements().slice(0, 1) },
    { name: "Flow arrow", category: "connector", keywords: ["arrow"], elements: sampleElements().slice(2, 3) },
  ];
  const first = await pages.installShapes("Visual notes", batch1);
  assert.equal(first.added, 2);
  assert.equal(first.skipped, 0);

  const batch2 = [
    ...batch1,
    { name: "Sticky note", category: "container", keywords: ["note"], elements: sampleElements().slice(0, 1) },
  ];
  const second = await pages.installShapes("Visual notes", batch2);
  assert.equal(second.added, 1);
  assert.equal(second.skipped, 2);
  const shapes = pages.shapes("Visual notes");
  assert.deepEqual(shapes.map((s) => s.name), ["Lightbulb", "Flow arrow", "Sticky note"]);
  assert.equal(shapes[0].category, "thinking");
  assert.deepEqual(shapes[0].keywords, ["idea"]);
});
