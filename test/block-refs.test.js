import assert from "node:assert/strict";
import test from "node:test";

import { baseElement } from "../src/model/embeds.js";
import { NESTED_MARK, WORDS_MAX, apiPull, blockWords, createWordCache, dropComponents } from "../src/model/block-words.js";
import {
  RAW_KEY, REFS_KEY, bracketPatches, hiddenRefs, hideLinks, isHidden, rawLines, rawText, toDisplay, wrappedToRaw,
} from "../src/model/raw-text.js";
import { carrierRefs, carrierText, drawingCarrierRefs, isDrawingBlock, withRefCarrier } from "../src/model/ref-carrier.js";
import { linkRef, markedElements } from "../src/model/link-marks.js";
import { hitToken } from "../src/view/text-links.js";
import {
  BRACKETS_LABEL, EDITOR_SELECTOR, WATCH_CAP, installLinkBrackets, keepRefCarrier, sceneBlockUids, wordsFor,
} from "../src/view/link-brackets.js";
import { refreshTransclusions } from "../src/model/nesting.js";
import { budget } from "./helpers-bench.js";

const measure = (s, f) => String(s).length * f * 0.5;
const text = (id, body, extra = {}) => ({ ...baseElement(id, "text", 0, 0, 100, 25), text: body, originalText: body, fontSize: 20, lineHeight: 1.25, ...extra });
const UID = "wjvgeeebD";
const OTHER = "otherBlk1";
const lookup = (map) => (uid) => (Object.hasOwn(map, uid) ? map[uid] : null);

// ---- block words ----

test("blockWords reduces markup to plain words the way a Roam block ref reads", () => {
  assert.equal(blockWords("**bold** and __it__ ^^hi^^ ~~gone~~ `code`"), "bold and it hi gone code");
  assert.equal(blockWords("see [[Plan]] and #[[Two words]] #tag"), "see [[Plan]] and #[[Two words]] #tag");
  assert.equal(blockWords("see [[Plan]] and #[[Two words]] #tag", { brackets: "hide" }), "see Plan and #Two words #tag");
  assert.equal(blockWords("{{[[TODO]]}} buy milk {{embed: ((abcdefghi))}}"), "buy milk");
  assert.equal(blockWords("Status:: Active"), "Status:: Active", "an attribute stays as written");
  assert.equal(blockWords("[label]([[Page]]) and [site](https://example.com/x) and ![alt](https://x.io/a.png)"), "label and site and alt");
  assert.equal(blockWords("[alias](((abcdefghi)))"), "alias");
  assert.equal(blockWords(""), "");
  assert.equal(blockWords(null), "");
  assert.equal(blockWords("line one\n  line two  "), "line one\nline two");
  assert.equal(blockWords("x".repeat(WORDS_MAX + 50)).length, WORDS_MAX);
  assert.equal(dropComponents("a {{b {{c}} d}} e {{open"), "a  e {{open");
});

test("a nested ref shows its words one level deep, then …; a missing nested ref stays raw", () => {
  const map = { aaaaaaaa1: "A says ((bbbbbbbb1))", bbbbbbbb1: "B says ((cccccccc1))", cccccccc1: "C" };
  assert.equal(blockWords(map.aaaaaaaa1, { lookup: lookup(map) }), "A says B says …");
  assert.equal(blockWords("see ((missing01))", { lookup: lookup(map) }), "see ((missing01))");
  assert.equal(blockWords("see ((bbbbbbbb1))"), "see ((bbbbbbbb1))", "no lookup: the ref stays");
});

