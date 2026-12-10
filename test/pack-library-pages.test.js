import assert from "node:assert/strict";
import test from "node:test";

import { libraryFile } from "../src/model/library-tools.js";
import * as library from "../src/packs/library.js";
import { fakeGraph } from "./helpers-library-graph.js";

const rect = (id, x = 0, extra = {}) => ({ id, type: "rectangle", x, y: 0, width: 100, height: 50, isDeleted: false, groupIds: [], boundElements: null, version: 1, ...extra });

function setup({ device = null, live = [rect("a"), rect("b", 300)], forms = [], picks = [], file = null, scripted = false, original = "orig00001" } = {}) {
  const g = fakeGraph({ device, original });
  const toasts = [];
  const downloads = [];
  const picked = [];
  let k = 0;
  const env = {
    doc: {}, win: null,
    host: g.host, api: g.api, plexus: () => g.plexus, editor: g.editor,
    need: () => (g.editor() ? { app: g.state.app, drawingUid: "orig00001" } : (toasts.push("need"), null)),
    selected: () => live,
    toast: (m) => toasts.push(m),
    insert: () => true,
    form: async () => forms.shift() ?? null,
    pick: async (spec) => { picked.push(spec); const p = picks.shift(); return typeof p === "string" ? spec.items.find((i) => i.id === p) ?? null : typeof p === "number" ? spec.items[p] ?? null : null; },
    scripted: () => scripted,
    newId: () => `n${++k}`,
    center: () => ({ x: 0, y: 0 }),
    pickFile: async () => file,
    download: (doc, name, text) => { downloads.push({ name, text }); return true; },
  };
  return { g, env, toasts, downloads, picked };
}
const row = (env, id) => library.commands(env).find((r) => r.id === id);
const pagesOf = (g) => [...g.titles.keys()].filter((t) => t.startsWith("Plexus/Libraries/")).map((t) => t.slice("Plexus/Libraries/".length));

test("New shape library creates the page; an existing or empty name is refused; cancel writes nothing", async () => {
  const s = setup({ forms: [{ name: "Arrows" }, { name: "arrows" }, { name: " " }] });
  await row(s.env, "newLibrary").run({});
  assert.deepEqual(pagesOf(s.g), ["Arrows"]);
  assert.equal(s.toasts.at(-1), "Created library Arrows");
  await row(s.env, "newLibrary").run({});
  assert.match(s.toasts.at(-1), /exists/);
  await row(s.env, "newLibrary").run({});
  assert.match(s.toasts.at(-1), /name/);
  await row(s.env, "newLibrary").run({});
  assert.deepEqual(pagesOf(s.g), ["Arrows"]);
});

test("Rename shape library renames the page and says so; with no library it says what to do", async () => {
  const none = setup();
  await row(none.env, "renameLibrary").run({});
  assert.match(none.toasts.at(-1), /No libraries yet/);
  const s = setup({ picks: ["Old"], forms: [{ name: "New one" }] });
  s.g.seedPage("Plexus/Libraries/Old");
  await row(s.env, "renameLibrary").run({});
  assert.deepEqual(pagesOf(s.g), ["New one"]);
  assert.equal(s.toasts.at(-1), "Renamed to New one");
});

test("Delete shape library asks, then deletes only the page", async () => {
  const keep = setup({ picks: ["Old", "no"] });
  keep.g.seedPage("Plexus/Libraries/Old", [{ name: "S", elements: [rect("x")] }]);
  await row(keep.env, "deleteLibrary").run({});
  assert.deepEqual(pagesOf(keep.g), ["Old"]);
  assert.match(keep.picked[1].title, /Delete “Old”\?/);
  const s = setup({ picks: ["Old", "yes"] });
  s.g.seedPage("Plexus/Libraries/Old", [{ name: "S", elements: [rect("x")] }]);
  s.g.seedPage("Plexus/Templates", [{ name: "T", elements: [rect("t")] }]);
  await row(s.env, "deleteLibrary").run({});
  assert.deepEqual(pagesOf(s.g), []);
  assert.ok(s.g.titles.has("Plexus/Templates"));
  assert.equal(s.toasts.at(-1), "Deleted library Old");
});

test("Save selection to library: pick a named library and the selection lands on its page, one shape per unit", async () => {
  const s = setup({ picks: ["lib:Arrows"] });
  s.g.seedPage("Plexus/Libraries/Arrows");
  await row(s.env, "saveTo").run({});
  assert.deepEqual(s.picked[0].items.map((i) => i.label), ["This device", "Arrows", "New library…"]);
  const names = s.g.host.pullBlock(s.g.titles.get("Plexus/Libraries/Arrows")).children;
  assert.equal(names.length, 2);
  assert.match(s.toasts.at(-1), /^Added 2 shapes to Arrows/);
  assert.equal(s.g.editor().drawingUid, "orig00001");
});

