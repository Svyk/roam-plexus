import assert from "node:assert/strict";
import test from "node:test";

import * as options from "../src/packs/options.js";
import { thumbMemory } from "../src/model/drawing-options.js";
import { svgWithScene } from "../src/model/export-tools.js";
import { baseElement } from "../src/model/embeds.js";

const D = "drw000001";
const PNG_1X1 = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="5" height="5"/></svg>';

const frame = (id, name, extra = {}) => ({ ...baseElement(id, "frame", 0, 0, 100, 60), name, ...extra });
const rect = (id) => baseElement(id, "rectangle", 0, 0, 10, 10);

function makeEnv({ elements = [rect("r1")], selection = [], blocks = {}, editor = true, scripted = false, answers = [], settings = {}, exportSvg } = {}) {
  const store = new Map();
  const put = (uid, string, parent) => { store.set(uid, { uid, string, children: [], parent }); store.get(parent)?.children.push(uid); };
  store.set(D, { uid: D, string: "{{[[excalidraw]]}}", children: [], parent: null });
  for (const [uid, spec] of Object.entries(blocks)) put(uid, spec.string, spec.parent ?? D);
  let counter = 0;
  const calls = { create: [], del: [], update: [], toasts: [], inserts: [], setState: [], uploads: [], downloads: [], files: [] };
  const host = {
    pullBlock: (uid) => {
      const b = store.get(uid);
      return b ? { uid, string: b.string, children: b.children.map((c) => ({ uid: c, string: store.get(c).string })) } : null;
    },
    createBlock: async ({ parentUid, order, string, open }) => {
      const uid = `blk${String(++counter).padStart(6, "0")}`;
      calls.create.push({ parentUid, order, string, open, uid });
      put(uid, string, parentUid);
      return uid;
    },
    deleteBlock: async (uid) => {
      calls.del.push(uid);
      const b = store.get(uid);
      const p = store.get(b?.parent);
      if (p) p.children = p.children.filter((c) => c !== uid);
      store.delete(uid);
      return true;
    },
  };
  const api = {
    data: { block: { update: async ({ block }) => { calls.update.push(block); store.get(block.uid).string = block.string; } } },
    file: { upload: async ({ file }) => { calls.uploads.push(file.name); return "https://files.example/x"; } },
  };
  const app = { state: { exportBackground: true, theme: "light" }, files: {}, getSceneElementsIncludingDeleted: () => elements };
  const queue = [...answers];
  const win = {
    Blob,
    File: class extends Blob { constructor(parts, name, opts) { super(parts, opts); this.name = name; } },
    navigator: { clipboard: { writeText: async (t) => { calls.copied = t; } } },
  };
  const ed = editor ? { app, drawingUid: D } : null;
  const env = {
    doc: {}, win, host, api,
    settings: () => settings,
    need: () => { if (!ed) { calls.toasts.push("Open a drawing full-screen first"); return null; } return ed; },
    live: () => elements.filter((e) => !e.isDeleted),
    selectedIds: () => selection,
    selected: () => elements.filter((e) => selection.includes(e.id)),
    toast: (m) => calls.toasts.push(m),
    scripted: () => scripted,
    form: async (spec) => {
      const a = queue.shift();
      if (a === null) return null;
      const values = {};
      for (const f of spec.fields) values[f.key] = f.value;
      calls.lastForm = spec;
      return { ...values, ...(a ?? {}) };
    },
    pick: async ({ items }) => {
      const a = queue.shift();
      if (a == null) return null;
      return items.find((i) => i.id === a) ?? null;
    },
    select: (_ed, ids) => { calls.selected = ids; },
    setAppState: (_ed, patch) => { calls.setState.push(patch); Object.assign(app.state, patch); return true; },
    insert: (_ed, label, els) => { calls.inserts.push({ label, els }); return true; },
    addFiles: (_ed, files) => { calls.files.push(...files); return true; },
    newId: () => `id${++counter}`,
    center: () => ({ x: 0, y: 0 }),
    plexus: () => (exportSvg === null ? null : { scene: () => ({ exportSvg: async (ids) => { calls.exportIds = ids; calls.exportState = { ...app.state }; return exportSvg ?? SVG; } }) }),
  };
  return { env, calls, store, app, ed, strings: () => store.get(D).children.map((c) => store.get(c).string) };
}

const row = (env, rowId) => (rowId === "export" ? { run: () => options.exportWithOptions(env) } : options.commands(env).find((r) => r.id === rowId));

test("pack identity and rows: labels, when and hint", () => {
  const { env } = makeEnv();
  const rows = options.commands(env);
  assert.equal(options.id, "options");
  assert.equal(options.group, "Drawing options");
  assert.deepEqual(rows.map((r) => r.id), ["options", "thumb-set", "thumb-clear", "open-mode", "export-svg", "export-svg-block", "reset-remembered", "import-image"]);
  const labels = rows.map((r) => r.label.toLowerCase());
  assert.equal(new Set(labels).size, labels.length);
  for (const r of rows) {
    assert.ok(r.hint && r.hint.length <= 60, r.id);
    assert.ok(r.when === "any" || typeof r.when === "object", r.id);
    assert.equal(typeof r.run, "function");
    assert.ok(Array.isArray(r.keywords));
  }
  assert.deepEqual(rows.find((r) => r.id === "thumb-set").when, { min: 1, types: ["frame"] });
});

