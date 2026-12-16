import assert from "node:assert/strict";
import test from "node:test";

import { clipElementSpec } from "../src/model/clip.js";
import { PIN_CONTAINER_STRING } from "../src/model/pdf-pin.js";
import { packCommands } from "../src/packs/registry.js";
import * as pack from "../src/packs/clip.js";
import { installRoamMenus } from "../src/view/context-menus.js";

const FRAC = [0.1, 0.2, 0.5, 0.1];
const HL_PROPS = {
  ":pdf-highlight": {
    ":content": { ":text": "Water crosses the membrane." },
    ":position": { ":boundingRect": { ":x1": 60, ":y1": 160, ":x2": 360, ":y2": 240, ":width": 600, ":height": 800, ":pageNumber": 3 }, ":pageNumber": 3 },
  },
};

function fake({ editor = true, pins = [], containerUid = "", render, uploadOk = true, selection = { pdfUid: "pdfblock1", page: 3, frac: FRAC, text: "Water crosses" }, selected = [], block = { uid: "hl0000001", string: "Water crosses the membrane. #h/yellow", props: HL_PROPS }, pdfBlocks = [{ uid: "pdfblock1", string: "{{[[pdf]]: https://x/p.pdf}}", props: null }], pageUrl = "", wide = null } = {}) {
  const log = { toasts: [], creates: [], inserts: [], applied: [], files: [], uploads: [], renders: [], reads: 0, annotationReads: [] };
  const app = { state: { width: 800, height: 600, offsetLeft: 0, offsetTop: 0, zoom: { value: 1 }, scrollX: 0, scrollY: 0 } };
  const ed = { app, drawingUid: "drawing01" };
  let n = 0;
  const env = {
    win: { File: class { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts.type; } } },
    doc: null,
    api: { file: { upload: async ({ file }) => { log.uploads.push(file); return uploadOk ? "![](https://x/clip.png)" : null; } } },
    editor: () => (editor ? ed : null),
    toast: (m) => log.toasts.push(m),
    newId: () => `id${++n}`,
    center: () => ({ x: 1000, y: 500 }),
    addFiles: (_e, files) => { log.files.push(...files); return true; },
    insert: (_e, label, els) => { log.inserts.push({ label, els }); return true; },
    apply: (_e, label, fn, opts) => { log.applied.push({ label, out: fn(selected), opts }); return true; },
    selected: () => selected,
  };
  const roam = {
    pdfUrl: () => "https://x/p.pdf",
    pinsOn: () => { log.reads += 1; return { containerUid, pins }; },
    highlightsFor: () => [],
    annotationsFor: (uid, page) => { log.annotationReads.push([uid, page]); return [{ kind: "ink", uid: "pen000001", color: "blue", paths: ["M100 200L300 400"], box: { x1: 0, y1: 0, x2: 1, y2: 1 } }]; },
    generateUid: () => "newpin001",
    block: () => block,
    pdfBlocksOnPageOf: () => pdfBlocks,
    ...(pageUrl ? { pageUrlOf: () => pageUrl } : {}),
    ...(wide ? { pdfBlocksByUrl: (url) => { (log.wideReads ??= []).push(url); return wide.filter((b) => b.string.includes(url)); } } : {}),
    io: { createBlock: async (a) => { log.creates.push(a); return a.uid || "cont00001"; } },
  };
  const source = {
    renderClip: async (spec) => { log.renders.push(spec); return render ? render(spec) : { dataURL: "data:image/png;base64,QUJD", width: 840, height: 224, via: "reader" }; },
  };
  return { env, log, deps: { roam, source, readSelection: () => selection } };
}

