import assert from "node:assert/strict";
import test from "node:test";

import { API_VERSION, MINDMAP_LAYOUTS, createPublicApi, createSceneRegistry } from "../src/api.js";
import { METHODS } from "../src/model/api-docs.js";
import { createWriteGuard } from "../src/host/guard.js";
import { inspectPDF } from "../src/model/pdf-writer.js";
import { commonEdge } from "../src/model/geometry-api.js";
import { clipboardPayload, gridLinesSvg, gridSpec, injectSvgGrid, markdownToOutline, mindmapsIn, outlineToMarkdown } from "../src/model/api-tools.js";

const measure = (s, fs) => s.length * fs * 0.5;
const el = (id, x, y, w, h, extra = {}) => ({ id, type: "rectangle", x, y, width: w, height: h, angle: 0, isDeleted: false, groupIds: [], frameId: null, boundElements: null, version: 1, ...extra });

function makeEmitter() {
  const bags = new Map();
  return {
    on(type, cb) { if (!bags.has(type)) bags.set(type, new Set()); bags.get(type).add(cb); },
    off(type, cb) { bags.get(type)?.delete(cb); },
    emit(type, detail) { for (const cb of [...(bags.get(type) || [])]) cb(detail); },
    count: () => [...bags.values()].reduce((n, b) => n + b.size, 0),
  };
}

function fixture({ elements, host = {}, imageTools, open = true, extra = {}, win } = {}) {
  const changeListeners = new Set();
  const app = {
    state: { selectedElementIds: {}, selectedGroupIds: {}, scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 800, height: 600, offsetLeft: 0, offsetTop: 0, viewModeEnabled: false, viewBackgroundColor: "#ffffff", gridSize: 20, gridStep: 5 },
    els: elements ?? [el("a", 0, 0, 10, 10), el("b", 20, 0, 10, 10), el("c", 40, 0, 10, 10)],
    files: {},
    updates: [],
    onChangeEmitter: { on: (cb) => { changeListeners.add(cb); return () => changeListeners.delete(cb); } },
    getSceneElementsIncludingDeleted() { return this.els; },
    updateScene(u) { this.updates.push(u); if (u.elements) this.els = u.elements; if (u.appState) Object.assign(this.state, u.appState); changeListeners.forEach((cb) => cb()); },
    addFiles(list) { for (const f of list) this.files[f.id] = f; },
  };
  const ctx = { drawingUid: "d1", app };
  const captures = [];
  let n = 0;
  const native = {
    activeEditor: () => (open ? ctx : null),
    waitNotLoading: async () => true,
    zoomTo() {},
    addViaPaste(a, copies, opts) {
      native.lastOpts = opts;
      for (const c of copies) a.els.push({ ...structuredClone(c), id: `new${n++}` });
    },
    captureSelectionSvg: async (a, ids) => { captures.push({ kind: "svg", ids }); return '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30"><rect x="0" y="0" width="30" height="30" fill="#fff"/><g id="shapes"/></svg>'; },
    captureSelectionPng: async (a, ids, o) => { captures.push({ kind: "png", ids, o, background: a.state.exportBackground }); return { size: 1, kind: "png" }; },
  };
  const guard = createWriteGuard({ toaster: { show() {} } });
  const reg = createSceneRegistry({ native, doc: {}, raf: (fn) => fn(), guard, measure, imageTools });
  const emitter = makeEmitter();
  const hostObj = { graphName: () => "g", pullBlock: () => ({ string: "{{[[excalidraw]]}}" }), ...host };
  const api = createPublicApi({ host: hostObj, actions: {}, emitter, version: "0.59.0", scenes: reg, measure, ...(win ? { win } : {}), ...extra });
  return { app, ctx, reg, api, emitter, captures, native, scene: () => reg.sceneFor(app, "d1") };
}

const live = (app) => app.els.filter((e) => !e.isDeleted);

