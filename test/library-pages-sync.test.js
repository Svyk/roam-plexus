import assert from "node:assert/strict";
import test from "node:test";

import { libraryPages } from "../src/host/library-pages.js";
import { DEVICE } from "../src/model/library-store.js";
import { fakeGraph } from "./helpers-library-graph.js";

const rect = (id, x = 0) => ({ id, type: "rectangle", x, y: 0, width: 100, height: 50, isDeleted: false, groupIds: [], boundElements: null, version: 1 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setup({ device = null, original = "orig00001", watches = true } = {}) {
  const g = fakeGraph({ device, original });
  const adds = [];
  const removes = [];
  if (watches) {
    g.api.data.addPullWatch = (pattern, ident, handler) => { adds.push({ pattern, ident, handler }); };
    g.api.data.removePullWatch = (pattern, ident, handler) => { removes.push({ pattern, ident, handler }); };
  }
  let k = 0;
  const closeHandlers = new Set();
  const env = {
    host: g.host, api: g.api, plexus: () => g.plexus, editor: g.editor, newId: () => `n${++k}`,
    onEditorClose: (fn) => { closeHandlers.add(fn); return () => closeHandlers.delete(fn); },
  };
  return { g, env, adds, removes, closeHandlers, pages: libraryPages(env, { fresh: true }) };
}

test("watch puts one pull watch on each library page and follows the list", () => {
  const s = setup();
  const a = s.g.seedPage("Plexus/Libraries/Arrows");
  const w = s.pages.watch(() => {});
  w.sync();
  assert.equal(s.adds.length, 1);
  assert.equal(s.adds[0].ident, `[:block/uid "${a}"]`);
  w.sync();
  assert.equal(s.adds.length, 1, "a second sync adds nothing");
  s.g.seedPage("Plexus/Libraries/Pumps");
  w.sync();
  assert.equal(s.adds.length, 2);
  s.g.titles.delete("Plexus/Libraries/Arrows");
  w.sync();
  assert.equal(s.removes.length, 1);
  assert.equal(w.count(), 1);
  w.stop();
  assert.equal(s.removes.length, 2);
  assert.equal(w.count(), 0);
});

test("a changed library page calls back once after the debounce; an identical pull does not", async () => {
  const s = setup();
  s.g.seedPage("Plexus/Libraries/Arrows");
  let calls = 0;
  const w = s.pages.watch(() => { calls += 1; });
  w.sync();
  const { handler } = s.adds[0];
  handler({ ":block/children": [] }, { ":block/children": [] });
  await sleep(220);
  assert.equal(calls, 0);
  handler({ ":block/children": [] }, { ":block/children": [{ ":block/uid": "n" }] });
  handler({ ":block/children": [{ ":block/uid": "n" }] }, { ":block/children": [{ ":block/uid": "n" }, { ":block/uid": "m" }] });
  await sleep(220);
  assert.equal(calls, 1);
  w.stop();
  handler({}, { x: 1 });
  await sleep(220);
  assert.equal(calls, 1, "a stopped watch stays quiet");
});

test("watch without pull watches in the Roam API does nothing and costs nothing", () => {
  const s = setup({ watches: false });
  s.g.seedPage("Plexus/Libraries/Arrows");
  const w = s.pages.watch(() => {});
  w.sync();
  assert.equal(w.count(), 0);
  w.stop();
});

test("onWritten runs after a write releases its lock, and stops when removed", async () => {
  const s = setup();
  const seen = [];
  const off = s.pages.onWritten(() => seen.push(s.pages.busy()));
  const made = await s.pages.create("Arrows");
  assert.equal(made.name, "Arrows");
  assert.deepEqual(seen, [false]);
  off();
  await s.pages.create("Pumps");
  assert.equal(seen.length, 1);
});

test("a transfer names the shapes that moved and the ones that stayed", async () => {
  const device = { items: [{ id: "d1", name: "Pump", elements: [rect("p")] }, { id: "d2", name: "Valve", elements: [rect("v")] }], calls: [] };
  const s = setup({ device });
  s.g.seedPage("Plexus/Libraries/Plant");
  const items = [
    { source: "library", libId: "d1", name: "Pump", elements: [rect("p")] },
    { source: "library", libId: "d2", name: "Valve", elements: [rect("v")] },
  ];
  const res = await s.pages.transfer({ from: DEVICE, to: "Plant", items, move: true });
  assert.equal(res.count, 2);
  assert.deepEqual(res.moved, ["Pump", "Valve"]);
  assert.deepEqual(res.kept, []);
  assert.deepEqual(device.items, []);
});

test("a failed shape is reported by name and its source copy is kept", async () => {
  const device = { items: [{ id: "d1", name: "Pump", elements: [rect("p")] }, { id: "d2", name: "Empty", elements: [] }], calls: [] };
  const s = setup({ device });
  s.g.seedPage("Plexus/Libraries/Plant");
  const items = [
    { source: "library", libId: "d1", name: "Pump", elements: [rect("p")] },
    { source: "library", libId: "d2", name: "Empty", elements: [] },
  ];
  const res = await s.pages.transfer({ from: DEVICE, to: "Plant", items, move: true });
  assert.equal(res.count, 1);
  assert.deepEqual(res.moved, ["Pump"]);
  assert.deepEqual(res.kept, ["Empty"]);
  assert.deepEqual(device.items.map((i) => i.id), ["d2"]);
});

test("a batch of ten shapes closes and reopens the drawing once", async () => {
  const device = { items: [], calls: [] };
  const s = setup({ device });
  s.g.seedPage("Plexus/Libraries/Plant");
  const shapes = Array.from({ length: 10 }, (_, i) => ({ name: `S${i}`, elements: [rect(`r${i}`, i * 10)] }));
  const res = await s.pages.add("Plant", shapes);
  assert.equal(res.added, 10);
  assert.equal(s.g.log.opens.filter((o) => o.uid === "orig00001").length, 1, "the original drawing is reopened once");
  assert.equal(s.g.state.minimized, 11, "one minimize for the original drawing, one for each new shape");
});

test("closing the drawing wakes on the editor's close event instead of waiting for a poll", async () => {
  const s = setup();
  let polls = 0;
  const pages = libraryPages({ ...s.env, plexus: () => s.g.plexus }, { fresh: true, sleep: (ms) => { polls += 1; return new Promise((r) => setTimeout(r, ms)); } });
  const outer = s.g.state.editor.outer;
  const click = outer.querySelector("minimize").click;
  outer.querySelector = () => ({ click: () => { setTimeout(() => { click(); for (const fn of s.closeHandlers) fn(); }, 5); } });
  s.g.seedPage("Plexus/Libraries/Plant");
  const res = await pages.add("Plant", [{ name: "One", elements: [rect("a")] }]);
  assert.equal(res.added, 1);
  assert.ok(polls < 40, `${polls} polls`);
});
