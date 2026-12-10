import assert from "node:assert/strict";
import test from "node:test";

import { makeEmbedAnchor } from "../src/model/embeds.js";
import {
  BLOCK_DETAILS_QUERY, LINKED_H, LINKED_W, PAGE_CHIPS, RECENT_CAP, SEARCH_CAP, allChips, blockContext, blockItem, blockLinkText,
  componentOnly, createSearcher, dailyUid, embedCard, findEmbedded, isDailyUid, linkedElements, linkedPages, linkedSlots, pageItem, recentRows,
  resolveRefs, searchRows, strataRows, withLinked,
} from "../src/model/page-search.js";
import { budget } from "./helpers-bench.js";

const finiteEl = (el) => ["x", "y", "width", "height"].every((k) => Number.isFinite(el[k]));
let n = 0;
const newId = () => `id${++n}`;

test("dailyUid and isDailyUid: Roam's MM-DD-YYYY uid of a day", () => {
  assert.equal(dailyUid(new Date(2026, 11, 3)), "12-03-2026");
  assert.equal(dailyUid(new Date(2026, 0, 9)), "01-09-2026");
  assert.equal(dailyUid(new Date("nope")), "");
  assert.equal(dailyUid(null), "");
  assert.equal(isDailyUid("12-03-2026"), true);
  assert.equal(isDailyUid("abcdefghi"), false);
  assert.equal(isDailyUid(undefined), false);
});

test("resolveRefs: block refs become their text, page brackets go, unknown refs stay", () => {
  const lookup = (uid) => ({ aaaaaaaaa: "Seed tray", bbbbbbbbb: "nested ((ccccccccc))" })[uid] ?? null;
  assert.equal(resolveRefs("See ((aaaaaaaaa)) on [[Garden]]", lookup), "See Seed tray on Garden");
  assert.equal(resolveRefs("((bbbbbbbbb))", lookup), "nested …");
  assert.equal(resolveRefs("((zzzzzzzzz)) x", lookup), "((zzzzzzzzz)) x");
  assert.equal(resolveRefs("a\n  b", lookup), "a b");
  assert.equal(resolveRefs(null), "");
  assert.equal(resolveRefs("((aaaaaaaaa))", () => { throw new Error("x"); }), "((aaaaaaaaa))");
});

test("pageItem and blockItem: keys, names, subtitles and the row icon", () => {
  const p = pageItem({ uid: "pageuid01", title: " Garden " });
  assert.deepEqual([p.kind, p.key, p.name, p.meta, p.ref, p.daily, p.icon], ["page", "page:pageuid01", "Garden", "Page", "[[Garden]]", false, "file-text"]);
  const d = pageItem({ uid: "12-03-2026", title: "December 3rd, 2026" });
  assert.deepEqual([d.daily, d.meta, d.icon, d.kindInfo.label], [true, "Daily page", "calendar", "Days"]);
  assert.equal(pageItem({ uid: "x", title: "" }), null);
  const b = blockItem({ uid: "blockuid1", string: "Water the ((aaaaaaaaa))", pageTitle: "Garden", path: ["Tasks", "Morning"], lookup: () => "seeds" });
  assert.deepEqual([b.kind, b.key, b.name, b.meta, b.ref, b.icon], ["block", "block:blockuid1", "Water the seeds", "Garden › Tasks › Morning", "((blockuid1))", "list"]);
  assert.equal(blockItem({ uid: "blockuid2", string: "" }).name, "Empty block");
  assert.equal(blockItem({ uid: "" }), null);
  const long = blockItem({ uid: "blockuid3", string: `${"word ".repeat(60)}needle at the end`, query: "needle" });
  assert.ok(long.name.includes("needle") && long.name.startsWith("…"));
});

