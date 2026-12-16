import assert from "node:assert/strict";
import test from "node:test";

import { API_VERSION, createPublicApi, createSceneRegistry } from "../src/api.js";
import { createAgentTools } from "../src/agent-tools.js";
import { sceneRevision } from "../src/model/agent-ops.js";
import { describeScene } from "../src/model/describe.js";
import { baseElement } from "../src/model/embeds.js";
import { listMethods } from "../src/model/api-docs.js";
import { createWriteGuard } from "../src/host/guard.js";

const el = (id, type, x, y, w, h, extra = {}) => ({ ...baseElement(id, type, x, y, w, h), ...extra });
const bound = (id, container, text) => el(id, "text", 0, 0, 40, 20, { text, originalText: text, containerId: container });
const withLabel = (box, label) => [box, bound(`${box.id}-t`, box.id, label)];

function fixtureElements() {
  const mixer = el("r1", "rectangle", 10, 10, 100, 50, { frameId: "F1", boundElements: [{ type: "text", id: "r1-t" }] });
  const filler = el("r2", "rectangle", 200, 10, 100, 50, { frameId: "F1", boundElements: [{ type: "text", id: "r2-t" }] });
  const arrow = el("ar1", "arrow", 110, 35, 90, 0, {
    startBinding: { elementId: "r1", focus: 0, gap: 1 }, endBinding: { elementId: "r2", focus: 0, gap: 1 },
    boundElements: [{ type: "text", id: "ar1-t" }],
  });
  return [
    el("F2", "frame", 0, 400, 200, 100, { name: "Storage" }),
    el("F1", "frame", 0, 0, 400, 100, { name: "Mixing" }),
    ...withLabel(mixer, "Mixer"),
    ...withLabel(filler, "Filler"),
    arrow, bound("ar1-t", "ar1", "feeds"),
    el("free", "text", 500, 500, 80, 20, { text: "Check the dryer", originalText: "Check the dryer" }),
    ...withLabel(el("card", "rectangle", 600, 0, 200, 100, { customData: { plexus: { embed: "((abcdefghi))" } }, boundElements: [{ type: "text", id: "card-t" }] }), "Batch sheet"),
    ...withLabel(el("dryer", "rectangle", 600, 200, 100, 50, { link: "https://example.com/dryer", boundElements: [{ type: "text", id: "dryer-t" }] }), "Dryer"),
    ...withLabel(el("noted", "rectangle", 600, 300, 100, 50, { link: "((bcdefghij))", boundElements: [{ type: "text", id: "noted-t" }] }), "Noted"),
    el("blank", "rectangle", 700, 400, 50, 50),
    el("gone", "rectangle", 0, 0, 10, 10, { isDeleted: true }),
  ];
}

const REGIONS = [
  { uid: "reg000001", string: "{{[[plexus-region]]: k=area d=draw00001 ids=r1,r2}} Mixing area", region: undefined },
  { uid: "reg000002", string: "{{[[plexus-region]]: k=frame d=draw00001 fr=F1}} Whole line", region: undefined },
];

test("describeScene: frames, shapes, arrows, embeds, back and link citations, regions and the text outline", () => {
  const out = describeScene(fixtureElements(), { regions: REGIONS, resolveBlock: () => "" });
  assert.deepEqual(out.frames, [{ id: "F1", name: "Mixing", contains: ["r1", "r2"] }, { id: "F2", name: "Storage", contains: [] }]);
  const shape = (id) => out.shapes.find((s) => s.id === id);
  assert.deepEqual(out.shapes.map((s) => s.id), ["r1", "r2", "free", "dryer", "noted"]);
  assert.deepEqual(shape("r1"), { id: "r1", type: "rectangle", label: "Mixer", frameId: "F1" });
  assert.equal(shape("free").label, "Check the dryer");
  assert.equal(shape("dryer").link, "https://example.com/dryer");
  assert.equal(shape("dryer").back, undefined);
  assert.equal(shape("noted").back, "((bcdefghij))");
  assert.deepEqual(out.embeds, [{ id: "card", ref: "((abcdefghi))", label: "Batch sheet" }]);
  assert.deepEqual(out.arrows, [{ id: "ar1", label: "feeds", from: { id: "r1", label: "Mixer" }, to: { id: "r2", label: "Filler" } }]);
  assert.deepEqual(out.regions.map((r) => [r.uid, r.kind, r.caption, r.cite]), [
    ["reg000001", "area", "Mixing area", "((reg000001))"], ["reg000002", "frame", "Whole line", "((reg000002))"],
  ]);
  assert.deepEqual(out.regions[0].ids, ["r1", "r2"]);
  assert.equal(out.regions[1].frameId, "F1");
  const lines = out.text.split("\n");
  assert.equal(lines[0], 'Frame "Mixing"');
  assert.equal(lines[1], '  "Mixer" (rectangle)');
  assert.ok(lines.includes('Frame "Storage"'));
  assert.ok(lines.includes('"Noted" (rectangle) back ((bcdefghij))'));
  assert.ok(lines.includes('Card "Batch sheet" ((abcdefghi))'));
  assert.ok(lines.includes('"Mixer" -> "Filler" (feeds)'));
  assert.ok(lines.includes('Region "Mixing area" ((reg000001))'));
  assert.ok(lines.includes('Region "Whole line" ((reg000002))'));
});

