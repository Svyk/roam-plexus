import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import {
  applyNarrow, barPlace, decodeDataHtml, detailsPatch, embedSource, embedsOf, fitEmbedView, flattenBlocks, isHeadingBlock,
  isRoamCard, isWebEmbed, narrowPatch, natural100, openableUrl, readTree, reloadPatch, rowLabel, treePattern, widenPatch, zoomOf,
} from "../src/model/embed-tools.js";

const web = (id, extra = {}) => ({ ...baseElement(id, "embeddable", 100, 200, 400, 300), link: "https://example.com/a", ...extra });
const card = (ref = "((abcdefghi))") => makeEmbedAnchor({ ref, label: "Old", x: 10, y: 20, width: 300, height: 200, idPrefix: "t-" });
const frozen = (value) => JSON.stringify(value);

test("embed kinds", () => {
  assert.ok(isWebEmbed(web("a")));
  assert.ok(isWebEmbed({ ...web("a"), type: "iframe" }));
  assert.ok(!isWebEmbed({ ...web("a"), isDeleted: true }));
  const [rect] = card();
  assert.ok(isRoamCard(rect));
  assert.ok(!isRoamCard(makeEmbedAnchor({ ref: "plexus:today", x: 0, y: 0 })[0]));
  assert.equal(embedsOf([web("a"), rect, baseElement("r", "rectangle", 0, 0, 5, 5)]).length, 2);
  assert.deepEqual(embedsOf(null), []);
});

test("natural100 divides the natural size by the zoom, about the centre, and is repeatable", () => {
  const el = web("a");
  const before = frozen(el);
  const patch = natural100(el, 0.5);
  assert.equal(frozen(el), before);
  assert.equal(patch.width, 800);
  assert.equal(patch.height, 600);
  assert.equal(patch.x + patch.width / 2, 300);
  assert.equal(patch.y + patch.height / 2, 350);
  assert.equal(patch.customData.plexus.embedScale, 2);
  const again = natural100({ ...el, ...patch }, 1);
  assert.equal(again.width, 400);
  assert.equal(again.height, 300);
  const resized = natural100({ ...el, ...patch, width: 100, height: 50 }, 2);
  assert.equal(resized.width, 50);
});

test("natural100 refuses locked and zero-size, keeps other customData, stays finite", () => {
  assert.equal(natural100(web("a", { locked: true }), 1), null);
  assert.equal(natural100(web("a", { width: 0 }), 1), null);
  assert.equal(natural100(null, 1), null);
  const out = natural100(web("a", { customData: { firebaseUrl: "u" } }), NaN);
  assert.equal(out.customData.firebaseUrl, "u");
  for (const v of [out.x, out.y, out.width, out.height]) assert.ok(Number.isFinite(v));
  assert.ok(natural100(web("a"), 1e-9).width <= 20000);
});

test("zoomOf reads a number or an object and falls back to 1", () => {
  assert.equal(zoomOf({ zoom: { value: 2 } }), 2);
  assert.equal(zoomOf({ zoom: 3 }), 3);
  assert.equal(zoomOf({ zoom: { value: 0 } }), 1);
  assert.equal(zoomOf(null), 1);
});

test("fitEmbedView centres the embed and fits it with a margin", () => {
  const view = fitEmbedView([web("a")], { width: 1000, height: 700 }, 50);
  assert.ok(Math.abs(view.zoom - (700 - 100) / 300) < 1e-9);
  assert.ok(Math.abs((500 / view.zoom - view.scrollX) - 300) < 1e-9);
  assert.equal(fitEmbedView([], { width: 1000, height: 700 }), null);
  assert.equal(fitEmbedView([web("a")], { width: 0, height: 0 }), null);
});

test("detailsPatch changes the link, remembers the original, and keeps proportions", () => {
  const el = web("a");
  const before = frozen(el);
  const out = detailsPatch(el, { link: " https://example.org/b ", width: 800, height: 300, lockAspect: true, scalePct: 50 });
  assert.equal(frozen(el), before);
  assert.equal(out.patch.link, "https://example.org/b");
  assert.equal(out.patch.width, 800);
  assert.equal(out.patch.height, 600);
  assert.equal(out.patch.x + out.patch.width / 2, 300);
  assert.equal(out.patch.customData.plexus.originalLink, "https://example.com/a");
  assert.equal(out.patch.customData.plexus.embedScale, 0.5);
  const keep = detailsPatch({ ...el, customData: { plexus: { originalLink: "https://first.test" } } }, { link: "https://example.org/b" });
  assert.equal(keep.patch.link, "https://example.org/b");
  assert.equal(keep.patch.customData, undefined);
});

test("detailsPatch lock off keeps both sizes; height alone follows the ratio", () => {
  const el = web("a");
  assert.equal(detailsPatch(el, { width: 800, height: 300 }).patch.height, 300);
  assert.equal(detailsPatch(el, { width: 400, height: 600, lockAspect: true }).patch.width, 800);
});

