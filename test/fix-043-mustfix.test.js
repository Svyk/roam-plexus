import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { MARKDOWN_CHUNK, libraryPages } from "../src/host/library-pages.js";
import {
  RATE_LIMIT_WAIT_MESSAGE, createWriteLimiter, isRateLimitError, sharedWriteLimiter,
} from "../src/host/write-limiter.js";
import {
  LIBRARIES_QUERY, SHAPES_QUERY, builtinChipState, registerBuiltinLibrary,
} from "../src/model/library-store.js";
import {
  decodeShapePayload, encodeShapePayload, extractShapePayload, formatShapeCodeBlock,
  formatShapeMarkdown, formatShapesMarkdown, isShapeCodeBlock,
} from "../src/model/shape-payload.js";
import { searchShapes } from "../src/model/shape-search.js";
import * as browser from "../src/packs/browser.js";
import { closeSidePanel } from "../src/view/side-panel.js";
import { FakeDoc, fire } from "./helpers-fake-dom.js";
import { fakeGraph } from "./helpers-library-graph.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const until = async (fn) => { for (let i = 0; i < 200; i++) { if (fn()) return; await tick(); } throw new Error("timed out"); };

// ---- 1. Rate limiter

test("write limiter stays strictly under the bucket capacity per rolling window and notifies while waiting", async () => {
  let t = 0;
  const waits = [];
  const callTimes = [];
  const limiter = createWriteLimiter({
    capacity: 5,
    windowMs: 60_000,
    now: () => t,
    sleep: async (ms) => { t += ms; },
  });

  for (let i = 0; i < 12; i += 1) {
    await limiter.run(
      async () => {
        callTimes.push(t);
        t += 100;
        return i;
      },
      { onWait: (msg) => waits.push(msg) },
    );
  }

  assert.equal(callTimes.length, 12);
  assert.ok(waits.length >= 2, "notified when bucket filled");
  assert.ok(waits.every((m) => m === RATE_LIMIT_WAIT_MESSAGE));

  // Verify no rolling 60,000 ms window ever contains more than 5 calls.
  for (let i = 0; i < callTimes.length; i += 1) {
    const inWindow = callTimes.filter((ts) => ts >= callTimes[i] && ts < callTimes[i] + 60_000).length;
    assert.ok(inWindow <= 5, `rolling window at t=${callTimes[i]} had ${inWindow} calls (> 5)`);
  }
});

test("write limiter retries calls that throw Roam's rate-limit error and preserves strict FIFO order", async () => {
  const errMsg = "roamAlphaApi maximum mutation rate limit exceeded: 1500 per 60000 milliseconds";
  assert.equal(isRateLimitError(new Error(errMsg)), true);
  assert.equal(isRateLimitError(new Error("unrelated error")), false);

  let t = 0;
  const waits = [];
  const started = [];
  const completed = [];
  let firstAttempts = 0;

  const limiter = createWriteLimiter({
    capacity: 1200,
    windowMs: 60_000,
    now: () => t,
    sleep: async (ms) => { t += ms; },
  });

  const p1 = limiter.run(async () => {
    started.push("A");
    firstAttempts += 1;
    if (firstAttempts <= 2) throw new Error(errMsg);
    completed.push("A");
    return "A";
  }, { onWait: (msg) => waits.push(msg) });

  const p2 = limiter.run(async () => {
    started.push("B");
    completed.push("B");
    return "B";
  });

  const p3 = limiter.run(async () => {
    started.push("C");
    completed.push("C");
    return "C";
  });

  const res = await Promise.all([p1, p2, p3]);
  assert.deepEqual(res, ["A", "B", "C"]);
  assert.deepEqual(started, ["A", "A", "A", "B", "C"], "B and C waited until A finished retrying");
  assert.deepEqual(completed, ["A", "B", "C"], "strict FIFO completion order preserved");
  assert.deepEqual(waits, [RATE_LIMIT_WAIT_MESSAGE, RATE_LIMIT_WAIT_MESSAGE]);
  assert.ok(t >= 15_000, "slept between retries");
});

