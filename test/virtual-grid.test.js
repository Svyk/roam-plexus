import assert from "node:assert/strict";
import test from "node:test";

import { computeGridWindow, MAX_WINDOW_TILES } from "../src/model/virtual-grid.js";
import { createLoadQueue, createLru, createStoreBinding } from "../src/model/resource-tools.js";
import { createResourceTab } from "../src/view/resource-browser.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

test("computeGridWindow calculates columns, spacers, and rendered range for scroll offsets and widths", () => {
  const empty = computeGridWindow({ total: 0, containerWidth: 320, viewportHeight: 600 });
  assert.equal(empty.rendered, 0);
  assert.equal(empty.totalHeight, 0);

  // Width 320, minTileWidth 96, gap 8 -> floor((320 + 8) / 104) = 3 columns.
  const top = computeGridWindow({ total: 5000, scrollTop: 0, viewportHeight: 600, containerWidth: 320 });
  assert.equal(top.columns, 3);
  assert.equal(top.startIndex, 0);
  assert.equal(top.topSpacer, 0);
  assert.ok(top.bottomSpacer > 0);
  assert.ok(top.rendered > 0 && top.rendered <= MAX_WINDOW_TILES);

  // Scrolled halfway down 5,000 items.
  const mid = computeGridWindow({ total: 5000, scrollTop: top.totalHeight / 2, viewportHeight: 600, containerWidth: 320 });
  assert.ok(mid.startIndex > 2000 && mid.startIndex < 3000, `startIndex=${mid.startIndex}`);
  assert.ok(mid.topSpacer > 0 && mid.bottomSpacer > 0);
  assert.ok(mid.rendered <= MAX_WINDOW_TILES);

  // Scrolled all the way to the bottom.
  const end = computeGridWindow({ total: 5000, scrollTop: top.totalHeight, viewportHeight: 600, containerWidth: 320 });
  assert.equal(end.endIndex, 5000);
  assert.equal(end.bottomSpacer, 0);
  assert.ok(end.rendered <= MAX_WINDOW_TILES);
});

test("computeGridWindow keeps rendered tiles <= 150 for 5,000 items across wide and narrow viewports", () => {
  const configs = [
    { containerWidth: 220, viewportHeight: 500 },
    { containerWidth: 320, viewportHeight: 800 },
    { containerWidth: 540, viewportHeight: 900 },
    { containerWidth: 900, viewportHeight: 1200 },
    { containerWidth: 320, viewportHeight: 800, listMode: true },
  ];
  for (const cfg of configs) {
    for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
      const probe = computeGridWindow({ total: 5000, scrollTop: 0, ...cfg });
      const win = computeGridWindow({ total: 5000, scrollTop: probe.totalHeight * frac, ...cfg });
      assert.ok(win.rendered <= 150, `rendered ${win.rendered} tiles (> 150) for ${JSON.stringify(cfg)} at frac=${frac}`);
      assert.ok(win.rendered > 0);
    }
  }
});

test("createResourceTab with virtual:true renders <= 150 DOM tile nodes when scrolling 5,000 items", async () => {
  const doc = new FakeDoc();
  const pane = doc.createElement("div");
  pane.clientWidth = 340;
  pane.clientHeight = 640;
  pane.scrollTop = 0;
  doc.body.append(pane);

  const items = Array.from({ length: 5000 }, (_, i) => ({
    kind: "library", id: `s-${i}`, key: `library:s-${i}`, name: `Shape ${i}`, meta: "", rev: "1",
  }));
  const tab = createResourceTab({
    id: "library",
    title: "Library",
    virtual: true,
    load: () => items,
    thumb: () => null,
    onActivate: () => {},
  }, {
    doc,
    store: createStoreBinding(),
    queue: createLoadQueue(),
    thumbCache: createLru(50),
    askCollection: () => {},
    removeFromCollection: () => {},
    deleteCollection: () => {},
  });

  tab.render(pane);
  const tilesAtTop = pane.findAll("plexus-rb-tile");
  assert.ok(tilesAtTop.length > 0 && tilesAtTop.length <= 150, `top tiles=${tilesAtTop.length}`);
  assert.equal(tilesAtTop[0].getAttribute("data-key"), "library:s-0");

  // Scroll to middle and fire scroll event.
  pane.scrollTop = 60000;
  fire(pane, "scroll", {});
  const tilesAtMid = pane.findAll("plexus-rb-tile");
  assert.ok(tilesAtMid.length > 0 && tilesAtMid.length <= 150, `mid tiles=${tilesAtMid.length}`);
  assert.notEqual(tilesAtMid[0].getAttribute("data-key"), "library:s-0");

  tab.dispose();
});
