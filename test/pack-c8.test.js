import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { newElement } from "../src/model/elements.js";
import * as links from "../src/packs/links.js";
import * as paste from "../src/packs/paste.js";
import * as text from "../src/packs/text.js";

let n = 0;
const newId = () => `k${n++}`;
const measure = (t, s) => String(t).length * s * 0.6;
const finite = (el) => [el.x, el.y, el.width, el.height].every(Number.isFinite);

// ---- VIEW-17: URL paste ----

function pasteEnv({ settings = {}, editor = true, state = {} } = {}) {
  const toasts = [];
  const writes = [];
  const handlers = new Map();
  let live = [];
  const body = { tagName: "BODY" };
  const doc = { body, documentElement: { tagName: "HTML" }, activeElement: null };
  const el = { contains: (t) => t === body, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const app = { state: { zoom: { value: 1 }, scrollX: 0, scrollY: 0, width: 1000, height: 800, ...state }, lastViewportPosition: { x: 300, y: 200 } };
  const ed = editor ? { app, el, drawingUid: "uid000001" } : null;
  let editorCalls = 0;
  const env = {
    doc,
    editor: () => { editorCalls += 1; return ed; },
    all: () => live,
    settings: () => settings,
    toast: (m, o) => toasts.push([m, o]),
    insert: (_e, label, add) => { writes.push({ label, add }); live = [...live, ...add]; return true; },
    apply: (_e, label, next, opts) => { const out = next(live); writes.push({ label, out, opts }); live = out; return true; },
    center: () => ({ x: 400, y: 300 }),
    measure,
    newId,
    listen: (target, type, handler, options) => { handlers.set(type, { handler, options }); return () => handlers.delete(type); },
  };
  const cleanup = paste.setup(env);
  const fire = (textValue, extra = {}) => {
    const event = {
      target: body, defaultPrevented: false,
      clipboardData: { types: ["text/plain"], getData: () => textValue },
      preventDefault() { this.defaultPrevented = true; },
      stopImmediatePropagation() { this.stopped = true; },
      ...extra,
    };
    handlers.get("paste").handler(event);
    return event;
  };
  return { env, toasts, writes, handlers, cleanup, fire, calls: () => editorCalls, doc, body, app };
}

test("paste setup: one capture listener on the document, removed by the cleanup", () => {
  const t = pasteEnv();
  assert.deepEqual([...t.handlers.keys()], ["paste"]);
  assert.deepEqual(t.handlers.get("paste").options, { capture: true });
  t.cleanup();
  assert.equal(t.handlers.size, 0);
});

test("a single web address makes a link card and asks with one toast action (default)", () => {
  const t = pasteEnv();
  const e = t.fire("https://example.com/page");
  assert.equal(e.defaultPrevented, true);
  assert.equal(e.stopped, true);
  assert.equal(t.writes.length, 1);
  const [box, label] = t.writes[0].add;
  assert.equal(box.link, "https://example.com/page");
  assert.equal(label.containerId, box.id);
  assert.ok(t.writes[0].add.every(finite));
  assert.equal(t.toasts.length, 1);
  assert.equal(t.toasts[0][1].action.label, "Make it text instead");
});

test("the toast action swaps the card for linked text in place, as one write", () => {
  const t = pasteEnv();
  t.fire("https://example.com/page");
  const [box] = t.writes[0].add;
  t.toasts[0][1].action.run();
  assert.equal(t.writes.length, 2);
  assert.equal(t.writes[1].label, "Paste URL as text");
  const out = t.writes[1].out;
  assert.equal(out.filter((x) => x.isDeleted).length, 2);
  const made = out[out.length - 1];
  assert.equal(made.type, "text");
  assert.equal(made.link, "https://example.com/page");
  assert.ok(Math.abs(made.x + made.width / 2 - (box.x + box.width / 2)) < 1e-9);
  assert.deepEqual(t.writes[1].opts.select, [made.id]);
});

test("the toast action after the card is gone says so and writes nothing", () => {
  const t = pasteEnv();
  t.fire("https://example.com/page");
  const act = t.toasts[0][1].action;
  const ids = t.writes[0].add.map((x) => x.id);
  t.env.all = () => t.writes[0].add.filter((x) => !ids.includes(x.id));
  act.run();
  assert.equal(t.writes.length, 1);
  assert.equal(t.toasts.at(-1)[0], "That card is gone");
});

test("pasteUrl card: card, no toast. pasteUrl text: linked text, no toast", () => {
  const card = pasteEnv({ settings: { pasteUrl: "card" } });
  card.fire("https://a.org");
  assert.equal(card.writes[0].add.length, 2);
  assert.equal(card.toasts.length, 0);
  const txt = pasteEnv({ settings: { pasteUrl: "text" } });
  txt.fire("https://a.org");
  assert.equal(txt.writes[0].add.length, 1);
  assert.equal(txt.writes[0].add[0].type, "text");
  assert.equal(txt.writes[0].add[0].link, "https://a.org/");
  assert.equal(txt.toasts.length, 0);
  const junk = pasteEnv({ settings: { pasteUrl: "nonsense" } });
  junk.fire("https://a.org");
  assert.equal(junk.toasts.length, 1);
});

test("exactly one handler takes a paste: multi-line text, other text and non-http addresses are left alone", () => {
  for (const value of ["https://a.org\nhttps://b.org", "see https://a.org", "ftp://a.org", "plain", "", "https://a.org/x y"]) {
    const t = pasteEnv();
    const e = t.fire(value);
    assert.equal(e.defaultPrevented, false, value);
    assert.equal(t.writes.length, 0, value);
  }
});

test("paste into an input, while editing text, or with files or an Excalidraw payload does nothing", () => {
  const cases = [
    (t) => ({ target: { tagName: "TEXTAREA" } }),
    (t) => ({ target: { tagName: "DIV", isContentEditable: true } }),
    (t) => ({ target: { tagName: "DIV", classList: { contains: (c) => c === "excalidraw-wysiwyg" } } }),
    (t) => ({ clipboardData: { types: ["text/plain", "Files"], getData: () => "https://a.org" } }),
    (t) => ({ clipboardData: { types: ["text/plain", "application/vnd.excalidraw+json"], getData: () => "https://a.org" } }),
    (t) => ({ clipboardData: null }),
    (t) => ({ clipboardData: { types: ["text/html"], getData: () => "https://a.org" } }),
    (t) => ({ target: { tagName: "DIV" } }),
    (t) => ({ defaultPrevented: true }),
  ];
  for (const make of cases) {
    const t = pasteEnv();
    t.fire("https://a.org", make(t));
    assert.equal(t.writes.length, 0);
  }
  const editing = pasteEnv({ state: { editingTextElement: { id: "x" } } });
  editing.fire("https://a.org");
  assert.equal(editing.writes.length, 0);
  const none = pasteEnv({ editor: false });
  const e = none.fire("https://a.org");
  assert.equal(e.defaultPrevented, false);
  assert.equal(none.writes.length, 0);
});

test("the listener tests the clipboard before it asks for the editor", () => {
  const t = pasteEnv();
  t.fire("not a url");
  t.fire("a\nb");
  t.fire("https://a.org", { clipboardData: { types: ["Files"], getData: () => "" } });
  assert.equal(t.calls(), 0);
  t.fire("https://a.org");
  assert.equal(t.calls(), 1);
});

test("the card lands where the pointer last was, else at the centre of the view", () => {
  const t = pasteEnv();
  t.fire("https://a.org");
  const [box] = t.writes[0].add;
  assert.ok(Math.abs(box.x + box.width / 2 - 300) < 1e-6 && Math.abs(box.y + box.height / 2 - 200) < 1e-6);
  const c = pasteEnv();
  c.app.lastViewportPosition = null;
  c.fire("https://a.org");
  const [b2] = c.writes[0].add;
  assert.ok(Math.abs(b2.x + b2.width / 2 - 400) < 1e-6 && Math.abs(b2.y + b2.height / 2 - 300) < 1e-6);
});

// ---- CMD-061: insert page link text ----

function linkEnv({ answers = [], known = true, selected = [], host = "default", editor = true } = {}) {
  const toasts = [];
  const inserts = [];
  const forms = [];
  const created = [];
  const queue = [...answers];
  const ed = { app: {}, drawingUid: "uid000001" };
  const env = {
    need: () => (editor ? ed : null),
    selected: () => selected,
    toast: (m, o) => toasts.push([m, o]),
    form: async (spec) => { forms.push(spec); const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a }; },
    insert: (_e, label, add) => { inserts.push({ label, add }); return true; },
    center: () => ({ x: 50, y: 60 }),
    measure,
    newId,
    host: host === "none" ? undefined : { pageUidByTitle: (t) => (known ? "pageuid01" : null), ensurePage: async (t) => { created.push(t); return "newuid"; } },
  };
  return { env, toasts, inserts, forms, created, row: () => links.commands(env).find((r) => r.id === "insert-page-link") };
}