test("write limiter and markdown writer never re-send a chunk that already landed when rate-limit error is thrown", async () => {
  const errMsg = "roamAlphaApi maximum mutation rate limit exceeded: 1500 per 60000 milliseconds";
  const g = fakeGraph({ withFromMarkdown: true });
  const origFromMd = g.api.data.block.fromMarkdown;
  let fromMdCalls = 0;
  g.api.data.block.fromMarkdown = async (arg) => {
    fromMdCalls += 1;
    const landed = await origFromMd(arg);
    if (fromMdCalls === 1) {
      // Simulate Roam throwing after the mutation already landed in the graph.
      throw new Error(errMsg);
    }
    return landed;
  };

  let t = 0;
  let k = 0;
  const pages = libraryPages(
    { host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` },
    { fresh: true, now: () => t, sleep: async (ms) => { t += ms; } },
  );
  await pages.create("NoDup");
  const shapes = [
    { name: "Alpha", elements: [el("e1", "rectangle", 0, 0, 40, 20)] },
    { name: "Beta", elements: [el("e2", "ellipse", 0, 0, 30, 30)] },
  ];
  const res = await pages.addShapes("NoDup", shapes);
  assert.equal(res.added, 2);
  assert.equal(fromMdCalls, 1, "fromMarkdown was NOT re-sent after blocks already landed");
  assert.deepEqual(pages.shapes("NoDup").map((s) => s.name), ["Alpha", "Beta"], "no duplicate blocks created");
});

test("sharedWriteLimiter returns the same limiter instance for the same Roam API object", () => {
  const api = {};
  assert.equal(sharedWriteLimiter(api), sharedWriteLimiter(api));
  assert.notEqual(sharedWriteLimiter(api), sharedWriteLimiter({}));
});

// ---- 2. Markdown writer

test("formatShapeMarkdown and formatShapesMarkdown build the exact outliner markdown for a chunk", () => {
  const single = formatShapeMarkdown({
    name: "Instead of / Do this",
    category: "thinking",
    keywords: ["idea", "contrast"],
    payload: "plexus-shape/1 AAAA",
  });
  assert.equal(
    single,
    [
      "- Instead of / Do this",
      "  - Category:: [[Shapes/Ideas and thinking]]",
      "  - Keywords:: idea, contrast",
      "  - ```plexus-shape",
      "    plexus-shape/1 AAAA",
      "    ```",
    ].join("\n"),
  );

  const chunk = formatShapesMarkdown([
    { name: "T-chart (pros & cons)", category: "connector", keywords: ["flow"], payload: "plexus-shape/1 BBBB" },
    { name: "2x2 matrix", payload: "plexus-shape/1 CCCC" },
  ]);
  assert.equal(
    chunk,
    [
      "- T-chart (pros & cons)",
      "  - Category:: [[Shapes/Arrows]]",
      "  - Keywords:: flow",
      "  - ```plexus-shape",
      "    plexus-shape/1 BBBB",
      "    ```",
      "- 2x2 matrix",
      "  - ```plexus-shape",
      "    plexus-shape/1 CCCC",
      "    ```",
    ].join("\n"),
  );
});

