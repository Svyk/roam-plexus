import assert from "node:assert/strict";
import test from "node:test";

import {
  annotateAttrString, annotateFileId, annotateImageElement, annotatedIndexOf, annotationFor, annotationsOf, badgeFor, imageAt,
  imageIndexIn, imagesIn, readMetaChildren,
} from "../src/model/annotate-tools.js";

const DRAWING = "{{[[excalidraw]]}}";

test("attribute string is 1-based, plain, and reads back to the 0-based index", () => {
  assert.equal(annotateAttrString(0), "Annotated image:: 1");
  assert.equal(annotateAttrString(2), "Annotated image:: 3");
  assert.equal(annotatedIndexOf("Annotated image:: 3"), 2);
  assert.equal(annotatedIndexOf("  annotated image::1  "), 0);
  assert.equal(annotatedIndexOf("Annotated image:: [[x]]"), null);
  assert.equal(annotatedIndexOf("Annotated image:: 0"), null);
  assert.equal(annotatedIndexOf("Name:: x"), null);
  assert.equal(annotatedIndexOf(null), null);
  assert.ok(!/\[\[|\(\(|#/.test(annotateAttrString(4)));
  assert.equal(annotateAttrString(-3), "Annotated image:: 1");
  assert.equal(annotateAttrString(NaN), "Annotated image:: 1");
});

test("imageAt and imagesIn skip images inside code and honour the index", () => {
  const s = "see ![a](https://x/1.png) and `![no](https://x/2.png)` then ![b](https://x/3.png)";
  assert.deepEqual(imagesIn(s).map((i) => i.url), ["https://x/1.png", "https://x/3.png"]);
  assert.equal(imageAt(s, 1).url, "https://x/3.png");
  assert.equal(imageAt(s, 1).alt, "b");
  assert.equal(imageAt(s, 5), null);
  assert.equal(imageAt("no image", 0), null);
  assert.equal(imageAt(undefined, 0), null);
  assert.equal(imageAt(s, -4).url, "https://x/1.png");
});

test("annotationsOf finds the drawing children that carry the attribute, sorted by image", () => {
  const children = [
    { uid: "d2", string: DRAWING },
    { uid: "text", string: "a note" },
    { uid: "d1", string: DRAWING },
    { uid: "d3", string: DRAWING },
  ];
  const meta = { d2: [{ uid: "m", string: "Annotated image:: 2" }], d1: [{ uid: "m", string: "Annotated image:: 1" }], d3: [{ uid: "m", string: "Name:: other" }], text: [{ string: "Annotated image:: 1" }] };
  const list = annotationsOf(children, (uid) => meta[uid]);
  assert.deepEqual(list, [{ uid: "d1", index: 0 }, { uid: "d2", index: 1 }]);
  assert.deepEqual(annotationFor(list, 1), { uid: "d2", index: 1 });
  assert.equal(annotationFor(list, 7), null);
  assert.equal(annotationFor(null, 0), null);
  assert.deepEqual(badgeFor(list, 0), { uid: "d1", index: 0, label: "Annotated" });
  assert.equal(badgeFor(list, 3), null);
});

test("annotationsOf survives a throwing reader, empty input and a missing reader result", () => {
  assert.deepEqual(annotationsOf([{ uid: "d", string: DRAWING }], () => { throw new Error("x"); }), []);
  assert.deepEqual(annotationsOf([{ uid: "d", string: DRAWING }], () => undefined), []);
  assert.deepEqual(annotationsOf(null, () => []), []);
  assert.deepEqual(annotationsOf([null, {}], () => []), []);
});

test("readMetaChildren reads the children of the first roam/meta:: child only", () => {
  const tree = {
    d: { children: [{ uid: "a", string: "Name:: x" }, { uid: "m", string: "roam/meta::" }] },
    m: { children: [{ uid: "r", string: "Annotated image:: 1" }] },
  };
  assert.deepEqual(readMetaChildren((u) => tree[u], "d"), [{ uid: "r", string: "Annotated image:: 1" }]);
  assert.deepEqual(readMetaChildren((u) => ({ children: [] }), "d"), []);
  assert.deepEqual(readMetaChildren(() => null, "d"), []);
});

test("annotateImageElement is locked, at the origin, natural size, with the upload url", () => {
  const el = annotateImageElement({ url: "https://f/x.png", fileId: "f1", width: 640.4, height: 480, id: "e1", source: { blockUid: "b", index: 1 } });
  assert.equal(el.type, "image");
  assert.equal(el.id, "e1");
  assert.equal(el.locked, true);
  assert.equal(el.x, 0);
  assert.equal(el.y, 0);
  assert.equal(el.width, 640);
  assert.equal(el.height, 480);
  assert.equal(el.fileId, "f1");
  assert.equal(el.customData.firebaseUrl, "https://f/x.png");
  assert.deepEqual(el.customData.plexus.annotateSource, { blockUid: "b", index: 1 });
  assert.equal(el.frameId, null);
  for (const key of ["x", "y", "width", "height"]) assert.ok(Number.isFinite(el[key]));
});

test("annotateImageElement refuses bad input", () => {
  const ok = { url: "u", fileId: "f", width: 10, height: 10, id: "i" };
  assert.ok(annotateImageElement(ok));
  for (const bad of [{ width: 0 }, { height: -1 }, { width: NaN }, { url: "" }, { fileId: "" }, { id: "" }, { width: Infinity }]) {
    assert.equal(annotateImageElement({ ...ok, ...bad }), null, JSON.stringify(bad));
  }
});

test("annotateFileId is stable per block and image index and never empty", () => {
  assert.equal(annotateFileId("abc_DEF-12", 0), "plxaabcDEF120");
  assert.equal(annotateFileId("abc_DEF-12", 2), "plxaabcDEF122");
  assert.equal(annotateFileId("abc_DEF-12", 0), annotateFileId("abc_DEF-12", 0));
  assert.equal(annotateFileId("", 0), null);
  assert.equal(annotateFileId("---", 0), null);
});

test("imageIndexIn finds the node among a block's images", () => {
  const a = {};
  const b = {};
  assert.equal(imageIndexIn([a, b], b), 1);
  assert.equal(imageIndexIn([a], b), null);
  assert.equal(imageIndexIn(null, a), null);
});
