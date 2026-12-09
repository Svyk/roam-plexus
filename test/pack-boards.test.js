import assert from "node:assert/strict";
import test from "node:test";

import { baseElement, makeEmbedAnchor } from "../src/model/embeds.js";
import * as boards from "../src/packs/boards.js";

const rect = (id, extra = {}) => ({ ...baseElement(id, "rectangle", 0, 0, 40, 20), ...extra });
const BOARDS = [{ uid: "bd0000001", title: "Plan", pageUid: "pg0000001", pageTitle: "Work" }, { uid: "bd0000002", title: "Ideas", pageUid: "pg0000002", pageTitle: "Home" }];

function makePd(calls, over = {}) {
  return {
    capabilities: ["listBoards", "addCards", "addSection", "connect"],
    isAvailable: () => true,
    listBoards: () => BOARDS,
    boardsOn: (uid) => (uid === "pg0000001" ? [{ uid: "bd0000001", title: "Plan" }] : []),
    boardsWith: () => [],
    cardsOf: () => [],
    open: async (...a) => { calls.push(["open", ...a]); },
    addCards: async (b, cards, opts) => { calls.push(["addCards", b, cards, opts]); return { added: cards.map((c, i) => ({ uid: `card${i}`, text: c.text })), count: cards.length }; },
    addSection: async (b, spec) => { calls.push(["addSection", b, spec]); return { uid: "sec000001", rect: {} }; },
    connect: async (b, edges) => { calls.push(["connect", b, edges]); return { uids: edges.map((_, i) => `e${i}`) }; },
    ...over,
  };
}

function setup({ elements = [], selection = [], pd, pick = [], editor = true, host } = {}) {
  const toasts = [];
  const writes = [];
  const picks = [];
  const calls = [];
  const queue = [...pick];
  const fake = pd === undefined ? makePd(calls) : pd;
  const app = { state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 800, height: 600 } };
  const env = {
    doc: { defaultView: fake ? { PlexusDiagram: fake } : {} },
    host: host ?? { blockInfo: () => ({ pageUid: "pg0000001" }), pageUidByTitle: () => "pgfound01" },
    need: () => (editor ? { app, drawingUid: "dr0000001" } : null),
    all: () => elements,
    selected: () => elements.filter((el) => selection.includes(el.id)),
    toast: (m) => toasts.push(m),
    pick: async (spec) => { picks.push(spec); const next = queue.shift(); return next === undefined ? null : spec.items.find((i) => i.id === next) ?? null; },
    center: () => ({ x: 500, y: 300 }),
    newId: (() => { let n = 0; return () => `n${++n}`; })(),
    measure: (s, size) => s.length * size * 0.5,
    insert: (ed, label, els) => { writes.push({ label, els }); return true; },
    apply: () => { throw new Error("no apply expected"); },
  };
  const rows = Object.fromEntries(boards.commands(env).map((r) => [r.id, r]));
  return { rows, toasts, writes, picks, calls, pd: fake };
}

test("pack metadata and unique labels", () => {
  assert.equal(boards.id, "boards");
  assert.equal(boards.group, "Boards");
  const { rows } = setup();
  const labels = Object.values(rows).map((r) => r.label.toLowerCase());
  assert.equal(new Set(labels).size, 6);
  assert.deepEqual(Object.keys(rows), ["sendToBoard", "sendFrameToBoard", "showOnBoard", "embedFromBoard", "boardToDrawing", "openBoard"]);
});

test("every command toasts when Plexus Diagram is missing and does nothing else", async () => {
  for (const pd of [null, { isAvailable: () => true }, makePd([], { isAvailable: () => false })]) {
    const s = setup({ pd });
    for (const row of Object.values(s.rows)) await row.run({});
    assert.equal(s.toasts.length, 6);
    assert.ok(s.toasts.every((t) => t === "Plexus Diagram is not available"));
    assert.deepEqual(s.writes, []);
  }
});

test("no editor: no write and no board call", async () => {
  const s = setup({ editor: false });
  for (const row of Object.values(s.rows)) await row.run({});
  assert.deepEqual(s.writes, []);
  assert.deepEqual(s.calls, []);
});

test("send selection: nothing with a ref stops before the pick", async () => {
  const s = setup({ elements: [rect("a")], selection: ["a"] });
  await s.rows.sendToBoard.run({});
  assert.deepEqual(s.picks, []);
  assert.match(s.toasts[0], /1 shape has no Roam link/);
  const none = setup();
  await none.rows.sendToBoard.run({});
  assert.equal(none.toasts[0], "Select shapes with a Roam link first");
});

