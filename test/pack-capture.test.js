import assert from "node:assert/strict";
import test from "node:test";

import * as capture from "../src/packs/capture.js";
import { captureWriter } from "../src/host/capture-writes.js";
import { baseElement } from "../src/model/embeds.js";
import { parseRegion } from "../src/model/region.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const titleOf = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
const TODAY = titleOf(new Date());
const tomorrow = () => { const d = new Date(); return titleOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)); };
const DRAWING = "{{[[excalidraw]]}}";

// An in-memory graph behind env.host and env.api, plus a fake editor that plexus.whenOpen opens.
function world({ pages = {}, drawings = {}, editorOn = null, scripted = false, answers = [], strata = null, failCreate = null } = {}) {
  const blocks = new Map();
  const titles = new Map();
  let k = 0;
  const uid = () => `u${String(++k).padStart(8, "0")}`;
  const mkPage = (title, id = uid()) => { titles.set(title, id); blocks.set(id, { string: null, title, children: [], parent: null }); return id; };
  const add = (parent, string, id = uid()) => {
    blocks.set(id, { string, children: [], parent });
    blocks.get(parent).children.push(id);
    return id;
  };
  const drop = (id) => {
    const b = blocks.get(id);
    if (!b) return;
    for (const c of [...b.children]) drop(c);
    if (b.parent) blocks.get(b.parent).children = blocks.get(b.parent).children.filter((c) => c !== id);
    blocks.delete(id);
    if (b.title) titles.delete(b.title);
  };
  for (const [title, kids] of Object.entries(pages)) {
    const p = mkPage(title);
    for (const s of kids) add(p, s);
  }
  const scenes = new Map();
  for (const [title, els] of Object.entries(drawings)) {
    const p = titles.get(title) ?? mkPage(title);
    const d = add(p, DRAWING);
    scenes.set(d, els);
  }
  const log = { toasts: [], whenOpen: [], sidebar: [], focus: [], states: [], tools: [], applies: [], inserts: [], deletedPages: [], closed: 0, removedWindows: [], searches: [] };
  let ed = null;
  const openEditor = (d) => {
    if (!scenes.has(d)) scenes.set(d, []);
    const app = {
      state: { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 },
      getSceneElementsIncludingDeleted: () => scenes.get(d),
      setActiveTool: (t) => log.tools.push(t),
    };
    const outer = { querySelector: (sel) => (sel === ".bp3-icon-minimize" ? { click: () => { log.closed += 1; ed = null; } } : null) };
    ed = { app, drawingUid: d, el: { focus: () => log.focus.push("canvas") }, outer };
  };
  if (editorOn) openEditor([...scenes.keys()].find((d) => blocks.get(d).parent === titles.get(editorOn)));
  const pull = (id) => {
    const b = blocks.get(id);
    if (!b) return null;
    return { uid: id, string: b.string ?? "", children: b.children.map((c, order) => ({ uid: c, string: blocks.get(c).string, order })) };
  };
  const host = {
    pageUidByTitle: (t) => titles.get(t) ?? null,
    ensurePage: async (t) => titles.get(t) ?? mkPage(t),
    createBlock: async ({ parentUid, string }) => {
      if (failCreate && failCreate(string)) throw new Error("write refused");
      return add(parentUid, string);
    },
    deleteBlock: async (id) => { drop(id); return true; },
    pullBlock: pull,
    createDrawing: async ({ parentUid }) => { const d = add(parentUid, DRAWING); scenes.set(d, []); return { uid: d, pageUid: parentUid }; },
    createRegion: async (d, string) => {
      let c = blocks.get(d).children.find((x) => blocks.get(x).string === "{{[[plexus-regions]]}}");
      if (!c) c = add(d, "{{[[plexus-regions]]}}");
      return add(c, string);
    },
    drawingsOn: (p) => (blocks.get(p)?.children ?? []).filter((c) => blocks.get(c).string === DRAWING),
    firstDrawingChild: () => null,
    drawing: (d) => (scenes.has(d) && blocks.has(d) ? { elements: scenes.get(d) } : null),
    openBlock: async (id, opts) => { log.sidebar.push([id, opts]); },
  };
  const api = {
    util: { dateToPageTitle: (d) => titleOf(d) },
    data: {
      q: () => [],
      page: { delete: async ({ page }) => { log.deletedPages.push(page.uid); drop(page.uid); } },
      async: { search: async (o) => { log.searches.push(o["search-str"]); return [...titles.entries()].filter(([t]) => t.toLowerCase().includes(o["search-str"].toLowerCase())).map(([t, u]) => ({ ":node/title": t, ":block/uid": u })); } },
    },
    ui: {
      rightSidebar: { getWindows: () => log.sidebar.map(([id]) => ({ type: "block", "block-uid": id, "window-id": `sb-${id}` })), removeWindow: ({ window }) => log.removedWindows.push(window["block-uid"]) },
      setBlockFocusAndSelection: async (o) => { log.focus.push(o); },
    },
  };
  const doc = new FakeDoc();
  let n = 0;
  const win = {};
  if (strata) win.RoamExtensionTools = { "roam-strata": { tools: [{ name: "strata_search", execute: strata }] } };
  const queue = [...answers];
  const env = {
    doc, win, host, api,
    editor: () => ed,
    need: () => { if (!ed) log.toasts.push("Open a drawing full-screen first"); return ed; },
    live: (app) => app.getSceneElementsIncludingDeleted().filter((e) => !e.isDeleted),
    selectedIds: () => env.selection ?? [],
    insert: (e, label, els) => { log.inserts.push({ label, els }); scenes.set(e.drawingUid, [...scenes.get(e.drawingUid), ...els]); return true; },
    apply: (e, label, next, opts) => { const out = typeof next === "function" ? next(scenes.get(e.drawingUid)) : next; log.applies.push({ label, opts }); scenes.set(e.drawingUid, out); return true; },
    setAppState: (e, patch) => { log.states.push(patch); return true; },
    toast: (m, o) => log.toasts.push(o?.kind ? `${o.kind}: ${m}` : m),
    scripted: () => scripted,
    form: async (spec) => { log.form = spec; const a = queue.shift(); return a ? { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a } : null; },
    newId: () => `plx${++n}`,
    plexus: () => ({
      whenOpen: async (d, opts) => { log.whenOpen.push([d, opts]); openEditor(d); return {}; },
    }),
    settings: () => ({}),
  };
  return {
    env, log, blocks, titles, scenes, pull, editor: () => ed,
    page: (t) => pull(titles.get(t)),
    strings: (id) => pull(id)?.children.map((c) => c.string) ?? [],
  };
}

