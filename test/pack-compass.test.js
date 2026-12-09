import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as compass from "../src/packs/compass.js";

const anchor = (id, x, ref) => ({ ...baseElement(id, "rectangle", x, 0, 100, 50), customData: { plexus: { embed: ref } } });
const arrowEl = (id, from, to) => ({
  ...baseElement(id, "arrow", 0, 0, 100, 0), points: [[0, 0], [100, 0]],
  startBinding: { elementId: from, focus: 0, gap: 4 }, endBinding: { elementId: to, focus: 0, gap: 4 },
});

const hood = {
  center: { uid: "centre001", kind: "page", title: "Centre" },
  nodes: [
    { uid: "parent001", title: "Mum", role: "parent", zone: "north", evidence: [] },
    { uid: "child0001", title: "Kid", role: "child", zone: "south", evidence: [] },
  ],
  overflow: {},
  missing: false,
};

function setup({ selection = [], elements = null, picks = [], formValues = {}, compassApi = {}, settings = {}, noEditor = false, dropThrows = null, host = {} } = {}) {
  const live = elements ?? selection;
  const toasts = [];
  const writes = [];
  const inserts = [];
  const drops = [];
  const opens = [];
  const picked = [];
  const pickQueue = [...picks];
  const app = {};
  const created = [];
  const deleted = [];
  const RoamCompass = {
    isAvailable: () => true,
    open: (uid, opts) => opens.push([uid, opts]),
    neighborhood: () => hood,
    search: () => [{ uid: "found0001", title: "Found page" }, { uid: "found0002", title: "Other" }],
    trail: () => [{ uid: "t0000001", title: "A", kind: "page" }, { uid: "t0000002", title: "B", kind: "page" }],
    commands: () => [{ id: "fit", title: "Fit to screen" }, { id: "outline", title: "Toggle outline" }],
    run: async () => true,
    ontology: () => ({ roles: { parent: ["Parent"], child: ["Child"] }, pairs: [] }),
    ...compassApi,
  };
  const env = {
    doc: { defaultView: { RoamCompass } },
    settings: () => settings,
    need: () => (noEditor ? (toasts.push("Open a drawing full-screen first"), null) : { app, drawingUid: "drawing01" }),
    editor: () => (noEditor ? null : { app, drawingUid: "drawing01" }),
    selected: () => selection,
    live: () => live,
    all: () => live,
    toast: (m, o) => toasts.push(o ? [m, o] : m),
    apply: (editor, label, next, opts) => { writes.push({ label, out: next(live), opts }); return true; },
    insert: (editor, label, els) => { inserts.push({ label, els }); return true; },
    pick: async ({ title, items }) => {
      picked.push({ title, items });
      const want = pickQueue.shift();
      return items.find((i) => i.id === want) ?? null;
    },
    form: async () => (formValues === null ? null : formValues),
    measure: (t, s) => t.length * s * 0.5,
    newId: (() => { let n = 0; return () => `nid${n++}`; })(),
    center: () => ({ x: 100, y: 100 }),
    plexus: () => ({ dropSubgraph: async (payload) => { if (dropThrows) throw new Error(dropThrows); drops.push(payload); return 3; } }),
    host: {
      pageUidByTitle: (t) => ({ Alpha: "alpha0001", Beta: "beta00001" })[t] ?? null,
      blockInfo: () => ({ pageUid: "pageuid01" }),
      pullBlock: () => ({ string: "src", children: [] }),
      graphName: () => "g",
      createBlock: async (o) => { created.push(o); return `new${created.length}0000`.slice(0, 9); },
      deleteBlock: async (u) => { deleted.push(u); },
      ...host,
    },
  };
  const rows = Object.fromEntries(compass.commands(env).map((r) => [r.id, r]));
  return { env, rows, toasts, writes, inserts, drops, opens, picked, created, deleted };
}