test("pack metadata: the Clippings group with the two command rows", () => {
  assert.equal(pack.id, "clip");
  assert.equal(pack.group, "Clippings");
  const t = fake();
  const rows = pack.commands(t.env, t.deps);
  assert.deepEqual(rows.map((r) => r.id), ["selection", "refresh"]);
  assert.deepEqual(rows.map((r) => r.label), ["Clip PDF selection", "Refresh clipping"]);
  const flat = packCommands(t.env, { packs: [pack], warn: (...a) => assert.fail(a.join(" ")) });
  assert.deepEqual(flat.map((c) => c.id), ["pack.clip.selection", "pack.clip.refresh"]);
  const refresh = rows[1].when;
  const clip = clipElementSpec({ elementId: "e", fileId: "f", size: { width: 2, height: 1 }, pin: "pin000001", pdf: "pdfblock1", page: 1, frac: FRAC });
  assert.equal(refresh.match(clip), true);
  assert.equal(refresh.match({ type: "image", customData: {} }), false);
});

test("clipping a selection writes the container and the pin, adds one image in one scene update, and links it to the pin", async () => {
  const t = fake();
  const out = await pack.clipSelection(t.env, t.deps);
  assert.equal(out.writes, 2);
  assert.equal(t.log.creates.length, 2, "at most two block creates");
  assert.equal(t.log.creates[0].string, PIN_CONTAINER_STRING);
  assert.deepEqual(t.log.creates[0].props, { plexus: { type: "regions" } });
  assert.equal(t.log.creates[1].string, "{{[[plexus-pin]]: d=pdfblock1 pg=3 f=0.1,0.2,0.5,0.1}} Water crosses");
  assert.equal(t.log.creates[1].parentUid, "cont00001");
  assert.equal(t.log.uploads.length, 1);
  assert.equal(t.log.uploads[0].type, "image/png");
  assert.equal(t.log.inserts.length, 1, "one scene update");
  assert.equal(t.log.inserts[0].label, "Clip PDF passage");
  assert.equal(t.log.applied.length, 0);
  assert.equal(t.log.files.length, 1);
  const el = t.log.inserts[0].els[0];
  assert.equal(el.fileId, t.log.files[0].id);
  assert.equal(el.link, "((newpin001))");
  assert.equal(el.customData.firebaseUrl, "https://x/clip.png");
  assert.equal(el.customData.plexus.clip.pdf, "pdfblock1");
  assert.equal(el.customData.plexus.clip.pg, 3);
  assert.deepEqual(el.customData.plexus.clip.f, FRAC);
  assert.equal("hl" in el.customData.plexus.clip, false);
  assert.equal(el.width, 420);
  assert.equal(el.height, 112);
  assert.deepEqual(t.log.renders[0].frac, FRAC);
  assert.equal(t.log.renders[0].page, 3);
});

test("an existing pin that overlaps by 0.9 is reused: no block is written and the image links to it", async () => {
  const t = fake({ containerUid: "c1", pins: [{ kind: "pdf", pg: 3, uid: "oldpin001", f: [0.1, 0.2, 0.5, 0.1] }] });
  const out = await pack.clipSelection(t.env, t.deps);
  assert.equal(out.reused, true);
  assert.equal(t.log.creates.length, 0);
  assert.equal(t.log.inserts[0].els[0].link, "((oldpin001))");
});

test("a pin in an existing container costs one create", async () => {
  const t = fake({ containerUid: "c1" });
  const out = await pack.clipSelection(t.env, t.deps);
  assert.equal(out.writes, 1);
  assert.equal(t.log.creates[0].parentUid, "c1");
});

test("with no drawing open it says so and reads, renders and writes nothing", async () => {
  const t = fake({ editor: false });
  assert.equal(await pack.clipSelection(t.env, t.deps), null);
  assert.deepEqual(t.log.toasts, ["Open a drawing first"]);
  assert.equal(t.log.reads, 0);
  assert.equal(t.log.renders.length, 0);
  assert.equal(t.log.creates.length, 0);
  assert.equal(t.log.uploads.length, 0);
  assert.equal(t.log.inserts.length, 0);
  assert.equal(await pack.clipFromHighlight(t.env, "hl0000001", t.deps), null);
  assert.equal(await pack.refreshClippings(t.env, t.deps), null);
  assert.equal(t.log.creates.length, 0);
});

test("with no selection it asks for one and writes nothing", async () => {
  const t = fake({ selection: null });
  assert.equal(await pack.clipSelection(t.env, t.deps), null);
  assert.deepEqual(t.log.toasts, ["Select text in a PDF reader first"]);
  assert.equal(t.log.creates.length + t.log.inserts.length, 0);
});