const rowsOf = (env) => Object.fromEntries(capture.commands(env).map((r) => [r.id, r]));
const run = (env, idOf, ...args) => rowsOf(env)[idOf].run(...args);
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });

test.beforeEach(() => capture.resetSession());

test("rows: three commands with when and hint; capture is interactive", () => {
  const w = world();
  const rows = capture.commands(w.env);
  assert.deepEqual(rows.map((r) => r.id), ["capture", "fit", "undo"]);
  assert.deepEqual(rows.map((r) => r.label), ["Capture note…", "Fit frame to content", "Undo last capture"]);
  for (const r of rows) {
    assert.ok(r.when, r.id);
    assert.ok(r.hint && r.hint.length <= 60, r.id);
  }
  assert.equal(rows[0].interactive, true);
  assert.equal(capture.group, "Create");
});

test("outline capture (scripted): titled block with attributes on the page, a prose line on today, both linked", async () => {
  const w = world({ pages: { "Project X": ["old"] }, scripted: true, answers: [{ target: "Project X", kind: "outline", relation: "idea", title: "Try the new valve" }] });
  const out = await run(w.env, "capture");
  assert.equal(out.kind, "outline");
  const page = w.page("Project X");
  assert.deepEqual(page.children.map((c) => c.string), ["old", "Try the new valve"]);
  assert.deepEqual(w.strings(out.uid), ["Relation:: idea", `Captured:: [[${TODAY}]]`]);
  const daily = w.pull(out.dailyUid);
  assert.match(daily.string, new RegExp(`^\\d\\d:\\d\\d \\(\\(${out.uid}\\)\\)$`));
  assert.deepEqual(w.strings(out.dailyUid), ["Page:: [[Project X]]"]);
  assert.equal(w.page(TODAY).children.at(-1).uid, out.dailyUid);
  assert.deepEqual(w.log.sidebar, []);
  assert.deepEqual(w.log.toasts, ["Captured to Project X, linked from today"]);
  const s = capture.sessionState();
  assert.equal(s.last.title, "Project X");
  assert.equal(s.kind, "outline");
  assert.deepEqual(s.relations, ["idea"]);
  assert.equal(w.log.form.fields[0].value, "");
});

test("the form remembers the last target, kind and relation for the next run", async () => {
  const w = world({ pages: { "Project X": [] }, scripted: true, answers: [{ target: "Project X", kind: "outline", relation: "meeting", title: "a" }, {}] });
  await run(w.env, "capture");
  await run(w.env, "capture");
  const values = Object.fromEntries(w.log.form.fields.map((f) => [f.key, f.value]));
  assert.deepEqual(values, { target: "Project X", kind: "outline", relation: "meeting", title: "" });
});

