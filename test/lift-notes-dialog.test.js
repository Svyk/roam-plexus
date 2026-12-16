import assert from "node:assert/strict";
import test from "node:test";

import { makeDom } from "./viewer-dom.js";
import { openLiftDialog } from "../src/view/lift-dialog.js";

const walk = (n, fn) => { fn(n); for (const c of n.children ?? []) walk(c, fn); };
const all = (root, pred) => { const out = []; walk(root, (n) => { if (pred(n)) out.push(n); }); return out; };
const find = (root, pred) => all(root, pred)[0] ?? null;
const ev = (type, extra = {}) => ({ type, target: { tag: "input" }, stopped: false, prevented: false, stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...extra });
const colonCheck = (label) => (String(label).includes(":") ? `Label “${label}” has a colon` : "");

function open(over = {}) {
  const dom = makeDom();
  const log = { changes: [], applied: [] };
  const dlg = openLiftDialog({
    doc: dom.doc, photo: { url: "blob:x", width: 1000, height: 800 }, delay: 0, checkLabel: colonCheck,
    onChange: (v, r) => log.changes.push([r, v]), onApply: (v) => { log.applied.push(v); }, ...over,
  });
  return { dlg, log };
}
const NOTES = [{ text: "Arches carry load", id: "n1", links: [{ mark: "h1", words: "Highlight (arrow)", label: "about", on: true }, { mark: "h2", words: "Underline (line)", label: "supports", on: true }] }];
const labels = (dlg) => all(dlg.el, (n) => String(n.className ?? "").includes("plexus-lift-link-label"));
const ticks = (dlg) => all(dlg.el, (n) => String(n.className ?? "").includes("plexus-lift-link-on"));
const hints = (dlg) => all(dlg.el, (n) => String(n.className ?? "").includes("plexus-lift-link-hint"));
const errors = (dlg) => all(dlg.el, (n) => String(n.className ?? "").includes("plexus-lift-link-bad"));
const applyBtn = (dlg) => find(dlg.el, (n) => n.tag === "button" && n.textContent === "Apply");

test("each note lists its links: a keep tick, what it points at, a label field, and values() carries them by note id", () => {
  const { dlg } = open();
  dlg.setView({ canApply: true, notes: NOTES });
  assert.equal(all(dlg.el, (n) => n.attrs?.["data-link"]).length, 2);
  assert.ok(find(dlg.el, (n) => n.textContent === "→ Highlight (arrow)"));
  assert.deepEqual(labels(dlg).map((n) => n.value), ["about", "supports"]);
  assert.deepEqual(dlg.values().links, { n1: [{ mark: "h1", on: true, label: "about" }, { mark: "h2", on: true, label: "supports" }] });
  dlg.close();
});

test("a label the core refuses shows why under it and keeps Apply off until it is fixed; an unticked link is not checked", () => {
  const { dlg, log } = open();
  dlg.setView({ canApply: true, notes: NOTES });
  const [first] = labels(dlg);
  first.value = "see: also";
  first.dispatchEvent(ev("input"));
  assert.equal(errors(dlg)[0].textContent, "Label “see: also” has a colon");
  assert.equal(errors(dlg)[0].hidden, false);
  assert.equal(applyBtn(dlg).disabled, true);
  assert.equal(log.changes.at(-1)[0], "links");
  dlg.setView({ canApply: true, message: "re-planned" });
  assert.equal(applyBtn(dlg).disabled, true, "a re-plan does not switch Apply back on over a bad label");
  ticks(dlg)[0].checked = false;
  ticks(dlg)[0].dispatchEvent(ev("change"));
  assert.equal(applyBtn(dlg).disabled, false, "a dropped link's label does not count");
  assert.equal(first.disabled, true);
  assert.deepEqual(dlg.values().links.n1[0], { mark: "h1", on: false, label: "see: also" });
  ticks(dlg)[0].checked = true;
  ticks(dlg)[0].dispatchEvent(ev("change"));
  first.value = "contradicts";
  first.dispatchEvent(ev("input"));
  assert.equal(errors(dlg)[0].hidden, true);
  assert.equal(applyBtn(dlg).disabled, false);
  dlg.close();
});

test("link hints update in place without rebuilding the rows; keys in a label field stay in the dialog and Enter applies", async () => {
  const { dlg, log } = open();
  dlg.setView({ canApply: true, notes: NOTES });
  const field = labels(dlg)[1];
  dlg.setView({ linkHints: [["Writes about:: ((highlight)) under the note", "Not a highlight in a clipping: an arrow only, nothing in the graph"]] });
  assert.equal(labels(dlg)[1], field, "same field: typing focus is kept");
  assert.deepEqual(hints(dlg).map((n) => n.textContent), ["Writes about:: ((highlight)) under the note", "Not a highlight in a clipping: an arrow only, nothing in the graph"]);
  for (const type of ["keyup", "keypress", "beforeinput", "paste"]) {
    const e = ev(type);
    field.dispatchEvent(e);
    assert.equal(e.stopped, true, type);
  }
  const enter = ev("keydown", { key: "Enter" });
  field.dispatchEvent(enter);
  assert.equal(enter.stopped, true);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(log.applied.length, 1);
  assert.deepEqual(log.applied[0].links.n1.map((l) => l.label), ["about", "supports"]);
});
