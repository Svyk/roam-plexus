import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import * as links from "../src/packs/links.js";
import * as frames from "../src/packs/frames.js";

const rect = (id, x = 0, y = 0, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, 100, 50), ...extra });
const text = (id, t, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 40, 20), text: t, originalText: t, ...extra });
const STATE = { width: 1000, height: 800, scrollX: 0, scrollY: 0, zoom: { value: 1 } };

function setup({ elements = [], selection = [], editor = true, answers = [], scripted = false, host, api, clipboard = {} } = {}) {
  const toasts = [];
  const writes = [];
  const states = [];
  const selects = [];
  const opened = [];
  const queue = [...answers];
  const ed = { app: { state: STATE }, drawingUid: "uid000001" };
  const ids = new Set(selection);
  const env = {
    need: () => (editor ? ed : null),
    all: () => elements,
    live: () => elements.filter((e) => !e.isDeleted),
    selectedIds: () => selection,
    selected: () => elements.filter((e) => !e.isDeleted && ids.has(e.id)),
    scripted: () => scripted,
    toast: (m) => toasts.push(m),
    form: async ({ fields = [] } = {}) => { const a = queue.shift(); return a == null ? null : { ...Object.fromEntries(fields.map((f) => [f.key, f.value])), ...a }; },
    pick: async ({ items }) => { const a = queue.shift(); return typeof a === "number" ? items[a] ?? null : items.find((i) => i.id === a) ?? null; },
    apply: (_ed, label, next, opts) => { writes.push({ label, out: next(elements), opts }); return true; },
    setAppState: (_ed, patch) => { states.push(patch); return true; },
    select: (_ed, sel) => selects.push(sel),
    host, api,
    win: {
      open: (...a) => opened.push(["open", ...a]),
      navigator: {
        clipboard: {
          readText: async () => clipboard.read ?? "",
          writeText: async (t) => { if (clipboard.fail) throw new Error("no"); opened.push(["copy", t]); },
        },
      },
    },
  };
  const cmd = (id) => links.commands(env).find((r) => r.id === id);
  return { env, toasts, writes, states, selects, opened, cmd };
}

const ALL = ["insert-page-link", "link-page", "link-block", "link-region", "link-object", "where-used", "link-url", "link-alias", "unlink", "open", "open-sidebar", "select-linked", "select-unlinked", "copy", "list"];

test("rows have ids, unique labels, and do not repeat frames labels", () => {
  const { env } = setup();
  const rows = links.commands(env);
  assert.deepEqual(rows.map((r) => r.id), ALL);
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
  const other = new Set(frames.commands(env).map((r) => r.label.toLowerCase()));
  for (const r of rows) { assert.ok(r.label && typeof r.run === "function"); assert.ok(!other.has(r.label.toLowerCase())); }
});

test("every command stops quietly with no editor", async () => {
  for (const id of ALL) {
    const t = setup({ editor: false, answers: [{}] });
    await t.cmd(id).run({});
    assert.deepEqual(t.toasts, [], id);
    assert.equal(t.writes.length + t.states.length + t.selects.length + t.opened.length, 0, id);
  }
});

test("commands that need a selection toast and write nothing without one", async () => {
  for (const id of ["link-page", "link-block", "link-url", "unlink", "open", "open-sidebar", "copy"]) {
    const t = setup({ elements: [rect("a")], answers: [{}] });
    await t.cmd(id).run({});
    assert.deepEqual(t.toasts, ["Select a shape first"], id);
    assert.equal(t.writes.length + t.opened.length, 0, id);
  }
});

test("link-page writes one undo step and selects the shapes", async () => {
  const els = [rect("a"), rect("b", 0, 0, { locked: true }), text("ta", "Hello", { containerId: "a" })];
  const t = setup({ elements: els, selection: ["a", "b"], answers: [{ title: " Target " }] });
  await t.cmd("link-page").run({});
  assert.equal(t.writes.length, 1);
  assert.equal(t.writes[0].out.find((e) => e.id === "a").link, "[[Target]]");
  assert.equal(t.writes[0].out.find((e) => e.id === "b"), els[1]);
  assert.deepEqual(t.writes[0].opts.select, ["a"]);
  assert.deepEqual(t.toasts, ["Linked 1 shape, 1 locked skipped"]);
});

test("link-page prefills the title from the first target's text", async () => {
  const els = [rect("a"), text("ta", "Hello", { containerId: "a" })];
  let seen;
  const t = setup({ elements: els, selection: ["a"] });
  t.env.form = async ({ fields }) => { seen = fields[0].value; return null; };
  await t.cmd("link-page").run({});
  assert.equal(seen, "Hello");
  assert.equal(t.writes.length, 0);
});

