import assert from "node:assert/strict";
import test from "node:test";

import {
  KINDS, MermaidError, dateParser, detectKind, mindmapToMermaid, parseMermaid, parseMindNode, prepare,
} from "../src/model/mermaid-parse.js";

const UTC = (y, m, d, h = 0, mi = 0) => Date.UTC(y, m - 1, d, h, mi);
const fails = (text, line, part) => {
  try { parseMermaid(text); } catch (error) {
    assert.ok(error instanceof MermaidError, `MermaidError expected, got ${error}`);
    if (line !== undefined) assert.equal(error.line, line, error.message);
    if (part) assert.match(error.message, part);
    return;
  }
  assert.fail("expected a MermaidError");
};

test("prepare drops comments, blanks, front matter and keeps original line numbers", () => {
  const out = prepare("---\ntitle: x\n---\r\n%% hi\n\ngantt\r\n  %%{init: {}}%%\n  A :1d\n");
  assert.deepEqual(out.map((l) => [l.n, l.text]), [[6, "gantt"], [8, "A :1d"]]);
  assert.deepEqual(prepare(""), []);
  assert.deepEqual(prepare(null), []);
});

test("detectKind reads the first keyword and nothing else", () => {
  assert.equal(detectKind("gantt\n A:1d"), "gantt");
  assert.equal(detectKind("%% c\n\n  Timeline"), "timeline");
  assert.equal(detectKind("quadrantChart"), "quadrantChart");
  assert.equal(detectKind("erDiagram"), "erDiagram");
  assert.equal(detectKind("stateDiagram"), "stateDiagram-v2");
  assert.equal(detectKind("stateDiagram-v2"), "stateDiagram-v2");
  assert.equal(detectKind("mindmap"), "mindmap");
  assert.equal(detectKind("flowchart TD"), "flowchart");
  assert.equal(detectKind("graph LR"), "flowchart");
  assert.equal(detectKind("sequenceDiagram"), null);
  assert.equal(detectKind("   "), null);
  assert.ok(KINDS.includes("gantt") && KINDS.includes("mindmap"));
});

test("an unknown or flowchart kind is not parsed here", () => {
  fails("pie\n a: 1", 0, /one of gantt/);
  fails("flowchart TD\n A-->B", 0);
});

// ---------- dates ----------

test("dateParser is UTC, validates, and follows the format", () => {
  const iso = dateParser("YYYY-MM-DD");
  assert.equal(iso("2024-03-10"), UTC(2024, 3, 10));
  assert.equal(iso("2024-02-30"), null);
  assert.equal(iso("2024-13-01"), null);
  assert.equal(iso("24-03-10"), null);
  assert.equal(dateParser("DD/MM/YYYY")("01/02/2024"), UTC(2024, 2, 1));
  assert.equal(dateParser("YYYY-MM-DD HH:mm")("2024-01-01 09:30"), UTC(2024, 1, 1, 9, 30));
  assert.equal(dateParser("YYYY-MM-DD HH:mm").hasTime, true);
  assert.equal(iso.hasTime, false);
  assert.equal(dateParser("X")("86400"), 86400000);
  assert.equal(iso("2024-03-10") % 86400000, 0);
});

// ---------- gantt ----------

test("gantt minimal: one task, no section, start from the date", () => {
  const g = parseMermaid("gantt\n  A :2024-01-01, 1d");
  assert.equal(g.kind, "gantt");
  assert.equal(g.tasks.length, 1);
  assert.equal(g.tasks[0].start, UTC(2024, 1, 1));
  assert.equal(g.tasks[0].end, UTC(2024, 1, 2));
  assert.equal(g.tasks[0].id, null);
  assert.deepEqual(g.sections, [{ name: "", tasks: [0] }]);
});

