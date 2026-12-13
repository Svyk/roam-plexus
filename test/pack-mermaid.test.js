import assert from "node:assert/strict";
import test from "node:test";

import { drawMermaid } from "../src/model/mermaid-draw.js";
import { parseMermaid } from "../src/model/mermaid-parse.js";
import * as mermaid from "../src/packs/mermaid.js";

function setup({ editor = true, form = null, clipboard, scripted = false, selection = [], live = [] } = {}) {
  const toasts = [];
  const applies = [];
  const forms = [];
  const written = [];
  let n = 0;
  const app = {};
  const env = {
    need: () => (editor ? { app, drawingUid: "uid000001" } : null),
    toast: (m, o) => toasts.push(o ? [m, o] : m),
    apply: (ed, label, next, opts) => { applies.push({ label, out: next([]), opts }); return true; },
    form: async (spec) => { forms.push(spec); return typeof form === "function" ? form(spec) : form; },
    measure: (t, s) => t.length * s * 0.6,
    newId: () => `p${n++}`,
    center: () => ({ x: 100, y: 50 }),
    scripted: () => scripted,
    selected: () => selection,
    live: () => live,
    win: { navigator: { clipboard: {
      readText: async () => { if (clipboard === "reject") throw new Error("denied"); return clipboard ?? ""; },
      writeText: async (t) => { if (clipboard === "noWrite") throw new Error("denied"); written.push(t); },
    } } },
  };
  const row = (id) => mermaid.commands(env).find((r) => r.id === id);
  return { env, toasts, applies, forms, written, row };
}

const text = (t) => (spec) => ({ ...Object.fromEntries(spec.fields.map((f) => [f.key, f.value])), text: t });
const frameOf = (out) => out[out.length - 1];

test("pack shape: id, group, two rows with when and hint, unique short labels", () => {
  assert.equal(mermaid.id, "mermaid");
  assert.equal(mermaid.group, "Generate");
  const rows = mermaid.commands({});
  assert.deepEqual(rows.map((r) => r.id), ["diagram", "copy-mindmap", "editor"]);
  assert.equal(rows[0].label, "Mermaid diagram…");
  assert.equal(rows[1].label, "Copy as Mermaid mindmap");
  assert.equal(rows[0].when, "any");
  assert.deepEqual(rows[1].when, { min: 1 });
  for (const r of rows) {
    assert.ok(r.hint.length > 0 && r.hint.length <= 60, r.hint);
    assert.ok(r.label.length <= 30);
    assert.equal(typeof r.run, "function");
    assert.ok(Array.isArray(r.keywords));
  }
  assert.equal(new Set(rows.map((r) => r.label.toLowerCase())).size, rows.length);
});

test("no editor: both rows stop after need() without another toast", async () => {
  const s = setup({ editor: false, form: () => assert.fail("no form without an editor") });
  for (const r of mermaid.commands(s.env)) await r.run({});
  assert.deepEqual(s.toasts, []);
  assert.equal(s.applies.length, 0);
});

test("diagram: Enter alone draws the sample gantt in one write and selects the frame", async () => {
  const s = setup({ form: (spec) => Object.fromEntries(spec.fields.map((f) => [f.key, f.value])) });
  await s.row("diagram").run({});
  assert.equal(s.applies.length, 1);
  assert.equal(s.applies[0].label, "Mermaid diagram");
  const out = s.applies[0].out;
  assert.equal(frameOf(out).type, "frame");
  assert.equal(frameOf(out).name, "Launch plan");
  assert.deepEqual(s.applies[0].opts, { select: [frameOf(out).id] });
  assert.ok(out.every((el) => el.index === null || el.index === undefined));
  assert.equal(s.forms[0].fields.length, 1);
  assert.equal(s.forms[0].fields[0].type, "textarea");
  assert.deepEqual(s.toasts, []);
});