test("markdown verification pass fixes altered names/lines with block.update, rewrites undecodable payloads via block.create, and collapses each shape", async () => {
  const g = fakeGraph({
    withFromMarkdown: true,
    mutateMarkdownBlock: ({ kind, text, parentName }) => {
      // Simulate markdown altering names like **x** or 1. Intro and mangling a Keywords:: line.
      if (kind === "name" && text === "**Bold**") return "Bold";
      if (kind === "name" && text === "1. Intro") return "Intro";
      if (kind === "child" && parentName === "1. Intro" && text.startsWith("Keywords::")) return "Keywords:: mangled";
      // Simulate a corrupted/undecodable payload on "Broken".
      if (kind === "child" && parentName === "Broken" && text.startsWith("```")) return "```plain text\nplexus-shape/1 !!!NOT_VALID_BASE64!!!\n```";
      return text;
    },
  });

  let k = 0;
  const pages = libraryPages(
    { host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` },
    { fresh: true, sleep: async () => {} },
  );
  await pages.create("Verify");
  const res = await pages.addShapes("Verify", [
    { name: "**Bold**", category: "thinking", keywords: ["emph"], elements: [el("e1", "rectangle", 0, 0, 40, 20)] },
    { name: "1. Intro", category: "connector", keywords: ["start", "begin"], elements: [el("e2", "ellipse", 0, 0, 30, 30)] },
    { name: "Broken", category: "symbols", keywords: ["bad"], elements: [el("e3", "diamond", 0, 0, 30, 30)] },
  ]);

  assert.equal(res.added, 3);
  assert.equal(res.failed, 0);
  assert.equal(g.log.fromMarkdown.length, 1, "chunk sent in one fromMarkdown call");
  // "Broken" was deleted and rewritten via block.create (4 blocks: parent + Category + Keywords + data).
  assert.ok(g.log.deleted.length >= 1, "undecodable shape block deleted");
  assert.equal(g.log.created.length, 4, "undecodable shape rewritten via block.create path");

  const shapes = pages.shapes("Verify");
  assert.deepEqual(shapes.map((s) => s.name), ["**Bold**", "1. Intro", "Broken"]);
  assert.deepEqual(shapes[1].keywords, ["start", "begin"], "mangled Keywords:: line fixed via block.update");

  // Every shape block is collapsed (open: false) and its elements decode cleanly.
  for (const s of shapes) {
    assert.equal(g.host.pullBlock(s.uid).open, false, `${s.name} collapsed`);
    const els = await pages.loadElements(s);
    assert.equal(els.length, 1, `${s.name} decodes cleanly`);
  }
});

test("writing 1,000 shapes through fromMarkdown uses at most 1,100 write calls and all 1,000 read back cleanly", async () => {
  const g = fakeGraph({ withFromMarkdown: true });
  let t = 0;
  let k = 0;
  const pages = libraryPages(
    { host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` },
    { fresh: true, now: () => t, sleep: async (ms) => { t += ms; } },
  );
  await pages.create("Scale test");
  const writesBefore = g.log.writeCalls;

  const batch = Array.from({ length: 1000 }, (_, i) => ({
    name: i === 0 ? "Instead of / Do this" : i === 1 ? "T-chart (pros & cons)" : i === 2 ? "2x2 matrix" : `Shape ${i + 1}`,
    category: i % 2 === 0 ? "thinking" : "connector",
    keywords: ["k1", `kw${i}`],
    elements: [el(`e${i}`, "rectangle", 0, 0, 40, 20)],
  }));

  const res = await pages.addShapes("Scale test", batch);
  const writeCallsFor1000 = g.log.writeCalls - writesBefore;

  assert.equal(res.added, 1000);
  assert.equal(res.failed, 0);
  assert.equal(g.log.fromMarkdown.length, 1000 / MARKDOWN_CHUNK, "50 fromMarkdown calls for 1,000 shapes");
  assert.ok(writeCallsFor1000 <= 1100, `expected <= 1,100 write calls for 1,000 shapes, got ${writeCallsFor1000}`);
  assert.equal(writeCallsFor1000, 1050, "exact budget: 50 fromMarkdown + 1,000 collapse updates = 1,050");

  // Confirm stored blocks use ```plain text (from Roam's fromMarkdown) and all 1,000 read back via SHAPES_QUERY.
  const index = pages.shapes("Scale test");
  assert.equal(index.length, 1000);
  assert.equal(index[0].name, "Instead of / Do this");
  assert.equal(index[1].name, "T-chart (pros & cons)");
  assert.equal(index[2].name, "2x2 matrix");
  const firstData = g.host.pullBlock(index[0].dataUid);
  assert.ok(firstData.string.startsWith("```plain text\nplexus-shape/1 "), "stored fence rewritten to plain text");
  assert.equal((await pages.loadElements(index[0])).length, 1);
  assert.equal((await pages.loadElements(index[999])).length, 1);
});