test("a date word targets that daily page; a new title makes the page; cancel writes nothing", async () => {
  const w = world({ scripted: true, answers: [{ target: "tomorrow", kind: "outline", title: "Call" }, { target: "Brand new", kind: "outline", title: "x" }, null] });
  const a = await run(w.env, "capture");
  assert.equal(w.blocks.get(a.uid).parent, w.titles.get(tomorrow()));
  const b = await run(w.env, "capture");
  assert.equal(w.blocks.get(b.uid).parent, w.titles.get("Brand new"));
  const before = w.blocks.size;
  assert.equal(await run(w.env, "capture"), null);
  assert.equal(w.blocks.size, before);
});

test("capturing to today's own page writes no daily line", async () => {
  const w = world({ pages: { [TODAY]: [] }, scripted: true, answers: [{ target: "today", kind: "outline", title: "Here" }] });
  const out = await run(w.env, "capture");
  assert.equal(out.dailyUid, null);
  assert.deepEqual(w.page(TODAY).children.map((c) => c.string), ["Here"]);
});

test("outline capture from the form focuses the new block in the sidebar with the caret after the title", async () => {
  const w = world({ pages: { Bob: [] } });
  const done = run(w.env, "capture");
  const root = w.env.doc.body.children[0];
  const target = root.findAll("plexus-capture-target")[0];
  const title = root.findAll("plexus-capture-title")[0];
  target.value = "Bob";
  fire(target, "input");
  await new Promise((r) => setTimeout(r, 160));
  await settle();
  const names = root.findAll("plexus-capture-name").map((n) => n.textContent);
  assert.equal(names[0], "Bob");
  fire(target, "keydown", { key: "Enter" });
  fire(root.findAll("plexus-capture-kind")[1], "click");
  title.value = "Lunch";
  fire(title, "keydown", { key: "Enter" });
  const out = await done;
  assert.equal(out.kind, "outline");
  assert.deepEqual(w.log.sidebar, [[out.uid, { sidebar: true }]]);
  assert.deepEqual(w.log.focus, [{ location: { "block-uid": out.uid, "window-id": `sb-${out.uid}` }, selection: { start: 5 } }]);
  assert.equal(w.env.doc.body.children.length, 0);
});

test("visual capture: opens the page's drawing in the sidebar, adds a named frame, a region with attributes and a daily line", async () => {
  const w = world({ drawings: { Bob: [rect("a", 0, 0, 200, 100)] } });
  const writer = captureWriter(w.env, { fresh: true });
  const out = await writer.capture({ target: { kind: "page", title: "Bob", uid: "" }, kind: "visual", relation: "meeting", title: "Coffee" });
  assert.deepEqual(w.log.whenOpen, [[out.drawingUid, { sidebar: true, timeoutMs: 15000 }]]);
  const frame = w.scenes.get(out.drawingUid).find((e) => e.id === out.frameId);
  assert.equal(frame.type, "frame");
  assert.match(frame.name, /^Coffee \d\d:\d\d$/);
  assert.equal(frame.x, 280);
  const region = parseRegion(w.pull(out.uid).string);
  assert.equal(region.kind, "frame");
  assert.equal(region.frameId ?? region.fr, out.frameId);
  assert.equal(region.caption, "Coffee");
  assert.deepEqual(w.strings(out.uid), ["Relation:: meeting", `Captured:: [[${TODAY}]]`]);
  assert.equal(w.pull(out.dailyUid).string, `Coffee ((${out.uid}))`);
  assert.deepEqual(w.strings(out.dailyUid), ["Relation:: meeting", "Page:: [[Bob]]"]);
  assert.equal(w.log.states.length, 1);
  assert.deepEqual(w.log.tools, [{ type: "text" }]);
  assert.deepEqual(w.log.focus, ["canvas"]);
});

test("visual capture closes another open drawing first and makes a drawing when the page has none", async () => {
  const w = world({ drawings: { Other: [] }, pages: { Bob: ["text"] }, editorOn: "Other" });
  const out = await captureWriter(w.env, { fresh: true }).capture({ target: { kind: "page", title: "Bob" }, kind: "visual", title: "" });
  assert.equal(w.log.closed, 1);
  assert.equal(w.blocks.get(out.drawingUid).parent, w.titles.get("Bob"));
  assert.equal(w.editor().drawingUid, out.drawingUid);
  assert.equal(w.scenes.get(out.drawingUid)[0].name.startsWith("Note "), true);
  assert.deepEqual([w.scenes.get(out.drawingUid)[0].x, w.scenes.get(out.drawingUid)[0].y], [0, 0]);
});

