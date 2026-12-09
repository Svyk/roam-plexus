import assert from "node:assert/strict";
import test from "node:test";

import { createExportDialog } from "../src/view/export-dialog.js";
import { addThumbnailCrops, openDrawingGallery } from "../src/view/drawing-gallery.js";
import { openFrameList } from "../src/view/frame-list.js";
import { EXPORT_DEFAULTS, exportFields } from "../src/model/export-tools.js";
import { thumbMemory } from "../src/model/drawing-options.js";
import { baseElement } from "../src/model/embeds.js";
import * as options from "../src/packs/options.js";

function fakeNode(tag = "div") {
  return {
    tag, children: [], listeners: {}, className: "", style: {}, textContent: "", src: "", alt: "", type: "", value: "", checked: false, attrs: {}, parentNode: null,
    open: false,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    append(...cs) { for (const c of cs) { c.parentNode = this; this.children.push(c); } },
    remove() { const p = this.parentNode; if (p) { p.children = p.children.filter((x) => x !== this); this.parentNode = null; } },
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); },
    fire(type, event = {}) {
      const ev = { preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, target: this, ...event };
      for (const fn of [...(this.listeners[type] || [])]) fn(ev);
      return ev;
    },
    contains(other) { return other === this || this.children.some((c) => c.contains?.(other)); },
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() { this.doc && (this.doc.activeElement = this); },
  };
}

function fakeDoc() {
  const body = fakeNode("body");
  const doc = fakeNode("doc");
  doc.body = body;
  doc.activeElement = null;
  doc.createElement = (tag) => { const n = fakeNode(tag); n.doc = doc; return n; };
  return doc;
}

const walk = (node, acc = []) => { acc.push(node); for (const c of node.children || []) walk(c, acc); return acc; };
const find = (root, pred) => walk(root).find(pred);
const control = (root, label) => {
  const rows = walk(root).filter((n) => n.className === "plexus-form-row");
  const row = rows.find((r) => r.children.some((c) => c.tag === "label" && c.textContent === label));
  return row.children.find((c) => c.tag === "select" || c.tag === "input");
};

test("the full export dialog is prefilled, isolates keys and submits the clean choice", () => {
  const doc = fakeDoc();
  const canvas = doc.createElement("canvas");
  doc.activeElement = canvas;
  const dialog = createExportDialog({ doc });
  let got = null;
  dialog.open({
    hasSelection: true,
    fields: exportFields({ ...EXPORT_DEFAULTS, theme: "dark", padding: 33, scope: "selection" }, { hasSelection: true }),
    onSubmit: (choice) => { got = choice; },
  });
  assert.equal(dialog.isOpen(), true);
  const root = doc.body.children[0];
  assert.equal(root.open, true);
  assert.equal(control(root, "Theme").value, "dark");
  assert.equal(control(root, "Padding (px)").value, "33");
  assert.equal(control(root, "Export").value, "selection");
  control(root, "Padding (px)").value = "40";
  control(root, "Format").value = "svg";
  const key = control(root, "Theme").fire("keydown", { key: "a" });
  assert.equal(key.stopped, true);
  for (const type of ["keyup", "keypress", "beforeinput", "input", "paste", "copy", "cut"]) assert.equal(control(root, "Theme").fire(type).stopped, true, type);
  const download = find(root, (n) => n.className.includes("plexus-export-download"));
  download.fire("click");
  assert.equal(dialog.isOpen(), false);
  assert.equal(got.output, "download");
  assert.equal(got.padding, 40);
  assert.equal(got.format, "svg");
  assert.equal(got.scope, "selection");
  assert.equal(doc.body.children.length, 0);
  assert.equal(doc.activeElement, canvas);
});

test("Copy and Insert buttons set the output", () => {
  for (const [name, output] of [["copy", "copy"], ["insert", "insert"]]) {
    const doc = fakeDoc();
    const dialog = createExportDialog({ doc });
    let got = null;
    dialog.open({ fields: exportFields(EXPORT_DEFAULTS), onSubmit: (c) => { got = c; } });
    find(doc.body.children[0], (n) => n.className.includes(`plexus-export-${name}`)).fire("click");
    assert.equal(got.output, output);
  }
});

