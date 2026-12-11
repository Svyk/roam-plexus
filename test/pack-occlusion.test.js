import assert from "node:assert/strict";
import test from "node:test";

import * as occlusion from "../src/packs/occlusion.js";
import { baseElement } from "../src/model/embeds.js";
import { cardsOf } from "../src/model/occlusion-tools.js";

const D = "drw000001";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200" viewBox="0 0 300 200"><rect width="5" height="5"/></svg>';
const mask = (id, x, y, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 40, 20), customData: { plexus: { mask: true } }, ...extra });
const pic = (id = "pic") => baseElement(id, "image", 0, 0, 300, 200);

function makeEnv({ elements, selection = [], editor = true, scripted = false, answers = [], failUploadAt = 0, noScene = false } = {}) {
  let scene = elements ?? [pic(), mask("m1", 10, 10), mask("m2", 100, 10), mask("m3", 10, 100)];
  const store = new Map();
  const put = (uid, string, parent) => { store.set(uid, { uid, string, children: [], parent }); store.get(parent)?.children.push(uid); };
  store.set(D, { uid: D, string: "{{[[excalidraw]]}}", children: [], parent: null });
  let counter = 0;
  let uploads = 0;
  const calls = { create: [], del: [], toasts: [], applies: [], inserts: [], uploads: [], pages: [], forms: [], exportIds: [] };
  const host = {
    pullBlock: (uid) => {
      const b = store.get(uid);
      return b ? { uid, string: b.string, children: b.children.map((c) => ({ uid: c, string: store.get(c).string })) } : null;
    },
    createBlock: async ({ parentUid, string, open }) => {
      const uid = `blk${String(++counter).padStart(6, "0")}`;
      calls.create.push({ parentUid, string, open, uid });
      put(uid, string, parentUid);
      return uid;
    },
    deleteBlock: async (uid) => {
      calls.del.push(uid);
      const b = store.get(uid);
      const p = store.get(b?.parent);
      if (p) p.children = p.children.filter((c) => c !== uid);
      const drop = (u) => { for (const c of store.get(u)?.children ?? []) drop(c); store.delete(u); };
      drop(uid);
      return true;
    },
    ensurePage: async (title) => { calls.pages.push(title); const uid = `page-${title}`; if (!store.has(uid)) put(uid, "", null); return uid; },
  };
  const api = { file: { upload: async ({ file }) => { uploads += 1; if (failUploadAt && uploads === failUploadAt) throw new Error("boom"); calls.uploads.push(file.name); return `![](https://files.example/${file.name})`; } } };
  const app = { state: { zoom: { value: 1 } }, getSceneElementsIncludingDeleted: () => scene };
  const queue = [...answers];
  const ed = editor ? { app, drawingUid: D } : null;
  const live = () => scene.filter((e) => !e.isDeleted);
  const env = {
    doc: {}, win: { File: class extends Blob { constructor(parts, name, opts) { super(parts, opts); this.name = name; } } }, host, api,
    settings: () => ({}),
    need: () => { if (!ed) { calls.toasts.push("Open a drawing full-screen first"); return null; } return ed; },
    all: () => scene,
    live,
    selectedIds: () => selection,
    selected: () => live().filter((e) => selection.includes(e.id)),
    needSelection: (_ed, { message }) => { const s = live().filter((e) => selection.includes(e.id)); if (!s.length) { calls.toasts.push(message); return null; } return s; },
    toast: (m) => calls.toasts.push(m),
    scripted: () => scripted,
    form: async (spec) => {
      calls.forms.push(spec);
      const a = queue.shift();
      if (a == null) return null;
      const values = {};
      for (const f of spec.fields) values[f.key] = f.value;
      return { ...values, ...a };
    },
    apply: (_ed, label, next, opts) => { calls.applies.push({ label, opts }); scene = next(scene); return true; },
    insert: (_ed, label, els) => { calls.inserts.push({ label, els }); scene = [...scene, ...els]; return true; },
    newId: () => `id${++counter}`,
    center: () => ({ x: 50, y: 60 }),
    plexus: () => (noScene ? null : { scene: () => ({ exportSvg: async (ids, o) => { calls.exportIds.push({ ids, o }); return SVG; } }) }),
  };
  const render = async (svg) => { calls.rendered = (calls.rendered ?? 0) + 1; return new Blob([svg], { type: "image/png" }); };
  const rows = occlusion.commands(env, { render });
  return { env, calls, store, rows, row: (id) => rows.find((r) => r.id === id), scene: () => scene, ed };
}

