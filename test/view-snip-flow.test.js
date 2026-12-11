import assert from "node:assert/strict";
import test from "node:test";

import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { createSnipFlow, showActionToast } from "../src/view/snip-flow.js";
import { parseRegion } from "../src/model/region.js";
import { snipString } from "../src/model/snip.js";

const tick = () => new Promise((r) => setTimeout(r, 0));

function rig({ regions = [], refs = [], pages = {}, clipboard = true, thumbnail = null } = {}) {
  const doc = new FakeDoc();
  const log = { created: [], blocks: [], deleted: [], toasts: [], copied: [], pages: [], written: [] };
  const host = {
    regionsOf: () => regions,
    createRegion: async (d, string) => { log.created.push({ d, string }); return "newRg"; },
    createBlock: async (b) => { log.blocks.push(b); return `blk${log.blocks.length}`; },
    deleteBlock: async (uid) => { log.deleted.push(uid); },
  };
  const api = {
    util: { dateToPageUid: () => "12-10-2026", dateToPageTitle: () => "December 10th, 2026" },
    data: {
      q: () => refs.map((u) => [u]),
      pull: (pattern, [, uid]) => {
        if (pattern.includes(":node/title")) return pages[uid] ? { ":node/title": pages[uid] } : null;
        return { ":block/order": 2, ":block/_children": [{ ":block/uid": "parentP" }] };
      },
      page: { create: async (p) => { log.pages.push(p); } },
    },
  };
  const win = {
    navigator: { clipboard: clipboard ? { writeText: async (t) => { log.copied.push(t); }, write: async (items) => { log.written.push(items); } } : { writeText: async () => { throw new Error("denied"); } } },
    ClipboardItem: class { constructor(parts) { this.parts = parts; } },
    Blob: class { constructor(parts, o) { this.parts = parts; this.type = o.type; } },
    FileReader: class { readAsDataURL() { this.result = "data:image/png;base64,AAAA"; this.onload(); } },
  };
  const flow = createSnipFlow({ host, api, doc, win, toast: (m, o) => log.toasts.push(m), thumbnail, now: () => 0, setTimeout: () => 1, clearTimeout: () => {} });
  const toastEl = () => doc.body.findAll("plexus-snip-toast")[0] ?? null;
  const press = async (label) => {
    const button = toastEl().children.find((c) => c.textContent === label);
    assert.ok(button, `no ${label} button`);
    fire(button, "click", {});
    await tick();
    await tick();
  };
  return { doc, log, flow, toastEl, press };
}

const rect = { x1: 10, y1: 20, x2: 110, y2: 70 };

test("a new snip writes one region block, copies the ref and offers today and undo", async () => {
  const t = rig();
  const out = await t.flow.snip({ drawingUid: "drawD", rect, elements: [] });
  assert.equal(out.uid, "newRg");
  assert.equal(out.created, true);
  assert.equal(t.log.created.length, 1);
  const region = parseRegion(t.log.created[0].string);
  assert.equal(region.kind, "box");
  assert.deepEqual(region.b, [10, 20, 100, 50]);
  assert.equal(region.caption, "Snip 1");
  assert.deepEqual(t.log.copied, ["((newRg))"]);
  const el = t.toastEl();
  assert.equal(el.children[0].textContent, "Snipped. Paste it in any block.");
  assert.deepEqual(el.children.slice(1).map((c) => c.textContent), ["Insert on today's page", "Undo"]);
});

test("the same box twice reuses the block and has no Undo", async () => {
  const string = snipString({ drawingUid: "drawD", box: [10, 20, 100, 50], caption: "Old" });
  const t = rig({ regions: [{ uid: "oldRg", string, region: parseRegion(string) }] });
  const out = await t.flow.snip({ drawingUid: "drawD", rect });
  assert.equal(out.uid, "oldRg");
  assert.equal(out.created, false);
  assert.equal(t.log.created.length, 0);
  assert.equal(t.toastEl().children[0].textContent, "Same snip as before. Paste it in any block.");
  assert.deepEqual(t.toastEl().children.slice(1).map((c) => c.textContent), ["Insert on today's page"]);
});

