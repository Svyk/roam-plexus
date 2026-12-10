import assert from "node:assert/strict";
import test from "node:test";

import { closeResourceInfo, openResourceInfo } from "../src/view/resource-info.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const info = (extra = {}) => ({
  title: "Plan",
  rows: [{ label: "Name", value: "Plan" }, { label: "Page", value: "Garden", link: { title: "Garden", uid: "pg1" } }, { label: "Elements", value: "3" }],
  open: true,
  reference: "((abc123xyz))",
  ...extra,
});

function setup(extra = {}, infoExtra = {}) {
  const doc = new FakeDoc();
  const anchor = doc.createElement("div");
  doc.body.append(anchor);
  const calls = { pages: [], opens: [], copies: [], closes: 0 };
  const handle = openResourceInfo({
    doc, anchor, info: info(infoExtra), zIndex: 77,
    onOpenPage: (link, o) => calls.pages.push([link, o]),
    onOpen: (o) => calls.opens.push(o),
    onCopy: (t) => calls.copies.push(t),
    onClose: () => { calls.closes += 1; },
    ...extra,
  });
  return { doc, anchor, calls, handle };
}
const find = (handle, cls) => handle.el.findAll(cls);

test("the popover shows every row, a page link for a row that has one, and the two actions", () => {
  const { handle, doc } = setup();
  assert.equal(handle.el.style.zIndex, "77");
  assert.equal(handle.el.attrs.role, "dialog");
  assert.deepEqual(find(handle, "plexus-ri-label").map((n) => n.textContent), ["Name", "Page", "Elements"]);
  assert.deepEqual(find(handle, "plexus-ri-value").map((n) => n.textContent), ["Plan", "3"]);
  assert.equal(find(handle, "plexus-ri-link")[0].textContent, "Garden");
  assert.deepEqual(find(handle, "plexus-ri-act").map((n) => n.textContent), ["Open", "Copy reference"]);
  assert.ok(doc.body.children.includes(handle.el));
  handle.close();
});

test("a link opens the page, Shift opens it in the sidebar; the popover stays open", () => {
  const { handle, calls } = setup();
  const link = find(handle, "plexus-ri-link")[0];
  fire(link, "click", {});
  fire(link, "click", { shiftKey: true });
  assert.deepEqual(calls.pages.map(([l, o]) => [l.title, o.sidebar]), [["Garden", false], ["Garden", true]]);
  assert.equal(handle.isOpen(), true);
  handle.close();
});

test("Open runs once and closes; Copy reference copies the reference and stays open", () => {
  const { handle, calls } = setup();
  const [open, copy] = find(handle, "plexus-ri-act");
  fire(copy, "click", {});
  assert.deepEqual(calls.copies, ["((abc123xyz))"]);
  assert.equal(handle.isOpen(), true);
  fire(open, "click", { shiftKey: true });
  assert.deepEqual(calls.opens, [{ sidebar: true }]);
  assert.equal(handle.isOpen(), false);
  assert.equal(calls.closes, 1);
});

test("without Open or a reference those actions are not drawn, and with neither there is no action row", () => {
  const a = setup({}, { open: false });
  assert.deepEqual(find(a.handle, "plexus-ri-act").map((n) => n.textContent), ["Copy reference"]);
  a.handle.close();
  const b = setup({}, { open: false, reference: null });
  assert.equal(find(b.handle, "plexus-ri-actions").length, 0);
  b.handle.close();
});

test("Escape closes and tells the caller; keys never leave the popover", () => {
  const { handle, calls, doc } = setup();
  let leaked = 0;
  doc.body.addEventListener("keydown", () => { leaked += 1; });
  doc.body.addEventListener("keyup", () => { leaked += 1; });
  const open = find(handle, "plexus-ri-act")[0];
  fire(open, "keyup", { key: "i" });
  fire(open, "keydown", { key: "x" });
  assert.equal(leaked, 0);
  assert.equal(handle.isOpen(), true);
  const e = fire(open, "keydown", { key: "Escape" });
  assert.equal(e.defaultPrevented, true);
  assert.equal(handle.isOpen(), false);
  assert.equal(calls.closes, 1);
  assert.equal(doc.body.children.includes(handle.el), false);
});

test("a press outside closes it, a press inside or on the anchor does not", () => {
  const { handle, doc, anchor, calls } = setup();
  fire(find(handle, "plexus-ri-title")[0], "pointerdown", {});
  fire(anchor, "pointerdown", {});
  assert.equal(handle.isOpen(), true);
  fire(doc.body, "pointerdown", {});
  assert.equal(handle.isOpen(), false);
  assert.equal(calls.closes, 1);
});

test("only one popover is open at a time and closing leaves no listener behind", () => {
  const { handle, doc } = setup();
  const before = countListeners(doc);
  const second = openResourceInfo({ doc, anchor: null, info: info() });
  assert.equal(handle.isOpen(), false);
  assert.equal(second.isOpen(), true);
  closeResourceInfo();
  assert.equal(second.isOpen(), false);
  assert.ok(before > 0);
  assert.equal(countListeners(doc), 0);
  assert.equal(doc.body.children.filter((c) => c.className.includes("plexus-ri")).length, 0);
});

test("a missing document or info returns null and writes nothing", () => {
  assert.equal(openResourceInfo({ doc: null, info: info() }), null);
  assert.equal(openResourceInfo({ doc: new FakeDoc() }), null);
});

test("the popover is placed under the anchor inside the window", () => {
  const doc = new FakeDoc();
  doc.defaultView = { innerWidth: 400, innerHeight: 600 };
  const anchor = doc.createElement("div");
  anchor.getBoundingClientRect = () => ({ left: 380, bottom: 100, width: 20 });
  doc.body.append(anchor);
  const handle = openResourceInfo({ doc, anchor, info: info() });
  assert.equal(handle.el.style.left, `${400 - 288 - 8}px`);
  assert.equal(handle.el.style.top, "104px");
  handle.close();
});