test("pack identity and rows: labels, when and hint", () => {
  const { rows } = makeEnv();
  assert.equal(occlusion.id, "occlusion");
  assert.equal(occlusion.group, "Study");
  assert.deepEqual(rows.map((r) => r.id), ["add-mask", "mask-from-selection", "toggle-masks", "make-cards", "review-due", "remove-cards"]);
  const labels = rows.map((r) => r.label.toLowerCase());
  assert.equal(new Set(labels).size, labels.length);
  for (const r of rows) {
    assert.ok(r.hint && r.hint.length <= 60, r.id);
    assert.ok(r.when === "any" || typeof r.when === "object", r.id);
    assert.ok(!r.interactive, r.id);
    assert.equal(typeof r.run, "function");
  }
  assert.deepEqual(rows.find((r) => r.id === "mask-from-selection").when, { min: 1, types: ["rectangle", "ellipse"] });
});

test("every row toasts and writes nothing without an open drawing", async () => {
  const t = makeEnv({ editor: false });
  for (const r of t.rows) await r.run({});
  assert.equal(t.calls.toasts.length, 6, "review-due says nothing is due");
  assert.deepEqual(t.calls.create, []);
  assert.deepEqual(t.calls.applies, []);
  assert.deepEqual(t.calls.inserts, []);
});

test("add mask: viewport centre, one insert; selected shapes get one mask each", () => {
  const a = makeEnv({ elements: [] });
  a.row("add-mask").run();
  assert.equal(a.calls.inserts.length, 1);
  const m = a.calls.inserts[0].els[0];
  assert.equal(m.customData.plexus.mask, true);
  assert.equal(m.x + m.width / 2, 50);
  const b = makeEnv({ elements: [pic(), baseElement("r1", "rectangle", 0, 0, 30, 30), baseElement("e1", "ellipse", 60, 0, 20, 20)], selection: ["r1", "e1"] });
  b.row("add-mask").run();
  assert.equal(b.calls.inserts[0].els.length, 2);
  assert.equal(b.calls.inserts[0].els[0].width, 30);
});

test("mask from selection: tags and moves to the top; wrong selection toasts", () => {
  const t = makeEnv({ elements: [baseElement("r1", "rectangle", 0, 0, 30, 30), baseElement("r2", "rectangle", 50, 0, 30, 30)], selection: ["r1"] });
  t.row("mask-from-selection").run();
  assert.equal(t.calls.applies.length, 1);
  assert.deepEqual(t.scene().map((e) => e.id), ["r2", "r1"]);
  assert.equal(t.scene()[1].customData.plexus.mask, true);
  assert.deepEqual(t.calls.applies[0].opts.select, ["r1"]);
  const none = makeEnv({ elements: [baseElement("t", "text", 0, 0, 5, 5)], selection: ["t"] });
  none.row("mask-from-selection").run();
  assert.equal(none.calls.applies.length, 0);
  assert.ok(none.calls.toasts.length);
});

test("show or hide masks: toggles, one write each, toast when there are none", () => {
  const t = makeEnv();
  t.row("toggle-masks").run();
  assert.ok(t.scene().filter((e) => e.customData?.plexus?.mask).every((e) => e.opacity < 100));
  t.row("toggle-masks").run();
  assert.ok(t.scene().filter((e) => e.customData?.plexus?.mask).every((e) => e.opacity === 100));
  assert.equal(t.calls.applies.length, 2);
  const e = makeEnv({ elements: [pic()] });
  e.row("toggle-masks").run();
  assert.equal(e.calls.applies.length, 0);
  assert.equal(e.calls.toasts.length, 1);
});

