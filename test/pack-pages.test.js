import assert from "node:assert/strict";
import test from "node:test";

import { makeEmbedAnchor } from "../src/model/embeds.js";
import { BLOCK_DETAILS_QUERY, LINKS_IN, LINKS_OUT_BLOCK, LINKS_OUT_CHILDREN, LINKS_OUT_PAGE, RECENT_QUERY, dailyUid } from "../src/model/page-search.js";
import { commonBounds } from "../src/model/scene.js";
import * as browser from "../src/packs/browser.js";
import * as pages from "../src/packs/pages.js";
import { closeSidePanel, sidePanelHandle } from "../src/view/side-panel.js";
import { budget } from "./helpers-bench.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const afterSearch = async () => { await new Promise((r) => setTimeout(r, 160)); await settle(); };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const titleOf = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;

const PAGES = [{ ":block/uid": "pgarden01", ":node/title": "Garden" }, { ":block/uid": "pgarden02", ":node/title": "Garden plan" }];
const BLOCKS = [{ ":block/uid": "blockuid1", ":block/string": "Water the ((refuid001))" }];
const PULLED = { ":block/uid": "blockuid1", ":block/string": "Water the ((refuid001))", ":block/page": { ":node/title": "Chores" }, ":block/refs": [{ ":block/uid": "refuid001", ":block/string": "seed trays" }], ":block/parents": [{ ":block/string": "Morning", ":block/parents": [{}] }, { ":node/title": "Chores" }] };

function fakeEnv({ elements = [], selected = [], recent = [], strata = null, links = {}, known = { Garden: "pgarden01", "Garden plan": "pgarden02", Chores: "pchores01" }, scripted = false } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);
  const toasts = [];
  const inserts = [];
  const applies = [];
  const selects = [];
  const states = [];
  const queries = [];
  const searches = [];
  const opened = [];
  const ensured = [];
  const picks = [];
  const handlers = { open: new Set(), close: new Set() };
  const app = { state: { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 }, getSceneElementsIncludingDeleted: () => elements };
  const ed = { app, el: canvasEl, outer, drawingUid: "uid000001" };
  let k = 0;
  const win = { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } };
  if (strata) win.RoamExtensionTools = { "roam-strata": { tools: [{ name: "strata_search", execute: strata }] } };
  const env = {
    doc, win,
    editor: () => ed,
    need: () => ed,
    all: (a) => a.getSceneElementsIncludingDeleted(),
    live: (a) => a.getSceneElementsIncludingDeleted().filter((e) => !e.isDeleted),
    selected: () => selected,
    select: (e, ids) => { selects.push(ids); return true; },
    setAppState: (e, patch) => { states.push(patch); return true; },
    insert: (e, label, els) => { inserts.push({ label, els }); return true; },
    apply: (e, label, next, opts) => { applies.push({ label, next: next(elements), opts }); return true; },
    toast: (m) => toasts.push(m),
    scripted: () => scripted,
    form: async () => null,
    pick: async (spec) => { env.lastPick = spec; const p = picks.shift(); return spec.items.find((i) => i.id === p) ?? null; },
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    settings: () => ({}),
    plexus: () => ({}),
    host: {
      blockInfo: () => null,
      pageUidByTitle: (t) => known[t] ?? null,
      ensurePage: async (t) => { ensured.push(t); known[t] = `made${ensured.length}`; return known[t]; },
    },
    api: {
      data: {
        q: (query, ...args) => {
          queries.push({ query, args });
          if (query === RECENT_QUERY) return recent;
          if (query === BLOCK_DETAILS_QUERY) return args[0].includes("blockuid1") ? [[PULLED]] : [];
          if (links[query]) return links[query];
          return [];
        },
        pull: () => null,
        async: {
          search: async (opts) => {
            searches.push(opts);
            const q = opts["search-str"].toLowerCase();
            if (opts["search-pages"]) return PAGES.filter((p) => p[":node/title"].toLowerCase().includes(q));
            return BLOCKS.filter((b) => b[":block/string"].toLowerCase().includes(q.split(" ")[0]));
          },
        },
      },
      util: { dateToPageTitle: titleOf },
      ui: {
        mainWindow: { openPage: (a) => opened.push(["page", a]), openBlock: (a) => opened.push(["block", a]) },
        rightSidebar: { addWindow: (a) => opened.push(["sidebar", a]) },
      },
    },
    onEditorOpen: (fn) => { handlers.open.add(fn); return () => handlers.open.delete(fn); },
    onEditorClose: (fn) => { handlers.close.add(fn); return () => handlers.close.delete(fn); },
  };
  env.commands = () => [...browser.commands(env).map((r) => ({ ...r, id: `pack.browser.${r.id}` })), ...pages.commands(env).map((r) => ({ ...r, id: `pack.pages.${r.id}` }))];
  return { env, doc, canvasEl, toasts, inserts, applies, selects, states, queries, searches, opened, ensured, picks, app, ed, elements };
}

