import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { FRAMEWORKS, frameworksByGroup } from "../src/model/framework-catalog.js";
import * as frameworks from "../src/packs/frameworks.js";
import { makeDom } from "./viewer-dom.js";

function setup({ live = [], picks = [], editor = true } = {}) {
  const toasts = [];
  const writes = [];
  const inserts = [];
  const asked = [];
  let n = 0;
  const app = {};
  const queue = [...picks];
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : null),
    live: () => live,
    center: () => ({ x: 100, y: 100 }),
    measure: (t, s) => String(t).length * s * 0.55,
    newId: () => `f${(n += 1)}`,
    toast: (m) => toasts.push(m),
    pick: async (spec) => { asked.push(spec); return queue.length ? queue.shift() : null; },
    apply: (ed, label, next, opts) => { writes.push({ label, next: next(live), opts }); return true; },
    insert: (ed, label, els, opts) => { inserts.push({ label, els, opts }); return true; },
  };
  return { env, app, toasts, writes, inserts, asked, rows: frameworks.commands(env) };
}
const row = (rows, id) => rows.find((r) => r.id === id);

test("pack metadata and unique labels", () => {
  assert.equal(frameworks.id, "frameworks");
  assert.equal(frameworks.group, "Frameworks");
  const { rows } = setup();
  assert.deepEqual(rows.map((r) => r.label), ["Thinking framework…", "Find framework…", "Framework list as text", "Check library updates…"]);
  for (const r of rows) assert.ok(Array.isArray(r.keywords) && r.keywords.length);
});

test("no editor: nothing is asked and nothing is written", async () => {
  const s = setup({ editor: false });
  for (const r of s.rows) await r.run({});
  assert.equal(s.asked.length, 0);
  assert.equal(s.writes.length, 0);
  assert.equal(s.inserts.length, 0);
});

test("Thinking framework: one list of every framework with groups and details, one write, frame selected, centred", async () => {
  const groups = frameworksByGroup();
  const f = groups[3].items[0];
  const s = setup({ picks: [{ id: f.id }] });
  await row(s.rows, "framework").run({});
  assert.equal(s.asked.length, 1);
  const items = s.asked[0].items;
  assert.equal(items.length, FRAMEWORKS.length);
  assert.deepEqual([...new Set(items.map((i) => i.group))], groups.map((g) => g.name));
  for (const i of items) {
    assert.ok(i.label && i.detail, i.id);
    const words = i.detail.split(/\s+/).length;
    assert.ok(words >= 6 && words <= 10, i.id);
  }
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes.length + s.inserts.length, 1);
  const out = s.writes[0].next;
  const frame = out.filter((e) => e.type === "frame");
  assert.equal(frame.length, 1);
  assert.equal(frame[0].name, f.name);
  assert.deepEqual(s.writes[0].opts, { select: [frame[0].id] });
  assert.ok(out.every((e) => e.type === "frame" || e.frameId === frame[0].id));
  assert.ok(Math.abs(frame[0].x + frame[0].width / 2 - 100) < 1);
  assert.ok(Math.abs(frame[0].y + frame[0].height / 2 - 100) < 1);
  assert.ok(out.every((e) => Object.values(e).every((v) => typeof v !== "number" || Number.isFinite(v))));
});

test("the picked framework is fitted in view after the write", async () => {
  const s = setup({ picks: [{ id: "swot" }] });
  const fitted = [];
  s.app.scrollToContent = (target, opts) => fitted.push({ target, opts });
  await row(s.rows, "framework").run({});
  assert.equal(fitted.length, 1);
  assert.equal(fitted[0].target.type, "frame");
  assert.equal(fitted[0].opts.fitToContent, true);
  const t = setup({ picks: [{ id: "swot" }] });
  t.app.scrollToContent = () => { throw new Error("boom"); };
  await row(t.rows, "framework").run({});
  assert.equal(t.writes.length, 1);
});

test("Thinking framework: occupied centre puts the frame right of the existing content", async () => {
  const busy = [{ ...baseElement("a", "rectangle", 0, 0, 300, 300) }];
  const s = setup({ live: busy, picks: [{ id: "futures-wheel" }] });
  await row(s.rows, "framework").run({});
  const out = s.writes[0].next;
  const frame = out.find((e) => e.type === "frame");
  assert.equal(frame.x, 380);
  assert.ok(Math.abs(frame.y + frame.height / 2 - 100) < 1);
  assert.equal(out[0], busy[0]);
});

test("Thinking framework: cancelling the list writes nothing and says nothing", async () => {
  const a = setup({ picks: [] });
  await row(a.rows, "framework").run({});
  assert.equal(a.writes.length, 0);
  assert.equal(a.toasts.length, 0);
});

test("Find framework: the same list under its own title", async () => {
  const s = setup({ picks: [{ id: "swot" }] });
  await row(s.rows, "find-framework").run({});
  assert.equal(s.asked[0].title, "Find framework");
  assert.equal(s.asked[0].items.length, FRAMEWORKS.length);
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].next.find((e) => e.type === "frame").name, "SWOT");
  const c = setup({ picks: [] });
  await row(c.rows, "find-framework").run({});
  assert.equal(c.writes.length, 0);
});

test("every row has when and a short hint", () => {
  const { rows } = setup();
  for (const r of rows) {
    assert.equal(r.when, "any");
    assert.ok(r.hint && r.hint.length <= 60, r.id);
  }
});

