import assert from "node:assert/strict";
import test from "node:test";

import { mathId, pictureData, pictureFileId } from "../src/model/mm-math.js";
import { applyOps, makeSizer, reconcile } from "../src/model/mmsync.js";
import { treeFromPull } from "../src/model/mindmap.js";
import { createMindMap } from "../src/view/mindmap.js";

const PNG_B64 = "iVBORw0KGgoAAAANSUhEUg==";
const JPG_B64 = "/9j/4AAQSkZJRgABAQ==";
const WEBP_B64 = Buffer.from("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ", "latin1").toString("base64");
const URL1 = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2FzqJy0wsTc.png?alt=media&token=1";
const URL2 = "https://firebasestorage.googleapis.com/v0/b/x/o/imgs%2Fapp%2Fg%2FzqJy0wsTc.jpg?alt=media&token=1";

test("pictureData: octet-stream payloads are sniffed to a real image type", () => {
  assert.deepEqual(pictureData(`data:application/octet-stream;base64,${PNG_B64}`, URL2), { dataURL: `data:image/png;base64,${PNG_B64}`, mimeType: "image/png" });
  assert.deepEqual(pictureData(`data:application/octet-stream;base64,${JPG_B64}`, URL1), { dataURL: `data:image/jpeg;base64,${JPG_B64}`, mimeType: "image/jpeg" });
  assert.equal(pictureData(`data:application/octet-stream;base64,${WEBP_B64}`, URL1).mimeType, "image/webp");
  assert.equal(pictureData("data:application/octet-stream;base64,R0lGODlhAQ==", URL1).mimeType, "image/gif");
  assert.equal(pictureData("data:;base64,PHN2ZyB4bWxucz0=", URL1).mimeType, "image/svg+xml");
});

test("pictureData: an unknown payload falls back to the address extension, then png", () => {
  assert.deepEqual(pictureData("data:application/octet-stream;base64,AAAA", URL2), { dataURL: "data:image/jpeg;base64,AAAA", mimeType: "image/jpeg" });
  assert.equal(pictureData("data:application/octet-stream;base64,AAAA", "https://x.com/a/b.WEBP?alt=media").mimeType, "image/webp");
  assert.equal(pictureData("data:application/octet-stream;base64,AAAA", "https://x.com/a/b").mimeType, "image/png");
});

test("pictureData: a data URL that is already an image is unchanged", () => {
  const d = `data:image/png;base64,${PNG_B64}`;
  assert.deepEqual(pictureData(d, URL2), { dataURL: d, mimeType: "image/png" });
});

const measure = (s, fs) => s.length * fs * 0.5;
const sizes = makeSizer(measure);
const blk = (uid, string, children = []) => ({ ":block/uid": uid, ":block/string": string, ":block/order": 0, ":block/children": children.map((c, i) => ({ ...c, ":block/order": i })) });
const tick = () => new Promise((r) => setTimeout(r, 0));

test("view: a Roam-hosted octet-stream picture reaches the scene as an image/* file", async () => {
  const raw = blk("R", "Root", [blk("a", `![x](${URL1})`)]);
  const rafQ = [];
  const raf = (fn) => { rafQ.push(fn); return rafQ.length; };
  let elements = applyOps([], reconcile({ elements: [], tree: treeFromPull(raw, {}), sizes, textOf: (u, n) => n.string, layout: "right" }));
  const files = [];
  const app = {
    state: { cursorButton: "up", selectedElementIds: {}, isLoading: false, zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0 },
    scene: { nonce: 1, getSceneNonce() { return this.nonce; } },
    files: {},
    getSceneElementsIncludingDeleted: () => elements,
    addFiles: (list) => { files.push(...list); for (const f of list) app.files[f.id] = f; },
    updateScene(u) { if (u.elements) { elements = u.elements; app.scene.nonce += 1; } },
    onChangeEmitter: { on: () => () => {} },
    onScrollChangeEmitter: { on: () => () => {} },
    onPointerUpEmitter: { on: () => () => {} },
  };
  class FakeReader { readAsDataURL() { this.r = setTimeout(() => this.onload?.(), 0); this.result = `data:application/octet-stream;base64,${PNG_B64}`; } }
  class FakeImage { set src(v) { this.naturalWidth = 480; this.naturalHeight = 240; setTimeout(() => this.onload?.(), 0); } }
  const containerEl = { children: [], append(n) { this.children.push(n); }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), addEventListener() {}, removeEventListener() {}, focus() {} };
  const doc = {
    body: { children: [], append() {} }, visibilityState: "visible", addEventListener() {}, removeEventListener() {},
    defaultView: { addEventListener() {}, removeEventListener() {}, FileReader: FakeReader, Image: FakeImage },
    createElement: () => ({ style: {}, className: "", addEventListener() {}, removeEventListener() {}, children: [], append(c) { this.children.push(c); }, querySelectorAll() { return []; }, remove() {}, focus() {}, select() {} }),
  };
  const blob = { type: "application/octet-stream" };
  const api = { util: { generateUID: () => "gen" }, data: { pull: () => ({}) }, file: { get: async () => blob } };
  const writer = { pullTree: () => raw, watchTree: () => () => {}, isBusy: () => false };
  const native = { activeEditor: () => ({ app }), selectedElementIds: () => [], viewportRectOf: () => ({ left: 0, top: 0, width: 100, height: 40 }), zoomTo() {} };
  const mm = createMindMap({ doc, api, writer, measurer: { measure, ensureFonts: async () => false, clear() {} }, native, toaster: { show() {} }, raf, caf() {}, now: () => Date.now(), getMathEngine: () => null });
  const unmount = mm.mount({ app, containerEl, outerEl: null, zIndex: 100 });
  for (let n = 0; n < 60; n++) { for (const fn of rafQ.splice(0)) fn?.(); await tick(); }
  const f = app.files[pictureFileId(URL1)];
  assert.ok(f, "file added");
  assert.match(f.mimeType, /^image\//);
  assert.match(f.dataURL, /^data:image\/png;base64,/);
  assert.ok(elements.find((e) => e.id === mathId("R", "a") && e.type === "image"));
  unmount();
});