test("make cards: blocks, order, tag, upload names, records on the masks, selection", async () => {
  const t = makeEnv({ answers: [{ tag: "#card" }] });
  const res = await t.row("make-cards").run({});
  assert.equal(res.made, 3);
  assert.equal(t.calls.uploads.length, 6);
  const [container, ...rest] = t.calls.create;
  assert.deepEqual([container.parentUid, container.string, container.open], [D, "Flashcards", false]);
  assert.equal(rest.length, 6);
  assert.match(rest[0].string, /^!\[\]\(https:\/\/files\.example\/occlusion-[a-z0-9]+-1-question\.png\) #card$/);
  assert.equal(rest[0].parentUid, container.uid);
  assert.equal(rest[1].parentUid, rest[0].uid);
  assert.match(rest[1].string, /^!\[\]\(https:\/\/files\.example\/occlusion-[a-z0-9]+-1-answer\.png\)$/);
  assert.equal(rest[2].parentUid, container.uid);
  assert.deepEqual(t.calls.exportIds[0].ids, ["pic"]);
  assert.equal(t.calls.exportIds[0].o.padding, 0);
  assert.equal(t.calls.rendered, 6);
  const masks = t.scene().filter((e) => e.customData?.plexus?.mask);
  assert.deepEqual(masks.map((m) => cardsOf(m).length), [1, 1, 1]);
  assert.equal(t.calls.applies.length, 1);
  assert.deepEqual([...t.calls.applies[0].opts.select].sort(), ["m1", "m2", "m3"]);
  assert.match(t.calls.toasts.at(-1), /Made 3 cards/);
  assert.match(t.calls.forms[0].fields.at(-1).hint, /This makes 3 cards and uploads 6 pictures to this graph/);
});

test("make cards: no tag gives plain image text; page target reuses an existing Flashcards block", async () => {
  const t = makeEnv({ answers: [{ where: "page", page: "Heart notes", tag: "" }, { where: "page", page: "Heart notes", tag: "" }] });
  await t.row("make-cards").run({});
  assert.deepEqual(t.calls.pages, ["Heart notes"]);
  assert.equal(t.calls.create[0].parentUid, "page-Heart notes");
  assert.ok(!t.calls.create[1].string.includes("#"));
  const before = t.calls.create.filter((c) => c.string === "Flashcards").length;
  await t.row("make-cards").run({});
  assert.equal(t.calls.create.filter((c) => c.string === "Flashcards").length, before);
});

test("make cards: selection narrows the masks and the form says how many", async () => {
  const t = makeEnv({ selection: ["m2"], answers: [{}] });
  const res = await t.row("make-cards").run({});
  assert.equal(res.made, 1);
  assert.equal(t.calls.forms[0].fields[0].value, "selected");
  assert.match(t.calls.forms[0].fields.at(-1).hint, /makes 1 cards|makes 1 card/);
});

test("make cards: a failed upload stops the run, removes the unfinished card and says how many were made", async () => {
  const t = makeEnv({ answers: [{}], failUploadAt: 3 });
  const res = await t.row("make-cards").run({});
  assert.equal(res.made, 1);
  assert.equal(t.calls.create.filter((c) => c.string.startsWith("![]")).length, 2);
  assert.deepEqual(t.calls.del, []);
  assert.match(t.calls.toasts.at(-1), /Made 1 of 3 cards/);
  assert.equal(t.scene().filter((e) => cardsOf(e).length).length, 1);
});

test("make cards: a failure after the question block was written deletes that block", async () => {
  const t = makeEnv({ answers: [{}] });
  const original = t.env.host.createBlock;
  let n = 0;
  t.env.host.createBlock = async (args) => { n += 1; if (n === 3) throw new Error("answer failed"); return original(args); };
  const res = await t.row("make-cards").run({});
  assert.equal(res.made, 0);
  assert.equal(t.calls.del.length, 2);
  assert.deepEqual(t.env.host.pullBlock(D).children, []);
  assert.equal(t.calls.applies.length, 0);
});

test("make cards: cancelled form, no masks, no picture, no export all write nothing", async () => {
  const cancelled = makeEnv({ answers: [null] });
  await cancelled.row("make-cards").run({});
  assert.deepEqual(cancelled.calls.create, []);
  assert.deepEqual(cancelled.calls.toasts, []);
  const none = makeEnv({ elements: [pic()] });
  await none.row("make-cards").run({});
  assert.equal(none.calls.forms.length, 0);
  assert.equal(none.calls.toasts.length, 1);
  const empty = makeEnv({ elements: [mask("m1", 0, 0)], answers: [{}] });
  await empty.row("make-cards").run({});
  assert.deepEqual(empty.calls.create, []);
  assert.match(empty.calls.toasts.at(-1), /picture/);
  const nos = makeEnv({ noScene: true, answers: [{}] });
  await nos.row("make-cards").run({});
  assert.deepEqual(nos.calls.create, []);
  const noPage = makeEnv({ answers: [{ where: "page", page: " " }] });
  await noPage.row("make-cards").run({});
  assert.deepEqual(noPage.calls.create, []);
  assert.equal(noPage.calls.toasts.at(-1), "Type the page title");
});

test("make cards: 75 masks make 60 cards", async () => {
  const masks = Array.from({ length: 75 }, (_, i) => mask(`m${i}`, (i % 5) * 50, Math.floor(i / 5) * 30));
  const t = makeEnv({ elements: [baseElement("pic", "image", 0, 0, 600, 600), ...masks], answers: [{}] });
  const res = await t.row("make-cards").run({});
  assert.equal(res.made, 60);
  assert.equal(res.capped, true);
  assert.equal(t.calls.uploads.length, 120);
  assert.match(t.calls.toasts.at(-1), /60 is the most/);
});

test("scripted: with answers it writes, without answers it returns the plan and writes nothing", async () => {
  const noAnswers = makeEnv({ scripted: true });
  const plan = await noAnswers.row("make-cards").run({});
  assert.equal(plan.count, 3);
  assert.ok(plan.area);
  assert.deepEqual(noAnswers.calls.create, []);
  assert.deepEqual(noAnswers.calls.uploads, []);
  const withAnswers = makeEnv({ scripted: true, answers: [{ mode: "all" }] });
  const res = await withAnswers.row("make-cards").run({});
  assert.equal(res.made, 3);
  assert.equal(withAnswers.calls.create.length, 7);
});

test("hide all, guess one draws the other masks on each question", async () => {
  const seen = [];
  const t = makeEnv({ answers: [{ mode: "all" }] });
  const rows = occlusion.commands(t.env, { render: async (svg) => { seen.push(svg); return new Blob([svg]); } });
  await rows.find((r) => r.id === "make-cards").run({});
  assert.equal(seen.length, 6);
  const rectsIn = (s) => (s.match(/fill-opacity/g) ?? []).length;
  assert.equal(rectsIn(seen[0]), 3);
  assert.equal(rectsIn(seen[1]), 2);
  assert.ok(seen[0].includes("#f59f00"));
  assert.ok(!seen[1].includes("#f59f00"));
});

test("remove flashcards deletes only recorded blocks that still exist, clears the record, asks once", async () => {
  const t = makeEnv({ answers: [{}, {}] });
  await t.row("make-cards").run({});
  const made = t.calls.create.filter((c) => c.string.startsWith("![]") && c.parentUid !== undefined && !c.string.includes("answer")).map((c) => c.uid);
  assert.equal(made.length, 3);
  const stranger = await t.env.host.createBlock({ parentUid: D, string: "my own note" });
  await t.env.host.deleteBlock(made[0]);
  t.calls.del.length = 0;
  await t.row("remove-cards").run({});
  assert.deepEqual(t.calls.del.sort(), made.slice(1).sort());
  assert.ok(t.env.host.pullBlock(stranger));
  assert.ok(t.scene().filter((e) => e.customData?.plexus?.mask).every((m) => cardsOf(m).length === 0));
  assert.match(t.calls.toasts.at(-1), /Removed 2/);
  assert.equal(t.calls.forms.at(-1).fields[0].label.includes("3"), true);
});

test("remove flashcards: nothing recorded toasts, declined or cancelled deletes nothing", async () => {
  const none = makeEnv({ answers: [{}] });
  await none.row("remove-cards").run({});
  assert.equal(none.calls.forms.length, 0);
  assert.equal(none.calls.toasts.length, 1);
  const t = makeEnv({ answers: [{}, { go: false }, null] });
  await t.row("make-cards").run({});
  t.calls.del.length = 0;
  await t.row("remove-cards").run({});
  await t.row("remove-cards").run({});
  assert.deepEqual(t.calls.del, []);
  const s = makeEnv({ scripted: true, answers: [{}] });
  await s.row("make-cards").run({});
  const info = await s.row("remove-cards").run({});
  assert.equal(info.count, 3);
  assert.deepEqual(s.calls.del, []);
});

test("W6 C3: a second run makes cards only for masks without one and counts the skipped", async () => {
  const t = makeEnv({ answers: [{}, {}] });
  await t.row("make-cards").run({});
  const made = t.calls.create.length;
  t.env.apply(null, "add", (cur) => [...cur, mask("m4", 200, 100)]);
  const res = await t.row("make-cards").run({});
  assert.equal(res.made, 1);
  assert.equal(t.calls.create.length - made, 2);
  assert.equal(t.calls.create.slice(made).filter((c) => c.string === "Flashcards").length, 0);
  assert.equal(t.calls.toasts.at(-1), "Made 1 cards, 3 already had one");
});

test("W6 C3: no Flashcards container when the first card fails", async () => {
  const t = makeEnv({ answers: [{}], failUploadAt: 1 });
  await t.row("make-cards").run({});
  assert.deepEqual(t.calls.create, []);
});

test("W6 C3: a refused record deletes the blocks and the container made in this run", async () => {
  const t = makeEnv({ answers: [{}] });
  t.env.apply = () => false;
  await t.row("make-cards").run({});
  const questions = t.calls.create.filter((c) => c.string.startsWith("![]") && !c.string.includes("answer")).map((c) => c.uid);
  assert.equal(questions.length, 3);
  const container = t.calls.create.find((c) => c.string === "Flashcards").uid;
  assert.deepEqual([...t.calls.del].sort(), [...questions, container].sort());
  assert.deepEqual(t.env.host.pullBlock(D).children, []);
  assert.equal(t.calls.toasts.at(-1), "Could not save the cards on the drawing; nothing was added");
  assert.ok(!t.calls.toasts.some((m) => /^Made/.test(m)));
});

test("W6 C3: an existing container stays when the record is refused", async () => {
  const t = makeEnv({ answers: [{}] });
  const keep = await t.env.host.createBlock({ parentUid: D, string: "Flashcards" });
  t.env.apply = () => false;
  await t.row("make-cards").run({});
  assert.ok(!t.calls.del.includes(keep));
  assert.ok(t.env.host.pullBlock(keep));
});

test("W6 C3: the drawing closing during the uploads writes nothing and says so", async () => {
  const t = makeEnv({ answers: [{}] });
  let open = true;
  t.env.editor = () => (open ? t.ed : null);
  const original = t.env.api.file.upload;
  t.env.api.file.upload = async (arg) => { open = false; return original(arg); };
  await t.row("make-cards").run({});
  assert.deepEqual(t.calls.create, []);
  assert.equal(t.calls.toasts.at(-1), "Could not save the cards on the drawing; nothing was added");
});