test("pack identity and labels", () => {
  assert.equal(compass.id, "compass");
  assert.equal(compass.group, "Compass");
  const { rows } = setup();
  assert.deepEqual(Object.values(rows).map((r) => r.label), [
    "Add Compass neighbours", "Add Compass neighbours…", "Find page with Compass…", "Compass trail to canvas",
    "Show selection in Compass", "Compass commands…", "Typed relation…",
  ]);
  for (const r of Object.values(rows)) assert.ok(r.label.length <= 30);
});

test("every command stops with a toast when Compass is missing or off", async () => {
  for (const opts of [{ settings: { compass: false } }, { compassApi: { isAvailable: () => false } }]) {
    const s = setup(opts);
    for (const row of Object.values(s.rows)) await row.run({});
    assert.equal(s.toasts.length, 7);
    assert.ok(s.toasts.every((t) => t === "Roam Compass is not available"));
    assert.equal(s.drops.length + s.inserts.length + s.writes.length + s.opens.length, 0);
  }
  const s = setup();
  s.env.doc.defaultView.RoamCompass = undefined;
  await s.rows.neighbours.run({});
  assert.deepEqual(s.toasts, ["Roam Compass is not available"]);
});

test("Add Compass neighbours drops the neighbourhood of the selected card", async () => {
  const s = setup({ selection: [anchor("a", 0, "[[Alpha]]")] });
  await s.rows.neighbours.run({});
  assert.equal(s.drops.length, 1);
  assert.equal(s.drops[0].mode, "plain");
  assert.equal(s.drops[0].nodes.length, 3);
  assert.deepEqual(s.toasts, ["Added 2 neighbours"]);
  assert.equal(s.writes.length + s.inserts.length, 0);
});

test("with nothing selected the neighbourhood is read for the drawing", async () => {
  let asked = null;
  const s = setup({ compassApi: { neighborhood: (uid) => { asked = uid; return hood; } } });
  await s.rows.neighbours.run({});
  assert.equal(asked, "drawing01");
  assert.equal(s.drops.length, 1);
});

test("neighbours: unknown page, empty hood, drawing not open, no editor", async () => {
  let s = setup({ selection: [anchor("a", 0, "[[Nobody]]")] });
  await s.rows.neighbours.run({});
  assert.deepEqual(s.toasts, ["Could not find that page"]);
  s = setup({ compassApi: { neighborhood: () => ({ ...hood, missing: true }) } });
  await s.rows.neighbours.run({});
  assert.deepEqual(s.toasts, ["Compass has nothing for that page"]);
  s = setup({ compassApi: { neighborhood: () => ({ ...hood, nodes: [] }) } });
  await s.rows.neighbours.run({});
  assert.deepEqual(s.toasts, ["No neighbours to add"]);
  s = setup({ dropThrows: "Drawing is not open" });
  await s.rows.neighbours.run({});
  assert.equal(s.toasts[0][0], "Open a drawing first");
  s = setup({ noEditor: true });
  await s.rows.neighbours.run({});
  assert.deepEqual(s.toasts, ["Open a drawing full-screen first"]);
  assert.equal(s.drops.length, 0);
});

test("neighbours are capped at 24 and the toast says how many were left out", async () => {
  const many = { ...hood, nodes: Array.from({ length: 30 }, (_, i) => ({ uid: `n${String(i).padStart(8, "0")}`, title: `N${i}`, role: "friend", zone: "west" })) };
  const s = setup({ compassApi: { neighborhood: () => many } });
  await s.rows.neighbours.run({});
  assert.equal(s.drops[0].nodes.length, 25);
  assert.deepEqual(s.toasts, ["Added 24 neighbours, left out 6"]);
});

