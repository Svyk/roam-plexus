import test from "node:test";
import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import {
  MAX_LINKS, addLink, findLink, isLinkNote, linkGeometry, linkNoteString, newLinkId, parseLinkNote, relabelLink, removeLink,
  sanitizeLinks, wrapLabel, xlabelId, xlinkId,
} from "../src/model/mm-cross.js";
import {
  PRIORITIES, applyTaskMeta, formatRoamDate, parseRoamDate, parseTaskDate, splitTaskMeta, taskBadge, taskDisplayString, taskMeta,
} from "../src/model/mm-task.js";
import { BORDERS, DECO_EXTRA, carryFields, decoFileId, decoRect, iconByName, sanitizeDeco } from "../src/model/mm-deco.js";
import { CLIP_CAP, branchOutline, branchPayload, countNodes, parsePayload, payloadJson, sameOutline } from "../src/model/mm-clip.js";
import { editableText, isHiddenString, treeFromPull } from "../src/model/mindmap.js";
import { parseIndent } from "../src/model/mmextra.js";

// ---- cross-links ----

test("sanitizeLinks keeps well-formed links, drops the rest, and never writes undefined keys", () => {
  const out = sanitizeLinks([
    { id: "abc123", from: "aaaa", to: "bbbb", label: "  supports   this  ", note: "nnnnnnnnn" },
    { id: "abc123", from: "aaaa", to: "cccc" },
    { id: "bad id", from: "aaaa", to: "bbbb" },
    { id: "def456", from: "aaaa", to: "aaaa" },
    { id: "ghi789", from: "aaaa", to: "dddd", note: 5 },
    null, 7, "x",
  ]);
  assert.deepEqual(out, [
    { id: "abc123", from: "aaaa", to: "bbbb", label: "supports this", note: "nnnnnnnnn" },
    { id: "ghi789", from: "aaaa", to: "dddd" },
  ]);
  for (const l of out) for (const v of Object.values(l)) assert.notEqual(v, undefined);
  assert.deepEqual(sanitizeLinks(undefined), []);
  assert.deepEqual(sanitizeLinks("nope"), []);
});

test("sanitizeLinks caps the list", () => {
  const many = Array.from({ length: MAX_LINKS + 20 }, (_, i) => ({ id: `id${String(i).padStart(4, "0")}`, from: "aaaa", to: "bbbb" }));
  assert.equal(sanitizeLinks(many).length, MAX_LINKS);
});

test("addLink creates, updates a pair that is already linked, and refuses a node linked to itself", () => {
  const first = addLink([], { from: "aaaa", to: "bbbb", label: "why", note: "nnnnnnnnn", id: "abc123" });
  assert.equal(first.created, true);
  assert.deepEqual(first.links, [{ id: "abc123", from: "aaaa", to: "bbbb", label: "why", note: "nnnnnnnnn" }]);
  const again = addLink(first.links, { from: "bbbb", to: "aaaa", label: "because" });
  assert.equal(again.created, false);
  assert.equal(again.links.length, 1);
  assert.equal(again.links[0].label, "because");
  assert.equal(again.links[0].note, "nnnnnnnnn");
  assert.equal(addLink([], { from: "aaaa", to: "aaaa" }).error, "same");
  assert.equal(addLink([], { from: "", to: "bbbb" }).error, "missing");
  assert.equal(findLink(first.links, "bbbb", "aaaa").id, "abc123");
  assert.equal(findLink(first.links, "bbbb", "cccc"), null);
});

test("addLink stops at the cap", () => {
  let links = [];
  for (let i = 0; i < MAX_LINKS; i++) links = addLink(links, { from: `from${String(i).padStart(5, "0")}`, to: `to${String(i).padStart(7, "0")}`, id: `id${String(i).padStart(4, "0")}` }).links;
  assert.equal(links.length, MAX_LINKS);
  assert.equal(addLink(links, { from: "xxxx", to: "yyyy" }).error, "cap");
});