test("a blocked clipboard still keeps the snip and says so", async () => {
  const t = rig({ clipboard: false });
  await t.flow.snip({ drawingUid: "drawD", rect });
  assert.equal(t.toastEl().children[0].textContent, "Snipped, but the clipboard was blocked.");
});

test("the picture follows on the clipboard as text/html with the plain ref", async () => {
  const t = rig({ thumbnail: async () => ({ size: 3 }) });
  await t.flow.snip({ drawingUid: "drawD", rect });
  await tick(); await tick(); await tick();
  assert.equal(t.log.written.length, 1);
  const parts = t.log.written[0][0].parts;
  assert.deepEqual(parts["text/plain"].parts, ["((newRg))"]);
  assert.match(parts["text/html"].parts[0], /<img[^>]+alt="\(\(newRg\)\)"/);
});

test("Insert on today's page creates the page when missing, then Undo removes both blocks", async () => {
  const t = rig();
  await t.flow.snip({ drawingUid: "drawD", rect });
  await t.press("Insert on today's page");
  assert.deepEqual(t.log.pages, [{ page: { title: "December 10th, 2026", uid: "12-10-2026" } }]);
  assert.deepEqual(t.log.blocks, [{ parentUid: "12-10-2026", order: "last", string: "((newRg))" }]);
  assert.equal(t.toastEl().children[0].textContent, "Added to today's page.");
  await t.press("Undo");
  assert.deepEqual(t.log.deleted, ["blk1", "newRg"]);
});

test("Insert on today's page uses the page when it is there", async () => {
  const t = rig({ pages: { "12-10-2026": "December 10th, 2026" } });
  await t.flow.snip({ drawingUid: "drawD", rect });
  await t.press("Insert on today's page");
  assert.equal(t.log.pages.length, 0);
  assert.equal(t.log.blocks.length, 1);
});

test("Insert below puts the ref right after the picture's block", async () => {
  const t = rig();
  await t.flow.snip({ drawingUid: "drawD", rect, belowOf: "picB" });
  await t.press("Insert below");
  assert.deepEqual(t.log.blocks, [{ parentUid: "parentP", order: 3, string: "((newRg))" }]);
});

test("Undo keeps a snip that other blocks already use", async () => {
  const t = rig({ refs: ["a", "b"] });
  await t.flow.snip({ drawingUid: "drawD", rect });
  await t.press("Undo");
  assert.deepEqual(t.log.deleted, []);
  assert.deepEqual(t.log.toasts, ["Kept the snip: 2 blocks use it"]);
});

test("quiet runs write without clipboard or toast; a small box writes nothing", async () => {
  const t = rig();
  const out = await t.flow.snip({ drawingUid: "drawD", rect, quiet: true });
  assert.equal(out.uid, "newRg");
  assert.equal(t.log.copied.length, 0);
  assert.equal(t.toastEl(), null);
  assert.equal(await t.flow.snip({ drawingUid: "drawD", rect: { x1: 0, y1: 0, x2: 4, y2: 40 } }), null);
  assert.deepEqual(t.log.toasts, ["Drag a bigger box to snip"]);
  assert.equal(t.log.created.length, 1);
});

test("an action toast closes on its action and on dispose", () => {
  const doc = new FakeDoc();
  let ran = 0;
  const { element, close } = showActionToast({ doc, message: "Hi", actions: [{ label: "Go", run: () => { ran += 1; } }], setTimeout: () => 1, clearTimeout: () => {} });
  assert.equal(element.parentNode, doc.body);
  fire(element.children[1], "click", {});
  assert.equal(element.parentNode, null);
  close();
  return tick().then(() => assert.equal(ran, 1));
});