test("gantt typical: sections, ids, after, tags, milestone, durations", () => {
  const g = parseMermaid([
    "gantt", "  title Plan", "  dateFormat YYYY-MM-DD", "  section S1",
    "  T1 :done, a, 2024-01-01, 3d", "  T2 :active, b, after a, 1w", "  T3 :crit, c, 2024-01-10, 2024-01-12",
    "  section S2", "  M :milestone, m, after b c, 0d", "  Next :12h",
  ].join("\n"));
  assert.equal(g.title, "Plan");
  assert.deepEqual(g.sections.map((s) => [s.name, s.tasks]), [["S1", [0, 1, 2]], ["S2", [3, 4]]]);
  const [t1, t2, t3, m, next] = g.tasks;
  assert.deepEqual([t1.start, t1.end], [UTC(2024, 1, 1), UTC(2024, 1, 4)]);
  assert.ok(t1.done && !t1.active);
  assert.deepEqual([t2.start, t2.end], [UTC(2024, 1, 4), UTC(2024, 1, 11)]);
  assert.ok(t2.active);
  assert.deepEqual([t3.start, t3.end], [UTC(2024, 1, 10), UTC(2024, 1, 12)]);
  assert.ok(t3.crit);
  assert.equal(m.start, UTC(2024, 1, 12));
  assert.equal(m.end, m.start);
  assert.ok(m.milestone);
  assert.equal(next.start, m.end);
  assert.equal(next.end - next.start, 12 * 3600e3);
  assert.equal(t1.line, 5);
});

test("gantt awkward: CRLF, comments, blanks, ignored settings, other date format, quoted title, id without start", () => {
  const text = "gantt\r\n%% note\r\n\r\n  title \"Quoted: title\"\r\n  dateFormat DD/MM/YYYY\r\n  axisFormat %d/%m\r\n  excludes weekends\r\n"
    + "  section \"Phase one\"\r\n  Plan :p1, 01/02/2024, 2d\r\n  Build :p2, 3w\r\n  Until :p3, 01/03/2024, until p2\r\n";
  const g = parseMermaid(text);
  assert.equal(g.title, "Quoted: title");
  assert.equal(g.sections[0].name, "Phase one");
  assert.equal(g.tasks[0].start, UTC(2024, 2, 1));
  assert.equal(g.tasks[1].start, UTC(2024, 2, 3));
  assert.equal(g.tasks[1].end - g.tasks[1].start, 21 * 864e5);
  assert.equal(g.tasks[2].start, UTC(2024, 3, 1));
  assert.equal(g.tasks[2].end, g.tasks[2].start);
});

test("gantt: a first task without a start begins at the earliest date in the chart", () => {
  const g = parseMermaid("gantt\n A :2d\n B :2024-05-05, 1d");
  assert.equal(g.tasks[0].start, UTC(2024, 5, 5));
  assert.equal(g.tasks[1].start, UTC(2024, 5, 5));
});

test("gantt with times keeps minutes", () => {
  const g = parseMermaid("gantt\n dateFormat YYYY-MM-DD HH:mm\n A :2024-01-01 09:00, 90m");
  assert.equal(g.hasTime, true);
  assert.equal(g.tasks[0].end - g.tasks[0].start, 90 * 6e4);
});

test("gantt errors name the line and what was expected", () => {
  fails("gantt\n  Task without colon", 2, /task/);
  fails("gantt\n  A :2024-01-01, 1d\n  B :b, after nope, 2d", 3, /no task "nope"/);
  fails("gantt\n  A :2024-13-45, 1d", 2, /date like YYYY-MM-DD/);
  fails("gantt\n  title only", 0, /at least one task/);
  fails("gantt\n  A :2024-01-01, soon", 2, /end date or a duration/);
  fails("gantt\n  :2024-01-01, 1d", 2, /task name/);
  fails("gantt\n  A :done", 2, /start, an end or a duration/);
  fails("gantt\n  A :2024-01-01, 1d\n  B :2024-01-02, until zz", 3, /no task "zz"/);
});

// ---------- timeline ----------

test("timeline minimal", () => {
  const t = parseMermaid("timeline\n  2002 : LinkedIn");
  assert.deepEqual(t.sections, [{ name: "", periods: [{ label: "2002", events: ["LinkedIn"] }] }]);
});

