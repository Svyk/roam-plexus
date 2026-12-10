import assert from "node:assert/strict";
import test from "node:test";

import { BTN_W, GROUPS, ITEMS, MORE_W, labelMode, planOverflow } from "../src/model/toolbar-groups.js";
import { uiIcon } from "../src/model/ui-icons.js";
import { budget } from "./helpers-bench.js";

test("every bar item has a name, a short name, an icon that exists, and a known group", () => {
  assert.equal(new Set(ITEMS.map((i) => i.key)).size, ITEMS.length);
  for (const item of ITEMS) {
    assert.ok(item.name && item.short, item.key);
    assert.ok(GROUPS.includes(item.group), item.key);
    assert.ok(uiIcon(item.icon), `${item.key} icon ${item.icon}`);
  }
  assert.ok(uiIcon("chevron-down") && uiIcon("ellipsis"));
  assert.deepEqual(ITEMS.map((i) => i.group), [...ITEMS.map((i) => i.group)].sort((a, b) => GROUPS.indexOf(a) - GROUPS.indexOf(b)));
});

test("labelMode accepts icons and names and falls back to icons", () => {
  assert.equal(labelMode("names"), "names");
  assert.equal(labelMode("icons"), "icons");
  for (const bad of [undefined, null, "", "Names", 3, {}]) assert.equal(labelMode(bad), "icons");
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
