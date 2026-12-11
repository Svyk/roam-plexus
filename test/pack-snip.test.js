import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { parseRegion } from "../src/model/region.js";
import { SNIP_HTML_MARK, isSnipPicture, snipMeta, snipString } from "../src/model/snip.js";
import * as snip from "../src/packs/snip.js";
import { SNIP_EVENT } from "../src/view/regionref.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

const REGION_UID = "rgnBox001";
const OTHER_UID = "rgnBox002";

function fakeEnv({ editor = true, scripted = false, answers = null, elements = [], hash = "h1", settings = {} } = {}) {
  const doc = new FakeDoc();
  doc.execCommand = (cmd, _ui, text) => { log.exec.push([cmd, text]); return true; };
  const canvas = doc.createElement("canvas");
  const el = doc.createElement("div");
  el.append(canvas);
  doc.body.append(el);
  doc.elementFromPoint = () => canvas;
  const log = { toasts: [], inserts: [], applied: [], files: [], created: [], opened: [], exec: [], listeners: new Set() };
  const handlers = { open: new Set(), close: new Set() };
  const scene = [baseElement("e1", "rectangle", 0, 0, 400, 300), ...elements];
  const app = { state: { width: 800, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 }, getSceneElements: () => scene };
  const ed = { app, el, outer: el, drawingUid: "openDraw1" };
  const blocks = {
    [REGION_UID]: { string: snipString({ drawingUid: "srcDraw01", box: [10, 10, 100, 50], caption: "Pump" }) },
    [OTHER_UID]: { string: snipString({ drawingUid: "openDraw1", box: [10, 10, 100, 50], caption: "Self" }) },
  };
  let k = 0;
  const linkHandlers = new Set();
  const env = {
    doc,
    win: {
      FileReader: class { readAsDataURL() { this.result = "data:image/png;base64,AAAA"; this.onload(); } },
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (t) => clearTimeout(t),
    },
    api: { data: { q: () => [], pull: () => null } },
    editor: () => (editor ? ed : null),
    need: () => (editor ? ed : (log.toasts.push("need"), null)),
    live: (a) => a.getSceneElements(),
    insert: (e, label, els) => { log.inserts.push({ label, els }); return true; },
    apply: (e, label, fn, opts) => { log.applied.push({ label, out: fn(scene), opts }); return true; },
    addFiles: (e, files) => { log.files.push(...files); return true; },
    toast: (m) => log.toasts.push(m),
    scripted: () => scripted,
    form: async (spec) => { log.form = spec; return answers; },
    newId: () => `n${++k}`,
    listen: (target, type, fn, opts) => { target.addEventListener(type, fn, opts); return () => target.removeEventListener(type, fn, opts); },
    settings: () => settings,
    plexus: () => ({
      thumbnail: async () => ({ type: "image/png" }),
      open: async (uid, opts) => { log.opened.push([uid, opts]); },
      addEventListener: (type, fn) => linkHandlers.add(fn),
      removeEventListener: (type, fn) => linkHandlers.delete(fn),
    }),
    host: {
      pullBlock: (uid) => (blocks[uid] ? { uid, string: blocks[uid].string } : null),
      drawing: () => ({ elements: [baseElement("s1", "rectangle", 0, 0, 300, 200)], appState: {}, hash }),
      regionsOf: () => [],
      createRegion: async (d, string) => { log.created.push({ d, string }); return "newSnip01"; },
    },
    onEditorOpen: (fn) => { handlers.open.add(fn); return () => handlers.open.delete(fn); },
    onEditorClose: (fn) => { handlers.close.add(fn); return () => handlers.close.delete(fn); },
  };
  const openEditor = () => { for (const fn of handlers.open) fn(ed); };
  return { env, doc, ed, log, scene, canvas, handlers, linkHandlers, openEditor };
}

test("one command row with when, hint, interactive and the scissors icon", () => {
  const { env } = fakeEnv();
  const rows = snip.commands(env);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.id, "snip");
  assert.equal(row.label, "Snip part of drawing");
  assert.equal(row.when, "any");
  assert.equal(row.interactive, true);
  assert.equal(row.icon, "scissors");
  assert.equal(row.hotkey, "Shift+Alt+S");
  assert.ok(row.hint.length > 0);
  assert.equal(snip.group, "Regions");
});