test("when nothing can render the page it toasts the way out and writes no pin", async () => {
  const t = fake({ render: () => ({ error: "no-renderer" }) });
  assert.equal(await pack.clipSelection(t.env, t.deps), null);
  assert.deepEqual(t.log.toasts, ["Open this PDF once in Roam, or install Plexus Extras"]);
  assert.equal(t.log.creates.length, 0);
  assert.equal(t.log.inserts.length, 0);
  assert.equal(t.log.uploads.length, 0);
});

test("a failed upload leaves the graph and the drawing as they were", async () => {
  const t = fake({ uploadOk: false });
  assert.equal(await pack.clipSelection(t.env, t.deps), null);
  assert.equal(t.log.toasts.at(-1), "Could not upload the clipping");
  assert.equal(t.log.creates.length, 0);
  assert.equal(t.log.inserts.length, 0);
});

test("Clip to drawing on a highlight block uses its rectangle, its text as the caption and records the highlight", async () => {
  const t = fake();
  const out = await pack.clipFromHighlight(t.env, "hl0000001", t.deps);
  assert.ok(out.id);
  assert.equal(t.log.creates[1].string, "{{[[plexus-pin]]: d=pdfblock1 pg=3 f=0.02,0.17,0.66,0.16}} Water crosses the membrane.");
  assert.equal(t.log.inserts[0].els[0].customData.plexus.clip.hl, "hl0000001");
  assert.equal(t.log.inserts[0].els[0].customData.plexus.clip.pg, 3);
});

test("a block with no highlight position, or no PDF on its page, is refused before any write", async () => {
  const noPos = fake({ block: { uid: "b1", string: "x", props: null } });
  assert.equal(await pack.clipFromHighlight(noPos.env, "b1", noPos.deps), null);
  assert.deepEqual(noPos.log.toasts, ["That highlight has no page position"]);
  const noPdf = fake({ pdfBlocks: [] });
  assert.equal(await pack.clipFromHighlight(noPdf.env, "hl0000001", noPdf.deps), null);
  assert.deepEqual(noPdf.log.toasts, ["Could not find the PDF for that highlight"]);
  assert.equal(noPos.log.creates.length + noPdf.log.creates.length, 0);
});

test("Clip to drawing finds the PDF graph-wide by the page's :pdf/url when the highlight's page holds no PDF block", async () => {
  const wide = [
    { uid: "other0001", string: "{{[[pdf]]: https://x/other.pdf}}", props: null },
    { uid: "pdfhome01", string: "{{[[pdf]]: https://x/p.pdf}}", props: null },
  ];
  const t = fake({ pdfBlocks: [], pageUrl: "https://x/p.pdf", wide });
  const out = await pack.clipFromHighlight(t.env, "hl0000001", t.deps);
  assert.ok(out, "clipped");
  assert.deepEqual(t.log.wideReads, ["https://x/p.pdf"]);
  assert.equal(t.log.renders[0].pdfUid, "pdfhome01");
  const none = fake({ pdfBlocks: [], pageUrl: "https://x/p.pdf", wide: [{ uid: "other0001", string: "{{[[pdf]]: https://x/other.pdf}}", props: null }] });
  assert.equal(await pack.clipFromHighlight(none.env, "hl0000001", none.deps), null);
  assert.deepEqual(none.log.toasts, ["Could not find the PDF for that highlight"]);
  const near = fake({ pageUrl: "https://x/p.pdf", wide });
  await pack.clipFromHighlight(near.env, "hl0000001", near.deps);
  assert.equal(near.log.wideReads, undefined, "a PDF block on the highlight's own page is found there: no graph search");
});

const clipEl = (id, over = {}) => clipElementSpec({ elementId: id, fileId: `old${id}`, url: "https://x/old.png", size: { width: 800, height: 400 }, pin: "pin000001", pdf: "pdfblock1", page: 2, frac: [0.1, 0.1, 0.5, 0.2], made: 1, ...over });

