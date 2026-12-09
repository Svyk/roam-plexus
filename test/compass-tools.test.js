import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import {
  areConnected, arrowLabelChange, attributeChild, capNodes, cardIndex, chainElements, neighbourElements, singleCard, firstRef, isWritableRelation, neighbourNodes, refOfElement, relationEnds,
  relationNames, relationStringsFor, resolveElementRef, singleNodePayload, subgraphPayload, trailEntries, uidOfRef,
} from "../src/model/compass-tools.js";

const rect = (id, x, extra = {}) => ({ ...baseElement(id, "rectangle", x, 0, 100, 50), ...extra });
const anchor = (id, x, ref) => rect(id, x, { customData: { plexus: { embed: ref } } });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 40, 20), text: t, originalText: t, containerId: null, ...extra });
const arrow = (id, from, to, extra = {}) => ({
  ...baseElement(id, "arrow", 0, 0, 100, 0), points: [[0, 0], [100, 0]],
  startBinding: { elementId: from, focus: 0, gap: 4 }, endBinding: { elementId: to, focus: 0, gap: 4 }, ...extra,
});
const finite = (els) => els.every((e) => [e.x, e.y, e.width, e.height].every(Number.isFinite));

test("refOfElement reads an embed anchor, a link, and a text that is one reference", () => {
  assert.deepEqual(refOfElement(anchor("a", 0, "((abcdefghi))")), { kind: "block", uid: "abcdefghi", ref: "((abcdefghi))" });
  assert.equal(refOfElement(rect("b", 0, { link: "[[Alpha]]" })).title, "Alpha");
  assert.equal(refOfElement(text("c", "[[Beta]]")).title, "Beta");
  assert.equal(refOfElement(text("d", "see [[Beta]] now")), null);
  assert.equal(refOfElement(rect("e", 0, { link: "https://x.y" })), null);
  assert.equal(refOfElement(anchor("f", 0, "plexus:today")), null);
  assert.equal(refOfElement(rect("g", 0, { link: "[[X]]", isDeleted: true })), null);
  assert.equal(refOfElement(null), null);
});

test("resolveElementRef falls back to bound text and to the container", () => {
  const box = rect("box", 0, { boundElements: [{ id: "t", type: "text" }] });
  const t = text("t", "[[Gamma]]", { containerId: "box" });
  assert.equal(resolveElementRef(box, [box, t]).title, "Gamma");
  assert.equal(resolveElementRef(t, [box, t]).title, "Gamma");
  const linked = rect("l", 0, { link: "[[Delta]]", boundElements: [{ id: "t2", type: "text" }] });
  const label = text("t2", "plain", { containerId: "l" });
  assert.equal(resolveElementRef(label, [linked, label]).title, "Delta");
  assert.equal(resolveElementRef(rect("n", 0), []), null);
});

test("firstRef takes the first selected element that resolves, uidOfRef resolves pages through the lookup", () => {
  const a = rect("a", 0);
  const b = anchor("b", 0, "[[Page]]");
  const hit = firstRef([a, b], [a, b]);
  assert.equal(hit.el, b);
  assert.equal(uidOfRef(hit.ref, (t) => (t === "Page" ? "pageuid01" : null)), "pageuid01");
  assert.equal(uidOfRef(hit.ref, () => { throw new Error("x"); }), null);
  assert.equal(uidOfRef(hit.ref), null);
  assert.equal(uidOfRef({ kind: "block", uid: "abcdefghi" }), "abcdefghi");
  assert.equal(firstRef([], []), null);
});

