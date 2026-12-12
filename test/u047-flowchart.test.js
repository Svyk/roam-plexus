import assert from "node:assert/strict";
import test from "node:test";

import { createPublicApi } from "../src/api.js";
import { flowchartElements, parseFlowchart, skippedNote } from "../src/model/flowchart.js";
import { createPackEnv } from "../src/packs/env.js";
import * as mermaid from "../src/packs/mermaid.js";
import { packCommands } from "../src/packs/registry.js";

const measure = (text, size) => String(text).length * size * 0.5;
const draw = (text, origin) => {
  let n = 0;
  return flowchartElements(parseFlowchart(text), { measure, newId: () => `e${n++}`, origin });
};
const LIVE = "flowchart LR\n A[Plan] --> B{OK?}\n B -->|yes| C[Ship]\n B -->|no| A";
const byLabel = (els, text) => {
  const t = els.find((el) => el.type === "text" && el.originalText === text && el.containerId);
  return els.find((el) => el.id === t.containerId);
};

test("the live text parses: 3 nodes, 3 edges, shapes and labels", () => {
  const parsed = parseFlowchart(LIVE);
  assert.deepEqual(parsed.nodes.map((n) => [n.id, n.label, n.shape]), [["A", "Plan", "rect"], ["B", "OK?", "diamond"], ["C", "Ship", "rect"]]);
  assert.deepEqual(parsed.edges.map((e) => [e.from, e.to, e.label]), [["A", "B", ""], ["B", "C", "yes"], ["B", "A", "no"]]);
  assert.equal(parsed.layout, "right");
  assert.deepEqual(parsed.skipped, []);
});

test("the live text draws 3 nodes and 3 arrows including the loop back", () => {
  const els = draw(LIVE);
  assert.equal(els.filter((el) => el.type === "rectangle").length, 2);
  assert.equal(els.filter((el) => el.type === "diamond").length, 1);
  const arrows = els.filter((el) => el.type === "arrow");
  assert.equal(arrows.length, 3);
  const a = byLabel(els, "Plan");
  const b = byLabel(els, "OK?");
  const c = byLabel(els, "Ship");
  assert.ok(arrows.some((ar) => ar.startBinding.elementId === b.id && ar.endBinding.elementId === a.id), "B to A arrow");
  assert.ok(a.x < b.x && b.x < c.x, "left to right");
  for (const el of els) for (const v of [el.x, el.y, el.width, el.height]) assert.ok(Number.isFinite(v));
  const labels = els.filter((el) => el.type === "text" && arrows.some((ar) => ar.id === el.containerId)).map((el) => el.originalText).sort();
  assert.deepEqual(labels, ["no", "yes"]);
});

test("the two arrows between A and B are split: one straight, one bowed round the outside", () => {
  const els = draw(LIVE);
  const a = byLabel(els, "Plan");
  const b = byLabel(els, "OK?");
  const pair = els.filter((el) => el.type === "arrow" && [a.id, b.id].includes(el.startBinding.elementId) && [a.id, b.id].includes(el.endBinding.elementId));
  assert.equal(pair.length, 2);
  assert.deepEqual(pair.map((ar) => ar.points.length).sort(), [2, 3]);
  assert.deepEqual(pair.find((ar) => ar.points.length === 3).roundness, { type: 2 });
});

test("LR lays out left to right and TD top to bottom; RL and BT reverse them", () => {
  const lr = draw("flowchart LR\nA --> B");
  const td = draw("flowchart TD\nA --> B");
  const rl = draw("flowchart RL\nA --> B");
  const bt = draw("graph BT\nA --> B");
  const pos = (els, text) => byLabel(els, text);
  assert.ok(pos(lr, "A").x < pos(lr, "B").x && Math.abs(pos(lr, "A").y - pos(lr, "B").y) < 20);
  assert.ok(pos(td, "A").y < pos(td, "B").y && Math.abs(pos(td, "A").x - pos(td, "B").x) < 20);
  assert.ok(pos(rl, "A").x > pos(rl, "B").x);
  assert.ok(pos(bt, "A").y > pos(bt, "B").y);
});