test("blockContext: page title, parents from the top down, and ref texts", () => {
  const ctx = blockContext({
    ":block/uid": "b", ":block/page": { ":node/title": "Garden" },
    ":block/parents": [
      { ":block/string": "Morning", ":block/parents": [{}, {}, {}] },
      { ":node/title": "Garden", ":block/parents": [] },
      { ":block/string": "Tasks", ":block/parents": [{}, {}] },
    ],
    ":block/refs": [{ ":block/uid": "aaaaaaaaa", ":block/string": "seeds" }, { ":block/uid": "ppppppppp", ":node/title": "Plants" }, { ":block/uid": 3 }],
  });
  assert.equal(ctx.pageTitle, "Garden");
  assert.deepEqual(ctx.path, ["Tasks", "Morning"]);
  assert.equal(ctx.refs.get("aaaaaaaaa"), "seeds");
  assert.equal(ctx.refs.get("ppppppppp"), "Plants");
  assert.deepEqual(blockContext(null), { pageTitle: "", path: [], refs: new Map() });
  assert.match(BLOCK_DETAILS_QUERY, /\(pull \?b/);
});

test("searchRows: page rows ranked like Embed, the date row from Days, then blocks; chips filter", () => {
  const pages = [
    { uid: "p1", title: "Garden plan" }, { uid: "p2", title: "Garden" }, { uid: "12-04-2026", title: "December 4th, 2026" },
    { uid: "p3", title: "roam/css" },
  ];
  const blocks = [{ uid: "blockuid1", string: "Garden ((aaaaaaaaa))", pageTitle: "Notes", path: [], refs: new Map([["aaaaaaaaa", "beds"]]) }];
  const date = { title: "December 5th, 2026", uid: "12-05-2026" };
  const all = searchRows({ query: "garden", pages, blocks, date, kinds: allChips() });
  assert.deepEqual(all.map((i) => i.name), ["Garden", "December 5th, 2026", "Garden plan", "December 4th, 2026", "Garden beds"]);
  assert.equal(all[1].key, "page:12-05-2026");
  assert.equal(all[1].daily, true);
  const pagesOnly = searchRows({ query: "garden", pages, blocks, date, kinds: new Set(["pages"]) });
  assert.deepEqual(pagesOnly.map((i) => i.name), ["Garden", "Garden plan"]);
  const daysOnly = searchRows({ query: "garden", pages, blocks, date, kinds: new Set(["days"]) });
  assert.deepEqual(daysOnly.map((i) => i.name), ["December 5th, 2026", "December 4th, 2026"]);
  const blocksOnly = searchRows({ query: "garden", pages, blocks, date, kinds: new Set(["blocks"]) });
  assert.deepEqual(blocksOnly.map((i) => i.kind), ["block"]);
  assert.deepEqual(searchRows({}), []);
});

test("searchRows: at most 60 rows, no duplicate keys, inputs untouched", () => {
  const pages = Array.from({ length: 50 }, (_, i) => ({ uid: `p${i}`, title: `Page ${i}` }));
  const blocks = Array.from({ length: 50 }, (_, i) => ({ uid: `blk${String(i).padStart(6, "0")}`, string: `text ${i}` }));
  const before = JSON.stringify({ pages, blocks });
  const rows = searchRows({ query: "page", pages: [...pages, pages[0]], blocks, kinds: allChips() });
  assert.equal(rows.length, SEARCH_CAP);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
  assert.equal(JSON.stringify({ pages, blocks }), before);
});

test("recentRows: today first, then by latest edit, system pages out, chips filter, capped at 30", () => {
  const rows = [["Old", "u1", 10], ["New", "u2", 30], ["roam/js", "u3", 99], ["December 1st, 2026", "12-01-2026", 20], ["Mid", "u4", 20], ["bad"], [1, 2, 3]];
  const today = { title: "December 10th, 2026", uid: "12-10-2026" };
  assert.deepEqual(recentRows(rows, { today }).map((i) => i.name), ["December 10th, 2026", "New", "December 1st, 2026", "Mid", "Old"]);
  assert.deepEqual(recentRows(rows, { today, kinds: new Set(["pages"]) }).map((i) => i.name), ["New", "Mid", "Old"]);
  assert.deepEqual(recentRows(rows, { today, kinds: new Set(["days"]) }).map((i) => i.name), ["December 10th, 2026", "December 1st, 2026"]);
  assert.deepEqual(recentRows(rows, { today, kinds: new Set(["blocks"]) }), []);
  const many = Array.from({ length: 80 }, (_, i) => [`P${i}`, `u${i}`, i]);
  assert.equal(recentRows(many, { today }).length, RECENT_CAP);
  assert.equal(recentRows(null).length, 0);
});

test("strataRows: Strata's order, path as subtitle, points as the badge; errors keep Strata's message", () => {
  const got = strataRows({
    ok: true,
    results: [
      { uid: "blockuid1", type: "block", page: "Garden", path: ["Tasks"], text: "Water seeds", points: 41.6 },
      { uid: "pageuid01", type: "page", page: "Seeds", path: [], text: "Seeds", points: 30 },
      { uid: "blockuid1", type: "block", page: "Garden", path: [], text: "dup", points: 1 },
      { type: "block" },
    ],
  });
  assert.deepEqual(got.items.map((i) => [i.kind, i.name, i.meta, i.badge]), [["block", "Water seeds", "Garden › Tasks", "42"], ["page", "Seeds", "Page", "30"]]);
  assert.deepEqual(strataRows({ ok: false, error: "Strata is still indexing" }), { items: [], error: "Strata is still indexing" });
  assert.equal(strataRows(null).error, "Strata gave no answer.");
  assert.deepEqual(strataRows({ ok: true, results: [{ uid: "pageuid01", type: "page", page: "Seeds" }] }, { kinds: new Set(["blocks"]) }).items, []);
});

test("findEmbedded: page titles without case, blocks by uid, deleted cards ignored", () => {
  const [page] = makeEmbedAnchor({ ref: "[[Garden]]" });
  const [block] = makeEmbedAnchor({ ref: "((blockuid1))" });
  const [gone] = makeEmbedAnchor({ ref: "[[Gone]]" });
  gone.isDeleted = true;
  const els = [page, block, gone, { id: "r", type: "rectangle" }];
  assert.equal(findEmbedded(els, pageItem({ uid: "x", title: "garden" })), page);
  assert.equal(findEmbedded(els, blockItem({ uid: "blockuid1", string: "a" })), block);
  assert.equal(findEmbedded(els, pageItem({ uid: "y", title: "Gone" })), null);
  assert.equal(findEmbedded(els, null), null);
  assert.equal(findEmbedded(null, pageItem({ uid: "x", title: "Garden" })), null);
});

test("findEmbedded runs over 5,000 elements in well under 50 ms", () => {
  const els = Array.from({ length: 5000 }, (_, i) => makeEmbedAnchor({ ref: `[[Page ${i}]]` })[0]);
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t = performance.now();
    findEmbedded(els, pageItem({ uid: "z", title: "Page 4999" }));
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < budget(50), `${best} ms`);
});

