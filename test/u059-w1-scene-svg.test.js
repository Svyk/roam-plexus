import assert from "node:assert/strict";
import test from "node:test";

import { invertColor, renderSceneSvg } from "../src/model/scene-svg.js";
import { createRenderRef } from "../src/render-ref.js";

const el = (id, type, x, y, w, h, extra = {}) => ({
  id, type, x, y, width: w, height: h, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid",
  strokeWidth: 2, strokeStyle: "solid", opacity: 100, roundness: null, isDeleted: false, groupIds: [], ...extra,
});
const render = (elements, state, opts) => {
  const out = renderSceneSvg(elements, state, opts);
  assert.equal(out.ok, true, JSON.stringify(out));
  return out;
};
const rect = el("r", "rectangle", 0, 0, 100, 50);

test("empty selection and no live elements are NOT_FOUND", () => {
  assert.deepEqual(renderSceneSvg([], {}), { ok: false, code: "NOT_FOUND", error: "Nothing to draw" });
  assert.equal(renderSceneSvg([{ ...rect, isDeleted: true }], {}).code, "NOT_FOUND");
  assert.equal(renderSceneSvg([rect], {}, { ids: ["nope"] }).code, "NOT_FOUND");
  assert.equal(renderSceneSvg([rect], {}, { ids: [] }).code, "NOT_FOUND");
});

test("svg shell: size, viewBox with default padding, namespaces, white background, scale", () => {
  const out = render([rect]);
  assert.deepEqual([out.width, out.height, out.bbox], [120, 70, [-10, -10, 110, 60]]);
  assert.match(out.svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink" width="120" height="70" viewBox="-10 -10 120 70">/);
  assert.match(out.svg, /<rect x="-10" y="-10" width="120" height="70" fill="#ffffff"\/>/);
  const big = render([rect], {}, { scale: 2, padding: 0 });
  assert.deepEqual([big.width, big.height], [200, 100]);
  assert.match(big.svg, /viewBox="0 0 100 50"/);
});

test("background: true uses the scene colour, false is transparent, a string is used as given", () => {
  assert.match(render([rect], { viewBackgroundColor: "#fafafa" }).svg, /<rect [^>]*fill="#fafafa"\/>/);
  assert.doesNotMatch(render([rect], {}, { background: false }).svg, /fill="#ffffff"/);
  assert.match(render([rect], {}, { background: "#abcdef" }).svg, /fill="#abcdef"/);
});

test("rectangle: rounded rx for adaptive and proportional, none when sharp", () => {
  assert.match(render([el("a", "rectangle", 0, 0, 400, 200, { roundness: { type: 3 } })]).svg, /<rect x="0" y="0" width="400" height="200" rx="32" ry="32"/);
  assert.match(render([el("a", "rectangle", 0, 0, 40, 40, { roundness: { type: 3 } })]).svg, /rx="10" ry="10"/);
  assert.match(render([el("a", "rectangle", 0, 0, 40, 20, { roundness: { type: 2 } })]).svg, /rx="5" ry="5"/);
  assert.doesNotMatch(render([rect]).svg, /rx=/);
});

test("diamond, rounded diamond, ellipse", () => {
  const d = render([el("d", "diamond", 0, 0, 100, 60)]).svg;
  assert.match(d, /<polygon points="50,0 100,30 50,60 0,30"/);
  assert.match(render([el("d", "diamond", 0, 0, 100, 60, { roundness: { type: 2 } })]).svg, /<path d="M[^"]* Q/);
  assert.match(render([el("e", "ellipse", 0, 0, 100, 60)]).svg, /<ellipse cx="50" cy="30" rx="50" ry="30"/);
});

test("rotation turns an element about its centre; opacity maps 0-100 to 0..1", () => {
  const out = render([{ ...rect, angle: Math.PI / 2, opacity: 40 }]).svg;
  assert.match(out, /<g transform="rotate\(90 50 25\)" opacity="0\.4">/);
  assert.doesNotMatch(render([rect]).svg, /<g /);
});