test("every row toasts and writes nothing without an open drawing", async () => {
  const t = makeEnv({ editor: false });
  for (const r of options.commands(t.env)) await r.run({});
  await options.exportWithOptions(t.env);
  assert.equal(t.calls.toasts.length, 9);
  assert.deepEqual(t.calls.create, []);
  assert.deepEqual(t.calls.update, []);
});

test("Drawing options creates one collapsed roam/meta:: child, last, with flat option blocks", async () => {
  const t = makeEnv({ elements: [frame("f1", "Intro"), rect("r1")], blocks: { nm0000001: { string: "Name:: Plan" } }, answers: [{ thumbnail: "Intro", mode: "zen", padding: "24", scale: "2", background: "transparent", theme: "dark", scene: "yes" }] });
  await row(t.env, "options").run({});
  const [meta, ...kids] = t.calls.create;
  assert.equal(meta.string, "roam/meta::");
  assert.equal(meta.parentUid, D);
  assert.equal(meta.order, "last");
  assert.equal(meta.open, false);
  assert.equal(kids.length >= 6, true);
  assert.deepEqual(t.calls.create.slice(1).map((c) => c.string).sort(), [
    "Drawing mode:: zen", "Drawing thumbnail:: Intro", "Export background:: transparent", "Export padding:: 24", "Export scale:: 2", "Export scene:: yes", "Export theme:: dark",
  ]);
  const metaUid = meta.uid;
  assert.ok(t.calls.create.slice(1).every((c) => c.parentUid === metaUid));
  assert.equal(t.calls.create.filter((c) => c.string === "roam/meta::").length, 1);
  assert.equal(t.strings().at(-1), "roam/meta::");
  assert.equal(t.strings()[0], "Name:: Plan");
  assert.deepEqual(t.calls.toasts, ["Drawing options saved"]);
  for (const uid of t.store.get(metaUid).children) assert.deepEqual(t.store.get(uid).children, []);
});

test("Drawing options writes only what changed and reuses the existing meta block", async () => {
  const t = makeEnv({
    blocks: { meta00001: { string: "roam/meta::" }, o1: { string: "Export scale:: 2", parent: "meta00001" }, o2: { string: "Drawing mode:: view", parent: "meta00001" } },
    answers: [{ padding: "30" }],
  });
  await row(t.env, "options").run({});
  assert.deepEqual(t.calls.create.map((c) => [c.parentUid, c.string]), [["meta00001", "Export padding:: 30"]]);
  assert.deepEqual(t.calls.update, []);
  assert.deepEqual(t.calls.del, []);
  const same = makeEnv({ blocks: { o1: { string: "Export scale:: 2" } }, answers: [{}] });
  await row(same.env, "options").run({});
  assert.deepEqual(same.calls.create, []);
  assert.deepEqual(same.calls.toasts, ["Nothing changed"]);
});

test("Drawing options updates a direct option block in place and clears with an empty answer", async () => {
  const t = makeEnv({ blocks: { o1: { string: "Export scale:: 2" }, o2: { string: "Drawing mode:: view" } }, answers: [{ scale: "3", mode: "" }] });
  await row(t.env, "options").run({});
  assert.deepEqual(t.calls.update, [{ uid: "o1", string: "Export scale:: 3" }]);
  assert.deepEqual(t.calls.del, ["o2"]);
  assert.deepEqual(t.calls.create, []);
});

test("clearing the last option under a meta block deletes the meta block too", async () => {
  const t = makeEnv({ blocks: { meta00001: { string: "roam/meta::" }, o1: { string: "Drawing mode:: view", parent: "meta00001" } }, answers: [{ mode: "" }] });
  await row(t.env, "options").run({});
  assert.deepEqual(t.calls.del, ["o1", "meta00001"]);
  assert.deepEqual(t.strings(), []);
});

test("a meta block with other attributes survives a clear", async () => {
  const t = makeEnv({ blocks: { meta00001: { string: "roam/meta::" }, o1: { string: "Drawing mode:: view", parent: "meta00001" }, z: { string: "Status:: draft", parent: "meta00001" } }, answers: [{ mode: "" }] });
  await row(t.env, "options").run({});
  assert.deepEqual(t.calls.del, ["o1"]);
});