test("embedCard: the 360 × 200 card the Embed command makes, for a page and for a block", () => {
  const [rect, text] = embedCard(pageItem({ uid: "p", title: "Garden" }), {}, { x: 10, y: 20 });
  assert.deepEqual([rect.x, rect.y, rect.width, rect.height, rect.customData.plexus.embed, rect.link], [10, 20, 360, 200, "[[Garden]]", "[[Garden]]"]);
  assert.ok(rect.id.startsWith("plexus-embed-"));
  assert.equal(text.containerId, rect.id);
  const [b] = embedCard(blockItem({ uid: "blockuid1", string: "Water" }), {});
  assert.equal(b.customData.plexus.embed, "((blockuid1))");
});

test("blockLinkText: a text that reads ((uid)) centred on the point; a bad uid gives null", () => {
  const el = blockLinkText({ uid: "blockuid1", center: { x: 100, y: 50 }, measure: (t, s) => t.length * s * 0.5, newId });
  assert.equal(el.type, "text");
  assert.equal(el.text, "((blockuid1))");
  assert.ok(Math.abs(el.x + el.width / 2 - 100) < 1e-9 && Math.abs(el.y + el.height / 2 - 50) < 1e-9);
  assert.ok(finiteEl(el));
  assert.equal(blockLinkText({ uid: "short", newId }), null);
  assert.ok(finiteEl(blockLinkText({ uid: "blockuid1", center: { x: NaN, y: Infinity }, measure: () => { throw new Error("x"); }, newId })));
});