test("Refresh clipping redraws each selected clipping from its record in one scene update and writes no block", async () => {
  const a = clipEl("a");
  const b = clipEl("b", { page: 5, frac: [0.2, 0.3, 0.4, 0.1] });
  const other = { id: "z", type: "rectangle" };
  const t = fake({ selected: [a, b, other] });
  const out = await pack.refreshClippings(t.env, t.deps);
  assert.deepEqual(out.refreshed, ["a", "b"]);
  assert.equal(t.log.renders.length, 2);
  assert.deepEqual(t.log.renders.map((r) => [r.page, r.frac]), [[2, [0.1, 0.1, 0.5, 0.2]], [5, [0.2, 0.3, 0.4, 0.1]]]);
  assert.equal(t.log.creates.length, 0);
  assert.equal(t.log.applied.length, 1, "one scene update");
  assert.equal(t.log.files.length, 2);
  const [first, second, third] = t.log.applied[0].out;
  assert.notEqual(first.fileId, "olda");
  assert.equal(first.fileId, t.log.files[0].id);
  assert.equal(second.fileId, t.log.files[1].id);
  assert.equal(first.x, a.x);
  assert.equal(first.width, a.width);
  assert.equal(third, other);
});

test("the refresh a lift triggers leaves no undo step of its own; the Refresh clipping command keeps its own", async () => {
  const a = clipEl("a");
  const t = fake({ selected: [a] });
  t.env.live = () => [a];
  await pack.refreshClippingsById(t.env, t.deps, ["a"], { quiet: true, undo: false });
  assert.equal(t.log.applied[0].opts.undo, false);
  await pack.refreshClippingsById(t.env, t.deps, ["a"], { quiet: true });
  assert.notEqual(t.log.applied[1].opts.undo, false, "the default keeps the undo step");
  await pack.refreshClippings(t.env, t.deps);
  assert.notEqual(t.log.applied[2].opts.undo, false, "the command keeps its own step");
});

test("Refresh with nothing selected, or a render that fails, changes nothing", async () => {
  const none = fake({ selected: [{ id: "z", type: "rectangle" }] });
  assert.equal(await pack.refreshClippings(none.env, none.deps), null);
  assert.deepEqual(none.log.toasts, ["Select a clipping first"]);
  const bad = fake({ selected: [clipEl("a")], render: () => ({ error: "no-renderer" }) });
  assert.equal(await pack.refreshClippings(bad.env, bad.deps), null);
  assert.equal(bad.log.applied.length, 0);
  assert.equal(bad.log.files.length, 0);
  assert.equal(bad.log.toasts.at(-1), "Open this PDF once in Roam, or install Plexus Extras");
});

function readerWin(counts = {}) {
  const bump = (k) => { counts[k] = (counts[k] ?? 0) + 1; };
  const page = {
    isConnected: true,
    getAttribute: () => "2",
    getBoundingClientRect: () => { bump("pageRect"); return { left: 0, top: 0, width: 600, height: 800 }; },
    querySelectorAll: () => { bump("spans"); return []; },
  };
  page.closest = (s) => (s.includes("block-input") ? { id: "block-input-w-pdfblock1" } : s.includes("rm-pdf-container") ? {} : page);
  const range = {
    startContainer: { nodeType: 1, closest: (sel) => (sel.includes(".page") ? page : null) },
    getClientRects: () => { bump("selRects"); return [{ left: 60, top: 80, width: 300, height: 40 }]; },
    cloneRange: () => { bump("cloned"); return range; },
    toString: () => "kept text",
  };
  return { page, win: { getSelection: () => ({ isCollapsed: false, rangeCount: 1, getRangeAt: () => range, toString: () => { bump("selText"); return "kept text"; } }) } };
}

test("setup remembers a reader selection so the command still works after the list took the selection away", async () => {
  const listeners = [];
  const { win } = readerWin();
  const t = fake();
  const env = { ...t.env, win, doc: {}, listen: (target, type, fn) => { listeners.push([type, fn]); return () => {}; } };
  pack.setup(env);
  assert.equal(listeners[0][0], "selectionchange");
  listeners[0][1]();
  const out = await pack.clipSelection(env, { ...t.deps, readSelection: () => null });
  assert.ok(out, "the remembered selection was used");
  assert.equal(t.log.creates[1].string.includes("pdfblock1"), true);
  assert.equal(t.log.creates[1].string.endsWith("kept text"), true);
  assert.equal(await pack.clipSelection(env, { ...t.deps, readSelection: () => null }), null, "a remembered selection is used once");
});