test("describeScene: the text outline is capped with a final more line", () => {
  const many = [];
  for (let i = 0; i < 12; i++) many.push(...withLabel(el(`s${i}`, "rectangle", i * 10, 0, 5, 5, { boundElements: [{ type: "text", id: `s${i}-t` }] }), `Shape ${i}`));
  const byLines = describeScene(many, { maxLines: 5 }).text.split("\n");
  assert.equal(byLines.length, 5);
  assert.equal(byLines[4], "… 8 more");
  const byChars = describeScene(many, { maxChars: 60 }).text.split("\n");
  assert.match(byChars.at(-1), /^… \d+ more$/);
  assert.equal(describeScene(many).text.split("\n").length, 12);
});

test("describeScene: an empty drawing describes to nothing", () => {
  assert.deepEqual(describeScene([]), { frames: [], shapes: [], regions: [], embeds: [], arrows: [], text: "" });
});

function toolSetup({ open = "draw00001", saved = {}, regions = [] } = {}) {
  const elements = fixtureElements();
  const app = { getSceneElementsIncludingDeleted: () => elements };
  const scenes = { activeApp: () => (open ? app : null), activeUid: () => open, measure: () => 10, beforeBulk() {} };
  const host = {
    drawing: (uid) => (saved[uid] ? { elements: saved[uid], editTime: 1 } : null),
    regionsOf: () => regions,
    pullBlock: () => null,
    blockInfo: () => ({ pageTitle: "Plant map" }),
  };
  const tools = Object.fromEntries(createAgentTools({ host, publicApi: {}, api: { data: { q: () => [] } }, scenes, guard: { guardedWrite: () => true }, native: { selectedElementIds: () => [] } }).map((t) => [t.name, t]));
  return { tools, elements };
}

test("px_describe: json and text on the open drawing, with regions", () => {
  const { tools, elements } = toolSetup({ regions: REGIONS });
  assert.equal(tools.px_describe.readOnly, true);
  const json = tools.px_describe.execute({});
  assert.equal(json.ok, true);
  assert.equal(json.open, true);
  assert.equal(json.uid, "draw00001");
  assert.equal(json.revision, sceneRevision(elements));
  assert.equal(json.frames.length, 2);
  assert.equal(json.regions.length, 2);
  const text = tools.px_describe.execute({ uid: "draw00001", format: "text" });
  assert.equal(text.frames, undefined);
  assert.equal(text.shapes, undefined);
  assert.equal(text.revision, json.revision);
  assert.match(text.text, /Region "Mixing area" \(\(reg000001\)\)/);
});

test("px_describe: a closed drawing reads its saved scene; unknown uid and bad format fail", () => {
  const { tools } = toolSetup({ open: null, saved: { closed0001: fixtureElements() } });
  const out = tools.px_describe.execute({ uid: "closed0001" });
  assert.equal(out.ok, true);
  assert.equal(out.open, false);
  assert.equal(out.arrows[0].label, "feeds");
  const missing = tools.px_describe.execute({ uid: "nothing001" });
  assert.equal(missing.ok, false);
  assert.equal(missing.code, "NOT_FOUND");
  assert.equal(toolSetup().tools.px_describe.execute({ format: "xml" }).code, "BAD_INPUT");
  assert.equal(tools.px_describe.execute({}).code, "NOT_OPEN");
});

