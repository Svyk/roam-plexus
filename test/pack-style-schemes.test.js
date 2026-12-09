import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as style from "../src/packs/style.js";

const el = (id, type, extra = {}) => ({ ...baseElement(id, type, 0, 0, 100, 60), ...extra });
const memoryStorage = (seed = {}) => {
  const data = new Map(Object.entries(seed));
  return { data, getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { data.set(k, v); } };
};
const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } };

function setup({ scene = [], selection = scene, editor = true, answers = [], storage = memoryStorage(), state = {} } = {}) {
  const toasts = [];
  const writes = [];
  const forms = [];
  const picks = [];
  const queue = [...answers];
  const env = {
    need: () => (editor ? { app: { state }, drawingUid: "uid000001" } : null),
    selected: () => selection,
    live: () => scene.filter((e) => !e.isDeleted),
    toast: (m) => toasts.push(m),
    apply: (ed, label, next, opts) => { writes.push({ label, out: next(scene), opts }); return true; },
    form: async (spec) => { forms.push(spec); const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a }; },
    pick: async (spec) => { picks.push(spec); const a = queue.shift(); return a == null ? null : { id: a }; },
    newId: () => "n1",
    measure: (t, s) => t.length * s * 0.5,
    center: () => ({ x: 0, y: 0 }),
  };
  const rows = Object.fromEntries(style.commands(env, { storage }).map((r) => [r.id, r]));
  return { rows, toasts, writes, forms, picks, storage };
}

const byId = (out, id) => out.find((e) => e.id === id);
const names = ["colour-scheme", "save-scheme", "remove-scheme"];

test("scheme rows carry when and hint (hint at most 60 characters)", () => {
  const { rows } = setup();
  for (const k of names) {
    assert.equal(rows[k].when, "any");
    assert.ok(rows[k].hint.length > 0 && rows[k].hint.length <= 60);
  }
});

test("scheme commands stop quietly without an editor", async () => {
  const { rows, toasts, writes } = setup({ editor: false });
  for (const k of names) await rows[k].run({});
  assert.deepEqual(toasts, []);
  assert.deepEqual(writes, []);
});

test("colour scheme on an empty drawing toasts and opens no form", async () => {
  const { rows, toasts, forms, writes } = setup({ scene: [] });
  await rows["colour-scheme"].run({});
  assert.deepEqual(toasts, ["The drawing is empty"]);
  assert.deepEqual(forms, []);
  assert.deepEqual(writes, []);
});

test("colour scheme: one write for the selection, scope defaults to selection, others untouched", async () => {
  const a = el("a", "rectangle", { strokeColor: "#1e1e1e", backgroundColor: "#ffc9c9" });
  const b = el("b", "rectangle", { strokeColor: "#1e1e1e" });
  const { rows, writes, forms } = setup({ scene: [a, b], selection: [a], answers: [{ scheme: "blueprint" }] });
  await rows["colour-scheme"].run({});
  assert.equal(forms[0].fields.find((f) => f.key === "scope").value, "selection");
  assert.ok(forms[0].fields[0].options.length >= 8);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].label, "Colour scheme");
  assert.notEqual(byId(writes[0].out, "a").strokeColor, "#1e1e1e");
  assert.ok(byId(writes[0].out, "a").version > a.version);
  assert.equal(byId(writes[0].out, "b"), b);
});

test("colour scheme with nothing selected covers the drawing and a default answer still works", async () => {
  const a = el("a", "rectangle", { strokeColor: "#1e1e1e" });
  const b = el("b", "rectangle", { strokeColor: "#e03131" });
  const { rows, writes, forms } = setup({ scene: [a, b], selection: [], answers: [{}] });
  await rows["colour-scheme"].run({});
  assert.equal(forms[0].fields.find((f) => f.key === "scope").value, "drawing");
  assert.equal(writes.length, 1);
  assert.notEqual(byId(writes[0].out, "b"), b);
});

test("colour scheme: scope selection with nothing selected toasts and writes nothing; cancel is silent", async () => {
  const a = el("a", "rectangle", { strokeColor: "#1e1e1e" });
  const t = setup({ scene: [a], selection: [], answers: [{ scope: "selection" }] });
  await t.rows["colour-scheme"].run({});
  assert.equal(t.toasts.length, 1);
  assert.deepEqual(t.writes, []);
  const c = setup({ scene: [a], answers: [] });
  await c.rows["colour-scheme"].run({});
  assert.deepEqual(c.toasts, []);
  assert.deepEqual(c.writes, []);
});

