import assert from "node:assert/strict";
import test from "node:test";

import { ALLOW_CHOICES, openExtrasNeededDialog, openTexDialog } from "../src/view/extras-dialogs.js";
import { FakeDoc, countListeners, fire } from "./helpers-fake-dom.js";

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const texts = (node) => { const out = []; node.walk((n) => { if (n.textContent) out.push(n.textContent); }); return out; };
const byTag = (node, tag) => { const out = []; node.walk((n) => { if (n.tag === tag) out.push(n); }); return out; };
const button = (root, label) => byTag(root, "button").find((b) => b.textContent === label);

function setup() {
  const doc = new FakeDoc();
  const canvas = doc.createElement("canvas");
  doc.body.append(canvas);
  canvas.focus();
  return { doc, canvas };
}

test("needed dialog: what Extras is, the problem, needed and found versions, the URL and a Copy URL button", async () => {
  const { doc, canvas } = setup();
  const copied = [];
  let closed = 0;
  const h = openExtrasNeededDialog({
    doc, check: { reason: "old", found: { extras: "0.0.9" }, needed: { extras: "0.1.0" } }, problem: "Too old.",
    url: "https://svyk.github.io/roam-plexus/extras/", copy: async (t) => { copied.push(t); return true; }, onClose: () => { closed += 1; },
  });
  const root = h.el;
  assert.equal(root.attrs.role, "dialog");
  assert.ok(root.className.includes("plexus-extras-needed"));
  const all = texts(root);
  assert.ok(all.includes("Plexus Extras needed"));
  assert.ok(all.some((t) => /second Roam extension/.test(t)));
  assert.ok(all.includes("Too old."));
  assert.ok(all.includes("0.1.0 or newer"));
  assert.ok(all.includes("0.0.9"));
  const url = root.findAll("plexus-extras-url")[0];
  assert.equal(url.value, "https://svyk.github.io/roam-plexus/extras/");
  assert.equal(url.readOnly, true);
  const copy = button(root, "Copy URL");
  assert.equal(doc.activeElement, copy);
  fire(copy, "click");
  await tick();
  assert.deepEqual(copied, ["https://svyk.github.io/roam-plexus/extras/"]);
  assert.equal(copy.textContent, "Copied");
  const key = fire(root, "keydown", { key: "Escape" });
  assert.equal(key.defaultPrevented, true);
  assert.equal(h.isOpen(), false);
  assert.equal(closed, 1);
  assert.equal(doc.body.children.includes(root), false);
  assert.equal(doc.activeElement, canvas, "focus goes back to the canvas");
  assert.equal(countListeners(root), 0, "no listener survives the close");
});

test("needed dialog: not installed shows 'not installed'; Close closes; a failed copy says so", async () => {
  const { doc } = setup();
  const h = openExtrasNeededDialog({ doc, check: { reason: "missing", found: null, needed: { extras: "0.1.0" } }, url: "u", copy: async () => false });
  assert.ok(texts(h.el).includes("not installed"));
  const copy = button(h.el, "Copy URL");
  fire(copy, "click");
  await tick();
  assert.equal(copy.textContent, "Copy failed");
  fire(button(h.el, "Close"), "click");
  assert.equal(h.isOpen(), false);
});

test("needed dialog: keys stay inside", () => {
  const { doc } = setup();
  const h = openExtrasNeededDialog({ doc, check: { reason: "missing" }, url: "u" });
  const outside = [];
  doc.body.addEventListener("keydown", () => outside.push(1));
  fire(h.el, "keydown", { key: "a" });
  fire(h.el, "paste", {});
  assert.deepEqual(outside, []);
  h.close();
});

function texDialog(extra = {}) {
  const { doc, canvas } = setup();
  const calls = { submit: [], closed: 0, previews: [] };
  const h = openTexDialog({
    doc, values: { tex: "x^2", display: true, fontSize: 20, color: "#e03131" },
    preview: async (v) => { calls.previews.push(v); if (v.tex.includes("bad")) throw new Error("Missing close brace"); return "<svg/>"; },
    toDataURL: (svg) => `data:${svg}`,
    onSubmit: (v) => { calls.submit.push(v); },
    onClose: () => { calls.closed += 1; },
    ...extra,
  });
  const source = h.el.findAll("plexus-tex-source")[0];
  return { doc, canvas, h, calls, source, root: h.el };
}

test("tex dialog: opens prefilled with focus in the TeX box and draws the preview at once", async () => {
  const t = texDialog();
  assert.equal(t.source.value, "x^2");
  assert.equal(t.doc.activeElement, t.source);
  await tick();
  assert.equal(t.calls.previews.length, 1);
  assert.deepEqual(t.calls.previews[0], { tex: "x^2", display: true, fontSize: 20, color: "#e03131" });
  const img = byTag(t.root, "img")[0];
  assert.equal(img.src, "data:<svg/>");
  assert.equal(t.root.findAll("plexus-tex-preview")[0].attrs["data-state"], "ready");
  t.h.close();
});