const panelOf = (doc) => doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
const activePane = (doc) => panelOf(doc).findAll("plexus-sp-pane").find((p) => !p.hidden);
const tiles = (doc) => activePane(doc).findAll("plexus-rb-tile");
const names = (doc) => tiles(doc).map((t) => t.findAll("plexus-rb-name")[0].textContent);
const metas = (doc) => tiles(doc).map((t) => t.findAll("plexus-rb-meta")[0]?.textContent ?? "");
const emptyText = (doc) => activePane(doc).findAll("plexus-rb-empty")[0];
const chipOf = (doc, text) => activePane(doc).findAll("plexus-rb-chip").find((c) => c.textContent === text);
const tileOf = (doc, name) => tiles(doc).find((t) => t.findAll("plexus-rb-name")[0].textContent === name);
const mainOf = (doc, name) => tileOf(doc, name).findAll("plexus-rb-main")[0];
const typeInto = (doc, text) => {
  const search = activePane(doc).findAll("plexus-rb-search")[0];
  search.value = text;
  fire(search, "input", {});
};
const row = (env, id) => pages.commands(env).find((r) => r.id === id);

function start(opts) {
  const s = fakeEnv(opts);
  const offBrowser = browser.setup(s.env);
  const offPages = pages.setup(s.env);
  s.cleanup = () => { offPages(); offBrowser(); closeSidePanel(); };
  return s;
}
async function openPages(s) {
  await row(s.env, "bring-in").run({});
  await settle();
}

test("rows: group Embeds, short labels, when and a hint of at most 60 characters; only Bring in opens UI", () => {
  const s = fakeEnv();
  const rows = pages.commands(s.env);
  assert.equal(pages.group, "Embeds");
  assert.deepEqual(rows.map((r) => r.label), ["Bring in pages and blocks…", "Add pages it links to", "Add pages that link here"]);
  for (const r of rows) {
    assert.ok(r.hint && r.hint.length <= 60, r.id);
    assert.ok(r.when, r.id);
    assert.ok(r.label.length <= 30, r.label);
  }
  assert.equal(rows[0].when, "any");
  assert.equal(rows[0].interactive, true);
  assert.deepEqual([rows[1].when.min, rows[1].when.max, rows[1].when.types], [1, undefined, ["rectangle"]]);
  const [card] = makeEmbedAnchor({ ref: "[[Garden]]" });
  assert.equal(rows[1].when.match(card), true);
  assert.equal(rows[1].when.match({ type: "rectangle" }), false);
});

test("Bring in pages and blocks… opens Browse on Pages with the search box focused; a scripted run opens nothing", async () => {
  const s = start({ recent: [["Garden", "pgarden01", 5]] });
  await openPages(s);
  assert.equal(sidePanelHandle().activeTab(), "pages");
  const search = activePane(s.doc).findAll("plexus-rb-search")[0];
  assert.equal(search.placeholder, "Search pages, blocks and days");
  assert.equal(search.focused, true);
  assert.deepEqual(panelOf(s.doc).findAll("plexus-sp-tab").map((b) => b.textContent).slice(0, 3), ["All", "Pages", "Drawings"]);
  sidePanelHandle().show("icons");
  await row(s.env, "bring-in").run({});
  assert.equal(sidePanelHandle().activeTab(), "pages");
  s.cleanup();
  const q = start({ scripted: true });
  const out = await row(q.env, "bring-in").run({});
  assert.equal(out.ok, false);
  assert.equal(panelOf(q.doc), undefined);
  q.cleanup();
});