test("diagram: a scripted answer { text } works for every kind, one write each", async () => {
  const sources = {
    gantt: "gantt\n A :2024-01-01, 3d", timeline: "timeline\n 2002 : a", quadrantChart: "quadrantChart\n A: [0.1, 0.2]",
    erDiagram: "erDiagram\n A ||--o{ B : x", "stateDiagram-v2": "stateDiagram-v2\n A --> B", mindmap: "mindmap\n r\n  a",
    flowchart: "flowchart TD\n A[Start] --> B[End]",
  };
  for (const [kind, src] of Object.entries(sources)) {
    const s = setup({ form: { text: src }, scripted: true });
    await s.row("diagram").run({});
    assert.equal(s.applies.length, 1, kind);
    assert.deepEqual(s.toasts, [], kind);
    assert.equal(frameOf(s.applies[0].out).type, "frame");
  }
});

test("diagram: the flowchart is drawn with the existing flowchart code, in a frame named Flowchart", async () => {
  const s = setup({ form: { text: "graph LR\n A[One] --> B[Two]" } });
  await s.row("diagram").run({});
  const out = s.applies[0].out;
  assert.equal(frameOf(out).name, "Flowchart");
  assert.ok(out.some((el) => el.type === "text" && el.text === "One"));
  assert.ok(out.filter((el) => el.type === "arrow").length >= 1);
});

test("diagram: a flowchart with nothing readable says so as an error and writes nothing", async () => {
  const s = setup({ form: { text: "flowchart TD\n ??? !!!" } });
  await s.row("diagram").run({});
  assert.equal(s.toasts.length, 1);
  assert.match(s.toasts[0][0], /^Could not read that flowchart/);
  assert.deepEqual(s.toasts[0][1], { kind: "error" });
  assert.equal(s.applies.length, 0);
});

test("diagram: a parse problem toasts the line and writes nothing", async () => {
  const s = setup({ form: { text: "gantt\n  A :2024-01-01, 1d\n  B :b, after nope, 2d" } });
  await s.row("diagram").run({});
  assert.equal(s.toasts.length, 1);
  assert.match(s.toasts[0][0], /^Line 3: expected .*no task "nope"/);
  assert.deepEqual(s.toasts[0][1], { kind: "error" });
  assert.equal(s.applies.length, 0);
});

test("diagram: an unknown kind toasts the supported list", async () => {
  const s = setup({ form: { text: "sequenceDiagram\n A->>B: hi" } });
  await s.row("diagram").run({});
  assert.equal(s.applies.length, 0);
  assert.match(s.toasts[0][0], /^Supported diagrams: gantt, timeline, quadrantChart, erDiagram, stateDiagram-v2, mindmap, flowchart$/);
});

test("diagram: empty text asks for text, cancel writes nothing", async () => {
  const empty = setup({ form: { text: "   \n " } });
  await empty.row("diagram").run({});
  assert.deepEqual(empty.toasts, [["Paste some Mermaid text first", { kind: "error" }]]);
  assert.equal(empty.applies.length, 0);
  const cancelled = setup({ form: null });
  await cancelled.row("diagram").run({});
  assert.deepEqual(cancelled.toasts, []);
  assert.equal(cancelled.applies.length, 0);
});

test("diagram: too many elements toasts the limit", async () => {
  const src = `gantt\n${Array.from({ length: 1000 }, (_, i) => ` T${i} :2024-01-01, 2d`).join("\n")}`;
  const s = setup({ form: { text: src } });
  await s.row("diagram").run({});
  assert.equal(s.applies.length, 0);
  assert.match(s.toasts[0][0], /limit/);
});

test("diagram: the clipboard prefills the form when it holds Mermaid, and a rejected read is harmless", async () => {
  const withClip = setup({ clipboard: "timeline\n 2002 : x", form: (spec) => { assert.equal(spec.fields[0].value, "timeline\n 2002 : x"); return null; } });
  await withClip.row("diagram").run({});
  assert.equal(withClip.forms.length, 1);
  const plain = setup({ clipboard: "just some words", form: (spec) => { assert.ok(spec.fields[0].value.length > 20 && spec.fields[0].value !== "just some words"); return null; } });
  await plain.row("diagram").run({});
  assert.equal(plain.forms.length, 1);
  const denied = setup({ clipboard: "reject", form: (spec) => { assert.ok(spec.fields[0].value.length > 20); return null; } });
  await denied.row("diagram").run({});
  assert.equal(denied.forms.length, 1);
});

