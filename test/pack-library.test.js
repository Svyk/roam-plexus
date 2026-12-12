import assert from "node:assert/strict";
import test from "node:test";

import { newElement } from "../src/model/elements.js";
import { libraryFile, libraryItems } from "../src/model/library-tools.js";
import * as library from "../src/packs/library.js";

const rect = (id, x, y, extra = {}) => ({ ...newElement("rectangle", { x, y, width: 100, height: 50 }, { newId: () => id }), ...extra });

function fakeEnv({ editor = true, live = [], forms = [], picks = [], file = null, scripted = false, updater = "app" } = {}) {
  const toasts = [];
  const writes = [];
  const downloads = [];
  const calls = [];
  const app = {};
  const update = async (arg) => { calls.push(arg); };
  if (updater === "app") app.updateLibrary = update;
  if (updater === "library") app.library = { updateLibrary: update };
  if (updater === "api") app.api = { updateLibrary: update };
  if (updater === "throws") app.updateLibrary = async () => { throw new Error("boom"); };
  let k = 0;
  const env = {
    doc: {}, win: null,
    need: () => (editor ? { app, drawingUid: "uid000001" } : (toasts.push("need"), null)),
    selected: () => live.filter((el) => !el.isDeleted),
    toast: (m) => toasts.push(m),
    insert: (ed, label, elements) => { writes.push({ label, elements }); return true; },
    form: async () => { const v = forms.shift(); return v === undefined ? null : v; },
    pick: async (spec) => { env.lastPick = spec; const p = picks.shift(); return typeof p === "number" ? spec.items[p] ?? null : null; },
    scripted: () => scripted,
    newId: () => `n${++k}`,
    center: () => ({ x: 100, y: 200 }),
    pickFile: async () => file,
    download: (doc, name, text) => { downloads.push({ name, text }); return true; },
  };
  return { env, toasts, writes, downloads, calls };
}

const row = (env, id) => library.commands(env).find((r) => r.id === id);
const fileOf = (items) => ({ size: 100, text: async () => libraryFile(items) });
const someItems = () => libraryItems([rect("a", 0, 0), rect("b", 300, 0)], ["a", "b"], { newId: (() => { let i = 0; return () => `s${++i}`; })() }).items;

test("labels are unique, short, and ellipsis marks prompts", () => {
  const rows = library.commands(fakeEnv().env);
  assert.deepEqual(rows.map((r) => r.label), [
    "Save selection as library…", "Add selection to library", "Import library file…", "Save selection to library…", "Export library to file…",
    "Move device shapes…", "New shape library…", "Rename shape library…", "Delete shape library…", "Upgrade library storage…", "Insert from library file…", "Update all uses of this shape", "Ask for a new shape…",
  ]);
  assert.deepEqual(rows.map((r) => r.id), ["save", "add", "import", "saveTo", "export", "moveDevice", "newLibrary", "renameLibrary", "deleteLibrary", "upgradeLibrary", "insert", "update-uses", "askShape"]);
  assert.equal(library.id, "library");
  assert.equal(library.group, "Shape library");
  for (const r of rows) {
    assert.ok(r.label.length <= 30);
    assert.ok(r.hint.length > 0 && r.hint.length <= 60, r.hint);
    assert.ok(r.when === "any" || typeof r.when === "object");
  }
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
});

test("every command that works on a drawing does nothing without an editor", async () => {
  for (const r of library.commands(fakeEnv().env).filter((c) => ["save", "add", "import", "saveTo", "insert"].includes(c.id))) {
    const f = fakeEnv({ editor: false, forms: [{ name: "x" }], file: fileOf(someItems()) });
    await row(f.env, r.id).run({});
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.downloads, []);
    assert.deepEqual(f.calls, []);
    assert.deepEqual(f.toasts, ["need"]);
  }
});

test("save and add toast when nothing is selected", async () => {
  for (const id of ["save", "add"]) {
    const f = fakeEnv({ live: [], forms: [{ name: "x" }] });
    await row(f.env, id).run({});
    assert.deepEqual(f.toasts, ["Select something first"]);
    assert.deepEqual(f.downloads, []);
    assert.deepEqual(f.calls, []);
  }
});

test("save with only images explains and writes nothing", async () => {
  const img = { ...rect("i", 0, 0), type: "image" };
  const f = fakeEnv({ live: [img], forms: [{ name: "x" }] });
  await row(f.env, "save").run({});
  assert.deepEqual(f.downloads, []);
  assert.match(f.toasts[0], /Images/);
});