test("Save selection to library: This device uses the editor library, New library… creates one first", async () => {
  const device = { items: [], calls: [] };
  const dev = setup({ device, picks: ["dev"] });
  await row(dev.env, "saveTo").run({});
  assert.equal(device.calls.length, 1);
  assert.equal(device.calls[0].merge, true);
  assert.match(dev.toasts.at(-1), /^Added 2 shapes to the library/);
  const made = setup({ picks: ["new"], forms: [{ name: "Fresh" }] });
  await row(made.env, "saveTo").run({});
  assert.deepEqual(pagesOf(made.g), ["Fresh"]);
  assert.equal(made.g.host.pullBlock(made.g.titles.get("Plexus/Libraries/Fresh")).children.length, 2);
});

test("Save selection to library: nothing selected, a cancelled pick and a scripted write to a page write nothing", async () => {
  const empty = setup({ live: [], picks: ["dev"] });
  await row(empty.env, "saveTo").run({});
  assert.deepEqual(empty.toasts, ["Select something first"]);
  const cancel = setup({ picks: [] });
  cancel.g.seedPage("Plexus/Libraries/Arrows");
  await row(cancel.env, "saveTo").run({});
  assert.equal(cancel.g.host.pullBlock(cancel.g.titles.get("Plexus/Libraries/Arrows")).children.length, 0);
  const scripted = setup({ picks: ["lib:Arrows"], scripted: true });
  scripted.g.seedPage("Plexus/Libraries/Arrows");
  await row(scripted.env, "saveTo").run({});
  assert.equal(scripted.g.host.pullBlock(scripted.g.titles.get("Plexus/Libraries/Arrows")).children.length, 0);
  assert.match(scripted.toasts.at(-1), /scripted run/);
});

test("Import library file: with several libraries it asks where; a page target gets every shape", async () => {
  const items = JSON.parse(libraryFile([{ id: "i1", name: "One", elements: [rect("a")] }, { id: "i2", name: "Two", elements: [rect("b")] }])).libraryItems;
  const file = { size: 100, text: async () => libraryFile(items) };
  const s = setup({ file, picks: ["lib:Arrows"] });
  s.g.seedPage("Plexus/Libraries/Arrows");
  s.g.seedPage("Plexus/Libraries/Pumps");
  await row(s.env, "import").run({});
  assert.deepEqual(s.picked[0].items.map((i) => i.id), ["dev", "lib:Arrows", "lib:Pumps"]);
  assert.deepEqual(s.g.host.pullBlock(s.g.titles.get("Plexus/Libraries/Arrows")).children.map((c) => c.string), ["One", "Two"]);
  const plain = setup({ file, device: { items: [], calls: [] } });
  await row(plain.env, "import").run({});
  assert.equal(plain.picked.length, 0);
  assert.match(plain.toasts.at(-1), /^Added 2 shapes to the library/);
});

test("Export library to file downloads a named library or the editor library under its own name", async () => {
  const s = setup({ picks: ["lib:Pumps"] });
  s.g.seedPage("Plexus/Libraries/Pumps", [{ name: "Big", elements: [rect("a")] }, { name: "Small", elements: [rect("b")] }]);
  await row(s.env, "export").run({});
  assert.equal(s.downloads[0].name, "Pumps.excalidrawlib");
  const data = JSON.parse(s.downloads[0].text);
  assert.equal(data.type, "excalidrawlib");
  assert.deepEqual(data.libraryItems.map((i) => i.name), ["Big", "Small"]);
  const device = { items: [{ id: "d1", name: "Pump", elements: [rect("p")] }], calls: [] };
  const dev = setup({ device, picks: ["dev"] });
  await row(dev.env, "export").run({});
  assert.equal(dev.downloads[0].name, "plexus-library.excalidrawlib");
  const empty = setup({ picks: ["lib:Empty"] });
  empty.g.seedPage("Plexus/Libraries/Empty");
  await row(empty.env, "export").run({});
  assert.deepEqual(empty.downloads, []);
  assert.equal(empty.toasts.at(-1), "That library has no shapes");
  const scripted = setup({ picks: ["lib:Pumps"], scripted: true });
  scripted.g.seedPage("Plexus/Libraries/Pumps", [{ name: "Big", elements: [rect("a")] }]);
  await row(scripted.env, "export").run({});
  assert.deepEqual(scripted.downloads, []);
  assert.match(scripted.toasts.at(-1), /^Would save 1 shape as Pumps\.excalidrawlib$/);
});
