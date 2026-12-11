import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createPackEnv } from "../src/packs/env.js";
import { packSetups } from "../src/packs/registry.js";
import { createPublicApi } from "../src/api.js";
import { renderCss } from "../build.mjs";

const mk = (extra = {}) => {
  const forms = [];
  const lists = [];
  const app = {
    updates: [], added: [],
    updateScene(u) { this.updates.push(u); },
    addFiles(f) { this.added.push(f); },
  };
  const env = createPackEnv({
    doc: { defaultView: "WIN" }, native: {}, guard: {}, toaster: { show() {} },
    openForm: (spec) => { forms.push(spec); return { close() {} }; },
    openList: (spec) => { lists.push(spec); return { close() {} }; },
    ...extra,
  });
  return { env, forms, lists, app };
};

const spec = { fields: [
  { key: "name", value: "x" }, { key: "n", type: "number", value: 5 }, { key: "on", type: "checkbox", value: true },
  { key: "c", type: "select", options: [{ value: "a" }, { value: "b" }] },
] };

test("scripted form merges the answer over defaults, cancels on null and on an empty queue, opens no dialog", async () => {
  const { env, forms } = mk();
  assert.equal(env.scripted(), false);
  const out = await env.runScripted(async () => {
    assert.equal(env.scripted(), true);
    const a = await env.form(spec);
    const b = await env.form(spec);
    const c = await env.form(spec);
    return [a, b, c];
  }, [{ n: 9 }, null]);
  assert.deepEqual(out, [{ name: "x", n: 9, on: true, c: "a" }, null, null]);
  assert.equal(forms.length, 0);
  assert.equal(env.scripted(), false);
});

test("scripted pick resolves the item by id, else null", async () => {
  const { env, lists } = mk();
  const items = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
  const out = await env.runScripted(async () => [await env.pick({ items }), await env.pick({ items }), await env.pick({ items })], ["b", "zzz"]);
  assert.deepEqual(out, [items[1], null, null]);
  assert.equal(lists.length, 0);
});

test("scripted pick accepts a number as an index; out of range is null", async () => {
  const { env } = mk();
  const items = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
  const out = await env.runScripted(async () => [await env.pick({ items }), await env.pick({ items }), await env.pick({ items }), await env.pick({ items })], [0, 1, 2, -1]);
  assert.deepEqual(out, [items[0], items[1], null, null]);
});

test("runScripted returns the result, clears after a throw, and refuses a nested run", async () => {
  const { env } = mk();
  assert.equal(await env.runScripted(() => 42, []), 42);
  await assert.rejects(env.runScripted(() => { throw new Error("boom"); }, []), /boom/);
  assert.equal(env.scripted(), false);
  await assert.rejects(env.runScripted(() => env.runScripted(() => 1, []), []), /already active/);
  assert.equal(env.scripted(), false);
});

test("outside a scripted run form still opens the dialog", async () => {
  const { env, forms } = mk({ openForm: (s) => { s.onSubmit({ a: 1 }); s.onClose(); return {}; } });
  assert.deepEqual(await env.form({ fields: [] }), { a: 1 });
  assert.equal(forms.length, 0);
});

test("select, setAppState and addFiles write without history and never throw", () => {
  const { env, app } = mk();
  const ed = { app };
  assert.equal(env.select(ed, ["a", "b"]), true);
  assert.deepEqual(app.updates[0], { appState: { selectedElementIds: { a: true, b: true }, selectedGroupIds: {} }, captureUpdate: "NEVER" });
  assert.equal(env.setAppState(ed, { zoom: { value: 2 } }), true);
  assert.deepEqual(app.updates[1], { appState: { zoom: { value: 2 } }, captureUpdate: "NEVER" });
  const files = [{ id: "f", dataURL: "data:", mimeType: "image/png", created: 1 }];
  assert.equal(env.addFiles(ed, files), true);
  assert.deepEqual(app.added[0], files);
  const bad = { app: { updateScene() { throw new Error("x"); }, addFiles() { throw new Error("y"); } } };
  assert.equal(env.select(bad, ["a"]), false);
  assert.equal(env.setAppState(bad, { a: 1 }), false);
  assert.equal(env.addFiles(bad, files), false);
  assert.equal(env.select(null, []), false);
  assert.equal(env.setAppState(ed, null), false);
  assert.equal(env.addFiles({ app: {} }, files), false);
  assert.equal(env.addFiles(ed, []), false);
});

test("env.win is the document window and listen returns an off function", () => {
  const { env } = mk();
  assert.equal(env.win, "WIN");
  const calls = [];
  const target = { addEventListener: (...a) => calls.push(["add", ...a]), removeEventListener: (...a) => calls.push(["rm", ...a]) };
  const h = () => {};
  const off = env.listen(target, "keydown", h, true);
  off(); off();
  assert.equal(calls.length, 2);
  assert.deepEqual([calls[0][0], calls[0][1], calls[0][3]], ["add", "keydown", true]);
  assert.deepEqual([calls[1][0], calls[1][1], calls[1][3]], ["rm", "keydown", true]);
  assert.equal(calls[1][2], calls[0][2], "removes the function it added");
  const plain = [];
  const t2 = { addEventListener: (...a) => plain.push(a), removeEventListener() {} };
  env.listen(t2, "pointerdown", h, true);
  assert.equal(plain[0][1], h, "non-key events pass the handler through");
});

