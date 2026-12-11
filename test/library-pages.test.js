import assert from "node:assert/strict";
import test from "node:test";

import { libraryPages, panelHooks } from "../src/host/library-pages.js";
import { DEVICE, LIBRARY_CAP } from "../src/model/library-store.js";
import { fakeGraph } from "./helpers-library-graph.js";

const rect = (id, x = 0, extra = {}) => ({ id, type: "rectangle", x, y: 0, width: 100, height: 50, isDeleted: false, groupIds: [], boundElements: null, version: 1, ...extra });
const image = (id) => ({ ...rect(id), type: "image" });

function setup(opts = {}) {
  const g = fakeGraph(opts);
  let k = 0;
  const env = { host: g.host, api: g.api, plexus: () => g.plexus, editor: g.editor, newId: () => `n${++k}`, toast: () => {} };
  const pages = libraryPages(env, { fresh: true, sleep: () => Promise.resolve() });
  return { g, env, pages };
}
const quiet = async (fn) => {
  const warn = console.warn;
  console.warn = () => {};
  try { return await fn(); } finally { console.warn = warn; }
};

test("create makes the page Plexus/Libraries/<name>; a clean name, no duplicates, no reserved name", async () => {
  const { g, pages } = setup();
  assert.deepEqual(await pages.create("  Arrows [[x]] "), { name: "Arrows x" });
  assert.ok(g.titles.has("Plexus/Libraries/Arrows x"));
  assert.deepEqual(pages.list().map((l) => l.name), ["Arrows x"]);
  assert.match((await pages.create("arrows X")).error, /exists/);
  assert.match((await pages.create("This device")).error, /editor library/);
  assert.match((await pages.create("  ")).error, /name/);
  assert.equal(g.titles.size, 1);
});

test("shapes lists the name blocks in order with their drawing blocks; elementsOf reads the live elements", () => {
  const { g, pages } = setup();
  g.seedPage("Plexus/Libraries/Pumps", [{ name: "Big pump", elements: [rect("a"), rect("b", 5, { isDeleted: true })] }, { name: "Valve", elements: [rect("c")] }]);
  g.seedPage("Plexus/Templates", [{ name: "Not a library", elements: [rect("z")] }]);
  assert.deepEqual(pages.list().map((l) => l.name), ["Pumps"]);
  const shapes = pages.shapes("Pumps");
  assert.deepEqual(shapes.map((s) => s.name), ["Big pump", "Valve"]);
  assert.deepEqual(pages.elementsOf(shapes[0]).map((e) => e.id), ["a"]);
  assert.deepEqual(pages.shapes("Missing"), []);
  assert.equal(pages.shapeCount("Pumps"), 2);
});

test("addShapes writes collapsed plain-text shape blocks with plexus-shape payloads directly without touching the editor", async () => {
  const { g, pages } = setup();
  await pages.create("Arrows");
  const res = await pages.addShapes("Arrows", [{ name: "Up", elements: [rect("a")] }, { name: "", elements: [rect("b"), rect("c", 200)] }]);
  assert.equal(res.added, 2);
  assert.equal(res.failed, 0);
  assert.equal(res.error, null);
  const shapes = pages.shapes("Arrows");
  assert.deepEqual(shapes.map((s) => s.name), ["Up", "Shape 2"]);
  assert.deepEqual(shapes.map((s) => s.format), ["shape", "shape"]);
  assert.equal(g.host.pullBlock(shapes[0].uid).open, false, "shape block is collapsed");
  assert.equal((await pages.loadElements(shapes[1])).length, 2);
  assert.notEqual((await pages.loadElements(shapes[0]))[0].id, "a");
  assert.equal(g.state.minimized, 0, "editor is never closed");
  assert.equal(g.log.opens.length, 0, "no drawings or sidebar windows opened");
  assert.equal(g.log.sidebarRemoved.length, 0);
  assert.equal(g.editor().drawingUid, "orig00001");
});

test("panelHooks are left untouched because direct block writes never close the editor", async () => {
  const { g, env, pages } = setup();
  await pages.create("Arrows");
  const calls = [];
  panelHooks.set(env, { snapshot: () => { calls.push("snapshot"); return {}; }, restore: () => { calls.push("restore"); } });
  await pages.addShapes("Arrows", [{ name: "Up", elements: [rect("a")] }]);
  assert.deepEqual(calls, []);
  assert.equal(g.log.opens.length, 0);
});

test("without an open drawing addShapes still writes directly via block.create", async () => {
  const { g, pages } = setup({ original: null });
  await pages.create("Arrows");
  const res = await pages.addShapes("Arrows", [{ name: "Up", elements: [rect("a")] }]);
  assert.equal(res.added, 1);
  assert.equal(g.log.opens.length, 0);
});

