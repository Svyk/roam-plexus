import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { treeHash, readMdTree, mdTreePattern } from "../src/model/md-image.js";
import * as md from "../src/packs/mdimage.js";
import { budget } from "./helpers-bench.js";

// blocks: uid -> { string, heading?, title?, children?: [uid] }
function fakeApi(blocks, { failWrite = false } = {}) {
  const pulls = [];
  const writes = [];
  const build = (uid) => {
    const b = blocks[uid];
    if (!b) return null;
    const out = { ":block/uid": uid };
    if (b.title != null) out[":node/title"] = b.title;
    else out[":block/string"] = b.string;
    if (b.heading) out[":block/heading"] = b.heading;
    if (b.children?.length) out[":block/children"] = b.children.map((c, k) => ({ ...build(c), ":block/order": k }));
    return out;
  };
  const api = {
    data: {
      pull: (pattern, [attr, uid]) => {
        pulls.push([pattern, uid]);
        if (attr === ":node/title") {
          const hit = Object.keys(blocks).find((k) => blocks[k].title === uid);
          return hit ? { ":block/uid": hit } : null;
        }
        return build(uid);
      },
      block: {
        update: async ({ block }) => {
          if (failWrite) throw new Error("nope");
          writes.push(block);
          blocks[block.uid] = { ...blocks[block.uid], string: block.string };
        },
      },
    },
  };
  return { api, pulls, writes };
}

const mdEl = (id, uid, extra = {}) => ({
  ...baseElement(id, "image", 10, 20, 250, 40), fileId: "old", status: "saved", scale: [1, 1], link: `((${uid}))`,
  customData: { plexusMd: { uid, hash: "stale", width: 500, style: "plain" } }, ...extra,
});

function fakeEnv({ blocks = {}, live = [], selected = null, forms = [], pick = null, scripted = false, editor = true, addFiles = true, failWrite = false, host = {} } = {}) {
  const toasts = [];
  const writes = [];
  const files = [];
  const opened = [];
  const { api, pulls, writes: blockWrites } = fakeApi(blocks, { failWrite });
  let k = 0;
  const app = { state: { theme: "light" } };
  const ed = { app, drawingUid: "drawing01", el: { focus: () => {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800 }) } };
  const env = {
    doc: {}, win: null, api,
    host: { openBlock: async (uid, o) => opened.push([uid, o]), ...host },
    need: () => (editor ? ed : (toasts.push("need"), null)),
    editor: () => (editor ? ed : null),
    all: () => live,
    selected: () => (selected ?? live).filter((el) => !el.isDeleted),
    toast: (m) => toasts.push(m),
    apply: (_ed, label, next, opts) => { writes.push({ label, next: next(live), opts }); return true; },
    insert: (_ed, label, elements) => { writes.push({ label, elements }); return true; },
    form: async (spec) => { env.lastForm = spec; const v = forms.shift(); return v === undefined ? null : v; },
    addFiles: (_ed, list) => { files.push(...list); return addFiles; },
    newId: () => `n${++k}`,
    center: () => ({ x: 400, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.5,
    scripted: () => scripted,
    pickBlock: (opts) => {
      env.pickerOpts = opts;
      setTimeout(() => {
        if (pick) { opts.onClose?.({ picked: true }); opts.onPick(pick); } else opts.onClose?.({ picked: false });
      }, 0);
      return { close: () => {} };
    },
  };
  return { env, toasts, writes, files, pulls, blockWrites, opened };
}

const row = (env, id) => md.commands(env).find((r) => r.id === id);
const BLOCKS = () => ({
  blk000001: { string: "Hello **world** ((ref000001))", children: ["kid000001"] },
  kid000001: { string: "child" },
  ref000001: { string: "referenced" },
  pag000001: { title: "My page", children: ["kid000001"] },
});
const hashOf = (blocks, uid) => {
  const { api } = fakeApi(blocks);
  const tree = readMdTree(api.data.pull(mdTreePattern(), [":block/uid", uid]));
  const refs = new Map();
  for (const m of JSON.stringify(tree).matchAll(/\(\(([A-Za-z0-9_-]+)\)\)/g)) if (blocks[m[1]]) refs.set(m[1], blocks[m[1]].string ?? blocks[m[1]].title);
  return treeHash(tree, refs);
};

test("pack shape: ids, labels, when and hints", () => {
  const rows = md.commands(fakeEnv().env);
  assert.equal(md.id, "mdimage");
  assert.equal(md.group, "Embeds");
  assert.deepEqual(rows.map((r) => r.label), ["Markdown image from block…", "Edit markdown image…", "Refresh markdown images", "Markdown image to text", "Markdown image to live embed", "Live embed to markdown image", "Render block as image…", "Paste text as Markdown image…"]);
  for (const r of rows) {
    assert.ok(r.label.length <= 30 && r.when && r.hint && r.hint.length <= 60);
  }
  const edit = rows.find((r) => r.id === "edit");
  assert.equal(edit.when.max, 1);
  assert.equal(edit.when.match(mdEl("a", "blk000001")), true);
  assert.equal(edit.when.match({ type: "image" }), false);
});

test("every command does nothing without an editor", async () => {
  for (const r of md.commands(fakeEnv().env)) {
    const f = fakeEnv({ editor: false, blocks: BLOCKS(), live: [mdEl("a", "blk000001")] });
    await row(f.env, r.id).run({});
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.toasts, ["need"]);
  }
});

