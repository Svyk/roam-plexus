import assert from "node:assert/strict";
import test from "node:test";

import { commonBounds } from "../src/model/scene.js";
import { instantiateItem, libraryFile, parseLibraryFile } from "../src/model/library-tools.js";
import {
  STARTER_LIBRARY_ID,
  STARTER_LIBRARY_NAME,
  starterLibraryItems,
} from "../src/model/starter-library.js";

const REQUIRED_BASE_FIELDS = [
  "type", "id", "x", "y", "width", "height", "angle",
  "strokeColor", "backgroundColor", "fillStyle", "strokeWidth",
  "roughness", "opacity", "seed", "version", "versionNonce",
  "isDeleted", "groupIds", "boundElements", "updated", "link", "locked",
];

const REQUIRED_TEXT_FIELDS = [
  "text", "originalText", "fontSize", "fontFamily",
  "textAlign", "verticalAlign", "lineHeight", "containerId",
];

const ALLOWED_TYPES = new Set([
  "rectangle", "ellipse", "diamond", "line", "arrow", "freedraw", "text",
]);

test("exports constants and returns 50 to 70 uniquely named and id'd items", () => {
  assert.equal(STARTER_LIBRARY_ID, "starter-visual-notes");
  assert.equal(STARTER_LIBRARY_NAME, "Visual notes (starter)");

  const items = starterLibraryItems();
  assert.ok(Array.isArray(items));
  assert.ok(items.length >= 50 && items.length <= 70, `expected 50..70 items, got ${items.length}`);

  const ids = new Set();
  const names = new Set();
  for (const item of items) {
    assert.equal(item.status, "published");
    assert.equal(item.created, 0);
    assert.equal(typeof item.id, "string");
    assert.ok(item.id.length > 0);
    assert.equal(typeof item.name, "string");
    assert.ok(item.name.includes(" · "), `name should have group prefix: ${item.name}`);
    assert.ok(!ids.has(item.id), `duplicate item id: ${item.id}`);
    assert.ok(!names.has(item.name), `duplicate item name: ${item.name}`);
    ids.add(item.id);
    names.add(item.name);
  }
});

test("output is strictly deterministic across calls", () => {
  const first = JSON.stringify(starterLibraryItems());
  const second = JSON.stringify(starterLibraryItems());
  assert.equal(first, second);
});

test("every element conforms to the Excalidraw 0.18 schema and native types only", () => {
  const items = starterLibraryItems();
  const allElementIds = new Set();

  for (const item of items) {
    assert.ok(Array.isArray(item.elements) && item.elements.length > 0, `empty elements in ${item.name}`);

    for (const el of item.elements) {
      assert.ok(ALLOWED_TYPES.has(el.type), `disallowed element type ${el.type} in ${item.name}`);
      assert.ok(!allElementIds.has(el.id), `duplicate element id ${el.id} in ${item.name}`);
      allElementIds.add(el.id);

      for (const field of REQUIRED_BASE_FIELDS) {
        assert.ok(field in el, `missing field ${field} on ${el.type} in ${item.name}`);
      }
      assert.equal(el.isDeleted, false, `isDeleted must be false in ${item.name}`);
      assert.equal(el.locked, false, `locked must be false in ${item.name}`);
      assert.ok(Number.isFinite(el.x) && Number.isFinite(el.y), `non-finite position in ${item.name}`);
      assert.ok(Number.isFinite(el.width) && Number.isFinite(el.height), `non-finite size in ${item.name}`);
      assert.ok(Number.isInteger(el.seed) && el.seed > 0, `invalid seed in ${item.name}`);
      assert.ok(Number.isInteger(el.versionNonce) && el.versionNonce > 0, `invalid versionNonce in ${item.name}`);

      if (el.type === "text") {
        for (const field of REQUIRED_TEXT_FIELDS) {
          assert.ok(field in el, `missing text field ${field} in ${item.name}`);
        }
        assert.equal(typeof el.text, "string");
        assert.equal(typeof el.originalText, "string");
        assert.ok(el.text.trim().length > 0, `empty text in ${item.name}`);
      }

      if (el.type === "line" || el.type === "arrow" || el.type === "freedraw") {
        assert.ok(Array.isArray(el.points) && el.points.length >= 2, `points missing in ${item.name}`);
        assert.deepEqual(el.points[0], [0, 0], `points must start at [0,0] in ${item.name}`);
      }
    }
  }
});

test("every item has one shared group id and fits within 400x400 with longest side >= 60", () => {
  for (const item of starterLibraryItems()) {
    const firstGroups = item.elements[0].groupIds;
    assert.ok(Array.isArray(firstGroups) && firstGroups.length === 1, `expected 1 groupId in ${item.name}`);
    const sharedGroup = firstGroups[0];
    assert.equal(typeof sharedGroup, "string");
    assert.ok(sharedGroup.length > 0);
    for (const el of item.elements) {
      assert.deepEqual(el.groupIds, [sharedGroup], `groupIds mismatch in ${item.name}`);
    }

    const bounds = commonBounds(item.elements);
    assert.ok(bounds, `missing bounds for ${item.name}`);
    const width = bounds[2] - bounds[0];
    const height = bounds[3] - bounds[1];
    assert.ok(width <= 400 && height <= 400, `${item.name} exceeds 400x400 (${width.toFixed(1)}x${height.toFixed(1)})`);
    assert.ok(Math.max(width, height) >= 60, `${item.name} smaller than 60px (${width.toFixed(1)}x${height.toFixed(1)})`);
  }
});

test("starter items round-trip through libraryFile, parseLibraryFile, and instantiateItem", () => {
  const items = starterLibraryItems();
  const raw = libraryFile(items, { source: "roam-plexus" });
  const parsed = parseLibraryFile(raw);
  assert.equal(parsed.error, null);
  assert.equal(parsed.items.length, items.length);

  const placed = instantiateItem(parsed.items[0], { x: 500, y: 300 });
  assert.equal(placed.length, items[0].elements.length);
  const b = commonBounds(placed);
  assert.ok(Math.abs((b[0] + b[2]) / 2 - 500) < 1);
  assert.ok(Math.abs((b[1] + b[3]) / 2 - 300) < 1);
});