test("the word cache pulls once per block, refreshes on a newer edit time and on a nested change", () => {
  const db = { [UID]: { string: "Hello ((otherBlk1))", time: 1 }, [OTHER]: { string: "**world**", time: 1 } };
  let pulls = 0;
  const cache = createWordCache({ pull: (uid) => { pulls++; return db[uid] ?? null; } });
  assert.equal(cache.words(UID, "show"), "Hello world");
  assert.equal(cache.words(UID, "show"), "Hello world");
  assert.equal(pulls, 2, "one pull per block");
  assert.deepEqual(cache.depsOf(UID), [OTHER]);
  assert.equal(cache.set(OTHER, { ":block/string": "**world**", ":edit/time": 1 }), false, "same string and time: no change");
  assert.equal(cache.set(OTHER, { ":block/string": "there", ":edit/time": 2 }), true);
  assert.equal(cache.words(UID, "show"), "Hello there", "the nested change reaches the outer words");
  assert.equal(cache.set(UID, null), true);
  assert.equal(cache.words(UID, "show"), null, "a deleted block has no words");
  assert.equal(cache.words("nothere01", "show"), null);
  const api = { data: { pull: (p, [, uid]) => (uid === UID ? { ":block/string": "x", ":edit/time": 5 } : null) } };
  assert.deepEqual(apiPull(api)(UID), { string: "x", time: 5 });
  assert.equal(apiPull(api)("nothere01"), null);
});

// ---- display text and raw text ----

test("block refs anywhere in a text show the words; a missing uid stays raw; the map points into the ref", () => {
  const words = lookup({ [UID]: "Block words", [OTHER]: "Two" });
  const src = `test ((${UID})) and ((${OTHER})) ((missing01))`;
  const { text: t, toRaw } = hideLinks(src, { hide: false, words });
  assert.equal(t, "test Block words and Two ((missing01))");
  assert.equal(toRaw.length, t.length + 1);
  for (let i = 5; i < 16; i++) assert.equal(toRaw[i], 5, "every letter of the words maps to the start of the ref");
  assert.equal(toRaw[16], 5 + `((${UID}))`.length, "the letter after maps after the ref");
  assert.equal(toRaw[t.length], src.length);
  const both = hideLinks(`[[A]] ((${UID}))`, { hide: true, words });
  assert.equal(both.text, "A Block words");
  const alias = hideLinks(`[x](((${UID})))`, { hide: true, words });
  assert.equal(alias.text, `[x](((${UID})))`, "an aliased ref stays as written");
});

test("an element shows block words in both modes, rawText reads the ref, and a rewrite elsewhere wins", () => {
  const words = lookup({ [UID]: "Block words" });
  const el = text("t", `test ((${UID}))`);
  for (const mode of ["show", "hide"]) {
    const shown = { ...el, ...toDisplay(el, { mode, measure, words }) };
    assert.equal(shown.text, "test Block words", mode);
    assert.equal(shown.customData[RAW_KEY], `test ((${UID}))`);
    assert.deepEqual(shown.customData[REFS_KEY], { [UID]: "Block words" });
    assert.equal(rawText(shown), `test ((${UID}))`);
    assert.equal(isHidden(shown), true);
    assert.equal(toDisplay(shown, { mode, measure, words }), null, "already current");
    assert.equal(toDisplay(shown, { mode, measure }), null, "no lookup: the stored words are kept");
    const rewritten = { ...shown, text: "something else", originalText: "something else" };
    assert.equal(rawText(rewritten), "something else");
  }
  const missing = text("m", "see ((missing01))");
  assert.equal(toDisplay(missing, { mode: "show", measure, words }), null, "a missing uid shows the raw ref, never blank");
  const shown = { ...el, ...toDisplay(el, { mode: "show", measure, words }) };
  const gone = toDisplay(shown, { mode: "show", measure, words: () => null });
  assert.equal(gone.text, `test ((${UID}))`, "a block deleted later puts the raw ref back");
  assert.equal(Object.hasOwn(gone.customData ?? {}, RAW_KEY), false);
  const changed = toDisplay(shown, { mode: "show", measure, words: lookup({ [UID]: "New words" }) });
  assert.equal(changed.text, "test New words");
  assert.deepEqual(changed.customData[REFS_KEY], { [UID]: "New words" });
});

