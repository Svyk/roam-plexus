import assert from "node:assert/strict";
import test from "node:test";

import * as viewer from "../src/packs/viewer.js";
import { packCommands, packSetups } from "../src/packs/registry.js";
import { makeDom } from "./viewer-dom.js";

const regionUid = "reg000001";
const chain = (over = {}) => ({
  ":block/string": "![drawing](https://x/y.png)",
  ":block/_children": [{
    ":block/uid": "mark00001", ":block/string": "{{[[plexus-export]]}}",
    ":block/_children": [{ ":block/uid": "drw000001", ":block/string": "{{[[excalidraw]]}}" }],
  }],
  ...over,
});

function setup({ focused = "blk000001", rows = [["drw000001", 1000], ["drw000002", 5000]], pulled = chain(), scripted = false, answer = {}, blockString = "", editorUid = null, scene = null } = {}) {
  const dom = makeDom();
  const toasts = [];
  const updates = [];
  const forms = [];
  const opened = [];
  const env = {
    doc: dom.doc, win: dom.win,
    api: {
      ui: { getFocusedBlock: () => (focused ? { "block-uid": focused } : null) },
      data: {
        q: () => rows,
        pull: (pattern, [, uid]) => (uid === "img000001" ? pulled : null),
        block: { update: async (a) => { updates.push(a); } },
      },
    },
    host: {
      pullBlock: () => ({ string: blockString }),
      labelSource: (uid) => ({ string: "", pageTitle: uid === "drw000002" ? "Newest page" : "Older page" }),
      blockUidFromNode: (n) => n.blockUid ?? null,
      openBlock: async (uid) => { opened.push(["host", uid]); },
    },
    scripted: () => scripted,
    toast: (m) => toasts.push(m),
    form: async (spec) => { forms.push(spec); return answer === null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...answer }; },
    listen: (t, type, fn, opts) => { t.addEventListener(type, fn, opts); return () => t.removeEventListener(type, fn, opts); },
    plexus: () => ({ open: async (uid) => { opened.push(["plexus", uid]); }, scene: (uid) => (scene && uid === editorUid ? scene : null) }),
    editor: () => (editorUid ? { drawingUid: editorUid } : null),
  };
  const rowsById = Object.fromEntries(viewer.commands(env).map((r) => [r.id, r]));
  return { dom, env, rowsById, toasts, updates, forms, opened };
}

test("pack shape: ids, labels, when and short hints; the registry keeps every row", () => {
  const { env, rowsById } = setup();
  assert.equal(viewer.id, "viewer");
  assert.equal(viewer.group, "Embeds");
  assert.deepEqual(Object.keys(rowsById).sort(), ["embed-latest", "embed-options", "open-from-image", "quicklook"]);
  for (const row of Object.values(rowsById)) {
    assert.equal(row.when, "any");
    assert.ok(row.hint.length > 0 && row.hint.length <= 60, row.hint);
    assert.ok(row.label.length <= 32);
  }
  const warned = [];
  const list = packCommands(env, { packs: [viewer], warn: (...a) => warned.push(a) });
  assert.equal(list.length, 4);
  assert.deepEqual(warned, []);
  assert.equal(list.find((c) => c.id === "pack.viewer.quicklook").interactive, true);
  assert.equal(list.find((c) => c.id === "pack.viewer.embed-latest").hint, "Adds a reference to a recently edited drawing");
});

test("quick look and embed options need an embed to be focused or hovered, and a person at the screen", async () => {
  const { rowsById, toasts, forms } = setup();
  await rowsById.quicklook.run();
  await rowsById["embed-options"].run();
  assert.deepEqual(toasts, ["Hover or Tab to a drawing on the page first", "Hover or Tab to a drawing on the page first"]);
  assert.equal(forms.length, 0);
  const s = setup({ scripted: true });
  await s.rowsById.quicklook.run();
  await s.rowsById["embed-options"].run();
  await s.rowsById["open-from-image"].run();
  assert.equal(s.toasts.length, 3);
});

