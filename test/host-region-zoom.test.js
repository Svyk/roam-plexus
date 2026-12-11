import assert from "node:assert/strict";
import test from "node:test";

import { ZOOM_IN_MS, regionView, zoomIntoRegion } from "../src/host/region-zoom.js";
import { baseElement } from "../src/model/embeds.js";

function fakeApp() {
  const views = [];
  const app = {
    state: { width: 1000, height: 800, scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0 },
    getSceneElements: () => [baseElement("a", "rectangle", 0, 0, 2000, 1000), baseElement("b", "rectangle", 100, 100, 100, 80)],
    updateScene({ appState }) {
      if (appState.zoom) views.push({ ...appState });
      Object.assign(app.state, appState);
    },
  };
  return { app, views };
}

const clock = () => {
  let t = 0;
  return {
    raf: (fn) => setImmediate(() => { t += 50; fn(); }),
    now: () => t,
  };
};

test("a region opens from the whole drawing, eases in over about 450 ms and pulses once", async () => {
  assert.equal(ZOOM_IN_MS, 450);
  const { app, views } = fakeApp();
  const c = clock();
  const rings = [];
  const out = await zoomIntoRegion(app, [100, 100, 200, 180], { doc: null, maxZoom: 4, raf: c.raf, now: c.now, ring: (o) => rings.push(o) });
  assert.equal(out.moved, true);
  assert.equal(out.aborted, false);
  const whole = views[0].zoom.value;
  const last = views.at(-1).zoom.value;
  assert.ok(whole < 1, "starts on the whole drawing");
  assert.equal(last, regionView(app, [100, 100, 200, 180], { maxZoom: 4 }).zoom);
  assert.ok(views.length > 5, "several frames");
  assert.equal(rings.length, 1);
  assert.ok(Math.abs(rings[0].rect.width - 100 * last) < 1e-6);
});

test("no motion: the view jumps and the ring still marks the region", async () => {
  const { app, views } = fakeApp();
  const rings = [];
  const out = await zoomIntoRegion(app, [100, 100, 200, 180], { doc: null, animate: false, ring: (o) => rings.push(o) });
  assert.equal(out.moved, true);
  assert.equal(views.length, 1);
  assert.equal(rings.length, 1);
});

test("z=100 keeps the region at zoom 1; pulse:false draws no ring", async () => {
  const { app, views } = fakeApp();
  const rings = [];
  await zoomIntoRegion(app, [100, 100, 200, 180], { doc: null, animate: false, maxZoom: 1, minZoom: 1, pulse: false, ring: (o) => rings.push(o) });
  assert.equal(views.at(-1).zoom.value, 1);
  assert.equal(rings.length, 0);
});

test("a broken app resolves without throwing", async () => {
  const out = await zoomIntoRegion({ state: {}, updateScene() { throw new Error("x"); } }, [0, 0, 10, 10], { doc: null, animate: false, ring: () => {} });
  assert.equal(out.aborted, false);
});