test("empty box: today's page first, then pages by latest edit; chips Pages, Blocks, Days filter", async () => {
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  const s = start({ recent: [["Garden", "pgarden01", 5], ["Seeds", "pseeds001", 9], [titleOf(yest), dailyUid(yest), 7], ["roam/css", "pcss00001", 99]] });
  await openPages(s);
  const today = titleOf(new Date());
  assert.deepEqual(names(s.doc), [today, "Seeds", titleOf(yest), "Garden"]);
  assert.equal(s.queries.filter((q) => q.query === RECENT_QUERY).length, 1);
  assert.deepEqual(["Pages", "Blocks", "Days"].map((t) => chipOf(s.doc, t).attrs["aria-pressed"]), ["true", "true", "true"]);
  fire(chipOf(s.doc, "Days"), "click", {});
  assert.deepEqual(names(s.doc), ["Seeds", "Garden"]);
  fire(chipOf(s.doc, "Pages"), "click", {});
  assert.deepEqual(names(s.doc), []);
  fire(chipOf(s.doc, "Blocks"), "click", {});
  assert.equal(chipOf(s.doc, "Blocks").attrs["aria-pressed"], "true");
  fire(chipOf(s.doc, "Days"), "click", {});
  assert.deepEqual(names(s.doc), [today, titleOf(yest)]);
  assert.equal(chipOf(s.doc, "Strata"), undefined);
  s.cleanup();
});

test("search: Searching… first, then page rows ranked like Embed, then blocks with refs resolved and the page path", async () => {
  const s = start();
  await openPages(s);
  typeInto(s.doc, "garden");
  assert.equal(emptyText(s.doc).textContent, "Searching…");
  assert.equal(s.searches.length, 0);
  await afterSearch();
  assert.deepEqual(names(s.doc), ["Garden", "Garden plan"]);
  assert.equal(s.searches.length, 2);
  assert.ok(s.searches.every((o) => o.limit === 30));
  typeInto(s.doc, "water");
  await afterSearch();
  assert.deepEqual(names(s.doc), ["Water the seed trays"]);
  assert.deepEqual(metas(s.doc), ["Chores › Morning"]);
  s.cleanup();
});

test("search: a fast second query drops the first; one query per kind", async () => {
  const s = start();
  await openPages(s);
  typeInto(s.doc, "gar");
  await new Promise((r) => setTimeout(r, 40));
  typeInto(s.doc, "garden");
  await afterSearch();
  assert.deepEqual(s.searches.map((o) => o["search-str"]), ["garden", "garden"]);
  assert.deepEqual(names(s.doc), ["Garden", "Garden plan"]);
  s.cleanup();
});

test("Days: a natural date lists that daily page", async () => {
  const s = start();
  await openPages(s);
  typeInto(s.doc, "yesterday");
  await afterSearch();
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  assert.deepEqual(names(s.doc), [titleOf(yest)]);
  assert.deepEqual(metas(s.doc), ["Daily page"]);
  assert.equal(tiles(s.doc)[0].attrs["data-key"], `page:${dailyUid(yest)}`);
  s.cleanup();
});

test("Enter inserts the Embed card at the view centre; a missing daily page is created first, as Embed does", async () => {
  const s = start({ recent: [["Garden", "pgarden01", 5]] });
  await openPages(s);
  const e = fire(mainOf(s.doc, "Garden"), "keydown", { key: "Enter" });
  assert.equal(e.defaultPrevented, true);
  await settle();
  assert.equal(s.inserts.length, 1);
  const [rect, text] = s.inserts[0].els;
  assert.deepEqual([rect.width, rect.height, rect.customData.plexus.embed, text.containerId], [360, 200, "[[Garden]]", rect.id]);
  const b = commonBounds(s.inserts[0].els);
  assert.ok(Math.abs((b[0] + b[2]) / 2 - 500) < 1 && Math.abs((b[1] + b[3]) / 2 - 300) < 1);
  assert.equal(s.ensured.length, 0);
  fire(mainOf(s.doc, titleOf(new Date())), "keydown", { key: "Enter" });
  await settle();
  assert.deepEqual(s.ensured, [titleOf(new Date())]);
  assert.equal(s.inserts.length, 2);
  s.cleanup();
});

