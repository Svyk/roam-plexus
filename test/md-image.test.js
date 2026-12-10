import assert from "node:assert/strict";
import test from "node:test";

import {
  clampedWidth, isMdImage, mdCustomData, mdImagesIn, mdMeta, mdTreePattern, readMdTree, readStyle, readWidth, refUids,
  refreshPatch, treeHash,
} from "../src/model/md-image.js";

const raw = (uid, string, children = [], extra = {}) => ({ ":block/uid": uid, ":block/string": string, ":block/children": children, ...extra });

test("mdTreePattern nests children to the depth asked", () => {
  assert.equal(mdTreePattern(0), "[:block/uid :block/string :block/heading :block/order :node/title]");
  assert.equal((mdTreePattern(3).match(/:block\/children/g) ?? []).length, 3);
});

test("readMdTree orders children, reads headings and turns a page into a heading", () => {
  const tree = readMdTree(raw("r", "root", [raw("b", "two", [], { ":block/order": 1 }), raw("a", "one", [], { ":block/order": 0, ":block/heading": 2 })]));
  assert.deepEqual(tree.children.map((c) => [c.uid, c.heading]), [["a", 2], ["b", 0]]);
  const page = readMdTree({ ":block/uid": "p", ":node/title": "My page" });
  assert.deepEqual([page.string, page.heading, page.page], ["My page", 1, true]);
  assert.equal(readMdTree(null), null);
  assert.equal(readMdTree({ ":block/string": "x" }), null);
});

test("refUids finds distinct refs in order with a cap", () => {
  const tree = { string: "((aaa)) ((bbb)) ((aaa))", children: [{ string: "((ccc))", children: [] }] };
  assert.deepEqual(refUids(tree), ["aaa", "bbb", "ccc"]);
  assert.deepEqual(refUids(tree, 2), ["aaa", "bbb"]);
  assert.deepEqual(refUids(null), []);
});

test("treeHash changes with text, structure and referenced text only", () => {
  const t = (s, kids = []) => ({ string: s, heading: 0, children: kids });
  const a = treeHash(t("x", [t("y")]));
  assert.equal(a, treeHash(t("x", [t("y")])));
  assert.notEqual(a, treeHash(t("x", [t("z")])));
  assert.notEqual(a, treeHash(t("x y")));
  assert.notEqual(treeHash(t("x"), new Map([["r", "1"]])), treeHash(t("x"), new Map([["r", "2"]])));
  assert.match(a, /^[0-9a-f]{8}$/);
});

test("isMdImage, mdMeta and mdImagesIn", () => {
  const md = { id: "m", type: "image", customData: { plexusMd: { uid: "abc123def" } } };
  assert.equal(isMdImage(md), true);
  assert.equal(isMdImage({ ...md, isDeleted: true }), false);
  assert.equal(isMdImage({ ...md, type: "rectangle" }), false);
  assert.equal(isMdImage({ ...md, customData: { plexusMd: { uid: "bad uid" } } }), false);
  assert.equal(mdMeta({}), null);
  assert.deepEqual(mdImagesIn([md, { id: "x", type: "image" }, null]).map((e) => e.id), ["m"]);
  assert.deepEqual(mdImagesIn(undefined), []);
});

test("readWidth, readStyle and clampedWidth", () => {
  assert.equal(readWidth("640"), 640);
  assert.equal(readWidth(199), null);
  assert.equal(readWidth("x"), null);
  assert.equal(readWidth(""), null);
  assert.equal(readStyle("card"), "card");
  assert.equal(readStyle("weird"), "plain");
  assert.equal(clampedWidth(9999), 2000);
  assert.equal(clampedWidth("nope"), 500);
});

test("refreshPatch keeps the user's width, follows the render's height and keeps other custom data", () => {
  const el = { id: "m", width: 250, height: 50, customData: { keep: 1, plexusMd: { uid: "u", hash: "old" } } };
  const render = { width: 500, height: 200 };
  const patch = refreshPatch(el, { fileId: "f2", render, uid: "u", hash: "new", style: "card" });
  assert.deepEqual([patch.width, patch.height, patch.fileId], [250, 100, "f2"]);
  assert.deepEqual(patch.customData, { keep: 1, plexusMd: { uid: "u", hash: "new", width: 500, style: "card" } });
  const one = refreshPatch(el, { fileId: "f3", render, uid: "u", hash: "new", style: "plain", oneToOne: true });
  assert.deepEqual([one.width, one.height], [500, 200]);
  assert.equal(el.customData.plexusMd.hash, "old");
  const zero = refreshPatch({ ...el, width: 0 }, { fileId: "f", render, uid: "u", hash: "h", style: "plain" });
  assert.ok(Number.isFinite(zero.height) && zero.width === 500);
  assert.deepEqual(mdCustomData(null, { uid: "u", hash: "h", width: 1, style: "plain" }), { plexusMd: { uid: "u", hash: "h", width: 1, style: "plain" } });
  const uploaded = { customData: { firebaseUrl: "https://x/a.png", keep: 1 } };
  assert.deepEqual(mdCustomData(uploaded, { uid: "u", hash: "h", width: 1, style: "plain" }), { keep: 1, plexusMd: { uid: "u", hash: "h", width: 1, style: "plain" } });
  assert.equal(uploaded.customData.firebaseUrl, "https://x/a.png");
});