test("W6 C4: clearing an option whose block has notes nested under it deletes nothing and toasts an error", async () => {
  const t = makeEnv({ blocks: { o1: { string: "Drawing mode:: view" }, note: { string: "my note", parent: "o1" } }, answers: ["same"] });
  const opts = [];
  t.env.toast = (m, o) => { t.calls.toasts.push(m); opts.push(o); };
  await row(t.env, "open-mode").run({});
  assert.deepEqual(t.calls.del, []);
  assert.deepEqual(t.calls.toasts, ["Drawing mode has blocks nested under it. Move them out first."]);
  assert.deepEqual(opts, [{ kind: "error" }]);
  const set = makeEnv({ blocks: { o1: { string: "Drawing mode:: view" }, note: { string: "my note", parent: "o1" } }, answers: ["zen"] });
  await row(set.env, "open-mode").run({});
  assert.deepEqual(set.calls.update, [{ uid: "o1", string: "Drawing mode:: zen" }]);
  assert.deepEqual(set.store.get("o1").children, ["note"]);
});

test("a bad number or a missing frame shows a toast and writes nothing", async () => {
  const bad = makeEnv({ answers: [{ padding: "lots" }] });
  await row(bad.env, "options").run({});
  assert.deepEqual(bad.calls.create, []);
  assert.match(bad.calls.toasts[0], /Export padding/);
  const none = makeEnv({ answers: [{ thumbnail: "Nope" }] });
  await row(none.env, "options").run({});
  assert.deepEqual(none.calls.create, []);
  assert.equal(none.calls.toasts[0], "There is no frame with that name");
  const out = makeEnv({ answers: [{ scale: "9" }] });
  await row(out.env, "options").run({});
  assert.deepEqual(out.calls.create, []);
});

test("a cancelled form writes nothing", async () => {
  const t = makeEnv({ answers: [null] });
  await row(t.env, "options").run({});
  assert.deepEqual(t.calls.create, []);
  assert.deepEqual(t.calls.toasts, []);
});

test("Use frame as thumbnail stores the name, remembers the id and selects the frame", async () => {
  thumbMemory.clear();
  const t = makeEnv({ elements: [frame("f1", "Intro"), frame("f2", "Plan")], selection: ["f2"] });
  await row(t.env, "thumb-set").run({});
  assert.deepEqual(t.calls.create.map((c) => c.string), ["roam/meta::", "Drawing thumbnail:: Plan"]);
  assert.deepEqual(t.calls.selected, ["f2"]);
  assert.deepEqual(thumbMemory.get(D), { value: "Plan", id: "f2" });
  assert.deepEqual(t.calls.toasts, ["Thumbnail set to Plan"]);
});

test("Use frame as thumbnail stores the element id when the name is not safe or unique", async () => {
  const t = makeEnv({ elements: [frame("f1", "Same"), frame("f2", "Same")], selection: ["f1"] });
  await row(t.env, "thumb-set").run({});
  assert.equal(t.calls.create.at(-1).string, "Drawing thumbnail:: f1");
  const odd = makeEnv({ elements: [frame("f9", "A [[B]]")], selection: ["f9"] });
  await row(odd.env, "thumb-set").run({});
  assert.equal(odd.calls.create.at(-1).string, "Drawing thumbnail:: f9");
});

test("Use frame as thumbnail asks from a list when no frame is selected, and says when there are none", async () => {
  const t = makeEnv({ elements: [frame("f1", "Intro"), frame("f2", "Plan"), rect("r1")], selection: ["r1"], answers: ["f1"] });
  await row(t.env, "thumb-set").run({});
  assert.equal(t.calls.create.at(-1).string, "Drawing thumbnail:: Intro");
  const none = makeEnv({ elements: [rect("r1")] });
  await row(none.env, "thumb-set").run({});
  assert.deepEqual(none.calls.toasts, ["Add a frame first"]);
  assert.deepEqual(none.calls.create, []);
  const cancel = makeEnv({ elements: [frame("f1", "Intro")], answers: [null] });
  await row(cancel.env, "thumb-set").run({});
  assert.deepEqual(cancel.calls.create, []);
});

test("Use frame as thumbnail on the same frame again changes nothing", async () => {
  const t = makeEnv({ elements: [frame("f1", "Intro")], selection: ["f1"], blocks: { o1: { string: "Drawing thumbnail:: Intro" } } });
  await row(t.env, "thumb-set").run({});
  assert.deepEqual(t.calls.create, []);
  assert.deepEqual(t.calls.toasts, ["Already the thumbnail"]);
});

test("Clear drawing thumbnail deletes the option, or says there is none", async () => {
  const t = makeEnv({ blocks: { o1: { string: "Drawing thumbnail:: Intro" } } });
  thumbMemory.set(D, { value: "Intro", id: "f1" });
  await row(t.env, "thumb-clear").run({});
  assert.deepEqual(t.calls.del, ["o1"]);
  assert.equal(thumbMemory.has(D), false);
  const none = makeEnv();
  await row(none.env, "thumb-clear").run({});
  assert.deepEqual(none.calls.toasts, ["No thumbnail frame is set"]);
  assert.deepEqual(none.calls.del, []);
});