test("several selected rows insert in a row with one write; a block row makes a block embed", async () => {
  const s = start();
  await openPages(s);
  typeInto(s.doc, "garden");
  await afterSearch();
  fire(mainOf(s.doc, "Garden"), "click", {});
  fire(mainOf(s.doc, "Garden plan"), "click", { shiftKey: true });
  const bar = activePane(s.doc).findAll("plexus-rb-chip").find((c) => c.textContent === "Insert in a row");
  fire(bar, "click", {});
  await settle();
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Embed pages and blocks");
  assert.deepEqual(s.inserts[0].els.filter((el) => el.type === "rectangle").map((el) => el.customData.plexus.embed), ["[[Garden]]", "[[Garden plan]]"]);
  typeInto(s.doc, "water");
  await afterSearch();
  fire(mainOf(s.doc, "Water the seed trays"), "dblclick", {});
  await settle();
  assert.equal(s.inserts.length, 2);
  assert.equal(s.inserts[1].els[0].customData.plexus.embed, "((blockuid1))");
  s.cleanup();
});

test("drag: rows dropped on the canvas insert at the drop point", async () => {
  const s = start({ recent: [["Garden", "pgarden01", 5]] });
  await openPages(s);
  const main = mainOf(s.doc, "Garden");
  assert.equal(main.attrs.draggable, "true");
  fire(main, "dragstart", { dataTransfer: { setData() {} } });
  fire(s.canvasEl, "drop", { clientX: 120, clientY: 80 });
  await settle();
  assert.equal(s.inserts.length, 1);
  const b = commonBounds(s.inserts[0].els);
  assert.ok(Math.abs((b[0] + b[2]) / 2 - 120) < 1 && Math.abs((b[1] + b[3]) / 2 - 80) < 1, `${b}`);
  s.cleanup();
});

test("a page already embedded is selected and pointed at instead of added twice", async () => {
  const [card, label] = makeEmbedAnchor({ ref: "[[garden]]", x: 2000, y: 2000, width: 360, height: 200 });
  const s = start({ recent: [["Garden", "pgarden01", 5], ["Seeds", "pseeds001", 4]], elements: [card, label] });
  await openPages(s);
  fire(mainOf(s.doc, "Garden"), "keydown", { key: "Enter" });
  await settle();
  assert.equal(s.inserts.length, 0);
  assert.deepEqual(s.selects, [[card.id]]);
  assert.deepEqual(s.toasts, ["Already on the canvas"]);
  assert.equal(s.states.length, 1);
  assert.ok(s.doc.body.findAll("plexus-pg-pulse").length === 1);
  fire(mainOf(s.doc, "Garden"), "click", {});
  fire(mainOf(s.doc, "Seeds"), "click", { shiftKey: true });
  fire(activePane(s.doc).findAll("plexus-rb-chip").find((c) => c.textContent === "Insert in a row"), "click", {});
  await settle();
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].els[0].customData.plexus.embed, "[[Seeds]]");
  assert.equal(s.toasts.at(-1), "Skipped 1 row already on the canvas");
  s.cleanup();
  assert.equal(s.doc.body.findAll("plexus-pg-pulse").length, 0);
});

test("Alt+Enter and the row menu insert link text; Open and Open in sidebar navigate", async () => {
  const s = start();
  await openPages(s);
  typeInto(s.doc, "garden");
  await afterSearch();
  const e = fire(mainOf(s.doc, "Garden"), "keydown", { key: "Enter", altKey: true });
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert link text");
  assert.equal(s.inserts[0].els[0].text, "[[Garden]]");
  const more = tileOf(s.doc, "Garden plan").findAll("plexus-rb-coll")[0];
  s.picks.push("pages-link");
  fire(more, "click", {});
  await settle();
  assert.deepEqual(s.env.lastPick.items.map((i) => i.label), ["Add to collection…", "Insert as link", "Open", "Open in sidebar", "Resource information"]);
  assert.equal(s.inserts[1].els[0].text, "[[Garden plan]]");
  s.picks.push("pages-open");
  fire(more, "click", {});
  await settle();
  s.picks.push("pages-sidebar");
  fire(more, "click", {});
  await settle();
  assert.deepEqual(s.opened, [["page", { page: { title: "Garden plan" } }], ["sidebar", { window: { type: "outline", "block-uid": "pgarden02" } }]]);
  typeInto(s.doc, "water");
  await afterSearch();
  fire(mainOf(s.doc, "Water the seed trays"), "keydown", { key: "Enter", altKey: true });
  assert.equal(s.inserts.at(-1).els[0].text, "((blockuid1))");
  s.cleanup();
});