test("show mode keeps block words while [[Page]] keeps its brackets; hide mode drops them", () => {
  const words = lookup({ [UID]: "B" });
  const el = text("t", `[[P]] ((${UID}))`);
  const show = bracketPatches([el], "show", { measure, words }).get("t");
  assert.equal(show.text, "[[P]] B");
  assert.equal(rawText(show), `[[P]] ((${UID}))`);
  const hide = bracketPatches([show], "hide", { measure, words }).get("t");
  assert.equal(hide.text, "P B");
  assert.equal(rawText(hide), `[[P]] ((${UID}))`);
  assert.equal(bracketPatches([hide], "hide", { measure, words }).size, 0);
  const back = bracketPatches([hide], "show", { measure }).get("t");
  assert.equal(back.text, "[[P]] B", "show without a lookup keeps the stored block words");
});

test("bound text in a shape, an arrow label and a sticky note show the words and wrap to the container", () => {
  const words = lookup({ [UID]: "a fairly long block of words to wrap" });
  const box = { ...baseElement("box", "rectangle", 0, 0, 130, 120), boundElements: [{ id: "t", type: "text" }] };
  const raw = `see ((${UID})) here`;
  const el = text("t", raw, { containerId: "box" });
  const h = bracketPatches([box, el], "show", { measure, words }).get("t");
  assert.equal(h.originalText, "see a fairly long block of words to wrap here");
  assert.ok(h.text.includes("\n"));
  for (const line of h.text.split("\n")) assert.ok(measure(line, 20) <= 120, line);
  assert.equal(rawText(h), raw);
  const map = wrappedToRaw(h);
  assert.equal(map.map.length, h.text.length + 1);
  const lines = rawLines(h);
  assert.equal(lines.length, h.text.split("\n").length);
  assert.equal(lines.map((l) => l.raw).join(" ").replace(/\s+/g, " ").trim(), raw, "the ref goes to one line, the raw words survive");
  assert.equal(lines.filter((l) => l.raw.includes(`((${UID}))`)).length, 1);
  const arrow = { ...baseElement("ar", "arrow", 0, 0, 200, 0), points: [[0, 0], [200, 0]], boundElements: [{ id: "lab", type: "text" }] };
  const label = text("lab", `((${UID}))`, { containerId: "ar" });
  const lp = bracketPatches([arrow, label], "show", { measure, words }).get("lab");
  assert.equal(lp.originalText, "a fairly long block of words to wrap");
  assert.ok([lp.x, lp.y, lp.width, lp.height].every(Number.isFinite));
});

test("a click on block words lands on the ref; link marks treat the text as linked", () => {
  const words = lookup({ [UID]: "Block words" });
  const el = text("t", `go ((${UID}))`, { width: 400 });
  const h = { ...el, ...bracketPatches([el], "show", { measure, words }).get("t") };
  const tok = hitToken({ element: h, point: { x: h.x + measure("go Blo", 20), y: h.y + 5 }, measure: (s) => measure(s, 20) });
  assert.equal(tok?.kind, "block");
  assert.equal(tok?.uid, UID);
  assert.equal(hitToken({ element: h, point: { x: h.x + 2, y: h.y + 5 }, measure: (s) => measure(s, 20) }), null, "the plain word is no link");
  assert.deepEqual(linkRef(h), { kind: "block", uid: UID });
  assert.equal(markedElements([h])[0].kind, "block");
});

test("the legacy transclusion agrees with the block-ref pass", () => {
  const el = text("t", `((${UID}))`);
  const next = refreshTransclusions([el], () => "Block words");
  assert.equal(next[0].text, "Block words");
  assert.equal(rawText(next[0]), `((${UID}))`);
  assert.equal(bracketPatches(next, "show", { measure, words: lookup({ [UID]: "Block words" }) }).size, 0);
  assert.equal(refreshTransclusions(next, () => "Block words"), null);
});

// ---- backlinks: the Refs in drawing component ----

const ROAM_TAIL_RE = /(\{\{(\[\[)?excalidraw(\]\])?\}\})\s*(\{\{-: [^}]*\}\})?/;
const roamSave = (string, words) => string.replace(ROAM_TAIL_RE, (all, head) => `${head} {{-: Text elements in drawing: ${words} }}`);