test("Escape closes the full dialog without a choice, Enter submits a download", () => {
  const doc = fakeDoc();
  const dialog = createExportDialog({ doc });
  let got = null;
  dialog.open({ fields: exportFields(EXPORT_DEFAULTS), onSubmit: (c) => { got = c; } });
  const root = doc.body.children[0];
  const esc = root.fire("keydown", { key: "Escape" });
  assert.equal(esc.prevented, true);
  assert.equal(dialog.isOpen(), false);
  assert.equal(got, null);
  dialog.open({ fields: exportFields(EXPORT_DEFAULTS), onSubmit: (c) => { got = c; } });
  control(doc.body.children[0], "Padding (px)").fire("keydown", { key: "Enter" });
  assert.equal(got.output, "download");
});

test("a bad number shows the message in the dialog and does not submit", () => {
  const doc = fakeDoc();
  const dialog = createExportDialog({ doc });
  let got = null;
  dialog.open({ fields: exportFields(EXPORT_DEFAULTS), onSubmit: (c) => { got = c; } });
  const root = doc.body.children[0];
  control(root, "Padding (px)").value = "";
  find(root, (n) => n.className.includes("plexus-export-download")).fire("click");
  assert.equal(got, null);
  assert.equal(dialog.isOpen(), true);
  assert.equal(find(root, (n) => n.className === "plexus-form-error").textContent, "Padding must be a number");
});

test("closing the full dialog removes every listener it added", () => {
  const doc = fakeDoc();
  const dialog = createExportDialog({ doc });
  dialog.open({ fields: exportFields(EXPORT_DEFAULTS) });
  const nodes = walk(doc.body.children[0]);
  dialog.close();
  for (const n of nodes) assert.equal(Object.values(n.listeners).every((l) => l.length === 0), true);
});

test("the small dialog still opens without fields and takes the last values", () => {
  const doc = fakeDoc();
  const dialog = createExportDialog({ doc });
  dialog.open({ hasSelection: false, initial: { scale: 3, padding: 20, theme: "dark" } });
  const root = doc.body.children[0];
  assert.equal(find(root, (n) => n.className === "plexus-export-scale").value, "3");
  assert.equal(find(root, (n) => n.className === "plexus-export-padding").value, "20");
  assert.equal(find(root, (n) => n.className === "plexus-export-theme").value, "dark");
  assert.ok(find(root, (n) => n.className === "plexus-export-copy"));
});

test("the frame list marks the thumbnail frame, by id or from a function", () => {
  const frames = [
    { id: "f1", type: "frame", name: "One", x: 0, y: 0, width: 10, height: 10 },
    { id: "f2", type: "frame", name: "Two", x: 20, y: 0, width: 10, height: 10 },
  ];
  const app = { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 } }, scene: { getNonDeletedElements: () => frames }, onScrollChangeEmitter: { on: () => () => {} }, onChangeEmitter: { on: () => () => {} } };
  for (const thumbnail of ["f2", () => "f2"]) {
    const doc = fakeDoc();
    const handle = openFrameList({ doc, app, container: fakeNode("div"), toast() {}, zIndex: 4, thumbnail });
    const rows = walk(doc.body).filter((n) => n.className.includes("plexus-framelist-row"));
    assert.equal(rows.length, 2);
    assert.equal(find(rows[0], (n) => n.className === "plexus-framelist-mark"), undefined);
    assert.equal(find(rows[1], (n) => n.className === "plexus-framelist-mark").textContent, "Thumbnail");
    handle.close();
  }
  const plain = fakeDoc();
  openFrameList({ doc: plain, app, container: fakeNode("div"), toast() {}, zIndex: 4 });
  assert.equal(walk(plain.body).some((n) => n.className === "plexus-framelist-mark"), false);
});

function rawApi({ elements, children = [], strings = {} }) {
  const blocks = {
    drw000001: { string: "{{[[excalidraw]]}}", editTime: 1, props: { ":excalidraw/elements-json": JSON.stringify(elements) }, children },
    ...strings,
  };
  return {
    data: {
      pull: (_pattern, [, uid]) => {
        const b = blocks[uid];
        if (!b) return null;
        return {
          ":block/uid": uid, ":block/string": b.string, ":edit/time": b.editTime, ":block/props": b.props,
          ":block/children": (b.children || []).map((c, i) => ({ ":block/uid": c.uid, ":block/string": c.string, ":block/order": i })),
        };
      },
    },
  };
}

