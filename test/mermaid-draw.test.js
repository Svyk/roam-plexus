import assert from "node:assert/strict";
import { budget } from "./helpers-bench.js";
import test from "node:test";

import { clipToBox, drawMermaid, frameElements, layered, sceneToMindmap } from "../src/model/mermaid-draw.js";
import { parseMermaid } from "../src/model/mermaid-parse.js";

const measure = (t, s) => t.length * s * 0.6;
const ids = () => { let n = 0; return () => `m${n++}`; };
const draw = (text, center = [100, 50]) => drawMermaid(parseMermaid(text), { newId: ids(), measure, center });

const absPts = (el) => (el.points ?? []).map(([px, py]) => [el.x + px, el.y + py]);
const rectOf = (el) => {
  if (el.points?.length) {
    const p = absPts(el);
    const xs = p.map((q) => q[0]);
    const ys = p.map((q) => q[1]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  return { x: el.x, y: el.y, w: el.width, h: el.height };
};
const overlap = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;
const finite = (els) => els.every((el) => [el.x, el.y, el.width, el.height, el.fontSize, ...(el.points ?? []).flat()].filter((v) => v !== undefined).every(Number.isFinite));
const inside = (inner, outer) => inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.w <= outer.x + outer.w + 0.5 && inner.y + inner.h <= outer.y + outer.h + 0.5;

// Common rules for every drawn diagram.
function assertSound(result, { name } = {}) {
  const { elements, frameId } = result;
  const frame = elements[elements.length - 1];
  assert.equal(frame.type, "frame");
  assert.equal(frame.id, frameId);
  if (name) assert.equal(frame.name, name);
  assert.ok(finite(elements), "every number is finite");
  assert.equal(new Set(elements.map((e) => e.id)).size, elements.length, "unique ids");
  const rest = elements.slice(0, -1);
  assert.ok(rest.every((e) => e.frameId === frameId), "everything sits in the frame");
  const fr = rectOf(frame);
  for (const e of rest) assert.ok(inside(rectOf(e), fr), `${e.type} ${e.text ?? ""} inside the frame`);
  const texts = rest.filter((e) => e.type === "text");
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) assert.ok(!overlap(rectOf(texts[i]), rectOf(texts[j])), `texts overlap: "${texts[i].text}" and "${texts[j].text}"`);
  }
  const byId = new Map(rest.map((e) => [e.id, e]));
  const boxes = rest.filter((e) => e.boundElements?.some((b) => b.type === "text"));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(rectOf(boxes[i]), rectOf(boxes[j])), "boxes overlap");
  }
  for (const t of texts.filter((x) => x.containerId)) {
    const box = byId.get(t.containerId);
    assert.ok(box?.boundElements.some((b) => b.id === t.id), "container knows its text");
    assert.ok(inside(rectOf(t), rectOf(box)), `bound text "${t.text}" inside its shape`);
  }
  for (const a of rest.filter((e) => e.type === "arrow" && e.startBinding)) {
    for (const b of [a.startBinding, a.endBinding]) assert.ok(byId.get(b.elementId)?.boundElements.some((x) => x.id === a.id && x.type === "arrow"), "bound arrow is listed on its shape");
  }
  const c = rest.map(rectOf);
  const minX = Math.min(...c.map((r) => r.x));
  const maxX = Math.max(...c.map((r) => r.x + r.w));
  assert.ok(Math.abs((minX + maxX) / 2 - 100) < 1, "centred on the view");
  return { rest, texts, byId, frame };
}

const GANTT = [
  "gantt", "  title Launch", "  dateFormat YYYY-MM-DD", "  section Build",
  "  Design :done, des, 2026-01-05, 7d", "  Develop :active, dev, after des, 14d", "  section Ship",
  "  Test :crit, tst, after dev, 5d", "  Release :milestone, rel, after tst, 0d",
].join("\n");