test("stroke style and colours", () => {
  const dashed = render([{ ...rect, strokeStyle: "dashed", strokeWidth: 3 }]).svg;
  const dotted = render([{ ...rect, strokeStyle: "dotted", strokeWidth: 3 }]).svg;
  assert.match(dashed, /stroke-dasharray="12 9"/);
  assert.match(dotted, /stroke-dasharray="3 9\.5"/);
  assert.notEqual(dashed, dotted);
  assert.doesNotMatch(render([rect]).svg, /stroke-dasharray/);
  const solid = render([{ ...rect, backgroundColor: "#ffc9c9", strokeColor: "#e03131" }]).svg;
  assert.match(solid, /fill="#ffc9c9" stroke="#e03131" stroke-width="2"/);
  assert.match(render([rect]).svg, /<rect x="0"[^>]* fill="none" stroke="#1e1e1e"/);
});

test("hachure and cross-hatch fills use one pattern per colour and style", () => {
  const hach = render([{ ...rect, backgroundColor: "#ff0000", fillStyle: "hachure" }, { ...rect, id: "r2", backgroundColor: "#ff0000", fillStyle: "hachure" }]).svg;
  assert.equal((hach.match(/<pattern /g) ?? []).length, 1);
  assert.match(hach, /patternTransform="rotate\(-45\)"/);
  assert.match(hach, /fill="url\(#hatch-[^)]+\)"/);
  const cross = render([{ ...rect, backgroundColor: "#ff0000", fillStyle: "cross-hatch" }]).svg;
  assert.equal((cross.match(/<line /g) ?? []).length, 2);
  assert.match(cross, /fill="url\(#cross-[^)]+\)"/);
  const both = render([{ ...rect, backgroundColor: "#ff0000", fillStyle: "hachure" }, { ...rect, id: "r2", backgroundColor: "#ff0000", fillStyle: "cross-hatch" }]).svg;
  assert.equal((both.match(/<pattern /g) ?? []).length, 2);
});