test("a library has a soft limit of 10,000 shapes: writing above it succeeds and returns a warning", async () => {
  const { g, pages } = setup();
  const pageUid = g.seedPage("Plexus/Libraries/Full");
  const pageBlock = g.blocks.get(pageUid);
  for (let i = 0; i < LIBRARY_CAP; i += 1) {
    const id = `stub${i}`;
    pageBlock.children.push(id);
    g.blocks.set(id, { uid: id, string: `S${i}`, parent: pageUid, open: false, children: [], editTime: 1 });
  }
  const res = await quiet(() => pages.addShapes("Full", [{ name: "Extra", elements: [rect("a")] }]));
  assert.equal(res.added, 1);
  assert.equal(res.error, null);
  assert.match(res.warning, /over 10,000 shapes/);
  assert.equal(g.log.opens.length, 0);
});

test("a shape that fails during block creation is cleaned up and reported as failed", async () => {
  const { g, pages } = setup();
  await pages.create("Arrows");
  // Fail on the child block creation after the parent shape block is created.
  const origCreate = g.api.data.block.create;
  let count = 0;
  g.api.data.block.create = async (arg) => {
    count += 1;
    if (count === 2) throw new Error("child write failed");
    return origCreate(arg);
  };
  const res = await quiet(() => pages.addShapes("Arrows", [{ name: "Up", elements: [rect("a")] }]));
  assert.equal(res.added, 0);
  assert.equal(res.failed, 1);
  assert.ok(res.error);
  assert.deepEqual(pages.shapes("Arrows"), []);
  assert.equal(g.host.pullBlock(g.titles.get("Plexus/Libraries/Arrows")).children.length, 0, "partially written shape block cleaned up");
  assert.equal(g.editor().drawingUid, "orig00001");
});

test("renaming a library renames its page; deleting it removes the page and leaves other drawings alone", async () => {
  const { g, pages } = setup();
  const other = g.seedPage("Plexus/Libraries/Other", [{ name: "S", elements: [rect("o")] }]);
  g.seedPage("Plexus/Libraries/Old", [{ name: "S", elements: [rect("a")] }]);
  const drawingsBefore = [...g.drawings.keys()];
  assert.deepEqual(await pages.rename("Old", "New name"), { name: "New name" });
  assert.deepEqual(pages.list().map((l) => l.name), ["New name", "Other"]);
  assert.match((await pages.rename("New name", "other")).error, /exists/);
  assert.deepEqual(await pages.rename("Other", "OTHER"), { name: "OTHER" });
  assert.equal(g.titles.get("Plexus/Libraries/OTHER"), other);
  assert.deepEqual(await pages.remove("New name"), { name: "New name" });
  assert.deepEqual(pages.list().map((l) => l.name), ["OTHER"]);
  assert.equal(pages.shapes("OTHER").length, 1);
  assert.ok(drawingsBefore.length >= 2);
  assert.deepEqual(await pages.remove("Gone"), { name: "Gone" });
});

test("renameShape writes plain text; removeShapes deletes the blocks", async () => {
  const { g, pages } = setup();
  g.seedPage("Plexus/Libraries/L", [{ name: "A", elements: [rect("a")] }, { name: "B", elements: [rect("b")] }]);
  const [a, b] = pages.shapes("L");
  assert.deepEqual(await pages.renameShape(a.blockUid, "  [[Pump]]  #tag:: x "), { name: "Pump tag x" });
  assert.match((await pages.renameShape(a.blockUid, " [[ ]] ")).error, /name/);
  assert.equal(pages.shapes("L")[0].name, "Pump tag x");
  assert.deepEqual(await pages.removeShapes([b.blockUid]), { removed: 1 });
  assert.deepEqual(pages.shapes("L").map((s) => s.blockUid), [a.blockUid]);
});

test("a second write while one runs is refused", async () => {
  const { pages } = setup();
  await pages.create("Arrows");
  const first = pages.addShapes("Arrows", [{ name: "Up", elements: [rect("a")] }]);
  const second = await pages.addShapes("Arrows", [{ name: "Down", elements: [rect("b")] }]);
  assert.match(second.error, /being written/);
  assert.equal((await first).added, 1);
});