test("apiVersion is 12; 6 to 12 validate; every apiVersion 11 addition is described and callable", () => {
  const { api, scene } = fixture();
  assert.equal(API_VERSION, 12);
  assert.equal(api.apiVersion, 12);
  for (const v of [6, 7, 8, 9, 10, 11, 12]) assert.deepEqual(api.validate("apiVersion", v), { ok: true, data: v });
  for (const v of [5, 13, 10.5, "12"]) assert.deepEqual(api.validate("apiVersion", v), { ok: false, error: "apiVersion must be 12" });
  assert.match(api.help(), /apiVersion 12/);
  const spec = api.spec();
  const added = ["getPagePDFDimensions", "createPDF", "attachSuggester", "scene.toClipboard", "geometry.commonEdge", "panel.setFloating", "panel.isFloating",
    "panel.activeTab", "panel.tabs", "panel.restoreState", "mindmap.inspect", "mindmap.addChild", "mindmap.addSibling", "mindmap.toggleFold",
    "mindmap.setLayout", "mindmap.relayout", "mindmap.config", "mindmap.toMarkdown", "mindmap.fromMarkdown"];
  const s = scene();
  for (const name of added) {
    assert.equal(typeof spec.described[name], "string", name);
    assert.ok(spec.described[name].length > 10 && spec.described[name].length <= 140, name);
    const [ns, fn] = name.includes(".") ? name.split(".") : [null, name];
    const owner = ns === "scene" ? s : ns ? api[ns] : api;
    assert.equal(typeof owner[fn], "function", name);
  }
  for (const name of Object.keys(spec.described)) assert.equal(api.validate("method", name).ok, true, name);
});

test("listMethods, the method table and the public objects agree, mindmap group included", () => {
  const { api, scene } = fixture();
  const listed = api.listMethods();
  assert.ok(Object.keys(listed).includes("mindmap"));
  const names = new Set(Object.values(listed).flat().map((m) => m.name));
  const owners = { api, scene: scene(), builder: api.build(), geometry: api.geometry, color: api.color, selectionActions: api.selectionActions, panel: api.panel, latex: api.latex, mindmap: api.mindmap };
  for (const [group, owner] of Object.entries(owners)) {
    for (const key of Object.keys(owner)) {
      if (typeof owner[key] !== "function" || key === "seal") continue;
      const name = group === "api" ? key : `${group}.${key}`;
      assert.ok(names.has(name), `${name} is missing from the method table`);
    }
  }
  for (const name of names) {
    const [ns, fn] = name.includes(".") ? name.split(".") : ["api", name];
    assert.equal(typeof owners[ns][fn], "function", `${name} is in the table but not on the API`);
  }
  for (const [name, row] of Object.entries(METHODS)) assert.ok(row.description.length <= 140, name);
});

test("validate('call') checks the new signatures", () => {
  const { api } = fixture();
  assert.equal(api.validate("call", { method: "geometry.commonEdge", args: [{}, {}] }).ok, true);
  assert.equal(api.validate("call", { method: "geometry.commonEdge", args: [{}] }).ok, false);
  assert.equal(api.validate("call", { method: "createPDF", args: [["<svg/>"], { pageSize: "A4" }] }).ok, true);
  assert.equal(api.validate("call", { method: "createPDF", args: ["<svg/>"] }).ok, false);
  assert.equal(api.validate("call", { method: "scene.update", args: ["a", { x: 1 }, { repositionCursor: true }] }).ok, true);
  assert.equal(api.validate("call", { method: "panel.setFloating", args: [true] }).ok, true);
  assert.equal(api.validate("call", { method: "panel.setFloating", args: ["yes"] }).ok, false);
  assert.equal(api.validate("call", { method: "mindmap.setLayout", args: ["d1", "r1", "down"] }).ok, true);
  assert.equal(api.validate("call", { method: "mindmap.toMarkdown", args: [] }).ok, false);
});

// ---- API-03 export grid ----

test("exportSvg with exportWithGrid draws the grid under the shapes; off by default", async () => {
  const { api, scene } = fixture();
  const s = scene();
  const plain = await s.exportSvg(["a"]);
  assert.doesNotMatch(plain.svg ?? plain, /plexus-export-grid/);
  const out = await s.exportSvg(["a"], { exportWithGrid: true, gridSize: 10, gridStep: 2 });
  const svg = out.svg ?? out;
  assert.match(svg, /<g class="plexus-export-grid"/);
  assert.ok(svg.indexOf("plexus-export-grid") > svg.indexOf("<rect x=\"0\" y=\"0\""), "grid sits over the background rect");
  assert.ok(svg.indexOf("plexus-export-grid") < svg.indexOf('id="shapes"'), "grid sits under the shapes");
  await assert.rejects(s.exportSvg(["a"], { exportWithGrid: "yes" }), /exportWithGrid must be true or false/);
  await assert.rejects(s.exportSvg(["a"], { exportWithGrid: true, gridSize: 0 }), /gridSize/);
  assert.equal(typeof api.scene, "function");
});