test("the filtered command asks first and cancelling writes nothing", async () => {
  let s = setup({ picks: ["parent"] });
  await s.rows.neighboursFiltered.run({});
  assert.deepEqual(s.picked[0].items.map((i) => i.label), ["All", "Parents", "Children", "Friends", "Challengers", "Linked"]);
  assert.equal(s.drops.length, 1);
  assert.deepEqual(s.drops[0].nodes.map((n) => n.title), ["Centre", "Mum"]);
  s = setup({ picks: [] });
  await s.rows.neighboursFiltered.run({});
  assert.equal(s.drops.length, 0);
  assert.deepEqual(s.toasts, []);
});

test("Find page with Compass searches, asks and drops one node", async () => {
  let s = setup({ formValues: { text: " fou " }, picks: ["found0002"] });
  await s.rows.findPage.run({});
  assert.deepEqual(s.picked[0].items.map((i) => i.label), ["Found page", "Other"]);
  assert.deepEqual(s.drops[0], { nodes: [{ uid: "found0002", title: "Other", zone: "center" }], edges: [], mode: "plain" });
  s = setup({ formValues: null });
  await s.rows.findPage.run({});
  assert.equal(s.drops.length, 0);
  s = setup({ formValues: { text: "  " } });
  await s.rows.findPage.run({});
  assert.equal(s.drops.length, 0);
  s = setup({ formValues: { text: "x" }, compassApi: { search: () => [] } });
  await s.rows.findPage.run({});
  assert.deepEqual(s.toasts, ["No pages found"]);
  s = setup({ formValues: { text: "x" }, picks: [] });
  await s.rows.findPage.run({});
  assert.equal(s.drops.length, 0);
  s = setup({ noEditor: true });
  await s.rows.findPage.run({});
  assert.equal(s.drops.length, 0);
});

test("Compass trail to canvas inserts one chain in one undo step", async () => {
  const s = setup();
  await s.rows.trail.run({});
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Compass trail");
  assert.equal(s.inserts[0].els.filter((e) => e.type === "arrow").length, 1);
  assert.equal(s.inserts[0].els.filter((e) => e.type === "rectangle").length, 2);
  const empty = setup({ compassApi: { trail: () => [] } });
  await empty.rows.trail.run({});
  assert.deepEqual(empty.toasts, ["The Compass trail is empty"]);
  assert.equal(empty.inserts.length, 0);
  const none = setup({ noEditor: true });
  await none.rows.trail.run({});
  assert.equal(none.inserts.length, 0);
});

test("Show selection in Compass opens beside the drawing", async () => {
  const s = setup({ selection: [anchor("a", 0, "((abcdefghi))")] });
  await s.rows.showSelection.run({});
  assert.deepEqual(s.opens, [["abcdefghi", { sidecar: true }]]);
  const d = setup();
  await d.rows.showSelection.run({});
  assert.deepEqual(d.opens, [["drawing01", { sidecar: true }]]);
  const none = setup({ noEditor: true });
  await none.rows.showSelection.run({});
  assert.equal(none.opens.length, 0);
});

test("Compass commands picks one by title and runs it", async () => {
  const ran = [];
  let s = setup({ picks: ["outline"], compassApi: { run: async (id) => { ran.push(id); return true; } } });
  await s.rows.commands.run({});
  assert.deepEqual(s.picked[0].items.map((i) => i.label), ["Fit to screen", "Toggle outline"]);
  assert.deepEqual(ran, ["outline"]);
  assert.deepEqual(s.toasts, []);
  s = setup({ picks: [], compassApi: { run: async (id) => { ran.push(id); return true; } } });
  await s.rows.commands.run({});
  assert.deepEqual(ran, ["outline"]);
  s = setup({ picks: ["fit"], compassApi: { run: async () => false } });
  await s.rows.commands.run({});
  assert.deepEqual(s.toasts, ["Compass could not run that"]);
  s = setup({ compassApi: { commands: () => [] } });
  await s.rows.commands.run({});
  assert.deepEqual(s.toasts, ["Compass has no commands"]);
});