test("Strata: the toggle shows only when Strata is installed, is off by default, and sends the query to strata_search", async () => {
  const calls = [];
  const strata = async (args) => {
    calls.push(args);
    if (args.query === "broken words") return { ok: false, error: "Strata is still indexing" };
    return { ok: true, results: [{ uid: "blockuid9", type: "block", page: "Notes", path: ["Plan"], text: "seed trays in spring", points: 12 }, { uid: "pseeds001", type: "page", page: "Seeds", path: [], text: "Seeds", points: 8 }] };
  };
  const s = start({ strata });
  await openPages(s);
  const toggle = chipOf(s.doc, "Strata");
  assert.equal(toggle.attrs["aria-pressed"], "false");
  typeInto(s.doc, "seed trays");
  await afterSearch();
  assert.equal(calls.length, 0);
  fire(toggle, "click", {});
  assert.equal(toggle.attrs["aria-pressed"], "true");
  await afterSearch();
  assert.deepEqual(calls, [{ query: "seed trays", limit: 25 }]);
  assert.deepEqual(names(s.doc), ["seed trays in spring", "Seeds"]);
  assert.deepEqual(metas(s.doc), ["Notes › Plan", "Page"]);
  assert.deepEqual(tiles(s.doc).map((t) => t.findAll("plexus-rb-points")[0]?.textContent), ["12", "8"]);
  typeInto(s.doc, "broken words");
  await afterSearch();
  assert.deepEqual(names(s.doc), []);
  assert.equal(emptyText(s.doc).textContent, "Strata is still indexing");
  fire(toggle, "click", {});
  s.cleanup();
});

test("All tab: page and block rows join only when the box has text, with a type badge; Enter embeds them", async () => {
  const s = start({ recent: [["Garden", "pgarden01", 5]] });
  await openPages(s);
  sidePanelHandle().show("all");
  await settle();
  assert.ok(!tiles(s.doc).some((t) => t.attrs["data-key"].startsWith("page:")));
  typeInto(s.doc, "garden");
  await afterSearch();
  const pageTiles = tiles(s.doc).filter((t) => t.attrs["data-key"].startsWith("page:"));
  assert.deepEqual(pageTiles.map((t) => t.findAll("plexus-rb-name")[0].textContent), ["Garden", "Garden plan"]);
  assert.equal(pageTiles[0].findAll("plexus-rb-badge")[0].title, "Pages");
  fire(pageTiles[0].findAll("plexus-rb-main")[0], "keydown", { key: "Enter" });
  await settle();
  assert.equal(s.inserts.at(-1).els[0].customData.plexus.embed, "[[Garden]]");
  fire(pageTiles[1].findAll("plexus-rb-main")[0], "keydown", { key: "Enter", altKey: true });
  assert.equal(s.inserts.at(-1).els[0].text, "[[Garden plan]]");
  fire(chipOf(s.doc, "Icons"), "click", {});
  assert.ok(!tiles(s.doc).some((t) => t.attrs["data-key"].startsWith("page:")));
  s.cleanup();
});