test("Open mode for this drawing sets, changes and clears the option", async () => {
  const set = makeEnv({ answers: ["view"] });
  await row(set.env, "open-mode").run({});
  assert.deepEqual(set.calls.create.map((c) => c.string), ["roam/meta::", "Drawing mode:: view"]);
  const change = makeEnv({ blocks: { o1: { string: "Drawing mode:: view" } }, answers: ["zen"] });
  await row(change.env, "open-mode").run({});
  assert.deepEqual(change.calls.update, [{ uid: "o1", string: "Drawing mode:: zen" }]);
  const clear = makeEnv({ blocks: { o1: { string: "Drawing mode:: view" } }, answers: ["same"] });
  await row(clear.env, "open-mode").run({});
  assert.deepEqual(clear.calls.del, ["o1"]);
  const cancel = makeEnv({ answers: [null] });
  await row(cancel.env, "open-mode").run({});
  assert.deepEqual(cancel.calls.create, []);
});

test("setup applies the drawing's mode once per open and never writes the graph", () => {
  const t = makeEnv({ blocks: { o1: { string: "Drawing mode:: zen" } } });
  let open;
  t.env.onEditorOpen = (fn) => { open = fn; return () => { open = null; }; };
  t.env.onEditorClose = () => () => {};
  const off = options.setup(t.env);
  open(t.ed);
  assert.deepEqual(t.calls.setState, [{ zenModeEnabled: true, viewModeEnabled: false }]);
  assert.deepEqual(t.calls.create, []);
  assert.deepEqual(t.calls.update, []);
  assert.deepEqual(t.calls.del, []);
  off();
  assert.equal(open, null);
});

test("setup falls back to the openMode setting, and an explicit edit lifts view mode", () => {
  const viaSetting = makeEnv({ settings: { openMode: "view" } });
  let open;
  viaSetting.env.onEditorOpen = (fn) => { open = fn; return () => {}; };
  options.setup(viaSetting.env);
  open(viaSetting.ed);
  assert.deepEqual(viaSetting.calls.setState, [{ viewModeEnabled: true, zenModeEnabled: false }]);
  const edit = makeEnv({ settings: { openMode: "view" }, blocks: { o1: { string: "Drawing mode:: edit" } } });
  edit.app.state.viewModeEnabled = true;
  edit.env.onEditorOpen = (fn) => { open = fn; return () => {}; };
  options.setup(edit.env);
  open(edit.ed);
  assert.deepEqual(edit.calls.setState, [{ viewModeEnabled: false, zenModeEnabled: false }]);
  const plain = makeEnv();
  plain.env.onEditorOpen = (fn) => { open = fn; return () => {}; };
  options.setup(plain.env);
  open(plain.ed);
  assert.deepEqual(plain.calls.setState, []);
});