test("move from This device to a library copies first, then removes the device shapes it copied", async () => {
  const device = { items: [{ id: "d1", name: "Pump", elements: [rect("p")] }, { id: "d2", name: "Valve", elements: [rect("v")] }], calls: [] };
  const { pages } = setup({ device });
  await pages.create("Arrows");
  const items = [{ source: "library", name: "Pump", libId: "d1", elements: device.items[0].elements }];
  const res = await pages.transfer({ from: DEVICE, to: "Arrows", items, move: true });
  assert.equal(res.count, 1);
  assert.equal(res.error, null);
  assert.deepEqual(pages.shapes("Arrows").map((s) => s.name), ["Pump"]);
  assert.deepEqual(device.items.map((i) => i.id), ["d2"]);
  assert.equal(device.calls.at(-1).merge, false);
});

test("copy from a library to This device merges new items and keeps the source", async () => {
  const device = { items: [], calls: [] };
  const { g, pages } = setup({ device });
  g.seedPage("Plexus/Libraries/Arrows", [{ name: "Up", elements: [rect("a"), rect("b", 100)] }]);
  const items = pages.shapes("Arrows").map((s) => ({ source: "page", library: "Arrows", name: s.name, blockUid: s.blockUid, drawingUid: s.drawingUid }));
  const res = await pages.transfer({ from: "Arrows", to: DEVICE, items, move: false });
  assert.equal(res.count, 1);
  assert.equal(device.calls[0].merge, true);
  assert.equal(device.calls[0].libraryItems[0].name, "Up");
  assert.equal(device.calls[0].libraryItems[0].elements.length, 2);
  assert.equal(pages.shapes("Arrows").length, 1);
});

test("move between two libraries removes the source shapes only after the copy verified", async () => {
  const { g, pages } = setup();
  g.seedPage("Plexus/Libraries/A", [{ name: "One", elements: [rect("a")] }, { name: "Two", elements: [rect("b")] }]);
  await pages.create("B");
  const items = pages.shapes("A").slice(0, 1).map((s) => ({ source: "page", library: "A", name: s.name, blockUid: s.blockUid, drawingUid: s.drawingUid }));
  const res = await pages.transfer({ from: "A", to: "B", items, move: true });
  assert.equal(res.count, 1);
  assert.deepEqual(pages.shapes("A").map((s) => s.name), ["Two"]);
  assert.deepEqual(pages.shapes("B").map((s) => s.name), ["One"]);
});

test("a failed copy never removes the source on a move", async () => {
  const { g, pages } = setup({ createFails: true });
  g.seedPage("Plexus/Libraries/A", [{ name: "One", elements: [rect("a")] }]);
  await pages.create("B");
  const items = pages.shapes("A").map((s) => ({ source: "page", library: "A", name: s.name, blockUid: s.blockUid, drawingUid: s.drawingUid, dataUid: s.dataUid, format: s.format }));
  const res = await quiet(() => pages.transfer({ from: "A", to: "B", items, move: true }));
  assert.equal(res.count, 0);
  assert.equal(pages.shapes("A").length, 1);
});

test("images are left out and counted; a shape of only images adds nothing", async () => {
  const { pages } = setup();
  await pages.create("Arrows");
  const res = await pages.add("Arrows", [{ name: "Mixed", elements: [rect("a"), image("i")] }, { name: "Photo", elements: [image("j")] }]);
  assert.equal(res.added, 1);
  assert.equal(res.skipped, 1);
  assert.deepEqual(res.ok, [true, false]);
  assert.equal(pages.elementsOf(pages.shapes("Arrows")[0]).length, 1);
  const none = await pages.add("Arrows", [{ name: "Photo", elements: [image("j")] }]);
  assert.equal(none.added, 0);
  assert.match(none.error, /Nothing/);
});

test("the editor library is not available without an open drawing that has one", async () => {
  const { pages } = setup({ original: null });
  assert.equal(pages.device(), null);
  const res = await pages.add(DEVICE, [{ name: "S", elements: [rect("a")] }]);
  assert.match(res.error, /Open a drawing/);
  const gone = await pages.removeItems(DEVICE, [{ libId: "x" }]);
  assert.match(gone.error, /Open a drawing/);
});

test("removeItems drops device shapes by id and page shapes by block", async () => {
  const device = { items: [{ id: "d1", elements: [rect("p")] }, { id: "d2", elements: [rect("q")] }], calls: [] };
  const { g, pages } = setup({ device });
  assert.deepEqual(await pages.removeItems(DEVICE, [{ libId: "d1" }]), { removed: 1 });
  assert.deepEqual(device.items.map((i) => i.id), ["d2"]);
  g.seedPage("Plexus/Libraries/L", [{ name: "A", elements: [rect("a")] }]);
  const [s] = pages.shapes("L");
  assert.deepEqual(await pages.removeItems("L", [{ blockUid: s.blockUid }]), { removed: 1 });
  assert.equal(pages.shapes("L").length, 0);
});