test("hiddenRefs lists the refs the canvas shows as words, and only those", () => {
  const words = lookup({ [UID]: "B" });
  const els = [
    text("a", `test ((${UID})) [[P]]`),
    text("b", "plain ((missing01))"),
    text("c", `again ((${UID}))`),
    text("d", "[[Q]]", { isDeleted: true }),
  ];
  const shown = [...bracketPatches(els, "hide", { measure, words }).values()];
  assert.deepEqual(hiddenRefs(shown), [`((${UID}))`, "[[P]]"]);
  const showMode = [...bracketPatches(els, "show", { measure, words }).values()];
  assert.deepEqual(hiddenRefs(showMode), [`((${UID}))`], "a page shown with brackets is in Roam's own text");
  assert.deepEqual(hiddenRefs(els), []);
  assert.deepEqual(hiddenRefs(null), []);
});

test("drawingCarrierRefs adds the pages named by hidden tags after the refs shown as words, once each", () => {
  const words = lookup({ [UID]: "B" });
  const shown = [...bracketPatches([text("a", `test ((${UID})) [[P]]`)], "hide", { measure, words }).values()];
  const tagged = { ...text("t", "x"), customData: { plexus: { tags: ["#P", "[[Pump room]]", "plain"] } } };
  assert.deepEqual(drawingCarrierRefs([...shown, tagged]), [`((${UID}))`, "[[P]]", "[[Pump room]]"]);
  assert.deepEqual(drawingCarrierRefs([]), []);
  assert.deepEqual(drawingCarrierRefs(null), []);
});

test("the drawing block string Plexus writes carries the refs, survives Roam's save, and goes when empty", () => {
  const roam = "{{[[excalidraw]]}} {{-: Text elements in drawing: test Block words }}";
  const next = withRefCarrier(roam, [`((${UID}))`, "[[Two words]]"]);
  assert.equal(next, `{{[[excalidraw]]}} {{-: Text elements in drawing: test Block words }} {{-: Refs in drawing: ((${UID})) [[Two words]]}}`);
  assert.deepEqual(carrierRefs(next), [`((${UID}))`, "[[Two words]]"]);
  assert.equal(withRefCarrier(next, [`((${UID}))`, "[[Two words]]"]), next, "same refs: same string, no write");
  const saved = roamSave(next, "test Block words edited");
  assert.deepEqual(carrierRefs(saved), [`((${UID}))`, "[[Two words]]"], "Roam rewrites its own component only");
  assert.equal(withRefCarrier(next, []), roam, "nothing to carry: the component goes");
  assert.equal(withRefCarrier(roam, []), roam);
  const changed = withRefCarrier(next, [`((${OTHER}))`]);
  assert.equal((changed.match(/Refs in drawing/g) ?? []).length, 1);
  assert.deepEqual(carrierRefs(changed), [`((${OTHER}))`]);
  assert.equal(withRefCarrier("plain block", [`((${UID}))`]), null);
  assert.equal(withRefCarrier("{{excalidraw}}", [`((${UID}))`]), `{{excalidraw}} {{-: Refs in drawing: ((${UID}))}}`);
  assert.equal(carrierText(["junk", "[[a}b]]", `((${UID}))`, `((${UID}))`]), `{{-: Refs in drawing: ((${UID}))}}`);
  assert.equal(isDrawingBlock("{{[[excalidraw]]}}"), true);
  assert.equal(isDrawingBlock("{{[[diagram]]}}"), false);
});

// ---- the view ----

function fakeBox(value) {
  const box = { value, events: [], setSelectionRange() {}, dispatchEvent(e) { box.events.push(e.type); return true; } };
  return box;
}