test("when fromMarkdown is missing, fallback 4-call block.create path still routes through the limiter and reports waiting toast", async () => {
  const g = fakeGraph({ withFromMarkdown: false });
  let t = 0;
  let k = 0;
  const toasts = [];
  const pages = libraryPages(
    { host: g.host, api: g.api, editor: g.editor, newId: () => `n${++k}` },
    {
      fresh: true,
      now: () => t,
      sleep: async (ms) => { t += ms; },
      limiterOpts: { capacity: 5, windowMs: 60_000 },
    },
  );
  await pages.create("Fallback");
  const res = await pages.addShapes(
    "Fallback",
    [
      { name: "One", category: "thinking", keywords: ["a"], elements: [el("e1", "rectangle", 0, 0, 20, 20)] },
      { name: "Two", category: "thinking", keywords: ["b"], elements: [el("e2", "rectangle", 0, 0, 20, 20)] },
    ],
    { onProgress: ({ message }) => toasts.push(message) },
  );
  assert.equal(res.added, 2);
  assert.ok(toasts.includes(RATE_LIMIT_WAIT_MESSAGE), "emitted waiting toast during fallback throttling");
});

// ---- 3. Reader

test("reader accepts ```plain text, ```plexus-shape, and unlabelled fences; rejects fences without plexus-shape/ line", async () => {
  const payload = await encodeShapePayload([el("r1", "rectangle", 0, 0, 50, 30)]);

  const plainTextFence = `\`\`\`plain text\n${payload}\n\`\`\``;
  const plexusFence = `\`\`\`plexus-shape\n${payload}\n\`\`\``;
  const unlabelledFence = `\`\`\`\n${payload}\n\`\`\``;
  const otherLangFence = `\`\`\`text\n${payload}\n\`\`\``;

  for (const block of [plainTextFence, plexusFence, unlabelledFence, otherLangFence]) {
    assert.equal(extractShapePayload(block), payload);
    assert.equal(isShapeCodeBlock(block), true);
    const decoded = await decodeShapePayload(block);
    assert.equal(decoded.elements.length, 1);
    assert.equal(decoded.elements[0].type, "rectangle");
  }

  // Reject fences without a plexus-shape/ first content line.
  const rejected = [
    "```plain text\njust some notes\n```",
    "```plexus-shape\nnot a payload\n```",
    "```\nhello world\n```",
    "```javascript\nconsole.log('plexus-shape/1 fake')\n```",
    "```plain text\nheader line\nplexus-shape/1 AAAA\n```",
  ];
  for (const bad of rejected) {
    assert.equal(extractShapePayload(bad), null, `should reject: ${bad}`);
    assert.equal(isShapeCodeBlock(bad), false);
    await assert.rejects(() => decodeShapePayload(bad), /Invalid plexus-shape/);
  }

  // Verify fakeGraph SHAPES_QUERY index reads all valid fence variants and skips non-shape fences.
  const g = fakeGraph();
  g.seedPage("Plexus/Libraries/Fences", [
    { name: "PlainText", payloadBlock: plainTextFence },
    { name: "PlexusLang", payloadBlock: plexusFence },
    { name: "Unlabelled", payloadBlock: unlabelledFence },
    { name: "NonShape", payloadBlock: "```plain text\nhello world\n```" },
    { name: "LegacyDrawing", elements: [el("d1", "ellipse", 0, 0, 20, 20)] },
  ]);
  const rows = g.api.data.q(SHAPES_QUERY, "Plexus/Libraries/Fences");
  assert.deepEqual(rows.map((r) => [r[1], r[5], r[6]]), [
    ["PlainText", "shape", ""],
    ["PlexusLang", "shape", ""],
    ["Unlabelled", "shape", ""],
    ["LegacyDrawing", "drawing", ""],
  ]);
});