test("send selection: missing addCards capability toasts and stops", async () => {
  const pd = makePd([], { capabilities: ["listBoards"] });
  const s = setup({ elements: [rect("a", { link: "[[P]]" })], selection: ["a"], pd });
  await s.rows.sendToBoard.run({});
  assert.deepEqual(s.picks, []);
  assert.match(s.toasts[0], /needs addCards/);
});

test("send selection: cancelled pick writes nothing", async () => {
  const s = setup({ elements: [rect("a", { link: "[[P]]" })], selection: ["a"], pick: [] });
  await s.rows.sendToBoard.run({});
  assert.equal(s.picks.length, 1);
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.toasts, []);
});

test("send selection: happy path adds deduplicated cards and reports shapes without a link", async () => {
  const els = [rect("a", { link: "[[One]]" }), rect("b", { link: "((abcdefghi))" }), rect("c", { link: "[[One]]" }), rect("d"), rect("e")];
  const s = setup({ elements: els, selection: ["a", "b", "c", "d", "e"], pick: ["bd0000002"] });
  await s.rows.sendToBoard.run({});
  assert.equal(s.picks[0].items[0].label, "Plan · Work");
  const [call] = s.calls;
  assert.equal(call[0], "addCards");
  assert.equal(call[1], "bd0000002");
  assert.deepEqual(call[2].map((c) => c.text), ["[[One]]", "((abcdefghi))"]);
  assert.equal(s.toasts[0], "Added 2 cards to Ideas · Home. 2 shapes have no Roam link");
  assert.deepEqual(s.writes, []);
});

test("send selection: refs already on the picked board are skipped", async () => {
  const els = [rect("a", { link: "[[One]]" }), rect("b", { link: "((abcdefghi))" })];
  const onBoard = { abcdefghi: [{ uid: "bd0000002" }] };
  const all = setup({ elements: els, selection: ["a", "b"], pick: ["bd0000002"], pd: makePd([], { boardsWith: (uid) => (uid === "pgfound01" || uid === "abcdefghi" ? [{ uid: "bd0000002" }] : []) }) });
  await all.rows.sendToBoard.run({});
  assert.deepEqual(all.calls, []);
  assert.equal(all.toasts[0], "Already on Ideas · Home");
  const calls = [];
  const some = setup({ elements: els, selection: ["a", "b"], pick: ["bd0000002"], pd: makePd(calls, { boardsWith: (uid) => onBoard[uid] ?? [{ uid: "bd0000001" }] }) });
  await some.rows.sendToBoard.run({});
  assert.deepEqual(calls[0][2].map((c) => c.text), ["[[One]]"]);
  assert.equal(some.toasts[0], "Added 1 card to Ideas · Home, 1 already there");
});

test("send selection: boardsWith missing or throwing sends everything", async () => {
  const els = [rect("a", { link: "[[One]]" })];
  const missing = makePd([], {});
  delete missing.boardsWith;
  const m = setup({ elements: els, selection: ["a"], pick: ["bd0000002"], pd: missing });
  await m.rows.sendToBoard.run({});
  assert.equal(m.toasts[0], "Added 1 card to Ideas · Home");
  const t = setup({ elements: els, selection: ["a"], pick: ["bd0000002"], pd: makePd([], { boardsWith: () => { throw new Error("x"); } }) });
  await t.rows.sendToBoard.run({});
  assert.equal(t.toasts[0], "Added 1 card to Ideas · Home");
});

test("send selection: a ref whose uid cannot be resolved is kept", async () => {
  const els = [rect("a", { link: "[[One]]" })];
  const s = setup({ elements: els, selection: ["a"], pick: ["bd0000002"], host: { blockInfo: () => ({}), pageUidByTitle: () => null }, pd: makePd([], { boardsWith: () => [{ uid: "bd0000002" }] }) });
  await s.rows.sendToBoard.run({});
  assert.equal(s.toasts[0], "Added 1 card to Ideas · Home");
});

test("send selection: more than 45 refs go in batches", async () => {
  const els = Array.from({ length: 50 }, (_, i) => rect(`r${i}`, { link: `[[P${i}]]` }));
  const s = setup({ elements: els, selection: els.map((e) => e.id), pick: ["bd0000001"] });
  await s.rows.sendToBoard.run({});
  assert.deepEqual(s.calls.map((c) => c[2].length), [45, 5]);
  assert.equal(s.toasts[0], "Added 50 cards to Plan · Work");
});

test("send selection: an API error becomes a toast", async () => {
  const pd = makePd([], { addCards: async () => { throw new Error("Not a Plexus board"); } });
  const s = setup({ elements: [rect("a", { link: "[[P]]" })], selection: ["a"], pick: ["bd0000001"], pd });
  const warn = console.warn;
  console.warn = () => {};
  try { await s.rows.sendToBoard.run({}); } finally { console.warn = warn; }
  assert.match(s.toasts[0], /Not a Plexus board/);
});