const hood = {
  center: { uid: "c0000000a", kind: "page", title: "Centre" },
  nodes: [
    { uid: "p0000000a", kind: "page", title: "Mum", role: "parent", zone: "north", evidence: [] },
    { uid: "k0000000a", title: "Kid", role: "child", zone: "south", evidence: [] },
    { uid: "f0000000a", title: "Pal", role: "friend", zone: "west", evidence: [] },
    { uid: "h0000000a", title: "Foe", role: "challenger", zone: "east", evidence: [] },
    { uid: "s0000000a", title: "Sib", role: "sibling", zone: "siblings", evidence: [{ kind: "link" }] },
    { uid: "c0000000a", title: "Self", role: "friend", zone: "west", evidence: [] },
    { uid: "p0000000a", title: "Dup", role: "parent", zone: "north", evidence: [] },
    { uid: "", title: "No uid", role: "parent", zone: "north" },
    { uid: "t0000000a", title: "  ", role: "parent", zone: "north" },
  ],
};

test("neighbourNodes drops the centre, duplicates and rows without uid or title, and filters by role", () => {
  assert.equal(neighbourNodes(hood).length, 5);
  assert.deepEqual(neighbourNodes(hood, "parent").map((n) => n.title), ["Mum"]);
  assert.deepEqual(neighbourNodes(hood, "child").map((n) => n.title), ["Kid"]);
  assert.deepEqual(neighbourNodes(hood, "friend").map((n) => n.title), ["Pal"]);
  assert.deepEqual(neighbourNodes(hood, "challenger").map((n) => n.title), ["Foe"]);
  assert.deepEqual(neighbourNodes(hood, "linked").map((n) => n.title), ["Sib"]);
  assert.deepEqual(neighbourNodes(hood, "nope"), []);
  assert.deepEqual(neighbourNodes(null), []);
  assert.deepEqual(neighbourNodes({ center: { uid: "x" }, nodes: "bad" }), []);
});

test("subgraphPayload mirrors Compass Send to drawing and caps the neighbours", () => {
  const { payload, added, left } = subgraphPayload(hood);
  assert.equal(added, 5);
  assert.equal(left, 0);
  assert.equal(payload.mode, "plain");
  assert.equal(payload.nodes[0].kind, hood.center.kind);
  assert.deepEqual(payload.nodes[0], { uid: "c0000000a", kind: hood.center.kind, title: "Centre", zone: "center" });
  assert.equal(payload.nodes.length, 6);
  assert.deepEqual(payload.edges[0], { source: "c0000000a", target: "p0000000a" });
  const many = { center: hood.center, nodes: Array.from({ length: 40 }, (_, i) => ({ uid: `n${String(i).padStart(8, "0")}`, title: `N${i}`, role: "friend", zone: "west" })) };
  const capped = subgraphPayload(many);
  assert.equal(capped.added, 24);
  assert.equal(capped.left, 16);
  assert.equal(capped.payload.nodes.length, 25);
  const none = subgraphPayload({ center: hood.center, nodes: [] });
  assert.equal(none.added, 0);
});

test("singleNodePayload needs a title", () => {
  assert.deepEqual(singleNodePayload({ uid: "u", kind: "page", title: "T" }), { nodes: [{ uid: "u", kind: "page", title: "T", zone: "center" }], edges: [], mode: "plain" });
  assert.equal(singleNodePayload({ uid: "u", title: " " }), null);
  assert.equal(singleNodePayload(null), null);
});

test("trailEntries keeps oldest-first order, drops repeats and keeps the newest 20", () => {
  const rows = [{ uid: "a", title: "A" }, { uid: "a", title: "A" }, { uid: "b", title: "", kind: "block" }, { title: "no uid" }, null];
  assert.deepEqual(trailEntries(rows), [{ uid: "a", title: "A", kind: "page" }, { uid: "b", title: "b", kind: "block" }]);
  const long = Array.from({ length: 30 }, (_, i) => ({ uid: `u${i}`, title: `T${i}` }));
  const cut = trailEntries(long);
  assert.equal(cut.length, 20);
  assert.equal(cut[0].uid, "u10");
  assert.equal(cut[19].uid, "u29");
  assert.deepEqual(trailEntries("x"), []);
});