test("tex dialog: typing waits a moment, then previews; a TeX error shows in the preview", async () => {
  const t = texDialog();
  await tick();
  t.source.value = "\\frac{bad";
  fire(t.source, "input");
  fire(t.source, "input");
  assert.equal(t.calls.previews.length, 1, "no render on every key");
  await tick(200);
  assert.equal(t.calls.previews.length, 2, "one render after the pause");
  const view = t.root.findAll("plexus-tex-preview")[0];
  assert.equal(view.attrs["data-state"], "error");
  assert.ok(texts(view).includes("Missing close brace"));
  t.source.value = "  ";
  fire(t.source, "input");
  await tick(200);
  assert.equal(view.attrs["data-state"], "empty");
  t.h.close();
});

test("tex dialog: Enter in the TeX box is a new line; Ctrl+Enter inserts; focus returns", async () => {
  const t = texDialog();
  const plain = fire(t.source, "keydown", { key: "Enter" });
  assert.equal(plain.defaultPrevented, false);
  assert.equal(t.calls.submit.length, 0);
  fire(t.source, "keydown", { key: "Enter", ctrlKey: true });
  await tick();
  assert.equal(t.calls.submit.length, 1);
  assert.equal(t.calls.submit[0].tex, "x^2");
  assert.equal(t.h.isOpen(), false);
  assert.equal(t.doc.activeElement, t.canvas);
  assert.equal(countListeners(t.root), 0);
});

test("tex dialog: a submit that throws keeps the dialog open with the message", async () => {
  const t = texDialog({ onSubmit: () => { throw new Error("Type a formula first"); } });
  fire(button(t.root, "Insert"), "click");
  await tick();
  assert.equal(t.h.isOpen(), true);
  assert.equal(t.root.findAll("plexus-form-error")[0].textContent, "Type a formula first");
  fire(button(t.root, "Cancel"), "click");
  assert.equal(t.h.isOpen(), false);
  assert.equal(t.calls.closed, 1);
});

test("tex dialog: ask mode shows the allow choices, no preview, and hands the choice to onSubmit", async () => {
  const t = texDialog({ ask: true, preview: null });
  const radios = byTag(t.root, "input").filter((i) => i.type === "radio");
  assert.deepEqual(radios.map((r) => r.value), ALLOW_CHOICES.map((c) => c.value));
  assert.deepEqual(ALLOW_CHOICES.map((c) => c.label), ["For 30 minutes", "For this session", "Always"]);
  assert.equal(radios[0].checked, true);
  assert.ok(texts(t.root).some((x) => /Insert allows LaTeX/.test(x)));
  radios[0].checked = false;
  radios[1].checked = true;
  fire(button(t.root, "Insert"), "click");
  await tick();
  assert.equal(t.calls.submit[0].allow, "session");
  assert.equal(t.calls.previews.length, 0);
});

test("tex dialog: opening a second dialog closes the first", () => {
  const a = texDialog();
  const b = openTexDialog({ doc: a.doc, preview: null });
  assert.equal(a.h.isOpen(), false);
  assert.equal(b.isOpen(), true);
  b.close();
});

test("tex dialog: no preamble row unless one is given", () => {
  const t = texDialog();
  assert.equal(t.root.findAll("plexus-tex-preamble").length, 0);
  t.h.close();
});

test("tex dialog: the preamble row says on with the line count, or off, and refreshes after the link", async () => {
  let info = { on: true, lines: 3 };
  const opened = [];
  const t = texDialog({ preamble: { info: () => info, open: async () => { opened.push(1); info = { on: false, lines: 0 }; } } });
  const label = () => t.root.findAll("plexus-tex-preamble-text")[0].textContent;
  assert.equal(label(), "Preamble: on (3 lines)");
  info = { on: true, lines: 1 };
  t.source.value = "y";
  fire(t.source, "input", {});
  await tick(200);
  assert.equal(label(), "Preamble: on (1 line)", "refreshed with each preview");
  const link = button(t.root, "Edit");
  assert.ok(link && link.type === "button");
  fire(link, "click", {});
  await tick();
  assert.equal(opened.length, 1);
  assert.equal(label(), "Preamble: off");
  assert.equal(t.h.isOpen(), true, "opening the page leaves the dialog open");
  t.h.close();
});

test("tex dialog: a link that fails shows the message in the dialog", async () => {
  const t = texDialog({ preamble: { info: () => ({ on: false, lines: 0 }), open: async () => { throw new Error("Roam cannot create the page here"); } } });
  fire(button(t.root, "Edit"), "click", {});
  await tick();
  assert.match(t.root.findAll("plexus-form-error")[0].textContent, /cannot create/);
  t.h.close();
});

test("tex dialog: keys on the preamble link stay inside and Escape closes", () => {
  const t = texDialog({ preamble: { info: () => ({ on: true, lines: 2 }), open: async () => {} } });
  const outside = [];
  t.doc.body.addEventListener("keydown", () => outside.push(1));
  const link = button(t.root, "Edit");
  fire(link, "keydown", { key: "a" });
  assert.deepEqual(outside, []);
  fire(link, "keydown", { key: "Escape" });
  assert.equal(t.h.isOpen(), false);
  assert.equal(countListeners(t.root), 0);
});