test("insert page link text: row shape", () => {
  const { row } = linkEnv();
  const r = row();
  assert.equal(r.label, "Insert page link text…");
  assert.ok(r.label.length <= 30);
  assert.equal(r.when, "any");
  assert.ok(r.hint.length <= 60);
});

test("insert page link text: Enter with a known page writes one text at the centre and selects through insert", async () => {
  const t = linkEnv({ answers: [{ title: " Daily Notes " }] });
  await t.row().run();
  assert.equal(t.forms.length, 1);
  assert.equal(t.inserts.length, 1);
  const [el] = t.inserts[0].add;
  assert.equal(el.text, "[[Daily Notes]]");
  assert.ok(finite(el));
  assert.deepEqual(t.toasts, []);
  assert.deepEqual(t.created, []);
});

test("insert page link text: unknown page is linked anyway and a toast offers to create it", async () => {
  const t = linkEnv({ answers: [{ title: "Nope" }], known: false });
  await t.row().run();
  assert.equal(t.inserts.length, 1);
  assert.equal(t.toasts.length, 1);
  assert.equal(t.toasts[0][1].action.label, "Create page");
  assert.deepEqual(t.created, []);
  await t.toasts[0][1].action.run();
  assert.deepEqual(t.created, ["Nope"]);
  assert.equal(t.toasts.at(-1)[0], "Page created");
});