test("a scripted run writes the snip from x, y, w, h answers and shows nothing", async () => {
  const { env, doc, log } = fakeEnv({ scripted: true, answers: { x: 5, y: 6, w: 120, h: 40 } });
  const uid = await snip.commands(env)[0].run();
  assert.equal(uid, "newSnip01");
  assert.deepEqual(log.form.fields.map((f) => f.key), ["x", "y", "w", "h"]);
  const region = parseRegion(log.created[0].string);
  assert.equal(region.kind, "box");
  assert.equal(region.drawingUid, "openDraw1");
  assert.deepEqual(region.b, [5, 6, 120, 40]);
  assert.equal(doc.body.findAll("plexus-snip-toast").length, 0);
  assert.equal(doc.body.findAll("plexus-snip-tool").length, 0);
});

test("a scripted run with a too small box writes nothing; no drawing asks for one", async () => {
  let t = fakeEnv({ scripted: true, answers: { x: 0, y: 0, w: 4, h: 40 } });
  assert.equal(await snip.commands(t.env)[0].run(), null);
  assert.equal(t.log.created.length, 0);
  t = fakeEnv({ editor: false });
  assert.equal(await snip.commands(t.env)[0].run(), null);
  assert.deepEqual(t.log.toasts, ["need"]);
});

test("the command opens the tool over the drawing; running it again closes it", async () => {
  const { env, doc } = fakeEnv();
  const first = snip.commands(env)[0].run();
  assert.equal(doc.body.findAll("plexus-snip-tool").length, 1);
  assert.equal(await snip.commands(env)[0].run(), null);
  assert.equal(await first, null);
  assert.equal(doc.body.findAll("plexus-snip-tool").length, 0);
});

test("placing a region picture adds the file and a linked image", async () => {
  const { env, ed, log } = fakeEnv();
  const id = await snip.placeRegionPicture(env, ed, REGION_UID, { x: 100, y: 100 });
  assert.ok(id);
  assert.equal(log.files.length, 1);
  const el = log.inserts[0].els[0];
  assert.equal(el.type, "image");
  assert.equal(el.link, `((${REGION_UID}))`);
  assert.equal(snipMeta(el).uid, REGION_UID);
  assert.ok(isSnipPicture(el));
  assert.equal(await snip.placeRegionPicture(env, ed, "notThere1", { x: 0, y: 0 }), null);
});

test("refresh redraws only stale pictures of other drawings, without an undo step", async () => {
  const stale = { ...baseElement("p1", "image", 0, 0, 100, 50), fileId: "f0", customData: { plexusSnip: { uid: REGION_UID, hash: "old" } } };
  const self = { ...baseElement("p2", "image", 0, 0, 100, 50), fileId: "f0", customData: { plexusSnip: { uid: OTHER_UID, hash: "old" } } };
  const { env, ed, log } = fakeEnv({ elements: [stale, self] });
  assert.equal(await snip.refreshPictures(env, ed), 1);
  assert.equal(log.applied.length, 1);
  assert.deepEqual(log.applied[0].opts, { undo: false });
  const out = log.applied[0].out.find((e) => e.id === "p1");
  assert.notEqual(out.fileId, "f0");
  assert.notEqual(snipMeta(out).hash, "old");
  assert.equal(log.applied[0].out.find((e) => e.id === "p2").fileId, "f0");
  assert.equal(await snip.refreshPictures(env, { ...ed, app: { ...ed.app, getSceneElements: () => [{ ...stale, customData: { plexusSnip: { uid: REGION_UID, hash: snipMeta(out).hash } } }] } }), 0);
});

test("setup: pasting our snip into a block writes the plain ref", () => {
  const { env, doc, log } = fakeEnv();
  const off = snip.setup(env);
  const ta = doc.createElement("textarea");
  ta.closest = () => null;
  doc.body.append(ta);
  const data = { "text/plain": `((${REGION_UID}))`, "text/html": `<img ${SNIP_HTML_MARK}"${REGION_UID}" src="data:image/png;base64,A">` };
  const e = fire(ta, "paste", { clipboardData: { getData: (t) => data[t] ?? "" }, stopImmediatePropagation() {} });
  assert.equal(e.defaultPrevented, true);
  assert.deepEqual(log.exec, [["insertText", `((${REGION_UID}))`]]);
  const plain = fire(ta, "paste", { clipboardData: { getData: (t) => (t === "text/plain" ? "hello" : "") } });
  assert.equal(plain.defaultPrevented, false);
  off();
});

