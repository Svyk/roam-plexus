import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { svgTextFromDataURL } from "../src/model/image-tools.js";
import * as pack from "../src/packs/extras.js";
import { budget } from "./helpers-bench.js";

const SVG = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="30" viewBox="0 0 6 3"><g fill="${color}"/></svg>`;
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeExtras({ versions = { api: 1, extras: "0.1.0", tex: "3.2.2" }, mode = "always", failed = false, error = null } = {}) {
  const log = { renders: [], enabled: [] };
  let active = mode === "always";
  return {
    log,
    versions,
    features: { tex: { isActive: () => active, mode: () => mode, label: () => "", failed: () => failed, enable: (kind) => { log.enabled.push(kind); active = true; return true; }, disable: () => {} } },
    tex2svg: async (tex, opts) => { log.renders.push({ tex, ...opts }); if (error) throw error; return SVG(opts.color); },
  };
}

function fakeEnv({ scene = [], selected = scene, hasEditor = true, scripted = false, answers = [], extras = fakeExtras(), stroke = "#2f9e44", upload = null } = {}) {
  const log = { toasts: [], writes: [], inserts: [], added: [], forms: [], needed: [], tex: [] };
  const app = { state: { currentItemStrokeColor: stroke }, files: {} };
  const editor = { app, drawingUid: "d" };
  let n = 0;
  const win = { PlexusExtras: extras ?? undefined, navigator: { clipboard: { writeText: async (t) => { log.copied = t; } } } };
  const env = {
    log, app, win, doc: { body: {} },
    api: upload ? { file: { upload } } : {},
    editor: () => (hasEditor ? editor : null),
    need: () => { if (!hasEditor) { log.toasts.push("Open a drawing full-screen first"); return null; } return editor; },
    selected: () => selected,
    toast: (m) => log.toasts.push(m),
    newId: () => `n${++n}`,
    center: () => ({ x: 100, y: 100 }),
    scripted: () => scripted,
    form: async (spec) => { log.forms.push(spec); const a = answers.shift(); return a ? { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a } : null; },
    addFiles: (_ed, list) => { log.added.push(...list); return true; },
    apply: (_ed, label, next, opts) => { log.writes.push({ label, result: next(scene), opts }); return true; },
    insert: (_ed, label, elements) => { log.inserts.push({ label, elements }); return true; },
  };
  const deps = {
    openNeeded: (spec) => { log.needed.push(spec); return { close() {} }; },
    openTex: (spec) => { log.tex.push(spec); return { close() {} }; },
  };
  return { env, deps, log };
}
const rows = (t) => pack.commands(t.env, t.deps);
const row = (t, id) => rows(t).find((r) => r.id === id);
const formula = (extra = {}) => ({
  ...baseElement("f1", "image", 10, 20, 120, 60), fileId: "file1", status: "saved", scale: [1, 1], crop: null,
  customData: { plexusTex: { tex: "x^2", display: false, fontSize: 30, color: "#123456", width: 60, height: 30 } }, ...extra,
});

test("pack metadata and rows: Insert group, two interactive rows with when and hint", () => {
  assert.equal(pack.id, "extras");
  assert.equal(pack.group, "Text");
  const list = rows(fakeEnv());
  assert.deepEqual(list.map((r) => [r.id, r.label]), [["latex", "LaTeX formula…"], ["latex-edit", "Edit LaTeX formula"], ["latex-preamble", "Edit LaTeX preamble"]]);
  for (const r of list) {
    assert.equal(r.interactive, true);
    assert.ok(r.hint.length <= 60);
    assert.equal(/Plexus Extras/.test(r.hint), r.id === "latex-preamble", "only the preamble still needs Extras");
  }
  assert.equal(list[0].when, "any");
  const edit = list[1].when;
  assert.deepEqual([edit.min, edit.max, edit.types], [1, 1, ["image"]]);
  assert.equal(edit.match(formula()), true);
  assert.equal(edit.match(baseElement("i", "image", 0, 0, 1, 1)), false);
});

for (const id of ["latex", "latex-edit"]) {
  test(`${id}: scripted run without Extras returns DEPENDENCY_UNAVAILABLE and opens nothing`, async () => {
    const t = fakeEnv({ scripted: true, extras: null });
    const result = await row(t, id).run({});
    assert.equal(result.ok, false);
    assert.equal(result.code, "DEPENDENCY_UNAVAILABLE");
    assert.equal(result.hint, "Install Plexus Extras from https://svyk.github.io/roam-plexus/extras/");
    assert.equal(result.reason, "missing");
    assert.deepEqual(t.log.needed, []);
    assert.equal(t.log.writes.length + t.log.inserts.length, 0);
  });

  test(`${id}: a person without Extras gets the dialog with the URL, versions and a working copy`, async () => {
    const t = fakeEnv({ extras: fakeExtras({ versions: { api: 1, extras: "0.0.5" } }) });
    await row(t, id).run({});
    assert.equal(t.log.needed.length, 1);
    const spec = t.log.needed[0];
    assert.equal(spec.url, "https://svyk.github.io/roam-plexus/extras/");
    assert.equal(spec.check.reason, "old");
    assert.equal(spec.check.found.extras, "0.0.5");
    assert.match(spec.problem, /too old/);
    assert.equal(await spec.copy("u"), true);
    assert.equal(t.log.copied, "u");
    assert.deepEqual(t.log.tex, []);
  });
}

test("latex: no drawing open toasts and writes nothing", async () => {
  const t = fakeEnv({ hasEditor: false });
  await row(t, "latex").run({});
  assert.deepEqual(t.log.toasts, ["Open a drawing full-screen first"]);
  assert.deepEqual(t.log.tex, []);
});

test("latex: gate Off says where to turn it on and opens nothing", async () => {
  const t = fakeEnv({ extras: fakeExtras({ mode: "off" }) });
  await row(t, "latex").run({});
  assert.match(t.log.toasts[0], /Roam Settings, Plexus Extras, LaTeX formulas/);
  assert.deepEqual(t.log.tex, []);
});

test("latex: opens the form with the stroke colour and a live preview, then inserts one formula image", async () => {
  const extras = fakeExtras();
  const t = fakeEnv({ extras, stroke: "#2F9E44" });
  await row(t, "latex").run({});
  const spec = t.log.tex[0];
  assert.equal(spec.ask, false);
  assert.equal(spec.values.color, "#2f9e44", "colour follows the drawing's stroke colour");
  assert.equal(spec.values.tex, "");
  assert.equal(await spec.preview({ tex: "a", display: true, fontSize: 20, color: "#2f9e44" }), SVG("#2f9e44"));
  await assert.rejects(spec.preview({ tex: "", fontSize: 20 }), /Type a formula first/);
  await spec.onSubmit({ tex: "\\frac{a}{b}", display: true, fontSize: 20, color: "#2f9e44" });
  assert.equal(t.log.inserts.length, 1);
  assert.equal(t.log.writes.length, 0);
  const [el] = t.log.inserts[0].elements;
  assert.equal(el.type, "image");
  assert.deepEqual([el.x, el.y, el.width, el.height], [70, 85, 60, 30]);
  assert.equal(el.customData.plexusTex.tex, "\\frac{a}{b}");
  assert.equal(t.log.added.length, 1);
  assert.equal(t.log.added[0].id, el.fileId);
  assert.equal(t.log.added[0].mimeType, "image/svg+xml");
  assert.match(svgTextFromDataURL(t.log.added[0].dataURL), /fill="#2f9e44"/);
  assert.deepEqual(extras.log.renders.at(-1), { tex: "\\frac{a}{b}", display: true, color: "#2f9e44", fontSize: 20 });
});

test("latex: a TeX error keeps the form open and writes nothing", async () => {
  const t = fakeEnv({ extras: fakeExtras({ error: { code: "TEX_ERROR", message: "Missing close brace" } }) });
  await row(t, "latex").run({});
  await assert.rejects(t.log.tex[0].onSubmit({ tex: "\\frac{a", display: true, fontSize: 20, color: "#000000" }), /Missing close brace/);
  assert.equal(t.log.inserts.length + t.log.added.length, 0);
});

test("latex: a cancelled form writes nothing", async () => {
  const t = fakeEnv();
  await row(t, "latex").run({});
  t.log.tex[0].onClose?.();
  assert.equal(t.log.inserts.length + t.log.writes.length, 0);
});

test("latex: Ask each time asks in the form and enables with the choice before rendering", async () => {
  const extras = fakeExtras({ mode: "ask" });
  const t = fakeEnv({ extras });
  await row(t, "latex").run({});
  const spec = t.log.tex[0];
  assert.equal(spec.ask, true);
  assert.equal(spec.preview, null);
  await spec.onSubmit({ tex: "x", display: true, fontSize: 20, color: "#000000", allow: "session" });
  assert.deepEqual(extras.log.enabled, ["session"]);
  assert.equal(t.log.inserts.length, 1);
});

test("latex: an upload that works puts Roam's URL on the formula", async () => {
  const seen = [];
  globalThis.File ??= class { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts.type; } };
  const t = fakeEnv({ upload: async (o) => { seen.push(o.file.name); return "![](https://firebasestorage.example/f.svg)"; } });
  await row(t, "latex").run({});
  await t.log.tex[0].onSubmit({ tex: "x", display: true, fontSize: 20, color: "#000000" });
  assert.deepEqual(seen, ["formula.svg"]);
  assert.equal(t.log.inserts[0].elements[0].customData.firebaseUrl, "https://firebasestorage.example/f.svg");
});

test("latex: scripted run with Extras renders from the answers and inserts", async () => {
  const t = fakeEnv({ scripted: true, answers: [{ tex: "e=mc^2", fontSize: 40 }] });
  const result = await row(t, "latex").run({});
  assert.equal(result.ok, true);
  assert.equal(t.log.inserts.length, 1);
  assert.equal(t.log.inserts[0].elements[0].customData.plexusTex.fontSize, 40);
  assert.deepEqual(t.log.tex, []);
  const off = fakeEnv({ scripted: true, extras: fakeExtras({ mode: "ask" }), answers: [{ tex: "x" }] });
  assert.equal((await row(off, "latex").run({})).code, "FEATURE_OFF");
  assert.equal(off.log.inserts.length, 0);
});

test("latex-edit: nothing suitable selected toasts", async () => {
  const t = fakeEnv({ scene: [baseElement("r", "rectangle", 0, 0, 5, 5)] });
  await row(t, "latex-edit").run({});
  assert.deepEqual(t.log.toasts, ["Select one LaTeX formula first"]);
  assert.deepEqual(t.log.tex, []);
});

test("latex-edit: prefilled from the element; one write keeps id and corner, swaps the file, keeps the scale", async () => {
  const el = formula();
  const t = fakeEnv({ scene: [el, baseElement("o", "rectangle", 0, 0, 5, 5)], selected: [el] });
  await row(t, "latex-edit").run({});
  const spec = t.log.tex[0];
  assert.deepEqual(spec.values, { tex: "x^2", display: false, fontSize: 30, color: "#123456" });
  assert.equal(spec.submitLabel, "Update");
  await spec.onSubmit({ tex: "y^3", display: false, fontSize: 30, color: "#123456" });
  assert.equal(t.log.writes.length, 1);
  const w = t.log.writes[0];
  assert.deepEqual(w.opts.select, ["f1"]);
  const out = w.result.find((e) => e.id === "f1");
  assert.deepEqual([out.x, out.y, out.width, out.height], [10, 20, 120, 60]);
  assert.equal(out.fileId, t.log.added[0].id);
  assert.notEqual(out.fileId, "file1");
  assert.equal(out.customData.plexusTex.tex, "y^3");
  assert.equal(out.version, el.version + 1);
  assert.equal(w.result.find((e) => e.id === "o"), t.log.writes[0].result[1], "other elements untouched");
});

test("latex-edit: 5,000 element scene edits fast", async () => {
  const el = formula();
  const scene = [el, ...Array.from({ length: 4999 }, (_, i) => baseElement(`r${i}`, "rectangle", i, i, 5, 5))];
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const t = fakeEnv({ scene, selected: [el] });
    await row(t, "latex-edit").run({});
    const start = performance.now();
    await t.log.tex[0].onSubmit({ tex: "y", display: true, fontSize: 20, color: "#000000" });
    best = Math.min(best, performance.now() - start);
    assert.equal(t.log.writes.length, 1);
  }
  assert.ok(best < budget(50), `took ${best} ms`);
});

test("rows never throw when Extras throws on access", async () => {
  const t = fakeEnv({ scripted: true });
  Object.defineProperty(t.env.win, "PlexusExtras", { get() { throw new Error("nope"); } });
  const result = await row(t, "latex").run({});
  assert.equal(result.code, "DEPENDENCY_UNAVAILABLE");
  await tick();
});

test("latex: a submit after another drawing opened uploads nothing and writes nothing", async () => {
  const uploads = [];
  const t = fakeEnv({ upload: async (a) => { uploads.push(a); return { url: "https://x/f.svg" }; } });
  await row(t, "latex").run({});
  const other = { app: { state: {} }, drawingUid: "other" };
  t.env.editor = () => other;
  await assert.rejects(t.log.tex[0].onSubmit({ tex: "x", display: true, fontSize: 20, color: "#000000" }), /Open a drawing full-screen first/);
  assert.deepEqual([uploads.length, t.log.added.length, t.log.inserts.length], [0, 0, 0]);
});

test("setup: open LaTeX and Extras-needed dialogs close when the drawing closes and on teardown", async () => {
  const closed = [];
  const handles = [];
  const t = fakeEnv();
  const deps = {
    openTex: (spec) => { const h = { close() { closed.push("tex"); spec.onClose?.(); } }; handles.push(h); return h; },
    openNeeded: (spec) => { const h = { close() { closed.push("needed"); spec.onClose?.(); } }; handles.push(h); return h; },
  };
  let closer = null;
  t.env.onEditorClose = (cb) => { closer = cb; return () => { closer = null; }; };
  const stop = pack.setup(t.env);
  await pack.commands(t.env, deps).find((r) => r.id === "latex").run({});
  const missing = fakeEnv({ extras: null });
  await pack.commands(missing.env, deps).find((r) => r.id === "latex").run({});
  assert.equal(handles.length, 2);
  closer({ drawingUid: "d" });
  assert.deepEqual(closed.sort(), ["needed", "tex"]);
  closed.length = 0;
  closer({ drawingUid: "d" });
  assert.deepEqual(closed, [], "a dialog closes once");
  await pack.commands(t.env, deps).find((r) => r.id === "latex").run({});
  stop();
  assert.deepEqual(closed, ["tex"]);
  assert.equal(closer, null);
});

// ---- LaTeX preamble (SET-97) ----

const withPreamble = (extras, { uid = "pre1", on = true, lines = 3, ensure } = {}) => {
  const calls = { ensure: 0 };
  extras.preamble = { info: () => ({ on, lines, uid }), ensure: ensure ?? (async () => { calls.ensure += 1; return uid; }) };
  return calls;
};
const withSidebar = (t) => {
  const opened = [];
  t.env.api = { ui: { rightSidebar: { addWindow: async (w) => { opened.push(w); } } } };
  return opened;
};

test("latex-preamble: opens the page in the right sidebar as an outline window", async () => {
  const extras = fakeExtras();
  const calls = withPreamble(extras);
  const t = fakeEnv({ extras });
  const opened = withSidebar(t);
  assert.equal(await row(t, "latex-preamble").run({}), undefined);
  assert.equal(calls.ensure, 1);
  assert.deepEqual(opened, [{ window: { type: "outline", "block-uid": "pre1" } }]);
});

test("latex-preamble: a scripted run returns the page uid and opens nothing", async () => {
  const extras = fakeExtras();
  withPreamble(extras);
  const t = fakeEnv({ extras, scripted: true });
  const opened = withSidebar(t);
  assert.deepEqual(await row(t, "latex-preamble").run({}), { ok: true, uid: "pre1" });
  assert.deepEqual(opened, []);
});

test("latex-preamble: without Extras it is DEPENDENCY_UNAVAILABLE when scripted and a dialog for a person", async () => {
  const s = fakeEnv({ extras: null, scripted: true });
  assert.equal((await row(s, "latex-preamble").run({})).code, "DEPENDENCY_UNAVAILABLE");
  const p = fakeEnv({ extras: null });
  await row(p, "latex-preamble").run({});
  assert.equal(p.log.needed.length, 1);
});

test("latex-preamble: an Extras without preamble support says it is too old", async () => {
  const t = fakeEnv({ extras: fakeExtras() });
  const result = await row(t, "latex-preamble").run({});
  assert.equal(t.log.needed.length, 1);
  assert.equal(t.log.needed[0].check.reason, "old");
  assert.equal(result.reason, "old");
});

test("latex-preamble: a failing page create toasts, or returns BAD_INPUT when scripted", async () => {
  const quietWarn = console.warn;
  console.warn = () => {};
  try {
    const extras = fakeExtras();
    withPreamble(extras, { ensure: async () => { throw new Error("no page"); } });
    const t = fakeEnv({ extras });
    withSidebar(t);
    await row(t, "latex-preamble").run({});
    assert.deepEqual(t.log.toasts, ["Could not open the LaTeX preamble page"]);
    const s = fakeEnv({ extras, scripted: true });
    assert.deepEqual(await row(s, "latex-preamble").run({}), { ok: false, code: "BAD_INPUT", error: "no page" });
  } finally { console.warn = quietWarn; }
});

test("latex: the form gets the preamble row only when Extras supports it", async () => {
  const plain = fakeEnv();
  await row(plain, "latex").run({});
  assert.equal(plain.log.tex[0].preamble, null);
  const extras = fakeExtras();
  withPreamble(extras, { lines: 2 });
  const t = fakeEnv({ extras });
  const opened = withSidebar(t);
  await row(t, "latex").run({});
  const spec = t.log.tex[0];
  assert.deepEqual(spec.preamble.info(), { on: true, lines: 2, uid: "pre1" });
  await spec.preamble.open();
  assert.equal(opened.length, 1);
});

test("latex-preamble is listed in the commands with a hint and no selection need", () => {
  const r = row(fakeEnv(), "latex-preamble");
  assert.equal(r.when, "any");
  assert.equal(r.interactive, true);
  assert.ok(r.hint.length <= 60 && /Plexus Extras/.test(r.hint));
});

// ---- Roam's own KaTeX (0.40) ----

const roamTex = ({ ok = true, error = null } = {}) => {
  const log = [];
  return { id: "roam", log, available: () => ok, tex2svg: async (tex, opts) => { log.push({ tex, ...opts }); if (error) throw error; return SVG(opts.theme === "dark" ? "#d3d3d3" : opts.color); } };
};
const withRoam = (t, roam, choice) => {
  t.deps.roamTex = roam;
  if (choice) t.env.settings = () => ({ texRenderer: choice });
  return t;
};

test("latex: works with nothing but Roam: no Extras dialog, preview and insert through Roam's KaTeX", async () => {
  const roam = roamTex();
  const t = withRoam(fakeEnv({ extras: null }), roam);
  await row(t, "latex").run({});
  assert.deepEqual(t.log.needed, []);
  const spec = t.log.tex[0];
  assert.equal(spec.ask, false);
  assert.equal(spec.preamble, null, "the preamble row is an Extras feature");
  assert.equal(await spec.preview({ tex: "\\ce{H2O}", display: true, fontSize: 20, color: "#2f9e44" }), SVG("#2f9e44"));
  await spec.onSubmit({ tex: "\\ce{H2O}", display: true, fontSize: 20, color: "#2f9e44" });
  const [el] = t.log.inserts[0].elements;
  assert.deepEqual([el.customData.plexusTex.renderer, el.customData.plexusTex.theme, el.customData.plexusTex.color], ["roam", "light", "#2f9e44"]);
  assert.deepEqual(roam.log.at(-1), { tex: "\\ce{H2O}", display: true, color: "#2f9e44", fontSize: 20, theme: "light" });
});

test("latex: on a dark canvas the formula is drawn in dark ink and keeps the user's colour", async () => {
  const roam = roamTex();
  const t = withRoam(fakeEnv({ extras: null }), roam);
  t.env.app.state.theme = "dark";
  await row(t, "latex").run({});
  await t.log.tex[0].onSubmit({ tex: "x", display: true, fontSize: 20, color: "#1e1e1e" });
  const [el] = t.log.inserts[0].elements;
  assert.equal(el.customData.plexusTex.theme, "dark");
  assert.equal(el.customData.plexusTex.color, "#1e1e1e");
  assert.equal(roam.log.at(-1).theme, "dark");
  assert.match(svgTextFromDataURL(t.log.added[0].dataURL), /#d3d3d3/);
});

test("latex: the Formula renderer setting picks Extras when it can run, else Roam", async () => {
  const extras = fakeExtras();
  const roam = roamTex();
  const t = withRoam(fakeEnv({ extras }), roam, "extras");
  await row(t, "latex").run({});
  await t.log.tex[0].onSubmit({ tex: "x", display: true, fontSize: 20, color: "#000000" });
  assert.equal(extras.log.renders.length, 1);
  assert.equal(roam.log.length, 0);
  assert.equal(t.log.inserts[0].elements[0].customData.plexusTex.renderer, "extras");

  const r2 = roamTex();
  const missing = withRoam(fakeEnv({ extras: null }), r2, "extras");
  await row(missing, "latex").run({});
  assert.deepEqual(missing.log.needed, [], "no Extras dialog while Roam can draw");
  await missing.log.tex[0].onSubmit({ tex: "x", display: true, fontSize: 20, color: "#000000" });
  assert.equal(r2.log.length, 1);

  const r3 = roamTex();
  const roamChoice = withRoam(fakeEnv({ extras: fakeExtras() }), r3, "roam");
  await row(roamChoice, "latex").run({});
  await roamChoice.log.tex[0].onSubmit({ tex: "x", display: true, fontSize: 20, color: "#000000" });
  assert.equal(r3.log.length, 1, "roam is the default");
});

test("latex: Extras chosen and set to ask shows the allow step; Roam in use never does", async () => {
  const asking = withRoam(fakeEnv({ extras: fakeExtras({ mode: "ask" }) }), roamTex(), "extras");
  await row(asking, "latex").run({});
  assert.equal(asking.log.tex[0].ask, true);
  const roamUsed = withRoam(fakeEnv({ extras: fakeExtras({ mode: "ask" }) }), roamTex(), "roam");
  await row(roamUsed, "latex").run({});
  assert.equal(roamUsed.log.tex[0].ask, false);
});

test("latex: a Roam failure that is not TeX falls back to Extras; a TeX error is shown as is", async () => {
  const extras = fakeExtras();
  const t = withRoam(fakeEnv({ extras }), roamTex({ error: { code: "RENDER_FAILED", message: "no" } }));
  await row(t, "latex").run({});
  await t.log.tex[0].onSubmit({ tex: "x", display: true, fontSize: 20, color: "#000000" });
  assert.equal(extras.log.renders.length, 1);
  assert.equal(t.log.inserts[0].elements[0].customData.plexusTex.renderer, "extras");
  const bad = withRoam(fakeEnv({ extras: fakeExtras() }), roamTex({ error: { code: "TEX_ERROR", message: "Undefined control sequence" } }));
  await row(bad, "latex").run({});
  await assert.rejects(bad.log.tex[0].onSubmit({ tex: "\\nope", display: true, fontSize: 20, color: "#000000" }), /Undefined control sequence/);
  assert.equal(bad.log.inserts.length, 0);
});

test("latex: a scripted run with only Roam inserts; with neither renderer it is DEPENDENCY_UNAVAILABLE", async () => {
  const t = withRoam(fakeEnv({ extras: null, scripted: true, answers: [{ tex: "a" }] }), roamTex());
  const out = await row(t, "latex").run({});
  assert.equal(out.ok, true);
  assert.equal(t.log.inserts[0].elements[0].customData.plexusTex.renderer, "roam");
  const none = withRoam(fakeEnv({ extras: null, scripted: true }), roamTex({ ok: false }));
  assert.equal((await row(none, "latex").run({})).code, "DEPENDENCY_UNAVAILABLE");
});

test("latex-edit: the edit records the renderer and theme, and drops the other theme's stored picture", async () => {
  const el = formula({ customData: { plexusTex: { tex: "x", display: true, fontSize: 20, color: "#123456", width: 60, height: 30, theme: "dark", urls: { light: "https://x/l.svg", dark: "https://x/d.svg" } } } });
  const t = withRoam(fakeEnv({ extras: null, scene: [el], selected: [el] }), roamTex());
  t.env.app.state.theme = "dark";
  await row(t, "latex-edit").run({});
  await t.log.tex[0].onSubmit({ tex: "y", display: true, fontSize: 20, color: "#123456" });
  const out = t.log.writes[0].result.find((e) => e.id === "f1");
  assert.deepEqual([out.customData.plexusTex.renderer, out.customData.plexusTex.theme, out.customData.plexusTex.urls], ["roam", "dark", undefined]);
});
