import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { texOf } from "../src/model/extras-tex.js";
import { texEngine } from "../src/model/tex-engine.js";
import { watchEditorTheme } from "../src/host/editor-theme.js";
import { cachedPicture, createTexThemeSync, pictureCache, rememberPicture, stageSvg } from "../src/host/tex-pictures.js";
import * as extrasPack from "../src/packs/extras.js";
import { budget } from "./helpers-bench.js";

const SVG = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30" viewBox="0 0 6 3"><g fill="${c}"/></svg>`;
const formula = (id, extra = {}) => ({
  ...baseElement(id, "image", 10, 20, 120, 60), fileId: `file-${id}`, status: "saved", scale: [1, 1], crop: null,
  customData: { firebaseUrl: `https://x/${id}.svg`, plexusTex: { tex: "x^2", display: true, fontSize: 20, color: "#1e1e1e", width: 60, height: 30, renderer: "roam", theme: "light" } },
  ...extra,
});

function world({ scene = [], theme = "light", roamOk = true, upload = true } = {}) {
  const log = { renders: [], applies: [], added: [], fetched: [] };
  const listeners = new Set();
  const app = {
    state: { theme },
    els: scene,
    files: Object.fromEntries(scene.filter((e) => e.fileId).map((e) => [e.fileId, { id: e.fileId }])),
    onChangeEmitter: { on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } },
  };
  const ed = { app, drawingUid: "d" };
  let n = 0;
  const roam = { id: "roam", available: () => roamOk, tex2svg: async (tex, opts) => { log.renders.push({ tex, ...opts }); return SVG(opts.theme ?? "light"); } };
  const opens = new Set();
  const closes = new Set();
  const env = {
    win: { setTimeout, clearTimeout },
    api: upload ? { file: { upload: async () => ({ url: `https://roam/u${++n}.svg` }) } } : {},
    editor: () => ed,
    all: (a) => a.els,
    newId: () => `id${++n}`,
    addFiles: (_ed, list) => { for (const f of list) { log.added.push(f); app.files[f.id] = f; } return true; },
    apply: (_ed, label, next, opts) => { app.els = next(app.els); log.applies.push({ label, opts }); return true; },
    onEditorOpen: (cb) => { opens.add(cb); return () => opens.delete(cb); },
    onEditorClose: (cb) => { closes.add(cb); return () => closes.delete(cb); },
    settings: () => ({}),
  };
  const fire = () => { for (const fn of [...listeners]) fn(); };
  const open = () => { for (const cb of [...opens]) cb(ed); };
  const close = () => { for (const cb of [...closes]) cb({}); };
  const engineFor = (prefer) => texEngine({ choice: "roam", roam, extras: null, prefer });
  return { env, app, ed, log, roam, fire, open, close, listeners, engineFor, opens, closes };
}

test("watchEditorTheme: reports the theme once loaded, then only real changes; cleans up", async () => {
  const w = world();
  w.app.state.isLoading = true;
  const seen = [];
  const stop = watchEditorTheme(w.env, (_ed, theme, prev) => seen.push([theme, prev]), { retryMs: 1, tries: 50 });
  w.open();
  assert.deepEqual(seen, []);
  w.app.state.isLoading = false;
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(seen, [["light", null]]);
  w.fire();
  w.fire();
  assert.equal(seen.length, 1, "the same theme costs one compare");
  w.app.state.theme = "dark";
  w.fire();
  assert.deepEqual(seen.at(-1), ["dark", "light"]);
  w.close();
  assert.equal(w.listeners.size, 0, "the change listener goes with the drawing");
  w.open();
  assert.deepEqual(seen.at(-1), ["dark", null]);
  stop();
  assert.equal(w.listeners.size, 0);
  assert.equal(w.opens.size + w.closes.size, 0);
});