test("exportPng with exportWithGrid captures transparent and composites the grid underneath", async () => {
  const calls = [];
  const imageTools = { compositeGrid: async (blob, o) => { calls.push(o); return { size: 2, composited: true }; } };
  const { scene, captures } = fixture({ imageTools });
  const s = scene();
  const out = await s.exportPng(["a"], { exportWithGrid: true, scale: 2 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].size, 20);
  assert.equal(calls[0].step, 5);
  assert.equal(calls[0].scale, 2);
  assert.equal(calls[0].background, "#ffffff");
  assert.equal(calls[0].originX, -10);
  assert.equal(captures.at(-1).kind, "png");
  assert.ok(out);
  await s.exportPng(["a"]);
  assert.equal(calls.length, 1, "no grid without exportWithGrid");
});

test("gridSpec and gridLinesSvg: defaults, validation and a cap on line count", () => {
  assert.deepEqual(gridSpec({}, {}), { size: 20, step: 5 });
  assert.deepEqual(gridSpec({ gridSize: 30, gridStep: 3 }, {}), { size: 30, step: 3 });
  assert.throws(() => gridSpec({}, { gridSize: -1 }), /gridSize/);
  const svg = gridLinesSvg({ width: 100, height: 100, originX: 0, originY: 0, size: 10, step: 5 });
  assert.match(svg, /^<g class="plexus-export-grid"/);
  const huge = gridLinesSvg({ width: 1e6, height: 1e6, originX: 0, originY: 0, size: 1, step: 5 });
  assert.ok((huge.match(/M/g) || []).length <= 4100);
  const injected = injectSvgGrid('<svg width="10" height="10"><defs/><g/></svg>', { originX: 0, originY: 0, size: 5, step: 2 });
  assert.ok(injected.indexOf("plexus-export-grid") > injected.indexOf("<defs/>"));
});

// ---- API-23 add / update options ----

test("scene.add position bottom sends the new elements to the back; zIndex places them", () => {
  const { app, scene } = fixture();
  const s = scene();
  const ids = s.add([el("x", 0, 0, 5, 5)], { position: "bottom" });
  assert.equal(live(app)[0].id, ids[0]);
  const ids2 = s.add([el("y", 0, 0, 5, 5)], { zIndex: 2 });
  assert.equal(live(app)[2].id, ids2[0]);
  const ids3 = s.add([el("z", 0, 0, 5, 5)]);
  assert.equal(live(app).at(-1).id, ids3[0], "top stays the default");
  assert.throws(() => s.add([el("q", 0, 0, 5, 5)], { position: "middle" }), /position must be top or bottom/);
  assert.throws(() => s.add([el("q", 0, 0, 5, 5)], { position: "top", zIndex: 1 }), /not both/);
});

test("scene.add repositionCursor pastes at the pointer, selection, view centre or a point", () => {
  const { app, scene, native } = fixture();
  const s = scene();
  app.lastViewportPosition = { x: 100, y: 50 };
  s.add([el("x", 0, 0, 5, 5)], { repositionCursor: true });
  assert.deepEqual(native.lastOpts.position, { clientX: 100, clientY: 50 });
  s.add([el("x", 0, 0, 5, 5)], { repositionCursor: { x: 7, y: 9 } });
  assert.deepEqual(native.lastOpts.position, { clientX: 7, clientY: 9 });
  s.add([el("x", 0, 0, 5, 5)], { repositionCursor: "center" });
  assert.deepEqual(native.lastOpts.position, { clientX: 400, clientY: 300 });
  app.state.selectedElementIds = { b: true };
  s.add([el("x", 0, 0, 5, 5)], { repositionCursor: "selection", select: false });
  assert.deepEqual(native.lastOpts.position, { clientX: 25, clientY: 5 });
  assert.throws(() => s.add([el("x", 0, 0, 5, 5)], { repositionCursor: "nowhere" }), /repositionCursor/);
});

