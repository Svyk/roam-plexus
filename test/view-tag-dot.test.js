import assert from "node:assert/strict";
import test from "node:test";

import { createTagDot, dotText } from "../src/view/tag-dot.js";
import { FakeDoc } from "./helpers-fake-dom.js";

test("the dot appears at a point, hides, and is gone after dispose", () => {
  const doc = new FakeDoc();
  const dot = createTagDot(doc);
  assert.equal(doc.body.children.length, 0);
  dot.show({ x: 10.4, y: 20.6 }, "a, b");
  const node = dot.node();
  assert.equal(node.style.left, "10px");
  assert.equal(node.style.top, "21px");
  assert.equal(node.findAll("plexus-tagdot-label")[0].textContent, "a, b");
  assert.equal(dot.isShown(), true);
  dot.hide();
  assert.equal(dot.isShown(), false);
  dot.show({ x: NaN, y: 1 }, "x");
  assert.equal(dot.isShown(), false);
  dot.dispose();
  assert.equal(doc.body.children.length, 0);
});

test("dotText joins a few tags and counts the rest", () => {
  assert.equal(dotText(["a", "b"]), "a, b");
  assert.equal(dotText(["a", "b", "c", "d", "e", "f"]), "a, b, c, d +2");
  assert.equal(dotText([]), "");
});