test("chainElements builds a left-to-right chain with bound text and bound arrows", () => {
  const entries = [{ uid: "a", title: "One", kind: "page" }, { uid: "b", title: "Two\nlines", kind: "block" }, { uid: "c", title: "Three", kind: "page" }];
  let n = 0;
  const input = JSON.stringify(entries);
  const els = chainElements(entries, { origin: { x: 500, y: 200 }, measure: (t, s) => t.length * s * 0.5, newId: () => `id${n++}` });
  assert.equal(JSON.stringify(entries), input);
  assert.equal(els.length, 3 * 2 + 2);
  assert.ok(finite(els));
  const rects = els.filter((e) => e.type === "rectangle");
  const arrows = els.filter((e) => e.type === "arrow");
  assert.equal(rects.length, 3);
  assert.equal(arrows.length, 2);
  assert.ok(rects[0].x < rects[1].x && rects[1].x < rects[2].x);
  assert.equal(rects[0].link, "[[One]]");
  assert.equal(rects[1].link, "((b))");
  const left = rects[0].x;
  const right = rects[2].x + rects[2].width;
  assert.ok(Math.abs((left + right) / 2 - 500) < 1);
  for (const a of arrows) {
    assert.deepEqual(a.points[0], [0, 0]);
    assert.ok(a.width >= 0 && a.points[1][0] === a.width);
    const from = rects.find((r) => r.id === a.startBinding.elementId);
    const to = rects.find((r) => r.id === a.endBinding.elementId);
    assert.ok(from && to);
    assert.ok(from.boundElements.some((b) => b.id === a.id));
    assert.ok(to.boundElements.some((b) => b.id === a.id));
  }
  const t = els.find((e) => e.type === "text" && e.text.includes("lines"));
  assert.equal(t.containerId, rects[1].id);
  assert.equal(new Set(els.map((e) => e.id)).size, els.length);
});

test("chainElements handles one entry, empty input and a broken measure", () => {
  assert.deepEqual(chainElements([]), []);
  assert.deepEqual(chainElements(null), []);
  const one = chainElements([{ uid: "a", title: "Solo", kind: "page" }], { measure: () => NaN });
  assert.equal(one.length, 2);
  assert.ok(finite(one));
  const odd = chainElements([{ uid: "a", title: "A" }, { uid: "b", title: "B" }], { origin: { x: NaN, y: NaN } });
  assert.ok(finite(odd));
});

test("relationNames lists the attribute names of every role once and skips protected or invalid ones", () => {
  const ontology = {
    roles: { parent: ["Parent", "BT_attrDue", "bad::name"], child: ["Child", "parent"], friend: ["Related to"] },
    pairs: [["Parent", "Child"], ["Mentor", "Mentee"]],
  };
  const names = relationNames(ontology);
  assert.deepEqual(names.map((n) => n.id), ["Parent", "Child", "Related to", "Mentor", "Mentee"]);
  assert.equal(names[0].label, "Parent (parent)");
  assert.equal(names[3].label, "Mentor");
  assert.deepEqual(relationNames(null), []);
  assert.deepEqual(relationNames({ roles: null, pairs: "x" }), []);
  assert.equal(isWritableRelation("bt_attrProject"), false);
  assert.equal(isWritableRelation("[[x]]"), false);
  assert.equal(isWritableRelation(" "), false);
});

test("relationEnds takes the arrow direction, else left to right, and needs exactly two pages", () => {
  const a = anchor("a", 300, "[[Right]]");
  const b = anchor("b", 0, "[[Left]]");
  const ar = arrow("ar", "a", "b");
  const all = [a, b, ar];
  const viaArrow = relationEnds([ar], all);
  assert.equal(viaArrow.arrow, ar);
  assert.equal(viaArrow.from.ref.title, "Right");
  assert.equal(viaArrow.to.ref.title, "Left");
  const viaPair = relationEnds([a, b], all);
  assert.equal(viaPair.arrow, null);
  assert.equal(viaPair.from.ref.title, "Left");
  assert.equal(viaPair.to.ref.title, "Right");
  assert.equal(relationEnds([a], all), null);
  assert.equal(relationEnds([], all), null);
  assert.equal(relationEnds([a, b, anchor("c", 600, "[[Third]]")], [...all, anchor("c", 600, "[[Third]]")]), null);
  assert.equal(relationEnds([arrow("free", "x", "y")], all), null);
  const same = [anchor("s1", 0, "[[Same]]"), anchor("s2", 200, "[[Same]]")];
  assert.equal(relationEnds([arrow("sa", "s1", "s2")], [...same, arrow("sa", "s1", "s2")]), null);
});