test("detailsPatch rejects bad input and writes nothing for no change", () => {
  const el = web("a");
  assert.ok(detailsPatch(el, { link: "javascript:alert(1)" }).error);
  assert.ok(detailsPatch(el, { link: "ftp://x" }).error);
  assert.ok(detailsPatch(el, { width: 5 }).error);
  assert.ok(detailsPatch(el, { width: 400, height: 300, scalePct: 5 }).error);
  assert.ok(detailsPatch(web("l", { locked: true }), { width: 500 }).error);
  assert.deepEqual(detailsPatch(el, { link: el.link, width: 400, height: 300, lockAspect: true, scalePct: 100 }), { patch: null });
  assert.equal(detailsPatch(el, { link: "data:text/html,%3Cp%3Ehi", width: 400, height: 300 }).patch.link, "data:text/html,%3Cp%3Ehi");
});

test("detailsPatch on a card retargets the ref", () => {
  const [rect] = card();
  const out = detailsPatch(rect, { link: "[[Some Page]]", width: rect.width, height: rect.height });
  assert.equal(out.patch.link, "[[Some Page]]");
  assert.equal(out.patch.customData.plexus.embed, "[[Some Page]]");
  assert.equal(out.patch.customData.plexus.narrowedFrom, "((abcdefghi))");
  assert.ok(detailsPatch(rect, { link: "https://x.test" }).error);
});

test("reloadPatch goes back to the original link, or rewrites the same one", () => {
  const el = web("a", { link: "https://now.test", customData: { plexus: { originalLink: "https://first.test", reloads: 2 } } });
  const out = reloadPatch(el);
  assert.equal(out.link, "https://first.test");
  assert.equal(out.changed, true);
  assert.equal(out.customData.plexus.reloads, 3);
  const same = reloadPatch(web("b"));
  assert.equal(same.link, "https://example.com/a");
  assert.equal(same.changed, false);
  assert.equal(reloadPatch(web("c", { locked: true })), null);
  assert.equal(reloadPatch(web("d", { link: null })), null);
  const [roam] = card();
  const bumped = reloadPatch(roam);
  assert.equal(bumped.changed, true);
  assert.equal(bumped.customData.plexus.reloads, 1);
  assert.equal(bumped.customData.plexus.embed, "((abcdefghi))");
  assert.equal(reloadPatch({ ...roam, locked: true }), null);
});

test("decodeDataHtml handles percent-encoded, base64 and plain payloads", () => {
  assert.equal(decodeDataHtml("data:text/html,%3Cp%3Ehi%3C%2Fp%3E"), "<p>hi</p>");
  assert.equal(decodeDataHtml("data:text/html;charset=utf-8,%3Cb%3E%C3%A9%3C/b%3E"), "<b>é</b>");
  const b64 = Buffer.from("<i>é</i>", "utf8").toString("base64");
  assert.equal(decodeDataHtml(`data:text/html;base64,${b64}`), "<i>é</i>");
  assert.equal(decodeDataHtml("data:text/html,%E0%A4%A"), null);
  assert.equal(decodeDataHtml("https://x.test"), null);
  assert.equal(decodeDataHtml(null), null);
});

test("embedSource and openableUrl", () => {
  assert.deepEqual(embedSource(web("a", { link: "data:text/html,%3Cp%3E" })), { kind: "html", text: "<p>" });
  assert.deepEqual(embedSource(web("a")), { kind: "link", text: "https://example.com/a" });
  assert.equal(embedSource(web("a", { link: "" })), null);
  assert.equal(embedSource(card()[0]), null);
  assert.equal(openableUrl(web("a")), "https://example.com/a");
  assert.equal(openableUrl(web("a", { link: "data:text/html,x" })), null);
  assert.equal(openableUrl(card()[0]), null);
});

const raw = (uid, string, children = [], extra = {}) => ({ ":block/uid": uid, ":block/string": string, ":block/order": extra.order ?? 0, ":block/heading": extra.heading, ":block/children": children });

test("readTree sorts children by order and tolerates junk", () => {
  const tree = readTree(raw("root00001", "", [raw("bbbbbbbbb", "B", [], { order: 1 }), raw("aaaaaaaaa", "A", [], { order: 0 })]));
  assert.deepEqual(tree.children.map((c) => c.uid), ["aaaaaaaaa", "bbbbbbbbb"]);
  assert.equal(readTree(null), null);
  assert.equal(readTree({}), null);
  assert.equal(readTree(raw("x00000001", "x", [null, 5, {}])).children.length, 0);
  assert.equal(treePattern(1), "[:block/uid :block/string :block/heading :block/order {:block/children [:block/uid :block/string :block/heading :block/order]}]");
});