test("timeline typical: title, sections, several events, continuation lines", () => {
  const t = parseMermaid("timeline\n  title History\n  section Social\n  2002 : LinkedIn\n  2004 : Facebook : Google\n       : Extra\n  section Video\n  2005 : YouTube\n  2006");
  assert.equal(t.title, "History");
  assert.deepEqual(t.sections.map((s) => s.name), ["Social", "Video"]);
  assert.deepEqual(t.sections[0].periods[1].events, ["Facebook", "Google", "Extra"]);
  assert.deepEqual(t.sections[1].periods[1], { label: "2006", events: [] });
});

test("timeline awkward: times with colons, quotes, <br>, CRLF, comments", () => {
  const t = parseMermaid("timeline\r\n%% c\r\n  10:30 : \"Coffee: strong\" : Two<br>lines\r\n\r\n  \"Late\" : x");
  const [a, b] = t.sections[0].periods;
  assert.equal(a.label, "10:30");
  assert.deepEqual(a.events, ["Coffee: strong", "Two\nlines"]);
  assert.equal(b.label, "Late");
});

test("timeline errors", () => {
  fails("timeline\n  : orphan", 2, /period/);
  fails("timeline\n  title only", 0, /at least one period/);
  fails("timeline\n  2004 : a\n  :", 3, /event/);
  fails("timeline x", 1, /timeline/);
});

// ---------- quadrant ----------

test("quadrant minimal", () => {
  const q = parseMermaid("quadrantChart\n  A: [0.5, 0.5]");
  assert.deepEqual(q.points, [{ name: "A", x: 0.5, y: 0.5 }]);
  assert.deepEqual(q.xAxis, ["", ""]);
});

test("quadrant typical: title, axes, four labels, points", () => {
  const q = parseMermaid([
    "quadrantChart", "  title Reach", "  x-axis Low Reach --> High Reach", "  y-axis Low --> High",
    "  quadrant-1 Expand", "  quadrant-2 Promote", "  quadrant-3 Re-evaluate", "  quadrant-4 Improve",
    "  Campaign A: [0.3, 0.6]", "  Campaign B: [0.45, 0.23]",
  ].join("\n"));
  assert.equal(q.title, "Reach");
  assert.deepEqual(q.xAxis, ["Low Reach", "High Reach"]);
  assert.deepEqual(q.yAxis, ["Low", "High"]);
  assert.deepEqual(q.quadrants, ["Expand", "Promote", "Re-evaluate", "Improve"]);
  assert.equal(q.points.length, 2);
  assert.equal(q.points[1].y, 0.23);
});

test("quadrant awkward: single axis label, class suffix, style tail, quotes, CRLF, 0 and 1 edges", () => {
  const q = parseMermaid("quadrantChart\r\n%% c\r\n  x-axis \"Only low\"\r\n  \"Quoted: name\": [0, 1]\r\n  Styled:::cls1: [0.2, 0.3] radius: 12, color: #ff3300\r\n\r\n  quadrant-3 Third");
  assert.deepEqual(q.xAxis, ["Only low", ""]);
  assert.equal(q.points[0].name, "Quoted: name");
  assert.deepEqual([q.points[0].x, q.points[0].y], [0, 1]);
  assert.equal(q.points[1].name, "Styled");
  assert.equal(q.quadrants[2], "Third");
});

test("quadrant errors", () => {
  fails("quadrantChart\n  A: [1.5, 0.2]", 2, /0 to 1/);
  fails("quadrantChart\n  A [0.2, 0.2]", 2, /point like/);
  fails("quadrantChart\n  A: [0.2]", 2, /two numbers/);
  fails("quadrantChart\n  nonsense here", 2, /title/);
  fails("quadrantChart\n  : [0.2, 0.2]", 2);
});

// ---------- ER ----------

test("er minimal: relationship creates both entities", () => {
  const e = parseMermaid("erDiagram\n  A ||--o{ B : has");
  assert.deepEqual(e.entities.map((x) => x.name), ["A", "B"]);
  assert.deepEqual(e.rels[0], { a: "A", b: "B", left: "one", right: "zeroMany", dashed: false, label: "has", line: 2 });
});