test("the origin is the top-left of the drawing", () => {
  const els = draw("flowchart TD\nA --> B", { x: 10, y: 20 });
  assert.equal(byLabel(els, "A").y, 20);
  assert.equal(Math.min(...els.filter((el) => el.type === "rectangle").map((el) => el.x)), 10);
});

test("graph keyword, missing direction, semicolons, chains and & groups", () => {
  const g = parseFlowchart("graph\nA --> B");
  assert.equal(g.dir, "TD");
  assert.equal(parseFlowchart("graph TB\nA-->B").dir, "TD");
  assert.equal(parseFlowchart("flowchart LR;\nA --> B; B --> C").edges.length, 2);
  const chain = parseFlowchart("flowchart TD\nA --> B --> C --> D");
  assert.deepEqual(chain.edges.map((e) => `${e.from}${e.to}`), ["AB", "BC", "CD"]);
  const amp = parseFlowchart("flowchart TD\nA & B --> C & D");
  assert.deepEqual(amp.edges.map((e) => `${e.from}${e.to}`), ["AC", "AD", "BC", "BD"]);
  assert.deepEqual(amp.nodes.map((n) => n.id), ["A", "B", "C", "D"]);
});

test("node shapes map to rectangle, rounded rectangle, ellipse and diamond", () => {
  const parsed = parseFlowchart([
    "flowchart TD", "A[box]", "B(round)", "C([stadium])", "D((circle))", "E{diamond}", "F{{hex}}", "G[(db)]", "H>flag]", "I[/para/]", "J[[sub]]",
  ].join("\n"));
  const shape = Object.fromEntries(parsed.nodes.map((n) => [n.id, n.shape]));
  assert.deepEqual(shape, { A: "rect", B: "round", C: "round", D: "circle", E: "diamond", F: "diamond", G: "rect", H: "rect", I: "rect", J: "rect" });
  const els = draw("flowchart TD\nA[box]\nB(round)\nD((circle))\nE{diamond}");
  const type = (t) => byLabel(els, t);
  assert.equal(type("box").type, "rectangle");
  assert.equal(type("box").roundness, null);
  assert.deepEqual(type("round").roundness, { type: 3 });
  assert.equal(type("circle").type, "ellipse");
  assert.equal(type("diamond").type, "diamond");
});

test("quoted labels and <br> become text; link styles and labels in both syntaxes", () => {
  const parsed = parseFlowchart([
    "flowchart LR",
    'A["Plan (v2)"] -.-> B[one<br>two]',
    "B ==> C",
    "C --o D",
    "D --x E",
    "E --- F",
    "F -- some text --> G",
    "G -. dashed .-> H",
    "H <--> A",
  ].join("\n"));
  assert.equal(parsed.nodes[0].label, "Plan (v2)");
  assert.equal(parsed.nodes[1].label, "one\ntwo");
  const e = (from, to) => parsed.edges.find((x) => x.from === from && x.to === to);
  assert.equal(e("A", "B").dashed, true);
  assert.equal(e("B", "C").thick, true);
  assert.equal(e("C", "D").head, "circle_outline");
  assert.equal(e("D", "E").head, "bar");
  assert.equal(e("E", "F").head, null);
  assert.equal(e("F", "G").label, "some text");
  assert.equal(e("G", "H").label, "dashed");
  assert.equal(e("G", "H").dashed, true);
  assert.equal(e("H", "A").tail, "arrow");
  const els = draw("flowchart LR\nA -.-> B\nB ==> C\nC --- D");
  const arrows = els.filter((el) => el.type === "arrow");
  assert.equal(arrows[0].strokeStyle, "dashed");
  assert.equal(arrows[1].strokeWidth, 4);
  assert.equal(arrows[2].endArrowhead, null);
});

test("comments, classDef, style, class, click and linkStyle lines are ignored without being reported", () => {
  const parsed = parseFlowchart([
    "flowchart TD", "%% a comment", "A --> B", "classDef big fill:#f9f", "class A big", "style B fill:#fff", "linkStyle 0 stroke:red", 'click A "https://x.y"', "A:::big --> C",
  ].join("\n"));
  assert.deepEqual(parsed.nodes.map((n) => n.id), ["A", "B", "C"]);
  assert.deepEqual(parsed.skipped, []);
});