test("insert page link text: the create box makes the page first and then writes", async () => {
  const t = linkEnv({ answers: [{ title: "New one", create: true }], known: false });
  await t.row().run();
  assert.deepEqual(t.created, ["New one"]);
  assert.equal(t.inserts.length, 1);
  assert.deepEqual(t.toasts, []);
  const known = linkEnv({ answers: [{ title: "Old", create: true }] });
  await known.row().run();
  assert.deepEqual(known.created, [], "an existing page is never created again");
});

test("insert page link text: a failed page create writes nothing", async () => {
  const t = linkEnv({ answers: [{ title: "X", create: true }], known: false });
  t.env.host.ensurePage = async () => { throw new Error("denied"); };
  await t.row().run();
  assert.equal(t.inserts.length, 0);
  assert.deepEqual(t.toasts.map((x) => x[0]), ["Could not create that page"]);
});

test("insert page link text: bad title, cancel and no editor write nothing; a host without ensurePage still inserts", async () => {
  for (const [answer, toast] of [[{ title: "" }, "Enter a page title"], [{ title: "a]b" }, "A page title cannot contain brackets"]]) {
    const t = linkEnv({ answers: [answer] });
    await t.row().run();
    assert.equal(t.inserts.length, 0);
    assert.deepEqual(t.toasts.map((x) => x[0]), [toast]);
  }
  const cancelled = linkEnv({ answers: [null] });
  await cancelled.row().run();
  assert.equal(cancelled.inserts.length, 0);
  const none = linkEnv({ editor: false });
  await none.row().run();
  assert.equal(none.forms.length, 0);
  const bare = linkEnv({ answers: [{ title: "A" }], host: "none" });
  await bare.row().run();
  assert.equal(bare.inserts.length, 1);
  assert.deepEqual(bare.toasts, []);
});

test("insert page link text: the form is prefilled from a selected text and then from the last answer", async () => {
  const sel = linkEnv({ selected: [{ ...baseElement("t", "text", 0, 0, 10, 10), text: "[[From text]]", originalText: "[[From text]]" }], answers: [null] });
  await sel.row().run();
  assert.equal(sel.forms[0].fields[0].value, "From text");
  assert.equal(sel.forms[0].fields[1].type, "checkbox");
  const first = linkEnv({ answers: [{ title: "Remembered" }] });
  await first.row().run();
  const second = linkEnv({ answers: [null] });
  await second.row().run();
  assert.equal(second.forms[0].fields[0].value, "Remembered");
});

// ---- FORK-28: font steps ----

function textEnv({ scene = [], selection = scene, zoom = 1, answers = [], editor = true } = {}) {
  const toasts = [];
  const writes = [];
  const forms = [];
  const queue = [...answers];
  const app = { state: { zoom: { value: zoom } } };
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : null),
    selected: () => selection,
    live: () => scene,
    toast: (m) => toasts.push(m),
    apply: (_e, label, next, opts) => { writes.push({ label, out: next(scene), opts }); return true; },
    form: async (spec) => { forms.push(spec); const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), ...a }; },
    newId,
    measure,
  };
  const row = (id) => text.commands(env).find((r) => r.id === id);
  return { env, toasts, writes, forms, row };
}

const T = (id, size = 20, extra = {}) => ({ ...newElement("text", { text: "Hello", originalText: "Hello", x: 0, y: 0, width: 60, height: 25, fontSize: size, ...extra }, { newId }), id });