// ---- 4. Built-in chip visibility & missing count

test("builtinChipState hides chip when fully installed, shows missing count when partial, and restores when deleted", () => {
  const builtin = {
    id: "vn",
    name: "Visual notes",
    getIndex: () => [{ id: "1", name: "Lightbulb" }, { id: "2", name: "Arrow" }, { id: "3", name: "Star" }],
  };

  // Not installed -> visible as "Visual notes", button "Add to my graph".
  const fresh = builtinChipState(builtin, [], () => []);
  assert.equal(fresh.hidden, false);
  assert.equal(fresh.label, "Visual notes");
  assert.equal(fresh.buttonLabel, "Add to my graph");

  // Partially installed (1 of 3 present -> 2 missing).
  const partial = builtinChipState(builtin, [{ name: "Visual notes" }], () => ["Lightbulb"]);
  assert.equal(partial.hidden, false);
  assert.equal(partial.label, "Visual notes (built-in)");
  assert.equal(partial.buttonLabel, "Add 2 missing to my graph");
  assert.equal(partial.missingCount, 2);

  // Fully installed (all 3 present) -> hidden.
  const full = builtinChipState(builtin, [{ name: "Visual notes" }], () => ["Lightbulb", "Arrow", "Star"]);
  assert.equal(full.hidden, true);
  assert.equal(full.missingCount, 0);
});