function clockWin(win) {
  let now = 0;
  let next = 1;
  const jobs = new Map();
  const add = (fn, ms) => { const id = next++; jobs.set(id, { fn, at: now + ms }); return id; };
  win.setTimeout = (fn, ms) => add(fn, ms);
  win.clearTimeout = (id) => { jobs.delete(id); };
  win.requestAnimationFrame = (fn) => add(fn, 16);
  win.cancelAnimationFrame = (id) => { jobs.delete(id); };
  return {
    pending: () => jobs.size,
    tick: (ms) => {
      const end = now + ms;
      for (;;) {
        const due = [...jobs.entries()].filter(([, j]) => j.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        jobs.delete(due[0]);
        now = Math.max(now, due[1].at);
        due[1].fn();
      }
      now = end;
    },
  };
}

function openWith(spec) {
  const t = makeEnv(spec);
  const clock = clockWin(t.env.win);
  let open;
  let close;
  t.env.onEditorOpen = (fn) => { open = fn; return () => {}; };
  t.env.onEditorClose = (fn) => { close = fn; return () => {}; };
  options.setup(t.env);
  return { t, clock, open: () => open(t.ed), close: () => close({ drawingUid: D }) };
}

test("open mode is applied again when the scene load resets it", () => {
  const view = openWith({ blocks: { o1: { string: "Drawing mode:: view" } } });
  view.t.app.state.isLoading = false;
  view.open();
  assert.equal(view.t.calls.setState.length, 1);
  view.t.app.state.viewModeEnabled = false;
  view.clock.tick(20);
  assert.equal(view.t.app.state.viewModeEnabled, true);
  assert.equal(view.t.calls.setState.length, 2);
  view.clock.tick(300);
  assert.equal(view.t.calls.setState.length, 2);
  assert.equal(view.clock.pending(), 0);

  const zen = openWith({ settings: { openMode: "zen" } });
  zen.t.app.state.isLoading = false;
  zen.open();
  zen.t.app.state.zenModeEnabled = false;
  zen.clock.tick(300);
  assert.deepEqual(zen.t.calls.setState.at(-1), { zenModeEnabled: true, viewModeEnabled: false });
  assert.equal(zen.t.app.state.zenModeEnabled, true);
  assert.equal(zen.clock.pending(), 0);
});

test("open mode waits for isLoading to turn false before the two checks", () => {
  const w = openWith({ blocks: { o1: { string: "Drawing mode:: view" } } });
  w.t.app.state.isLoading = true;
  w.open();
  w.t.app.state.viewModeEnabled = false;
  w.clock.tick(500);
  assert.equal(w.t.calls.setState.length, 1);
  w.t.app.state.isLoading = false;
  w.clock.tick(60);
  w.clock.tick(20);
  assert.equal(w.t.app.state.viewModeEnabled, true);
  w.clock.tick(300);
  assert.equal(w.clock.pending(), 0);
});

test("a user who leaves the mode is forced back at most twice, within the two checks", () => {
  const w = openWith({ blocks: { o1: { string: "Drawing mode:: view" } } });
  w.t.app.state.isLoading = false;
  w.open();
  const fight = () => { w.t.app.state.viewModeEnabled = false; };
  fight();
  w.clock.tick(20);
  fight();
  w.clock.tick(250);
  assert.equal(w.t.calls.setState.length, 3);
  fight();
  w.clock.tick(5000);
  assert.equal(w.t.calls.setState.length, 3);
  assert.equal(w.t.app.state.viewModeEnabled, false);
  assert.equal(w.clock.pending(), 0);
});

test("closing the editor or opening another drawing cancels the late check", () => {
  const closed = openWith({ blocks: { o1: { string: "Drawing mode:: view" } } });
  closed.t.app.state.isLoading = false;
  closed.open();
  closed.t.app.state.viewModeEnabled = false;
  closed.close();
  assert.equal(closed.clock.pending(), 0);
  closed.clock.tick(500);
  assert.equal(closed.t.calls.setState.length, 1);

  const other = openWith({ blocks: { o1: { string: "Drawing mode:: view" } } });
  other.t.app.state.isLoading = false;
  other.t.env.editor = () => ({ app: {}, drawingUid: "other0001" });
  other.open();
  other.t.app.state.viewModeEnabled = false;
  other.clock.tick(500);
  assert.equal(other.t.calls.setState.length, 1);
});

test("nothing is scheduled when no mode is wanted", () => {
  const w = openWith({});
  w.t.app.state.isLoading = false;
  w.open();
  assert.equal(w.clock.pending(), 0);
  assert.deepEqual(w.t.calls.setState, []);
});

test("setup does nothing harmful when the host has no editor events", () => {
  const t = makeEnv();
  const off = options.setup(t.env);
  assert.equal(typeof off, "function");
  off();
});

test("closing after a frame rename follows the thumbRename setting", async () => {
  thumbMemory.clear();
  const wire = (policy, extra = {}) => {
    const t = makeEnv({ elements: [frame("f1", "Intro")], blocks: { o1: { string: "Drawing thumbnail:: Intro" } }, settings: { thumbRename: policy }, ...extra });
    let open;
    let close;
    t.env.onEditorOpen = (fn) => { open = fn; return () => {}; };
    t.env.onEditorClose = (fn) => { close = fn; return () => {}; };
    options.setup(t.env);
    return { t, open: () => open(t.ed), close: () => close({ drawingUid: D }) };
  };
  const always = wire("always");
  always.open();
  assert.deepEqual(thumbMemory.get(D), { value: "Intro", id: "f1" });
  always.t.ed.app.getSceneElementsIncludingDeleted = () => [frame("f1", "Opening")];
  await options.handleClose(always.t.env, D, always.t.app);
  assert.deepEqual(always.t.calls.update, [{ uid: "o1", string: "Drawing thumbnail:: Opening" }]);
  assert.equal(thumbMemory.get(D).value, "Opening");

  thumbMemory.clear();
  const never = wire("never");
  never.open();
  never.t.app.getSceneElementsIncludingDeleted = () => [frame("f1", "Opening")];
  await options.handleClose(never.t.env, D, never.t.app);
  assert.deepEqual(never.t.calls.update, []);

  thumbMemory.clear();
  const ask = wire("ask", { answers: [{ follow: true }] });
  ask.open();
  ask.t.app.getSceneElementsIncludingDeleted = () => [frame("f1", "Opening")];
  await options.handleClose(ask.t.env, D, ask.t.app);
  assert.equal(ask.t.calls.update.length, 1);
  assert.match(ask.t.calls.lastForm.fields[0].label, /Opening/);
  thumbMemory.clear();
  const declined = wire("ask", { answers: [{ follow: false }] });
  declined.open();
  declined.t.app.getSceneElementsIncludingDeleted = () => [frame("f1", "Opening")];
  await options.handleClose(declined.t.env, D, declined.t.app);
  assert.deepEqual(declined.t.calls.update, []);
  thumbMemory.clear();
});

function openWithClosing(spec, scene) {
  const t = makeEnv(spec);
  const clock = clockWin(t.env.win);
  let open;
  let close;
  let closing;
  t.env.live = () => scene.frames.filter((e) => !e.isDeleted);
  t.app.getSceneElementsIncludingDeleted = () => scene.frames;
  t.env.onEditorOpen = (fn) => { open = fn; return () => {}; };
  t.env.onEditorClose = (fn) => { close = fn; return () => {}; };
  t.env.onEditorClosing = (fn) => { closing = fn; return () => {}; };
  options.setup(t.env);
  return { t, clock, open: () => open(t.ed), closing: () => closing(t.ed), close: () => close({ drawingUid: D }) };
}

const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };

test("W6 C5: the thumbnail frame is remembered once the scene has loaded, not at open", () => {
  thumbMemory.clear();
  const scene = { frames: [] };
  const w = openWithClosing({ blocks: { o1: { string: "Drawing thumbnail:: Intro" } } }, scene);
  w.t.app.state.isLoading = true;
  w.open();
  assert.equal(thumbMemory.has(D), false);
  scene.frames = [frame("f1", "Intro")];
  w.t.app.state.isLoading = false;
  w.clock.tick(60);
  w.clock.tick(300);
  assert.deepEqual(thumbMemory.get(D), { value: "Intro", id: "f1" });
  assert.deepEqual(w.t.calls.create, []);
  assert.deepEqual(w.t.calls.update, []);
  assert.equal(w.clock.pending(), 0);
  thumbMemory.clear();
});

test("W6 C5: the closing event keeps the frames for the rename that follows the emptied scene", async () => {
  thumbMemory.clear();
  const scene = { frames: [frame("f1", "Intro")] };
  const w = openWithClosing({ blocks: { o1: { string: "Drawing thumbnail:: Intro" } }, settings: { thumbRename: "always" } }, scene);
  w.t.app.state.isLoading = false;
  w.open();
  scene.frames = [frame("f1", "Opening")];
  w.closing();
  scene.frames = [];
  w.close();
  await settle();
  assert.deepEqual(w.t.calls.update, [{ uid: "o1", string: "Drawing thumbnail:: Opening" }]);
  thumbMemory.clear();
});

test("W6 C5: without the closing event the close still reads the scene as before", async () => {
  thumbMemory.clear();
  const scene = { frames: [frame("f1", "Intro")] };
  const w = openWithClosing({ blocks: { o1: { string: "Drawing thumbnail:: Intro" } }, settings: { thumbRename: "always" } }, scene);
  w.t.app.state.isLoading = false;
  w.open();
  scene.frames = [frame("f1", "Opening")];
  w.close();
  await settle();
  assert.deepEqual(w.t.calls.update, [{ uid: "o1", string: "Drawing thumbnail:: Opening" }]);
  thumbMemory.clear();
});

test("closing without a rename, or without a remembered frame, writes nothing", async () => {
  thumbMemory.clear();
  const t = makeEnv({ elements: [frame("f1", "Intro")], blocks: { o1: { string: "Drawing thumbnail:: Intro" } } });
  assert.equal(await options.handleClose(t.env, D, t.app), null);
  thumbMemory.set(D, { value: "Intro", id: "f1" });
  assert.equal(await options.handleClose(t.env, D, t.app), null);
  assert.deepEqual(t.calls.update, []);
  thumbMemory.clear();
});

test("Export with options (scripted) exports the SVG as the choice says and never downloads", async () => {
  const t = makeEnv({ scripted: true, answers: [{ format: "svg", output: "download", background: "transparent", theme: "dark", padding: 20 }] });
  await row(t.env, "export").run({});
  assert.deepEqual(t.calls.exportIds, ["r1"]);
  assert.equal(t.calls.exportState.exportBackground, false);
  assert.equal(t.calls.exportState.exportWithDarkMode, true);
  assert.equal(t.calls.exportState.exportPadding, 20);
  assert.equal(t.app.state.exportBackground, true);
  assert.equal(t.app.state.exportPadding, 10);
  assert.deepEqual(t.calls.toasts, ["Would download drawing.svg"]);
});

test("Export with options prefills from the drawing's options", async () => {
  const t = makeEnv({ scripted: true, blocks: { o1: { string: "Export padding:: 44" }, o2: { string: "Export theme:: dark" }, o3: { string: "Export scale:: 3" } }, answers: [{ format: "svg" }] });
  await row(t.env, "export").run({});
  const field = (k) => t.calls.lastForm.fields.find((f) => f.key === k).value;
  assert.equal(field("padding"), 44);
  assert.equal(field("theme"), "dark");
  assert.equal(field("scale"), 3);
  assert.equal(t.calls.exportState.exportPadding, 44);
});

test("Export with options remembers the last values for the next run", async () => {
  const first = makeEnv({ scripted: true, answers: [{ format: "svg", padding: 7, background: "transparent" }] });
  await row(first.env, "export").run({});
  const second = makeEnv({ scripted: true, answers: [{ format: "svg" }] });
  await row(second.env, "export").run({});
  assert.equal(second.calls.lastForm.fields.find((f) => f.key === "padding").value, 7);
  assert.equal(second.calls.lastForm.fields.find((f) => f.key === "background").value, "transparent");
});