test("quick look asks once (whole drawing by default) and sends the focused embed the event", async () => {
  const s = setup();
  const embed = s.dom.makeEl("span");
  embed.className = "plexus-root plexus-regionref";
  s.dom.doc.body.append(embed);
  const seen = [];
  embed.addEventListener("plexus:quicklook", (e) => seen.push(e.detail));
  s.dom.doc.activeElement = embed;
  await s.rowsById.quicklook.run();
  assert.equal(s.forms.length, 1);
  assert.equal(s.forms[0].fields[0].value, "whole");
  assert.deepEqual(seen, [{ whole: true }]);
  s.forms.length = 0;
  const again = setup({ answer: { show: "region" } });
  const e2 = again.dom.makeEl("span");
  e2.className = "plexus-regionref";
  again.dom.doc.body.append(e2);
  again.dom.doc.activeElement = e2;
  const got = [];
  e2.addEventListener("plexus:quicklook", (e) => got.push(e.detail));
  await again.rowsById.quicklook.run();
  assert.deepEqual(got, [{ whole: false }]);
  await again.rowsById.quicklook.run();
  assert.equal(again.forms[1].fields[0].value, "region");
});

test("cancelling the quick look form sends nothing; the hovered embed is found when nothing has focus", async () => {
  const s = setup({ answer: null });
  const embed = s.dom.makeEl("span");
  embed.className = "plexus-regionref";
  s.dom.doc.body.append(embed);
  s.dom.doc.querySelector = (sel) => (sel.endsWith(":hover") ? embed : null);
  const seen = [];
  embed.addEventListener("plexus:quicklook", () => seen.push(1));
  await s.rowsById.quicklook.run();
  assert.deepEqual(seen, []);
  assert.equal(viewer.targetEmbed(s.dom.doc), embed);
  assert.equal(viewer.targetEmbed({}), null);
});

test("embed options sends the focused embed its event", async () => {
  const s = setup();
  const embed = s.dom.makeEl("span");
  embed.className = "plexus-regionref";
  s.dom.doc.body.append(embed);
  s.dom.doc.activeElement = embed;
  let fired = 0;
  embed.addEventListener("plexus:embedoptions", () => { fired += 1; });
  await s.rowsById["embed-options"].run();
  assert.equal(fired, 1);
});

