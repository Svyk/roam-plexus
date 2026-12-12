import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as browser from "../src/packs/browser.js";
import { closeSidePanel } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

function fakeEnv({ elements = [], regions = [] } = {}) {
  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);
  const inserts = [];
  const created = [];
  const app = {
    state: { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, currentItemStrokeColor: "#336699" },
    getSceneElementsIncludingDeleted: () => elements,
    files: { fileA: { id: "fileA", dataURL: "data:image/png;base64,AAAA", mimeType: "image/png" } },
  };
  const ed = { app, el: canvasEl, outer, drawingUid: "uid000001" };
  let k = 0;
  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: (b) => `blob:${b.id}`, revokeObjectURL: () => {} } },
    editor: () => ed,
    need: () => ed,
    all: (a) => a.getSceneElementsIncludingDeleted(),
    live: (a) => a.getSceneElementsIncludingDeleted().filter((e) => !e.isDeleted),
    select: () => true,
    setAppState: () => true,
    insert: (e, label, els) => { inserts.push({ label, els }); return true; },
    apply: () => true,
    toast: () => {},
    scripted: () => false,
    form: async () => null,
    pick: async () => null,
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ thumbnail: async () => null, open: async () => {}, run: async () => ({ ok: true }) }),
    host: {
      blockInfo: () => ({ pageUid: "pageUid01" }),
      regionsOf: () => regions,
      createRegion: async (drawingUid, text) => { created.push({ drawingUid, text }); return "newregion1"; },
    },
    api: { data: { q: () => [] } },
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };
  return { env, doc, canvasEl, inserts, created };
}

const panelOf = (doc) => doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
const activePane = (doc) => panelOf(doc).findAll("plexus-sp-pane").find((p) => !p.hidden);
const tiles = (doc) => activePane(doc).findAll("plexus-rb-tile");
const nameOf = (t) => t.findAll("plexus-rb-name")[0].textContent;
const tileNamed = (doc, name) => tiles(doc).find((t) => nameOf(t) === name);
const mainOf = (t) => t.findAll("plexus-rb-main")[0];
const finish = (cleanup) => { cleanup?.(); closeSidePanel(); };
const select = (t) => fire(mainOf(t), "click", { ctrlKey: true, metaKey: true });
async function openAll(s) {
  browser.commands(s.env).find((r) => r.id === "browse").run({});
  await settle();
}
const frame = () => el("f1", "frame", 0, 0, 100, 100, { name: "Garden" });
const image = () => el("img1", "image", 0, 0, 1200, 600, { fileId: "fileA" });
const centreOf = (els) => {
  const x0 = Math.min(...els.map((e) => e.x));
  const x1 = Math.max(...els.map((e) => e.x + e.width));
  const y0 = Math.min(...els.map((e) => e.y));
  const y1 = Math.max(...els.map((e) => e.y + e.height));
  return [(x0 + x1) / 2, (y0 + y1) / 2];
};
const dropOn = async (s, tile, x = 600, y = 300) => {
  fire(mainOf(tile), "dragstart", { dataTransfer: {} });
  fire(s.canvasEl, "drop", { clientX: x, clientY: y });
  await settle();
};

test("frame drop reuses an existing region block and centres the card on the drop point", async () => {
  const s = fakeEnv({ elements: [frame()], regions: [{ uid: "regionabc", region: { kind: "frame", frameId: "f1" } }] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  await dropOn(s, tileNamed(s.doc, "Garden"));
  assert.equal(s.created.length, 0);
  assert.equal(s.inserts.length, 1);
  const card = s.inserts[0].els.find((e) => JSON.stringify(e).includes("((regionabc))"));
  assert.ok(card);
  assert.deepEqual(centreOf(s.inserts[0].els), [600, 300]);
  finish(cleanup);
});

test("frame drop creates a frame region under the drawing when none exists", async () => {
  const s = fakeEnv({ elements: [frame()], regions: [{ uid: "other0001", region: { kind: "frame", frameId: "zzz" } }] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  await dropOn(s, tileNamed(s.doc, "Garden"));
  assert.equal(s.created.length, 1);
  assert.equal(s.created[0].drawingUid, "uid000001");
  assert.match(s.created[0].text, /k=frame/);
  assert.match(s.created[0].text, /fr=f1/);
  assert.equal(s.inserts.length, 1);
  assert.ok(s.inserts[0].els.some((e) => JSON.stringify(e).includes("((newregion1))")));
  finish(cleanup);
});

test("image drop copies the picture at the drop point, ratio kept, longest side 480", async () => {
  const s = fakeEnv({ elements: [image()] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  await dropOn(s, tileNamed(s.doc, "Image 1"));
  assert.equal(s.inserts.length, 1);
  const [pic] = s.inserts[0].els;
  assert.equal(pic.type, "image");
  assert.equal(pic.fileId, "fileA");
  assert.notEqual(pic.id, "img1");
  assert.equal(pic.width, 480);
  assert.equal(pic.height, 240);
  assert.deepEqual(centreOf([pic]), [600, 300]);
  finish(cleanup);
});

test("a small image keeps its own size", async () => {
  const s = fakeEnv({ elements: [el("img1", "image", 0, 0, 200, 100, { fileId: "fileA" })] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  await dropOn(s, tileNamed(s.doc, "Image 1"));
  assert.equal(s.inserts[0].els[0].width, 200);
  assert.equal(s.inserts[0].els[0].height, 100);
  finish(cleanup);
});

test("a frame and an image together land as one row and one insert", async () => {
  const s = fakeEnv({ elements: [frame(), image()], regions: [{ uid: "regionabc", region: { kind: "frame", frameId: "f1" } }] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const f = tileNamed(s.doc, "Garden");
  const i = tileNamed(s.doc, "Image 1");
  select(f); select(i);
  await dropOn(s, f);
  assert.equal(s.inserts.length, 1);
  assert.equal(s.inserts[0].label, "Insert 2 items");
  assert.ok(s.inserts[0].els.some((e) => e.type === "image"));
  assert.ok(s.inserts[0].els.some((e) => JSON.stringify(e).includes("((regionabc))")));
  finish(cleanup);
});

test("the + button inserts a frame card and an image at the canvas centre", async () => {
  const s = fakeEnv({ elements: [frame(), image()], regions: [{ uid: "regionabc", region: { kind: "frame", frameId: "f1" } }] });
  const cleanup = browser.setup(s.env);
  await openAll(s);
  const f = tileNamed(s.doc, "Garden");
  fire(f.findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.equal(s.inserts.length, 1);
  assert.deepEqual(centreOf(s.inserts[0].els), [500, 300]);
  const i = tileNamed(s.doc, "Image 1");
  fire(i.findAll("plexus-rb-insert")[0], "click", {});
  await settle();
  assert.equal(s.inserts.length, 2);
  assert.equal(s.inserts[1].els[0].type, "image");
  assert.deepEqual(centreOf(s.inserts[1].els), [500, 300]);
  finish(cleanup);
});