test("a subgraph becomes a frame around its nodes, named by the title", () => {
  const text = "flowchart TD\nsubgraph one [Build stage]\n A --> B\nend\nB --> C\n";
  const parsed = parseFlowchart(text);
  assert.deepEqual(parsed.subgraphs, [{ id: "one", title: "Build stage" }]);
  assert.deepEqual(parsed.nodes.map((n) => n.group), ["one", "one", undefined]);
  const els = draw(text);
  const frames = els.filter((el) => el.type === "frame");
  assert.equal(frames.length, 1);
  assert.equal(frames[0].name, "Build stage");
  const a = byLabel(els, "A");
  const b = byLabel(els, "B");
  const c = byLabel(els, "C");
  assert.equal(a.frameId, frames[0].id);
  assert.equal(b.frameId, frames[0].id);
  assert.equal(c.frameId, null);
  assert.ok(frames[0].x < a.x && frames[0].y < a.y && frames[0].x + frames[0].width > b.x + b.width && frames[0].y + frames[0].height > b.y + b.height);
});

test("nested subgraphs: a node belongs to the innermost frame, an empty outer one is dropped", () => {
  const parsed = parseFlowchart("flowchart TD\nsubgraph outer\nsubgraph inner [Inner]\nA --> B\nend\nend\nC");
  assert.deepEqual(parsed.subgraphs.map((g) => g.id), ["inner"]);
  assert.deepEqual(parsed.nodes.map((n) => n.group), ["inner", "inner", undefined]);
  assert.equal(draw("flowchart TD\nsubgraph outer\nsubgraph inner [Inner]\nA --> B\nend\nend").filter((el) => el.type === "frame").length, 1);
});

test("an edge that names a subgraph is skipped and reported", () => {
  const parsed = parseFlowchart("flowchart TD\nsubgraph s [S]\nA\nend\nB --> s");
  assert.deepEqual(parsed.nodes.map((n) => n.id), ["A"]);
  assert.equal(parsed.skipped.length, 1);
});

test("a line that cannot be read is skipped and listed; the rest still draws", () => {
  const parsed = parseFlowchart("flowchart TD\nA --> B\n??? what\nB --> C\n@@@");
  assert.deepEqual(parsed.nodes.map((n) => n.id), ["A", "B", "C"]);
  assert.deepEqual(parsed.skipped, [{ n: 3, text: "??? what" }, { n: 5, text: "@@@" }]);
  assert.equal(skippedNote(parsed), "Skipped 2 lines: ??? what; @@@");
  assert.equal(skippedNote({ skipped: [] }), "");
  assert.equal(draw("flowchart TD\nA --> B\n??? what\nB --> C").filter((el) => el.type === "arrow").length, 2);
});

test("only an empty result fails", () => {
  assert.equal(parseFlowchart("flowchart TD"), null);
  assert.equal(parseFlowchart("flowchart TD\n??? !!!"), null);
  assert.equal(parseFlowchart("gantt\n A :2024-01-01, 3d"), null);
  assert.equal(parseFlowchart(""), null);
});

// ---- the command, through the same path px_run_command uses ----

function commandApi() {
  const toasts = [];
  const writes = [];
  const app = { state: { offsetLeft: 0, offsetTop: 0, width: 800, height: 600, scrollX: 0, scrollY: 0, zoom: { value: 1 } } };
  const env = createPackEnv({
    doc: { defaultView: { navigator: {} } },
    native: { activeEditor: () => ({ app, drawingUid: "uid000001" }), selectedElementIds: () => [] },
    guard: { guardedWrite: (_app, { next }) => { writes.push(next([])); return true; } },
    toaster: { show: (message, opts) => toasts.push(opts ? [message, opts] : message) },
    measure,
    openForm: () => ({ close() {} }),
    openList: () => ({ close() {} }),
  });
  const rows = packCommands(env, { packs: [mermaid] });
  const api = createPublicApi({
    host: { graphName: () => "g" }, actions: {}, emitter: { on() {}, off() {}, emit() {} }, version: "0.47.0",
    getCommands: () => rows, runScripted: (fn, answers, opts) => env.runScripted(fn, answers, opts),
  });
  return { api, toasts, writes };
}