test("er typical: attributes with keys and comments, all cardinality marks", () => {
  const e = parseMermaid([
    "erDiagram", "  CUSTOMER ||--o{ ORDER : places", "  ORDER |o--|{ LINE : contains", "  LINE }o..o| PRODUCT : of", "  PRODUCT }|..|{ TAG : \"is tagged\"",
    "  CUSTOMER {", "    string name PK", "    int age", "    string email PK, UK \"unique mail\"", "  }",
  ].join("\n"));
  assert.deepEqual(e.rels.map((r) => [r.left, r.right, r.dashed]), [
    ["one", "zeroMany", false], ["zeroOne", "oneMany", false], ["zeroMany", "zeroOne", true], ["oneMany", "oneMany", true],
  ]);
  assert.equal(e.rels[3].label, "is tagged");
  const c = e.entities.find((x) => x.name === "CUSTOMER");
  assert.deepEqual(c.attrs.map((a) => [a.type, a.name, a.keys, a.comment]), [
    ["string", "name", ["PK"], ""], ["int", "age", [], ""], ["string", "email", ["PK", "UK"], "unique mail"],
  ]);
});

test("er awkward: CRLF, comments, alias, lone entity, quoted names, one-line empty block, self relation", () => {
  const e = parseMermaid("erDiagram\r\n%% c\r\n  LONELY\r\n  P[\"The person\"] {\r\n    int id PK\r\n  }\r\n  \"Odd Name\" ||--|| P : \"\"\r\n  E { }\r\n  P ||--o{ P : manages\r\n");
  assert.deepEqual(e.entities.map((x) => x.name), ["LONELY", "P", "Odd Name", "E"]);
  assert.equal(e.entities[1].alias, "The person");
  assert.equal(e.rels[0].label, "");
  assert.equal(e.rels[1].a, "P");
  assert.equal(e.rels[1].b, "P");
});

test("er errors", () => {
  fails("erDiagram\n  A ==> B", 2, /relationship/);
  fails("erDiagram\n  A {\n   int id", 3, /close entity A/);
  fails("erDiagram\n  A {\n   int id ZZ\n  }", 3, /PK, FK or UK/);
  fails("erDiagram\n  A {\n   onlyonetoken\n  }", 3, /attribute like/);
  fails("erDiagram", 0, /at least one entity/);
});

// ---------- state ----------

test("state minimal", () => {
  const s = parseMermaid("stateDiagram-v2\n  A --> B");
  assert.deepEqual(s.nodes.map((n) => n.id), ["A", "B"]);
  assert.deepEqual(s.trans.map((t) => [t.from, t.to, t.label]), [["A", "B", ""]]);
  assert.equal(s.dir, "TB");
});

test("state typical: start and end, label, composite with its own start, note", () => {
  const s = parseMermaid([
    "stateDiagram-v2", "  [*] --> Still", "  Still --> [*]", "  Still --> Moving : go", "  Moving --> Crash", "  state Moving {", "    [*] --> a", "    a --> b : next", "  }",
    "  note right of Crash : bad",
  ].join("\n"));
  const byId = new Map(s.nodes.map((n) => [n.id, n]));
  assert.equal(byId.get("Moving").composite, true);
  assert.equal(byId.get("a").parent, "Moving");
  assert.equal(byId.get("Still").parent, "");
  assert.equal(s.nodes.filter((n) => n.kind === "start").length, 2);
  assert.equal(s.nodes.filter((n) => n.kind === "end").length, 1);
  assert.deepEqual(s.notes, [{ side: "right", target: "Crash", text: "bad" }]);
  assert.equal(s.trans.find((t) => t.label === "go").to, "Moving");
});

test("state awkward: stateDiagram header, aliases, choice, direction, descriptions, multi-line note, ignored styling, CRLF", () => {
  const s = parseMermaid("stateDiagram\r\n%% c\r\n  direction LR\r\n  state \"Long name\" as L\r\n  state c <<choice>>\r\n  state f <<fork>>\r\n  L --> c\r\n  c --> f: yes\r\n  L : first\r\n  L : second\r\n  classDef x fill:#f00\r\n  class L x\r\n  note left of L\r\n    line one\r\n    line two\r\n  end note\r\n");
  const byId = new Map(s.nodes.map((n) => [n.id, n]));
  assert.equal(s.dir, "LR");
  assert.equal(byId.get("L").label, "Long name");
  assert.deepEqual(byId.get("L").desc, ["first", "second"]);
  assert.equal(byId.get("c").kind, "choice");
  assert.equal(byId.get("f").kind, "fork");
  assert.equal(s.notes[0].text, "line one\nline two");
  assert.equal(s.notes[0].side, "left");
  assert.equal(s.trans[1].label, "yes");
});