test("packSetups runs setups, survives a throwing one, and cleans up in reverse order", () => {
  const order = [];
  const warns = [];
  const packs = [
    { id: "a", setup: () => { order.push("setup a"); return () => order.push("clean a"); } },
    { id: "b", setup: () => { throw new Error("bad"); } },
    { id: "c" },
    { id: "d", setup: () => { order.push("setup d"); return () => { order.push("clean d"); throw new Error("x"); }; } },
    { id: "e", setup: () => undefined },
  ];
  const cleanup = packSetups({}, { packs, warn: (...a) => warns.push(a[1]) });
  assert.deepEqual(order, ["setup a", "setup d"]);
  assert.equal(warns[0], "b");
  cleanup();
  assert.deepEqual(order, ["setup a", "setup d", "clean d", "clean a"]);
  cleanup();
  assert.equal(order.length, 4);
});

test("renderCss appends pack css by file name and is unchanged without any", async () => {
  const root = await mkdtemp(join(tmpdir(), "plx-css-"));
  await mkdir(join(root, "src/packs"), { recursive: true });
  await writeFile(join(root, "src/extension.css"), ".a{}\n");
  assert.equal(await renderCss(root), ".a{}\n");
  await writeFile(join(root, "src/packs/zeta.css"), ".z{}\n");
  await writeFile(join(root, "src/packs/alpha.css"), ".b{}");
  assert.equal(await renderCss(root), ".a{}\n/* pack: alpha */\n.b{}\n/* pack: zeta */\n.z{}\n");
  assert.equal(await readFile(join(root, "src/extension.css"), "utf8"), ".a{}\n");
});

test("api commands() carries when and hint when present", () => {
  const api = createPublicApi({ getCommands: () => [
    { id: "a", label: "A", when: { min: 1 }, hint: "Does a", run() {} },
    { id: "b", label: "B", run() {} },
  ] });
  assert.deepEqual(api.commands(), [
    { id: "a", label: "A", group: "", when: { min: 1 }, hint: "Does a" },
    { id: "b", label: "B", group: "" },
  ]);
});

test("api commands() copies the list and run() handles ok, unknown, throwing and scripted rows", async () => {
  const seen = [];
  const list = [
    { id: "one", label: "One", group: "G", run: (ctx) => { seen.push(ctx); } },
    { id: "two", label: "Two", run: () => { throw new Error("nope"); } },
    { id: "three", label: "Three", run: async () => { await Promise.resolve(); } },
    { id: "four", label: "Four", run: () => { seen.push("scripted"); } },
  ];
  const scriptedCalls = [];
  const api = createPublicApi({
    getCommands: () => list,
    runScripted: async (fn, answers) => { scriptedCalls.push(answers); return fn(); },
  });
  const cmds = api.commands();
  assert.deepEqual(cmds, [
    { id: "one", label: "One", group: "G" }, { id: "two", label: "Two", group: "" },
    { id: "three", label: "Three", group: "" }, { id: "four", label: "Four", group: "" },
  ]);
  cmds[0].label = "changed";
  assert.equal(list[0].label, "One");
  assert.deepEqual(await api.run("one"), { ok: true });
  assert.deepEqual(seen[0], { focusedUid: null, via: "api" });
  assert.deepEqual(await api.run("nope"), { ok: false, error: "Unknown command" });
  assert.deepEqual(await api.run("two"), { ok: false, error: "nope" });
  assert.deepEqual(await api.run("three"), { ok: true });
  assert.deepEqual(await api.run("four", { answers: [{ a: 1 }] }), { ok: true });
  assert.deepEqual(scriptedCalls, [[{ a: 1 }]]);
  assert.deepEqual(createPublicApi({}).commands(), []);
  assert.equal(api.spec().methods.includes("commands"), true);
  assert.equal(api.spec().methods.includes("run"), true);
});

test("a scripted form answered with an array is a cancel", async () => {
  const { env } = mk();
  const out = await env.runScripted(async () => [await env.form(spec), await env.form(spec)], [["x"], { n: 2 }]);
  assert.deepEqual(out, [null, { name: "x", n: 2, on: true, c: "a" }]);
});

test("pick opens its list without recording recents", async () => {
  const { env, lists } = mk();
  env.pick({ items: [{ id: "image", label: "Images" }] });
  assert.equal(lists[0].recents, false);
});

test("api: interactive rows are listed as such and refuse scripted answers; plain rows are unchanged", async () => {
  const ran = [];
  const list = [
    { id: "dlg", label: "Dialog", interactive: true, run: () => { ran.push("dlg"); } },
    { id: "plain", label: "Plain", run: () => { ran.push("plain"); } },
  ];
  const api = createPublicApi({ getCommands: () => list, runScripted: async (fn) => fn() });
  assert.deepEqual(api.commands(), [{ id: "dlg", label: "Dialog", group: "", interactive: true }, { id: "plain", label: "Plain", group: "" }]);
  assert.deepEqual(await api.run("dlg", { answers: [{}] }), { ok: false, error: "This command needs a person" });
  assert.deepEqual(ran, []);
  assert.deepEqual(await api.run("dlg"), { ok: true });
  assert.deepEqual(await api.run("plain", { answers: [] }), { ok: true });
  assert.deepEqual(ran, ["dlg", "plain"]);
});