test("Export selection only exports the selected ids", async () => {
  const t = makeEnv({ elements: [rect("a"), rect("b")], selection: ["b"], scripted: true, answers: [{ format: "svg", scope: "selection" }] });
  await row(t.env, "export").run({});
  assert.deepEqual(t.calls.exportIds, ["b"]);
});

test("Export with remember writes the export options as attributes, only then", async () => {
  const t = makeEnv({ scripted: true, answers: [{ format: "svg", padding: 15, scale: 3, background: "transparent", theme: "dark", scene: true, remember: true }] });
  await row(t.env, "export").run({});
  assert.deepEqual(t.calls.create.slice(1).map((c) => c.string).sort(), ["Export area:: all", "Export background:: transparent", "Export format:: svg", "Export padding:: 15", "Export scale:: 3", "Export scene:: yes", "Export theme:: dark"]);
  const plain = makeEnv({ scripted: true, answers: [{ format: "svg" }] });
  await row(plain.env, "export").run({});
  assert.deepEqual(plain.calls.create, []);
});

test("Export dialog shows Remember ticked from saved state; unticking clears, leaving it unticked writes nothing", async () => {
  const blocks = { meta001: { string: "roam/meta::" }, fmt001: { string: "Export format:: svg", parent: "meta001" }, pad001: { string: "Export padding:: 15", parent: "meta001" } };
  const t = makeEnv({ blocks, scripted: true, answers: [{ format: "svg", remember: false }] });
  await row(t.env, "export").run({});
  assert.equal(t.calls.lastForm.fields.find((f) => f.key === "remember").value, true);
  assert.deepEqual(t.calls.del.sort(), ["fmt001", "meta001", "pad001"].sort());
  assert.ok(t.calls.toasts.includes("Export options cleared for this drawing"));
  const keep = makeEnv({ blocks, scripted: true, answers: [{ format: "svg" }] });
  await row(keep.env, "export").run({});
  assert.deepEqual(keep.calls.del, []);
  const none = makeEnv({ scripted: true, answers: [{ format: "svg", remember: false }] });
  await row(none.env, "export").run({});
  assert.equal(none.calls.lastForm.fields.find((f) => f.key === "remember").value, false);
  assert.deepEqual(none.calls.del, []);
  assert.deepEqual(none.calls.create, []);
});

test("Export insert uploads the file and adds a child block of the drawing", async () => {
  const t = makeEnv({ scripted: true, answers: [{ format: "svg", output: "insert" }] });
  await row(t.env, "export").run({});
  assert.deepEqual(t.calls.uploads, ["drawing.svg"]);
  assert.deepEqual(t.calls.create.map((c) => [c.parentUid, c.string]), [[D, "![drawing](https://files.example/x)"]]);
});

test("Export copy only says what it would copy in a scripted run", async () => {
  const sample = makeEnv({ scripted: true, answers: [{ format: "svg", output: "copy" }] });
  await row(sample.env, "export").run({});
  assert.deepEqual(sample.calls.toasts, ["Would copy the SVG"]);
  assert.equal(sample.calls.copied, undefined);
});

test("Export embeds the scene in the SVG when asked", async () => {
  const t = makeEnv({ scripted: true, answers: [{ format: "svg", output: "insert", scene: true }] });
  let blob = null;
  t.env.win.File = class extends Blob { constructor(parts, name, opts) { super(parts, opts); blob = parts[0]; } };
  await row(t.env, "export").run({});
  assert.ok(blob);
  const text = await blob.text();
  assert.match(text, /<metadata id="plexus-scene">/);
});

test("Export PNG renders through a canvas, scales it, and can embed the scene", async () => {
  const t = makeEnv({ scripted: true, answers: [{ format: "png", output: "insert", scale: 2, scene: true }] });
  let canvasSize = null;
  t.env.win.Image = class { set src(v) { this._src = v; queueMicrotask(() => this.onload?.()); } };
  t.env.win.document = { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob(cb) { canvasSize = [this.width, this.height]; cb(new Blob([PNG_1X1], { type: "image/png" })); } }) };
  let sent = null;
  t.env.win.File = class extends Blob { constructor(parts, name, opts) { super(parts, opts); sent = parts[0]; this.name = name; } };
  await row(t.env, "export").run({});
  assert.deepEqual(canvasSize, [240, 160]);
  const bytes = new Uint8Array(await sent.arrayBuffer());
  const { pngReadText } = await import("../src/model/export-tools.js");
  assert.ok(pngReadText(bytes, "plexus-scene"));
  assert.equal(t.calls.create.at(-1).string, "![drawing](https://files.example/x)");
});