test("selectionchange stays cheap: the listener keeps the page, a copy of the range and the time; measuring waits for the command", async () => {
  const listeners = [];
  const counts = {};
  const { win } = readerWin(counts);
  const t = fake();
  const env = { ...t.env, win, doc: {}, listen: (target, type, fn) => { listeners.push([type, fn]); return () => {}; } };
  pack.setup(env);
  for (let i = 0; i < 5; i += 1) listeners[0][1]();
  assert.equal(counts.cloned, 5);
  assert.equal(counts.pageRect ?? 0, 0, "no page measuring while the selection changes");
  assert.equal(counts.spans ?? 0, 0, "no text-span measuring");
  assert.equal(counts.selRects ?? 0, 0, "no range rectangles");
  assert.equal(counts.selText ?? 0, 0, "no selection text");
  const out = await pack.clipSelection(env, { ...t.deps, readSelection: () => null });
  assert.ok(out);
  assert.equal(counts.pageRect, 1, "measured once, when the command ran");
  assert.equal(counts.spans, 1);
});

test("a remembered selection older than 90 seconds, or whose page is gone, is not used", async () => {
  const listeners = [];
  const { win, page } = readerWin();
  const t = fake();
  const env = { ...t.env, win, doc: {}, listen: (target, type, fn) => { listeners.push([type, fn]); return () => {}; } };
  const realNow = Date.now;
  try {
    pack.setup(env);
    Date.now = () => 1_000_000;
    listeners[0][1]();
    Date.now = () => 1_000_000 + 91_000;
    assert.equal(await pack.clipSelection(env, { ...t.deps, readSelection: () => null }), null, "past the window");
    Date.now = () => 2_000_000;
    listeners[0][1]();
    page.isConnected = false;
    assert.equal(await pack.clipSelection(env, { ...t.deps, readSelection: () => null }), null, "the page left the document");
    page.isConnected = true;
    Date.now = () => 2_000_000 + 89_000;
    assert.ok(await pack.clipSelection(env, { ...t.deps, readSelection: () => null }), "inside the window");
  } finally { Date.now = realNow; }
});

// ---- the block menu -----------------------------------------------------------------------------------------------

function menuApi(props) {
  const commands = new Map();
  return {
    commands,
    ui: { blockContextMenu: { addCommand: (c) => { commands.set(c.label, c); }, removeCommand: ({ label }) => { commands.delete(label); } } },
    data: { pull: (pattern, [, uid]) => (pattern.includes("props") ? { ":block/props": props[uid] ?? null } : { ":block/string": "x" }) },
  };
}

test("Plexus: Clip to drawing shows only on a PDF highlight block and calls the clip handler with its uid", () => {
  const calls = [];
  const api = menuApi({ hl0000001: HL_PROPS, note00001: { ":image-size": {} } });
  installRoamMenus({ api, host: {}, actions: {}, regionref: {}, getSettings: () => ({}), clipHighlight: (uid) => calls.push(uid) });
  const item = api.commands.get("Plexus: Clip to drawing");
  assert.ok(item);
  assert.equal(item["display-conditional"]({ "block-uid": "hl0000001" }), true);
  assert.equal(item["display-conditional"]({ "block-uid": "note00001" }), false);
  assert.equal(item["display-conditional"]({ "block-uid": "none00001" }), false);
  item.callback({ "block-uid": "hl0000001" });
  assert.deepEqual(calls, ["hl0000001"]);
});

test("without a clip handler the menu item stays hidden", () => {
  const api = menuApi({ hl0000001: HL_PROPS });
  installRoamMenus({ api, host: {}, actions: {}, regionref: {}, getSettings: () => ({}) });
  assert.equal(api.commands.get("Plexus: Clip to drawing")["display-conditional"]({ "block-uid": "hl0000001" }), false);
});