test("gantt: one bar per task, milestone diamond, section bands, ticks, grouped per row, frame named after the title", () => {
  const r = draw(GANTT);
  const { rest } = assertSound(r, { name: "Launch" });
  assert.equal(rest.filter((e) => e.type === "diamond").length, 1);
  const bars = rest.filter((e) => e.type === "rectangle" && e.height === 18);
  assert.equal(bars.length, 3);
  const bands = rest.filter((e) => e.type === "rectangle" && e.strokeColor === "transparent");
  assert.equal(bands.length, 2);
  const title = rest.find((e) => e.type === "text" && e.text === "Develop");
  const bar = rest.find((e) => e.groupIds.includes(title.groupIds[0]) && e.type === "rectangle");
  assert.ok(bar, "a task title and its bar share a group");
  const ticks = rest.filter((e) => e.type === "text" && /^\d+ [A-Z][a-z]{2}$/.test(e.text));
  assert.ok(ticks.length >= 3);
  const wide = (name) => bars.find((b) => b.groupIds[0] === rest.find((e) => e.text === name).groupIds[0]).width;
  assert.ok(wide("Develop") > wide("Design"), "bar width follows duration (14d vs 7d)");
});

test("gantt: bars follow the dates, in order, left to right, same chart scale", () => {
  const r = draw("gantt\n dateFormat YYYY-MM-DD\n A :a, 2024-01-01, 10d\n B :b, after a, 10d\n C :c, 2024-01-05, 2024-01-06");
  const bars = r.elements.filter((e) => e.type === "rectangle" && e.height === 18);
  assert.equal(bars.length, 3);
  assert.ok(Math.abs(bars[1].x - (bars[0].x + bars[0].width)) < 0.01, "B starts where A ends");
  assert.ok(bars[2].x > bars[0].x && bars[2].x < bars[1].x);
  assert.ok(bars[0].y < bars[1].y && bars[1].y < bars[2].y);
});

test("gantt: minimal source and a zero-length task still draw", () => {
  assertSound(draw("gantt\n A :2024-01-01, 0d"), { name: "Gantt" });
  assertSound(draw("gantt\r\n%% c\r\n  A :2024-01-01 , 1d\r\n"));
});

test("gantt: awkward source (comments, other format, hours)", () => {
  assertSound(draw("gantt\n%% x\n dateFormat DD/MM/YYYY\n\n title \"Q: plan\"\n section \"One\"\n Plan :01/02/2024, 2d\n Build :3w\n"), { name: "Q: plan" });
  const hours = draw("gantt\n dateFormat YYYY-MM-DD HH:mm\n A :2024-01-01 09:00, 90m\n B :30m");
  assertSound(hours);
  assert.ok(hours.elements.some((e) => e.type === "text" && /\d\d:\d\d/.test(e.text)), "sub-day spans label the hours");
});

