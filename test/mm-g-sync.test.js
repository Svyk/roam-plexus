import test from "node:test";
import assert from "node:assert/strict";
import { reconcile, applyOps, makeSizer, nodeId, mmOf, decoId, badgeId, EMBED_W, EMBED_H } from "../src/model/mmsync.js";
import { xlinkId, xlabelId } from "../src/model/mm-cross.js";
import { decoFileId } from "../src/model/mm-deco.js";

const sizes = makeSizer((s, fs) => s.length * fs * 0.5);
const mk = (spec) => {
  const [uid, kids = [], open = true, string] = spec;
  return { uid, string: string ?? `text ${uid}`, open, children: kids.map(mk) };
};
const T = () => mk(["rootuid01", [["aaaaaaaa1", [["aaaaaaaa2"]]], ["bbbbbbbb1"]]]);
const build = (tree, elements = [], extra = {}) => applyOps(elements, reconcile({ elements, tree, sizes, layout: "right", ...extra }));
const live = (els) => els.filter((e) => !e.isDeleted);
const get = (els, id) => live(els).find((e) => e.id === id);
const withRootMM = (els, root, patch) => els.map((e) => (e.id === nodeId(root, root) || e.id === `pmm-${root}-${root}` || mmOf(e)?.root === true
  ? { ...e, customData: { ...e.customData, plexus: { ...e.customData?.plexus, mm: { ...mmOf(e), ...patch } } } } : e));
const rootEl = (els, root) => live(els).find((e) => mmOf(e)?.uid === root && mmOf(e)?.root);
const setMM = (els, id, patch) => els.map((e) => (e.id === id ? { ...e, customData: { ...e.customData, plexus: { ...e.customData?.plexus, mm: { ...mmOf(e), ...patch } } } } : e));

test("a cross-link draws a dashed arrow bound to both nodes with a wrapped label", () => {
  const base = build(T());
  const rid = rootEl(base, "rootuid01").id;
  const els = build(T(), setMM(base, rid, { links: [{ id: "lnk001", from: "aaaaaaaa2", to: "bbbbbbbb1", label: "this label is rather long and wraps" }] }));
  const arrow = get(els, xlinkId("rootuid01", "lnk001"));
  assert.ok(arrow);
  assert.equal(arrow.strokeStyle, "dashed");
  assert.equal(arrow.startBinding.elementId, nodeId("rootuid01", "aaaaaaaa2"));
  assert.equal(arrow.endBinding.elementId, nodeId("rootuid01", "bbbbbbbb1"));
  for (const uid of ["aaaaaaaa2", "bbbbbbbb1"]) assert.ok(get(els, nodeId("rootuid01", uid)).boundElements.some((b) => b.id === arrow.id), uid);
  const label = get(els, xlabelId("rootuid01", "lnk001"));
  assert.ok(label);
  for (const line of label.text.split("\n")) assert.ok(line.length <= 24, line);
  assert.equal(mmOf(label).xlabel, "lnk001");
});

test("folding a node hides the link, unfolding brings it back, and the stored link stays", () => {
  const base = build(T());
  const rid = rootEl(base, "rootuid01").id;
  const linked = build(T(), setMM(base, rid, { links: [{ id: "lnk001", from: "aaaaaaaa2", to: "bbbbbbbb1", label: "x" }] }));
  const folded = build(mk(["rootuid01", [["aaaaaaaa1", [["aaaaaaaa2"]], false], ["bbbbbbbb1"]]]), linked);
  assert.equal(get(folded, xlinkId("rootuid01", "lnk001")), undefined);
  assert.equal(get(folded, xlabelId("rootuid01", "lnk001")), undefined);
  assert.equal(mmOf(rootEl(folded, "rootuid01")).links.length, 1);
  const back = build(T(), folded);
  assert.ok(get(back, xlinkId("rootuid01", "lnk001")));
});

test("a link to a node that no longer exists is pruned from the root marker", () => {
  const base = build(T());
  const rid = rootEl(base, "rootuid01").id;
  const els = build(T(), setMM(base, rid, { links: [{ id: "lnk001", from: "aaaaaaaa2", to: "gonegone1" }] }));
  assert.equal(get(els, xlinkId("rootuid01", "lnk001")), undefined);
  assert.equal(mmOf(rootEl(els, "rootuid01")).links, undefined);
});

test("a link moves with its nodes after a relayout", () => {
  const base = build(T());
  const rid = rootEl(base, "rootuid01").id;
  const a = build(T(), setMM(base, rid, { links: [{ id: "lnk001", from: "aaaaaaaa2", to: "bbbbbbbb1" }] }));
  const longer = mk(["rootuid01", [["aaaaaaaa1", [["aaaaaaaa2"], ["cccccccc1"], ["cccccccc2"]]], ["bbbbbbbb1"]]]);
  const b = build(longer, a);
  const n = get(b, nodeId("rootuid01", "bbbbbbbb1"));
  const arrow = get(b, xlinkId("rootuid01", "lnk001"));
  const end = [arrow.x + arrow.points.at(-1)[0], arrow.y + arrow.points.at(-1)[1]];
  assert.ok(end[0] >= n.x - 12 && end[0] <= n.x + n.width + 12);
  assert.ok(end[1] >= n.y - 12 && end[1] <= n.y + n.height + 12);
});

