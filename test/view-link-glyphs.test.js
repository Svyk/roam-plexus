import assert from "node:assert/strict";
import test from "node:test";

import { createGlyphLayer } from "../src/view/link-glyphs.js";
import { FakeEl, click, pointer } from "./sbar-world.js";

function fakeDoc() {
  const body = new FakeEl("body");
  return { body, createElement: (tag) => new FakeEl(tag) };
}
const AREA = { left: 40, top: 30, width: 1000, height: 800 };

test("the layer is not on the page until it has marks, and clear takes it off", () => {
  const doc = fakeDoc();
  const layer = createGlyphLayer({ doc });
  assert.equal(doc.body.children.length, 0);
  layer.update(AREA, [{ id: "a", kind: "page", left: 10, top: 20 }]);
  assert.equal(doc.body.children.length, 1);
  assert.equal(layer.root.className, "plexus-portal plexus-linkmarks");
  assert.equal(layer.root.style.zIndex, "100001");
  layer.clear();
  assert.equal(doc.body.children.length, 0);
  assert.equal(layer.count(), 0);
  assert.equal(layer.mounted(), false);
});

test("marks sit at their spots inside the area box and follow a change", () => {
  const doc = fakeDoc();
  const layer = createGlyphLayer({ doc });
  layer.update(AREA, [{ id: "a", kind: "page", left: 10.4, top: 20.6 }, { id: "b", kind: "url", left: 300, top: 5 }]);
  assert.deepEqual([layer.root.style.left, layer.root.style.top, layer.root.style.width, layer.root.style.height], ["40px", "30px", "1000px", "800px"]);
  const [a, b] = layer.root.children;
  assert.equal(a.style.transform, "translate(10px, 21px)");
  assert.equal(b.style.transform, "translate(300px, 5px)");
  assert.match(a.className, /plexus-linkmark--page/);
  assert.match(b.className, /plexus-linkmark--url/);
  assert.match(a.innerHTML, /<svg/);
  assert.equal(a.attrs.tabindex, "-1");
  assert.equal(a.title, "Open page (Shift: sidebar)");
  assert.equal(b.title, "Open web address");
  layer.update({ ...AREA, left: 50 }, [{ id: "a", kind: "block", left: 99, top: 20 }]);
  assert.equal(layer.root.children.length, 1);
  assert.equal(layer.root.children[0], a);
  assert.equal(a.style.transform, "translate(99px, 20px)");
  assert.match(a.className, /plexus-linkmark--block/);
  assert.equal(layer.root.style.left, "50px");
  assert.equal(b.removed, true);
});

test("a click opens the mark's link, Shift asks for the sidebar, and the canvas does not see the press", () => {
  const doc = fakeDoc();
  const opened = [];
  const layer = createGlyphLayer({ doc, onOpen: (id, opts) => opened.push([id, opts]) });
  layer.update(AREA, [{ id: "a", kind: "page", left: 0, top: 0 }]);
  const [node] = layer.root.children;
  const press = pointer(node, "pointerdown");
  assert.equal(press.defaultPrevented, false);
  assert.equal(pointer(node, "mousedown").defaultPrevented, true);
  const plain = click(node);
  assert.equal(plain.defaultPrevented, true);
  click(node, { shiftKey: true });
  assert.deepEqual(opened, [["a", { sidebar: false }], ["a", { sidebar: true }]]);
});

test("a failing open handler does not escape", () => {
  const doc = fakeDoc();
  const layer = createGlyphLayer({ doc, onOpen: () => { throw new Error("boom"); } });
  layer.update(AREA, [{ id: "a", kind: "page", left: 0, top: 0 }]);
  const warn = console.warn;
  console.warn = () => {};
  try { assert.doesNotThrow(() => click(layer.root.children[0])); } finally { console.warn = warn; }
});

test("setHidden and dispose", () => {
  const doc = fakeDoc();
  const layer = createGlyphLayer({ doc });
  layer.update(AREA, [{ id: "a", kind: "page", left: 0, top: 0 }]);
  layer.setHidden(true);
  assert.equal(layer.root.style.display, "none");
  layer.setHidden(false);
  assert.equal(layer.root.style.display, "");
  layer.dispose();
  assert.equal(doc.body.children.length, 0);
  layer.update(AREA, [{ id: "a", kind: "page", left: 0, top: 0 }]);
  assert.equal(doc.body.children.length, 0);
});
