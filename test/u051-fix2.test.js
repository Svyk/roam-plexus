import assert from "node:assert/strict";
import test from "node:test";

import { holeClip, uiHoles } from "../src/view/ui-holes.js";
import { createEmbedOverlay } from "../src/view/embeds.js";

const card = { left: 100, top: 100, width: 200, height: 100 };
const hole = (left, top, right, bottom) => ({ left, top, right, bottom });

test("holeClip is null with no hole or no overlap", () => {
  assert.equal(holeClip(card, []), null);
  assert.equal(holeClip(card, [hole(400, 400, 500, 500)]), null);
  assert.equal(holeClip(card, [hole(300, 100, 350, 200)]), null);
});

test("holeClip cuts a corner hole in card-local coordinates", () => {
  const c = holeClip(card, [hole(250, 150, 400, 400)]);
  assert.equal(c, 'path(evenodd, "M0 0H200V100H0ZM150 50H200V100H150Z")');
});

test("holeClip cuts two holes and divides by zoom", () => {
  const c = holeClip(card, [hole(100, 100, 120, 120), hole(280, 180, 300, 200)]);
  assert.equal(c, 'path(evenodd, "M0 0H200V100H0ZM0 0H20V20H0ZM180 80H200V100H180Z")');
  const z = holeClip({ left: 0, top: 0, width: 200, height: 100 }, [hole(100, 0, 200, 100)], 2);
  assert.equal(z, 'path(evenodd, "M0 0H100V50H0ZM50 0H100V50H50Z")');
});

test("holeClip keeps the canvas inset and a hole covering the card hides all of it", () => {
  const c = holeClip(card, [hole(0, 0, 1000, 1000)], 1, [10, 0, 0, 20]);
  assert.equal(c, 'path(evenodd, "M20 10H200V100H20ZM20 10H200V100H20Z")');
});

const rectEl = (r, visibility = "visible") => ({ getBoundingClientRect: () => r, vis: visibility });
const fakeRoot = (map) => ({ querySelectorAll: (sel) => map[sel] || [] });

test("uiHoles reads Excalidraw and Plexus controls and skips hidden ones", () => {
  const footer = rectEl({ left: 800, top: 700, right: 1000, bottom: 760 });
  const zero = rectEl({ left: 0, top: 0, right: 0, bottom: 0 });
  const hid = rectEl({ left: 5, top: 5, right: 50, bottom: 50 }, "hidden");
  const bar = rectEl({ left: 10, top: 700, right: 300, bottom: 760 });
  const outer = fakeRoot({ ".layer-ui__wrapper__footer-right": [footer, zero], ".App-toolbar": [hid] });
  const doc = { defaultView: { getComputedStyle: (el) => ({ display: "block", visibility: el.vis }) }, ...fakeRoot({ ".plexus-toolbar": [bar] }) };
  const holes = uiHoles(doc, outer);
  assert.deepEqual(holes, [hole(800, 700, 1000, 760), hole(10, 700, 300, 760)]);
});

function overlaySetup({ anchors, holesFor }) {
  const style = () => ({});
  const mk = () => ({
    style: style(), children: [], className: "", textContent: "", attrs: {}, listeners: {}, offsetHeight: 0,
    setAttribute() {}, removeAttribute() {}, removeEventListener() {}, addEventListener() {}, append() {}, remove() {}, dispatchEvent() {},
    querySelectorAll: () => [],
  });
  const frames = [];
  let queries = 0;
  const made = [];
  const doc = {
    body: mk(),
    defaultView: { requestAnimationFrame: (cb) => { frames.push(cb); return frames.length; }, cancelAnimationFrame() {}, getComputedStyle: () => ({ display: "block", visibility: "visible" }) },
    createElement: () => { const e = mk(); made.push(e); return e; },
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, activeElement: null,
    querySelectorAll: () => [],
  };
  const holes = holesFor;
  const outer = { querySelectorAll: (sel) => { if (sel === ".layer-ui__wrapper__footer-right") { queries += 1; return holes.current; } return []; } };
  const app = {
    state: { scrollX: 0, scrollY: 0, zoom: { value: 1 }, offsetLeft: 0, offsetTop: 0, selectedElementIds: {}, selectedGroupIds: {} },
    elements: anchors,
    getSceneElementsIncludingDeleted() { return this.elements; },
    updateScene() {},
  };
  const containerEl = Object.assign(mk(), { getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000 }), focus() {}, closest: () => outer });
  let cb = null;
  const host = { pullEmbedContent: async () => ({ kind: "block", uid: "abcdefghi", string: "x", pageTitle: "P", children: [] }), watchEmbed: () => () => {}, createBlock: async () => "n" };
  const api = { ui: { components: { renderString() {}, renderBlock() {}, unmountNode() {} } } };
  const overlay = createEmbedOverlay({
    doc, api, host, app, containerEl, subscribe: (_a, fn) => { cb = fn; return () => {}; }, sleep: async () => {}, waitQuiet: () => Promise.resolve(),
    setTimeout: () => ({}), clearTimeout() {},
  });
  const flush = async () => { while (frames.length) frames.shift()(); await new Promise((r) => setTimeout(r, 0)); };
  return { overlay, doc, made, app, flush, poke: () => cb(), queries: () => queries };
}

const anchor = (id, x, y) => ({ id, type: "rectangle", x, y, width: 100, height: 50, angle: 0, isDeleted: false, customData: { plexus: { embed: "((abcdefghi))" } } });

test("placement applies the hole clip, restores it when the card stops intersecting, reads holes once per pass", async () => {
  const holes = { current: [rectEl({ left: 850, top: 700, right: 1000, bottom: 800 })] };
  const t = overlaySetup({ anchors: [anchor("a", 900, 720), anchor("b", 920, 740), anchor("c", 10, 10)], holesFor: holes });
  await t.flush();
  const roots = t.made.filter((e) => String(e.className).includes("plexus-embed") && e.style.transform);
  assert.equal(roots.length, 3);
  const [a, b, c] = roots;
  assert.match(a.style.clipPath, /^path\(evenodd, "M0 0H100V50H0Z/);
  assert.match(b.style.clipPath, /^path\(evenodd/);
  assert.equal(c.style.clipPath, "");
  assert.notEqual(a.style.pointerEvents, "none");
  const before = t.queries();
  t.poke();
  await t.flush();
  assert.equal(t.queries() - before, 1, "one read per pass for three cards");
  holes.current = [];
  t.poke();
  await t.flush();
  assert.equal(a.style.clipPath, "");
  assert.equal(b.style.clipPath, "inset(0px 20px 0px 0px)");
});
