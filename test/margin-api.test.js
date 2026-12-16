import assert from "node:assert/strict";
import test from "node:test";

import { API_VERSION, createPublicApi, createSceneRegistry } from "../src/api.js";
import { createWriteGuard } from "../src/host/guard.js";
import { clip, noteText, text } from "./helpers-margin.js";
import { buildMarginArrow } from "../src/model/margin.js";

// A fake roamAlphaAPI that answers the note-tree pull from a small outline (a note on tea with two links).
function roamApi(outline) {
  const node = (uid) => {
    const b = outline[uid];
    if (!b) return null;
    return { ":block/uid": uid, ":block/string": b.string, ":block/order": 0, ":block/children": (b.children ?? []).map((c, i) => ({ ...node(c), ":block/order": i })) };
  };
  const writes = [];
  return {
    writes,
    api: {
      graph: { name: "g" },
      util: { generateUID: () => "x" },
      data: {
        pull: (_pattern, [, uid]) => node(uid),
        q: () => [],
        block: { create: async (s) => writes.push(s), update: async (s) => writes.push(s), delete: async (s) => writes.push(s) },
      },
    },
  };
}

const OUTLINE = {
  note00001: { string: "Steeping time matters more than heat", children: ["a1", "a2"] },
  a1: { string: "contradicts:: ((hltea0001))" },
  a2: { string: "supports:: ((hlwater01))", children: ["q1"] },
  q1: { string: "quote:: two minutes at most" },
};

function fixture({ open = false, elements }) {
  const app = { state: {}, els: elements, getSceneElementsIncludingDeleted() { return this.els; }, updateScene() {} };
  const native = { activeEditor: () => (open ? { drawingUid: "drawing01", app } : null) };
  const reg = createSceneRegistry({ native, doc: {}, raf: () => {}, guard: createWriteGuard({ toaster: { show() {} } }), measure: (s, fs) => s.length * fs * 0.5 });
  const roam = roamApi(OUTLINE);
  const host = { graphName: () => "g", pullBlock: () => ({ string: "" }), drawing: (uid) => (uid === "drawing01" ? { elements } : null) };
  const api = createPublicApi({ host, actions: {}, emitter: null, version: "0.66.0", scenes: reg, win: { roamAlphaAPI: roam.api } });
  return { api, roam };
}

test("apiVersion goes up by one for marginLinksOf, which spec() describes", () => {
  const { api } = fixture({ elements: [] });
  assert.equal(API_VERSION, 12);
  assert.equal(typeof api.marginLinksOf, "function");
  assert.equal(typeof api.spec().described.marginLinksOf, "string");
  assert.deepEqual(api.validate("method", "marginLinksOf"), { ok: true, data: "marginLinksOf" });
});

test("marginLinksOf lists each note's links with label and quote, and whether the drawing shows it; it writes nothing", () => {
  const note = noteText();
  const anchorLike = text("cardEl", "Water", { x: 100, y: 400, link: "((hlwater01))" });
  let k = 0;
  const drawn = buildMarginArrow(note, anchorLike, { note: "note00001", target: "hltea0001", label: "contradicts", newId: () => `m${++k}` });
  for (const open of [false, true]) {
    const { api, roam } = fixture({ open, elements: [clip(), note, anchorLike, drawn.arrow, drawn.text] });
    assert.deepEqual(api.marginLinksOf("drawing01"), [
      { note: "note00001", target: "hltea0001", label: "contradicts", quote: null, onCanvas: true },
      { note: "note00001", target: "hlwater01", label: "supports", quote: "two minutes at most", onCanvas: false },
    ]);
    assert.equal(roam.writes.length, 0);
  }
});

test("marginLinksOf of an unknown drawing is an empty list", () => {
  const { api } = fixture({ elements: [] });
  assert.deepEqual(api.marginLinksOf("nope00001"), []);
});
