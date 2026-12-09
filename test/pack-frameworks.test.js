import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { FRAMEWORKS, frameworksByGroup } from "../src/model/framework-catalog.js";
import * as frameworks from "../src/packs/frameworks.js";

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
  return { env, toasts, writes, inserts, asked, rows: frameworks.commands(env) };
}
const row = (rows, id) => rows.find((r) => r.id === id);

test("pack metadata and unique labels", () => {
  assert.equal(frameworks.id, "frameworks");
  assert.equal(frameworks.group, "Frameworks");
  const { rows } = setup();
  assert.deepEqual(rows.map((r) => r.label), ["Thinking framework…", "Find framework…", "Framework list as text"]);
  for (const r of rows) assert.ok(Array.isArray(r.keywords) && r.keywords.length);
});

test("no editor: nothing is asked and nothing is written", async () => {
  const s = setup({ editor: false });
  for (const r of s.rows) await r.run({});
  assert.equal(s.asked.length, 0);
  assert.equal(s.writes.length, 0);
  assert.equal(s.inserts.length, 0);
});

test("Thinking framework: group then framework, one write, frame selected, centred on the view", async () => {
  const groups = frameworksByGroup();
  const g = groups[3];
  const f = g.items[0];
  const s = setup({ picks: [{ id: g.id }, { id: f.id }] });
  await row(s.rows, "framework").run({});
  assert.equal(s.asked.length, 2);
  assert.equal(s.asked[0].items.length, 8);
  assert.match(s.asked[0].items[3].label, new RegExp(`^${g.name} \\(${g.items.length}\\)$`));
  assert.equal(s.asked[1].items.length, g.items.length);
  assert.equal(s.writes.length, 1);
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

test("Thinking framework: occupied centre puts the frame right of the existing content", async () => {
  const busy = [{ ...baseElement("a", "rectangle", 0, 0, 300, 300) }];
  const s = setup({ live: busy, picks: [{ id: "futures" }, { id: "futures-wheel" }] });
  await row(s.rows, "framework").run({});
  const out = s.writes[0].next;
  const frame = out.find((e) => e.type === "frame");
  assert.equal(frame.x, 380);
  assert.equal(frame.y, 0);
  assert.equal(out[0], busy[0]);
});

test("Thinking framework: cancelling either list writes nothing", async () => {
  const a = setup({ picks: [] });
  await row(a.rows, "framework").run({});
  assert.equal(a.writes.length, 0);
  const b = setup({ picks: [{ id: "futures" }] });
  await row(b.rows, "framework").run({});
  assert.equal(b.writes.length, 0);
  assert.equal(b.toasts.length, 0);
});

test("Find framework: one flat list of every framework, labelled Group · Name", async () => {
  const s = setup({ picks: [{ id: "swot" }] });
  await row(s.rows, "find-framework").run({});
  const items = s.asked[0].items;
  assert.equal(items.length, FRAMEWORKS.length);
  assert.ok(items.some((i) => i.label === "Strategy and business · SWOT"));
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].next.find((e) => e.type === "frame").name, "SWOT");
  const c = setup({ picks: [] });
  await row(c.rows, "find-framework").run({});
  assert.equal(c.writes.length, 0);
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
