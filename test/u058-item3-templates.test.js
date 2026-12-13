import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createActions } from "../src/actions.js";
import extension, { FLIP_TO_DRAWING_LABEL } from "../src/extension.js";
import {
  BACK_TEMPLATE_CAP, BACK_TEMPLATE_MAX_DEPTH, NOTES_TITLE, parseBackTemplate, safeBlockString, safeTemplateLine, writeBackTemplate,
} from "../src/model/card-tools.js";
import { createSettingsNotifier } from "../src/settings-notify.js";
import { CARD_HOMES, SETTING_IDS, createSettingsPanel, readSettings } from "../src/settings.js";
import { SETTING_FIELDS } from "../src/view/settings-dialog.js";

const BANNED = /vault|frontmatter|\bfiles?\b|\bpanes?\b/i;

// ---- parseBackTemplate: Roam syntax ----

test("template keeps native Roam syntax as typed", () => {
  const rows = parseBackTemplate([
    "{{[[TODO]]}} Review",
    "{{[[DONE]]}} Read",
    "{{[[query]]: {and: [[Reading]] {not: [[Done]]}}}}",
    "Summary:: [[Page]] #tag ((abc123XYZ))",
  ].join("\n"));
  assert.deepEqual(rows.map((r) => r.text), [
    "{{[[TODO]]}} Review",
    "{{[[DONE]]}} Read",
    "{{[[query]]: {and: [[Reading]] {not: [[Done]]}}}}",
    "Summary:: [[Page]] #tag ((abc123XYZ))",
  ]);
  // The old block sanitizer would have broken these; it is still exported unchanged for its other callers.
  assert.equal(safeBlockString("{{[[TODO]]}} x"), "{ {[[TODO]]}} x");
});

test("template drops drawing and Plexus macros and neutralizes an unclosed one", () => {
  assert.equal(safeTemplateLine("{{[[excalidraw]]}}"), "");
  assert.equal(safeTemplateLine("{{excalidraw}}"), "");
  assert.equal(safeTemplateLine("{{ [[Excalidraw]] }}"), "");
  assert.equal(safeTemplateLine("Sketch {{[[plexus-region]]: abc}} here"), "Sketch  here");
  assert.equal(safeTemplateLine("{{plexus-crop: x}} tail"), "tail");
  assert.equal(safeTemplateLine("{{[[excalidraw]]: {nested}}}"), "{ {[[excalidraw]]: {nested}}}");
  assert.equal(safeTemplateLine("{{[[TODO]]}} {{[[excalidraw]]}}"), "{{[[TODO]]}}");
  const rows = parseBackTemplate("{{[[excalidraw]]}}\nKeep::\n{{excalidraw}}");
  assert.deepEqual(rows, [{ text: "Keep::", depth: 0 }]);
});

// ---- parseBackTemplate: lines and indentation ----

test("template lines: escapes, CRLF, CR, BOM and blank lines", () => {
  assert.deepEqual(parseBackTemplate(""), []);
  assert.deepEqual(parseBackTemplate(null), []);
  assert.deepEqual(parseBackTemplate("   \n\t\n"), []);
  assert.deepEqual(parseBackTemplate("Summary::\\nSource::\\nRelated::").map((r) => r.text), ["Summary::", "Source::", "Related::"]);
  assert.deepEqual(parseBackTemplate("\uFEFFA\r\nB\rC\n\n\nD").map((r) => r.text), ["A", "B", "C", "D"]);
  assert.deepEqual(parseBackTemplate("\n\nFirst\n  Kid"), [{ text: "First", depth: 0 }, { text: "Kid", depth: 1 }]);
});