function world({ elements = [], settings = {}, blocks = {} } = {}) {
  const frames = [];
  const win = {
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: (n) => { frames[n - 1] = null; },
  };
  const handlers = { change: [], open: [], close: [], setting: [] };
  const pullWatches = new Map();
  let nonce = 1;
  const box = { current: null };
  const editorEl = { querySelector: (sel) => (sel === EDITOR_SELECTOR ? box.current : null) };
  const db = new Map(Object.entries(blocks).map(([uid, string]) => [uid, { string, time: 1 }]));
  const updates = [];
  let pulls = 0;
  const api = {
    data: {
      pull: (pattern, [, uid]) => {
        pulls++;
        const b = db.get(uid);
        return b ? { ":block/string": b.string, ":edit/time": b.time } : null;
      },
      addPullWatch: (pattern, ident, fn) => { pullWatches.set(`${pattern}|${ident}`, fn); },
      removePullWatch: (pattern, ident) => { pullWatches.delete(`${pattern}|${ident}`); },
      block: { update: async ({ block }) => { updates.push(block); const b = db.get(block.uid) ?? { time: 0 }; db.set(block.uid, { string: block.string, time: b.time + 1 }); } },
    },
  };
  const app = {
    state: {},
    list: elements,
    scene: { getSceneNonce: () => nonce },
    getSceneElementsIncludingDeleted: () => app.list,
    onChangeEmitter: { on: (fn) => { handlers.change.push(fn); return () => { handlers.change.splice(handlers.change.indexOf(fn), 1); }; } },
  };
  const cfg = { ...settings };
  const writes = [];
  const w = {
    app, win, handlers, cfg, writes, box, api, db, updates, pullWatches,
    pulls: () => pulls,
    flush() { for (let i = 0; i < 5 && frames.length; i++) { const due = frames.splice(0); for (const f of due) f?.(); } },
    change() { for (const h of [...handlers.change]) h(); w.flush(); },
    edit(list) { app.list = list; nonce += 1; w.change(); },
    open() { for (const h of [...handlers.open]) h({ app, drawingUid: "drawing01", el: editorEl }); w.flush(); },
    close() { for (const h of [...handlers.close]) h({ drawingUid: "drawing01" }); },
    blockChanged(uid, string) {
      const b = db.get(uid);
      db.set(uid, { string, time: (b?.time ?? 0) + 1 });
      for (const [key, fn] of pullWatches) if (key.endsWith(`"${uid}"]`)) fn(null, { ":block/string": string, ":edit/time": db.get(uid).time });
      w.flush();
    },
    find: (id) => app.list.find((e) => e.id === id),
  };
  w.env = {
    win, doc: {}, api,
    settings: () => cfg,
    all: (a) => a.getSceneElementsIncludingDeleted(),
    apply: (ed, label, next, opts = {}) => {
      writes.push({ label, undo: opts.undo });
      app.list = typeof next === "function" ? next(app.list) : next;
      nonce += 1;
      for (const h of [...handlers.change]) h();
      return true;
    },
    onEditorOpen: (fn) => { handlers.open.push(fn); return () => { handlers.open.splice(handlers.open.indexOf(fn), 1); }; },
    onEditorClose: (fn) => { handlers.close.push(fn); return () => { handlers.close.splice(handlers.close.indexOf(fn), 1); }; },
    onSettingChange: (fn) => { handlers.setting.push(fn); return () => { handlers.setting.splice(handlers.setting.indexOf(fn), 1); }; },
  };
  return w;
}

const WATCH_PREFIX = "[:block/string :edit/time]|";