test("relationEnds counts a card and its bound text once", () => {
  const box = rect("box", 0, { boundElements: [{ id: "t", type: "text" }] });
  const t = text("t", "[[Gamma]]", { containerId: "box" });
  const other = anchor("o", 400, "[[Omega]]");
  const ends = relationEnds([box, t, other], [box, t, other]);
  assert.equal(ends.from.ref.title, "Gamma");
  assert.equal(ends.to.ref.title, "Omega");
});

test("relationStringsFor and attributeChild read the pulled block", () => {
  const block = {
    string: "Source",
    children: [
      { uid: "attr00001", string: "Mentor::", children: [{ string: "((dest00001))" }] },
      { uid: "attr00002", string: "other::", children: [{ string: "((hidden001))" }] },
    ],
  };
  const strings = relationStringsFor(block, "mentor");
  assert.ok(strings.includes("((dest00001))"));
  assert.ok(!strings.includes("((hidden001))"));
  assert.equal(attributeChild(block, "mentor").uid, "attr00001");
  assert.equal(attributeChild(block, "none"), null);
  assert.deepEqual(relationStringsFor(null, "x"), []);
  assert.equal(attributeChild(null, "x"), null);
});

test("arrowLabelChange creates a bound text at the arrow midpoint", () => {
  const ar = arrow("ar", "a", "b", { x: 10, y: 20 });
  const before = JSON.stringify(ar);
  const out = arrowLabelChange([ar], ar, "Mentor", { measure: (t, s) => t.length * s * 0.5, newId: () => "lbl1" });
  assert.equal(JSON.stringify(ar), before);
  assert.equal(out.added.length, 1);
  const t = out.added[0];
  assert.equal(t.containerId, "ar");
  assert.equal(t.text, "Mentor");
  assert.ok(Math.abs(t.x + t.width / 2 - 60) < 1e-9);
  assert.ok(finite([t]));
  const changedArrow = out.changed.get("ar");
  assert.ok(changedArrow.version > ar.version);
  assert.ok(changedArrow.boundElements.some((b) => b.id === "lbl1" && b.type === "text"));
});

test("arrowLabelChange updates an existing bound text and refuses bad input", () => {
  const ar = arrow("ar", "a", "b", { boundElements: [{ id: "lt", type: "text" }] });
  const lt = text("lt", "old", { containerId: "ar" });
  const out = arrowLabelChange([ar, lt], ar, "Parent");
  assert.equal(out.added.length, 0);
  const upd = out.changed.get("lt");
  assert.equal(upd.text, "Parent");
  assert.equal(upd.originalText, "Parent");
  assert.ok(upd.version > lt.version);
  assert.ok(finite([upd]));
  assert.equal(arrowLabelChange([ar], ar, "  "), null);
  assert.equal(arrowLabelChange([ar], rect("r", 0), "x"), null);
  assert.equal(arrowLabelChange([], null, "x"), null);
  const zero = { ...arrow("z", "a", "b"), points: [[0, 0]], width: 0 };
  assert.ok(finite(arrowLabelChange([zero], zero, "x", { measure: () => NaN }).added));
});

// ---- neighbourElements ----

const mk = (extra = {}) => {
  let n = 0;
  return { measure: (t, s) => t.length * s * 0.5, newId: () => `nb${n++}`, viewportCentre: { x: 1000, y: 500 }, ...extra };
};
const cardRect = (id, x, y, link, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), link, ...extra });
const nb = (title, zone, extra = {}) => ({ uid: `u${title}`.padEnd(9, "0").slice(0, 9), kind: "page", title, zone, label: "", ...extra });
const centreNode = { uid: "centre001", kind: "page", title: "Centre" };
const cardsOf = (els) => els.filter((el) => el.type === "rectangle");
const arrowsOf = (els) => els.filter((el) => el.type === "arrow");
const allFinite = (els) => els.every((el) => [el.x, el.y, el.width, el.height].every(Number.isFinite)
  && (el.points || []).every((p) => p.every(Number.isFinite)));