test("linkedPages: ranks by how many blocks link, skips the source and system pages", () => {
  const rows = [["B", "ub", 1], ["A", "ua", 2], ["B", "ub", 3], ["B", "ub", 3], ["Self", "src", 4], ["roam/js", "ur", 5], ["bad"], null];
  assert.deepEqual(linkedPages(rows, { skip: ["src"] }), [{ uid: "ub", title: "B", count: 2 }, { uid: "ua", title: "A", count: 1 }]);
  assert.deepEqual(linkedPages(null), []);
});

test("linkedSlots: one column beside the source, centred on it; right for out, left for in", () => {
  const src = { x: 0, y: 0, width: 360, height: 200 };
  const out = linkedSlots(src, 3, "out");
  assert.equal(out.length, 3);
  assert.ok(out.every((p) => p.x > 360));
  const mid = (out[0].y + out[2].y + LINKED_H) / 2;
  assert.ok(Math.abs(mid - 100) < 1e-9);
  assert.ok(linkedSlots(src, 2, "in").every((p) => p.x + LINKED_W < 0));
  assert.deepEqual(linkedSlots(src, 0), []);
  assert.ok(linkedSlots({ x: NaN }, 2).every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test("linkedElements: cards and bound arrows; out points from the source, in points at it", () => {
  const [src] = makeEmbedAnchor({ ref: "[[Garden]]", x: 0, y: 0, width: 360, height: 200 });
  const pages = [{ uid: "ua", title: "A" }, { uid: "ub", title: "B" }];
  const out = linkedElements({ source: src, pages, direction: "out", newId, settings: {} });
  assert.equal(out.cards.length, 2);
  assert.equal(out.arrows.length, 2);
  assert.equal(out.elements.length, 6);
  for (const [i, a] of out.arrows.entries()) {
    assert.equal(a.startBinding.elementId, src.id);
    assert.equal(a.endBinding.elementId, out.cards[i].id);
    assert.deepEqual(a.points[0], [0, 0]);
    assert.ok(out.cards[i].boundElements.some((b) => b.id === a.id));
    assert.ok(finiteEl(a));
  }
  assert.equal(out.cards[0].customData.plexus.embed, "[[A]]");
  const inn = linkedElements({ source: src, pages, direction: "in", newId, settings: {} });
  assert.equal(inn.arrows[0].startBinding.elementId, inn.cards[0].id);
  assert.equal(inn.arrows[0].endBinding.elementId, src.id);
  assert.ok(inn.arrows[0].points[1][0] > 0);
  assert.deepEqual(linkedElements({ source: src, pages: [], newId }).elements, []);
  assert.deepEqual(linkedElements({ source: null, pages, newId }).elements, []);
});

test("withLinked: appends, bumps the source with the new arrows, never mutates", () => {
  const [src, label] = makeEmbedAnchor({ ref: "[[Garden]]" });
  const current = [src, label];
  const frozen = JSON.stringify(current);
  const made = linkedElements({ source: src, pages: [{ uid: "ua", title: "A" }], newId, settings: {} });
  const next = withLinked(current, made.elements, src.id);
  assert.equal(next.length, 5);
  const bumped = next.find((el) => el.id === src.id);
  assert.equal(bumped.version, src.version + 1);
  assert.ok(bumped.boundElements.some((b) => b.type === "arrow" && b.id === made.arrows[0].id));
  assert.ok(bumped.boundElements.some((b) => b.type === "text"));
  assert.equal(JSON.stringify(current), frozen);
  assert.deepEqual(withLinked(current, [], src.id), current);
});

test("createSearcher: waits the delay, drops stale answers, caches, and reports errors", async () => {
  const timers = [];
  const setT = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  const clearT = (id) => { if (timers[id - 1]) timers[id - 1].fn = null; };
  const runs = [];
  const updates = [];
  const s = createSearcher({ run: async (args) => { runs.push(args); if (args === "boom") throw new Error("Nope"); return { items: [args] }; }, onUpdate: (k) => updates.push(k), setTimeout: setT, clearTimeout: clearT });
  assert.deepEqual(s.get("a", "a"), { items: [], error: "", pending: true });
  assert.equal(s.get("a", "a").pending, true);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 120);
  s.get("b", "b");
  assert.equal(timers[0].fn, null);
  await timers[1].fn();
  assert.deepEqual(runs, ["b"]);
  assert.deepEqual(updates, ["b"]);
  assert.deepEqual(s.get("b", "b"), { items: ["b"], error: "", pending: false });
  s.get("c", "c");
  const slow = timers[2].fn;
  s.get("boom", "boom");
  await slow();
  assert.deepEqual(updates, ["b"]);
  await timers[3].fn();
  assert.equal(s.get("boom", "boom").error, "Nope");
  s.get("d", "d");
  s.cancel();
  assert.equal(timers[4].fn, null);
  s.clear();
  assert.equal(s.get("b", "b").pending, true);
});

test("createSearcher: an answer older than the ttl is asked again", async () => {
  let clock = 0;
  const timers = [];
  const s = createSearcher({ run: async () => ({ items: [clock] }), now: () => clock, ttl: 100, setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: () => {} });
  s.get("k", 0);
  await timers[0]();
  assert.deepEqual(s.get("k", 0).items, [0]);
  clock = 500;
  assert.equal(s.get("k", 0).pending, true);
  await timers[1]();
  assert.deepEqual(s.get("k", 0).items, [500]);
});

test("PAGE_CHIPS: Pages, Blocks, Days, all on by default", () => {
  assert.deepEqual(PAGE_CHIPS.map((c) => c.label), ["Pages", "Blocks", "Days"]);
  assert.deepEqual([...allChips()], ["pages", "blocks", "days"]);
});

test("componentOnly: a page named only inside {{ }} is not a link", () => {
  assert.equal(componentOnly("TODO", "{{[[TODO]]}} buy seeds"), true);
  assert.equal(componentOnly("excalidraw", "{{[[excalidraw]]}}"), true);
  assert.equal(componentOnly("embed", "{{embed: ((abcdefghi))}}"), true);
  assert.equal(componentOnly("TODO", "{{[[TODO]]}} see [[TODO]] list"), false);
  assert.equal(componentOnly("Garden", "{{[[TODO]]}} plan [[Garden]]"), false);
  assert.equal(componentOnly("Seeds", "#Seeds and {{[[Seeds]]}}"), false);
  assert.equal(componentOnly("a.b", "{{[[a.b]]}} [[axb]]"), true);
  assert.equal(componentOnly("Beds", undefined), false);
});

test("linkedPages: skips pages a block names only as a component", () => {
  const rows = [["TODO", "ut", 1, "{{[[TODO]]}} water [[Beds]]"], ["Beds", "ub", 1, "{{[[TODO]]}} water [[Beds]]"], ["excalidraw", "ux", 2, "{{[[excalidraw]]}}"]];
  assert.deepEqual(linkedPages(rows), [{ uid: "ub", title: "Beds", count: 1 }]);
});