test("setup: a region ref pasted on the canvas places its picture; link setting keeps the text", async () => {
  for (const [settings, placed] of [[{}, 1], [{ pasteRefs: "link" }, 0]]) {
    const { env, doc, ed, log, openEditor } = fakeEnv({ settings });
    const off = snip.setup(env);
    openEditor();
    fire(ed.el, "pointermove", { clientX: 200, clientY: 150 });
    const e = fire(doc.body, "paste", { clipboardData: { files: [], getData: (t) => (t === "text/plain" ? `((${REGION_UID}))` : "") }, stopImmediatePropagation() {} });
    await settle();
    assert.equal(e.defaultPrevented, placed === 1);
    assert.equal(log.inserts.length, placed);
    off();
  }
});

test("setup: a link click on a region opens it zoomed (Shift: in the sidebar); the hover bar's Snip opens the tool", async () => {
  const { env, doc, log, linkHandlers } = fakeEnv();
  const off = snip.setup(env);
  assert.equal(linkHandlers.size, 1);
  let prevented = false;
  const [fn] = linkHandlers;
  fn({ uid: REGION_UID, preventDefault() { prevented = true; } });
  await settle();
  assert.equal(prevented, true);
  assert.deepEqual(log.opened, [[REGION_UID, { region: true, sidebar: false }]]);
  fn({ uid: REGION_UID, sidebar: true, preventDefault() {} });
  await settle();
  assert.deepEqual(log.opened.at(-1), [REGION_UID, { region: true, sidebar: true }], "Shift opens it in the sidebar");
  fn({ uid: "plainBlk1", preventDefault() { throw new Error("no"); } });
  const img = doc.createElement("img");
  img.getBoundingClientRect = () => ({ left: 10, top: 10, width: 300, height: 200 });
  doc.body.append(img);
  fire(doc.body, SNIP_EVENT, { detail: { img, drawingUid: "srcDraw01", sceneRect: [0, 0, 300, 200], blockUid: "blk000001" } });
  await settle();
  assert.equal(doc.body.findAll("plexus-snip-tool").length, 1);
  off();
  assert.equal(linkHandlers.size, 0);
  assert.equal(doc.body.findAll("plexus-snip-tool").length, 0);
  assert.equal(doc.listeners.length, 0);
});

function hoverRig({ withFullscreen }) {
  const { env, doc } = fakeEnv();
  const off = snip.setup(env);
  const img = doc.createElement("img");
  img.getBoundingClientRect = () => ({ left: 100, top: 50, right: 400, bottom: 250, width: 300, height: 200 });
  const resize = doc.createElement("div");
  const fsRect = { left: 376, top: 50, right: 400, bottom: 74, width: 24, height: 24 };
  if (withFullscreen) {
    const fs = doc.createElement("a");
    fs.getBoundingClientRect = () => fsRect;
    resize.querySelector = (sel) => (sel === "a.bp3-icon-fullscreen" ? fs : null);
  } else {
    resize.querySelector = () => null;
  }
  img.matches = (sel) => sel === "img.rm-inline-img--excalidraw";
  img.closest = (sel) => (sel === ".rm-inline-img__resize" ? resize : null);
  doc.body.append(img);
  fire(img, "pointerover", {});
  const btn = doc.body.findAll("plexus-snip-preview")[0];
  return { off, btn, fsRect };
}

test("setup: the preview scissors sit left of Roam's full-screen button and do not overlap it", () => {
  const { off, btn, fsRect } = hoverRig({ withFullscreen: true });
  const left = parseInt(btn.style.left, 10);
  assert.ok(left + 28 <= fsRect.left, "the scissors end before the full-screen button starts");
  assert.equal(parseInt(btn.style.top, 10), fsRect.top);
  off();
});

test("setup: without a full-screen button the scissors keep clear of the top-right corner", () => {
  const { off, btn } = hoverRig({ withFullscreen: false });
  assert.equal(btn.style.left, "336px");
  assert.equal(btn.style.top, "54px");
  off();
});