test("Add pages it links to: cards in a column to the right, arrows from the source, one write, new cards selected", async () => {
  const [card, label] = makeEmbedAnchor({ ref: "[[Garden]]", x: 0, y: 0, width: 360, height: 200 });
  const [have] = makeEmbedAnchor({ ref: "[[Compost]]", x: 0, y: 900 });
  const links = { [LINKS_OUT_PAGE]: [["Seeds", "pseeds001", 1], ["Seeds", "pseeds001", 2], ["Beds", "pbeds0001", 3], ["Compost", "pcompost1", 4], ["Garden", "pgarden01", 5]] };
  const s = start({ elements: [card, label, have], selected: [card], links, known: { Garden: "pgarden01", Compost: "pcompost1" } });
  row(s.env, "links-out").run({});
  assert.equal(s.applies.length, 1);
  const { label: undoLabel, next, opts } = s.applies[0];
  assert.equal(undoLabel, "Add pages it links to");
  const added = next.slice(3);
  const cards = added.filter((el) => el.type === "rectangle");
  assert.deepEqual(cards.map((el) => el.customData.plexus.embed), ["[[Seeds]]", "[[Beds]]"]);
  assert.ok(cards.every((el) => el.x > 360));
  const arrows = added.filter((el) => el.type === "arrow");
  assert.ok(arrows.every((a) => a.startBinding.elementId === card.id));
  assert.deepEqual(opts.select, cards.map((el) => el.id));
  assert.equal(next[0].version, card.version + 1);
  assert.equal(next[0].boundElements.filter((b) => b.type === "arrow").length, 2);
  assert.deepEqual(s.queries.map((q) => [q.query, q.args]), [[LINKS_OUT_PAGE, ["pgarden01"]]]);
  assert.deepEqual(s.toasts, []);
  s.cleanup();
});

test("Add pages that link here: arrows point at the source; more than 12 says how many were left out", async () => {
  const [card, label] = makeEmbedAnchor({ ref: "((blockuid1))", x: 0, y: 0, width: 360, height: 200 });
  const many = Array.from({ length: 15 }, (_, i) => [`P${String(i).padStart(2, "0")}`, `pp${String(i).padStart(7, "0")}`, i]);
  const s = start({ elements: [card, label], selected: [card], links: { [LINKS_IN]: many } });
  row(s.env, "links-in").run({});
  const added = s.applies[0].next.slice(2);
  const cards = added.filter((el) => el.type === "rectangle");
  assert.equal(cards.length, 12);
  assert.ok(cards.every((el) => el.x + el.width < 0));
  assert.ok(added.filter((el) => el.type === "arrow").every((a) => a.endBinding.elementId === card.id));
  assert.deepEqual(s.toasts, ["Added 12 pages, 3 more left out"]);
  assert.deepEqual(s.queries.map((q) => q.args), [["blockuid1"]]);
  s.cleanup();
});

test("Add pages it links to on a block reads the block and its children; nothing to add says so", () => {
  const [card, label] = makeEmbedAnchor({ ref: "((blockuid1))" });
  const s = start({ elements: [card, label], selected: [card], links: { [LINKS_OUT_BLOCK]: [["Seeds", "pseeds001", 1]], [LINKS_OUT_CHILDREN]: [["Beds", "pbeds0001", 2]] } });
  row(s.env, "links-out").run({});
  assert.deepEqual(s.applies[0].next.filter((el) => el.type === "rectangle").slice(1).map((el) => el.customData.plexus.embed), ["[[Beds]]", "[[Seeds]]"]);
  s.cleanup();
  const e = start({ elements: [card, label], selected: [card] });
  row(e.env, "links-out").run({});
  row(e.env, "links-in").run({});
  assert.deepEqual(e.toasts, ["It links to no pages", "No pages link here"]);
  assert.equal(e.applies.length, 0);
  e.cleanup();
});

test("linked pages: no embed selected, a locked one, or a page not in the graph writes nothing", () => {
  const [card, label] = makeEmbedAnchor({ ref: "[[Nowhere]]" });
  const none = start({ selected: [] });
  row(none.env, "links-out").run({});
  assert.deepEqual(none.toasts, ["Select one page or block embed"]);
  none.cleanup();
  const missing = start({ elements: [card, label], selected: [card] });
  row(missing.env, "links-in").run({});
  assert.deepEqual(missing.toasts, ["That page is not in the graph yet"]);
  missing.cleanup();
  const locked = start({ elements: [card, label], selected: [{ ...card, locked: true }] });
  row(locked.env, "links-in").run({});
  assert.deepEqual(locked.toasts, ["That embed is locked"]);
  assert.equal(locked.applies.length + missing.applies.length + none.applies.length, 0);
  locked.cleanup();
});