test("diagram: a scripted run never reads the clipboard, and the next run opens with the last text", async () => {
  const s = setup({ clipboard: "mindmap\n x", scripted: true, form: (spec) => { assert.notEqual(spec.fields[0].value, "mindmap\n x"); return { text: "timeline\n 1999 : y" }; } });
  await s.row("diagram").run({});
  const again = setup({ form: (spec) => { assert.equal(spec.fields[0].value, "timeline\n 1999 : y"); return null; } });
  await again.row("diagram").run({});
  assert.equal(again.forms.length, 1);
});

// ---------- copy as Mermaid mindmap ----------

const MIND = "mindmap\n  root((Research))\n    Origins\n      Long history\n    Tools[Tools]";
const mapScene = () => {
  const r = drawMermaid(parseMermaid(MIND), { newId: (() => { let n = 0; return () => `q${n++}`; })(), measure: (t, s) => t.length * s * 0.6, center: [0, 0] });
  return r.elements.slice(0, -1);
};
const labelOf = (els, t) => els.find((e) => e.type === "text" && e.text === t).containerId;

test("copy mindmap: nothing suitable selected toasts and copies nothing", async () => {
  const none = setup({ selection: [] });
  await none.row("copy-mindmap").run({});
  assert.deepEqual(none.toasts, ["Select the root shape of a mind map"]);
  assert.deepEqual(none.written, []);
  const text = setup({ selection: [{ id: "t", type: "text", locked: false }] });
  await text.row("copy-mindmap").run({});
  assert.deepEqual(text.toasts, ["Select the root shape of a mind map"]);
  const locked = setup({ selection: [{ id: "l", type: "rectangle", locked: true }] });
  await locked.row("copy-mindmap").run({});
  assert.deepEqual(locked.written, []);
});

test("copy mindmap: a selected root puts the indented Mermaid text on the clipboard and toasts the count", async () => {
  const els = mapScene();
  const root = els.find((e) => e.id === labelOf(els, "Research"));
  const s = setup({ selection: [root], live: els });
  await s.row("copy-mindmap").run({});
  assert.equal(s.written.length, 1);
  assert.match(s.written[0], /^mindmap\n {2}n0\(\(Research\)\)\n {4}n\d\[?/);
  const back = parseMermaid(s.written[0]).root;
  assert.deepEqual(back.children.map((c) => c.text), ["Origins", "Tools"]);
  assert.deepEqual(s.toasts, ["Copied 4 nodes as Mermaid"]);
  assert.equal(s.applies.length, 0);
});

test("copy mindmap: with the whole map selected the root is the shape nothing points at", async () => {
  const els = mapScene();
  const shapes = els.filter((e) => ["rectangle", "ellipse", "diamond"].includes(e.type));
  const s = setup({ selection: shapes, live: els });
  await s.row("copy-mindmap").run({});
  assert.equal(parseMermaid(s.written[0]).root.text, "Research");
});

test("copy mindmap: a branch selected copies only that branch; a lone shape copies one node", async () => {
  const els = mapScene();
  const branch = els.find((e) => e.id === labelOf(els, "Origins"));
  const s = setup({ selection: [branch], live: els });
  await s.row("copy-mindmap").run({});
  assert.equal(parseMermaid(s.written[0]).root.text, "Origins");
  assert.deepEqual(s.toasts, ["Copied 2 nodes as Mermaid"]);
  const lone = setup({ selection: [{ id: "x", type: "diamond", x: 0, y: 0, width: 10, height: 10, locked: false, isDeleted: false }], live: [{ id: "x", type: "diamond", x: 0, y: 0, width: 10, height: 10, isDeleted: false }] });
  await lone.row("copy-mindmap").run({});
  assert.deepEqual(lone.toasts, ["Copied 1 node as Mermaid"]);
  assert.match(lone.written[0], /n0\{\{Node\}\}/);
});

test("copy mindmap: a clipboard that refuses the write toasts an error", async () => {
  const els = mapScene();
  const root = els.find((e) => e.id === labelOf(els, "Research"));
  const s = setup({ selection: [root], live: els, clipboard: "noWrite" });
  await s.row("copy-mindmap").run({});
  assert.deepEqual(s.toasts, [["Clipboard is not available", { kind: "error" }]]);
});