test("headings: heading level or leading hashes", () => {
  assert.ok(isHeadingBlock({ heading: 2 }));
  assert.ok(isHeadingBlock({ string: "## Part" }));
  assert.ok(!isHeadingBlock({ string: "#tag" }));
  assert.ok(!isHeadingBlock({ string: "plain" }));
});

test("flattenBlocks walks depth first, filters headings, caps rows and depth", () => {
  const tree = readTree(raw("root00001", "", [
    raw("aaaaaaaaa", "## One", [raw("a1aaaaaaa", "child", [raw("a2aaaaaaa", "deep", [raw("a3aaaaaaa", "too deep")])])], { order: 0, heading: 2 }),
    raw("bbbbbbbbb", "Two", [], { order: 1 }),
  ]));
  const all = flattenBlocks(tree);
  assert.deepEqual(all.rows.map((r) => [r.uid, r.depth]), [["aaaaaaaaa", 0], ["a1aaaaaaa", 1], ["a2aaaaaaa", 2], ["bbbbbbbbb", 0]]);
  assert.deepEqual(flattenBlocks(tree, { headingsOnly: true }).rows.map((r) => r.uid), ["aaaaaaaaa"]);
  const capped = flattenBlocks(tree, { cap: 2 });
  assert.equal(capped.rows.length, 2);
  assert.equal(capped.truncated, true);
  assert.deepEqual(flattenBlocks(null).rows, []);
  assert.equal(rowLabel({ string: "## One", depth: 1 }).trim(), "One");
  assert.equal(rowLabel({ string: "", depth: 0 }), "(empty block)");
});

test("narrowPatch points the card at the block and relabels the bound text; widenPatch undoes it", () => {
  const [rect, text] = card("[[Home]]");
  const before = frozen([rect, text]);
  const narrowed = narrowPatch(rect, { uid: "zzzzzzzzz", string: "New label" }, text);
  assert.equal(frozen([rect, text]), before);
  assert.equal(narrowed.rect.link, "((zzzzzzzzz))");
  assert.equal(narrowed.rect.customData.plexus.embed, "((zzzzzzzzz))");
  assert.equal(narrowed.rect.customData.plexus.narrowedFrom, "[[Home]]");
  assert.equal(narrowed.text.originalText, "New label");
  assert.ok(Number.isFinite(narrowed.text.x) && Number.isFinite(narrowed.text.height));
  const next = applyNarrow([rect, text], rect, narrowed);
  assert.equal(next[0].link, "((zzzzzzzzz))");
  assert.ok(next[0].version > rect.version);
  assert.equal(next[1].originalText, "New label");
  const twice = narrowPatch(next[0], { uid: "yyyyyyyyy", string: "Again" }, next[1]);
  assert.equal(twice.rect.customData.plexus.narrowedFrom, "[[Home]]");
  const back = widenPatch(next[0], "Home", next[1]);
  assert.equal(back.rect.link, "[[Home]]");
  assert.equal(back.rect.customData.plexus.embed, "[[Home]]");
  assert.ok(!("narrowedFrom" in back.rect.customData.plexus));
  assert.equal(widenPatch(rect, "x", text), null);
});

test("narrowPatch refuses locked cards, web embeds and a missing target", () => {
  const [rect] = card();
  assert.equal(narrowPatch({ ...rect, locked: true }, { uid: "zzzzzzzzz" }), null);
  assert.equal(narrowPatch(web("a"), { uid: "zzzzzzzzz" }), null);
  assert.equal(narrowPatch(rect, {}), null);
  assert.equal(narrowPatch(rect, { uid: "zzzzzzzzz", string: "x" }).text, null);
  assert.equal(applyNarrow([rect], rect, null)[0], rect);
});

test("barPlace puts the bar above, below near the top edge, and hides it off screen", () => {
  const st = { zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0, width: 1000, height: 800 };
  const above = barPlace({ minX: 400, minY: 300, maxX: 600, maxY: 500 }, st, { width: 1000 });
  assert.deepEqual(above, { x: 500, y: 292, above: true });
  const below = barPlace({ minX: 400, minY: 10, maxX: 600, maxY: 100 }, st, { width: 1000 });
  assert.equal(below.above, false);
  assert.equal(below.y, 108);
  assert.equal(barPlace({ minX: 2000, minY: 0, maxX: 2100, maxY: 50 }, st, { width: 1000 }), null);
  assert.equal(barPlace(null, st), null);
  const edge = barPlace({ minX: 0, minY: 300, maxX: 20, maxY: 400 }, st, { width: 1000 });
  assert.equal(edge.x, 96);
});

test("5,000 cards: the pure helpers stay fast", () => {
  const els = Array.from({ length: 5000 }, (_, i) => (i % 2 ? web(`w${i}`) : baseElement(`r${i}`, "rectangle", i, i, 10, 10)));
  let best = Infinity;
  for (let run = 0; run < 3; run += 1) {
    const t0 = performance.now();
    const list = embedsOf(els);
    for (const el of list) natural100(el, 1.5);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});
