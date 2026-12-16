import assert from "node:assert/strict";
import test from "node:test";

import { anchorOf, marginOf } from "../src/model/margin.js";
import * as pack from "../src/packs/margin.js";
import { anchorsIn, arrowsOf, clip, fakeEnv, fakeRoam, noteText, text } from "./helpers-margin.js";

// A note on tea whose links already live in the graph: two highlights on the clip, one block card on the drawing, one block
// that is not on this drawing.
const NOTE_BLOCKS = {
  note00001: { string: "Steeping time matters more than heat", children: ["at1", "at2", "at3", "at4"] },
  at1: { string: "contradicts:: ((hltea0001))" },
  at2: { string: "supports:: ((hlwater01))" },
  at3: { string: "see also:: ((card00001))" },
  at4: { string: "about:: ((faraway01))" },
  card00001: { string: "Bridges and tea both need patience" },
};
const card = () => text("cardEl", "Bridges and tea both need patience", { x: 900, y: 400, link: "((card00001))" });

test("Draw links from the graph draws every link it can place, makes anchors as needed and writes nothing", async () => {
  const r = fakeRoam({ blocks: NOTE_BLOCKS });
  const { env, state } = fakeEnv({ elements: [clip(), noteText(), card()], selection: [] });
  const out = await pack.drawLinks(env, { roam: r.roam, locks: null });
  assert.deepEqual([out.drawn, out.away], [3, 1]);
  assert.equal(r.log.ops.length + r.log.creates.length, 0, "no graph write");
  assert.equal(state.applies.length, 1);
  assert.equal(state.applies[0].label, "Draw links from the graph");
  const arrows = arrowsOf(state.scene).map((a) => ({ ...marginOf(a), end: a.endBinding.elementId, start: a.startBinding.elementId }));
  const anchors = new Map(anchorsIn(state.scene).map((a) => [anchorOf(a).uid, a.id]));
  assert.deepEqual(arrows.map((a) => [a.label, a.target]).sort(), [["contradicts", "hltea0001"], ["see also", "card00001"], ["supports", "hlwater01"]]);
  for (const a of arrows) {
    assert.equal(a.start, "noteEl");
    assert.equal(a.end, a.target === "card00001" ? "cardEl" : anchors.get(a.target));
  }
  assert.deepEqual(state.toasts, ["Drew 3 links, 1 not on this drawing"]);
});

test("a second run draws nothing new and changes nothing", async () => {
  const r = fakeRoam({ blocks: NOTE_BLOCKS });
  const { env, state } = fakeEnv({ elements: [clip(), noteText(), card()], selection: [] });
  await pack.drawLinks(env, { roam: r.roam, locks: null });
  const scene = state.scene;
  const out = await pack.drawLinks(env, { roam: r.roam, locks: null });
  assert.equal(out.drawn, 0);
  assert.equal(out.present, 3);
  assert.equal(state.scene, scene);
  assert.equal(state.applies.length, 1);
  assert.equal(state.toasts.at(-1), "Drew 0 links, 3 already drawn, 1 not on this drawing");
});

test("an anchor already on the clip is reused", async () => {
  const r = fakeRoam({ blocks: { note00001: { string: "Tea", children: [] } } });
  const { env, state } = fakeEnv({ elements: [clip(), noteText()], selection: ["clipA", "noteEl"], answers: [{ pick_0: true, label_0: "about" }] });
  await pack.linkNote(env, { roam: r.roam, locks: null });
  const anchor = anchorsIn(state.scene)[0];
  // The link's arrow was deleted on the canvas alone; the graph still has the link.
  state.scene = state.scene.map((el) => (marginOf(el) || el.containerId ? { ...el, isDeleted: true } : el));
  const out = await pack.drawLinks(env, { roam: r.roam, locks: null });
  assert.equal(out.drawn, 1);
  assert.equal(anchorsIn(state.scene).length, 1);
  assert.equal(arrowsOf(state.scene)[0].endBinding.elementId, anchor.id);
});

test("with notes selected only their links are drawn", async () => {
  const r = fakeRoam({ blocks: { ...NOTE_BLOCKS, note00002: { string: "Cups", children: ["at5"] }, at5: { string: "about:: ((hltea0001))" } } });
  const other = text("otherEl", "Cups", { x: 700, y: 400, link: "((note00002))" });
  const { env, state } = fakeEnv({ elements: [clip(), noteText(), card(), other], selection: ["otherEl"] });
  const out = await pack.drawLinks(env, { roam: r.roam, locks: null });
  assert.equal(out.drawn, 1);
  assert.deepEqual(arrowsOf(state.scene).map((a) => [a.startBinding.elementId, marginOf(a).target]), [["otherEl", "hltea0001"]]);
  assert.deepEqual(r.log.reads, ["note00002"]);
});

test("links tucked under roam/meta and refs-only values are read the core's way", async () => {
  const r = fakeRoam({ blocks: {
    note00001: { string: "Tea", children: ["meta1"] },
    meta1: { string: "roam/meta::", children: ["at1"] },
    at1: { string: "questions::", children: ["v1", "v2"] },
    v1: { string: "((hltea0001))" },
    v2: { string: "((hlwater01))" },
  } });
  const { env, state } = fakeEnv({ elements: [clip(), noteText()], selection: [] });
  const out = await pack.drawLinks(env, { roam: r.roam, locks: null });
  assert.equal(out.drawn, 2);
  assert.deepEqual(arrowsOf(state.scene).map((a) => marginOf(a).label), ["questions", "questions"]);
});

test("refusal: no notes tied to blocks on the drawing", async () => {
  const r = fakeRoam();
  const { env, state } = fakeEnv({ elements: [clip(), text("plain", "Loose text")], selection: [] });
  assert.equal(await pack.drawLinks(env, { roam: r.roam, locks: null }), null);
  assert.deepEqual(state.toasts, ["No notes tied to blocks on this drawing"]);
  assert.equal(state.applies.length, 0);
});