test("addThumbnailCrops gives a crop for a drawing with a thumbnail option and leaves others alone", () => {
  const frame = { ...baseElement("f1", "frame", 0, 0, 100, 50), name: "Intro" };
  const other = baseElement("r1", "rectangle", 200, 0, 100, 50);
  const api = rawApi({ elements: [frame, other], children: [{ uid: "metaaaaa1", string: "roam/meta::" }], strings: { metaaaaa1: { string: "roam/meta::", children: [{ uid: "optaaaaa1", string: "Drawing thumbnail:: Intro" }] } } });
  const rows = addThumbnailCrops([{ uid: "drw000001", thumb: "blob:x" }, { uid: "nothumb01", thumb: null }], api);
  assert.ok(rows[0].crop);
  assert.ok(rows[0].crop.width > 100);
  assert.equal(rows[0].crop.aspect, 2);
  assert.equal(rows[1].crop, undefined);
  const plain = addThumbnailCrops([{ uid: "drw000001", thumb: "blob:x" }], rawApi({ elements: [frame] }));
  assert.equal(plain[0].crop, undefined);
  assert.deepEqual(addThumbnailCrops([{ uid: "x", thumb: "t" }], null), [{ uid: "x", thumb: "t" }]);
});

test("addThumbnailCrops falls back to the whole drawing when the frame is gone, and finds a renamed one through memory", () => {
  const renamed = { ...baseElement("f1", "frame", 0, 0, 100, 50), name: "Opening" };
  const api = rawApi({ elements: [renamed], children: [{ uid: "optaaaaa1", string: "Drawing thumbnail:: Intro" }] });
  assert.equal(addThumbnailCrops([{ uid: "drw000001", thumb: "t" }], api)[0].crop, undefined);
  thumbMemory.set("drw000001", { value: "Intro", id: "f1" });
  assert.ok(addThumbnailCrops([{ uid: "drw000001", thumb: "t" }], api)[0].crop);
  thumbMemory.clear();
});

test("the gallery paints a cropped tile for a thumbnail drawing and a plain tile otherwise", async () => {
  const frame = { ...baseElement("f1", "frame", 0, 0, 100, 50), name: "Intro" };
  const api = rawApi({ elements: [frame, baseElement("r1", "rectangle", 200, 0, 100, 50)], children: [{ uid: "optaaaaa1", string: "Drawing thumbnail:: Intro" }] });
  const doc = fakeDoc();
  doc.defaultView = { roamAlphaAPI: api };
  const handle = openDrawingGallery({
    doc,
    api: { q: () => [["drw000001", 5, "Alpha"], ["plain0001", 4, "Beta"]] },
    hashOf: () => "h",
    lookup: () => ({ url: "blob:tile" }),
    openDrawing() {},
    toast() {},
  });
  await handle.ready;
  const rows = walk(doc.body).filter((n) => n.className.includes("plexus-gallery-row"));
  assert.equal(rows.length, 2);
  const crop = find(rows[0], (n) => n.className.includes("plexus-gallery-crop"));
  assert.ok(crop);
  const img = find(crop, (n) => n.tag === "img");
  assert.equal(img.src, "blob:tile");
  assert.match(img.style.width, /%$/);
  assert.equal(find(rows[1], (n) => n.className.includes("plexus-gallery-crop")), undefined);
  assert.equal(find(rows[1], (n) => n.tag === "img").src, "blob:tile");
  handle.close();
});

test("Export with options opens the full dialog, prefilled, when the run is not scripted", async () => {
  const doc = fakeDoc();
  const app = { state: {}, getSceneElementsIncludingDeleted: () => [baseElement("r1", "rectangle", 0, 0, 5, 5)] };
  const exported = [];
  const env = {
    doc,
    win: { Blob },
    host: { pullBlock: (uid) => (uid === "drw000001" ? { children: [{ uid: "o1", string: "Export padding:: 44" }] } : null) },
    settings: () => ({}),
    need: () => ({ app, drawingUid: "drw000001" }),
    selectedIds: () => [],
    live: (a) => a.getSceneElementsIncludingDeleted(),
    toast() {},
    scripted: () => false,
    setAppState: () => true,
    plexus: () => ({ scene: () => ({ exportSvg: async (ids) => { exported.push(ids); return '<svg width="10" height="10"></svg>'; } }) }),
  };
  const row = options.commands(env).find((r) => r.id === "export");
  await row.run({});
  const root = doc.body.children[0];
  assert.ok(root);
  assert.equal(control(root, "Padding (px)").value, "44");
  control(root, "Format").value = "svg";
  find(root, (n) => n.className.includes("plexus-export-copy")).fire("click");
  assert.equal(doc.body.children.length, 0);
});