const boundBoth = (els) => {
  const byId = new Map(els.map((el) => [el.id, el]));
  for (const a of arrowsOf(els)) {
    for (const end of [a.startBinding, a.endBinding]) {
      const target = byId.get(end.elementId);
      assert.ok(target, "bound target exists");
      assert.ok((target.boundElements || []).some((b) => b.id === a.id && b.type === "arrow"), "target lists the arrow");
    }
  }
};

test("neighbours anchor on an existing centre card and reach it only through boundElements", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]");
  const input = JSON.stringify([centre]);
  const out = neighbourElements({ centre: { node: centreNode, el: centre }, nodes: [nb("Mum", "north"), nb("Kid", "south")], elements: [centre], ...mk() });
  assert.equal(JSON.stringify([centre]), input);
  assert.equal(out.counts.cards, 2);
  assert.equal(out.counts.arrows, 2);
  assert.equal(cardsOf(out.added).length, 2);
  assert.deepEqual([...out.changed.keys()], ["c"]);
  const next = out.changed.get("c");
  assert.equal(next.x, 0);
  assert.equal(next.boundElements.length, 2);
  assert.deepEqual(out.select, cardsOf(out.added).map((el) => el.id));
  boundBoth([next, ...out.added]);
  assert.ok(allFinite([...out.added, next]));
  const [mum, kid] = cardsOf(out.added);
  assert.equal(mum.link, "[[Mum]]");
  assert.ok(mum.y + mum.height <= -80 + 1e-9);
  assert.ok(kid.y >= 50 + 80 - 1e-9);
});

test("neighbours make the centre card at the viewport centre when it is absent", () => {
  const out = neighbourElements({ centre: { node: centreNode, el: null }, nodes: [nb("Mum", "north")], elements: [], ...mk() });
  const [first] = cardsOf(out.added);
  assert.equal(first.link, "[[Centre]]");
  assert.ok(Math.abs(first.x + first.width / 2 - 1000) < 1e-9);
  assert.ok(Math.abs(first.y + first.height / 2 - 500) < 1e-9);
  assert.equal(out.changed.size, 0);
  assert.equal(cardsOf(out.added).length, 2);
  assert.deepEqual(out.select, [cardsOf(out.added)[1].id]);
  boundBoth(out.added);
  assert.equal(first.boundElements.filter((b) => b.type === "arrow").length, 1);
});

test("centre already on the canvas with no el: reused, nothing added when neighbours are connected", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]");
  const mum = cardRect("m", 400, 0, "[[Mum]]");
  const kid = cardRect("k", 0, 300, "[[Kid]]");
  const els = [centre, mum, kid, arrow("a1", "c", "m"), arrow("a2", "c", "k")];
  const out = neighbourElements({ centre: { node: centreNode, el: null }, nodes: [nb("Mum", "north"), nb("Kid", "south")], elements: els, ...mk() });
  assert.equal(out.added.length, 0);
  assert.equal(out.changed.size, 0);
  assert.deepEqual(out.counts, { cards: 0, existing: 0, arrows: 0 });
});

test("centre already on the canvas with no el: a new neighbour is arrowed from the existing centre card", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]");
  const out = neighbourElements({ centre: { node: centreNode, el: null }, nodes: [nb("Mum", "north")], elements: [centre], ...mk() });
  assert.equal(cardsOf(out.added).length, 1);
  assert.equal(cardsOf(out.added)[0].link, "[[Mum]]");
  const [a] = arrowsOf(out.added);
  assert.equal(a.startBinding.elementId, "c");
  assert.ok(out.changed.has("c"));
});