test("Library panel chip row hides built-in chip when fully installed, labels missing count when partial, and restores it on page delete", async () => {
  const unreg = registerBuiltinLibrary({
    id: "visual-notes-chip-test",
    name: "Visual notes",
    index: () => [
      { id: "vn1", name: "Lightbulb", category: "thinking", keywords: ["idea"] },
      { id: "vn2", name: "Curved arrow", category: "connector", keywords: ["flow"] },
      { id: "vn3", name: "Star", category: "symbols", keywords: ["fav"] },
    ],
    items: () => [
      { id: "vn1", name: "Lightbulb", category: "thinking", keywords: ["idea"], elements: [el("e1", "ellipse", 0, 0, 40, 40)] },
      { id: "vn2", name: "Curved arrow", category: "connector", keywords: ["flow"], elements: [el("e2", "arrow", 0, 0, 60, 0, { points: [[0, 0], [60, 0]] })] },
      { id: "vn3", name: "Star", category: "symbols", keywords: ["fav"], elements: [el("e3", "diamond", 0, 0, 30, 30)] },
    ],
  });

  const doc = new FakeDoc();
  const outer = doc.createElement("div");
  outer.className = "excalidraw-outer-container full-screen";
  doc.body.append(outer);
  const canvasEl = doc.createElement("div");
  outer.append(canvasEl);

  const g = fakeGraph({ outer, withFromMarkdown: true });
  g.state.editor.el = canvasEl;
  g.state.app.state = { width: 1000, height: 600, zoom: { value: 1 }, scrollX: 0, scrollY: 0 };
  g.state.app.getSceneElementsIncludingDeleted = () => [];

  // Start with a partial graph copy of Visual notes (only 1 of 3 shapes).
  const onePayload = formatShapeCodeBlock(await encodeShapePayload([el("g1", "ellipse", 0, 0, 40, 40)]));
  g.seedPage("Plexus/Libraries/Visual notes", [{ name: "Lightbulb", payloadBlock: onePayload }]);

  const toasts = [];
  let k = 0;
  const env = {
    doc,
    win: { localStorage: { getItem: () => null, setItem: () => {} }, URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => {} } },
    editor: g.editor,
    need: () => g.editor(),
    all: () => [], live: () => [], selected: () => [],
    select: () => true, setAppState: () => true, insert: () => true, apply: () => true,
    toast: (m) => toasts.push(m),
    scripted: () => false, form: async () => null, pick: async () => null,
    newId: () => `n${++k}`,
    center: () => ({ x: 500, y: 300 }),
    measure: (t, s) => String(t).length * s * 0.6,
    plexus: () => ({ ...g.plexus, thumbnail: async () => null, open: async () => {} }),
    host: { ...g.host, blockInfo: () => null },
    api: {
      ...g.api,
      data: {
        ...g.api.data,
        addPullWatch: () => {},
        removePullWatch: () => {},
        q: (query, ...args) => (query === LIBRARIES_QUERY || query === SHAPES_QUERY ? g.api.data.q(query, ...args) : []),
      },
    },
    settings: () => ({}),
    onEditorOpen: () => () => {},
    onEditorClose: () => () => {},
  };

  const cleanup = browser.setup(env);
  try {
    browser.commands(env).find((c) => c.id === "browse").run({});
    await settle();
    const panel = doc.body.children.find((c) => c.className.split(" ").includes("plexus-sp"));
    fire(panel.findAll("plexus-sp-tab").find((b) => b.textContent === "Library"), "click", {});
    await settle();

    const pane = () => panel.findAll("plexus-sp-pane").find((p) => !p.hidden);
    const libChips = () => pane().findAll("plexus-rb-lib-chip");
    const copyAllBtns = () => pane().findAll("plexus-rb-lib-copyall");

    // Partial install: graph chip "Visual notes" + built-in chip "Visual notes (built-in)" + "Add 2 missing to my graph".
    assert.deepEqual(libChips().map((c) => c.textContent), ["Visual notes", "Visual notes (built-in)", "This computer"]);
    assert.equal(copyAllBtns().length, 1);
    assert.equal(copyAllBtns()[0].textContent, "Add 2 missing to my graph");

    // Click "Add 2 missing to my graph" -> installs the 2 missing shapes -> built-in chip disappears!
    fire(copyAllBtns()[0], "click", {});
    await until(() => /^Added 2 shapes to Visual notes/.test(toasts.at(-1) ?? ""));
    await settle();
    assert.deepEqual(libChips().map((c) => c.textContent), ["Visual notes", "This computer"]);
    assert.equal(copyAllBtns().length, 0, "built-in chip hidden when all shapes are present");

    // Delete the graph page -> built-in chip comes back as "Visual notes" with "Add to my graph".
    await libraryPages(env).remove("Visual notes");
    await settle();
    assert.deepEqual(libChips().map((c) => c.textContent), ["Visual notes", "This computer"]);
    assert.equal(libChips()[0].getAttribute("data-lib-kind"), "builtin");
    assert.equal(copyAllBtns().length, 1);
    assert.equal(copyAllBtns()[0].textContent, "Add to my graph");
  } finally {
    cleanup();
    closeSidePanel();
    unreg();
  }
});

// ---- 5. Search: "bulb" finds "Lightbulb" ranked after word-start matches

test("search: 'bulb' finds 'Lightbulb' and ranks it after every word-start match", () => {
  const items = [
    { id: "sub-kw", name: "Torch", category: "symbols", keywords: ["flashbulb"] },
    { id: "sub-name", name: "Lightbulb", category: "thinking", keywords: ["idea"] },
    { id: "ws-kw", name: "Glow", category: "symbols", keywords: ["bulb"] },
    { id: "ws-name", name: "Light bulb", category: "thinking", keywords: ["lamp"] },
    { id: "exact", name: "Bulb", category: "thinking", keywords: [] },
  ];
  assert.deepEqual(
    searchShapes(items, "bulb").map((s) => s.id),
    ["exact", "ws-name", "ws-kw", "sub-name", "sub-kw"],
  );
});
