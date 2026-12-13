import assert from "node:assert/strict";
import test from "node:test";

import * as paste from "../src/packs/paste.js";

function setup({ editor = true, form = (spec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), clip = "", scripted = false } = {}) {
  const toasts = [];
  const inserts = [];
  const forms = [];
  let n = 0;
  const env = {
    need: () => (editor ? { app: {}, drawingUid: "uid000001" } : null),
    toast: (m) => toasts.push(m),
    insert: (ed, label, elements, opts) => { inserts.push({ label, elements, opts }); return true; },
    form: async (spec) => { forms.push(spec); return typeof form === "function" ? form(spec) : form; },
    measure: (t, s) => t.length * s * 0.6,
    newId: () => `g${n++}`,
    center: () => ({ x: 100, y: 50 }),
    scripted: () => scripted,
  };
  const readClipboard = typeof clip === "function" ? clip : async () => clip;
  const row = (id) => paste.commands(env, { readClipboard }).find((r) => r.id === id);
  return { env, toasts, inserts, forms, row };
}

test("pack shape and unique labels", () => {
  assert.equal(paste.id, "paste");
  assert.equal(paste.group, "Paste");
  const { env } = setup();
  const rows = paste.commands(env, { readClipboard: async () => "" });
  assert.deepEqual(rows.map((r) => r.id), ["copy-roam-link", "code", "code-image", "edit-code-image", "url-card", "cards", "table"]);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  assert.ok(rows.every((r) => r.label.length <= 30 && typeof r.run === "function"));
});

test("no editor: no form, no write", async () => {
  const s = setup({ editor: false, form: () => assert.fail("no form") });
  for (const r of paste.commands(s.env, { readClipboard: async () => "x" }).filter((r) => r.id !== "copy-roam-link")) await r.run({});
  assert.equal(s.inserts.length, 0);
  assert.deepEqual(s.toasts, []);
});

test("every command: form is prefilled from the clipboard, Enter writes once", async () => {
  const clips = { code: "let a = 1;\n\tb()", "url-card": "https://example.com/a", cards: "one\n[[Two]]", table: "a,b\n1,2" };
  for (const [id, clip] of Object.entries(clips)) {
    const s = setup({ clip });
    await s.row(id).run({});
    assert.equal(s.forms.length, 1, id);
    assert.equal(s.forms[0].fields[0].value, id === "url-card" ? clip : clip, id);
    assert.equal(s.inserts.length, 1, id);
    assert.ok(s.inserts[0].elements.length >= 2, id);
    assert.ok(s.inserts[0].elements.every((el) => [el.x, el.y, el.width, el.height].every(Number.isFinite)), id);
    assert.deepEqual(s.toasts, [], id);
  }
});

test("code: cap toast when cut", async () => {
  const s = setup({ clip: Array(300).fill("x").join("\n") });
  await s.row("code").run({});
  assert.equal(s.inserts.length, 1);
  assert.equal(s.toasts.length, 1);
});

test("url-card: bad url toasts, no write", async () => {
  const s = setup({ clip: "not a url", form: () => ({ url: "not a url", title: "" }) });
  await s.row("url-card").run({});
  assert.equal(s.inserts.length, 0);
  assert.equal(s.toasts.length, 1);
  const ok = setup({ clip: "", form: () => ({ url: "https://a.org/p", title: "A" }) });
  await ok.row("url-card").run({});
  assert.equal(ok.inserts[0].elements[0].link, "https://a.org/p");
});

test("empty text toasts and writes nothing", async () => {
  for (const id of ["code", "cards", "table"]) {
    const s = setup({ clip: "" , form: () => ({ text: "  ", columns: 1, header: "auto" }) });
    await s.row(id).run({});
    assert.equal(s.inserts.length, 0, id);
    assert.equal(s.toasts.length, 1, id);
  }
});

test("cards: columns clamp; table: header answer is honoured", async () => {
  const s = setup({ form: () => ({ text: "a\nb\nc", columns: 99 }) });
  await s.row("cards").run({});
  assert.equal(new Set(s.inserts[0].elements.filter((e) => e.type === "rectangle").map((e) => e.x)).size, 3);
  const t = setup({ form: () => ({ text: "1,2\n3,4", header: "yes" }) });
  await t.row("table").run({});
  assert.equal(t.inserts[0].elements[0].backgroundColor, "#e9ecef");
});

test("cancelled form writes nothing", async () => {
  const s = setup({ form: () => null, clip: "x" });
  for (const r of paste.commands(s.env, { readClipboard: async () => "x" }).filter((r) => r.id !== "copy-roam-link")) await r.run({});
  assert.equal(s.inserts.length, 0);
  assert.deepEqual(s.toasts, []);
});

test("clipboard failure or scripted run: form still opens", async () => {
  const failing = setup({ clip: async () => { throw new Error("denied"); } });
  await failing.row("code").run({});
  assert.equal(failing.forms.length, 1);
  const scripted = setup({ scripted: true, clip: async () => assert.fail("no clipboard in scripted runs"), form: () => ({ text: "hi" }) });
  await scripted.row("code").run({});
  assert.equal(scripted.inserts.length, 1);
});

test("cards: block refs resolve through deps.blockText, then env.host.blockInfo", async () => {
  const s = setup({ form: () => ({ text: "((abcdefghi))", columns: 1 }) });
  const viaDeps = paste.commands(s.env, { readClipboard: async () => "", blockText: (uid) => `text of ${uid}` }).find((r) => r.id === "cards");
  await viaDeps.run({});
  assert.equal(s.inserts[0].elements[1].text, "text of abcdefghi");
  assert.equal(s.inserts[0].elements[0].link, "((abcdefghi))");
  s.env.host = { blockInfo: () => ({ string: "from host" }) };
  await s.row("cards").run({});
  assert.equal(s.inserts[1].elements[1].text, "from host");
  s.env.host = { blockInfo: () => { throw new Error("gone"); } };
  await s.row("cards").run({});
  assert.equal(s.inserts[2].elements[1].text, "((abcdefghi))");
});