test("a locked centre card found by link still counts as the centre", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]", { locked: true });
  const out = neighbourElements({ centre: { node: centreNode, el: null }, nodes: [nb("Mum", "north")], elements: [centre], ...mk() });
  assert.ok(!cardsOf(out.added).some((el) => el.link === "[[Centre]]"));
});

test("an existing neighbour gets an arrow, a second arrow is not added in either direction", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]");
  const mum = cardRect("m", 400, 0, "[[Mum]]");
  const base = { centre: { node: centreNode, el: centre }, nodes: [nb("Mum", "north")], ...mk() };
  const out = neighbourElements({ ...base, elements: [centre, mum] });
  assert.equal(out.counts.cards, 0);
  assert.equal(out.counts.existing, 1);
  assert.equal(out.counts.arrows, 1);
  assert.equal(cardsOf(out.added).length, 0);
  assert.ok(out.changed.has("c") && out.changed.has("m"));
  assert.deepEqual(out.select, ["c"]);
  for (const arrowEl of [arrow("x", "c", "m"), arrow("x", "m", "c")]) {
    const none = neighbourElements({ ...base, elements: [centre, mum, arrowEl] });
    assert.equal(none.added.length, 0);
    assert.equal(none.changed.size, 0);
  }
  const text = { ...baseElement("t", "text", 0, 0, 10, 10), text: "Mum", originalText: "Mum", containerId: "m" };
  const viaText = neighbourElements({ ...base, elements: [centre, mum, text, arrow("x", "c", "t")] });
  assert.equal(viaText.added.length, 0);
  const deleted = neighbourElements({ ...base, elements: [centre, mum, arrow("x", "c", "m", { isDeleted: true })] });
  assert.equal(deleted.counts.arrows, 1);
  const lockedMum = neighbourElements({ ...base, elements: [centre, { ...mum, locked: true }] });
  assert.equal(lockedMum.added.length, 0);
});

test("zones: north above, south below, west left, east right, siblings further right, centred rows", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]");
  const nodes = [nb("N1", "north"), nb("N2", "north"), nb("S1", "south"), nb("W1", "west"), nb("W2", "west"), nb("E1", "east"), nb("X1", "siblings"), nb("O1", "other")];
  const out = neighbourElements({ centre: { node: centreNode, el: centre }, nodes, elements: [centre], ...mk() });
  const by = (t) => cardsOf(out.added).find((el) => el.link === `[[${t}]]`);
  const [n1, n2, s1, w1, w2, e1, x1, o1] = ["N1", "N2", "S1", "W1", "W2", "E1", "X1", "O1"].map(by);
  assert.ok(n1.y + n1.height <= -80 + 1e-9 && n2.y === n1.y);
  assert.ok(Math.abs(n2.x - (n1.x + n1.width + 24)) < 1e-9);
  assert.ok(Math.abs((n1.x + n2.x + n2.width) / 2 - 50) < 1e-9);
  assert.ok(s1.y >= 50 + 80 - 1e-9);
  assert.ok(w1.x + w1.width <= -80 + 1e-9);
  assert.ok(Math.abs(w2.y - (w1.y + w1.height + 24)) < 1e-9);
  assert.ok(Math.abs((w1.y + w2.y + w2.height) / 2 - 25) < 1e-9);
  assert.ok(e1.x >= 100 + 80 - 1e-9);
  assert.ok(x1.x >= e1.x + e1.width + 80 - 1e-9);
  assert.equal(o1.x, x1.x);
  assert.ok(allFinite(out.added));
  assert.equal(n1.backgroundColor, "#d0ebff");
});

test("a group that lands on something is pushed outward in steps of 40 until clear", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]");
  const block = cardRect("blocker", -40, -200, null, { width: 300, height: 100 });
  const run = (elements) => cardsOf(neighbourElements({ centre: { node: centreNode, el: centre }, nodes: [nb("N1", "north")], elements, ...mk() }).added)[0];
  const n1 = run([centre, block]);
  assert.ok(n1.y + n1.height <= block.y + 1e-9 || n1.y >= block.y + block.height);
  assert.equal((-80 - n1.height - n1.y) % 40, 0);
  assert.ok(n1.y < -80 - n1.height);
  const hidden = run([centre, { ...block, isDeleted: true }]);
  assert.equal(hidden.y, -80 - hidden.height);
  const label = { ...baseElement("t", "text", 0, 0, 10, 10), text: "Centre", containerId: "c" };
  const free = run([centre, label, arrow("x", "c", "c")]);
  assert.equal(free.y, -80 - free.height);
});