test("colour scheme: dark canvas uses the dark slots; an unknown scheme toasts", async () => {
  const a = el("a", "rectangle", { strokeColor: "#1e1e1e" });
  const light = setup({ scene: [a], answers: [{ scheme: "mono" }] });
  await light.rows["colour-scheme"].run({});
  const dark = setup({ scene: [a], answers: [{ scheme: "mono" }], state: { theme: "dark" } });
  await dark.rows["colour-scheme"].run({});
  assert.notEqual(byId(light.writes[0].out, "a").strokeColor, byId(dark.writes[0].out, "a").strokeColor);
  const bad = setup({ scene: [a], answers: [{ scheme: "nope" }] });
  await bad.rows["colour-scheme"].run({});
  assert.equal(bad.toasts.length, 1);
  assert.deepEqual(bad.writes, []);
});

test("colour scheme remembers the last answers in the next form", async () => {
  const a = el("a", "rectangle", { strokeColor: "#1e1e1e" });
  const { rows, forms } = setup({ scene: [a], answers: [{ scheme: "forest", scope: "drawing", keepLightness: true }, null] });
  await rows["colour-scheme"].run({});
  await rows["colour-scheme"].run({});
  const f = Object.fromEntries(forms[1].fields.map((x) => [x.key, x.value]));
  assert.deepEqual(f, { scheme: "forest", scope: "drawing", keepLightness: true });
});

test("save, apply a saved scheme, then remove it", async () => {
  const a = el("a", "rectangle", { strokeColor: "#112233", backgroundColor: "#445566" });
  const storage = memoryStorage();
  const s = setup({ scene: [a], selection: [a], answers: [{ name: "  Mine  " }], storage });
  await s.rows["save-scheme"].run({});
  assert.deepEqual(s.toasts, ["Saved scheme Mine"]);
  assert.equal(JSON.parse(storage.data.get("plexus-colour-schemes"))[0].label, "Mine");
  const use = setup({ scene: [a], selection: [a], answers: [{ scheme: "saved-mine" }], storage });
  await use.rows["colour-scheme"].run({});
  assert.ok(use.forms[0].fields[0].options.some((o) => o.value === "saved-mine"));
  assert.equal(use.writes.length, 1);
  const rm = setup({ scene: [a], answers: ["saved-mine"], storage });
  await rm.rows["remove-scheme"].run({});
  assert.deepEqual(rm.toasts, ["Removed scheme Mine"]);
  assert.deepEqual(JSON.parse(storage.data.get("plexus-colour-schemes")), []);
});

test("save scheme: no colours, empty name, built-in name, cancel", async () => {
  const none = setup({ scene: [el("a", "rectangle", { strokeColor: "transparent" })] });
  await none.rows["save-scheme"].run({});
  assert.deepEqual(none.toasts, ["No colours to save"]);
  const a = el("a", "rectangle", { strokeColor: "#112233" });
  const empty = setup({ scene: [a], answers: [{ name: "   " }] });
  await empty.rows["save-scheme"].run({});
  assert.equal(empty.toasts.length, 1);
  const clash = setup({ scene: [a], answers: [{ name: "Sepia" }] });
  await clash.rows["save-scheme"].run({});
  assert.equal(clash.toasts.length, 1);
  assert.equal(clash.storage.data.size, 0);
  const cancel = setup({ scene: [a], answers: [] });
  await cancel.rows["save-scheme"].run({});
  assert.deepEqual(cancel.toasts, []);
});

test("remove scheme with nothing saved toasts without a pick", async () => {
  const { rows, toasts, picks } = setup({ scene: [el("a", "rectangle")] });
  await rows["remove-scheme"].run({});
  assert.deepEqual(toasts, ["No saved schemes"]);
  assert.deepEqual(picks, []);
});

test("storage that throws never breaks the commands", async () => {
  const a = el("a", "rectangle", { strokeColor: "#112233" });
  const apply = setup({ scene: [a], answers: [{ scheme: "ink" }], storage: throwing });
  await apply.rows["colour-scheme"].run({});
  assert.equal(apply.writes.length, 1);
  const save = setup({ scene: [a], answers: [{ name: "X" }], storage: throwing });
  await save.rows["save-scheme"].run({});
  assert.equal(save.toasts.length, 1);
  const rm = setup({ scene: [a], storage: throwing });
  await rm.rows["remove-scheme"].run({});
  assert.deepEqual(rm.toasts, ["No saved schemes"]);
  const noStorage = setup({ scene: [a], answers: [{ name: "X" }], storage: null });
  await noStorage.rows["save-scheme"].run({});
  assert.equal(noStorage.toasts.length, 1);
});