test("send frame: needs a frame, then adds a section, cards in it and connectors", async () => {
  const frame = { ...baseElement("f", "frame", 0, 0, 300, 300), name: "Stage one" };
  const a = rect("a", { link: "[[One]]", frameId: "f" });
  const b = rect("b", { link: "[[Two]]", frameId: "f" });
  const out = rect("o", { link: "[[Out]]" });
  const arrow = { ...baseElement("ar", "arrow", 0, 0, 10, 10), points: [[0, 0], [10, 10]], startBinding: { elementId: "a" }, endBinding: { elementId: "b" }, endArrowhead: "arrow", frameId: "f" };
  const none = setup({ elements: [a], selection: ["a"] });
  await none.rows.sendFrameToBoard.run({});
  assert.equal(none.toasts[0], "Select a frame first");
  const s = setup({ elements: [frame, a, b, out, arrow], selection: ["f"], pick: ["bd0000001"] });
  await s.rows.sendFrameToBoard.run({});
  assert.deepEqual(s.calls.map((c) => c[0]), ["addSection", "addCards", "connect"]);
  assert.deepEqual(s.calls[0][2], { title: "Stage one" });
  assert.deepEqual(s.calls[1][2].map((c) => c.text), ["[[One]]", "[[Two]]"]);
  assert.deepEqual(s.calls[1][3], { section: "sec000001" });
  assert.deepEqual(s.calls[2][2], [{ from: "card0", to: "card1", direction: "one" }]);
  assert.equal(s.toasts[0], "Added 2 cards and 1 link to Plan · Work");
});

test("send frame: empty frame and cancelled pick write nothing", async () => {
  const frame = { ...baseElement("f", "frame", 0, 0, 300, 300), name: "F" };
  const a = rect("a", { link: "[[One]]", frameId: "f" });
  const empty = setup({ elements: [frame], selection: ["f"] });
  await empty.rows.sendFrameToBoard.run({});
  assert.equal(empty.toasts[0], "Nothing with a Roam link in this frame");
  const cancelled = setup({ elements: [frame, a], selection: ["f"], pick: [] });
  await cancelled.rows.sendFrameToBoard.run({});
  assert.deepEqual(cancelled.calls, []);
});

test("send frame: missing addSection capability stops before the pick", async () => {
  const frame = { ...baseElement("f", "frame", 0, 0, 300, 300), name: "F" };
  const a = rect("a", { link: "[[One]]", frameId: "f" });
  const pd = makePd([], { capabilities: ["listBoards", "addCards"] });
  const s = setup({ elements: [frame, a], selection: ["f"], pd });
  await s.rows.sendFrameToBoard.run({});
  assert.deepEqual(s.picks, []);
  assert.match(s.toasts[0], /needs addSection/);
});

test("show on board: no ref, none, one and several hits", async () => {
  const [anchor] = makeEmbedAnchor({ ref: "((abcdefghi))", label: "x" });
  const noRef = setup({ elements: [rect("a")], selection: ["a"] });
  await noRef.rows.showOnBoard.run({});
  assert.equal(noRef.toasts[0], "Select a shape with a Roam link first");

  const none = setup({ elements: [anchor], selection: [anchor.id] });
  await none.rows.showOnBoard.run({});
  assert.equal(none.toasts[0], "Not on any board");

  const calls = [];
  const many = setup({ elements: [anchor], selection: [anchor.id], pick: ["bd0000002"], pd: makePd(calls, { boardsWith: () => BOARDS.map((b) => ({ uid: b.uid, title: b.title })) }) });
  await many.rows.showOnBoard.run({});
  assert.equal(many.picks.length, 1);
  assert.deepEqual(calls[0], ["open", "bd0000002", undefined]);

  const calls2 = [];
  const seen = [];
  const single = setup({ elements: [anchor], selection: [anchor.id], pd: makePd(calls2, { boardsWith: (uid) => { seen.push(uid); return [{ uid: "bd0000001", title: "Plan", card: "cardx0001" }]; } }) });
  await single.rows.showOnBoard.run({});
  assert.deepEqual(single.picks, []);
  assert.deepEqual(seen, ["abcdefghi"]);
  assert.deepEqual(calls2[0], ["open", "bd0000001", { card: "cardx0001" }]);
});

test("show on board: a page ref resolves through the host and a cancelled pick opens nothing", async () => {
  const calls = [];
  const el = rect("a", { link: "[[Some Page]]" });
  const seen = [];
  const s = setup({ elements: [el], selection: ["a"], pick: [], pd: makePd(calls, { boardsWith: (uid) => { seen.push(uid); return BOARDS; } }) });
  await s.rows.showOnBoard.run({});
  assert.deepEqual(seen, ["pgfound01"]);
  assert.deepEqual(calls, []);
  const lost = setup({ elements: [el], selection: ["a"], host: { pageUidByTitle: () => null } });
  await lost.rows.showOnBoard.run({});
  assert.equal(lost.toasts[0], "Could not find that page");
});