test("opening a drawing shows block words in one write outside undo and watches each referenced block once", () => {
  const w = world({ elements: [text("t", `test ((${UID}))`), text("u", `((${UID})) and ((${OTHER}))`), text("p", "plain")], blocks: { [UID]: "Block **words**", [OTHER]: "Other" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.deepEqual(w.writes, [{ label: BRACKETS_LABEL, undo: false }]);
  assert.equal(w.find("t").text, "test Block words");
  assert.equal(w.find("u").text, "Block words and Other");
  assert.equal(rawText(w.find("t")), `test ((${UID}))`);
  assert.equal([...w.pullWatches.keys()].filter((k) => k.startsWith(WATCH_PREFIX)).length, 2);
  w.change();
  w.edit([...w.app.list]);
  assert.equal(w.writes.length, 1, "nothing changed: no write");
  off();
  assert.equal(w.pullWatches.size, 0);
});

test("a referenced block edited while the drawing is open refreshes once, outside undo; an unchanged block writes nothing", () => {
  const w = world({ elements: [text("t", `test ((${UID}))`), text("u", `((${UID}))`)], blocks: { [UID]: "First" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.equal(w.writes.length, 1);
  w.blockChanged(UID, "Second");
  assert.equal(w.writes.length, 2, "both texts in one write");
  assert.equal(w.writes[1].undo, false);
  assert.equal(w.find("t").text, "test Second");
  assert.equal(w.find("u").text, "Second");
  for (const [key, fn] of w.pullWatches) if (key.startsWith(WATCH_PREFIX)) fn(null, { ":block/string": "Second", ":edit/time": w.db.get(UID).time });
  w.flush();
  assert.equal(w.writes.length, 2, "same string and time: no write");
  w.blockChanged(UID, "");
  assert.equal(w.find("u").text, NESTED_MARK, "an emptied block shows … and stays clickable");
  off();
});

test("a nested ref is watched too, and its change reaches the outer words", () => {
  const w = world({ elements: [text("t", `((${UID}))`)], blocks: { [UID]: `Hi ((${OTHER}))`, [OTHER]: "there" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.equal(w.find("t").text, "Hi there");
  assert.equal([...w.pullWatches.keys()].filter((k) => k.startsWith(WATCH_PREFIX)).length, 2);
  w.blockChanged(OTHER, "you");
  assert.equal(w.find("t").text, "Hi you");
  off();
});

test("editing a block-ref text shows the ref in show mode too; committing a picked ref shows words", () => {
  const w = world({ elements: [text("t", `test ((${UID}))`)], blocks: { [UID]: "Block words", [OTHER]: "Picked" } });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  w.box.current = fakeBox("test Block words");
  w.app.state = { editingTextElement: { id: "t" } };
  w.change();
  assert.equal(w.box.current.value, `test ((${UID}))`);
  w.edit(w.app.list.map((e) => (e.id === "t" ? { ...e, text: `test ((${UID})) ((${OTHER}))`, originalText: `test ((${UID})) ((${OTHER}))`, version: e.version + 1 } : e)));
  assert.equal(w.writes.length, 1, "no write while the text is open");
  w.app.state = { editingTextElement: null };
  w.change();
  assert.equal(w.find("t").text, "test Block words Picked");
  assert.equal(rawText(w.find("t")), `test ((${UID})) ((${OTHER}))`);
  off();
});

test("watches stop at the cap and are all gone on close", () => {
  const els = [];
  const blocks = {};
  for (let i = 0; i < WATCH_CAP + 30; i++) {
    const uid = `blk${String(i).padStart(6, "0")}`;
    blocks[uid] = `Words ${i}`;
    els.push(text(`t${i}`, `((${uid}))`));
  }
  const w = world({ elements: els, blocks });
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.equal(w.pullWatches.size, WATCH_CAP);
  assert.equal(w.find("t229").text, "Words 229", "words still show past the watch cap");
  w.close();
  assert.equal([...w.pullWatches.keys()].filter((k) => k.startsWith(WATCH_PREFIX)).length, 0);
  off();
});

test("no Roam data API: block refs stay as written and nothing is written", () => {
  const w = world({ elements: [text("t", `test ((${UID}))`)] });
  delete w.env.api;
  const off = installLinkBrackets(w.env, { measure });
  w.open();
  assert.equal(w.writes.length, 0);
  assert.equal(w.find("t").text, `test ((${UID}))`);
  off();
});

test("closing the drawing writes the Refs in drawing component after Roam's save, once", async () => {
  const timers = [];
  const carrier = { setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: (n) => { timers[n - 1] = null; } };
  const w = world({ elements: [text("t", `test ((${UID}))`)], blocks: { [UID]: "Block words", drawing01: "{{[[excalidraw]]}}" } });
  const off = installLinkBrackets(w.env, { measure, carrier });
  w.open();
  w.close();
  assert.equal(w.pullWatches.size, 0, "block watches are gone on close");
  w.db.set("drawing01", { string: roamSave("{{[[excalidraw]]}}", "test Block words"), time: 2 });
  timers[0]();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(w.updates.length, 1);
  assert.equal(w.updates[0].string, `{{[[excalidraw]]}} {{-: Text elements in drawing: test Block words }} {{-: Refs in drawing: ((${UID}))}}`);
  const watch = [...w.pullWatches.entries()].find(([k]) => k.startsWith("[:block/string]|"));
  assert.ok(watch, "the block string is watched for a late save");
  watch[1](null, { ":block/string": w.db.get("drawing01").string });
  await Promise.resolve();
  assert.equal(w.updates.length, 1, "already carried: no second write");
  watch[1](null, { ":block/string": "{{[[excalidraw]]}} {{-: Text elements in drawing: test Block words }}" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(w.updates.length, 2, "a late save of Roam's that dropped it gets it back");
  timers[1]();
  assert.equal(w.pullWatches.size, 0, "the string watch ends");
  off();
});

test("a drawing with no block refs never writes its block on close", async () => {
  const timers = [];
  const carrier = { setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer: () => {} };
  const w = world({ elements: [text("p", "plain")], blocks: { drawing01: "{{[[excalidraw]]}} {{-: Text elements in drawing: plain }}" } });
  const off = installLinkBrackets(w.env, { measure, carrier });
  w.open();
  w.close();
  timers[0]?.();
  await Promise.resolve();
  assert.equal(w.updates.length, 0);
  off();
  assert.equal(w.pullWatches.size, 0, "cleanup removes the string watch too");
});

test("keepRefCarrier does nothing without an API and cancels cleanly", () => {
  assert.equal(typeof keepRefCarrier(null, "x", []), "function");
  const cleared = [];
  const cancel = keepRefCarrier({ data: { pull: () => null, block: { update: () => {} } } }, "drawing01", [], { setTimer: () => 7, clearTimer: (n) => cleared.push(n) });
  cancel();
  cancel();
  assert.deepEqual(cleared, [7]);
});

test("sceneBlockUids and wordsFor", () => {
  assert.deepEqual(sceneBlockUids([text("a", `((${UID})) ((${OTHER})) ((${UID}))`), text("b", "none"), null]), [UID, OTHER]);
  assert.deepEqual(sceneBlockUids(null), []);
  assert.equal(wordsFor(null, "show"), null);
  const f = wordsFor({ words: (uid) => (uid === UID ? "" : null) }, "show");
  assert.equal(f(UID), NESTED_MARK);
  assert.equal(f(OTHER), null);
});

// ---- speed ----

test("5,000 text elements with 1,000 block refs: one resolve pass and one idle pass stay fast", () => {
  const blocks = new Map();
  for (let i = 0; i < 1000; i++) blocks.set(`b${String(i).padStart(8, "0")}`, { string: `Block **${i}** with [[Page ${i}]]`, time: 1 });
  const els = [];
  for (let i = 0; i < 5000; i++) {
    if (i % 5 === 0) els.push(text(`t${i}`, `note ${i} ((b${String(i / 5).padStart(8, "0")})) end`, { x: i, y: i }));
    else els.push(text(`p${i}`, `plain ${i}`));
  }
  let best = Infinity;
  let out = null;
  for (let k = 0; k < 3; k++) {
    const cache = createWordCache({ pull: (uid) => blocks.get(uid) ?? null });
    const words = wordsFor(cache, "hide");
    const t0 = performance.now();
    out = bracketPatches(els, "hide", { measure, words });
    best = Math.min(best, performance.now() - t0);
  }
  assert.equal(out.size, 1000);
  assert.ok(best < budget(60), `resolve pass took ${best.toFixed(1)} ms`);
  const after = els.map((el) => out.get(el.id) ?? el);
  const cache = createWordCache({ pull: (uid) => blocks.get(uid) ?? null });
  const words = wordsFor(cache, "hide");
  bracketPatches(after, "hide", { measure, words });
  let idle = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    assert.equal(bracketPatches(after, "hide", { measure, words }).size, 0);
    idle = Math.min(idle, performance.now() - t0);
  }
  assert.ok(idle < budget(30), `idle pass took ${idle.toFixed(1)} ms`);
  let refsBest = Infinity;
  for (let k = 0; k < 3; k++) {
    const t0 = performance.now();
    assert.equal(hiddenRefs(after).length, 200);
    refsBest = Math.min(refsBest, performance.now() - t0);
  }
  assert.ok(refsBest < budget(20), `hiddenRefs took ${refsBest.toFixed(1)} ms`);
});
