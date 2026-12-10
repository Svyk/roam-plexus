import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { importElements } from "../src/model/import-scene.js";
import { MAX_IMAGE_BYTES } from "../src/model/api-tools.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 10, 10), ...extra });
const image = (id, fileId, x = 0) => ({ ...baseElement(id, "image", x, 0, 10, 10), fileId, status: "saved" });
const scene = (elements, files = {}) => JSON.stringify({ type: "excalidraw", version: 2, elements, files });
const ids = () => { let n = 0; return () => `n${++n}`; };
const png = "data:image/png;base64,AAAA";

test("importElements: a clean file passes through with the same count and fresh ids", () => {
  const made = importElements(scene([rect("a"), rect("b", 30), rect("c", 60, 0, { link: "https://example.com" })]), { newId: ids() });
  assert.equal(made.elements.length, 3);
  assert.deepEqual(made.elements.map((e) => e.id), ["n1", "n2", "n3"]);
  assert.equal(made.elements[2].link, "https://example.com");
  assert.equal(made.dropped, 0);
});

test("importElements: an unsafe link is cleared and a page link is kept", () => {
  const made = importElements(scene([rect("a", 0, 0, { link: "javascript:alert(1)" }), rect("b", 30, 0, { link: "[[Some page]]" })]), { newId: ids() });
  assert.equal(made.elements[0].link, null);
  assert.equal(made.elements[1].link, "[[Some page]]");
});

test("importElements: elements with a missing type or non-finite geometry are dropped and counted", () => {
  const bad = [rect("x", 0, 0, { width: "wide" }), { ...rect("y"), x: "left" }, { ...rect("z"), type: undefined }, null, rect("ok")];
  const made = importElements(scene(bad), { newId: ids() });
  assert.deepEqual(made.elements.length, 1);
  assert.equal(made.dropped, 3);
});

test("importElements: own __proto__, constructor and prototype keys are not copied from an element", () => {
  const text = scene([rect("a")]).replace('"type":"rectangle"', '"type":"rectangle","__proto__":{"polluted":true},"constructor":"x","prototype":"y"');
  assert.ok(text.includes('"__proto__"'));
  const made = importElements(text, { newId: ids() });
  const el = made.elements[0];
  assert.equal(Object.hasOwn(el, "__proto__"), false);
  assert.equal(Object.hasOwn(el, "constructor"), false);
  assert.equal(Object.hasOwn(el, "prototype"), false);
  assert.equal(Object.getPrototypeOf(el), Object.prototype);
  assert.equal(el.polluted, undefined);
});

test("importElements: a files entry named __proto__ is ignored", () => {
  const text = `{"type":"excalidraw","version":2,"elements":${JSON.stringify([image("i", "__proto__")])},"files":{"__proto__":{"dataURL":"${png}","mimeType":"image/png"}}}`;
  const made = importElements(text, { newId: ids() });
  assert.deepEqual(made.files, []);
});

test("importElements: only image data URLs within the size cap are kept", () => {
  const els = [image("i1", "f1"), image("i2", "f2", 30), image("i3", "f3", 60), image("i4", "f4", 90)];
  const huge = `data:image/png;base64,${"A".repeat(Math.ceil(((MAX_IMAGE_BYTES + 3) * 4) / 3 / 4) * 4)}`;
  const files = {
    f1: { id: "f1", dataURL: png, mimeType: "image/png" },
    f2: { id: "f2", dataURL: "https://example.com/a.png", mimeType: "image/png" },
    f3: { id: "f3", dataURL: "data:text/html;base64,AAAA", mimeType: "text/html" },
    f4: { id: "f4", dataURL: huge, mimeType: "image/png" },
  };
  const made = importElements(scene(els, files), { newId: ids() });
  assert.deepEqual(made.files.map((f) => f.id), ["f1"]);
  assert.equal(made.elements.filter((e) => e.type === "image").length, 4);
  assert.equal(made.skipped, 0);
});

test("importElements: an image with no file entry at all is still skipped", () => {
  const made = importElements(scene([image("i1", "f1"), rect("r", 30)]), { newId: ids() });
  assert.equal(made.elements.length, 1);
  assert.equal(made.skipped, 1);
});