test("run pack.mermaid.diagram with the live text draws it and reports ok", async () => {
  const { api, writes } = commandApi();
  const out = await api.run("pack.mermaid.diagram", { answers: [{ text: LIVE }] }).catch((e) => ({ thrown: e }));
  assert.deepEqual(out, { ok: true });
  assert.equal(writes.length, 1);
  const els = writes[0];
  assert.equal(els.filter((el) => el.type === "arrow").length, 3);
  assert.equal(els.filter((el) => el.type === "frame").length, 1);
  assert.equal(els.find((el) => el.type === "frame").name, "Flowchart");
});

test("run reports ok:false with the toast text when the command could not draw", async () => {
  const unreadable = commandApi();
  const bad = await unreadable.api.run("pack.mermaid.diagram", { answers: [{ text: "flowchart TD\n??? !!!" }] });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /^Could not read that flowchart/);
  assert.equal(unreadable.writes.length, 0);
  const empty = commandApi();
  const none = await empty.api.run("pack.mermaid.diagram", { answers: [{ text: "   " }] });
  assert.deepEqual(none, { ok: false, error: "Paste some Mermaid text first" });
  const unknown = commandApi();
  const kind = await unknown.api.run("pack.mermaid.diagram", { answers: [{ text: "pie\n a: 1" }] });
  assert.equal(kind.ok, false);
  assert.match(kind.error, /^Supported diagrams/);
});

test("run still reports ok when a flowchart had skipped lines (a note, not a failure)", async () => {
  const { api, writes, toasts } = commandApi();
  const out = await api.run("pack.mermaid.diagram", { answers: [{ text: "flowchart TD\nA --> B\n??? what" }] });
  assert.deepEqual(out, { ok: true });
  assert.equal(writes.length, 1);
  assert.deepEqual(toasts, ["Skipped 1 line: ??? what"]);
});

test("a flowchart with subgraphs keeps the subgraph frames and gets no outer frame", async () => {
  const { api, writes } = commandApi();
  const out = await api.run("pack.mermaid.diagram", { answers: [{ text: "flowchart TD\nsubgraph s [Stage]\nA --> B\nend" }] });
  assert.deepEqual(out, { ok: true });
  const frames = writes[0].filter((el) => el.type === "frame");
  assert.deepEqual(frames.map((f) => f.name), ["Stage"]);
});

test("run reports ok:false when a core command (not a pack) shows an error toast through the shared toaster", async () => {
  const toasts = [];
  const toaster = { show: (message, opts) => toasts.push(opts ? [message, opts] : message) };
  const env = createPackEnv({
    doc: { defaultView: { navigator: {} } },
    native: { activeEditor: () => null, selectedElementIds: () => [] },
    guard: { guardedWrite: () => true }, toaster, measure,
    openForm: () => ({ close() {} }), openList: () => ({ close() {} }),
  });
  // A core command such as Import mermaid holds the toaster itself, not the pack env.
  const rows = [{ id: "importMermaid", label: "Import mermaid", when: "any", run: async () => { toaster.show("Focus a mermaid block", { kind: "error" }); return null; } }];
  const api = createPublicApi({
    host: { graphName: () => "g" }, actions: {}, emitter: { on() {}, off() {}, emit() {} }, version: "0.47.0",
    getCommands: () => rows, runScripted: (fn, answers, opts) => env.runScripted(fn, answers, opts),
  });
  assert.deepEqual(await api.run("importMermaid", { answers: [] }), { ok: false, error: "Focus a mermaid block" });
  assert.deepEqual(toasts, [["Focus a mermaid block", { kind: "error" }]]);
  toaster.show("later", { kind: "error" });
  assert.equal(toasts.length, 2);
});
