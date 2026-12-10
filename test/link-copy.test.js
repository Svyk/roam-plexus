import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { parseRegion } from "../src/model/region.js";
import {
  areaIds, chooserItems, defaultCopyKind, frameByName, frameOfSelection, fullText, hopQuery, linkDetails, linksOfShape,
  outerGroupId, parseLinkInput, regionLink, textTarget, topLinked, HOP_CAP,
} from "../src/model/link-copy.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 40, 20), text: t, originalText: t, ...extra });
const frame = (id, name, extra = {}) => ({ ...baseElement(id, "frame", 0, 0, 400, 300), name, ...extra });
const D = "drawing01";

test("outerGroupId takes the outermost group of the first grouped shape", () => {
  assert.equal(outerGroupId([rect("a"), rect("b", 0, 0, { groupIds: ["inner", "outer"] })]), "outer");
  assert.equal(outerGroupId([rect("a")]), null);
  assert.equal(outerGroupId([]), null);
  assert.equal(outerGroupId(null), null);
});

test("frameByName is exact first, then a unique prefix, never ambiguous", () => {
  const els = [frame("f1", "Intro"), frame("f2", "Introduction"), frame("f3", "Plan"), frame("f4", "Gone", { isDeleted: true })];
  assert.equal(frameByName(els, " intro ").id, "f1");
  assert.equal(frameByName(els, "pl").id, "f3");
  assert.equal(frameByName(els, "int"), null);
  assert.equal(frameByName(els, "gone"), null);
  assert.equal(frameByName(els, ""), null);
});

test("frameOfSelection prefers a selected frame, else the frame of a child", () => {
  const f = frame("f1", "A");
  const kid = rect("k", 0, 0, { frameId: "f1" });
  assert.equal(frameOfSelection([f, kid], [kid]).id, "f1");
  assert.equal(frameOfSelection([f, kid], [f, kid]).id, "f1");
  assert.equal(frameOfSelection([f, rect("x")], [rect("x")]), null);
});

test("areaIds skips bound text, deleted shapes and odd ids, and is capped", () => {
  const sel = [rect("a"), text("t", "x", { containerId: "a" }), rect("b", 0, 0, { isDeleted: true }), rect("bad id")];
  assert.deepEqual(areaIds(sel), ["a"]);
  const many = Array.from({ length: 500 }, (_, i) => rect(`r${i}`));
  assert.equal(areaIds(many).length, 200);
});

test("defaultCopyKind: frame, group, area, nothing", () => {
  const f = frame("f1", "A");
  assert.equal(defaultCopyKind([f], [f]), "frame");
  assert.equal(defaultCopyKind([], [rect("a", 0, 0, { groupIds: ["g"] })]), "group");
  assert.equal(defaultCopyKind([], [rect("a")]), "area");
  assert.equal(defaultCopyKind([], []), null);
});

test("regionLink builds the existing region text for each variant and it parses back", () => {
  const grouped = rect("a", 0, 0, { groupIds: ["g1"] });
  const g = regionLink("group", { drawingUid: D, elements: [grouped], selection: [grouped], alias: "My group", pad: 12 });
  assert.equal(g.text, "{{[[plexus-region]]: k=group d=drawing01 g=g1 pad=12}} My group");
  assert.equal(parseRegion(g.text).supported, true);

  const f = frame("f1", "Intro");
  const fr = regionLink("frame", { drawingUid: D, elements: [f], selection: [f] });
  assert.equal(fr.text, "{{[[plexus-region]]: k=frame d=drawing01 fr=f1 pad=10}} Intro");
  const clipped = regionLink("cframe", { drawingUid: D, elements: [f], selection: [f], alias: "Cut", at100: true });
  assert.equal(clipped.text, "{{[[plexus-region]]: k=cframe d=drawing01 fr=f1 z=100}} Cut");
  const parsed = parseRegion(clipped.text);
  assert.equal(parsed.supported, true);
  assert.deepEqual(parsed.extra, [["z", "100"]]);

  const area = regionLink("area", { drawingUid: D, elements: [], selection: [rect("a"), rect("b")], pad: 0 });
  assert.equal(area.text, "{{[[plexus-region]]: k=area d=drawing01 ids=a,b pad=0}}");
  assert.equal(parseRegion(area.text).supported, true);
});

test("regionLink by frame name ignores the selection and reports a missing name", () => {
  const f = frame("f1", "Plan");
  assert.match(regionLink("frame", { drawingUid: D, elements: [f], selection: [], frameName: "plan" }).text, /fr=f1/);
  assert.equal(regionLink("frame", { drawingUid: D, elements: [f], selection: [], frameName: "nope" }).hint, "No frame named nope");
});

test("regionLink gives a hint when the selection cannot make the variant", () => {
  assert.match(regionLink("group", { drawingUid: D, elements: [], selection: [rect("a")] }).hint, /grouped/);
  assert.match(regionLink("frame", { drawingUid: D, elements: [], selection: [rect("a")] }).hint, /frame/);
  assert.match(regionLink("area", { drawingUid: D, elements: [], selection: [] }).hint, /shapes/);
  assert.ok(regionLink("area", { drawingUid: "", elements: [], selection: [rect("a")] }).hint);
  assert.ok(regionLink("nope", { drawingUid: D, elements: [], selection: [rect("a")] }).hint);
});

