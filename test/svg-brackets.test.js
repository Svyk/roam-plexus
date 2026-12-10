import assert from "node:assert/strict";
import test from "node:test";

import { displaySvg } from "../src/model/svg-brackets.js";
import { createSceneRegistry } from "../src/api.js";

const SVG = '<svg><!-- [[kept]] --><g><text x="1" y="2"><tspan x="1" y="2">See [[Page One]] and #[[Two words]]</tspan><tspan x="1" y="20">[x]([[Alias]]) ((blk000001))</tspan></text><text>[[A &amp; B]]</text><rect/></g></svg>';

test("hide drops the brackets in text elements only", () => {
  const out = displaySvg(SVG, { brackets: "hide" });
  assert.match(out, />See Page One and #Two words</);
  assert.match(out, />\[x\]\(\[\[Alias\]\]\) \(\(blk000001\)\)</);
  assert.match(out, /<text>A &amp; B<\/text>/);
  assert.match(out, /<!-- \[\[kept\]\] -->/);
});

test("show and anything else give the same markup back", () => {
  for (const brackets of ["show", undefined, "x"]) assert.equal(displaySvg(SVG, { brackets }), SVG);
  assert.equal(displaySvg(SVG), SVG);
  assert.equal(displaySvg(null, { brackets: "hide" }), null);
  assert.equal(displaySvg("<svg></svg>", { brackets: "hide" }), "<svg></svg>");
});

function fixture(brackets) {
  const app = {
    state: { zoom: { value: 1 }, selectedElementIds: {}, selectedGroupIds: {} },
    els: [{ id: "t", type: "text", text: "[[Page]]", originalText: "[[Page]]", x: 0, y: 0, width: 50, height: 20, version: 1 }],
    getSceneElementsIncludingDeleted() { return this.els; },
    updateScene(u) { if (u.elements) this.els = u.elements; if (u.appState) Object.assign(this.state, u.appState); },
    onChangeEmitter: { on: () => () => {} },
  };
  const ctx = { drawingUid: "d1", app };
  const native = {
    activeEditor: () => ctx,
    captureSelectionSvg: async () => '<svg width="10" height="10" viewBox="0 0 10 10"><text><tspan>[[Page]]</tspan></text></svg>',
  };
  const reg = createSceneRegistry({ native, doc: {}, raf: (f) => f(), brackets });
  return { app, scene: reg.sceneFor(app, "d1") };
}

test("scene.exportSvg follows the linkBrackets setting and leaves the saved text alone", async () => {
  const before = fixture(() => "show");
  const shown = await before.scene.exportSvg(["t"]);
  assert.match(shown, /<tspan>\[\[Page\]\]<\/tspan>/);
  const hidden = fixture(() => "hide");
  const out = await hidden.scene.exportSvg(["t"]);
  assert.match(out, /<tspan>Page<\/tspan>/);
  assert.equal(hidden.app.els[0].text, "[[Page]]");
  assert.equal(hidden.app.els[0].version, 1);
  assert.match(await hidden.scene.exportSvg(["t"], { brackets: "show" }), /\[\[Page\]\]/);
  assert.match(await before.scene.exportSvg(["t"], { brackets: "hide" }), /<tspan>Page<\/tspan>/);
  const none = fixture();
  assert.equal(await none.scene.exportSvg(["t"]), shown);
});

test("a setting that throws counts as show", async () => {
  const f = fixture(() => { throw new Error("boom"); });
  assert.match(await f.scene.exportSvg(["t"]), /\[\[Page\]\]/);
});

test("scene.exportSvg on a drawing that holds the text without brackets: hide as is, show puts them back", async () => {
  const f = fixture(() => "hide");
  f.app.els = [{ id: "t", type: "text", text: "Page", originalText: "Page", customData: { plexusRawText: "[[Page]]" }, x: 0, y: 0, width: 50, height: 20, version: 2 }];
  const svg = '<svg width="10" height="10" viewBox="0 0 10 10"><text><tspan>Page</tspan></text></svg>';
  const native = { activeEditor: () => ({ drawingUid: "d1", app: f.app }), captureSelectionSvg: async () => svg };
  const scene = createSceneRegistry({ native, doc: {}, raf: (fn) => fn(), brackets: () => "hide" }).sceneFor(f.app, "d1");
  assert.match(await scene.exportSvg(["t"]), /<tspan>Page<\/tspan>/);
  assert.match(await scene.exportSvg(["t"], { brackets: "show" }), /<tspan>\[\[Page\]\]<\/tspan>/);
  assert.equal(f.app.els[0].version, 2);
});
