import assert from "node:assert/strict";
import test from "node:test";

import { openCaptureForm } from "../src/view/capture-form.js";
import { pageItem } from "../src/model/page-search.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const ROWS = [pageItem({ uid: "pbob00001", title: "Bob" }), pageItem({ uid: "12-11-2026", title: "December 11th, 2026", daily: true })];

function open(opts = {}) {
  const doc = new FakeDoc();
  const submitted = [];
  const closed = [];
  const queries = [];
  let restored = 0;
  const handle = openCaptureForm({
    doc,
    zIndex: 777,
    rowsFor: (q) => { queries.push(q); return opts.rowsFor ? opts.rowsFor(q) : { items: ROWS, pending: false, error: "" }; },
    onSubmit: (v) => { submitted.push(v); return opts.onSubmit?.(v); },
    onClose: (s) => closed.push(s),
    restoreFocus: () => { restored += 1; },
    ...opts.props,
  });
  const root = doc.body.children[0];
  const q = (cls) => root.findAll(cls)[0] ?? null;
  return {
    doc, handle, root, submitted, closed, queries, restored: () => restored,
    target: q("plexus-capture-target"), rel: q("plexus-capture-relation"), title: q("plexus-capture-title"),
    rows: () => root.findAll("plexus-capture-row"), kinds: () => root.findAll("plexus-capture-kind"),
    chips: () => root.findAll("plexus-capture-chip"), error: q("plexus-form-error"), status: q("plexus-capture-status"),
  };
}
const key = (target, k, extra = {}) => fire(target, "keydown", { key: k, ...extra });

test("builds the dialog with four fields, page rows with icons, and focuses Target when there is no last target", () => {
  const s = open();
  assert.ok(s.root.className.includes("plexus-capture"));
  assert.equal(s.root.style.zIndex, "777");
  assert.equal(s.root.getAttribute("role"), "dialog");
  assert.equal(s.rows().length, 2);
  assert.ok(s.rows()[0].className.includes("is-active"));
  assert.ok(s.rows()[0].findAll("plexus-capture-icon")[0].innerHTML.includes("<svg"));
  assert.equal(s.rows()[0].findAll("plexus-capture-name")[0].textContent, "Bob");
  assert.equal(s.rows()[1].findAll("plexus-capture-meta")[0].textContent, "Daily page");
  assert.equal(s.doc.activeElement, s.target);
  assert.deepEqual(s.kinds().map((k) => k.getAttribute("aria-checked")), ["true", "false"]);
  s.handle.close();
});

test("with a last target the Title box gets focus and Enter captures there at once", async () => {
  const last = ROWS[0];
  const s = open({ props: { last, kind: "outline", relation: "idea", relations: ["idea", "meeting"], title: "" } });
  assert.equal(s.target.value, "Bob");
  assert.equal(s.doc.activeElement, s.title);
  assert.equal(s.rel.value, "idea");
  assert.deepEqual(s.chips().map((c) => c.textContent), ["idea", "meeting"]);
  s.title.value = "Plan";
  key(s.title, "Enter");
  await tick();
  assert.deepEqual(s.submitted, [{ target: last, kind: "outline", relation: "idea", title: "Plan" }]);
  assert.deepEqual(s.closed, [true]);
  assert.equal(s.restored(), 0);
  assert.equal(s.root.parentNode, null);
});

test("typing searches, arrows move the active row, Enter picks it and moves to Title, a second Enter submits", async () => {
  const s = open();
  s.target.value = "dec";
  fire(s.target, "input");
  assert.equal(s.queries.at(-1), "dec");
  key(s.target, "ArrowDown");
  assert.ok(s.rows()[1].className.includes("is-active"));
  key(s.target, "ArrowDown");
  assert.ok(s.rows()[0].className.includes("is-active"));
  key(s.target, "ArrowUp");
  key(s.target, "Enter");
  assert.equal(s.target.value, "December 11th, 2026");
  assert.equal(s.doc.activeElement, s.title);
  assert.equal(s.submitted.length, 0);
  key(s.title, "Enter");
  await tick();
  assert.equal(s.submitted[0].target.title, "December 11th, 2026");
});