test("scene.update repositionCursor moves the element and its bound text to the point in one write", () => {
  const box = el("box", 0, 0, 20, 10, { boundElements: [{ id: "t", type: "text" }] });
  const text = { ...el("t", 2, 2, 16, 6), type: "text", containerId: "box", text: "hi", originalText: "hi" };
  const { app, scene } = fixture({ elements: [box, text, el("c", 50, 50, 10, 10)] });
  const s = scene();
  const before = app.updates.length;
  const out = s.update("box", { strokeColor: "#ff0000" }, { repositionCursor: { x: 110, y: 205 } });
  assert.equal(out.x, 100);
  assert.equal(out.y, 200);
  assert.equal(out.strokeColor, "#ff0000");
  const t = app.els.find((e) => e.id === "t");
  assert.equal(t.x, 102);
  assert.equal(t.y, 202);
  assert.equal(app.updates.filter((u) => u.elements).length - app.updates.slice(0, before).filter((u) => u.elements).length, 1);
  s.update("c", { x: 50 });
  assert.equal(app.els.find((e) => e.id === "c").x, 50, "no options, no move");
});

// ---- API-48 toClipboard ----

test("scene.toClipboard writes an excalidraw/clipboard payload with bound text and files", async () => {
  const img = el("img", 0, 0, 10, 10, { type: "image", fileId: "f1" });
  const box = el("box", 0, 0, 20, 10, { boundElements: [{ id: "t", type: "text" }] });
  const text = { ...el("t", 2, 2, 16, 6), type: "text", containerId: "box", text: "hi" };
  const written = [];
  const win = { document: null, navigator: { clipboard: { writeText: async (s) => { written.push(s); } } } };
  const { app, scene } = fixture({ elements: [img, box, text, el("c", 50, 50, 10, 10)] });
  app.files = { f1: { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AA==" }, f2: { id: "f2" } };
  const s = scene();
  const realNav = globalThis.navigator;
  Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });
  try {
    const out = await s.toClipboard(["img", "box"]);
    assert.equal(out.ok, true);
    assert.equal(out.copied, true);
    assert.equal(out.payload.type, "excalidraw/clipboard");
    assert.deepEqual(out.payload.elements.map((e) => e.id).sort(), ["box", "img", "t"]);
    assert.deepEqual(Object.keys(out.payload.files), ["f1"]);
    assert.deepEqual(JSON.parse(written[0]).type, "excalidraw/clipboard");
    const dry = await s.toClipboard(["c"], { write: false });
    assert.equal(dry.copied, false);
    assert.equal(written.length, 1);
  } finally {
    Object.defineProperty(globalThis, "navigator", { value: realNav, configurable: true });
  }
  await assert.rejects(s.toClipboard(), /Nothing is selected/);
  await assert.rejects(s.toClipboard(["nope"]), /No element nope/);
});

test("clipboardPayload includes frame children", () => {
  const frame = el("f", 0, 0, 100, 100, { type: "frame" });
  const kid = el("k", 10, 10, 5, 5, { frameId: "f" });
  const out = clipboardPayload([frame, kid, el("x", 0, 0, 1, 1)], {}, ["f"]);
  assert.deepEqual(out.elements.map((e) => e.id), ["f", "k"]);
});

// ---- API-33 commonEdge ----

test("geometry.commonEdge: side by side, overlapping and diagonal boxes", () => {
  const { api } = fixture();
  const side = api.geometry.commonEdge({ x: 0, y: 0, width: 10, height: 10 }, { x: 30, y: 5, width: 10, height: 10 });
  assert.equal(side.sideA, "right");
  assert.equal(side.sideB, "left");
  assert.equal(side.gap, 20);
  assert.deepEqual(side.p1, { x: 20, y: 5 });
  assert.deepEqual(side.p2, { x: 20, y: 10 });
  assert.equal(side.length, 5);
  const over = commonEdge({ x: 0, y: 0, width: 30, height: 30 }, { x: 10, y: 20, width: 30, height: 30 });
  assert.ok(over.gap < 0);
  const diag = commonEdge({ x: 0, y: 0, width: 10, height: 10 }, { x: 30, y: 20, width: 10, height: 10 });
  assert.equal(diag.diagonal, true);
  assert.equal(diag.length, 0);
});

// ---- API-56 PDF on the API ----