test("regionLink clamps a bad padding to the default and keeps inputs unchanged", () => {
  const sel = [rect("a")];
  const copy = JSON.stringify(sel);
  assert.match(regionLink("area", { drawingUid: D, elements: [], selection: sel, pad: 9999 }).text, /pad=10\b/);
  assert.match(regionLink("area", { drawingUid: D, elements: [], selection: sel, pad: "x" }).text, /pad=10\b/);
  assert.equal(JSON.stringify(sel), copy);
});

test("textTarget reads refs, urls and plain titles", () => {
  assert.deepEqual(textTarget(" [[Alpha]] "), { kind: "page", title: "Alpha", ref: "[[Alpha]]", plain: false });
  assert.equal(textTarget("#tag").title, "tag");
  assert.equal(textTarget("((abcdefghi))").kind, "block");
  assert.equal(textTarget("https://example.com/x").kind, "url");
  const plain = textTarget("Project notes");
  assert.equal(plain.plain, true);
  assert.equal(plain.ref, "[[Project notes]]");
  assert.equal(textTarget(""), null);
  assert.equal(textTarget("a [[b"), null);
});

test("parseLinkInput wraps a plain title and refuses junk", () => {
  assert.equal(parseLinkInput("Alpha"), "[[Alpha]]");
  assert.equal(parseLinkInput("((abcdefghi))"), "((abcdefghi))");
  assert.equal(parseLinkInput("https://example.com"), "https://example.com");
  assert.equal(parseLinkInput("   "), null);
});

test("linkDetails names the kind and the shape text", () => {
  const box = rect("a", 0, 0, { link: "[[Alpha]]" });
  const label = text("t", "Hello", { containerId: "a" });
  assert.deepEqual(linkDetails([box, label], box), { link: "[[Alpha]]", kind: "page", kindLabel: "Page", target: "Alpha", alias: "Hello" });
  assert.equal(linkDetails([], rect("b")), null);
  assert.equal(linkDetails([], null), null);
  assert.equal(linkDetails([], rect("c", 0, 0, { link: "https://x.org/" })).kindLabel, "Web address");
});

test("linksOfShape lists the own link first, then text refs and urls, no duplicates", () => {
  const box = rect("a", 0, 0, { link: "[[Alpha]]" });
  const label = text("t", "See [[Alpha]], ((abcdefghi)) and https://example.com/a.", { containerId: "a" });
  const list = linksOfShape([box, label], box);
  assert.deepEqual(list.map((l) => l.ref), ["[[Alpha]]", "((abcdefghi))", "https://example.com/a"]);
  assert.equal(list[0].source, "link");
  assert.equal(list[1].source, "text");
  assert.deepEqual(linksOfShape([], null), []);
  assert.deepEqual(linksOfShape([], rect("b")), []);
});

test("linksOfShape reads free text and ignores a link it cannot open", () => {
  const free = text("t", "[[One]] and #two");
  assert.deepEqual(linksOfShape([free], free).map((l) => l.ref), ["[[One]]", "[[two]]"]);
  assert.deepEqual(linksOfShape([], rect("b", 0, 0, { link: "mailto:a@b.c" })), []);
});

test("hopQuery handles pages and blocks, not urls", () => {
  assert.deepEqual(hopQuery({ kind: "page", title: "A" }).args, ["A"]);
  assert.deepEqual(hopQuery({ kind: "block", uid: "abcdefghi" }).args, ["abcdefghi"]);
  assert.equal(hopQuery({ kind: "url", url: "https://x.org/" }), null);
  assert.equal(hopQuery(null), null);
});

test("chooserItems appends capped second-hop pages and skips ones already listed", () => {
  const links = [{ kind: "page", title: "Alpha", ref: "[[Alpha]]" }, { kind: "url", url: "https://x.org/", ref: "https://x.org/" }];
  const hops = ["alpha", "Beta", "beta", ...Array.from({ length: 30 }, (_, i) => `Page ${i}`)];
  const { items, lookup } = chooserItems(links, hops);
  assert.deepEqual(items.slice(0, 2).map((i) => i.id), ["l0", "l1"]);
  assert.equal(items[1].label, "https://x.org/");
  assert.equal(items.filter((i) => i.id.startsWith("h")).length, HOP_CAP);
  assert.equal(lookup.get("h0").title, "Beta");
  assert.equal(chooserItems([], null).items.length, 0);
});

test("topLinked uses only the topmost hit", () => {
  const above = rect("a");
  const below = rect("b", 0, 0, { link: "[[B]]" });
  assert.equal(topLinked([above, below], [above, below]), null);
  assert.equal(topLinked([below, above], [above, below]).el.id, "b");
  assert.equal(topLinked([], []), null);
});

test("fullText folds whitespace", () => {
  assert.equal(fullText({ originalText: " a\n b " }), "a b");
  assert.equal(fullText(null), "");
});

test("a 5,000 element scene is handled quickly", () => {
  const els = Array.from({ length: 5000 }, (_, i) => rect(`r${i}`, i % 100 * 10, Math.floor(i / 100) * 10, { groupIds: i % 3 ? ["g"] : [] }));
  let best = Infinity;
  for (let run = 0; run < 3; run++) {
    const t0 = performance.now();
    areaIds(els);
    outerGroupId(els);
    regionLink("area", { drawingUid: D, elements: els, selection: els });
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < budget(50), `took ${best}ms`);
});