test("insert: a picked block becomes one centred SVG image with a block link and metadata", async () => {
  const f = fakeEnv({ blocks: BLOCKS(), pick: { kind: "block", uid: "blk000001", ref: "((blk000001))" } });
  await row(f.env, "insert").run({});
  assert.equal(f.writes.length, 1);
  const [img] = f.writes[0].elements;
  assert.equal(img.type, "image");
  assert.equal(img.link, "((blk000001))");
  assert.equal(img.width, 500);
  assert.equal(img.x, 400 - 250);
  assert.ok(Number.isFinite(img.height) && img.y === Math.round(300 - img.height / 2));
  assert.deepEqual(img.customData.plexusMd, { uid: "blk000001", hash: hashOf(BLOCKS(), "blk000001"), width: 500, style: "plain" });
  assert.equal(f.files.length, 1);
  assert.equal(f.files[0].mimeType, "image/svg+xml");
  assert.equal(f.files[0].id, img.fileId);
  const svg = Buffer.from(f.files[0].dataURL.split(",")[1], "base64").toString("utf8");
  assert.match(svg, /referenced/);
  assert.match(svg, /child/);
  assert.doesNotMatch(svg, /foreignObject/);
});

test("insert: a page links by title; a cancelled or odd pick writes nothing", async () => {
  const page = fakeEnv({ blocks: BLOCKS(), pick: { kind: "page", uid: "pag000001" } });
  await row(page.env, "insert").run({});
  assert.equal(page.writes[0].elements[0].link, "[[My page]]");
  const cancel = fakeEnv({ blocks: BLOCKS(), pick: null });
  await row(cancel.env, "insert").run({});
  assert.deepEqual([cancel.writes, cancel.toasts, cancel.files], [[], [], []]);
  const odd = fakeEnv({ blocks: BLOCKS(), pick: { kind: "create", title: "New" } });
  await row(odd.env, "insert").run({});
  assert.deepEqual(odd.toasts, ["Pick a block or a page"]);
  assert.deepEqual(odd.writes, []);
});

test("insert: a daily page row without a uid resolves by title; Today resolves by date; a missing day writes nothing", async () => {
  const daily = () => ({ ...BLOCKS(), "12-09-2026": { title: "December 9th, 2026", children: ["kid000001"] } });
  const util = { dateToPageUid: () => "12-09-2026", dateToPageTitle: () => "December 9th, 2026" };
  const byTitle = fakeEnv({ blocks: daily(), pick: { kind: "page", title: "December 9th, 2026", ref: "[[December 9th, 2026]]" } });
  await row(byTitle.env, "insert").run({});
  assert.equal(byTitle.writes.length, 1);
  assert.equal(byTitle.writes[0].elements[0].link, "[[December 9th, 2026]]");
  assert.equal(byTitle.writes[0].elements[0].customData.plexusMd.uid, "12-09-2026");
  const date = fakeEnv({ blocks: daily(), pick: { kind: "date", title: "December 9th, 2026" } });
  await row(date.env, "insert").run({});
  assert.equal(date.writes[0].elements[0].customData.plexusMd.uid, "12-09-2026");
  const today = fakeEnv({ blocks: daily(), pick: { kind: "today", ref: "plexus:today", title: "Today" } });
  today.env.api.util = util;
  await row(today.env, "insert").run({});
  assert.deepEqual(today.toasts, []);
  assert.equal(today.writes[0].elements[0].link, "[[December 9th, 2026]]");
  const noDay = fakeEnv({ blocks: BLOCKS(), pick: { kind: "today", ref: "plexus:today" } });
  noDay.env.api.util = util;
  await row(noDay.env, "insert").run({});
  const noTitle = fakeEnv({ blocks: BLOCKS(), pick: { kind: "page", title: "December 10th, 2026" } });
  await row(noTitle.env, "insert").run({});
  for (const x of [noDay, noTitle]) {
    assert.deepEqual(x.toasts, ["That daily page has no blocks yet"]);
    assert.deepEqual([x.writes, x.files, x.blockWrites], [[], [], []]);
  }
});