test("visual capture in a scripted run needs the target drawing open; nothing is written otherwise", async () => {
  const w = world({ drawings: { Bob: [] }, scripted: true, answers: [{ target: "Bob", kind: "visual", title: "t" }] });
  const before = w.blocks.size;
  assert.equal(await run(w.env, "capture"), null);
  assert.equal(w.blocks.size, before);
  assert.match(w.log.toasts[0], /needs a person at the screen/);
  const open = world({ drawings: { Bob: [] }, editorOn: "Bob", scripted: true, answers: [{ target: "Bob", kind: "visual", title: "t" }] });
  const out = await run(open.env, "capture");
  assert.ok(out.frameId);
  assert.deepEqual(open.log.whenOpen, []);
  assert.deepEqual(open.log.states, []);
});

test("a write that fails half way removes what was made and reports it", async () => {
  const w = world({ pages: { Bob: [] }, scripted: true, failCreate: (s) => s.startsWith("Page::"), answers: [{ target: "Bob", kind: "outline", title: "x" }] });
  const before = w.blocks.size;
  assert.equal(await run(w.env, "capture"), null);
  assert.equal(w.page("Bob").children.length, 0);
  assert.equal(w.page(TODAY).children.length, 0);
  assert.ok(w.blocks.size <= before + 1);
  assert.equal(w.log.toasts[0], "error: write refused");
  const res = await run(w.env, "undo");
  assert.equal(res.message, "Nothing to undo yet");
});

test("undo after an outline capture removes both blocks and the page it made", async () => {
  const w = world({ scripted: true, answers: [{ target: "Fresh page", kind: "outline", title: "x" }] });
  const out = await run(w.env, "capture");
  const res = await run(w.env, "undo");
  assert.equal(res.message, "Undid the last capture");
  assert.equal(w.pull(out.uid), null);
  assert.equal(w.pull(out.dailyUid), null);
  assert.equal(w.titles.has("Fresh page"), false);
  assert.ok(w.titles.has(TODAY));
  assert.equal((await run(w.env, "undo")).message, "Nothing to undo yet");
});

test("undo leaves blocks edited since and says so", async () => {
  const w = world({ pages: { Bob: [] }, scripted: true, answers: [{ target: "Bob", kind: "outline", title: "x" }] });
  const out = await run(w.env, "capture");
  await w.env.host.createBlock({ parentUid: out.uid, string: "typed later" });
  const res = await run(w.env, "undo");
  assert.equal(res.message, "Undid part of the capture. Left the captured block (edited since)");
  assert.ok(w.pull(out.uid));
  assert.equal(w.pull(out.dailyUid), null);
  assert.ok(w.titles.has("Bob"));
});

test("undo after a visual capture with the drawing open removes the frame, the region and the daily line", async () => {
  const w = world({ drawings: { Bob: [rect("a", 0, 0, 10, 10)] } });
  const out = await captureWriter(w.env).capture({ target: { kind: "page", title: "Bob" }, kind: "visual", title: "t" });
  const res = await run(w.env, "undo");
  assert.equal(res.message, "Undid the last capture");
  assert.equal(w.scenes.get(out.drawingUid).find((e) => e.id === out.frameId).isDeleted, true);
  assert.equal(w.log.applies.at(-1).label, "Undo capture");
  assert.equal(w.pull(out.uid), null);
  assert.equal(w.pull(out.dailyUid), null);
  assert.ok(w.pull(out.drawingUid));
});

test("undo deletes a drawing the capture made when it holds only the frame and is not open", async () => {
  const w = world({ pages: { Bob: [] } });
  const out = await captureWriter(w.env).capture({ target: { kind: "page", title: "Bob" }, kind: "visual", title: "t" });
  w.editor().outer.querySelector(".bp3-icon-minimize").click();
  await run(w.env, "undo");
  assert.equal(w.pull(out.drawingUid), null);
  assert.equal(w.pull(out.uid), null);
  assert.equal(w.page("Bob").children.length, 0);
});

test("undo leaves a frame that was moved or filled, and its region", async () => {
  const w = world({ drawings: { Bob: [] } });
  const out = await captureWriter(w.env).capture({ target: { kind: "page", title: "Bob" }, kind: "visual", title: "t" });
  w.scenes.set(out.drawingUid, [...w.scenes.get(out.drawingUid), rect("note", 5, 5, 10, 10, { frameId: out.frameId })]);
  const res = await run(w.env, "undo");
  assert.equal(res.message, "Undid part of the capture. Left the frame (edited since)");
  assert.equal(w.scenes.get(out.drawingUid).find((e) => e.id === out.frameId).isDeleted, false);
  assert.ok(w.pull(out.uid));
  assert.equal(w.pull(out.dailyUid), null);
});

