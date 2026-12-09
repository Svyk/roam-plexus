import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { svgToDataURL } from "../src/model/svg-to-elements.js";
import * as svg from "../src/packs/svg.js";

const SQUARE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/><path d="M0 0L10 10" stroke="black"/><text>x</text></svg>`;

function fakeEnv({ editor = true, live = [], forms = [], picks = [], files = {}, file = null, addFiles = true, appState = {} } = {}) {
  const toasts = [];
  const writes = [];
  const added = [];
  const app = { state: { currentItemStrokeColor: "#336699", ...appState }, getFiles: () => files };
  let k = 0;
  const env = {
    doc: {}, win: null,
    need: () => (editor ? { app, drawingUid: "uid000001" } : (toasts.push("need"), null)),
    selected: (_app, opts) => { assert.deepEqual(opts, { groups: false, boundText: false }); return live.filter((el) => !el.isDeleted); },
    toast: (m) => toasts.push(m),
    apply: (ed, label, next, opts) => { writes.push({ label, next: next(live), opts }); return true; },
    insert: (ed, label, elements) => { writes.push({ label, elements }); return true; },
    form: async (spec) => { const v = forms.shift(); env.lastForm = spec; return v === undefined ? null : v; },
    pick: async (spec) => { env.lastPick = spec; const p = picks.shift(); return typeof p === "string" ? spec.items.find((i) => i.id === p) ?? null : null; },
    addFiles: (ed, list) => { added.push(...list); return addFiles; },
    newId: () => `n${++k}`,
    center: () => ({ x: 100, y: 200 }),
    pickFile: async () => file,
  };
  return { env, toasts, writes, added };
}

const row = (env, id) => svg.commands(env).find((r) => r.id === id);

test("labels are unique, short and sentence case", () => {
  const rows = svg.commands(fakeEnv().env);
  assert.deepEqual(rows.map((r) => r.label), ["Import SVG…", "Import SVG file…", "Image to shapes", "Insert icon…", "Insert icon as image…"]);
  assert.equal(svg.id, "svg");
  assert.equal(svg.group, "Import");
  for (const r of rows) assert.ok(r.label.length <= 30);
});

test("every command does nothing without an editor", async () => {
  for (const r of svg.commands(fakeEnv({ editor: false }).env)) {
    const f = fakeEnv({ editor: false, forms: [{ svg: SQUARE, size: 400 }] });
    await row(f.env, r.id).run({});
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.toasts, ["need"]);
  }
});

test("Import SVG: cancelled form writes nothing", async () => {
  const f = fakeEnv({ forms: [] });
  await row(f.env, "importSvg").run({});
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.toasts, []);
});

test("Import SVG: bad SVG and bad size toast without a write", async () => {
  const bad = fakeEnv({ forms: [{ svg: "<svg><g></svg>", size: 400 }] });
  await row(bad.env, "importSvg").run({});
  assert.deepEqual(bad.writes, []);
  assert.match(bad.toasts[0], /Not a readable SVG/);
  const size = fakeEnv({ forms: [{ svg: SQUARE, size: 2 }] });
  await row(size.env, "importSvg").run({});
  assert.deepEqual(size.writes, []);
  assert.deepEqual(size.toasts, ["Size must be between 8 and 4000 px"]);
  const empty = fakeEnv({ forms: [{ svg: "  ", size: 300 }] });
  await row(empty.env, "importSvg").run({});
  assert.deepEqual(empty.toasts, ["Paste SVG source first"]);
});

test("Import SVG: one insert, centred, grouped, size remembered", async () => {
  const f = fakeEnv({ forms: [{ svg: SQUARE, size: 200 }] });
  await row(f.env, "importSvg").run({});
  assert.equal(f.writes.length, 1);
  const els = f.writes[0].elements;
  assert.deepEqual(els.map((e) => e.type), ["rectangle", "line"]);
  assert.deepEqual([els[0].x, els[0].y, els[0].width, els[0].height], [0, 100, 200, 200]);
  assert.equal(new Set(els.map((e) => e.groupIds[0])).size, 1);
  assert.equal(els[1].strokeColor, "#000000");
  assert.deepEqual(f.toasts, ["Imported 2 shapes; 1 unsupported part skipped"]);
  const again = fakeEnv();
  await row(again.env, "importSvg").run({});
  assert.equal(again.env.lastForm.fields.find((x) => x.key === "size").value, 200);
});

test("Import SVG file: cancelled picker, too large, happy path", async () => {
  const none = fakeEnv({ file: null });
  await row(none.env, "importSvgFile").run({});
  assert.deepEqual(none.writes, []);
  const big = fakeEnv({ file: { size: 3 * 1024 * 1024, text: async () => SQUARE } });
  await row(big.env, "importSvgFile").run({});
  assert.deepEqual(big.writes, []);
  assert.deepEqual(big.toasts, ["SVG files over 2 MB are not imported"]);
  const ok = fakeEnv({ file: { size: SQUARE.length, text: async () => SQUARE } });
  await row(ok.env, "importSvgFile").run({});
  assert.equal(ok.writes.length, 1);
  assert.equal(Math.max(ok.writes[0].elements[0].width, ok.writes[0].elements[0].height), 400);
  const broken = fakeEnv({ file: { size: 10, text: async () => { throw new Error("io"); } } });
  await row(broken.env, "importSvgFile").run({});
  assert.deepEqual(broken.toasts, ["Could not read that file"]);
});

test("Image to shapes: replaces the SVG image in place, skips other images", () => {
  const before = { ...baseElement("a", "rectangle", 0, 0, 5, 5) };
  const img = { ...baseElement("img", "image", 10, 20, 100, 50), fileId: "f1", groupIds: ["outer"], frameId: "fr" };
  const png = { ...baseElement("png", "image", 0, 0, 10, 10), fileId: "f2" };
  const after = { ...baseElement("z", "rectangle", 0, 0, 5, 5) };
  const files = {
    f1: { mimeType: "image/svg+xml", dataURL: svgToDataURL(SQUARE) },
    f2: { mimeType: "image/png", dataURL: "data:image/png;base64,AAAA" },
  };
  const f = fakeEnv({ live: [before, img, png, after], files });
  row(f.env, "imageToShapes").run({});
  assert.equal(f.writes.length, 1);
  const next = f.writes[0].next;
  assert.equal(next[0], before);
  assert.equal(next[1].id, "img");
  assert.equal(next[1].isDeleted, true);
  assert.ok(next[1].version > img.version);
  assert.deepEqual(next.slice(2, 4).map((e) => e.type), ["rectangle", "line"]);
  const rect = next[2];
  assert.deepEqual([rect.x, rect.y, rect.width, rect.height], [10, 20, 100, 50]);
  assert.equal(rect.groupIds[1], "outer");
  assert.equal(rect.frameId, "fr");
  assert.equal(next[4], png);
  assert.equal(next[5], after);
  assert.deepEqual(f.writes[0].opts.select, [next[2].id, next[3].id]);
  assert.deepEqual(f.toasts, ["1 image is not SVG and stayed; 1 unsupported part skipped"]);
});

test("Image to shapes: percent-encoded SVG data works; nothing suitable toasts", () => {
  const img = { ...baseElement("img", "image", 0, 0, 10, 10), fileId: "f1" };
  const enc = fakeEnv({ live: [img], files: { f1: { mimeType: "image/svg+xml", dataURL: `data:image/svg+xml,${encodeURIComponent(SQUARE)}` } } });
  row(enc.env, "imageToShapes").run({});
  assert.equal(enc.writes.length, 1);
  const nothing = fakeEnv({ live: [{ ...baseElement("r", "rectangle", 0, 0, 5, 5) }] });
  row(nothing.env, "imageToShapes").run({});
  assert.deepEqual(nothing.writes, []);
  assert.deepEqual(nothing.toasts, ["Select an SVG image first"]);
  const locked = fakeEnv({ live: [{ ...img, locked: true }], files: {} });
  row(locked.env, "imageToShapes").run({});
  assert.deepEqual(locked.toasts, ["Select an SVG image first"]);
  const png = fakeEnv({ live: [img], files: { f1: { mimeType: "image/png", dataURL: "data:image/png;base64,AA" } } });
  row(png.env, "imageToShapes").run({});
  assert.deepEqual(png.writes, []);
  assert.deepEqual(png.toasts, ["1 image is not SVG and stayed"]);
});

test("Insert icon: cancelled form, cancelled pick, no match, happy path", async () => {
  const c1 = fakeEnv();
  await row(c1.env, "insertIcon").run({});
  assert.deepEqual(c1.writes, []);
  const c2 = fakeEnv({ forms: [{ query: "arrow", size: "48" }], picks: [] });
  await row(c2.env, "insertIcon").run({});
  assert.deepEqual(c2.writes, []);
  assert.ok(c2.env.lastPick.items.length > 3 && c2.env.lastPick.items.length <= 60);
  const c3 = fakeEnv({ forms: [{ query: "qqqzz", size: "48" }] });
  await row(c3.env, "insertIcon").run({});
  assert.deepEqual(c3.toasts, ["No icon matches \"qqqzz\""]);
  const bad = fakeEnv({ forms: [{ query: "", size: "13" }] });
  await row(bad.env, "insertIcon").run({});
  assert.deepEqual(bad.toasts, ["Pick a size from the list"]);
  const ok = fakeEnv({ forms: [{ query: "check", size: "96" }], picks: ["check"] });
  await row(ok.env, "insertIcon").run({});
  assert.equal(ok.writes.length, 1);
  const els = ok.writes[0].elements;
  assert.ok(els.length >= 1 && els.every((e) => e.type === "line" && e.strokeColor === "#336699" && e.strokeWidth === 8));
  assert.equal(new Set(els.map((e) => e.groupIds[0])).size, 1);
  const next = fakeEnv();
  await row(next.env, "insertIcon").run({});
  assert.equal(next.env.lastForm.fields[0].value, "check");
  assert.equal(next.env.lastForm.fields[1].value, "96");
});

test("Insert icon as image: registers one SVG file and inserts one image", async () => {
  const f = fakeEnv({ forms: [{ query: "house", size: "48" }], picks: ["house"] });
  await row(f.env, "insertIconImage").run({});
  assert.equal(f.added.length, 1);
  assert.equal(f.added[0].mimeType, "image/svg+xml");
  assert.match(f.added[0].dataURL, /^data:image\/svg\+xml;base64,/);
  assert.equal(f.writes.length, 1);
  const [img] = f.writes[0].elements;
  assert.equal(img.type, "image");
  assert.equal(img.fileId, f.added[0].id);
  assert.deepEqual([img.x, img.y, img.width, img.height], [76, 176, 48, 48]);
  assert.deepEqual(img.scale, [1, 1]);
  assert.equal(img.crop, null);
  assert.equal(img.status, "saved");
  const refused = fakeEnv({ forms: [{ query: "house", size: "48" }], picks: ["house"], addFiles: false });
  await row(refused.env, "insertIconImage").run({});
  assert.deepEqual(refused.writes, []);
  assert.deepEqual(refused.toasts, ["Could not add the icon image"]);
  const cancelled = fakeEnv();
  await row(cancelled.env, "insertIconImage").run({});
  assert.deepEqual(cancelled.added, []);
});

test("Image to shapes: reads files from the editor's files map (the real host has no getFiles)", () => {
  const img = { ...baseElement("img", "image", 0, 0, 10, 10), fileId: "f1" };
  const f = fakeEnv({ live: [img] });
  const ed = f.env.need();
  delete ed.app.getFiles;
  ed.app.files = { f1: { mimeType: "image/svg+xml", dataURL: `data:image/svg+xml,${encodeURIComponent(SQUARE)}` } };
  row(f.env, "imageToShapes").run({});
  assert.equal(f.writes.length, 1);
});