test("insert: scripted answers need no UI; bad width, unknown block and file failure write nothing", async () => {
  const f = fakeEnv({ blocks: BLOCKS(), scripted: true, forms: [{ uid: "((blk000001))", width: 320, style: "card" }] });
  f.env.pickBlock = () => { throw new Error("no UI in a scripted run"); };
  await row(f.env, "insert").run({});
  const [img] = f.writes[0].elements;
  assert.equal(img.width, 320);
  assert.equal(img.customData.plexusMd.style, "card");
  const bad = fakeEnv({ blocks: BLOCKS(), scripted: true, forms: [{ uid: "blk000001", width: 5 }] });
  await row(bad.env, "insert").run({});
  assert.deepEqual(bad.toasts, ["Width must be between 200 and 2000"]);
  const gone = fakeEnv({ blocks: BLOCKS(), scripted: true, forms: [{ uid: "nothere01", width: 500 }] });
  await row(gone.env, "insert").run({});
  assert.deepEqual(gone.toasts, ["That block was not found"]);
  const nofile = fakeEnv({ blocks: BLOCKS(), scripted: true, addFiles: false, forms: [{ uid: "blk000001", width: 500 }] });
  await row(nofile.env, "insert").run({});
  assert.deepEqual(nofile.toasts, ["Could not add the image file"]);
  for (const x of [bad, gone, nofile]) assert.deepEqual(x.writes, []);
  const cancelled = fakeEnv({ blocks: BLOCKS(), scripted: true, forms: [] });
  await row(cancelled.env, "insert").run({});
  assert.deepEqual([cancelled.writes, cancelled.toasts], [[], []]);
});

test("edit (scripted): writes the block, re-renders, keeps id and top-left, selects the image", async () => {
  const blocks = BLOCKS();
  const el = mdEl("m1", "blk000001");
  const f = fakeEnv({ blocks, live: [el], scripted: true, forms: [{ text: "New **text**", width: 500, style: "card" }] });
  await row(f.env, "edit").run({});
  assert.equal(f.env.lastForm.fields[0].type, "textarea");
  assert.equal(f.env.lastForm.fields[0].value, "Hello **world** ((ref000001))");
  assert.deepEqual(f.blockWrites, [{ uid: "blk000001", string: "New **text**" }]);
  assert.equal(f.writes.length, 1);
  const out = f.writes[0].next.find((e) => e.id === "m1");
  assert.deepEqual([out.x, out.y, out.width], [10, 20, 250]);
  assert.equal(out.fileId, f.files[0].id);
  assert.equal(out.customData.plexusMd.hash, hashOf(blocks, "blk000001"));
  assert.equal(out.customData.plexusMd.style, "card");
  assert.deepEqual(f.writes[0].opts.select, ["m1"]);
  assert.deepEqual(f.opened, []);
  assert.deepEqual(out.customData.plexusMd, { uid: "blk000001", hash: hashOf(blocks, "blk000001"), width: 500, style: "card" });
  const svg = Buffer.from(f.files[0].dataURL.split(",")[1], "base64").toString("utf8");
  assert.match(svg, /New /);
  assert.match(svg, /rx="8"/);
});

test("edit: re-reads the source after Save, so sidebar edits made meanwhile show; drops the old upload url", async () => {
  const blocks = BLOCKS();
  const el = mdEl("m1", "blk000001", { customData: { firebaseUrl: "https://x/old.png", plexusMd: { uid: "blk000001", hash: "stale", width: 500, style: "plain" } } });
  const f = fakeEnv({ blocks, live: [el], scripted: true });
  f.env.form = async (spec) => {
    blocks.kid000001 = { string: "changed in the sidebar" };
    return { text: spec.fields[0].value, width: 500, style: "plain" };
  };
  await row(f.env, "edit").run({});
  assert.deepEqual(f.blockWrites, []);
  const svg = Buffer.from(f.files[0].dataURL.split(",")[1], "base64").toString("utf8");
  assert.match(svg, /changed in the sidebar/);
  const out = f.writes[0].next.find((e) => e.id === "m1");
  assert.equal(out.customData.plexusMd.hash, hashOf(blocks, "blk000001"));
  assert.equal(out.customData.firebaseUrl, undefined);
});