test("embed card: pick board, pick card, one insert of an anchor at the viewport centre", async () => {
  const cards = [{ uid: "cardx0001", kind: "block", title: "First card", rect: { x: 0, y: 0, w: 1, h: 1 } }];
  const s = setup({ pick: ["bd0000001", "cardx0001"], pd: makePd([], { cardsOf: () => cards }) });
  await s.rows.embedFromBoard.run({});
  assert.equal(s.writes.length, 1);
  assert.equal(s.writes[0].label, "Embed card from board");
  const [anchor] = s.writes[0].els;
  assert.equal(anchor.customData.plexus.embed, "((cardx0001))");
  assert.equal(anchor.x + anchor.width / 2, 500);
  assert.equal(anchor.y + anchor.height / 2, 300);
});

test("embed card: empty board, cancelled board pick and cancelled card pick write nothing", async () => {
  const empty = setup({ pick: ["bd0000001"] });
  await empty.rows.embedFromBoard.run({});
  assert.equal(empty.toasts[0], "This board has no cards");
  const c1 = setup({ pick: [] });
  await c1.rows.embedFromBoard.run({});
  assert.deepEqual(c1.writes, []);
  const cards = [{ uid: "cardx0001", title: "A", rect: { x: 0, y: 0, w: 1, h: 1 } }];
  const c2 = setup({ pick: ["bd0000001"], pd: makePd([], { cardsOf: () => cards }) });
  await c2.rows.embedFromBoard.run({});
  assert.deepEqual(c2.writes, []);
});

test("embed card: the card list is capped at 200", async () => {
  const cards = Array.from({ length: 250 }, (_, i) => ({ uid: `c${i}`, title: `Card ${i}`, rect: { x: 0, y: 0, w: 1, h: 1 } }));
  const s = setup({ pick: ["bd0000001"], pd: makePd([], { cardsOf: () => cards }) });
  await s.rows.embedFromBoard.run({});
  assert.equal(s.picks[1].items.length, 200);
});

test("board to drawing: one insert, centred, linked rectangles; a long board says how many were left out", async () => {
  const cards = Array.from({ length: 152 }, (_, i) => ({ uid: `c${String(i).padStart(8, "0")}`, kind: "block", title: `Card ${i}`, rect: { x: (i % 12) * 500, y: Math.floor(i / 12) * 300, w: 400, h: 200 } }));
  const s = setup({ pick: ["bd0000001"], pd: makePd([], { cardsOf: () => cards }) });
  await s.rows.boardToDrawing.run({});
  assert.equal(s.writes.length, 1);
  const rects = s.writes[0].els.filter((e) => e.type === "rectangle");
  assert.equal(rects.length, 150);
  assert.match(rects[0].link, /^\(\(c\d{8}\)\)$/);
  const xs = rects.flatMap((r) => [r.x, r.x + r.width]);
  assert.ok(Math.max(...xs) - Math.min(...xs) <= 1600 + 1e-6);
  assert.ok(s.writes[0].els.every((e) => Number.isFinite(e.x) && Number.isFinite(e.y)));
  assert.equal(s.toasts.at(-1), "Drew 150 cards, 2 left out");
});

test("board to drawing: empty board and cancelled pick write nothing", async () => {
  const empty = setup({ pick: ["bd0000001"] });
  await empty.rows.boardToDrawing.run({});
  assert.equal(empty.toasts[0], "This board has no cards");
  const c = setup({ pick: [] });
  await c.rows.boardToDrawing.run({});
  assert.deepEqual(c.writes, []);
});

test("open board: one board on the page opens directly, none falls back to all boards, cancel opens nothing", async () => {
  const direct = setup();
  await direct.rows.openBoard.run({});
  assert.deepEqual(direct.picks, []);
  assert.deepEqual(direct.calls, [["open", "bd0000001"]]);

  const fallback = setup({ pick: ["bd0000002"], host: { blockInfo: () => ({ pageUid: "pg9" }) } });
  await fallback.rows.openBoard.run({});
  assert.equal(fallback.picks[0].items.length, 2);
  assert.deepEqual(fallback.calls, [["open", "bd0000002"]]);

  const cancel = setup({ pick: [], host: { blockInfo: () => null } });
  await cancel.rows.openBoard.run({});
  assert.deepEqual(cancel.calls, []);

  const noBoards = setup({ pd: makePd([], { listBoards: () => [] }), host: { blockInfo: () => null } });
  await noBoards.rows.openBoard.run({});
  assert.equal(noBoards.toasts[0], "No boards found");
});