test("template depth: spaces, tabs, literal \\t, common margin, jumps and the depth cap", () => {
  assert.deepEqual(parseBackTemplate("A\n  B\n    C\n  D\nE").map((r) => r.depth), [0, 1, 2, 1, 0]);
  assert.deepEqual(parseBackTemplate("A\n\tB\n\t\tC").map((r) => r.depth), [0, 1, 2]);
  assert.deepEqual(parseBackTemplate("A\\n\\tB\\n\\t\\tC").map((r) => [r.text, r.depth]), [["A", 0], ["B", 1], ["C", 2]]);
  assert.deepEqual(parseBackTemplate("A\n \tB").map((r) => r.depth), [0, 1]);
  // A literal \t in the middle of a line is text, not indentation.
  assert.deepEqual(parseBackTemplate("Path:: C:\\temp"), [{ text: "Path:: C:\\temp", depth: 0 }]);
  // A jump from depth 0 straight to 3 lands one level down.
  assert.deepEqual(parseBackTemplate("A\n      Deep\n      Deeper").map((r) => r.depth), [0, 1, 1]);
  // A space typed after a "\n" escape is not an indent.
  assert.deepEqual(parseBackTemplate("Summary::\\n Source::\\n Related::").map((r) => r.depth), [0, 0, 0]);
  // Coming back out lands on the nearest open level.
  assert.deepEqual(parseBackTemplate("A\n    B\n      C\n  D").map((r) => r.depth), [0, 1, 2, 1]);
  assert.deepEqual(parseBackTemplate("    A\nB\n  C").map((r) => r.depth), [0, 0, 1]);
  // The first line is always top level, however far it is indented.
  assert.deepEqual(parseBackTemplate("      Only").map((r) => r.depth), [0]);
  // A margin shared by every line is ignored.
  assert.deepEqual(parseBackTemplate("    A\n      B\n    C").map((r) => r.depth), [0, 1, 0]);
  const deep = Array.from({ length: 8 }, (_, i) => `${"  ".repeat(i)}L${i}`).join("\n");
  assert.equal(Math.max(...parseBackTemplate(deep).map((r) => r.depth)), BACK_TEMPLATE_MAX_DEPTH);
});

test("template cap: default and custom", () => {
  const many = Array.from({ length: 50 }, (_, i) => `L${i}`).join("\n");
  assert.equal(parseBackTemplate(many).length, BACK_TEMPLATE_CAP);
  assert.equal(parseBackTemplate(many, 3).length, 3);
  assert.equal(parseBackTemplate(many, 0).length, BACK_TEMPLATE_CAP);
});

// ---- writeBackTemplate ----

function store() {
  const map = new Map();
  let seq = 0;
  const calls = [];
  const createBlock = async ({ parentUid, string }) => {
    calls.push({ parentUid, string });
    const uid = `b${++seq}`;
    map.set(uid, { parentUid, string });
    return uid;
  };
  const kids = (uid) => [...map.entries()].filter(([, b]) => b.parentUid === uid).map(([u, b]) => ({ uid: u, string: b.string }));
  return { map, calls, createBlock, kids };
}

test("writeBackTemplate builds the outline in order", async () => {
  const s = store();
  const uids = await writeBackTemplate(s.createBlock, "root", "A\n  A1\n    A1a\n  A2\nB");
  assert.equal(uids.length, 5);
  assert.deepEqual(s.kids("root").map((k) => k.string), ["A", "B"]);
  const a = s.kids("root")[0].uid;
  assert.deepEqual(s.kids(a).map((k) => k.string), ["A1", "A2"]);
  assert.deepEqual(s.kids(s.kids(a)[0].uid).map((k) => k.string), ["A1a"]);
  assert.ok(s.calls.every((c) => typeof c.string === "string"));
});

test("writeBackTemplate skips a failed row with its children and never throws", async () => {
  const s = store();
  const flaky = async (args) => {
    if (args.string === "Bad") throw new Error("write refused");
    if (args.string === "Null") return null;
    return s.createBlock(args);
  };
  const uids = await writeBackTemplate(flaky, "root", "Bad\n  Orphan\n    Orphan2\nGood\n  Kid\nNull\n  Lost\nLast");
  assert.deepEqual([...s.map.values()].map((b) => b.string), ["Good", "Kid", "Last"]);
  assert.equal(uids.length, 3);
  assert.deepEqual(s.kids("root").map((k) => k.string), ["Good", "Last"]);
  // Nothing went under the root that belonged under a failed row.
  assert.ok(![...s.map.values()].some((b) => /Orphan|Lost/.test(b.string)));
});