test("refresh drops the old upload url so Roam uploads the new render", async () => {
  const el = mdEl("old", "kid000001", { customData: { firebaseUrl: "https://x/old.png", keep: 1, plexusMd: { uid: "kid000001", hash: "stale", width: 500, style: "plain" } } });
  const f = fakeEnv({ blocks: BLOCKS(), live: [el] });
  await row(f.env, "refresh").run({});
  const out = f.writes[0].next[0];
  assert.equal(out.customData.firebaseUrl, undefined);
  assert.equal(out.customData.keep, 1);
  assert.equal(f.writes[0].opts, undefined);
});

test("edit: a new width draws 1:1; unchanged text does not write the block", async () => {
  const f = fakeEnv({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001")], scripted: true, forms: [{ text: "Hello **world** ((ref000001))", width: 300, style: "plain" }] });
  await row(f.env, "edit").run({});
  assert.deepEqual(f.blockWrites, []);
  assert.equal(f.writes[0].next[0].width, 300);
  assert.deepEqual(f.opened, []);
});

test("edit: deleted block, cancelled form, bad width, failed write, locked and wrong selection", async () => {
  const gone = fakeEnv({ blocks: {}, live: [mdEl("m1", "blk000001")] });
  await row(gone.env, "edit").run({});
  assert.deepEqual(gone.toasts, ["The source block is gone"]);
  const cancel = fakeEnv({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001")], scripted: true, forms: [] });
  await row(cancel.env, "edit").run({});
  assert.deepEqual([cancel.writes, cancel.blockWrites, cancel.toasts], [[], [], []]);
  const bad = fakeEnv({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001")], scripted: true, forms: [{ text: "x", width: 9 }] });
  await row(bad.env, "edit").run({});
  assert.deepEqual(bad.blockWrites, []);
  const fail = fakeEnv({ blocks: BLOCKS(), failWrite: true, live: [mdEl("m1", "blk000001")], scripted: true, forms: [{ text: "x", width: 500 }] });
  await row(fail.env, "edit").run({});
  assert.deepEqual(fail.toasts, ["Could not write the block"]);
  const locked = fakeEnv({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001", { locked: true })] });
  await row(locked.env, "edit").run({});
  assert.deepEqual(locked.toasts, ["That image is locked"]);
  const two = fakeEnv({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001"), mdEl("m2", "blk000001")] });
  await row(two.env, "edit").run({});
  assert.deepEqual(two.toasts, ["Select one markdown image"]);
  for (const x of [gone, bad, fail, locked, two]) assert.deepEqual(x.writes, []);
});

test("edit: a page source offers no text field", async () => {
  const f = fakeEnv({ blocks: BLOCKS(), live: [mdEl("m1", "pag000001")], scripted: true, forms: [{ width: 500, style: "plain" }] });
  await row(f.env, "edit").run({});
  assert.ok(!f.env.lastForm.fields.some((x) => x.key === "text"));
  assert.equal(f.writes.length, 1);
});

test("refresh: updates only changed images, skips gone and locked, one write", async () => {
  const blocks = BLOCKS();
  const fresh = mdEl("same", "blk000001", { customData: { plexusMd: { uid: "blk000001", hash: hashOf(blocks, "blk000001"), width: 500, style: "plain" } } });
  const stale = mdEl("old", "kid000001");
  const gone = mdEl("gone", "missing01");
  const locked = mdEl("lock", "kid000001", { locked: true });
  const live = [fresh, stale, gone, locked, baseElement("r", "rectangle", 0, 0, 1, 1)];
  const f = fakeEnv({ blocks, live });
  await row(f.env, "refresh").run({});
  assert.equal(f.writes.length, 1);
  const changed = f.writes[0].next.filter((e, k) => e !== live[k]);
  assert.deepEqual(changed.map((e) => e.id), ["old"]);
  assert.deepEqual(f.toasts, ["Updated 1, 1 source gone"]);
  assert.equal(f.files.length, 1);
});

test("refresh: no-op when nothing changed, a toast when there are no markdown images", async () => {
  const blocks = BLOCKS();
  const fresh = mdEl("same", "blk000001", { customData: { plexusMd: { uid: "blk000001", hash: hashOf(blocks, "blk000001"), width: 500, style: "plain" } } });
  const f = fakeEnv({ blocks, live: [fresh] });
  await row(f.env, "refresh").run({});
  assert.deepEqual([f.writes, f.files, f.toasts], [[], [], ["Updated 0"]]);
  const none = fakeEnv({ blocks, live: [baseElement("r", "rectangle", 0, 0, 1, 1)] });
  await row(none.env, "refresh").run({});
  assert.deepEqual(none.toasts, ["No markdown images in this drawing"]);
  assert.deepEqual(none.pulls, []);
});

test("to text: replaces the image with plain text at the same spot and selects it", async () => {
  const f = fakeEnv({ blocks: BLOCKS(), live: [mdEl("m1", "blk000001")] });
  await row(f.env, "toText").run({});
  assert.equal(f.writes.length, 1);
  const next = f.writes[0].next;
  assert.equal(next.find((e) => e.id === "m1").isDeleted, true);
  const text = next.find((e) => e.type === "text");
  assert.equal(text.text, "Hello world referenced\n• child");
  assert.deepEqual([text.x, text.y, text.link], [10, 20, "((blk000001))"]);
  assert.ok(Number.isFinite(text.width) && text.height === 2 * 16 * 1.25);
  assert.deepEqual(f.writes[0].opts.select, [text.id]);
  const gone = fakeEnv({ blocks: {}, live: [mdEl("m1", "blk000001")] });
  await row(gone.env, "toText").run({});
  assert.deepEqual(gone.toasts, ["The source block is gone"]);
  assert.deepEqual(gone.writes, []);
});

test("setup: refreshes changed images when a drawing opens and cleans up", async () => {
  let opener = null;
  let closer = null;
  const f = fakeEnv({ blocks: BLOCKS(), live: [mdEl("old", "kid000001")] });
  f.env.onEditorOpen = (cb) => { opener = cb; return () => { opener = null; }; };
  f.env.onEditorClose = (cb) => { closer = cb; return () => { closer = null; }; };
  const stop = md.setup(f.env);
  opener(f.env.need());
  assert.equal(f.writes.length, 1);
  assert.equal(f.writes[0].label, "Refresh markdown images");
  assert.deepEqual(f.writes[0].opts, { undo: false });
  assert.deepEqual(f.toasts, []);
  opener(f.env.need());
  assert.equal(f.writes.length, 2);
  stop();
  assert.equal(opener, null);
  assert.equal(closer, null);
});

test("setup: a drawing open in view mode is not refreshed", () => {
  let opener = null;
  const f = fakeEnv({ blocks: BLOCKS(), live: [mdEl("old", "kid000001")] });
  f.env.need().app.state.viewModeEnabled = true;
  f.env.onEditorOpen = (cb) => { opener = cb; return () => {}; };
  const stop = md.setup(f.env);
  opener(f.env.need());
  assert.deepEqual([f.writes, f.pulls], [[], []]);
  stop();
});

test("setup: no markdown images means no Roam reads and no write", () => {
  let opener = null;
  const f = fakeEnv({ blocks: BLOCKS(), live: [baseElement("r", "rectangle", 0, 0, 1, 1)] });
  f.env.onEditorOpen = (cb) => { opener = cb; return () => {}; };
  const stop = md.setup(f.env);
  opener(f.env.need());
  assert.deepEqual([f.writes, f.pulls], [[], []]);
  stop();
});

test("bench: open-time refresh over a 5,000-element scene with no markdown images", () => {
  const live = Array.from({ length: 5000 }, (_, k) => baseElement(`e${k}`, k % 3 ? "rectangle" : "image", k, k, 10, 10));
  let opener = null;
  const f = fakeEnv({ blocks: BLOCKS(), live });
  f.env.onEditorOpen = (cb) => { opener = cb; return () => {}; };
  const stop = md.setup(f.env);
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const t = performance.now();
    opener(f.env.need());
    best = Math.min(best, performance.now() - t);
  }
  stop();
  assert.deepEqual(f.writes, []);
  assert.ok(best < budget(10), `took ${best} ms`);
});