test("gantt: days are UTC, the local time zone cannot move them", () => {
  const was = process.env.TZ;
  try {
    for (const tz of ["America/Los_Angeles", "Pacific/Auckland", "UTC"]) {
      process.env.TZ = tz;
      const r = draw("gantt\n A :2024-03-10, 3d\n B :2024-03-13, 2d");
      const labels = r.elements.filter((e) => e.type === "text" && /^\d+ Mar$/.test(e.text)).map((e) => e.text);
      assert.equal(labels[0], "10 Mar", tz);
    }
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
});

test("gantt: a year-long chart uses month ticks and does not let labels touch", () => {
  const r = draw("gantt\n dateFormat YYYY-MM-DD\n A :2024-01-01, 365d\n B :2024-06-01, 2025-03-01");
  assertSound(r);
  assert.ok(r.elements.some((e) => e.type === "text" && /^[A-Z][a-z]{2} 2024$/.test(e.text)));
});

const TIMELINE = "timeline\n title History\n section Social\n 2002 : LinkedIn\n 2004 : Facebook : Google\n      : Extra long event text here\n section Video\n 2005 : YouTube";

test("timeline: periods in a row, event cards under each, sections above, arrow behind", () => {
  const r = draw(TIMELINE);
  const { rest } = assertSound(r, { name: "History" });
  const cards = rest.filter((e) => e.type === "text" && e.containerId).map((e) => e.text);
  assert.deepEqual([...cards].sort(), ["2002", "2004", "2005", "Extra long event text here", "Facebook", "Google", "LinkedIn", "Social", "Video", "YouTube"]);
  const p = (name) => rest.find((e) => e.type === "text" && e.text === name);
  assert.ok(p("2002").y === p("2004").y && p("2002").x < p("2004").x && p("2004").x < p("2005").x, "periods share a row, in order");
  assert.ok(p("Facebook").y > p("2004").y && p("Google").y > p("Facebook").y && p("Extra long event text here").y > p("Google").y);
  assert.ok(p("Social").y < p("2002").y);
  assert.equal(rest.filter((e) => e.type === "arrow").length, 1);
});

test("timeline: minimal and awkward sources", () => {
  assertSound(draw("timeline\n 2002 : LinkedIn"), { name: "Timeline" });
  assertSound(draw("timeline\r\n%% c\r\n 10:30 : \"Coffee: strong\" : Two<br>lines\r\n\r\n 2006\r\n"));
});

const QUAD = "quadrantChart\n title Reach\n x-axis Low Reach --> High Reach\n y-axis Low --> High\n quadrant-1 Expand\n quadrant-2 Promote\n quadrant-3 Re-evaluate\n quadrant-4 Improve\n Campaign A: [0.3, 0.6]\n Campaign B: [0.35, 0.65]\n Campaign C: [0.8, 0.2]";

test("quadrant: four cells in Mermaid order, labels, axis texts, points where their numbers say", () => {
  const r = draw(QUAD);
  const { rest } = assertSound(r, { name: "Reach" });
  const cells = rest.filter((e) => e.type === "rectangle");
  assert.equal(cells.length, 4);
  const cellOf = (label) => { const t = rest.find((e) => e.text === label); return cells.find((c) => t.x >= c.x && t.x + t.width <= c.x + c.width && t.y >= c.y && t.y < c.y + c.height); };
  const q1 = cellOf("Expand");
  const q2 = cellOf("Promote");
  const q3 = cellOf("Re-evaluate");
  const q4 = cellOf("Improve");
  assert.ok(q1.x > q2.x && q1.y === q2.y, "quadrant 1 is top right of quadrant 2");
  assert.ok(q3.y > q2.y && q3.x === q2.x, "quadrant 3 is bottom left");
  assert.ok(q4.x > q3.x && q4.y === q3.y, "quadrant 4 is bottom right");
  const dots = rest.filter((e) => e.type === "ellipse");
  assert.equal(dots.length, 3);
  const left = cells.map((c) => c.x).reduce((a, b) => Math.min(a, b));
  const top = cells.map((c) => c.y).reduce((a, b) => Math.min(a, b));
  const size = q1.x + q1.width - left;
  const cx = (d) => d.x + d.width / 2;
  const cy = (d) => d.y + d.height / 2;
  assert.ok(Math.abs((cx(dots[0]) - left) / size - 0.3) < 1e-6);
  assert.ok(Math.abs(1 - (cy(dots[0]) - top) / size - 0.6) < 1e-6);
  for (const t of ["Low Reach", "High Reach", "Low", "High"]) assert.ok(rest.some((e) => e.text === t), t);
});

test("quadrant: minimal, edge numbers and awkward source", () => {
  assertSound(draw("quadrantChart\n A: [0.5, 0.5]"), { name: "Quadrant chart" });
  assertSound(draw("quadrantChart\r\n%% c\r\n  x-axis \"Only low\"\r\n  \"Quoted: name\": [0, 1]\r\n  Styled:::cls1: [1, 0] radius: 12\r\n\r\n  quadrant-3 Third"));
  const crowd = draw(`quadrantChart\n${Array.from({ length: 12 }, (_, i) => ` P${i}: [${(0.4 + i * 0.01).toFixed(2)}, ${(0.4 + (i % 3) * 0.02).toFixed(2)}]`).join("\n")}`);
  assert.ok(finite(crowd.elements));
});

const ER = [
  "erDiagram", "  CUSTOMER ||--o{ ORDER : places", "  ORDER ||--|{ LINE : contains", "  LINE }o..o| PRODUCT : of", "  PRODUCT }|..|{ TAG : \"is tagged\"",
  "  CUSTOMER {", "    string name PK", "    int age", "    string email PK, UK \"unique mail\"", "  }", "  PRODUCT {", "    string sku PK", "  }",
].join("\n");

test("er: entity boxes with header and attribute columns, a line per relationship grouped with its marks and label", () => {
  const r = draw(ER);
  const { rest } = assertSound(r, { name: "ER diagram" });
  const headers = rest.filter((e) => e.type === "text" && e.containerId).map((e) => e.text).sort();
  assert.deepEqual(headers, ["CUSTOMER", "LINE", "ORDER", "PRODUCT", "TAG"]);
  assert.ok(rest.some((e) => e.type === "text" && e.text === "string\nint\nstring"));
  assert.ok(rest.some((e) => e.type === "text" && e.text === "PK\n\nPK, UK"));
  const lines = rest.filter((e) => e.type === "line" && e.points.length === 2 && e.points.some(([px, py]) => Math.hypot(px, py) > 30));
  const dashed = lines.filter((l) => l.strokeStyle === "dashed");
  assert.equal(dashed.length, 2);
  for (const l of lines) {
    const group = rest.filter((e) => e.groupIds.includes(l.groupIds[0]));
    assert.ok(group.length >= 4, "line, marks and label share a group");
  }
  const places = rest.find((e) => e.type === "text" && e.text === "places");
  assert.ok(rest.find((e) => e.type === "line" && e.groupIds[0] === places.groupIds[0]));
});

test("er: cardinality marks match the notation (bars, circles, crow's feet)", () => {
  const count = (src) => {
    const r = draw(`erDiagram\n A ${src} B : x`);
    const rest = r.elements.slice(0, -1);
    return { circles: rest.filter((e) => e.type === "ellipse").length, lines: rest.filter((e) => e.type === "line").length };
  };
  // main line + marks: one = 2 bars per end; zeroOne = bar + circle; zeroMany = 2 foot lines + circle; oneMany = 2 foot lines + bar
  assert.deepEqual(count("||--||"), { circles: 0, lines: 1 + 2 + 2 });
  assert.deepEqual(count("|o--o|"), { circles: 2, lines: 1 + 1 + 1 });
  assert.deepEqual(count("}o--o{"), { circles: 2, lines: 1 + 2 + 2 });
  assert.deepEqual(count("}|--|{"), { circles: 0, lines: 1 + 3 + 3 });
});

test("er: minimal, self relationship, lone entity and awkward source", () => {
  assertSound(draw("erDiagram\n  A ||--o{ B : has"));
  const self = draw("erDiagram\r\n%% c\r\n  LONELY\r\n  P[\"The person\"] {\r\n    int id PK\r\n  }\r\n  P ||--o{ P : manages\r\n  \"Odd Name\" ||--|| P : \"\"\r\n");
  assertSound(self);
  assert.ok(self.elements.some((e) => e.type === "text" && e.text === "The person"));
});

const STATE = [
  "stateDiagram-v2", "  [*] --> Still", "  Still --> [*]", "  Still --> Moving : go", "  Moving --> Crash", "  state Moving {", "    [*] --> a", "    a --> b : next", "  }",
  "  note right of Crash : bad",
].join("\n");

test("state: nodes, start and end markers, composite container around its states, bound arrows, labels, note", () => {
  const r = draw(STATE);
  const { rest, byId } = assertSound(r, { name: "State diagram" });
  const label = (t) => rest.find((e) => e.type === "text" && e.text === t);
  const box = (t) => byId.get(label(t).containerId);
  const moving = rest.find((e) => e.type === "rectangle" && e.backgroundColor === "#f8f9fa");
  assert.ok(moving, "composite container");
  for (const name of ["a", "b"]) assert.ok(inside(rectOf(box(name)), rectOf(moving)), `${name} inside Moving`);
  assert.ok(!inside(rectOf(box("Still")), rectOf(moving)) && !overlap(rectOf(box("Still")), rectOf(moving)));
  assert.equal(rest.filter((e) => e.type === "ellipse" && e.backgroundColor === "#1e1e1e").length, 3, "two start dots and the inner end dot");
  const arrows = rest.filter((e) => e.type === "arrow");
  assert.equal(arrows.length, 6);
  assert.ok(arrows.every((a) => a.startBinding && a.endBinding));
  assert.ok(label("go") && label("next") && label("bad"));
  assert.ok(box("bad").backgroundColor === "#fff3bf", "note is a yellow box");
  assert.ok(box("a").y > moving.y && box("b").y > box("a").y, "top-down order inside");
  assert.ok(box("Crash").y > moving.y + moving.height - 1, "ranks follow the arrows");
});

test("state: minimal, cycles, self transition and awkward source", () => {
  assertSound(draw("stateDiagram-v2\n  A --> B"), { name: "State diagram" });
  const cyc = draw("stateDiagram-v2\n  A --> B\n  B --> C\n  C --> A : back\n  C --> C : retry");
  assertSound(cyc);
  assert.equal(cyc.elements.filter((e) => e.type === "arrow").length, 4);
  const awk = draw("stateDiagram\r\n%% c\r\n  direction LR\r\n  state \"Long name\" as L\r\n  state c <<choice>>\r\n  state f <<fork>>\r\n  L --> c\r\n  c --> f: yes\r\n  L : first\r\n  L : second\r\n  classDef x fill:#f00\r\n  note left of L\r\n    line one\r\n    line two\r\n  end note\r\n  f --> [*]\r\n");
  const { rest } = assertSound(awk);
  assert.ok(rest.some((e) => e.type === "text" && e.text === "first\nsecond"));
  assert.ok(rest.some((e) => e.type === "text" && e.text === "line one\nline two"));
  const lr = rest.filter((e) => e.type === "rectangle" && e.backgroundColor === "#1e1e1e");
  assert.equal(lr[0].width, 8, "fork bar is vertical in a left-right layout");
});

test("state: an arrow that would cross another state goes around it", () => {
  const r = draw("stateDiagram-v2\n  A --> B\n  B --> C\n  C --> D\n  A --> D");
  const { rest } = assertSound(r);
  const arrows = rest.filter((e) => e.type === "arrow");
  const long = arrows.find((a) => a.points.length === 4);
  assert.ok(long, "one arrow takes a detour");
  const boxes = rest.filter((e) => e.boundElements?.some((b) => b.type === "text")).map(rectOf);
  const pts = absPts(long);
  for (let i = 1; i < pts.length - 2; i++) {
    for (const b of boxes) assert.ok(!(pts[i][0] > b.x && pts[i][0] < b.x + b.w && pts[i][1] > b.y && pts[i][1] < b.y + b.h), "detour corner is outside every box");
  }
});

const MIND = "mindmap\n  root((Research))\n    Origins\n      Long history\n      Popularisation\n    Tools[Tools]\n      Pen(Soft)\n      Hex{{Diamond}}";

test("mindmap: a shape per node with its text, an arrow per parent-child pair, children to the right", () => {
  const r = draw(MIND);
  const { rest, byId } = assertSound(r, { name: "Mind map" });
  const shapes = rest.filter((e) => ["rectangle", "ellipse", "diamond"].includes(e.type));
  assert.equal(shapes.length, 7);
  assert.equal(rest.filter((e) => e.type === "arrow").length, 6);
  const shapeOf = (t) => byId.get(rest.find((e) => e.type === "text" && e.text === t).containerId);
  assert.equal(shapeOf("Research").type, "ellipse");
  assert.equal(shapeOf("Tools").type, "rectangle");
  assert.equal(shapeOf("Diamond").type, "diamond");
  assert.ok(shapeOf("Origins").x > shapeOf("Research").x + shapeOf("Research").width);
  assert.ok(shapeOf("Soft").x > shapeOf("Tools").x);
  assert.ok(shapeOf("Long history").y < shapeOf("Popularisation").y);
});

test("mindmap: minimal and awkward sources", () => {
  assertSound(draw("mindmap\n root\n  a"), { name: "Mind map" });
  assertSound(draw("mindmap\r\n%% c\r\n\troot\r\n\t\ta\r\n\t\t\t\tdeep\r\n\t  ::icon(fa fa-book)\r\n\t\t:::urgent\r\n\t\tb[\"Quoted (x)\"]\r\n      c"));
  assertSound(draw("mindmap\n only"));
});

test("copy as Mermaid: drawn map round-trips through sceneToMindmap", () => {
  const r = draw(MIND);
  const rest = r.elements.slice(0, -1);
  const root = rest.find((e) => e.id === rest.find((t) => t.type === "text" && t.text === "Research").containerId);
  const made = sceneToMindmap(rest, root.id);
  assert.equal(made.count, 7);
  const back = parseMermaid(made.text).root;
  assert.equal(back.text, "Research");
  assert.equal(back.shape, "ellipse");
  assert.deepEqual(back.children.map((c) => c.text), ["Origins", "Tools"]);
  assert.deepEqual(back.children[0].children.map((c) => c.text), ["Long history", "Popularisation"]);
  assert.deepEqual(back.children[1].children.map((c) => [c.text, c.shape]), [["Soft", "ellipse"], ["Diamond", "diamond"]]);
});

test("sceneToMindmap: guards cycles, unbound arrows, empty roots and deleted elements", () => {
  const sq = (id, x, y, text) => [{ id, type: "rectangle", x, y, width: 60, height: 30, isDeleted: false, boundElements: [] }, { id: `${id}t`, type: "text", containerId: id, text, originalText: text, isDeleted: false }];
  const arrow = (id, from, to, extra = {}) => ({ id, type: "arrow", x: from.x + 60, y: from.y + 15, points: [[0, 0], [to.x - from.x - 60, to.y - from.y]], isDeleted: false, startBinding: null, endBinding: null, ...extra });
  const A = { x: 0, y: 0 };
  const B = { x: 200, y: 100 };
  const C = { x: 200, y: 0 };
  const els = [...sq("a", 0, 0, "A"), ...sq("b", 200, 100, "B"), ...sq("c", 200, 0, "C"), arrow("ab", A, B), arrow("ac", A, C), arrow("ca", C, A, { x: 200, points: [[0, 15], [-140, 0]] })];
  const made = sceneToMindmap(els, "a");
  assert.equal(made.count, 3);
  assert.ok(made.text.indexOf("C") < made.text.indexOf("B"), "children sorted top to bottom");
  assert.equal(sceneToMindmap(els, "zzz"), null);
  assert.equal(sceneToMindmap(els, "abt"), null);
  const gone = els.map((e) => (e.id === "ab" ? { ...e, isDeleted: true } : e));
  assert.equal(sceneToMindmap(gone, "a").count, 2);
  assert.equal(sceneToMindmap([], "a"), null);
  assert.equal(sceneToMindmap(null, "a"), null);
});

// ---------- engine ----------

test("clipToBox lands on the border for rectangles, ellipses and diamonds", () => {
  const rect = { x: 0, y: 0, w: 100, h: 50, shape: "rectangle" };
  assert.deepEqual(clipToBox(rect, 200, 25), [100, 25]);
  assert.deepEqual(clipToBox(rect, 50, -100), [50, 0]);
  const e = clipToBox({ ...rect, shape: "ellipse" }, 200, 25);
  assert.ok(Math.abs(e[0] - 100) < 1e-9);
  const d = clipToBox({ ...rect, shape: "diamond" }, 50, 200);
  assert.ok(Math.abs(d[1] - 50) < 1e-9);
  assert.deepEqual(clipToBox(rect, 50, 25), [50, 25]);
  assert.ok(clipToBox({ x: 0, y: 0, w: 0, h: 0, shape: "rectangle" }, 5, 5).every(Number.isFinite));
});

test("layered: ranks by longest path, cycles tolerated, no overlap, both directions, loose nodes in a grid", () => {
  const nodes = ["a", "b", "c", "d", "x", "y", "z"].map((id) => ({ id, w: 60, h: 30 }));
  const edges = [["a", "b"], ["b", "c"], ["a", "c"], ["c", "a"], ["b", "d"]].map(([from, to]) => ({ from, to }));
  for (const dir of ["TB", "LR"]) {
    const out = layered(nodes, edges, { dir });
    assert.equal(out.pos.size, nodes.length);
    const at = (id) => out.pos.get(id);
    if (dir === "TB") assert.ok(at("a").y < at("b").y && at("b").y < at("c").y && at("b").y < at("d").y);
    else assert.ok(at("a").x < at("b").x && at("b").x < at("c").x);
    const rects = nodes.map((n) => ({ x: at(n.id).x, y: at(n.id).y, w: n.w, h: n.h }));
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) assert.ok(!overlap(rects[i], rects[j]), `${dir} ${i} ${j}`);
    for (const r of rects) assert.ok(Number.isFinite(r.x) && Number.isFinite(r.y) && r.x >= 0 && r.y >= 0);
    assert.ok(out.w > 0 && out.h > 0);
  }
  assert.deepEqual(layered([], []).pos.size, 0);
  const lone = layered([{ id: "q", w: 10, h: 10 }], [{ from: "q", to: "q" }, { from: "nope", to: "q" }]);
  assert.deepEqual([...lone.pos.keys()], ["q"]);
});