test("a new clip and a refresh both hand the page's pen and typed notes to the renderer", async () => {
  const t = fake();
  await pack.clipSelection(t.env, t.deps);
  assert.deepEqual(t.log.annotationReads, [["pdfblock1", 3]]);
  assert.equal(t.log.renders[0].annotations.length, 1);
  assert.equal(t.log.renders[0].annotations[0].uid, "pen000001");
  const r = fake({ selected: [clipEl("a")] });
  await pack.refreshClippings(r.env, r.deps);
  assert.deepEqual(r.log.annotationReads, [["pdfblock1", 2]]);
  assert.equal(r.log.renders[0].annotations[0].kind, "ink");
});

test("a Roam reader without annotationsFor still clips, with no annotations", async () => {
  const t = fake();
  delete t.deps.roam.annotationsFor;
  const out = await pack.clipSelection(t.env, t.deps);
  assert.equal(out.writes, 2);
  assert.deepEqual(t.log.renders[0].annotations, []);
});

test("a new clip asks for settled edges and stores the settled frac in the pin and the image", async () => {
  const t = fake({ render: (spec) => ({ dataURL: "data:image/png;base64,QUJD", width: 840, height: 200, via: "reader", frac: [0.1, 0.21, 0.5, 0.08] }), selection: { pdfUid: "pdfblock1", page: 3, frac: FRAC, text: "Water crosses", lineFrac: 0.02 } });
  await pack.clipSelection(t.env, t.deps);
  assert.deepEqual(t.log.renders[0].settle, { lineFrac: 0.02 });
  assert.deepEqual(t.log.renders[0].frac, FRAC, "the render starts from the selection's crop");
  assert.equal(t.log.creates[1].string, "{{[[plexus-pin]]: d=pdfblock1 pg=3 f=0.1,0.21,0.5,0.08}} Water crosses");
  assert.deepEqual(t.log.inserts[0].els[0].customData.plexus.clip.f, [0.1, 0.21, 0.5, 0.08]);
});

test("a reused pin and a refresh keep the pin's frac: no settling", async () => {
  const t = fake({ containerUid: "c1", pins: [{ kind: "pdf", pg: 3, uid: "oldpin001", f: [0.1, 0.2, 0.5, 0.1] }] });
  await pack.clipSelection(t.env, t.deps);
  assert.equal(t.log.renders[0].settle, null);
  const r = fake({ selected: [clipEl("a")] });
  await pack.refreshClippings(r.env, r.deps);
  assert.equal(r.log.renders[0].settle, undefined);
});

test("Refresh clipping re-places the anchors of linked highlights and removes the anchor of a highlight that is gone", async () => {
  const { planAnchors, anchorOf } = await import("../src/model/margin.js");
  const { paintList } = await import("../src/model/clip.js");
  const a = { ...clipEl("a"), groupIds: ["g1"] };
  const before = [
    { uid: "hltea0001", color: "yellow", text: "tea", rects: [{ x: 0.2, y: 0.12, w: 0.1, h: 0.02 }] },
    { uid: "hlgone001", color: "blue", text: "gone", rects: [{ x: 0.3, y: 0.2, w: 0.1, h: 0.02 }] },
  ];
  let k = 0;
  const anchors = planAnchors([a], a, paintList(before, a.customData.plexus.clip.f), ["hltea0001", "hlgone001"], () => `an${++k}`).added;
  const t = fake({ selected: [a, ...anchors] });
  // Now the tea highlight sits lower on the page and the other one was deleted.
  t.deps.roam.highlightsFor = () => [{ ...before[0], rects: [{ x: 0.2, y: 0.22, w: 0.1, h: 0.02 }] }];
  await pack.refreshClippings(t.env, t.deps);
  const out = t.log.applied[0].out;
  const tea = out.find((e) => e.id === anchors[0].id);
  const gone = out.find((e) => e.id === anchors[1].id);
  assert.ok(tea.y > anchors[0].y + 100, "the anchor followed its highlight down the clip");
  assert.equal(tea.isDeleted, false);
  assert.equal(anchorOf(tea).uid, "hltea0001");
  assert.equal(gone.isDeleted, true);
});