test("removeLink and relabelLink return new lists and leave the input alone", () => {
  const links = [{ id: "abc123", from: "aaaa", to: "bbbb", label: "one", note: "nnnnnnnnn" }, { id: "def456", from: "aaaa", to: "cccc" }];
  const snap = JSON.stringify(links);
  assert.deepEqual(removeLink(links, "abc123").map((l) => l.id), ["def456"]);
  const relabelled = relabelLink(links, "abc123", "two");
  assert.equal(relabelled[0].label, "two");
  assert.equal(relabelled[0].note, "nnnnnnnnn");
  assert.equal("label" in relabelLink(links, "abc123", "")[0], false);
  assert.equal(JSON.stringify(links), snap);
});

test("newLinkId makes six lowercase characters", () => {
  assert.match(newLinkId(), /^[a-z0-9]{6}$/);
  assert.equal(newLinkId(() => 0), "aaaaaa");
});

test("wrapLabel wraps at 24 characters and cuts a word that is longer", () => {
  const lines = wrapLabel("this label is rather long and wraps onto several lines");
  assert.ok(lines.length >= 3);
  for (const l of lines) assert.ok(l.length <= 24, l);
  assert.equal(lines.join(" "), "this label is rather long and wraps onto several lines");
  assert.deepEqual(wrapLabel("a".repeat(30)), ["a".repeat(24), "a".repeat(6)]);
  assert.deepEqual(wrapLabel("   "), []);
  assert.deepEqual(wrapLabel("short"), ["short"]);
  for (const l of wrapLabel("word ".repeat(40), 10)) assert.ok(l.length <= 10);
});

test("linkGeometry leaves each box on the line between the centres and bows to one side", () => {
  const a = { x: 0, y: 0, width: 100, height: 40 };
  const b = { x: 300, y: 0, width: 100, height: 40 };
  const g = linkGeometry(a, b);
  assert.ok(g.x > 100 && g.x < 110, `start ${g.x}`);
  assert.equal(g.points.length, 3);
  assert.deepEqual(g.points[0], [0, 0]);
  const end = g.points[2];
  assert.ok(g.x + end[0] < 300 && g.x + end[0] > 290);
  assert.ok(Math.abs(g.points[1][1]) > 10, "the middle point bows off the straight line");
  for (const v of [g.x, g.y, g.width, g.height, g.mid.x, g.mid.y, ...g.points.flat()]) assert.ok(Number.isFinite(v));
  const down = linkGeometry({ x: 0, y: 0, width: 100, height: 40 }, { x: 0, y: 300, width: 100, height: 40 });
  assert.ok(down.y > 40 && down.y < 50);
});

test("linkGeometry returns null for missing, non-finite or coincident rects and does not touch its input", () => {
  const a = Object.freeze({ x: 0, y: 0, width: 10, height: 10 });
  assert.equal(linkGeometry(a, a), null);
  assert.equal(linkGeometry(a, null), null);
  assert.equal(linkGeometry(a, { x: NaN, y: 0, width: 1, height: 1 }), null);
  assert.equal(linkGeometry({ x: 0, y: 0, width: 0, height: 0 }, { x: 50, y: 0, width: 0, height: 0 }).points.length, 3);
});

test("the link note is prose, never an attribute, and hidden from the drawn tree", () => {
  assert.equal(linkNoteString("abcdefghi", "supports"), "Linked to ((abcdefghi)): supports");
  assert.equal(linkNoteString("abcdefghi", ""), "Linked to ((abcdefghi))");
  assert.equal(linkNoteString("abcdefghi", "a:: b"), "Linked to ((abcdefghi)): a: b");
  assert.equal(isLinkNote("Linked to ((abcdefghi)): supports"), true);
  assert.equal(isLinkNote("Linked to ((abcdefghi))"), true);
  assert.equal(isLinkNote("Linked to somebody"), false);
  assert.equal(isLinkNote("((abcdefghi))"), false);
  assert.deepEqual(parseLinkNote("Linked to ((abcdefghi)): supports"), { to: "abcdefghi", label: "supports" });
  assert.deepEqual(parseLinkNote("Linked to ((abcdefghi))"), { to: "abcdefghi", label: "" });
  assert.equal(parseLinkNote("nope"), null);
  assert.equal(isHiddenString("Linked to ((abcdefghi)): x"), true);
  const pull = { ":block/uid": "root00001", ":block/string": "Root", ":block/children": [
    { ":block/uid": "kid000001", ":block/string": "Kid", ":block/order": 0 },
    { ":block/uid": "note00001", ":block/string": "Linked to ((kid000001)): x", ":block/order": 1 },
  ] };
  assert.deepEqual(treeFromPull(pull).children.map((c) => c.uid), ["kid000001"]);
});