test("createPDF and getPagePDFDimensions on the API", async () => {
  const { api } = fixture();
  const dims = api.getPagePDFDimensions("A4", "portrait", 20);
  assert.equal(dims.width, 595.28);
  assert.equal(dims.height, 841.89);
  const bytes = await api.createPDF(['<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="#f00"/></svg>', { dataUrl: "data:image/svg+xml,%3Csvg%20width%3D%2210%22%20height%3D%2210%22%2F%3E" }], { pageSize: "A4" });
  const info = inspectPDF(bytes);
  assert.equal(info.pageCount, 2);
  assert.equal(info.xrefOk, true);
  assert.equal(info.offsetsOk, true);
  await assert.rejects(api.createPDF([]), /non-empty/);
  await assert.rejects(api.createPDF([42]), /Page 1/);
  await assert.rejects(api.createPDF(["<svg/>"], { output: "file" }), /output/);
});

test("createPDF converts a PNG with transparency through the image tools", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89, 0, 0, 0, 1, 73, 68, 65, 84, 0, 0, 0, 0, 0, 0, 0, 0, 0, 73, 69, 78, 68, 0xae, 0x42, 0x60, 0x82]);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff, 0xd9]);
  const seen = [];
  const { api } = fixture({ extra: { imageTools: { toJpegBytes: async (b, mime, bg) => { seen.push({ mime, bg }); return jpeg; } } } });
  const bytes = await api.createPDF([{ pngBytes: png }], { pageSize: "auto", background: "#eeeeee" });
  assert.deepEqual(seen, [{ mime: "image/png", bg: "#eeeeee" }]);
  assert.equal(inspectPDF(bytes).pageCount, 1);
  assert.match(new TextDecoder("latin1").decode(bytes), /DCTDecode/);
});

// ---- API-80 attachSuggester ----

test("attachSuggester uses the wired suggester, returns detach, and detaches on unload", () => {
  const attached = [];
  const suggest = { attach(input) { attached.push(input); return () => { input.detached = (input.detached || 0) + 1; }; } };
  const { api, reg } = fixture({ extra: { suggester: () => suggest } });
  const input = { tagName: "TEXTAREA", addEventListener() {} };
  const handle = api.attachSuggester(input);
  assert.deepEqual(attached, [input]);
  assert.ok(Object.isFrozen(handle));
  handle.detach();
  handle.detach();
  assert.equal(input.detached, 1);
  const other = { tagName: "INPUT", addEventListener() {} };
  api.attachSuggester(other);
  reg.dispose();
  assert.equal(other.detached, 1);
  assert.throws(() => api.attachSuggester({ tagName: "DIV", addEventListener() {} }), /input or textarea/);
  assert.throws(() => api.attachSuggester(null), /input or textarea/);
});

// ---- API-95 / SCR-43 mindmap ----

const mmEl = (map, uid, x, extra = {}) => el(`pmm-${map}-${uid}`, x, 0, 40, 20, { customData: { plexus: { mm: { map, uid, ...extra } } } });

test("mindmap.inspect reads maps from the open drawing and from a saved one", () => {
  const els = [mmEl("r1", "r1", 0, { layout: "down", gap: 30 }), mmEl("r1", "n1", 100), el("plain", 0, 0, 5, 5)];
  const { api } = fixture({ elements: els, host: { drawing: (uid) => (uid === "saved" ? { elements: els } : null) } });
  const maps = api.mindmap.inspect("d1");
  assert.equal(maps.length, 1);
  assert.equal(maps[0].root, "r1");
  assert.equal(maps[0].layout, "down");
  assert.deepEqual(maps[0].options, { layout: "down", gap: 30 });
  assert.deepEqual(maps[0].nodes.map((n) => n.uid), ["r1", "n1"]);
  assert.equal(api.mindmap.inspect("saved", "r1").root, "r1");
  assert.equal(api.mindmap.inspect("d1", "nope"), null);
  assert.throws(() => api.mindmap.inspect("missing"), /No drawing missing/);
  assert.deepEqual(mindmapsIn(els).map((m) => m.elementId), ["pmm-r1-r1"]);
});