test("embed latest drawing: newest first in one form; Enter alone adds the newest reference to the focused block", async () => {
  const s = setup();
  await s.rowsById["embed-latest"].run();
  const field = s.forms[0].fields[0];
  assert.equal(field.value, "drw000002");
  assert.equal(field.options.length, 2);
  assert.match(field.options[0].label, /^Newest page · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepEqual(s.updates, [{ block: { uid: "blk000001", string: "((drw000002))" } }]);
});

test("embed latest drawing appends to existing text, honours the chosen drawing, lists at most five", async () => {
  const rows = Array.from({ length: 8 }, (_, i) => [`drw00000${i}`, 1000 + i]);
  const s = setup({ rows, blockString: "see  ", answer: { uid: "drw000003" } });
  await s.rowsById["embed-latest"].run();
  assert.equal(s.forms[0].fields[0].options.length, 5);
  assert.deepEqual(s.updates, [{ block: { uid: "blk000001", string: "see ((drw000003))" } }]);
  const bad = setup({ answer: { uid: "nonsense1" } });
  await bad.rowsById["embed-latest"].run();
  assert.equal(bad.updates[0].block.string, "((drw000002))");
});

test("embed latest drawing: no focused block, no drawings, a cancelled form, and a failed write", async () => {
  const a = setup({ focused: null });
  await a.rowsById["embed-latest"].run();
  assert.deepEqual(a.toasts, ["Click into a block first"]);
  assert.equal(a.forms.length, 0);
  const b = setup({ rows: [] });
  await b.rowsById["embed-latest"].run();
  assert.deepEqual(b.toasts, ["No drawings found"]);
  const c = setup({ answer: null });
  await c.rowsById["embed-latest"].run();
  assert.deepEqual(c.updates, []);
  const d = setup();
  d.env.api.data.block.update = async () => { throw new Error("nope"); };
  const warn = console.warn;
  console.warn = () => {};
  try { await d.rowsById["embed-latest"].run(); } finally { console.warn = warn; }
  assert.deepEqual(d.toasts, ["Could not add the reference"]);
});

test("open drawing from image: opens the source of a Plexus export image, says so otherwise", async () => {
  const s = setup({ focused: "img000001" });
  await s.rowsById["open-from-image"].run();
  assert.deepEqual(s.opened, [["plexus", "drw000001"]]);
  const other = setup({ focused: "img000001", pulled: chain({ ":block/string": "plain" }) });
  await other.rowsById["open-from-image"].run();
  assert.deepEqual(other.toasts, ["This image is not a Plexus export image"]);
  const none = setup({ focused: null });
  await none.rowsById["open-from-image"].run();
  assert.deepEqual(none.toasts, ["Click into the exported image block first"]);
  assert.equal(viewer.sourceOfImageBlock(s.env, null), null);
  assert.equal(viewer.sourceOfImageBlock(s.env, "zzz000000"), null);
});

test("Cmd-click on an export image opens its drawing; other clicks are left alone; cleanup removes the listener", () => {
  const s = setup();
  const cleanup = packSetups(s.env, { packs: [viewer] });
  const img = s.dom.makeEl("img");
  img.blockUid = "img000001";
  s.dom.doc.body.append(img);
  const fireClick = (extra) => {
    const ev = { type: "click", target: img, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...extra };
    for (const fn of s.dom.doc.listeners.click ?? []) fn(ev);
    return ev;
  };
  assert.equal(fireClick({}).prevented, undefined);
  assert.equal(fireClick({ metaKey: true, shiftKey: true }).prevented, undefined);
  assert.equal(fireClick({ metaKey: true, target: s.dom.makeEl("div") }).prevented, undefined);
  const hit = fireClick({ metaKey: true });
  assert.equal(hit.prevented, true);
  assert.equal(hit.stopped, true);
  assert.deepEqual(s.opened, [["plexus", "drw000001"]]);
  const plain = s.dom.makeEl("img");
  plain.blockUid = "zzz000000";
  assert.equal(fireClick({ ctrlKey: true, target: plain }).prevented, undefined);
  const inside = s.dom.makeEl("img");
  inside.blockUid = "img000001";
  const card = s.dom.makeEl("span");
  card.className = "plexus-regionref";
  card.append(inside);
  assert.equal(fireClick({ metaKey: true, target: inside }).prevented, undefined);
  cleanup();
  assert.equal((s.dom.doc.listeners.click ?? []).length, 0);
});

test("the pack's click listener costs nothing without a modifier and does no lookup", () => {
  const s = setup();
  let pulls = 0;
  s.env.api.data.pull = () => { pulls += 1; return null; };
  const cleanup = packSetups(s.env, { packs: [viewer] });
  const img = s.dom.makeEl("img");
  for (let i = 0; i < 1000; i += 1) for (const fn of s.dom.doc.listeners.click) fn({ target: img });
  assert.equal(pulls, 0);
  cleanup();
});

const pngBytes = (w, h) => {
  const b = new Uint8Array(32);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};

test("quick look with an editor open shows the current drawing from an in-memory export", async () => {
  const calls = [];
  const scene = { exportPng: async (ids, opts) => { calls.push([ids, opts]); return new Blob([pngBytes(400 * opts.scale, 300 * opts.scale)], { type: "image/png" }); } };
  const s = setup({ editorUid: "drw000001", scene });
  const cleanup = packSetups(s.env, { packs: [viewer] });
  await s.rowsById.quicklook.run();
  assert.deepEqual(calls[0], [null, { scale: 1 }]);
  assert.ok(calls.slice(1).every(([, o]) => o.scale === 2), "only a 2x export may follow the first paint");
  assert.equal(s.toasts.length, 0);
  assert.equal(s.forms.length, 0);
  assert.equal(s.updates.length, 0);
  assert.ok(s.dom.doc.body.children.some((c) => c.classes.has("plexus-lightbox")));
  cleanup();
  assert.equal(s.dom.doc.body.children.filter((c) => c.classes.has("plexus-lightbox")).length, 0);
});

test("quick look with an editor open and no export says so; with neither it asks for an embed", async () => {
  const none = setup({ editorUid: "drw000001", scene: { exportPng: async () => null } });
  await none.rowsById.quicklook.run();
  assert.deepEqual(none.toasts, ["Could not show this drawing"]);
  const bare = setup({ editorUid: "drw000001" });
  await bare.rowsById.quicklook.run();
  assert.deepEqual(bare.toasts, ["Could not show this drawing"]);
  const gone = setup();
  await gone.rowsById.quicklook.run();
  assert.deepEqual(gone.toasts, ["Hover or Tab to a drawing on the page first"]);
});