test("link element ids sit under the map prefix and differ from node ids", () => {
  assert.equal(xlinkId("ROOT", "abc123"), "pmm-ROOT-lnk-abc123");
  assert.equal(xlabelId("ROOT", "abc123"), "pmm-ROOT-lnk-abc123-t");
});

test("5,000 link geometries finish quickly", () => {
  const rects = Array.from({ length: 5000 }, (_, i) => ({ x: (i % 70) * 160, y: Math.floor(i / 70) * 90, width: 120, height: 40 }));
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    let total = 0;
    for (let i = 1; i < rects.length; i++) total += linkGeometry(rects[i - 1], rects[i])?.width ?? 0;
    best = Math.min(best, performance.now() - t0);
    assert.ok(Number.isFinite(total));
  }
  assert.ok(best < budget(50), `${best.toFixed(1)} ms`);
});

// ---- task dates and priority ----

test("formatRoamDate and parseRoamDate round-trip and give ordinals", () => {
  assert.equal(formatRoamDate(new Date(2026, 11, 12)), "December 12th, 2026");
  assert.equal(formatRoamDate(new Date(2026, 0, 1)), "January 1st, 2026");
  assert.equal(formatRoamDate(new Date(2026, 0, 2)), "January 2nd, 2026");
  assert.equal(formatRoamDate(new Date(2026, 0, 3)), "January 3rd, 2026");
  assert.equal(formatRoamDate(new Date(2026, 0, 11)), "January 11th, 2026");
  assert.equal(formatRoamDate(new Date(2026, 0, 22)), "January 22nd, 2026");
  assert.equal(formatRoamDate(new Date("nope")), null);
  assert.equal(formatRoamDate(null), null);
  const d = parseRoamDate("December 12th, 2026");
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 11);
  assert.equal(d.getDate(), 12);
  assert.equal(parseRoamDate("Smarch 3rd, 2026"), null);
  assert.equal(parseRoamDate("February 31st, 2026"), null);
  assert.equal(parseRoamDate(""), null);
});

test("splitTaskMeta reads a trailing date link and priority tag in either order", () => {
  const a = splitTaskMeta("Write report [[December 12th, 2026]] #[[priority/high]]");
  assert.equal(a.body, "Write report");
  assert.equal(a.priority, "high");
  assert.equal(a.dateTitle, "December 12th, 2026");
  assert.equal(a.suffix, " [[December 12th, 2026]] #[[priority/high]]");
  const b = splitTaskMeta("Write report #[[priority/low]] [[December 12th, 2026]]");
  assert.equal(b.body, "Write report");
  assert.equal(b.priority, "low");
  assert.ok(b.date instanceof Date);
  const c = splitTaskMeta("Talk to [[Jane Doe]]");
  assert.equal(c.body, "Talk to [[Jane Doe]]");
  assert.equal(c.suffix, "");
  const d = splitTaskMeta("");
  assert.deepEqual([d.body, d.suffix, d.date, d.priority], ["", "", null, null]);
});

test("taskMeta is null for a node that is not a task", () => {
  assert.equal(taskMeta("plain"), null);
  const m = taskMeta("{{[[TODO]]}} Do it [[December 12th, 2026]]");
  assert.equal(m.state, "TODO");
  assert.equal(m.body, "Do it");
  assert.equal(m.priority, null);
});

test("applyTaskMeta writes the date link then the priority tag, keeps what is not asked for, and removes with null", () => {
  const day = new Date(2026, 11, 12);
  assert.equal(applyTaskMeta("{{[[TODO]]}} Do it", { date: day }), "{{[[TODO]]}} Do it [[December 12th, 2026]]");
  assert.equal(applyTaskMeta("{{[[TODO]]}} Do it", { date: day, priority: "high" }), "{{[[TODO]]}} Do it [[December 12th, 2026]] #[[priority/high]]");
  assert.equal(applyTaskMeta("{{[[TODO]]}} Do it [[December 12th, 2026]]", { priority: "low" }), "{{[[TODO]]}} Do it [[December 12th, 2026]] #[[priority/low]]");
  assert.equal(applyTaskMeta("{{[[DONE]]}} Do it [[December 12th, 2026]] #[[priority/low]]", { date: null }), "{{[[DONE]]}} Do it #[[priority/low]]");
  assert.equal(applyTaskMeta("{{[[TODO]]}} Do it [[December 12th, 2026]] #[[priority/low]]", { date: null, priority: null }), "{{[[TODO]]}} Do it");
  assert.equal(applyTaskMeta("plain", { date: day }), null);
  assert.equal(applyTaskMeta("{{[[TODO]]}} x", { priority: "urgent" }), null);
  assert.equal(applyTaskMeta("{{[[TODO]]}} x", { date: new Date("nope") }), null);
  assert.deepEqual([...PRIORITIES], ["high", "medium", "low"]);
});