test("Typed relation writes the picked attribute and labels the arrow", async () => {
  const a = anchor("a", 0, "[[Alpha]]");
  const b = anchor("b", 300, "[[Beta]]");
  const ar = arrowEl("ar", "a", "b");
  const s = setup({ selection: [ar], elements: [a, b, ar], picks: ["Child"] });
  await s.rows.typedRelation.run({});
  assert.deepEqual(s.picked[0].items.map((i) => i.id), ["Parent", "Child"]);
  assert.equal(s.created[0].string, "Child::");
  assert.equal(s.created[0].parentUid, "alpha0001");
  assert.equal(s.created[1].string, "((beta00001))");
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].label, "Label arrow");
  assert.deepEqual(s.writes[0].opts, { select: ["ar"] });
  assert.ok(s.writes[0].out.some((e) => e.type === "text" && e.text === "Child" && e.containerId === "ar"));
  assert.ok(s.toasts[0][0].startsWith("Linked: Child"));
});

test("Typed relation with two cards writes the graph and no scene change", async () => {
  const a = anchor("a", 400, "[[Alpha]]");
  const b = anchor("b", 0, "[[Beta]]");
  const s = setup({ selection: [a, b], picks: ["Parent"] });
  await s.rows.typedRelation.run({});
  assert.equal(s.created[0].parentUid, "beta00001");
  assert.equal(s.created[1].string, "((alpha0001))");
  assert.equal(s.writes.length, 0);
});

test("Typed relation reuses an existing attribute block and skips what is already linked", async () => {
  const a = anchor("a", 0, "[[Alpha]]");
  const b = anchor("b", 300, "[[Beta]]");
  let s = setup({
    selection: [a, b], picks: ["Child"],
    host: { pullBlock: () => ({ string: "src", children: [{ uid: "attrblk01", string: "Child::", children: [] }] }) },
  });
  await s.rows.typedRelation.run({});
  assert.equal(s.created.length, 1);
  assert.equal(s.created[0].parentUid, "attrblk01");
  s = setup({
    selection: [a, b], picks: ["Child"],
    host: { pullBlock: () => ({ string: "src", children: [{ uid: "attrblk01", string: "Child::", children: [{ string: "((beta00001))" }] }] }) },
  });
  await s.rows.typedRelation.run({});
  assert.equal(s.created.length, 0);
  assert.deepEqual(s.toasts, ["Already linked"]);
});

test("Typed relation: bad selection, cancelled pick, no names, failed write", async () => {
  let s = setup({ selection: [anchor("a", 0, "[[Alpha]]")] });
  await s.rows.typedRelation.run({});
  assert.deepEqual(s.toasts, ["Select two cards, or an arrow between them"]);
  const a = anchor("a", 0, "[[Alpha]]");
  const b = anchor("b", 300, "[[Beta]]");
  s = setup({ selection: [a, b], picks: [] });
  await s.rows.typedRelation.run({});
  assert.equal(s.created.length, 0);
  assert.deepEqual(s.toasts, []);
  s = setup({ selection: [a, b], compassApi: { ontology: () => ({ roles: { parent: ["BT_attrDue"] }, pairs: [] }) } });
  await s.rows.typedRelation.run({});
  assert.deepEqual(s.toasts, ["Compass has no relation names"]);
  s = setup({ selection: [a, b], picks: ["Child"], host: { createBlock: async () => { throw new Error("no"); } } });
  await s.rows.typedRelation.run({});
  assert.equal(s.toasts[0][0], "Could not write the relation");
  assert.equal(s.writes.length, 0);
  s = setup({ selection: [anchor("a", 0, "[[Alpha]]"), anchor("b", 300, "[[Missing]]")], picks: ["Child"] });
  await s.rows.typedRelation.run({});
  assert.deepEqual(s.toasts, ["Could not find both pages"]);
  s = setup({ selection: [a, b], picks: ["Child"], host: { createBlock: undefined } });
  await s.rows.typedRelation.run({});
  assert.deepEqual(s.toasts, ["Typed relation is unavailable"]);
});