test("writeBackTemplate guards its inputs and normalizes row arrays", async () => {
  const s = store();
  assert.deepEqual(await writeBackTemplate(null, "root", "A"), []);
  assert.deepEqual(await writeBackTemplate(s.createBlock, "", "A"), []);
  assert.deepEqual(await writeBackTemplate(s.createBlock, "root", ""), []);
  assert.deepEqual(await writeBackTemplate(s.createBlock, "root", []), []);
  assert.equal(s.calls.length, 0);
  const uids = await writeBackTemplate(s.createBlock, "root", [
    { text: "A", depth: 0 }, { text: "  ", depth: 0 }, null, { text: "Jump", depth: 3 }, { text: "Back", depth: "x" },
  ]);
  assert.equal(uids.length, 3);
  assert.deepEqual(s.kids("root").map((k) => k.string), ["A", "Back"]);
  assert.deepEqual(s.kids(s.kids("root")[0].uid).map((k) => k.string), ["Jump"]);
  const t = store();
  await writeBackTemplate(t.createBlock, "root", Array.from({ length: 30 }, (_, i) => ({ text: `R${i}`, depth: 0 })), 4);
  assert.equal(t.calls.length, 4);
});

// ---- settings ----

test("settings: card back template and card home in both settings surfaces", () => {
  assert.equal(SETTING_IDS.cardBackTemplate, "card-back-template");
  assert.deepEqual(CARD_HOMES, ["drawing", "notes", "page", "daily"]);
  const get = (vals) => ({ settings: { get: (id) => vals[id] } });
  assert.equal(readSettings(get({})).cardBackTemplate, "");
  assert.equal(readSettings(get({ "card-back-template": 7 })).cardBackTemplate, "");
  assert.equal(readSettings(get({ "card-back-template": "x".repeat(5000) })).cardBackTemplate.length, 1000);
  assert.equal(readSettings(get({ "card-home": "notes" })).cardHome, "notes");

  const calls = [];
  const panel = createSettingsPanel({ onChange: () => calls.push(1) }).settings;
  const byId = (id) => panel.find((x) => x.id === id);
  assert.deepEqual(byId("card-home").action.items, CARD_HOMES);
  assert.match(byId("card-home").description, /notes: under the drawing's Notes block/);
  assert.equal(byId("card-back-template").action.type, "input");
  assert.match(byId("card-back-template").description, /\{\{\[\[TODO\]\]\}\} is kept/);
  // Changing what a drawing back shows or the chip attribute in the Depot panel refreshes the open drawing.
  for (const id of ["flip-back", "card-attribute"]) {
    assert.equal(typeof byId(id).action.onChange, "function", id);
    byId(id).action.onChange();
  }
  assert.equal(calls.length, 2);

  const field = SETTING_FIELDS.find((f) => f.id === "card-back-template");
  assert.equal(field.type, "freetext");
  assert.ok(field.help.length <= 80);
  assert.ok(!BANNED.test(field.help));
  const home = SETTING_FIELDS.find((f) => f.id === "card-home");
  assert.deepEqual(home.options.map(([v]) => v), CARD_HOMES);
  for (const f of SETTING_FIELDS) {
    assert.ok(String(f.help ?? "").length <= 80, f.id);
    assert.ok(!BANNED.test(String(f.help ?? "")), f.id);
  }
});

test("settings notifier reports flip back and card attribute changes by key", () => {
  let state = { flipBack: "Notes block", cardAttribute: "", cardBackTemplate: "" };
  const heard = [];
  const changed = createSettingsNotifier({ read: () => state, notify: (key, value) => heard.push([key, value]) });
  state = { ...state, flipBack: "All children of the drawing block", cardAttribute: "Status" };
  assert.deepEqual(changed().sort(), ["cardAttribute", "flipBack"]);
  assert.deepEqual(heard.sort(), [["cardAttribute", "Status"], ["flipBack", "All children of the drawing block"]]);
  assert.deepEqual(changed(), []);
});

// ---- newNoteCard with cardHome "notes" ----

function notesWorld(over = {}) {
  const blocks = new Map(Object.entries(over.blocks ?? { drw000001: { string: "{{[[excalidraw]]}}", children: [] } }));
  let seq = 0;
  const locks = [];
  const deleted = [];
  const toasts = [];
  const pullBlock = (uid) => {
    const b = blocks.get(uid);
    if (!b) return null;
    return { uid, string: b.string, children: b.children.map((c) => ({ uid: c, string: blocks.get(c)?.string ?? "" })) };
  };
  const createBlock = over.createBlock ?? (async ({ parentUid, string }) => {
    const uid = `new${String(++seq).padStart(6, "0")}`;
    blocks.set(uid, { string, children: [] });
    blocks.get(parentUid)?.children.push(uid);
    return uid;
  });
  const deleteBlock = async (uid) => {
    deleted.push(uid);
    blocks.delete(uid);
    for (const b of blocks.values()) b.children = b.children.filter((c) => c !== uid);
    return true;
  };
  let scene = [];
  const app = { state: {}, getSceneElementsIncludingDeleted: () => scene };
  let leave = null;
  const actions = createActions({
    host: { graphName: () => "g", pullBlock, createBlock: (a) => createBlock(a, blocks), deleteBlock, blockInfo: () => null },
    native: { activeEditor: () => ({ app, drawingUid: "drw000001" }), selectedElementIds: () => [] },
    guard: { guardedWrite: (_app, { next }) => { scene = next(scene); return true; } },
    getEmbedOverlay: () => ({ editState: () => "idle", hasPortal: () => true, edit: async (_id, o) => { leave = o.onLeave; } }),
    getSettings: () => ({ cardHome: "notes" }),
    toaster: { show: (m) => toasts.push(m) },
    withLockFn: async (name, fn) => { locks.push(name); return over.lock ? over.lock(name, fn) : { acquired: true, value: await fn() }; },
    cache: {}, cold: {}, spotlight() {}, api: {}, doc: {},
  });
  return { actions, blocks, pullBlock, locks, deleted, toasts, leave: () => leave, scene: () => scene };
}

test("cardHome notes makes Notes once under the drawing lock and puts the card inside it", async () => {
  const w = notesWorld();
  const first = await w.actions.newNoteCard({ x: 0, y: 0 });
  assert.ok(first);
  assert.deepEqual(w.locks, ["plexus:g:drw000001"]);
  const notes = w.pullBlock("drw000001").children.filter((c) => c.string === NOTES_TITLE);
  assert.equal(notes.length, 1);
  assert.deepEqual(w.pullBlock(notes[0].uid).children.map((c) => c.uid), [first]);
  assert.ok(w.scene().length > 0);

  const second = await w.actions.newNoteCard({ x: 10, y: 10 });
  assert.ok(second && second !== first);
  assert.equal(w.pullBlock("drw000001").children.filter((c) => c.string === NOTES_TITLE).length, 1);
  assert.deepEqual(w.pullBlock(notes[0].uid).children.map((c) => c.uid), [first, second]);
});

test("cardHome notes reuses an existing Notes block and discard removes only the empty card", async () => {
  const w = notesWorld({
    blocks: {
      drw000001: { string: "{{[[excalidraw]]}}", children: ["notes0001"] },
      notes0001: { string: "Notes", children: ["keep00001"] },
      keep00001: { string: "Existing note", children: [] },
    },
  });
  const uid = await w.actions.newNoteCard({ x: 0, y: 0 });
  assert.deepEqual(w.pullBlock("notes0001").children.map((c) => c.uid), ["keep00001", uid]);
  assert.equal(await w.leave()({ trigger: "escape" }), true);
  assert.deepEqual(w.deleted, [uid]);
  assert.ok(w.pullBlock("notes0001"));
  assert.deepEqual(w.pullBlock("notes0001").children.map((c) => c.uid), ["keep00001"]);
  assert.equal(await w.actions.discardIfUntouched("notes0001"), false);
  assert.equal(await w.actions.discardIfUntouched("keep00001"), false);
  assert.deepEqual(w.deleted, [uid]);
});

test("cardHome notes: a typed card is kept; lock or write failures make nothing and say so", async () => {
  const typed = notesWorld();
  const uid = await typed.actions.newNoteCard();
  typed.blocks.get(uid).string = "typed";
  assert.equal(await typed.leave()({ trigger: "escape" }), false);
  assert.deepEqual(typed.deleted, []);

  const busy = notesWorld({ lock: async () => ({ acquired: false, value: undefined }) });
  assert.equal(await busy.actions.newNoteCard(), null);
  assert.deepEqual(busy.toasts, ["Could not create the note"]);
  assert.deepEqual(busy.pullBlock("drw000001").children, []);

  const noNotes = notesWorld({ createBlock: async () => null });
  assert.equal(await noNotes.actions.newNoteCard(), null);
  assert.deepEqual(noNotes.toasts, ["Could not create the note"]);
  assert.deepEqual(noNotes.scene(), []);

  const throws = notesWorld({ createBlock: async () => { throw new Error("permission_denied"); } });
  assert.equal(await throws.actions.newNoteCard(), null);
  assert.deepEqual(throws.toasts, ["Could not create the note"]);

});

// ---- Roam command palette ----

function fakeExtensionApi() {
  const values = new Map();
  const added = new Map();
  const removed = [];
  return {
    added,
    removed,
    settings: {
      canSet: true,
      get: (key) => values.get(key) ?? null,
      set: async (key, value) => { values.set(key, value); return null; },
      panel: { create: async () => null },
    },
    ui: {
      commandPalette: {
        addCommand: async (config) => { added.set(config.label, config); return null; },
        removeCommand: async ({ label }) => { removed.push(label); return null; },
      },
    },
  };
}

test("Roam's command palette offers Flip note to drawing and drops it on unload", async () => {
  assert.equal(FLIP_TO_DRAWING_LABEL, "Plexus: Flip note to drawing");
  const api = fakeExtensionApi();
  const cleanup = await extension.onload({ extensionAPI: api, extension: { version: "t" } });
  try {
    assert.ok(api.added.has(FLIP_TO_DRAWING_LABEL));
    assert.equal(typeof api.added.get(FLIP_TO_DRAWING_LABEL).callback, "function");
  } finally {
    await cleanup();
    await extension.onunload();
  }
  assert.ok(api.removed.includes(FLIP_TO_DRAWING_LABEL));
});

test("the palette entry runs the flip pack command, and flip settings refresh the open drawing", () => {
  const source = readFileSync(new URL("../src/extension.js", import.meta.url), "utf8");
  assert.match(source, /label: FLIP_TO_DRAWING_LABEL, callback: \(\) => \{ void runPackCommand\("pack\.flip\.flip-to-drawing"\); \}/);
  assert.match(source, /const FLIP_REFRESH_KEYS = new Set\(\["flipBack", "cardAttribute"\]\)/);
  assert.match(source, /packEnv\.onSettingChange\(\(key\) => \{[\s\S]{0,200}FLIP_REFRESH_KEYS\.has\(key\)[\s\S]{0,120}flipRefresh\(\)/);
  const flipSource = readFileSync(new URL("../src/packs/flip.js", import.meta.url), "utf8");
  assert.match(flipSource, /id: "flip-to-drawing"/);
  assert.match(readFileSync(new URL("../src/packs/flip.js", import.meta.url), "utf8"), /export const id = "flip"/);
});