test("taskDisplayString drops the date and priority from the label, taskBadge carries them", () => {
  const s = "{{[[TODO]]}} Do it [[December 12th, 2026]] #[[priority/high]]";
  assert.equal(taskDisplayString(s), "{{[[TODO]]}} Do it");
  assert.equal(taskDisplayString("{{[[TODO]]}} Do it"), "{{[[TODO]]}} Do it");
  assert.equal(taskDisplayString("plain"), "plain");
  const badge = taskBadge(s);
  assert.equal(badge.text, "● Dec 12");
  assert.equal(badge.color, "#e03131");
  assert.equal(taskBadge("{{[[TODO]]}} x [[December 12th, 2026]]").text, "Dec 12");
  assert.equal(taskBadge("{{[[TODO]]}} x #[[priority/low]]").text, "●");
  assert.equal(taskBadge("{{[[TODO]]}} x"), null);
  assert.equal(taskBadge("plain [[December 12th, 2026]]"), null);
});

test("editableText keeps the date and priority when the text of a task node is edited", () => {
  const node = { uid: "n1", string: "{{[[TODO]]}} Do it [[December 12th, 2026]] #[[priority/high]]", open: true, children: [] };
  assert.equal(editableText(node, "☐ Do it better"), "{{[[TODO]]}} Do it better [[December 12th, 2026]] #[[priority/high]]");
  assert.equal(editableText(node, "☐ Do it"), null);
  const plain = { uid: "n2", string: "{{[[TODO]]}} Do it", open: true, children: [] };
  assert.equal(editableText(plain, "☐ Done now"), "{{[[TODO]]}} Done now");
});

test("parseTaskDate reads ISO dates and words", () => {
  const now = new Date(2026, 11, 10);
  assert.equal(formatRoamDate(parseTaskDate("2026-12-25", now)), "December 25th, 2026");
  assert.equal(formatRoamDate(parseTaskDate("tomorrow", now)), "December 11th, 2026");
  assert.equal(formatRoamDate(parseTaskDate("dec 12", now)), "December 12th, 2026");
  assert.equal(parseTaskDate("2026-02-30", now), null);
  assert.equal(parseTaskDate("whenever", now), null);
  assert.equal(parseTaskDate("", now), null);
});

// ---- decorations ----

test("sanitizeDeco accepts a known icon or a short emoji only", () => {
  assert.deepEqual(sanitizeDeco({ k: "icon", v: "star" }), { k: "icon", v: "star" });
  assert.equal(sanitizeDeco({ k: "icon", v: "no-such-icon" }), null);
  assert.deepEqual(sanitizeDeco({ k: "emoji", v: "\u{1F600}" }), { k: "emoji", v: "\u{1F600}" });
  assert.equal(sanitizeDeco({ k: "emoji", v: "" }), null);
  assert.equal(sanitizeDeco({ k: "emoji", v: "a b" }), null);
  assert.equal(sanitizeDeco({ k: "emoji", v: "<img>" }), null);
  assert.equal(sanitizeDeco({ k: "emoji", v: "123456789" }), null);
  assert.equal(sanitizeDeco(null), null);
  assert.equal(sanitizeDeco("star"), null);
  assert.ok(iconByName("star"));
});

test("decoRect sits at the left of the node, centred top to bottom, and the file id is stable", () => {
  const r = decoRect({ x: 100, y: 50, width: 200, height: 40 });
  assert.equal(r.x, 104);
  assert.equal(r.y, 60);
  assert.equal(decoFileId("star"), decoFileId("star"));
  assert.notEqual(decoFileId("star"), decoFileId("heart"));
  assert.ok(DECO_EXTRA > 0);
  assert.ok(BORDERS.thick.strokeWidth > BORDERS.thin.strokeWidth);
});