test("Export says so when there is nothing to export or no export path", async () => {
  const empty = makeEnv({ elements: [], scripted: true, answers: [{ format: "svg" }] });
  await row(empty.env, "export").run({});
  assert.deepEqual(empty.calls.toasts, ["Nothing to export"]);
  const noScene = makeEnv({ scripted: true, answers: [{ format: "svg" }], exportSvg: null });
  await row(noScene.env, "export").run({});
  assert.equal(noScene.calls.toasts[0], "Export is not available here");
  const bad = makeEnv({ scripted: true, answers: [{ format: "svg", padding: "x" }] });
  await row(bad.env, "export").run({});
  assert.equal(bad.calls.toasts[0], "Padding must be a number");
  const cancelled = makeEnv({ scripted: true, answers: [null] });
  await row(cancelled.env, "export").run({});
  assert.deepEqual(cancelled.calls.toasts, []);
});

test("Download as SVG never downloads in a scripted run, and uses the selection when there is one", async () => {
  const t = makeEnv({ elements: [rect("a"), rect("b")], selection: ["a"], scripted: true });
  await row(t.env, "export-svg").run({});
  assert.deepEqual(t.calls.exportIds, ["a"]);
  assert.deepEqual(t.calls.toasts, ["Would download drawing.svg"]);
});

test("Insert SVG as a block uploads an SVG under the drawing", async () => {
  const t = makeEnv({ scripted: true });
  await row(t.env, "export-svg-block").run({});
  assert.deepEqual(t.calls.uploads, ["drawing.svg"]);
  assert.equal(t.calls.create[0].parentUid, D);
  assert.deepEqual(t.calls.toasts, ["SVG inserted as a block"]);
});

test("Insert SVG as a block says when the upload failed and writes no block", async () => {
  const t = makeEnv({ scripted: true });
  t.env.api.file.upload = async () => { throw new Error("no"); };
  await row(t.env, "export-svg-block").run({});
  assert.deepEqual(t.calls.create, []);
  assert.equal(t.calls.toasts.at(-1), "Could not insert the file");
});

test("Import scene from image adds the embedded scene as new elements, centred, in one write", async () => {
  const scene = { type: "excalidraw", version: 2, elements: [frame("f1", "Intro"), { ...rect("in"), frameId: "f1", x: 10, y: 10 }], appState: {}, files: {} };
  const svg = svgWithScene(SVG, JSON.stringify(scene));
  const t = makeEnv({ scripted: true, answers: [{ data: svg }] });
  await row(t.env, "import-image").run({});
  assert.equal(t.calls.inserts.length, 1);
  assert.equal(t.calls.inserts[0].label, "Import scene from image");
  const els = t.calls.inserts[0].els;
  assert.equal(els.length, 2);
  assert.ok(els.every((e) => e.id !== "f1" && e.id !== "in"));
  assert.equal(els[1].frameId, els[0].id);
  assert.equal(JSON.stringify(scene).includes(els[0].id), false);
});

test("Import scene from image accepts a data URL and says when there is no scene", async () => {
  const scene = { type: "excalidraw", version: 2, elements: [rect("a")], appState: {}, files: {} };
  const svg = svgWithScene(SVG, JSON.stringify(scene));
  const viaUrl = makeEnv({ scripted: true, answers: [{ data: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` }] });
  await row(viaUrl.env, "import-image").run({});
  assert.equal(viaUrl.calls.inserts.length, 1);
  const none = makeEnv({ scripted: true, answers: [{ data: SVG }] });
  await row(none.env, "import-image").run({});
  assert.deepEqual(none.calls.inserts, []);
  assert.deepEqual(none.calls.toasts, ["No scene is saved in that image"]);
  const blank = makeEnv({ scripted: true, answers: [{ data: "  " }] });
  await row(blank.env, "import-image").run({});
  assert.equal(blank.calls.toasts[0], "Give the SVG text or a data URL");
  const cancelled = makeEnv({ scripted: true, answers: [null] });
  await row(cancelled.env, "import-image").run({});
  assert.deepEqual(cancelled.calls.inserts, []);
});

test("Import scene from image restores image files through addFiles", async () => {
  const img = { ...baseElement("i1", "image", 0, 0, 10, 10), fileId: "file1", status: "saved" };
  const scene = { type: "excalidraw", version: 2, elements: [img], appState: {}, files: { file1: { id: "file1", dataURL: "data:image/png;base64,AAA", mimeType: "image/png", created: 1 } } };
  const t = makeEnv({ scripted: true, answers: [{ data: svgWithScene(SVG, JSON.stringify(scene)) }] });
  await row(t.env, "import-image").run({});
  assert.deepEqual(t.calls.files.map((f) => f.id), ["file1"]);
  assert.equal(t.calls.inserts.length, 1);
});

test("nothing in the pack writes the graph unless the row ran", () => {
  const t = makeEnv();
  options.commands(t.env);
  assert.deepEqual(t.calls.create, []);
  assert.deepEqual(t.calls.update, []);
  assert.deepEqual(t.calls.del, []);
});