test("every framework inserts as one write that does not overlap what is there", async () => {
  const busy = [baseElement("a", "rectangle", -200, -200, 500, 500)];
  for (const f of FRAMEWORKS) {
    const s = setup({ live: busy, picks: [{ id: f.id }] });
    await row(s.rows, "framework").run({});
    assert.equal(s.writes.length, 1, f.id);
    const frame = s.writes[0].next.find((e) => e.type === "frame");
    assert.ok(frame.x >= 300, `${f.id} overlaps the existing shape`);
  }
});

function chipSetup({ live = [], state = {}, settings = {} } = {}) {
  const { doc, win, makeEl, fire } = makeDom();
  const outer = makeEl("div");
  doc.body.append(outer);
  const opens = new Set();
  const closes = new Set();
  const app = { state: { viewModeEnabled: false, isLoading: false, ...state } };
  const toasts = [];
  const writes = [];
  let liveNow = live;
  const picks = [];
  const env = {
    doc,
    settings: () => settings,
    live: () => liveNow,
    editor: () => ({ app, el: outer, outer, drawingUid: "uid000001" }),
    need: () => ({ app, el: outer, outer, drawingUid: "uid000001" }),
    center: () => ({ x: 0, y: 0 }),
    measure: (t, s2) => String(t).length * s2 * 0.55,
    newId: (() => { let n = 0; return () => `k${(n += 1)}`; })(),
    toast: (m) => toasts.push(m),
    pick: async (spec) => { picks.push(spec); return null; },
    apply: (ed, label, next) => { writes.push(next(liveNow)); liveNow = writes[writes.length - 1]; return true; },
    insert: () => true,
    listen: (target, type, handler, options) => { target.addEventListener(type, handler, options); return () => target.removeEventListener(type, handler, options); },
    onEditorOpen: (h) => { opens.add(h); return () => opens.delete(h); },
    onEditorClose: (h) => { closes.add(h); return () => closes.delete(h); },
  };
  const cleanup = frameworks.setup(env);
  const open = () => { for (const h of [...opens]) h({ app, el: outer, outer, drawingUid: "uid000001" }); };
  const close = () => { for (const h of [...closes]) h({ drawingUid: "uid000001" }); };
  return { env, doc, outer, app, open, close, cleanup, picks, writes, toasts, opens, closes, setLive: (v) => { liveNow = v; }, fire };
}
const chipOf = (o) => o.querySelector(".plexus-framework-chip");

test("chip: an empty drawing gets one quiet chip, a drawing with content or in view mode does not", () => {
  const a = chipSetup();
  a.open();
  const chip = chipOf(a.outer);
  assert.ok(chip);
  assert.match(chip.querySelector(".plexus-framework-chip-open").textContent, /Start from a framework/);
  a.open();
  assert.equal(a.outer.children.length, 1);
  assert.equal(a.writes.length, 0);
  const b = chipSetup({ live: [baseElement("a", "rectangle", 0, 0, 10, 10)] });
  b.open();
  assert.equal(chipOf(b.outer), null);
  const c = chipSetup({ state: { viewModeEnabled: true } });
  c.open();
  assert.equal(chipOf(c.outer), null);
  const d = chipSetup({ settings: { offerFrameworks: false } });
  d.open();
  assert.equal(chipOf(d.outer), null);
});

test("chip: clicking it opens the picker; a cancelled picker leaves the chip and the drawing alone", async () => {
  const a = chipSetup();
  a.open();
  a.fire(chipOf(a.outer).querySelector(".plexus-framework-chip-open"), "click");
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(a.picks.length, 1);
  assert.equal(a.writes.length, 0);
  assert.ok(chipOf(a.outer));
});

test("chip: it goes away on the first element, on Escape, on the close button and on editor close", () => {
  const a = chipSetup();
  a.open();
  a.setLive([baseElement("a", "rectangle", 0, 0, 10, 10)]);
  a.fire(a.outer, "pointerup");
  assert.equal(chipOf(a.outer), null);

  const b = chipSetup();
  b.open();
  b.fire(b.outer, "keydown", { key: "Escape" });
  assert.equal(chipOf(b.outer), null);
  b.open();
  assert.equal(chipOf(b.outer), null, "dismissed for the session");

  const c = chipSetup();
  c.open();
  c.fire(chipOf(c.outer).querySelector(".plexus-framework-chip-close"), "click");
  assert.equal(chipOf(c.outer), null);
  c.open();
  assert.equal(chipOf(c.outer), null);

  const d = chipSetup();
  d.open();
  d.close();
  assert.equal(chipOf(d.outer), null);
  d.open();
  assert.ok(chipOf(d.outer), "closing is not dismissing");
});

test("chip: cleanup removes the chip and every subscription", () => {
  const a = chipSetup();
  a.open();
  a.cleanup();
  assert.equal(chipOf(a.outer), null);
  assert.equal(a.opens.size, 0);
  assert.equal(a.closes.size, 0);
  a.fire(a.outer, "keydown", { key: "Escape" });
  assert.equal(Object.values(a.outer.listeners).flat().length, 0);
  assert.equal(Object.values(a.doc.listeners).flat().length, 0);
});

test("Framework list as text: one text element with every group and name, one insert", () => {
  const s = setup();
  row(s.rows, "framework-list").run({});
  assert.equal(s.inserts.length, 1);
  const [el] = s.inserts[0].els;
  assert.equal(s.inserts[0].els.length, 1);
  assert.equal(el.type, "text");
  for (const f of FRAMEWORKS) assert.ok(el.text.replace(/\n/g, " ").includes(f.name), f.name);
  for (const g of frameworksByGroup()) assert.ok(el.text.includes(`${g.name} (${g.items.length})`));
  assert.ok(Number.isFinite(el.x) && Number.isFinite(el.y) && el.width > 0 && el.height > 0);
});