test("carryFields keeps looks and decorations and drops everything else", () => {
  const out = carryFields({ textColor: "#112233", border: "thick", unboxed: true, boxFill: "#fff", deco: { k: "icon", v: "star" }, embed: true, pinned: true, layout: "right", uid: "x", map: "r" });
  assert.deepEqual(out, { textColor: "#112233", border: "thick", unboxed: true, boxFill: "#fff", deco: { k: "icon", v: "star" }, embed: true });
  assert.deepEqual(carryFields({ deco: { k: "icon", v: "zzz" } }), {});
  assert.deepEqual(carryFields(null), {});
});

// ---- subtree clipboard ----

const tree = () => ({
  uid: "r", string: "Root", open: true,
  children: [
    { uid: "a", string: "Alpha ((abcdefghi))", open: true, children: [{ uid: "a1", string: "Deep\nsecond line", open: false, children: [] }] },
    { uid: "b", string: "Beta [[Page]]", open: true, children: [] },
  ],
});

test("branchOutline writes an indented Roam outline and keeps block refs as written", () => {
  const out = branchOutline(tree());
  assert.equal(out.text, "- Root\n    - Alpha ((abcdefghi))\n        - Deep\n          second line\n    - Beta [[Page]]");
  assert.equal(out.count, 4);
  assert.equal(out.truncated, false);
  const parsed = parseIndent(out.text);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.tree.children[0].text, "Root");
  assert.equal(parsed.tree.children[0].children[0].text, "Alpha ((abcdefghi))");
});

test("branchOutline stops at the cap and says so", () => {
  const big = { uid: "r", string: "R", children: Array.from({ length: 300 }, (_, i) => ({ uid: `k${i}`, string: `k${i}`, children: [] })) };
  const out = branchOutline(big);
  assert.equal(out.count, CLIP_CAP);
  assert.equal(out.truncated, true);
  assert.equal(countNodes(big), 301);
});

test("branchPayload and parsePayload round-trip strings, fold state and carried looks", () => {
  const marks = { a: { textColor: "#112233", pinned: true, deco: { k: "emoji", v: "\u{1F600}" } } };
  const payload = branchPayload(tree(), (uid) => marks[uid]);
  assert.equal(payload.count, 4);
  assert.deepEqual(payload.tree.children[0].mm, { textColor: "#112233", deco: { k: "emoji", v: "\u{1F600}" } });
  assert.equal(payload.tree.children[0].children[0].open, false);
  const back = parsePayload(payloadJson(payload));
  assert.equal(back.count, 4);
  assert.equal(back.tree.children[0].children[0].string, "Deep\nsecond line");
  assert.equal(back.tree.children[0].mm.textColor, "#112233");
  assert.equal(back.tree.children[1].mm, undefined);
});

test("parsePayload refuses anything that is not ours and caps the node count", () => {
  assert.equal(parsePayload("not json"), null);
  assert.equal(parsePayload("{}"), null);
  assert.equal(parsePayload(JSON.stringify({ kind: "plexus-mindmap-branch", v: 2, tree: { string: "x" } })), null);
  assert.equal(parsePayload(JSON.stringify({ kind: "plexus-mindmap-branch", v: 1, tree: { string: 5 } })), null);
  const wide = { kind: "plexus-mindmap-branch", v: 1, tree: { string: "r", children: Array.from({ length: 500 }, (_, i) => ({ string: `k${i}` })) } };
  assert.equal(parsePayload(JSON.stringify(wide)).count, CLIP_CAP);
});

test("sameOutline ignores trailing whitespace only", () => {
  assert.equal(sameOutline("- a\n", "- a"), true);
  assert.equal(sameOutline("- a", "- b"), false);
  assert.equal(sameOutline(null, ""), true);
});

test("parseIndent drops a leading bullet", () => {
  const p = parseIndent("- One\n  - Two\n* Three");
  assert.deepEqual(p.tree.children.map((c) => c.text), ["One", "Three"]);
  assert.equal(p.tree.children[0].children[0].text, "Two");
});