test("clicking a row picks it; chips fill the relation; kind buttons, Alt+2 and arrows switch the kind", () => {
  const s = open({ props: { relations: ["meeting"] } });
  fire(s.rows()[1].findAll("plexus-capture-name")[0], "click");
  assert.equal(s.target.value, "December 11th, 2026");
  fire(s.chips()[0], "click");
  assert.equal(s.rel.value, "meeting");
  fire(s.kinds()[1], "click");
  assert.deepEqual(s.kinds().map((k) => k.getAttribute("aria-checked")), ["false", "true"]);
  key(s.title, "1", { altKey: true, code: "Digit1" });
  assert.equal(s.handle.values().kind, "visual");
  key(s.title, "2", { altKey: true, code: "Digit2" });
  assert.equal(s.handle.values().kind, "outline");
  key(s.kinds()[1], "ArrowLeft");
  assert.equal(s.handle.values().kind, "visual");
  s.handle.close();
});

test("submit without a page asks for one; a typed query with rows takes the active row on Ctrl+Enter", async () => {
  const s = open({ rowsFor: (q) => ({ items: q ? ROWS : [], pending: false, error: "" }) });
  key(s.title, "Enter");
  await tick();
  assert.equal(s.submitted.length, 0);
  assert.equal(s.error.textContent, "Pick a target page");
  s.target.value = "bo";
  fire(s.target, "input");
  key(s.title, "Enter", { ctrlKey: true });
  await tick();
  assert.equal(s.submitted[0].target.title, "Bob");
});

test("a failed capture shows the message and keeps the form open", async () => {
  const s = open({ props: { last: ROWS[0] }, onSubmit: async () => { throw new Error("Could not open the page's drawing"); } });
  key(s.title, "Enter");
  await tick();
  await tick();
  assert.equal(s.error.textContent, "Could not open the page's drawing");
  assert.ok(s.handle.isOpen());
  s.handle.close();
});

test("pending search shows Searching…; refresh re-reads the rows; an error shows its text", () => {
  let mode = "pending";
  const s = open({ rowsFor: () => (mode === "pending" ? { items: [], pending: true } : mode === "error" ? { items: [], error: "Strata could not search." } : { items: ROWS }) });
  assert.equal(s.status.textContent, "Searching…");
  mode = "done";
  s.handle.refresh();
  assert.equal(s.rows().length, 2);
  assert.equal(s.status.textContent, "");
  mode = "error";
  s.handle.refresh();
  assert.equal(s.status.textContent, "Strata could not search.");
  s.handle.close();
});

test("keys never leave the form; Escape closes, removes every listener and gives focus back", () => {
  const s = open();
  let outside = 0;
  s.doc.body.addEventListener("keydown", () => { outside += 1; });
  s.doc.body.addEventListener("input", () => { outside += 1; });
  key(s.title, "a");
  fire(s.target, "input");
  key(s.root, "x");
  assert.equal(outside, 0);
  key(s.title, "Escape");
  assert.deepEqual(s.closed, [false]);
  assert.equal(s.restored(), 1);
  assert.equal(countListeners(s.root), 0);
  assert.equal(s.root.parentNode, null);
});

test("user text is never written as markup; opening a second form closes the first", () => {
  const evil = pageItem({ uid: "pevil0001", title: "<img src=x onerror=alert(1)>" });
  const s = open({ rowsFor: () => ({ items: [evil] }) });
  const name = s.rows()[0].findAll("plexus-capture-name")[0];
  assert.equal(name.textContent, "<img src=x onerror=alert(1)>");
  assert.equal(name.innerHTML, "");
  const again = openCaptureForm({ doc: s.doc });
  assert.equal(s.handle.isOpen(), false);
  again.close();
});