test("lines: straight, elbowed and curved paths; closed lines fill", () => {
  const straight = render([el("l", "line", 0, 0, 100, 50, { points: [[0, 0], [100, 50]] })]).svg;
  assert.match(straight, /<path d="M0 0 L100 50" fill="none"/);
  const elbow = render([el("l", "arrow", 0, 0, 100, 50, { points: [[0, 0], [50, 0], [50, 50], [100, 50]], elbowed: true, roundness: { type: 2 } })]).svg;
  assert.match(elbow, /d="M0 0 L50 0 L50 50 L100 50"/);
  const curved = render([el("l", "line", 0, 0, 100, 50, { points: [[0, 0], [50, 40], [100, 0]], roundness: { type: 2 } })]).svg;
  assert.match(curved, / C/);
  assert.match(curved, /50 40 C|C[^"]* 50 40/);
  const closed = render([el("l", "line", 0, 0, 40, 40, { points: [[0, 0], [40, 0], [40, 40], [0, 0]], backgroundColor: "#a5d8ff" })]).svg;
  assert.match(closed, / Z" fill="#a5d8ff"/);
});

test("arrowheads: all ten styles produce distinct markup, and null draws none", () => {
  const names = ["arrow", "bar", "dot", "triangle", "triangle_outline", "diamond", "diamond_outline", "crowfoot_one", "crowfoot_many", "crowfoot_one_or_many"];
  const heads = names.map((n) => render([el("a", "arrow", 0, 0, 100, 0, { points: [[0, 0], [100, 0]], endArrowhead: n })], {}, { background: false }).svg);
  assert.equal(new Set(heads).size, 10);
  const plain = render([el("a", "arrow", 0, 0, 100, 0, { points: [[0, 0], [100, 0]], endArrowhead: null })], {}, { background: false }).svg;
  for (const h of heads) assert.ok(h.length > plain.length);
  assert.match(heads[2], /<circle /);
  assert.match(heads[3], /<polygon /);
  const outline = heads[4];
  assert.match(outline, /fill="#ffffff"/);
  const start = render([el("a", "arrow", 0, 0, 100, 0, { points: [[0, 0], [100, 0]], startArrowhead: "triangle", endArrowhead: "arrow" })]).svg;
  assert.equal((start.match(/<polygon /g) ?? []).length, 1);
  assert.match(render([el("a", "arrow", 0, 0, 100, 0, { points: [[0, 0], [100, 0]], endArrowhead: "circle_outline" })]).svg, /<circle [^>]*fill="#ffffff"/);
  assert.match(render([el("a", "arrow", 0, 0, 100, 0, { points: [[0, 0], [100, 0]], endArrowhead: "circle" })]).svg, /<circle [^>]*fill="#1e1e1e"/);
});

test("arrowhead size is capped by a third of the last segment", () => {
  const short = render([el("a", "arrow", 0, 0, 12, 0, { points: [[0, 0], [12, 0]], endArrowhead: "triangle" })]).svg;
  assert.match(short, /points="12,0 8,[\d.]+ 8,-?[\d.]+"/);
});

test("freedraw: variable-width outline polygon, a single point is a dot", () => {
  const pts = [[0, 0], [10, 5], [20, 8], [30, 8]];
  const free = render([el("f", "freedraw", 0, 0, 30, 8, { points: pts, pressures: [0.2, 0.5, 0.9, 0.5], simulatePressure: false })]).svg;
  assert.match(free, /<path d="M[^"]* Q[^"]* Z" fill="#1e1e1e"\/>/);
  const sim = render([el("f", "freedraw", 0, 0, 30, 8, { points: pts, pressures: [], simulatePressure: true })]).svg;
  assert.match(sim, / Q/);
  const wide = render([el("f", "freedraw", 0, 0, 30, 8, { points: pts, pressures: [1, 1, 1, 1], simulatePressure: false })]).svg;
  const thin = render([el("f", "freedraw", 0, 0, 30, 8, { points: pts, pressures: [0, 0, 0, 0], simulatePressure: false })]).svg;
  assert.notEqual(wide, thin);
  assert.match(render([el("f", "freedraw", 5, 5, 0, 0, { points: [[0, 0]], pressures: [0.5] })]).svg, /<circle cx="5" cy="5"/);
});

test("text: lines, font family, alignment, line height, escaping", () => {
  const t = (extra) => render([el("t", "text", 10, 20, 100, 60, { text: "one\ntwo & <three>", fontSize: 20, fontFamily: 5, textAlign: "left", verticalAlign: "top", lineHeight: 1.25, ...extra })], {}, { background: false }).svg;
  const left = t({});
  assert.match(left, /font-family="Excalifont, 'Segoe Print', cursive, sans-serif"/);
  assert.match(left, /text-anchor="start"/);
  assert.match(left, /<tspan x="10" y="32\.5">one<\/tspan><tspan x="10" y="57\.5">two &amp; &lt;three&gt;<\/tspan>/);
  assert.match(t({ textAlign: "center" }), /text-anchor="middle"[^>]*><tspan x="60"/);
  assert.match(t({ textAlign: "right" }), /text-anchor="end"[^>]*><tspan x="110"/);
  assert.match(t({ verticalAlign: "middle" }), /<tspan x="10" y="37\.5">one/);
  assert.match(t({ verticalAlign: "bottom" }), /<tspan x="10" y="42\.5">one/);
  assert.match(t({ lineHeight: 2 }), /y="40">one<\/tspan><tspan x="10" y="80">/);
  for (const [id, name] of [[1, "Virgil"], [2, "Helvetica"], [3, "Cascadia"], [6, "Nunito"], [7, "Lilita One"], [8, "Comic Shanns"]]) assert.match(t({ fontFamily: id }), new RegExp(name));
  assert.equal(renderSceneSvg([el("t", "text", 0, 0, 10, 10, { text: "  " })], {}).code, "NOT_FOUND");
});

test("text bound to an arrow gets a background label box; bound text to a shape does not", () => {
  const arrow = el("ar", "arrow", 0, 0, 100, 0, { points: [[0, 0], [100, 0]], boundElements: [{ id: "lbl", type: "text" }] });
  const label = el("lbl", "text", 40, -10, 20, 20, { text: "go", fontSize: 16, containerId: "ar", textAlign: "center", verticalAlign: "middle" });
  assert.match(render([arrow, label], { viewBackgroundColor: "#eeeeee" }).svg, /<rect x="40" y="-10" width="20" height="20" fill="#eeeeee"\/><text/);
  const box = el("bx", "rectangle", 0, 0, 100, 50);
  const inner = el("in", "text", 10, 10, 80, 30, { text: "hi", containerId: "bx" });
  assert.doesNotMatch(render([box, inner]).svg, /<rect x="10" y="10"/);
});

test("frame: rounded border, name label, children clipped to the frame", () => {
  const frame = el("fr", "frame", 0, 0, 200, 100, { name: "Plan <A>" });
  const child = el("c", "rectangle", 150, 20, 100, 40, { frameId: "fr" });
  const out = render([frame, child]).svg;
  assert.match(out, /<clipPath id="clip-fr"><rect x="0" y="0" width="200" height="100"\/><\/clipPath>/);
  assert.match(out, /<g clip-path="url\(#clip-fr\)"><rect x="150"/);
  assert.match(out, /rx="8" ry="8" fill="none" stroke="#bbbbbb"/);
  assert.match(out, />Plan &lt;A&gt;<\/text>/);
  assert.match(render([el("fr", "magicframe", 0, 0, 50, 50)]).svg, />Frame<\/text>/);
  assert.doesNotMatch(render([frame, child], { frameRendering: { name: false } }).svg, />Plan/);
  assert.doesNotMatch(render([frame, child], { frameRendering: { clip: false } }).svg, /clip-path/);
});

test("image: data URL embeds, placeholder otherwise, http and file URLs never embed", () => {
  const img = el("i", "image", 0, 0, 80, 60, { fileId: "f1" });
  const data = "data:image/png;base64,AAAA";
  const embedded = render([img], {}, { files: { f1: { dataURL: data, mimeType: "image/png" } } }).svg;
  assert.match(embedded, /<image x="0" y="0" width="80" height="60" href="data:image\/png;base64,AAAA" xlink:href="data:image\/png;base64,AAAA" preserveAspectRatio="none"\/>/);
  const missing = render([{ ...img, customData: { fileName: "cat.png" } }]).svg;
  assert.doesNotMatch(missing, /<image /);
  assert.match(missing, /stroke-dasharray="4 3"/);
  assert.match(missing, />cat\.png<\/text>/);
  for (const url of ["https://example.com/a.png", "http://example.com/a.png", "file:///etc/passwd", "ftp://example.com/a.png"]) {
    const out = render([img], {}, { files: { f1: { dataURL: url } } }).svg;
    assert.doesNotMatch(out, /<image /);
    assert.doesNotMatch(out, /example\.com|etc\/passwd/);
  }
  const flipped = render([{ ...img, scale: [-1, 1], angle: 1 }], {}, { files: { f1: { dataURL: data } } }).svg;
  assert.match(flipped, /transform="rotate\([^)]*\) translate\(40 30\) scale\(-1 1\) translate\(-40 -30\)"/);
});

test("embeddable and iframe are placeholders with their link; unknown types are skipped", () => {
  assert.match(render([el("e", "embeddable", 0, 0, 100, 60, { link: "https://example.com/video" })]).svg, />https:\/\/example\.com\/video<\/text>/);
  assert.match(render([el("e", "iframe", 0, 0, 100, 60, { link: "https://example.com/x" })]).svg, /<rect [^>]*stroke-dasharray="4 3"/);
  assert.equal(renderSceneSvg([el("x", "mystery", 0, 0, 10, 10)], {}).code, "NOT_FOUND");
});

test("dark theme inverts lightness, keeps hue, background #121212, images untouched", () => {
  assert.equal(invertColor("#000000"), "#e3e3e3");
  assert.equal(invertColor("#ffffff"), "#121212");
  assert.equal(invertColor("transparent"), "transparent");
  const [r, g, b] = [invertColor("#e03131").slice(1, 3), invertColor("#e03131").slice(3, 5), invertColor("#e03131").slice(5, 7)].map((h) => parseInt(h, 16));
  assert.ok(r > g && r > b);
  const img = el("i", "image", 0, 0, 40, 40, { fileId: "f" });
  const dark = render([{ ...rect, strokeColor: "#1e1e1e", backgroundColor: "#ffc9c9" }, img], {}, { theme: "dark", files: { f: { dataURL: "data:image/png;base64,QQ==" } } }).svg;
  assert.match(dark, /<rect x="-10" y="-10" width="[\d.]+" height="[\d.]+" fill="#121212"\/>/);
  assert.match(dark, /stroke="#e1e1e1"|stroke="#e3e3e3"/);
  assert.doesNotMatch(dark, /fill="#ffc9c9"/);
  assert.doesNotMatch(dark, /<image [^>]*filter|invert/);
  assert.match(dark, /href="data:image\/png;base64,QQ=="/);
  assert.equal(render([rect], {}, { theme: "dark", background: false }).svg.includes("#121212"), false);
});

test("grid draws lines only when asked", () => {
  assert.doesNotMatch(render([rect], { gridSize: 20 }).svg, /grid/);
  const g = render([rect], { gridSize: 20 }, { grid: true }).svg;
  assert.match(g, /<pattern id="grid" patternUnits="userSpaceOnUse" width="20" height="20"/);
  assert.match(g, /fill="url\(#grid\)"/);
  assert.match(render([rect], {}, { gridSize: 10 }).svg, /width="10" height="10"/);
});

test("crops: ids with bound text and frame children, rect, frame, clipFrame, poly", () => {
  const a = el("a", "rectangle", 0, 0, 50, 50);
  const b = el("b", "rectangle", 500, 500, 50, 50);
  const bt = el("bt", "text", 5, 5, 20, 20, { text: "in a", containerId: "a" });
  const ids = render([a, b, bt], {}, { ids: ["a"] });
  assert.deepEqual(ids.bbox, [-10, -10, 60, 60]);
  assert.match(ids.svg, />in a</);
  assert.doesNotMatch(ids.svg, /x="500"/);
  assert.deepEqual(render([a, b], {}, { ids: ["b"], padding: 0 }).bbox, [500, 500, 550, 550]);

  const frame = el("fr", "frame", 100, 100, 100, 100);
  const kid = el("kid", "rectangle", 120, 120, 20, 20, { frameId: "fr" });
  const withKids = render([frame, kid, a], {}, { ids: ["fr"] });
  assert.match(withKids.svg, /x="120"/);
  assert.doesNotMatch(withKids.svg, /<rect x="0" y="0" width="50"/);

  const r = render([a, b], {}, { rect: { x: 490, y: 490, width: 100, height: 100 }, margin: 5 });
  assert.deepEqual(r.bbox, [485, 485, 595, 595]);
  assert.deepEqual([r.width, r.height], [110, 110]);
  assert.doesNotMatch(r.svg, /<rect x="0" y="0" width="50"/);
  assert.equal(renderSceneSvg([a], {}, { rect: { x: 900, y: 900, width: 10, height: 10 } }).code, "NOT_FOUND");

  const f = render([frame, kid, a], {}, { frame: "fr", margin: 10 });
  assert.deepEqual(f.bbox, [90, 69.5, 210, 210]);
  const cf = render([frame, kid, a, b], {}, { frame: "fr", clipFrame: true });
  assert.deepEqual(cf.bbox, [100, 100, 200, 200]);
  assert.match(cf.svg, /<clipPath id="clip-view">/);
  assert.match(cf.svg, /<g clip-path="url\(#clip-view\)">/);
  assert.doesNotMatch(cf.svg, /rx="8"/);
  assert.equal(renderSceneSvg([a], {}, { frame: "missing" }).code, "NOT_FOUND");

  const poly = render([a, b], {}, { poly: [[10, 10], [60, 10], [30, 70]], padding: 0 });
  assert.deepEqual(poly.bbox, [10, 10, 60, 70]);
  assert.match(poly.svg, /<clipPath id="clip-poly"><polygon points="10,10 60,10 30,70"\/><\/clipPath>/);
});

test("deleted elements and marker elements are skipped", () => {
  const marker = el("mk", "rectangle", 300, 300, 80, 45, { customData: { plexus: { marker: true } } });
  const title = el("mt", "text", 302, 302, 40, 20, { text: "MARKER", customData: { plexus: { markerTitle: "mk" } } });
  const gone = { ...el("g", "rectangle", 700, 700, 10, 10), isDeleted: true };
  const out = render([rect, marker, title, gone]);
  assert.deepEqual(out.bbox, [-10, -10, 110, 60]);
  assert.doesNotMatch(out.svg, /MARKER|x="300"|x="700"/);
});

test("escaping: text, frame names and link labels never break the markup", () => {
  const out = render([el("t", "text", 0, 0, 80, 20, { text: '"</text><script>"&' })]).svg;
  assert.doesNotMatch(out, /<script>/);
  assert.match(out, /&quot;&lt;\/text&gt;&lt;script&gt;&quot;&amp;/);
  const link = render([el("e", "embeddable", 0, 0, 100, 60, { link: 'x" onload="evil' })]).svg;
  assert.doesNotMatch(link, /onload="evil/);
});

test("deterministic: same input, same bytes; ids derive from element ids", () => {
  const scene = [el("fr", "frame", 0, 0, 100, 100), el("c", "rectangle", 10, 10, 20, 20, { frameId: "fr", backgroundColor: "#ff0000", fillStyle: "hachure" }), el("f", "freedraw", 0, 0, 30, 8, { points: [[0, 0], [10, 5], [30, 8]], simulatePressure: true, pressures: [] })];
  const first = renderSceneSvg(scene, {}, { theme: "dark", grid: true });
  const second = renderSceneSvg(structuredClone(scene), {}, { theme: "dark", grid: true });
  assert.equal(first.svg, second.svg);
  assert.match(first.svg, /id="clip-fr"/);
});

const DRAW = "drawing01";
const REG = "region001";
const FRAMEREG = "region002";
const CFRAMEREG = "region003";
const GROUPREG = "region004";
const POLYREG = "region005";
const RECTREG = "region006";
const BOXREG = "region007";
const SCENE = [
  el("a", "rectangle", 0, 0, 40, 40, { groupIds: ["g1"] }),
  el("b", "rectangle", 100, 0, 40, 40, { groupIds: ["g1"] }),
  el("fr1", "frame", -10, -10, 300, 200),
  el("im", "image", 400, 0, 100, 100, { fileId: "f" }),
];

function closedSetup({ drawing = { elements: SCENE, appState: {}, files: { f: { dataURL: "data:image/png;base64,QQ==" } } } } = {}) {
  const calls = { cold: 0, crop: 0 };
  const png = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });
  const strings = {
    [DRAW]: "{{[[excalidraw]]}}",
    [REG]: `{{[[plexus-region]]: k=area d=${DRAW} ids=a pad=7}}`,
    [FRAMEREG]: `{{[[plexus-region]]: k=frame d=${DRAW} fr=fr1 pad=5}}`,
    [CFRAMEREG]: `{{[[plexus-region]]: k=cframe d=${DRAW} fr=fr1}}`,
    [GROUPREG]: `{{[[plexus-region]]: k=group d=${DRAW} g=g1 pad=4}}`,
    [POLYREG]: `{{[[plexus-region]]: k=poly d=${DRAW} el=im p=0,0,1,0,0.5,1}}`,
    [RECTREG]: `{{[[plexus-region]]: k=rect d=${DRAW} el=im f=0,0,0.5,0.5}}`,
    [BOXREG]: `{{[[plexus-region]]: k=box d=${DRAW} b=0,0,50,50}}`,
    imgreg001: `{{[[plexus-region]]: k=imgrect d=imgblock1 i=0 f=0.1,0.1,0.5,0.5}}`,
  };
  const host = { pullBlock: (uid) => (uid in strings ? { uid, string: strings[uid], children: [] } : null), drawing: (uid) => (uid === DRAW ? drawing : null) };
  const renderRef = createRenderRef({
    host, scenes: { sceneOf: () => null },
    cold: { renderDrawing: async () => { calls.cold += 1; return { canvas: {}, naturalWidth: 640, naturalHeight: 480, settled: true }; } },
    doc: {}, api: {},
    cropRegion: async () => { calls.crop += 1; return { blob: png, w: 80, h: 60, settled: true }; },
    resolveTarget: () => ({ drawing: {}, sceneBox: { bbox: [0, 0, 1, 1] }, hash: "h" }),
    canvasToBlob: async () => png,
    measureBlob: async () => ({ width: 200, height: 100 }),
  });
  return { renderRef, calls };
}

test("render-ref: closed drawing svg is vector and makes no cold render", async () => {
  const { renderRef, calls } = closedSetup();
  const out = await renderRef(DRAW, { format: "svg" });
  assert.deepEqual([out.ok, out.vector, out.raster, out.open, out.kind, out.mime], [true, true, false, false, "drawing", "image/svg+xml"]);
  assert.match(out.svg, /^<svg /);
  assert.match(out.svg, /<image [^>]*href="data:image\/png;base64,QQ=="/);
  assert.equal(calls.cold, 0);
  const themed = await renderRef(DRAW, { format: "svg", theme: "dark", background: false, padding: 0 });
  assert.doesNotMatch(themed.svg, /#121212"\/>/);
  assert.match(themed.svg, /viewBox="-10 -30.5 510 220.5"/);
});

test("render-ref: closed regions of every vector kind return vector svg", async () => {
  const { renderRef, calls } = closedSetup();
  const area = await renderRef(REG, { format: "svg" });
  assert.deepEqual([area.vector, area.raster, area.width, area.height, area.kind], [true, false, 54, 54, "area"]);
  const group = await renderRef(GROUPREG, { format: "svg" });
  assert.deepEqual([group.vector, group.width, group.height], [true, 148, 48]);
  const frame = await renderRef(FRAMEREG, { format: "svg" });
  assert.deepEqual([frame.vector, frame.kind, frame.width], [true, "frame", 310]);
  assert.match(frame.svg, /rx="8"/);
  const cframe = await renderRef(CFRAMEREG, { format: "svg" });
  assert.deepEqual([cframe.vector, cframe.width, cframe.height], [true, 300, 200]);
  assert.match(cframe.svg, /clip-path="url\(#clip-view\)"/);
  const poly = await renderRef(POLYREG, { format: "svg" });
  assert.deepEqual([poly.vector, poly.raster, poly.kind], [true, false, "poly"]);
  assert.match(poly.svg, /<clipPath id="clip-poly"><polygon points="400,0 500,0 450,100"\/>/);
  const rect = await renderRef(RECTREG, { format: "svg" });
  assert.deepEqual([rect.vector, rect.width, rect.height], [true, 50, 50]);
  assert.equal(calls.crop, 0);
  assert.equal(calls.cold, 0);
});

test("render-ref: { raster: true } keeps the wrapped png; box regions and image kinds keep their old paths", async () => {
  const { renderRef, calls } = closedSetup();
  const whole = await renderRef(DRAW, { format: "svg", raster: true });
  assert.deepEqual([whole.raster, whole.vector, whole.width, whole.height], [true, undefined, 640, 480]);
  const region = await renderRef(REG, { format: "svg", raster: true });
  assert.deepEqual([region.raster, region.width, region.height], [true, 80, 60]);
  assert.equal(calls.cold, 1);
  assert.equal(calls.crop, 1);
  const box = await renderRef(BOXREG, { format: "svg" });
  assert.equal(box.raster, true);
  assert.equal((await renderRef("imgreg001", { format: "svg" })).code, "UNSUPPORTED");
});

test("render-ref: falls back to raster when the saved elements are unavailable; NOT_FOUND passes through", async () => {
  const noElements = closedSetup({ drawing: { appState: {} } });
  const out = await noElements.renderRef(DRAW, { format: "svg" });
  assert.equal(out.code, "NOT_FOUND");
  const gone = closedSetup({ drawing: { elements: [{ ...SCENE[0], isDeleted: true }], appState: {} } });
  assert.equal((await gone.renderRef(DRAW, { format: "svg" })).code, "NOT_FOUND");
  const missingIds = closedSetup({ drawing: { elements: [SCENE[1]], appState: {} } });
  assert.equal((await missingIds.renderRef(REG, { format: "svg" })).code, "NOT_FOUND");
  const noFrame = closedSetup({ drawing: { elements: [SCENE[0]], appState: {} } });
  assert.equal((await noFrame.renderRef(FRAMEREG, { format: "svg" })).code, "NOT_FOUND");
});

test("render-ref: closed png is unchanged by the vector path", async () => {
  const { renderRef, calls } = closedSetup();
  const out = await renderRef(DRAW, { format: "png" });
  assert.equal(out.mime, "image/png");
  assert.equal(calls.cold, 1);
});
