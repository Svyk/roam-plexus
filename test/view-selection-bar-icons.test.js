import assert from "node:assert/strict";
import test from "node:test";

import { createSelectionBar } from "../src/view/selection-bar.js";
import { FakeEl, click } from "./sbar-world.js";

class PrependEl extends FakeEl {
  prepend(node) { node.parent = this; this.children.unshift(node); }
}
const doc = (Kind = FakeEl) => ({ createElement: (tag) => new Kind(tag) });
const action = (id, label, extra = {}) => ({ id, label, title: `${label} title`, run() {}, ...extra });

test("a mapped command shows its icon before the label; textContent stays the label", () => {
  const bar = createSelectionBar({ doc: doc(PrependEl), actions: [action("pack.connectors.elbow", "Elbow")] });
  const [button] = bar.root.children;
  assert.equal(button.textContent, "Elbow");
  assert.equal(button.children.length, 1);
  assert.ok(button.children[0].classes.has("plexus-sbar-icon"));
  assert.match(button.children[0].innerHTML, /^<svg/);
  assert.equal(button.attrs.title, "Elbow title");
  assert.equal(button.attrs["aria-label"], undefined);
  bar.remove();
});

test("a command without an icon keeps a plain text button", () => {
  const bar = createSelectionBar({ doc: doc(), actions: [action("c.unknown", "Whatever")] });
  const [button] = bar.root.children;
  assert.equal(button.textContent, "Whatever");
  assert.equal(button.children.length, 0);
  bar.remove();
});

test("a label at the 14 character limit gives an icon-only button that keeps the full name for the tooltip and screen readers", () => {
  const bar = createSelectionBar({ doc: doc(), actions: [action("pack.connectors.cycleHeads", "Change arrowhd")] });
  const [button] = bar.root.children;
  assert.equal(button.textContent, "");
  assert.equal(button.attrs["aria-label"], "Change arrowhd");
  assert.equal(button.attrs.title, "Change arrowhd title");
  assert.equal(button.children.length, 1);
  bar.remove();
});

test("a turned icon carries its transform", () => {
  const bar = createSelectionBar({ doc: doc(), actions: [action("pack.align.right", "Align right")] });
  assert.equal(bar.root.children[0].children[0].style.transform, "scaleX(-1)");
  bar.remove();
});

test("the More button is icon only, has its tooltip and still calls onMore", () => {
  let more = 0;
  const bar = createSelectionBar({ doc: doc(), actions: [], onMore: () => { more += 1; } });
  const [button] = bar.root.children;
  assert.ok(button.classes.has("plexus-sbar-more"));
  assert.equal(button.textContent, "");
  assert.equal(button.attrs.title, "More commands for this selection");
  assert.equal(button.attrs["aria-label"], "More");
  assert.match(button.children[0].innerHTML, /^<svg/);
  click(button);
  assert.equal(more, 1);
  bar.remove();
});

test("update() redraws the buttons with their icons", () => {
  const bar = createSelectionBar({ doc: doc(), actions: [] });
  bar.update([action("pack.links.link-page", "Link page"), action("c.other", "Other")]);
  assert.deepEqual(bar.root.children.map((b) => b.textContent), ["Link page", "Other", ""]);
  assert.deepEqual(bar.root.children.map((b) => b.children.length), [1, 0, 1]);
  bar.remove();
});
