import assert from "node:assert/strict";
import test from "node:test";

import { instantiateItem, libraryFile, parseLibraryFile } from "../src/model/library-tools.js";
import { commonBounds } from "../src/model/scene.js";
import { SHAPE_CATEGORIES, categoryById } from "../src/model/shape-taxonomy.js";
import { kitBuildCount } from "../src/model/starter/kit.js";
import {
  STARTER_LIBRARY_ID,
  STARTER_LIBRARY_NAME,
  starterLibraryIndex,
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

// Snapshot of the original 70 starter item ids from 0.42 so they remain stable across releases.
const PREVIOUS_70_IDS = [
  "vn-1a80228c", "vn-db8cc6a8", "vn-9a88e4bc", "vn-8987a706", "vn-303ba623",
  "vn-14fd167a", "vn-78f8b67c", "vn-3df15669", "vn-5f2cb825", "vn-d63eb2af",
  "vn-dc049a16", "vn-a2d635a4", "vn-e1f50002", "vn-56f20f8b", "vn-bfa98a2c",
  "vn-631cc046", "vn-2416b410", "vn-2dbd9140", "vn-065f00df", "vn-7a53cc0c",
  "vn-8a94f902", "vn-b683ef2d", "vn-d9b6982a", "vn-75a6433d", "vn-625030cd",
  "vn-3ca78ada", "vn-b199f79f", "vn-497074a7", "vn-7203f073", "vn-1b7207c4",
  "vn-f3e9830b", "vn-5528ceaf", "vn-46e97610", "vn-0b570208", "vn-fc85059a",
  "vn-587ce4d2", "vn-7475e855", "vn-32bb6612", "vn-759a8a43", "vn-1cb7a2d7",
  "vn-da3a7758", "vn-9606d231", "vn-2e4dd3d1", "vn-bf9e91b1", "vn-d1ff4375",
  "vn-6e7134f0", "vn-56c29b58", "vn-05e63f67", "vn-56313a7f", "vn-85450c86",
  "vn-52c01da0", "vn-0ee2f5bc", "vn-3dc9aa7b", "vn-2fa0f639", "vn-78619cf2",
  "vn-752f6aab", "vn-06bc28bb", "vn-8ae2711b", "vn-9b73580f", "vn-a64e3626",
  "vn-79b33e5d", "vn-9193ea8e", "vn-3d6ca44a", "vn-2fea36bc", "vn-e5799b73",
  "vn-c46743f1", "vn-585b71a8", "vn-fcca580b", "vn-80c94a26", "vn-bb6bb9cc",
];

// Must run before any call to starterLibraryItems() so we verify lazy construction.
test("starterLibraryIndex() does not call any element builder and starterLibraryItems() builds lazily once", () => {
  assert.equal(kitBuildCount(), 0, "no elements should be built at module import time");

  const index = starterLibraryIndex();
  assert.equal(kitBuildCount(), 0, "starterLibraryIndex() must not build any elements");
  assert.equal(index.length, 200);
  for (const entry of index) {
    assert.equal("elements" in entry, false, `index entry ${entry.id} must not include elements`);
  }

  const items = starterLibraryItems();
  assert.equal(kitBuildCount(), 200, "first starterLibraryItems() call should build all 200 shapes");

  const second = starterLibraryItems();
  assert.equal(kitBuildCount(), 200, "subsequent starterLibraryItems() calls must use the cache");
  assert.equal(second, items);

  // Index metadata matches full items in exact order and content
  assert.deepEqual(
    index,
    items.map(({ id, name, category, keywords }) => ({ id, name, category, keywords })),
  );
});

test("exports constants and returns exactly 200 uniquely named and id'd items with valid taxonomy and keywords", () => {
  assert.equal(STARTER_LIBRARY_ID, "starter-visual-notes");
  assert.equal(STARTER_LIBRARY_NAME, "Visual notes");

  const items = starterLibraryItems();
  assert.ok(Array.isArray(items));
  assert.equal(items.length, 200, `expected 200 items, got ${items.length}`);

  const ids = new Set();
  const names = new Set();
  const countsByCategory = new Map(SHAPE_CATEGORIES.map((c) => [c.id, 0]));

  for (const item of items) {
    assert.equal(item.status, "published");
    assert.equal(item.created, 0);
    assert.equal(typeof item.id, "string");
    assert.ok(item.id.length > 0);
    assert.equal(typeof item.name, "string");
    assert.ok(item.name.length > 0);
    assert.ok(!item.name.includes(" · "), `name should not have a group prefix: ${item.name}`);
    assert.ok(!ids.has(item.id), `duplicate item id: ${item.id}`);
    assert.ok(!names.has(item.name), `duplicate item name: ${item.name}`);
    ids.add(item.id);
    names.add(item.name);

    assert.ok(categoryById(item.category), `invalid taxonomy category "${item.category}" on ${item.name}`);
    countsByCategory.set(item.category, (countsByCategory.get(item.category) ?? 0) + 1);

    assert.ok(Array.isArray(item.keywords), `keywords must be an array on ${item.name}`);
    assert.ok(
      item.keywords.length >= 3 && item.keywords.length <= 8,
      `${item.name} must have 3..8 keywords, got ${item.keywords.length}`,
    );
    const seenKw = new Set();
    for (const kw of item.keywords) {
      assert.equal(typeof kw, "string", `non-string keyword on ${item.name}`);
      assert.ok(kw.length > 0, `empty keyword on ${item.name}`);
      assert.equal(kw, kw.toLowerCase(), `keyword "${kw}" must be lowercase on ${item.name}`);
      assert.equal(kw, kw.trim(), `keyword "${kw}" has surrounding whitespace on ${item.name}`);
      assert.ok(!seenKw.has(kw), `duplicate keyword "${kw}" on ${item.name}`);
      seenKw.add(kw);
    }
  }

  for (const cat of SHAPE_CATEGORIES) {
    const count = countsByCategory.get(cat.id) ?? 0;
    assert.ok(count >= 8, `category "${cat.id}" has only ${count} items (need at least 8)`);
  }
});

test("all previous 70 starter ids are preserved", () => {
  const currentIds = new Set(starterLibraryIndex().map((entry) => entry.id));
  for (const oldId of PREVIOUS_70_IDS) {
    assert.ok(currentIds.has(oldId), `missing preserved starter id: ${oldId}`);
  }
});

test("output is strictly deterministic across fresh builds", async () => {
  const first = JSON.stringify(starterLibraryItems());
  const freshMod = await import("../src/model/starter-library.js?determinism=1");
  const second = JSON.stringify(freshMod.starterLibraryItems());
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