test("mindmap block writes go through the wired writer", async () => {
  const calls = [];
  const writer = {
    createChild: async (root, parent, o) => { calls.push(["child", root, parent, o.string]); return "c1"; },
    createSiblingAfter: async (root, sib, o) => { calls.push(["sibling", root, sib, o.string]); return "s1"; },
    setOpen: async (root, uid, open) => { calls.push(["open", root, uid, open]); return { ok: true }; },
    createBranch: async (root, parent, tree) => { calls.push(["branch", root, parent, tree.string]); return { ok: true, uids: [tree.string] }; },
    pullTree: (uid) => (uid === "r1" ? { ":block/string": "Root", ":block/children": [{ ":block/string": "B", ":block/order": 1 }, { ":block/string": "A", ":block/order": 0 }] } : null),
  };
  const win = { roamAlphaAPI: { data: { pull: () => ({ ":block/open": false }) } } };
  const { api } = fixture({ extra: { mindmapWriter: writer }, win });
  assert.equal(await api.mindmap.addChild("r1", "n1", "Hello"), "c1");
  assert.equal(await api.mindmap.addSibling("r1", "n1", "There"), "s1");
  assert.deepEqual(await api.mindmap.toggleFold("r1", "n1"), { ok: true, open: true });
  assert.deepEqual(await api.mindmap.toggleFold("r1", "n1", false), { ok: true, open: false });
  assert.equal(api.mindmap.toMarkdown("r1"), "- Root\n  - A\n  - B");
  assert.equal(api.mindmap.toMarkdown("r1", { includeRoot: false }), "- A\n- B");
  assert.throws(() => api.mindmap.toMarkdown("zz"), /No block zz/);
  const res = await api.mindmap.fromMarkdown("r1", "- One\n  - Two\n- Three");
  assert.deepEqual(res, { ok: true, created: 2, uids: ["One", "Three"] });
  assert.deepEqual(calls.filter((c) => c[0] === "branch").map((c) => c[2]), ["r1", "r1"]);
  await assert.rejects(api.mindmap.addChild("", "n1"), /rootUid/);
});

test("mindmap setLayout / config use the controller when wired, else patch the open root marker", () => {
  const ctl = [];
  const controller = { setLayout: (d, r, l) => { ctl.push([d, r, l]); return true; }, relayout: () => true, config: (d, r, p) => ctl.push(["config", p]) };
  const els = [mmEl("r1", "r1", 0, { layout: "right" }), mmEl("r1", "n1", 100)];
  const a = fixture({ elements: structuredClone(els), extra: { mindmapController: controller } });
  assert.equal(a.api.mindmap.setLayout("d1", "r1", "down"), true);
  assert.deepEqual(ctl[0], ["d1", "r1", "down"]);
  assert.equal(a.api.mindmap.relayout("d1", "r1"), true);
  a.api.mindmap.config("d1", "r1", { gap: 12 });
  assert.deepEqual(ctl[1], ["config", { gap: 12 }]);

  const b = fixture({ elements: structuredClone(els) });
  assert.equal(b.api.mindmap.setLayout("d1", "r1", "radial"), true);
  assert.equal(b.api.mindmap.inspect("d1", "r1").layout, "radial");
  assert.deepEqual(b.api.mindmap.config("d1", "r1", { gap: 8, layout: undefined }), { gap: 8 });
  assert.throws(() => b.api.mindmap.setLayout("d1", "r1", "sideways"), /layout must be one of/);
  assert.throws(() => b.api.mindmap.config("d1", "r1", { uid: "x" }), /Cannot change uid/);
  assert.throws(() => b.api.mindmap.relayout("d1", "r1"), /not mounted/);
  assert.ok(MINDMAP_LAYOUTS.includes("fishbone"));
  const c = fixture({ elements: structuredClone(els), open: false, host: { drawing: () => ({ elements: els }) } });
  assert.throws(() => c.api.mindmap.setLayout("d1", "r1", "down"), /not open/);
});

test("outlineToMarkdown and markdownToOutline round trip bullets and headings", () => {
  const forest = markdownToOutline("# Top\n- a\n  - b\n* c\n\n## Sub\nplain");
  assert.equal(forest.length, 1);
  assert.equal(forest[0].string, "Top");
  const md = outlineToMarkdown({ ":block/string": "R", ":block/children": [{ ":block/string": "x\ny" }] });
  assert.equal(md, "- R\n  - x y");
  assert.throws(() => markdownToOutline(5), /markdown must be text/);
});