test("state errors", () => {
  fails("stateDiagram-v2\n  A --> B\n  }", 3, /matching/);
  fails("stateDiagram-v2\n  state X {\n   a --> b", 3, /close state X/);
  fails("stateDiagram-v2\n  note right of A\n   text", 2, /end note/);
  fails("stateDiagram-v2\n  state", 2, /state/);
  fails("stateDiagram-v2", 0, /at least one state/);
  fails("stateDiagram-v2\n  A B C", 2, /transition/);
});

// ---------- mindmap ----------

test("mindmap minimal", () => {
  const m = parseMermaid("mindmap\n  root\n    a\n    b");
  assert.equal(m.root.text, "root");
  assert.deepEqual(m.root.children.map((c) => c.text), ["a", "b"]);
});

test("mindmap typical: shapes and depth", () => {
  const m = parseMermaid("mindmap\n  root((Research))\n    Origins\n      Long history\n    Tools[Tools]\n      Pen(Soft)\n      Hex{{Diamond}}\n      Brace{Other}");
  assert.equal(m.root.shape, "ellipse");
  assert.equal(m.root.text, "Research");
  const [origins, tools] = m.root.children;
  assert.equal(origins.shape, "round");
  assert.equal(origins.children[0].text, "Long history");
  assert.equal(tools.shape, "rectangle");
  assert.deepEqual(tools.children.map((c) => [c.shape, c.text]), [["ellipse", "Soft"], ["diamond", "Diamond"], ["diamond", "Other"]]);
});

test("mindmap awkward: tabs, uneven indent, icons, classes, quotes, CRLF, comments", () => {
  const m = parseMermaid("mindmap\r\n%% c\r\n\troot\r\n\t\ta\r\n\t\t\t\tdeep\r\n\t  ::icon(fa fa-book)\r\n\t\t:::urgent\r\n\t\tb[\"Quoted (x)\"]\r\n      c");
  assert.equal(m.root.text, "root");
  assert.deepEqual(m.root.children.map((c) => c.text), ["a", "Quoted (x)", "c"]);
  assert.equal(m.root.children[0].children[0].text, "deep");
});

test("parseMindNode only treats text without spaces before the bracket as an id", () => {
  assert.deepEqual(parseMindNode("see (page 4)"), { shape: "round", text: "see (page 4)" });
  assert.deepEqual(parseMindNode("n1))boom(("), { shape: "round", text: "boom" });
  assert.deepEqual(parseMindNode("n1)cloud("), { shape: "ellipse", text: "cloud" });
});

test("mindmap errors", () => {
  fails("mindmap\n  root\n  second", 3, /root/);
  fails("mindmap\n    root\n  shallower", 3, /root/);
  fails("mindmap", 0, /root node/);
  fails("mindmap\n  root\n    ()", 3, /text/);
});

test("mindmapToMermaid writes ids, shapes and quotes odd text, and parses back", () => {
  const tree = { text: "Root", shape: "ellipse", children: [{ text: "A (1)", shape: "rectangle", children: [{ text: "x\ny", shape: "diamond", children: [] }] }, { text: "B", shape: "round", children: [] }] };
  const text = mindmapToMermaid(tree);
  assert.equal(text, "mindmap\n  n0((Root))\n    n1[\"A (1)\"]\n      n2{{x y}}\n    n3[B]");
  const back = parseMermaid(text).root;
  assert.equal(back.text, "Root");
  assert.deepEqual(back.children.map((c) => c.text), ["A (1)", "B"]);
  assert.equal(back.children[0].children[0].shape, "diamond");
});