test("layered leaves room for edge labels", () => {
  const nodes = ["a", "b"].map((id) => ({ id, w: 60, h: 30 }));
  const tight = layered(nodes, [{ from: "a", to: "b" }], { dir: "LR" });
  const wide = layered(nodes, [{ from: "a", to: "b", labelW: 200, labelH: 15 }], { dir: "LR" });
  assert.ok(wide.pos.get("b").x - wide.pos.get("a").x >= tight.pos.get("b").x - tight.pos.get("a").x + 100);
});

test("frameElements wraps built elements and centres them", () => {
  const els = [{ id: "r", type: "rectangle", x: 0, y: 0, width: 100, height: 50, groupIds: [] }];
  const out = frameElements(els, "Flowchart", { newId: ids(), center: [500, 300] });
  const frame = out.elements[out.elements.length - 1];
  assert.equal(frame.type, "frame");
  assert.equal(frame.name, "Flowchart");
  assert.equal(out.elements[0].frameId, frame.id);
  assert.equal(out.elements[0].x + 50, 500);
  assert.equal(els[0].x, 0, "input untouched");
});

test("drawing never mutates the parsed diagram and rejects unsupported kinds", () => {
  for (const src of [GANTT, TIMELINE, QUAD, ER, STATE, MIND]) {
    const parsed = parseMermaid(src);
    const before = structuredClone(parsed);
    drawMermaid(parsed, { newId: ids(), measure, center: [0, 0] });
    assert.deepEqual(parsed, before);
  }
  assert.throws(() => drawMermaid({ kind: "pie" }, { newId: ids(), measure }), /not supported/);
  assert.throws(() => drawMermaid(null, { newId: ids(), measure }), /not supported/);
});

