import assert from "node:assert/strict";
import test from "node:test";

import { embedCardLabel, formatEmbedText, stripEmbedComments } from "../src/model/embeds.js";
import { mathId, pictureFileId, pictureOf } from "../src/model/mm-math.js";
import { applyOps, makeSizer, mmOf, nodeId, reconcile, textId } from "../src/model/mmsync.js";
import { treeFromPull } from "../src/model/mindmap.js";
import { createMindMap } from "../src/view/mindmap.js";
import { SETTING_IDS, readSettings } from "../src/settings.js";

const measure = (s, fs) => s.length * fs * 0.5;
const sizes = makeSizer(measure);
const blk = (uid, string, children = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": children.map((c, i) => ({ ...c, ":block/order": i })) });
const tick = () => new Promise((r) => setTimeout(r, 0));
const get = (els, id) => els.find((e) => e.id === id);
const URL1 = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2Fabc.png?alt=media&token=1";
const IMG = `![a cat](${URL1})`;

function plan(string, pictureFor, extra = {}) {
  const tree = treeFromPull(blk("R", "Root", [blk("a", string)]), {});
  const ops = reconcile({ elements: [], tree, sizes, textOf: (u, n) => n.string, layout: "right", pictureFor, ...extra });
  return { tree, ops, elements: applyOps([], ops) };
}

test("pictureOf: a block that is one markdown image is a picture; mixed text and bad addresses are text", () => {
  assert.deepEqual(pictureOf(IMG), { url: URL1, alt: "a cat" });
  assert.deepEqual(pictureOf("  ![](https://x.com/a(1).png) "), { url: "https://x.com/a(1).png", alt: "" });
  assert.equal(pictureOf(`look ${IMG}`), null);
  assert.equal(pictureOf(`${IMG} ${IMG}`), null);
  assert.equal(pictureOf("![a](file:///tmp/a.png)"), null);
  assert.equal(pictureOf("plain"), null);
});

test("an image block becomes a picture node: at most 240 wide, aspect kept, text hidden, connected", () => {
  const { ops, elements } = plan(IMG, () => ({ dataURL: "data:image/png;base64,AA==", width: 600, height: 300 }));
  assert.equal(ops.pendingPictures, undefined);
  const img = get(elements, mathId("R", "a"));
  const node = get(elements, nodeId("R", "a"));
  assert.equal(img.type, "image");
  assert.equal(img.fileId, pictureFileId(URL1));
  assert.deepEqual([img.width, img.height], [240, 120]);
  assert.ok(node.width >= 240 && node.height >= 120, "layout leaves room for the picture");
  assert.equal(get(elements, textId("R", "a")).strokeColor, "transparent");
  assert.equal(mmOf(img).picOf, "a");
  assert.equal(mmOf(img).url, URL1);
  assert.equal(mmOf(node).pic, true);
  assert.equal(mmOf(node).math, undefined);
  assert.ok(get(elements, "pmm-R-a-e"), "connected like any node");
});

test("a small picture keeps its own size", () => {
  const { elements } = plan(IMG, () => ({ dataURL: "d", width: 100, height: 50 }));
  const img = get(elements, mathId("R", "a"));
  assert.deepEqual([img.width, img.height], [100, 50]);
});

test("a picture not loaded yet stays text and is listed once; a failed one is a red dashed text node", () => {
  const wait = plan(IMG, () => null);
  assert.deepEqual(wait.ops.pendingPictures, [{ url: URL1 }]);
  assert.equal(get(wait.elements, mathId("R", "a")), undefined);
  const bad = plan(IMG, () => ({ error: "x" }));
  assert.equal(get(bad.elements, nodeId("R", "a")).strokeStyle, "dashed");
  assert.equal(get(bad.elements, mathId("R", "a")), undefined);
});

test("a second pass changes nothing; a new address swaps the file; plain text removes the picture", () => {
  const pic = () => ({ dataURL: "d", width: 100, height: 50 });
  const first = plan(IMG, pic);
  const again = reconcile({ elements: first.elements, tree: first.tree, sizes, textOf: (u, n) => n.string, layout: "right", pictureFor: pic });
  assert.deepEqual([again.add.length, again.update.length, again.remove.length], [0, 0, 0]);
  const other = "https://example.com/b.png";
  const tree = treeFromPull(blk("R", "Root", [blk("a", `![](${other})`)]), {});
  const swap = reconcile({ elements: first.elements, tree, sizes, textOf: (u, n) => n.string, layout: "right", pictureFor: pic });
  const next = applyOps(first.elements, swap);
  assert.equal(get(next, mathId("R", "a")).fileId, pictureFileId(other));
  const plain = reconcile({ elements: first.elements, tree: treeFromPull(blk("R", "Root", [blk("a", "words")]), {}), sizes, textOf: (u, n) => n.string, layout: "right", pictureFor: pic });
  assert.ok(plain.remove.includes(mathId("R", "a")));
});

function viewSetup({ raw, loadPicture }) {
  const rafQ = [];
  const raf = (fn) => { rafQ.push(fn); return rafQ.length; };
  const flush = async () => {
    for (let n = 0; n < 60; n++) {
      const q = rafQ.splice(0);
      for (const fn of q) fn?.();
      await tick();
    }
  };
  const frame = async () => {
    const q = rafQ.splice(0);
    for (const fn of q) fn?.();
    for (let n = 0; n < 5; n++) await tick();
  };
  const tree0 = treeFromPull(raw, {});
  let elements = applyOps([], reconcile({ elements: [], tree: tree0, sizes, textOf: (u, n) => n.string, layout: "right" }));
  const listeners = { change: new Set(), up: new Set(), scroll: new Set() };
  const files = [];
  const app = {
    state: { cursorButton: "up", selectedElementIds: {}, isLoading: false, zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0 },
    scene: { nonce: 1, getSceneNonce() { return this.nonce; } },
    files: {},
    getSceneElementsIncludingDeleted: () => elements,
    addFiles: (list) => { files.push(...list); for (const f of list) app.files[f.id] = f; },
    updateScene(u) { if (u.elements) { elements = u.elements; app.scene.nonce += 1; } },
    onChangeEmitter: { on: (cb) => { listeners.change.add(cb); return () => listeners.change.delete(cb); } },
    onScrollChangeEmitter: { on: (cb) => { listeners.scroll.add(cb); return () => listeners.scroll.delete(cb); } },
    onPointerUpEmitter: { on: (cb) => { listeners.up.add(cb); return () => listeners.up.delete(cb); } },
  };
  const containerEl = { children: [], append(n) { this.children.push(n); }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {}, focus() {} };
  const body = { children: [], append(el) { this.children.push(el); } };
  const doc = {
    body, visibilityState: "visible", addEventListener() {}, removeEventListener() {},
    defaultView: { addEventListener() {}, removeEventListener() {} },
    createElement: () => ({ style: {}, className: "", addEventListener() {}, removeEventListener() {}, children: [], append(c) { this.children.push(c); }, querySelectorAll() { return []; }, remove() {}, focus() {}, select() {} }),
  };
  let cb = null;
  const writer = {
    pullTree: () => raw,
    watchTree: (uid, fn) => { cb = fn; return () => {}; },
    isBusy: () => false,
  };
  const native = { activeEditor: () => ({ app }), selectedElementIds: () => [], viewportRectOf: () => ({ left: 0, top: 0, width: 100, height: 40 }), zoomTo() {} };
  const measurer = { measure, ensureFonts: async () => false, clear() {} };
  const mm = createMindMap({ doc, api: { util: { generateUID: () => "gen" }, data: { pull: () => ({}) } }, writer, measurer, native, toaster: { show() {} }, raf, caf() {}, now: () => Date.now(), getMathEngine: () => null, loadPicture });
  const unmount = mm.mount({ app, containerEl, outerEl: null, zIndex: 100 });
  return { app, flush, frame, files, unmount, push: (r) => cb(r), els: () => elements };
}


const PNG = "data:image/png;base64,iVBORw0KGgo=";

test("view: a picture loads once per address; a refresh loads nothing; the file is added once", async () => {
  const calls = [];
  const loadPicture = async (url) => { calls.push(url); return { dataURL: PNG, mimeType: "image/png", width: 480, height: 240 }; };
  const raw = blk("R", "Root", [blk("a", IMG), blk("b", IMG), blk("c", "words")]);
  const t = viewSetup({ raw, loadPicture });
  await t.flush();
  assert.deepEqual(calls, [URL1], "two nodes, one address, one load");
  const imgs = () => t.els().filter((e) => !e.isDeleted && e.type === "image");
  assert.deepEqual(imgs().map((e) => e.id).sort(), [mathId("R", "a"), mathId("R", "b")]);
  assert.equal(imgs()[0].width, 240);
  assert.equal(t.files.filter((f) => f.id === pictureFileId(URL1)).length, 1);
  assert.ok(t.app.files[pictureFileId(URL1)]);
  t.push(raw);
  await t.flush();
  assert.equal(calls.length, 1, "refresh loads nothing");
  assert.equal(t.files.length, 1, "no second upload for the same address");
  t.unmount();
});

test("view: a picture that fails to load leaves a text node and is not retried", async () => {
  let n = 0;
  const loadPicture = async () => { n++; throw new Error("404"); };
  const raw = blk("R", "Root", [blk("a", IMG)]);
  const t = viewSetup({ raw, loadPicture });
  const warn = console.warn;
  console.warn = () => {};
  try { await t.flush(); t.push(raw); await t.flush(); } finally { console.warn = warn; }
  assert.equal(n, 1);
  assert.equal(t.els().filter((e) => !e.isDeleted && e.type === "image").length, 0);
  t.unmount();
});

// ---- VIEWB-40: comment strip ----

test("stripEmbedComments drops %%..%% (also across lines), <!-- --> and {{comment}}", () => {
  assert.equal(stripEmbedComments("keep %%hidden%% this"), "keep this");
  assert.equal(stripEmbedComments("a\n%%one\ntwo%%\nb"), "a\n\nb");
  assert.equal(stripEmbedComments("x <!-- note --> y").replace(/\s+/g, " "), "x y");
  assert.equal(stripEmbedComments("x {{comment: later}} y").replace(/\s+/g, " "), "x y");
  assert.equal(stripEmbedComments("x {{[[comment]]: later}} y").replace(/\s+/g, " "), "x y");
  assert.equal(stripEmbedComments("100%% sure"), "100%% sure", "an unclosed %% stays");
  assert.equal(stripEmbedComments("{{[[TODO]]}} task"), "{{[[TODO]]}} task");
});

test("embedCardLabel hides comments by default and keeps them when the setting is off", () => {
  assert.equal(embedCardLabel("plain %%secret%%", {}).label, "plain");
  assert.equal(embedCardLabel("plain %%secret%%", { embedStripComments: true }).label, "plain");
  assert.equal(embedCardLabel("plain %%secret%%", { embedStripComments: false }).label, "plain %%secret%%");
  assert.equal(embedCardLabel("plain <!-- c -->", { embedStripComments: "false" }).label, "plain <!-- c -->");
  assert.equal(formatEmbedText("a %%b%%", {}).text, "a %%b%%", "direct callers opt in");
});

test("the setting exists, defaults on and reads back", () => {
  assert.equal(SETTING_IDS.embedStripComments, "embed-strip-comments");
  assert.equal(readSettings({ settings: { get: () => undefined } }).embedStripComments, true);
  assert.equal(readSettings({ settings: { get: (id) => (id === "embed-strip-comments" ? false : undefined) } }).embedStripComments, false);
});

test("u057: an embed card of a region block is labelled with its caption, not the region macro", async () => {
  const { embedCardLabel } = await import("../src/model/embeds.js");
  assert.equal(embedCardLabel("{{[[plexus-region]]: k=frame d=pTy9QYhUd fr=Zh9_BLfetCyyOcbtUFDbE pad=10}} Frame 1", {}).label, "Frame 1");
  assert.equal(embedCardLabel("{{[[plexus-region]]: k=area d=abc ids=x1}}", {}).label, "");
  assert.equal(embedCardLabel("plain words {{[[plexus-region]]: k=area d=abc}}", {}).label, "plain words {{[[plexus-region]]: k=area d=abc}}");
});