test("linked pages over a 5,000 element scene finish in well under 50 ms", () => {
  const [card, label] = makeEmbedAnchor({ ref: "[[Garden]]" });
  const filler = Array.from({ length: 5000 }, (_, i) => makeEmbedAnchor({ ref: `[[Page ${i}]]`, x: i, y: 0 })[0]);
  const links = { [LINKS_OUT_PAGE]: Array.from({ length: 40 }, (_, i) => [`Other ${i}`, `po${String(i).padStart(7, "0")}`, i]) };
  const s = start({ elements: [card, label, ...filler], selected: [card], links, known: { Garden: "pgarden01" } });
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t = performance.now();
    row(s.env, "links-out").run({});
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `${best} ms`);
  s.cleanup();
});

test("the cleanup removes the panel, the ring and every listener", async () => {
  const s = fakeEnv({ recent: [["Garden", "pgarden01", 5]] });
  const before = countListeners(s.doc);
  const offBrowser = browser.setup(s.env);
  const offPages = pages.setup(s.env);
  await row(s.env, "bring-in").run({});
  await settle();
  typeInto(s.doc, "garden");
  offPages();
  offBrowser();
  assert.equal(panelOf(s.doc), undefined);
  assert.equal(countListeners(s.doc), before);
  await afterSearch();
  assert.equal(s.searches.length, 0);
});

test("with no drawing open, double-click and Alt+Enter on a row are left to the panel's own insert", async () => {
  const s = start({ recent: [["Garden", "pgarden01", 5]] });
  await openPages(s);
  s.env.editor = () => null;
  // Panel inserts on a docked panel reach the pages insert, which asks for the drawing (need) and finds it closed.
  let asked = 0;
  const need = s.env.need;
  s.env.need = () => { asked += 1; return need(); };
  const tile = tileOf(s.doc, "Garden");
  const plus = tile.findAll("plexus-rb-insert")[0];
  let clicked = 0;
  plus.click = () => { clicked += 1; fire(plus, "click", {}); };
  const e = fire(mainOf(s.doc, "Garden"), "keydown", { key: "Enter", altKey: true });
  await settle();
  assert.equal(s.inserts.some((i) => i.label === "Insert link text"), false, "no link text from the pages hook");
  assert.equal(asked, 1, "the panel's Enter insert ran instead");
  assert.equal(e.defaultPrevented, true);
  const d = fire(mainOf(s.doc, "Garden"), "dblclick", {});
  await settle();
  assert.equal(clicked, 1, "double-click presses the tile's insert button");
  assert.equal(d.defaultPrevented, true);
  assert.equal(asked, 2);
  assert.deepEqual(s.inserts, []);
  s.cleanup();
});

test("u056: a mixed drag in the All tab keeps a selected page as well as the icon and shape row", async () => {
  PAGES.push({ ":block/uid": "pstarnote", ":node/title": "Star notes" });
  const s = start({});
  try {
    browser.commands(s.env).find((r) => r.id === "browse").run({});
    await settle();
    fire(panelOf(s.doc).findAll("plexus-sp-tab").find((b) => b.textContent === "All"), "click", {});
    await settle();
    typeInto(s.doc, "star");
    await afterSearch();
    for (let i = 0; i < 40 && !(tileOf(s.doc, "Star notes") && tileOf(s.doc, "star") && tileOf(s.doc, "Start, stop, continue")); i++) await afterSearch();
    const page = tileOf(s.doc, "Star notes");
    const icon = tileOf(s.doc, "star");
    const shape = tileOf(s.doc, "Start, stop, continue");
    assert.ok(page && icon && shape, names(s.doc).join(","));
    for (const t of [page, icon, shape]) fire(t.findAll("plexus-rb-main")[0], "click", { ctrlKey: true, metaKey: true });
    fire(icon.findAll("plexus-rb-main")[0], "dragstart", { dataTransfer: {} });
    fire(s.canvasEl, "drop", { clientX: 400, clientY: 200 });
    await settle();
    const embeds = s.inserts.flatMap((x) => x.els).map((el) => el.customData?.plexus?.embed).filter(Boolean);
    assert.ok(embeds.includes("[[Star notes]]"), JSON.stringify(s.inserts.map((x) => x.label)));
    assert.ok(s.inserts.some((x) => x.label === "Insert 2 items"));
  } finally {
    PAGES.pop();
    s.cleanup();
  }
});