test("link-page with an empty or bracketed title or a cancelled form writes nothing", async () => {
  for (const [answer, toast] of [[{ title: "  " }, "Enter a page title"], [{ title: "a]b" }, "A page title cannot contain brackets"], [null, null]]) {
    const t = setup({ elements: [rect("a")], selection: ["a"], answers: [answer] });
    await t.cmd("link-page").run({});
    assert.equal(t.writes.length, 0);
    assert.deepEqual(t.toasts, toast ? [toast] : []);
  }
});

test("locked-only selection says so", async () => {
  const t = setup({ elements: [rect("a", 0, 0, { locked: true })], selection: ["a"], answers: [{}] });
  await t.cmd("link-page").run({});
  assert.deepEqual(t.toasts, ["Those shapes are locked"]);
});

test("link-block accepts a bare uid and checks the block when the host can", async () => {
  const els = [rect("a")];
  let t = setup({ elements: els, selection: ["a"], answers: [{ ref: "abcDEF123" }], host: { blockInfo: (u) => (u === "abcDEF123" ? { uid: u } : null) } });
  await t.cmd("link-block").run({});
  assert.equal(t.writes[0].out[0].link, "((abcDEF123))");
  t = setup({ elements: els, selection: ["a"], answers: [{ ref: "((zzzzzzzzz))" }], host: { blockInfo: () => null } });
  await t.cmd("link-block").run({});
  assert.equal(t.writes.length, 0);
  assert.deepEqual(t.toasts, ["That block was not found"]);
  t = setup({ elements: els, selection: ["a"], answers: [{ ref: "((zzzzzzzzz))" }] });
  await t.cmd("link-block").run({});
  assert.equal(t.writes.length, 1);
  t = setup({ elements: els, selection: ["a"], answers: [{ ref: "nope" }] });
  await t.cmd("link-block").run({});
  assert.equal(t.writes.length, 0);
  assert.equal(t.toasts.length, 1);
});

test("link-block and link-url prefill from the clipboard when it holds a valid value", async () => {
  let seen;
  let t = setup({ elements: [rect("a")], selection: ["a"], clipboard: { read: "((abcDEF123))" } });
  t.env.form = async ({ fields }) => { seen = fields[0].value; return null; };
  await t.cmd("link-block").run({});
  assert.equal(seen, "((abcDEF123))");
  t = setup({ elements: [rect("a")], selection: ["a"], clipboard: { read: "https://example.com/x" } });
  t.env.form = async ({ fields }) => { seen = fields[0].value; return null; };
  await t.cmd("link-url").run({});
  assert.equal(seen, "https://example.com/x");
});

test("link-url accepts http(s) only", async () => {
  let t = setup({ elements: [rect("a")], selection: ["a"], answers: [{ url: "https://example.com" }] });
  await t.cmd("link-url").run({});
  assert.equal(t.writes[0].out[0].link, "https://example.com/");
  t = setup({ elements: [rect("a")], selection: ["a"], answers: [{ url: "javascript:alert(1)" }] });
  await t.cmd("link-url").run({});
  assert.equal(t.writes.length, 0);
  assert.deepEqual(t.toasts, ["Enter an http or https address"]);
});

test("unlink clears links on linked shapes only", async () => {
  const els = [rect("a", 0, 0, { link: "[[P]]" }), rect("b")];
  let t = setup({ elements: els, selection: ["a", "b"] });
  await t.cmd("unlink").run({});
  assert.equal(t.writes.length, 1);
  assert.equal(t.writes[0].out[0].link, null);
  assert.equal(t.writes[0].out[1], els[1]);
  assert.deepEqual(t.toasts, ["Removed 1 link"]);
  t = setup({ elements: [rect("b")], selection: ["b"] });
  await t.cmd("unlink").run({});
  assert.equal(t.writes.length, 0);
  assert.deepEqual(t.toasts, ["No links on the selection"]);
});

test("open navigates a page, a block or a URL, and only reports in a scripted run", async () => {
  const calls = [];
  const api = { ui: { mainWindow: { openPage: (a) => calls.push(["page", a]), openBlock: (a) => calls.push(["block", a]) }, rightSidebar: { addWindow: (a) => calls.push(["side", a]) } } };
  let t = setup({ elements: [rect("a", 0, 0, { link: "[[P]]" })], selection: ["a"], api });
  await t.cmd("open").run({});
  assert.deepEqual(calls.pop(), ["page", { page: { title: "P" } }]);
  t = setup({ elements: [rect("a", 0, 0, { link: "((abcDEF123))" })], selection: ["a"], api });
  await t.cmd("open").run({});
  assert.deepEqual(calls.pop(), ["block", { block: { uid: "abcDEF123" } }]);
  t = setup({ elements: [rect("a", 0, 0, { link: "https://x.org" })], selection: ["a"], api });
  await t.cmd("open").run({});
  assert.deepEqual(t.opened, [["open", "https://x.org/", "_blank", "noopener"]]);
  t = setup({ elements: [rect("a", 0, 0, { link: "[[P]]" })], selection: ["a"], api, scripted: true });
  await t.cmd("open").run({});
  assert.deepEqual(t.toasts, ["Would open [[P]]"]);
  assert.equal(calls.length, 0);
  t = setup({ elements: [rect("a")], selection: ["a"], api });
  await t.cmd("open").run({});
  assert.deepEqual(t.toasts, ["No link on the selection"]);
  t = setup({ elements: [rect("a", 0, 0, { link: "[[P]]" })], selection: ["a"], api: { ui: { mainWindow: { openPage: () => { throw new Error("x"); } } } } });
  await t.cmd("open").run({});
  assert.deepEqual(t.toasts, ["Could not open that link"]);
});