function apiSetup({ elements = fixtureElements(), host = {} } = {}) {
  const app = {
    state: { selectedElementIds: {}, selectedGroupIds: {}, scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 800, height: 600, offsetLeft: 0, offsetTop: 0 },
    els: elements,
    onChangeEmitter: { on: () => () => {} },
    getSceneElementsIncludingDeleted() { return this.els; },
    updateScene() {},
  };
  let openUid = "draw00001";
  const native = { activeEditor: () => (openUid ? { app, drawingUid: openUid } : null) };
  const reg = createSceneRegistry({ native, doc: {}, raf: (fn) => fn(), guard: createWriteGuard({ toaster: { show() {} } }), measure: () => 10 });
  const api = createPublicApi({
    host: { graphName: () => "g", pullBlock: () => ({ string: "" }), regionsOf: () => REGIONS, ...host },
    actions: {}, emitter: { on() {}, off() {}, emit() {} }, version: "0.53.0", scenes: reg,
  });
  return { api, reg, app, close: () => { openUid = null; } };
}

test("RoamPlexus.describe and scene.describe return the same frames as the pure function", () => {
  const { api, app } = apiSetup();
  assert.equal(API_VERSION, 12);
  const pure = describeScene(fixtureElements(), { regions: REGIONS });
  const viaApi = api.describe("draw00001");
  assert.equal(viaApi.uid, "draw00001");
  assert.equal(viaApi.open, true);
  assert.equal(viaApi.revision, sceneRevision(app.els));
  assert.deepEqual(viaApi.frames, pure.frames);
  assert.deepEqual(viaApi.regions.map((r) => r.cite), ["((reg000001))", "((reg000002))"]);
  const viaScene = api.scene("draw00001").describe();
  assert.deepEqual(viaScene.frames, pure.frames);
  assert.equal(viaScene.text, viaApi.text);
});

test("RoamPlexus.describe reads a closed drawing from its saved scene and throws for an unknown block", () => {
  const { api, close } = apiSetup({ host: { drawing: (uid) => (uid === "saved0001" ? { elements: fixtureElements() } : null) } });
  close();
  const out = api.describe("saved0001");
  assert.equal(out.open, false);
  assert.equal(out.frames[0].name, "Mixing");
  assert.throws(() => api.describe("nothing001"), /not a drawing/);
});

test("describe is in the method table", () => {
  const listed = listMethods();
  assert.ok(listed.api.some((m) => m.name === "describe"));
  assert.ok(listed.scene.some((m) => m.name === "scene.describe"));
});

test("describeScene names uncaptioned regions and unlabelled cards from the drawing and the graph, and cites a back once", () => {
  const card = el("card2", "rectangle", 600, 0, 200, 100, { customData: { plexus: { embed: "((cdefghijk))" } } });
  const page = el("card3", "rectangle", 600, 200, 200, 100, { customData: { plexus: { embed: "[[Line 2]]" } } });
  const regions = [
    { uid: "reg000003", string: "{{[[plexus-region]]: k=area d=draw00001 ids=r1,r2}}" },
    { uid: "reg000004", string: "{{[[plexus-region]]: k=frame d=draw00001 fr=F1}}" },
  ];
  const d = describeScene([...fixtureElements(), card, page], { regions, resolveBlock: (u) => (u === "cdefghijk" ? "Sieve **check** log" : null) });
  assert.deepEqual(d.regions.map((r) => [r.caption, r.label]), [["", "Mixer, Filler"], ["", "Mixing"]]);
  assert.match(d.text, /Region "Mixer, Filler" \(\(reg000003\)\)/);
  assert.match(d.text, /Region "Mixing" \(\(reg000004\)\)/);
  assert.equal(d.embeds.find((e) => e.id === "card2").label, "Sieve check log");
  assert.equal(d.embeds.find((e) => e.id === "card3").label, "Line 2");
  const noted = d.shapes.find((s) => s.id === "noted");
  assert.equal(noted.back, "((bcdefghij))");
  assert.equal(noted.link, undefined);
});