test("font step rows: shape", () => {
  const { env } = textEnv();
  const rows = text.commands(env);
  const labels = rows.map((r) => r.label.toLowerCase());
  assert.equal(new Set(labels).size, labels.length);
  for (const id of ["font-step", "font-next-step", "font-prev-step", "font-match-zoom"]) {
    const r = rows.find((x) => x.id === id);
    assert.ok(r.label.length <= 30, r.label);
    assert.equal(r.when.min, 1);
    assert.deepEqual(r.when.types, ["text", "rectangle", "diamond", "ellipse"]);
    assert.equal(typeof r.when.match, "function");
    assert.ok(r.hint.length <= 60);
  }
  assert.equal(rows.find((r) => r.id === "font-step").label, "Font size step…");
});

test("font step: Enter alone gives M, one write, remembers the last size", async () => {
  const t = textEnv({ scene: [T("a", 36)], answers: [{}] });
  await t.row("font-step").run();
  assert.equal(t.forms[0].fields[0].value, "20");
  assert.equal(t.writes.length, 1);
  assert.equal(t.writes[0].out[0].fontSize, 20);
  const next = textEnv({ scene: [T("a", 36)], answers: [{ size: "92" }] });
  await next.row("font-step").run();
  assert.equal(next.writes[0].out[0].fontSize, 92);
  const again = textEnv({ scene: [T("a", 12)], answers: [null] });
  await again.row("font-step").run();
  assert.equal(again.forms[0].fields[0].value, "92");
});

test("font step: bad size, same size, cancel, no editor, nothing selected", async () => {
  const bad = textEnv({ scene: [T("a")], answers: [{ size: "17" }] });
  await bad.row("font-step").run();
  assert.equal(bad.writes.length, 0);
  assert.deepEqual(bad.toasts, ["Choose a size from the list"]);
  const same = textEnv({ scene: [T("a", 92)], answers: [{ size: "92" }] });
  await same.row("font-step").run();
  assert.deepEqual(same.toasts, ["Already that size"]);
  const cancel = textEnv({ scene: [T("a")], answers: [null] });
  await cancel.row("font-step").run();
  assert.equal(cancel.writes.length, 0);
  const none = textEnv({ editor: false });
  await none.row("font-step").run();
  assert.deepEqual(none.toasts, []);
  const empty = textEnv({ scene: [], selection: [] });
  await empty.row("font-step").run();
  assert.deepEqual(empty.toasts, ["Select a text first"]);
  assert.equal(empty.forms.length, 0);
});

test("next and previous step: one write each, toast at the ends", async () => {
  const up = textEnv({ scene: [T("a", 36)] });
  await up.row("font-next-step").run();
  assert.equal(up.writes[0].out[0].fontSize, 44);
  assert.equal(up.writes[0].label, "Font size: next step");
  const down = textEnv({ scene: [T("a", 36)] });
  await down.row("font-prev-step").run();
  assert.equal(down.writes[0].out[0].fontSize, 28);
  const top = textEnv({ scene: [T("a", 148)] });
  await top.row("font-next-step").run();
  assert.deepEqual(top.toasts, ["Already at the largest step"]);
  assert.equal(top.writes.length, 0);
  const bottom = textEnv({ scene: [T("a", 12)] });
  await bottom.row("font-prev-step").run();
  assert.deepEqual(bottom.toasts, ["Already at the smallest step"]);
  const locked = textEnv({ scene: [T("a", 20, { locked: true })] });
  await locked.row("font-next-step").run();
  assert.equal(locked.writes.length, 0);
});

test("font size to match zoom: M on screen at the current zoom, one write", async () => {
  const zoomed = textEnv({ scene: [T("a", 20)], zoom: 0.5 });
  await zoomed.row("font-match-zoom").run();
  assert.equal(zoomed.writes[0].out[0].fontSize, 40);
  const bound = textEnv({ scene: [T("a", 28)], zoom: 2 });
  await bound.row("font-match-zoom").run();
  assert.equal(bound.writes[0].out[0].fontSize, 10);
  const same = textEnv({ scene: [T("a", 20)], zoom: 1 });
  await same.row("font-match-zoom").run();
  assert.deepEqual(same.toasts, ["Already that size"]);
  const none = textEnv({ scene: [], selection: [] });
  await none.row("font-match-zoom").run();
  assert.deepEqual(none.toasts, ["Select a text first"]);
});

test("bound text takes the step too and its container grows", async () => {
  const box = { ...baseElement("box", "rectangle", 0, 0, 80, 40), boundElements: [{ type: "text", id: "bt" }] };
  const bt = T("bt", 12, { containerId: "box", x: 5, y: 5 });
  const t = textEnv({ scene: [box, bt], selection: [bt] });
  await t.row("font-next-step").run();
  const out = t.writes[0].out;
  assert.equal(out.find((e) => e.id === "bt").fontSize, 16);
  assert.ok(out.every(finite));
});