test("stageSvg uploads and adds the file; a bad picture throws", async () => {
  const w = world();
  const got = await stageSvg(w.env, w.ed, SVG("#000"));
  assert.deepEqual(got.size, { width: 60, height: 30 });
  assert.match(got.url, /^https:\/\/roam\//);
  assert.equal(w.log.added[0].id, got.fileId);
  await assert.rejects(stageSvg(w.env, w.ed, "<svg/>"), /Could not draw/);
  const local = await stageSvg(world({ upload: false }).env, w.ed, SVG("#000"));
  assert.equal(local.url, null);
});

test("picture cache returns a file only while the editor still holds it", () => {
  const app = { files: { a: {} } };
  rememberPicture(app, "k", { fileId: "a" });
  rememberPicture(app, "gone", { fileId: "b" });
  assert.equal(cachedPicture(app, "k").fileId, "a");
  assert.equal(cachedPicture(app, "gone"), null);
  assert.equal(cachedPicture(null, "k"), null);
  assert.equal(pictureCache(app).size, 2);
});

test("theme sync: light formulas redraw in dark ink, in place, as one write without an undo step", async () => {
  const other = baseElement("r", "rectangle", 0, 0, 5, 5);
  const w = world({ scene: [formula("f1"), formula("f2", { width: 60, height: 30 }), other], theme: "dark" });
  const sync = createTexThemeSync(w.env, { engineFor: w.engineFor });
  assert.equal(await sync.sync(w.ed, "dark"), 2);
  assert.equal(w.log.applies.length, 1);
  assert.deepEqual(w.log.applies[0].opts, { undo: false });
  assert.deepEqual(w.log.renders.map((r) => [r.tex, r.color, r.theme]), [["x^2", "#1e1e1e", "dark"], ["x^2", "#1e1e1e", "dark"]]);
  const [f1, f2, r] = w.app.els;
  assert.deepEqual([f1.x, f1.y, f1.width, f1.height], [10, 20, 120, 60], "corner and the user's scale kept");
  assert.deepEqual([f2.width, f2.height], [60, 30]);
  assert.equal(texOf(f1).theme, "dark");
  assert.equal(texOf(f1).color, "#1e1e1e", "the user's colour is kept");
  assert.deepEqual(Object.keys(texOf(f1).urls).sort(), ["dark", "light"]);
  assert.equal(f1.customData.firebaseUrl, texOf(f1).urls.dark);
  assert.equal(r, other, "other elements untouched");
});

test("theme sync: flipping back reuses this session's pictures: no render, no new file", async () => {
  const w = world({ scene: [formula("f1")], theme: "dark" });
  const sync = createTexThemeSync(w.env, { engineFor: w.engineFor });
  await sync.sync(w.ed, "dark");
  const darkFile = w.app.els[0].fileId;
  w.app.state.theme = "light";
  w.log.renders.length = 0;
  const added = w.log.added.length;
  assert.equal(await sync.sync(w.ed, "light"), 1);
  assert.equal(w.app.els[0].fileId, "file-f1", "the original picture is back");
  w.app.state.theme = "dark";
  await sync.sync(w.ed, "dark");
  assert.equal(w.app.els[0].fileId, darkFile);
  assert.deepEqual([w.log.renders.length, w.log.added.length], [0, added]);
  assert.equal(w.log.applies.length, 3);
});

test("theme sync: after a reopen the stored upload of the theme is fetched instead of drawn", async () => {
  const stored = formula("f1", { customData: { firebaseUrl: "https://x/light.svg", plexusTex: { tex: "y", width: 60, height: 30, renderer: "roam", theme: "light", urls: { light: "https://x/light.svg", dark: "https://x/dark.svg" } } } });
  const w = world({ scene: [stored], theme: "dark" });
  const fetched = [];
  const sync = createTexThemeSync(w.env, { engineFor: w.engineFor, fetchFile: async (url) => { fetched.push(url); return { dataURL: "data:image/svg+xml;base64,AA", mimeType: "image/svg+xml" }; } });
  assert.equal(await sync.sync(w.ed, "dark"), 1);
  assert.deepEqual(fetched, ["https://x/dark.svg"]);
  assert.equal(w.log.renders.length, 0);
  assert.equal(w.app.els[0].customData.firebaseUrl, "https://x/dark.svg");
});

test("theme sync: nothing off theme, no renderer, or a drawing that changed meanwhile writes nothing", async () => {
  const same = world({ scene: [formula("f1")], theme: "light" });
  assert.equal(await createTexThemeSync(same.env, { engineFor: same.engineFor }).sync(same.ed, "light"), 0);
  assert.equal(same.log.applies.length, 0);

  const none = world({ scene: [formula("f1")], theme: "dark", roamOk: false });
  const quiet = console.warn;
  assert.equal(await createTexThemeSync(none.env, { engineFor: none.engineFor }).sync(none.ed, "dark"), 0);
  assert.equal(none.log.applies.length, 0);

  const flipped = world({ scene: [formula("f1")], theme: "dark" });
  const sync = createTexThemeSync(flipped.env, { engineFor: flipped.engineFor });
  const job = sync.sync(flipped.ed, "dark");
  flipped.app.state.theme = "light";
  assert.equal(await job, 0);
  assert.equal(flipped.log.applies.length, 0);

  const moved = world({ scene: [formula("f1")], theme: "dark" });
  const other = { app: {} };
  const s2 = createTexThemeSync(moved.env, { engineFor: moved.engineFor });
  const job2 = s2.sync(moved.ed, "dark");
  moved.env.editor = () => other;
  assert.equal(await job2, 0);
  assert.equal(moved.log.applies.length, 0);

  const deleted = world({ scene: [formula("f1")], theme: "dark" });
  const s3 = createTexThemeSync(deleted.env, { engineFor: deleted.engineFor });
  const job3 = s3.sync(deleted.ed, "dark");
  deleted.app.els = deleted.app.els.map((e) => ({ ...e, isDeleted: true }));
  assert.equal(await job3, 0);
  assert.equal(deleted.log.applies.length, 0, "no empty write");
  console.warn = quiet;
});

test("theme sync: the scan of a 5,000 element drawing is fast and only formulas redraw", async () => {
  const scene = Array.from({ length: 5000 }, (_, i) => (i % 500 ? baseElement(`r${i}`, "rectangle", i, i, 5, 5) : formula(`f${i}`)));
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const w = world({ scene: scene.map((e) => ({ ...e })), theme: "dark" });
    const sync = createTexThemeSync(w.env, { engineFor: w.engineFor });
    const t0 = performance.now();
    assert.equal(await sync.sync(w.ed, "dark"), 10);
    best = Math.min(best, performance.now() - t0);
    assert.equal(w.log.renders.length, 10);
    const t1 = performance.now();
    assert.equal(await sync.sync(w.ed, "dark"), 0, "nothing left off theme");
    assert.ok(performance.now() - t1 < budget(20));
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});

test("extras pack setup: formulas follow the drawing's theme with Roam's renderer and no Extras", async () => {
  const w = world({ scene: [formula("f1")], theme: "light" });
  const stop = extrasPack.setup(w.env, { roamTex: w.roam, fetchFile: async () => null });
  w.open();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.log.applies.length, 0, "already in the light theme");
  w.app.state.theme = "dark";
  w.fire();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.log.applies.length, 1);
  assert.equal(texOf(w.app.els[0]).theme, "dark");
  stop();
  assert.equal(w.listeners.size, 0);
});