test("undo opens a closed drawing in the sidebar to take the frame out, then closes it", async () => {
  const w = world({ drawings: { Bob: [rect("a", 0, 0, 10, 10)] } });
  const out = await captureWriter(w.env).capture({ target: { kind: "page", title: "Bob" }, kind: "visual", title: "t" });
  w.editor().outer.querySelector(".bp3-icon-minimize").click();
  const res = await run(w.env, "undo");
  assert.equal(res.message, "Undid the last capture");
  assert.equal(w.log.whenOpen.length, 2);
  assert.equal(w.scenes.get(out.drawingUid).find((e) => e.id === out.frameId).isDeleted, true);
  assert.equal(w.editor(), null);
  assert.deepEqual(w.log.removedWindows, [out.drawingUid]);
});

test("fit frame: needs an editor and one frame; fits to the children plus 24 px in one write", () => {
  const none = world();
  run(none.env, "fit");
  assert.deepEqual(none.log.toasts, ["Open a drawing full-screen first"]);
  const frame = { ...baseElement("f1", "frame", 0, 0, 500, 500), name: "F" };
  const kid = rect("k", 100, 120, 50, 40, { frameId: "f1" });
  const w = world({ drawings: { Bob: [frame, kid, rect("out", 900, 900, 5, 5)] }, editorOn: "Bob" });
  w.env.selection = ["k"];
  run(w.env, "fit");
  assert.deepEqual(w.log.toasts, ["Select one frame"]);
  w.env.selection = ["f1"];
  run(w.env, "fit");
  const d = w.editor().drawingUid;
  const got = w.scenes.get(d).find((e) => e.id === "f1");
  assert.deepEqual([got.x, got.y, got.width, got.height], [76, 96, 98, 88]);
  assert.equal(w.log.applies.length, 1);
  assert.deepEqual(w.log.applies[0].opts, { select: ["f1"] });
});

test("fit frame: an empty frame and a locked frame write nothing", () => {
  const empty = { ...baseElement("f1", "frame", 0, 0, 500, 500) };
  const w = world({ drawings: { Bob: [empty] }, editorOn: "Bob" });
  w.env.selection = ["f1"];
  run(w.env, "fit");
  assert.deepEqual(w.log.toasts, ["The frame is empty"]);
  const locked = world({ drawings: { Bob: [{ ...empty, locked: true }] }, editorOn: "Bob" });
  locked.env.selection = ["f1"];
  run(locked.env, "fit");
  assert.deepEqual(locked.log.toasts, ["That frame is locked"]);
  assert.equal(w.log.applies.length + locked.log.applies.length, 0);
});

test("target rows: the empty box offers today; a date word gives that day; Strata is used when installed", async () => {
  const w = world({ pages: { Garden: [] } });
  const done = run(w.env, "capture");
  const root = w.env.doc.body.children[0];
  const names = () => root.findAll("plexus-capture-name").map((n) => n.textContent);
  assert.equal(names()[0], TODAY);
  const target = root.findAll("plexus-capture-target")[0];
  target.value = "tomorrow";
  fire(target, "input");
  assert.equal(names()[0], tomorrow());
  fire(root, "keydown", { key: "Escape" });
  assert.equal(await done, null);

  const calls = [];
  const s = world({ strata: async (o) => { calls.push(o); return { ok: true, results: [{ type: "page", uid: "pgard0001", page: "Garden", points: 9 }] }; } });
  const done2 = run(s.env, "capture");
  const root2 = s.env.doc.body.children[0];
  const t2 = root2.findAll("plexus-capture-target")[0];
  t2.value = "gard";
  fire(t2, "input");
  await new Promise((r) => setTimeout(r, 160));
  await settle();
  assert.equal(calls[0].query, "gard");
  assert.deepEqual(root2.findAll("plexus-capture-name").map((n) => n.textContent), ["Garden", 'New page "gard"']);
  assert.deepEqual(s.log.searches, []);
  fire(root2, "keydown", { key: "Escape" });
  await done2;
});

test("setup cleanup closes an open form", async () => {
  const w = world();
  const cleanup = capture.setup(w.env);
  const done = run(w.env, "capture");
  assert.equal(w.env.doc.body.children.length, 1);
  cleanup();
  assert.equal(w.env.doc.body.children.length, 0);
  assert.equal(await done, null);
});