test("save downloads a library file named from the form", async () => {
  const f = fakeEnv({ live: [rect("a", 0, 0), rect("b", 300, 0)], forms: [{ name: "my shapes.excalidrawlib" }] });
  await row(f.env, "save").run({});
  assert.equal(f.downloads.length, 1);
  assert.equal(f.downloads[0].name, "my shapes.excalidrawlib");
  const data = JSON.parse(f.downloads[0].text);
  assert.equal(data.type, "excalidrawlib");
  assert.equal(data.libraryItems.length, 2);
  assert.match(f.toasts[0], /Saved 2 shapes/);
});

test("save with an empty name falls back to the default and a cancelled form downloads nothing", async () => {
  const f = fakeEnv({ live: [rect("a", 0, 0)], forms: [{ name: "  " }] });
  await row(f.env, "save").run({});
  assert.equal(f.downloads[0].name, "plexus-library.excalidrawlib");
  const c = fakeEnv({ live: [rect("a", 0, 0)], forms: [] });
  await row(c.env, "save").run({});
  assert.deepEqual(c.downloads, []);
  assert.deepEqual(c.toasts, []);
});

test("add calls the editor library with merge, trying app, library and api in turn", async () => {
  for (const updater of ["app", "library", "api"]) {
    const f = fakeEnv({ live: [rect("a", 0, 0)], updater });
    await row(f.env, "add").run({});
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].merge, true);
    assert.equal(f.calls[0].libraryItems.length, 1);
    assert.match(f.toasts[0], /Added 1 shape to the library/);
  }
});

test("add reports when the library is missing or throws", async () => {
  const none = fakeEnv({ live: [rect("a", 0, 0)], updater: "none" });
  await row(none.env, "add").run({});
  assert.deepEqual(none.toasts, ["The library is not available here"]);
  const bad = fakeEnv({ live: [rect("a", 0, 0)], updater: "throws" });
  const warn = console.warn;
  console.warn = () => {};
  try { await row(bad.env, "add").run({}); } finally { console.warn = warn; }
  assert.deepEqual(bad.toasts, ["Could not add to the library"]);
});

test("import adds every item from the file", async () => {
  const f = fakeEnv({ file: fileOf(someItems()) });
  await row(f.env, "import").run({});
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].libraryItems.length, 2);
  assert.deepEqual(f.toasts, ["Added 2 shapes to the library"]);
});

test("import: no file, bad file and scripted runs write nothing", async () => {
  const none = fakeEnv({ file: null });
  await row(none.env, "import").run({});
  assert.deepEqual(none.calls, []);
  assert.deepEqual(none.toasts, []);
  const bad = fakeEnv({ file: { size: 5, text: async () => "nope" } });
  await row(bad.env, "import").run({});
  assert.deepEqual(bad.calls, []);
  assert.deepEqual(bad.toasts, ["This is not a library file"]);
  const scripted = fakeEnv({ file: fileOf(someItems()), scripted: true });
  await row(scripted.env, "import").run({});
  assert.deepEqual(scripted.calls, []);
  assert.equal(scripted.toasts.length, 1);
  const big = fakeEnv({ file: { size: 6 * 1024 * 1024, text: async () => "" } });
  await row(big.env, "import").run({});
  assert.match(big.toasts[0], /too large/);
});

test("insert places the chosen item at the view centre as one write", async () => {
  const f = fakeEnv({ file: fileOf(someItems()), picks: [1] });
  await row(f.env, "insert").run({});
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].elements.length, 1);
  const el = f.writes[0].elements[0];
  assert.equal(el.x + el.width / 2, 100);
  assert.equal(el.y + el.height / 2, 200);
  assert.match(f.env.lastPick.items[0].label, /^Shape 1 \(1 element\)$/);
});

test("insert: cancelled pick, no file and scripted runs write nothing", async () => {
  const cancel = fakeEnv({ file: fileOf(someItems()), picks: [] });
  await row(cancel.env, "insert").run({});
  assert.deepEqual(cancel.writes, []);
  const none = fakeEnv({ file: null });
  await row(none.env, "insert").run({});
  assert.deepEqual(none.writes, []);
  const scripted = fakeEnv({ file: fileOf(someItems()), scripted: true, picks: [0] });
  await row(scripted.env, "insert").run({});
  assert.deepEqual(scripted.writes, []);
  assert.equal(scripted.toasts.length, 1);
});

test("save in a scripted run downloads nothing and toasts what it would save", async () => {
  const f = fakeEnv({ live: [rect("a", 0, 0)], forms: [{ name: "my shapes" }], scripted: true });
  await row(f.env, "save").run();
  assert.deepEqual(f.downloads, []);
  assert.match(f.toasts.at(-1), /^Would save 1 shape as my shapes\.excalidrawlib$/);
});