test("an icon decoration adds an image, an emoji adds text, both widen the node and go away on removal", () => {
  const base = build(T());
  const nid = nodeId("rootuid01", "aaaaaaaa1");
  const plain = get(base, nid);
  const withIcon = build(T(), setMM(base, nid, { deco: { k: "icon", v: "star" } }));
  const icon = get(withIcon, decoId("rootuid01", "aaaaaaaa1", "icon"));
  assert.ok(icon);
  assert.equal(icon.type, "image");
  assert.equal(icon.fileId, decoFileId("star"));
  assert.ok(get(withIcon, nid).width > plain.width);
  const emoji = build(T(), setMM(withIcon, nid, { deco: { k: "emoji", v: "\u{1F600}" } }));
  assert.equal(get(emoji, decoId("rootuid01", "aaaaaaaa1", "icon")), undefined);
  assert.equal(get(emoji, decoId("rootuid01", "aaaaaaaa1", "emoji")).text, "\u{1F600}");
  const gone = build(T(), setMM(emoji, nid, { deco: undefined }));
  assert.equal(get(gone, decoId("rootuid01", "aaaaaaaa1", "emoji")), undefined);
  assert.equal(get(gone, nid).width, plain.width);
});

test("a folded-away node loses its decoration element", () => {
  const base = build(T());
  const nid = nodeId("rootuid01", "aaaaaaaa2");
  const dec = build(T(), setMM(base, nid, { deco: { k: "emoji", v: "\u{1F600}" } }));
  assert.ok(get(dec, decoId("rootuid01", "aaaaaaaa2", "emoji")));
  const folded = build(mk(["rootuid01", [["aaaaaaaa1", [["aaaaaaaa2"]], false], ["bbbbbbbb1"]]]), dec);
  assert.equal(get(folded, decoId("rootuid01", "aaaaaaaa2", "emoji")), undefined);
});

test("a task node with a date and priority gets a badge, and the drawn text hides them", () => {
  const tree = mk(["rootuid01", [["aaaaaaaa1", [], true, "{{[[TODO]]}} Do it [[December 12th, 2026]] #[[priority/high]]"]]]);
  const els = build(tree, [], { textOf: undefined });
  const badge = get(els, badgeId("rootuid01", "aaaaaaaa1"));
  assert.ok(badge);
  assert.match(badge.text, /Dec 12/);
});

test("embed flip sets the embed key and the card size, and flipping back removes it", () => {
  const tree = mk(["rootuid01", [["aaaaaaaa1", [], true, "((abcdefghi))"], ["bbbbbbbb1"]]]);
  const base = build(tree);
  const nid = nodeId("rootuid01", "aaaaaaaa1");
  const on = build(tree, setMM(base, nid, { embed: true }));
  const el = get(on, nid);
  assert.equal(el.customData.plexus.embed, "((abcdefghi))");
  assert.equal(el.width, EMBED_W);
  assert.equal(el.height, EMBED_H);
  const off = build(tree, setMM(on, nid, { embed: false }));
  assert.equal(get(off, nid).customData?.plexus?.embed, undefined);
  assert.equal(mmOf(get(build(tree, off), nid)).embed, undefined);
  const plainText = build(mk(["rootuid01", [["aaaaaaaa1", [], true, "no ref here"]]]), setMM(build(mk(["rootuid01", [["aaaaaaaa1", [], true, "no ref here"]]])), nid, { embed: true }));
  assert.equal(get(plainText, nid).customData?.plexus?.embed, undefined);
});

test("auto layout off keeps a moved node where it is; Rearrange puts it back", () => {
  const base = build(T());
  const rid = rootEl(base, "rootuid01").id;
  const nid = nodeId("rootuid01", "bbbbbbbb1");
  const home = get(base, nid);
  const moved = base.map((e) => (e.id === nid ? { ...e, x: e.x + 123, y: e.y + 77 } : e));
  const off = build(T(), setMM(moved, rid, { auto: false }));
  assert.equal(get(off, nid).x, home.x + 123);
  assert.equal(get(off, nid).y, home.y + 77);
  const re = build(T(), off, { rearrange: true });
  assert.equal(get(re, nid).x, home.x);
  assert.equal(get(re, nid).y, home.y);
  const on = build(T(), moved);
  assert.equal(get(on, nid).x, home.x);
});

test("new nodes pick up a carried look and decoration", () => {
  const base = build(T());
  const bigger = mk(["rootuid01", [["aaaaaaaa1", [["aaaaaaaa2"]]], ["bbbbbbbb1"], ["newnode01"]]]);
  const els = build(bigger, base, { carry: { newnode01: { textColor: "#112233", border: "thick", deco: { k: "emoji", v: "\u{1F600}" } } } });
  const el = get(els, nodeId("rootuid01", "newnode01"));
  assert.ok(el);
  assert.equal(mmOf(el).border, "thick");
  assert.equal(mmOf(el).deco.v, "\u{1F600}");
  assert.ok(get(els, decoId("rootuid01", "newnode01", "emoji")));
});