test("a measure that throws or returns NaN falls back to an estimate", () => {
  for (const bad of [() => { throw new Error("no canvas"); }, () => NaN]) {
    const r = drawMermaid(parseMermaid(STATE), { newId: ids(), measure: bad, center: [0, 0] });
    assert.ok(finite(r.elements));
  }
});

test("too many elements is a clear error, not a frozen tab", () => {
  const src = `gantt\n${Array.from({ length: 1000 }, (_, i) => ` T${i} :2024-01-01, ${1 + (i % 9)}d`).join("\n")}`;
  assert.throws(() => draw(src), (error) => error.name === "GenError" && /limit/.test(error.message));
});

// ---------- speed ----------

const best = (fn, runs = 3) => {
  let min = Infinity;
  for (let i = 0; i < runs; i++) { const t = performance.now(); fn(); min = Math.min(min, performance.now() - t); }
  return min;
};

test("speed: a 200-task gantt builds in under 50 ms", () => {
  const src = `gantt\n dateFormat YYYY-MM-DD\n${Array.from({ length: 200 }, (_, i) => `${i % 20 === 0 ? ` section S${i / 20}\n` : ""} Task ${i} :t${i}, ${i % 3 ? `after t${i - 1}` : "2024-01-01"}, ${1 + (i % 9)}d`).join("\n")}`;
  let n = 0;
  const ms = best(() => { n = draw(src).elements.length; });
  assert.ok(n > 400 && n < 2000, `elements ${n}`);
  assert.ok(ms < budget(50), `gantt took ${ms.toFixed(1)} ms`);
});