test("a relation name becomes the arrow's bound label", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]");
  const out = neighbourElements({
    centre: { node: centreNode, el: centre }, nodes: [nb("Mum", "north", { label: "Parent" }), nb("Kid", "south")], elements: [centre], ...mk(),
  });
  const labelled = arrowsOf(out.added).filter((a) => (a.boundElements || []).some((b) => b.type === "text"));
  assert.equal(labelled.length, 1);
  const label = out.added.find((el) => el.type === "text" && el.containerId === labelled[0].id);
  assert.equal(label.text, "Parent");
  assert.ok(allFinite(out.added));
  boundBoth([out.changed.get("c"), ...out.added]);
});

test("block neighbours link with ((uid)); duplicates of the centre and untitled rows are skipped", () => {
  const centre = cardRect("c", 0, 0, "[[Centre]]");
  const out = neighbourElements({
    centre: { node: centreNode, el: centre },
    nodes: [{ uid: "blk000001", kind: "block", title: "A block", zone: "east" }, nb("Centre", "west"), { uid: "x", title: " ", zone: "west" }, null],
    elements: [centre], ...mk(),
  });
  assert.deepEqual(cardsOf(out.added).map((el) => el.link), ["((blk000001))"]);
});

test("no centre, no nodes and zero-size cards stay finite", () => {
  assert.equal(neighbourElements({}).added.length, 0);
  assert.equal(neighbourElements({ centre: { node: centreNode, el: cardRect("c", 0, 0, "[[Centre]]") }, nodes: [], elements: [], ...mk() }).added.length, 0);
  const flat = cardRect("c", 0, 0, "[[Centre]]", { width: 0, height: 0 });
  const out = neighbourElements({ centre: { node: centreNode, el: flat }, nodes: [nb("A", "west"), nb("B", "east")], elements: [flat], ...mk() });
  assert.ok(allFinite(out.added));
  assert.ok(allFinite([...out.changed.values()]));
});

test("capNodes keeps 24 and reports the rest; cardIndex and areConnected read refs and bindings", () => {
  const many = { center: { uid: "c" }, nodes: Array.from({ length: 31 }, (_, i) => ({ uid: `n${i}`, title: `N${i}`, role: "friend", zone: "west" })) };
  const capped = capNodes(many);
  assert.equal(capped.nodes.length, 24);
  assert.equal(capped.left, 7);
  const a = cardRect("a", 0, 0, "[[A]]");
  const b = cardRect("b", 0, 0, "((abcdefghi))");
  const t = { ...baseElement("t", "text", 0, 0, 10, 10), text: "A", originalText: "A", containerId: "a" };
  const index = cardIndex([a, b, t, cardRect("d", 0, 0, "[[Gone]]", { isDeleted: true })]);
  assert.deepEqual([...index.keys()].sort(), ["b:abcdefghi", "p:A"]);
  assert.equal(areConnected([a, b, t, arrow("x", "t", "b")], "a", "b"), true);
  assert.equal(areConnected([a, b, arrow("x", "a", "b", { isDeleted: true })], "a", "b"), false);
});

test("singleCard centres one linked card on a point", () => {
  const els = singleCard({ uid: "u", kind: "page", title: "Two\nlines" }, { x: 100, y: 100 }, mk());
  const [rect, txt] = els;
  assert.equal(rect.link, "[[Two\nlines]]");
  assert.ok(Math.abs(rect.x + rect.width / 2 - 100) < 1e-9);
  assert.equal(txt.containerId, rect.id);
  assert.ok(allFinite(els));
});
