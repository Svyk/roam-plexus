import assert from "node:assert/strict";
import test from "node:test";

import { createActions } from "../src/actions.js";
import { baseElement } from "../src/model/embeds.js";
import { blankFrameSvg, fitSvgToFrame } from "../src/model/export-tools.js";

const frame = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "frame", x, y, w, h), name: id, ...extra });
const rect = (id, x, y, w, h, extra = {}) => ({ ...baseElement(id, "rectangle", x, y, w, h), ...extra });
const step = (n) => ({ customData: { plexus: { step: n } } });
const attr = (svg, name) => new RegExp(`<svg\\b[^>]*\\s${name}="([^"]*)"`).exec(svg)?.[1];

test("fitSvgToFrame: a capture of the visible shapes comes back at the frame's size", () => {
  const f = frame("f", 0, 0, 800, 450);
  const box = rect("a", 50, 50, 100, 80, { frameId: "f" });
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 100" width="120" height="100"><rect x="0" y="0" width="120" height="100" fill="#fff"/></svg>';
  const out = fitSvgToFrame(svg, { elements: [f, box], ids: ["a"], frame: f, appState: { exportPadding: 10, frameRendering: { name: false } } });
  assert.equal(attr(out, "viewBox"), "-40 -40 800 450");
  assert.equal(attr(out, "width"), "800");
  assert.equal(attr(out, "height"), "450");
});

test("fitSvgToFrame: nothing to fit returns the input", () => {
  const f = frame("f", 0, 0, 800, 450);
  assert.equal(fitSvgToFrame("", { elements: [f], ids: [], frame: f }), "");
  assert.equal(fitSvgToFrame("<svg/>", { elements: [f], ids: ["gone"], frame: f }), "<svg/>");
});

test("blankFrameSvg: frame size and background, hostile colour falls back to white", () => {
  const out = blankFrameSvg(frame("f", 5, 5, 800, 450.456), "#f8f9fa");
  assert.equal(attr(out, "width"), "800");
  assert.equal(attr(out, "height"), "450.46");
  assert.equal(attr(out, "viewBox"), "0 0 800 450.46");
  assert.match(out, /fill="#f8f9fa"/);
  assert.match(blankFrameSvg(frame("f", 0, 0, 10, 10), '"><script>x</script>'), /fill="#ffffff"/);
  assert.match(blankFrameSvg(frame("f", 0, 0, 10, 10)), /fill="#ffffff"/);
});

test("presenting an open drawing: a stepped build keeps the frame's size", async () => {
  const elements = [
    frame("g", 0, 0, 800, 450),
    rect("a", 50, 50, 100, 80, { frameId: "g" }),
    rect("b", 300, 50, 100, 80, { frameId: "g", ...step(1) }),
  ];
  const app = { state: { width: 1000, height: 600, scrollX: 0, scrollY: 0, zoom: { value: 1 }, viewBackgroundColor: "#eeeeee", frameRendering: { name: false } }, getSceneElements: () => elements };
  const captured = [];
  const opened = [];
  const stored = new Map();
  const live = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 100" width="120" height="100"></svg>';
  const actions = createActions({
    host: { drawing: () => ({ hash: "h1", elements, appState: {} }) },
    native: {
      activeEditor: () => ({ app, drawingUid: "drw000001" }),
      selectedElementIds: () => [],
      captureSelectionSvg: async (a, ids) => { captured.push(ids); return live; },
    },
    cache: {
      put: async (k, blob) => { stored.set(k, await blob.text()); },
      peek: () => null,
      get: async (k) => (stored.has(k) ? { url: `blob:${k}` } : null),
    },
    cold: {},
    toaster: { show: () => {} },
    spotlight: () => {},
    getSettings: () => ({}),
    doc: {},
    clipboard: { writeText: async () => {} },
    presenter: { open: (o) => { opened.push(o); return { isOpen: () => true, setSlide: () => {} }; } },
  });
  await actions.presentDrawing({ drawingUid: "drw000001" });
  assert.equal(opened[0].slides.length, 2);
  assert.deepEqual(captured[0], ["a"]);
  const first = [...stored.values()][0];
  assert.equal(attr(first, "width"), "800");
  assert.equal(attr(first, "height"), "450");
});

function openPresentHarness({ elements, openFails = false }) {
  const app = { state: { width: 1000, height: 600, scrollX: 0, scrollY: 0, zoom: { value: 1 }, viewBackgroundColor: "#eeeeee", frameRendering: { name: false } }, getSceneElements: () => elements };
  const log = { captured: [], opened: [], openBlock: 0, minimized: 0, coldCalls: 0 };
  let mounted = false;
  const outer = { querySelector: (sel) => (sel === ".bp3-icon-minimize" ? { click: () => { log.minimized += 1; mounted = false; } } : null) };
  const stored = new Map();
  const actions = createActions({
    host: {
      drawing: () => ({ hash: "h1", elements, appState: {} }),
      openBlock: async () => { log.openBlock += 1; if (!openFails) mounted = true; },
    },
    native: {
      activeEditor: () => (mounted ? { app, drawingUid: "drw000001", outer } : null),
      selectedElementIds: () => [],
      captureSelectionSvg: async (a, ids) => { log.captured.push(ids); return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 100" width="120" height="100"></svg>'; },
    },
    cache: {
      put: async (k, blob) => { stored.set(k, await blob.text()); },
      peek: () => null,
      get: async (k) => (stored.has(k) ? { url: `blob:${k}` } : null),
    },
    cold: { renderDrawing: async () => { log.coldCalls += 1; return null; } },
    toaster: { show: () => {} },
    spotlight: () => {},
    getSettings: () => ({}),
    doc: { querySelectorAll: () => [], defaultView: {} },
    clipboard: { writeText: async () => {} },
    presenter: { open: (o) => { log.opened.push(o); return { isOpen: () => true, setSlide: () => {} }; } },
  });
  return { actions, log };
}

const steppedElements = () => [
  frame("g", 0, 0, 800, 450),
  rect("a", 50, 50, 100, 80, { frameId: "g" }),
  rect("b", 300, 50, 100, 80, { frameId: "g", ...step(1) }),
];

test("presenting a closed drawing with reveal steps opens it, captures live, and closes it after the presenter", async () => {
  const { actions, log } = openPresentHarness({ elements: steppedElements() });
  await actions.presentDrawing({ drawingUid: "drw000001" });
  assert.equal(log.openBlock, 1);
  assert.deepEqual(log.captured[0], ["a"]);
  assert.equal(log.minimized, 0);
  log.opened[0].onClose();
  assert.equal(log.minimized, 1);
});

test("presenting a closed drawing without steps does not open it", async () => {
  const { actions, log } = openPresentHarness({ elements: [frame("g", 0, 0, 800, 450), rect("a", 50, 50, 100, 80, { frameId: "g" })] });
  await actions.presentDrawing({ drawingUid: "drw000001" });
  assert.equal(log.openBlock, 0);
  log.opened[0].onClose();
  assert.equal(log.minimized, 0);
});

test("presenting a closed stepped drawing falls back to the cold path when it cannot be opened", async () => {
  const { actions, log } = openPresentHarness({ elements: steppedElements(), openFails: true });
  await actions.presentDrawing({ drawingUid: "drw000001" });
  assert.equal(log.openBlock, 1);
  assert.equal(log.captured.length, 0);
  assert.ok(log.coldCalls > 0);
  assert.equal(log.opened.length, 1);
  log.opened[0].onClose();
  assert.equal(log.minimized, 0);
});
