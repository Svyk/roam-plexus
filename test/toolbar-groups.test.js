import assert from "node:assert/strict";
import test from "node:test";

import { BTN_W, GROUPS, ITEMS, LABEL_MODES, MORE_W, labelMode, planOverflow } from "../src/model/toolbar-groups.js";
import { uiIcon } from "../src/model/ui-icons.js";
import { budget } from "./helpers-bench.js";

test("every bar item has a name, a short name, a plain hint under 60 chars, an icon that exists, and a known group", () => {
  assert.equal(new Set(ITEMS.map((i) => i.key)).size, ITEMS.length);
  for (const item of ITEMS) {
    assert.ok(item.name && item.short, item.key);
    assert.equal(typeof item.hint, "string", `${item.key} hint`);
    assert.ok(item.hint.trim().length > 0 && item.hint.length < 60, `${item.key} hint length ${item.hint.length}`);
    assert.ok(GROUPS.includes(item.group), item.key);
    assert.ok(uiIcon(item.icon), `${item.key} icon ${item.icon}`);
  }
  assert.ok(uiIcon("chevron-down") && uiIcon("ellipsis"));
  assert.deepEqual(ITEMS.map((i) => i.group), [...ITEMS.map((i) => i.group)].sort((a, b) => GROUPS.indexOf(a) - GROUPS.indexOf(b)));
});

test("labelMode accepts under, icons, and names and falls back to under", () => {
  assert.deepEqual(LABEL_MODES, ["under", "icons", "names"]);
  assert.equal(labelMode("under"), "under");
  assert.equal(labelMode("names"), "names");
  assert.equal(labelMode("icons"), "icons");
  for (const bad of [undefined, null, "", "Names", "Under", 3, {}]) assert.equal(labelMode(bad), "under");
});

const items = (...spec) => spec.flatMap(([group, n, width = BTN_W]) => Array.from({ length: n }, () => ({ group, width })));

test("planOverflow keeps everything when it fits and reports no overflow", () => {
  const list = items(["a", 3], ["b", 2]);
  const need = 8 + 5 * BTN_W + 2 * 2 + 1 * 11 + 1 * 2;
  assert.deepEqual(planOverflow({ items: list, available: need }), { keep: 5, overflow: false });
  assert.deepEqual(planOverflow({ items: list, available: 5000 }), { keep: 5, overflow: false });
  assert.deepEqual(planOverflow({ items: [], available: 10 }), { keep: 0, overflow: false });
  assert.deepEqual(planOverflow({ items: list, available: NaN }), { keep: 5, overflow: false });
});

test("planOverflow drops whole groups from the right first, then single items from the first group", () => {
  const list = items(["a", 4], ["b", 3], ["c", 3]);
  const widthFor = (keep, groups) => 8 + keep * BTN_W + (keep - groups) * 2 + (groups - 1) * 11;
  assert.deepEqual(planOverflow({ items: list, available: widthFor(7, 2) + MORE_W }), { keep: 7, overflow: true });
  assert.deepEqual(planOverflow({ items: list, available: widthFor(7, 2) + MORE_W - 1 }), { keep: 4, overflow: true }, "one px short drops the whole second group");
  assert.deepEqual(planOverflow({ items: list, available: widthFor(4, 1) + MORE_W }), { keep: 4, overflow: true });
  assert.deepEqual(planOverflow({ items: list, available: widthFor(3, 1) + MORE_W }), { keep: 3, overflow: true });
  assert.deepEqual(planOverflow({ items: list, available: widthFor(1, 1) + MORE_W }), { keep: 1, overflow: true });
});

test("planOverflow always keeps one item, even with no room", () => {
  const list = items(["a", 3], ["b", 3]);
  assert.deepEqual(planOverflow({ items: list, available: 0 }), { keep: 1, overflow: true });
  assert.deepEqual(planOverflow({ items: list, available: -50 }), { keep: 1, overflow: true });
});

test("planOverflow uses each item's own width and falls back to 30 for a missing one", () => {
  const list = [{ group: "a", width: 90 }, { group: "a", width: 90 }, { group: "a" }, { group: "a", width: 0 }];
  assert.equal(planOverflow({ items: list, available: 8 + 90 + 2 + 90 + 2 + 30 + 2 + 30 }).overflow, false);
  assert.equal(planOverflow({ items: list, available: 8 + 90 + 2 + 90 + 2 + 30 + 2 + 29 }).overflow, true);
});

test("planOverflow with measured per-button widths in under mode", () => {
  // Varied widths representative of short labels under icons (e.g. "Fill" 34px vs "Mind map" 56px, "Commands" 60px).
  const list = [
    { group: "create", width: 44 }, // Region
    { group: "create", width: 40 }, // Image
    { group: "create", width: 48 }, // Frames
    { group: "create", width: 56 }, // Mind map
    { group: "view", width: 46 },   // Present
    { group: "view", width: 48 },   // Outline
    { group: "panels", width: 46 }, // Browse
    { group: "panels", width: 60 }, // Commands
  ];
  const moreW = 36 + 11; // measured 36px "More" button + 11px group gap
  // Total = 8 + (44+2+40+2+48+2+56) + 11 + (46+2+48) + 11 + (46+2+60) = 8 + 194 + 11 + 96 + 11 + 108 = 428
  assert.deepEqual(planOverflow({ items: list, available: 428, more: moreW }), { keep: 8, overflow: false });
  // One px too narrow -> drops the panels group (keep 6 = 8 + 194 + 11 + 96 = 309, + 47 = 356 <= 427)
  assert.deepEqual(planOverflow({ items: list, available: 427, more: moreW }), { keep: 6, overflow: true });
  // Exact fit for first two groups + More = 356
  assert.deepEqual(planOverflow({ items: list, available: 356, more: moreW }), { keep: 6, overflow: true });
  // One px less -> drops whole view group (keep 4 = 8 + 194 = 202, + 47 = 249)
  assert.deepEqual(planOverflow({ items: list, available: 355, more: moreW }), { keep: 4, overflow: true });
  // Below 249 -> drops "Mind map" (56px) from create group (keep 3 = 8 + 44 + 2 + 40 + 2 + 48 = 144, + 47 = 191)
  assert.deepEqual(planOverflow({ items: list, available: 248, more: moreW }), { keep: 3, overflow: true });
});

test("planOverflow is linear: 20000 items plan in well under 50 ms", () => {
  const list = items(["a", 10000], ["b", 10000]);
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const t = performance.now();
    planOverflow({ items: list, available: 300 });
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});
