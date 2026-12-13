import assert from "node:assert/strict";
import test from "node:test";

import { FakeDoc, fire, countListeners } from "./helpers-fake-dom.js";
import {
  SNIPPETS, buildMermaid, drawClassDiagram, drawSequence, editorKind, openLivePreviewDialog, openMermaidEditor, parseClassDiagram, parseSequence, previewMermaid,
} from "../src/view/mermaid-editor.js";
import * as mermaid from "../src/packs/mermaid.js";

const measure = (s, f) => String(s).length * f * 0.5;
const ids = () => { let n = 0; return () => `m${++n}`; };

test("editor kind comes from the first meaningful line", () => {
  assert.equal(editorKind("%% note\nsequenceDiagram\nA->>B: hi"), "sequenceDiagram");
  assert.equal(editorKind("graph LR\nA-->B"), "flowchart");
  assert.equal(editorKind("classDiagram\nA <|-- B"), "classDiagram");
});

test("every snippet previews without an error", () => {
  for (const s of SNIPPETS) {
    const out = previewMermaid(s.text, { measure });
    assert.equal(out.error, false, `${s.id}: ${out.message}`);
    assert.ok(out.svg.startsWith("<svg"), s.id);
    assert.ok(out.count > 0, s.id);
  }
  const bad = previewMermaid("not mermaid at all", { measure });
  assert.equal(bad.error, true);
});

test("sequence diagram: participants, arrows, notes and blocks", () => {
  const p = parseSequence("sequenceDiagram\nautonumber\nparticipant A as Alice\nactor B\nA->>B: hello\nB-->>A: hi back\nNote over A,B: talk\nloop Every minute\nA-xB: ping\nend");
  assert.deepEqual(p.participants.map((x) => x.id), ["A", "B"]);
  assert.equal(p.participants[0].label, "Alice");
  const msgs = p.items.filter((x) => x.type === "msg");
  assert.equal(msgs.length, 3);
  assert.ok(msgs[1].dashed);
  assert.equal(msgs[0].label, "1. hello");
  assert.equal(msgs[2].head, "bar");
  assert.ok(p.items.some((x) => x.type === "note" && x.ids.length === 2));
  assert.ok(p.items.some((x) => x.type === "block" && x.kind === "loop"));
  const els = drawSequence(p, { newId: ids(), measure });
  assert.ok(els.some((el) => el.type === "arrow"));
  assert.ok(els.some((el) => el.type === "text" && /hello/.test(el.text)));
});

test("class diagram: classes with members and a bound inheritance arrow", () => {
  const p = parseClassDiagram("classDiagram\nclass Animal {\n  +String name\n  +eat()\n}\nAnimal <|-- Dog");
  assert.ok(p.classes.some((c) => c.id === "Animal" && c.members.length === 2));
  assert.ok(p.classes.some((c) => c.id === "Dog"));
  const els = drawClassDiagram(p, { newId: ids(), measure });
  const arrow = els.find((el) => el.type === "arrow");
  assert.ok(arrow?.startBinding && arrow?.endBinding);
});

test("build: one frame around the diagram, warnings for skipped lines", () => {
  const built = buildMermaid(SNIPPETS.find((s) => s.id === "sequence").text, { newId: ids(), measure, center: [0, 0] });
  assert.ok(built.frameId);
  assert.ok(built.elements.some((el) => el.id === built.frameId && el.type === "frame"));
  assert.ok(Array.isArray(built.warnings));
});

test("live dialog: renders a preview, refreshes after typing, Esc closes and removes every listener", () => {
  const doc = new FakeDoc();
  const timers = [];
  let closed = 0;
  let renders = 0;
  const h = openLivePreviewDialog({
    doc, title: "Test", fields: [{ key: "text", type: "textarea", value: "a", code: true }],
    render: (v) => { renders += 1; return { svg: `<svg>${v.text}</svg>`, message: v.text }; },
    setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {},
    onClose: () => { closed += 1; },
  });
  assert.equal(renders, 1);
  assert.ok(h.el.style.zIndex >= 100003);
  const area = h.el.findAll("plexus-live-code")[0];
  area.value = "b";
  fire(area, "input");
  timers.at(-1)();
  assert.equal(renders, 2);
  assert.equal(h.el.findAll("plexus-live-status")[0].textContent, "b");
  const key = fire(area, "keydown", { key: "Escape" });
  assert.equal(key.defaultPrevented, true);
  assert.equal(closed, 1);
  assert.equal(h.isOpen(), false);
  assert.equal(countListeners(h.el), 0);
  assert.equal(doc.body.children.length, 0);
});

test("mermaid editor: picking a snippet fills the text; Ctrl+Enter inserts; a failed check keeps it open", async () => {
  const doc = new FakeDoc();
  let fail = true;
  const pending = openMermaidEditor({ doc, text: "", measure, onCheck: () => { if (fail) { fail = false; throw new Error("bad"); } } });
  const root = doc.body.children[0];
  const [snippet, area] = root.findAll("plexus-form-input");
  snippet.value = "class";
  fire(snippet, "change");
  assert.match(area.value, /^classDiagram/);
  fire(area, "keydown", { key: "Enter", ctrlKey: true });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(root.findAll("plexus-form-error")[0].textContent, "bad");
  fire(area, "keydown", { key: "Enter", metaKey: true });
  const out = await pending;
  assert.equal(out.mode, "insert");
  assert.match(out.text, /^classDiagram/);
});

test("mermaid pack: the editor inserts a tagged diagram, then updates it in place as one write", async () => {
  let live = [];
  const writes = [];
  let selection = [];
  const answers = [{ text: "sequenceDiagram\nA->>B: one" }, { text: "sequenceDiagram\nA->>B: two\nB->>C: three", mode: "update" }];
  const ed = { app: { state: { width: 800, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0 } } };
  const env = {
    need: () => ed, editor: () => ed, live: () => live.filter((x) => !x.isDeleted), all: () => live, selectedIds: () => selection,
    newId: ids(), measure, toast: () => {}, scripted: () => true, center: () => ({ x: 0, y: 0 }),
    form: async () => answers.shift(),
    apply: (_e, label, next, opts) => { live = next(live); writes.push({ label, opts }); return true; },
  };
  const row = mermaid.commands(env).find((r) => r.id === "editor");
  await row.run();
  assert.equal(writes[0].label, "Mermaid diagram");
  const frame = live.find((el) => el.type === "frame");
  assert.equal(frame.customData[mermaid.SOURCE_KEY].kind, "sequenceDiagram");
  const before = live.filter((x) => !x.isDeleted).length;
  selection = [frame.id];
  assert.equal(mermaid.selectedSource(env, ed).text, "sequenceDiagram\nA->>B: one");
  await row.run();
  assert.equal(writes[1].label, "Update Mermaid diagram");
  assert.equal(live.find((el) => el.id === frame.id).isDeleted, true);
  const frames = live.filter((el) => el.type === "frame" && !el.isDeleted);
  assert.equal(frames.length, 1);
  assert.ok(Math.abs(frames[0].x - frame.x) < 1e-6);
  assert.ok(live.filter((x) => !x.isDeleted).length > before);
});