test("open-sidebar opens pages and blocks, refuses URLs, stays quiet in a scripted run", async () => {
  const calls = [];
  const api = { ui: { rightSidebar: { addWindow: (a) => calls.push(a) } } };
  const host = { pageUidByTitle: (title) => (title === "P" ? "pageuid01" : null) };
  let t = setup({ elements: [rect("a", 0, 0, { link: "[[P]]" })], selection: ["a"], api, host });
  await t.cmd("open-sidebar").run({});
  assert.deepEqual(calls.pop(), { window: { type: "outline", "block-uid": "pageuid01" } });
  t = setup({ elements: [rect("a", 0, 0, { link: "((abcDEF123))" })], selection: ["a"], api, host });
  await t.cmd("open-sidebar").run({});
  assert.deepEqual(calls.pop(), { window: { type: "block", "block-uid": "abcDEF123" } });
  t = setup({ elements: [rect("a", 0, 0, { link: "https://x.org" })], selection: ["a"], api, host });
  await t.cmd("open-sidebar").run({});
  assert.deepEqual(t.toasts, ["Only pages and blocks open in the sidebar"]);
  t = setup({ elements: [rect("a", 0, 0, { link: "[[Missing]]" })], selection: ["a"], api, host });
  await t.cmd("open-sidebar").run({});
  assert.deepEqual(t.toasts, ["That page was not found"]);
  t = setup({ elements: [rect("a", 0, 0, { link: "[[P]]" })], selection: ["a"], api, host, scripted: true });
  await t.cmd("open-sidebar").run({});
  assert.deepEqual(t.toasts, ["Would open [[P]] in the sidebar"]);
  assert.equal(calls.length, 0);
});

test("select-linked and select-unlinked select and count", async () => {
  const els = [rect("a", 0, 0, { link: "[[P]]" }), rect("b"), baseElement("f", "frame", 0, 0, 5, 5)];
  let t = setup({ elements: els });
  await t.cmd("select-linked").run({});
  assert.deepEqual(t.selects, [["a"]]);
  assert.deepEqual(t.toasts, ["1 shape selected"]);
  t = setup({ elements: els });
  await t.cmd("select-unlinked").run({});
  assert.deepEqual(t.selects, [["b"]]);
  t = setup({ elements: [rect("b")] });
  await t.cmd("select-linked").run({});
  assert.deepEqual(t.toasts, ["No shapes with links"]);
  assert.equal(t.selects.length, 0);
  t = setup({ elements: [rect("a", 0, 0, { link: "[[P]]" })] });
  await t.cmd("select-unlinked").run({});
  assert.deepEqual(t.toasts, ["Every shape has a link"]);
});

test("copy writes the references one per line", async () => {
  const els = [rect("a", 0, 0, { link: "[[P]]" }), rect("b", 0, 0, { link: "https://x.org" }), rect("c")];
  let t = setup({ elements: els, selection: ["a", "b", "c"] });
  await t.cmd("copy").run({});
  assert.deepEqual(t.opened, [["copy", "[[P]]\nhttps://x.org"]]);
  assert.deepEqual(t.toasts, ["Copied 2 links"]);
  t = setup({ elements: [rect("c")], selection: ["c"] });
  await t.cmd("copy").run({});
  assert.deepEqual(t.toasts, ["No links on the selection"]);
  t = setup({ elements: els, selection: ["a"], clipboard: { fail: true } });
  await t.cmd("copy").run({});
  assert.deepEqual(t.toasts, ["Could not copy to the clipboard"]);
});

test("list picks a linked shape, reveals and selects it", async () => {
  const els = [rect("a", 4000, 4000, { link: "[[P]]" }), rect("b", 0, 0, { link: "https://x.org" })];
  let t = setup({ elements: els, answers: ["a"] });
  await t.cmd("list").run({});
  assert.equal(t.states.length, 1);
  assert.deepEqual(t.selects, [["a"]]);
  assert.ok(Number.isFinite(t.states[0].scrollX));
  t = setup({ elements: els, answers: [null] });
  await t.cmd("list").run({});
  assert.equal(t.states.length + t.selects.length, 0);
  t = setup({ elements: [rect("c")], answers: [0] });
  await t.cmd("list").run({});
  assert.deepEqual(t.toasts, ["No linked shapes in this drawing"]);
});