test("speed: a 60-entity ER diagram builds in under 50 ms", () => {
  const rows = ["erDiagram"];
  for (let i = 0; i < 60; i++) rows.push(` E${i} {`, "  int id PK", `  string name${i}`, "  date created", " }");
  for (let i = 1; i < 60; i++) rows.push(` E${Math.floor(i / 2)} ||--o{ E${i} : has`);
  for (let i = 0; i < 10; i++) rows.push(` E${i * 5} }o..o| E${(i * 7 + 3) % 60} : link`);
  const src = rows.join("\n");
  let n = 0;
  const ms = best(() => { n = draw(src).elements.length; });
  assert.ok(n > 300 && n < 2000, `elements ${n}`);
  assert.ok(ms < budget(50), `ER took ${ms.toFixed(1)} ms`);
  assert.ok(finite(draw(src).elements));
});

test("speed: a 150-state diagram and a 300-node mind map stay quick", () => {
  const st = ["stateDiagram-v2"];
  for (let i = 0; i < 150; i++) st.push(` S${i} --> S${(i * 7 + 1) % 150}`);
  assert.ok(best(() => draw(st.join("\n"))) < budget(150));
  const mm = ["mindmap", " root"];
  for (let i = 0; i < 300; i++) mm.push(`  ${i % 5 ? "   " : ""}node ${i}`);
  assert.ok(best(() => draw(mm.join("\n"))) < budget(50));
});
